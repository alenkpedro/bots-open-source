// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Drafts: a Bot never sends e-mail or messages by itself. It writes a draft card; you edit it and
// press Enviar (it goes from your Gmail, or through a connected app: send.ts), copy it, or discard
// it. The card is the approval: nothing leaves without your tap. The Bot sees the outcome.

import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { sendRoute } from "./send.ts";
import { messagingOn, findRelayChat, matchRelayChat, relayChatsCached, namedByUser, SENSITIVE, UNDO_MS, type RelayChat } from "./relay.ts";
import { cardAnswer } from "./site-login.ts";
import { statSync, realpathSync } from "node:fs";
import { resolve, basename, extname, sep } from "node:path";
import { homedir } from "node:os";

export type DraftChannel = "email" | "message";
/** A file the card sends along (WhatsApp, Gmail, iMessage). */
export type DraftFile = { name: string; path: string; size: number; mime: string };

const MIME: Record<string, string> = {
  ".txt": "text/plain", ".md": "text/markdown", ".json": "application/json", ".csv": "text/csv", ".html": "text/html",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".heic": "image/heic",
  ".pdf": "application/pdf", ".zip": "application/zip", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg",
};
const MAX_FILES = 10, MB = 1024 * 1024;
/** How big a file can go with a card: WhatsApp takes documents up to 2 GB; Gmail, 25 MB. */
export const maxDraftBytes = (channel: string) => (channel === "email" ? 25 * MB : 2000 * MB);

/** The files a Bot named for its card: paths in its folder (or anywhere in your home), that exist.
 *  `tooBig` gets the ones over the limit (said to the Bot plainly: it used to hear "not found"). */
export function draftFiles(list: unknown, workspace?: string, maxBytes = 2000 * MB, tooBig: string[] = []): DraftFile[] {
  if (!Array.isArray(list)) return [];
  const home = realpathSync(homedir());
  const out: DraftFile[] = [];
  for (const item of list.slice(0, MAX_FILES)) {
    if (typeof item !== "string" || !item.trim()) continue;
    try {
      // "/workspace/x" is the same folder seen from the Bots' computer.
      const path = item.trim().replace(/^~(?=\/)/, home).replace(/^\/workspace(?=\/|$)/, workspace ?? "/workspace");
      const real = realpathSync(resolve(workspace ?? home, path));
      const st = statSync(real);
      if (!st.isFile() || !(real + sep).startsWith(home + sep)) continue;
      if (st.size > maxBytes) { tooBig.push(`${basename(real)} (${Math.round(st.size / MB)} MB)`); continue; }
      if (out.some((f) => f.path === real)) continue;
      out.push({ name: basename(real), path: real, size: st.size, mime: MIME[extname(real).toLowerCase()] ?? "application/octet-stream" });
    } catch { /* not there */ }
  }
  return out;
}

export type DraftStatus = "pending" | "send_requested" | "sent" | "failed" | "copied" | "discarded";

