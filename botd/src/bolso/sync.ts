// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Bots local: the two databases kept in step when the switch changes (Alex 14/11: "eu tinha excluído todos
// os meus Bots, e quando voltei pro modo dentro do servidor eles voltaram, deveria ter sincronizado").
// - While this computer is the server, every row written here is noted (bolso_pending: table, key, upsert or
//   delete). Copies from the server (session_replication_role = replica) aren't: triggers don't run then.
// - Turned off: botd, back on the server, takes what's noted there (sendBack): rows as they are here, parents
//   first; deletions, children first. A row the server refuses (its rules, a constraint) is dropped and said;
//   one that didn't go for the network stays noted for the next start.
// - Turned on again: whatever is still noted goes first, then this database mirrors the server (import.ts):
//   changed rows replaced, rows the server no longer has removed. Nothing deleted comes back.
// - A database from before this (no notes since it became the server): sendBack works out once what changed
//   by comparing both sides with the moment it was first filled (created before and missing on one side:
//   deleted there; created after: new on that side; newer updated_at here: edited here).

import type { SupabaseClient } from "@supabase/supabase-js";
import type { PGlite } from "@electric-sql/pglite";
import { tablesInOrder, type TableInfo } from "./import.ts";

const PAGE = 500;
export const SYNC_TABLES = `
  create table if not exists public.bolso_pending (tbl text not null, pk jsonb not null, op text not null, at timestamptz not null default now(), primary key (tbl, pk));
  create table if not exists public.bolso_sync (key text primary key, value jsonb not null);
  revoke all on public.bolso_pending, public.bolso_sync from anon, authenticated;
  create or replace function public.bolso_note() returns trigger language plpgsql security definer as $$
  declare r jsonb; k jsonb;
  begin
    if tg_op = 'DELETE' then r := to_jsonb(old); else r := to_jsonb(new); end if;
    select jsonb_object_agg(c, r->c) into k from unnest(tg_argv) c;
    insert into public.bolso_pending (tbl, pk, op) values (tg_table_name, k, case when tg_op = 'DELETE' then 'delete' else 'upsert' end)
      on conflict (tbl, pk) do update set op = excluded.op, at = now();
    return null;
  end $$;
  revoke all on function public.bolso_note() from anon, authenticated;`;

/** The notes on every table with a primary key (botd's own bolso_* left out). Run at every start. */
export async function installNotes(db: PGlite) {
  await db.exec(SYNC_TABLES);
  for (const t of await tablesInOrder(db)) {
    if (!t.key.length) continue;
    const args = t.key.map((k) => `'${k.replaceAll("'", "''")}'`).join(", ");
    await db.exec(`drop trigger if exists bolso_note on public."${t.name}"; create trigger bolso_note after insert or update or delete on public."${t.name}" for each row execute function public.bolso_note(${args});`);
  }
  // Since when changes are noted. A database filled before this has no in_sync_at: sendBack compares it once.
  await db.query(`insert into public.bolso_sync (key, value) values ('noting_since', to_jsonb(now())) on conflict do nothing`);
}

export async function syncValue<T>(db: PGlite, key: string): Promise<T | null> {
  return (await db.query<{ value: T }>(`select value from public.bolso_sync where key = $1`, [key])).rows[0]?.value ?? null;
}
export async function setSync(db: PGlite, key: string, value: unknown) {
  await db.query(`insert into public.bolso_sync (key, value) values ($1, $2::jsonb) on conflict (key) do update set value = excluded.value`, [key, JSON.stringify(value)]);
}

/** L == S as of now (end of a mirror): from here on, only the notes say what changed. */
export async function markInSync(db: PGlite, userId: string) {
  await setSync(db, "in_sync_at", new Date().toISOString());
  await setSync(db, "user_id", userId);
}

/** A database from before the notes: it was this computer's server (sessions were opened on it, it holds Bots)
 *  but was never marked in step nor compared. Never a new, empty one: compared with the server, everything
 *  there would look deleted here. */
async function fromBeforeNotes(db: PGlite): Promise<boolean> {
  if (await syncValue(db, "in_sync_at") || await syncValue(db, "compared_at")) return false;
  const has = async (t: string) => (await db.query(`select 1 from public.${t} limit 1`)).rows.length > 0;
  return (await has("bolso_sessions")) && (await has("bots"));
}

