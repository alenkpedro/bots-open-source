// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Bots working together. Two ways:
//  - Groups (2 or more Bots in one conversation): "@Name" wakes that Bot. A message without any
//    mention goes to the members it concerns (group-triage.ts picks them), and a Bot it isn't
//    meant for stays quiet (NO_REPLY).
//    A Bot that writes "@Other" in its reply wakes that Bot too.
//  - message_bot, outside groups: the two Bots talk in a thread of their own (a 'pair'
//    conversation you can read but not write in). The sender's chat gets "Enviou mensagem para
//    X"; the other Bot's chat gets "N mensagens com Y". Both open the thread. The other Bot
//    answers in the thread, and its answer wakes the sender back where it wrote from.
// Every chained wake-up counts a hop; past MAX_HOPS Bots must answer the user themselves.

import { topicOf, topicNote } from "./topics.ts";
import { justThanks } from "./group-triage.ts";
import { expandSkill } from "./skills.ts";
import { isTeam, isFolder, teamPrompt, teamsSummary, folderOf, folderDir, resolvePastedIds } from "./teams.ts";
import { primaryBot, withOrigin, type DataLayer, type Run, type Bot, type Message, type Conversation } from "./store.ts";
import { groupPeopleRule, personLabel, sharedGroupOf } from "./shared-groups.ts";

export const MAX_HOPS = 4;
export const SILENT = "NO_REPLY";

export type Enqueue = (botId: string, conversationId: string, trigger: Message) => void;

const norm = (s: string) => s.normalize("NFC").toLowerCase();

/** Member Bots named with "@Name" in text (not `except`). Longest names first, so "@Ana Luz" beats "@Ana". */
export function mentionedBots(store: DataLayer, conv: Conversation, text: string, except?: string): Bot[] {
  const members = conv.bot_ids.map((id) => store.get("bots", id)).filter(Boolean) as Bot[];
  const hits: { bot: Bot; at: number }[] = [];
  let rest = norm(text);
  for (const b of [...members].sort((a, b) => b.name.length - a.name.length)) {
    const tag = "@" + norm(b.name);
    const at = rest.indexOf(tag);
    if (at < 0) continue;
    const next = rest[at + tag.length];
    if (next && /[\p{L}\p{N}_]/u.test(next)) continue; // "@Anabel" isn't "@Ana"
    rest = rest.slice(0, at) + " ".repeat(tag.length) + rest.slice(at + tag.length);   // blanked, so the positions hold
    if (b.id !== except) hits.push({ bot: b, at });
  }
  // In the order they were written; the group's leader, when mentioned, goes first and sets the pace.
  const leader = conv.leader_bot_id;
  return hits.sort((a, b) => (a.bot.id === leader ? -1 : b.bot.id === leader ? 1 : a.at - b.at)).map((h) => h.bot);
}

/** "Fico esperando a Clara", "aguardo o Otto me passar", "quando a Íris terminar eu monto". */
const WAITS = /\b(espero(?! que)|aguardo|esperando|aguardando|no aguardo|vou esperar|vou aguardar|assim que|at[eé] (que )?(a|o|voc[eê]) |quando (a |o )?\p{L}+ (terminar|mandar|passar|avisar|entregar|salvar))/iu;

/**
 * The teammates a Bot's message says it's waiting for: named (with @ or not) in a message that waits. A Bot that
 * said "vou esperar a Clara" and ended its turn waited forever when Clara had already finished, or finished without
 * naming it (Otto, 28/10: "acontece bastante").
 */
export function waitingOn(store: DataLayer, conv: Conversation, text: string, self: string): Bot[] {
  if (!WAITS.test(text)) return [];
  const t = norm(text);
  return (conv.bot_ids.map((id) => store.get("bots", id)).filter(Boolean) as Bot[])
    .filter((b) => b.id !== self && new RegExp(`(^|[^\\p{L}\\p{N}_@])@?${norm(b.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`, "u").test(t));
}

/** Which member Bots a user's message wakes: the ones mentioned, or all of them. */
export function recipients(store: DataLayer, conv: Conversation, text: string): string[] {
  if (conv.kind !== "group") return conv.bot_ids;
  const named = mentionedBots(store, conv, text);
  return named.length ? named.map((b) => b.id) : conv.bot_ids;
}

export const hopsOf = (m: Message | undefined) => Number(m?.payload?.hops ?? 0);

/** A Bot's own (direct) conversation. */
export function directConversation(store: DataLayer, botId: string) {
  return store.all("conversations").find((c) => c.kind === "direct" && c.bot_ids.length === 1 && c.bot_ids[0] === botId);
}

/**
 * The Bots a Bot works with. A team is a world of its own (Edição de Vídeo, DEV, Casa): a member
 * sees its teammates and your main Bot, not the other teams. Your main Bot and Bots in no team see
 * everyone.
 */
export function worldOf(store: DataLayer, botId: string): Bot[] {
  const main = primaryBot(store);
  const all = store.all("bots").filter((b) => !b.hidden || b.id === botId);
  if (main?.id === botId) return all;
  // Only a folder is a world of its own now: every group is a team, and being in one doesn't hide the rest.
  const teams = [folderOf(store, botId)].filter((c) => !!c) as Conversation[];
  if (!teams.length) return all;
  const ids = new Set(teams.flatMap((t) => t.bot_ids));
  if (main) ids.add(main.id);
  return all.filter((b) => ids.has(b.id));
}

