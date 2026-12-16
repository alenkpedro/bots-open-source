// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Each Bot's own screen of the Bots' computer (screens.json), with a Lima folder of its own: never this Mac's VM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const data = mkdtempSync(join(tmpdir(), "botd-screens-"));
const lima = mkdtempSync(join(tmpdir(), "botd-lima-"));
process.env.BOTD_DATA_DIR = data;
process.env.BOTD_LIMA_HOME = lima;
process.env.BOTD_SCREENS = "3"; // 3 Bot screens on at once (the main one no longer takes a place)
mkdirSync(join(lima, "bots-computer"), { recursive: true });
writeFileSync(join(lima, "bots-computer", "ssh.config"), "Host lima-bots-computer\n");

const { screenFor, releaseScreen, holdScreen, releaseIdleScreens, dropScreen, claimScreen, restScreen, noteScreenWoken, heldScreen, heldScreens,
  isScreenOn, screenHolders, screenNumbers, onScreenOff, forgetScreenUse, multiScreen, limaBootKey, BROWSER_SCRIPT, SETUP, MAX_SCREEN, screensOnAtOnce,
  cdpPort, viewerPort, vmViewerPort, vncPort, vmCdpPort, takeoverFile } = await import("../src/screens.ts");
const slotsFile = join(data, "screens.json");
const slots = () => JSON.parse(readFileSync(slotsFile, "utf8"));
const reset = (s: object = {}) => { writeFileSync(slotsFile, JSON.stringify(s)); switchedOff.length = 0; forgetScreenUse(); };
// What would stop a screen in the VM: recorded here, nothing runs.
const switchedOff: number[] = [];
onScreenOff((n) => switchedOff.push(n));

test("migration: each Bot keeps the screen it had, for good (its most recent one), an old \"1\" goes, idle ones switch off", () => {
  assert.ok(multiScreen());
  const now = Date.now();
  reset({});
  writeFileSync(slotsFile, JSON.stringify({
    1: { bot: "nina", at: now },
    2: { bot: "nina", at: now - 60_000 },               // Nina twice: the older one goes
    5: { bot: "nina", at: now - 1000, busy: true },
    3: { bot: "rui", at: now - 2 * 3600_000 },          // two hours ago: his, but switched off
    7: { bot: "lena", at: now - 5 * 60_000 },           // above the 4 chosen: still hers (numbers aren't the size anymore)
  }));
  assert.equal(heldScreen("nina", now), 5);
  assert.deepEqual(slots(), {
    3: { bot: "rui", at: now - 2 * 3600_000, on: false },
    5: { bot: "nina", at: now - 1000, on: true, busy: true },
    7: { bot: "lena", at: now - 5 * 60_000, on: true },
  });
  assert.deepEqual(switchedOff.sort(), [2, 3], "Nina's older screen and Rui's idle one stop in the VM");
  assert.equal(heldScreen("rui", now), 3, "off, but still his: his commands go there");
  assert.equal(isScreenOn(3, now), false);
  assert.deepEqual(heldScreens(now).sort(), [5, 7], "only the ones on start again after a VM restart");
  assert.deepEqual(screenNumbers(now), [1, 3, 5, 7]);
});

test("permanent: a Bot's number never goes to another, on or off, and a new Bot gets the next free one", () => {
  const t0 = Date.now();
  reset();
  assert.equal(screenFor("nina", t0), 2);
  noteScreenWoken(2, t0 + 1);
  dropScreen("nina", t0 + 2);
  assert.equal(screenFor("rui", t0 + 3), 3, "Nina isn't working, but 2 is hers");
  noteScreenWoken(3, t0 + 4);
  dropScreen("rui", t0 + 5);
  assert.equal(restScreen("nina", t0 + 6), 2);
  assert.deepEqual(slots()["2"], { bot: "nina", at: t0 + 2, on: false }, "off, still hers");
  assert.equal(claimScreen("lena", t0 + 7), 4, "never Nina's 2, though it's off");
  assert.equal(screenFor("nina", t0 + 8), 2, "back on its own");
  assert.equal(heldScreen("nobody"), null, "a Bot that never used the computer has none: never someone else's");
  dropScreen("nina", t0 + 9);
});

