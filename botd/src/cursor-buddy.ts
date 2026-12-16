// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Bot no cursor": when a Bot uses this Mac's apps (Apps do Mac, the cua-driver MCP), botd writes
// where each action lands, so the Mac app can fly the Bot's mascot there with a short label
// ("Clicando em Enviar"). One JSON line per action in agent-activity.jsonl (folder 0700, file 0600):
// {time, bot_id, tool, x, y, label, approx?}. x/y are WindowServer points (top-left of the main display).
// Never the typed text or a field's value: only the tool, a point and a few words.
// Adapted from Better Clicky's ActionLocator (ComputerUseGateway.py), which sits between the CLI and
// the driver; here botd sees the call at approval time and the results in the CLI's stream.
// Off with BOTD_CURSOR_BUDDY=0. Nothing here may slow a tool call: callers fire and forget.

import { appendFile, mkdir, readFile, rename, stat, writeFile, chmod } from "node:fs/promises";
import { execFile } from "node:child_process";
import { dirname } from "node:path";
import { dataPath, OS } from "./platform.ts";

export type Point = { x: number; y: number };
type Bounds = { x: number; y: number; width: number; height: number };
type Win = Bounds & { windowId: number; pid?: number; app?: string; z?: number; onScreen?: boolean; at: number };
type Row = { role: string; name: string };
/** One line of agent-activity.jsonl. */
export type Activity = { time: number; bot_id: string; tool: string; x: number; y: number; label: string; approx?: boolean };
/** Asks the driver for windows (read-only list_windows): never a get_window_state, which would stale the Bot's tokens. */
export type FetchWindows = (filter: { pid?: number; app?: string }) => Promise<unknown>;

export const activityFile = () => dataPath("agent-activity.jsonl");
export const cursorBuddyOn = () => process.env.BOTD_CURSOR_BUDDY !== "0";
/** Only the Mac app draws the overlay. */
export const cursorBuddyHere = () => OS === "mac" && cursorBuddyOn();
/** Past this the file keeps only its newest lines (the app reads from its own offset anyway). */
const MAX_BYTES = 200 * 1024;
const KEEP_BYTES = 40 * 1024;
/** Windows move: bounds older than this are asked again before placing a point. */
const FRESH_MS = 2000;

const LOCATED = new Set(["click", "double_click", "right_click", "type_text", "press_key", "hotkey", "scroll", "set_value",
  "drag", "launch_app", "invoke_menu", "browser_click", "browser_type", "run_steps"]);

const num = (v: unknown): number | undefined => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isFinite(n) ? n : undefined; };
const bounds = (v: any): Bounds | null => {
  const x = num(v?.x), y = num(v?.y), width = num(v?.width ?? v?.w), height = num(v?.height ?? v?.h);
  return x === undefined || y === undefined || width === undefined || height === undefined ? null : { x, y, width, height };
};
const center = (b: Bounds): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

// ── labels ───────────────────────────────────────────────────────────────────

/** An element's name, short: a long one ("Grupo com Alex, Tati, …") keeps its first part. */
export function shortName(name: string): string {
  let s = name.replace(/\s+/g, " ").trim();
  if (s.length > 28 && s.includes(", ")) s = s.split(", ")[0];
  return s.length > 28 ? s.slice(0, 27).trimEnd() + "…" : s;
}

/** The article for an app's name: "o Numbers", "a Agenda", "as Notas". */
function article(app: string): "o" | "a" | "os" | "as" {
  const a = app.toLowerCase();
  if (/(notas|mensagens|fotos|preferências)$/.test(a)) return a.endsWith("os") ? "os" : "as";
  if (/^(agenda|calculadora|música|app store|câmera|loja)/.test(a)) return "a";
  return "o";
}
const theApp = (app: string) => `${article(app)} ${app}`;
const inApp = (app: string) => `${{ o: "no", a: "na", os: "nos", as: "nas" }[article(app)]} ${app}`;

const KEYS: Record<string, string> = { return: "Enter", enter: "Enter", tab: "Tab", escape: "Esc", esc: "Esc", space: "Espaço", delete: "Apagar", backspace: "Apagar",
  up: "↑", down: "↓", left: "←", right: "→", uparrow: "↑", downarrow: "↓", leftarrow: "←", rightarrow: "→", pageup: "Page Up", pagedown: "Page Down" };