export function findBot(store: DataLayer, name: string, except: string): Bot | undefined {
  const n = norm(name.trim().replace(/^@/, ""));
  // No name (a call with the wrong field: "to" instead of "bot") matched everyone's first Bot (Chefe, 23/10).
  if (!n) return undefined;
  const others = worldOf(store, except).filter((b) => b.id !== except);
  return others.find((b) => norm(b.name) === n) ?? others.find((b) => norm(b.name).startsWith(n));
}

/** message_bot: sends a message to another Bot and wakes it. Returns what to tell the sender. */
/** Bots calling Bots in one conversation: at most this many in RELAY_WINDOW_MS, so no loop runs away. */
export const RELAY_LIMIT = 12;
const RELAY_WINDOW_MS = 10 * 60_000;
/** Whether one more Bot-to-Bot call fits; when it doesn't, says so in the chat once. */
export function relayAllowed(store: DataLayer, conversationId: string, now = Date.now()): boolean {
  const recent = store.all("runs").filter((r) => r.conversation_id === conversationId && r.trigger_message_id && Date.parse(r.created_at) > now - RELAY_WINDOW_MS)
    .filter((r) => store.get("messages", r.trigger_message_id!)?.author_kind === "bot").length;
  if (recent < RELAY_LIMIT) return true;
  const told = store.all("messages").some((m) => m.conversation_id === conversationId && m.payload?.relay_paused && Date.parse(m.created_at) > now - RELAY_WINDOW_MS);
  if (!told) store.insert("messages", { conversation_id: conversationId, author_kind: "system", author_bot_id: null, kind: "status", status: "done", client_id: null,
    body: `Os Bots já se chamaram ${RELAY_LIMIT} vezes em 10 minutos aqui; pausei para não virar um laço. Fale com eles para continuar.`, payload: { relay_paused: true } } as never);
  return false;
}

export function handOff(store: DataLayer, enqueue: Enqueue, run: Run, from: Bot, toName: string, text: string): string {
  if (!toName.trim() || !text.trim()) return 'message_bot needs "bot" (the name) and "text" (what to ask). Nothing was sent.';
  const to = findBot(store, toName, from.id);
  if (!to) {
    const names = worldOf(store, from.id).filter((b) => b.id !== from.id).map((b) => b.name);
    return names.length ? `No Bot called "${toName}". Your teammates: ${names.join(", ")}.` : "You have no other Bots to message.";
  }
  const hops = hopsOf(run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined) + 1;
  if (hops > MAX_HOPS) return "Too many Bots have already passed this along. Answer the user yourself.";
  if (!relayAllowed(store, run.conversation_id)) return "The Bots have called each other too many times here in the last minutes; stop and answer the user yourself.";
  const body = text.trim().slice(0, 4000);

  // Members of a group are asked right there, as an @mention. A Bot outside it gets the message in the two Bots'
  // own thread, its answer coming back to this group (Alex, 14/11: "manda pra ele pelo seu privado": the channel's
  // Bot said Leo "isn't in this group, so he hasn't got the request" and stopped). Only a group shared with other
  // people keeps what's said there in it.
  const here = store.get("conversations", run.conversation_id);
  if (here?.kind === "group" && !here.bot_ids.includes(to.id) && sharedGroupOf(store, here.id)) {
    return `${to.name} isn't in this group, and group conversations stay in the group. Ask a member with @Name, ` +
      `or suggest the user add ${to.name} to the group.`;
  }
  if (here?.kind === "group" && here.bot_ids.includes(to.id)) {
    const ask = store.insert("messages", {
      conversation_id: here.id, author_kind: "bot", author_bot_id: from.id, kind: "text",
      body: `@${to.name} ${body}`, payload: { hops, ...withOrigin(store, run) }, status: "done", client_id: null,
    } as never) as Message;
    enqueue(to.id, here.id, ask);
    return `Asked ${to.name} here in the group; they'll answer here. End your turn now without repeating the request.`;
  }

  // The thread between the two. Sent from inside it (answering), it just continues there.
  const pair = pairConversation(store, from.id, to.id);
  const inThread = run.conversation_id === pair.id;
  const fromConversation = inThread ? senderHome(store, pair, from.id) : run.conversation_id;
  const sent = store.insert("messages", {
    conversation_id: pair.id, author_kind: "bot", author_bot_id: from.id, kind: "text", body,
    payload: { hops, from_conversation_id: fromConversation, to_bot_id: to.id, ...withOrigin(store, run) }, status: "done", client_id: null,
  } as never) as Message;
  if (!inThread) {
    store.insert("messages", {
      conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: from.id, kind: "handoff", body,
      payload: { direction: "out", to_bot_id: to.id, pair_conversation_id: pair.id }, status: "done", client_id: null,
    } as never);
  }
  noteInThread(store, to.id, from.id, pair, sent);
  touch(store, pair, sent);
  enqueue(to.id, pair.id, sent);
  return inThread
    ? `Sent to ${to.name} in your thread. End your turn now.`
    : `Sent to ${to.name}; they answer in your thread with them, and their answer comes back to you here. ` +
      "Now tell the user in one or two short sentences what you passed along (and any caution you included).";
}

