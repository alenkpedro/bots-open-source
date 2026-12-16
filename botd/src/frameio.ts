// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Frame.io (V4, through Adobe's sign-in) with your own Adobe app: the Mac app signs you in and
// leaves the refresh token in the connector secrets file on this Mac; botd turns it into access
// tokens and calls Frame.io's API directly. Nothing goes through a third party.
//
// What the Bots can do: browse (accounts → workspaces → projects → folders), search, and download
// originals: a file, a whole folder (with its subfolders), a version stack (its latest version),
// or what a link points at (a share link, a project link, an f.io short link). Downloads run in
// the background, several at a time, straight into the Bot's folder (Frame.io/…), and the files
// arrive in the chat when they're done, with a progress line meanwhile.

import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { DataLayer, Connector, Run, Bot, Message } from "./store.ts";
import { readSecrets, usableBy } from "./connectors.ts";
import { writeSecret } from "./secret-relay.ts";
import { HOST } from "./platform.ts";

export type FrameioCredentials = { client_id: string; client_secret: string; refresh_token: string; email?: string };
type Fetch = typeof fetch;

const IMS_TOKEN = "https://ims-na1.adobelogin.com/ims/token/v3";
const API = "https://api.frame.io/v4";
/** A download can't take everything: past this many files, ask for a smaller folder. */
export const MAX_FILES = 1000;
const PARALLEL = 4;

/** The connected Frame.io account, or null (not connected, not signed in, or off for this Bot). */
export function frameioConnection(store: DataLayer, secrets: Record<string, string> = readSecrets(), botId?: string):
  { connector: Connector; creds: FrameioCredentials } | null {
  const c = store.all("connectors").find((x) => x.kind === "oauth" && x.provider === "frameio" && x.status === "connected");
  if (!c || !usableBy(c, botId)) return null;
  let creds: FrameioCredentials | null = null;
  try { creds = JSON.parse(secrets[c.id] ?? "null"); } catch { creds = null; }
  return creds?.refresh_token && creds.client_id && creds.client_secret ? { connector: c, creds } : null;
}

const tokens = new Map<string, { token: string; until: number }>();

/** A fresh access token. Adobe may hand back a new refresh token: it replaces the old one on this Mac. */
export async function frameioToken(conn: { connector: Connector; creds: FrameioCredentials }, f: Fetch = fetch, save = writeSecret): Promise<string> {
  const { creds } = conn;
  const hit = tokens.get(creds.refresh_token);
  if (hit && hit.until > Date.now() + 60_000) return hit.token;
  const res = await f(IMS_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: creds.refresh_token, client_id: creds.client_id, client_secret: creds.client_secret }),
  });
  const body = await res.json().catch(() => ({})) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !body.access_token) {
    throw new Error(body.error === "invalid_grant" || res.status === 400
      ? `the Frame.io sign-in expired; the user has to sign in again on the ${HOST} (Conectar apps → Frame.io → Entrar de novo)`
      : `Adobe refused the token (${body.error_description ?? body.error ?? res.status})`);
  }
  if (body.refresh_token && body.refresh_token !== creds.refresh_token) {
    const next = { ...creds, refresh_token: body.refresh_token };
    try { save(conn.connector.id, JSON.stringify(next)); } catch { /* the old one still works for a while */ }
    tokens.delete(creds.refresh_token);
    creds.refresh_token = body.refresh_token;
  }
  // Adobe's expires_in is in seconds (older answers used milliseconds).
  const secs = (body.expires_in ?? 3600) > 100_000 ? (body.expires_in ?? 0) / 1000 : (body.expires_in ?? 3600);
  tokens.set(creds.refresh_token, { token: body.access_token, until: Date.now() + secs * 1000 });
  return body.access_token;
}

type Conn = { connector: Connector; creds: FrameioCredentials };
type Asset = { id: string; name: string; type: "file" | "folder" | "version_stack"; file_size?: number; parent_id?: string; created_at?: string; project_id?: string; root_folder_id?: string };