export function proposeDraft(store: DataLayer, run: Run, bot: Bot, d: { channel: DraftChannel; to?: string; subject?: string; body: string; note?: string; open?: string; tool?: unknown; arguments?: unknown; relay_chat?: unknown; via?: unknown; files?: unknown; account?: unknown }, workspace?: string): string {
  // Where to paste it (a Discord or Slack channel, a WhatsApp chat): the card copies the text and opens it.
  const tooBig: string[] = [];
  const files = draftFiles(d.files, workspace, maxDraftBytes(d.channel), tooBig);
  // With WhatsApp on, a message for someone: their chat, if it's already in the list (no waiting).
  const cached = d.channel === "message" && !d.relay_chat && d.via !== "imessage" && !d.tool && d.to && messagingOn() ? matchRelayChat(relayChatsCached(), d.to) : null;
  const open = /^https:\/\/[^\s]{4,500}$/.test(d.open ?? "") ? d.open : undefined;
  const card = store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "draft",
    body: d.body.slice(0, 20_000),
    payload: { channel: d.channel, to: (d.to ?? "").slice(0, 300), subject: (d.subject ?? "").slice(0, 300), note: (d.note ?? "").slice(0, 300), draft_status: "pending", ...(open ? { open } : {}), ...(files.length ? { files } : {}),
      // How Enviar sends it for real (Gmail, or a connected app), when it can.
      ...(sendRoute(store, bot.id, d) ?? (cached ? relayRoute(cached) : {})) },
    status: "done", client_id: null,
  } as never);
  // A message for someone with no way to send it yet: with WhatsApp on, find their chat by name
  // ("Pessoa1 Exemplo (WhatsApp)") and give the card its Enviar. (linkRelayDrafts tries again later.)
  void linkRelayDraft(store, (card as Message).id);
  const missing = Array.isArray(d.files) ? d.files.length - files.length - tooBig.length : 0;
  return "Draft shown to the user as a card: they can edit it and press Enviar to send it, or discard it. Don't say it was sent. End your turn with one short line." +
    (files.length ? ` It carries ${files.map((f) => f.name).join(", ")}: they go with it.` : "") +
    (missing > 0 ? ` ${missing} file(s) weren't found (use paths in your folder) and aren't on the card.` : "") +
    (tooBig.length ? ` Too big for ${d.channel === "email" ? "e-mail (25 MB at most)" : "this message (2 GB at most)"}, left off the card: ${tooBig.join(", ")}.` +
      (d.channel === "email" ? " Offer a link instead (Google Drive, Frame.io)." : "") : "");
}

/** You said, in your own message, to send it ("manda pra Ana", "responde o João"), not to write or show it first. */
const SEND_WORDS = /\b(mand[aeo]|envi[aeo]|dispar[aeo]|respond[aeo]|encaminh[aeo]|send|reply|forward)\b/i;
const DRAFT_WORDS = /\b(rascunho|draft|escrev|redij|redig|sugir|sugest|prepar|me mostr|mostra antes|antes de mandar|antes de enviar|revis)/i;

/**
 * Mandar o que você pediu (Grok Bot 0.75.5, Alex 26/10): an e-mail (or an app's message, like Slack) you told the
 * Bot to send, with your own words and to someone you named, goes after 10 s with Desfazer, like relay_send; the
 * card shows it and turns "sent". Anything else is a card waiting for Enviar, as before: routines, what the Bot
 * decided by itself, "escreve um e-mail…", money, passwords and codes, or Ajustes › Aprovações turned off.
 * Desfazer leaves the draft on its card, so you can still edit and send it.
 */
