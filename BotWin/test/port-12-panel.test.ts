// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The 1.2 right panel, teams and Novo Bot / Nova equipe: the pure parts (lib/panelExtra.ts), against the Mac's
// DetailsPanel.swift, Groups.swift, GroupEditor.swift, GroupPeople.swift, TeamViews.swift, RoutineViews.swift,
// NewBotViews.swift and ComputerScreen.swift. No network, no .env.local, nothing of this computer.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  countLabel, routinesPausedLabel, routinesDeletedLabel, tasksDeletedLabel, tasksMovedLabel, skillsDeletedLabel, memoriesDeletedLabel, BOARD_COLUMNS, skillsFileName,
  botStateLine, toneColor, routineWhen, routineCheckLine, noRoutinesLine, emptyQueueLine, isLocalLink, libraryWeek, libraryGroups, libraryFileLine,
  screenCardText, SCREEN_LATE_MS, groupStateLine, groupFooter, memberSubtitle, memberLine, newTeamStatus, teamModeLine, pickTitle, groupNameHint,
  peopleCount, ownLines, withoutBot, withConnector, shortTitle, newBotPreview, readyRoutineLine, readyAppsLine,
} from "../src/renderer/lib/panelExtra.ts";
import { BOT_ROLES } from "../src/renderer/lib/roles.ts";
import type { BotRow, Conversation, RoutineRow } from "../src/renderer/lib/models.ts";

const routine = (o: Partial<RoutineRow> = {}): RoutineRow => ({
  id: "r1", bot_id: "b1", name: "Resumo", cron: "0 9 * * 1-5", timezone: "America/Sao_Paulo", instructions: "", enabled: true,
  next_run_at: null, last_run_at: null, created_at: "2026-10-01T00:00:00Z", ...o,
});
const bot = (o: Partial<BotRow> = {}) => ({ id: "b1", name: "Kirk", description: "", label: null, avatar_seed: "m:0:1", avatar_url: null, created_at: "2026-10-01T00:00:00Z", ...o }) as unknown as BotRow;
const conv = (o: Partial<Conversation> = {}) => ({ id: "c1", kind: "group", title: null, bot_ids: ["b1", "b2"], leader_bot_id: null, team: null, created_at: "2026-10-01T00:00:00Z", ...o }) as unknown as Conversation;

test("the pile's notices say how many, in Portuguese (DetailsPanel, TeamBoard, SkillList, MemoryList)", () => {
  assert.equal(countLabel(1, "x", "xs"), "1 x");
  assert.equal(routinesPausedLabel(1), "1 rotina pausada");
  assert.equal(routinesPausedLabel(3), "3 rotinas pausadas");
  assert.equal(routinesDeletedLabel(2), "2 rotinas apagadas");
  assert.equal(tasksDeletedLabel(1), "1 tarefa apagada");
  assert.equal(tasksMovedLabel(1, "Feito"), "1 tarefa em Feito");
  assert.equal(tasksMovedLabel(4, "A fazer"), "4 tarefas em A fazer");
  assert.equal(skillsDeletedLabel(5), "5 habilidades apagadas");
  assert.equal(memoriesDeletedLabel(1), "1 memória apagada");
  assert.deepEqual(BOARD_COLUMNS.map((c) => c.label), ["A fazer", "Fazendo", "Feito"]);
  assert.equal(skillsFileName("Kirk", 3), "Kirk · 3 habilidades.bots");
  assert.equal(skillsFileName("A/B", 1), "A-B · 1 habilidades.bots");
});

test("a Bot's state, in the Mac's order of what matters (DetailsPanel.state)", () => {
  const base = { cloudSilent: false, agentOffline: false, botsPaused: false, paused: false, queued: 0, waiting: false, running: 0 };
  assert.deepEqual(botStateLine({ ...base, cloudSilent: true, agentOffline: true }), ["A nuvem não responde", "danger"]);
  assert.deepEqual(botStateLine({ ...base, agentOffline: true }), ["Agente desligado", "danger"]);
  assert.deepEqual(botStateLine({ ...base, botsPaused: true, paused: true }), ["Pausado com todos os Bots", "warning"]);
  assert.deepEqual(botStateLine({ ...base, paused: true }), ["Pausado", "warning"]);
  assert.deepEqual(botStateLine({ ...base, paused: true, queued: 2 }), ["Pausado · 2 na fila", "warning"]);
  assert.deepEqual(botStateLine({ ...base, waiting: true, running: 1 }), ["Esperando você", "warning"]);
  // An approval from a paused Bot: the header, the list and the profile all say it waits for you (review, 28/10).
  assert.deepEqual(botStateLine({ ...base, waiting: true, paused: true }), ["Esperando você", "warning"]);
  assert.deepEqual(botStateLine({ ...base, inLine: true }), ["Na fila", "subtle"]);
  assert.deepEqual(botStateLine({ ...base, running: 1 }), ["Trabalhando agora · 1 tarefa", "success"]);
  assert.deepEqual(botStateLine({ ...base, running: 3 }), ["Trabalhando agora · 3 tarefas", "success"]);
  assert.deepEqual(botStateLine(base), ["Livre", "subtle"]);
  assert.equal(toneColor("subtle"), "var(--text-subtle)");
});

