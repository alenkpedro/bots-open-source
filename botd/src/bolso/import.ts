// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Trazendo seus dados" (Bots local, F1): every row the account can read on the server comes into the database
// on this computer, table by table in the order their references need, a page at a time, and is counted on
// both sides. Rows keep their ids. Run again (the switch on once more), this database becomes the server's
// mirror: changed rows replaced, rows the server no longer has removed (Alex 14/11: deleted Bots came back),
// except what's still noted to go to the server (sync.ts). Sealed (encrypted) text comes
// as it is: the key stays where it was. Triggers don't run while copying (session_replication_role =
// replica): a copied Bot mustn't make a second conversation or queue a greeting.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { PGlite } from "@electric-sql/pglite";
import { addAccount } from "./server.ts";
import { objectFile } from "./storage.ts";
import { SYNC_TABLES } from "./sync.ts";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const PAGE = 1000;
export type Counted = { table: string; server: number; here: number; skipped?: string };

export type TableInfo = { name: string; key: string[]; columns: string[] };
/** The tables to copy, each after the ones it references (botd's own bolso_* stay out). */
export async function tablesInOrder(db: PGlite): Promise<TableInfo[]> {
  const tables = (await db.query<{ name: string }>(`select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relname not like 'bolso\\_%' order by 1`)).rows.map((r) => r.name);
  const refs = (await db.query<{ child: string; parent: string }>(`select c.relname as child, p.relname as parent from pg_constraint k
    join pg_class c on c.oid = k.conrelid join pg_class p on p.oid = k.confrelid join pg_namespace n on n.oid = p.relnamespace
    where k.contype = 'f' and n.nspname = 'public' and c.relname <> p.relname`)).rows;
  const ordered: string[] = [], seen = new Set<string>();
  const visit = (t: string, path = new Set<string>()) => {
    if (seen.has(t) || path.has(t)) return;
    path.add(t);
    for (const r of refs) if (r.child === t) visit(r.parent, path);
    seen.add(t); ordered.push(t);
  };
  for (const t of tables) visit(t);
  const out = [];
  for (const name of ordered) {
    const key = (await db.query<{ col: string }>(`select a.attname as col from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = $1::regclass and i.indisprimary order by array_position(i.indkey, a.attnum)`, [`public."${name}"`])).rows.map((r) => r.col);
    const columns = (await db.query<{ col: string }>(`select attname as col from pg_attribute where attrelid = $1::regclass and attnum > 0
      and not attisdropped and attgenerated = ''`, [`public."${name}"`])).rows.map((r) => r.col);
    out.push({ name, key, columns });
  }
  return out;
}

/** `files`: this computer's attachments folder (bolso/arquivos); the account's files on the server come there too. */
/** A table's unique keys other than how its rows are named, each as its columns (cached per run). */
const uniques = new Map<string, string[][]>();
async function uniqueKeys(db: PGlite, table: string): Promise<string[][]> {
  if (!uniques.has(table)) {
    const r = await db.query<{ cols: string[] }>(`select array_agg(a.attname order by k.n) cols from pg_index i
      join pg_class c on c.oid = i.indrelid join pg_namespace ns on ns.oid = c.relnamespace
      cross join lateral unnest(i.indkey) with ordinality k(attnum, n) join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum
      where ns.nspname = 'public' and c.relname = $1 and i.indisunique and not i.indisprimary and i.indpred is null and i.indexprs is null
      group by i.indexrelid`, [table]);
    uniques.set(table, r.rows.map((x) => x.cols));
  }
  return uniques.get(table)!;
}

