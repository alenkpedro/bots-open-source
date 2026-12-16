// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A call's direct line on the same Wi-Fi: the app and botd talk over TCP on the local network instead
// of through Supabase. The Bot's voice goes as raw sound the moment it's made (no MP3, no base64, no
// round trip through the cloud per piece), the app's microphone comes here and Parakeet (the voice
// server) hears it, and "stop" when you talk over the Bot reaches it at once.
//
// Pairing reuses the private channels that exist: the app makes a key just for this call and sends
// it with "link" on voice:<user>; botd answers on the call's channel (call:<id>) with where it listens.
// Every frame is sealed with that key (AES-256-GCM, the call id as associated data, a counter per
// direction that only goes up): without the key nothing gets in, and nothing on the Wi-Fi reads it.
// When there's no line (away from home, a Mac with no Wi-Fi), the call goes the old way.
//
// Frame on the wire: u32 length (big-endian), then nonce (12) + ciphertext + tag (16).
// Nonce: u32 direction (1 app → Mac, 2 Mac → app) + u64 counter. Plaintext: u8 type + body.

import { createCipheriv, createDecipheriv } from "node:crypto";
import { createServer, type Server, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import { VOICE_URL } from "./voice.ts";

export const Frame = {
  // app → Mac
  Hello: 1,       // JSON {call_id}
  Mic: 2,         // u32 generation + 16 kHz 16-bit mono PCM
  Stop: 3,        // the user talked over the Bot: stop speaking
  // Mac → app
  Welcome: 9,     // JSON {ear: bool}: whether this Mac hears (Parakeet) or the app keeps its own recognizer
  Heard: 10,      // JSON {gen, text}: what you've said so far in that generation
  Audio: 11,      // u32 seq + 24 kHz 16-bit mono PCM
  Say: 12,        // JSON {seq, text}: the sentence that sound belongs to
  Done: 13,       // JSON {seq, error?}: the reply is over
} as const;
type FrameType = (typeof Frame)[keyof typeof Frame];

const FROM_APP = 1, FROM_MAC = 2;
const MAX_FRAME = 512 * 1024;
export const LINK_PORT = Number(process.env.BOTD_CALL_PORT ?? 4519);

function nonce(direction: number, counter: bigint): Buffer {
  const n = Buffer.alloc(12);
  n.writeUInt32BE(direction, 0);
  n.writeBigUInt64BE(counter, 4);
  return n;
}

/** One frame, sealed: what goes after the length. */
export function seal(key: Buffer, callId: string, direction: number, counter: bigint, type: number, body: Uint8Array): Buffer {
  const iv = nonce(direction, counter);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(callId));
  const out = Buffer.concat([c.update(Buffer.from([type])), c.update(body), c.final()]);
  return Buffer.concat([iv, out, c.getAuthTag()]);
}

/** A sealed frame opened, or null when it isn't ours (wrong key, tampered, replayed, other direction). */
export function unseal(key: Buffer, callId: string, direction: number, after: bigint, frame: Buffer): { counter: bigint; type: number; body: Buffer } | null {
  if (frame.length < 12 + 1 + 16) return null;
  if (frame.readUInt32BE(0) !== direction) return null;
  const counter = frame.readBigUInt64BE(4);
  if (counter <= after) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", key, frame.subarray(0, 12));
    d.setAAD(Buffer.from(callId));
    d.setAuthTag(frame.subarray(frame.length - 16));
    const plain = Buffer.concat([d.update(frame.subarray(12, frame.length - 16)), d.final()]);
    return { counter, type: plain[0], body: plain.subarray(1) };
  } catch { return null; }
}

/** Splits a TCP stream into frames (u32 length + frame). */
export class FrameReader {
  private buf = Buffer.alloc(0);
  push(chunk: Buffer): Buffer[] | null {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out: Buffer[] = [];
    while (this.buf.length >= 4) {
      const n = this.buf.readUInt32BE(0);
      if (n > MAX_FRAME) return null;          // not one of ours
      if (this.buf.length < 4 + n) break;
      out.push(this.buf.subarray(4, 4 + n));
      this.buf = this.buf.subarray(4 + n);
    }
    return out;
  }
}

export type Hear = (pcm16k: Buffer) => Promise<string>;

/** What you said, by the voice server's Parakeet. */
export async function parakeetHear(pcm: Buffer): Promise<string> {
  const r = await fetch(`${VOICE_URL}/audio/transcriptions`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: new Uint8Array(pcm), signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`voice server ${r.status}`);
  return String(((await r.json()) as { text?: string }).text ?? "");
}

