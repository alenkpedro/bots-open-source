// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A team made to measure (team-setup.ts): one card, everything made with one tap, a failure leaves nothing behind,
// and "Desfazer" takes it all back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot, type Run, type Message } from "../src/store.ts";
import { proposeTeam, teamAnswer, channelName, serverIcon, CREATE, LATER, UNDO, ALL_GOOD, type TeamProposal } from "../src/team-setup.ts";

function world() {
  const store = new Store(null);
  const chief = store.insert("bots", { name: "Bento", label: null, description: "Seu Bot principal.", avatar_seed: "m:0:0", avatar_url: null, model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [chief.id], last_message_at: new Date().toISOString(), last_read_at: null, draft: "" } as never) as { id: string };
  const run = { id: "r1", bot_id: chief.id, conversation_id: conv.id, trigger_message_id: null } as unknown as Run;
  const woken: string[] = [];
  const enqueue = (botId: string) => { woken.push(botId); };
  return { store, chief, conv, run, enqueue, woken };
}

const TEAM = {
  name: "Canal do YouTube", about: "Vídeos sobre GTA 6.", leader: "Leon", asks_first: "publicar vídeos",
  bots: [
    { name: "Leon", role: "Estratégia", job: "Você escolhe as pautas do canal.", first_task: "Liste 5 pautas para a semana.",
      routines: [{ name: "Pautas da segunda", cron: "0 9 * * 1", instructions: "Traga 5 ideias de pauta." }] },
    { name: "Bia", role: "Roteiro", job: "Você escreve os roteiros.", first_task: "Escreva o roteiro da pauta escolhida." },
    { name: "Rafa", role: "Montagem", job: "Você monta os vídeos." },
  ],
};

/** The user's answer to a question card, as the app sends it. */
function answer(w: ReturnType<typeof world>, card: Message, text: string): Run {
  const q = w.store.all("questions").find((x) => x.message_id === card.id)!;
  const msg = w.store.insert("messages", { conversation_id: w.conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: text, payload: { answers_question_id: q.id }, status: "done", client_id: null } as never) as Message;
  return { ...w.run, id: `r-${text}`, trigger_message_id: msg.id } as Run;
}
const lastCard = (w: ReturnType<typeof world>) => w.store.all("messages").filter((m) => m.kind === "question").at(-1)!;

test("propose_team checks the team and shows one card; nothing is created yet", () => {
  const w = world();
  assert.match(proposeTeam(w.store, w.run, w.chief, { name: "", bots: TEAM.bots }), /needs a name/);
  assert.match(proposeTeam(w.store, w.run, w.chief, { name: "X", bots: Array.from({ length: 13 }, (_, i) => ({ name: `B${i}`, job: "x" })) }), /up to 12/);
  assert.match(proposeTeam(w.store, w.run, w.chief, { name: "X", bots: [{ name: "Bento", job: "x" }] }), /already a Bot called Bento/);
  assert.match(proposeTeam(w.store, w.run, w.chief, { ...TEAM, leader: "Fulano" }), /leader must be one of/);
  assert.match(proposeTeam(w.store, w.run, w.chief, TEAM), /card is shown/);
  const card = lastCard(w);
  assert.deepEqual(card.payload.options, [CREATE, "Ajustar", LATER]);
  assert.match(card.body, /Leon \(Estratégia\), Bia \(Roteiro\), Rafa \(Montagem\)/);
  assert.equal(w.store.all("bots").length, 1, "nothing made before the tap");
});