export async function bringHome(server: SupabaseClient, db: PGlite, me: { id: string; email: string }, progress?: (c: Counted) => void, files?: string): Promise<Counted[]> {
  await addAccount(db, me.id, me.email);
  await db.exec(SYNC_TABLES);
  // The keys the server has, per table: what's here and not among them goes (unless still noted to go there).
  await db.exec(`create temp table if not exists bolso_seen (tbl text not null, pk jsonb not null); truncate bolso_seen;
    create index if not exists bolso_seen_pk on bolso_seen (tbl, pk);`);
  const counts: Counted[] = [];
  const tables = await tablesInOrder(db), whole = new Set<string>();
  for (const t of tables) {
    let read = 0, failed: string | undefined;
    const pkJson = (alias: string) => `jsonb_build_object(${t.key.map((k) => `'${k}', ${alias}."${k}"`).join(", ")})`;
    // A row here that's noted to go to the server keeps its own version.
    const keep = `not exists (select 1 from public.bolso_pending p where p.tbl = '${t.name}' and p.pk = ${pkJson("excluded")})`;
    for (let from = 0; ; from += PAGE) {
      let q = server.from(t.name).select("*");
      for (const k of t.key) q = q.order(k, { ascending: true });
      const { data, error } = await q.range(from, from + PAGE - 1);
      // A table the server doesn't show this account (admin-only, or not there yet) is skipped, and said so.
      if (error) { failed = error.message; break; }
      if (!data?.length) break;
      read += data.length;
      const present = t.columns.filter((c) => c in data[0]);
      const cols = present.map((c) => `"${c}"`).join(", ");
      const rest = present.filter((c) => !t.key.includes(c));
      const onConflict = t.key.length && rest.length
        ? `on conflict (${t.key.map((k) => `"${k}"`).join(", ")}) do update set ${rest.map((c) => `"${c}" = excluded."${c}"`).join(", ")} where ${keep}`
        : "on conflict do nothing";
      // The server is the truth: a row here that takes the same slot of another unique key under a different id (a
      // routine run made here for the same time as the server's) gives way, or the whole bring stopped on "duplicate
      // key ... routine_runs_routine_id_scheduled_for_is_test_key" and the screen sat at 37 de 37 (Alex, 16/11).
      const others = (await uniqueKeys(db, t.name)).filter((u) => u.every((c) => present.includes(c)) && !(u.length === t.key.length && u.every((c) => t.key.includes(c))));
      await db.transaction(async (tx) => {
        await tx.exec(`set local session_replication_role = replica`);
        for (const u of others) {
          // Even one noted to go to the server: the server would refuse it for the same slot; its note goes too.
          const gone = await tx.query<{ pk: unknown }>(`delete from public."${t.name}" x using jsonb_populate_recordset(null::public."${t.name}", $1::jsonb) r
            where ${u.map((c) => `x."${c}" = r."${c}"`).join(" and ")} and not (${t.key.map((k) => `x."${k}" is not distinct from r."${k}"`).join(" and ") || "false"})
            returning ${pkJson("x")} pk`, [JSON.stringify(data)]);
          for (const g of gone.rows) await tx.query(`delete from public.bolso_pending where tbl = $1 and pk = $2::jsonb`, [t.name, JSON.stringify(g.pk)]);
        }
        await tx.query(`insert into public."${t.name}" (${cols}) select ${cols} from jsonb_populate_recordset(null::public."${t.name}", $1::jsonb) ${onConflict}`, [JSON.stringify(data)]);
        if (t.key.length) await tx.query(`insert into bolso_seen (tbl, pk) select $1, ${pkJson("r")} from jsonb_populate_recordset(null::public."${t.name}", $2::jsonb) r`, [t.name, JSON.stringify(data)]);
      });
      if (data.length < PAGE) break;
    }
    if (!failed && t.key.length) whole.add(t.name);
    const c: Counted = { table: t.name, server: read, here: 0, ...(failed ? { skipped: failed } : {}) };
    c.here = (await db.query<{ n: number }>(`select count(*)::int n from public."${t.name}"`)).rows[0].n;
    counts.push(c);
    progress?.(c);   // where it is ("mensagens, 1200 de 4300"); counted again after the mirror below
  }
  // What the server no longer has, children before parents (without triggers, nothing cascades by itself).
  for (const t of [...tables].reverse()) {
    if (!whole.has(t.name)) continue;
    const pk = `jsonb_build_object(${t.key.map((k) => `'${k}', x."${k}"`).join(", ")})`;
    await db.transaction(async (tx) => {
      await tx.exec(`set local session_replication_role = replica`);
      await tx.query(`delete from public."${t.name}" x where not exists (select 1 from bolso_seen s where s.tbl = $1 and s.pk = ${pk})
        and not exists (select 1 from public.bolso_pending p where p.tbl = $1 and p.pk = ${pk})`, [t.name]);
    });
  }
  await db.exec(`drop table if exists bolso_seen`);
  for (const c of counts) c.here = (await db.query<{ n: number }>(`select count(*)::int n from public."${c.table}"`)).rows[0].n;
  if (files) { const c = await bringFilesHome(server, db, files, me.id, progress); counts.push(c); progress?.(c); }
  return counts;
}

const BUCKET = "uploads";
/** The account's attachments (its own folder in "uploads"), each one once: one already here isn't fetched again.
 *  One that doesn't come (gone on the server, the network) is said in `skipped` without holding the move home. */
export async function bringFilesHome(server: SupabaseClient, db: PGlite, files: string, userId: string, progress?: (c: Counted) => void): Promise<Counted> {
  const names: { name: string; type: string }[] = [];
  const walk = async (prefix: string) => {
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await server.storage.from(BUCKET).list(prefix, { limit: PAGE, offset });
      if (error) throw new Error(error.message);
      for (const e of data ?? []) {
        const full = `${prefix}/${e.name}`;
        if (e.id === null) await walk(full);
        else names.push({ name: full, type: String((e.metadata as { mimetype?: string } | null)?.mimetype ?? "application/octet-stream") });
      }
      if ((data?.length ?? 0) < PAGE) break;
    }
  };
  try { await walk(userId); } catch (e) { return { table: "arquivos", server: 0, here: 0, skipped: (e as Error).message }; }
  const missed: string[] = [];
  let here = 0;
  for (const [i, f] of names.entries()) {
    const path = objectFile(files, BUCKET, f.name);
    const known = (await db.query(`select 1 from storage.objects where bucket_id = $1 and name = $2`, [BUCKET, f.name])).rows.length > 0;
    if (known && existsSync(path)) { here++; continue; }
    const { data, error } = await server.storage.from(BUCKET).download(f.name);
    if (error || !data) { missed.push(f.name); continue; }
    const bytes = new Uint8Array(await data.arrayBuffer());
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(`${path}.tmp`, bytes, { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
    await db.query(`insert into storage.objects (bucket_id, name, owner, metadata) values ($1, $2, $3, $4::jsonb) on conflict (bucket_id, name) do nothing`,
      [BUCKET, f.name, userId, JSON.stringify({ mimetype: data.type || f.type, size: bytes.length })]);
    here++;
    if (i % 20 === 0) progress?.({ table: "arquivos", server: names.length, here });
  }
  return { table: "arquivos", server: names.length, here, ...(missed.length ? { skipped: `${missed.length} não vieram (${missed.slice(0, 3).join(", ")})` } : {}) };
}
