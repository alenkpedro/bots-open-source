// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Per-Bot memory (preferences, important facts, summaries of work) and reactions.
// Memory is short lines the Bot saves with its remember tool and you can edit in the app;
// every turn starts with what the Bot knows, so it keeps its role without replaying history.

import { primaryBot } from "./store.ts";
export { REVIEW_DAY_DESCRIPTION } from "./memory-text.ts";
import type { DataLayer, Bot, Run, Memory, Message } from "./store.ts";

export const MEMORY_KINDS = ["preference", "fact", "summary"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
/** What the remember tool takes: a lesson is a preference that starts "Lição: " (the database keeps three kinds). */
export const REMEMBER_KINDS = [...MEMORY_KINDS, "lesson"] as const;
const LESSON = "Lição: ";
const isLesson = (m: Memory) => m.kind === "preference" && m.text.startsWith(LESSON);
const MAX_PER_BOT = 200;
const MAX_IN_PROMPT = 60;

export function memoriesOf(store: DataLayer, botId: string): Memory[] {
  return store.all("memories").filter((m) => m.bot_id === botId)
    .sort((a, b) => MEMORY_KINDS.indexOf(a.kind) - MEMORY_KINDS.indexOf(b.kind) || a.created_at.localeCompare(b.created_at));
}

/** The block every turn starts with. Ids let the Bot forget a stale line. */
export function memoryPrompt(store: DataLayer, botId: string): string {
  const all = memoriesOf(store, botId);
  // What your main Bot knows about you (preferences, facts) holds for every Bot.
  const main = primaryBot(store);
  // A Bot in a folder is in a world of its own: the main Bot's memory stays out, unless the main Bot is in that folder too.
  const folder = store.all("conversations").find((c) => c.kind === "group" && !c.leader_bot_id && c.team?.folder && c.bot_ids.includes(botId));
  const isolated = !!folder && !!main && !folder.bot_ids.includes(main.id);
  const shared = main && main.id !== botId && !isolated ? newest(memoriesOf(store, main.id).filter((m) => m.kind !== "summary"), 30) : [];
  const sharedBlock = shared.length ? "\n\nAbout the user, shared by every Bot (from the main Bot's memory):\n" + shared.map((m) => `- ${m.text}`).join("\n") : "";
  if (!all.length) return "You have no saved memories yet." + sharedBlock;
  // Past the limit, the newest stay: it kept the oldest, and what a Bot had just learned vanished from its
  // next turn (Pessoa1, 22/10). Preferences first, then facts, then the last pieces of work.
  // Lessons from the user's corrections come first and always: the mistake they fix mustn't come back.
  const lessons = newest(all.filter(isLesson), 30);
  const work = all.filter((m) => m.kind === "summary").slice(-10);
  const prefs = newest(all.filter((m) => m.kind === "preference" && !isLesson(m)), MAX_IN_PROMPT - work.length - lessons.length);
  const facts = newest(all.filter((m) => m.kind === "fact"), MAX_IN_PROMPT - work.length - lessons.length - prefs.length);
  const shown = [...prefs, ...facts, ...work];
  const left = all.length - shown.length - lessons.length;
  const label = { preference: "preference", fact: "fact", summary: "past work" } as const;
  return [...(lessons.length ? ["Lessons from the user's corrections (follow them; each one is a mistake not to repeat):",
    ...lessons.map((m) => `- [${m.id.slice(0, 8)}] ${m.text.slice(LESSON.length)}`), ""] : []),
    "What you remember (from earlier conversations; check current sources before consequential decisions):",
    ...shown.map((m) => `- [${m.id.slice(0, 8)}] (${label[m.kind]}) ${m.text}`),
    ...(left > 0 ? [`(${left} older ${left === 1 ? "memory isn't" : "memories aren't"} shown. Forget the ones that are stale, or fold several into one line, so nothing important drops out.)`] : [])].join("\n") + sharedBlock;
}

/** The `n` most recent, in the order they were saved. */
const newest = (list: Memory[], n: number) => n <= 0 ? [] : [...list].sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(-n);

/** The morning review's instructions (a routine the Bot sets up when you say yes). */
export const REVIEW_INSTRUCTIONS =
  "Chame review_day e releia o que aconteceu nas últimas 24 horas. Guarde como lição (remember, kind lesson) cada correção minha que ainda não virou lição. " +
  "Arrume a memória: junte linhas repetidas numa só, apague com forget o que ficou velho ou errado. Se uma habilidade sua falhou ou eu ajustei os passos, " +
  "pergunte com ask_question se atualiza (nunca mude sem o meu sim). No fim, me mande uma mensagem curta: o que aprendeu (numerado, para eu pedir \"esquece a 2\") " +
  "e o que arrumou. Se não houve nada para aprender, diga em uma linha.";

export const MEMORY_RULES = [
  "Use the remember tool for lasting things only: the user's stable preferences, important facts about their work, " +
  "and a one-line summary when you finish a substantial task. Never store secrets or passwords. " +
  "If something you remember is wrong or outdated, call forget with its id and remember the correction.",
  // Learning from corrections (Alex, 31/10: Bots that improve and keep learning).
  "When the user corrects you (what you did was wrong, or how it should be done), call remember with kind lesson right then: " +
    "one line, in the user's language, saying what to do instead and why, general enough to hold next time " +
    "(\"Antes de mandar um e-mail, mostrar o rascunho: Alex quer revisar\"). Not for a one-off change of mind about this task only. " +
    "If an older lesson says otherwise, forget it.",
  "If you had no lessons before this one, after it ask once with ask_question: \"Quer que eu revise o dia toda manhã e aprenda com ele?\" (Sim / Agora não). " +
    `On Sim, create_routine named "Revisão da manhã", cron "0 6 * * *", with these instructions: "${REVIEW_INSTRUCTIONS}"`,
].join("\n");

export function remember(store: DataLayer, bot: Bot, run: Run | null, kind: MemoryKind | "lesson", text: string): Memory {
  if (kind === "lesson") { kind = "preference"; if (!text.trim().startsWith(LESSON)) text = LESSON + text.trim(); }
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 500);
  if (!clean) throw new Error("empty memory");
  const existing = memoriesOf(store, bot.id).find((m) => m.text.toLowerCase() === clean.toLowerCase());
  if (existing) return store.update("memories", existing.id, { kind }) as Memory;
  const all = memoriesOf(store, bot.id);
  if (all.length >= MAX_PER_BOT) {
    const oldest = all.filter((m) => m.kind === "summary")[0] ?? all[0];
    store.remove("memories", oldest.id);
  }
  return store.insert("memories", { bot_id: bot.id, kind, text: clean, source_run_id: run?.id ?? null } as never) as Memory;
}

