// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Google (Gmail, Agenda, Drive) with your own OAuth app: the Mac app signs you in and leaves the
// refresh token in the connector secrets file on this Mac; botd turns it into access tokens and
// calls Google's APIs directly. Nothing goes through a third party.
//
// What the Bots can do (fewest scopes that do the job):
//   Gmail   search, read, save a draft (never send: you send it from Gmail)
//   Agenda  list events; create an event (asks you first)
//   Drive   search, read a file as text

import { readFile } from "node:fs/promises";
import type { DataLayer, Connector } from "./store.ts";
import { readSecrets, usableBy } from "./connectors.ts";
import { HOST } from "./platform.ts";

export type GoogleService = "gmail" | "calendar" | "drive";
export type GoogleCredentials = { client_id: string; client_secret: string; refresh_token: string; email?: string; shared?: boolean };

/**
 * The project's shared Google client (the google-oauth Edge Function holds its secret): for a
 * sign-in made through it (no secret on this Mac), fresh tokens come from there. main.ts sets it.
 */
type SharedRefresh = (refreshToken: string) => Promise<{ access_token?: string; expires_in?: number; error?: string; error_description?: string }>;
let sharedRefresh: SharedRefresh | null = null;
export function setSharedGoogle(fn: SharedRefresh | null) { sharedRefresh = fn; }

export const GOOGLE_SCOPES: Record<GoogleService, string[]> = {
  // modify: archive, label and mark as read in bulk (gmail-organize.ts); it can't delete for good.
  gmail: ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose", "https://www.googleapis.com/auth/gmail.modify"],
  calendar: ["https://www.googleapis.com/auth/calendar.events"],
  drive: ["https://www.googleapis.com/auth/drive.readonly"],
};

export type GoogleConnection = { connector: Connector; services: GoogleService[]; creds: GoogleCredentials };

/** Every Google account connected for this Bot, oldest first (more than one Gmail, Alex 20/10). */
export function googleConnections(store: DataLayer, secrets: Record<string, string> = readSecrets(), botId?: string): GoogleConnection[] {
  const out: GoogleConnection[] = [];
  for (const c of store.all("connectors").filter((x) => x.kind === "oauth" && x.provider === "google" && x.status === "connected")
    .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")))) {
    if (!usableBy(c, botId)) continue;
    let creds: GoogleCredentials | null = null;
    try { creds = JSON.parse(secrets[c.id] ?? "null"); } catch { creds = null; }
    if (!creds?.refresh_token || (!creds.client_id && !creds.shared)) continue;
    const services = ((c.config as { services?: string[] }).services ?? ["gmail", "calendar", "drive"])
      .filter((s): s is GoogleService => s === "gmail" || s === "calendar" || s === "drive");
    out.push({ connector: c, services, creds });
  }
  return out;
}

/** An account's name for the Bots: its e-mail, else the connector's name. */
export const googleAccountName = (g: GoogleConnection) => g.creds.email || g.connector.display_name;

/** The Google account to use: the one named in `account` (its e-mail, or part of it), else the first; null if none. */
export function googleConnection(store: DataLayer, secrets: Record<string, string> = readSecrets(), botId?: string, account?: unknown): GoogleConnection | null {
  const all = googleConnections(store, secrets, botId);
  const want = typeof account === "string" ? account.trim().toLowerCase() : "";
  return (want && all.find((g) => googleAccountName(g).toLowerCase() === want))
    || (want && all.find((g) => googleAccountName(g).toLowerCase().includes(want) || g.connector.display_name.toLowerCase().includes(want)))
    || all[0] || null;
}

/** Services any of its accounts cover (which tools to offer). */
export function googleServices(store: DataLayer, botId?: string): GoogleService[] {
  return [...new Set(googleConnections(store, undefined, botId).flatMap((g) => g.services))];
}

/** For the Bot's instructions, when there's more than one: which accounts, and how to pick. */
export function googleAccountsNote(store: DataLayer, botId?: string): string {
  const all = googleConnections(store, undefined, botId);
  if (all.length < 2) return "";
  return `More than one Google account is connected: ${all.map(googleAccountName).join(", ")}. Every gmail_*, calendar_* and drive_* tool (and an e-mail draft) takes account (the e-mail) to choose; without it, the first (${googleAccountName(all[0])}). When the user didn't say which, search all of them.`;
}

type Fetch = typeof fetch;
const tokens = new Map<string, { token: string; until: number }>();