/** The read-only thread where two Bots talk. Made the first time they do. */
export function pairConversation(store: DataLayer, a: string, b: string): Conversation {
  const found = store.all("conversations").find((c) => c.kind === "pair" && c.bot_ids.length === 2 && c.bot_ids.includes(a) && c.bot_ids.includes(b));
  return found ?? store.insert("conversations", {
    kind: "pair", title: null, bot_ids: [a, b], last_message_at: null, last_read_at: null, draft: "",
  } as never) as Conversation;
}

/** Where a Bot last wrote into the thread from (its chat with the user), to wake it there. */
function senderHome(store: DataLayer, pair: Conversation, botId: string): string | undefined {
  const mine = store.all("messages").filter((m) => m.conversation_id === pair.id && m.author_bot_id === botId && typeof m.payload.from_conversation_id === "string").at(-1);
  return (mine?.payload.from_conversation_id as string | undefined) ?? directConversation(store, botId)?.id;
}

/**
 * The line in a Bot's own chat that opens its thread with another Bot: "N mensagens com X".
 * Consecutive thread messages add to the same line, until something else is said in the chat.
 */
export function noteInThread(store: DataLayer, botId: string, otherId: string, pair: Conversation, m: Message) {
  const home = directConversation(store, botId);
  if (!home) return;
  const last = store.all("messages").filter((x) => x.conversation_id === home.id).at(-1);
  if (last?.kind === "handoff" && last.payload.direction === "in" && last.payload.pair_conversation_id === pair.id) {
    store.update("messages", last.id, { body: m.body, payload: { ...last.payload, count: Number(last.payload.count ?? 1) + 1, last_author_bot_id: m.author_bot_id } });
    return;
  }
  store.insert("messages", {
    conversation_id: home.id, author_kind: "bot", author_bot_id: otherId, kind: "handoff", body: m.body,
    payload: { direction: "in", from_bot_id: otherId, pair_conversation_id: pair.id, count: 1, last_author_bot_id: m.author_bot_id },
    status: "done", client_id: null,
  } as never);
}

function touch(store: DataLayer, conv: Conversation, m: Message) {
  store.update("conversations", conv.id, { last_message_at: m.created_at } as never);
}

/**
 * After a Bot's turn. In a group, "@Other" in what it said wakes that Bot. And a safety net for
 * Bot-to-Bot work: a Bot that got another Bot's request and finished without asking the user
 * anything and without writing back has its answer sent back for it (models sometimes answer
 * in their own chat, which only the user reads).
 */
export function afterTurn(store: DataLayer, enqueue: Enqueue, run: Run, bot: Bot, since: string, opts: { carriesOn?: boolean } = {}) {
  const conv = store.get("conversations", run.conversation_id);
  const trigger = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  const hops = hopsOf(trigger);
  const mine = store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_bot_id === bot.id && m.created_at >= since);
  const said = mine.filter((m) => m.kind === "text" && m.status === "done" && m.body.trim());

 // In a thread with another Bot: what it said is its answer. It counts in its own chat's line,
  // and wakes the other Bot where that one wrote from.
  if (conv?.kind === "pair") {
    const other = conv.bot_ids.find((id) => id !== bot.id);
    const otherBot = other ? store.get("bots", other) : undefined;
    if (!otherBot || !said.length) return;
    for (const m of said) {
      store.update("messages", m.id, { payload: { ...m.payload, hops: hops + 1, to_bot_id: otherBot.id, ...withOrigin(store, run) } });
      noteInThread(store, bot.id, otherBot.id, conv, m);
    }
    touch(store, conv, said.at(-1)!);
    const home = senderHome(store, conv, otherBot.id);
    const awake = store.all("runs").some((r) => r.bot_id === otherBot.id && r.conversation_id === conv.id && ["queued", "running"].includes(r.status));
    // "Vou verificar a planilha agora": it carries on by itself (agent.ts keepGoing), and the other Bot is woken
    // by the result, not also by the announcement (it answered the user twice, Pessoa1 22/10).
    if (home && !awake && !opts.carriesOn && hops + 1 <= MAX_HOPS) enqueue(otherBot.id, home, said.at(-1)!);
    return;
  }

  const p = trigger?.payload ?? {};
  if (conv && trigger?.kind === "handoff" && p.direction === "in" && typeof p.from_bot_id === "string") {
    const isAnswer = store.all("messages").some((m) =>
      m.conversation_id === conv.id && m.kind === "handoff" && m.payload.direction === "out" && m.payload.to_bot_id === p.from_bot_id && m.created_at < trigger.created_at);
    const wroteBack = mine.some((m) => m.kind === "handoff" && m.payload.direction === "out" && m.payload.to_bot_id === p.from_bot_id);
    const waitingOnUser = mine.some((m) => m.kind === "question" || m.kind === "approval");
    const asker = store.get("bots", p.from_bot_id);
    if (!isAnswer && !wroteBack && !waitingOnUser && said.length && asker) {
      handOff(store, enqueue, run, bot, asker.name, said.map((m) => m.body.trim()).join("\n\n"));
    }
    return;
  }

  if (conv?.kind !== "group" || hops + 1 > MAX_HOPS) return;
  const woken = new Set<string>();
  // Already called during this turn (the board: "a tarefa agora é sua"): an "@Edu, pega isso" in the
  // same answer would ring a second time, and the two runs stepped on each other (Pessoa1, 19/10).
  for (const r of store.all("runs")) {
    if (r.conversation_id !== conv.id || r.bot_id === bot.id || !["queued", "running", "waiting_user"].includes(r.status)) continue;
    const t = r.trigger_message_id ? store.get("messages", r.trigger_message_id) : undefined;
    if (t && t.created_at >= since) woken.add(r.bot_id);
  }
  // It ends waiting for a teammate: noted on its message, so that teammate's next turn here wakes it.
  const last = said.at(-1);
  const awaited = last ? waitingOn(store, conv, last.body, bot.id) : [];
  if (last && awaited.length) store.update("messages", last.id, { payload: { ...last.payload, waiting_for: awaited.map((b) => b.id) } });
  for (const m of said) {
    if (store.all("runs").some((r) => r.trigger_message_id === m.id)) continue; // already woke someone (message_bot)
    if (justThanks(m.body)) continue;   // "@Edu combinado": a thank-you, not a request
    const named = mentionedBots(store, conv, m.body, bot.id).filter((b) => !woken.has(b.id));
    if (!named.length) continue;
    if (!relayAllowed(store, conv.id)) return;
    const tagged = store.update("messages", m.id, { payload: { ...m.payload, hops: hops + 1, ...withOrigin(store, run) } }) as Message;
    for (const b of named) { woken.add(b.id); enqueue(b.id, conv.id, tagged); }
  }
  // Whoever ended its turn waiting for this Bot (and hasn't spoken since) hears its news, named or not.
  if (!said.length || !relayAllowed(store, conv.id)) return;
  const busy = (id: string) => store.all("runs").some((r) => r.bot_id === id && r.conversation_id === conv.id && ["queued", "running", "waiting_user"].includes(r.status));
  for (const w of waitersFor(store, conv, bot.id)) {
    if (woken.has(w) || busy(w)) continue;
    const tagged = store.update("messages", said.at(-1)!.id, { payload: { ...said.at(-1)!.payload, hops: hops + 1, ...withOrigin(store, run) } }) as Message;
    woken.add(w);
    enqueue(w, conv.id, tagged);
  }
}

