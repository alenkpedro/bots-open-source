// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Me acorda quando terminar" (Alex, 23/10: Owen and Kirk left a build or an export running, ended their turn
// and said nothing more until asked). A Bot that starts something long in the background tells botd its process
// id (and, if it has one, the log it writes); botd looks every few seconds and, when the process is gone, wakes
// the Bot in the same chat with how long it took and the log's last lines. Kept on disk: an agent update or a
// restart in the middle doesn't lose the watch.
import { existsSync, readFileSync, writeFileSync, statSync, openSync, readSync, closeSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import { dataDir } from "./platform.ts";

export type Watch = { id: string; bot_id: string; conversation_id: string; pid: number; log?: string; note: string; started: number };

/** Longest a watch lasts: past this, the Bot is woken anyway to look. */
export const WATCH_MAX_MS = 3 * 60 * 60_000;
const file = () => join(dataDir(), "watches.json");

export function loadWatches(path = file()): Watch[] {
  try { return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as Watch[] : []; } catch { return []; }
}
export function saveWatches(list: Watch[], path = file()) {
  try { writeFileSync(path, JSON.stringify(list), { mode: 0o600 }); } catch { /* the watch still runs in memory */ }
}

/** Whether a process is still there (on this computer, this user's). */
export function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

/** The last lines of a log (at most 40 lines, 4 KB), for the Bot to read the result without opening it. */
export function tail(path: string | undefined, lines = 40): string {
  if (!path || !existsSync(path)) return "";
  try {
    const size = statSync(path).size, len = Math.min(size, 4096);
    const fd = openSync(path, "r"); const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len); closeSync(fd);
    return buf.toString("utf8").split("\n").slice(-lines).join("\n").trim();
  } catch { return ""; }
}

/** What the Bot reads when it's woken. */
export function wakeText(w: Watch, now = Date.now()): string {
  const mins = Math.max(1, Math.round((now - w.started) / 60_000));
  const done = !alive(w.pid);
  const log = tail(w.log);
  return [
    done ? `What you left running finished (${mins} min): ${w.note}.` : `What you left running is still going after ${mins} min (the watch ended): ${w.note}.`,
    log ? `The last lines of ${w.log}:\n\`\`\`\n${log}\n\`\`\`` : "",
    done ? "Check the result, tell the user in a few lines what came out, and carry on with what was next." : "Look at how it's going and tell the user in one line; if it needs more time, call wake_when_done again.",
  ].filter(Boolean).join("\n\n");
}

/** wake_when_done, from a Bot's turn: what it says back. At most 5 watches per Bot. */
export function watchProcess(botId: string, conversationId: string, body: Record<string, unknown>, path = file()): string {
  const pid = Number(body.pid);
  if (!Number.isInteger(pid) || pid <= 1) return "pid must be the process id of what you started (e.g. from `echo $!`).";
  if (!alive(pid)) return "That process isn't running (it may have finished already): look at its result now instead.";
  const log = typeof body.log === "string" && isAbsolute(body.log) ? body.log.slice(0, 500) : undefined;
  const note = String(body.note ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "o que você deixou rodando";
  const list = loadWatches(path);
  if (list.filter((w) => w.bot_id === botId).length >= 5) return "You already have 5 things watched; wait for one to end.";
  list.push({ id: randomUUID(), bot_id: botId, conversation_id: conversationId, pid, log, note, started: Date.now() });
  saveWatches(list, path);
  return "Ok: you'll be woken here when it ends (looked at every 15 s, up to 3 h), with the log's last lines. End your turn now, telling the user what's running.";
}
