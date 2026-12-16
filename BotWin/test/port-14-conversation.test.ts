// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The conversation of 13–14/11 (lib/conversation14.ts), against the Mac: BrainMenu.swift (scale, chips, labels),
// ConversationView.swift (channel line, Esc, the working row's room, the passage bar), ChatScroll.swift ChatRhythm and
// MessageLines.swift (lines), ChannelRows.swift, RootView.swift NothingOpenView, BotKitUI BotPageTabs. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as C from "../src/renderer/lib/conversation14.ts";
import { shortcutIn, shortcutMatches, SENT_TO_BOT } from "../src/renderer/screens/conversation/composerText.ts";

const m = (id: string, label = id, efforts?: string[]) => ({ id, label, efforts });

test("the brain picker's scale: fast to capable, the rest as chips", () => {
  const claude = [m("opus", "Opus"), m("sonnet", "Sonnet"), m("haiku", "Haiku"), m("rotate", "Inteligente")];
  const { stops, offScale } = C.strengthSplit(claude);
  assert.deepEqual(stops.map((x) => x.id), ["haiku", "sonnet", "opus"]);
  assert.deepEqual(offScale.map((x) => x.id), ["rotate"]);
  // One model on the scale: no scale, every model a chip.
  const one = C.strengthSplit([m("gpt-6.1-sol", "GPT-6.1 Sol"), m("gpt-6.1-mini", "GPT-6.1 mini")]);
  assert.deepEqual(one.stops, []);
  assert.deepEqual(one.offScale.map((x) => x.id), ["gpt-6.1-sol", "gpt-6.1-mini"]);
  assert.equal(C.modelTier(m("gemini-flash", "Gemini Flash")), 0);
  assert.equal(C.modelTier(m("x-pro", "Grok Pro")), 2);
  assert.equal(C.modelTier(m("rotate")), null);
});

test("the brain picker's words", () => {
  assert.equal(C.shortEngine("OpenCode · DeepSeek grátis (computador dos Bots)"), "OpenCode · DeepSeek grátis");
  assert.equal(C.shortEngine("Claude Code"), "Claude Code");
  assert.equal(C.engineLine(true, false), "O Bots escolhe o motor e o modelo para cada pedido");
  assert.equal(C.engineLine(true, true), "Motor deste Bot");
  assert.equal(C.engineLine(false, false), "Motor deste Bot");
  assert.equal(C.pickLine(m("haiku", "Haiku"), "haiku", "Claude Code"), "Rápido e econômico");
  assert.equal(C.pickLine(null, null, "Codex (este PC)"), "O que o Codex usa normalmente");
  assert.equal(C.pickLine(m("x", "Modelo X"), "x", "Codex"), null);
  // The tiles share one row, 32 at most.
  assert.equal(C.engineDot(4), 32);
  assert.ok(C.engineDot(9) < 32 && C.engineDot(9) > 20);
});

test("plan meters: amber from 80%, red from 95%", () => {
  assert.equal(C.planTone(10), "accent");
  assert.equal(C.planTone(80), "warning");
  assert.equal(C.planTone(95), "danger");
  assert.equal(C.planTone(null), "accent");
});

test("a channel's header: # name and its second line", () => {
  assert.equal(C.channelDisplay("Edição de Vídeo"), "edição-de-vídeo");
  assert.equal(C.channelDisplay("  DEV / Site!  "), "dev-site");
  assert.equal(C.channelTopic("  A pauta da semana ", ["Nara"]), "A pauta da semana");
  assert.equal(C.channelTopic(null, ["Nara", "Tom"]), "Com Nara e Tom");
  assert.equal(C.channelTopic(null, ["A", "B", "C", "D"]), "Com A, B e mais 2");
  assert.equal(C.channelTopic(null, []), null);
  const base = { waiting: false, working: [], queued: false, topic: null, bots: 3 };
  assert.deepEqual(C.channelLine({ ...base, waiting: true, working: ["Nara"] }), { text: "Esperando você", tone: "warning" });
  assert.deepEqual(C.channelLine({ ...base, working: ["Nara", "Tom"] }), { text: "Nara e Tom trabalhando", tone: "success" });
  assert.deepEqual(C.channelLine({ ...base, queued: true }), { text: "Na fila", tone: "muted" });
  assert.deepEqual(C.channelLine({ ...base, topic: "Com Nara" }), { text: "Com Nara", tone: "muted" });
  assert.deepEqual(C.channelLine({ ...base, bots: 1 }), { text: "1 Bot", tone: "muted" });
  assert.equal(C.namesLine(["A", "B", "C", "D", "E"]), "A, B e mais 3");
});

