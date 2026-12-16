// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Who answers a group message that names nobody with "@". Before, every member woke up and they
// spoke one at a time, each deciding only on its turn whether to stay quiet: slow, and the ones it
// wasn't meant for still "worked". Now one quick read picks the members it concerns (named
// without "@", their role fits, a reply to one of them, everyone for a greeting); only those work,
// and at the same time. When it can't tell (no quick model), every member wakes as before.

import type { Judge } from "./reviewer.ts";
import { roleOf } from "./teams.ts";
import type { DataLayer, Bot, Conversation, Message } from "./store.ts";

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** "Davi, ..." or "e você, Júlia?": member names written as words, without "@". */
export function namedPlainly(members: Bot[], text: string): Bot[] {
  const t = ` ${norm(text)} `;
  return members.filter((b) => {
    const n = norm(b.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^\\p{L}\\p{N}_])${n}($|[^\\p{L}\\p{N}_])`, "u").test(t);
  });
}

/**
 * Members called by name, as you call someone: at the start ("Davi, corta isso", "Davi pode ver?"), after a
 * greeting ("oi Júlia") or at the end ("e você, Júlia?"). A name in the middle of the sentence ("pede para o
 * Davi revisar", "o corte que a Júlia fez") is about them, not for them: the quick read decides those. Any
 * name anywhere used to settle it, and only that Bot answered (Pessoa1, 22/10).
 */
export function calledByName(members: Bot[], text: string): Bot[] {
  const t = norm(text).replace(/[^\p{L}\p{N}\s,!?.:;]/gu, " ").replace(/\s+/g, " ").trim();
  return members.filter((b) => {
    const n = norm(b.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const start = new RegExp(`^(${GREETING}[\\s,!.]*)?(e |e ai |e voce,? )?${n}($|[\\s,!?:;.])`, "u");
    const end = new RegExp(`(,|\\be)\\s*(voce,?\\s*)?${n}[\\s!?.]*$`, "u");
    return start.test(t) || end.test(t) || listedAtStart(members, t).includes(b);
  });
}

/** "Davi e Júlia, …" / "Ana Luz, Davi: …": only names before the first comma or colon, each a member. */
function listedAtStart(members: Bot[], t: string): Bot[] {
  const head = /^([^,:!?]+(,[^,:!?]+)*?)\s*[:!?]|^([^,]+ e [^,]+),/.exec(t)?.[0]?.replace(/[,:!?]\s*$/, "") ?? "";
  const parts = head.split(/\s*,\s*|\s+e\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return [];
  const found = parts.map((p) => members.find((m) => norm(m.name) === p));
  return found.every(Boolean) ? found as Bot[] : [];
}

const GREETING = "(oi+|ola|opa|e ai|eai|fala|salve|bom dia|boa tarde|boa noite|hey|hi|hello|parabens|obrigad[oa]|valeu)";
/** Said to the group as a whole (a vocative): "pessoal", "galera", "time", "equipe", "todos"… */
const GROUP_WORD = "(pessoal|galera|gente|turma|time|equipe|todos|todas|everyone|guys|team|all)";
/** These hardly mean anything else, so they count without a comma ("pessoal vamos lá"). */
const CLEAR_GROUP_WORD = "(pessoal|galera|turma|everyone|guys)";

/**
 * A message to the whole group: a greeting, or the group called by name ("Pessoal, …", "…, time!",
 * "bom dia, equipe", "todo mundo", "vocês todos"). Only as a call at the start or the end: in the
 * middle of a sentence "todos", "time" or "vocês" are ordinary words ("revise todos os arquivos",
 * "vcs viram o vídeo?") and used to wake the whole team (Pessoa1, 19/10).
 */
export function toEveryone(text: string): boolean {
  const t = norm(text).replace(/[^\p{L}\p{N}\s,!?.:;-]/gu, " ").replace(/\s+/g, " ").trim();
  if (/\b(todo mundo|todos voces|voces todos|todos vcs|vcs todos|cada um de voces|all of you|todos os bots|voces dois|voces tres)\b/.test(t)) return true;
  // At the start: "Pessoal, …", "bom dia, time!", "Galera vamos"; the greeting alone too.
  if (new RegExp(`^(${GREETING}[\\s,!.]*)?(${GROUP_WORD}\\s*([,!:;.?]|$)|${CLEAR_GROUP_WORD}\\b)`).test(t)) return true;
  // At the end: "…, pessoal!", "obrigado, time".
  if (new RegExp(`(,\\s*${GROUP_WORD}|\\b${CLEAR_GROUP_WORD})[\\s!?.]*$`).test(t)) return true;
  // Said to several people: "sejam educados", "deem boas-vindas", "digam oi", "se apresentem".
  if (/\b(sejam|deem|digam oi|cumprimentem|se apresentem|apresentem se|recebam|boas[ -]?vindas)\b/.test(t)) return true;
  // A greeting alone ("bom dia!"); a thank-you alone isn't for everyone.
  return /^(oi+|ola|opa|e ai|eai|fala|salve|bom dia|boa tarde|boa noite|hey|hi|hello)[\s!?.,]*$/.test(t) || /^(tudo bem|como (voces|vcs) estao)[\s!?.,]*$/.test(t);
}

/**
 * Only an acknowledgement ("@Edu combinado", "valeu @Ana!", "perfeito, obrigado"): a Bot thanking
 * another doesn't wake it (they used to keep thanking each other).
 */
export function justThanks(text: string): boolean {
  const t = norm(text).replace(/@[\p{L}\p{N}_.-]+/gu, " ").replace(/[^\p{L}\p{N}\s?]/gu, " ").replace(/\s+/g, " ").trim();
  if (!t) return true;
  if (t.includes("?")) return false;
  const words = t.split(" ");
  if (words.length > 8) return false;
  const ACK = new Set(["combinado", "obrigado", "obrigada", "obg", "valeu", "vlw", "beleza", "blz", "perfeito", "otimo", "show", "fechado", "certo", "ok", "okay",
    "entendido", "anotado", "boa", "massa", "top", "legal", "joia", "tranquilo", "feito", "pode", "deixa", "comigo", "isso", "exato", "maravilha", "excelente",
    "thanks", "thank", "you", "great", "perfect", "got", "it", "sure", "nice", "e", "de", "nada", "muito", "mesmo", "pela", "ajuda", "ai", "aí", "ta", "tá", "bom", "entao", "então", "certinho", "recebido", "sim"]);
  return ACK.has(words[0]) && words.every((w) => ACK.has(w));
}

/** The quick read's prompt: the members, the last lines, the message; it answers with names. */
export function triagePrompt(store: DataLayer, conv: Conversation, members: Bot[], trigger: Message): string {
  const who = (b: Bot) => `- ${b.name}${roleOf(conv, b.id) ? ` (${roleOf(conv, b.id)})` : b.label ? ` (${b.label})` : ""}${b.description ? `: ${b.description.replace(/\s+/g, " ").slice(0, 140)}` : ""}`;
  const name = (m: Message) => (m.author_kind === "user" ? "Usuário" : store.get("bots", m.author_bot_id ?? "")?.name ?? "Bot");
  const recent = store.all("messages")
    // In a topic, its own lines; in the group, the group's (topics.ts).
    .filter((m) => m.conversation_id === conv.id && m.id !== trigger.id && m.kind === "text" && m.status === "done"
      && (m.thread_parent_id ?? null) === (trigger.thread_parent_id ?? null) && m.created_at <= trigger.created_at)
    .slice(-8).map((m) => `[${name(m)}]: ${m.body.replace(/\s+/g, " ").slice(0, 300)}`);
  const quoted = typeof trigger.payload?.reply_to === "string" ? store.get("messages", trigger.payload.reply_to) : undefined;
  return [
    "You route messages in a group chat between a user and their AI assistants (Bots). Decide which Bots should answer the user's latest message.",
    "A Bot answers when the message is meant for it: it's named (even without @), it's a reply to that Bot, it continues what that Bot was just doing with the user, or it asks for something that fits that Bot's role.",
    "A message to everyone (a greeting, \"pessoal\", a question for all) gets every Bot. Several Bots can answer when the message concerns several of them.",
    "If it fits nobody in particular, pick the one Bot best placed to answer. Never pick nobody.",
    "",
    "Bots in this group:", ...members.map(who),
    ...(recent.length ? ["", "Recent messages:", ...recent] : []),
    "",
    `Latest message from the user${quoted ? ` (replying to ${name(quoted)}: "${quoted.body.replace(/\s+/g, " ").slice(0, 200)}")` : ""}:`,
    trigger.body.slice(0, 2000),
    "",
    "Answer with only the names of the Bots that should answer, separated by commas. Nothing else.",
  ].join("\n");
}

/** The Bot ids that should answer, or null when it can't be told (everyone wakes, as before). */
export async function whoAnswers(store: DataLayer, conv: Conversation, trigger: Message, judge: Judge | null, timeoutMs = 20_000): Promise<Set<string> | null> {
  const members = conv.bot_ids.map((id) => store.get("bots", id)).filter((b): b is Bot => !!b);
  if (members.length < 2) return null;
  const quoted = typeof trigger.payload?.reply_to === "string" ? store.get("messages", trigger.payload.reply_to) : undefined;
  const plain = calledByName(members, trigger.body);
  if (plain.length) return new Set(plain.map((b) => b.id));
  if (quoted?.author_kind === "bot" && quoted.author_bot_id && conv.bot_ids.includes(quoted.author_bot_id)) return new Set([quoted.author_bot_id]);
  if (toEveryone(trigger.body)) return new Set(members.map((b) => b.id));
  if (!judge) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const answer = await judge(triagePrompt(store, conv, members, trigger), ctl.signal);
    const picked = namedPlainly(members, answer);
    return picked.length ? new Set(picked.map((b) => b.id)) : null;
  } catch {
    return null;
  } finally { clearTimeout(timer); }
}

/** What a teammate may react with: short acknowledgements, like people in a group chat. */
export const TEAM_EMOJIS = ["👋", "👍", "❤️", "🎉", "😂", "🔥", "👏", "🙌", "💪", "👀", "🤩", "😄", "🙏"];

/**
 * After a Bot says something in a group: which other members would react to it with an emoji, the
 * way people do in a group chat (👋 to a newcomer, 🎉 to news, 😂 to a joke). Usually nobody; one
 * quick read decides. Returns [botId, emoji] pairs (at most 3).
 */
export async function teammateReactions(store: DataLayer, conv: Conversation, message: Message, judge: Judge | null, timeoutMs = 20_000): Promise<Array<[string, string]>> {
  if (!judge || conv.kind !== "group" || message.kind !== "text" || !message.body.trim()) return [];
  const author = store.get("bots", message.author_bot_id ?? "");
  const others = conv.bot_ids.filter((id) => id !== message.author_bot_id).map((id) => store.get("bots", id)).filter((b): b is Bot => !!b);
  if (!author || !others.length) return [];
  const prompt = [
    "In a group chat between a user and their AI assistants (Bots), a Bot just wrote a message. Decide which of the other Bots would naturally react to it with one emoji, the way people in a group chat do:",
    "👋 to someone who just joined or said hi, 🎉/👏 to good news or a finished task, 😂 to something funny, ❤️/🙏 to thanks or kindness, 👍 to a plan they agree with, 🔥/💪 to something impressive.",
    "Most messages get no reaction: plain answers, questions, reports and long messages usually don't. React only when a person would. At most 3 Bots.",
    "",
    "Other Bots in the group:", ...others.map((b) => `- ${b.name}${roleOf(conv, b.id) ? ` (${roleOf(conv, b.id)})` : b.label ? ` (${b.label})` : ""}`),
    "",
    `Message from ${author.name}:`, message.body.slice(0, 1500),
    "",
    `Answer with one line per reacting Bot, "Name: emoji", using only these emoji: ${TEAM_EMOJIS.join(" ")}. If nobody would react, answer exactly: none`,
  ].join("\n");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const answer = await judge(prompt, ctl.signal);
    const out: Array<[string, string]> = [];
    for (const line of answer.split("\n")) {
      const [name, rest] = line.split(":");
      if (!rest) continue;
      const bot = namedPlainly(others, name)[0];
      const emoji = TEAM_EMOJIS.find((e) => rest.includes(e));
      if (bot && emoji && !out.some(([id]) => id === bot.id)) out.push([bot.id, emoji]);
    }
    return out.slice(0, 3);
  } catch { return []; } finally { clearTimeout(timer); }
}
