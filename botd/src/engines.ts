// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Engines: what thinks for a Bot. Agent CLIs installed on this Mac (Claude Code, Codex, OpenCode,
// Antigravity, Grok), local model servers (LM Studio, Ollama, oMLX), and, optionally, cloud APIs by key
// (models.ts). An engine id is "cli:claude", "cli:codex", "local:lmstudio/<model>",
// "local:ollama/<model>", or "xai/grok-4.7"-style for APIs. "auto" picks the first ready one, in ORDER.
// Engines that are installed but not usable yet (Codex without a login, LM Studio with no model
// loaded) are listed too, with ready: false and what to do, so the app can say how to set them up.

import { ROTATE, ROTATE_LABEL, rotated } from "./rotation.ts";
import { accountOf, listAccounts } from "./accounts.ts";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { baseEnv, binPath, dataPath, findProgram, launchCommand, shell, HOST, IS_WINDOWS } from "./platform.ts";
import type { LanguageModel } from "ai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { resolveModelId as resolveApiModel, availableProviders, openRouterModels, PROVIDERS } from "./models.ts";
import { vmAvailable } from "./vm.ts";

export type EngineKind = "cli" | "local" | "api";
export type Engine = { id: string; kind: EngineKind; label: string; detail?: string; ready?: boolean; setup?: string;
  /** The models a Bot can pick with this engine (Opus or Sonnet, Gemini Flash High or Low…); none: the engine's own default. */
  models?: Array<{ id: string; label: string; efforts?: string[] }>;
  /** Your other accounts for this engine (accounts.ts), for a Bot to pick. */
  accounts?: Array<{ id: string; label: string; ready: boolean }> };

/**
 * A Bot's brain choice: "cli:claude#opus" is Claude Code with Opus. No "#": the engine's default
 * model. "~id" at the end: one of your other accounts for that engine (accounts.ts).
 */
export function splitChoice(raw: string | null | undefined): { engine: string | null; model: string | null; account: string | null } {
  const { choice, account } = accountOf(raw?.split("|")[0]);
  if (!choice) return { engine: null, model: null, account };
  const at = choice.indexOf("#");
  return at < 0 ? { engine: choice, model: null, account } : { engine: choice.slice(0, at), model: choice.slice(at + 1) || null, account };
}

/** A Bot's reserve brain, after "|" in its choice ("cli:claude#opus|cli:antigravity#gemini-3.8-flash-high"): used when the main one hits its usage limit. */
export function fallbackOf(raw: string | null | undefined): string | null {
  const at = raw?.indexOf("|") ?? -1;
  return raw && at >= 0 ? raw.slice(at + 1).trim() || null : null;
}
/** The engine said the account's usage limit or quota ran out (not a bug in the task). */
/** The connection to the engine's servers dropped (the Mac's internet, a VPN, the provider hanging up): worth one more try. */
export const isNetworkError = (e: unknown) =>
  /write tcp|read tcp|dial tcp|broken pipe|connection reset|econnreset|socket hang up|request failed: post|unexpected eof|tls handshake|network is unreachable|no route to host|eai_again|enotfound|fetch failed|operation timed out|etimedout|\b503\b|\bunavailable\b|overloaded/i
    .test(String((e as Error)?.message ?? e));

export const isLimitError = (e: unknown) =>
  /usage limit|rate limit|quota|\b429\b|too many requests|limit reached|resource_exhausted|credit balance|out of credits/i.test(String((e as Error)?.message ?? e));

