// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { connect, type Socket } from "node:net";
import { randomBytes } from "node:crypto";
import { seal, unseal, FrameReader, Ear, CallLinks, Frame } from "../src/call-link.ts";
import { Store, type Run } from "../src/store.ts";
import { speakRun, callOf, type CallChunk } from "../src/voice.ts";

const CALL = "4f1c2b7a-0000-4000-8000-0000000000aa";

test("a sealed frame opens only with its key, its call, its direction and a newer counter", () => {
  const key = randomBytes(32);
  const f = seal(key, CALL, 1, 5n, Frame.Hello, Buffer.from("oi"));
  assert.deepEqual({ ...unseal(key, CALL, 1, -1n, f)!, body: unseal(key, CALL, 1, -1n, f)!.body.toString() }, { counter: 5n, type: Frame.Hello, body: "oi" });
  assert.equal(unseal(randomBytes(32), CALL, 1, -1n, f), null, "another key");
  assert.equal(unseal(key, "4f1c2b7a-0000-4000-8000-0000000000bb", 1, -1n, f), null, "another call");
  assert.equal(unseal(key, CALL, 2, -1n, f), null, "the other direction");
  assert.equal(unseal(key, CALL, 1, 5n, f), null, "replayed");
  const bent = Buffer.from(f); bent[14] ^= 1;
  assert.equal(unseal(key, CALL, 1, -1n, bent), null, "tampered");
});

test("frames come out of a TCP stream however it's cut, and a huge length is refused", () => {
  const r = new FrameReader();
  const a = Buffer.from("abc"), b = Buffer.from("defgh");
  const wire = Buffer.concat([Buffer.from([0, 0, 0, 3]), a, Buffer.from([0, 0, 0, 5]), b]);
  assert.deepEqual(r.push(wire.subarray(0, 5)), []);
  assert.deepEqual(r.push(wire.subarray(5))!.map(String), ["abc", "defgh"]);
  assert.equal(new FrameReader().push(Buffer.from([0xff, 0, 0, 0])), null);
});

const tone = (ms: number, amp = 3000) => { const b = Buffer.alloc(16 * ms * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(amp * Math.sin(i / 3)), i * 2); return b; };

test("the ear hears the current generation only, and says only what changed", async () => {
  const heard: [number, string][] = [];
  const asked: number[] = [];
  const ear = new Ear(async (pcm) => { asked.push(pcm.length); return ["oi", "oi tudo bem", "oi"][asked.length - 1]; }, (g, t) => heard.push([g, t]), 1e9);
  ear.push(1, Buffer.alloc(16 * 300 * 2));              // silence: nothing to hear
  await ear.tick();
  assert.deepEqual(asked, []);
  ear.push(1, tone(300)); await ear.tick();
  ear.push(1, tone(300)); await ear.tick();
  ear.push(1, Buffer.alloc(100)); await ear.tick();     // no new voice: not heard again
  ear.push(0, tone(300));                                // an old generation's last piece
  ear.push(2, tone(300)); await ear.tick();
  ear.close();
  assert.equal(asked.length, 3, "heard again only with new voice");
  assert.equal(asked[2], 16 * 300 * 2, "a new generation starts from nothing");
  assert.deepEqual(heard, [[1, "oi"], [1, "oi tudo bem"], [2, "oi"]]);
});

/** The app's side, for tests: hello, then frames both ways. */
async function app(port: number, key: Buffer, callId = CALL) {
  const socket: Socket = await new Promise((r, j) => { const s = connect(port, "127.0.0.1", () => r(s)); s.on("error", j); });
  let out = 0n, after = -1n;
  const got: { type: number; body: Buffer }[] = [];
  const reader = new FrameReader();
  const waiters: (() => void)[] = [];
  socket.on("data", (c) => {
    for (const f of reader.push(c) ?? []) { const o = unseal(key, callId, 2, after, f); if (o) { after = o.counter; got.push(o); } }
    waiters.splice(0).forEach((w) => w());
  });
  const send = (type: number, body: Buffer) => { const f = seal(key, callId, 1, out++, type, body); const n = Buffer.alloc(4); n.writeUInt32BE(f.length); socket.write(Buffer.concat([n, f])); };
  const until = async (ok: () => boolean) => { while (!ok()) await new Promise<void>((r) => { waiters.push(r); setTimeout(r, 50); }); };
  const closed = new Promise<void>((r) => socket.on("close", () => r()));
  return { socket, send, got, until, closed };
}