/** Whether this Mac's voice server can hear (Parakeet runs on Apple silicon only). */
export async function voiceServerHears(): Promise<boolean> {
  try {
    const r = await fetch(`${VOICE_URL.replace(/\/v1$/, "")}/health`, { signal: AbortSignal.timeout(2000) });
    return r.ok && ((await r.json()) as { ear?: boolean }).ear === true;
  } catch { return false; }
}

/** Loads Parakeet before you speak (the first hearing would wait for it). Never throws. */
export async function warmEar() {
  if (await voiceServerHears()) await parakeetHear(Buffer.alloc(16000 * 2 / 5)).catch(() => {});   // 0.2 s of silence
}

/**
 * The ear on one call: the microphone of the current generation (a new one each time the app starts
 * listening again), heard again every quarter of a second while there's new voice. Only one hearing at
 * a time; the text goes back only when it changed (the app waits for words to stop changing).
 */
export class Ear {
  private gen = -1;
  private pcm = Buffer.alloc(0);
  private voiced = false;           // voice since the last hearing
  private busy = false;
  private last = "";
  private timer: NodeJS.Timeout;
  static readonly RATE = 16000;
  static readonly KEEP_S = 30;

  private hear: Hear;
  private send: (gen: number, text: string) => void;

  constructor(hear: Hear, send: (gen: number, text: string) => void, tickMs = 250) {
    this.hear = hear; this.send = send;
    this.timer = setInterval(() => void this.tick(), tickMs);
    this.timer.unref?.();
  }

  push(gen: number, pcm: Buffer) {
    if (gen !== this.gen) {
      if (gen < this.gen) return;   // an old generation's last piece
      this.gen = gen; this.pcm = Buffer.alloc(0); this.last = ""; this.voiced = false;
    }
    this.pcm = Buffer.concat([this.pcm, pcm]);
    const max = Ear.RATE * 2 * Ear.KEEP_S;
    if (this.pcm.length > max) this.pcm = this.pcm.subarray(this.pcm.length - max);
    if (!this.voiced && Ear.loud(pcm)) this.voiced = true;
  }

  /** A voice in this piece: some 20 ms of it well above silence. */
  static loud(pcm: Buffer): boolean {
    const frame = 320 * 2;
    for (let at = 0; at + frame <= pcm.length; at += frame) {
      let sum = 0;
      for (let i = at; i < at + frame; i += 2) { const s = pcm.readInt16LE(i); sum += s * s; }
      if (Math.sqrt(sum / 320) > 500) return true;
    }
    return false;
  }

  async tick() {
    if (this.busy || !this.voiced || this.pcm.length < Ear.RATE * 2 * 0.2) return;
    this.busy = true; this.voiced = false;
    const gen = this.gen, pcm = this.pcm;
    try {
      const text = (await this.hear(pcm)).trim();
      if (gen === this.gen && text && text !== this.last) { this.last = text; this.send(gen, text); }
    } catch (e) {
      console.error(`call: the ear didn't hear: ${(e as Error).message}`);
    } finally { this.busy = false; }
  }

  close() { clearInterval(this.timer); }
}

/** The longest a call lasts: the app warns a minute before and hangs up at this (Call.swift). */
export const MAX_CALL_MS = 30 * 60_000;

/**
 * The calls this Mac is on: one at a time (the Mac app and the iPhone share one voice and one ear).
 * An app claims its call when it asks for the line and keeps it claimed with that same request every
 * 20 s; hanging up (call_unlink) ends it. A call nobody heard from in 3 minutes (the app went away
 * without hanging up) or past its length lets go of the Mac, but isn't marked over: an older app
 * that doesn't keep its claim still talks. Only a call that hung up is over, and its late turns
 * aren't spoken (what they say is still saved in the chat).
 * (Adapted from opendots' VoiceService begin/expire, MIT, Atai Barkai.)
 */
export class CallRegistry {
  static readonly IDLE_MS = 3 * 60_000;
  static readonly LONGEST_MS = MAX_CALL_MS + 2 * 60_000;
  private live = new Map<string, { since: number; seen: number }>();
  private over = new Map<string, number>();
  /** A call hung up: what's still being spoken for it stops (voice.ts). */
  readonly onEnd = new Set<(callId: string) => void>();
  private now: () => number;
  constructor(now = () => Date.now()) { this.now = now; }