async function api(conn: Conn, path: string, init: RequestInit = {}, f: Fetch = fetch): Promise<any> {
  const url = path.startsWith("http") ? path : `${API}${path.startsWith("/v4") ? path.slice(3) : path}`;
  for (let attempt = 0; ; attempt++) {
    const res = await f(url, { ...init, headers: { authorization: `Bearer ${await frameioToken(conn, f)}`, ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) } });
    if (res.status === 429 && attempt < 5) { await new Promise((r) => setTimeout(r, (Number(res.headers.get("retry-after")) || 2 ** attempt) * 1000)); continue; }
    const text = await res.text();
    if (!res.ok) {
      let why = text.slice(0, 200);
      try { const e = JSON.parse(text); why = e.errors?.[0]?.detail ?? e.errors?.[0]?.title ?? e.message ?? why; } catch { /* plain text */ }
      throw Object.assign(new Error(`Frame.io ${res.status}: ${why}`), { status: res.status });
    }
    return text ? JSON.parse(text) : {};
  }
}

/** Every page of a list (links.next), up to `max` items. */
async function all(conn: Conn, path: string, max = MAX_FILES * 2, f: Fetch = fetch): Promise<any[]> {
  const out: any[] = [];
  let next: string | null = path + (path.includes("?") ? "&" : "?") + "page_size=100";
  while (next && out.length < max) {
    const page: { data?: any[]; links?: { next?: string | null } } = await api(conn, next, {}, f);
    out.push(...(page.data ?? []));
    next = page.links?.next ?? null;
  }
  return out;
}

const accountsCache = new Map<string, { at: number; ids: Array<{ id: string; name: string }> }>();
async function accounts(conn: Conn, f: Fetch = fetch) {
  const hit = accountsCache.get(conn.creds.refresh_token);
  if (hit && Date.now() - hit.at < 600_000) return hit.ids;
  const ids = (await all(conn, "/accounts", 50, f)).map((a: any) => ({ id: a.id, name: a.display_name ?? a.name ?? a.id }));
  accountsCache.set(conn.creds.refresh_token, { at: Date.now(), ids });
  return ids;
}

const size = (n: number) => n >= 1e9 ? `${(n / 1e9).toFixed(1).replace(".", ",")} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;
const line = (a: Asset) => `- ${a.type === "folder" ? "📁 " : a.type === "version_stack" ? "🗂 " : ""}${a.name}${a.file_size ? ` (${size(a.file_size)})` : ""} [${a.type} ${a.id}]`;

/** frameio_browse: no id → accounts, workspaces and projects; a project or folder id → what's inside. */
export async function frameioBrowse(conn: Conn, input: { id?: unknown; account_id?: unknown }, f: Fetch = fetch): Promise<string> {
  const accs = await accounts(conn, f);
  const id = String(input.id ?? "").trim();
  if (!id) {
    const out: string[] = [];
    for (const a of accs) {
      out.push(`Account ${a.name} [account ${a.id}]`);
      for (const w of await all(conn, `/accounts/${a.id}/workspaces`, 200, f)) {
        out.push(`  Workspace ${w.name} [workspace ${w.id}]`);
        for (const p of await all(conn, `/accounts/${a.id}/workspaces/${w.id}/projects`, 500, f)) out.push(`    - ${p.name} [project ${p.id}]`);
      }
    }
    return out.join("\n") || "No Frame.io accounts.";
  }
  for (const a of input.account_id ? [{ id: String(input.account_id), name: "" }] : accs) {
    const folder = await rootOrFolder(conn, a.id, id, f);
    if (!folder) continue;
    const kids: Asset[] = await all(conn, `/accounts/${a.id}/folders/${folder.id}/children`, 500, f);
    return `${folder.name} [folder ${folder.id}, account ${a.id}] has ${kids.length} items:\n` + kids.map(line).join("\n");
  }
  return `Nothing with id ${id} in the user's Frame.io accounts.`;
}

