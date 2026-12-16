// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// One screen per Bot on the Bots' computer, like the original: the computer is your account's (one
// VM, shared files and logins), and each Bot that uses it has a screen of its own, for good (Alex,
// 20/10: "cada bot tem que ter sua tela"): its number never goes to another Bot. Screen 1 is the
// computer's original screen. A Bot's screen is only ON (its display, desktop and viewer running in
// the VM) while it's needed; "Telas ao mesmo tempo" (maxScreens() - 1) is how many are on at once.
// Off, the number stays the Bot's and its browser profile (tabs, logins) stays in the VM.
// Screens 2+ are systemd template units (see SETUP), reached through Lima's SSH (tunnels), so nothing
// in the VM's own configuration changes.
//
// Screen N: display :N; VNC 5900+N; its web viewer 6079+N in the VM (on the Mac: 47080 for screen
// 1, 47079+N through a tunnel); its browser's DevTools 9221+N (47222 for screen 1, 47221+N). With N
// up to MAX_SCREEN (40) none of these ranges meet (screens.test.ts checks).
// Logins are shared: when you hand a screen back, its cookies become the ones every browser
// starts with (Chromium's "basic" cookie encryption makes them readable by every profile).

import { existsSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { dataPath } from "./platform.ts";

/** Screens on at once, counting screen 1 (the main one, yours, and the one shown when nobody else's is).
 *  How many: Ajustes › Computador dos Bots › Tamanho (computer.json, written by the app), 5 when not chosen. */
export function maxScreens(): number {
  let n = Number(process.env.BOTD_SCREENS);
  if (!Number.isFinite(n) || n <= 0) {
    try { n = Number((JSON.parse(readFileSync(dataPath("computer.json"), "utf8")) as { screens?: number }).screens); } catch { n = 5; }
  }
  return Math.max(1, Math.min(8, Number.isFinite(n) && n > 0 ? Math.round(n) : 5));
}
/** Bots' screens on at the same time (screen 1 doesn't count). */
// All of them are the Bots': the main screen (1) is nobody's now, so it doesn't take one of the places
// (Alex, 20/10: "era pra ser 5 disponíveis").
export const screensOnAtOnce = () => Math.max(1, maxScreens());
/** The highest screen number a Bot can own: 39 Bots with a screen each, and ports that never meet. */
export const MAX_SCREEN = 40;
/** A Bot's screen not used for half an hour (and you not on it) switches off. */
// A screen unused this long goes to sleep (15 min, Alex 20/10: 30 kept idle Chromes eating memory).
const KEEP_MS = 15 * 60_000;

export const display = (n: number) => `:${n}`;
export const cdpPort = (n: number) => (n === 1 ? 47222 : 47221 + n);
export const viewerPort = (n: number) => (n === 1 ? 47080 : 47079 + n);
/** The same ports inside the VM (systemd units in SETUP, and BROWSER_SCRIPT, use these formulas). */
export const vmViewerPort = (n: number) => 6079 + n;
export const vncPort = (n: number) => 5900 + n;
export const vmCdpPort = (n: number) => 9221 + n;
export const takeoverFile = (n: number) => dataPath(n === 1 ? "takeover" : `takeover-${n}`);
/** "Mexer junto": you use the screen too, and the Bot keeps working (like Cua's multiplayer). */
export const togetherFile = (n: number) => dataPath(n === 1 ? "together" : `together-${n}`);

// ── each Bot's screen (screens.json: the Mac app reads it too, to show a Bot's screen) ──

/** n → its Bot. on: running in the VM now; busy: a turn is running on it (never switched off under it);
 *  at: when it was last used. Entries without "on" are from before screens were the Bots' for good. */
type Entry = { bot: string; at: number; busy?: boolean; on: boolean };
type Slots = Record<string, Entry>;
const SLOTS_FILE = () => dataPath("screens.json");

/**
 * The file as it was: screens lent to whichever Bot needed one, "1" kept from before screen 1 was
 * everyone's. Each Bot keeps the one it had (its most recent, when it had two), as its own; one used
 * in the last half hour is still running, the others are switched off (they may still be running:
 * screens used to stay up until the VM stopped).
 */
function migrate(raw: Record<string, Partial<Entry>>, now: number): { slots: Slots; changed: boolean; off: number[] } {
  const slots: Slots = {}, off: number[] = [];
  let changed = false;
  const newest = new Map<string, number>();
  for (const [k, s] of Object.entries(raw ?? {})) {
    const n = Number(k);
    if (!Number.isInteger(n) || n < 2 || n > MAX_SCREEN || typeof s?.bot !== "string") { changed = true; continue; }
    const at = Number(s.at) || 0;
    const had = newest.get(s.bot);
    if (had !== undefined) {
      changed = true;
      if ((slots[had].at ?? 0) >= at) { if (typeof s.on !== "boolean" || s.on) off.push(n); continue; }
      if (slots[had].on) off.push(had);
      delete slots[had];
    }
    if (typeof s.on === "boolean") slots[k] = { bot: s.bot, at, on: s.on, ...(s.busy ? { busy: true } : {}) };
    else {
      changed = true;
      const on = !!s.busy || now - at <= KEEP_MS;
      slots[k] = { bot: s.bot, at, on, ...(s.busy ? { busy: true } : {}) };
      if (!on) off.push(n);
    }
    newest.set(s.bot, n);
  }
  return { slots, changed, off: [...new Set(off)] };
}
function readSlots(now = Date.now()): Slots {
  let raw: Record<string, Partial<Entry>>;
  try { raw = JSON.parse(readFileSync(SLOTS_FILE(), "utf8")) as Record<string, Partial<Entry>>; } catch { return {}; }
  const { slots, changed, off } = migrate(raw, now);
  if (changed) { writeSlots(slots); for (const n of off) switchOff(n); }
  return slots;
}
function writeSlots(s: Slots) { try { writeFileSync(SLOTS_FILE(), JSON.stringify(s)); } catch { /* best effort */ } }

/** What switching a screen off does in the VM (vm.ts sets it: sleepScreen). Its tunnel goes too. */
let offHook: (n: number) => void = () => {};
export function onScreenOff(fn: (n: number) => void) { offHook = fn; }
function switchOff(n: number) {
  if (n < 2) return;
  forgetTunnel(n);
  try { offHook(n); } catch { /* best effort */ }
}

/** Multi-screen needs Lima's SSH (the Mac) or the cloud's supervisor (it keeps every screen's ports
 *  open here); elsewhere every Bot shares screen 1, as before.
 *  BOTD_LIMA_HOME: tests point it at a folder of their own (never this Mac's VM). */
const limaDir = () => join(process.env.BOTD_LIMA_HOME ?? join(homedir(), ".lima"), "bots-computer");
const sshConfig = () => join(limaDir(), "ssh.config");
/** Which boot of the VM this is (Lima rewrites ha.pid each start); null while it's off. Things done
 *  once per boot (screens started, tunnels, the firewall) are remembered against it, for free. */
export function limaBootKey(): string | null {
  try {
    const f = join(limaDir(), "ha.pid");
    return `${statSync(f).mtimeMs}:${readFileSync(f, "utf8").trim()}`;
  } catch { return null; }
}
const inCloud = () => process.env.BOTD_COMPUTER === "cloud";
export const multiScreen = () => maxScreens() > 1 && (inCloud() || existsSync(sshConfig()));

/** Each Bot's screen claim in this botd (screenFor), and when each screen was last really used. */
const claims = new Map<string, { n: number; at: number; before: { at: number; on: boolean } }>();
const wokenAt = new Map<number, number>();
/** Screen n was started or used (its browser, a command on its display): the turn that has it keeps it. */
export function noteScreenWoken(n: number, now = Date.now()) { if (n > 1) wokenAt.set(n, now); }
/** Tests: as if botd had just started (no claims, no use seen). */
export function forgetScreenUse() { claims.clear(); wokenAt.clear(); }
const lastUse = (slots: Slots, n: number) => Math.max(slots[n]?.at ?? 0, wokenAt.get(n) ?? 0);

/** A Bot is working on its screen: a turn on it, or you on it (in control, or together). */
const working = (slots: Slots, n: number) => !!slots[n]?.busy || claims.get(slots[n]?.bot ?? "")?.n === n || inControlOf(n) || togetherOf(n);

/** The Bot's own screen number, given the first time it needs one: a number nobody has, else (all 39
 *  given) the one switched off longest ago, whose Bot gets a new one when it comes back. */
function own(slots: Slots, botId: string, now: number): number | null {
  const mine = Object.keys(slots).find((k) => slots[k].bot === botId);
  if (mine) return Number(mine);
  for (let n = 2; n <= MAX_SCREEN; n++) if (!slots[n]) { slots[n] = { bot: botId, at: now, on: false }; return n; }
  const spare = Object.keys(slots).filter((k) => !slots[k].on && !working(slots, Number(k))).sort((a, b) => slots[a].at - slots[b].at)[0];
  if (!spare) return null;
  slots[spare] = { bot: botId, at: now, on: false };
  return Number(spare);
}

/**
 * Screen n on (in the file; the VM side is ensureScreen). With as many on as "Telas ao mesmo tempo",
 * the one unused longest whose Bot isn't working switches off for it; when every one on has a Bot
 * working, false (it waits). `evict: false`: only if there's room (a warm-up never sends a Bot to sleep).
 * Returns the screens to switch off, or null.
 */
function turnOn(slots: Slots, n: number, evict = true): number[] | null {
  if (slots[n].on) return [];
  const on = Object.keys(slots).map(Number).filter((k) => k !== n && slots[k].on);
  if (on.length < screensOnAtOnce()) { slots[n].on = true; return []; }
  if (!evict) return null;
  const idle = on.filter((k) => !working(slots, k)).sort((a, b) => lastUse(slots, a) - lastUse(slots, b));
  // Over the limit (a smaller size chosen meanwhile): as many as it takes to make room.
  const need = on.length - screensOnAtOnce() + 1;
  if (idle.length < need) return null;
  const off = idle.slice(0, need);
  for (const k of off) slots[k] = { ...slots[k], on: false, busy: undefined };
  slots[n].on = true;
  return off;
}

/**
 * The screen a Bot works on, held for its turn: always its own, switched on now if it was off (see
 * turnOn). Null when it can't be on yet (every screen on has a Bot working): the Bot waits (waitForScreen).
 */
export function screenFor(botId: string, now = Date.now()): number | null {
  if (!multiScreen()) return 1;
  const slots = readSlots(now);
  const n = own(slots, botId, now);
  if (n === null) return null;
  const before = { at: slots[n].at, on: slots[n].on };
  const off = turnOn(slots, n);
  if (off === null) { writeSlots(slots); return null; }
  // What it was before this turn: a turn that never wakes the screen leaves it as it was (dropScreen).
  claims.set(botId, { n, at: now, before });
  slots[n] = { bot: botId, at: now, busy: true, on: true };
  writeSlots(slots);
  for (const k of off) switchOff(k);
  return n;
}

/**
 * The turn ended. A screen it switched on but never woke goes back off (it never started: nothing
 * to stop), instead of holding a place others may wait for; one it used stays on (releaseScreen),
 * until you leave its chat, half an hour without use, or another Bot needs the place.
 * True when it went back as it was.
 */
export function dropScreen(botId: string, now = Date.now()): boolean {
  const claim = claims.get(botId);
  claims.delete(botId);
  if (!claim || (wokenAt.get(claim.n) ?? 0) >= claim.at) { releaseScreen(botId, now); return false; }
  const slots = readSlots(now);
  if (slots[claim.n]?.bot !== botId) return false;
  slots[claim.n] = { bot: botId, at: claim.before.at, on: claim.before.on };
  writeSlots(slots);
  return true;
}

/**
 * Woken from the app (a click on its sleeping Computador card, arriving on it with that tab open,
 * like Grok Bot, or the phone): the Bot's own screen on now. Null when it can't be (every screen on
 * has a Bot working). `evict: false` for a warm-up: only if there's room.
 */
export function claimScreen(botId: string, now = Date.now(), opts: { evict?: boolean } = {}): number | null {
  if (!multiScreen()) return 1;
  const slots = readSlots(now);
  const n = own(slots, botId, now);
  if (n === null) return null;
  const off = turnOn(slots, n, opts.evict ?? true);
  if (off === null) { writeSlots(slots); return null; }
  slots[n] = { ...slots[n], at: now, on: true };
  writeSlots(slots);
  for (const k of off) switchOff(k);
  return n;
}

/**
 * Asleep again: the person left its chat 30 s ago and it isn't working (Alex, 20/10: it doesn't sleep
 * when a task ends, only after you've been elsewhere a while). Its screen switches off (the number
 * stays its own); the number, or null (no screen on, a turn using it, or you on it).
 */
export function restScreen(botId: string, now = Date.now()): number | null {
  const slots = readSlots(now);
  const hit = Object.keys(slots).find((k) => slots[k].bot === botId);
  if (!hit || !slots[hit].on || working(slots, Number(hit))) return null;
  slots[hit] = { bot: botId, at: slots[hit].at, on: false };
  writeSlots(slots);
  switchOff(Number(hit));
  return Number(hit);
}

/** Waits for its screen to be on (checking every 10 s); says so in the chat once. Null if the turn was stopped. */
export async function waitForScreen(botId: string, signal: AbortSignal, waiting: () => void): Promise<number | null> {
  let said = false;
  for (;;) {
    const n = screenFor(botId);
    if (n !== null) return n;
    if (!said) { said = true; waiting(); }
    await new Promise((r) => setTimeout(r, 10_000));
    if (signal.aborted) return null;
  }
}

/** While a turn runs: its screen is in use (a long job never has it switched off). */
export function holdScreen(botId: string, now = Date.now()) {
  const slots = readSlots(now);
  const hit = Object.keys(slots).find((k) => slots[k].bot === botId);
  if (hit) { slots[hit] = { ...slots[hit], at: now, busy: true }; writeSlots(slots); }
}
/** The turn ended: its screen stays on, not busy (it can switch off now: see restScreen, releaseIdleScreens). */
export function releaseScreen(botId: string, now = Date.now()) {
  const slots = readSlots(now);
  const hit = Object.keys(slots).find((k) => slots[k].bot === botId);
  if (hit) { slots[hit] = { bot: botId, at: now, on: slots[hit].on }; writeSlots(slots); }
}

/** Bots that used the computer (browser, terminal, a screenshot) and when: they get it warmed up ahead. */
export const computerUsers = new Map<string, number>();
export const usesComputer = (botId: string, now = Date.now(), withinMs = 7 * 86400_000) => now - (computerUsers.get(botId) ?? 0) < withinMs;

/** The Bots working on the screens that are on: who a waiting Bot waits for. */
export function screenHolders(now = Date.now()): string[] {
  const slots = readSlots(now);
  return Object.keys(slots).filter((k) => slots[k].on && working(slots, Number(k))).map((k) => slots[k].bot);
}

/**
 * Every 15 s (agent.ts): a screen marked busy whose Bot isn't working anymore (a turn that ended
 * without releasing it) isn't; one on but unused for half an hour switches off, and so do the extra
 * ones when a smaller size was chosen; a deleted Bot's number is free again (`bots`: the Bots there
 * are now; empty while they aren't known yet, and then nothing is freed). The screens switched off.
 */
export function releaseIdleScreens(workingBots: Set<string>, now = Date.now(), bots?: Set<string>): number[] {
  const slots = readSlots(now);
  let changed = false;
  const off: number[] = [];
  for (const [k, s] of Object.entries(slots)) {
    if (s.busy && !workingBots.has(s.bot) && now - s.at > 2 * 60_000) { slots[k] = { bot: s.bot, at: s.at, on: s.on }; changed = true; }
  }
  for (const [k, s] of Object.entries(slots)) {
    const n = Number(k);
    const gone = !!bots?.size && !bots.has(s.bot);
    if (gone && !working(slots, n)) { if (s.on) off.push(n); delete slots[k]; changed = true; continue; }
    if (s.on && !working(slots, n) && now - lastUse(slots, n) > KEEP_MS) { slots[k] = { ...s, on: false }; off.push(n); changed = true; }
  }
  const on = Object.keys(slots).map(Number).filter((n) => slots[n].on);
  const extra = on.length - screensOnAtOnce();
  if (extra > 0) {
    for (const n of on.filter((n) => !working(slots, n)).sort((a, b) => lastUse(slots, a) - lastUse(slots, b)).slice(0, extra)) {
      slots[n] = { ...slots[n], on: false }; off.push(n); changed = true;
    }
  }
  if (changed) writeSlots(slots);
  for (const n of off) switchOff(n);
  return off;
}

/** A Bot's own screen, on or off (where its commands go), or null when it never had one. 1 without multi-screen. */
export function heldScreen(botId: string, now = Date.now()): number | null {
  if (!multiScreen()) return 1;
  const slots = readSlots(now);
  const hit = Object.keys(slots).find((k) => slots[k].bot === botId);
  return hit ? Number(hit) : null;
}
/** Screen n is running (1 always is, with the computer). */
export function isScreenOn(n: number, now = Date.now()): boolean {
  return n === 1 || readSlots(now)[n]?.on === true;
}
/** The Bots' screens on now: started again after the VM restarts. */
export function heldScreens(now = Date.now()): number[] {
  const slots = readSlots(now);
  return Object.keys(slots).filter((k) => slots[k].on).map(Number);
}
/** Every screen there is: 1 and each Bot's (for what goes over all of them: hand-backs, "someone on it"). */
export function screenNumbers(now = Date.now()): number[] {
  return [1, ...Object.keys(readSlots(now)).map(Number).sort((a, b) => a - b)];
}
/** The screen to run a Bot's commands on (1 when it has none). */
export function screenOf(botId: string): number {
  return heldScreen(botId) ?? 1;
}

// ── you in control, per screen ───────────────────────────────────────────

const STALE_MS = 30 * 60_000;
export function inControlOf(n: number) {
  const st = statSync(takeoverFile(n), { throwIfNoEntry: false });
  return !!st && Date.now() - st.mtimeMs < STALE_MS;
}
/** You're using that screen alongside the Bot (it doesn't wait). */
export function togetherOf(n: number) {
  const st = statSync(togetherFile(n), { throwIfNoEntry: false });
  return !!st && Date.now() - st.mtimeMs < STALE_MS;
}

// ── the VM side ──────────────────────────────────────────────────────────

/**
 * The browser of one screen, as a script in the VM (~/.local/bin/bots-browser; vm.ts TUNE rewrites an
 * older copy). Its profile is the Bot's own (BOTS_PROFILE), else the screen's; it starts with the
 * logins shared last. A Chromium that died (out of memory, the VM stopped hard) leaves its Singleton
 * lock behind, and the next one then refuses that profile: cleared when no Chromium uses it.
 */
export const BROWSER_SCRIPT = String.raw`#!/bin/sh
# The browser of one screen (BOTS_SCREEN, 1 by default) with its DevTools port. Its profile is the
# Bot's own (BOTS_PROFILE: its tabs and logins follow it to whichever screen it gets), else the
# screen's; it starts with the logins shared last (~/.bot-logins). See botd/src/screens.ts.
n="${"$"}{BOTS_SCREEN:-1}"
if [ -n "${"$"}{BOTS_PROFILE:-}" ]; then profile="$BOTS_PROFILE"; elif [ "$n" = 1 ]; then profile="$HOME/.bot-chrome"; else profile="$HOME/.bot-chrome-$n"; fi
shared="$HOME/.bot-logins"
mkdir -p "$profile/Default"
# A lock left by a Chromium that isn't running anymore (bots-singleton-v1).
if ! pgrep -f -- "[c]hromium.*--user-data-dir=$profile( |$)" >/dev/null; then rm -f "$profile/SingletonLock" "$profile/SingletonSocket" "$profile/SingletonCookie"; fi
# Cookies and the sites' local storage (Discord keeps its sign-in there, not in a cookie).
if [ -f "$shared/Cookies" ] && { [ ! -f "$profile/Default/Cookies" ] || [ "$shared/Cookies" -nt "$profile/Default/Cookies" ]; }; then
  cp -f "$shared/Cookies" "$profile/Default/Cookies"
  if [ -d "$shared/Local Storage" ]; then rm -rf "$profile/Default/Local Storage"; cp -a "$shared/Local Storage" "$profile/Default/Local Storage"; fi
fi
exec chromium --no-first-run --no-default-browser-check --disable-features=Translate --hide-crash-restore-bubble --restore-last-session --start-maximized \
  --password-store=basic --user-data-dir="$profile" --remote-debugging-address=127.0.0.1 --remote-debugging-port=$((9221 + n)) "$@"`;

/** Run once in the VM (as the user): template units for screens 2+, the per-screen browser, shared logins. */
export const SETUP = String.raw`set -eu
u="$(id -un)"; h="$HOME"
command -v sqlite3 >/dev/null || sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends sqlite3 >/dev/null
sudo tee /etc/systemd/system/bots-xvfb@.service >/dev/null <<UNIT
[Unit]
Description=Bots screen %i
[Service]
User=$u
ExecStart=/usr/bin/Xvfb :%i -screen 0 1280x800x24 -nolisten tcp
Restart=always
UNIT
sudo tee /etc/systemd/system/bots-desktop@.service >/dev/null <<UNIT
[Unit]
Description=Bots desktop %i
After=bots-xvfb@%i.service
Requires=bots-xvfb@%i.service
[Service]
User=$u
Environment=DISPLAY=:%i
Environment=LANG=pt_BR.UTF-8
ExecStartPre=/bin/sleep 1
ExecStart=/usr/bin/dbus-launch --exit-with-session /usr/bin/openbox-session
Restart=always
UNIT
sudo tee /etc/systemd/system/bots-vnc@.service >/dev/null <<UNIT
[Unit]
Description=Bots screen sharing %i
After=bots-xvfb@%i.service
Requires=bots-xvfb@%i.service
[Service]
User=$u
ExecStart=/bin/sh -c 'exec /usr/bin/x11vnc -display :%i -rfbauth $h/.vnc/passwd -localhost -forever -shared -rfbport \$((5900 + %i)) -noxdamage -quiet'
Restart=always
UNIT
sudo tee /etc/systemd/system/bots-novnc@.service >/dev/null <<UNIT
[Unit]
Description=Bots screen viewer %i
After=bots-vnc@%i.service
[Service]
User=$u
ExecStart=/bin/sh -c 'exec /usr/bin/websockify --web /usr/share/novnc 127.0.0.1:\$((6079 + %i)) 127.0.0.1:\$((5900 + %i))'
Restart=always
UNIT
mkdir -p "$h/.local/bin" "$h/.bot-logins"
cat > "$h/.local/bin/bots-browser" <<'EOF'
${BROWSER_SCRIPT}
EOF
chmod +x "$h/.local/bin/bots-browser"
# The logins you already have on screen 1 are the first shared ones.
[ -f "$h/.bot-logins/Cookies" ] || { [ -f "$h/.bot-chrome/Default/Cookies" ] && sqlite3 "$h/.bot-chrome/Default/Cookies" ".backup '$h/.bot-logins/Cookies'"; } || true
sudo systemctl daemon-reload
sudo touch /var/lib/bots-screens-v3
echo screens-ok`;

/** A Bot's own browser profile in the computer: its tabs and logins stay with it, whatever screen it
 *  gets (like Grok Bot's computer per Bot: the Discord you asked it to open yesterday is still there). */
export const botProfile = (botId: string) => `$HOME/.bot-chrome-b-${botId.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40)}`;

/** The shell command that copies a screen's logins to the shared ones (run in the VM). */
export function shareLoginsCommand(n: number) {
  // The profile of the browser on that screen now (a Bot's own, since each Bot has one), else the screen's.
  const profile = n === 1 ? "$HOME/.bot-chrome" : `$(pgrep -af '[c]hromium.*remote-debugging-port=${9221 + n}( |$)' | grep -o 'user-data-dir=[^ ]*' | head -1 | cut -d= -f2)`;
  const ls = `${profile}/Default/Local Storage`, out = "$HOME/.bot-logins";
  return `f="${profile}/Default/Cookies"; [ -f "$f" ] && mkdir -p "${out}" && sqlite3 "$f" ".backup '${out}/Cookies.new'" && mv -f "${out}/Cookies.new" "${out}/Cookies"` +
    ` && { [ ! -d "${ls}" ] || { rm -rf "${out}/LS.new" && cp -a "${ls}" "${out}/LS.new" && rm -rf "${out}/Local Storage" && mv "${out}/LS.new" "${out}/Local Storage"; }; }`;
}

// ── tunnels (Mac → VM) for screens 2+ ────────────────────────────────────

const tunnels = new Map<number, ChildProcess>();
/** Screen → the VM boot its forwards were set up in (or when the last try failed, to wait 30 s). */
const forwarded = new Map<number, string>();
const failedAt = new Map<number, number>();
const sshArgs = (...rest: string[]) => ["-F", sshConfig(), ...rest, "lima-bots-computer"];
function ssh(args: string[], timeout = 10_000): Promise<number> {
  return new Promise((done) => {
    execFile("ssh", args, { timeout }, (err) => done(err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0));
  });
}

/**
 * Keeps screen n's viewer and browser reachable from the Mac. Lima's own forwards cover screen 1.
 * Lima's ssh.config shares one connection (ControlMaster): an `ssh -N -L` started through it hands
 * its forwards to that connection and exits at once, so "is my ssh still running?" was always no
 * and the tunnel was asked for again and again. Now the forwards go to the shared connection
 * (`-O forward`), once per VM boot; without one, the old long-lived ssh.
 */
export async function ensureTunnel(n: number, now = Date.now()): Promise<void> {
  if (n === 1 || !multiScreen() || inCloud()) return;
  const boot = limaBootKey();
  if (!boot || forwarded.get(n) === boot) return;
  if (now - (failedAt.get(n) ?? 0) < 30_000) return;
  const fwd = ["-L", `${viewerPort(n)}:127.0.0.1:${vmViewerPort(n)}`, "-L", `${cdpPort(n)}:127.0.0.1:${vmCdpPort(n)}`];
  if ((await ssh(sshArgs("-O", "check"))) === 0) {
    // Asking twice for the same forward is fine (the shared connection keeps one); a port someone
    // else holds fails, and we try again in 30 s.
    if ((await ssh(sshArgs("-O", "forward", ...fwd))) === 0) { forwarded.set(n, boot); failedAt.delete(n); }
    else { failedAt.set(n, now); console.error(`screens: forwarding screen ${n} failed`); }
    return;
  }
  const running = tunnels.get(n);
  if (running && running.exitCode === null && !running.killed) return;
  const child = spawn("ssh", sshArgs("-N", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15", ...fwd), { stdio: "ignore" });
  child.on("exit", () => { if (tunnels.get(n) === child) tunnels.delete(n); });
  child.unref();
  tunnels.set(n, child);
}
/** Screen n's forward isn't there anymore (nothing listens on its port here): asked for again next time. */
export function forgetTunnel(n: number) { forwarded.delete(n); failedAt.delete(n); }
/** The VM stopped: its forwards went with it. */
export function forgetTunnels() { forwarded.clear(); failedAt.clear(); }
export function closeTunnels() { for (const c of tunnels.values()) c.kill(); tunnels.clear(); forgetTunnels(); }

/**
 * After botd restarts: the Bots' screens that were on come back, so the app can show them. Not only the
 * tunnel: the screen itself (a VM restarted meanwhile has none of screens 2+ running). Never wakes the VM.
 */
export function reopenTunnels() {
  if (!multiScreen() || inCloud()) return;
  const held = heldScreens();
  if (!held.length) return;
  void import("./vm.ts").then(async ({ vmState, ensureScreen }) => {
    if ((await vmState()) !== "running") return;
    for (const n of held) await ensureScreen(n).catch(() => false);
  }).catch(() => {});
}
