// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Local API on 127.0.0.1 with a bearer token (file readable only by the user).
// Same operations as the Supabase layer in replica/architecture.md, so the apps keep
// one DataStore interface: snapshot + change stream + a handful of writes.

import { recipients } from "./team.ts";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { HttpError, type Store, type Message, type Conversation, type Bot } from "./store.ts";
import { Agent, DEFAULT_BOT_NAME } from "./agent.ts";
import { availableProviders, forgetKeys } from "./models.ts";
import { remember } from "./memory.ts";
import { detectEngines, resolveEngine } from "./engines.ts";

export const VERSION = "0.1.0";

type Handler = (p: { body: any; params: string[]; res: ServerResponse; req: IncomingMessage }) => unknown | Promise<unknown>;

export function createApi(store: Store, agent: Agent, token: string) {
  const routes: Array<[string, RegExp, Handler]> = [];
  const on = (method: string, path: string, h: Handler) =>
    routes.push([method, new RegExp("^" + path.replace(/:id/g, "([0-9a-f-]{36})") + "$"), h]);

  const bodyOf = <T>(b: any, key: string, check: (v: unknown) => v is T, msg: string): T => {
    if (!check(b?.[key])) throw new HttpError(400, msg);
    return b[key];
  };
  const isStr = (v: unknown): v is string => typeof v === "string";
  const directConversation = (botId: string) =>
    store.all("conversations").find((c) => c.kind === "direct" && c.bot_ids.includes(botId));

  on("GET", "/v1/health", async () => {
    forgetKeys();
    const engines = await detectEngines(true);
    const engine = await resolveEngine(store.settings().default_model);
    return { ok: true, version: VERSION, model: engine?.id ?? "scripted", providers: availableProviders(), engines: engines.map(({ id, kind, label }) => ({ id, kind, label })) };
  });

  on("GET", "/v1/snapshot", () => store.snapshot());

  on("GET", "/v1/events", ({ req, res }) => {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    res.write(`event: hello\ndata: {"version":"${VERSION}"}\n\n`);
    const off = store.subscribe((c) => res.write(`event: change\ndata: ${JSON.stringify(c)}\n\n`));
    const ping = setInterval(() => res.write(`: ping\n\n`), 15_000);
    req.on("close", () => { off(); clearInterval(ping); });
    return STREAMING;
  });

  // F00/F01: Bot + direct conversation + introduction run, together.
  on("POST", "/v1/bots", ({ body }) => {
    const name = isStr(body?.name) && body.name.trim() ? body.name.trim().slice(0, 60) : DEFAULT_BOT_NAME;
    const description = isStr(body?.description) ? body.description.slice(0, 20_000) : "";
    const bot = store.insert("bots", {
      name, label: null, description, avatar_seed: Math.random().toString(16).slice(2, 14),
      model: null, pinned: false, hidden: false,
    } as never) as Bot;
    const conversation = store.insert("conversations", {
      kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "",
    } as never) as Conversation;
    agent.enqueue(bot.id, conversation.id, null, true);
    return { bot, conversation };
  });

  // S11: a group of 2–6 of your Bots.
  on("POST", "/v1/groups", ({ body }) => {
    const ids = [...new Set(Array.isArray(body?.bot_ids) ? body.bot_ids.filter(isStr) : [])] as string[];
    if (ids.length < 2 || ids.length > 6) throw new HttpError(400, "a group has 2 to 6 Bots");
    if (ids.some((id) => !store.get("bots", id))) throw new HttpError(404, "bot not found");
    const title = isStr(body?.title) && body.title.trim() ? body.title.trim().slice(0, 80) : null;
    return store.insert("conversations", {
      kind: "group", title, bot_ids: ids, last_message_at: null, last_read_at: null, draft: "",
    } as never);
  });

  on("DELETE", "/v1/conversations/:id", ({ params }) => {
    const conv = store.get("conversations", params[0]);
    if (!conv) throw new HttpError(404, "conversation not found");
    if (conv.kind !== "group") throw new HttpError(400, "only groups can be deleted; delete the Bot instead");
    for (const r of store.all("runs").filter((r) => r.conversation_id === conv.id)) agent.cancel(r.id);
    for (const m of store.all("messages").filter((m) => m.conversation_id === conv.id)) store.remove("messages", m.id);
    store.remove("conversations", conv.id);
    return { deleted: true };
  });

  on("PATCH", "/v1/bots/:id", ({ body, params }) => {
    const patch: Partial<Bot> = {};
    if (isStr(body?.name)) { if (!body.name.trim()) throw new HttpError(400, "name can't be empty"); patch.name = body.name.trim().slice(0, 60); }
    if (body?.label === null || isStr(body?.label)) patch.label = body.label;
    if (isStr(body?.description)) patch.description = body.description.slice(0, 20_000);
    if (body?.model === null || isStr(body?.model)) patch.model = body.model;
    if (typeof body?.pinned === "boolean") patch.pinned = body.pinned;
    if (typeof body?.hidden === "boolean") patch.hidden = body.hidden;
    if (isStr(body?.avatar_seed) && body.avatar_seed.length <= 40) patch.avatar_seed = body.avatar_seed;
    // A photo is a small data URL (the app resizes it to 256 px first).
    if (body?.avatar_url === null || (isStr(body?.avatar_url) && body.avatar_url.startsWith("data:image/") && body.avatar_url.length <= 400_000)) patch.avatar_url = body.avatar_url;
    return store.update("bots", params[0], patch);
  });

  on("DELETE", "/v1/bots/:id", ({ params }) => {
    if (!store.get("bots", params[0])) throw new HttpError(404, "bot not found");
    for (const r of store.all("runs").filter((r) => r.bot_id === params[0])) agent.cancel(r.id);
    store.deleteBot(params[0]);
    return { deleted: true };
  });

  // F02: send a message; idempotent on client_id so the app can retry safely.
  on("POST", "/v1/conversations/:id/messages", ({ body, params }) => {
    const conv = store.get("conversations", params[0]);
    if (!conv) throw new HttpError(404, "conversation not found");
    if (conv.kind === "pair") throw new HttpError(403, "this conversation is between two Bots; it is read-only");
    const text = (isStr(body?.body) ? body.body : "").trim();
    const attachments = Array.isArray(body?.attachments) ? body.attachments.filter((a: any) => isStr(a?.path) && isStr(a?.name)).slice(0, 20) : [];
    if (!text && !attachments.length) throw new HttpError(400, "message is empty");
    const clientId = isStr(body?.client_id) ? body.client_id : null;
    const existing = clientId && store.all("messages").find((m) => m.client_id === clientId);
    if (existing) return existing;
    const msg = store.insert("messages", {
      conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: text.slice(0, 20_000),
      payload: { ...(attachments.length ? { attachments } : {}), ...(isStr(body?.reply_to) && store.get("messages", body.reply_to) ? { reply_to: body.reply_to } : {}) },
      status: "done", client_id: clientId,
    } as never) as Message;
    for (const a of attachments) if (isStr(a.file_id) && store.get("files", a.file_id)) store.update("files", a.file_id, { message_id: msg.id });
    store.update("conversations", conv.id, { draft: "", last_read_at: msg.created_at });
    for (const botId of recipients(store, conv, text)) agent.enqueue(botId, conv.id, msg);
    return msg;
  });

  on("POST", "/v1/files", ({ body }) => {
    const name = bodyOf(body, "name", isStr, "name is required");
    const localPath = bodyOf(body, "local_path", isStr, "local_path is required");
    const size = Number(body?.size_bytes ?? 0);
    if (!Number.isFinite(size) || size < 0 || size > 157_286_400) throw new HttpError(413, "file larger than 150 MB");
    return store.insert("files", {
      bot_id: isStr(body?.bot_id) ? body.bot_id : null, conversation_id: isStr(body?.conversation_id) ? body.conversation_id : null,
      message_id: null, origin: "user_upload", name, mime: isStr(body?.mime) ? body.mime : "application/octet-stream",
      size_bytes: size, local_path: localPath,
    } as never);
  });

  // Your reaction on a message: toggles (same emoji again removes it).
  // A draft card: you edited, sent (from Mail), copied, or discarded it.
  on("PATCH", "/v1/messages/:id/draft", ({ body, params }) => {
    const m = store.get("messages", params[0]);
    if (!m || m.kind !== "draft") throw new HttpError(404, "draft not found");
    const status = body?.draft_status;
    if (!["pending", "sent", "copied", "discarded"].includes(status)) throw new HttpError(400, "bad draft_status");
    const patch: Record<string, unknown> = { payload: { ...m.payload, draft_status: status, ...(isStr(body?.subject) ? { subject: body.subject.slice(0, 300) } : {}) } };
    if (isStr(body?.body)) patch.body = body.body.slice(0, 20_000);
    return store.update("messages", m.id, patch as never);
  });

  on("POST", "/v1/messages/:id/reactions", ({ body, params }) => {
    if (!store.get("messages", params[0])) throw new HttpError(404, "message not found");
    const emoji = bodyOf(body, "emoji", isStr, "emoji is required").trim();
    if (!emoji || emoji.length > 16) throw new HttpError(400, "invalid emoji");
    const mine = store.all("reactions").find((r) => r.message_id === params[0] && r.by_kind === "user" && r.emoji === emoji);
    if (mine) { store.remove("reactions", mine.id); return { removed: true }; }
    return store.insert("reactions", { message_id: params[0], by_kind: "user", by_bot_id: null, emoji } as never);
  });

  on("POST", "/v1/bots/:id/memories", ({ body, params }) => {
    const bot = store.get("bots", params[0]);
    if (!bot) throw new HttpError(404, "bot not found");
    const kind = ["preference", "fact", "summary"].includes(body?.kind) ? body.kind : "fact";
    const text = bodyOf(body, "text", isStr, "text is required");
    if (!text.trim()) throw new HttpError(400, "memory is empty");
    return remember(store, bot, null, kind, text);
  });

  on("DELETE", "/v1/memories/:id", ({ params }) => {
    if (!store.get("memories", params[0])) throw new HttpError(404, "memory not found");
    store.remove("memories", params[0]);
    return { deleted: true };
  });

  on("PATCH", "/v1/conversations/:id", ({ body, params }) => {
    const patch: Partial<Conversation> = {};
    if (isStr(body?.draft)) patch.draft = body.draft.slice(0, 20_000);
    if (body?.read === true) patch.last_read_at = new Date().toISOString();
    return store.update("conversations", params[0], patch);
  });

  // QuestionCard: the answer becomes the user's next message and wakes the Bot.
  on("POST", "/v1/questions/:id/answer", ({ body, params }) => {
    const q = store.get("questions", params[0]);
    if (!q) throw new HttpError(404, "question not found");
    if (q.status !== "open") throw new HttpError(409, "question already closed");
    const answer = bodyOf(body, "answer", isStr, "answer is required").trim().slice(0, 2000);
    if (!answer) throw new HttpError(400, "answer is empty");
    store.update("questions", q.id, { status: "answered", answer, answered_at: new Date().toISOString() });
    const qMsg = store.get("messages", q.message_id)!;
    // A card left in a thread between two Bots (read-only for you): the answer goes to the Bot's own chat with you.
    const inPair = store.get("conversations", qMsg.conversation_id)?.kind === "pair";
    const own = inPair ? store.all("conversations").find((c) => c.kind === "direct" && c.bot_ids.length === 1 && c.bot_ids[0] === q.bot_id) : undefined;
    const where = own?.id ?? qMsg.conversation_id;
    const msg = store.insert("messages", {
      conversation_id: where, author_kind: "user", author_bot_id: null, kind: "text", body: answer,
      payload: { answers_question_id: q.id }, status: "done", client_id: null,
    } as never) as Message;
    agent.enqueue(q.bot_id, where, msg);
    return { question: store.get("questions", q.id), message: msg };
  });

  on("POST", "/v1/questions/:id/dismiss", ({ params }) => {
    const q = store.get("questions", params[0]);
    if (!q) throw new HttpError(404, "question not found");
    if (q.status !== "open") throw new HttpError(409, "question already closed");
    return store.update("questions", q.id, { status: "dismissed" });
  });

  on("POST", "/v1/approvals/:id", ({ body, params }) => {
    const decision = body?.decision;
    if (decision !== "approved" && decision !== "rejected") throw new HttpError(400, "decision must be approved or rejected");
    if (!store.get("approvals", params[0])) throw new HttpError(404, "approval not found");
    if (!agent.decideApproval(params[0], decision)) throw new HttpError(409, "approval is no longer pending");
    return store.get("approvals", params[0]);
  });

  on("POST", "/v1/runs/:id/cancel", ({ params }) => { agent.cancel(params[0]); return store.get("runs", params[0]); });

  on("PATCH", "/v1/settings", ({ body }) => {
    const patch: Record<string, unknown> = {};
    for (const k of ["timezone", "language", "default_model"] as const) if (isStr(body?.[k])) patch[k] = body[k];
    if (typeof body?.onboarding_done === "boolean") patch.onboarding_done = body.onboarding_done;
    if (["always_ask", "auto_review", "allow_all", "off"].includes(body?.local_execution)) patch.local_execution = body.local_execution;
    return store.updateSettings(patch);
  });

  on("GET", "/v1/settings", () => store.settings());

  on("GET", "/v1/files/:id/content", ({ params, res }) => {
    const f = store.get("files", params[0]);
    if (!f) throw new HttpError(404, "file not found");
    const st = statSync(f.local_path, { throwIfNoEntry: false });
    if (!st) throw new HttpError(410, "file no longer exists on disk");
    res.writeHead(200, { "content-type": f.mime, "content-length": st.size });
    createReadStream(f.local_path).pipe(res);
    return STREAMING;
  });

  const expected = Buffer.from(`Bearer ${token}`);
  return createServer(async (req, res) => {
    try {
      const got = Buffer.from(req.headers.authorization ?? "");
      if (got.length !== expected.length || !timingSafeEqual(got, expected)) throw new HttpError(401, "unauthorized");
      const url = new URL(req.url ?? "/", "http://localhost");
      const route = routes.find(([m, re]) => m === req.method && re.test(url.pathname));
      if (!route) throw new HttpError(404, "not found");
      const params = url.pathname.match(route[1])!.slice(1);
      const body = req.method === "GET" ? null : await readJson(req);
      const out = await route[2]({ body, params, res, req });
      if (out === STREAMING) return;
      send(res, 200, out);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) send(res, status, { error: e instanceof Error ? e.message : String(e) });
    }
  });
}

const STREAMING = Symbol("streaming");

function send(res: ServerResponse, status: number, data: unknown) {
  const json = JSON.stringify(data ?? null);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(json) });
  res.end(json);
}

async function readJson(req: IncomingMessage) {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 1_000_000) throw new HttpError(413, "body too large"); }
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new HttpError(400, "invalid JSON"); }
}
