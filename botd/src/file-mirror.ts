// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Files a Bot makes live on the Mac (its workspace). For the iPhone to open them, botd also puts
// a copy in Supabase Storage (the private "uploads" bucket, in your folder) and records where in
// files.storage_path. Only files up to MIRROR_MAX_BYTES: the free plan has 1 GB in all.

import { readFile, stat } from "node:fs/promises";
import type { DataLayer, FileRow } from "./store.ts";

export const MIRROR_MAX_BYTES = Number(process.env.BOTD_MIRROR_MAX_MB ?? 20) * 1024 * 1024;

type Upload = (path: string, bytes: Uint8Array, mime: string, conversationId?: string | null) => Promise<string | null>;

/** Copies one file to Storage if it should be; returns the storage path it got, or null. */
export async function mirrorFile(store: DataLayer, f: FileRow & { storage_path?: string | null }, upload: Upload): Promise<string | null> {
  if (f.origin !== "bot_output" || f.storage_path || !f.local_path) return null;
  const info = await stat(f.local_path).catch(() => null);
  if (!info?.isFile() || info.size > MIRROR_MAX_BYTES) return null;
  const safe = f.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);
  const path = await upload(`bot/${f.id}-${safe}`, new Uint8Array(await readFile(f.local_path)), f.mime || "application/octet-stream", f.conversation_id);
  if (path) store.update("files", f.id, { storage_path: path } as never);
  return path;
}

/** Mirrors new Bot files as they appear, and the most recent ones that never were. */
export function startFileMirror(store: DataLayer, upload: Upload, backlog = 30) {
  const busy = new Set<string>();
  const go = (f: FileRow) => {
    if (busy.has(f.id)) return;
    busy.add(f.id);
    // A moment later: the Bot may still be writing the file when its row appears.
    setTimeout(() => { mirrorFile(store, f, upload).catch(() => {}).finally(() => busy.delete(f.id)); }, 1500).unref();
  };
  for (const f of store.all("files").filter((f) => f.origin === "bot_output").slice(-backlog)) go(f);
  return store.subscribe((c) => { if (c.table === "files" && c.op === "upsert") go(c.row as unknown as FileRow); });
}
