// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The picker with a search (Iago's redesign, approved by Alex 26/10): Adicionar Bot, Líder, Motor/Modelo/Reserva.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickSections, pickCount, botItems, botSectionOrder, botLine, moveHighlight, NO_TEAM } from "../src/renderer/lib/picker.ts";
import type { BotRow, Conversation } from "../src/renderer/lib/models.ts";

const bot = (id: string, name: string, label: string | null, description = "") => ({ id, name, label, description }) as unknown as BotRow;
const team = (id: string, bot_ids: string[]) => ({ id, kind: "group", bot_ids }) as unknown as Conversation;
const bots = [bot("lupa", "Lupa", null, "Pesquisa na web, com o link de cada coisa\nmais"), bot("lara", "Lara", "Revisão de QA dos exports"), bot("mila", "Mila", "Testes na TV e no iPhone"), bot("helena", "Helena", "Assistente pessoal")];
const teams = [{ conversation: team("t1", ["mila"]), title: "App Novo" }, { conversation: team("t2", ["lara"]), title: "Edição Canal Exemplo" }, { conversation: team("here", ["helena"]), title: "PREDO" }];

test("your Bots are grouped by the team they're already in, Sem equipe first, then the teams by name", () => {
  const items = botItems(bots, teams, "here");
  const { sections, count } = pickSections(items, "", botSectionOrder(items));
  assert.equal(count, 4);
  assert.deepEqual(sections.map((s) => [s.title, s.items.map((i) => i.title)]), [
    [NO_TEAM, ["Lupa", "Helena"]], ["App Novo", ["Mila"]], ["Edição Canal Exemplo", ["Lara"]],
  ], "the group you're adding to doesn't count as a team");
});

test("searching finds the name or what the Bot does, without accents, and says how many of how many", () => {
  const items = botItems(bots, teams);
  assert.deepEqual(pickSections(items, "revisao").sections.flatMap((s) => s.items.map((i) => i.id)), ["lara"]);
  assert.deepEqual(pickSections(items, "edicao").sections.flatMap((s) => s.items.map((i) => i.id)), ["lara"], "the team's name finds its Bots");
  const l = pickSections(items, "l");
  assert.equal(pickCount(l.count, items.length, "l"), `${l.count} de 4`);
  assert.equal(pickCount(4, 4, "  "), "");
});

test("a Bot's line is its label, or the first line of its job; the arrows wrap around", () => {
  assert.equal(botLine(bots[0]), "Pesquisa na web, com o link de cada coisa");
  assert.equal(botLine(bots[1]), "Revisão de QA dos exports");
  assert.equal(moveHighlight(3, 1, 4), 0);
  assert.equal(moveHighlight(0, -1, 4), 3);
  assert.equal(moveHighlight(0, 1, 0), 0);
});

test("a waiting card says what it is: Permissão, Senha, Dinheiro, Pergunta, Computador; the history is today's", async () => {
  const { waitingTag, today } = await import("../src/renderer/lib/shellExtra.ts");
  assert.deepEqual(waitingTag("approval", {}), { label: "Permissão", tone: "warning" });
  assert.deepEqual(waitingTag("approval", { floor: "credentials" }), { label: "Senha", tone: "warning" });
  assert.equal(waitingTag("approval", { floor: "money" }).label, "Dinheiro");
  assert.deepEqual(waitingTag("question", null), { label: "Pergunta", tone: "accent" });
  assert.deepEqual(waitingTag("takeover", null), { label: "Computador", tone: "teal" });
  const now = new Date(2026, 9, 26, 15, 0);
  const list = [{ at: new Date(2026, 9, 26, 9, 0).toISOString() }, { at: new Date(2026, 9, 25, 23, 0).toISOString() }];
  assert.equal(today(list, now).length, 1);
});

test("Mandar depois: Em 1 hora, Hoje às 18h while it's ahead, Amanhã às 9h", async () => {
  const { scheduleChoices } = await import("../src/renderer/lib/shellExtra.ts");
  const morning = scheduleChoices(new Date(2026, 9, 26, 10, 0));
  assert.deepEqual(morning.map((c) => c.label), ["Em 1 hora", "Hoje às 18h", "Amanhã às 9h"]);
  assert.equal(morning[1].at.getHours(), 18);
  assert.equal(morning[2].at.getDate(), 27);
  assert.deepEqual(scheduleChoices(new Date(2026, 9, 26, 17, 45)).map((c) => c.label), ["Em 1 hora", "Amanhã às 9h"], "18h too close or gone");
});