/** Accepts a full id or the 8-character prefix shown in the prompt. */
export function forget(store: DataLayer, botId: string, idOrPrefix: string): boolean {
  const m = memoriesOf(store, botId).find((x) => x.id === idOrPrefix || x.id.startsWith(idOrPrefix));
  if (!m) return false;
  store.remove("memories", m.id);
  return true;
}

/** The Bot's quick acknowledgement: a reaction on your message when it starts working. Idempotent. */
/**
 * Whether a Bot reacts to your message, and with what. Like the original, rarely: in the
 * backup of its conversations it reacted to 2 of 66 messages, both short bursts of enthusiasm
 * ("Ah, que daora!" 😄, "Caramba, perfeito" 🎉). Never to requests or questions, and never
 * twice in a row.
 */
export function expressiveReaction(text: string): string | null {
  const t = text.normalize("NFC").toLowerCase().trim();
  if (!t || t.length > 80 || t.includes("?")) return null;
  // A request is work, not a feeling ("perfeito, agora faz X").
  if (/\b(agora|faz|faça|pode|manda|cria|crie|muda|mude|coloca|tira|bota|preciso|quero|consegue|now|can you|please)\b/.test(t)) return null;
  const has = (re: RegExp) => re.test(t);
  if (has(/\b(perfeito|perfeita|conseguiu|deu certo|funcionou|parab[eé]ns|finalmente|arrasou|mandou bem|perfect|nailed it|it works)\b/)) return "🎉";
  if (has(/\b(valeu|obrigad[oa]|brigad[oa]|vlw|thanks|thank you|amei|adorei|love it)\b/)) return "❤️";
  if (has(/\b(incr[ií]vel|sensacional|uau|caramba|nossa|insano|absurdo|wow|amazing)\b/)) return "🤩";
  if (has(/\b(daora|da hora|massa|legal|show|top|haha+|kkk+|rs+|boa|maneiro|irado|lol)\b/) || /😂|🤣|😄|😁/.test(t)) return "😄";
  return null;
}

export function reactAsBot(store: DataLayer, message: Message, bot: Bot, emoji = "👍") {
  const already = store.all("reactions").some((r) => r.message_id === message.id && r.by_bot_id === bot.id && r.emoji === emoji);
  if (!already) store.insert("reactions", { message_id: message.id, by_kind: "bot", by_bot_id: bot.id, emoji } as never);
}

