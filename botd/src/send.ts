// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Sending for real, like the original: a draft card (drafts.ts) is the approval box. You can edit
// the text, then Enviar sends it from your Gmail, or through a connected app (Slack…), or you
// discard it. The Bot never sends by itself: only your tap on the card does. botd sees the card
// change to "send_requested", sends, and marks it "sent" (or "failed", with the reason).

import { execFile } from "node:child_process";
import type { DataLayer, Message } from "./store.ts";
import { messagingOn, relaySend } from "./relay.ts";
import { isWhatsAppId } from "./whatsapp.ts";
import { connectorSetup, readSecrets } from "./connectors.ts";
import { googleConnection, sendGmail, googleConnections, googleAccountName } from "./google.ts";
import type { DraftFile } from "./drafts.ts";

/** The tools a connected app's MCP server offers over HTTP (name, description, input schema). */
export async function listConnectorTools(url: string, headers: Record<string, string>, f: typeof fetch = fetch): Promise<Array<{ name: string; description?: string; inputSchema?: object }>> {
  const result = await mcpHttp(url, headers, "tools/list", {}, f);
  return result?.tools ?? [];
}

/** One call to a connected app's MCP server over HTTP: initialize, then the tool. */
export async function callConnectorTool(url: string, headers: Record<string, string>, tool: string, args: Record<string, unknown>, f: typeof fetch = fetch, max = 2000): Promise<string> {
  const result = await mcpHttp(url, headers, "tools/call", { name: tool, arguments: args }, f);
  const out = (result?.content ?? []).map((c: { text?: string }) => c.text ?? "").join("\n").slice(0, max);
  if (result?.isError) throw new Error(out || "the app refused it");
  return out;
}

