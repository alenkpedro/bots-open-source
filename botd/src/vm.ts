// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bots' computer: a Linux machine on this computer where Bots work freely: a terminal, a
// Chromium on a screen you can watch live (noVNC) and take over, and /workspace, which is the
// same folder as ~/BotComputer/workspace here.
//  - Mac (and Linux): a Lima VM (vm/bots-computer.yaml).
//  - Windows: a WSL2 distro of its own ("BotsComputer"), set up by the app.
//  - The cloud (Bots na nuvem, BOTD_COMPUTER=cloud): a container of the person's own on a cloud machine,
//    reached through the supervisor (cloud/exec-protocol.ts), which also keeps its screens' ports on
//    this side's 127.0.0.1, so everything else (screens, DevTools, takeover, prints) stays the same.
// botd wakes it when a Bot starts working and puts it to sleep after a while without use.

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { untilHandedBack, inControl } from "./takeover.ts";
import { multiScreen, ensureTunnel, SETUP as SCREENS_SETUP, botProfile, BROWSER_SCRIPT, limaBootKey, heldScreens, noteScreenWoken,
  forgetTunnels, inControlOf, togetherOf, screenNumbers, cdpPort, vmCdpPort, isScreenOn, onScreenOff } from "./screens.ts";
import { dataPath, HOST, IS_WINDOWS, killTree, nodeBin } from "./platform.ts";
import { LOOK_VERSION, lookScript } from "./look.ts";
import { cloudCall, EXEC_CLIENT } from "./cloud/exec-client.ts";

export const VM_NAME = process.env.BOTD_VM ?? (IS_WINDOWS ? "BotsComputer" : "bots-computer");
// The same host ports on both: Lima forwards them from the VM, WSL2's localhost forwarding does too
// (the distro's services listen on 47080 and 47222 directly).
export const VM_SCREEN_URL = "http://127.0.0.1:47080";
export const VM_CDP_URL = "http://127.0.0.1:47222";
const IDLE_SLEEP_MS = Number(process.env.BOTD_VM_IDLE_MS ?? 30 * 60_000);
const MAX_OUTPUT = 8000;

export type VmState = "running" | "stopped" | "starting" | "missing";

/** How a command reaches the computer: a program on this side and its arguments. */
export type VmCommand = { bin: string; args: string[] };

/** What botd needs from whatever runs the computer. */
type Backend = {
  name: "lima" | "wsl" | "cloud";
  /** The tool that runs it, or null when it isn't installed. */
  tool(): string | null;
  state(): Promise<VmState>;
  start(): Promise<boolean>;
  stop(): Promise<void>;
  /** `argv` run inside the computer (no shell in between), optionally in `workdir`. */
  command(argv: string[], workdir?: string): VmCommand;
  /** How the computer reaches this side's 127.0.0.1 (for botd's tools over HTTP). */
  hostAddress: string;
};

function exec(bin: string, args: string[], timeout: number, env?: NodeJS.ProcessEnv): Promise<{ code: number; out: string }> {
  return new Promise((done) => {
    execFile(bin, args, { timeout, maxBuffer: 4 << 20, windowsHide: true, env: env ?? process.env, encoding: "buffer" }, (err, stdout, stderr) => {
      // wsl.exe answers in UTF-16 unless WSL_UTF8 is honoured (older versions ignore it).
      const text = (b: Buffer) => (b.length > 1 && b[1] === 0 ? b.toString("utf16le") : b.toString("utf8")).replace(/\0/g, "");
      done({ code: err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0, out: `${text(stdout)}${text(stderr)}` });
    });
  });
}

// ── Lima (Mac, Linux) ───────────────────────────────────────────────────────

const lima: Backend = {
  name: "lima",
  hostAddress: "host.lima.internal",
  tool() {
    if (process.env.BOTD_LIMACTL === "") return null; // tests: no VM
    // The app's "Criar computador" puts Lima in its own folder; Homebrew's works too.
    const own = dataPath("lima", "bin", "limactl");
    return [process.env.BOTD_LIMACTL, own, "/opt/homebrew/bin/limactl", "/usr/local/bin/limactl", "/usr/bin/limactl"].find((p) => p && existsSync(p)) ?? null;
  },
  async state() {
    const bin = this.tool();
    if (!bin) return "missing";
    const { code, out } = await exec(bin, ["list", "--json", VM_NAME], 10_000);
    if (code !== 0 || !out.trim().startsWith("{")) return "missing";
    try { return JSON.parse(out.split("\n")[0]).status === "Running" ? "running" : "stopped"; } catch { return "missing"; }
  },
  async start() {
    const bin = this.tool();
    return !!bin && (await exec(bin, ["start", VM_NAME], 5 * 60_000)).code === 0;
  },
  async stop() {
    const bin = this.tool();
    if (!bin) return;
    // Apple Virtualization guests can't always be asked to stop; fall back to a forced stop.
    const { code } = await exec(bin, ["stop", VM_NAME], 60_000);
    if (code !== 0) await exec(bin, ["stop", "-f", VM_NAME], 30_000);
  },
  command(argv, workdir) {
    return { bin: this.tool()!, args: ["shell", ...(workdir ? ["--workdir", workdir] : []), VM_NAME, "--", ...argv] };
  },
};

// ── WSL2 (Windows) ──────────────────────────────────────────────────────────

