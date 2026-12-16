// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Files attached on the iPhone travel through Supabase Storage (bucket "uploads", private,
// one folder per user). Before a Bot works on a message, botd brings them into the Bot's
// workspace at the path the message names (anexos/...), so the Bot sees them like any other.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { DataLayer, Run } from "./store.ts";
import { dataPath, isInside } from "./platform.ts";

export const UPLOADS_BUCKET = "uploads";

type Att = { name: string; path: string; storage_path?: string };

/** Downloads the trigger message's attachments that only exist in Storage. Never throws. */
export async function fetchUploads(store: DataLayer, run: Run, workspace: string): Promise<string[]> {
  const trigger = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  const atts = (trigger?.payload?.attachments as Att[] | undefined) ?? [];
  const missing: string[] = [];
  for (const a of atts) {
    if (!a.storage_path || !store.download) continue;
    const dest = resolve(workspace, a.path);
    if (dest === resolve(workspace) || !isInside(resolve(workspace), dest)) continue;   // stays inside the workspace
    // Already here from this same upload (the run again, a redo): not twice. A file at that path from
    // anything else (an earlier upload with the same name) is replaced: the Bot read the old version (Pessoa1, 22/10).
    const fetched = fetchedUploads();
    if (existsSync(dest) && fetched[dest] === a.storage_path) continue;
    try {
      const data = await store.download(a.storage_path);
      if (!data) { missing.push(a.name); continue; }
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, data);
      rememberFetched(dest, a.storage_path);
      // A big one (in pieces) leaves the cloud once it's on the Mac: the free plan has 1 GB in all, and a
      // single video can take it. Its card then opens only on the Mac ("Só no Mac").
      if (/\.parts-\d+$/.test(a.storage_path) && store.removeUpload) {
        await store.removeUpload(a.storage_path);
        for (const f of store.all("files").filter((f) => (f as { storage_path?: string | null }).storage_path === a.storage_path))
          store.update("files", f.id, { storage_path: null } as never);
      }
    } catch { missing.push(a.name); }
  }
  return missing;
}

export const uploadsDir = (workspace: string) => join(workspace, "anexos");

/** Which upload each file in the workspace came from (path → storage path), kept with botd's data. */
const FETCHED = () => dataPath("uploads-fetched.json");
function fetchedUploads(): Record<string, string> {
  try { return JSON.parse(readFileSync(FETCHED(), "utf8")) as Record<string, string>; } catch { return {}; }
}
function rememberFetched(dest: string, storagePath: string) {
  const all = fetchedUploads();
  delete all[dest];
  all[dest] = storagePath;
  // The last 2000 are plenty to tell a repeat from a new version.
  const kept = Object.fromEntries(Object.entries(all).slice(-2000));
  try { mkdirSync(dirname(FETCHED()), { recursive: true }); writeFileSync(FETCHED(), JSON.stringify(kept), { mode: 0o600 }); } catch { /* best effort */ }
}
