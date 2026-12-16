// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The 1.2 conversation's pure rules (lib/conversationExtra.ts and the mention rule in lib/markdown.ts), against
// the Mac's: BotKitUI ListTypingTests and SecretLooksTests (same vectors), Chat.swift QuestionCard.letter,
// StepsLine, ApprovalCard, PlanCard.minutes, GmailPlanCard, ConversationView's composer fill. No network, no .env.local.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as C from "../src/renderer/lib/conversationExtra.ts";
import { splitMentions } from "../src/renderer/lib/markdown.ts";

test("lists while you type (ListTypingTests)", () => {
  assert.deepEqual(C.listSpace("-", 1), { start: 0, end: 1, text: "• " });
  assert.deepEqual(C.listSpace("oi\n*", 4), { start: 3, end: 4, text: "• " });
  assert.equal(C.listSpace("a-", 2), null);
  assert.equal(C.listSpace("- ", 2), null);
  assert.deepEqual(C.listNewline("• leite", 7), { start: 7, end: 7, text: "\n• " });
  assert.deepEqual(C.listNewline("1. pão", 6), { start: 6, end: 6, text: "\n2. " });
  // An empty item ends the list.
  assert.deepEqual(C.listNewline("• a\n• ", 6), { start: 4, end: 6, text: "" });
  assert.equal(C.listNewline("texto", 5), null);
  assert.deepEqual(C.applyListEdit("• a", { start: 3, end: 3, text: "\n• " }), { text: "• a\n• ", caret: 6 });
});

test("a key pasted in the chat (SecretLooksTests)", () => {
  assert.ok(C.looksLikeKey("minha chave sk-ant-api03-abcdefghijklmnopqrstuv"));
  assert.ok(C.looksLikeKey("ghp_abcdefghijklmnopqrstuvwxyz0123"));
  assert.ok(C.looksLikeKey("AIzaSyA1234567890abcdefghijklmnopqrstu"));
  assert.ok(C.looksLikeKey("token Xy7kP2mQ9rT4vW8zB3nL6cF1hJ5dG0sA"));
  assert.ok(!C.looksLikeKey("vamos marcar a reunião amanhã às 10h"));
  assert.ok(!C.looksLikeKey("https://example.com/a/very/long/path/abcdefghijklmnopqrstuvwxyz0123456789"));
  // A long word with no digits, or only lowercase, isn't a token.
  assert.ok(!C.looksLikeKey("abcdefghijklmnopqrstuvwxyzabcdefghij"));
  assert.ok(!C.looksLikeKey("abcdefghijklmnopqrstuvwxyz0123456789"));
});

test("question letters past Z, picked answers", () => {
  assert.equal(C.optionLetter(0), "A");
  assert.equal(C.optionLetter(25), "Z");
  assert.equal(C.optionLetter(26), "AA");
  assert.equal(C.optionLetter(27), "AB");
  assert.equal(C.pickedAnswer(["a", "b", "c"], new Set([2, 0])), "a; c");
  assert.equal(C.pickedCount(0), "Nenhuma escolhida");
  assert.equal(C.pickedCount(1), "1 escolhida");
  assert.equal(C.pickedCount(3), "3 escolhidas");
});

test("approval: long commands, the refused foot", () => {
  assert.ok(!C.commandIsLong("ls -la"));
  assert.ok(C.commandIsLong(Array.from({ length: 9 }, (_, i) => `echo ${i}`).join("\n")));
  assert.ok(C.commandIsLong("x".repeat(481)));
  assert.equal(C.commandLines("a\nb\nc"), 3);
  assert.equal(C.refusedFoot(null), "Você recusou");
  assert.equal(C.refusedFoot(null, true), "Você pediu para mudar");
  assert.match(C.refusedFoot("2026-10-25T12:13:00Z"), /^Você recusou · \d{2}:\d{2}$/);
});

test("steps and plans in words", () => {
  assert.equal(C.stepsTime(12), "12 s");
  assert.equal(C.stepsTime(180), "3 min");
  assert.equal(C.stepsTime(200), "3 min 20 s");
  assert.equal(C.stepTime(400), "0,4 s");
  assert.equal(C.stepTime(2600), "3 s");
  assert.equal(C.stepsTitle(4, "Kirk"), "Kirk fez 4 passos");
  assert.equal(C.stepsTitle(1, null), "1 passo");
  const t0 = "2026-10-25T10:00:00Z";
  assert.equal(C.planMinutes(t0, "2026-10-25T10:00:30Z"), "agora");
  assert.equal(C.planMinutes(t0, "2026-10-25T10:12:00Z"), "12 min");
  assert.equal(C.planMinutes(t0, "2026-10-25T11:05:00Z"), "1 h 05");
  assert.equal(C.workElapsed(t0, Date.parse("2026-10-25T10:00:45Z")), "45 s");
  assert.equal(C.workElapsed(t0, Date.parse("2026-10-25T11:05:00Z")), "1 h 5 min");
  assert.equal(C.workDuration(125), "2 min 5 s");
});

