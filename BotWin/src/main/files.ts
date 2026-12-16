// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Files and the shell: what the Mac app does with NSWorkspace, NSOpenPanel, FileManager and its
// 0600 files in the data folder. Windows ACLs on %LOCALAPPDATA% already keep these per-user.

import { app, clipboard, dialog, shell, BrowserWindow, nativeImage } from "electron";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, readdirSync, cpSync, openSync, readSync, closeSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { homedir, tmpdir, userInfo } from "node:os";
import { handle } from "./ipc.ts";
import { localConfig } from "./features/bolso.ts";
import { botComputer, dataDir, dataPath, IS_WINDOWS, resources, workspace } from "./paths.ts";

const win = () => BrowserWindow.getAllWindows()[0];
const MAX_ATTACHMENT = 150 * 1024 * 1024;

/** Atomic write, readable only by this user on Unix (Windows: the per-user profile's ACL). */
export function writePrivate(path: string, data: string | Uint8Array) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, path);
}

const readText = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return null; } };

/** Projects the app no longer uses: the hosted one was locked for going over its traffic quota (28/10) and the Bots
 *  moved to their own server. A data-folder supabase.json still pointing there (an older app wrote it, botd reads it
 *  too) gives way to the one the installer ships. */
const RETIRED_PROJECTS = new Set(["projeto-antigo.supabase.co"]);
export function replaceRetiredConfig() {
  const own = readText(dataPath("supabase.json")), shipped = readText(resources("supabase.json"));
  if (!own || !shipped || own === shipped) return;
  try { if (!RETIRED_PROJECTS.has(new URL(JSON.parse(own).url).host)) return; } catch { return; }
  writePrivate(dataPath("supabase.json"), shipped);
}

// Connector secrets ({connectorId: secret}) that botd reads for MCP servers; written atomically so
// botd never reads half a file.
const secretsFile = () => dataPath("connector-secrets.json");
/** Quitting: no screen stays marked as yours, or its Bot would wait forever (ComputerModel.releaseAllControl). */
export function releaseAllTakeovers() {
  for (let n = 1; n <= 8; n++) rmSync(dataPath(n === 1 ? "takeover" : `takeover-${n}`), { force: true });
}

export function readSecrets(): Record<string, string> {
  try { const all = JSON.parse(readText(secretsFile()) ?? "{}"); return all && typeof all === "object" ? all : {}; } catch { return {}; }
}
export function saveSecret(id: string, secret: string | null) {
  const all = readSecrets();
  if (secret == null || secret === "") delete all[id]; else all[id] = secret;
  writePrivate(secretsFile(), JSON.stringify(all));
}

/**
 * A fresh path for `name` in the app's temp folder: its own folder each time, so two "image.png"
 * never overwrite each other, and the file keeps its name. Folders older than a day are cleared.
 */
const TEMP_ROOT = () => join(tmpdir(), "Bots");
let tempPruned = false;
function tempPath(name: string): string {
  const root = TEMP_ROOT();
  mkdirSync(root, { recursive: true });
  if (!tempPruned) {
    tempPruned = true;
    for (const d of readdirSync(root)) {
      try { if (Date.now() - statSync(join(root, d)).mtimeMs > 86_400_000) rmSync(join(root, d), { recursive: true, force: true }); } catch { /* in use */ }
    }
  }
  const flat = name.replace(/[\\/]/g, "-").trim();
  const safe = !flat || flat === "." || flat === ".." ? "arquivo" : flat;
  return join(mkdtempSync(join(root, "f-")), safe);
}