const HOTKEYS: Record<string, string> = { c: "Copiando", v: "Colando", x: "Recortando", s: "Salvando", z: "Desfazendo", a: "Selecionando tudo", f: "Buscando", n: "Abrindo um novo", t: "Abrindo uma aba", w: "Fechando", q: "Fechando o app" };

/** A few Portuguese words for what the Bot is doing. Never what it types or the value it sets. */
export function actionLabel(tool: string, input: Record<string, unknown>, element?: string, app?: string): string {
  const name = element ? shortName(element) : "";
  switch (tool) {
    case "click": return name ? `Clicando em ${name}` : app ? `Clicando ${inApp(app)}` : "Clicando";
    case "double_click": return name ? `Clicando duas vezes em ${name}` : "Clicando duas vezes";
    case "right_click": return name ? `Abrindo o menu de ${name}` : "Abrindo um menu";
    case "type_text": return name ? `Digitando em ${name}` : app ? `Digitando ${inApp(app)}` : "Digitando";
    case "set_value": return name ? `Preenchendo ${name}` : "Preenchendo um campo";
    case "press_key": { const k = KEYS[String(input.key ?? "").toLowerCase().replace(/[\s_-]/g, "")]; return k ? `Apertando ${k}` : "Apertando uma tecla"; }
    case "hotkey": {
      const keys = Array.isArray(input.keys) ? input.keys.map((k) => String(k).toLowerCase()) : [];
      const cmd = keys.some((k) => ["cmd", "command", "meta", "⌘"].includes(k));
      return (cmd && keys.length === 2 && HOTKEYS[keys.find((k) => !["cmd", "command", "meta", "⌘"].includes(k)) ?? ""]) || "Usando um atalho";
    }
    case "scroll": return app ? `Rolando ${inApp(app)}` : "Rolando";
    case "drag": return name ? `Arrastando ${name}` : "Arrastando";
    case "launch_app": { const a = launchName(input); return a ? `Abrindo ${theApp(a)}` : "Abrindo um app"; }
    case "invoke_menu": { const path = Array.isArray(input.path) ? input.path : Array.isArray(input.menu_path) ? input.menu_path : []; const last = path.length ? shortName(String(path.at(-1))) : ""; return last ? `Escolhendo ${last} no menu` : "Usando o menu"; }
    case "browser_click": return "Clicando na página";
    case "browser_type": return "Digitando na página";
    default: return "Usando o Mac";
  }
}

/** The app launch_app names: its name, or the last part of the bundle id ("com.apple.Numbers" → Numbers). */
function launchName(input: Record<string, unknown>): string {
  if (typeof input.name === "string" && input.name.trim()) return shortName(input.name);
  const id = typeof input.bundle_id === "string" ? input.bundle_id.split(".").at(-1) ?? "" : "";
  return id ? shortName(id.charAt(0).toUpperCase() + id.slice(1)) : "";
}

// ── where an action lands ──────────────────────────────────────────────────────

/** Turns tool calls into screen points, from what earlier results said about windows and elements.
 *  One per CLI turn (its snapshot ids are the driver process's own); windows are shared by all. */
export class ActionLocator {
  /** Windows seen in results or asked of the driver: the same for every Bot (they're the Mac's). */
  static windows = new Map<number, Win>();
  private ppp = new Map<number, number>();          // window_id → screenshot pixels per point
  private snapshots = new Map<string, { pid?: number; windowId?: number; rows: Map<number, Row> }>();
  private centers = new Map<string, Point>();        // element_token → center (when frames came back)
  private last: Point | null = null;
  private lastWindow: number | undefined;
  desktopScale = 2;

  /** Reads a driver result (the text the CLI got) for window bounds, screenshot scale and element rows. */
  remember(tool: string, input: Record<string, unknown>, text: string) {
    const json = parseJson(text);
    if (json) this.rememberJson(tool, input, json);
    if (tool === "get_window_state" || tool === "run_steps") this.rememberMarkdown(input, json?.tree_markdown ? String(json.tree_markdown) : text, json);
    if (tool === "get_desktop_state") { const s = num(json?.screenshot_scale); if (s && s > 0) this.desktopScale = s; }
  }