/** What a Bot left waiting hears a few minutes later, when those it waits for aren't working anymore. */
export function waitNudge(names: string[]): string {
  const who = names.join(" e ");
  return `[Você disse que ia esperar ${who}, mas ${names.length > 1 ? "eles não estão" : "não está"} trabalhando agora, e ninguém vai te chamar. ` +
    "Veja se o que você esperava já está pronto (o arquivo na pasta, uma mensagem acima) e, se estiver, siga com o trabalho. " +
    `Se não estiver, peça com @${names[0]} dizendo exatamente o que falta. Não fique esperando de novo sem pedir.]`;
}

/** The Bots of a group whose last message there waits for this one. */
export function waitersFor(store: DataLayer, conv: Conversation, awaited: string): string[] {
  const msgs = store.all("messages").filter((m) => m.conversation_id === conv.id && m.author_kind === "bot" && m.kind === "text");
  return conv.bot_ids.filter((id) => {
    if (id === awaited) return false;
    const lastOf = msgs.filter((m) => m.author_bot_id === id).sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1);
    return Array.isArray(lastOf?.payload?.waiting_for) && (lastOf!.payload.waiting_for as string[]).includes(awaited);
  });
}

/** Was this Bot addressed by the trigger (direct chat, mentioned, or a Bot's message)? */
export function addressed(store: DataLayer, run: Run, bot: Bot): boolean {
  const conv = store.get("conversations", run.conversation_id);
  if (conv?.kind !== "group") return true;
  const trigger = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  return !!trigger && mentionedBots(store, conv, trigger.body).some((b) => b.id === bot.id);
}

/** A Bot in a folder: which world it's in, and where its work goes. */
export function folderNote(store: DataLayer, bot: Bot): string {
  const f = folderOf(store, bot.id);
  if (!f) return "";
  const mates = f.bot_ids.filter((id) => id !== bot.id).map((id) => store.get("bots", id)?.name).filter(Boolean);
  return `You live in the folder "${f.title ?? "Pasta"}" with ${mates.join(", ") || "no other Bots yet"}: that's your world. ` +
    `Keep the files you make in the "${folderDir(f)}/" folder of your workspace (create it if it isn't there), and look for this folder's work there. ` +
    "Don't bring in other folders' Bots or files unless the user asks.";
}

/**
 * A server (Alex, 12/11: "um canal do YouTube, aí outro já seria outro canal só que do Instagram"): a folder with a name,
 * an icon and what the project is. Its Bots read it in the steady part of their prompt (it changes only when you edit the
 * server, so the prompt cache keeps hitting). The main Bot is above the servers: it gets one line per project instead.
 */