test("capacity: at \"Telas ao mesmo tempo\", the screen unused longest whose Bot isn't working switches off for the new one", () => {
  const t0 = Date.now();
  assert.equal(screensOnAtOnce(), 3);
  reset({
    2: { bot: "ana", at: t0 - 10 * 60_000, on: true },               // idle 10 min
    3: { bot: "bia", at: t0 - 20 * 60_000, on: true },               // idle 20 min: the one to go
    4: { bot: "caio", at: t0 - 60 * 60_000, on: true, busy: true },   // working: never
  });
  assert.equal(screenFor("duda", t0), 5);
  assert.deepEqual(switchedOff, [3]);
  assert.deepEqual(slots()["3"], { bot: "bia", at: t0 - 20 * 60_000, on: false }, "switched off, still Bia's");
  assert.deepEqual(slots()["5"], { bot: "duda", at: t0, busy: true, on: true });
  assert.deepEqual(heldScreens(t0).sort(), [2, 4, 5]);

  // You in control of Ana's screen: she counts as working, so it isn't taken from under you.
  writeFileSync(takeoverFile(2), "1");
  noteScreenWoken(5, t0 + 1);
  dropScreen("duda", t0 + 2);
  assert.equal(claimScreen("bia", t0 + 3), 3, "Duda's idle screen goes instead");
  assert.deepEqual(switchedOff, [3, 5]);
  rmSync(takeoverFile(2), { force: true });
});

test("waiting: every screen on has a Bot working, so its own stays off and it waits; who it waits for", () => {
  const t0 = Date.now();
  reset({
    2: { bot: "ana", at: t0, on: true, busy: true },
    3: { bot: "bia", at: t0, on: true, busy: true },
    4: { bot: "caio", at: t0, on: true, busy: true },
    5: { bot: "duda", at: t0 - 3600_000, on: false },
  });
  assert.equal(screenFor("duda", t0), null);
  assert.equal(claimScreen("duda", t0), null, "the card says \"Nenhuma tela livre agora\"");
  assert.deepEqual(switchedOff, []);
  assert.equal(slots()["5"].on, false);
  assert.deepEqual(screenHolders(t0).sort(), ["ana", "bia", "caio"]);
  assert.equal(screenFor("eva", t0), null);
  assert.equal(slots()["6"].bot, "eva", "Eva got her number, off until there's a place");
  // Bia's turn ends (she keeps her screen on): now Duda's takes its place.
  releaseScreen("bia", t0 + 1);
  assert.equal(screenFor("duda", t0 + 2), 5);
  assert.deepEqual(switchedOff, [3]);
});

test("a warm-up turns its screen on only if there's room: it never sends another Bot to sleep", () => {
  const t0 = Date.now();
  reset({ 2: { bot: "ana", at: t0, on: true }, 3: { bot: "bia", at: t0, on: true }, 4: { bot: "caio", at: t0, on: true } });
  assert.equal(claimScreen("duda", t0, { evict: false }), null);
  assert.deepEqual(switchedOff, []);
  assert.equal(claimScreen("ana", t0, { evict: false }), 2, "already on: fine");
});

test("a turn's end doesn't switch it off; one that never woke its screen leaves it as it was", () => {
  const t0 = Date.now();
  reset();
  assert.equal(screenFor("nina", t0), 2);
  assert.equal(dropScreen("nina", t0 + 1000), true);
  assert.deepEqual(slots()["2"], { bot: "nina", at: t0, on: false }, "never started: off again, still hers");
  assert.deepEqual(switchedOff, [], "nothing to stop in the VM");

  assert.equal(screenFor("nina", t0 + 2000), 2);
  noteScreenWoken(2, t0 + 3000);
  holdScreen("nina", t0 + 3500);
  assert.equal(slots()["2"].busy, true);
  assert.equal(dropScreen("nina", t0 + 4000), false);
  assert.deepEqual(slots()["2"], { bot: "nina", at: t0 + 4000, on: true }, "used: stays on after the turn");
  assert.deepEqual(switchedOff, []);
});

test("rest and the idle sweep switch a screen off but keep it the Bot's; never one in use", () => {
  const t0 = Date.now();
  reset({ 2: { bot: "nina", at: t0, on: true }, 3: { bot: "rui", at: t0, on: true, busy: true } });
  assert.equal(restScreen("rui", t0), null, "a turn is using it");
  assert.equal(restScreen("nina", t0), 2);
  assert.deepEqual(slots()["2"], { bot: "nina", at: t0, on: false });
  assert.equal(restScreen("nina", t0), null, "nothing to switch off twice");
  assert.deepEqual(switchedOff, [2]);

  reset({ 2: { bot: "nina", at: t0 - 31 * 60_000, on: true }, 3: { bot: "rui", at: t0 - 31 * 60_000, on: true, busy: true }, 4: { bot: "lena", at: t0 - 5 * 60_000, on: true } });
  assert.deepEqual(releaseIdleScreens(new Set(["rui"]), t0), [2]);
  assert.deepEqual(slots()["2"], { bot: "nina", at: t0 - 31 * 60_000, on: false });
  assert.equal(slots()["3"].on, true, "Rui is working");
  assert.equal(slots()["4"].on, true, "used 5 minutes ago");
  // Rui's turn ended without saying so: not busy after 2 minutes, and switched off half an hour after its last use.
  assert.deepEqual(releaseIdleScreens(new Set(), t0), [3]);
  assert.equal(heldScreen("rui", t0), 3);
});

