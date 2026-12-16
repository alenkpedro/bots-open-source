// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bots' computer on the iPhone. The Mac reaches the screen over VNC on 127.0.0.1, which the
// phone can't; so while the phone says it's watching ("watch", every few seconds), botd takes a
// JPEG of the VM's screen about once a second and sends it on your private channel
// ("screen:<your id>", see migration 0016). Taps, typing and keys from the phone only act while
// you're in control: the same takeover mark the Mac uses, so the Bot waits meanwhile.

import { writeFileSync, rmSync, utimesSync } from "node:fs";
import { inControl } from "./takeover.ts";
import { takeoverFile, togetherFile, togetherOf, heldScreen, isScreenOn, claimScreen } from "./screens.ts";
import { vmRaw, restartVm, touch, ensureScreen, forgetScreen, vmState, ensureVm, ensureBrowser } from "./vm.ts";
import { onScreenPointer } from "./screen-pointer.ts";

export const SCREEN_W = 1280, SCREEN_H = 800;
const KEYS = new Set(["Return", "BackSpace", "Tab", "Escape", "Up", "Down", "Left", "Right", "Home", "End", "Page_Up", "Page_Down", "Delete",
  "ctrl+a", "ctrl+c", "ctrl+v", "ctrl+x", "ctrl+z", "ctrl+l", "ctrl+t", "ctrl+w",
  // The phone's Atalhos menu (Pessoa1): redo, find, reload, reopen a tab, back and forward.
  "ctrl+shift+z", "ctrl+f", "ctrl+r", "ctrl+shift+t", "alt+Left", "alt+Right"]);
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const clamp = (n: unknown) => Math.min(1, Math.max(0, Number(n) || 0));

/** One input from the phone as an xdotool command in the VM (null if it isn't one we accept). */
const px = (v: unknown) => Math.round(clamp(v) * (SCREEN_W - 1)), py = (v: unknown) => Math.round(clamp(v) * (SCREEN_H - 1));

export function inputCommand(p: Record<string, unknown>): string | null {
  switch (p.type) {
    case "tap": return `xdotool mousemove ${Math.round(clamp(p.x) * (SCREEN_W - 1))} ${Math.round(clamp(p.y) * (SCREEN_H - 1))} click 1`;
    case "text": { const t = String(p.text ?? "").slice(0, 500); return t ? `xdotool type --delay 12 -- ${quote(t)}` : null; }
    case "key": return KEYS.has(String(p.key)) ? `xdotool key ${p.key}` : null;
    case "scroll": {
      // Up/down, and sideways with dx; at the pointer's place when x/y come with it.
      const at = p.x !== undefined ? `mousemove ${px(p.x)} ${py(p.y)} ` : "";
      const n = Math.min(10, Math.abs(Math.round(Number(p.dy) || 0))), m = Math.min(10, Math.abs(Math.round(Number(p.dx) || 0)));
      const parts = [n ? `click --repeat ${n} ${Number(p.dy) < 0 ? 4 : 5}` : "", m ? `click --repeat ${m} ${Number(p.dx) < 0 ? 6 : 7}` : ""].filter(Boolean);
      return parts.length ? `xdotool ${at}${parts.join(" ")}` : null;
    }
    case "move": return `xdotool mousemove ${px(p.x)} ${py(p.y)}`;
    case "rightclick": return `xdotool mousemove ${px(p.x)} ${py(p.y)} click 3`;
    case "doubleclick": return `xdotool mousemove ${px(p.x)} ${py(p.y)} click --repeat 2 --delay 80 1`;
    case "drag": return `xdotool mousemove ${px(p.x)} ${py(p.y)} mousedown 1 mousemove --sync ${px(p.x2)} ${py(p.y2)} mouseup 1`;
    // Holding a finger on the screen holds the button down (Alex, 31/10): "move" while it's down drags, "up" lets go.
    case "down": return `xdotool mousemove ${px(p.x)} ${py(p.y)} mousedown 1`;
    case "up": return `xdotool mousemove ${px(p.x)} ${py(p.y)} mouseup 1`;
    // "Colar do telefone": what's on the phone's clipboard, typed where the cursor is.
    case "paste": { const t = String(p.text ?? "").slice(0, 4000); return t ? `xdotool type --delay 8 -- ${quote(t)}` : null; }
    default: return null;
  }
}

/** Reads the computer's clipboard for the phone (xclip installed on first use). */
export const COPY_COMMAND = "command -v xclip >/dev/null || sudo DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends xclip >/dev/null 2>&1; xclip -o -selection clipboard 2>/dev/null | head -c 20000";