export function serverPrompt(store: DataLayer, bot: Bot): string {
  const about = (c: Conversation) => (c.team?.about ?? "").trim().slice(0, 1200);
  if (primaryBot(store)?.id === bot.id) {
    const all = store.all("conversations").filter(isFolder).sort((a, b) => (a.title ?? "").localeCompare(b.title ?? ""));
    if (!all.length) return "";
    return "# Os projetos\nYou're above the user's projects (servers): each has its own Bots and channels, and you see all of them.\n" +
      all.slice(0, 20).map((c) => `- ${c.title ?? "Pasta"}${about(c) ? `: ${about(c).replace(/\s+/g, " ").slice(0, 200)}` : ""}`).join("\n");
  }
  const f = folderOf(store, bot.id);
  if (!f) return "";
  return `# O projeto: ${f.title ?? "Pasta"}\n${about(f) || "The user hasn't described this project yet."}\n` +
    "Everything you do here is for this project: its audience, its tone and what it is come first.";
}

/** "You're replying to …": the quoted message, short, in front of what the user wrote. */
export function withReply(store: DataLayer, m: Message, text = m.body): string {
  if (m.author_kind === "user") {
    const chat = store.get("conversations", m.conversation_id)?.bot_ids ?? [];
    text = expandSkill(store, text, chat.length === 1 ? chat[0] : undefined, chat);
    const ids = resolvePastedIds(store, m.body);   // a task's id pasted from the board, a message's…
    if (ids) text = `${text}\n\n${ids}`;
  }
  text = inThread(store, m, text);
  const id = m.payload?.reply_to;
  const quoted = typeof id === "string" ? store.get("messages", id) : undefined;
  if (!quoted) return text;
  const who = quoted.author_kind === "user" ? "their own message" : `${store.get("bots", quoted.author_bot_id ?? "")?.name ?? "a Bot"}'s message`;
  // "Citar": the user quoted a passage of it, not the whole message.
  const excerpt = typeof m.payload?.reply_excerpt === "string" ? m.payload.reply_excerpt.trim() : "";
  if (excerpt) return `[Quoting this passage of ${who}: "${excerpt.replace(/\s+/g, " ").slice(0, 1000)}"]\n${text}`;
  // A file, a photo or a video (the Bot's, or one you sent): which file, and where it is.
  const files = quotedFiles(store, quoted);
  if (files) return `[Replying to ${who}, ${files}${quoted.kind === "text" && quoted.body.trim() ? `: "${quoted.body.replace(/\s+/g, " ").trim().slice(0, 280)}"` : ""}]\n${text}`;
  const snippet = quoted.body.replace(/\s+/g, " ").trim().slice(0, 280);
  return `[Replying to ${who}: "${snippet}${quoted.body.length > 280 ? "…" : ""}"]\n${text}`;
}

/** The files a message carries, said for the Bot ("the file \"x.png\" (path)"), or undefined. */
function quotedFiles(store: DataLayer, m: Message): string | undefined {
  if (m.kind === "file") {
    const f = store.all("files").find((x) => x.message_id === m.id);
    return `the file "${m.body}"${f ? ` (${f.local_path})` : ""}`;
  }
  const atts = Array.isArray(m.payload?.attachments) ? m.payload.attachments : [];
  const names = atts.map((a: any) => typeof a?.name === "string" ? `"${a.name}"${typeof a?.path === "string" ? ` (${a.path})` : ""}` : null).filter(Boolean);
  if (!names.length) return undefined;
  return names.length === 1 ? `with the file ${names[0]}` : `with the files ${names.join(", ")}`;
}

/** A message in a thread: what it hangs from and what was said there before, so the Bot answers in context. */
export function inThread(store: DataLayer, m: Message, text: string): string {
  const parent = m.thread_parent_id ? store.get("messages", m.thread_parent_id) : undefined;
  if (!parent) return text;
  // A topic: the project's own note and more of what was said in it (topics.ts).
  const topic = topicOf(store, m);
  if (topic) {
    const said = store.all("messages")
      .filter((x) => x.thread_parent_id === parent.id && x.id !== m.id && Date.parse(x.created_at) < Date.parse(m.created_at) && x.kind === "text")
      .slice(-12).map((x) => `[${nameOf(store, x)}]: ${x.body.replace(/\s+/g, " ").slice(0, 400)}`);
    return [topicNote(topic), ...(said.length ? ["Earlier in this topic:", ...said] : []), text].join("\n");
  }
  const earlier = store.all("messages")
    .filter((x) => x.thread_parent_id === parent.id && x.id !== m.id && Date.parse(x.created_at) < Date.parse(m.created_at) && x.kind === "text")
    .slice(-8).map((x) => `[${nameOf(store, x)}]: ${x.body.replace(/\s+/g, " ").slice(0, 400)}`);
  const snippet = parent.body.replace(/\s+/g, " ").trim().slice(0, 500);
  return [`[In a thread about ${nameOf(store, parent)}'s message: "${snippet}${parent.body.length > 500 ? "…" : ""}". Your answer goes into this thread; keep it about that.]`,
    ...(earlier.length ? ["Earlier in the thread:", ...earlier] : []), text].join("\n");
}

const nameOf = (store: DataLayer, m: Message) =>
  m.author_kind === "user" ? personLabel(store, m) ?? "Usuário" : m.author_kind === "bot" ? (store.get("bots", m.author_bot_id!)?.name ?? "Bot") : "Sistema";

/**
 * What a CLI Bot reads this turn, and how to work with the other Bots. Direct chat from the
 * user: just the message. A Bot's message: who sent it and what to do with it. Groups: who
 * said what since this Bot last spoke.
 */