// Claude Code's effort levels (--effort): a Bot's choice is "opus" or "opus:max" (claudeModelArgs), like Codex.
// Haiku is the quick one: no levels (Alex, 30/10: Opus Max vs. Sol Ultra para os Bots de edição).
const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const CLAUDE_MODELS = [{ id: "opus", label: "Opus", efforts: CLAUDE_EFFORTS }, { id: "sonnet", label: "Sonnet", efforts: CLAUDE_EFFORTS }, { id: "haiku", label: "Haiku" }];
let agyModels: { at: number; list: Array<{ id: string; label: string }> } | null = null;
/** Antigravity's models, from `agy models` ("id<TAB>Label" per line), kept an hour. */
function antigravityModels(path: string): Promise<Array<{ id: string; label: string }>> {
  if (agyModels && Date.now() - agyModels.at < 3_600_000) return Promise.resolve(agyModels.list);
  return new Promise((done) => {
    const l = launchCommand(path, ["models"]);
    execFile(l.bin, l.args, { windowsVerbatimArguments: !!l.verbatim, timeout: 15_000, env: cleanEnv(), windowsHide: true }, (err, out) => {
      const list = err ? [] : String(out).split("\n").map((line) => line.split("\t")).filter((p) => p.length >= 2 && /^[\w.-]+$/.test(p[0].trim()))
        .map(([id, label]) => ({ id: id.trim(), label: label.trim() }));
      if (list.length) agyModels = { at: Date.now(), list };
      done(list);
    });
  });
}

let codexModelList: { at: number; list: Array<{ id: string; label: string; efforts?: string[] }> } | null = null;
/**
 * Codex's models, from its own catalog (`codex debug models`, the ones it lists), each with its reasoning
 * levels, kept an hour (Pessoa4, 24/10: "não tem como selecionar o modelo em si? GPT 6 Luna, Sol, Astra?").
 * A Bot's choice is "<model>" or "<model>:<level>" (codexArgs).
 */
export function codexModels(path: string): Promise<Array<{ id: string; label: string; efforts?: string[] }>> {
  if (codexModelList && Date.now() - codexModelList.at < 3_600_000) return Promise.resolve(codexModelList.list);
  return new Promise((done) => {
    const l = launchCommand(path, ["debug", "models"]);
    execFile(l.bin, l.args, { windowsVerbatimArguments: !!l.verbatim, timeout: 15_000, env: cleanEnv({ CODEX_HOME: codexHome() }), windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
      let list: Array<{ id: string; label: string; efforts?: string[] }> = [];
      try {
        const raw = JSON.parse(String(out)) as unknown;
        const all = (Array.isArray(raw) ? raw : (raw as { models?: unknown[] })?.models ?? []) as Array<Record<string, any>>;
        list = all.filter((m) => m.visibility === "list" && typeof m.slug === "string" && /^[\w.-]+$/.test(m.slug))
          .sort((a, b) => Number(a.priority ?? 99) - Number(b.priority ?? 99)).slice(0, 8)
          .map((m) => ({ id: m.slug, label: String(m.display_name ?? m.slug),
            efforts: (m.supported_reasoning_levels ?? []).map((x: any) => String(x.effort ?? "")).filter((e: string) => /^[a-z]+$/.test(e)) }));
      } catch { list = []; }
      if (!err && list.length) codexModelList = { at: Date.now(), list };
      done(list);
    });
  });
}

// Where each CLI's installer puts it, then its bare name, looked up in the usual folders
// (platform.ts binDirs: Homebrew on the Mac; %APPDATA%\npm and friends on Windows, with .exe/.cmd).
export const CLI = {
  claude: { label: "Claude Code", bin: ["~/.local/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude", "claude"] },
  codex: { label: "Codex", bin: ["~/.local/bin/codex", "/opt/homebrew/bin/codex", "/usr/local/bin/codex", "~/.npm-global/bin/codex", "codex"] },
  opencode: { label: "OpenCode", bin: ["~/.npm-global/bin/opencode", "~/.opencode/bin/opencode", "/opt/homebrew/bin/opencode", "/usr/local/bin/opencode", "opencode"] },
  antigravity: { label: "Antigravity", bin: ["~/.local/bin/agy", "/opt/homebrew/bin/agy", "/usr/local/bin/agy", "agy"] },
  grok: { label: "Grok CLI", bin: ["~/.grok/bin/grok", "/opt/homebrew/bin/grok", "/usr/local/bin/grok", "grok"] },
  // Its installer makes "agent" and "cursor-agent"; only the second: "agent" is often another program (Grok's).
  cursor: { label: "Cursor", bin: ["~/.local/bin/cursor-agent", "/opt/homebrew/bin/cursor-agent", "/usr/local/bin/cursor-agent", "cursor-agent"] },
} as const;
export type CliName = keyof typeof CLI;