  /** The app is starting this call, or still on it. "busy": another call is on this Mac. */
  claim(callId: string): "ok" | "busy" | "ended" {
    this.prune();
    if (this.over.has(callId)) return "ended";
    const mine = this.live.get(callId);
    if (mine) { mine.seen = this.now(); return "ok"; }
    if (this.live.size) return "busy";
    this.live.set(callId, { since: this.now(), seen: this.now() });
    return "ok";
  }
  /** Whether a turn of this call may be spoken (it doesn't claim: tests and older apps never do). */
  check(callId: string): "ok" | "busy" | "ended" {
    this.prune();
    if (this.over.has(callId)) return "ended";
    if (this.live.has(callId)) { this.touch(callId); return "ok"; }
    return this.live.size ? "busy" : "ok";
  }
  /** A sign of life from the call (a frame on its line, a turn). */
  touch(callId: string) { const c = this.live.get(callId); if (c) c.seen = this.now(); }
  ended(callId: string) { return this.over.has(callId); }
  /** Hung up. */
  end(callId: string) {
    this.live.delete(callId);
    if (this.over.has(callId)) return;
    this.over.set(callId, this.now());
    if (this.over.size > 200) this.over.delete(this.over.keys().next().value!);
    for (const fn of this.onEnd) fn(callId);
  }
  private prune() {
    const now = this.now();
    for (const [id, c] of this.live) {
      if (now - c.seen > CallRegistry.IDLE_MS || now - c.since > CallRegistry.LONGEST_MS) {
        this.live.delete(id);
        console.log(`call: ${id.slice(0, 8)} let go of this Mac (${now - c.since > CallRegistry.LONGEST_MS ? "past its length" : "no sign from the app in 3 min"})`);
      }
    }
  }
}
export const calls = new CallRegistry();

/** One call's line, once the app has proved it has the key. */
export class CallLink {
  private out = 0n;
  private inAfter = -1n;
  private socket: Socket | null = null;
  private ear: Ear | null = null;
  /** The user talked over the Bot: what's still being spoken stops (voice.ts listens). */
  readonly onStop = new Set<() => void>();
  readonly openedAt = Date.now();

  readonly callId: string;
  readonly key: Buffer;
  private hear: Hear;
  private canHear: () => Promise<boolean>;

  private alive: () => void;

  constructor(callId: string, key: Buffer, hear: Hear, canHear: () => Promise<boolean>, alive: () => void = () => {}) {
    this.callId = callId; this.key = key; this.hear = hear; this.canHear = canHear; this.alive = alive;
  }

  get live() { return this.socket !== null && !this.socket.destroyed; }

  /** A connection whose first frame opened with this call's key: it becomes the line (a newer one wins). */
  async take(socket: Socket, first: { counter: bigint; type: number; body: Buffer }, rest: (fn: (frame: Buffer) => void) => void) {
    if (this.socket && this.socket !== socket) this.socket.destroy();
    this.socket = socket;
    this.out = 0n; this.inAfter = first.counter;
    socket.on("close", () => { if (this.socket === socket) { this.socket = null; this.ear?.close(); this.ear = null; } });
    const ear = await this.canHear();
    if (ear) this.ear = new Ear(this.hear, (gen, text) => this.json(Frame.Heard, { gen, text }));
    this.json(Frame.Welcome, { ear });
    rest((frame) => {
      const f = unseal(this.key, this.callId, FROM_APP, this.inAfter, frame);
      if (!f) { socket.destroy(); return; }
      this.inAfter = f.counter;
      this.alive();
      if (f.type === Frame.Mic && f.body.length >= 4) this.ear?.push(f.body.readUInt32BE(0), f.body.subarray(4));
      else if (f.type === Frame.Stop) for (const fn of this.onStop) fn();
    });
  }

  private write(type: number, body: Uint8Array): boolean {
    if (!this.live) return false;
    const frame = seal(this.key, this.callId, FROM_MAC, this.out++, type, body);
    const len = Buffer.alloc(4); len.writeUInt32BE(frame.length);
    this.socket!.write(Buffer.concat([len, frame]));
    return true;
  }
  json(type: FrameType, value: unknown) { return this.write(type, Buffer.from(JSON.stringify(value))); }
  audio(seq: number, pcm: Buffer) {
    const head = Buffer.alloc(4); head.writeUInt32BE(seq >>> 0);
    return this.write(Frame.Audio, Buffer.concat([head, pcm]));
  }

  close() { this.ear?.close(); this.ear = null; this.socket?.destroy(); this.socket = null; }
}

/** Where the app can reach this Mac: the loopback first (the Mac app), then its Wi-Fi/Ethernet addresses. */
export function localHosts(): string[] {
  const out = ["127.0.0.1"];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) out.push(a.address);
  }
  return [...new Set(out)];
}

/**
 * Every call's line. The server listens only while a call has asked for one, and stops a while after
 * the last call ends (nothing listens on the network otherwise).
 */
export class CallLinks {
  private links = new Map<string, CallLink>();
  private server: Server | null = null;
  private port = 0;
  private idle: NodeJS.Timeout | null = null;

  private hear: Hear;
  private canHear: () => Promise<boolean>;
  private host: string;
  private wantedPort: number;

  private registry: CallRegistry;