test("the sweep: a smaller size switches the extra ones off; a deleted Bot's number is free again", () => {
  const t0 = Date.now();
  reset({ 2: { bot: "a", at: t0 - 3000, on: true }, 3: { bot: "b", at: t0 - 2000, on: true }, 4: { bot: "c", at: t0 - 1000, on: true }, 5: { bot: "d", at: t0, on: true } });
  assert.deepEqual(releaseIdleScreens(new Set(), t0), [2], "4 on, 3 at once: the one unused longest");
  assert.deepEqual(releaseIdleScreens(new Set(), t0, new Set()), [], "Bots not known yet: nothing freed");
  assert.deepEqual(releaseIdleScreens(new Set(), t0, new Set(["a", "b", "d"])), [4]);
  assert.equal(slots()["4"], undefined);
  assert.equal(screenFor("e", t0 + 1), 4, "the deleted Bot's number goes to the next new one");
  dropScreen("e", t0 + 2);
});

test("ports: every screen up to the most there can be has its own, on the Mac and in the VM", () => {
  assert.equal(MAX_SCREEN, 40);
  assert.equal(viewerPort(1), 47080); assert.equal(cdpPort(1), 47222);
  assert.equal(vmViewerPort(1), 6080); assert.equal(vncPort(1), 5901); assert.equal(vmCdpPort(1), 9222);
  const mac = new Set<number>([4517, 4519]), vm = new Set<number>();
  for (let n = 1; n <= MAX_SCREEN; n++) {
    for (const p of [viewerPort(n), cdpPort(n)]) { assert.ok(!mac.has(p), `Mac port ${p} (screen ${n}) taken twice`); mac.add(p); }
    for (const p of [vncPort(n), vmViewerPort(n), vmCdpPort(n), 6000 + n /* X11's own, if it ever listened */]) { assert.ok(!vm.has(p), `VM port ${p} (screen ${n}) taken twice`); vm.add(p); }
  }
  assert.ok(SETUP.includes("6079 + %i") && SETUP.includes("5900 + %i"), "the units use the same formulas");
  assert.match(BROWSER_SCRIPT, /--remote-debugging-port=\$\(\(9221 \+ n\)\)/);
});

test("all 39 numbers given: a new Bot takes the one switched off longest ago, never one on", () => {
  const t0 = Date.now();
  const full: Record<number, object> = {};
  for (let n = 2; n <= MAX_SCREEN; n++) full[n] = { bot: `b${n}`, at: t0 - n * 1000, on: n > 37 };
  reset(full);
  assert.equal(claimScreen("novo", t0, { evict: false }), null, "no room on, and no warm-up evicts");
  assert.equal(slots()["37"].bot, "novo", "37 was off and unused longest among the off ones");
});

test("the boot key follows Lima's ha.pid: none while it's off, a new one per start", () => {
  const pid = join(lima, "bots-computer", "ha.pid");
  rmSync(pid, { force: true });
  assert.equal(limaBootKey(), null);
  writeFileSync(pid, "123\n");
  const first = limaBootKey();
  assert.ok(first);
  assert.equal(limaBootKey(), first);
  writeFileSync(pid, "456\n");
  utimesSync(pid, new Date(), new Date(Date.now() + 5000));
  assert.notEqual(limaBootKey(), first);
});

test("the browser launcher clears a dead Chromium's lock, and the setup writes that launcher", () => {
  assert.match(BROWSER_SCRIPT, /bots-singleton-v1/);
  assert.match(BROWSER_SCRIPT, /pgrep -f -- "\[c\]hromium\.\*--user-data-dir=\$profile\( \|\$\)" >\/dev\/null; then rm -f "\$profile\/SingletonLock" "\$profile\/SingletonSocket" "\$profile\/SingletonCookie"/);
  assert.match(BROWSER_SCRIPT, /n="\$\{BOTS_SCREEN:-1\}"/);
  assert.ok(SETUP.includes(BROWSER_SCRIPT));
});

