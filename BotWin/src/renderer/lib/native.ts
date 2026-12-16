// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Typed calls into the main process (src/main/*). window.bots comes from src/preload/index.ts.

declare global {
  interface Window {
    bots: {
      platform: NodeJS.Platform | string;
      invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T>;
      on(event: string, cb: (payload: any) => void): () => void;
      pathForFile(file: File): string;
    };
  }
}

/** Electron puts "Error invoking remote method 'bots:invoke': Error: " before what the main process said: taken off. */
export const mainSaid = (e: unknown) => String((e as { message?: unknown })?.message ?? e).replace(/^Error invoking remote method '[^']*':\s*(?:\w*Error:\s*)?/, "");
const call = <T>(channel: string, ...args: unknown[]) => window.bots.invoke<T>(channel, ...args).catch((e: unknown) => { throw new Error(mainSaid(e)); });
/** The account at the central point (main/features/central.ts): its answers come as { ok, value } or { ok: false, error, status }. */
export class CentralFailure extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status = 0, code = "") { super(message); this.status = status; this.code = code; }
}
const central = async <T>(name: string, ...args: unknown[]): Promise<T> => {
  const r = await call<{ ok: true; value: T } | { ok: false; error: string; status: number; code: string }>(`central:${name}`, ...args);
  if (!r.ok) throw new CentralFailure(r.error, r.status, r.code);
  return r.value;
};
/** The account kept on this PC (no network): who, the approval its token says, whether that token expired. */
export type CentralMe = { independent?: boolean; id: string; email: string; access: string | null; expired: boolean; meta: Record<string, unknown> };
export type BolsoBackup = { file: string; at: string; bytes: number };
export const on = (event: string, cb: (payload: any) => void) => window.bots.on(event, cb);
export const IS_WINDOWS = window.bots?.platform === "win32";
export const IS_MAC = window.bots?.platform === "darwin";
/** What the user calls this computer ("este PC", "Mostrar no Explorer"). */
export const HOST = IS_MAC ? "Mac" : "PC";
export const FILE_MANAGER = IS_MAC ? "Finder" : "Explorer";

/** `local`: this PC's own database (botd's, local by default), where the data lives. */
export type SupabaseConfig = { url: string; publishable_key: string; local?: boolean };
export type BolsoState = {
  requested: boolean; active: { user_id: string; email: string; since: string } | null; progress: { table: string; server: number; here: number } | null;
  /** Where botd's database answers (bolso/local.json); null before botd first opened it. */
  config: { url: string; publishable_key: string } | null;
  /** This PC used the old server (botd's session there): the data comes home from it the first time. */
  cameFromServer: boolean;
  /** "Restaurar de um backup" asked and not done yet; botd's answer to the last one. */
  restorePending: boolean; restoreAnswer: { ok: boolean; error?: string; at: string } | null;
  /** drive: "iCloud Drive" or "OneDrive" (null: this PC has neither); last: the newest backup, ISO. */
  backup: { on: boolean; drive: string | null; last: string | null;
    /** The last backup's attachments (bolso/backup-status.json): how many went, how many stayed out by size. */
    status?: { files?: number; skipped?: number } | null };
};
export type AgentState = "missing" | "stopped" | "running" | "developer";

