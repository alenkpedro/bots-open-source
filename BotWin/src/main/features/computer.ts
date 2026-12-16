// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bots' computer from the app's side (ComputerModel in ComputerScreen.swift, TaskRecorder.swift):
// a WSL2 distro "BotsComputer" on Windows. State, wake/sleep, the screen's password, restore point
// (wsl --export / --import), and lesson recordings with ffmpeg inside it.

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { handle, emit } from "../ipc.ts";
import { botComputer, dataPath, IS_WINDOWS } from "../paths.ts";
import { readScreenPointers } from "./screen-pointer.ts";

export const DISTRO = process.env.BOTD_VM ?? "BotsComputer";
export const SCREEN_URL = "http://127.0.0.1:47080";
/** Screen N's web viewer on this side (botd's screens.ts): 47080 for screen 1, 47079+N for the others. */
export const viewerPort = (n: number) => (n > 1 ? 47079 + n : 47080);
const wslExe = () => join(process.env.SystemRoot || "C:\\Windows", "System32", "wsl.exe");
const restoreFile = () => dataPath("computer-restore.tar");
export const distroDir = () => dataPath("wsl", DISTRO);

export type Phase = "unknown" | "missing" | "asleep" | "waking" | "awake" | "failed";

/** wsl.exe, decoding its UTF-16 output. */
export function wsl(args: string[], timeout = 30_000): Promise<{ code: number; out: string }> {
  if (!IS_WINDOWS || !existsSync(wslExe())) return Promise.resolve({ code: 127, out: "" });
  return new Promise((done) => {
    execFile(wslExe(), args, { timeout, windowsHide: true, encoding: "buffer", env: { ...process.env, WSL_UTF8: "1" }, maxBuffer: 8 << 20 }, (err, stdout, stderr) => {
      const text = (b: Buffer) => (b.length > 1 && b[1] === 0 ? b.toString("utf16le") : b.toString("utf8")).replace(/\0/g, "");
      done({ code: err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0, out: text(stdout) + text(stderr) });
    });
  });
}
const names = (out: string) => out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
/** A command inside the computer (bash -lc). */
export const inside = (script: string, timeout = 60_000, user?: string) => wsl(["-d", DISTRO, ...(user ? ["-u", user] : []), "--exec", "bash", "-lc", script], timeout);

