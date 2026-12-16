// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bots' chats: WhatsApp linked straight to this Mac (whatsapp.ts). The Bots find a chat, read its
// messages (a whole day, page by page), download attachments and hear voice notes; sending goes from a
// draft card's Enviar (send.ts), or straight when you ordered it, with Desfazer (relaySendNow).
// Relay (a Matrix bridge for WhatsApp, Telegram and Signal) used to be here too; it left on 28/10 (Alex:
// WhatsApp links straight now). The tools keep their relay_* names: routines and memories use them.

import { spawn } from "node:child_process";
import type { DraftFile } from "./drafts.ts";
import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { binPath } from "./platform.ts";
import { VOICE_URL } from "./voice.ts";
import { untrusted } from "./untrusted.ts";
import { cardAnswer } from "./site-login.ts";
import { whatsapp, whatsappLinked, isWhatsAppId, whatsappDownload } from "./whatsapp.ts";

/** The Bots have chats to read: WhatsApp linked straight to this Mac (whatsapp.ts). */
export function messagingOn(): boolean { return whatsappLinked(); }

/** A chat id from Relay ("!…:relay.local"), in an old routine or card: Relay is gone. */
export const relayGone = (id: string) => /^!/.test(String(id));
const GONE = "That chat was in Relay, which isn't part of the Bots anymore. Find it again with relay_find_chat (now WhatsApp, linked straight) and use the new id.";
const OFF = "WhatsApp isn't connected. Connect it with whatsapp_connect (a card in the chat: a QR, or a code by the phone number).";

export type RelayChat = { id: string; name: string; network: string; last: number };

export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const when = (ts: number) => ts ? new Date(ts).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";

/** The one chat whose name matches a card's "Para" ("Pessoa1 Exemplo (WhatsApp)" → Pessoa1 Exemplo on WhatsApp); null if none or several. */
export async function findRelayChat(to: string): Promise<RelayChat | null> {
  return matchRelayChat(whatsapp.list(), to);
}

/** The same, in a list already loaded (the cache): no waiting. */
export function matchRelayChat(all: RelayChat[], to: string): RelayChat | null {
  const net = /\(([^)]+)\)\s*$/.exec(to)?.[1];
  const name = fold(to.replace(/\([^)]*\)\s*$/, "").trim());
  if (name.length < 2) return null;
  const chats = all.filter((c) => !net || fold(c.network) === fold(net));
  const exact = chats.filter((c) => fold(c.name) === name);
  if (exact.length === 1) return exact[0];
  const partial = chats.filter((c) => fold(c.name).includes(name) || name.includes(fold(c.name)));
  return partial.length === 1 ? partial[0] : null;
}

/** The chats already loaded (for a card's label without waiting). */
export function relayChatsCached(): RelayChat[] { return whatsapp.list(); }

/** relay_find_chat: chats whose name has these words (or the most recent ones, with no words). */
export async function relayFindChat(query: string, network?: string): Promise<string> {
  if (!whatsappLinked()) return OFF;
  const q = fold(query.trim());
  const hits = whatsapp.list().sort((a, b) => b.last - a.last)
    .filter((c) => (!q || fold(c.name).includes(q)) && (!network || fold(c.network) === fold(network))).slice(0, 15);
  if (!hits.length) return `No WhatsApp chat matches "${query}".`;
  // Chat names are set by other people (a group's name): in the envelope like their messages.
  return untrusted("WhatsApp chats", hits.map((c) => `[${c.id}] ${c.name} · ${c.network} · last ${when(c.last)}`).join("\n")) +
    "\nTo read one: relay_read with its id. To send something: propose_draft with channel 'message', to (the chat's name) and relay_chat (its id); the user sends it from the card.";
}

/** "2026-10-19" or "2026-10-19T14:00" (this Mac's time, or with an offset) → ms; a bare date as `until` runs to the end of that day. */
export function relayWhen(s: unknown, end = false): number | null {
  const t = String(s ?? "").trim();
  if (!t) return null;
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (day) return new Date(+day[1], +day[2] - 1, +day[3] + (end ? 1 : 0)).getTime() - (end ? 1 : 0);
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? null : ms;
}

export type RelayReadOptions = { limit?: unknown; since?: unknown; until?: unknown; before?: unknown };

/**
 * relay_read: a chat's messages, oldest first. With no range, the last `limit` (20); with since/until
 * (a day, or a date and time) or before (a message id), every message in it, up to 500 a call, with
 * where to go on when there are more.
 */
export async function relayRead(chatId: string, o: RelayReadOptions = {}): Promise<string> {
  if (relayGone(chatId)) return GONE;
  if (!isWhatsAppId(chatId)) return "That isn't a chat id: find it with relay_find_chat.";
  if (!whatsappLinked()) return OFF;
  const since = relayWhen(o.since), until = relayWhen(o.until, true);
  if ((o.since && since === null) || (o.until && until === null)) return "since/until: use a date like 2026-10-19 or a date and time like 2026-10-19T14:00.";
  return whatsapp.read(chatId, { limit: o.limit, since, until, before: o.before });
}