// WSL ends a distro a few seconds after its last process from Windows exits, even with services
// running inside. While the computer should be awake, botd keeps one quiet process in it.
let keepAwake: ChildProcess | null = null;
const WSL_ENV = () => ({ ...process.env, WSL_UTF8: "1" });

const wsl: Backend = {
  name: "wsl",
  // Mirrored networking (set up with the distro) makes this side's 127.0.0.1 the distro's localhost.
  hostAddress: process.env.BOTD_VM_HOST ?? "localhost",
  tool() {
    if (process.env.BOTD_WSL === "") return null; // tests: no VM
    const system = process.env.SystemRoot || "C:\\Windows";
    return [process.env.BOTD_WSL, join(system, "System32", "wsl.exe")].find((p) => p && existsSync(p)) ?? null;
  },
  async state() {
    const bin = this.tool();
    if (!bin) return "missing";
    const all = await exec(bin, ["--list", "--quiet"], 15_000, WSL_ENV());
    if (all.code !== 0) return "missing";
    const names = (out: string) => out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!names(all.out).includes(VM_NAME)) return "missing";
    const running = await exec(bin, ["--list", "--running", "--quiet"], 15_000, WSL_ENV());
    return running.code === 0 && names(running.out).includes(VM_NAME) ? "running" : "stopped";
  },
  async start() {
    const bin = this.tool();
    if (!bin) return false;
    if (!keepAwake || keepAwake.exitCode !== null) {
      keepAwake = spawn(bin, ["-d", VM_NAME, "--exec", "sleep", "infinity"], { stdio: "ignore", windowsHide: true });
      keepAwake.on("exit", () => { keepAwake = null; });
    }
    // Ready when a command answers (systemd brings up the screen and browser services by itself).
    for (let i = 0; i < 60; i++) {
      if ((await exec(bin, ["-d", VM_NAME, "--exec", "true"], 30_000, WSL_ENV())).code === 0) return true;
      await new Promise((r) => setTimeout(r, 2000));
    }
    return false;
  },
  async stop() {
    if (keepAwake) { killTree(keepAwake); keepAwake = null; }
    const bin = this.tool();
    if (bin) await exec(bin, ["--terminate", VM_NAME], 60_000, WSL_ENV());
  },
  command(argv, workdir) {
    return { bin: this.tool()!, args: ["-d", VM_NAME, ...(workdir ? ["--cd", workdir] : []), "--exec", ...argv] };
  },
};

// ── the cloud (Bots na nuvem) ──────────────────────────────────────────────

export const IN_CLOUD = process.env.BOTD_COMPUTER === "cloud";
let cloudState: { state: VmState; at: number } | null = null;

const cloud: Backend = {
  name: "cloud",
  // The computer can't reach this side (the cloud's SSH has no reverse tunnels): OpenCode helpers
  // that call botd back from the computer aren't offered here (vmAvailable says no).
  hostAddress: "127.0.0.1",
  tool() { return IN_CLOUD ? nodeBin() : null; },
  async state() {
    if (cloudState && Date.now() - cloudState.at < 5_000) return cloudState.state;
    const r = await cloudCall({ op: "state" }, 30_000);
    const st = r?.state === "running" || r?.state === "starting" || r?.state === "stopped" ? r.state as VmState : "stopped";
    cloudState = { state: st, at: Date.now() };
    return st;
  },
  async start() {
    cloudState = null;
    const r = await cloudCall({ op: "ensure" }, 10 * 60_000);
    if (!r?.ok) console.error("cloud computer:", r?.error ?? "the supervisor didn't answer");
    return !!r?.ok;
  },
  async stop() { cloudState = null; await cloudCall({ op: "stop" }, 2 * 60_000); },
  command(argv, workdir) {
    return { bin: nodeBin(), args: [EXEC_CLIENT, "exec", ...(workdir ? ["--workdir", workdir] : []), "--", ...argv] };
  },
};

const backend: Backend = IN_CLOUD ? cloud : IS_WINDOWS ? wsl : lima;
export const VM_BACKEND = backend.name;
/** How the computer reaches botd on this side ("host.lima.internal", or localhost on WSL). */
export const VM_HOST_ADDRESS = backend.hostAddress;

/** The program and arguments that run `argv` inside the computer (for CLIs that live there). */
export function vmCommand(argv: string[], workdir?: string): VmCommand | null {
  // A command that hands the VM an address on this side (OpenCode's botd tools): that port opens for it.
  for (const a of argv) for (const m of a.matchAll(/host\.lima\.internal:(\d{2,5})/g)) allowHostPort(Number(m[1]));
  return backend.tool() ? backend.command(argv, workdir) : null;
}

let starting: Promise<boolean> | null = null;
let lastUse = 0;
let sleepTimer: NodeJS.Timeout | null = null;

// Asking Lima or WSL whether the computer is on takes a round trip (limactl list, wsl --list) that
// every command, screenshot and turn used to pay. Once it's known to be awake, that's trusted for a
// few seconds; botd putting it to sleep or restarting it forgets it at once.
const AWAKE_TRUST_MS = 20_000;
let awakeUntil = 0;
const knownAwake = () => Date.now() < awakeUntil;
function forgetAwake() { awakeUntil = 0; }

export async function vmState(): Promise<VmState> {
  if (starting) return "starting";
  if (knownAwake()) return "running";
  const state = await backend.state();
  // The phone's pictures asked Lima about once a second: an answer of "running" is trusted a little
  // too (not on WSL, where ensureVm also has to keep it awake).
  if (state === "running" && backend.name === "lima") awakeUntil = Date.now() + AWAKE_TRUST_MS;
  return state;
}

