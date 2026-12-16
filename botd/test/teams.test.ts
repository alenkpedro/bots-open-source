// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Teams: a leader, members in roles, a shared board and knowledge base. The main Bot puts them together.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Message } from "../src/store.ts";
import { createTeam, teamTask, teamNote, teamPrompt, correctionCue, lessonLines, teamsOf, teamRemove, retireBot, deleteBots, deleteTeam, updateTeam, editBots, watchBoard, ROLES_ASK } from "../src/teams.ts";
import { turnContext, withReply } from "../src/team.ts";

function setup() {
  const store = new Store(null);
  const bot = (name: string) => store.insert("bots", { name, label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const chefe = bot("Chefe"), lia = bot("Lia"), davi = bot("Davi"), rui = bot("Rui");
  store.updateSettings({ primary_bot_id: chefe.id } as never);
  const woken: Array<[string, string, Message]> = [];
  return { store, chefe, lia, davi, rui, woken, enqueue: (b: string, c: string, m: Message) => { woken.push([b, c, m]); } };
}
const run = (store: Store, bot: { id: string }, conv: string) =>
  store.insert("runs", { bot_id: bot.id, conversation_id: conv, trigger_message_id: null, model: "auto", status: "running", error: null, started_at: null, finished_at: null } as never) as any;

test("the main Bot puts a team together: leader, roles, and the leader gets the kickoff", () => {
  const { store, chefe, lia, davi, rui, woken, enqueue } = setup();
  assert.match(createTeam(store, enqueue, lia, { name: "Site", leader: "Lia", members: [{ name: "Davi" }] }), /Only the user's main Bot/);
  assert.match(createTeam(store, enqueue, chefe, { name: "Site", leader: "Lia", members: [{ name: "Zeca" }] }), /don't exist yet: Zeca/);
  const r = createTeam(store, enqueue, chefe, { name: "Site novo", about: "Lançar o site em novembro", leader: "Lia", leader_role: "Produto",
    members: [{ name: "Davi", role: "Design" }, { name: "@rui", role: "Código" }] });
  assert.match(r, /Made the team Site novo: Lia leads, with Davi \(Design\), Rui \(Código\)/);
  const team = teamsOf(store, lia.id)[0];
  assert.equal(team.leader_bot_id, lia.id);
  assert.deepEqual(team.team?.roles, { [davi.id]: "Design", [rui.id]: "Código", [lia.id]: "Produto" });
  assert.deepEqual([...team.bot_ids].sort(), [lia.id, davi.id, rui.id].sort());
  assert.equal(woken.length, 1);
  assert.equal(woken[0][0], lia.id);
  assert.match(woken[0][2].body, /@Lia, você lidera a equipe Site novo/);
  assert.match(createTeam(store, enqueue, chefe, { name: "site novo", leader: "Lia", members: [{ name: "Davi" }] }), /already a team/);
});

test("the board and the knowledge base: members add and move tasks, save notes, and read them every turn", () => {
  const { store, chefe, lia, davi, rui, enqueue } = setup();
  createTeam(store, enqueue, chefe, { name: "Site", leader: "Lia", members: [{ name: "Davi", role: "Design" }, { name: "Rui", role: "Código" }] });
  const team = teamsOf(store, lia.id)[0];
  const r = run(store, lia, team.id);
  const added = teamTask(store, lia, r, { title: "Logo nova", detail: "3 opções", assignee: "@Davi" });
  assert.match(added, /Added \[\w{6}\] Logo nova for Davi/);
  const id = /\[(\w{6})\]/.exec(added)![1];
  assert.match(teamTask(store, davi, run(store, davi, team.id), { id, status: "doing" }), /→ fazendo/);
  assert.match(teamTask(store, lia, r, { title: "x", assignee: "Chefe" }), /isn't in this team/);
  assert.match(teamNote(store, rui, run(store, rui, team.id), { title: "Stack", body: "Next.js na Vercel" }), /Saved "Stack"/);
  assert.match(teamNote(store, rui, run(store, rui, team.id), { title: "stack", body: "Astro na Vercel" }), /Updated the note/);

  const lead = teamPrompt(store, team, lia), member = teamPrompt(store, team, davi);
  assert.match(lead, /You lead it/);
  assert.match(member, /Lia leads it and coordinates\. Your role: Design\./);
  assert.match(member, /Logo nova · fazendo · Davi/);
  assert.match(member, /Stack: Astro na Vercel/);
  assert.doesNotMatch(member, /Next\.js/);
  // In the group's turn context too.
  assert.match(turnContext(store, r, lia).rules, /You lead it/);

  // From its direct chat, a Bot in one team works on that team's board.
  const direct = store.insert("conversations", { kind: "direct", title: null, bot_ids: [davi.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  assert.match(teamTask(store, davi, run(store, davi, direct.id), { id, status: "done" }), /→ feito/);
  assert.match(teamTask(store, chefe, run(store, chefe, direct.id), { title: "x" }), /not in any team/);
});

test("the leader takes a Bot out of its team; the main Bot retires one (hidden); each knows its teams in its own chat", async () => {
  const { store, chefe, lia, davi, rui, enqueue } = setup();
  createTeam(store, enqueue, chefe, { name: "Site", leader: "Lia", members: [{ name: "Davi", role: "Design" }, { name: "Rui", role: "Código" }] });
  const team = teamsOf(store, lia.id)[0];
  const r = run(store, lia, team.id);
  teamTask(store, lia, r, { title: "Logo", assignee: "Davi" });
  assert.match(await teamRemove(store, davi, r, { name: "Rui" }), /isn't in a team you lead/);
  assert.match(await teamRemove(store, lia, r, { name: "Lia" }), /leads Site/);
  assert.match(await teamRemove(store, lia, r, { name: "Davi" }), /Took Davi out of Site/);
  const after = store.get("conversations", team.id)!;
  assert.ok(!after.bot_ids.includes(davi.id));
  assert.equal(after.team?.roles?.[davi.id], undefined);
  assert.equal(store.all("team_items").find((i) => i.title === "Logo")!.assignee_bot_id, null);
  assert.match(await teamRemove(store, lia, r, { name: "Rui" }), /left with one Bot/);

  assert.match(retireBot(store, lia, { name: "Rui" }), /Only the user's main Bot/);
  assert.match(retireBot(store, chefe, { name: "Rui" }), /Rui left the user's list/);
  assert.equal(store.all("bots").find((b) => b.name === "Rui")!.hidden, true);
  assert.match(retireBot(store, chefe, { name: "Chefe" }), /can't retire yourself/);

  const direct = store.insert("conversations", { kind: "direct", title: null, bot_ids: [lia.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  assert.match(turnContext(store, run(store, lia, direct.id), lia).rules, /You lead the team "Site"/);
});

test("delete asks on a card first: a no keeps everything; a yes deletes the team (and its Bots when asked)", async () => {
  const { store, chefe, lia, davi, rui, enqueue } = setup();
  createTeam(store, enqueue, chefe, { name: "Site", leader: "Lia", members: [{ name: "Davi" }, { name: "Rui" }] });
  const home = store.insert("conversations", { kind: "direct", title: null, bot_ids: [chefe.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const r = run(store, chefe, home.id);
  const cards = () => store.all("messages").filter((m) => m.kind === "approval");
  assert.match(await deleteBots(store, lia, r, { names: ["Rui"] }, async () => "approved"), /Only the user's main Bot/);
  assert.match(await deleteBots(store, chefe, r, { names: ["Rui"] }, async () => "rejected"), /said no; nothing was deleted/);
  assert.ok(store.all("bots").some((b) => b.name === "Rui"));
  assert.match(cards()[0].body, /Deletar o Bot Rui para sempre\?/);
  assert.match(await deleteTeam(store, chefe, r, { name: "site", with_bots: true }, async () => "approved"), /Deleted Site and Lia, Davi, Rui/);
  assert.match(cards()[1].body, /Deletar a equipe Site e os Bots Lia, Davi, Rui para sempre\?/);
  assert.equal(teamsOf(store, lia.id).length, 0);
  assert.deepEqual(store.all("bots").map((b) => b.name), ["Chefe"]);
  assert.equal(store.get("runs", r.id)!.status, "running", "back to work after the card");
  assert.ok(davi && rui);
});

test("update_team: the main Bot fixes a team (leader, roles, who's in it); the summary tells each member's job", async () => {
  const { store, chefe, lia, davi, rui, enqueue } = setup();
  store.update("bots", rui.id, { description: "Você corta os vídeos no Premiere, com sync e multicam." } as never);
  createTeam(store, enqueue, chefe, { name: "Edição", leader: "Chefe", members: [{ name: "Lia" }, { name: "Rui" }] });
  const team = teamsOf(store, rui.id)[0];
  assert.match(await updateTeam(store, lia, { name: "Edição", leader: "Rui" }), /Only the team's leader or the user's main Bot/);
  assert.match(await updateTeam(store, chefe, { name: "edição", leader: "Rui", remove: ["Chefe"], add: ["Davi"], roles: { Rui: "Rough cut", Davi: "Cor" } }),
    /Rui leads now.*took Chefe out/);
  const t = store.get("conversations", team.id)!;
  assert.equal(t.leader_bot_id, rui.id);
  assert.deepEqual([...t.bot_ids].sort(), [lia.id, rui.id, davi.id].sort());
  assert.equal(t.team?.roles?.[davi.id], "Cor");
  const home = store.insert("conversations", { kind: "direct", title: null, bot_ids: [chefe.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const rules = turnContext(store, run(store, chefe, home.id), chefe).rules;
  assert.match(rules, /The user's team "Edição"/);
  assert.match(rules, /Rui \[líder\] \(Rough cut\): Você corta os vídeos no Premiere/);
});

test("a loop between Bots stops after 12 calls in 10 minutes, with one line in the chat", async () => {
  const { relayAllowed, RELAY_LIMIT } = await import("../src/team.ts");
  const { store, lia, davi } = setup();
  const conv = store.insert("conversations", { kind: "group", title: "G", bot_ids: [lia.id, davi.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  for (let i = 0; i < RELAY_LIMIT; i++) {
    assert.equal(relayAllowed(store, conv.id), true);
    const m = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: lia.id, kind: "text", body: "@Davi", payload: {}, status: "done", client_id: null } as never) as any;
    store.insert("runs", { bot_id: davi.id, conversation_id: conv.id, trigger_message_id: m.id, model: "auto", status: "done", error: null, started_at: null, finished_at: null } as never);
  }
  assert.equal(relayAllowed(store, conv.id), false);
  assert.equal(relayAllowed(store, conv.id), false);
  assert.equal(store.all("messages").filter((m) => m.payload?.relay_paused).length, 1, "said once");
});

test("group rules reach every Bot in the group", () => {
  const { store, lia, davi } = setup();
  const conv = store.insert("conversations", { kind: "group", title: "G", bot_ids: [lia.id, davi.id], last_message_at: null, last_read_at: null, draft: "", team: { rules: "Cada um fala na sua vez." } } as never) as any;
  assert.match(turnContext(store, run(store, davi, conv.id), davi).rules, /Rules of this group, set by the user[\s\S]*Cada um fala na sua vez\./);
});

test("a folder is its own world; a team isn't (every group is a team now, and being in one doesn't hide the other Bots)", async () => {
  const { worldOf, findBot } = await import("../src/team.ts");
  const { store, chefe, lia, davi, rui, enqueue } = setup();
  createTeam(store, enqueue, chefe, { name: "Edição", leader: "Lia", members: [{ name: "Davi" }] });
  assert.equal(findBot(store, "Rui", lia.id)?.id, rui.id, "a team member still reaches the others");
  store.insert("conversations", { kind: "group", title: "Casa", bot_ids: [lia.id, davi.id], team: { folder: true }, last_message_at: null, last_read_at: null, draft: "" } as never);
  assert.deepEqual(worldOf(store, lia.id).map((b) => b.name).sort(), ["Chefe", "Davi", "Lia"], "in a folder: its Bots and the main Bot");
  assert.equal(findBot(store, "Rui", lia.id), undefined, "Rui is outside Lia's folder");
  assert.equal(findBot(store, "Davi", lia.id)?.id, davi.id);
  assert.equal(worldOf(store, chefe.id).length, 4, "the main Bot sees everyone");
  assert.equal(worldOf(store, rui.id).length, 4, "a Bot in no folder sees everyone");
});

test("edit_bots: the main Bot renames and re-labels many Bots at once, after one card", async () => {
  const { store, chefe, lia, davi, rui } = setup();
  const home = store.insert("conversations", { kind: "direct", title: null, bot_ids: [chefe.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const r = run(store, chefe, home.id);
  assert.match(await editBots(store, lia, r, { changes: [{ name: "Davi", new_name: "X" }] }, async () => "approved"), /Only the user's main Bot/);
  assert.match(await editBots(store, chefe, r, { changes: [{ name: "Davi", new_name: "Lia" }] }, async () => "approved"), /already a Bot called Lia/);
  const said = await editBots(store, chefe, r, { changes: [
    { name: "Davi", new_name: "Montador", label: "AE" }, { name: "rui", label: "Checador", job: "Você confere cada render antes da entrega." },
  ] }, async () => "approved");
  assert.match(said, /Changed 2 Bots/);
  const card = store.all("messages").filter((m) => m.kind === "approval").at(-1)!;
  assert.match(card.body, /Mudar 2 Bots\?/);
  assert.match(String(card.payload.command), /Davi: nome → Montador; rótulo → AE[\s\S]*Rui: rótulo → Checador; função nova/);
  assert.equal(store.get("bots", davi.id)!.name, "Montador");
  assert.equal(store.get("bots", rui.id)!.description, "Você confere cada render antes da entrega.");
  assert.match(await editBots(store, chefe, r, { changes: [{ name: "Lia", new_name: "Z" }] }, async () => "rejected"), /nothing was changed/);
  assert.equal(store.get("bots", lia.id)!.name, "Lia");
});

test("edit_bots changes skills too (same card); /name in a Bot's chat runs that Bot's own skill", async () => {
  const { expandSkill } = await import("../src/skills.ts");
  const { store, chefe, lia, davi } = setup();
  const home = store.insert("conversations", { kind: "direct", title: null, bot_ids: [chefe.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const r = run(store, chefe, home.id);
  store.insert("skills", { name: "Relatório", slug: "relatorio", when_to_use: "", instructions: "1. velho", status: "active", bot_id: davi.id } as never);
  const said = await editBots(store, chefe, r, { changes: [
    { name: "Davi", skills: [{ name: "Relatório", instructions: "1. novo" }, { name: "Post", instructions: "1. escreva" }] },
  ] }, async () => "approved");
  assert.match(said, /Changed 1 Bot/);
  assert.match(String(store.all("messages").filter((m) => m.kind === "approval").at(-1)!.payload.command), /Davi: habilidades: nova versão de \/relatorio, \+\/post/);
  assert.equal(store.all("skills").find((s) => s.slug === "relatorio")!.instructions, "1. novo");
  assert.equal(store.all("skills").find((s) => s.slug === "post")!.bot_id, davi.id);
  assert.match(await editBots(store, chefe, r, { changes: [{ name: "Lia", skills: [{ name: "Post", instructions: "x" }] }] }, async () => "approved"), /\/post is Davi's skill/);
  await editBots(store, chefe, r, { changes: [{ name: "Davi", remove_skills: ["/post"] }] }, async () => "approved");
  assert.equal(store.all("skills").some((s) => s.slug === "post"), false);
  // An edited .bots imported again: its "/relatorio-2"; "/relatorio" in its chat runs that one.
  store.insert("skills", { name: "Relatório", slug: "relatorio-2", when_to_use: "", instructions: "1. editado", status: "active", bot_id: lia.id } as never);
  assert.match(expandSkill(store, "/relatorio", lia.id, [lia.id]), /1\. editado/);
  assert.match(expandSkill(store, "/relatorio", davi.id, [davi.id]), /1\. novo/);
});

test("what the main Bot knows about the user reaches every Bot", async () => {
  const { memoryPrompt, remember } = await import("../src/memory.ts");
  const { store, chefe, lia } = setup();
  remember(store, chefe, null, "preference", "Alex prefere respostas curtas.");
  remember(store, chefe, null, "summary", "Montou a planilha de março.");
  const p = memoryPrompt(store, lia.id);
  assert.match(p, /About the user, shared by every Bot[\s\S]*Alex prefere respostas curtas\./);
  assert.doesNotMatch(p, /planilha de março/, "past work stays the main Bot's");
});

test("roles left blank: the leader is asked to give them (the main Bot's team and one made in the app)", async () => {
  const { store, chefe, lia, davi, rui, woken, enqueue } = setup();
  store.update("bots", davi.id, { description: "Desenha as telas" } as never);
  ROLES_ASK.ms = 20;
  watchBoard(store, enqueue);
  createTeam(store, enqueue, chefe, { name: "Site", leader: "Lia", members: [{ name: "Davi" }, { name: "Rui", role: "Código" }] });
  assert.match(woken[0][2].body, /Sem cargo ainda: Davi: Desenha as telas\. Dê um cargo curto/);
  assert.doesNotMatch(woken[0][2].body, /Sem cargo ainda:[^.]*Rui/);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(woken.length, 1, "the kickoff already asked");
  // In the app: the group first, then its leader and roles.
  const g = store.insert("conversations", { kind: "group", title: "Loja", bot_ids: [lia.id, davi.id, rui.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  store.update("conversations", g.id, { leader_bot_id: lia.id, team: { roles: { [rui.id]: "Código" } } } as never);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(woken.length, 2);
  assert.equal(woken[1][0], lia.id);
  assert.match(woken[1][2].body, /^@Lia você lidera a equipe Loja\. Sem cargo ainda: Davi/);
});

test("in a group, a Bot knows what was said in its private chat (the same Orion)", () => {
  const { store, lia, davi } = setup();
  const own = store.insert("conversations", { kind: "direct", title: null, bot_ids: [lia.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const say = (conv: string, kind: "user" | "bot", body: string) => store.insert("messages", { conversation_id: conv, author_kind: kind, author_bot_id: kind === "bot" ? lia.id : null, kind: "text", body, payload: {}, status: "done", client_id: null } as never);
  say(own.id, "user", "Vamos lançar o curso em março, preço 497");
  say(own.id, "bot", "Anotado: março, R$ 497.");
  const group = store.insert("conversations", { kind: "group", title: "Lançamento", bot_ids: [lia.id, davi.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const rules = turnContext(store, run(store, lia, group.id), lia).rules;
  assert.match(rules, /You also talk with the user in private[\s\S]*User: Vamos lançar o curso em março, preço 497\nYou: Anotado: março, R\$ 497\./);
  assert.doesNotMatch(turnContext(store, run(store, davi, group.id), davi).rules, /em março/, "only its own private chat");
});

test("a task's id pasted in a chat says what the task is; team_task with only the id reads it", () => {
  const { store, chefe, lia, enqueue } = setup();
  createTeam(store, enqueue, chefe, { name: "Site", leader: "Lia", members: [{ name: "Davi", role: "Design" }] });
  const team = teamsOf(store, lia.id)[0];
  const added = teamTask(store, lia, run(store, lia, team.id), { title: "Nova home", detail: "Hero com o mascote", assignee: "Davi" });
  const short = added.match(/\[([0-9a-f]{6})\]/)![1];
  const full = store.all("team_items")[0].id;
  assert.match(teamTask(store, lia, run(store, lia, team.id), { id: `[${short}]` }), /Task \[[0-9a-f]{6}\] on team Site's board: "Nova home" \(a fazer, with Davi\)\nHero com o mascote/);
  const direct = store.insert("conversations", { kind: "direct", title: null, bot_ids: [chefe.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  for (const id of [short, full]) {
    const m = store.insert("messages", { conversation_id: direct.id, author_kind: "user", author_bot_id: null, kind: "text", body: `o que é a ${id}?`, payload: {}, status: "done", client_id: null } as never) as Message;
    assert.match(withReply(store, m), /What the ids in this message are:\nTask \[[0-9a-f]{6}\] on team Site's board: "Nova home"/);
  }
  const plain = store.insert("messages", { conversation_id: direct.id, author_kind: "user", author_bot_id: null, kind: "text", body: "faz uma década", payload: {}, status: "done", client_id: null } as never) as Message;
  assert.equal(withReply(store, plain), "faz uma década");
});

test("lessons: a mistake pointed out becomes one line in Lições, read by the whole team before working (Alex, 28/10)", () => {
  const { store, chefe, lia, davi, enqueue } = setup();
  createTeam(store, enqueue, chefe, { name: "Edição", leader: "Lia", members: [{ name: "Davi", role: "Revisão" }] });
  const team = teamsOf(store, lia.id)[0];
  const say = (from: any, body: string, kind = "bot") => store.insert("messages", { conversation_id: team.id, author_kind: kind, author_bot_id: from?.id ?? null, kind: "text", body, payload: {}, status: "done", client_id: null } as never) as Message;
  // The user correcting, or a reviewer pointing out an error: the cue says to fix and save the lesson.
  assert.match(correctionCue(store, lia, say(null, "Você cortou a última palavra da fala de novo", "user")), /save the lesson with team_note lesson/);
  assert.match(correctionCue(store, lia, say(davi, "@Lia o take 3 ficou errado, tem o diretor falando")), /Davi may be pointing out a mistake/);
  assert.equal(correctionCue(store, lia, say(null, "Ótimo, pode seguir com o 03", "user")), "", "praise isn't a correction");
  assert.equal(correctionCue(store, lia, say(lia, "Errei o nome do arquivo")), "", "its own message");
  // Saved as lines of one note, never a repeat.
  assert.match(teamNote(store, lia, run(store, lia, team.id), { lesson: "Nunca cortar a última palavra: deixar 4 frames depois da fala." }), /Saved the lesson in "Lições"/);
  teamNote(store, davi, run(store, davi, team.id), { lesson: "Take com o diretor lendo a fala não entra nos selects." });
  assert.match(teamNote(store, lia, run(store, lia, team.id), { lesson: "nunca cortar a última palavra: deixar 4 frames depois da fala." }), /already there/);
  const lines = lessonLines(store, team.id);
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^- \d\d\/\d\d · Davi: Take com o diretor/);
  // Everyone reads them before working.
  assert.match(teamPrompt(store, team, davi), /Lições da equipe[\s\S]*Nunca cortar a última palavra[\s\S]*Take com o diretor/);
});