  constructor(hear: Hear = parakeetHear, canHear: () => Promise<boolean> = voiceServerHears,
              host = process.env.BOTD_CALL_HOST ?? "0.0.0.0", wantedPort = LINK_PORT, registry: CallRegistry = calls) {
    this.hear = hear; this.canHear = canHear; this.host = host; this.wantedPort = wantedPort; this.registry = registry;
  }

  get(callId: string): CallLink | null { const l = this.links.get(callId); return l?.live ? l : null; }
  /** The line for this call, connected or not yet (voice.ts listens for "stop" on it). */
  pending(callId: string): CallLink | null { return this.links.get(callId) ?? null; }

  /**
   * The app asked for a line for this call with this key: returns where to connect. The same request
   * every 20 s keeps the call claimed (the answer is the app's sign that botd is still there);
   * busy: another call is on this Mac (the app says so and doesn't start).
   */
  async open(callId: string, keyBase64: string): Promise<{ port: number; hosts: string[]; busy?: boolean } | null> {
    const key = Buffer.from(keyBase64, "base64");
    if (key.length !== 32 || !/^[0-9a-f-]{8,64}$/i.test(callId)) return null;
    const claim = this.registry.claim(callId);
    if (claim === "busy") { console.log(`call: ${callId.slice(0, 8)} refused: this Mac is already on another call`); return { port: 0, hosts: [], busy: true }; }
    if (claim === "ended") return null;   // a request that arrived after the hang-up
    const had = this.links.get(callId);
    if (!had) this.links.set(callId, new CallLink(callId, key, this.hear, this.canHear, () => this.registry.touch(callId)));
    // Calls left over (the app went away without hanging up): an hour is the most a line lives.
    for (const [id, l] of this.links) if (Date.now() - l.openedAt > 60 * 60_000) { l.close(); this.links.delete(id); }
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    if (!(await this.listen())) return null;
    const hosts = this.host === "127.0.0.1" ? ["127.0.0.1"] : localHosts();
    // Every call said it went by the cloud and nothing said why: now each step of the line says so.
    if (!had) console.log(`call: direct line asked for ${callId.slice(0, 8)}, listening on ${hosts.join(", ")} port ${this.port}`);
    return { port: this.port, hosts };
  }

  /** The call ended (the app hung up). */
  close(callId: string) {
    this.registry.end(callId);
    this.links.get(callId)?.close();
    this.links.delete(callId);
    if (this.links.size === 0 && this.server && !this.idle) {
      this.idle = setTimeout(() => { if (this.links.size === 0) { this.server?.close(); this.server = null; } this.idle = null; }, 10 * 60_000);
      this.idle.unref?.();
    }
  }

  private listen(): Promise<boolean> {
    if (this.server) return Promise.resolve(true);
    const server = createServer((socket) => this.accept(socket));
    const tryPort = (port: number) => new Promise<boolean>((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, this.host, () => resolve(true));
    });
    return tryPort(this.wantedPort).then((ok) => ok || tryPort(0)).then((ok) => {
      if (!ok) { console.error("call: couldn't listen for the direct line"); return false; }
      this.server = server;
      this.port = (server.address() as { port: number }).port;
      return true;
    });
  }

  /** A connection: it must open its first frame with some call's key within 5 s, or it's dropped. */
  private accept(socket: Socket) {
    socket.setNoDelay(true);
    const reader = new FrameReader();
    let route: ((frame: Buffer) => void) | null = null;
    const early: Buffer[] = [];
    const timer = setTimeout(() => { if (!route) socket.destroy(); }, 5000);
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      const frames = reader.push(chunk);
      if (!frames) { socket.destroy(); return; }
      for (const frame of frames) {
        if (route) { route(frame); continue; }
        if (early.length) { early.push(frame); continue; }
        for (const link of this.links.values()) {
          const f = unseal(link.key, link.callId, FROM_APP, -1n, frame);
          if (!f || f.type !== Frame.Hello) continue;
          clearTimeout(timer);
          console.log(`call: direct line connected for ${link.callId.slice(0, 8)} from ${socket.remoteAddress ?? "?"}`);
          early.push(Buffer.alloc(0));   // frames that come while the line is set up wait their turn
          void link.take(socket, f, (fn) => {
            route = fn;
            for (const e of early.splice(0)) if (e.length) fn(e);
          });
          break;
        }
        if (!early.length) {   // nobody's key opens it
          console.error(`call: a connection to the direct line from ${socket.remoteAddress ?? "?"} didn't open with any call's key`);
          socket.destroy(); return;
        }
      }
    });
  }

  closeAll() { for (const l of this.links.values()) { l.close(); this.registry.end(l.callId); } this.links.clear(); this.server?.close(); this.server = null; }
}

export const callLinks = new CallLinks();