export const native = {
  app: {
    version: () => call<string>("app:version"),
    isPackaged: () => call<boolean>("app:isPackaged"),
    osVersion: () => call<string>("app:osVersion"),
    exeMtime: () => call<number>("app:exeMtime"),
    setTheme: (t: "system" | "light" | "dark") => call<"light" | "dark">("app:setTheme", t),
    isDark: () => call<boolean>("app:isDark"),
    /** A dark layer covers the window: the window buttons go light (main/index.ts titleBar). */
    setDarkLayer: (on: boolean) => call<boolean>("app:setDarkLayer", on),
    focused: () => call<boolean>("app:focused"),
    show: () => call("app:show"),
    quit: () => call("app:quit"),
    relaunch: () => call("app:relaunch"),
    setOpenAtLogin: (on: boolean) => call<boolean>("app:setOpenAtLogin", on),
    openAtLogin: () => call<boolean>("app:openAtLogin"),
    notify: (n: { id: string; title: string; body: string; conversationId?: string; silent?: boolean }) => call<boolean>("app:notify", n),
    notificationsSupported: () => call<boolean>("app:notificationsSupported"),
    microphoneAccess: () => call<string>("app:microphoneAccess"),
    openNotificationSettings: () => call("app:openNotificationSettings"),
    openPrivacySettings: () => call("app:openPrivacySettings"),
    takePendingOpens: () => call<string[]>("app:takePendingOpens"),
  },
  /** The data on this PC, in botd's database (main/features/bolso.ts; LocalServer.swift). */
  bolso: {
    state: () => call<BolsoState>("bolso:state"),
    backups: (userId: string) => call<BolsoBackup[]>("bolso:backups", userId),
    backup: (on: boolean) => call<boolean>("bolso:backup", on),
    answers: () => call<boolean>("bolso:answers"),
    oldServer: () => call<boolean>("bolso:oldServer"),
    turnOn: () => call<boolean>("bolso:turnOn"),
    startFresh: (id: string, email: string) => call<boolean>("bolso:startFresh", id, email),
    restore: (file: string, id: string, email: string) => call<boolean>("bolso:restore", file, id, email),
    forget: () => call<boolean>("bolso:forget"),
    pair: (userId: string, e2e: string | null) => call<{ code: string; expires_at: string; qr: string }>("bolso:pair", userId, e2e),
  },
  /** The account at the central point (main/features/central.ts), never in the page: its tokens stay in the main process. */
  central: {
    current: () => central<CentralMe | null>("current"),
    providers: () => central<string[]>("providers"),
    sendCode: (email: string) => central<void>("sendCode", email),
    verify: (email: string, code: string) => central<CentralMe>("verify", email, code),
    oauth: (provider: "google" | "github") => central<boolean>("oauth", provider),
    callback: (url: string) => central<CentralMe>("callback", url),
    signOut: () => central<void>("signOut"),
    deleteAccount: () => central<void>("deleteAccount"),
    access: () => central<{ status: "approved" | "pending" | "denied"; changed: boolean }>("access"),
    isAdmin: () => central<boolean>("isAdmin"),
    accessRequests: () => central<Array<{ id: string; email: string | null; name: string | null; status: string; requestedAt: number }>>("accessRequests"),
    decide: (userId: string, approve: boolean) => central<boolean>("decide", userId, approve),
    /** A session on this PC's database for the account (the central token while fresh, else this PC's key). */
    dataSession: (fresh = false) => central<{ access_token: string; refresh_token: string }>("dataSession", fresh),
    /** Where the account's data is now (origin, moved_at): null for a session from before the central point said it. */
    home: () => central<{ fromServer: boolean; moved: boolean } | null>("home"),
    /** botd's sign-in on the old server from the central one (device-session → handoff.json), then botd starts again. */
    handOff: () => central<"ok" | "down" | "refused">("handOff"),
    /** "Pedir seus dados ao Alex": a note in his panel. */
    askForData: () => central<boolean>("askForData"),
  },
  files: {
    dataDir: () => call<string>("files:dataDir"),
    workspace: () => call<string>("files:workspace"),
    botComputer: () => call<string>("files:botComputer"),
    home: () => call<string>("files:home"),
    userName: () => call<string>("files:userName"),
    supabaseConfig: () => call<SupabaseConfig | null>("files:supabaseConfig"),
    ensureSupabaseConfig: () => call<boolean>("files:ensureSupabaseConfig"),
    readE2EKey: () => call<string | null>("files:readE2EKey"),
    writeE2EKey: (b64: string) => call<boolean>("files:writeE2EKey", b64),
    readSecrets: () => call<Record<string, string>>("files:readSecrets"),
    saveSecret: (id: string, secret: string | null) => call<boolean>("files:saveSecret", id, secret),
    setTakeover: (on: boolean, screen = 1) => call<boolean>("files:setTakeover", on, screen),
    marker: (rel: string, on?: boolean, text?: string) => call<boolean>("files:marker", rel, on, text),
    exists: (p: string) => call<boolean>("files:exists", p),
    stat: (p: string) => call<{ size: number; mtimeMs: number; isFile: boolean } | null>("files:stat", p),
    read: (p: string) => call<Uint8Array | null>("files:read", p),
    /** Part of a file (a big upload goes one piece at a time). */
    readRange: (p: string, start: number, length: number) => call<Uint8Array>("files:readRange", p, start, length),
    readText: (p: string) => call<string | null>("files:readText", p),
    writeText: (p: string, text: string) => call<boolean>("files:writeText", p, text),
    writeBytes: (p: string, bytes: Uint8Array) => call<boolean>("files:writeBytes", p, bytes),
    mkdir: (p: string) => call<boolean>("files:mkdir", p),
    list: (p: string) => call<string[]>("files:list", p),
    copy: (from: string, to: string) => call<boolean>("files:copy", from, to),
    tempPath: (name: string) => call<string>("files:tempPath", name),
    importIntoWorkspace: (src: string) => call<{ name: string; local_path: string; path: string; size_bytes: number; mime: string }>("files:importIntoWorkspace", src),
    open: (p: string) => call<boolean>("files:open", p),
    reveal: (p: string) => call<boolean>("files:reveal", p),
    openWith: (p: string) => call<boolean>("files:openWith", p),
    openExternal: (url: string) => call<boolean>("files:openExternal", url),
    pickFiles: (opts: { message?: string; buttonLabel?: string; images?: boolean; multiple?: boolean; extensions?: string[] }) => call<string[]>("files:pickFiles", opts),
    pickFolder: (opts: { message?: string; buttonLabel?: string; defaultPath?: string }) => call<string | null>("files:pickFolder", opts),
    saveAs: (opts: { defaultName: string; message?: string; content?: string | Uint8Array; copyFrom?: string; extensions?: string[] }) => call<string | null>("files:saveAs", opts),
    clipboardRead: () => call<string>("files:clipboardRead"),
    clipboardWrite: (text: string) => call<boolean>("files:clipboardWrite", text),
    imageDataURL: (p: string, size?: number, format?: "png" | "jpeg") => call<string>("files:imageDataURL", p, size, format),
  },
  botd: {
    state: () => call<AgentState>("botd:state"),
    version: () => call<string | null>("botd:version"),
    install: () => call<number | null>("botd:install"),
    start: () => call<number | null>("botd:start"),
    restart: () => call<number | null>("botd:restart"),
    /** botd's log ends saying it can't sign in (the old server, while the data comes home). */
    needsSignIn: () => call<boolean>("botd:needsSignIn"),
    logPath: () => call<string>("botd:logPath"),
  },
  /** Feature areas registered from src/main/features/*.ts. */
  call,
};