// ── attachments ─────────────────────────────────────────────

/** An audio file → 16 kHz mono PCM (ffmpeg), for the voice server's ear. */
function toPcm(file: string): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const p = spawn("ffmpeg", ["-v", "error", "-i", file, "-f", "s16le", "-ac", "1", "-ar", "16000", "-"], { env: { ...process.env, PATH: binPath() }, windowsHide: true });
    const out: Buffer[] = [];
    let err = "";
    p.stdout.on("data", (b: Buffer) => out.push(b));
    p.stderr.on("data", (b: Buffer) => { err += b; });
    p.on("error", () => fail(new Error("ffmpeg isn't installed on this Mac")));
    p.on("close", (code) => code === 0 ? ok(Buffer.concat(out)) : fail(new Error(`ffmpeg: ${err.trim().slice(0, 200) || code}`)));
  });
}

export type Hear = (pcm16k: Buffer) => Promise<string>;
/** The voice server takes up to a minute at a time: longer audio goes in 55-second pieces. */
export async function transcribe(file: string, hear: Hear = parakeetHearLong, pcm: (file: string) => Promise<Buffer> = toPcm): Promise<string> {
  const raw = await pcm(file);
  const piece = 16_000 * 2 * 55;
  const parts: string[] = [];
  for (let i = 0; i < raw.length; i += piece) parts.push((await hear(raw.subarray(i, i + piece))).trim());
  return parts.filter(Boolean).join(" ");
}
async function parakeetHearLong(pcm: Buffer): Promise<string> {
  const r = await fetch(`${VOICE_URL}/audio/transcriptions`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: new Uint8Array(pcm), signal: AbortSignal.timeout(60_000) });
  if (r.status === 501) throw new Error("transcription needs a Mac with Apple silicon");
  if (!r.ok) throw new Error(`the voice server answered ${r.status}`);
  return String(((await r.json()) as { text?: string }).text ?? "");
}

export type RelayDownloadContext = { workspace: string; store?: DataLayer; run?: Run; bot?: Bot; hear?: Hear; pcm?: (file: string) => Promise<Buffer>; hears?: () => Promise<boolean> };

/** Whether this Mac's voice server is up and can hear (its /health), without call-link's dependencies. */
async function earUp(): Promise<boolean> {
  try {
    const r = await fetch(`${VOICE_URL.replace(/\/v1$/, "")}/health`, { signal: AbortSignal.timeout(2000) });
    return r.ok && ((await r.json()) as { ear?: boolean }).ear === true;
  } catch { return false; }
}
/** Why there's no transcript, in words the Bot can pass on: "fetch failed" was all it said, every time (Pessoa1, 22/10). */
export const NO_EAR = "this Mac's local voice isn't installed or isn't running, and it's what writes audio down (the user installs it with “Instalar voz local” in the Mac app; it needs Apple silicon)";

/** relay_download: a chat's attachments (by the ids relay_read shows) into the Bot's folder. Audio can come back
 *  transcribed by this Mac's voice server. */
export async function relayDownload(chatId: string, input: { ids?: unknown; transcribe?: unknown; into?: unknown }, ctx: RelayDownloadContext): Promise<string> {
  if (relayGone(chatId)) return GONE;
  if (!isWhatsAppId(chatId)) return "That isn't a chat id: find it with relay_find_chat.";
  const ear = input.transcribe === true ? (ctx.hear ? true : await (ctx.hears ?? earUp)()) : false;
  return whatsappDownload(whatsapp, chatId, input, ctx.workspace, ear ? (file) => transcribe(file, ctx.hear, ctx.pcm) : undefined);
}

/** Sends one message to a chat (a draft you approved on its card, or one you ordered, after Desfazer's window). */
export async function relaySend(chatId: string, body: string, files: DraftFile[] = []): Promise<void> {
  if (relayGone(chatId)) throw new Error("esse chat era do Relay, que saiu dos Bots; peça ao Bot para achar a conversa no WhatsApp de novo");
  if (!whatsappLinked()) throw new Error("o WhatsApp não está conectado neste Mac");
  return whatsapp.send(chatId, body, files);
}

/** How long Desfazer stays on a message sent straight. */
export const UNDO_MS = 10_000;

/** Money, sign-ins and codes: never sent without the card, whatever the mode. */
export const SENSITIVE = /\b(senha|password|c[oó]digo|code|pix|cart[aã]o|cvv|boleto|token)\b|R\$\s?\d/i;

/** Whether the user named this chat in what they asked here lately (its name, or a word of it with 3+ letters).
 *  In a routine's run, its instructions are the user's words too: "posta no grupo X toda hora" names X
 *  (Pessoa2, 27/10: every post of his routine stopped on a card). */
