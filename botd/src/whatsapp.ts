// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// WhatsApp straight from botd, without Relay (Alex, 25/10: "vamos testar o Baileys"). botd links itself
// as one of the phone's devices (Aparelhos conectados) through Baileys, the library that speaks WhatsApp
// Web's protocol, and keeps the connection open: messages arrive the moment they're sent, with no VM, no
// Matrix server and no browser. The Bots find, read and download from these chats with the same relay_*
// tools (a WhatsApp chat's id is its jid, "5511…@s.whatsapp.net", where Relay's start with "!"), and
// the message routines wake on them; sending is still the draft card, only on Enviar.
//
// Not an official API: WhatsApp may disconnect or ban a number that behaves like a robot, so botd never
// sends by itself, never marks anything read and doesn't show the account online (the phone keeps getting
// its notifications). The session (the device's keys) is a secret: it lives in its own folder on this
// Mac (mode 700), never in the database nor on the iPhone. Linking is a card with the QR (or a pairing
// code typed on the phone), the same card as signing in to WhatsApp Web.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, renameSync, statSync, createWriteStream } from "node:fs";
import { join, relative, sep } from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { encode as qrEncode } from "uqr";
import type { WASocket, WAMessage, proto as Proto } from "@whiskeysockets/baileys";
import { dataDir } from "./platform.ts";
import { untrusted } from "./untrusted.ts";
import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { backToWork } from "./store.ts";
import type { DraftFile } from "./drafts.ts";
import type { Incoming } from "./relay-watch.ts";
import type { RelayChat } from "./relay.ts";
export { WHATSAPP_CONNECT_DESCRIPTION } from "./whatsapp-text.ts";

export type WaChat = { id: string; name: string; last: number; group: boolean };
export type WaFile = { name: string; size: number; mime: string; seconds?: number };
export type WaMsg = { id: string; ts: number; from: string; who: string; me: boolean; text: string; kind?: "image" | "video" | "audio" | "document" | "sticker"; file?: WaFile; raw?: string };

/** A chat id that is WhatsApp's own (a jid), not Relay's ("!room:relay.local"). */
export const isWhatsAppId = (id: string) => /^[^!]\S*@(s\.whatsapp\.net|g\.us|lid)$/.test(String(id));

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const when = (ts: number) => ts ? new Date(ts).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
const kb = (n: number) => n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;
const digitsOf = (jid: string) => jid.replace(/[:@].*$/, "");

/** Messages kept per chat, and chats kept: enough to read a day back, small on disk. */
const PER_CHAT = 300, CHATS = 2000;

// ───────── a QR as a picture (the card shows a PNG, like the one cropped from WhatsApp Web) ─────────