/** A project id (its root folder) or a folder id, as a folder; null if it's neither in this account. */
async function rootOrFolder(conn: Conn, account: string, id: string, f: Fetch): Promise<{ id: string; name: string } | null> {
  try { const p = (await api(conn, `/accounts/${account}/projects/${id}`, {}, f)).data; return { id: p.root_folder_id, name: p.name }; } catch { /* not a project */ }
  try { const d = (await api(conn, `/accounts/${account}/folders/${id}`, {}, f)).data; return { id: d.id, name: d.name }; } catch { return null; }
}

/** frameio_search: by words, in every account. */
export async function frameioSearch(conn: Conn, input: { query?: unknown }, f: Fetch = fetch): Promise<string> {
  const query = String(input.query ?? "").trim();
  if (!query) return "Say what to search for.";
  const out: string[] = [];
  for (const a of await accounts(conn, f)) {
    const res = await api(conn, `/accounts/${a.id}/search`, { method: "POST", body: JSON.stringify({ data: { engine: "lexical", query } }) }, f).catch(() => ({ data: [] }));
    for (const r of (res.data ?? []).slice(0, 30)) {
      const x = r.asset ?? r.data ?? r;
      out.push(`- ${x.name ?? "?"} [${x.type ?? r.type ?? "?"} ${x.id ?? r.id}${a.id ? `, account ${a.id}` : ""}]`);
    }
  }
  return out.length ? out.join("\n") : `Nothing found for "${query}".`;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** What a link or id points at: [account, what, id] tries, most specific first. */
export async function resolveTarget(conn: Conn, target: string, f: Fetch = fetch): Promise<{ account: string; kind: "share" | "folder" | "file" | "version_stack"; id: string; name: string } | null> {
  let text = target.trim();
  // f.io short links (and other redirects): where they lead.
  if (/^https?:\/\/(f\.io|fio\.co)\//i.test(text)) {
    const res = await f(text, { redirect: "manual" }).catch(() => null);
    text = res?.headers.get("location") ?? text;
  }
  const ids = [...new Set(text.match(UUID) ?? [])].map((s) => s.toLowerCase());
  if (!ids.length) return null;
  const accs = await accounts(conn, f);
  const share = /\/(share|reviews?|presentations?)\/([0-9a-f-]{36})/i.exec(text)?.[2]?.toLowerCase();
  for (const a of accs) {
    if (share) {
      try { const s = (await api(conn, `/accounts/${a.id}/shares/${share}`, {}, f)).data; return { account: a.id, kind: "share", id: share, name: s.name ?? "Compartilhamento" }; } catch { /* another account */ }
    }
    for (const id of [...ids].reverse()) {
      for (const [kind, path] of [["file", "files"], ["version_stack", "version_stacks"], ["folder", "folders"]] as const) {
        try { const d = (await api(conn, `/accounts/${a.id}/${path}/${id}`, {}, f)).data; return { account: a.id, kind, id, name: d.name }; } catch { /* not this kind */ }
      }
      const root = await rootOrFolder(conn, a.id, id, f);
      if (root) return { account: a.id, kind: "folder", id: root.id, name: root.name };
    }
  }
  return null;
}

type Planned = { account: string; id: string; name: string; rel: string; size: number };

/** Everything to download under a target: files with their place (subfolders kept). */
async function plan(conn: Conn, t: NonNullable<Awaited<ReturnType<typeof resolveTarget>>>, allVersions: boolean, f: Fetch): Promise<Planned[]> {
  const out: Planned[] = [];
  const latest = async (stack: string): Promise<Asset[]> => {
    const versions: Asset[] = await all(conn, `/accounts/${t.account}/version_stacks/${stack}/children`, 200, f);
    const sorted = versions.filter((v) => v.type === "file").sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)));
    return allVersions ? sorted : sorted.slice(0, 1);
  };
  const add = (a: Asset, dir: string) => out.push({ account: t.account, id: a.id, name: a.name, rel: join(dir, a.name), size: a.file_size ?? 0 });
  const walk = async (items: Asset[], dir: string) => {
    for (const a of items) {
      if (out.length >= MAX_FILES) return;
      if (a.type === "file") add(a, dir);
      else if (a.type === "version_stack") {
        const vs = await latest(a.id);
        vs.forEach((v, i) => add(allVersions ? { ...v, name: `v${vs.length - i} ${v.name}` } : v, allVersions ? join(dir, a.name) : dir));
      } else if (a.type === "folder") await walk(await all(conn, `/accounts/${t.account}/folders/${a.id}/children`, MAX_FILES, f), join(dir, a.name));
    }
  };
  if (t.kind === "file") {
    const d = (await api(conn, `/accounts/${t.account}/files/${t.id}`, {}, f)).data;
    add(d, "");
  } else if (t.kind === "version_stack") {
    for (const v of await latest(t.id)) add(v, "");
  } else if (t.kind === "share") {
    await walk(await all(conn, `/accounts/${t.account}/shares/${t.id}/assets`, MAX_FILES, f), t.name);
  } else {
    await walk(await all(conn, `/accounts/${t.account}/folders/${t.id}/children`, MAX_FILES, f), t.name);
  }
  return out;
}