/** Something to take to the server: notes, or a database from before the notes. */
export async function needsSendBack(db: PGlite): Promise<boolean> {
  return (await db.query(`select 1 from public.bolso_pending limit 1`)).rows.length > 0 || fromBeforeNotes(db);
}

const keyOf = (t: TableInfo, row: Record<string, unknown>) => JSON.stringify(t.key.map((k) => row[k]));
const pkOf = (t: TableInfo, row: Record<string, unknown>) => Object.fromEntries(t.key.map((k) => [k, row[k]]));
async function note(db: PGlite, t: TableInfo, rows: Record<string, unknown>[], op: "upsert" | "delete") {
  for (let i = 0; i < rows.length; i += PAGE) {
    const pks = rows.slice(i, i + PAGE).map((r) => pkOf(t, r));
    await db.query(`insert into public.bolso_pending (tbl, pk, op) select $1, p, $2 from jsonb_array_elements($3::jsonb) p on conflict (tbl, pk) do update set op = excluded.op`,
      [t.name, op, JSON.stringify(pks)]);
  }
}

/** Everything the account reads in one server table, or null when the server won't show it. */
async function serverRows(server: SupabaseClient, t: TableInfo): Promise<Record<string, unknown>[] | null> {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    let q = server.from(t.name).select("*");
    for (const k of t.key) q = q.order(k, { ascending: true });
    const { data, error } = await q.range(from, from + 999);
    if (error) return null;
    out.push(...(data ?? []));
    if ((data?.length ?? 0) < 1000) return out;
  }
}

const time = (v: unknown) => (v ? Date.parse(String(v)) : NaN);

/** Once, for a database filled before the notes existed: what changed on each side since `base` (when it was
 *  first filled), as notes. Rows changed on the server meanwhile are left for the mirror to bring. */
export async function compareOnce(server: SupabaseClient, db: PGlite, base: Date): Promise<{ upserts: number; deletes: number }> {
  let upserts = 0, deletes = 0;
  for (const t of await tablesInOrder(db)) {
    if (!t.key.length) continue;
    const there = await serverRows(server, t);
    if (!there) continue;
    const here = (await db.query<{ r: Record<string, unknown> }>(`select to_jsonb(x) r from public."${t.name}" x`)).rows.map((r) => r.r);
    const hereBy = new Map(here.map((r) => [keyOf(t, r), r])), thereBy = new Map(there.map((r) => [keyOf(t, r), r]));
    const created = t.columns.includes("created_at"), updated = t.columns.includes("updated_at");
    // On the server, not here, made before this computer was filled: deleted here.
    const gone = created ? there.filter((r) => !hereBy.has(keyOf(t, r)) && time(r.created_at) < base.getTime()) : [];
    // Here, not on the server, made after: new here. (Made before and missing there: deleted there, the mirror drops it.)
    const fresh = here.filter((r) => !thereBy.has(keyOf(t, r)) && (!created || !(time(r.created_at) < base.getTime())));
    // On both, edited here after the server's copy was.
    const edited = updated ? here.filter((r) => { const s = thereBy.get(keyOf(t, r)); return s && time(r.updated_at) > time(s.updated_at); }) : [];
    await note(db, t, gone, "delete");
    await note(db, t, [...fresh, ...edited], "upsert");
    upserts += fresh.length + edited.length; deletes += gone.length;
  }
  await setSync(db, "compared_at", new Date().toISOString());
  return { upserts, deletes };
}

/** A refusal that won't change by trying again (rules, constraints, a bad value), versus the network. */
// PGRST3xx is the session (expired, not signed in): that one is tried again, like the network.
const refused = (e: { code?: string; message?: string }) => /^(42|23|22|P0|PGRST[12])/.test(String(e.code ?? ""));

export type SentBack = { upserts: number; deletes: number; refused: { table: string; why: string; n: number }[]; left: number; error?: string };