export function namedByUser(store: DataLayer, run: Run, chatName: string): boolean {
  const since = Date.now() - 2 * 3600_000;
  const routine = run.routine_id ? store.get("routines", run.routine_id)?.instructions ?? "" : "";
  const said = fold([routine, ...store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_kind === "user" && Date.parse(m.created_at) > since)
    .map((m) => m.body)].join("\n").trim());
  const name = fold(chatName).replace(/[^\p{L}\p{N} ]/gu, " ").trim();
  if (!name || !said) return false;
  if (said.includes(name)) return true;
  return name.split(/\s+/).filter((w) => w.length >= 3 && !["grupo", "group", "chat", "the", "dos", "das", "com"].includes(w)).some((w) => new RegExp(`\\b${w}\\b`).test(said));
}

/**
 * relay_send: a text the user asked for, with its photos and files, goes straight to a chat they named,
 * and the chat gets a line saying what went where. Anything else goes back to the card (Pessoa1, 22/10:
 * "mandar a mensagem sozinho, sem o cartão"; Pessoa2, 27/10: with a photo it still asked every time).
 */
export async function relaySendNow(store: DataLayer, run: Run, bot: Bot, chatId: string, body: string,
  io: { find?: (id: string) => Promise<RelayChat | null>; send?: (id: string, text: string, files: DraftFile[]) => Promise<void>; undoMs?: number;
        wait?: (id: string, ms: number) => Promise<Record<string, string> | null | "timeout"> } = {}, files: DraftFile[] = []): Promise<string> {
  const text = body.trim();
  if (!text && !files.length) return "Nothing to send (the files weren't found: paths in your folder).";
  // Menos pedidos de ok (Iago, tela 3): what you ordered with your own words, to a place you named, goes on
  // its own with Desfazer for 10 s (Ajustes › Aprovações, on by default); what the Bot decided by itself
  // still asks, unless you turned that off. Money, passwords and codes always go through the card.
  const rules = store.settings().auto_review_rules ?? {};
  if (SENSITIVE.test(text)) return "Not sent: money, passwords and codes always go through the card. Write it with propose_draft.";
  const chat = io.find ? await io.find(chatId) : relayChatsCached().find((c) => c.id === chatId) ?? await relayChatInfo(chatId);
  if (!chat) return relayGone(chatId) ? GONE : "No such chat. Find it with relay_find_chat.";
  const ordered = rules.direct_orders !== false && namedByUser(store, run, chat.name);
  if (!ordered && rules.ask_own !== false) return `Not sent: the user didn't tell you, with their own words, to send it to "${chat.name}". Write it with propose_draft so they approve it on the card.`;
  const place = `${chat.name}${chat.network && chat.network !== "Relay" ? ` (${chat.network})` : ""}`;
  const attached = files.length === 1 ? files[0].name : files.length ? `${files.length} arquivos` : "";
  const said = [text && `“${text.length > 120 ? text.slice(0, 119) + "…" : text}”`, attached].filter(Boolean).join(" + ");
  const line = store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "system", author_bot_id: null, kind: "status",
    body: `Enviado no ${place} · ${said}`,
    payload: { relay_sent: { chat: chatId }, sent_undo: { place, until: new Date(Date.now() + (io.undoMs ?? UNDO_MS)).toISOString() } }, status: "done", client_id: null,
  } as never) as Message;
  // Desfazer on the line answers like a card (the app's private channel): then nothing goes.
  const undo = await (io.wait ?? cardAnswer)(line.id, io.undoMs ?? UNDO_MS);
  const now = store.get("messages", line.id);
  if (undo && undo !== "timeout" && undo.undo) {
    store.update("messages", line.id, { body: `Envio desfeito: não foi para ${place}.`, payload: { ...now?.payload, sent_undo: null, undone: true } } as never);
    return `The user undid it with Desfazer: nothing was sent to ${chat.name}. Say so in one line and don't send it again.`;
  }
  await (io.send ?? relaySend)(chatId, text, files);
  store.update("messages", line.id, { payload: { ...now?.payload, sent_undo: null } } as never);
  return `Sent to ${chat.name}. Say it in one short line; don't send it again.`;
}

/** Its name and network, for the card ("WhatsApp"). */
export async function relayChatInfo(chatId: string): Promise<RelayChat | null> {
  return isWhatsAppId(chatId) ? whatsapp.chatOf(chatId) : null;
}

export const RELAY_RULE =
  "WhatsApp is connected (the user's own, linked straight to this Mac): relay_find_chat finds a chat by name, relay_read reads its last messages " +
  "(or a whole period with since/until, e.g. since 2026-10-19 until 2026-10-19), relay_download saves attachments in your folder (transcribe: true for voice notes). " +
  "To send something there, write it with propose_draft (channel 'message', to the chat's name, relay_chat its id; files: the paths of files to attach): the user approves and sends it from the card, files included. Never claim you sent it. " +
  "When the user told you, with their own words, to send something to a chat they named (\"manda no grupo X: …\", or a routine whose instructions say to post there), send it with relay_send, photos and files included (files: their paths): it goes after 10 s, with Desfazer for them. When they asked you to write, draft, suggest or show it, it's a propose_draft card, never relay_send.";
