// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Things a Bot does that change something (a command, a message, a routine) can carry an
// operation_id it picks. The same id again returns the saved result instead of doing it twice: a
// CLI that retries after a dropped connection, or a turn that starts over, sends one message, not two.
// An attempt cut off before its result came back (botd restarted, the turn stopped, the command was
// killed) is "resultado desconhecido": it may or may not have happened, and it is never run again on
// its own; the Bot checks first, and a new id runs it again.
// Like OpenMuse's operationId and outcome_unknown (apps/server/src/actions.ts, computer-tools.ts; MIT).

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

type Op = { state: "running" | "done" | "unknown"; result?: string; at: number };

const KEEP_MS = 7 * 86400_000;
const KEEP_MAX = 1000;

/** What the Bot reads when the result isn't known. Starts with the words the tool descriptions use. */
export function unknownResult(why: string): string {
  return `resultado desconhecido: ${why} It may or may not have happened, and it was NOT run again. ` +
    "Check whether it happened (the files, the chat, the page, the command's effects) before doing anything else; " +
    "if it didn't and it's still needed, run it with a new operation_id. Tell the user if you can't tell.";
}

export const SAVED_NOTE = "(Same operation_id as before: this was already done, so nothing ran again. The saved result:)";

/** The operation_id, or null when there's none (or it isn't usable). */
export function operationId(body: unknown): string | null {
  const v = (body as { operation_id?: unknown } | null)?.operation_id;
  if (typeof v !== "string") return null;
  const id = v.trim().slice(0, 120);
  return id || null;
}

export class Operations {
  private ops = new Map<string, Op>();
  private live = new Map<string, Promise<string>>();
  private loaded = false;
  private file: string | null;
  constructor(file: string | null) { this.file = file; }

  private load() {
    if (this.loaded) return;
    this.loaded = true;
    if (!this.file || !existsSync(this.file)) return;
    try {
      const saved = JSON.parse(readFileSync(this.file, "utf8")) as Record<string, Op>;
      // Still "running" in the file: a botd that stopped in the middle of it. Nobody knows how it ended.
      for (const [k, op] of Object.entries(saved)) this.ops.set(k, op.state === "running" ? { ...op, state: "unknown", result: undefined } : op);
    } catch { /* a broken file: start over */ }
  }

  private save() {
    const now = Date.now();
    for (const [k, op] of this.ops) if (now - op.at > KEEP_MS) this.ops.delete(k);
    while (this.ops.size > KEEP_MAX) this.ops.delete(this.ops.keys().next().value!);
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.ops)), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch { /* kept in memory anyway */ }
  }

  /**
   * Runs `fn` once per key. `fn` answers the result and whether it's known (a command killed midway
   * isn't). A thrown error is an unknown result too: it may have got halfway.
   */
  async run(key: string, fn: () => Promise<{ result: string; unknown?: boolean }>): Promise<string> {
    this.load();
    const live = this.live.get(key);
    if (live) return live;
    const prior = this.ops.get(key);
    if (prior?.state === "done") return `${SAVED_NOTE}\n${prior.result ?? ""}`;
    if (prior) return prior.result ?? unknownResult("an earlier attempt with this operation_id was interrupted before its result came back.");
    this.ops.set(key, { state: "running", at: Date.now() });
    this.save();
    const p = (async () => {
      await null; // so `live` is set before anything below can finish
      try {
        const r = await fn();
        this.ops.set(key, { state: r.unknown ? "unknown" : "done", result: r.result.slice(0, 20_000), at: Date.now() });
        return r.result;
      } catch (e) {
        const result = unknownResult(`it stopped with an error before its result came back (${(e as Error).message.slice(0, 200)}).`);
        this.ops.set(key, { state: "unknown", result, at: Date.now() });
        return result;
      } finally { this.save(); this.live.delete(key); }
    })();
    this.live.set(key, p);
    return p;
  }
}