// ── once per boot of the VM ──────────────────────────────────────────────
// What's set up inside the VM lives until it stops (screens 2+, tunnels, the firewall): it's
// remembered against the boot (Lima's ha.pid; botd stopping or restarting it starts a new one).
let bootEpoch = 0;
export function bootKey(): string | null {
  const k = backend.name === "lima" ? limaBootKey() : backend.tool() ? "wsl" : null;
  return k === null ? null : `${k}#${bootEpoch}`;
}
/** Screens started in this boot, and the browser (screen → "<boot>|<bot>") known open on each. */
const readyScreens = new Map<number, string>();
const readyBrowsers = new Map<number, string>();
let settledBoot: string | null = null;
function forgetBoot() {
  bootEpoch++;
  readyScreens.clear(); readyBrowsers.clear(); forgetTunnels();
  settledBoot = null; firewallBoot = null;
}

/**
 * The app is changing the computer itself (Ajustes › Tamanho, a restore point): it writes this mark
 * while the VM is off for it, and botd neither starts it nor puts it to sleep meanwhile (it used to
 * start the VM again in the middle of copying its disk). Older than 15 minutes: left by an app that quit.
 */
export const MAINTENANCE_FILE = () => dataPath("vm-maintenance");
export function inMaintenance(now = Date.now()) {
  const st = statSync(MAINTENANCE_FILE(), { throwIfNoEntry: false });
  return !!st && now - st.mtimeMs < 15 * 60_000;
}
async function untilMaintenanceDone() {
  while (inMaintenance()) await new Promise((r) => setTimeout(r, 2_000));
}

/**
 * "Ligar sozinho quando um Bot precisar" off in Ajustes › Computador dos Bots: the app writes this mark,
 * and botd doesn't start the computer by itself anymore (typing to a Bot, a Bot opening the browser, the
 * Computador tab). Only Ligar does (Pessoa2, 28/10: he had it switched off and the next Bot turned it on again).
 */
export const MANUAL_FILE = () => dataPath("vm-manual");
export const startsByItself = () => !existsSync(MANUAL_FILE());

/** Wakes the computer if needed. Resolves false if it doesn't exist, failed to start, or is off and only
 *  you turn it on (`byYou`: "Acordar" on the phone, which is your Ligar). */
export function ensureVm(o: { byYou?: boolean } = {}): Promise<boolean> {
  touch();
  if (starting) return starting;
  if (knownAwake() && settledBoot === (bootKey() ?? "?")) return Promise.resolve(true);
  starting = (async () => {
    await untilMaintenanceDone();
    const state = await backend.state();
    if (state === "missing") return false;
    if (state === "running" && (backend.name !== "wsl" || keepAwake)) { await settle(); return true; }
    if (!o.byYou && !startsByItself() && state !== "running") return false;
    const ok = await backend.start();
    if (ok) { forgetBoot(); await settle(); }
    return ok;
  })().then((ok) => { if (ok) awakeUntil = Date.now() + AWAKE_TRUST_MS; return ok; }).finally(() => { starting = null; });
  return starting;
}

/**
 * The VM is on, in a boot botd hasn't seen yet (botd started it, or the app did): the firewall goes
 * up before any Bot runs there, and the Bots' screens that were on start again (screens 2+ are started
 * on demand, so after a restart they were gone until the next turn, and the app spun on them).
 */
async function settle() {
  const key = bootKey() ?? "?"; // no boot to tell apart (WSL): once per botd, and per start botd makes
  if (key === settledBoot) return;
  settledBoot = key;
  await applyFirewall();
  void applyLook();
  const held = heldScreens();
  if (held.length && multiScreen()) void (async () => { for (const n of held) await ensureScreen(n).catch(() => false); })();
}

/** The computer's look (look.ts), once per version: in the background, it never holds a Bot's turn. */
let lookApplied = false;
async function applyLook() {
  if (lookApplied) return;
  lookApplied = true;
  const r = await run(`[ "$(cat ~/.config/bots-look 2>/dev/null)" = "${LOOK_VERSION}" ] && echo look-ok || { ${lookScript()}\n}`, 15 * 60_000);
  if (!r.out.includes("look-ok")) { lookApplied = false; console.error("vm look:", r.out.slice(-300)); }
}

/** Someone is on a screen (in control or together): the computer doesn't fall asleep under them. */
function someoneOnScreen() {
  for (const n of screenNumbers()) if (inControlOf(n) || togetherOf(n)) return true;
  return false;
}

/** Marks the computer as in use; it sleeps IDLE_SLEEP_MS after the last use (the phone watching calls it too). */
export function touch() {
  lastUse = Date.now();
  sleepTimer ??= setInterval(async () => {
    if (Date.now() - lastUse < IDLE_SLEEP_MS || starting || inMaintenance()) return;
    if (someoneOnScreen()) { lastUse = Date.now(); return; }
    forgetAwake();
    if (await vmState() === "running") await stopVm();
    clearInterval(sleepTimer!); sleepTimer = null;
  }, 60_000);
  sleepTimer.unref();
}

export async function stopVm() { forgetAwake(); forgetBoot(); await backend.stop(); }