async function screenUp(screen = 1) {
  try { return (await fetch(`http://127.0.0.1:${viewerPort(screen)}`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
}

let working: Phase | null = null;
let lastError: string | null = null;
export async function state(screen = 1): Promise<{ phase: Phase; error?: string }> {
  if (!IS_WINDOWS) return { phase: "missing" };
  if (working) return { phase: working };
  if (lastError) return { phase: "failed", error: lastError };
  const all = await wsl(["--list", "--quiet"], 15_000);
  if (all.code !== 0 || !names(all.out).includes(DISTRO)) return { phase: "missing" };
  const running = await wsl(["--list", "--running", "--quiet"], 15_000);
  if (!names(running.out).includes(DISTRO)) return { phase: "asleep" };
  return { phase: (await screenUp(screen)) ? "awake" : "waking" };
}

// While the panel shows the screen, the app keeps the distro alive (WSL stops it a few seconds
// after its last Windows-side process exits). botd keeps its own while a Bot works.
let keepAwake: ChildProcess | null = null;
function holdAwake() {
  if (keepAwake && keepAwake.exitCode === null) return;
  keepAwake = spawn(wslExe(), ["-d", DISTRO, "--exec", "sleep", "infinity"], { stdio: "ignore", windowsHide: true });
  keepAwake.on("exit", () => { keepAwake = null; });
}

export async function wake(screen = 1): Promise<boolean> {
  if ((await state()).phase === "missing") return false;
  working = "waking"; lastError = null;
  emit("computer:changed");
  try {
    holdAwake();
    // A Bot's own screen (2 and up) has its own units, made by botd the first time (ComputerModel.wake).
    if (screen > 1) await inside(`systemctl start bots-xvfb@${screen} bots-desktop@${screen} bots-vnc@${screen} bots-novnc@${screen} 2>/dev/null`, 60_000, "root");
    for (let i = 0; i < 90; i++) { if (await screenUp(screen)) return true; await new Promise((r) => setTimeout(r, 2000)); }
    lastError = "O computador ligou, mas a tela dele não respondeu.";
    return false;
  } finally { working = null; emit("computer:changed"); }
}

export async function sleep() {
  keepAwake?.kill(); keepAwake = null;
  await wsl(["--terminate", DISTRO], 60_000);
  emit("computer:changed");
}

/** The screen's password (vm-shared/vnc-password, read by x11vnc inside). Made the first time. */
export async function vncPassword(): Promise<string> {
  const dir = join(botComputer(), "vm-shared");
  const file = join(dir, "vnc-password");
  try { const p = readFileSync(file, "utf8").trim(); if (p) return p; } catch { /* make one */ }
  mkdirSync(dir, { recursive: true });
  const p = randomBytes(12).toString("base64").replace(/[^A-Za-z0-9]/g, "").slice(0, 16);
  writeFileSync(file, p, { mode: 0o600 });
  if ((await state()).phase === "awake") await inside("sudo systemctl restart bots-vnc", 30_000);
  return p;
}

// ── restore point ──────────────────────────────────────────────────────────

async function withStopped<T>(fn: () => Promise<T>): Promise<T> {
  const was = (await state()).phase;
  await sleep();
  try { return await fn(); } finally { if (was === "awake" || was === "waking") void wake(); }
}

export async function saveRestore() {
  working = "waking"; emit("computer:changed");
  try {
    return await withStopped(async () => {
      const tmp = restoreFile() + ".new";
      const r = await wsl(["--export", DISTRO, tmp], 30 * 60_000);
      if (r.code !== 0) { rmSync(tmp, { force: true }); return false; }
      renameSync(tmp, restoreFile());
      return true;
    });
  } finally { working = null; emit("computer:changed"); }
}

export async function restore() {
  if (!existsSync(restoreFile())) return false;
  working = "waking"; emit("computer:changed");
  try {
    return await withStopped(async () => {
      await wsl(["--unregister", DISTRO], 5 * 60_000);
      rmSync(distroDir(), { recursive: true, force: true });
      mkdirSync(distroDir(), { recursive: true });
      return (await wsl(["--import", DISTRO, distroDir(), restoreFile(), "--version", "2"], 30 * 60_000)).code === 0;
    });
  } finally { working = null; emit("computer:changed"); }
}

// ── lessons ("Ensinar uma tarefa") ─────────────────────────────────────────

export async function startRecording(): Promise<string | null> {
  const stamp = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const name = `Ensino ${stamp.getFullYear()}-${p(stamp.getMonth() + 1)}-${p(stamp.getDate())} ${p(stamp.getHours())}h${p(stamp.getMinutes())}.mp4`;
  const r = await inside(`mkdir -p /workspace/ensinos && sudo systemd-run --unit=bots-lesson --uid=$(id -u) --gid=$(id -g) --setenv=DISPLAY=:1 ` +
    `ffmpeg -y -f x11grab -framerate 10 -video_size 1280x800 -i :1 -t 600 -c:v libx264 -preset ultrafast -crf 28 -pix_fmt yuv420p "/workspace/ensinos/${name}"`, 30_000);
  return r.code === 0 ? join(botComputer(), "workspace", "ensinos", name) : null;
}

export async function stopRecording(path: string): Promise<string | null> {
  await inside("sudo systemctl kill -s INT bots-lesson; for i in $(seq 1 40); do systemctl is-active --quiet bots-lesson || break; sleep 0.25; done", 30_000);
  for (let i = 0; i < 20; i++) {
    try { if (statSync(path).size > 0) return path; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

// ── who has which screen (botd/src/screens.ts writes screens.json) ──────────
// On the Mac every Bot that uses the computer gets its own screen (2+), through Lima's SSH. botd turns
// that on only when it finds Lima's SSH config, so on Windows (WSL2) every Bot shares screen 1 today
// and screens.json has no screen 2+. WSL2 forwards the screens' ports to localhost by itself, so the
// app follows botd: once botd hands out screens there (screens.json has a screen 2+), "Ver a tela"
// shows each Bot's own and "Telas do computador" appears, with nothing else to change here.

type Slot = { screen: number; bot: string | null; at: number | null; busy: boolean };
type RawSlots = Record<string, { bot?: string; at?: number; busy?: boolean }>;
const KEEP_MS = 30 * 60_000;
const slotsFile = () => dataPath("screens.json");
function readSlots(): RawSlots {
  try { const r = JSON.parse(readFileSync(slotsFile(), "utf8")) as RawSlots | null; return r && typeof r === "object" ? r : {}; } catch { return {}; }
}

/** Whether botd gives each Bot a screen: Lima's SSH on the Mac; on Windows, when botd has handed out a screen 2+. */
export function multiScreen(): boolean {
  if (IS_WINDOWS) return Object.keys(readSlots()).some((k) => Number(k) > 1);
  return existsSync(join(homedir(), ".lima", "bots-computer", "ssh.config"));
}

/** Screens 2 and up and who holds each: busy while a turn runs, else held 30 min after its last use. */
function slots(): Slot[] {
  const raw = readSlots();
  const top = Math.max(5, ...Object.keys(raw).map(Number).filter((n) => !Number.isNaN(n)), 0);
  const out: Slot[] = [];
  for (let n = 2; n <= top; n++) {
    const s = raw[String(n)];
    const at = typeof s?.at === "number" ? s.at : null;
    const held = !!s && (s.busy === true || (at != null && Date.now() - at < KEEP_MS));
    out.push({ screen: n, bot: held ? s?.bot ?? null : null, at, busy: s?.busy === true });
  }
  return out;
}

/** Whether a Bot has a screen of its own right now (it used the computer in the last half hour). */
function hasScreen(botId: string): boolean {
  if (!multiScreen()) return true; // one screen for all: it's everyone's
  return screenOf(botId) > 1;
}
/** The screen a Bot works on: its own (2 and up) when it has one, else 1 (ComputerModel.screen(of:)). */
function screenOf(botId: string): number {
  if (!multiScreen()) return 1;
  const own = Object.entries(readSlots()).find(([k, s]) => s?.bot === botId && Number(k) > 1);
  return own ? Number(own[0]) : 1;
}

/** "Ligar sozinho quando um Bot precisar" (Ajustes): off, botd doesn't start the computer by itself, only
 *  Ligar does (botd/src/vm.ts MANUAL_FILE). Pessoa2 had it off and the next Bot turned it on (28/10). */
const manualFile = () => dataPath("vm-manual");

handle("computer", {
  startsByItself: () => !existsSync(manualFile()),
  setStartsByItself: (on: boolean) => { if (on) rmSync(manualFile(), { force: true }); else writeFileSync(manualFile(), ""); return true; },
  state: (screen?: number) => state(Number(screen) || 1), wake: (screen?: number) => wake(Number(screen) || 1), sleep, vncPassword, saveRestore, restore, startRecording, stopRecording,
  screenURL: () => SCREEN_URL,
  restoreInfo: () => { try { return { savedAt: statSync(restoreFile()).mtimeMs }; } catch { return { savedAt: null }; } },
  clearError: () => { lastError = null; return true; },
  multiScreen: () => multiScreen(),
  slots: () => slots(),
  hasScreen: (botId: string) => hasScreen(botId),
  /** "Ver a tela" of one Bot: its screen, and whether it has one of its own (false: it isn't on the computer now). */
  screenOf: (botId: string) => ({ screen: screenOf(botId), own: hasScreen(botId), multi: multiScreen() }),
  viewerPort: (screen: number) => viewerPort(Number(screen) || 1),
  /** The Bot's newest click or typing on that screen since `offset`, for its mascot over the live screen. */
  pointers: (screen: number, offset: number) => readScreenPointers(dataPath("screen-activity.jsonl"), Number(screen) || 1, Number.isFinite(offset) ? offset : -1),
});