/** "Perguntar sobre a tela" (Atalhos, the Action Button): a print of the iPhone's screen and a spoken question, from
 *  another app; the answer shows as a banner over that app, like Grok Bot's (Alex, 30/10). */
export const SCREEN_RULE = "The user pressed a button on their phone while in another app: the attached image is a screenshot of what's on their screen right now, " +
  "and their message is a spoken question about it (short, maybe just \"what?\" or \"what's this about?\"). Look at the screenshot and answer in one or two short sentences, " +
  "plain text, as it will show as a notification over that app: no cards, files, pages or lists, and no preamble. Use a tool only if the answer really needs it (a quick search).";

export function turnContext(store: DataLayer, run: Run, bot: Bot): { text: string; rules: string } {
  const conv = store.get("conversations", run.conversation_id)!;
  const trigger = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  const teammates = worldOf(store, bot.id).filter((b) => b.id !== bot.id)
    .map((b) => (b.description ? `${b.name} (${b.description.slice(0, 80)})` : b.name));
  const main = primaryBot(store);
  const mainRule = !main || store.all("bots").length < 2 ? ""
    : main.id === bot.id ? "You are the user's main Bot: the one they come to first. When a request fits a teammate better, hand it over (message_bot) and keep the user posted; when teammates ask you something, help them."
    : `${main.name} is the user's main Bot. If you're unsure who should take something, or you need context about the user that you don't have, ask ${main.name} (message_bot).`;
  const teamRule = teammates.length ? [
    mainRule,
    `Your teammates (other Bots of the same user): ${teammates.join("; ")}.`,
    "When one of them is better placed for part of the work, offer to pass it along (unless the user already asked you to). Once they agree, use message_bot.",
    "Write it as a complete briefing for another Bot: who asked and why, where things are (exact paths), what you already know, any caution, and ask them to message you back when done.",
    "Then tell the user in one or two sentences what you passed along.",
    "Writing @Name in your own chat reaches no one: only message_bot (or an @Name inside a group) wakes another Bot.",
    folderNote(store, bot),
    teamsSummary(store, bot),
  ].filter(Boolean).join("\n") : "";

  if (conv.kind === "pair") {
    const other = conv.bot_ids.map((id) => store.get("bots", id)).find((b) => b && b.id !== bot.id);
    const msgs = store.all("messages").filter((m) => m.conversation_id === conv.id && m.status === "done" && m.kind === "text");
    const lastMine = msgs.map((m) => m.author_bot_id === bot.id).lastIndexOf(true);
    const unseen = msgs.slice(lastMine + 1).slice(-10);
    const name = other?.name ?? "another Bot";
    return {
      text: unseen.map((m) => `[${nameOf(store, m)}]: ${m.body}`).join("\n\n"),
      rules: [
        `This is your private thread with ${name}, another of your user's Bots. Everything you write here goes to ${name}; the user can read it but can't write here.`,
        `Answer ${name} directly, the way you'd talk to a colleague: short and natural. If they asked for work, do it and give them the result here.`,
        `When you need the user (a question, a team to create, an approval), use the tool as usual: its card goes to your own chat with the user, not here. Then tell ${name} in one short line that it's with the user. Don't greet the user here.`,
        `If there is nothing left to say (they just thanked you or said goodbye), reply exactly ${SILENT}.`,
      ].join("\n"),
    };
  }
  if (trigger && trigger.author_kind === "bot" && trigger.conversation_id !== conv.id && store.get("conversations", trigger.conversation_id)?.kind === "pair") {
    const from = nameOf(store, trigger);
    return {
      text: `[${from} answered in your thread]\n${trigger.body}`,
      rules: [teamRule,
        `If it matters for what the user asked, tell them in one or two short sentences what ${from} said and carry on.`,
        `If it was only small talk the user doesn't need, reply exactly ${SILENT}. To answer ${from}, use message_bot.`,
      ].filter(Boolean).join("\n"),
    };
  }
  if (trigger?.kind === "handoff" && trigger.payload.direction === "in") {
    const from = nameOf(store, trigger);
    const isAnswer = store.all("messages").some((m) =>
      m.conversation_id === conv.id && m.kind === "handoff" && m.payload.direction === "out" && m.payload.to_bot_id === trigger.author_bot_id);
    return isAnswer ? {
      text: `[${from} wrote back about what you asked]\n${trigger.body}`,
      rules: [teamRule, `Tell the user in plain words what ${from} found, then continue the task with it.`].filter(Boolean).join("\n"),
    } : {
      text: `[Message from ${from}, another of your user's Bots]\n${trigger.body}`,
      rules: [teamRule,
        `${from} handed you work for your user. Tell the user here, in your own chat, what you're starting (mention any caution ${from} raised). Ask the user here when you need a decision.`,
        `What you write in this chat is read by the user, not by ${from}: ${from} only receives what you send with message_bot.`,
        `So when you have results ${from} needs, send them with message_bot (compact and technical: paths, files, what to trust), then tell the user in one line. ` +
        `If you can do it right away, do it and send the result in this same turn. You can write to ${from} more than once.`,
      ].filter(Boolean).join("\n"),
    };
  }
  if (conv.kind !== "group") {
    const lately = groupsNote(store, bot, conv.id);
    return { text: (lately ? lately + "\n\n" : "") + (trigger ? withReply(store, trigger) : ""), rules: [teamRule, trigger?.payload?.screen ? SCREEN_RULE : ""].filter(Boolean).join("\n") };
  }

  // Group: everything others said since this Bot's last message.
  const msgs = store.all("messages").filter((m) => m.conversation_id === conv.id && m.status === "done" && m.kind !== "status");
  const lastMine = msgs.map((m) => m.author_bot_id === bot.id).lastIndexOf(true);
  const unseen = msgs.slice(lastMine + 1).filter((m) => m.author_bot_id !== bot.id).slice(-15);
  const others = conv.bot_ids.filter((id) => id !== bot.id).map((id) => store.get("bots", id)).filter((b): b is Bot => !!b);
  const members = others.map((b) => b.name);
  const who = (b: Bot) => b.name + (b.label ? ` (${b.label})` : b.description ? ` (${b.description.slice(0, 60)})` : "");
  // With colleagues in it, your private chat with this Bot stays out: they'd read what the Bot repeats.
  const people = groupPeopleRule(store, conv.id);
  return {
    text: unseen.map((m) => `[${nameOf(store, m)}]: ${m.kind === "file" ? `(file ${m.body})` : withReply(store, m)}`).join("\n\n"),
    rules: [
      `You are ${who(bot)}, and only ${bot.name}: speak for yourself, in the first person, about your own part. ` +
        `The other members are ${others.map(who).join("; ")}; never answer as one of them, repeat what they said, or describe the team from their point of view.`,
      "Messages here are labelled with who wrote them ([Name]: …). When the user gives the team roles, take yours and acknowledge only yours, in one line.",
      `You're in a group chat with the user and ${members.join(", ")}. Everything here stays in this group: don't message Bots outside it.`,
      "Write @Name to ask a member Bot for something; it wakes up and answers here. Don't @mention a Bot just to thank it.",
      "Don't ask for permission to start or to go on (\"posso começar?\", \"quer que eu continue?\"): when the task is clear, do your part and report what you did. " +
        "Ask only when you need a decision that only the user can make, and then ask it once, specifically.",
      ...(people ? [people] : privateChatNote(store, bot) ? [privateChatNote(store, bot)] : []),
      ...(conv.team?.rules?.trim() ? [`Rules of this group, set by the user (everyone here follows them, above your usual habits):\n${conv.team.rules.trim().slice(0, 2000)}`] : []),
      ...(isTeam(conv) ? [teamPrompt(store, conv, bot)] : []),
      "A message to everyone (like a greeting) gets a short answer from you too.",
      "This is a group chat, so talk like a teammate, not a report: when what another member just said touches your part, react to it by name (without @): agree, add to it, welcome a newcomer. Keep it short and natural, and don't repeat what was already said.",
      "Other members may be answering the same message right now, each for their own part: answer only for yours, briefly, without repeating what they'd say.",
      `If the latest message is clearly meant for another member, reply exactly ${SILENT} and nothing else.`,
    ].join("\n"),
  };
}