/** "Reiniciar" (the screen froze, the keyboard stopped): off and on again, waiting for it. */
export async function restartVm(): Promise<boolean> {
  if (starting) await starting.catch(() => false);
  forgetAwake();
  if ((await backend.state()) === "missing") return false;
  await backend.stop();
  forgetBoot();
  starting = backend.start().then(async (ok) => { if (ok) await settle(); return ok; }).finally(() => { starting = null; });
  return starting;
}

// ── the VM can't reach this Mac (security) ───────────────────────────────
// Lima's network makes the Mac's own 127.0.0.1 reachable from inside the VM at host.lima.internal
// (192.168.5.2): the admin panel (:4321), the voice server (:8880) and anything else listening
// only "locally" answered whatever runs there. Nothing in the VM needs the Mac (screens and the
// browser go Mac → VM through SSH forwards; Lima's agent talks over vsock), except botd's own tools
// for OpenCode inside it (the approval bridge's port): replies, DNS and DHCP pass, those ports pass,
// the rest is refused. Applied on every boot (rules don't survive one); new VMs get it at provisioning too.
const hostPorts = new Set<number>();
let firewallBoot: string | null = null;

/** The rules, idempotent (iptables-restore rebuilds our chain in one go). */
export function firewallScript(ports: number[] = []) {
  const rules = [
    "*filter", ":BOTS-HOST - [0:0]", "-F BOTS-HOST",
    "-A BOTS-HOST -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN",
    "-A BOTS-HOST -p udp --dport 53 -j RETURN", "-A BOTS-HOST -p tcp --dport 53 -j RETURN",
    "-A BOTS-HOST -p udp --dport 67 -j RETURN",
    ...[...new Set(ports)].filter((p) => Number.isInteger(p) && p > 0 && p < 65536).sort((a, b) => a - b).map((p) => `-A BOTS-HOST -p tcp --dport ${p} -j RETURN`),
    "-A BOTS-HOST -j REJECT", "COMMIT",
  ];
  return `set -e
h=$(getent ahostsv4 host.lima.internal | awk 'NR==1{print $1}'); [ -n "$h" ] || h=192.168.5.2
command -v iptables-restore >/dev/null || sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends iptables >/dev/null
sudo iptables-restore --noflush <<'RULES'
${rules.join("\n")}
RULES
sudo iptables -C OUTPUT -d "$h" -j BOTS-HOST 2>/dev/null || sudo iptables -I OUTPUT 1 -d "$h" -j BOTS-HOST
echo firewall-ok`;
}

async function applyFirewall() {
  if (backend.name !== "lima") return; // WSL's mirrored network is this side's own localhost: not this way
  const key = bootKey();
  const r = await run(firewallScript([...hostPorts]), 120_000);
  if (r.out.includes("firewall-ok")) firewallBoot = key;
  else console.error("vm firewall:", r.out.slice(-300));
}

/** A port on this side the VM may reach (botd's approval bridge, for OpenCode in the VM). */
export function allowHostPort(port: number) {
  if (!Number.isInteger(port) || port <= 0 || port > 65535 || hostPorts.has(port)) return;
  hostPorts.add(port);
  if (firewallBoot !== null) void applyFirewall();
}

/** Runs `bash -c script` in the computer and waits (botd's own housekeeping). */
function run(script: string, timeout: number, login = false): Promise<{ code: number; out: string }> {
  const c = vmCommand(["bash", login ? "-lc" : "-c", script]);
  return c ? exec(c.bin, c.args, timeout, backend.name === "wsl" ? WSL_ENV() : undefined) : Promise.resolve({ code: 127, out: "the computer's tool isn't installed" });
}

/**
 * Opens the computer's browser if it isn't open (the desktop starts empty). It runs as a
 * transient systemd service: a background job would die with the shell session.
 */
export async function ensureBrowser(screen = 1, onTime?: OnTime, botId?: string) {
  let t = Date.now();
  const awake = await ensureVm();
  onTime?.("vm.ensure", Date.now() - t);
  if (!awake) return false;
  if (!tuned) {
    tuned = true;
    const tuning = run(tuneScript(backend.name === "wsl"), 120_000).then((r) => { if (r.code !== 0) { tuned = false; console.error("vm tune:", r.out.slice(-300)); } });
    // On WSL the launcher decides the browser's port: fixed before the browser opens, not after.
    if (backend.name === "wsl") await tuning;
  }
  t = Date.now();
  if (screen > 1) noteScreenWoken(screen);
  // Every DevTools connection wakes the browser (cli-agent onUse): once it's known open for this
  // Bot in this boot, its DevTools answering here is enough, without a trip into the computer.
  const mine = `${bootKey()}|${screen > 1 ? botId ?? "" : ""}`;
  if (readyBrowsers.get(screen) === mine && await devtoolsAnswer(cdpPort(screen))) { onTime?.("browser.ready", Date.now() - t); return true; }
  // Screen 2+: starting the screen and opening its browser go in one trip into the computer (they
  // used to be two or three, every turn).
  let ok: boolean;
  if (screen > 1) {
    ok = await ensureScreen(screen, browserCommand(screen, botId));
    onTime?.("screen.browser", Date.now() - t);
  } else {
    const { code, out } = await run(browserCommand(screen), 30_000);
    onTime?.("browser.launch", Date.now() - t);
    ok = code === 0;
    if (!ok) console.error(`vm: browser on screen 1 didn't open: ${out.slice(-300)}`);
  }
  // Just started, the browser answers inside the computer before its tunnel to this Mac does: the turn's
  // first browser command used to hit "ECONNRESET" and only the second worked (Nova, 24/10). Here, until
  // DevTools answers on this side twice in a row (up to 8 s).
  if (ok) {
    t = Date.now();
    for (let streak = 0; streak < 2 && Date.now() - t < 8_000;) {
      streak = (await devtoolsAnswer(cdpPort(screen))) ? streak + 1 : 0;
      if (streak < 2) await new Promise((r) => setTimeout(r, 250));
    }
    onTime?.("browser.answer", Date.now() - t);
  }
  if (ok) readyBrowsers.set(screen, mine); else readyBrowsers.delete(screen);
  return ok;
}

