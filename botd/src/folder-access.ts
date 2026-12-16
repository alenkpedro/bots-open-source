// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// macOS asks before a background program reads Documentos, Mesa or Transferências, and the request waits for
// a click on the Mac's screen. botd runs in the background, so a Bot's grep or git there just hung: with the
// Mac locked, 12 minutes of silence until the watchdog stopped it, three times in a row (Alex, 25/10, "era
// isso mesmo"). Now a tool stuck on one of those folders is checked, and the chat says what the Mac wants.

import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { DataLayer } from "./store.ts";
import type { Message, Run } from "./store.ts";

export const PROTECTED = [
  { dir: "Documents", label: "Documentos" },
  { dir: "Desktop", label: "Mesa" },
  { dir: "Downloads", label: "Transferências" },
] as const;

export type FolderState = "ok" | "pending" | "denied";

/** The protected folder a tool's input reaches ("/Users/x/Documents/…" or "~/Documents/…"), if any. */
export function protectedFolder(input: unknown, home = homedir()): { path: string; label: string } | null {
  const text = typeof input === "string" ? input : JSON.stringify(input ?? "");
  for (const f of PROTECTED) {
    const full = join(home, f.dir);
    if (text.includes(full) || text.includes(`~/${f.dir}`)) return { path: full, label: f.label };
  }
  return null;
}

export type Probe = (path: string, timeoutMs: number) => Promise<FolderState>;

/**
 * Lists the folder from a child process, as the Bots' tools would: a blocked read waits for the Mac's
 * question (pending), a refused one fails (denied). Asking also makes the Mac show its question.
 */
export const probeFolder: Probe = (path, timeoutMs) => new Promise((resolve) => {
  const child = spawn(process.execPath, ["-e", `require("fs").readdirSync(${JSON.stringify(path)})`], { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  child.stderr?.on("data", (d) => { err += String(d); });
  const timer = setTimeout(() => { child.kill(); resolve("pending"); }, timeoutMs);
  child.on("exit", (code) => {
    clearTimeout(timer);
    resolve(code === 0 ? "ok" : /EPERM|EACCES|not permitted/i.test(err) ? "denied" : "ok");
  });
  child.on("error", () => { clearTimeout(timer); resolve("ok"); });
});

/** Ajustes › Este Mac › Preparar este Mac: each folder's state, asked now (the Mac shows its questions). */
export async function checkFolders(probe: Probe = probeFolder, home = homedir()): Promise<Record<string, FolderState>> {
  const out: Record<string, FolderState> = {};
  await Promise.all(PROTECTED.map(async (f) => { out[f.dir] = await probe(join(home, f.dir), 2500); }));
  return out;
}

export function folderNotice(label: string, state: FolderState): string {
  return state === "denied"
    ? `O Mac não deixa eu abrir a pasta ${label}. Ligue o Bots em Ajustes do Sistema › Privacidade e Segurança › Arquivos e Pastas (ele pode aparecer como “node”), e me peça de novo.`
    : `O Mac está pedindo permissão para eu abrir a pasta ${label}. Desbloqueie o Mac e clique em Permitir no aviso. Se não aparecer, ligue em Ajustes do Sistema › Privacidade e Segurança › Arquivos e Pastas.`;
}

/** How long a tool on a protected folder may run before it's checked. */
export const CHECK_AFTER_MS = 30_000;

/**
 * Watches one run's tools: one still running CHECK_AFTER_MS after it touched a protected folder gets
 * the folder probed; if the Mac is holding it, a line in the chat says so (once per folder and run),
 * and it reads "liberada" once the tool comes back. While that line is open, the run is waiting on
 * you, not stuck (agent.ts).
 */
export class FolderWatch {
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private shown = new Map<string, Message>();
  private store: DataLayer; private run: Run; private botId: string; private probe: Probe; private after: number;
  constructor(store: DataLayer, run: Run, botId: string, probe: Probe = probeFolder, after = CHECK_AFTER_MS) {
    this.store = store; this.run = run; this.botId = botId; this.probe = probe; this.after = after;
  }

  started(id: string, input: unknown) {
    const folder = protectedFolder(input);
    if (!folder || this.shown.has(folder.label)) return;
    this.timers.set(id, setTimeout(async () => {
      this.timers.delete(id);
      const state = await this.probe(folder.path, 3000);
      if (state === "ok" || this.shown.has(folder.label)) return;
      const line = this.store.insert("messages", {
        conversation_id: this.run.conversation_id, author_kind: "bot", author_bot_id: this.botId, kind: "status",
        body: folderNotice(folder.label, state), payload: { folder_access: { folder: folder.label, state, run_id: this.run.id, tool_id: id } },
        status: "done", client_id: null,
      } as never) as Message;
      this.shown.set(folder.label, line);
    }, this.after));
  }

  ended(id: string) {
    const t = this.timers.get(id);
    if (t) { clearTimeout(t); this.timers.delete(id); }
    for (const [label, line] of this.shown) {
      const now = this.store.get("messages", line.id);
      const p = now?.payload?.folder_access as { tool_id?: string; state?: string } | undefined;
      if (!now || p?.tool_id !== id || p.state === "ok") continue;
      this.store.update("messages", line.id, { body: `Pasta ${label} liberada. Sigo daqui.`, payload: { ...now.payload, folder_access: { ...p, state: "ok" } } } as never);
    }
  }

  close() { for (const t of this.timers.values()) clearTimeout(t); this.timers.clear(); }
}

/** A run whose folder line still waits on the Mac: waiting on you, so the watchdog leaves it be. */
export function waitingOnFolder(store: DataLayer, runId: string): boolean {
  return store.all("messages").some((m) => {
    const p = m.payload?.folder_access as { run_id?: string; state?: string } | undefined;
    return p?.run_id === runId && p.state !== "ok";
  });
}