export async function proposeDraftOrSend(store: DataLayer, run: Run, bot: Bot, d: Parameters<typeof proposeDraft>[3], workspace?: string,
  io: { undoMs?: number; wait?: (id: string, ms: number) => Promise<Record<string, string> | null | "timeout">; route?: Record<string, unknown> | null } = {}): Promise<string> {
  const route = io.route !== undefined ? io.route : d.channel === "email" || d.tool ? sendRoute(store, bot.id, d) : null;
  const trigger = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  const asked = trigger?.author_kind === "user" ? trigger.body ?? "" : "";
  const to = (d.to ?? "").trim();
  const who = /^(.+?)\s*<[^>]+>$/.exec(to)?.[1]?.replace(/["']/g, "") ?? to;
  const ordered = !!route && route.send_via !== "relay" && store.settings().auto_review_rules?.direct_orders !== false && !!asked &&
    SEND_WORDS.test(asked) && !DRAFT_WORDS.test(asked) && !SENSITIVE.test(`${d.subject ?? ""}\n${d.body}`) && !!to &&
    (asked.toLowerCase().includes(to.toLowerCase()) || namedByUser(store, run, who));
  const said = proposeDraft(store, run, bot, d, workspace);
  if (!ordered) return said;
  const card = store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.kind === "draft" && m.author_bot_id === bot.id).at(-1);
  if (!card) return said;
  const place = `${who}${route!.send_label ? ` (${route!.send_label})` : ""}`;
  const what = d.subject?.trim() || d.body.trim();
  const line = store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "system", author_bot_id: null, kind: "status",
    body: `Enviado para ${place} · “${what.length > 120 ? what.slice(0, 119) + "…" : what}”`,
    payload: { draft_sent: { draft: card.id }, sent_undo: { place, until: new Date(Date.now() + (io.undoMs ?? UNDO_MS)).toISOString() } }, status: "done", client_id: null,
  } as never) as Message;
  const undo = await (io.wait ?? cardAnswer)(line.id, io.undoMs ?? UNDO_MS);
  const lineNow = store.get("messages", line.id);
  if (undo && undo !== "timeout" && undo.undo) {
    store.update("messages", line.id, { body: `Envio desfeito: o rascunho para ${who} ficou no cartão.`, payload: { ...lineNow?.payload, sent_undo: null, undone: true } } as never);
    return `The user undid it with Desfazer: nothing was sent to ${who}. The draft stays on its card for them to edit or send. Say so in one line.`;
  }
  store.update("messages", line.id, { payload: { ...lineNow?.payload, sent_undo: null } } as never);
  // Enviar pressed or the card discarded meanwhile: theirs wins.
  const now = store.get("messages", card.id);
  if (now?.payload?.draft_status !== "pending") return said;
  store.update("messages", card.id, { payload: { ...now.payload, draft_status: "send_requested", auto_sent: true } } as never);
  return `Sending it to ${who} through ${route!.send_label ?? route!.send_via}, as the user asked; the card will show it sent. Say it in one short line; don't send it again.`;
}

const relayRoute = (chat: RelayChat) => ({ send_via: "relay", send_label: chat.network, relay_chat: chat.id });

/** Gives a pending message card its WhatsApp chat, when it has none and one chat matches its "Para". */
export async function linkRelayDraft(store: DataLayer, id: string, find: (to: string) => Promise<RelayChat | null> = findRelayChat): Promise<boolean> {
  const m = store.get("messages", id);
  const p = m?.payload as Record<string, unknown> | undefined;
  if (!m || m.kind !== "draft" || !p || p.channel !== "message" || p.send_via || p.draft_status !== "pending" || !p.to || !messagingOn()) return false;
  const chat = await find(String(p.to)).catch(() => null);
  const now = store.get("messages", id);
  if (!chat || !now || now.payload?.send_via || now.payload?.draft_status !== "pending") return false;
  store.update("messages", id, { payload: { ...now.payload, ...relayRoute(chat) } } as never);
  return true;
}

/** At start and every minute: cards from the last two days still without a way to send (botd restarted, WhatsApp connected later). */
export function linkRelayDrafts(store: DataLayer): () => void {
  const pass = () => {
    if (!messagingOn()) return;
    const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
    for (const m of store.all("messages")) if (m.kind === "draft" && m.created_at > since) void linkRelayDraft(store, m.id);
  };
  pass();
  const t = setInterval(pass, 60_000);
  t.unref?.();
  return () => clearInterval(t);
}

/** How a draft reads in the Bot's history. */
export function draftNote(m: Message): string {
  const p = m.payload as Record<string, string>;
  const what = p.channel === "email" ? `e-mail to ${p.to || "?"}${p.subject ? ` ("${p.subject}")` : ""}` : `message${p.to ? ` to ${p.to}` : ""}`;
  const outcome = { pending: "waiting for the user", send_requested: "the user approved it; sending", sent: p.send_via ? `the user approved it and it was sent through ${p.send_label ?? p.send_via}` : "the user sent it (from Mail)",
    failed: `the user approved it but sending failed (${p.send_error ?? "unknown error"})`, copied: "the user copied it to send elsewhere", discarded: "the user discarded it" }[p.draft_status as DraftStatus] ?? p.draft_status;
  return `[I drafted an ${what} — ${outcome}]\n${m.body}`;
}
