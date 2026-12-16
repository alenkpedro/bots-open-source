// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// How much of each brain's plan is used (Alex 01/11, the Grok Bot video: "gastou 9% da cota semanal"): the
// 5-hour window and the week, as the engine itself reports them. Claude Code says it during a turn
// (rate_limit_event); Codex writes it into its session log (token_count → rate_limits), read after each turn.
// It rides the computer's heartbeat (EngineInfo.engines[].limits), so the apps show it with no new table.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";

/**
 * One window of a plan. "day", "month" and "period" (any other length) came with Grok, Cursor, Antigravity and OpenCode
 * (limits-providers.ts): Cursor meters a month, OpenCode a month beside its 5 hours and week. `label` tells apart two
 * windows of the same kind ("Gemini" and "Claude e GPT" in Antigravity, "Auto" and "API" in Cursor); the apps read
 * `kind` as plain text, so a kind they don't know yet still shows.
 */
export type LimitKind = "5h" | "week" | "week_opus" | "day" | "month" | "period";
export type LimitWindow = { kind: LimitKind; used: number | null; resets_at: string | null; label?: string };
export type Limits = { account?: string; windows: LimitWindow[]; status?: string; at: string };

const seen = new Map<string, Limits>();
const key = (engine: string, account?: string) => `${engine}~${account ?? ""}`;

/**
 * Kept on disk too (main.ts sets the file): botd restarting (a new version, the Mac waking) lost every reading, and
 * Claude's only came back with a Claude turn (Alex, 14/11: only Codex showed after an update).
 */
let file: string | null = null;
export function keepLimitsIn(path: string) {
  file = path;
  try {
    const saved = JSON.parse(readFileSync(path, "utf8")) as Record<string, Limits>;
    for (const [k, v] of Object.entries(saved)) if (!seen.has(k) && Array.isArray(v?.windows)) seen.set(k, v);
  } catch { /* none yet */ }
}
function save() {
  if (!file) return;
  try { writeFileSync(file, JSON.stringify(Object.fromEntries(seen)), { mode: 0o600 }); } catch { /* next time */ }
}

function merge(engine: string, account: string | undefined, w: LimitWindow, status?: string) {
  const k = key(engine, account);
  const was = seen.get(k);
  const windows = [...(was?.windows ?? []).filter((x) => x.kind !== w.kind), w].sort((a, b) => a.kind.localeCompare(b.kind));
  seen.set(k, { ...(account ? { account } : {}), windows, ...(status ?? was?.status ? { status: status ?? was?.status } : {}), at: new Date().toISOString() });
  save();
}

/**
 * Everything one engine's plan (and account) says now, in place of what it said before: the readers in
 * limits-providers.ts get every window in one answer, and two windows can share a kind (told apart by `label`).
 */
export function setLimits(engine: string, account: string | undefined, windows: LimitWindow[]) {
  if (!windows.length) return;
  const sorted = [...windows].sort((a, b) => a.kind.localeCompare(b.kind) || (a.label ?? "").localeCompare(b.label ?? ""));
  seen.set(key(engine, account), { ...(account ? { account } : {}), windows: sorted, at: new Date().toISOString() });
  save();
}

/** A unix time (seconds or ms) or a date string, as ISO; null when it isn't one. */
export function iso(t: unknown): string | null {
  if (typeof t === "number" && t > 0) return new Date(t < 1e12 ? t * 1000 : t).toISOString();
  if (typeof t === "string" && !Number.isNaN(Date.parse(t))) return new Date(t).toISOString();
  return null;
}
const percent = (u: unknown) => (typeof u === "number" && Number.isFinite(u) ? Math.round((u <= 1 ? u * 100 : u) * 10) / 10 : null);