test("a routine's 'when' covers events, watched things and webhooks (DetailsPanel.when)", () => {
  assert.equal(routineWhen(routine({ trigger: "github" })), "Quando houver eventos no GitHub");
  assert.equal(routineWhen(routine({ trigger: "slack" })), "Quando chegar algo no Slack");
  assert.equal(routineWhen(routine({ trigger: "email", trigger_config: { query: "from:banco" } })), "Quando chegar um e-mail: from:banco");
  assert.equal(routineWhen(routine({ trigger: "webhook", trigger_config: { service: "Stripe", events: ["invoice.paid"] } })), "Quando Stripe avisar: invoice.paid");
  assert.equal(routineWhen(routine({ enabled: false })), "Dias úteis às 9:00 · pausada");
  assert.equal(routineWhen(routine()), "Dias úteis às 9:00");
  assert.equal(routineWhen(routine({ trigger_config: { once: true }, enabled: false })), "Uma vez · pausada");
});

test("the check before each run, in words (RoutineCard)", () => {
  assert.equal(routineCheckLine(routine(), "Kirk"), null);
  assert.equal(routineCheckLine(routine({ trigger_config: { check: { url: "https://x.com/feed" } } }), "Kirk"),
    "Antes, confere https://x.com/feed; só acorda Kirk se mudou (sem gastar nada quando não muda).");
  assert.equal(routineCheckLine(routine({ trigger_config: { check: { command: "test -f x", when: "ok" } } }), null), "Antes, roda test -f x; só acorda o Bot se der certo.");
  assert.equal(noRoutinesLine("Kirk"), "Rotinas são tarefas que Kirk faz sozinho, no horário que você escolher.");
  assert.equal(emptyQueueLine("Kirk"), "Nada esperando. Rotinas e mensagens de outros Bots aparecem aqui enquanto Kirk está ocupado ou pausado.");
});

test("the Biblioteca leaves local pages out and groups by week (PanelLinks.isLocal, PanelFiles.library)", () => {
  for (const h of ["localhost", "127.0.0.1", "0.0.0.0", "meu-pc.local", "app.localhost", "", null]) assert.equal(isLocalLink(h), true, String(h));
  assert.equal(isLocalLink("github.com"), false);
  const now = new Date(2026, 9, 25, 12); // a Sunday
  assert.equal(libraryWeek(new Date(2026, 9, 25, 9), now), "Esta semana");
  assert.equal(libraryWeek(new Date(2026, 9, 20), now), "Semana passada");
  assert.equal(libraryWeek(new Date(2026, 9, 18), now), "Semana passada");
  assert.equal(libraryWeek(new Date(2026, 8, 3), now), "Setembro De 2026");
  const groups = libraryGroups([new Date(2026, 9, 25), new Date(2026, 9, 20), new Date(2026, 9, 24), new Date(2026, 8, 3)], (d) => d, now);
  assert.deepEqual(groups.map((g) => [g.title, g.items.length]), [["Esta semana", 1], ["Semana passada", 2], ["Setembro De 2026", 1]]);
  assert.equal(libraryFileLine("image/png", "2 MB", true, "há 2 dias"), "Imagem · você mandou · há 2 dias");
  assert.equal(libraryFileLine("video/mp4", "2 MB", false, "ontem"), "Vídeo · ontem");
  assert.equal(libraryFileLine("application/pdf", "120 KB", false, "agora"), "120 KB · agora");
});

test("the Computador tab's sleeping card (ComputerPanel)", () => {
  assert.deepEqual(screenCardText("Kirk", false, false), { title: "Kirk está descansando", line: "Clique para acordar e ver a tela." });
  assert.deepEqual(screenCardText("Kirk", false, true), { title: "A tela de Kirk está desligada", line: "Ela liga quando houver lugar. Clique para tentar agora." });
  assert.equal(screenCardText("Kirk", true, false).title, "Acordando…");
  assert.equal(SCREEN_LATE_MS, 20_000);
});