test("lines in channels, bubbles with one Bot", () => {
  assert.equal(C.lookFor("direct", "lines"), "bubbles");
  assert.equal(C.lookFor("group", "lines"), "lines");
  assert.equal(C.lookFor("group", "bubbles"), "bubbles");
  const at = (min: number) => new Date(Date.UTC(2026, 10, 14, 12, min)).toISOString();
  const bot = (min: number, kind = "text") => ({ author_kind: "bot", author_bot_id: "b1", kind, created_at: at(min) });
  const me = (min: number) => ({ author_kind: "user", author_user_id: null, kind: "text", created_at: at(min) });
  assert.equal(C.lineAuthor(bot(0)), "bot:b1");
  assert.equal(C.lineAuthor(me(0)), "user:");
  assert.equal(C.lineAuthor({ author_kind: "system" }), null);
  assert.equal(C.lineAuthor({ author_kind: "bot", author_bot_id: "b1", payload: { call_end: {} } }), null);
  // The same author a moment ago continues the line: no face or name again.
  assert.ok(C.lineContinues(bot(0), bot(2)));
  assert.ok(!C.lineContinues(bot(0), bot(6)));
  assert.ok(!C.lineContinues(me(0), bot(1)));
  assert.equal(C.lineGap(null, bot(0)), 0);
  assert.equal(C.lineGap(bot(0), bot(1)), 0);
  assert.equal(C.lineGap(bot(0), bot(1, "question")), 10);
  assert.equal(C.lineGap(me(0), bot(1)), 18);
});

test("the working row: the list ends clear of it", () => {
  assert.equal(C.bottomRoom(0), 12);
  assert.equal(C.bottomRoom(40), 54);
});

test("a passage selected in a Bot's message", () => {
  const msgs = [
    { id: "1", author_kind: "bot", body: "O **orçamento** fecha em março." },
    { id: "2", author_kind: "user", body: "orçamento fecha em março" },
    { id: "3", author_kind: "bot", body: "Outra coisa." },
  ];
  assert.equal(C.messageHolding("orçamento fecha", msgs)?.id, "1");
  assert.equal(C.messageHolding("   ", msgs), null);
  assert.equal(C.messageHolding("orçamento", msgs, () => false), null);
  assert.equal(C.EXPLAIN_PASSAGE, "Me explica este trecho.");
  // Under the last line, centred and kept inside; above the passage near the bottom.
  const area = { width: 800, height: 600 };
  assert.deepEqual(C.passageBarAt({ centerX: 400, top: 100, bottom: 120 }, { width: 300, height: 36 }, area), { x: 250, y: 128, shown: true });
  assert.deepEqual(C.passageBarAt({ centerX: 10, top: 560, bottom: 580 }, { width: 300, height: 36 }, area), { x: 12, y: 516, shown: true });
  assert.equal(C.passageBarAt({ centerX: 400, top: -80, bottom: -60 }, { width: 300, height: 36 }, area).shown, false);
});

test("Esc in a chat", () => {
  const base = { panel: false, written: false, reply: false, busy: false };
  assert.equal(C.escapeAction({ ...base, panel: true, written: true }), "panel");
  assert.equal(C.escapeAction({ ...base, written: true, reply: true }), null);
  assert.equal(C.escapeAction({ ...base, reply: true, busy: true }), "reply");
  assert.equal(C.escapeAction({ ...base, busy: true }), "stop");
  assert.equal(C.escapeAction(base), "close");
  assert.equal(C.greeting("Alex Henrique"), "Oi, Alex");
  assert.equal(C.greeting(""), "Oi");
});

test("/compactar and /limpar go to the Bot as messages", () => {
  assert.deepEqual(shortcutMatches("/").map((s) => s.slug), ["ensinar", "rotina", "parar", "login", "compactar", "limpar"]);
  assert.deepEqual(shortcutMatches("/l").map((s) => s.slug), ["login", "limpar"]);
  assert.ok(SENT_TO_BOT.has("compactar") && SENT_TO_BOT.has("limpar"));
  assert.equal(shortcutIn("/compactar"), null);
  assert.equal(shortcutIn("/parar"), "parar");
});

test("the Bot page's tabs fold into Mais when narrow", () => {
  const tabs = ["Detalhes", "Biblioteca", "Computador"];
  assert.deepEqual(C.foldTabs(tabs, 400), { shown: tabs, more: [] });
  assert.deepEqual(C.foldTabs(tabs, 0), { shown: tabs, more: [] });
  assert.deepEqual(C.foldTabs(tabs, 280), { shown: ["Detalhes", "Biblioteca"], more: ["Computador"] });
  assert.deepEqual(C.foldTabs(["A", "B"], 100), { shown: ["A", "B"], more: [] });
});
