// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Routines that start from the calendar, a Drive folder or a Notion page, like the ones woken by an
// e-mail: botd looks every so often (no model, nothing spent while nothing happens) and each new
// thing becomes a queued history row with what happened, which fires the routine once.
//
//   calendar  N minutes before each meeting in the main Google Calendar (once per event and time)
//   drive     a new file in a Drive folder (by id; the first look only learns what's there)
//   notion    a Notion page or database changed (its last edit, or its content, through the
//             Notion app connected in Conectar aplicativos; the first look only learns it)
//
// When a look can't happen for a reason the user has to fix (Google without the Agenda or the
// Drive, a Notion login that expired, a folder that doesn't exist), the routine says so once in
// the Bot's chat and in its card (trigger_config.problem), instead of failing quietly.

import { createHash } from "node:crypto";
import type { Bot, DataLayer, Routine } from "./store.ts";
import { googleConnection, googleConnections, googleAccountName, calendarUpcoming, driveFolderFiles, driveFindFolder, type GoogleConnection } from "./google.ts";
import { httpEndpoint, readSecrets, usableBy } from "./connectors.ts";
import { callConnectorTool } from "./send.ts";

export const WATCH_TRIGGERS = ["calendar", "drive", "notion"] as const;
export type WatchTrigger = typeof WATCH_TRIGGERS[number];

/** How often botd looks: the calendar every minute (the time matters), Drive every 2, Notion every 5 (its limits are tight). */
export const WATCH_EVERY_MS: Record<WatchTrigger, number> = { calendar: 60_000, drive: 2 * 60_000, notion: 5 * 60_000 };

export type CalendarInput = { minutes_before?: unknown; account?: unknown; query?: unknown; with_guests?: unknown };
export type DriveInput = { folder?: unknown; account?: unknown };
export type NotionInput = { page?: unknown; title?: unknown; account?: unknown };

const RECONNECT_GOOGLE = (what: string) => `o Google desta conta não deu acesso ${what}. Reconecte o Google em Conectar aplicativos com ${what === "à Agenda" ? "a Agenda" : "o Drive"} marcado.`;

/** The Notion app connected for this Bot (the one named in `account`, else the first). */
export function notionConnector(store: DataLayer, botId: string, account?: unknown) {
  const all = store.all("connectors").filter((c) => c.kind === "mcp" && c.status === "connected" && usableBy(c, botId)
    && (c.catalog_id === "notion" || c.provider === "notion" || /mcp\.notion\.com/.test(String(c.config?.url ?? c.url ?? ""))));
  const want = typeof account === "string" ? account.trim().toLowerCase() : "";
  return (want && all.find((c) => c.display_name.toLowerCase().includes(want))) || all[0] || null;
}