test("a team's state, members and footer (GroupPanel, GroupMembers.subtitle)", () => {
  assert.equal(groupStateLine(0, 0, true), "Todos livres");
  assert.equal(groupStateLine(2, 1, true), "2 trabalhando · 1 tarefa aberta");
  assert.equal(groupStateLine(0, 3, true), "3 tarefas abertas");
  assert.equal(groupStateLine(0, 3, false), "Todos livres");
  assert.match(groupFooter(true), /^Sem @menção, responde quem faz mais sentido para a mensagem; o líder coordena o trabalho\. Com @Nome/);
  assert.match(groupFooter(false), /^Sem @menção, responde quem faz mais sentido para a mensagem\. Com @Nome/);
  const c = conv({ leader_bot_id: "b1", team: { roles: { b1: "Líder de design", b2: "Código" } } as Conversation["team"] });
  assert.equal(memberSubtitle(c, bot(), true), "Líder de design");
  assert.equal(memberSubtitle(conv({ leader_bot_id: "b1", team: { roles: { b1: "Design" } } as Conversation["team"] }), bot(), true), "Líder · Design");
  assert.equal(memberSubtitle(conv({ leader_bot_id: "b1" }), bot(), true), "Líder");
  assert.equal(memberSubtitle(c, bot({ id: "b2" }), true), "Código");
  assert.equal(memberSubtitle(conv(), bot({ description: "Cuida do e-mail" }), false), "Cuida do e-mail");
  assert.equal(memberSubtitle(conv(), bot(), false), "Sem função definida");
  assert.equal(memberLine("Design", "de Ana"), "Design · de Ana");
  assert.equal(memberLine(null, "de Ana"), "de Ana");
  assert.equal(memberLine("  ", null), "");
});

test("Nova equipe: status, the two ways and the name's hint (NewGroupSheet, GroupNameField)", () => {
  assert.equal(newTeamStatus([]), "Escolha pelo menos 2 Bots");
  assert.equal(newTeamStatus(["Kirk"]), "Kirk e mais 1, pelo menos");
  assert.equal(newTeamStatus(["Kirk", "Vega"]), "Kirk e Vega");
  assert.equal(newTeamStatus(["Kirk", "Vega", "Orion", "Lena"]), "Kirk, Vega e mais 2");
  assert.equal(teamModeLine(true), "Você fala com o líder, e ele divide o trabalho pelos cargos.");
  assert.equal(teamModeLine(false), "Todos respondem quando faz sentido. Escreva @Nome para chamar um deles.");
  assert.equal(pickTitle(6), "Quem entra");
  assert.equal(pickTitle(7), "Quem entra · sem @menção, só o coordenador responde");
  assert.equal(groupNameHint("", "Você, Kirk e Vega"), "Sem nome, fica Você, Kirk e Vega.");
  assert.equal(groupNameHint("Lançamento", "x"), "Salvo quando você fecha.");
});

test("Pessoas and what each Bot may use (GroupPeopleSection, GroupFreedom)", () => {
  assert.equal(peopleCount(1), "Só você por enquanto");
  assert.equal(peopleCount(3), "3 pessoas");
  const p = { computer: true, connectors: ["g"], bots: { b2: { relay: true, connectors: ["g"] }, b1: { commands: true }, b3: {} } };
  const lines = ownLines(p, { g: "Gmail" }, (id) => ({ b1: "Kirk", b2: "Vega", b3: "Orion" } as Record<string, string>)[id]);
  assert.deepEqual(lines, [{ id: "b1", name: "Kirk", words: ["comandos no PC"] }, { id: "b2", name: "Vega", words: ["conversas do WhatsApp", "Gmail"] }]);
  assert.deepEqual(Object.keys(withoutBot(p, "b2").bots ?? {}), ["b1", "b3"]);
  assert.deepEqual(Object.keys(p.bots), ["b2", "b1", "b3"], "a copy, the original stays");
  assert.deepEqual(withConnector(p, "n", true).connectors, ["g", "n"]);
  assert.deepEqual(withConnector(p, "g", false).connectors, []);
  assert.deepEqual(withConnector(p, "g", true).connectors, ["g"]);
});

test("Novo Bot: the preview, a long brain cut in the middle, Bots prontos' lines (NewBotSheet, BrainMenu.short, ReadyBots)", () => {
  assert.deepEqual(newBotPreview("  ", ""), { name: "Novo Bot", role: "Sem cargo", named: false });
  assert.deepEqual(newBotPreview(" Kirk ", "Design"), { name: "Kirk", role: "Design", named: true });
  assert.equal(shortTitle("Codex · GPT-5"), "Codex · GPT-5");
  const long = "OpenCode · DeepSeek grátis (computador dos Bots) · padrão";
  const cut = shortTitle(long);
  assert.equal([...cut].length, 33);
  assert.equal(cut, "OpenCode · DeepS…s Bots) · padrão");
  const bruno = BOT_ROLES.find((r) => r.id === "vendas")!;
  assert.equal(readyRoutineLine(bruno), "Dias úteis às 9h: os negócios parados e um rascunho de follow-up para cada um. Ele pergunta antes de criar.");
  assert.equal(readyAppsLine(bruno), "Google (Gmail, Agenda, Drive), seu CRM pelo Composio. Ele pede para conectar quando precisar.");
});
