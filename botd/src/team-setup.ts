// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A team made to measure (B10 of PLANO-visual-e-agentes.md; Alex, 12/11: "ele já criou os canais e tudo mais de acordo
// com a minha necessidade"). The main Bot asks up to three short questions, one per turn, then shows the whole team on one
// card: each Bot with its role and job, its routines and a first task, the group they share, what will ask before acting.
// Nothing is made until the user taps "Criar o time"; then everything is made at once (a step that fails undoes the rest),
// and "Desfazer" takes it all back for a day. The card's answers are handled here without the model.

import { cardHome } from "./card-home.ts";
import { isMain, createBot } from "./bot-factory.ts";
import { createTeam, isTeam, isFolder, type Enqueue } from "./teams.ts";
import { createRoutine } from "./routines.ts";
import type { DataLayer, Run, Bot, Message } from "./store.ts";

export const TEAM_SETUP = { maxBots: 12, maxRoutines: 3, maxChannels: 10, channelName: 30, serverName: 40, serverAbout: 600, undoMs: 24 * 3600_000 };
export const CREATE = "Criar o time", ADJUST = "Ajustar", LATER = "Agora não";
export const ALL_GOOD = "Tudo certo", UNDO = "Desfazer";

export interface ProposedRoutine { name: string; cron: string; instructions: string }
export interface ProposedBot { name: string; role: string; job: string; routines: ProposedRoutine[]; first_task: string }
/** A standing room on one subject (Alex, 12/11: "seria bom ter isso de canais também"): a group conversation with some of the team's Bots. */
export interface ProposedChannel { name: string; about: string; bots: string[] }
/** The project the team works on, as a server of its own (Alex, 12/11): its name, one letter or emoji, and what it is. */
export interface ProposedServer { name: string; icon: string; about: string }
export interface TeamProposal {
  name: string; about: string; leader: string; bots: ProposedBot[]; asks_first: string;
  channels?: ProposedChannel[];
  server?: ProposedServer;
  status: "pending" | "created" | "declined" | "undone";
  created?: { bot_ids: string[]; team_id: string | null; routine_ids: string[]; channel_ids?: string[]; server_id?: string; at: string };
}

export const TEAM_SETUP_RULE =
  "Setting up a team for the user (only when they ask for help organizing their work or for a team, or they're new and have one or two Bots): " +
  "first learn what they need, one question per turn with ask_question and short options, at most three: what they do, what takes the most of their time " +
  "(several can be picked), and who else works with them. Skip a question whose answer you already know. Then call propose_team once with the whole team " +
  "(up to 12 Bots, each with a short role, its job in the second person, up to 3 routines and a first task) and end your turn: the user sees one card and " +
  "creates it all with one tap. When the work goes through stages, give the team channels too: one channel per stage (e.g. pauta, roteiro, producao), " +
  "each with a short lowercase name without '#', a one-line topic and the Bots that work on that stage (one Bot is fine). " +
  "When the team is for a project of its own (a YouTube channel, an Instagram, a client, a product), also give it a server: a short name, " +
  "one letter or one emoji as its icon, and one or two sentences about the project (who it's for, the tone, what it is); every Bot in it reads that. " +
  "Don't create the Bots one by one with create_bot for this.";

const str = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

