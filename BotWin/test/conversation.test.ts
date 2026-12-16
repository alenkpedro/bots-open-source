// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The conversation's pure parts, against the Mac's (Team.swift mentionQuery/slashQuery/completing,
// AppModel.shortcuts, ConversationView recall and findHits, Markdown.swift Mentions.mark).
import { test } from "node:test";
import assert from "node:assert/strict";
import { completing, findHits, mentionQuery, recall, shortcutIn, shortcutMatches, slashQuery } from "../src/renderer/screens/conversation/composerText.ts";
import { inline, splitMentions } from "../src/renderer/lib/markdown.ts";

test("@ and / being typed", () => {
  assert.equal(mentionQuery("oi @Na"), "Na");
  assert.equal(mentionQuery("email@x"), null);
  assert.equal(slashQuery("faz isso com /plan"), "plan");
  assert.equal(slashQuery("a/b"), null);
  assert.equal(completing("oi @Na", "@", "Nara"), "oi @Nara ");
});

test("the / shortcuts: offered at the start, run when the message is exactly one", () => {
  assert.deepEqual(shortcutMatches("/p").map((s) => s.slug), ["parar"]);
  // The Mac's list (AppModel.shortcuts): /compactar and /limpar go to the Bot as the message itself.
  assert.equal(shortcutMatches("/").length, 6);
  assert.equal(shortcutIn("/compactar"), null);
  assert.equal(shortcutIn("/limpar"), null);
  assert.deepEqual(shortcutMatches("faz /p"), []);
  assert.equal(shortcutIn(" /Parar "), "parar");
  assert.equal(shortcutIn("/parar já"), null);
});

test("↑/↓ go through what you sent, and ↓ past the newest gives back your text", () => {
  const mine = ["um", "dois", "três"];
  const st = { recalled: null as number | null, typed: "" };
  assert.equal(recall(mine, "rascunho", -1, st), "três");
  assert.equal(recall(mine, "três", -1, st), "dois");
  assert.equal(recall(mine, "dois", 1, st), "três");
  assert.equal(recall(mine, "três", 1, st), "rascunho");
  assert.equal(recall(mine, "rascunho", 1, st), null);
  assert.equal(recall([], "x", -1, st), null);
});

test("Ctrl+F finds any case, any accent, newest first", () => {
  const msgs = [{ id: "1", body: "Relatório pronto" }, { id: "2", body: "nada" }, { id: "3", body: "o relatorio de ontem" }];
  assert.deepEqual(findHits(msgs, "RELATÓRIO").map((m) => m.id), ["3", "1"]);
  assert.deepEqual(findHits(msgs, "r"), []);
});

test("mentions: longer names first, not inside a longer word, any case (accents count since 1.2)", () => {
  const t = [{ id: "a", name: "Ana" }, { id: "al", name: "Ana Luz" }, { id: "j", name: "Júlia" }];
  assert.deepEqual(splitMentions("oi @ana luz e @JÚLIA, @Anabel", t), [
    { s: "oi " }, { s: "@ana luz", id: "al" }, { s: " e " }, { s: "@JÚLIA", id: "j" }, { s: ", @Anabel" },
  ]);
  const runs = inline("**@Ana** viu `@Ana`", t);
  assert.equal(runs[0].t, "mention");
  assert.equal(runs.find((r) => r.t === "text" && r.code)?.s, "@Ana");
});