export async function accessToken(creds: GoogleCredentials, f: Fetch = fetch): Promise<string> {
  const hit = tokens.get(creds.refresh_token);
  if (hit && hit.until > Date.now() + 60_000) return hit.token;
  let body: { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  let ok: boolean;
  if (creds.shared || !creds.client_secret) {
    if (!sharedRefresh) throw new Error("Google is connected through the project's shared sign-in, which needs botd signed in to Supabase");
    body = await sharedRefresh(creds.refresh_token);
    ok = !!body.access_token;
  } else {
    const res = await f("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: creds.client_id, client_secret: creds.client_secret, refresh_token: creds.refresh_token, grant_type: "refresh_token" }),
    });
    body = await res.json() as typeof body;
    ok = res.ok;
  }
  if (!ok || !body.access_token) {
    throw new Error(body.error === "invalid_grant"
      ? `the Google sign-in expired or was revoked; the user has to reconnect Google on the ${HOST} (Conectar apps)`
      : `Google refused the token (${body.error_description ?? body.error ?? "no token"})`);
  }
  tokens.set(creds.refresh_token, { token: body.access_token, until: Date.now() + (body.expires_in ?? 3600) * 1000 });
  return body.access_token;
}

async function api(creds: GoogleCredentials, url: string, init: RequestInit = {}, f: Fetch = fetch): Promise<any> {
  const token = await accessToken(creds, f);
  const res = await f(url, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) } });
  const text = await res.text();
  if (!res.ok) {
    let why = text.slice(0, 300);
    try { why = JSON.parse(text).error?.message ?? why; } catch { /* plain text */ }
    throw new Error(`Google ${res.status}: ${why}`);
  }
  return text ? (res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text) : null;
}

/** A Gmail call (path after users/me), for gmail-organize.ts. */
export const gmailApi = (creds: GoogleCredentials, path: string, init: RequestInit = {}, f: Fetch = fetch) =>
  api(creds, `https://gmail.googleapis.com/gmail/v1/users/me${path}`, init, f);

const b64url = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url").toString("utf8");
const header = (m: any, name: string) => m.payload?.headers?.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

/** The readable body of a Gmail message: text/plain if there is one, else HTML with tags stripped. */
export function messageText(payload: any): string {
  const parts: any[] = [];
  const walk = (p: any) => { if (!p) return; parts.push(p); (p.parts ?? []).forEach(walk); };
  walk(payload);
  const plain = parts.find((p) => p.mimeType === "text/plain" && p.body?.data);
  if (plain) return unb64(plain.body.data);
  const html = parts.find((p) => p.mimeType === "text/html" && p.body?.data);
  if (html) return unb64(html.body.data).replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  return "";
}

/** A draft as RFC 822, the way Gmail wants it. */
export function rfc822(to: string, subject: string, body: string, inReplyTo?: string, files: Array<{ name: string; mime: string; data: Buffer }> = []): string {
  if (files.length) {
    // With attachments: the text, then each file in base64 (lines of 76).
    const b = `bots-${Math.random().toString(36).slice(2)}`;
    const name = (n: string) => `=?UTF-8?B?${Buffer.from(n, "utf8").toString("base64")}?=`;
    return [
      `To: ${to}`, `Subject: ${name(subject)}`, "MIME-Version: 1.0",
      ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${inReplyTo}`] : []),
      `Content-Type: multipart/mixed; boundary="${b}"`, "",
      `--${b}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: 8bit", "", body,
      ...files.flatMap((f) => [`--${b}`, `Content-Type: ${f.mime}; name="${name(f.name)}"`, `Content-Disposition: attachment; filename="${name(f.name)}"`, "Content-Transfer-Encoding: base64", "",
        f.data.toString("base64").replace(/.{76}/g, "$&\r\n")]),
      `--${b}--`, "",
    ].join("\r\n");
  }
  const lines = [
    `To: ${to}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${inReplyTo}`] : []),
    "",
    body,
  ];
  return lines.join("\r\n");
}

