// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Connected apps (Notion, Slack, GitHub… over MCP/HTTP) for the brains Botd talks to directly
// (LM Studio, Ollama, the APIs): their tools listed at the start of the turn and called by botd.
// What changes something asks on a card first, unless the app is set to run freely; reading
// passes for apps set to "only ask what changes", like with Claude Code.

import { tool, jsonSchema } from "ai";
import { WAITING_MESSAGE, type DataLayer, type Run, type Bot } from "./store.ts";
import { connectorSetup, readSecrets } from "./connectors.ts";
import { listConnectorTools, callConnectorTool } from "./send.ts";
import { isReadOnlyAppTool } from "./reviewer.ts";
import { confirm } from "./teams.ts";

type Wait = (id: string, signal?: AbortSignal) => Promise<"approved" | "rejected" | "expired">;
const MAX_TOOLS = 60;   // a small model drowns in hundreds of tools

export async function appTools(store: DataLayer, run: Run, bot: Bot, wait: Wait) {
  const setup = connectorSetup(store, readSecrets(), bot.id, run.conversation_id);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: Record<string, any> = {};
  for (const [server, cfg] of Object.entries(setup.servers) as Array<[string, { type?: string; url?: string; headers?: Record<string, string> }]>) {
    if (cfg.type !== "http" || !cfg.url) continue;
    const app = setup.names[server] ?? server;
    const free = setup.allowed.includes(`mcp__${server}`), smart = setup.smart.includes(server);
    let list: Awaited<ReturnType<typeof listConnectorTools>> = [];
    try { list = await listConnectorTools(cfg.url, cfg.headers ?? {}); } catch { continue; }
    for (const t of list) {
      if (Object.keys(out).length >= MAX_TOOLS) break;
      const full = `mcp__${server}__${t.name}`;
      out[`${server}__${t.name}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64)] = tool({
        description: `${app}: ${t.description ?? t.name}`.slice(0, 1000),
        inputSchema: jsonSchema<Record<string, any>>((t.inputSchema ?? { type: "object", properties: {} }) as Parameters<typeof jsonSchema>[0]),
        execute: async (input: Record<string, unknown>, { abortSignal }) => {
          if (!free && !(smart && isReadOnlyAppTool(full))) {
            const decision = await confirm(store, run, bot, `Usar ${app}: ${t.name.replace(/[_-]+/g, " ")}`, JSON.stringify(input).slice(0, 600), full, wait, abortSignal);
            if (decision !== "approved") return decision === "expired" ? WAITING_MESSAGE : "The user said no; nothing was done.";
          }
          try { return await callConnectorTool(cfg.url!, cfg.headers ?? {}, t.name, input); }
          catch (e) { return `${app} failed: ${(e as Error).message}`; }
        },
      });
    }
  }
  return out;
}