/** The new kinds of create_routine: checks what it needs is connected, then stores the routine. */
export function createWatchRoutine(store: DataLayer, bot: Bot, name: string, instructions: string,
  input: { calendar?: CalendarInput; drive?: DriveInput; notion?: NotionInput }, secrets: Record<string, string> = readSecrets()): string {
  const base = { bot_id: bot.id, name, cron: "", timezone: store.settings().timezone, instructions, enabled: true, next_run_at: null, last_run_at: null };
  const accountOf = (g: GoogleConnection) => googleConnections(store, secrets, bot.id).length > 1 ? { account: googleAccountName(g) } : {};
  if (input.calendar) {
    const c = input.calendar;
    const minutes = Math.round(Number(c.minutes_before ?? 15));
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 24 * 60) return "Refused: calendar.minutes_before is between 1 and 1440.";
    const g = googleConnection(store, secrets, bot.id, c.account);
    if (!g) return "Refused: Google isn't connected for you. Ask the user to connect Google (with Agenda) in the app (Conectar aplicativos), then try again.";
    if (!g.services.includes("calendar")) return `Refused: the Google account ${googleAccountName(g)} is connected without Agenda. Ask the user to reconnect Google in Conectar aplicativos with Agenda turned on, then try again.`;
    const query = String(c.query ?? "").trim().slice(0, 100);
    const r = store.insert("routines", { ...base, trigger: "calendar", trigger_config: { minutes_before: minutes, ...(query ? { query } : {}), ...(c.with_guests ? { with_guests: true } : {}),
      since: new Date().toISOString(), fired: [], ...accountOf(g) } } as never) as Routine;
    return `Routine created [${r.id.slice(0, 8)}] "${name}": runs ${minutes} minutes before each ${c.with_guests ? "meeting with other people" : "event"} in Google Calendar${query ? ` whose title has "${query}"` : ""} (once per event, from now on). Tell the user in one line.`;
  }
  if (input.drive) {
    const folder = String(input.drive.folder ?? "").trim().slice(0, 300);
    if (!folder) return "Refused: drive.folder is the folder's link (drive.google.com/drive/folders/…), its id or its exact name.";
    const g = googleConnection(store, secrets, bot.id, input.drive.account);
    if (!g) return "Refused: Google isn't connected for you. Ask the user to connect Google (with Drive) in the app (Conectar aplicativos), then try again.";
    if (!g.services.includes("drive")) return `Refused: the Google account ${googleAccountName(g)} is connected without Drive. Ask the user to reconnect Google in Conectar aplicativos with Drive turned on, then try again.`;
    const r = store.insert("routines", { ...base, trigger: "drive", trigger_config: { folder, folder_name: folderLabel(folder), seen: [], primed: false, ...accountOf(g) } } as never) as Routine;
    return `Routine created [${r.id.slice(0, 8)}] "${name}": runs on each new file in the Drive folder "${folderLabel(folder)}" (checked every 2 minutes; files already there don't count). If the folder can't be found, the routine says so in this chat. Tell the user in one line.`;
  }
  if (input.notion) {
    const page = String(input.notion.page ?? "").trim().slice(0, 500);
    if (!page) return "Refused: notion.page is the page's or database's link (or id), from the Notion tools.";
    const c = notionConnector(store, bot.id, input.notion.account);
    if (!c) return "Refused: Notion isn't connected for you. Ask the user to connect Notion in the app (Conectar aplicativos), then try again.";
    const title = String(input.notion.title ?? "").trim().slice(0, 120);
    const r = store.insert("routines", { ...base, trigger: "notion", trigger_config: { page, ...(title ? { title } : {}), connector_id: c.id } } as never) as Routine;
    return `Routine created [${r.id.slice(0, 8)}] "${name}": runs when "${title || page}" changes in Notion (checked every 5 minutes, from now on). Tell the user in one line.`;
  }
  return "Refused: nothing to watch.";
}

/** "Contratos", or "a pasta do link" for an address. */
function folderLabel(folder: string) {
  return /^https?:|^[\w-]{20,}$/.test(folder) ? "pasta do link" : folder;
}

/** For list_routines. */
export function watchWhen(r: Routine): string | null {
  const c = (r.trigger_config ?? {}) as Record<string, any>;
  if (r.trigger === "calendar") return `${c.minutes_before} min before each ${c.with_guests ? "meeting with guests" : "event"} in Google Calendar${c.query ? ` titled "${c.query}"` : ""}`;
  if (r.trigger === "drive") return `on each new file in Drive folder "${c.folder_name ?? c.folder}"`;
  if (r.trigger === "notion") return `when "${c.title ?? c.page}" changes in Notion`;
  return null;
}

/** The prompt line of a run woken by one of these. */
export function watchPrompt(name: string, ev: Record<string, unknown>, facts: string, body: string): string | null {
  // The invite's title and the page's name are other people's words: only in the facts (already in the envelope), not in the header.
  if (ev.source === "calendar") return `[Rotina "${name}": uma reunião começa em ${Number(ev.minutes_before) || ""} min (calendar_list lê a agenda)]\n${facts}\n\n${body}`;
  if (ev.source === "drive") return `[Rotina "${name}": chegou um arquivo novo no Drive, na pasta que ela acompanha (drive_read com o id lê)]\n${facts}\n\n${body}`;
  if (ev.source === "notion") return `[Rotina "${name}": mudou no Notion a página que ela acompanha (as ferramentas do Notion leem a página inteira)]\n${facts}\n\n${body}`;
  return null;
}

// ───────── looking ─────────

