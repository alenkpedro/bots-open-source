// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The 1.2 shell, sidebar and kit's pure parts (lib/shellExtra.ts, ui/appearance.ts's themeTokens), against the Mac's
// SidebarView.swift, WaitingCenter.swift, Celebration.swift, SleepingMascot.swift, BotBirth.swift and Notifier.swift.
// No network, no .env.local, nothing of this computer.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  selectedLabel, hiddenLabel, movedLabel, logoCount, leaderTag, isDozing, DOZE_AFTER, unreadPill, emptyListText, onTheFloor, worthNotifying,
  isMilestone, shortVersion, celebrationTally, partyHop, seeded, confettiAt, snoreZ, breath, birthAt, BIRTH_FORMED_AT, shellPref, setShellPref, themeTokens,
} from "../src/renderer/lib/shellExtra.ts";

test("bulk labels say how many, in Portuguese", () => {
  assert.equal(selectedLabel(1), "1 selecionada");
  assert.equal(selectedLabel(3), "3 selecionadas");
  assert.equal(hiddenLabel(1), "1 Bot oculto");
  assert.equal(hiddenLabel(2), "2 Bots ocultos");
  assert.equal(movedLabel(1, "Produção"), "1 Bot em Produção");
  assert.equal(movedLabel(4, "Sem pasta"), "4 Bots em Sem pasta");
});

test("Conectar aplicativos shows two logos at 320 and one more every 22 px (ConnectAppsButton.logoCount)", () => {
  assert.equal(logoCount(320), 2);
  assert.equal(logoCount(341), 2);
  assert.equal(logoCount(342), 3);
  assert.equal(logoCount(300), 1);
  assert.equal(logoCount(220), 1);
  assert.equal(logoCount(2000), 7);
});

test("a leader's tag keeps a role that already says Líder (TeamMemberRow.leaderTag)", () => {
  assert.equal(leaderTag(null), "Líder");
  assert.equal(leaderTag("  "), "Líder");
  assert.equal(leaderTag("Produto"), "Líder · Produto");
  assert.equal(leaderTag("Líder e montagem"), "Líder e montagem");
  assert.equal(leaderTag("lider técnico"), "lider técnico");
});

test("a Bot dozes after 20 minutes alone", () => {
  const now = 10_000_000;
  assert.equal(isDozing(null, now), false);
  assert.equal(isDozing(now - DOZE_AFTER, now), false);
  assert.equal(isDozing(now - DOZE_AFTER - 1, now), true);
});

test("the unread pills point at what's out of sight, attention first (SidebarView.unreadPill)", () => {
  const rows = [
    { id: "p", pinned: true, unread: true, attention: false },
    { id: "a", pinned: false, unread: true, attention: false },
    { id: "b", pinned: false, unread: false, attention: false },
    { id: "c", pinned: false, unread: false, attention: false },
    { id: "d", pinned: false, unread: true, attention: false },
    { id: "e", pinned: false, unread: false, attention: true },
    { id: "f", pinned: false, unread: true, attention: false },
  ];
  const seen = new Set(["b", "c"]);
  const up = unreadPill(rows, seen, true)!;
  assert.equal(up.label, "2 não lidas");
  assert.equal(up.a11y, "2 não lidas acima");
  assert.equal(up.target, "a", "up: the nearest one above");
  const down = unreadPill(rows, seen, false)!;
  assert.equal(down.label, "Precisa de atenção");
  assert.equal(down.attention, true);
  assert.equal(down.target, "e");
  assert.equal(unreadPill(rows, new Set(["a", "b"]), true)!.target, "pinned", "a pinned one scrolls to the pinned grid");
  assert.equal(unreadPill(rows, new Set(), true), null, "nothing measured yet: no pill");
  assert.equal(unreadPill(rows, new Set(rows.map((r) => r.id)), false), null);
  assert.equal(unreadPill([{ id: "x", pinned: false, unread: true, attention: false }, { id: "y", pinned: false, unread: false, attention: false }], new Set(["y"]), true)!.label, "1 não lida");
});

test("an empty filter says why", () => {
  assert.equal(emptyListText("Não lidas"), "Tudo lido.");
  assert.equal(emptyListText("Equipes"), "Nenhuma equipe ainda. Crie uma no +.");
  assert.equal(emptyListText("Todos"), "Nenhuma conversa.");
});

test("passwords, money and sharing stay out of Permitir todos (WaitingCenter.onTheFloor)", () => {
  assert.equal(onTheFloor({ floor: "password" }), true);
  assert.equal(onTheFloor({}), false);
  assert.equal(onTheFloor(null), false);
});

test("Avisos turns off a Bot finishing or a Bot needing you (Notifier.worthNotifying)", () => {
  const on = { doneAlerts: true, needAlerts: true };
  for (const k of ["text", "draft", "voice", "question", "approval"]) assert.equal(worthNotifying(k, on), true, k);
  assert.equal(worthNotifying("status", on), false);
  assert.equal(worthNotifying("text", { doneAlerts: false, needAlerts: true }), false);
  assert.equal(worthNotifying("approval", { doneAlerts: false, needAlerts: true }), true);
  assert.equal(worthNotifying("question", { doneAlerts: true, needAlerts: false }), false);
});

