// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Anexos no Bots local: the Storage calls the apps already make (upload, download, remove, in the format of
// Supabase's /storage/v1) answered from this computer. Without them a picture or a file sent in local mode
// went nowhere. The bytes live in bolso/arquivos/<bucket>/<path>; who may read or write them is decided by the
// same rules as on the server (storage.objects' policies: each account its own folder), checked as the account.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { asAccount, type Claims } from "./server.ts";

/** One object per name in a bucket, as on Supabase (the upsert needs it). */
export const OBJECTS_INDEX = `create unique index if not exists bolso_objects_name on storage.objects (bucket_id, name)`;

export type StorageReply = { status: number; body: unknown; headers?: Record<string, string> };
const fail = (status: number, error: string, message: string): StorageReply => ({ status, body: { statusCode: String(status), error, message } });

/** "a/b/c.png" from the URL's segments, or null for anything that could leave the folder. */
function objectName(segments: string[]): string | null {
  let parts: string[];
  // Split again after decoding: "..%2F..%2Fsegredo" is one segment in the URL but climbs two folders on disk.
  try { parts = segments.map(decodeURIComponent).join("/").split("/"); } catch { return null; }
  if (!parts.length || parts.some((p) => !p || p === "." || p === ".." || /[\\\0]/.test(p))) return null;
  return parts.join("/");
}
const bucketOk = (b: string) => /^[a-z0-9_-]+$/i.test(b);
export const objectFile = (files: string, bucket: string, name: string) => join(files, bucket, ...name.split("/"));

/** Whole or not at all, like the backups: a half-written picture never shows. */
function writeWhole(path: string, bytes: Uint8Array) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, bytes, { mode: 0o600 });
  renameSync(tmp, path);
}

/** The file in a request: the form's file part (supabase-js and the Swift client send a form), or the body itself. */
async function uploaded(raw: Buffer, contentType: string): Promise<{ bytes: Uint8Array; type: string }> {
  if (/^multipart\/form-data/i.test(contentType)) {
    const form = await new Response(new Uint8Array(raw), { headers: { "content-type": contentType } }).formData();
    for (const [, v] of form) if (typeof v !== "string") return { bytes: new Uint8Array(await v.arrayBuffer()), type: v.type || "application/octet-stream" };
    throw Object.assign(new Error("no file in the form"), { status: 400 });
  }
  return { bytes: new Uint8Array(raw), type: contentType || "application/octet-stream" };
}

/** An object written as the account (its rules decide), then its bytes; `upsert` replaces one already there. */
export async function putObject(db: PGlite, claims: Claims | null, files: string, bucket: string, name: string, bytes: Uint8Array, type: string, upsert: boolean): Promise<StorageReply> {
  const limit = (await db.query<{ file_size_limit: number | null }>(`select file_size_limit from storage.buckets where id = $1`, [bucket])).rows[0];
  if (!limit) return fail(404, "Bucket not found", "Bucket not found");
  if (limit.file_size_limit && bytes.length > Number(limit.file_size_limit)) return fail(413, "Payload too large", "The object exceeded the maximum allowed size");
  try {
    return await asAccount(db, claims, async (tx) => {
      const meta = JSON.stringify({ mimetype: type, size: bytes.length });
      const r = await tx.query<{ id: string }>(`insert into storage.objects (bucket_id, name, owner, metadata) values ($1, $2, nullif(auth.uid()::text, '')::uuid, $3::jsonb)
        ${upsert ? "on conflict (bucket_id, name) do update set metadata = excluded.metadata, owner = excluded.owner" : ""} returning id`, [bucket, name, meta]);
      // Written inside the transaction: if the disk fails, the row goes back too.
      writeWhole(objectFile(files, bucket, name), bytes);
      return { status: 200, body: { Id: r.rows[0].id, Key: `${bucket}/${name}` } };
    });
  } catch (e: any) {
    if (e?.code === "23505") return fail(409, "Duplicate", "The resource already exists");
    if (e?.code === "42501") return fail(403, "Unauthorized", "new row violates row-level security policy");
    throw e;
  }
}