export const LOCAL = {
  lmstudio: { label: "LM Studio", baseURL: process.env.BOTD_LMSTUDIO_URL ?? "http://127.0.0.1:1234/v1" },
  ollama: { label: "Ollama", baseURL: process.env.BOTD_OLLAMA_URL ?? "http://127.0.0.1:11434/v1" },
  // MLX models served by the oMLX app, same OpenAI-style API (andreimaxwel, 26/10). Listed only when it's installed.
  omlx: { label: "oMLX", baseURL: process.env.BOTD_OMLX_URL ?? "http://127.0.0.1:8000/v1" },
} as const;
export type LocalName = keyof typeof LOCAL;

/** Order for "auto": the user's choice (Claude Code) first, then what keeps data on the Mac. */
/** The free engine in the Bots' computer comes last: picked only when nothing else is set up. */
const ORDER = ["cli:claude", "cli:codex", "cli:opencode", "cli:antigravity", "cli:grok", "cli:cursor", "local:lmstudio", "local:ollama", "local:omlx", "api", "cli:opencode-vm"] as const;
/** OpenCode inside the Bots' computer with a free model (no account): helper Bots, or anyone without another brain. */
export const VM_ENGINE = { id: "cli:opencode-vm", label: "OpenCode · DeepSeek grátis (computador dos Bots)" } as const;

/** How to make a listed-but-not-ready engine work, in the app's words. */
export const SETUP = {
  claude: `Entre com a sua conta do Claude (Pro ou Max): no ${HOST}, Preparar este ${HOST} → Cérebro → Claude → Entrar no Claude.`,
  codex: "Entre com a sua conta do ChatGPT (Plus ou Pro: no plano grátis o Codex não roda): em Ajustes → Motores, toque em Entrar no Codex.",
  cursor: "Entre com a sua conta do Cursor: no Terminal, rode cursor-agent login.",
  lmstudio: "Instale o LM Studio (lmstudio.ai), baixe um modelo e ligue o servidor local (Developer → Start Server).",
  ollama: "Abra o Ollama e baixe um modelo, por exemplo no Terminal: ollama pull qwen3",
  omlx: "Abra o oMLX, baixe um modelo e ligue o servidor (o endereço padrão é 127.0.0.1:8000).",
} as const;

/**
 * Codex runs with its own home for Bots: your own ~/.codex (routers, plugins, the Codex app's
 * threads) stays as it is, and Bots signs in to ChatGPT separately (codex login with this home).
 */
export function codexHome(): string {
  const dir = process.env.BOTD_CODEX_HOME ?? dataPath("codex");
  // "A mesma deste Mac": the Codex sign-in you already have (~/.codex), chosen in Preparar este Mac.
  if (!process.env.BOTD_CODEX_HOME && existsSync(join(dir, "use-mac-account"))) return join(homedir(), ".codex");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // In the cloud (Linux, no keyring) the sign-in is a file, auth.json, that goes and comes with the Mac's (cloud/brains.ts).
    const store = process.platform === "linux" ? 'cli_auth_credentials_store = "file"\n' : "";
    writeFileSync(join(dir, "config.toml"), "# Codex for Bots: no routers or plugins; the ChatGPT sign-in lives in this folder.\n" + store, { mode: 0o600 });
  }
  return dir;
}
/** The Bots' own Claude folder, when you chose a separate account for them (a marker file says so). */
export function claudeConfigDir(): string | null {
  const dir = process.env.BOTD_CLAUDE_DIR ?? dataPath("claude");
  return existsSync(join(dir, "bots-own-account")) ? dir : null;
}
export const codexSignedIn = () => existsSync(join(codexHome(), "auth.json"));