/** One input at a time, in order (each is a command in the VM, slower than a finger): a pointer
 *  move waiting its turn is replaced by the newer one, so the trackpad follows without a backlog.
 *  `done` gets the command's output (the clipboard for "copy"). */
export function inputQueue(run: (cmd: string, timeout: number) => Promise<{ output: string } | null>, after: (move: boolean) => void) {
  type Input = { cmd: string; move: boolean; timeout: number; done?: (output: string) => void };
  const queue: Input[] = [];
  let running = false;
  async function drain() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const { cmd, move, timeout, done } = queue.shift()!;
        const r = await run(cmd, timeout);
        if (r && done) done(r.output);
        after(move);
      }
    } finally { running = false; }
  }
  return (cmd: string, move: boolean, timeout = 8_000, done?: (output: string) => void) => {
    const input = { cmd, move, timeout, done };
    if (move && queue.at(-1)?.move) queue[queue.length - 1] = input;
    else queue.push(input);
    void drain();
  };
}

export type Channel = { send: (event: string, payload: Record<string, unknown>) => Promise<unknown> };

/** How busy the computer is (like Cua Spaces' resources at a glance): processor %, memory and disk in bytes. */
export type ComputerStats = { cpu: number; mem_used: number; mem_total: number; disk_used: number; disk_total: number };
export const STATS_COMMAND = String.raw`a=$(awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8, $5+$6}' /proc/stat); sleep 0.5; b=$(awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8, $5+$6}' /proc/stat); echo "$a $b"; free -b | awk '/^Mem:/{print $2, $3}'; df -B1 / | awk 'NR==2{print $2, $3}'`;
/** Reads STATS_COMMAND's three lines; null when they don't make sense. */
export function parseStats(out: string): ComputerStats | null {
  const [cpu, mem, disk] = out.trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
  if (!cpu || cpu.length < 4 || !mem || mem.length < 2 || !disk || disk.length < 2 || [...cpu, ...mem, ...disk].some((n) => !Number.isFinite(n))) return null;
  const total = cpu[2] - cpu[0], idle = cpu[3] - cpu[1];
  return { cpu: total > 0 ? Math.round(Math.min(100, Math.max(0, 100 * (1 - idle / total)))) : 0, mem_total: mem[0], mem_used: mem[1], disk_total: disk[0], disk_used: disk[1] };
}

