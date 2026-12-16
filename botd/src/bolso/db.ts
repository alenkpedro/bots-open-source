// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bots' database on this computer (Bots local, replica/local.md): the same Postgres schema as the server
// (supabase/migrations), in PGlite inside botd, with the little of Supabase those migrations expect (roles and
// their default grants, auth.uid() from the request's claims, storage, realtime.messages and its topic, the
// realtime publication). A migration runs once: the applied ones are kept in bolso_migrations, so a new one
// in a botd update runs when that botd starts.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

/** The copy that goes with botd in the apps and agent updates (botd/migrations), or the repository's. */
export function migrationsDir(): string {
  // Walk up to botd's own folder (sealed, this code sits in src/main.mjs; in development, in src/bolso/).
  let root = import.meta.dirname;
  while (!existsSync(join(root, "package.json")) && dirname(root) !== root) root = dirname(root);
  const options = [process.env.BOTD_MIGRATIONS, join(root, "migrations"), join(root, "..", "supabase", "migrations")];
  const found = options.find((d) => d && existsSync(d));
  if (!found) throw new Error("the database migrations aren't with this botd");
  return found;
}

const SUPABASE_BASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create schema storage; create schema realtime;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}',
    encrypted_password text, email_confirmed_at timestamptz, created_at timestamptz default now(), last_sign_in_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
  create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.email() returns text language sql stable as $$ select auth.jwt() ->> 'email' $$;
  create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now());
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, metadata jsonb, created_at timestamptz default now());
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
  alter table storage.objects enable row level security;
  create table realtime.messages (id bigserial primary key, topic text, extension text, payload jsonb, event text, private boolean default true, inserted_at timestamptz default now());
  alter table realtime.messages enable row level security;
  create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
  create publication supabase_realtime;
  grant usage on schema public, auth, storage, realtime to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  grant select on auth.users to authenticated, service_role;
  grant all on storage.objects, storage.buckets, realtime.messages to authenticated, service_role;
  grant usage, select on all sequences in schema realtime to authenticated, service_role;
  create table public.bolso_migrations (name text primary key, applied_at timestamptz not null default now());
  revoke all on public.bolso_migrations from anon, authenticated;`;

export type Bolso = { db: PGlite; applied: string[] };

/** Opens (or makes) the database in `dataDir` (in memory without one) and runs the migrations it hasn't. */
export async function openBolso(dataDir?: string, dir = migrationsDir()): Promise<Bolso> {
  const db = await PGlite.create({ ...(dataDir ? { dataDir } : {}), extensions: { pgcrypto, pg_trgm } });
  const fresh = !(await db.query<{ ok: boolean }>(`select to_regclass('public.bolso_migrations') is not null as ok`)).rows[0].ok;
  if (fresh) await db.exec(SUPABASE_BASE);
  const done = new Set((await db.query<{ name: string }>(`select name from public.bolso_migrations`)).rows.map((r) => r.name));
  const applied: string[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
    if (done.has(f)) continue;
    // One transaction each: a migration that fails leaves nothing half done, and runs again next start.
    await db.transaction(async (tx) => {
      await tx.exec(readFileSync(join(dir, f), "utf8"));
      await tx.query(`insert into public.bolso_migrations (name) values ($1)`, [f]);
    });
    applied.push(f);
  }
  return { db, applied };
}