/**
 * The other way round: in its own chat, the Bot is the same one that's in the groups. Each chat was its own
 * session, so Owen asked Alex to repeat what they'd decided in the group he's in ("que loucura, o Owen nem
 * sabe da conversa do grupo", 22/10). What was said in its groups since it last answered here (two days at
 * most, 20 lines), goes with the message.
 */
export function groupsNote(store: DataLayer, bot: Bot, chatId: string): string {
  const groups = store.all("conversations").filter((c) => c.kind === "group" && c.bot_ids.includes(bot.id));
  if (!groups.length) return "";
  const mineHere = store.all("messages").filter((m) => m.conversation_id === chatId && m.author_bot_id === bot.id && m.status === "done").map((m) => m.created_at).sort().at(-1);
  const since = [mineHere ?? "", new Date(Date.now() - 48 * 3600_000).toISOString()].sort().at(-1)!;
  const ids = new Set(groups.map((g) => g.id));
  const title = (id: string) => { const c = groups.find((g) => g.id === id)!; return c.title?.trim() || "grupo"; };
  const lines = store.all("messages")
    .filter((m) => ids.has(m.conversation_id) && m.created_at > since && !m.thread_parent_id && m.status === "done" && ["text", "file", "voice", "widget"].includes(m.kind) && m.body.trim())
    .sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(-20)
    .map((m) => `(${title(m.conversation_id)}) [${m.author_bot_id === bot.id ? "you" : nameOf(store, m)}]: ${m.kind === "file" ? `(file ${m.body})` : m.body.trim().slice(0, 300)}`);
  return lines.length ? `[Meanwhile in your groups (you're a member; this is what was said there, so you know it here too):\n${lines.join("\n")}]` : "";
}

/**
 * In a group, the Bot is the same one the user talks to in private (Pessoa2: "o Orion grande não é o
 * mesmo que o pequeno"): the last two weeks of that chat, newest last, so it knows what was agreed.
 */
