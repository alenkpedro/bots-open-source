// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Applies supabase/migrations/*.sql in order, once each, inside a transaction per file.
//   npm run db:migrate
// Needs DATABASE_URL in .env.local: Supabase dashboard → Connect → "Session pooler" connection string.
// (Equivalent to `supabase link && supabase db push` if you prefer the Supabase CLI.)

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) { console.error("Missing DATABASE_URL in .env.local (see .env.example)."); process.exit(1); }

const dir = join(import.meta.dirname, "..", "..", "supabase", "migrations");
const client = new pg.Client({ connectionString: url, ssl: url.includes("localhost") ? false : { rejectUnauthorized: false } });
await client.connect();
try {
  await client.query(`create table if not exists public._migrations (name text primary key, applied_at timestamptz not null default now())`);
  await client.query(`alter table public._migrations enable row level security`); // invisible to the API
  const done = new Set((await client.query<{ name: string }>("select name from public._migrations")).rows.map((r) => r.name));
  const pending = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().filter((f) => !done.has(f));
  if (!pending.length) console.log("Database is up to date.");
  for (const file of pending) {
    await client.query("begin");
    try {
      await client.query(readFileSync(join(dir, file), "utf8"));
      await client.query("insert into public._migrations (name) values ($1)", [file]);
      await client.query("commit");
      console.log(`applied ${file}`);
    } catch (e) {
      await client.query("rollback");
      console.error(`failed on ${file}: ${(e as Error).message}`);
      process.exit(1);
    }
  }
} finally { await client.end(); }
