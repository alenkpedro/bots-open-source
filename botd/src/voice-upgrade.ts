// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The local voice server (kokoro-server.py, installed by "Instalar voz local") is kept up to date by
// botd: the server travels with botd's code, so an agent update brings a better voice too. A newer
// copy is prepared next to the running one first (its packages and models downloaded, which can take
// minutes), and only then swapped in and the service restarted, never during a call.

import { execFile } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { VOICE_URL } from "./voice.ts";

const run = promisify(execFile);
export const VOICE_LABEL = "app.bots.kokoro-voice";
const PLIST = join(homedir(), "Library", "LaunchAgents", `${VOICE_LABEL}.plist`);
export const BUNDLED_SERVER = fileURLToPath(new URL("./kokoro-server.py", import.meta.url));

/** The VERSION in a voice server file (1 for the first one, which had none). */
export function serverVersion(source: string): number {
  return Number(source.match(/^VERSION\s*=\s*(\d+)/m)?.[1] ?? 1);
}

/** The installed service: uv and the server file it runs (from its login service), or null. */
async function installed(): Promise<{ uv: string; server: string } | null> {
  if (process.platform !== "darwin" || !existsSync(PLIST)) return null;
  try {
    const { stdout } = await run("plutil", ["-convert", "json", "-o", "-", PLIST]);
    const args: string[] = JSON.parse(stdout).ProgramArguments ?? [];
    const server = args.find((a) => a.endsWith("kokoro-server.py"));
    return server && args[0] ? { uv: args[0], server } : null;
  } catch { return null; }
}

/** The running server's version (1 when it doesn't say), or null when it isn't answering. */
async function runningVersion(): Promise<number | null> {
  try {
    const r = await fetch(`${VOICE_URL.replace(/\/v1$/, "")}/health`, { signal: AbortSignal.timeout(3000) });
    if (!r.ok) return null;
    const h = await r.json() as { version?: number };
    return typeof h.version === "number" ? h.version : 1;
  } catch { return null; }
}

/** The models of the voices that are gone, as the Bots' voice server downloaded them: Qwen3-TTS, Kokoro and
 *  Voxtral (Alex, 23/10: "deleta e apaga tudo do qwen3-tts"). Only these folders; the rest of the cache stays. */
export const OLD_VOICE_MODELS = [/^models--mlx-community--Qwen3-TTS-/, /^models--hexgrad--Kokoro-82M$/, /^models--mlx-community--Voxtral-/];

/** Frees the space they took (1 to 5 GB). Returns the folders removed. Never throws. */
export function dropOldVoices(hub = join(process.env.HF_HOME ?? join(homedir(), ".cache", "huggingface"), "hub")): string[] {
  let names: string[] = [];
  try { names = readdirSync(hub).filter((n) => OLD_VOICE_MODELS.some((r) => r.test(n))); } catch { return []; }
  for (const n of names) { try { rmSync(join(hub, n), { recursive: true, force: true }); } catch { /* next time */ } }
  if (names.length) console.log(`voice: removed the old voices' models (${names.join(", ")})`);
  return names;
}

/**
 * Brings the installed voice server up to the copy botd carries, if it's older. `onCall` says a call
 * is on (or was a moment ago): the swap waits for it. Returns what happened, for the log.
 */
export async function upgradeVoiceServer(onCall: () => boolean): Promise<string> {
  const svc = await installed();
  if (!svc || !existsSync(BUNDLED_SERVER)) return "no local voice installed";
  const wanted = serverVersion(readFileSync(BUNDLED_SERVER, "utf8"));
  const current = existsSync(svc.server) ? serverVersion(readFileSync(svc.server, "utf8")) : 0;
  if (current >= wanted) return `up to date (${current})`;
  const next = join(dirname(svc.server), "kokoro-server.next.py");
  copyFileSync(BUNDLED_SERVER, next);
  try {
    // Prepares the new packages and models while the old server keeps talking.
    await run(svc.uv, ["run", "--quiet", "--script", next, "--check"], { timeout: 45 * 60_000, maxBuffer: 16 * 1024 * 1024 });
  } catch (e) {
    rmSync(next, { force: true });
    return `the new voice didn't prepare: ${(e as Error).message.split("\n").slice(-2).join(" ")}`;
  }
  for (let i = 0; i < 120 && onCall(); i++) await new Promise((r) => setTimeout(r, 30_000));
  if (onCall()) { rmSync(next, { force: true }); return "postponed: a call is on"; }
  renameSync(next, svc.server);
  await run("launchctl", ["kickstart", "-k", `gui/${process.getuid?.() ?? 501}/${VOICE_LABEL}`]).catch(() => {});
  if (wanted >= 12) dropOldVoices();
  for (let i = 0; i < 60; i++) {
    if ((await runningVersion()) === wanted) return `updated ${current} → ${wanted}`;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return `swapped to ${wanted}, but it hasn't answered yet`;
}
