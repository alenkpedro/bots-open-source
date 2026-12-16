// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Someone new asks for access while the Bots app is closed: nobody would know until you opened it.
// botd runs all the time, signed in as you; when you're the one who approves (is_admin), it looks
// every minute for new requests and, for each one it hasn't announced, opens the Bots app hidden.
// The app then posts its own notification ("Pedido de acesso ao Bots"), and a click opens it on
// the list. With the app already open, it does nothing: the app checks on its own.

import { readFileSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { dataPath, OS } from "./platform.ts";

type Client = {
  rpc(fn: string): PromiseLike<{ data: unknown; error: { message: string } | null }>;
  from(table: string): any;
};
type State = { since: string; seen: string[] };

const STATE = () => dataPath("access-watch.json");
function readState(): State | null {
  try { return JSON.parse(readFileSync(STATE(), "utf8")) as State; } catch { return null; }
}
function writeState(s: State) { try { writeFileSync(STATE(), JSON.stringify({ since: s.since, seen: s.seen.slice(-200) })); } catch { /* best effort */ } }

/** Whether the Bots app is open (the official one or a build of it). */
function appRunning(): Promise<boolean> {
  return new Promise((done) => execFile("/usr/bin/pgrep", ["-xq", "Bots"], (err) => done(!err)));
}
/** Opens the Bots app without bringing it forward or showing its window. */
function openAppHidden() {
  execFile("/usr/bin/open", ["-g", "-j", "-b", "com.pedroalencar.botclone.mac"], () => {});
}

/** One look: the new pending requests since the last one, and the app opened for them. Exported for tests. */
export async function checkAccess(client: Client, deps = { running: appRunning, open: openAppHidden, now: () => new Date() }): Promise<string[]> {
  const state = readState() ?? { since: deps.now().toISOString(), seen: [] };
  const { data, error } = await client.from("access").select("user_id, requested_at").eq("status", "pending").gt("requested_at", state.since);
  if (error) return [];
  const fresh = ((data ?? []) as Array<{ user_id: string }>).map((r) => r.user_id).filter((id) => !state.seen.includes(id));
  if (fresh.length && !(await deps.running())) deps.open();
  writeState({ since: state.since, seen: [...state.seen, ...fresh] });
  return fresh;
}

export async function watchAccessRequests(client: Client, everyMs = 60_000) {
  if (OS !== "mac") return; // the Windows app announces when it opens
  const { data: admin, error } = await client.rpc("is_admin");
  if (error || admin !== true) return;
  if (!readState()) writeState({ since: new Date().toISOString(), seen: [] });
  setInterval(() => void checkAccess(client).catch(() => {}), everyMs).unref();
}

/** In local mode the access list is at the central point (central/, /admin/access): the same look through it,
 *  as this computer (its token carries the account's e-mail, so the admin's computer reads it as the admin). */
export function centralAccess(call: (path: string) => Promise<Response | null>): Client {
  return {
    rpc: async () => { const r = await call("/admin/me"); return { data: !!r?.ok, error: null }; },
    from: () => ({ select: () => ({ eq: () => ({ gt: async (_column: string, since: string) => {
      const r = await call("/admin/access?status=pending");
      if (!r?.ok) return { data: null, error: { message: `central ${r?.status ?? "not linked"}` } };
      const rows = await r.json() as Array<{ user_id: string; requested_at: number }>;
      return { data: rows.map((x) => ({ user_id: x.user_id, requested_at: new Date(x.requested_at * 1000).toISOString() })).filter((x) => x.requested_at > since), error: null };
    } }) }) }),
  };
}