export type WatchDeps = {
  google: (botId: string, account?: string) => GoogleConnection | null;
  calendar: typeof calendarUpcoming;
  driveFiles: typeof driveFolderFiles;
  driveFolder: typeof driveFindFolder;
  /** The Notion connector's address and token, or null without a usable login. */
  notion: (connectorId: string) => { url: string; headers: Record<string, string> } | null;
  notionCall: (end: { url: string; headers: Record<string, string> }, tool: string, args: Record<string, unknown>) => Promise<string>;
};

export function defaultWatchDeps(store: DataLayer): WatchDeps {
  return {
    google: (botId, account) => googleConnection(store, undefined, botId, account),
    calendar: calendarUpcoming, driveFiles: driveFolderFiles, driveFolder: driveFindFolder,
    notion: (id) => { const c = store.get("connectors", id); return c && c.status === "connected" ? httpEndpoint(c, readSecrets()[c.id]) : null; },
    notionCall: (end, tool, args) => callConnectorTool(end.url, end.headers, tool, args, fetch, 60_000),
  };
}

const cfgOf = (store: DataLayer, id: string) => ({ ...((store.get("routines", id)?.trigger_config ?? {}) as Record<string, any>) });
const save = (store: DataLayer, id: string, patch: Record<string, unknown>) => store.update("routines", id, { trigger_config: { ...cfgOf(store, id), ...patch } } as never);
const queue = (store: DataLayer, r: Routine, at: string, event: Record<string, unknown>) =>
  store.insert("routine_runs", { routine_id: r.id, run_id: null, scheduled_for: at, is_test: false, status: "queued", summary: null, event } as never);

/** Says once (chat and card) what the user has to fix for this routine to keep looking; null clears it. */
/** Apps a routine's problem can be fixed by reconnecting: the chat shows that app's Reconectar card. */
const RECONNECT_APPS: Record<string, string> = { google: "Google", notion: "Notion" };
const DAY = 24 * 60 * 60_000;

/**
 * Says once in the Bot's chat that a routine can't look, and again only when the problem changes. When an app
 * fixes it (it disconnected, its login expired), the chat gets that app's card with Reconectar instead of a line
 * that only names the place, and at most once a day for each routine, even if the app comes and goes
 * (painel de ideias, 26/10).
 */
export function reportProblem(store: DataLayer, r: Routine, problem: string | null, app?: keyof typeof RECONNECT_APPS, now = Date.now()) {
  const cfg = cfgOf(store, r.id);
  if ((cfg.problem ?? null) === problem) return;
  if (!problem) { const { problem: _gone, ...rest } = cfg; store.update("routines", r.id, { trigger_config: rest } as never); return; }
  const recent = app && cfg.reconnect_at && now - Date.parse(cfg.reconnect_at) < DAY;
  save(store, r.id, { problem, ...(app && !recent ? { reconnect_at: new Date(now).toISOString() } : {}) });
  if (recent) return;
  const conv = store.all("conversations").find((c) => c.kind === "direct" && c.bot_ids.includes(r.bot_id));
  if (!conv) return;
  const body = `A rotina “${r.name}” não conseguiu olhar: ${problem}`;
  if (app) store.insert("messages", { conversation_id: conv.id, author_kind: "system", author_bot_id: null, kind: "connector_card", status: "done", client_id: null,
    body, payload: { catalog_id: app, name: RECONNECT_APPS[app], reconnect: true, routine_id: r.id } } as never);
  else store.insert("messages", { conversation_id: conv.id, author_kind: "system", author_bot_id: null, kind: "status", status: "done", client_id: null, body, payload: {} } as never);
}