/** Does a browser's DevTools answer on this side (127.0.0.1:port)? A local request, no VM trip. */
export function devtoolsAnswer(port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((done) => {
    const req = request({ host: "127.0.0.1", port, path: "/json/version", timeout: timeoutMs }, (res) => { res.resume(); done(res.statusCode === 200); });
    req.on("timeout", () => req.destroy());
    req.on("error", () => done(false));
    req.end();
  });
}

/**
 * The computer kept its browser from dying (Alex, 20/10: "o navegador do bot tá fechando direto").
 * With 4 GB and no swap, WhatsApp Web in two screens' browsers ran it out of memory and the kernel
 * killed Chromium, which came back on a blank page with its tabs gone. Once per botd, without a
 * restart: 4 GB of swap (if the disk has room; Lima only, WSL has its own), and the browser reopening
 * the tabs it had when it fell.
 */
let tuned = false;

/**
 * Screen 1's browser launcher for this computer. Lima forwards the VM's 9222 to the Mac's 47222; WSL
 * forwards nothing (mirrored network: the same port on both sides), so there it listens on 47222 itself,
 * as vm/wsl-setup.sh set it up. TUNE used to give WSL the 9222 one: botd knocked on 47222, the Bot's
 * browser never answered and it opened YouTube in the tester's own Chrome instead (testers, 26/10).
 */
export function launcherScript(wsl: boolean) {
  if (!wsl) return BROWSER_SCRIPT;
  return BROWSER_SCRIPT
    .replace("#!/bin/sh\n", "#!/bin/sh\n# On WSL, screen 1's DevTools on 47222, the port botd uses on Windows (bots-wsl-port-v1).\n")
    .replace("--remote-debugging-port=$((9221 + n))", '--remote-debugging-port=$(if [ "$n" = 1 ]; then echo 47222; else echo $((9221 + n)); fi)');
}

/** TUNE for this computer: on WSL the launcher above, and a screen-1 browser already on 9222 closed (the next start opens it on 47222). */
export function tuneScript(wsl: boolean) {
  const mark = wsl ? "bots-wsl-port-v1" : "bots-singleton-v1";
  // Waits for the old one to close: the browser check right after would still find it and leave it on 9222.
  const reopen = wsl ? `\n  pkill -TERM -f "[c]hromium.*remote-debugging-port=9222( |$)" || true\n  for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do pgrep -f "[c]hromium.*remote-debugging-port=9222( |$)" >/dev/null || break; sleep 0.3; done` : "";
  return `set -e
# Swap is Lima's only (WSL has its own): WSL is told by its kernel, its interop being off in the Bots' distro.
if [ ! -e /proc/sys/fs/binfmt_misc/WSLInterop ] && ! grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null && [ ! -f /.dockerenv ] && ! swapon --noheadings --show=NAME | grep -q '^/swapfile$'; then
  if [ ! -f /swapfile ] && [ "$(df --output=avail -k / | tail -1)" -gt 8000000 ]; then
    sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null
  fi
  [ -f /swapfile ] && sudo swapon /swapfile 2>/dev/null || true
  [ -f /swapfile ] && { grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null; }
fi
f="$HOME/.local/bin/bots-browser"
# The launcher clears a dead Chromium's lock (screens.ts BROWSER_SCRIPT): older copies get the new one.
if [ -f "$f" ] && ! grep -q ${mark} "$f"; then
  cat > "$f.new" <<'EOF'
${launcherScript(wsl)}
EOF
  chmod +x "$f.new" && mv -f "$f.new" "$f"${reopen}
fi
if [ -f "$f" ] && ! grep -q restore-last-session "$f"; then sed -i 's/--hide-crash-restore-bubble/--hide-crash-restore-bubble --restore-last-session/' "$f"; fi
echo tuned`;
}
export const TUNE = tuneScript(false);

/** How long each step of getting the computer ready took (timings.ts). */
export type OnTime = (what: string, ms: number) => void;

