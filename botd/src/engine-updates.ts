// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Engines' updates: which installed agent CLI has a newer version, and updating it with its own
// command (claude update, codex update, opencode upgrade, grok update). The latest version comes
// from npm for the ones published there, and from Grok's own check; Antigravity has no check and
// Cursor updates itself, so they're left out. Looked up every 6 hours; the heartbeat carries the
// result to the app (computers.engines[].update), and the app's Atualizar comes back over the
// private channel (secret-relay.ts, "engine_update").

import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { cliPath, cleanEnv, detectEngines, type CliName } from "./engines.ts";
import { launchCommand } from "./platform.ts";

export type EngineUpdate = { current: string; latest: string };

/** Runs a CLI; `onOut` sees its output as it comes (an update's "42%"). */
type Run = (bin: string, args: string[], timeoutMs: number, onOut?: (chunk: string) => void) => Promise<{ ok: boolean; out: string }>;
type Fetch = (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

const CHECK_EVERY_MS = 6 * 3600_000;

/** How each CLI says its version, updates itself, and where its newest version is published. */
const HOW: Partial<Record<CliName, { update: string[]; npm?: (path: string) => string | null; own?: string[] }>> = {
  claude: { update: ["update"], npm: () => "@anthropic-ai/claude-code" },
  codex: { update: ["update"], npm: () => "@openai/codex" },
  // Two different OpenCodes get installed under the same name: the package tells which.
  opencode: { update: ["upgrade"], npm: (path) => /@opencode[/\\]cli/.test(path) ? "@opencode/cli" : /opencode-ai/.test(path) ? "opencode-ai" : null },
  grok: { update: ["update"], own: ["update", "--check", "--json"] },
};

const run: Run = (bin, args, timeoutMs, onOut) => new Promise((done) => {
  const l = launchCommand(bin, args);
  const child = spawn(l.bin, l.args, { env: cleanEnv(), windowsHide: true, windowsVerbatimArguments: !!l.verbatim, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  const take = (b: Buffer) => { const t = b.toString(); out = (out + t).slice(-64 * 1024); onOut?.(t); };
  child.stdout.on("data", take); child.stderr.on("data", take);
  const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
  child.on("error", () => { clearTimeout(timer); done({ ok: false, out }); });
  child.on("close", (code) => { clearTimeout(timer); done({ ok: code === 0, out }); });
});

/** The last percentage in a piece of a CLI's output ("Downloading ███ 42%", "42.5 %"), or null. */
export function percentIn(text: string): number | null {
  const all = [...text.matchAll(/(\d{1,3}(?:[.,]\d+)?)\s?%/g)].map((m) => Number(m[1].replace(",", "."))).filter((n) => n >= 0 && n <= 100);
  return all.length ? Math.floor(all[all.length - 1]) : null;
}

/** "codex-cli 0.160.1", "opencode v2.0.32", "2.1.304 (Claude Code)" → "0.160.1". */
export function versionOf(text: string): string | null {
  return text.match(/\d+\.\d+\.\d+/)?.[0] ?? null;
}

/** 1 when a is newer than b, -1 when older, 0 the same (numbers only; anything after them is ignored). */
export function compare(a: string, b: string): number {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0) ? 1 : -1;
  return 0;
}

export class EngineUpdates {
  private found = new Map<string, EngineUpdate>();
  private checkedAt = 0;
  private running = new Set<string>();

  private deps: { run?: Run; fetch?: Fetch; path?: (name: CliName) => string | null };
  constructor(deps: { run?: Run; fetch?: Fetch; path?: (name: CliName) => string | null } = {}) { this.deps = deps; }

  /** What the heartbeat reports, by engine id ("cli:claude"). */
  get(): Map<string, EngineUpdate> { return this.found; }

  /** Looks again when 6 hours have passed (or now, with force). Never throws: a failed look keeps what was known. */
  async check(force = false): Promise<void> {
    if (!force && Date.now() - this.checkedAt < CHECK_EVERY_MS) return;
    this.checkedAt = Date.now();
    const exec = this.deps.run ?? run, get = this.deps.fetch ?? ((u: string) => fetch(u, { signal: AbortSignal.timeout(10_000) }));
    const next = new Map<string, EngineUpdate>();
    for (const [name, how] of Object.entries(HOW) as Array<[CliName, NonNullable<(typeof HOW)[CliName]>]>) {
      const bin = (this.deps.path ?? cliPath)(name);
      if (!bin) continue;
      try {
        let current: string | null = null, latest: string | null = null;
        if (how.own) {
          const r = await exec(bin, how.own, 20_000);
          const j = JSON.parse(r.out.slice(r.out.indexOf("{"), r.out.lastIndexOf("}") + 1)) as { currentVersion?: string; latestVersion?: string };
          current = j.currentVersion ?? null; latest = j.latestVersion ?? null;
        } else if (how.npm) {
          let real = bin;
          try { real = realpathSync(bin); } catch { /* not a link */ }
          const pkg = how.npm(real);
          if (!pkg) continue;
          current = versionOf((await exec(bin, ["--version"], 10_000)).out);
          const res = await get(`https://registry.npmjs.org/${pkg}/latest`);
          latest = res.ok ? ((await res.json()) as { version?: string }).version ?? null : null;
        }
        if (current && latest && compare(latest, current) > 0) next.set(`cli:${name}`, { current, latest });
      } catch { const old = this.found.get(`cli:${name}`); if (old) next.set(`cli:${name}`, old); }
    }
    this.found = next;
  }

  /** Runs the CLI's own update. Resolves with what to tell the user when it fails. */
  /** `progress` gets the percentage the CLI prints while it updates, when it prints one (never backwards). */
  async update(engineId: string, progress?: (pct: number) => void): Promise<{ ok: true } | { ok: false; why: string }> {
    const name = engineId.replace(/^cli:/, "") as CliName;
    const how = HOW[name];
    const bin = how ? (this.deps.path ?? cliPath)(name) : null;
    if (!how || !bin) return { ok: false, why: "Esse motor não se atualiza por aqui." };
    if (this.running.has(engineId)) return { ok: false, why: "Já está atualizando." };
    this.running.add(engineId);
    try {
      let last = -1;
      const r = await (this.deps.run ?? run)(bin, how.update, 5 * 60_000, (chunk) => {
        const p = percentIn(chunk);
        if (p !== null && p > last) { last = p; progress?.(p); }
      });
      if (!r.ok) return { ok: false, why: (r.out.trim().split("\n").filter(Boolean).at(-1) ?? "O comando de atualizar falhou.").slice(0, 200) };
      this.found.delete(engineId);
      void detectEngines(true).catch(() => {});   // the new version shows in the list
      return { ok: true };
    } finally { this.running.delete(engineId); }
  }
}

export const engineUpdates = new EngineUpdates();