/** A channel's name as the sidebar shows it: lowercase, no '#', words joined by '-', short. */
export function channelName(v: unknown): string {
  return String(v ?? "").trim().toLowerCase().replace(/^#+/, "").replace(/\s+/g, "-").replace(/[#@]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, TEAM_SETUP.channelName);
}

/** A server's icon: its first letter (in capitals) or its first emoji, nothing longer. */
export function serverIcon(v: unknown, name: string): string {
  const first = (s: string) => { for (const g of new Intl.Segmenter("pt", { granularity: "grapheme" }).segment(s.trim())) return g.segment; return ""; };
  const g = first(String(v ?? "")) || first(name);
  return /\p{L}/u.test(g) ? g.toLocaleUpperCase("pt-BR") : g;
}

/** propose_team (main Bot only): checks the team and shows it on one card. Nothing is created here. */
export function proposeTeam(store: DataLayer, run: Run, chief: Bot, input: Record<string, unknown>): string {
  if (!isMain(store, chief)) return "Only the user's main Bot can propose a team.";
  const name = str(input.name, 80);
  if (!name) return "A team needs a name (what it's for).";
  const list = Array.isArray(input.bots) ? input.bots as Array<Record<string, unknown>> : [];
  if (!list.length) return "Give at least one Bot.";
  if (list.length > TEAM_SETUP.maxBots) return `A team made this way has up to ${TEAM_SETUP.maxBots} Bots. Pick the ones that matter most.`;
  const taken = new Set(store.all("bots").map((b) => b.name.toLowerCase()));
  const bots: ProposedBot[] = [];
  for (const b of list) {
    const n = str(b.name, 60), job = String(b.job ?? "").trim().slice(0, 4000);
    if (!n || !job) return "Each Bot needs a name and its job.";
    if (taken.has(n.toLowerCase())) return `There's already a Bot called ${n}. Pick another name.`;
    taken.add(n.toLowerCase());
    const routines = (Array.isArray(b.routines) ? b.routines as Array<Record<string, unknown>> : []).slice(0, TEAM_SETUP.maxRoutines)
      .map((r) => ({ name: str(r.name, 60), cron: str(r.cron, 60), instructions: String(r.instructions ?? "").trim().slice(0, 2000) }))
      .filter((r) => r.name && r.cron && r.instructions);
    bots.push({ name: n, role: str(b.role, 40), job, routines, first_task: str(b.first_task, 300) });
  }
  const leader = str(input.leader, 60) || bots[0].name;
  if (bots.length > 1 && !bots.some((b) => b.name.toLowerCase() === leader.toLowerCase())) return `The leader must be one of the team's Bots (${bots.map((b) => b.name).join(", ")}).`;
  if (bots.length > 1 && store.all("conversations").some((c) => isTeam(c) && (c.title ?? "").toLowerCase() === name.toLowerCase())) return `There's already a team called ${name}.`;
  const rawChannels = Array.isArray(input.channels) ? input.channels as Array<Record<string, unknown>> : [];
  if (rawChannels.length > TEAM_SETUP.maxChannels) return `A team made this way has up to ${TEAM_SETUP.maxChannels} channels. Join the stages that go together.`;
  const channels: ProposedChannel[] = [];
  const groupTitles = new Set(store.all("conversations").filter((c) => isTeam(c)).map((c) => (c.title ?? "").toLowerCase()));
  for (const c of rawChannels) {
    const cn = channelName(c.name);
    if (!cn) return "Each channel needs a short name (like pauta or roteiro).";
    if (channels.some((x) => x.name === cn)) return `Two channels are called ${cn}. Give each its own name.`;
    if (groupTitles.has(cn)) return `There's already a channel called ${cn}. Pick another name.`;
    const members: string[] = [];
    for (const n of Array.isArray(c.bots) ? c.bots : []) {
      const b = bots.find((x) => x.name.toLowerCase() === str(n, 60).replace(/^@/, "").toLowerCase());
      if (!b) return `The channel ${cn} lists ${str(n, 60)}, who isn't on the team (${bots.map((x) => x.name).join(", ")}).`;
      if (!members.includes(b.name)) members.push(b.name);
    }
    if (!members.length) return `The channel ${cn} needs at least one of the team's Bots.`;
    channels.push({ name: cn, about: str(c.about, 200), bots: members });
  }
  let server: ProposedServer | undefined;
  if (input.server && typeof input.server === "object") {
    const s = input.server as Record<string, unknown>;
    const sn = str(s.name, TEAM_SETUP.serverName) || name.slice(0, TEAM_SETUP.serverName);
    if (store.all("conversations").some((c) => isFolder(c) && (c.title ?? "").toLowerCase() === sn.toLowerCase())) return `There's already a server called ${sn}. Pick another name.`;
    server = { name: sn, icon: serverIcon(s.icon, sn), about: str(s.about, TEAM_SETUP.serverAbout) };
  }
  const proposal: TeamProposal = { name, about: str(input.about, 600), leader, bots, asks_first: str(input.asks_first, 300), ...(channels.length ? { channels } : {}), ...(server ? { server } : {}), status: "pending" };
  const body = proposalText(proposal);
  const msg = store.insert("messages", {
    conversation_id: cardHome(store, run, chief.id), author_kind: "bot", author_bot_id: chief.id, kind: "question", body,
    payload: { options: [CREATE, ADJUST, LATER], team_proposal: proposal }, status: "done", client_id: null,
  } as never) as Message;
  const q = store.insert("questions", {
    message_id: msg.id, bot_id: chief.id, prompt: body, options: [CREATE, ADJUST, LATER], allow_custom: true, answer: null, status: "open", answered_at: null,
  } as never);
  store.update("messages", msg.id, { payload: { options: [CREATE, ADJUST, LATER], team_proposal: proposal, question_id: q.id } });
  return "The team card is shown. End your turn now: the user creates it with one tap, or asks to adjust.";
}

/** The card's words: who's on the team and what each does, short enough for the question card. */
export function proposalText(p: TeamProposal): string {
  const who = p.bots.map((b) => `${b.name}${b.role ? ` (${b.role})` : ""}`).join(", ");
  const routines = p.bots.reduce((n, b) => n + b.routines.length, 0);
  const lead = p.bots.length > 1 ? ` ${p.leader} coordena.` : "";
  const channels = p.channels?.length ? ` Canais: ${p.channels.map((c) => `#${c.name}`).join(", ")}.` : "";
  const server = p.server ? ` Tudo no servidor ${p.server.name}.` : "";
  return `Montei o time ${p.name}: ${who}.${lead}${channels}${server}${routines ? ` ${routines} rotina${routines === 1 ? "" : "s"} prontas.` : ""} Nada é criado até você tocar em ${CREATE}.`.slice(0, 600);
}

/** Makes everything on the card at once. A step that fails takes back what was already made, and says which step. */
export function createFromProposal(store: DataLayer, enqueue: Enqueue, chief: Bot, p: TeamProposal): { ok: true; created: NonNullable<TeamProposal["created"]> } | { ok: false; step: string; why: string } {
  const made: { bots: string[]; routines: string[]; team: string | null; channels: string[]; server: string | null } = { bots: [], routines: [], team: null, channels: [], server: null };
  const undo = () => {
    if (made.server) store.remove("conversations", made.server);
    for (const id of made.routines) store.remove("routines", id);
    for (const id of made.channels) store.remove("conversations", id);
    if (made.team) store.remove("conversations", made.team);
    for (const id of made.bots) store.remove("bots", id);
  };
  const tz = store.settings().timezone || "America/Sao_Paulo";
  for (const b of p.bots) {
    const said = createBot(store, chief, { name: b.name, role: b.role, job: b.job });
    const bot = store.all("bots").find((x) => x.name.toLowerCase() === b.name.toLowerCase());
    if (!said.startsWith("Created") || !bot) { undo(); return { ok: false, step: `criar ${b.name}`, why: said }; }
    made.bots.push(bot.id);
    for (const r of b.routines) {
      const before = new Set(store.all("routines").map((x) => x.id));
      const out = createRoutine(store, bot, { name: r.name, cron: r.cron, timezone: tz, instructions: r.instructions });
      const routine = store.all("routines").find((x) => !before.has(x.id));
      if (!routine) { undo(); return { ok: false, step: `rotina "${r.name}" de ${b.name}`, why: out }; }
      made.routines.push(routine.id);
    }
  }
  if (p.server) {
    // The server is a folder with the team's Bots, its icon and what the project is (no migration: all in its team JSON).
    // A Bot lives in one folder: a new Bot that followed the main Bot into its folder (bot-factory) leaves it.
    try {
      const conv = store.insert("conversations", {
        kind: "group", title: p.server.name, bot_ids: [...made.bots], last_message_at: new Date().toISOString(), last_read_at: null, draft: "",
        leader_bot_id: null, team: { folder: true, icon: p.server.icon, ...(p.server.about ? { about: p.server.about } : {}) },
      } as never) as { id: string };
      made.server = conv.id;
      for (const f of store.all("conversations")) {
        if (f.id !== conv.id && isFolder(f) && f.bot_ids.some((id) => made.bots.includes(id))) store.update("conversations", f.id, { bot_ids: f.bot_ids.filter((id) => !made.bots.includes(id)) } as never);
      }
    } catch (e) { undo(); return { ok: false, step: `o servidor ${p.server.name}`, why: String((e as Error)?.message ?? e) }; }
  }
  if (p.channels?.length) {
    // One group conversation per channel, made directly (a channel with one Bot is fine, which create_team refuses).
    // Roles come from the Bots' roles on the card; the team's leader leads only the channels it's in.
    const idOf = (n: string) => made.bots[p.bots.findIndex((b) => b.name.toLowerCase() === n.toLowerCase())];
    const leaderId = p.bots.length > 1 ? idOf(p.leader) : undefined;
    for (const c of p.channels) {
      const ids = c.bots.map(idOf).filter(Boolean);
      if (!ids.length) { undo(); return { ok: false, step: `o canal #${c.name}`, why: "nenhum Bot do canal foi criado" }; }
      const roles: Record<string, string> = {};
      for (const n of c.bots) { const b = p.bots.find((x) => x.name.toLowerCase() === n.toLowerCase()); if (b?.role) roles[idOf(n)] = b.role; }
      const leads = leaderId && ids.includes(leaderId) && ids.length > 1 ? leaderId : null;
      try {
        const conv = store.insert("conversations", {
          kind: "group", title: c.name, bot_ids: ids, last_message_at: new Date().toISOString(), last_read_at: null, draft: "",
          leader_bot_id: leads, team: { roles, ...(c.about ? { about: c.about } : {}) },
        } as never) as { id: string };
        made.channels.push(conv.id);
        // A first line so the room says what it's for; nobody is woken by it.
        store.insert("messages", {
          conversation_id: conv.id, author_kind: "bot", author_bot_id: chief.id, kind: "text", status: "done", client_id: null,
          body: `Canal #${c.name}${c.about ? `: ${c.about}` : ""}. Aqui: ${c.bots.join(", ")}.`, payload: { hops: 1 },
        } as never);
      } catch (e) { undo(); return { ok: false, step: `o canal #${c.name}`, why: String((e as Error)?.message ?? e) }; }
    }
  } else if (p.bots.length > 1) {
    const before = new Set(store.all("conversations").map((c) => c.id));
    const out = createTeam(store, enqueue, chief, {
      name: p.name, about: p.about, leader: p.leader,
      members: p.bots.filter((b) => b.name.toLowerCase() !== p.leader.toLowerCase()).map((b) => ({ name: b.name, role: b.role })),
      leader_role: p.bots.find((b) => b.name.toLowerCase() === p.leader.toLowerCase())?.role,
    });
    const team = store.all("conversations").find((c) => !before.has(c.id) && c.kind === "group");
    if (!team) { undo(); return { ok: false, step: "o grupo do time", why: out }; }
    made.team = team.id;
  }
  return { ok: true, created: { bot_ids: made.bots, team_id: made.team, routine_ids: made.routines, ...(made.channels.length ? { channel_ids: made.channels } : {}), ...(made.server ? { server_id: made.server } : {}), at: new Date().toISOString() } };
}

/** Takes back what "Criar o time" made: its routines, its group or channels, its server and its Bots. */
export function undoProposal(store: DataLayer, p: TeamProposal): void {
  if (p.created?.server_id && store.get("conversations", p.created.server_id)) store.remove("conversations", p.created.server_id);
  for (const id of p.created?.routine_ids ?? []) if (store.get("routines", id)) store.remove("routines", id);
  for (const id of p.created?.channel_ids ?? []) if (store.get("conversations", id)) store.remove("conversations", id);
  if (p.created?.team_id && store.get("conversations", p.created.team_id)) store.remove("conversations", p.created.team_id);
  for (const id of p.created?.bot_ids ?? []) if (store.get("bots", id)) store.remove("bots", id);
}

/** The receipt after creating: who's ready, their first tasks, and the way back. */
export function receiptText(p: TeamProposal): string {
  const tasks = p.bots.filter((b) => b.first_task).map((b) => `${b.name}: ${b.first_task}`);
  return [`Pronto, o time ${p.name} está montado: ${p.bots.map((b) => b.name).join(", ")}. Cada um já se apresenta na própria conversa${p.channels?.length ? "" : p.bots.length > 1 ? " e no grupo do time" : ""}.`,
    p.channels?.length ? `Canais: ${p.channels.map((c) => `#${c.name} (${c.bots.join(", ")})`).join(", ")}.` : "",
    p.server ? `Ficam no servidor ${p.server.name}${p.server.about ? `, e cada um lê o que o projeto é: ${p.server.about}` : ""}.` : "",
    tasks.length ? `Para começar:\n${tasks.map((t) => `- ${t}`).join("\n")}` : "",
    p.asks_first ? `Antes de agir, eles pedem sua aprovação para: ${p.asks_first}.` : "",
    `Se não ficou bom, toque em ${UNDO} até amanhã e eu desfaço tudo.`].filter(Boolean).join("\n\n");
}

/**
 * The answer to a team card or its receipt, without the model. Returns false when the message isn't one (or it's
 * "Ajustar" or words of their own: then the Bot reads it as usual, with the card in the conversation).
 */
export function teamAnswer(store: DataLayer, enqueue: Enqueue, run: Run, chief: Bot, say: (text: string, payload?: Record<string, unknown>) => Message | void): boolean {
  const trigger = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  const qid = trigger?.payload?.answers_question_id as string | undefined;
  const question = qid ? store.get("questions", qid) : undefined;
  const card = question ? store.get("messages", question.message_id) : undefined;
  const answer = trigger?.body.trim() ?? "";
  const proposal = card?.payload?.team_proposal as TeamProposal | undefined;
  const receiptOf = card?.payload?.team_receipt_for as string | undefined;
  if (!trigger || !card) return false;
  if (proposal) {
    if (answer === LATER) {
      store.update("messages", card.id, { payload: { ...card.payload, team_proposal: { ...proposal, status: "declined" } } });
      say("Combinado, não criei nada. Quando quiser montar o time, é só pedir.");
      return true;
    }
    if (answer !== CREATE || proposal.status !== "pending") return false;
    const out = createFromProposal(store, enqueue, chief, proposal);
    if (!out.ok) {
      say(`Não consegui criar o time: falhou em ${out.step} (${out.why.slice(0, 160)}). Nada foi criado. Toque em ${CREATE} de novo, ou me diga o que ajustar.`);
      return true;
    }
    const done: TeamProposal = { ...proposal, status: "created", created: out.created };
    store.update("messages", card.id, { payload: { ...card.payload, team_proposal: done } });
    const receipt = store.insert("messages", {
      conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: chief.id, kind: "question", body: receiptText(done),
      payload: { options: [ALL_GOOD, UNDO], team_receipt_for: card.id }, status: "done", client_id: null,
    } as never) as Message;
    const q = store.insert("questions", {
      message_id: receipt.id, bot_id: chief.id, prompt: receipt.body, options: [ALL_GOOD, UNDO], allow_custom: false, answer: null, status: "open", answered_at: null,
    } as never);
    store.update("messages", receipt.id, { payload: { options: [ALL_GOOD, UNDO], team_receipt_for: card.id, question_id: q.id } });
    return true;
  }
  if (receiptOf) {
    const original = store.get("messages", receiptOf);
    const p = original?.payload?.team_proposal as TeamProposal | undefined;
    if (!p) return false;
    if (answer === ALL_GOOD) { say("Boa. Qualquer ajuste no time, é só me dizer."); return true; }
    if (answer !== UNDO) return false;
    if (p.status !== "created" || !p.created) { say("Esse time já foi desfeito."); return true; }
    if (Date.now() - Date.parse(p.created.at) > TEAM_SETUP.undoMs) {
      say("Já passou um dia, então não desfaço tudo de uma vez. Me diga quem sai do time e eu cuido disso.");
      return true;
    }
    undoProposal(store, p);
    store.update("messages", original!.id, { payload: { ...original!.payload, team_proposal: { ...p, status: "undone" } } });
    const parts = [p.created.channel_ids?.length ? `os canais ${(p.channels ?? []).map((c) => `#${c.name}`).join(", ")}` : p.created.team_id ? `o grupo ${p.name}` : "",
      p.created.server_id && p.server ? `o servidor ${p.server.name}` : ""].filter(Boolean);
    const rooms = parts.length ? ` e ${parts.join(" e ")}` : "";
    say(`Desfeito: ${p.bots.map((b) => b.name).join(", ")}${rooms} saíram, com as rotinas. Se quiser, monto outro do jeito que você preferir.`);
    return true;
  }
  return false;
}