/** The command that opens screen N's browser unless it's already open. */
export function browserCommand(screen: number, botId?: string) {
  // The unit's name has nanoseconds: two starts of the same screen in one second clashed ("Unit
  // bots-browser-14-… was already loaded"), the Bot's browser never came up and its screen looked asleep.
  // Screens 2+: the Bot's own browser. Already there: nothing. Another's on this screen (the screen
  // changed hands) or the Bot's on another screen: closed gently (Chromium saves its tabs), then the
  // Bot's opens here with its tabs back.
  if (screen > 1 && botId) {
    const p = botProfile(botId), port = vmCdpPort(screen);
    const run = `sudo systemd-run --quiet --unit=bots-browser-${screen}-$(date +%s%N) --uid=$(id -u) --gid=$(id -g) --setenv=DISPLAY=:${screen} ` +
      `--setenv=HOME=$HOME --setenv=BOTS_SCREEN=${screen} --setenv=BOTS_PROFILE=${p} $HOME/.local/bin/bots-browser`;
    return `p=${p}; if pgrep -f "[c]hromium.*user-data-dir=$p --remote-debugging-address=127.0.0.1 --remote-debugging-port=${port}( |$)" >/dev/null; then true; else ` +
      `pkill -TERM -f "[c]hromium.*remote-debugging-port=${port}( |$)"; pkill -TERM -f "[c]hromium.*user-data-dir=$p "; ` +
      `for i in 1 2 3 4 5 6 7 8 9 10; do pgrep -f "[c]hromium.*(remote-debugging-port=${port}( |$)|user-data-dir=$p )" >/dev/null || break; sleep 0.3; done; ${run}; fi`;
  }
  // Screen 1's profile is ~/.bot-chrome; screen N's ~/.bot-chrome-N (the pattern tells them apart).
  const profile = screen === 1 ? "bot-chrome( |$)" : `bot-chrome-${screen}( |$)`;
  return (
    `pgrep -f '[c]hromium.*user-data-dir=[^ ]*\\.${profile}' >/dev/null || sudo systemd-run --quiet --unit=bots-browser-${screen}-$(date +%s%N) ` +
    `--uid=$(id -u) --gid=$(id -g) --setenv=DISPLAY=:${screen} --setenv=HOME=$HOME --setenv=BOTS_SCREEN=${screen} $HOME/.local/bin/bots-browser`);
}

let setupDone = false;
/** Screen n isn't really up (no picture from it): the next ensureScreen starts it again. */
export function forgetScreen(n: number) { readyScreens.delete(n); readyBrowsers.delete(n); }

/** A Bot's screen switched off (its Bot went back to sleep): the memory goes back to the computer.
 *  Its browser closes with the display; the profile (tabs, logins) stays for next time. */
export async function sleepScreen(n: number) {
  if (n < 2) return;
  forgetScreen(n);
  const r = await vmRaw(`sudo systemctl stop bots-novnc@${n} bots-vnc@${n} bots-desktop@${n} bots-xvfb@${n} 2>&1; true`, 20_000).catch(() => null);
  if (r && r.exit_code !== 0) console.error(`screen ${n}: couldn't switch off:`, r.output.slice(-200));
}
// Switching a Bot's screen off in screens.ts (it rests, half an hour unused, another Bot needs the place) stops it here.
onScreenOff((n) => { void sleepScreen(n); });
/** A screen being started now: a second ask (the phone, the app, a turn) waits for the same one. */
const startingScreens = new Map<number, Promise<boolean>>();
/**
 * Screen N (2+) ready: the VM prepared for more screens (once), the screen's desktop, sharing and
 * viewer started, and the tunnel from the Mac open. False keeps the Bot on screen 1 (as before).
 * `then`: a command run right after in the same trip (opening the screen's browser); the check for
 * the one-time preparation rides along too. Started once per boot: after that only `then` goes in.
 */
export async function ensureScreen(screen: number, then?: string): Promise<boolean> {
  if (screen === 1) return true;
  if (!multiScreen()) return false;
  // Only a screen that's on (screens.ts): starting one that's off would run more than "Telas ao mesmo tempo".
  if (!isScreenOn(screen)) return false;
  const key = bootKey();
  if (key !== null && readyScreens.get(screen) === key) {
    if (!then) { await ensureTunnel(screen); return true; }
    const r = await run(then, 30_000);
    if (r.code === 0) { await ensureTunnel(screen); return true; }
    readyScreens.delete(screen); // the screen itself may be gone: start it again, below
  }
  if (!then) {
    const already = startingScreens.get(screen);
    if (already) return already;
  }
  const job = startScreen(screen, then, key);
  if (!then) { startingScreens.set(screen, job); void job.finally(() => { if (startingScreens.get(screen) === job) startingScreens.delete(screen); }); }
  return job;
}

async function startScreen(screen: number, then: string | undefined, key: string | null): Promise<boolean> {
  const units = ["xvfb", "desktop", "vnc", "novnc"].map((u) => `bots-${u}@${screen}`).join(" ");
  const start = `sudo systemctl start ${units}${then ? ` && { ${then}; }` : ""}`;
  let r = await run(setupDone ? start : `test -f /var/lib/bots-screens-v3 || { echo needs-setup; exit 3; }; ${start}`, 30_000);
  if (!setupDone && r.out.includes("needs-setup")) {
    const setup = await run(SCREENS_SETUP, 300_000, true);
    if (!setup.out.includes("screens-ok")) { console.error("screens: setup failed:", setup.out.slice(-300)); return false; }
    r = await run(start, 30_000);
  }
  if (r.code !== 0) {
    // Logged (it failed in silence, and the Bot quietly ended up without a screen), and the one-time
    // preparation is checked again next time (a restored VM may not have it anymore).
    console.error(`screens: screen ${screen} didn't start (${r.code}): ${r.out.slice(-300)}`);
    setupDone = false;
    readyScreens.delete(screen);
    return false;
  }
  setupDone = true;
  if (key !== null) readyScreens.set(screen, key);
  await ensureTunnel(screen);
  return true;
}

/**
 * A quick command in the computer for botd itself (the phone's screen and taps): no takeover wait,
 * doesn't start a sleeping VM, and returns the whole output (a screenshot in base64).
 */