async function mcpHttp(url: string, headers: Record<string, string>, method: string, params: unknown, f: typeof fetch): Promise<any> {
  let session: string | null = null;
  let id = 0;
  const rpc = async (method: string, params: unknown, notify = false) => {
    const r = await f(url, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream", ...(session ? { "mcp-session-id": session } : {}) },
      body: JSON.stringify(notify ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id: ++id, method, params }),
    });
    session = r.headers.get("mcp-session-id") ?? session;
    if (notify) return null;
    if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 200)}`);
    const text = await r.text();
    // A plain JSON answer, or a stream of events whose data lines carry it.
    const json = (r.headers.get("content-type") ?? "").includes("event-stream")
      ? text.split("\n").filter((l) => l.startsWith("data:")).map((l) => { try { return JSON.parse(l.slice(5)); } catch { return null; } }).find((o) => o && o.id === id)
      : JSON.parse(text);
    if (!json) throw new Error("no answer from the app");
    if (json.error) throw new Error(json.error.message ?? "app error");
    return json.result;
  };
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "botd", version: "1" } });
  await rpc("notifications/initialized", {}, true);
  return rpc(method, params);
}

/**
 * How a new draft could be sent for real, if at all: by Gmail (an e-mail, Gmail connected for this
 * Bot) or by a connected app's tool over HTTP (a message, with the tool the Bot named). Null: the
 * card stays as today (copy, or open in Mail).
 */
export function sendRoute(store: DataLayer, botId: string, d: { channel: string; to?: string; tool?: unknown; arguments?: unknown; relay_chat?: unknown; via?: unknown; account?: unknown }): Record<string, unknown> | null {
  // A WhatsApp chat (linked straight to this Mac): "Enviar pelo WhatsApp". send_via stays "relay" for the apps.
  if (d.channel === "message" && typeof d.relay_chat === "string" && isWhatsAppId(d.relay_chat) && messagingOn()) {
    return { send_via: "relay", send_label: "WhatsApp", relay_chat: d.relay_chat };
  }
  // iMessage (or SMS through the iPhone) from this Mac's Messages app.
  if (d.channel === "message" && d.via === "imessage" && process.platform === "darwin" && (d.to ?? "").trim()) {
    return { send_via: "imessage", send_label: "iMessage" };
  }
  if (d.channel === "email") {
    // From the account the Bot chose (several Gmails), else the first.
    const g = googleConnection(store, undefined, botId, d.account);
    if (!g?.services.includes("gmail") || !/@/.test(d.to ?? "")) return null;
    const several = googleConnections(store, undefined, botId).length > 1;
    return { send_via: "gmail", send_label: several ? `Gmail (${googleAccountName(g)})` : "Gmail", ...(several ? { send_account: googleAccountName(g) } : {}) };
  }
  const m = /^mcp__(c_[a-z0-9_]+)__(.+)$/.exec(String(d.tool ?? ""));
  if (!m) return null;
  const setup = connectorSetup(store, readSecrets(), botId);
  const server = setup.servers[m[1]] as { type?: string; url?: string } | undefined;
  if (!server || server.type !== "http" || !server.url) return null;
  const args = d.arguments && typeof d.arguments === "object" ? d.arguments as Record<string, unknown> : {};
  return { send_via: "app", send_label: setup.names[m[1]] ?? m[1], send_server: m[1], send_tool: m[2], send_arguments: args };
}

/** An iMessage (or SMS through the iPhone) from this Mac's Messages app, to a phone number or Apple ID. */
export function sendIMessage(to: string, body: string, files: string[] = []): Promise<void> {
  const script = [
    "on run argv",
    "  tell application \"Messages\"",
    "    set svc to 1st account whose service type = iMessage",
    "    set who to participant (item 1 of argv) of svc",
    "    if (item 2 of argv) is not \"\" then send (item 2 of argv) to who",
    "    repeat with i from 3 to count of argv",
    "      send (POSIX file (item i of argv)) to who",
    "    end repeat",
    "  end tell",
    "end run",
  ].join("\n");
  return new Promise((resolve, reject) => execFile("osascript", ["-e", script, to, body, ...files], { timeout: 30_000 },
    (e, _o, err) => (e ? reject(new Error(/not allowed|-1743/i.test(String(err)) ? "o macOS não deixou o Bots usar o Mensagens: libere em Ajustes do Sistema › Privacidade › Automação" : String(err || e.message).trim())) : resolve())));
}

/** The text field of an app's message tool: where the edited text goes. */
const TEXT_KEYS = ["text", "message", "content", "body", "markdown_text"];

/** Sends a draft the user approved on its card. Marks it sent or failed. Never throws. */
export async function sendApprovedDraft(store: DataLayer, m: Message, f: typeof fetch = fetch) {
  const p = m.payload as Record<string, unknown>;
  const files = (Array.isArray(p.files) ? p.files : []) as DraftFile[];
  const mark = (status: "sent" | "failed", extra: Record<string, unknown> = {}) =>
    store.update("messages", m.id, { payload: { ...p, draft_status: status, ...extra } } as never);
  try {
    if (p.send_via === "gmail") {
      const g = m.author_bot_id ? googleConnection(store, undefined, m.author_bot_id, p.send_account) : null;
      if (!g?.services.includes("gmail")) return mark("failed", { send_error: "O Gmail não está mais conectado para este Bot." });
      await sendGmail(g.creds, { to: String(p.to ?? ""), subject: String(p.subject ?? ""), body: m.body, files }, f);
    } else if (p.send_via === "app") {
      const setup = connectorSetup(store, readSecrets(), m.author_bot_id ?? undefined);
      const server = setup.servers[String(p.send_server)] as { type?: string; url?: string; headers?: Record<string, string> } | undefined;
      if (!server?.url) return mark("failed", { send_error: `${p.send_label ?? "O app"} não está mais conectado para este Bot.` });
      // The text you may have edited on the card replaces the one the Bot wrote.
      const args = { ...(p.send_arguments as Record<string, unknown> ?? {}) };
      const key = TEXT_KEYS.find((k) => typeof args[k] === "string") ?? "text";
      args[key] = m.body;
      await callConnectorTool(server.url, server.headers ?? {}, String(p.send_tool), args, f);
    } else if (p.send_via === "relay") {
      await relaySend(String(p.relay_chat), m.body, files);
    } else if (p.send_via === "imessage") {
      await sendIMessage(String(p.to ?? ""), m.body, files.map((x) => x.path));
    } else {
      return mark("failed", { send_error: "Este rascunho não tem por onde ser enviado daqui." });
    }
    mark("sent", { sent_at: new Date().toISOString() });
  } catch (e) {
    mark("failed", { send_error: (e as Error).message.slice(0, 300) });
  }
}

/** Watches the cards: one you approved (Enviar) is sent, once; then the Bot hears how it went. */
export function watchApprovedDrafts(store: DataLayer, wake?: (botId: string, conversationId: string, trigger: Message) => void) {
  const busy = new Set<string>();
  store.subscribe((c) => {
    if (c.table !== "messages" || c.op !== "upsert") return;
    const m = c.row as unknown as Message;
    if (m.kind !== "draft" || m.payload?.draft_status !== "send_requested" || busy.has(m.id)) return;
    busy.add(m.id);
    void sendApprovedDraft(store, m).finally(() => {
      busy.delete(m.id);
      const done = store.get("messages", m.id);
      if (!wake || !done?.author_bot_id) return;
      const p = done.payload as Record<string, unknown>;
      const ok = p.draft_status === "sent";
      // A cue only the Bot reads (hidden in the app): it answers in one line, like "Chegou no seu Gmail".
      // Sent means done for the Bot's own records too: a Bot that keeps a list or a state file of what
      // went out marks it there, or next time it doesn't know it was sent (Pessoa1, 19/10).
      const when = typeof p.sent_at === "string" ? new Date(p.sent_at).toLocaleString("pt-BR", { timeZone: store.settings().timezone || undefined }) : "agora";
      const cue = store.insert("messages", {
        conversation_id: done.conversation_id, author_kind: "system", author_bot_id: null, kind: "status",
        body: ok ? `[O usuário aprovou o rascunho e ele foi enviado pelo ${p.send_label ?? "app"} para ${p.to ?? "o destino"} (${when}). Se você registra o que já foi enviado (um arquivo de estado, uma planilha, uma lista, a memória), marque este envio agora. Depois confirme ao usuário numa linha curta, sem repetir o texto.]`
                 : `[O usuário aprovou o rascunho, mas o envio pelo ${p.send_label ?? "app"} falhou: ${p.send_error ?? "erro desconhecido"}. Não marque como enviado. Diga numa linha o que houve e o que dá para fazer.]`,
        payload: { hidden: true, draft_sent: done.id }, status: "done", client_id: null,
      } as never) as Message;
      wake(done.author_bot_id, done.conversation_id, cue);
    });
  });
}