const safe = (p: string) => p.split(/[\\/]/).map((s) => s.replace(/[\0:*?"<>|]/g, "_").replace(/^\.+$/, "_").trim() || "_").join("/");

/** One original, streamed to disk (via a temporary file outside the Bot's folder). */
async function downloadOne(conn: Conn, p: Planned, dest: string, tmpDir: string, f: Fetch): Promise<number> {
  if (existsSync(dest) && p.size && statSync(dest).size === p.size) return 0; // already here (an earlier download)
  const file = (await api(conn, `/accounts/${p.account}/files/${p.id}?include=media_links.original`, {}, f)).data;
  const url = file?.media_links?.original?.download_url;
  if (!url) throw new Error(`${p.name}: Frame.io didn't give a download link (no permission to download, or still uploading)`);
  const res = await f(url);
  if (!res.ok || !res.body) throw new Error(`${p.name}: download failed (${res.status})`);
  mkdirSync(tmpDir, { recursive: true });
  const tmp = join(tmpDir, `${p.id}${extname(p.name)}`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(tmp));
  mkdirSync(dirname(dest), { recursive: true });
  renameSync(tmp, dest);
  return statSync(dest).size;
}

const MIME: Record<string, string> = { ".mp4": "video/mp4", ".mov": "video/quicktime", ".mxf": "application/mxf", ".m4v": "video/x-m4v", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".pdf": "application/pdf" };

/**
 * frameio_download: plans what's under the target, answers at once ("12 files, 8,4 GB"), and
 * downloads in the background; a progress line in the chat, the files as cards when done
 * (up to 20; past that, one line with where they are).
 */
export async function frameioDownload(store: DataLayer, conn: Conn, run: Run, bot: Bot, workspace: string, input: { target?: unknown; all_versions?: unknown; into?: unknown }, f: Fetch = fetch): Promise<string> {
  const target = String(input.target ?? "").trim();
  if (!target) return "Pass a Frame.io link (share, project or f.io) or an id from frameio_browse / frameio_search.";
  const t = await resolveTarget(conn, target, f);
  if (!t) return "Couldn't find that in the user's Frame.io accounts. Check the link, or use frameio_browse to find the folder.";
  const files = await plan(conn, t, input.all_versions === true, f);
  if (!files.length) return `${t.name} has no files to download.`;
  const base = safe(String(input.into ?? "").trim() || "Frame.io");
  const total = files.reduce((n, x) => n + x.size, 0);
  const status = store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status", status: "done", client_id: null,
    body: `Baixando do Frame.io: 0 de ${files.length} (${size(total)})`, payload: { frameio: true },
  } as never) as Message;
  void (async () => {
    let done = 0, bytes = 0, last = 0;
    const failed: string[] = [];
    const ready: Array<{ path: string; name: string; size: number }> = [];
    const queue = [...files];
    const tmpDir = join(workspace, "..", ".botd", "downloads");
    const progress = (final = false) => {
      if (!final && Date.now() - last < 4000) return;
      last = Date.now();
      store.update("messages", status.id, { body: final
        ? `Baixei ${done - failed.length} de ${files.length} do Frame.io (${size(bytes)}) na pasta ${base}` + (failed.length ? `. Não deu: ${failed.slice(0, 5).join("; ")}${failed.length > 5 ? "…" : ""}` : "")
        : `Baixando do Frame.io: ${done} de ${files.length} (${size(bytes)} de ${size(total)})` });
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, files.length) }, async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        const rel = safe(p.rel);
        const dest = join(workspace, base, rel);
        try {
          const got = await downloadOne(conn, p, dest, tmpDir, f);
          bytes += got || p.size;
          ready.push({ path: dest, name: `${base}/${rel}`, size: statSync(dest).size });
        } catch (e) { failed.push((e as Error).message.slice(0, 160)); rmSync(join(tmpDir, `${p.id}${extname(p.name)}`), { force: true }); }
        done++;
        progress();
      }
    }));
    progress(true);
    // The files in the chat: a card each (the first 20), registered before anything else sees them.
    for (const r of ready.slice(0, 20)) {
      if (store.all("files").some((x) => x.local_path === r.path)) continue;
      const msg = store.insert("messages", {
        conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "file", body: r.name, payload: {}, status: "done", client_id: null,
      } as never);
      const mime = MIME[extname(r.path).toLowerCase()] ?? "application/octet-stream";
      const row = store.insert("files", { bot_id: bot.id, conversation_id: run.conversation_id, message_id: msg.id, origin: "bot_output", name: r.name, mime, size_bytes: r.size, local_path: r.path } as never);
      store.update("messages", msg.id, { payload: { file_id: row.id, name: r.name, size_bytes: r.size, mime } });
    }
  })().catch((e) => store.update("messages", status.id, { body: `O download do Frame.io parou: ${(e as Error).message}` }));
  return `Downloading ${files.length} file(s), ${size(total)}, from "${t.name}" into ${base}/ in your folder, in the background. A progress line is in the chat and the files arrive there when done. ` +
    "Tell the user in one line; don't wait for it.";
}