  private rememberJson(tool: string, input: Record<string, unknown>, c: any) {
    for (const w of Array.isArray(c.windows) ? c.windows : []) noteWindow(w);
    if (tool !== "get_window_state") return;
    const windowId = num(c.window_id ?? input.window_id);
    if (windowId === undefined) return;
    const b = bounds(c.window_bounds);
    if (b) ActionLocator.windows.set(windowId, { ...ActionLocator.windows.get(windowId), ...b, windowId, pid: num(c.pid ?? input.pid), app: c.app_name ?? ActionLocator.windows.get(windowId)?.app, at: Date.now() });
    const known = ActionLocator.windows.get(windowId);
    const w = num(c.screenshot_width);
    if (w && known?.width) this.ppp.set(windowId, w / known.width);
    else { const s = num(c.screenshot_scale); if (s && s > 0) this.ppp.set(windowId, s); }
    for (const e of Array.isArray(c.elements) ? c.elements : []) {
      const f = bounds(e?.frame);
      if (f && typeof e.element_token === "string") this.centers.set(e.element_token, this.frameCenter(windowId, f));
    }
  }

  /** The text form: "window_id=89341 pid=68312 size=200x117 … snapshot_id=s00000002", then "- [N] AXButton "Enviar" …" rows. */
  private rememberMarkdown(input: Record<string, unknown>, text: string, json: any) {
    const head = /window_id=(\d+)\s+pid=(\d+)(?:\s+size=(\d+)x(\d+))?[^\n]*?snapshot_id=(s[0-9a-f]+)/.exec(text);
    const snap = head?.[5] ?? (typeof json?.snapshot_id === "string" ? json.snapshot_id : undefined);
    if (!snap) return;
    const windowId = num(head?.[1] ?? json?.window_id ?? input.window_id), pid = num(head?.[2] ?? json?.pid ?? input.pid);
    if (head?.[3] && windowId !== undefined) {
      const known = ActionLocator.windows.get(windowId);
      if (known?.width) this.ppp.set(windowId, Number(head[3]) / known.width);
      else this.pendingWidth.set(windowId, Number(head[3]));
    }
    const rows = new Map<number, Row>();
    for (const line of text.split("\n")) {
      const m = /^\s*- \[(\d+)\] (\S+)(?: "((?:[^"\\]|\\.)*)")?(?: \(([^)\n]*)\))?/.exec(line);
      // The quoted title, else the description: never what comes after "=" (a field's value).
      if (m) rows.set(Number(m[1]), { role: m[2], name: (m[3] ?? m[4] ?? "").trim() });
    }
    this.snapshots.set(snap, { pid, windowId, rows });
    if (this.snapshots.size > 30) this.snapshots.delete(this.snapshots.keys().next().value!);
  }
  /** A screenshot width seen before the window's bounds: becomes a scale once they arrive. */
  private pendingWidth = new Map<number, number>();

  /** The windows this call needs and doesn't know freshly (to ask the driver before placing it). */
  wants(tool: string, input: Record<string, unknown>): { pid?: number; app?: string } | null {
    const t = target(input);
    const snap = t.token ? this.snapshots.get(t.token.split(":")[0]) : undefined;
    const windowId = t.windowId ?? snap?.windowId, pid = t.pid ?? snap?.pid;
    if (tool === "launch_app") return null;
    if (windowId !== undefined) { const w = ActionLocator.windows.get(windowId); if (w && Date.now() - w.at < FRESH_MS) return null; }
    if (pid !== undefined) return { pid };
    if (t.app) return { app: t.app };
    return null;
  }

  /** Where this call lands, its label and whether the point is only the window (no element frame). */
  locate(tool: string, input: Record<string, unknown>): { point: Point; label: string; approx: boolean } | null {
    if (!LOCATED.has(tool) || tool === "run_steps") return null;
    const t = target(input);
    const snap = t.token ? this.snapshots.get(t.token.split(":")[0]) : undefined;
    const row = t.token && snap ? snap.rows.get(Number(t.token.split(":")[1])) : undefined;
    const windowId = t.windowId ?? snap?.windowId ?? this.windowOf(t.pid ?? snap?.pid, t.app);
    const win = windowId !== undefined ? ActionLocator.windows.get(windowId) : undefined;
    if (windowId !== undefined && !this.ppp.has(windowId) && win?.width && this.pendingWidth.has(windowId)) this.ppp.set(windowId, this.pendingWidth.get(windowId)! / win.width);
    const app = win?.app ?? t.app;
    const label = actionLabel(tool, input, row?.name || (typeof input.name === "string" && tool !== "launch_app" ? input.name : undefined), app);
    let point: Point | null = null, approx = false;
    const x = num(input.x ?? input.from_x), y = num(input.y ?? input.from_y);
    if (t.token && this.centers.has(t.token)) point = this.centers.get(t.token)!;
    else if (x !== undefined && y !== undefined && input.scope === "desktop") point = { x: x / this.desktopScale, y: y / this.desktopScale };
    else if (x !== undefined && y !== undefined && windowId !== undefined) point = this.inWindow(windowId, { x, y });
    else if (["type_text", "press_key", "hotkey", "browser_type", "browser_click"].includes(tool) && this.last && (windowId === undefined || windowId === this.lastWindow)) point = this.last;
    if (!point && win) { point = center(win); approx = true; }   // an element we have no frame for: the window it's in
    if (!point) return null;
    if (!approx) { this.last = point; this.lastWindow = windowId; }
    return { point: { x: Math.round(point.x * 10) / 10, y: Math.round(point.y * 10) / 10 }, label, approx };
  }

  /** run_steps: each step as its own call, with the batch's window as the default. */
  steps(input: Record<string, unknown>): { tool: string; input: Record<string, unknown> }[] {
    const base: Record<string, unknown> = {};
    for (const k of ["pid", "window_id", "app", "window"]) if (input[k] !== undefined) base[k] = input[k];
    const out: { tool: string; input: Record<string, unknown> }[] = [];
    for (const s of Array.isArray(input.steps) ? input.steps : []) {
      if (!s || typeof s !== "object") continue;
      const o = s as Record<string, unknown>;
      const tool = typeof o.tool === "string" ? o.tool : Object.keys(o).find((k) => LOCATED.has(k));
      const args = (typeof o.tool === "string" ? o.args : tool ? o[tool] : undefined) as Record<string, unknown> | undefined;
      if (tool && LOCATED.has(tool) && tool !== "run_steps") out.push({ tool, input: { ...base, ...(args ?? {}) } });
    }
    return out;
  }

  private windowOf(pid?: number, app?: string): number | undefined {
    let best: Win | undefined;
    for (const w of ActionLocator.windows.values()) {
      if (pid !== undefined ? w.pid !== pid : !(app && w.app?.toLowerCase().includes(app.toLowerCase()))) continue;
      if (w.onScreen === false || w.width < 50 || w.height < 50) continue;
      if (!best || (w.z ?? 0) > (best.z ?? 0)) best = w;
    }
    return best?.windowId;
  }

  /** Window-local screenshot pixels → screen points. */
  private inWindow(windowId: number, p: Point): Point | null {
    const w = ActionLocator.windows.get(windowId);
    if (!w) return null;
    const s = this.ppp.get(windowId) ?? 1;
    return { x: w.x + p.x / s, y: w.y + p.y / s };
  }

  /** AX frames are screen points; one outside its window is read as window pixels instead. */
  private frameCenter(windowId: number, f: Bounds): Point {
    const c = center(f), w = ActionLocator.windows.get(windowId);
    const inside = !w || (c.x >= w.x - 4 && c.x <= w.x + w.width + 4 && c.y >= w.y - 4 && c.y <= w.y + w.height + 4);
    return inside ? c : this.inWindow(windowId, c) ?? c;
  }
}

