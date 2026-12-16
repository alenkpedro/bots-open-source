// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// SKILL.md folders become the Bot's skills (/name), pointing at the full file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import { importSkills, parseSkillFile } from "../src/skills.ts";

test("import_skills: every SKILL.md in a folder becomes a skill", () => {
  const ws = mkdtempSync(join(tmpdir(), "skills-"));
  mkdirSync(join(ws, "habilidades", "get-brolls"), { recursive: true });
  mkdirSync(join(ws, "habilidades", "rough-cut-at-the-desk"), { recursive: true });
  writeFileSync(join(ws, "habilidades", "get-brolls", "SKILL.md"), "---\nname: get-brolls\ndescription: 'Coleta B-rolls com revisão humana.'\nlicense: MIT\n---\n# Passos\n1. Buscar\n2. Revisar\n");
  writeFileSync(join(ws, "habilidades", "rough-cut-at-the-desk", "SKILL.md"), "# sem frontmatter\n1. Cortar\n");
  const store = new Store(null);
  const kirk = store.insert("bots", { name: "Kirk", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const r = importSkills(store, kirk, ws, { path: "habilidades" });
  assert.match(r, /Imported 2: .*\/get-brolls.*\/rough-cut-at-the-desk|Imported 2: .*\/rough-cut-at-the-desk.*\/get-brolls/);
  const brolls = store.all("skills").find((s) => s.slug === "get-brolls")!;
  assert.equal(brolls.when_to_use, "Coleta B-rolls com revisão humana.");
  assert.match(brolls.instructions, /habilidades\/get-brolls\/SKILL\.md/);
  assert.match(brolls.instructions, /1\. Buscar/);
  assert.equal(brolls.bot_id, kirk.id);
  assert.match(importSkills(store, kirk, ws, { path: "../.." }), /outside your workspace/);
  assert.deepEqual(parseSkillFile("sem nada").body, "sem nada");
});