export const FRAMEIO_TOOLS: Array<{ name: string; description: string; inputSchema: object }> = [
  { name: "frameio_browse", description: "Browse the user's Frame.io: no id lists accounts, workspaces and projects; a project or folder id lists what's inside (files, folders, version stacks, with ids).",
    inputSchema: { type: "object", properties: { id: { type: "string" }, account_id: { type: "string" } } } },
  { name: "frameio_search", description: "Search the user's Frame.io by words (file and folder names).",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
  { name: "frameio_download", description: "Download originals from Frame.io into your folder, in the background: a link (share, project or f.io link) or an id of a file, folder, project or version stack. Folders come with their subfolders; version stacks give the latest version (all_versions for every one). into: a folder name in your workspace (default Frame.io).",
    inputSchema: { type: "object", properties: { target: { type: "string" }, all_versions: { type: "boolean" }, into: { type: "string" } }, required: ["target"] } },
];
export const FRAMEIO_TOOL_NAMES = new Set(FRAMEIO_TOOLS.map((t) => t.name));

export const FRAMEIO_RULE =
  "Frame.io is connected: use frameio_browse, frameio_search and frameio_download (never the browser) to find and download the user's videos and files. " +
  "Downloads run in the background and land in your folder; say what's coming in one line and move on.";

/** One tool call by name, for the bridge and the direct models. */
export async function frameioTool(store: DataLayer, run: Run, bot: Bot, workspace: string, name: string, input: Record<string, unknown>): Promise<string> {
  const conn = frameioConnection(store, readSecrets(), bot.id);
  if (!conn) return `Frame.io isn't connected (or its sign-in is missing on this ${HOST}). Ask the user to connect it in Conectar apps.`;
  try {
    if (name === "frameio_browse") return await frameioBrowse(conn, input);
    if (name === "frameio_search") return await frameioSearch(conn, input);
    if (name === "frameio_download") return await frameioDownload(store, conn, run, bot, workspace, input);
    return `Unknown tool ${name}.`;
  } catch (e) { return `Frame.io failed: ${(e as Error).message}`; }
}
