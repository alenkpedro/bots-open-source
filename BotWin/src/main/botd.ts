// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The agent on this PC. What launchd does for the Mac app (MacSetup.installAgent / load /
// kickstart), done here: copy the bundled runtime (node.exe + botd) into the data folder when its
// VERSION changes, start it hidden in the background, and start it again if it stops or gets stuck
// while the app runs (when and how often: agentPolicy.ts). Like on the Mac, botd keeps working when
// the window is closed or the app quits; the app starts it again at the next login (it opens hidden
// in the tray, see index.ts).

import { spawn, execFileSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync, closeSync } from "node:fs";
import { join } from "node:path";
import { handle, emit } from "./ipc.ts";
import { independent, originalDir, selectLocal, dataPath, IS_WINDOWS, logsDir, resources } from "./paths.ts";
import { replaceRetiredConfig, writePrivate } from "./files.ts";
import { healAction, nextShortRuns, restartDelay } from "./agentPolicy.ts";

export type AgentState = "missing" | "stopped" | "running" | "developer";

const runtime = () => dataPath("runtime");
const nodeExe = (root: string) => join(root, IS_WINDOWS ? "node.exe" : "node");
const pidFile = () => dataPath("botd.pid");
const version = (root: string) => { try { return readFileSync(join(root, "VERSION"), "utf8").trim(); } catch { return null; } };
/** botd's entry in a runtime: sealed (src/main.mjs, botd/seal), or the source of installers before it. */
const entry = (root: string) => ["main.mjs", "main.ts"].map((f) => join("src", f)).find((f) => existsSync(join(root, "botd", f))) ?? null;

/**
 * A developer's own botd (npm start in botd/, or the Mac's launchd agent while running this app
 * on a Mac): the app never installs, starts or stops one then. BOTS_SUPERVISE_BOTD=1 forces it on.
 */
export const isDeveloper = () => process.env.BOTS_SUPERVISE_BOTD !== "1" && (!IS_WINDOWS || !!process.env.BOTS_DEV_BOTD);

function alive(pid: number) {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}
function runningPid(): number | null {
  try {
    const pid = Number(readFileSync(pidFile(), "utf8").trim());
    return pid > 0 && alive(pid) ? pid : null;
  } catch { return null; }
}

export function agentState(): AgentState {
  if (isDeveloper()) return "developer";
  if (!entry(runtime())) return "missing";
  return runningPid() ? "running" : "stopped";
}

/** Copies the installer's runtime into the data folder when it differs (VERSION), atomically. */
export function installRuntime() {
  const bundled = resources("runtime");
  if (!entry(bundled)) throw new Error("Este app não traz o agente (é uma versão de desenvolvimento).");
  mkdirSync(dataPath(), { recursive: true });
  if (version(bundled) && version(bundled) === version(runtime()) && existsSync(nodeExe(runtime()))) return false;
  const fresh = dataPath("runtime-new");
  rmSync(fresh, { recursive: true, force: true });
  cpSync(bundled, fresh, { recursive: true });
  // botd reads the server's address from the data folder; without it it would run on its local store.
  if (!independent) replaceRetiredConfig();
  if (!independent && !existsSync(dataPath("supabase.json")) && existsSync(resources("supabase.json"))) writePrivate(dataPath("supabase.json"), readFileSync(resources("supabase.json")));
  stop(); // node.exe can't be replaced while it runs
  rmSync(runtime(), { recursive: true, force: true });
  renameSync(fresh, runtime());
  return true;
}

/** The process with this pid is our node.exe, not another program that got the pid after botd ended (Windows reuses them). */
function ours(pid: number): boolean {
  if (!IS_WINDOWS) return true;
  try {
    const row = execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true, timeout: 5000 });
    return /^"node\.exe"/im.test(row);
  } catch { return true; } // can't tell: leave it be
}

/** A line in botd.log saying what the app did to it, so the log tells the whole story. */
function note(text: string) {
  try { mkdirSync(logsDir(), { recursive: true }); appendFileSync(join(logsDir(), "botd.log"), `[app ${new Date().toISOString()}] ${text}\n`); } catch { /* no log */ }
}

