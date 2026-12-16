// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Composio in one click (Alex, 20/10, from OpenDots' video): you paste your Composio key once, and
// botd opens a Tool Router session for your account, which takes care of the apps' connections.
// When a Bot needs an app that isn't connected (GitHub, Slack, Linear…), Composio hands it a link;
// the Bot shows it as a "Conectar GitHub" card (connect_app), you authorize, and it waits and goes on.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "./platform.ts";
import type { Bot, DataLayer, Run } from "./store.ts";

export const COMPOSIO_API = process.env.BOTD_COMPOSIO_API ?? "https://backend.composio.dev/api/v3";
/** Where you land after authorizing an app on Composio's page. */
export const CONNECTED_PAGE = "https://updates.example.invalid/conectado.html";

type Sessions = Record<string, { key: string; url: string }>;
const file = () => join(dataDir(), "composio-sessions.json");
const read = (): Sessions => { try { return existsSync(file()) ? JSON.parse(readFileSync(file(), "utf8")) as Sessions : {}; } catch { return {}; } };
/** The key itself never goes in the file: only a fingerprint, to know the session is still that key's. */
const fingerprint = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 16);

/** The session's MCP address for this connector and key, if it's been made. */
export function composioSession(connectorId: string, key: string): string | null {
  const s = read()[connectorId];
  return s && s.key === fingerprint(key) ? s.url : null;
}

const making = new Set<string>();
/** Makes the session (once per connector and key): the connection manager on, waiting for connections too. Never throws. */
export async function makeComposioSession(connectorId: string, key: string, userId: string, f: typeof fetch = fetch): Promise<string | null> {
  if (composioSession(connectorId, key)) return composioSession(connectorId, key);
  if (making.has(connectorId)) return null;
  making.add(connectorId);
  try {
    const r = await f(`${COMPOSIO_API}/tool_router/session`, {
      method: "POST", headers: { "content-type": "application/json", "x-api-key": key },
      body: JSON.stringify({ user_id: userId, manage_connections: { enable: true, callback_url: CONNECTED_PAGE, enable_wait_for_connections: true } }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) { console.error(`composio session: ${r.status} ${(await r.text()).slice(0, 200)}`); return null; }
    const url = ((await r.json()) as { mcp?: { url?: string } }).mcp?.url;
    if (!url) return null;
    const all = read();
    all[connectorId] = { key: fingerprint(key), url };
    writeFileSync(file(), JSON.stringify(all), { mode: 0o600 });
    return url;
  } catch (e) { console.error(`composio session: ${(e as Error).message}`); return null; }
  finally { making.delete(connectorId); }
}

/** How a Bot uses it (in the system prompt when Composio is connected this way). */
export const COMPOSIO_RULE =
  "Composio (tools mcp__<composio>__COMPOSIO_*): it reaches hundreds of apps. Find the tool with COMPOSIO_SEARCH_TOOLS. When the app isn't connected yet, " +
  "COMPOSIO_MANAGE_CONNECTIONS gives you a link: call connect_app with the app's name and that link (never paste the raw link in the chat), " +
  "then COMPOSIO_WAIT_FOR_CONNECTIONS until it's connected, and go on with the task.";

/** connect_app: the "Conectar GitHub" card with Composio's link; the user taps it and authorizes. */
export function connectApp(store: DataLayer, run: Run, bot: Bot, app: string, link: string, why = ""): string {
  const name = app.trim().slice(0, 40) || "o app";
  let url: URL;
  try { url = new URL(link); } catch { return "That isn't a link. Use the one Composio gave you."; }
  if (url.protocol !== "https:") return "Only https links.";
  const already = store.all("messages").some((m) => m.conversation_id === run.conversation_id && m.kind === "connector_card" && m.payload.link === url.toString());
  if (already) return `The card to connect ${name} is already in the chat. Wait for the connection (COMPOSIO_WAIT_FOR_CONNECTIONS).`;
  store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "connector_card",
    body: why.trim().slice(0, 300) || `Preciso do ${name} conectado. Toque em Conectar e autorize; eu continuo sozinho.`,
    payload: { name, link: url.toString(), via: "composio" }, status: "done", client_id: null,
  } as never);
  return `Showed the card to connect ${name}. Now wait with COMPOSIO_WAIT_FOR_CONNECTIONS, then go on.`;
}