/** Claude Code's rate_limit_event (its rate_limit_info). */
const CLAUDE_KINDS: Record<string, LimitKind> = { five_hour: "5h", seven_day: "week", seven_day_opus: "week_opus" };
export function noteClaudeLimit(info: unknown, account?: string) {
  const i = (info ?? {}) as { status?: unknown; resetsAt?: unknown; rateLimitType?: unknown; utilization?: unknown; unifiedWindows?: unknown };
  const status = typeof i.status === "string" ? i.status : undefined;
  const kind = typeof i.rateLimitType === "string" ? CLAUDE_KINDS[i.rateLimitType] : undefined;
  if (kind) merge("cli:claude", account, { kind, used: percent(i.utilization), resets_at: iso(i.resetsAt) }, status);
  // The event names only the window nearest its limit; every window's reading is in `unifiedWindows`
  // (Alex, 16/11: only the week showed, never the 5 hours).
  const all = i.unifiedWindows && typeof i.unifiedWindows === "object" ? (i.unifiedWindows as Record<string, { utilization?: unknown; resetsAt?: unknown } | null>) : {};
  for (const [name, w] of Object.entries(all)) {
    const k = CLAUDE_KINDS[name];
    if (!k || k === kind || !w || percent(w.utilization) === null) continue;
    merge("cli:claude", account, { kind: k, used: percent(w.utilization), resets_at: iso(w.resetsAt) }, status);
  }
}

/** Codex's rate_limits ({ primary, secondary }: used_percent, window_minutes, resets_at). */
export function noteCodexLimits(rl: unknown, account?: string) {
  const r = (rl ?? {}) as Record<string, { used_percent?: unknown; window_minutes?: unknown; resets_at?: unknown } | null | undefined>;
  for (const w of [r.primary, r.secondary]) {
    if (!w || typeof w.window_minutes !== "number") continue;
    const kind = w.window_minutes <= 360 ? "5h" : "week";
    merge("cli:codex", account, { kind, used: percent(w.used_percent), resets_at: iso(w.resets_at) });
  }
}

/** The newest rate_limits in a Codex home's session logs (today's and yesterday's folders). */
export function readCodexLimits(codexHome: string): unknown | null {
  const root = join(codexHome, "sessions");
  if (!existsSync(root)) return null;
  const days: string[] = [];
  for (let d = 0; d < 2; d++) {
    const t = new Date(Date.now() - d * 86_400_000);
    days.push(join(root, String(t.getFullYear()), String(t.getMonth() + 1).padStart(2, "0"), String(t.getDate()).padStart(2, "0")));
  }
  const files = days.filter(existsSync).flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith(".jsonl")).map((f) => join(dir, f)))
    .map((f) => ({ f, at: statSync(f).mtimeMs })).sort((a, b) => b.at - a.at).slice(0, 3);
  for (const { f } of files) {
    const lines = readFileSync(f, "utf8").trimEnd().split("\n");
    for (let i = lines.length - 1; i >= 0 && i >= lines.length - 400; i--) {
      if (!lines[i].includes('"rate_limits":{')) continue;
      try { const rl = JSON.parse(lines[i])?.payload?.rate_limits; if (rl) return rl; } catch { /* a half-written line */ }
    }
  }
  return null;
}

/** From here on, unattended work waits for the plan (Alex, 14/11: the 5-hour limit ran out on routines). */
export const PAUSE_AT = 95;
const FIVE_HOURS = 5 * 3600_000;

/**
 * The window of this engine's plan (and account) that holds unattended work back: one used PAUSE_AT % or more that
 * hasn't reset yet. A reading with no reset time counts for five hours. Null: go ahead (also when nothing is known).
 */
export function nearLimit(engine: string, account?: string | null, now = Date.now()): LimitWindow | null {
  const l = seen.get(key(engine, account ?? undefined));
  if (!l) return null;
  const open = (w: LimitWindow) => w.resets_at ? Date.parse(w.resets_at) > now : now - Date.parse(l.at) < FIVE_HOURS;
  return l.windows.filter((w) => open(w) && (w.used ?? 0) >= PAUSE_AT).sort((a, b) => (b.used ?? 0) - (a.used ?? 0))[0] ?? null;
}