/** A Google failure the user has to fix, in words; null for one that passes by itself (network). */
function googleProblem(e: Error, what: "à Agenda" | "ao Drive"): string | null {
  const m = e.message;
  if (/insufficient.*scope|scope.*insufficient|ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficientPermissions/i.test(m)) return RECONNECT_GOOGLE(what);
  if (/expired or was revoked|invalid_grant/i.test(m)) return "o login do Google expirou. Reconecte o Google em Conectar aplicativos.";
  if (/^Google 404/.test(m)) return what === "ao Drive" ? "a pasta não existe mais no Drive (ou não está mais compartilhada com você)." : null;
  return null;
}

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Each calendar routine: the events starting soon; one whose time to run came fires once. */
export async function checkCalendar(store: DataLayer, deps: WatchDeps, now = new Date()) {
  for (const r of store.all("routines")) {
    if (r.trigger !== "calendar" || !r.enabled) continue;
    const cfg = (r.trigger_config ?? {}) as Record<string, any>;
    const g = deps.google(r.bot_id, cfg.account);
    if (!g) { reportProblem(store, r, "o Google não está conectado. Conecte o Google (com a Agenda) em Conectar aplicativos.", "google"); continue; }
    if (!g.services.includes("calendar")) { reportProblem(store, r, RECONNECT_GOOGLE("à Agenda"), "google"); continue; }
    const before = Math.max(1, Number(cfg.minutes_before) || 15) * 60_000;
    let events: Awaited<ReturnType<typeof calendarUpcoming>>;
    try { events = await deps.calendar(g.creds, now, new Date(now.getTime() + before + 2 * 60_000)); }
    catch (e) { const p = googleProblem(e as Error, "à Agenda"); if (p) reportProblem(store, r, p, /Reconecte/.test(p) ? "google" : undefined); continue; }
    reportProblem(store, r, null);
    const fired = new Set<string>(cfg.fired ?? []);
    const since = Date.parse(cfg.since ?? r.created_at ?? now.toISOString());
    let added = false;
    for (const e of events) {
      const start = Date.parse(e.start);
      const at = start - before;
      // Its time came (within the next look), the meeting hasn't started, and it wasn't already due when the routine was made.
      if (!(start > now.getTime() && at <= now.getTime() + 30_000 && at >= since - 60_000)) continue;
      if (e.declined || (cfg.with_guests && !e.guests)) continue;
      if (cfg.query && !plain(`${e.summary} ${e.description}`).includes(plain(String(cfg.query)))) continue;
      // Moved to another time: a new key, so it runs again before the new time.
      const key = `${e.id}@${e.start}`;
      if (fired.has(key)) continue;
      fired.add(key); added = true;
      queue(store, r, new Date(Math.max(at, now.getTime() - 60_000)).toISOString(), { source: "calendar", summary: e.summary, start: e.start, end: e.end,
        minutes_before: Math.round(before / 60_000), location: e.location, organizer: e.organizer, attendees: e.attendees, description: e.description, meet: e.meet, link: e.link, id: e.id });
    }
    if (added) save(store, r.id, { fired: [...fired].slice(-100) });
  }
}

/** Each Drive routine: the folder's files; one it hadn't seen fires once. The first look only learns them. */
export async function checkDrive(store: DataLayer, deps: WatchDeps) {
  for (const r of store.all("routines")) {
    if (r.trigger !== "drive" || !r.enabled) continue;
    const cfg = (r.trigger_config ?? {}) as Record<string, any>;
    const g = deps.google(r.bot_id, cfg.account);
    if (!g) { reportProblem(store, r, "o Google não está conectado. Conecte o Google (com o Drive) em Conectar aplicativos.", "google"); continue; }
    if (!g.services.includes("drive")) { reportProblem(store, r, RECONNECT_GOOGLE("ao Drive"), "google"); continue; }
    try {
      let folderId = cfg.folder_id as string | undefined, folderName = String(cfg.folder_name ?? cfg.folder);
      if (!folderId) {
        const found = await deps.driveFolder(g.creds, String(cfg.folder ?? ""));
        if (!found) { reportProblem(store, r, `não achei a pasta “${cfg.folder}” no Drive. Peça ao Bot para refazer a rotina com o link da pasta.`); continue; }
        if (found === "several") { reportProblem(store, r, `há mais de uma pasta “${cfg.folder}” no Drive. Peça ao Bot para refazer a rotina com o link da pasta certa.`); continue; }
        folderId = found.id; folderName = found.name;
        save(store, r.id, { folder_id: folderId, folder_name: folderName });
      }
      const files = (await deps.driveFiles(g.creds, folderId)).filter((f) => f.mimeType !== "application/vnd.google-apps.folder");
      reportProblem(store, r, null);
      const seen = new Set<string>(cfg.seen ?? []);
      const fresh = cfg.primed ? files.filter((f) => !seen.has(f.id)).reverse().slice(-5) : [];
      for (const f of fresh) queue(store, r, new Date().toISOString(), { source: "drive", folder: folderName, name: f.name, mime: f.mimeType, owner: f.owner, created: f.createdTime, link: f.link, id: f.id });
      // What's in the folder now is what's been seen (newest 100): a file can't arrive twice.
      if (!cfg.primed || fresh.length || files.some((f) => !seen.has(f.id))) save(store, r.id, { seen: files.map((f) => f.id), primed: true });
    } catch (e) { const p = googleProblem(e as Error, "ao Drive"); if (p) reportProblem(store, r, p, /Reconecte/.test(p) ? "google" : undefined); }
  }
}

