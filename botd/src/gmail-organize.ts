// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Organizing a lot of e-mail at once (Pessoa12's idea 3, Alex 22/10): archive, move to a label, label
// or mark as read everything a Gmail search finds. Never deletes. The Bot proposes it on a card (how many,
// a few examples, what it will do); you try it on 50 first, then on the rest, and can undo it for 30 days.
// botd does the work with gmail.modify and keeps, on this Mac, which e-mails it changed (gmail-undo.json),
// so Desfazer puts back exactly those.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { join, dirname } from "node:path";
import { dataDir } from "./platform.ts";
import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { googleConnection, gmailApi, type GoogleCredentials } from "./google.ts";

export type OrganizeAction = "archive" | "move" | "label" | "mark_read";
export type GmailPlan = {
  query: string; action: OrganizeAction; label: string | null; account: string | null; why: string;
  total: number; capped: boolean; sample: { from: string; subject: string }[];
  status: "proposed" | "test_requested" | "testing" | "tested" | "apply_requested" | "applying" | "applied" | "undo_requested" | "undoing" | "undone" | "cancelled" | "failed";
  done: number; error?: string; undo_until?: string;
};

/** Gmail's search tops out somewhere; a plan covers at most this many e-mails (the card says so when there are more). */
export const MAX_EMAILS = 5000;
export const TEST_SIZE = 50;
export const UNDO_DAYS = 30;

const ACTION_WORDS: Record<OrganizeAction, (label: string | null) => string> = {
  archive: () => "Arquivar (tirar da caixa de entrada)",
  move: (l) => `Mover para “${l}” (sai da caixa de entrada)`,
  label: (l) => `Marcar com “${l}”`,
  mark_read: () => "Marcar como lidos",
};


/** The ids a search finds (newest first), up to `max`. */
export async function searchIds(creds: GoogleCredentials, query: string, max: number, f: typeof fetch = fetch): Promise<{ ids: string[]; more: boolean }> {
  const ids: string[] = [];
  let page: string | undefined;
  do {
    const q = new URLSearchParams({ q: query, maxResults: String(Math.min(500, max - ids.length)), ...(page ? { pageToken: page } : {}) });
    const list = await gmailApi(creds, `/messages?${q}`, {}, f);
    for (const m of list?.messages ?? []) ids.push(String(m.id));
    page = list?.nextPageToken;
  } while (page && ids.length < max);
  return { ids, more: !!page };
}

/** The label's id by name, created when it isn't there. */
async function labelId(creds: GoogleCredentials, name: string, f: typeof fetch): Promise<string> {
  const list = await gmailApi(creds, "/labels", {}, f);
  const found = (list?.labels ?? []).find((l: any) => String(l.name).toLowerCase() === name.toLowerCase());
  if (found) return String(found.id);
  const made = await gmailApi(creds, "/labels", { method: "POST", body: JSON.stringify({ name, labelListVisibility: "labelShow", messageListVisibility: "show" }) }, f);
  return String(made.id);
}

async function changes(creds: GoogleCredentials, p: Pick<GmailPlan, "action" | "label">, f: typeof fetch): Promise<{ add: string[]; remove: string[] }> {
  switch (p.action) {
    case "archive": return { add: [], remove: ["INBOX"] };
    case "mark_read": return { add: [], remove: ["UNREAD"] };
    case "label": return { add: [await labelId(creds, p.label ?? "Bots", f)], remove: [] };
    case "move": return { add: [await labelId(creds, p.label ?? "Bots", f)], remove: ["INBOX"] };
  }
}

/** batchModify, 1000 at a time (Gmail's limit), telling how far it went. */
async function modify(creds: GoogleCredentials, ids: string[], add: string[], remove: string[], progress: (n: number) => void, f: typeof fetch) {
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    await gmailApi(creds, "/messages/batchModify", { method: "POST", body: JSON.stringify({ ids: chunk, addLabelIds: add, removeLabelIds: remove }) }, f);
    progress(i + chunk.length);
  }
}

// ── what was changed, to undo it (on this Mac) ──