test("Gmail plan lines, replies left, sending, pins", () => {
  assert.equal(C.gmailLine("testing", 0, 300, false), "Testando em 50…");
  assert.equal(C.gmailLine("applying", 120, 300, true), "Aplicando… 120 de 300+");
  assert.equal(C.gmailLine("applied", 300, 300, false), "Feito em 300 e-mails. Dá para desfazer por 30 dias.");
  assert.ok(C.gmailWorking("undo_requested"));
  assert.ok(!C.gmailWorking("tested"));
  assert.equal(C.repliesLeft(0), "Tudo respondido");
  assert.equal(C.repliesLeft(1), "1 para aprovar");
  assert.equal(C.sendingText(2), "Enviando 2 arquivos…");
  assert.equal(C.sendingText(1), "Enviando 1 arquivo…");
  assert.equal(C.pinLabel(0, 1), "Fixada");
  assert.equal(C.pinLabel(4, 3), "Fixada 2 de 3");
});

test("the composer: a widget's text is added, what didn't go comes back first", () => {
  assert.equal(C.composerFillMerge("", "Aprovo"), "Aprovo");
  assert.equal(C.composerFillMerge("Oi", "Aprovo"), "Oi\n\nAprovo");
  assert.equal(C.composerFillMerge("Apr", "Aprovo"), "Aprovo");
  assert.equal(C.failedBack("", "msg"), "msg");
  assert.equal(C.failedBack("novo", "msg"), "msg\n\nnovo");
});

test("paging and the viewer", () => {
  assert.equal(C.FIRST_PAGE, 24);
  assert.equal(C.PAGE, 40);
  assert.equal(C.shownFor(24, 100, 10), 95);
  assert.equal(C.shownFor(24, 100, 90), 24);
  assert.equal(C.viewerKind("a.png", "image/png"), "image");
  assert.equal(C.viewerKind("a.svg", "image/svg+xml"), null);
  assert.equal(C.viewerKind("clip.mov", "application/octet-stream"), "video");
  assert.equal(C.viewerKind("x.pdf", "application/octet-stream"), "pdf");
  assert.equal(C.viewerKind("notas.md", "application/octet-stream"), "text");
  assert.equal(C.viewerKind("planilha.xlsx", "application/vnd.ms-excel"), null);
  assert.equal(C.viewerStep(0, 3, -1), null);
  assert.equal(C.viewerStep(0, 3, 1), 1);
  assert.equal(C.viewerStep(2, 3, 1), null);
});

test("small words: share sheet, who reacted, names said, engine fill", () => {
  assert.ok(C.viaShareSheet({ author_kind: "user", payload: { via: "share_sheet" } }));
  assert.ok(!C.viaShareSheet({ author_kind: "bot", payload: { via: "share_sheet" } }));
  assert.equal(C.reactionsWho([{ emoji: "👍", names: ["Você", "Kirk"] }, { emoji: "🎉", names: ["Nara"] }]), "👍 Você, Kirk  ·  🎉 Nara");
  assert.equal(C.namesSaid(["Claude Code", "Grok CLI"]), "Claude Code e Grok CLI");
  assert.equal(C.namesSaid(["A", "B", "C"]), "A, B e C");
  assert.equal(C.engineFill(42, 0), 0.42);
  assert.ok(C.engineFill(null, 0, 1_000_000) <= 0.9);
});

test("mentions since 1.2: accents count, not inside an address", () => {
  const t = [{ id: "j", name: "João" }, { id: "a", name: "Ana" }];
  assert.deepEqual(splitMentions("@Joao", t), [{ s: "@Joao" }]);
  assert.deepEqual(splitMentions("@joão viu", t), [{ s: "@joão", id: "j" }, { s: " viu" }]);
  assert.deepEqual(splitMentions("joao@ana.com", t), [{ s: "joao@ana.com" }]);
  assert.deepEqual(splitMentions("x-@Ana", t), [{ s: "x-@Ana" }]);
  assert.deepEqual(splitMentions("@Ana_b", t), [{ s: "@Ana_b" }]);
});
