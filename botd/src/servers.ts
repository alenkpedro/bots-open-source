// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Your own servers (Alex 01/11, the Grok Bot video: the Bot works on his VPS over SSH and drives the Codex
// installed there). The app "Servidor (SSH)" keeps only the address (user@host:port, a builtin connector with
// provider "ssh"); the Bot reaches it with this computer's own ssh and the key already set up here, so no key
// goes anywhere. Commands go through the shell like any other, and ssh asks for approval as a risky one.

import type { DataLayer } from "./store.ts";
import { usableBy } from "./connectors.ts";

export type Server = { name: string; target: string; port: number };

/** "pedro@vps.exemplo.com:2222" → its target and port; null when it isn't an address ssh takes. */
export function serverAddress(raw: string): { target: string; port: number } | null {
  const m = /^\s*(?:ssh\s+)?([A-Za-z0-9._-]+@[A-Za-z0-9.-]+)(?::(\d{1,5}))?\s*$/.exec(raw);
  if (!m) return null;
  const port = m[2] ? Number(m[2]) : 22;
  return port > 0 && port < 65536 ? { target: m[1], port } : null;
}

/** The servers this Bot may use. */
export function sshServers(store: DataLayer, botId?: string): Server[] {
  return store.all("connectors")
    .filter((c) => c.kind === "builtin" && c.provider === "ssh" && c.status === "connected" && usableBy(c, botId))
    .flatMap((c) => {
      const a = serverAddress(String((c.config as { url?: unknown } | null)?.url ?? ""));
      return a ? [{ name: c.display_name, ...a }] : [];
    });
}

/** What the Bot is told about them: how to reach each, and the care it takes there. */
export function serversRule(servers: Server[]): string {
  if (!servers.length) return "";
  const line = (s: Server) => `- ${s.name}: ssh -o BatchMode=yes -o ConnectTimeout=15${s.port !== 22 ? ` -p ${s.port}` : ""} ${s.target} '<command>'`;
  return [
    "Your user's own servers (reach them over SSH from this computer, whose key is already set up; never ask for a password or a key):",
    ...servers.map(line),
    "Run commands there through your shell tool with that ssh line. Look before you change: read first, then say what you'll do.",
    "Anything that deletes, restarts a service, changes a live site or costs money needs the user's ok first.",
    "AI tools installed there (Codex, Claude Code, Gemini) can do heavy work for you the same way, e.g. ssh … 'cd ~/site && codex exec \"…\"'; check that they're there first (which codex).",
  ].join("\n");
}