test("milestones are new major versions, shown short (WhatsNew.isMilestone / short)", () => {
  for (const v of ["1.0", "1.0.0", "2.0", "3.0.0"]) assert.equal(isMilestone(v), true, v);
  for (const v of ["0.9.7", "1.2", "1.0.1", "0.0", ""]) assert.equal(isMilestone(v), false, v);
  assert.equal(shortVersion("1.0.0"), "1.0");
  assert.equal(shortVersion("1.2"), "1.2");
  assert.equal(shortVersion("1.2.3"), "1.2.3");
});

test("the party's tally (AppModel.celebrationTally)", () => {
  assert.equal(celebrationTally(0, 1, 1), null);
  assert.equal(celebrationTally(1, 0, 0), "Seu 1 Bot comemora com você.");
  assert.equal(celebrationTally(18, 4, 12), "Seus 18 Bots, 4 equipes e 12 rotinas comemoram com você.");
  assert.equal(celebrationTally(2, 1, 0), "Seus 2 Bots e 1 equipe comemoram com você.");
  assert.equal(celebrationTally(1, 0, 1), "Seu 1 Bot e 1 rotina comemoram com você.");
});

test("the hop wave and the confetti are the same every frame", () => {
  assert.equal(partyHop(0, 0), 0);
  assert.ok(partyHop(0.21, 0) > 21.9, "the first Bot at the top of its first hop");
  assert.equal(partyHop(0.21, 5), 0, "the sixth hasn't started yet");
  assert.ok(partyHop(3.71, 0) < 12.01 && partyHop(3.71, 0) > 11.9, "later hops are lower");
  const a = seeded(42n), b = seeded(42n);
  for (let i = 0; i < 5; i++) { const x = a(0, 1); assert.equal(x, b(0, 1)); assert.ok(x >= 0 && x < 1); }
  const f1 = confettiAt(1, 400, 600), f2 = confettiAt(1, 400, 600);
  assert.deepEqual(f1, f2);
  assert.ok(f1.length > 100);
  assert.equal(confettiAt(4.7, 400, 600).length, 0, "gone after 4.6 s");
  assert.ok(confettiAt(4, 400, 600).every((p) => p.opacity < 1));
});

test("a Bot asleep: z's rise off its corner and fade, still with Reduce Motion (Snore.z)", () => {
  const s = 100;
  const z0 = snoreZ(0, 0, s, false);
  assert.equal(z0.fade, 0);
  assert.ok(Math.abs(z0.x - 83) < 1e-9 && Math.abs(z0.y - 10) < 1e-9);
  const mid = snoreZ(0, 1.05, s, false);   // a quarter of its life
  assert.ok(Math.abs(mid.fade - 0.75) < 1e-9);
  assert.ok(mid.y < z0.y && mid.x > z0.x, "up and to the right");
  assert.ok(snoreZ(1, 0, s, false).fade > 0, "the second is already on its way");
  assert.equal(snoreZ(2, 123, s, true).fade, 0.7);
  assert.equal(snoreZ(0, 0, 20, false).font, 7, "never smaller than 7");
  assert.equal(breath(0), 0.5);
  assert.ok(Math.abs(breath(1) - 1) < 1e-9);
});

test("a Bot being born ends as its mascot (BotBirth)", () => {
  assert.equal(BIRTH_FORMED_AT, 3.7);
  const start = birthAt(0.1, 28);
  assert.equal(start.born, 0);
  assert.equal(start.sparks.length, 0);
  assert.equal(birthAt(0.4, 28).sparks.length, 6, "the burst");
  assert.equal(birthAt(1.0, 28).sides.length, 0);
  assert.equal(birthAt(2.5, 28).sides.length, 2, "•●•");
  const end = birthAt(4.2, 28);
  assert.equal(end.born, 1);
  assert.equal(end.mascotOpacity, 1);
  assert.ok(Math.abs(end.mascotScale - 1) < 0.01);
});

test("the list's filter and folded sections are kept, and bad values fall back", () => {
  const mem = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v) }, configurable: true });
  assert.equal(shellPref("listFilter"), "Todos");
  setShellPref("listFilter", "Bots");
  assert.equal(shellPref("listFilter"), "Bots");
  mem.set("bots.prefs.listFilter", JSON.stringify("Rotinas"));
  assert.equal(shellPref("listFilter"), "Todos", "Rotinas isn't a filter on the list any more");
  setShellPref("sidebarFolded", ["bots", "groups"]);
  assert.deepEqual(shellPref("sidebarFolded"), ["bots", "groups"]);
  assert.equal(shellPref("doneAlerts"), true);
  setShellPref("doneAlerts", false);
  assert.equal(shellPref("doneAlerts"), false);
});

test("a theme tints the neutral tokens; Padrão leaves the stylesheet's own", () => {
  assert.deepEqual(themeTokens("standard", false), {});
  const light = themeTokens("paper", false), dark = themeTokens("midnight", true);
  assert.equal(Object.keys(light).length, 12);
  assert.notEqual(light["--bg"], "rgb(255, 255, 255)", "a light page leans toward paper");
  assert.equal(dark["--text"], "rgb(236, 236, 236)", "light text in dark mode keeps its contrast");
  assert.match(dark["--bg"], /^rgb\(\d+, \d+, \d+\)$/);
});