/** Absolute path of an installed CLI, or null. BOTD_<NAME>_BIN overrides (tests use fakes). */
export function cliPath(name: CliName): string | null {
  const override = process.env[`BOTD_${name.toUpperCase()}_BIN`];
  if (override) return existsSync(override) ? override : null;
  return findProgram(CLI[name].bin);
}

async function localModels(name: LocalName): Promise<string[]> {
  try {
    const res = await fetch(`${LOCAL[name].baseURL}/models`, { signal: AbortSignal.timeout(800) });
    if (!res.ok) return [];
    const body = (await res.json()) as { data?: Array<{ id: string }> };
    return (body.data ?? []).map((m) => m.id).filter((id) => !/embed/i.test(id));
  } catch { return []; }
}

let cache: { at: number; engines: Engine[] } | null = null;

/** Everything usable right now. Cached for 30 s; servers that start later show up then. */
export async function detectEngines(force = false): Promise<Engine[]> {
  if (!force && cache && Date.now() - cache.at < 30_000) return cache.engines;
  const engines: Engine[] = [];
  for (const name of Object.keys(CLI) as CliName[]) {
    const path = cliPath(name);
    if (!path) continue;
    const ready = name === "codex" ? codexSignedIn() : name === "claude" ? await claudeSignedIn(path) : name === "cursor" ? await cursorSignedIn(path) : true;
    const setup = name === "codex" ? SETUP.codex : name === "cursor" ? SETUP.cursor : SETUP.claude;
    const own = name === "claude" ? CLAUDE_MODELS : name === "antigravity" ? await antigravityModels(path) : name === "codex" && ready ? await codexModels(path) : [];
    // Brain rotation (rotation.ts): light by default, strong when the conversation asks, for the brains that have both.
    const rotates = name === "claude" || name === "codex" || name === "grok" || name === "opencode" && !!rotated("opencode", "light").model
      || name === "antigravity" && !!rotated("antigravity", "light", own).model;
    const models = rotates ? [{ id: ROTATE, label: ROTATE_LABEL }, ...own] : own;
    const accounts = listAccounts().filter((a) => a.engine === name).map(({ id, label, ready }) => ({ id, label, ready }));
    engines.push({ id: `cli:${name}`, kind: "cli", label: CLI[name].label, detail: await version(path), ready, ...(ready ? {} : { setup }), ...(models.length ? { models } : {}), ...(accounts.length ? { accounts } : {}) });
  }
  if (await vmAvailable()) engines.push({ id: VM_ENGINE.id, kind: "cli", label: VM_ENGINE.label, detail: "roda no Linux dos Bots, sem custo", ready: true });
  for (const name of Object.keys(LOCAL) as LocalName[]) {
    const models = await localModels(name);
    for (const model of models) engines.push({ id: `local:${name}/${model}`, kind: "local", label: `${LOCAL[name].label} · ${model}`, ready: true });
    // No server or no model: still an option, with how to get it going (oMLX only for whoever has it installed).
    if (!models.length && name === "omlx" && !existsSync("/Applications/oMLX.app") && !process.env.BOTD_OMLX_URL) continue;
    if (!models.length) engines.push({ id: `local:${name}`, kind: "local", label: LOCAL[name].label, ready: false, setup: SETUP[name] });
  }
  for (const p of availableProviders()) {
    const id = resolveApiModel(p);
    if (!id) continue;
    // OpenRouter: its models in the Modelo picker (with search), the router itself by default.
    const models = p === "openrouter" ? [{ id: "openrouter/auto", label: "Automático (o OpenRouter escolhe)" }, ...(await openRouterModels())] : undefined;
    engines.push({ id, kind: "api", label: p === "openrouter" ? PROVIDERS[p].label : id, ready: true, ...(models ? { models } : {}) });
  }
  cache = { at: Date.now(), engines };
  return engines;
}