/** Sends an e-mail from the user's Gmail (gmail.compose covers it): only for a draft the user approved on its card. */
export async function sendGmail(creds: GoogleCredentials, m: { to: string; subject: string; body: string; threadId?: string; inReplyTo?: string; files?: Array<{ name: string; path: string; mime: string }> }, f: Fetch = fetch): Promise<string> {
  const files = await Promise.all((m.files ?? []).map(async (x) => ({ name: x.name, mime: x.mime, data: await readFile(x.path) })));
  const raw = b64url(rfc822(m.to, m.subject, m.body, m.inReplyTo, files));
  const sent = await api(creds, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", body: JSON.stringify({ raw, ...(m.threadId ? { threadId: m.threadId } : {}) }) }, f);
  return `message id ${sent.id}`;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "\n[…cortado]" : s);

/** E-mails that match a Gmail search and arrived after a moment (newest first): for routines woken by e-mail. */
export async function gmailArrivals(creds: GoogleCredentials, query: string, after: Date, f: Fetch = fetch): Promise<Array<{ id: string; from: string; subject: string; snippet: string; date: string }>> {
  const G = "https://gmail.googleapis.com/gmail/v1/users/me";
  const q = `${query} after:${Math.floor(after.getTime() / 1000)}`.trim();
  const list = await api(creds, `${G}/messages?${new URLSearchParams({ q, maxResults: "10" })}`, {}, f);
  const ids: string[] = (list.messages ?? []).map((m: any) => m.id);
  return Promise.all(ids.map(async (id) => {
    const m = await api(creds, `${G}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`, {}, f);
    return { id, from: header(m, "From"), subject: header(m, "Subject"), snippet: String(m.snippet ?? ""), date: header(m, "Date") };
  }));
}

export type CalendarEvent = { id: string; summary: string; start: string; end: string; location: string; attendees: string[]; organizer: string; description: string; link: string; meet: string; declined: boolean; guests: boolean };

/** Timed events in the main calendar that start between two moments (all-day and cancelled ones
 *  left out): for routines that run N minutes before each meeting. */
export async function calendarUpcoming(creds: GoogleCredentials, from: Date, to: Date, f: Fetch = fetch): Promise<CalendarEvent[]> {
  const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "50" });
  const list = await api(creds, `https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`, {}, f);
  return (list.items ?? []).filter((e: any) => e.status !== "cancelled" && e.start?.dateTime).map((e: any) => {
    const people = (e.attendees ?? []) as any[];
    return {
      id: String(e.id), summary: String(e.summary ?? "(sem título)"), start: String(e.start.dateTime), end: String(e.end?.dateTime ?? ""),
      location: String(e.location ?? ""), organizer: String(e.organizer?.displayName ?? e.organizer?.email ?? ""),
      attendees: people.filter((a) => !a.resource).slice(0, 30).map((a) => `${a.displayName ? `${a.displayName} <${a.email}>` : a.email}${a.responseStatus === "accepted" ? " (confirmou)" : a.responseStatus === "declined" ? " (recusou)" : a.responseStatus === "tentative" ? " (talvez)" : ""}`),
      description: String(e.description ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 600),
      link: String(e.htmlLink ?? ""), meet: String(e.hangoutLink ?? ""),
      declined: people.some((a) => a.self && a.responseStatus === "declined"),
      guests: people.some((a) => !a.self && !a.resource),
    };
  });
}

export type DriveFile = { id: string; name: string; mimeType: string; createdTime: string; link: string; owner: string };

/** The files in a Drive folder, newest first (at most 100): for routines woken by a new file. */
export async function driveFolderFiles(creds: GoogleCredentials, folderId: string, f: Fetch = fetch): Promise<DriveFile[]> {
  const q = new URLSearchParams({ q: `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false`, orderBy: "createdTime desc", pageSize: "100",
    fields: "files(id,name,mimeType,createdTime,webViewLink,owners(displayName,emailAddress))", supportsAllDrives: "true", includeItemsFromAllDrives: "true" });
  const list = await api(creds, `https://www.googleapis.com/drive/v3/files?${q}`, {}, f);
  return (list.files ?? []).map((x: any) => ({ id: String(x.id), name: String(x.name ?? ""), mimeType: String(x.mimeType ?? ""), createdTime: String(x.createdTime ?? ""),
    link: String(x.webViewLink ?? ""), owner: String(x.owners?.[0]?.displayName ?? x.owners?.[0]?.emailAddress ?? "") }));
}

/** A folder by its address or id, else by its exact name: the one found, none, or several with that name. */
export async function driveFindFolder(creds: GoogleCredentials, folder: string, f: Fetch = fetch): Promise<{ id: string; name: string } | null | "several"> {
  const D = "https://www.googleapis.com/drive/v3/files";
  const id = /\/folders\/([\w-]{10,})/.exec(folder)?.[1] ?? (/^[\w-]{20,}$/.test(folder) ? folder : null);
  if (id) {
    const meta = await api(creds, `${D}/${encodeURIComponent(id)}?fields=id,name,mimeType&supportsAllDrives=true`, {}, f);
    return meta?.mimeType === "application/vnd.google-apps.folder" ? { id: String(meta.id), name: String(meta.name) } : null;
  }
  const q = new URLSearchParams({ q: `mimeType = 'application/vnd.google-apps.folder' and name = '${folder.replace(/'/g, "\\'")}' and trashed = false`, pageSize: "5", fields: "files(id,name)",
    supportsAllDrives: "true", includeItemsFromAllDrives: "true" });
  const list = await api(creds, `${D}?${q}`, {}, f);
  const found = (list.files ?? []) as Array<{ id: string; name: string }>;
  return found.length === 1 ? { id: found[0].id, name: found[0].name } : found.length ? "several" : null;
}

