// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A Bot removes its own skills; another Bot's, or one that came with an app, stay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/store.ts";
import { deleteSkill } from "../src/skills.ts";

test("delete_skill: own ones only", () => {
  const store = new Store(null);
  const bot = (name: string) => store.insert("bots", { name, label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const bento = bot("Bento"), kirk = bot("Kirk");
  const skill = (slug: string, extra: object) => store.insert("skills", { name: slug, slug, when_to_use: "", instructions: "1. x", status: "active", ...extra } as never);
  skill("feedback-whatsapp", { bot_id: bento.id });
  skill("corte-bruto", { bot_id: kirk.id });
  skill("resumo-notion", { bot_id: null, connector_id: "c1" });
  assert.match(deleteSkill(store, bento, { name: "/feedback-whatsapp" }), /Removed \/feedback-whatsapp/);
  assert.match(deleteSkill(store, bento, { name: "corte-bruto" }), /another Bot's skill/);
  assert.match(deleteSkill(store, bento, { name: "resumo-notion" }), /came with a connected app/);
  assert.match(deleteSkill(store, bento, { name: "nada" }), /no skill/);
  assert.deepEqual(store.all("skills").map((s) => s.slug).sort(), ["corte-bruto", "resumo-notion"]);
});

test("the skill library (and other Bots' skills) can't be overwritten or removed by a Bot", async () => {
  const { Store } = await import("../src/store.ts");
  const { saveSkill, deleteSkill } = await import("../src/skills.ts");
  const store = new Store(null);
  const bot = (name: string) => store.insert("bots", { name, label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const a = bot("A"), b = bot("B");
  store.updateSettings({ primary_bot_id: bot("Principal").id } as never);   // the main Bot may change another's (pessoa1-22-10.test.ts)
  store.insert("skills", { name: "Relatório", slug: "relatorio", when_to_use: "", instructions: "da biblioteca", status: "active", bot_id: null } as never);
  saveSkill(store, b, { name: "Resumo", instructions: "do B" });
  assert.match(saveSkill(store, a, { name: "Relatório", instructions: "outra coisa" }), /in the user's skill library/);
  assert.equal(store.all("skills").find((s) => s.slug === "relatorio")!.instructions, "da biblioteca");
  assert.match(saveSkill(store, a, { name: "Resumo", instructions: "do A" }), /B's\) and only that Bot, the main Bot or the user/);
  assert.match(deleteSkill(store, a, { name: "relatorio" }), /only the user can remove it/);
  assert.match(saveSkill(store, b, { name: "Resumo", instructions: "do B, melhor" }), /Updated/);
});