export async function handleStorage(db: PGlite, claims: Claims | null, files: string, method: string, path: string, headers: Record<string, string | string[] | undefined>, raw: Buffer): Promise<StorageReply> {
  const seg = path.replace(/^\/storage\/v1\//, "").split("/");
  if (seg[0] !== "object") return fail(404, "not_found", "not available on this computer");
  // GET /object/authenticated/<bucket>/<name> is the same read as /object/<bucket>/<name> here.
  if (method === "GET" && seg[1] === "authenticated") seg.splice(1, 1);
  const bucket = (seg[1] === "list" ? seg[2] : seg[1]) ?? "";
  if (!bucketOk(bucket)) return fail(400, "Invalid bucket", "Invalid bucket name");

  // POST /object/list/<bucket> { prefix, limit, offset }: a folder's direct children, folders with id null.
  if (method === "POST" && seg[1] === "list") return { status: 200, body: await listObjects(db, claims, seg[2] ?? "", raw) };

  if (method === "DELETE" && seg.length === 2) {
    let prefixes: unknown = [];
    try { prefixes = JSON.parse(raw.toString("utf8") || "{}").prefixes ?? []; } catch { return fail(400, "Invalid body", "expected { prefixes: [...] }"); }
    const names = (Array.isArray(prefixes) ? prefixes : []).map(String).filter((n) => objectName(n.split("/")) !== null);
    const gone = await asAccount(db, claims, async (tx) =>
      (await tx.query<{ name: string }>(`delete from storage.objects where bucket_id = $1 and name = any($2::text[]) returning id, bucket_id, name, metadata, created_at`, [bucket, names])).rows);
    for (const o of gone) rmSync(objectFile(files, bucket, o.name), { force: true });
    return { status: 200, body: gone };
  }

  const name = objectName(seg.slice(2));
  if (!name) return fail(400, "Invalid key", "Invalid object name");

  if (method === "GET" || method === "HEAD") {
    const row = await asAccount(db, claims, async (tx) =>
      (await tx.query<{ metadata: { mimetype?: string } | null }>(`select metadata from storage.objects where bucket_id = $1 and name = $2`, [bucket, name])).rows[0]);
    const file = objectFile(files, bucket, name);
    if (!row || !existsSync(file)) return fail(404, "not_found", "Object not found");
    return { status: 200, body: method === "HEAD" ? Buffer.alloc(0) : readFileSync(file), headers: { "content-type": row.metadata?.mimetype ?? "application/octet-stream" } };
  }

  if (method === "POST" || method === "PUT") {
    const upsert = method === "PUT" || String(headers["x-upsert"] ?? "") === "true";
    let f: { bytes: Uint8Array; type: string };
    try { f = await uploaded(raw, String(headers["content-type"] ?? "")); } catch (e) { return fail(400, "Invalid body", (e as Error).message); }
    return putObject(db, claims, files, bucket, name, f.bytes, f.type, upsert);
  }
  return fail(405, "Method not allowed", `${method} is not available on this computer`);
}

async function listObjects(db: PGlite, claims: Claims | null, bucket: string, raw: Buffer) {
  let o: { prefix?: string; limit?: number; offset?: number } = {};
  try { o = JSON.parse(raw.toString("utf8") || "{}"); } catch { /* the defaults */ }
  const prefix = (o.prefix ?? "").replace(/^\/+|\/+$/g, ""), base = prefix ? `${prefix}/` : "";
  const rows = await asAccount(db, claims, async (tx) => (await tx.query<{ id: string; name: string; metadata: unknown; created_at: string }>(
    `select id, name, metadata, created_at from storage.objects where bucket_id = $1 and starts_with(name, $2) order by name`, [bucket, base])).rows);
  const seen = new Set<string>(), out: unknown[] = [];
  for (const r of rows) {
    const rest = r.name.slice(base.length), slash = rest.indexOf("/");
    const child = slash < 0 ? rest : rest.slice(0, slash);
    if (seen.has(child)) continue;
    seen.add(child);
    out.push(slash < 0 ? { name: child, id: r.id, metadata: r.metadata, created_at: r.created_at, updated_at: r.created_at } : { name: child, id: null, metadata: null });
  }
  const from = o.offset ?? 0;
  return out.slice(from, from + (o.limit ?? 100));
}