/** Runs one Google tool and returns text for the Bot. Never throws. */
export async function googleTool(name: string, input: Record<string, unknown>, creds: GoogleCredentials, f: Fetch = fetch): Promise<string> {
  const G = "https://gmail.googleapis.com/gmail/v1/users/me";
  const C = "https://www.googleapis.com/calendar/v3/calendars/primary";
  const D = "https://www.googleapis.com/drive/v3";
  try {
    switch (name) {
      case "gmail_search": {
        const max = Math.min(Number(input.max) || 10, 25);
        const list = await api(creds, `${G}/messages?${new URLSearchParams({ q: String(input.query ?? ""), maxResults: String(max) })}`, {}, f);
        const ids: string[] = (list.messages ?? []).map((m: any) => m.id);
        if (!ids.length) return "No e-mails match.";
        const rows = await Promise.all(ids.map(async (id) => {
          const m = await api(creds, `${G}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`, {}, f);
          return `[${id}] ${header(m, "Date")} · ${header(m, "From")}\n  ${header(m, "Subject")}\n  ${m.snippet ?? ""}`;
        }));
        return rows.join("\n");
      }
      case "gmail_read": {
        const m = await api(creds, `${G}/messages/${encodeURIComponent(String(input.id))}?format=full`, {}, f);
        return `From: ${header(m, "From")}\nTo: ${header(m, "To")}\nDate: ${header(m, "Date")}\nSubject: ${header(m, "Subject")}\nMessage-ID: ${header(m, "Message-ID")}\n\n${clip(messageText(m.payload), 20000)}`;
      }
      case "gmail_create_draft": {
        const raw = b64url(rfc822(String(input.to ?? ""), String(input.subject ?? ""), String(input.body ?? ""), input.in_reply_to ? String(input.in_reply_to) : undefined));
        const thread = input.thread_id ? { threadId: String(input.thread_id) } : {};
        const d = await api(creds, `${G}/drafts`, { method: "POST", body: JSON.stringify({ message: { raw, ...thread } }) }, f);
        return `Draft saved in Gmail (id ${d.id}). It was NOT sent: tell the user it's in their Gmail drafts to review and send.`;
      }
      case "calendar_list": {
        const from = input.from ? new Date(String(input.from)) : new Date();
        const to = input.to ? new Date(String(input.to)) : new Date(from.getTime() + 7 * 86400_000);
        const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: String(Math.min(Number(input.max) || 25, 50)) });
        const list = await api(creds, `${C}/events?${q}`, {}, f);
        const items = (list.items ?? []).map((e: any) => `${e.start?.dateTime ?? e.start?.date} → ${e.end?.dateTime ?? e.end?.date} · ${e.summary ?? "(sem título)"}${e.location ? ` · ${e.location}` : ""}`);
        return items.length ? items.join("\n") : "No events in that period.";
      }
      case "calendar_create_event": {
        const when = (v: unknown) => (String(v).length <= 10 ? { date: String(v) } : { dateTime: new Date(String(v)).toISOString() });
        const attendees = Array.isArray(input.attendees) ? input.attendees.map((a) => ({ email: String(a) })) : undefined;
        const e = await api(creds, `${C}/events`, { method: "POST", body: JSON.stringify({
          summary: String(input.summary ?? ""), description: input.description ? String(input.description) : undefined,
          start: when(input.start), end: when(input.end ?? input.start), ...(attendees ? { attendees } : {}),
        }) }, f);
        return `Event created: ${e.summary} (${e.start?.dateTime ?? e.start?.date}). Link: ${e.htmlLink}`;
      }
      case "drive_search": {
        const words = String(input.query ?? "").replace(/'/g, "\\'");
        const q = new URLSearchParams({ q: `fullText contains '${words}' and trashed = false`, pageSize: String(Math.min(Number(input.max) || 10, 25)), fields: "files(id,name,mimeType,modifiedTime,webViewLink)" });
        const list = await api(creds, `${D}/files?${q}`, {}, f);
        const files = (list.files ?? []).map((x: any) => `[${x.id}] ${x.name} · ${x.mimeType} · ${x.modifiedTime}\n  ${x.webViewLink}`);
        return files.length ? files.join("\n") : "No files match.";
      }
      case "drive_read": {
        const id = encodeURIComponent(String(input.id));
        const meta = await api(creds, `${D}/files/${id}?fields=name,mimeType`, {}, f);
        const exportAs: Record<string, string> = {
          "application/vnd.google-apps.document": "text/plain",
          "application/vnd.google-apps.spreadsheet": "text/csv",
          "application/vnd.google-apps.presentation": "text/plain",
        };
        const url = exportAs[meta.mimeType] ? `${D}/files/${id}/export?mimeType=${encodeURIComponent(exportAs[meta.mimeType])}`
          : /^text\/|json|csv|xml/.test(meta.mimeType) ? `${D}/files/${id}?alt=media` : null;
        if (!url) return `${meta.name} is ${meta.mimeType}; only Google Docs, Sheets, Slides and text files can be read as text.`;
        const text = await api(creds, url, {}, f);
        return `${meta.name}\n\n${clip(typeof text === "string" ? text : JSON.stringify(text), 20000)}`;
      }
      case "gmail_organize": return "gmail_organize needs the chat (it shows a card).";
      default: return `Unknown Google tool ${name}.`;
    }
  } catch (e) {
    return `Google failed: ${(e as Error).message}`;
  }
}