export function privateChatNote(store: DataLayer, bot: Bot): string {
  const chat = store.all("conversations").find((c) => c.kind === "direct" && c.bot_ids.length === 1 && c.bot_ids[0] === bot.id);
  if (!chat) return "";
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const lines = store.all("messages")
    .filter((m) => m.conversation_id === chat.id && m.kind === "text" && m.status === "done" && m.created_at >= since && m.body.trim() && !m.payload?.ack && !m.payload?.routine_id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(-16)
    .map((m) => `${m.author_kind === "user" ? "User" : "You"}: ${m.body.replace(/\s+/g, " ").trim().slice(0, 400)}`);
  if (!lines.length) return "";
  const text = lines.join("\n").slice(-4000);
  return `You also talk with the user in private (your own chat). What was said there lately, so you're the same ${bot.name} here; use it when it matters, don't repeat it to the group, and keep private what the user wouldn't want the others to read:\n${text}`;
}

/** Streaming helper: true while the text so far could still turn out to be the silent marker. */
export const maybeSilent = (buffer: string) => SILENT.startsWith(buffer.trim()) || buffer.trim() === SILENT;
/** A reply with the quiet marker on a line of its own after (or before) real text ("…de uma vez.\nNO_REPLY"):
 *  the text goes out without it; the chat showed the marker (Alex, 23/10). Alone, it stays SILENT. */
export const dropSilent = (text: string) => {
  const t = text.trim();
  if (t === SILENT) return t;
  return t.replace(new RegExp(`\\n\\s*${SILENT}\\s*$`), "").replace(new RegExp(`^${SILENT}\\s*\\n`), "").trim();
};

/**
 * A Bot posts in one of its groups (a note for the whole team, say), as itself. @mentions in it wake
 * those members; without any, it's just said there and wakes nobody (a note to everyone shouldn't
 * set the whole group off).
 */
/** What was said lately in one of the Bot's groups. Each chat is its own session, so in its direct chat
 *  a Bot knew nothing of the group: "Alex, a conversa do grupo não chegou até mim" (Owen, 22/10). No
 *  name: its groups, with when each last moved. */
export function readGroup(store: DataLayer, bot: Bot, groupName: string, limit = 40): string {
  const mine = store.all("conversations").filter((c) => c.kind === "group" && c.bot_ids.includes(bot.id));
  if (!mine.length) return "You aren't in any group.";
  const title = (c: Conversation) => c.title?.trim() || c.bot_ids.map((id) => store.get("bots", id)?.name).filter(Boolean).join(", ");
  const want = groupName.trim().toLowerCase();
  if (!want) return `Your groups: ${mine.map((c) => `${title(c)}${c.last_message_at ? ` (last message ${c.last_message_at.slice(0, 16).replace("T", " ")})` : ""}`).join("; ")}. Read one by its name.`;
  const group = mine.find((c) => title(c).toLowerCase() === want) ?? mine.find((c) => title(c).toLowerCase().includes(want));
  if (!group) return `No group of yours called "${groupName}". Your groups: ${mine.map(title).join("; ")}.`;
  const you = store.settings().display_name?.trim() || "the user";
  const lines = store.all("messages")
    .filter((m) => m.conversation_id === group.id && !m.thread_parent_id && m.status !== "streaming" && ["text", "file", "voice", "widget", "draft"].includes(m.kind) && m.body.trim())
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .slice(-Math.max(5, Math.min(limit, 120)))
    .map((m) => {
      const who = m.author_kind === "bot" ? store.get("bots", m.author_bot_id ?? "")?.name ?? "a Bot" : m.author_user_id ? "a colleague" : you;
      const what = m.kind === "file" ? `[file: ${m.body}]` : m.kind === "widget" ? `[card: ${m.body}]` : m.body.trim().slice(0, 800);
      return `${m.created_at.slice(5, 16).replace("T", " ")} ${who}: ${what}`;
    });
  return lines.length ? `Latest in "${title(group)}", oldest first:\n${lines.join("\n")}` : `Nothing said in "${title(group)}" yet.`;
}

export function postToGroup(store: DataLayer, enqueue: Enqueue, run: Run, from: Bot, groupName: string, text: string): string {
  const mine = store.all("conversations").filter((c) => c.kind === "group" && c.bot_ids.includes(from.id));
  if (!mine.length) return "You aren't in any group. Ask the user to add you to one.";
  const title = (c: Conversation) => c.title?.trim() || c.bot_ids.map((id) => store.get("bots", id)?.name).filter(Boolean).join(", ");
  const want = groupName.trim().toLowerCase();
  const group = mine.find((c) => title(c).toLowerCase() === want) ?? mine.find((c) => title(c).toLowerCase().includes(want));
  if (!group) return `No group of yours called "${groupName}". Your groups: ${mine.map(title).join("; ")}.`;
  const body = text.trim().slice(0, 4000);
  if (!body) return "Nothing to post.";
  const hops = hopsOf(run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined) + 1;
  const posted = store.insert("messages", {
    conversation_id: group.id, author_kind: "bot", author_bot_id: from.id, kind: "text", body,
    payload: { hops, ...withOrigin(store, run) }, status: "done", client_id: null,
  } as never) as Message;
  const named = hops > MAX_HOPS ? [] : mentionedBots(store, group, body, from.id);
  for (const b of named) enqueue(b.id, group.id, posted);
  return `Posted in "${title(group)}"${named.length ? `; ${named.map((b) => b.name).join(", ")} will answer there` : ""}. Tell the user in one line.`;
}