/** What a Notion page says now, as a fingerprint: its last edit when the answer has one, else its text
 *  (without the addresses' signatures and times of day, which change on every read). */
export function notionDigest(text: string): { digest: string; edited: string | null; title: string | null } {
  const edited = /last[_ ]edited[_ ]time"?\s*[:=]\s*"?(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)/i.exec(text)?.[1] ?? null;
  const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? /"title"\s*:\s*"([^"]{1,120})"/.exec(text)?.[1] ?? null;
  const norm = text.replace(/(https?:\/\/[^\s?)"'<>]+)\?[^\s)"'<>]*/g, "$1").replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, "").replace(/\s+/g, " ").trim();
  return { digest: edited ?? createHash("sha256").update(norm).digest("hex").slice(0, 32), edited, title };
}

async function notionRead(deps: WatchDeps, end: { url: string; headers: Record<string, string> }, page: string): Promise<string> {
  let text: string;
  try { text = await deps.notionCall(end, "notion-fetch", { id: page }); }
  catch (e) {
    // An older or other Notion server names it plainly.
    if (!/unknown tool|tool not found|not found: notion-fetch|-32602/i.test((e as Error).message)) throw e;
    text = await deps.notionCall(end, "fetch", { id: page });
  }
  // A database: its rows don't come in the fetch; a search inside it shows what changed in them.
  const source = /collection:\/\/[\w-]+/.exec(text)?.[0];
  if (source) {
    try { text += "\n" + await deps.notionCall(end, "notion-search", { query: notionDigest(text).title ?? "*", data_source_url: source }); } catch { /* the page's own content is enough */ }
  }
  return text;
}

/** Each Notion routine: the page (or database) now; when it changed since the last look, it fires once. */
export async function checkNotion(store: DataLayer, deps: WatchDeps) {
  for (const r of store.all("routines")) {
    if (r.trigger !== "notion" || !r.enabled) continue;
    const cfg = (r.trigger_config ?? {}) as Record<string, any>;
    const end = cfg.connector_id ? deps.notion(cfg.connector_id) : null;
    if (!end) { reportProblem(store, r, "o Notion não está conectado (ou o login dele expirou). Reconecte o Notion em Conectar aplicativos.", "notion"); continue; }
    let text: string;
    try { text = await notionRead(deps, end, String(cfg.page)); }
    catch (e) {
      const m = (e as Error).message;
      if (/^401|unauthorized|invalid[_ ]token/i.test(m)) reportProblem(store, r, "o login do Notion expirou. Reconecte o Notion em Conectar aplicativos.", "notion");
      else if (/object_not_found|could not find|404/i.test(m)) reportProblem(store, r, "não achei a página no Notion (ela foi apagada, ou o Notion conectado não tem acesso a ela).");
      continue;
    }
    reportProblem(store, r, null);
    const now = notionDigest(text);
    if (!cfg.last) { save(store, r.id, { last: now.digest, ...(!cfg.title && now.title ? { title: now.title } : {}) }); continue; }
    if (now.digest === cfg.last) continue;
    const title = cfg.title ?? now.title ?? String(cfg.page);
    queue(store, r, new Date().toISOString(), { source: "notion", page: title, link: /^https?:/.test(cfg.page) ? cfg.page : "", id: /^https?:/.test(cfg.page) ? "" : cfg.page,
      edited: now.edited ?? "", excerpt: text.replace(/\s+/g, " ").trim().slice(0, 600) });
    save(store, r.id, { last: now.digest });
  }
}