let startedAt = 0;
export function start() {
  if (isDeveloper() || runningPid()) return runningPid();
  const root = runtime();
  if (!existsSync(nodeExe(root))) throw new Error("O agente não está instalado.");
  mkdirSync(logsDir(), { recursive: true });
  const log = openSync(join(logsDir(), "botd.log"), "a");
  const child = spawn(nodeExe(root), [entry(root) ?? join("src", "main.mjs")], {
    cwd: join(root, "botd"), detached: true, windowsHide: true, stdio: ["ignore", log, log],
    env: { ...process.env, ...(independent ? { BOTD_DATA_DIR: originalDir(), BOTD_STANDALONE: "1", BOTD_LOCAL_MAC: "1", BOTD_BOLSO_PORT: "54322" } : {}), BOTD_NODE: nodeExe(root), ELECTRON_RUN_AS_NODE: undefined },
  });
  closeSync(log);
  child.unref();
  startedAt = Date.now(); stoppedAt = 0;
  if (child.pid) writeFileSync(pidFile(), String(child.pid));
  emit("botd:state", agentState());
  return child.pid ?? null;
}

export function stop() {
  const pid = runningPid();
  if (!pid) return;
  try {
    if (IS_WINDOWS) execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else process.kill(pid, "SIGTERM");
  } catch { /* already gone */ }
  rmSync(pidFile(), { force: true });
  emit("botd:state", agentState());
}

// Nothing to restart before Preparar installs the agent: what asked for it (a new encryption key, a
// sign-in) is picked up when it first starts (testers, 25/10: "O agente não está instalado" turning
// on encryption).
export function restart() { stop(); return existsSync(nodeExe(runtime())) ? start() : null; }

// botd exits on purpose when its Realtime connection can't recover (it relied on launchd to start a
// fresh one): start it again, waiting longer when it keeps dying right after starting (agentPolicy.ts).
let watching: NodeJS.Timeout | null = null;
let stoppedAt = 0, shortRuns = 0;
export function supervise() {
  if (watching || isDeveloper()) return;
  watching = setInterval(() => {
    if (agentState() !== "stopped") return;
    const now = Date.now();
    if (!stoppedAt) {
      stoppedAt = now;
      shortRuns = nextShortRuns(shortRuns, startedAt ? now - startedAt : null);
      if (shortRuns >= 5 && restartDelay(shortRuns) > restartDelay(shortRuns - 1)) {
        note(`o agente parou ${shortRuns} vezes seguidas logo depois de ligar; a próxima tentativa é em ${Math.round(restartDelay(shortRuns) / 1000)} s`);
      }
    }
    if (now - stoppedAt < restartDelay(shortRuns)) return;
    try { start(); } catch { /* not installed yet */ }
  }, 3000);
}

/**
 * The 30 s tick saw the agent offline for `offlineMs` (MacSetup.ensureAgentLoaded's place): a pid that
 * isn't ours anymore gets a fresh start; a process that is up but hasn't reached the server in 3 min
 * is restarted (at most every 10 min); a stopped one is left to the supervisor.
 */
let stuckRestartAt = 0;
export function heal(offlineMs: number) {
  const pid = runningPid();
  const action = healAction({ state: agentState(), ours: pid ? ours(pid) : true, offlineMs,
    sinceStuckRestartMs: stuckRestartAt ? Date.now() - stuckRestartAt : Infinity });
  if (action === "wait") supervise();
  if (action === "start") { note(`o processo ${pid} não é mais o agente; ligando de novo`); rmSync(pidFile(), { force: true }); start(); }
  if (action === "restart") {
    note(`o agente está ligado mas o servidor não o vê há ${Math.round(offlineMs / 60_000) + 2} min; reiniciando`);
    stuckRestartAt = Date.now(); restart();
  }
  return action;
}