export function startScreenRelay(listen: (fn: (event: string, payload: Record<string, unknown>) => void) => Channel, fps = 1) {
  let watchingUntil = 0, busy = false;
  // Its use, read every 10 s while someone watches (the frames carry the last one).
  let stats: ComputerStats | null = null, statsAt = 0;
  // Which screen the phone is looking at: the Bot it opened ("bot_id" in watch), else screen 1.
  let screen = 1;
  const mark = () => takeoverFile(screen);
  // A Bot's screen (2+) that isn't running while the VM is (a VM restarted, a desktop that fell):
  // started again, at most every 30 s; when it won't start, the phone says so instead of "dormindo".
  let checked = { screen: 0, at: 0 }, broken = false;
  async function checkScreen(stale = false) {
    if (screen === 1 || (checked.screen === screen && Date.now() - checked.at < 30_000)) return;
    checked = { screen, at: Date.now() };
    if ((await vmState()) !== "running") { broken = false; return; }
    if (stale) forgetScreen(screen); // no picture from a screen botd thought was up: really start it
    broken = !(await ensureScreen(screen).catch(() => false));
  }
  const channel = listen((event, p) => {
    if (event === "watch") {
      watchingUntil = Date.now() + 15_000;
      touch(); // you looking keeps the computer awake (it fell asleep while the phone watched)
      // Only the Bot's own screen, never another Bot's: while it's off (the Bot resting) there's
      // nothing to show, and "asleep" says it's its own, to wake ("wake" below).
      const held = typeof p.bot_id === "string" ? heldScreen(p.bot_id) : 1;
      if (held === null || !isScreenOn(held)) { void channel.send("frame", { off: true, none: true, asleep: held !== null, control: false, at: Date.now() }); watchingUntil = 0; return; }
      screen = held;
      if (inControl(screen)) { const now = new Date(); try { utimesSync(mark(), now, now); } catch {} } // still there: keep the mark fresh
      if (togetherOf(screen)) { const now = new Date(); try { utimesSync(togetherFile(screen), now, now); } catch {} }
      void checkScreen().then(() => frame());
      return;
    }
    if (event === "wake" && typeof p.bot_id === "string") {
      // "Acordar" on the phone: the Bot's own screen on now (another Bot's idle one off if every place
      // is taken), as a click on its sleeping card on the Mac. "full": every screen on has a Bot working.
      const n = claimScreen(p.bot_id);
      if (n === null) { void channel.send("frame", { off: true, none: true, asleep: true, full: true, control: false, at: Date.now() }); return; }
      const bot = p.bot_id;
      void ensureVm({ byYou: true }).then((ok) => ok && ensureBrowser(n, undefined, bot)).catch(() => false);
      return;
    }
    if (event === "restart") {
      // From the phone: the computer froze. Whoever had control loses it; the Bot waits for the screen.
      rmSync(mark(), { force: true });
      void channel.send("frame", { off: true, control: false, at: Date.now() });
      void restartVm().then(() => frame());
      return;
    }
    if (event !== "input") return;
    if (p.type === "control") {
      // "Mexer junto": your input goes in and the Bot keeps working; "Assumir": the Bot waits.
      rmSync(mark(), { force: true }); rmSync(togetherFile(screen), { force: true });
      if (p.on) writeFileSync(p.together ? togetherFile(screen) : mark(), "iphone");
      void frame();
      return;
    }
    if (!inControl(screen) && !togetherOf(screen)) return; // the Bot is using it: watch only
    if (p.type === "copy") {
      // "Copiar para o telefone": the computer's clipboard goes back to the phone. In the queue, after
      // the ctrl+c the phone sends just before, so it reads what that copied and not the one before.
      enqueue(COPY_COMMAND, false, 30_000, (out) => void channel.send("clipboard", { text: out, at: Date.now() }).catch(() => {}));
      return;
    }
    const cmd = inputCommand(p);
    if (cmd) enqueue(cmd, p.type === "move");
  });

  const enqueue = inputQueue((cmd, timeout) => vmRaw(`export DISPLAY=:${screen}; ${cmd}`, timeout).catch(() => null),
    (move) => { if (!move) setTimeout(() => void frame(), 250); });

  async function frame() {
    if (busy) return;
    // Its screen switched off while you looked (it rested, or another Bot needed the place): asleep.
    if (screen > 1 && !isScreenOn(screen)) { void channel.send("frame", { off: true, none: true, asleep: true, control: false, at: Date.now() }); watchingUntil = 0; return; }
    busy = true;
    try {
      const r = await vmRaw(`export DISPLAY=:${screen}; import -window root -resize 960x -quality 55 jpeg:- | base64 -w0`, 8_000);
      const jpg = r.output.trim();
      if (Date.now() - statsAt > 10_000) {
        statsAt = Date.now();
        void vmRaw(STATS_COMMAND, 5_000).then((s) => { stats = parseStats(s.output) ?? stats; }).catch(() => {});
      }
      const good = r.exit_code === 0 && jpg.length > 100;
      if (good) broken = false;
      // No picture: asleep only when the computer really is; on, it's this screen that isn't
      // running (the phone said "dormindo" for a VM that was on): started again, else an error.
      const on = !good && (await vmState()) === "running";
      if (on && screen > 1) await checkScreen(true);
      await channel.send("frame", good
        ? { jpg, w: SCREEN_W, h: SCREEN_H, control: inControl(screen), together: togetherOf(screen), ...(stats ? { stats } : {}), at: Date.now() }
        : on
          ? { off: false, ...(broken || screen === 1 ? { error: "A tela não respondeu." } : {}), control: inControl(screen), together: togetherOf(screen), at: Date.now() }
          : { off: true, control: inControl(screen), together: togetherOf(screen), at: Date.now() });
    } catch { /* the next tick tries again */ } finally { busy = false; }
  }

  // The Bot's mascot on the phone (screen-pointer.ts): each action on the screen it's watching, at once,
  // between the frames. Not while you have the screen: there the pointer is yours.
  const unpoint = onScreenPointer((p) => {
    if (Date.now() >= watchingUntil || p.screen !== screen || inControl(screen)) return;
    void channel.send("pointer", { bot_id: p.bot_id, tool: p.tool, x: p.x, y: p.y, w: p.w, h: p.h, label: p.label, at: Date.now() }).catch(() => {});
  });

  const timer = setInterval(() => { if (Date.now() < watchingUntil) void frame(); }, 1000 / fps);
  timer.unref(); // never what keeps botd (or a test) running
  return () => { clearInterval(timer); unpoint(); };
}