/**
 * An account check (`claude auth status`, `cursor-agent status`): its output, or null when it didn't answer in 5 s.
 * Stopped with everything it started: with the Keychain locked, Claude Code's `security` asked for the Mac's password
 * and stayed asking after the check gave up, orphaned, one more dialog every 30 s (Alex, 14/11). After a check
 * that didn't answer, the next waits 10 minutes, so a locked Keychain isn't asked again and again.
 */
const quietUntil = new Map<string, number>();
const lastSignedIn = new Map<string, boolean>();
export function accountCheck(path: string, args: string[], key: string, timeoutMs = 5000, now = Date.now()): Promise<{ out: string; err: string } | null> {
  if ((quietUntil.get(key) ?? 0) > now) return Promise.resolve(null);
  return new Promise((done) => {
    const l = launchCommand(path, args);
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(l.bin, l.args, { windowsVerbatimArguments: !!l.verbatim, env: cleanEnv(), windowsHide: true, detached: !IS_WINDOWS, stdio: ["ignore", "pipe", "pipe"] });
    } catch { return done(null); }
    let out = "", err = "", over = false;
    const finish = (v: { out: string; err: string } | null) => { if (over) return; over = true; clearTimeout(timer); done(v); };
    const timer = setTimeout(() => {
      // The whole group (its own, detached): the `security` it started goes too, and its dialog with it.
      try { if (!IS_WINDOWS && child.pid) process.kill(-child.pid, "SIGKILL"); else child.kill(); } catch { /* gone */ }
      quietUntil.set(key, Date.now() + 10 * 60_000);
      finish(null);
    }, timeoutMs);
    child.stdout?.on("data", (d: Buffer) => { out += d.toString(); });
    child.stderr?.on("data", (d: Buffer) => { err += d.toString(); });
    child.on("error", () => finish({ out, err }));
    child.on("close", () => finish({ out, err }));
  });
}

/** Whether Claude Code has an account (claude auth status): installed but signed out isn't a brain yet.
 *  An older Claude Code without the command counts as signed in; one that doesn't answer keeps the last answer. */
async function claudeSignedIn(path: string): Promise<boolean> {
  const r = await accountCheck(path, ["auth", "status"], "claude");
  if (!r) return lastSignedIn.get("claude") ?? true;
  let v = true;
  try { v = JSON.parse(r.out).loggedIn !== false; } catch { /* older Claude Code */ }
  lastSignedIn.set("claude", v);
  return v;
}

/** Whether the Cursor CLI has an account (cursor-agent status). Its answer isn't documented: signed
 *  out only when it says so; one that doesn't answer keeps the last answer (signed in at first), like Claude Code. */
async function cursorSignedIn(path: string): Promise<boolean> {
  const r = await accountCheck(path, ["status"], "cursor");
  if (!r) return lastSignedIn.get("cursor") ?? true;
  const v = !/not (logged|signed) in|not authenticated|logged out|please (log|sign) in/i.test(`${r.out}\n${r.err}`);
  lastSignedIn.set("cursor", v);
  return v;
}

function version(path: string): Promise<string | undefined> {
  return new Promise((done) => {
    const l = launchCommand(path, ["--version"]);
    execFile(l.bin, l.args, { windowsVerbatimArguments: !!l.verbatim, timeout: 5000, env: cleanEnv(), windowsHide: true }, (err, out) => done(err ? undefined : out.trim().split("\n")[0]));
  });
}