type UndoEntry = { at: string; ids: string[]; add: string[]; remove: string[] };
export const undoPath = (dir = dataDir()) => join(dir, "gmail-undo.json");
function readUndo(path = undoPath()): Record<string, UndoEntry[]> {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return {}; }
}
function writeUndo(all: Record<string, UndoEntry[]>, path = undoPath()) {
  const cut = Date.now() - UNDO_DAYS * 86_400_000;
  const kept = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.filter((e) => Date.parse(e.at) > cut)] as const).filter(([, v]) => v.length));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(kept), { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

// ── the card ──

const planOf = (m: Message | undefined) => (m?.payload as { gmail_plan?: GmailPlan } | undefined)?.gmail_plan;

/** gmail_organize: counts what the search finds, shows the card. Nothing changes until the user tries it. */
export async function proposeOrganize(store: DataLayer, run: Run, bot: Bot, input: Record<string, unknown>, creds: GoogleCredentials, account: string | null,
                                      f: typeof fetch = fetch): Promise<string> {
  const query = String(input.query ?? "").trim().slice(0, 300);
  const action = String(input.action ?? "") as OrganizeAction;
  if (!query) return "Say which e-mails, as a Gmail search.";
  if (!(action in ACTION_WORDS)) return "action must be archive, move, label or mark_read. Deleting isn't possible here.";
  const label = action === "move" || action === "label" ? String(input.label ?? "").trim().slice(0, 80) : null;
  if ((action === "move" || action === "label") && !label) return "Say the label's name for move or label.";
  const { ids, more } = await searchIds(creds, query, MAX_EMAILS, f);
  if (!ids.length) return "No e-mails match that search: nothing to organize.";
  const sample = await Promise.all(ids.slice(0, 5).map(async (id) => {
    const m = await gmailApi(creds, `/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`, {}, f);
    const h = (n: string) => String(m?.payload?.headers?.find((x: any) => x.name.toLowerCase() === n)?.value ?? "");
    return { from: h("from").replace(/<[^>]+>/, "").trim().slice(0, 60), subject: h("subject").slice(0, 100) };
  }));
  const plan: GmailPlan = { query, action, label, account, why: String(input.why ?? "").trim().slice(0, 140), total: ids.length, capped: more, sample, status: "proposed", done: 0 };
  store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "widget",
    body: `${ACTION_WORDS[action](label)}: ${ids.length}${more ? "+" : ""} e-mails`,
    payload: { gmail_plan: plan, html: `<p>${ACTION_WORDS[action](label)}: ${ids.length} e-mails (${query}). Abra o Bots atualizado para testar e aplicar.</p>` },
    status: "done", client_id: null,
  } as never);
  return `Card shown: ${ids.length}${more ? "+" : ""} e-mails match. Nothing was changed yet: the user tries it on ${TEST_SIZE} first, then applies to the rest, and can undo. End your turn now with one short line.`;
}

/** The card's buttons (the apps set the status): try on 50, apply to the rest, undo. One at a time per card. */
export function watchGmailPlans(store: DataLayer, credsFor: (bot: string, account: string | null) => GoogleCredentials | null = (bot, account) => googleConnection(store, undefined, bot, account ?? undefined)?.creds ?? null,
                                path = undoPath(), f: typeof fetch = fetch) {
  const busy = new Set<string>();
  const set = (id: string, patch: Partial<GmailPlan>) => {
    const m = store.get("messages", id);
    const p = planOf(m);
    if (m && p) store.update("messages", id, { payload: { ...m.payload, gmail_plan: { ...p, ...patch } } } as never);
  };
  const run = async (m: Message, p: GmailPlan) => {
    const creds = m.author_bot_id ? credsFor(m.author_bot_id, p.account) : null;
    if (!creds) { set(m.id, { status: "failed", error: "O Google não está mais conectado para este Bot." }); return; }
    try {
      if (p.status === "undo_requested") {
        set(m.id, { status: "undoing", done: 0 });
        const entries = readUndo(path)[m.id] ?? [];
        let n = 0;
        // Back in reverse: what was added comes off, what was taken off goes back.
        for (const e of [...entries].reverse()) await modify(creds, e.ids, e.remove, e.add, (k) => set(m.id, { done: n + k }), f).then(() => { n += e.ids.length; });
        const all = readUndo(path); delete all[m.id]; writeUndo(all, path);
        set(m.id, { status: "undone", done: n });
        return;
      }
      const testing = p.status === "test_requested";
      set(m.id, { status: testing ? "testing" : "applying" });
      const { ids } = await searchIds(creds, p.query, testing ? TEST_SIZE : MAX_EMAILS, f);
      // Already done in the test (a label stays found by the same search): not counted twice.
      const before = new Set((readUndo(path)[m.id] ?? []).flatMap((e) => e.ids));
      const todo = ids.filter((id) => !before.has(id));
      const { add, remove } = await changes(creds, p, f);
      const base = testing ? 0 : p.done;
      await modify(creds, todo, add, remove, (k) => set(m.id, { done: base + k }), f);
      const all = readUndo(path);
      all[m.id] = [...(all[m.id] ?? []), { at: new Date().toISOString(), ids: todo, add, remove }];
      writeUndo(all, path);
      set(m.id, { status: testing ? "tested" : "applied", done: base + todo.length, undo_until: new Date(Date.now() + UNDO_DAYS * 86_400_000).toISOString() });
    } catch (e) {
      const why = (e as Error).message;
      set(m.id, { status: "failed", error: /insufficient|scope|403/i.test(why)
        ? "Falta a permissão de organizar o Gmail. Conecte o Google de novo em Conectar apps e tente outra vez."
        : `O Gmail não aceitou: ${why.slice(0, 200)}` });
    }
  };
  store.subscribe((c) => {
    if (c.table !== "messages" || c.op !== "upsert") return;
    const m = c.row as unknown as Message;
    const p = planOf(m);
    if (!p || busy.has(m.id) || !["test_requested", "apply_requested", "undo_requested"].includes(p.status)) return;
    busy.add(m.id);
    void run(m, p).finally(() => busy.delete(m.id));
  });
}