function target(input: Record<string, unknown>) {
  const t = (input.target && typeof input.target === "object" ? input.target : {}) as Record<string, unknown>;
  const token = typeof input.element_token === "string" && /^s[0-9a-f]+:\d+$/.test(input.element_token) ? input.element_token : undefined;
  return { token, windowId: num(input.window_id ?? t.window_id), pid: num(input.pid ?? t.pid), app: typeof input.app === "string" ? input.app : undefined };
}

function noteWindow(w: any) {
  const id = num(w?.window_id), b = bounds(w?.bounds);
  if (id === undefined || !b) return;
  ActionLocator.windows.set(id, { ...b, windowId: id, pid: num(w.pid), app: typeof w.app_name === "string" ? w.app_name : undefined,
    z: num(w.z_index), onScreen: typeof w.is_on_screen === "boolean" ? w.is_on_screen : undefined, at: Date.now() });
  if (ActionLocator.windows.size > 300) ActionLocator.windows.delete(ActionLocator.windows.keys().next().value!);
}

function parseJson(text: string): any {
  const s = text.trim();
  if (!s.startsWith("{")) return null;
  try { return JSON.parse(s); } catch { return null; }
}

/** The text of a tool_result block's content (a string, or text blocks next to an image). */
export function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((c: any) => c?.type === "text" && typeof c.text === "string").map((c: any) => c.text).join("\n");
}