/** The QR of `text` as a PNG data URL: black modules on white, 8 px each, with the quiet border. */
export function qrPng(text: string, scale = 8, border = 4): string {
  const q = qrEncode(text, { ecc: "M", border: 0 });
  const n = q.size + border * 2, w = n * scale;
  const rows: Buffer[] = [];
  for (let y = 0; y < w; y++) {
    const row = Buffer.alloc(1 + w, 255);   // filter byte 0, then one gray byte per pixel
    row[0] = 0;
    const my = Math.floor(y / scale) - border;
    for (let x = 0; x < w; x++) {
      const mx = Math.floor(x / scale) - border;
      if (my >= 0 && mx >= 0 && my < q.size && mx < q.size && q.data[my][mx]) row[1 + x] = 0;
    }
    rows.push(row);
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(w, 4); ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

// ───────── what a WhatsApp message says ─────────

type Baileys = typeof import("@whiskeysockets/baileys");
let lib: Baileys | null = null;
async function baileys(): Promise<Baileys> { return lib ??= await import("@whiskeysockets/baileys"); }

/** The message as botd keeps it, or null for what isn't a message to read (reactions, edits, deletes, polls' votes…). */
export function readMessage(m: WAMessage, normalize: (c: Proto.IMessage | null | undefined) => Proto.IMessage | undefined, raw: (m: WAMessage) => string): WaMsg | null {
  const c = normalize(m.message);
  if (!c || !m.key?.id || !m.key.remoteJid) return null;
  if (c.reactionMessage || c.protocolMessage || c.pollUpdateMessage || c.senderKeyDistributionMessage && Object.keys(c).length === 1) return null;
  const me = !!m.key.fromMe;
  const from = me ? "me" : String(m.key.participant || m.key.remoteJid);
  const who = me ? "Você" : String(m.pushName || digitsOf(from));
  const ts = Number(m.messageTimestamp ?? 0) * 1000 || Date.now();
  const base = { id: m.key.id, ts, from, who, me };
  const text = c.conversation || c.extendedTextMessage?.text || "";
  if (text) return { ...base, text };
  const media = c.imageMessage ? ["image", c.imageMessage] as const : c.videoMessage ? ["video", c.videoMessage] as const
    : c.audioMessage ? ["audio", c.audioMessage] as const : c.documentMessage ? ["document", c.documentMessage] as const
    : c.stickerMessage ? ["sticker", c.stickerMessage] as const : null;
  if (media) {
    const [kind, x] = media as [WaMsg["kind"], Record<string, any>];
    const mime = String(x.mimetype ?? "application/octet-stream").split(";")[0];
    const ext = /\/(ogg|mpeg|mp4|jpeg|png|webp|pdf|quicktime)/.exec(mime)?.[1]?.replace("mpeg", "mp3").replace("jpeg", "jpg").replace("quicktime", "mov") ?? "";
    const named = String(x.fileName ?? "").replace(/[/\\:*?"<>|]/g, "_").slice(0, 120);
    const name = named || `${kind}-${m.key.id.replace(/\W/g, "").slice(0, 10)}${ext ? `.${ext}` : ""}`;
    const file: WaFile = { name, size: Number(x.fileLength ?? 0), mime, ...(x.seconds ? { seconds: Number(x.seconds) } : {}) };
    return { ...base, text: String(x.caption ?? ""), kind, file, raw: raw(m) };
  }
  if (c.contactMessage) return { ...base, text: `[contato: ${c.contactMessage.displayName ?? ""}]` };
  if (c.locationMessage) return { ...base, text: `[localização: ${c.locationMessage.degreesLatitude}, ${c.locationMessage.degreesLongitude}]` };
  if (c.pollCreationMessage || c.pollCreationMessageV3) return { ...base, text: `[enquete: ${(c.pollCreationMessage ?? c.pollCreationMessageV3)?.name ?? ""}]` };
  return null;
}

/** One message as a line, like relay_read's: text, or the attachment with what relay_download needs. */
export function waLine(m: WaMsg): string {
  let body = m.text;
  if (m.kind && m.file) {
    const bits = [m.kind === "audio" && m.file.seconds ? `audio ${mmss(m.file.seconds)}` : m.kind, m.file.name, m.file.size ? kb(m.file.size) : "", `id ${m.id}`].filter(Boolean);
    body = `[${bits.join(" · ")}]${m.text ? ` "${m.text.slice(0, 500)}"` : ""}`;
  }
  return `${when(m.ts)} · ${m.who}: ${body.slice(0, 1000)}`;
}

// ───────── the link: one WhatsApp account per Mac ─────────

type Listener = (m: Incoming) => void;
export type WaDeps = {
  dir: string;
  /** Opens a socket (tests hand a fake one). */
  socket?: (auth: unknown) => Promise<WASocket>;
  now?: () => number;
};

export class WhatsAppLink {
  sock: WASocket | null = null;
  status: "off" | "connecting" | "open" = "off";
  /** The QR the phone should scan now (while linking), and when it changed. */
  qr: string | null = null;
  lastError: string | null = null;
  chats = new Map<string, WaChat>();
  msgs = new Map<string, WaMsg[]>();
  names = new Map<string, string>();
  private listeners = new Set<Listener>();
  private changed = new Set<() => void>();
  private stopping = false;
  private retries = 0;
  private saveTimer: NodeJS.Timeout | null = null;
  private deps: WaDeps;

  constructor(deps: Partial<WaDeps> = {}) {
    this.deps = { dir: join(dataDir(), "whatsapp"), ...deps };
    this.load();
  }

  private get authDir() { return join(this.deps.dir, "session"); }
  /** A file with nothing secret in it that the apps look for ("Conectado" in Conectar apps): creds.json exists
   *  before the phone scans, and holds keys. Written when the link is open, gone with the session. */
  private get mark() { return join(this.deps.dir, "linked"); }
  private forget() { rmSync(this.authDir, { recursive: true, force: true }); rmSync(this.mark, { force: true }); }
  /** Linked to a phone (the session says who it is): it reconnects by itself, no QR. */
  linked(): boolean {
    try { return !!JSON.parse(readFileSync(join(this.authDir, "creds.json"), "utf8"))?.me?.id; } catch { return false; }
  }
  onMessage(l: Listener) { this.listeners.add(l); return () => this.listeners.delete(l); }
  /** Called on every change of status or QR (the linking card follows them). */
  onChange(l: () => void) { this.changed.add(l); return () => this.changed.delete(l); }
  private ping() { for (const l of this.changed) { try { l(); } catch { /* a card gone */ } } }

  async start() {
    if (this.sock || this.status === "connecting") return;
    this.stopping = false;
    this.status = "connecting"; this.ping();
    try {
      const b = await baileys();
      mkdirSync(this.authDir, { recursive: true, mode: 0o700 });
      const { state, saveCreds } = await b.useMultiFileAuthState(this.authDir);
      const sock = this.deps.socket ? await this.deps.socket(state) : await this.open(b, state);
      this.sock = sock;
      sock.ev.on("creds.update", saveCreds);
      sock.ev.on("connection.update", (u) => this.update(u));
      sock.ev.on("messages.upsert", ({ messages, type }) => this.arrived(messages, type === "notify"));
      sock.ev.on("messaging-history.set", ({ chats, contacts, messages }) => {
        for (const c of contacts ?? []) this.name(c.id, c.name || c.notify || c.verifiedName);
        for (const c of chats ?? []) this.chat(String(c.id), c.name ?? undefined, Number(c.conversationTimestamp ?? 0) * 1000);
        this.arrived(messages ?? [], false);
      });
      sock.ev.on("contacts.upsert", (list) => { for (const c of list) this.name(c.id, c.name || c.notify || c.verifiedName); });
      sock.ev.on("contacts.update", (list) => { for (const c of list) if (c.id) this.name(c.id, c.name || c.notify || c.verifiedName || undefined); });
      sock.ev.on("chats.upsert", (list) => { for (const c of list) this.chat(String(c.id), c.name ?? undefined, Number(c.conversationTimestamp ?? 0) * 1000); });
      sock.ev.on("groups.upsert", (list) => { for (const g of list) this.chat(g.id, g.subject); });
      sock.ev.on("groups.update", (list) => { for (const g of list) if (g.id && g.subject) this.chat(g.id, g.subject); });
    } catch (e) {
      this.sock = null; this.status = "off"; this.lastError = (e as Error).message; this.ping();
      console.error("whatsapp: couldn't start:", this.lastError);
      this.retry();
    }
  }

  private async open(b: Baileys, state: any): Promise<WASocket> {
    const logger = silentLogger();
    // The current WhatsApp Web version, from the internet: a slow network doesn't hold the card (the library's own is fine).
    const version = await Promise.race([b.fetchLatestBaileysVersion().then((v) => v.version), new Promise<undefined>((r) => setTimeout(() => r(undefined), 5_000).unref?.())]).catch(() => undefined);
    return b.makeWASocket({
      auth: { creds: state.creds, keys: b.makeCacheableSignalKeyStore(state.keys, logger as never) },
      logger: logger as never, ...(version ? { version } : {}),
      // A browser, not "Desktop": linking by phone number is WhatsApp Web's, and the phone refused the code
      // ("Não foi possível conectar o dispositivo") for a Desktop client (Alex, 26/10).
      browser: b.Browsers.macOS("Chrome"),
      // The phone keeps its notifications, and nobody sees "online" because of botd.
      markOnlineOnConnect: false, syncFullHistory: false,
      getMessage: async (key) => this.raw(String(key.remoteJid), String(key.id))?.message ?? undefined,
    });
  }

  private update(u: Partial<{ connection: string; qr: string; lastDisconnect: { error?: unknown } }>) {
    if (u.connection) console.log(`whatsapp: ${u.connection}${u.connection === "close" ? ` (${(u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode ?? "?"})` : ""}`);
    if (u.qr) { if (!this.qr) console.log("whatsapp: QR ready"); this.qr = u.qr; this.ping(); }
    if (u.connection === "open") {
      this.status = "open"; this.qr = null; this.retries = 0; this.lastError = null;
      if (this.linked()) try { writeFileSync(this.mark, new Date().toISOString()); } catch { /* the apps just won't say Conectado */ }
      this.ping();
    }
    if (u.connection === "close") {
      const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      this.sock = null; this.status = "off"; this.qr = null;
      if (code === 401) {
        // Unlinked on the phone (Aparelhos conectados › Desconectar) or by WhatsApp: the session is over.
        this.forget();
        this.lastError = "O WhatsApp desconectou este Mac (pelo celular, ou o próprio WhatsApp).";
        this.ping();
        return;
      }
      this.ping();
      if (this.stopping) return;
      // 515 right after scanning the QR: WhatsApp wants a fresh connection with the new session.
      if (code === 515) { void this.start(); return; }
      this.retry();
    }
  }

  private retry() {
    if (this.stopping || (!this.linked() && !this.linking)) return;
    const wait = Math.min(60_000, 2_000 * 2 ** Math.min(this.retries++, 5));
    setTimeout(() => void this.start(), wait).unref?.();
  }

  /** A card is waiting for the phone: reconnecting is fine before there's a session. */
  linking = false;

  async stop() {
    this.stopping = true;
    try { this.sock?.end(undefined); } catch { /* gone */ }
    this.sock = null; this.status = "off"; this.ping();
    this.flush();
  }

  /** A session that never got linked (a QR nobody scanned): gone, so the next card starts clean. */
  async resetUnlinked() {
    if (this.linked()) return;
    await this.stop();
    this.forget();
  }

  /** Forgets this Mac on the phone and the session here. */
  async unlink() {
    try { await this.sock?.logout(); } catch { /* offline: the session goes anyway */ }
    await this.stop();
    this.forget();
  }

  /** A pairing code for that number, to type on the phone instead of scanning (8 letters and digits). */
  async pairingCode(phone: string): Promise<string> {
    if (!this.sock) throw new Error("not connected");
    const digits = phone.replace(/\D/g, "");
    try {
      const code = await this.sock.requestPairingCode(digits);
      console.log(`whatsapp: pairing code asked for …${digits.slice(-4)}`);
      return code;
    } catch (e) { console.error(`whatsapp: pairing code refused for …${digits.slice(-4)}: ${(e as Error).message}`); throw e; }
  }

  // ── what arrives ──

  private arrived(list: WAMessage[], live: boolean) {
    if (!list.length) return;
    const b = lib;
    const norm = (c: Proto.IMessage | null | undefined) => (b ? b.normalizeMessageContent(c) : c ?? undefined) as Proto.IMessage | undefined;
    const raw = (m: WAMessage) => JSON.stringify(m, b?.BufferJSON.replacer);
    for (const wm of list) {
      const jid = String(wm.key?.remoteJid ?? "");
      if (!jid || /status@broadcast|@newsletter|@broadcast$/.test(jid)) continue;
      const m = readMessage(wm, norm, raw);
      if (!m) continue;
      const group = jid.endsWith("@g.us");
      // A direct chat is called by the person's name (as they saved theirs, or as you saved them).
      if (!group && !m.me && wm.pushName) this.name(jid, wm.pushName, true);
      const kept = this.msgs.get(jid) ?? [];
      if (kept.some((x) => x.id === m.id)) continue;
      kept.push(m); kept.sort((a, c) => a.ts - c.ts);
      this.msgs.set(jid, kept.slice(-PER_CHAT));
      this.chat(jid, undefined, m.ts);
      if (!live || m.me || m.kind === "sticker") continue;
      const chat = this.chatOf(jid)!;
      const incoming: Incoming = { room: jid, chat, group, sender: m.from, who: m.who, text: m.text, line: waLine(m), ts: m.ts, id: m.id };
      for (const l of this.listeners) { try { l(incoming); } catch { /* one routine's problem isn't the others' */ } }
    }
    this.save();
  }

  private name(jid: string | undefined | null, name: string | undefined | null, weak = false) {
    if (!jid || !name) return;
    if (weak && this.names.has(jid)) return;   // a saved contact's name wins over what they call themselves
    this.names.set(jid, name);
    this.save();
  }

  private chat(id: string, name?: string, last = 0) {
    if (!id || /status@broadcast|@newsletter|@broadcast$/.test(id)) return;
    const c = this.chats.get(id) ?? { id, name: "", last: 0, group: id.endsWith("@g.us") };
    if (name) c.name = name;
    if (last > c.last) c.last = last;
    this.chats.set(id, c);
    this.save();
  }

  /** A chat as relay_find_chat lists it. */
  chatOf(id: string): RelayChat | null {
    const c = this.chats.get(id);
    if (!c) return null;
    return { id, name: c.name || this.names.get(id) || digitsOf(id), network: "WhatsApp", last: c.last };
  }
  list(): RelayChat[] {
    return [...this.chats.keys()].map((id) => this.chatOf(id)!).sort((a, b) => b.last - a.last);
  }

  private raw(jid: string, id: string): WAMessage | null {
    const m = this.msgs.get(jid)?.find((x) => x.id === id);
    if (!m?.raw) return null;
    try { return JSON.parse(m.raw, lib?.BufferJSON.reviver) as WAMessage; } catch { return null; }
  }

  // ── on disk (the chats and their last messages; the session lives apart) ──

  private get storeFile() { return join(this.deps.dir, "messages.json"); }
  private load() {
    try {
      const j = JSON.parse(readFileSync(this.storeFile, "utf8")) as { chats?: WaChat[]; msgs?: Record<string, WaMsg[]>; names?: Record<string, string> };
      for (const c of j.chats ?? []) this.chats.set(c.id, c);
      for (const [k, v] of Object.entries(j.msgs ?? {})) this.msgs.set(k, v);
      for (const [k, v] of Object.entries(j.names ?? {})) this.names.set(k, v);
    } catch { /* first time */ }
  }
  private save() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flush(), 2_000);
    this.saveTimer.unref?.();
  }
  flush() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    try {
      mkdirSync(this.deps.dir, { recursive: true, mode: 0o700 });
      const chats = [...this.chats.values()].sort((a, b) => b.last - a.last).slice(0, CHATS);
      const keep = new Set(chats.map((c) => c.id));
      const tmp = `${this.storeFile}.tmp`;
      writeFileSync(tmp, JSON.stringify({ chats, msgs: Object.fromEntries([...this.msgs].filter(([k]) => keep.has(k))), names: Object.fromEntries(this.names) }), { mode: 0o600 });
      renameSync(tmp, this.storeFile);
    } catch { /* kept in memory */ }
  }

  // ── what the Bots do with it ──

  /** relay_read for a WhatsApp chat: the last `limit`, or a period (since/until), or before a message. */
  read(jid: string, o: { limit?: unknown; since?: number | null; until?: number | null; before?: unknown }): string {
    const all = this.msgs.get(jid) ?? [];
    const ranged = o.since != null || o.until != null || !!o.before;
    const cap = Math.min(Math.max(Number(o.limit) || (ranged ? 500 : 20), 1), 500);
    let list = all.filter((m) => (o.since == null || m.ts >= o.since) && (o.until == null || m.ts <= o.until));
    if (typeof o.before === "string" && o.before) { const i = list.findIndex((m) => m.id === o.before); if (i >= 0) list = list.slice(0, i); }
    const more = list.length > cap;
    const got = list.slice(-cap);
    if (!got.length) return ranged ? "No messages in this chat in that period (this Mac keeps the last ones of each chat since WhatsApp was linked)." : "No messages kept for this chat yet.";
    const notes: string[] = [];
    if (more) notes.push(`(${got.length} messages shown; there are older ones: relay_read again with before="${got[0].id}".)`);
    if (got.some((m) => m.kind && m.kind !== "sticker")) notes.push("Attachments: relay_download with the chat and their ids saves them in your folder (audio: transcribe true for the words).");
    return [untrusted("WhatsApp messages", got.map(waLine).join("\n")), ...notes].join("\n");
  }

  /** Saves one attachment to `dest` (the message must still be kept here). */
  async download(jid: string, id: string, dest: string): Promise<number> {
    const m = this.raw(jid, id);
    if (!m) throw new Error("this message isn't kept on this Mac anymore");
    const b = await baileys();
    const stream = await b.downloadMediaMessage(m, "stream", {}, { logger: silentLogger() as never, reuploadRequest: this.sock ? this.sock.updateMediaMessage : (async (x: WAMessage) => x) });
    await pipeline(stream as Readable, createWriteStream(dest));
    return statSync(dest).size;
  }

  /** Sends a text and files to a chat (only from a card you approved, or relay_send with Permitir tudo). */
  async send(jid: string, body: string, files: DraftFile[] = []) {
    if (!this.sock || this.status !== "open") throw new Error("O WhatsApp deste Mac não está conectado agora.");
    if (body.trim()) await this.sock.sendMessage(jid, { text: body });
    for (const f of files) {
      const big = f.size > 100 * 1024 * 1024;
      const content = !big && f.mime.startsWith("image/") ? { image: { url: f.path } }
        : !big && f.mime.startsWith("video/") ? { video: { url: f.path } }
        : { document: { url: f.path }, fileName: f.name, mimetype: f.mime };
      await this.sock.sendMessage(jid, content as never);
    }
  }
}

function silentLogger() {
  const log: Record<string, unknown> = { level: "silent" };
  for (const k of ["trace", "debug", "info", "warn", "error", "fatal"]) log[k] = () => {};
  log.child = () => log;
  return log;
}

/** The one link of this botd. */
export const whatsapp = new WhatsAppLink();
export const whatsappLinked = () => whatsapp.linked();

/** At botd's start: a Mac already linked connects again on its own. */
export function startWhatsApp() { if (whatsapp.linked()) void whatsapp.start(); }

// ───────── relay_download for a WhatsApp chat ─────────

export async function whatsappDownload(link: WhatsAppLink, jid: string, input: { ids?: unknown; transcribe?: unknown; into?: unknown }, workspace: string,
  hear?: (file: string) => Promise<string>): Promise<string> {
  const ids = (Array.isArray(input.ids) ? input.ids : [input.ids]).map((x) => String(x ?? "").trim()).filter(Boolean).filter((x, i, all) => all.indexOf(x) === i).slice(0, 30);
  if (!jid || !ids.length) return "Pass the chat's id and the attachments' ids (the \"id …\" in relay_read).";
  const chat = link.chatOf(jid)?.name ?? "chat";
  const folder = String(input.into ?? "").trim().replace(/\.\.+/g, "").replace(/^[/\\]+/, "") || join("WhatsApp", chat.replace(/[/\\:*?"<>|]/g, "_").slice(0, 60));
  const out: string[] = [];
  for (const id of ids) {
    const m = link.msgs.get(jid)?.find((x) => x.id === id);
    if (!m?.file) { out.push(`${id}: not an attachment kept on this Mac`); continue; }
    let dest = join(workspace, folder, m.file.name);
    for (let n = 2; existsSync(dest); n++) dest = join(workspace, folder, m.file.name.replace(/(\.\w+)?$/, ` (${n})$1`));
    try {
      mkdirSync(join(workspace, folder), { recursive: true });
      const size = await link.download(jid, id, dest);
      let line = `${relative(workspace, dest).split(sep).join("/")} (${m.kind}, ${kb(size)})`;
      if (input.transcribe === true && (m.kind === "audio" || m.kind === "video") && hear) {
        try { const words = await hear(dest); line += `\nTranscript: ${words ? untrusted("WhatsApp voice note", words) : "(no speech heard)"}`; }
        catch (e) { line += `\nNo transcript: ${(e as Error).message}. The file is there to listen to.`; }
      }
      out.push(line);
    } catch (e) { out.push(`${m.file.name}: couldn't download (${(e as Error).message})`); }
  }
  return `Saved in your folder:\n${out.join("\n")}`;
}

// ───────── linking: the QR card ─────────


/** whatsapp_connect: the linking card, until the phone links this Mac, the user dismisses it, or time runs out. */
/** One card at a time: asking again while one waits points to it. */
let linkingCard: Promise<string> | null = null;

/**
 * whatsapp_connect without holding the Bot: the card opens and waits by itself (QR, or a code by the phone
 * number); the Bot says one line and is free. When WhatsApp is linked, or doesn't answer, the Bot is woken
 * with what happened; a card closed or left to expire wakes nobody.
 */
export function linkWhatsAppInBackground(store: DataLayer, run: Run, bot: Bot, wake: (botId: string, conversationId: string, trigger: Message) => void,
  opts: Parameters<typeof requestWhatsAppLink>[4] = {}): string {
  const link = opts.link ?? whatsapp;
  if (link.linked() && link.status === "open") return "WhatsApp is already connected on this Mac. Say so in one line.";
  if (linkingCard) return "The WhatsApp card is already open in a chat, waiting. Tell the user in one line to finish it there; don't open another.";
  linkingCard = requestWhatsAppLink(store, run, bot, undefined, { ...opts, detached: true });
  void linkingCard.then((result) => {
    linkingCard = null;
    if (!/^WhatsApp is connected|^WhatsApp didn't answer/.test(result)) return;
    const cue = store.insert("messages", {
      conversation_id: run.conversation_id, author_kind: "system", author_bot_id: null, kind: "status",
      body: `[whatsapp_connect: ${result}]`, payload: { hidden: true, whatsapp_linked: true }, status: "done", client_id: null,
    } as never) as Message;
    wake(bot.id, run.conversation_id, cue);
  }, () => { linkingCard = null; });
  return "The WhatsApp card is open in the chat: a QR to scan from another phone's WhatsApp, or a code to type in by the phone number (the way from an iPhone). " +
    "Don't wait for it: tell the user in one line, and end your turn. You'll get a message when it's linked.";
}

export async function requestWhatsAppLink(store: DataLayer, run: Run, bot: Bot, signal?: AbortSignal,
  opts: { link?: WhatsAppLink; timeoutMs?: number; noQrMs?: number; detached?: boolean; answers?: (id: string, ms: number, signal?: AbortSignal) => Promise<Record<string, string> | null | "timeout"> } = {}): Promise<string> {
  const link = opts.link ?? whatsapp;
  if (link.linked() && link.status === "open") return "WhatsApp is already connected on this Mac. Say so in one line.";
  const { cardAnswer, LOGIN_WAIT_MS } = await import("./site-login.ts");
  const { WHATSAPP, phoneNumber, showCode } = await import("./qr-login.ts");
  const answers = opts.answers ?? (cardAnswer as never);
  const timeoutMs = opts.timeoutMs ?? LOGIN_WAIT_MS;
  const base = { site: "WhatsApp", host: "whatsapp.com", qr_login: "whatsapp-direct", scan: WHATSAPP.scan, phone_steps: WHATSAPP.phone!.steps };
  console.log("whatsapp: linking card opened");
  const card = store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status", body: "Conectar o WhatsApp",
    payload: { login: "waiting", ...base, stage: "starting" }, status: "done", client_id: null,
  } as never) as Message;
  if (!opts.detached) store.update("runs", run.id, { status: "waiting_user" });
  let shown: Record<string, unknown> = { stage: "starting" };
  const show = (p: Record<string, unknown>) => {
    const next = { ...shown, ...p };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    if (JSON.stringify(next) === JSON.stringify(shown)) return;
    shown = next;
    store.update("messages", card.id, { payload: { login: "waiting", ...base, ...shown } });
  };
  let phone = false, lastQr: string | null = null;
  // The connection is made again about once a minute while nobody links (WhatsApp's 408), and a code is
  // only good on the connection that asked for it: then a new code, on the card, by itself.
  let number: string | null = null, codeSock: unknown = null, renewing = false;
  const renewCode = async () => {
    if (renewing || !number) return;
    renewing = true;
    try { codeSock = link.sock; show({ stage: "code", code: showCode(await link.pairingCode(number)) }); }
    catch { show({ stage: "number", number_error: "O WhatsApp não deu o código agora. Tente de novo em alguns segundos." }); }
    finally { renewing = false; }
  };
  const follow = () => {
    if (link.qr && !phone && link.qr !== lastQr) { lastQr = link.qr; show({ stage: "qr", qr: qrPng(link.qr), why: undefined }); }
    if (phone && number && link.qr && link.sock && link.sock !== codeSock) void renewCode();
  };
  // A half-made session (a QR never scanned) starts over clean.
  await link.resetUnlinked();
  link.linking = true;
  const off = link.onChange(follow);
  await link.start();
  follow();
  const deadline = Date.now() + timeoutMs;
  // No QR in this long: WhatsApp isn't answering this Mac (the network, the library). The card says so
  // instead of waiting 15 minutes with nothing on it, and the turn goes on.
  const noQrBy = Date.now() + (opts.noQrMs ?? 45_000);
  let outcome: "done" | "dismissed" | "timeout" | "failed" = "timeout";
  try {
    let answer = answers(card.id, timeoutMs, signal);
    while (Date.now() < deadline && !signal?.aborted) {
      if (link.status === "open" && link.linked()) { outcome = "done"; break; }
      if (!lastQr && !phone && Date.now() > noQrBy) { outcome = "failed"; break; }
      let tick: ReturnType<typeof setTimeout> | undefined;
      const got = await Promise.race([answer.then((v) => ({ v })), new Promise<null>((r) => { tick = setTimeout(() => r(null), 1_000); })]);
      clearTimeout(tick);
      if (!got) continue;
      const v = got.v;
      if (v === "timeout") break;
      if (v === null || v.on_screen) { outcome = "dismissed"; break; }
      answer = answers(card.id, Math.max(1, deadline - Date.now()), signal);
      if (v.retry) { phone = false; number = null; lastQr = null; await link.stop(); link.linking = true; await link.start(); show({ stage: "starting", code: undefined, qr: undefined, why: undefined }); continue; }
      if (v.qr) { phone = false; number = null; lastQr = null; show({ stage: "qr", code: undefined, number_error: undefined }); follow(); continue; }
      if (typeof v.phone === "string") {
        const given = phoneNumber(v.phone);
        if (!given) { show({ stage: "number", number_error: "Esse número não parece completo. Use o código do país, como +55 11 98765-4321." }); continue; }
        phone = true; number = given; codeSock = null;
        show({ stage: "phone", qr: undefined, number_error: undefined });
        await renewCode();
      }
    }
  } finally {
    off();
    link.linking = false;
    if (!opts.detached) backToWork(store, run.id);
  }
  if (signal?.aborted && outcome === "timeout") outcome = "dismissed";
  const why = outcome === "failed" ? `O WhatsApp não respondeu a este Mac${link.lastError ? ` (${link.lastError})` : ""}. Confira a internet e tente de novo.` : undefined;
  store.update("messages", card.id, { payload: { login: outcome === "done" ? "done" : outcome === "dismissed" ? "dismissed" : outcome === "failed" ? "failed" : "expired", ...base, ...(why ? { why } : {}) } });
  console.log(`whatsapp: linking card ${outcome}`);
  if (outcome === "failed") { await link.stop(); return `WhatsApp didn't answer this Mac, so no QR came (${link.lastError ?? "no reply"}). Tell the user in one line, and to try again in a moment (whatsapp_connect).`; }
  if (outcome === "done") return "WhatsApp is connected on this Mac (as a linked device; you never saw the number or the code). Its chats are now in relay_find_chat. Say so in one line.";
  if (!link.linked()) await link.stop();
  return outcome === "dismissed" ? "The user closed the card without linking WhatsApp. Don't ask again unless they bring it up." : "Nobody linked WhatsApp in time. Say so in one line; whatsapp_connect again when they're ready.";
}