/** The notes, taken to the server as the account; each one that went (or was refused) is crossed off. */
export async function pushNotes(server: SupabaseClient, db: PGlite, log: (s: string) => void = () => {}): Promise<SentBack> {
  const tables = (await tablesInOrder(db)).filter((t) => t.key.length);
  const out: SentBack = { upserts: 0, deletes: 0, refused: [], left: 0 };
  const done = async (t: TableInfo, pks: unknown[]) =>
    db.query(`delete from public.bolso_pending p using jsonb_array_elements($2::jsonb) as k(v) where p.tbl = $1 and p.pk = k.v`, [t.name, JSON.stringify(pks)]);
  const refuse = async (t: TableInfo, pks: unknown[], why: string) => {
    out.refused.push({ table: t.name, why, n: pks.length });
    log(`bolso: o servidor recusou ${pks.length} em ${t.name}: ${why}`);
    await done(t, pks);
  };
  try {
    // Rows as they are here, parents before children.
    for (const t of tables) {
      const pending = (await db.query<{ pk: Record<string, unknown> }>(`select pk from public.bolso_pending where tbl = $1 and op = 'upsert'`, [t.name])).rows.map((r) => r.pk);
      for (let i = 0; i < pending.length; i += PAGE) {
        const pks = pending.slice(i, i + PAGE);
        const keys = t.key.map((k) => `"${k}"`).join(", ");
        const rows = (await db.query<{ r: Record<string, unknown> }>(`select to_jsonb(x) r from public."${t.name}" x where (${keys}) in
          (select ${keys} from jsonb_populate_recordset(null::public."${t.name}", $1::jsonb))`, [JSON.stringify(pks)])).rows.map((r) => {
          const row: Record<string, unknown> = {};
          for (const c of t.columns) if (c in r.r) row[c] = r.r[c];
          return row;
        });
        if (rows.length) {
          const { error } = await server.from(t.name).upsert(rows, { onConflict: t.key.join(",") });
          if (error && !refused(error)) throw new Error(`${t.name}: ${error.message}`);
          // One refused row refuses the batch: row by row, so the others still go.
          if (error) for (const r of rows) {
            const one = await server.from(t.name).upsert(r, { onConflict: t.key.join(",") });
            if (one.error && !refused(one.error)) throw new Error(`${t.name}: ${one.error.message}`);
            if (one.error) await refuse(t, [pkOf(t, r)], one.error.message); else out.upserts++;
          } else out.upserts += rows.length;
        }
        // A noted row that isn't here anymore was deleted after: its delete note replaced this one, so nothing else to do.
        await done(t, pks);
      }
    }
    // Deletions, children before parents.
    for (const t of [...tables].reverse()) {
      const pending = (await db.query<{ pk: Record<string, unknown> }>(`select pk from public.bolso_pending where tbl = $1 and op = 'delete'`, [t.name])).rows.map((r) => r.pk);
      for (const pk of pending) {
        const { error } = await server.from(t.name).delete().match(pk);
        if (error && !refused(error)) throw new Error(`${t.name}: ${error.message}`);
        if (error) await refuse(t, [pk], error.message); else out.deletes++;
        await done(t, [pk]);
      }
    }
  } catch (e) { out.error = (e as Error).message; }
  out.left = (await db.query<{ n: number }>(`select count(*)::int n from public.bolso_pending`)).rows[0].n;
  return out;
}

/** What changed on this computer, to the server: compared once for an older database, then the notes.
 *  Only for the account whose data this is (another account signed in on the server: nothing goes). */
export async function sendBack(server: SupabaseClient, db: PGlite, me: { id: string }, log: (s: string) => void = () => {}): Promise<SentBack | null> {
  const owner = await syncValue<string>(db, "user_id");
  const known = owner ? owner === me.id : (await db.query(`select 1 from auth.users where id = $1`, [me.id])).rows.length > 0;
  if (!known) { log("bolso: os dados deste computador são de outra conta; nada vai para o servidor"); return null; }
  if (await fromBeforeNotes(db)) {
    // When this database was first filled: its first migrations ran right before the first copy.
    const base = (await db.query<{ at: Date }>(`select min(applied_at) at from public.bolso_migrations`)).rows[0]?.at;
    if (base) {
      const c = await compareOnce(server, db, new Date(base));
      log(`bolso: comparado com o servidor desde ${new Date(base).toISOString()}: ${c.upserts} para gravar, ${c.deletes} para apagar`);
    }
  }
  await setSync(db, "user_id", me.id);
  const r = await pushNotes(server, db, log);
  log(`bolso: levado ao servidor: ${r.upserts} gravadas, ${r.deletes} apagadas${r.refused.length ? `, ${r.refused.reduce((n, x) => n + x.n, 0)} recusadas` : ""}${r.left ? `, ${r.left} ficam para a próxima (${r.error})` : ""}`);
  return r;
}