/** Organizing many e-mails at once (gmail-organize.ts): it only proposes, on a card. */
export const ORGANIZE_TOOL = {
  name: "gmail_organize",
  description: "Organize many e-mails at once in the user's Gmail: archive, move to a label, add a label, or mark as read everything a Gmail search finds " +
    "(e.g. \"category:promotions older_than:30d\"). It never deletes. It shows the user a card with the count and examples; they try it on 50, then apply to the rest, " +
    "and can undo for 30 days. Use one card per kind of e-mail; end your turn after it.",
  inputSchema: { type: "object", properties: {
    query: { type: "string", description: "Gmail search syntax" },
    action: { type: "string", enum: ["archive", "move", "label", "mark_read"] },
    label: { type: "string", description: "For move and label: the label's name (created if it doesn't exist)" },
    why: { type: "string", description: "One short line for the user: what these e-mails are" },
  }, required: ["query", "action"] },
};

/** Tool definitions the botd MCP server offers, per service. */
export const GOOGLE_TOOLS: Record<GoogleService, Array<{ name: string; description: string; inputSchema: object }>> = {
  gmail: [
    { name: "gmail_search", description: "Search the user's Gmail with Gmail search syntax (from:, subject:, newer_than:7d, is:unread…). Returns ids, senders, subjects and snippets.",
      inputSchema: { type: "object", properties: { query: { type: "string" }, max: { type: "number", maximum: 25 } }, required: ["query"] } },
    { name: "gmail_read", description: "Read one e-mail by id (from gmail_search): headers and text.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
    { name: "gmail_create_draft", description: "Save a draft in the user's Gmail (never sends). For a reply, pass thread_id and in_reply_to (the Message-ID).",
      inputSchema: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" }, thread_id: { type: "string" }, in_reply_to: { type: "string" } }, required: ["to", "subject", "body"] } },
    ORGANIZE_TOOL,
  ],
  calendar: [
    { name: "calendar_list", description: "List events in the user's main Google Calendar between from and to (ISO dates; default: the next 7 days).",
      inputSchema: { type: "object", properties: { from: { type: "string" }, to: { type: "string" }, max: { type: "number" } } } },
    { name: "calendar_create_event", description: "Create an event in the user's main Google Calendar. start/end as ISO date-time with offset, or YYYY-MM-DD for all day. The user approves it first.",
      inputSchema: { type: "object", properties: { summary: { type: "string" }, start: { type: "string" }, end: { type: "string" }, description: { type: "string" }, attendees: { type: "array", items: { type: "string" } } }, required: ["summary", "start"] } },
  ],
  drive: [
    { name: "drive_search", description: "Search the user's Google Drive by words in the files.",
      inputSchema: { type: "object", properties: { query: { type: "string" }, max: { type: "number" } }, required: ["query"] } },
    { name: "drive_read", description: "Read a Drive file as text by id (Docs, Sheets as CSV, Slides, text files).",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  ],
};
// Every tool takes which account to use, when there are several (ignored with one).
for (const t of Object.values(GOOGLE_TOOLS).flat()) {
  const s = t.inputSchema as { properties: Record<string, unknown> };
  s.properties.account = { type: "string", description: "Which Google account (its e-mail), when more than one is connected; the first if left out." };
}
export const GOOGLE_TOOL_NAMES = new Set(Object.values(GOOGLE_TOOLS).flat().map((t) => t.name));
/** Tools that change something the user didn't review: they go through an approval card. */
export const GOOGLE_ASK = new Set(["calendar_create_event"]);