// ── the file ─────────────────────────────────────────────────────────────────

/** Appends one line (folder 0700, file 0600); past ~200 KB keeps only the newest lines. */
export async function writeActivity(a: Activity, file = activityFile()) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await appendFile(file, JSON.stringify(a) + "\n", { mode: 0o600 });
  const size = (await stat(file)).size;
  if (size > MAX_BYTES) {
    const text = await readFile(file, "utf8");
    const tail = text.slice(-KEEP_BYTES);
    const tmp = `${file}.tmp`;
    await writeFile(tmp, tail.slice(tail.indexOf("\n") + 1), { mode: 0o600 });
    await rename(tmp, file);
  }
  await chmod(file, 0o600).catch(() => {});
}

/** The driver's own list_windows, through its running daemon (read-only, like `cua-driver call`). */
export function driverWindows(command: string): FetchWindows {
  return (filter) => new Promise((resolve) => {
    execFile(command, ["call", "list_windows", JSON.stringify(filter)], { timeout: 3000, maxBuffer: 2 * 1024 * 1024 }, (err, out) => {
      resolve(err ? null : parseJson(String(out)));
    });
  });
}

// ── per CLI turn ─────────────────────────────────────────────────────────────

const locators = new Map<string, ActionLocator>();
/** The locator of one CLI turn (keyed by its bridge token, which the stream and the approvals share). */
export function locatorFor(turnKey: string): ActionLocator {
  let l = locators.get(turnKey);
  if (!l) {
    l = new ActionLocator();
    locators.set(turnKey, l);
    if (locators.size > 12) locators.delete(locators.keys().next().value!);
  }
  return l;
}

/** A result the CLI got from the Apps do Mac server: remembered for placing the next actions. */
export function noteMacResult(turnKey: string, tool: string, input: Record<string, unknown>, content: unknown) {
  if (!cursorBuddyOn()) return;
  try { locatorFor(turnKey).remember(tool, input ?? {}, resultText(content)); } catch { /* never in the Bot's way */ }
}

type Deps = { fetchWindows: FetchWindows; write?: (a: Activity) => Promise<void>; now?: () => number; wait?: (ms: number) => Promise<void> };

/** An action the Bot is about to take on this Mac (approved): one line per step, a moment apart for run_steps. */
export async function noteMacAction(turnKey: string, botId: string, tool: string, input: Record<string, unknown>, deps: Deps) {
  if (!cursorBuddyOn() || !LOCATED.has(tool)) return;
  const loc = locatorFor(turnKey);
  const write = deps.write ?? ((a: Activity) => writeActivity(a));
  const now = deps.now ?? (() => Date.now() / 1000);
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const calls = tool === "run_steps" ? loc.steps(input) : [{ tool, input }];
  for (const [i, c] of calls.entries()) {
    if (i) await wait(Math.min(Math.max(num(input.delay_ms) ?? 0, 0), 2000) + 450);
    const want = loc.wants(c.tool, c.input);
    if (want) { const got: any = await deps.fetchWindows(want).catch(() => null); for (const w of Array.isArray(got?.windows) ? got.windows : []) noteWindow(w); }
    if (c.tool === "launch_app") {
      // Its window isn't there yet: a moment later, the app's front window.
      await wait(1200);
      const name = launchName(c.input);
      const got: any = name ? await deps.fetchWindows({ app: name }).catch(() => null) : null;
      for (const w of Array.isArray(got?.windows) ? got.windows : []) noteWindow(w);
      const placed = loc.locate("launch_app", { ...c.input, app: name });
      if (placed) await write({ time: now(), bot_id: botId, tool: c.tool, x: placed.point.x, y: placed.point.y, label: placed.label, approx: true });
      continue;
    }
    const placed = loc.locate(c.tool, c.input);
    if (placed) await write({ time: now(), bot_id: botId, tool: c.tool, x: placed.point.x, y: placed.point.y, label: placed.label, ...(placed.approx ? { approx: true } : {}) });
  }
}