test("only the main Bot proposes a team", () => {
  const w = world();
  const other = w.store.insert("bots", { name: "Outro", label: null, description: "x", avatar_seed: "m:1:1", avatar_url: null, model: null, pinned: false, hidden: false } as never) as Bot;
  assert.match(proposeTeam(w.store, w.run, other, TEAM), /Only the user's main Bot/);
});

test("\"Criar o time\" makes every Bot, routine and the group at once, then a receipt; \"Desfazer\" takes it all back", () => {
  const w = world();
  proposeTeam(w.store, w.run, w.chief, TEAM);
  const card = lastCard(w);
  const said: string[] = [];
  assert.ok(teamAnswer(w.store, w.enqueue, answer(w, card, CREATE), w.chief, (t) => { said.push(t); }));
  const names = w.store.all("bots").map((b) => b.name).sort();
  assert.deepEqual(names, ["Bento", "Bia", "Leon", "Rafa"]);
  assert.equal(w.store.all("routines").filter((r) => r.name === "Pautas da segunda").length, 1);
  const group = w.store.all("conversations").find((c) => c.kind === "group" && c.title === "Canal do YouTube");
  assert.ok(group, "the team's group");
  assert.equal(group!.leader_bot_id, w.store.all("bots").find((b) => b.name === "Leon")!.id);
  assert.equal((w.store.get("messages", card.id)!.payload.team_proposal as TeamProposal).status, "created");
  const receipt = lastCard(w);
  assert.deepEqual(receipt.payload.options, [ALL_GOOD, UNDO]);
  assert.match(receipt.body, /Leon: Liste 5 pautas/);
  assert.match(receipt.body, /aprovação para: publicar vídeos/);

  assert.ok(teamAnswer(w.store, w.enqueue, answer(w, receipt, UNDO), w.chief, (t) => { said.push(t); }));
  assert.deepEqual(w.store.all("bots").map((b) => b.name), ["Bento"]);
  assert.equal(w.store.all("routines").length, 0);
  assert.ok(!w.store.all("conversations").some((c) => c.kind === "group" && c.title === "Canal do YouTube"));
  assert.match(said.at(-1)!, /^Desfeito: Leon, Bia, Rafa e o grupo Canal do YouTube/);
  assert.ok(teamAnswer(w.store, w.enqueue, answer(w, receipt, UNDO), w.chief, (t) => { said.push(t); }));
  assert.match(said.at(-1)!, /já foi desfeito/);
});

test("a step that fails creates nothing and says which step", () => {
  const w = world();
  proposeTeam(w.store, w.run, w.chief, { ...TEAM, bots: [TEAM.bots[0], { ...TEAM.bots[1], routines: [{ name: "Ruim", cron: "todo dia", instructions: "x" }] }] });
  const said: string[] = [];
  teamAnswer(w.store, w.enqueue, answer(w, lastCard(w), CREATE), w.chief, (t) => { said.push(t); });
  assert.deepEqual(w.store.all("bots").map((b) => b.name), ["Bento"], "Leon, made first, was taken back");
  assert.equal(w.store.all("routines").length, 0);
  assert.match(said[0], /falhou em rotina "Ruim" de Bia/);
});

test("\"Agora não\" makes nothing; \"Ajustar\" or words of their own go to the Bot as usual", () => {
  const w = world();
  proposeTeam(w.store, w.run, w.chief, TEAM);
  const card = lastCard(w);
  assert.equal(teamAnswer(w.store, w.enqueue, answer(w, card, "Ajustar"), w.chief, () => {}), false);
  assert.equal(teamAnswer(w.store, w.enqueue, answer(w, card, "tira o Rafa"), w.chief, () => {}), false);
  const said: string[] = [];
  assert.ok(teamAnswer(w.store, w.enqueue, answer(w, card, LATER), w.chief, (t) => { said.push(t); }));
  assert.match(said[0], /não criei nada/);
  assert.equal(w.store.all("bots").length, 1);
});

const CHANNELS = [
  { name: "#Pauta", about: "Ideias e pautas da semana.", bots: ["Leon", "Bia"] },
  { name: "roteiro", bots: ["Bia"] },
  { name: "Produção Final", about: "Montagem e publicação.", bots: ["Rafa", "Leon"] },
];

test("propose_team checks the channels: short lowercase names, Bots of the team, up to 10", () => {
  const w = world();
  assert.match(proposeTeam(w.store, w.run, w.chief, { ...TEAM, channels: Array.from({ length: 11 }, (_, i) => ({ name: `c${i}`, bots: ["Leon"] })) }), /up to 10 channels/);
  assert.match(proposeTeam(w.store, w.run, w.chief, { ...TEAM, channels: [{ name: "pauta", bots: ["Fulano"] }] }), /isn't on the team/);
  assert.match(proposeTeam(w.store, w.run, w.chief, { ...TEAM, channels: [{ name: "pauta", bots: [] }] }), /at least one/);
  assert.match(proposeTeam(w.store, w.run, w.chief, { ...TEAM, channels: [{ name: "#", bots: ["Leon"] }] }), /needs a short name/);
  assert.match(proposeTeam(w.store, w.run, w.chief, { ...TEAM, channels: [{ name: "Pauta", bots: ["Leon"] }, { name: "#pauta", bots: ["Bia"] }] }), /Two channels/);
  assert.equal(channelName("  #Produção Final  "), "produção-final");
  assert.match(proposeTeam(w.store, w.run, w.chief, { ...TEAM, channels: CHANNELS }), /card is shown/);
  const card = lastCard(w);
  const p = card.payload.team_proposal as TeamProposal;
  assert.deepEqual(p.channels!.map((c) => c.name), ["pauta", "roteiro", "produção-final"]);
  assert.match(card.body, /Canais: #pauta, #roteiro, #produção-final/);
});

test("\"Criar o time\" with channels makes one group per channel with its Bots; \"Desfazer\" removes them", () => {
  const w = world();
  proposeTeam(w.store, w.run, w.chief, { ...TEAM, channels: CHANNELS });
  const said: string[] = [];
  assert.ok(teamAnswer(w.store, w.enqueue, answer(w, lastCard(w), CREATE), w.chief, (t) => { said.push(t); }));
  const id = (n: string) => w.store.all("bots").find((b) => b.name === n)!.id;
  const groups = w.store.all("conversations").filter((c) => c.kind === "group");
  assert.deepEqual(groups.map((c) => c.title).sort(), ["pauta", "produção-final", "roteiro"], "no extra group for the team");
  const pauta = groups.find((c) => c.title === "pauta")!;
  assert.deepEqual(pauta.bot_ids, [id("Leon"), id("Bia")]);
  assert.equal(pauta.leader_bot_id, id("Leon"));
  assert.equal(pauta.team?.about, "Ideias e pautas da semana.");
  assert.equal((pauta.team?.roles as Record<string, string>)[id("Bia")], "Roteiro");
  const roteiro = groups.find((c) => c.title === "roteiro")!;
  assert.deepEqual(roteiro.bot_ids, [id("Bia")], "a channel with one Bot");
  assert.equal(roteiro.leader_bot_id, null, "the leader leads only the channels it's in");
  const receipt = lastCard(w);
  assert.match(receipt.body, /#pauta \(Leon, Bia\)/);
  const created = (w.store.get("messages", w.store.all("messages").find((m) => (m.payload.team_proposal as TeamProposal | undefined)?.status === "created")!.id)!.payload.team_proposal as TeamProposal).created!;
  assert.equal(created.channel_ids!.length, 3);
  assert.equal(created.team_id, null);

  assert.ok(teamAnswer(w.store, w.enqueue, answer(w, receipt, UNDO), w.chief, (t) => { said.push(t); }));
  assert.equal(w.store.all("conversations").filter((c) => c.kind === "group").length, 0);
  assert.deepEqual(w.store.all("bots").map((b) => b.name), ["Bento"]);
  assert.match(said.at(-1)!, /os canais #pauta, #roteiro, #produção-final/);
});

test("a failing step with channels leaves no channel behind", () => {
  const w = world();
  proposeTeam(w.store, w.run, w.chief, { ...TEAM, channels: CHANNELS, bots: [TEAM.bots[0], TEAM.bots[1], { ...TEAM.bots[2], routines: [{ name: "Ruim", cron: "nunca", instructions: "x" }] }] });
  const said: string[] = [];
  teamAnswer(w.store, w.enqueue, answer(w, lastCard(w), CREATE), w.chief, (t) => { said.push(t); });
  assert.equal(w.store.all("conversations").filter((c) => c.kind === "group").length, 0);
  assert.deepEqual(w.store.all("bots").map((b) => b.name), ["Bento"]);
});

const SERVER = { name: "YouTube", icon: "▶️", about: "Canal sobre GTA 6 para quem joga no console." };

test("propose_team with a server: the icon is one letter or emoji, and a server name already taken is refused", () => {
  const w = world();
  assert.match(proposeTeam(w.store, w.run, w.chief, { ...TEAM, server: { name: "instagram da loja", icon: "abc" } }), /card is shown/);
  const p = lastCard(w).payload.team_proposal as TeamProposal;
  assert.deepEqual(p.server, { name: "instagram da loja", icon: "A", about: "" });
  assert.match(lastCard(w).body, /Tudo no servidor instagram da loja/);
  assert.equal(serverIcon("", "ótimo"), "Ó", "no icon: the name's first letter");
  assert.equal(serverIcon("🎬 filme", "x"), "🎬");
  w.store.insert("conversations", { kind: "group", title: "YouTube", bot_ids: [], last_message_at: null, last_read_at: null, draft: "", team: { folder: true } } as never);
  assert.match(proposeTeam(w.store, w.run, w.chief, { ...TEAM, server: SERVER }), /already a server called YouTube/);
});

test("\"Criar o time\" with a server makes the server with the Bots in it, its icon and about; \"Desfazer\" removes it too", () => {
  const w = world();
  proposeTeam(w.store, w.run, w.chief, { ...TEAM, channels: CHANNELS, server: SERVER });
  const said: string[] = [];
  assert.ok(teamAnswer(w.store, w.enqueue, answer(w, lastCard(w), CREATE), w.chief, (t) => { said.push(t); }));
  const ids = ["Leon", "Bia", "Rafa"].map((n) => w.store.all("bots").find((b) => b.name === n)!.id);
  const server = w.store.all("conversations").find((c) => c.team?.folder)!;
  assert.equal(server.title, "YouTube");
  assert.deepEqual(server.bot_ids, ids, "the team's Bots live in it (the main Bot stays above)");
  assert.deepEqual(server.team, { folder: true, icon: "▶️", about: SERVER.about });
  assert.equal(w.store.all("conversations").filter((c) => c.kind === "group" && !c.team?.folder).length, 3, "the channels are separate rooms, of the server's Bots");
  const receipt = lastCard(w);
  assert.match(receipt.body, /Ficam no servidor YouTube/);
  const created = (w.store.all("messages").map((m) => m.payload.team_proposal as TeamProposal | undefined).find((p) => p?.status === "created"))!.created!;
  assert.equal(created.server_id, server.id);

  assert.ok(teamAnswer(w.store, w.enqueue, answer(w, receipt, UNDO), w.chief, (t) => { said.push(t); }));
  assert.equal(w.store.all("conversations").filter((c) => c.kind === "group").length, 0, "server and channels gone");
  assert.deepEqual(w.store.all("bots").map((b) => b.name), ["Bento"]);
  assert.match(said.at(-1)!, /os canais #pauta, #roteiro, #produção-final e o servidor YouTube saíram/);
});

test("a step that fails after the server was made takes the server back too", () => {
  const w = world();
  proposeTeam(w.store, w.run, w.chief, { ...TEAM, channels: CHANNELS, server: SERVER });
  const insert = w.store.insert.bind(w.store);
  (w.store as unknown as { insert: typeof insert }).insert = ((table: string, row: Record<string, unknown>) => {
    if (table === "conversations" && row.title === "roteiro") throw new Error("sem rede");
    return insert(table as never, row as never);
  }) as typeof insert;
  const said: string[] = [];
  teamAnswer(w.store, w.enqueue, answer(w, lastCard(w), CREATE), w.chief, (t) => { said.push(t); });
  assert.match(said[0], /falhou em o canal #roteiro/);
  assert.equal(w.store.all("conversations").filter((c) => c.kind === "group").length, 0, "no server and no channel left");
  assert.deepEqual(w.store.all("bots").map((b) => b.name), ["Bento"]);
});

// Alex, 15/11: Helena asked Pixel (the main Bot) in their thread, and Pixel's team card landed there, where the user
// can only read: "Criar o time" failed. A card from a thread between two Bots goes to the Bot's own chat with the user,
// under one line saying who asked. And a team of 9 fits (it had to squeeze 9 roles into 6 Bots).
test("a team card asked for in a thread between two Bots goes to the main Bot's chat with the user", () => {
  const w = world();
  const helena = w.store.insert("bots", { name: "Helena", label: null, description: "", avatar_seed: "m:0:1", avatar_url: null, model: null, pinned: false, hidden: false } as never) as Bot;
  const pair = w.store.insert("conversations", { kind: "pair", title: null, bot_ids: [w.chief.id, helena.id], last_message_at: null, last_read_at: null, draft: "" } as never) as { id: string };
  const run = { ...w.run, id: "r-pair", conversation_id: pair.id } as Run;
  const nine = Array.from({ length: 9 }, (_, i) => ({ name: `Papel${i}`, role: "x", job: "Você faz uma parte." }));
  assert.match(proposeTeam(w.store, run, w.chief, { name: "Fábrica de Dark", leader: "Papel0", bots: nine }), /card is shown/);
  const card = lastCard(w);
  assert.equal(card.conversation_id, w.conv.id, "the card is in the user's chat with the main Bot");
  const note = w.store.all("messages").find((m) => m.conversation_id === w.conv.id && m.payload.asked_in_pair_run === "r-pair");
  assert.match(note!.body, /^Helena me pediu isto/);
  assert.equal(w.store.all("messages").filter((m) => m.conversation_id === pair.id).length, 0, "nothing for the user in the Bots' thread");
});