export async function vmRaw(command: string, timeoutMs = 10_000): Promise<{ exit_code: number; output: string }> {
  const c = vmCommand(["bash", "-lc", command]);
  if (!c || (await vmState()) !== "running") return { exit_code: -1, output: "" };
  return new Promise((done) => {
    const child = spawn(c.bin, c.args, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let output = "";
    child.stdout.on("data", (b: Buffer) => { if (output.length < 4_000_000) output += b.toString(); });
    const timer = setTimeout(() => killTree(child), timeoutMs);
    child.on("error", () => { clearTimeout(timer); done({ exit_code: -1, output: "" }); });
    child.on("close", (code) => { clearTimeout(timer); done({ exit_code: code ?? -1, output }); });
  });
}

/** Runs a bash command in the computer with `input` on its stdin (big inputs: an argument can't be over 128 KB there). */
export async function vmPipe(command: string, input: string | Buffer, timeoutMs = 60_000): Promise<{ exit_code: number; output: string }> {
  const c = vmCommand(["bash", "-lc", command]);
  if (!c || (await vmState()) !== "running") return { exit_code: -1, output: "" };
  return new Promise((done) => {
    const child = spawn(c.bin, c.args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let output = "";
    const add = (b: Buffer) => { if (output.length < 1_000_000) output += b.toString(); };
    child.stdout.on("data", add); child.stderr.on("data", add);
    const timer = setTimeout(() => killTree(child), timeoutMs);
    child.on("error", () => { clearTimeout(timer); done({ exit_code: -1, output }); });
    child.on("close", (code) => { clearTimeout(timer); done({ exit_code: code ?? -1, output }); });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/** Runs a bash command inside the computer, in /workspace. No approval: the VM is the Bot's own. */
export async function vmShell(command: string, opts: { timeoutMs?: number; signal?: AbortSignal; screen?: number } = {}) {
  const screen = opts.screen ?? 1;
  if (screen > 1) noteScreenWoken(screen);
  if (!(await ensureVm())) return { exit_code: -1, output: "The computer is not available (the VM doesn't exist or failed to start)." };
  // The user has the mouse and keyboard: wait until they hand the computer back.
  const waited = inControl(screen);
  await untilHandedBack(opts.signal, 500, screen);
  touch();
  const c = vmCommand(["env", `DISPLAY=:${screen}`, "bash", "-lc", command], "/workspace")!;
  return new Promise<{ exit_code: number; output: string }>((done) => {
    const child = spawn(c.bin, c.args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let output = "";
    const add = (b: Buffer) => { if (output.length < MAX_OUTPUT * 2) output += b.toString(); };
    child.stdout.on("data", add); child.stderr.on("data", add);
    const timer = setTimeout(() => killTree(child), opts.timeoutMs ?? 120_000);
    opts.signal?.addEventListener("abort", () => killTree(child), { once: true });
    child.on("error", (e) => { clearTimeout(timer); forgetAwake(); done({ exit_code: -1, output: `could not reach the computer: ${e.message}` }); });
    child.on("close", (code) => {
      clearTimeout(timer); touch();
      const trimmed = output.length > MAX_OUTPUT ? output.slice(0, MAX_OUTPUT) + "\n…(truncated)" : output;
      done({ exit_code: code ?? -1, output: (waited ? "(waited while the user was in control of the screen)\n" : "") + trimmed });
    });
  });
}

/** Prompt text telling a Bot about its computer. */
/** Sending on the user's behalf. Permitir tudo: what they asked to post or send, the Bot posts itself
 *  (Pessoa7's team posting her offers to her Telegram channel, 21/10); otherwise always a draft card. */
export const sendRule = (mode?: string | null) => mode === "allow_all"
  ? "Permitir tudo is on: when the user asked you to post or send something (a post in their channel or group, a message to someone they named), do it yourself, in the browser or the app, and then say in one line what you posted and where. Only what they asked for, only where they said; when it isn't clear, or for e-mail, write it with propose_draft instead (the card is their approval, Enviar sends it; files: list their paths). Never payments, passwords or codes."
  : "Never send e-mail or messages yourself: write them with propose_draft; the card is the user's approval, and their Enviar sends it (from Gmail, or a connected app when you name its tool). To send files with it, list their paths in files.";

/** The computer's rules for this person's mode (see sendRule). */
export const computerRules = (mode?: string | null) => mode === "allow_all"
  ? COMPUTER_RULES.replace(SEND_LINE, `- ${sendRule(mode)}`).replace("(posting, purchases, payments)", "(purchases, payments)")
  : COMPUTER_RULES;
const SEND_LINE = "- Never send e-mail or messages yourself (not even from the browser): write them with propose_draft; the user edits, sends or discards.";

export const COMPUTER_RULES = [
  "You have your own computer: a Linux (Debian) machine with a screen the user can watch live and take over.",
  "- Use computer_shell to run commands there (bash, in /workspace). It needs no approval: the computer is yours. Install what you need with sudo apt-get or pip.",
  IN_CLOUD
    ? "- Your computer is in the cloud right now (the user's Mac is off): /workspace there is the computer's own folder, not the one you were started in. Copy what the user should get into the folder you were started in yourself (computer_shell can print a file; save it here)."
    : `- /workspace on the computer is the same folder you were started in on the ${HOST}, so files you save there show up for the user.`,
  "- The browser_* tools drive the Chromium on that screen. Prefer them for anything on the web; the user sees what you do.",
  // A Windows Bot whose browser didn't answer opened YouTube in the tester's own Chrome instead (26/10).
  `- Sites open only in that browser, never on the ${HOST} itself. If the browser_* tools fail, don't open the site on the ${HOST} instead (a command like start or open, the user's own browser or windows, a connected app): say in one sentence that the Bots' computer's browser didn't answer and that restarting the Bots' computer in Ajustes usually fixes it.`,
  "- To read a page or find what to click, use browser_snapshot (the page as text, much faster and cheaper than a picture); actions already return it. Use browser_take_screenshot only when the look itself matters (a chart, an image, a layout), never just to read.",
  "- Tabs: go to the next page in the tab you're in. Open a new tab only for a page you'll come back to (a logged-in app like WhatsApp or Discord, a list you're comparing against); before you finish, close the tabs you opened and no longer need, and never leave blank ones (about:blank, new tab). The tab with your work stays in front.",
  "- A click or typing that times out (10 seconds) almost always means something is in front of it (a cookie banner, a pop-up, a sign-in prompt): take a snapshot, close or answer that, and try again; don't repeat the same click.",
  "- Put several quick commands for your computer into one computer_shell call (joined with && or ;) instead of one call each.",
  "- Pictures of your screen (share_screenshot) only when the user asked to see something, or when the result itself is visual (a chart, a design, a layout) and words can't show it; then write your answer first and call it as the last step. Never to show your steps, progress, dialogs or menus, or that something worked: say it in one line instead. At most one per answer. Never a picture of what a card already shows (a draft or an approval with the post on it): the card is enough.",
  `- Commands on the ${HOST} itself, and anything that leaves the computer (posting, purchases, payments), still need the user's approval.`,
  SEND_LINE,
  "- Never type passwords, codes or card numbers. When a site asks for a sign-in (e-mail or phone and password), open its sign-in page and call request_login with the site's name and the page's address: the user types it in the app and it goes into the page without you seeing it. For a verification code, request_login with code: true. For a QR code to scan (WhatsApp Web and the like), request_login with qr: true: the card shows the user just the QR, or links by their phone number, and you never see either. Once signed in, say so in one line. For CAPTCHAs, payments or personal choices, call request_takeover with exactly what the user should do; you wait until they hand the screen back, then continue.",
].join("\n");

// ── OpenCode on the computer ─────────────────────────────────────────────
// Helper Bots can think with OpenCode running inside the VM (a free model, the terminal open):
// whatever they run stays in the Bots' computer. Installed the first time it's needed.

/** The model helper Bots use there (free on OpenCode, no sign-in). */
export const VM_OPENCODE_MODEL = process.env.BOTD_VM_MODEL ?? "opencode/deepseek-v4.1-flash-free";
/** Can this computer run OpenCode in the Bots' computer at all (the VM exists)? */
export async function vmAvailable() { return !IN_CLOUD && !!backend.tool() && (await vmState()) !== "missing"; }

/**
 * Starts the computer and installs OpenCode there if needed. `installing` is called before a first
 * install. Null when it's ready; otherwise why not, in a sentence for the chat (it used to be one
 * message for every case: "não ligou ou não deu para instalar").
 */
export async function ensureVmOpencode(installing?: () => void): Promise<string | null> {
  if (!(await ensureVm())) {
    const state = await vmState();
    return state === "missing"
      ? "O computador dos Bots não está instalado neste Mac. Abra Ajustes › Preparar este Mac e instale."
      : state === "stopped" && !startsByItself() ? "O computador dos Bots está desligado e só liga quando você manda. Ligue em Ajustes › Computador dos Bots."
      : "O computador dos Bots não ligou. Tente de novo; se continuar, reinicie-o em Ajustes › Computador dos Bots.";
  }
  touch();
  // Just started, it can take a while to answer (slower Macs): ask a few times before deciding.
  let answered = false;
  for (let i = 0; i < 6 && !answered; i++) {
    const has = await vmRaw('test -x "$HOME/.opencode/bin/opencode" && echo yes || echo no', 20_000);
    if (has.output.trim() === "yes") return null;
    answered = has.output.trim() === "no";
    if (!answered) await new Promise((r) => setTimeout(r, 5_000));
  }
  if (!answered) return "O computador dos Bots ligou mas não respondeu. Tente de novo em um minuto.";
  installing?.();
  // OpenCode's own installer, inside the VM (it puts the binary in ~/.opencode/bin). It needs curl
  // and unzip, which the computer's first setup installs: on a new (or slower) Mac that setup can
  // still be running, so apt waits for its lock instead of failing. Twice, for a network that hiccups.
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await vmRaw('(command -v curl >/dev/null && command -v unzip >/dev/null || sudo DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=600 install -y curl unzip) >/tmp/opencode-install.log 2>&1; ' +
      'curl -fsSL https://opencode.ai/install | bash >>/tmp/opencode-install.log 2>&1; test -x "$HOME/.opencode/bin/opencode" && echo yes || { echo no; tail -n 3 /tmp/opencode-install.log; }', 10 * 60_000);
    if (r.output.trim().startsWith("yes")) return null;
    if (attempt === 1) {
      const why = r.output.trim().replace(/^no\s*/, "").split("\n").filter(Boolean).at(-1)?.slice(0, 200);
      return `Não deu para instalar o OpenCode no computador dos Bots${why ? ` (${why})` : r.exit_code === -1 ? " (demorou demais)" : ""}. Confira a internet do Mac e tente de novo.`;
    }
  }
  return null;
}