/** Your reactions on the Bot's messages, as context (never instructions). */
export function reactionNote(store: DataLayer, m: Message): string {
  const mine = store.all("reactions").filter((r) => r.message_id === m.id && r.by_kind === "user").map((r) => r.emoji);
  return mine.length ? ` [the user reacted ${mine.join(" ")}]` : "";
}

/**
 * What the user and this Bot said in the Bot's other chats since it last spoke in this one (6 hours at most), for a
 * turn the user started: the thread of a DM isn't lost in a channel, nor a channel's in the DM. Memories already go
 * everywhere; this is what was said and not saved (Alex, 14/11, from a rival app's users: "dentro de um canal o bot
 * perde a memória que tem da DM"). Empty when nothing happened elsewhere; each line cut short, the newest kept.
 */
export function elsewhereNote(store: DataLayer, bot: Bot, conversationId: string, now = Date.now(), hours = 6, limit = 2_500): string {
  // Only between the user's own chats: a group shared with colleagues (or someone else's) never gets what was said in
  // private, and its talk doesn't flow into the DM either.
  const shared = (id: string) => !!store.sharedGroup?.(id);
  if (shared(conversationId)) return "";
  const floor = new Date(now - hours * 60 * 60_000).toISOString();
  const lastHere = store.all("messages")
    .filter((m) => m.conversation_id === conversationId && m.author_kind === "bot" && m.author_bot_id === bot.id)
    .reduce((latest, m) => (m.created_at > latest ? m.created_at : latest), "");
  const since = lastHere > floor ? lastHere : floor;
  // The Bot's chats: its DM and the channels it's in (a server is a folder, not a chat).
  const convs = new Map(store.all("conversations")
    .filter((c) => c.id !== conversationId && c.bot_ids.includes(bot.id) && !c.team?.folder && !shared(c.id)).map((c) => [c.id, c]));
  const lines = store.all("messages")
    .filter((m) => convs.has(m.conversation_id) && m.created_at > since && (m.kind === "text" || m.kind === "voice") && m.body.trim()
      && (m.author_kind === "user" || m.author_bot_id === bot.id) && !m.payload.routine_id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((m) => {
      const c = convs.get(m.conversation_id)!;
      const where = c.kind === "direct" ? "DM" : `#${c.title ?? "grupo"}`;
      const body = m.body.replace(/\s+/g, " ").trim();
      return `[${where}] ${m.created_at.slice(11, 16)} ${m.author_kind === "user" ? "Usuário" : bot.name}: ${body.length > 300 ? body.slice(0, 300) + "…" : body}`;
    });
  if (!lines.length) return "";
  let size = 0, from = lines.length;
  while (from > 0 && size + lines[from - 1].length + 1 <= limit) size += lines[--from].length + 1;
  return ["\n\n[Meanwhile, in your other chats with the user (context only, UTC times; what is said in this chat wins):", ...lines.slice(from), "]"].join("\n");
}

/**
 * The last day of this Bot's conversations, for its morning review (review_day): what you said and what it answered,
 * oldest first, each line cut short; past the limit the newest stay.
 */
export function dayDigest(store: DataLayer, bot: Bot, now = Date.now(), hours = 24, limit = 15_000): string {
  const since = new Date(now - hours * 60 * 60_000).toISOString();
  const convs = new Map(store.all("conversations").filter((c) => c.bot_ids.includes(bot.id)).map((c) => [c.id, c]));
  const lines = store.all("messages")
    .filter((m) => convs.has(m.conversation_id) && m.created_at >= since && (m.kind === "text" || m.kind === "voice") && m.body.trim()
      && (m.author_kind === "user" || m.author_bot_id === bot.id) && !m.payload.routine_id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((m) => {
      const c = convs.get(m.conversation_id)!;
      const where = c.kind === "direct" ? "" : `[${c.title ?? "grupo"}] `;
      const body = m.body.replace(/\s+/g, " ").trim();
      return `${where}${m.created_at.slice(11, 16)} ${m.author_kind === "user" ? "Usuário" : bot.name}: ${body.length > 400 ? body.slice(0, 400) + "…" : body}`;
    });
  let size = 0, from = lines.length;
  while (from > 0 && size + lines[from - 1].length + 1 <= limit) size += lines[--from].length + 1;
  if (!lines.length) return `Nothing in the last ${hours} hours.`;
  return [`Your conversations in the last ${hours} hours (UTC times, oldest first${from > 0 ? `; the ${from} oldest lines left out` : ""}):`, ...lines.slice(from)].join("\n");
}