/** What one engine reports, by account: for the heartbeat. A window that has started over since is left out (its
 *  number was the old one); one with no reset time, after five hours. */
export function limitsOf(engine: string, now = Date.now()): Limits[] {
  return [...seen.entries()].filter(([k]) => k.startsWith(`${engine}~`)).map(([, v]) => {
    const open = (w: LimitWindow) => w.resets_at ? Date.parse(w.resets_at) > now : now - Date.parse(v.at) < FIVE_HOURS;
    return { ...v, windows: v.windows.filter(open) };
  }).filter((l) => l.windows.length > 0);
}

/**
 * Codex's use read from its own session logs, without waiting for a Bot's turn: the plans showed Claude alone until a
 * Codex Bot worked (Alex, 14/11: "só aparece o claude code"). The newest log of each home (this computer's own and each
 * Codex account's), at most once in `everyMs`. A log written by you in Codex itself counts too: it's the same plan.
 */
let codexReadAt = 0;
export function refreshCodexLimits(homes: Array<{ home: string; account?: string }>, now = Date.now(), everyMs = 5 * 60_000,
                                   ask?: (home: string) => Promise<unknown | null>) {
  if (now - codexReadAt < everyMs) return;
  codexReadAt = now;
  for (const h of homes) {
    let rl: unknown | null = null;
    try { rl = readCodexLimits(h.home); } catch { /* no log */ }
    if (rl) { noteCodexLimits(rl, h.account); continue; }
    // Its logs say nothing (no Codex turn here yet): Codex itself, in the background.
    if (ask) void ask(h.home).then((r) => { if (r) noteCodexLimits(r, h.account); }).catch(() => {});
  }
}

/** Codex's app-server answer (camelCase: usedPercent, windowDurationMins, resetsAt) in the shape noteCodexLimits reads. */
export function fromAppServer(rl: unknown): unknown {
  const r = (rl ?? {}) as Record<string, { usedPercent?: unknown; windowDurationMins?: unknown; resetsAt?: unknown } | null | undefined>;
  const one = (w: (typeof r)[string]) => w ? { used_percent: w.usedPercent, window_minutes: w.windowDurationMins, resets_at: w.resetsAt } : null;
  return { primary: one(r.primary), secondary: one(r.secondary) };
}

/**
 * Asks Codex itself how much of its plan is used: a short-lived `codex app-server` (initialize, then
 * account/rateLimits/read), closed at once; no turn, no tokens. For a Codex no Bot has worked with yet, whose logs say
 * nothing (Alex, 14/11). Null when it can't tell in time.
 */
export function probeCodexLimits(bin: string, env: NodeJS.ProcessEnv, spawnFn: typeof spawn = spawn, timeoutMs = 15_000): Promise<unknown | null> {
  return new Promise((done) => {
    let child: ReturnType<typeof spawn>;
    try { child = spawnFn(bin, ["app-server"], { env, stdio: ["pipe", "pipe", "ignore"] }); } catch { return done(null); }
    let buf = "", over = false;
    const finish = (v: unknown | null) => { if (over) return; over = true; clearTimeout(timer); try { child.kill(); } catch { /* gone */ } done(v); };
    const timer = setTimeout(() => finish(null), timeoutMs);
    const send = (m: object) => { try { child.stdin?.write(JSON.stringify(m) + "\n"); } catch { finish(null); } };
    child.on("error", () => finish(null));
    child.on("exit", () => finish(null));
    child.stdout?.on("data", (d: Buffer) => {
      buf += d.toString();
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line) continue;
        let m: { id?: number; result?: { rateLimits?: unknown } };
        try { m = JSON.parse(line); } catch { continue; }
        if (m.id === 1) { send({ method: "initialized" }); send({ id: 2, method: "account/rateLimits/read", params: {} }); }
        else if (m.id === 2) finish(m.result?.rateLimits ? fromAppServer(m.result.rateLimits) : null);
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "botd", version: "1" } } });
  });
}

/** Tests. */
export function resetLimits() { seen.clear(); codexReadAt = 0; file = null; }