/** Resolves a Bot's choice ("auto", an engine id, or a family like "cli:claude" / "local:lmstudio") to an available engine, or null (scripted mode). */
export async function resolveEngine(wanted: string | null | undefined): Promise<Engine | null> {
  const engines = (await detectEngines()).filter((e) => e.ready !== false);
  const want = wanted && wanted !== "auto" ? wanted : null;
  if (want) {
    const exact = engines.find((e) => e.id === want) ?? engines.find((e) => e.id.startsWith(want + "/"));
    if (exact) return exact;
  }
  for (const family of ORDER) {
    const hit = family === "api" ? engines.find((e) => e.kind === "api") : engines.find((e) => e.id === family || e.id.startsWith(family + "/"));
    if (hit) return hit;
  }
  return null;
}

/** The engine a Bot asked for by name when it's installed but not set up yet, or null. */
export async function engineNeedingSetup(wanted: string | null | undefined, force = false): Promise<Engine | null> {
  if (!wanted || wanted === "auto") return null;
  const engines = await detectEngines(force);
  if (engines.some((e) => e.ready !== false && (e.id === wanted || e.id.startsWith(wanted + "/")))) return null;
  return engines.find((e) => e.ready === false && (e.id === wanted || wanted.startsWith(e.id + "/"))) ?? null;
}

/** AI SDK model for local servers (OpenAI-compatible). */
export function localLanguageModel(engineId: string): LanguageModel {
  const [family, ...rest] = engineId.replace(/^local:/, "").split("/");
  const server = LOCAL[family as LocalName];
  if (!server) throw new Error(`Unknown local server ${family}`);
  return createOpenAICompatible({ name: family, baseURL: server.baseURL })(rest.join("/"));
}

/**
 * Environment for child processes: only what a login shell would have. Never inherits the
 * parent's tokens or agent-session variables (a CLI started inside another agent session
 * would otherwise defer permission decisions to it).
 */
/** Where Claude Code summarizes a task's conversation (SESSION_MAX_TOKENS ends the session between tasks). */
export const AUTO_COMPACT_TOKENS = 150_000;

/** How long Claude Code waits for one of botd's tools (agent.ts APPROVAL_TIMEOUT_MS is 15 minutes). */
export const MCP_TOOL_WAIT_MS = 30 * 60_000;
export function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv() };
  const sh = shell();
  if (sh.name !== "powershell") env.SHELL = sh.bin;
  env.PATH = binPath();
  env.LANG ??= "en_US.UTF-8";
  // A botd tool can wait for you on a card (15 min, then the card stays open and the turn hears so): Claude
  // Code mustn't give up on it first. edit_bots with many long jobs ended in a connection error (Pessoa1, 22/10).
  env.MCP_TOOL_TIMEOUT ??= String(MCP_TOOL_WAIT_MS);
  // A Claude account only for the Bots (Preparar este Mac → Claude → "Conta só dos Bots"): Claude
  // Code keeps its sign-in per config folder, so yours on this Mac stays as it is.
  const claudeDir = claudeConfigDir();
  if (claudeDir) env.CLAUDE_CONFIG_DIR = claudeDir;
  // Bots na nuvem: the cloud copy has no Claude sign-in of its own; the Mac hands it the user's
  // long-lived token (`claude setup-token`, cloud/enroll.ts). Only set there: on the Mac it's absent.
  // Plan B since the sign-ins themselves come over (cloud/brains.ts): only when no Claude sign-in arrived.
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN && !existsSync(join(claudeDir ?? join(homedir(), ".claude"), ".credentials.json")))
    env.CLAUDE_CODE_OAUTH_TOKEN = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  // Claude Code summarizes a long task at 200k tokens, not ~967k: opus and sonnet now come with a 1M
  // window, and every step of a long browser task re-read it all (Edu at 390k a step, Pessoa1 20/10).
  env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(AUTO_COMPACT_TOKENS);
  // Explicit pass-through, e.g. for tests: BOTD_PASS_ENV="FAKE_LOG,OTHER".
  for (const k of (process.env.BOTD_PASS_ENV ?? "").split(",").filter(Boolean)) if (process.env[k]) env[k] = process.env[k];
  return { ...env, ...extra };
}