test("the line: only the call's key gets in; the ear and stop work; the voice goes raw", async () => {
  const links = new CallLinks(async () => "pode marcar", async () => true, "127.0.0.1", 0);
  const key = randomBytes(32);
  const where = (await links.open(CALL, key.toString("base64")))!;
  assert.deepEqual(where.hosts, ["127.0.0.1"]);
  assert.equal(await links.open("../x", key.toString("base64")), null);

  // A stranger without the key is dropped.
  const stranger = await app(where.port, randomBytes(32));
  stranger.send(Frame.Hello, Buffer.from("{}"));
  await stranger.closed;

  const a = await app(where.port, key);
  a.send(Frame.Hello, Buffer.from(JSON.stringify({ call_id: CALL })));
  await a.until(() => a.got.some((f) => f.type === Frame.Welcome));
  assert.deepEqual(JSON.parse(a.got[0].body.toString()), { ear: true });
  assert.ok(links.get(CALL)?.live);

  // The microphone: heard and said back with its generation.
  const mic = Buffer.concat([Buffer.from([0, 0, 0, 7]), tone(400)]);
  a.send(Frame.Mic, mic);
  await a.until(() => a.got.some((f) => f.type === Frame.Heard));
  assert.deepEqual(JSON.parse(a.got.find((f) => f.type === Frame.Heard)!.body.toString()), { gen: 7, text: "pode marcar" });

  // A reply on the call goes over the line, raw, and stops when you talk over it.
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const ask = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "oi", payload: { voice_call: CALL }, status: "done", client_id: null } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: ask.id, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
  const cloud: CallChunk[] = [];
  let aborted = false;
  const stream = async (t: string, _v: string, _s: number, _i: string, onPcm: (b: Buffer) => void, signal?: AbortSignal) => {
    onPcm(Buffer.alloc(20000, 1));                       // more than one 0.2 s piece
    if (t.startsWith("Segunda")) { await new Promise<void>((r) => signal!.addEventListener("abort", () => { aborted = true; r(); })); }
  };
  const done = speakRun(store, run, callOf(store, run)!, async (_c, _e, p) => { cloud.push(p); }, stream, async () => null, async () => new Uint8Array(), () => links.pending(CALL));
  const reply = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "Primeira frase aqui. Segunda frase longa aqui. Terceira frase aqui.", payload: {}, status: "done", client_id: null } as never);
  void reply;
  await a.until(() => a.got.filter((f) => f.type === Frame.Say).length >= 2);
  a.send(Frame.Stop, Buffer.alloc(0));
  await a.until(() => aborted);
  store.update("runs", run.id, { status: "done" });
  await done;
  await a.until(() => a.got.some((f) => f.type === Frame.Done));

  const says = a.got.filter((f) => f.type === Frame.Say).map((f) => JSON.parse(f.body.toString()).text);
  assert.deepEqual(says, ["Primeira frase aqui.", "Segunda frase longa aqui."], "the third isn't spoken after stop");
  const audio = a.got.filter((f) => f.type === Frame.Audio);
  assert.ok(audio.length >= 3 && audio.every((f) => f.body.length <= 4 + 9600), "raw sound in pieces of at most 0.2 s");
  assert.equal(audio[0].body.readUInt32BE(0), 0, "with its sentence's seq");
  assert.deepEqual(cloud, [], "nothing through the cloud while the line is up");

  links.closeAll();
  await a.closed;
});

test("without a line the call goes through the cloud as before", async () => {
  // Its own call: the one above hung up (closeAll), and a call that hung up isn't spoken to.
  const CALL = "4f1c2b7a-0000-4000-8000-0000000000ab";
  const links = new CallLinks(async () => "", async () => false, "127.0.0.1", 0);
  await links.open(CALL, randomBytes(32).toString("base64"));
  assert.equal(links.get(CALL), null, "asked for, but nobody connected");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const ask = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "oi", payload: { voice_call: CALL }, status: "done", client_id: null } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: ask.id, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
  const cloud: CallChunk[] = [];
  const done = speakRun(store, run, callOf(store, run)!, async (_c, _e, p) => { cloud.push(p); }, async (_t, _v, _s, _i, onPcm) => onPcm(Buffer.alloc(100)), async (pcm) => pcm, async () => new Uint8Array(), () => links.pending(CALL));
  store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "Pronto.", payload: {}, status: "done", client_id: null } as never);
  store.update("runs", run.id, { status: "done" });
  await done;
  assert.deepEqual(cloud.map((c) => [c.text, !!c.mp3, !!c.done]), [["Pronto.", true, false], ["", false, true]]);
  links.closeAll();
});