/** At every launch: a newer bundled runtime replaces the installed one; then make sure it runs. */
export function prepareLocal(id?: string) {
  if (!existsSync(dataPath("independente")) && runningPid()) throw new Error("Reinicie o PC para encerrar o agente anterior antes da transferência.");
  if (id) {
    const root = resources("runtime");
    try {
      execFileSync(nodeExe(root), [entry(root)!, "--migrate-independent", id], {
        cwd: join(root, "botd"), windowsHide: true, env: { ...process.env, BOTD_DATA_DIR: originalDir() },
      });
    } catch (e) {
      throw new Error((e as {stderr?:Buffer}).stderr?.toString().trim() || "A transferência falhou. O banco anterior foi preservado.");
    }
    if (!existsSync(dataPath("independente","migrado.json"))) throw new Error("Transferência sem confirmação.");
  }
  if (!existsSync(dataPath("independente"))) writePrivate(dataPath("independente","primeiro-inicio"), "");
  selectLocal();
  if (!entry(runtime()) || version(resources("runtime")) !== version(runtime())) installRuntime();
}

export function refreshAgentIfNeeded() {
  if (isDeveloper()) return;
  try {
    if (existsSync(join(runtime(), "botd")) && version(resources("runtime")) !== version(runtime())) installRuntime();
    const pid = runningPid();
    if (pid && !ours(pid)) rmSync(pidFile(), { force: true });
    if (agentState() === "stopped") start();
  } catch (e) { console.error("botd refresh:", e); }
  supervise();
}

/** The end of botd's log (the last `bytes`), or "" when there's none. */
function logTail(bytes: number): string {
  const path = join(logsDir(), "botd.log");
  try {
    const size = statSync(path).size, from = Math.max(0, size - bytes);
    const fd = openSync(path, "r");
    try { const buf = Buffer.alloc(size - from); readSync(fd, buf, 0, buf.length, from); return buf.toString("utf8"); } finally { closeSync(fd); }
  } catch { return ""; }
}
/** botd's own lines (the app's notes, "[app …]", left out: they'd hide what botd said last). */
const logLines = (tail: string) => tail.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("[app "));

/**
 * The agent's log ends saying it isn't signed in (it then quits, and the supervisor starts it
 * again, forever): the app signs it in again (568d092).
 */
export function needsSignIn() {
  const last = logLines(logTail(4000)).at(-1) ?? "";
  return last.includes("isn't signed in") || last.includes("hand-off failed");
}

/**
 * Why the agent didn't come back, from the end of its log, in words; where to look otherwise
 * (MacSetup.agentFailure). Shown when "Ligar o agente" is clicked and botd never answers.
 */
function agentFailure(): string {
  const log = join(logsDir(), "botd.log");
  const tail = logTail(6000);
  const lines = logLines(tail);
  const last = lines.at(-1) ?? "";
  if (last.includes("isn't signed in") || last.includes("hand-off failed")) {
    return "O agente não conseguiu entrar na sua conta. Saia do Bots (Ajustes › Conta › Sair), entre de novo e clique em Ligar o agente.";
  }
  if (tail.includes("EADDRINUSE")) return "O agente não ligou porque outro programa está usando a porta dele. Reinicie o PC e tente de novo.";
  const err = [...lines].reverse().find((l) => /error/i.test(l));
  if (err) return `O agente não ligou. O último erro dele: ${err.slice(0, 200)}. O registro completo está em ${log}.`;
  return lines.length === 0
    ? "O agente não ligou e não deixou registro. Se um antivírus bloqueou o Bots, libere-o e tente de novo."
    : `O agente não respondeu em um minuto. O registro dele está em ${log}.`;
}

handle("botd", {
  state: () => agentState(),
  failure: () => agentFailure(),
  version: () => version(runtime()),
  install: () => { installRuntime(); const pid = start(); supervise(); return pid; },
  start: () => start(),
  restart: () => (isDeveloper() ? null : restart()),
  needsSignIn: () => needsSignIn(),
  heal: (offlineMs: number) => (isDeveloper() ? "none" : heal(Number(offlineMs) || 0)),
  // No sign-in to hand botd any more: it opens this PC's database with this PC's key (bolso.ts, 14/11).
  logPath: () => join(logsDir(), "botd.log"),
});