export const MIME: Record<string, string> = {
  ".txt": "text/plain", ".md": "text/markdown", ".json": "application/json", ".csv": "text/csv", ".html": "text/html",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".heic": "image/heic",
  ".tiff": "image/tiff", ".svg": "image/svg+xml", ".pdf": "application/pdf", ".mp4": "video/mp4", ".mov": "video/quicktime",
  ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".zip": "application/zip",
  ".doc": "application/msword", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint", ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
export const mimeOf = (name: string) => MIME[extname(name).toLowerCase()] ?? "application/octet-stream";

/**
 * Puts an attachment in the Bots' workspace (anexos/<6 hex>-<name>) unless it's already inside it,
 * like AppModel.importIntoWorkspace. Returns what files.insert and the message payload need.
 */
export function importIntoWorkspace(src: string) {
  const st = statSync(src);
  const ws = resolve(workspace());
  const full = resolve(src);
  // On another disk (an external drive) or too big to copy: used where it is, by its full path; the Bot runs on
  // this PC and reads it there (copying refused anything over 150 MB, and a video often is; Pessoa1, 19/10).
  const otherDisk = IS_WINDOWS && /^[A-Za-z]:/.test(full) && full.slice(0, 2).toLowerCase() !== ws.slice(0, 2).toLowerCase();
  const rel0 = relative(ws, full);
  const outside = rel0.startsWith("..") || isAbsolute(rel0);
  if (outside && (st.size > MAX_ATTACHMENT || otherDisk)) return { name: basename(src), local_path: full, path: full, size_bytes: st.size, mime: mimeOf(src) };
  let dest = full;
  if (outside) {
    const dir = join(ws, "anexos");
    mkdirSync(dir, { recursive: true });
    dest = join(dir, `${randomBytes(3).toString("hex")}-${basename(src)}`);
    copyFileSync(src, dest);
  }
  return { name: basename(src), local_path: dest, path: relative(ws, dest).split(/[\\/]/).join("/"), size_bytes: st.size, mime: mimeOf(src) };
}

handle("files", {
  dataDir: () => dataDir(),
  workspace: () => workspace(),
  botComputer: () => botComputer(),
  /** This user's folder ("Liberar a pasta" never offers it). */
  home: () => homedir(),
  userName: () => {
    // Windows has no "full name" API without a native call; the account name is the fallback.
    try { return userInfo().username; } catch { return ""; }
  },

  /** supabase.json: the app's own data-folder copy first, then the one the installer ships. With this PC as the
   *  server (Bots local), its own database instead (`local`: the app signs in with this PC's key). */
  supabaseConfig: () => {
    const here = localConfig();
    if (here) return { ...here, local: true };
    replaceRetiredConfig();
    for (const p of [dataPath("supabase.json"), resources("supabase.json")]) {
      const t = readText(p);
      if (t) try { const c = JSON.parse(t); if (c.url && c.publishable_key) return c; } catch { /* next */ }
    }
    return null;
  },
  /** Makes sure botd finds supabase.json in the data folder too (the installer's copy). */
  ensureSupabaseConfig: () => {
    replaceRetiredConfig();
    if (existsSync(dataPath("supabase.json"))) return true;
    const t = readText(resources("supabase.json"));
    if (!t) return false;
    writePrivate(dataPath("supabase.json"), t);
    return true;
  },

  // E2E key shared with botd: base64 of 32 bytes, no newline.
  readE2EKey: () => readText(dataPath("e2e.key"))?.trim() || null,
  writeE2EKey: (b64: string) => { writePrivate(dataPath("e2e.key"), b64); return true; },

  // Connector secrets ({connectorId: secret}) that botd reads for MCP servers.
  readSecrets: () => readSecrets(),
  saveSecret: (id: string, secret: string | null) => { saveSecret(id, secret); return true; },

  /** The "you have the screen" mark botd waits on (ComputerModel.takenOver): "takeover" for screen 1, "takeover-N" for a Bot's own. */
  setTakeover: (on: boolean, screen = 1) => {
    const n = Math.max(1, Math.min(8, Math.floor(Number(screen) || 1)));
    const p = dataPath(n === 1 ? "takeover" : `takeover-${n}`);
    if (on) writePrivate(p, String(Date.now())); else rmSync(p, { force: true });
    return true;
  },

  /** Markers botd reads to pick an engine account (Claude own folder, Codex "use this PC's login"). */
  marker: (rel: string, on?: boolean, text = "") => {
    const p = dataPath(...rel.split("/"));
    if (on === undefined) return existsSync(p);
    if (on) writePrivate(p, text); else rmSync(p, { force: true });
    return on;
  },
  exists: (p: string) => existsSync(p),
  stat: (p: string) => { try { const s = statSync(p); return { size: s.size, mtimeMs: s.mtimeMs, isFile: s.isFile() }; } catch { return null; } },
  /** Bytes of a local file (images in the chat, voice memos), or null. */
  read: (p: string) => { try { return new Uint8Array(readFileSync(p)); } catch { return null; } },
  /** `length` bytes from `start` (a big upload reads one 32 MB piece at a time, not the whole file). */
  readRange: (p: string, start: number, length: number) => {
    const fd = openSync(p, "r");
    try {
      const buf = Buffer.alloc(Math.max(0, Math.min(length, 64 * 1024 * 1024)));
      const n = readSync(fd, buf, 0, buf.length, start);
      return new Uint8Array(buf.subarray(0, n));
    } finally { closeSync(fd); }
  },
  readText: (p: string) => readText(p),
  writeText: (p: string, text: string) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); return true; },
  writeBytes: (p: string, bytes: Uint8Array) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, bytes); return true; },
  mkdir: (p: string) => { mkdirSync(p, { recursive: true }); return true; },
  list: (p: string) => { try { return readdirSync(p); } catch { return []; } },
  copy: (from: string, to: string) => { mkdirSync(dirname(to), { recursive: true }); cpSync(from, to, { recursive: true }); return true; },
  tempPath: (name: string) => tempPath(name),

  importIntoWorkspace: (src: string) => importIntoWorkspace(src),

  open: async (p: string) => { const err = await shell.openPath(p); if (err) throw new Error(err); return true; },
  reveal: (p: string) => { shell.showItemInFolder(p); return true; },
  /** Windows' own "Abrir com" chooser (there is no API to list the apps for a type). */
  openWith: (p: string) => {
    if (!IS_WINDOWS) { void shell.openPath(p); return true; }
    execFile("rundll32.exe", ["shell32.dll,OpenAs_RunDLL", p], { windowsHide: false });
    return true;
  },
  openExternal: async (url: string) => { await shell.openExternal(url); return true; },

  pickFiles: async (opts: { message?: string; buttonLabel?: string; images?: boolean; multiple?: boolean; extensions?: string[] }) => {
    const filters = opts.images ? [{ name: "Imagens", extensions: ["png", "jpg", "jpeg", "gif", "webp", "heic", "tiff", "bmp"] }]
      : opts.extensions ? [{ name: "Arquivos", extensions: opts.extensions }] : [];
    const r = await dialog.showOpenDialog(win(), {
      title: opts.message, message: opts.message, buttonLabel: opts.buttonLabel, filters,
      properties: ["openFile", ...(opts.multiple ? (["multiSelections"] as const) : [])],
    });
    return r.canceled ? [] : r.filePaths;
  },
  pickFolder: async (opts: { message?: string; buttonLabel?: string; defaultPath?: string }) => {
    const r = await dialog.showOpenDialog(win(), { title: opts.message, buttonLabel: opts.buttonLabel, defaultPath: opts.defaultPath ?? app.getPath("documents"), properties: ["openDirectory", "createDirectory"] });
    return r.canceled ? null : r.filePaths[0];
  },
  /** Save dialog; writes `content` (text or bytes) or copies `copyFrom` there. Returns the path or null. */
  saveAs: async (opts: { defaultName: string; message?: string; content?: string | Uint8Array; copyFrom?: string; extensions?: string[] }) => {
    const r = await dialog.showSaveDialog(win(), {
      title: opts.message, message: opts.message, defaultPath: join(app.getPath("documents"), opts.defaultName),
      filters: opts.extensions ? [{ name: opts.extensions.join(", "), extensions: opts.extensions }] : [],
    });
    if (r.canceled || !r.filePath) return null;
    if (opts.copyFrom) copyFileSync(opts.copyFrom, r.filePath);
    else writeFileSync(r.filePath, opts.content ?? "");
    return r.filePath;
  },

  clipboardRead: () => clipboard.readText(),
  clipboardWrite: (text: string) => { clipboard.writeText(text); return true; },

  /** A picked image, centre-cropped square and resized (bot photo: 256 PNG; profile: 256 JPEG 0.85). */
  imageDataURL: (p: string, size = 256, format: "png" | "jpeg" = "png") => {
    const img = nativeImage.createFromPath(p);
    if (img.isEmpty()) throw new Error("Não consegui abrir essa imagem. Tente outra.");
    const { width, height } = img.getSize();
    const side = Math.min(width, height);
    const square = img.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side }).resize({ width: size, height: size, quality: "best" });
    const buf = format === "png" ? square.toPNG() : square.toJPEG(85);
    return `data:image/${format};base64,${buf.toString("base64")}`;
  },
});
