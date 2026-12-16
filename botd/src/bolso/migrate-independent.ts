// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { localKeys } from "./backup.ts";
import { openBolso } from "./db.ts";
import { accountKey, owner } from "./independent.ts";
import { open } from "../e2e.ts";
import type { Active } from "./index.ts";

// Called after launchd has stopped the old writer. The original is the rollback copy.
// Publish the entire installation with one rename, only after closing the verified clone.
export async function migrateIndependent(root: string, expected: string) {
  const source = join(root, "bolso");
  const target = join(root, "independente");
  const active: Active = JSON.parse(readFileSync(join(source, "ativo.json"), "utf8"));
  if (active.user_id !== expected || !/^[a-f0-9-]{36}$/.test(expected) || !existsSync(join(source, "ligado")))
    throw new Error("A conta ativa deste computador mudou.");
  if (existsSync(target)) {
    if (existsSync(join(target, "migrado.json")) && owner(join(target, "bolso")).user_id === expected) return;
    throw new Error("Já existe uma instalação independente. A migração precisa de um destino vazio.");
  }
  if (active.counts?.some((c: {table:string; server:number; here:number; skipped?:string}) =>
      c.here < c.server || (c.skipped && ["arquivos", "bots", "conversations", "messages", "e2e_keys", "routines", "memories"].includes(c.table))))
    throw new Error("A transferência anterior está incompleta. Confira o histórico e os anexos no servidor de origem.");
  if (!existsSync(join(source, "banco", "PG_VERSION")) ||
      ["restaurar.json", "anexos-faltando.json"].some(name => existsSync(join(source, name))))
    throw new Error("Conclua a restauração do banco e dos anexos antes de migrar.");
  const stage = mkdtempSync(join(root, ".migracao-"));
  const dir = join(stage, "bolso");
  try {
    mkdirSync(dir, {mode: 0o700});
    for (const name of ["banco", "arquivos", "sem-backup"]) {
      if (existsSync(join(source, name))) cpSync(join(source, name), join(dir, name), {recursive: true});
    }
    for (const name of ["accounts", "claude", "codex", "computer.json", "limits.json", "operations.json", "routine-suggestions.json", "screens.json", "uploads-fetched.json"]) {
      if (existsSync(join(root, name))) cpSync(join(root, name), join(stage, name), {recursive: true, verbatimSymlinks: true});
    }
    const {db} = await openBolso(join(dir, "banco"));
    try {
      const users = await db.query<{id:string}>("select id from auth.users");
      if (users.rows.length !== 1 || users.rows[0].id !== expected)
        throw new Error("O banco precisa conter somente a conta ativa.");
      if ((await db.query("select 1 from user_settings where cloud_standby")).rows.length)
        throw new Error("Desative Bots na nuvem e aguarde a sincronização antes de migrar.");
      const files = await db.query<{bucket_id:string; name:string; size:string | null}>("select bucket_id,name,metadata->>'size' as size from storage.objects");
      for (const file of files.rows) {
        const path = join(dir, "arquivos", file.bucket_id, file.name);
        const info = statSync(path, {throwIfNoEntry:false});
        if (!info?.isFile() || (file.size != null && info.size !== Number(file.size)))
          throw new Error("Há anexos ausentes ou incompletos. Recupere os arquivos antes de migrar.");
      }
      const check = (await db.query<{check_value:string}>("select check_value from e2e_keys where user_id=$1", [expected])).rows[0];
      if (check) {
        const key = localKeys(root).find(k => open(k, check.check_value) === "bots-e2e-ok");
        if (!key) throw new Error("Recupere a chave de criptografia da conta antes de migrar.");
        writeFileSync(join(stage, "e2e.key"), key.toString("base64"), {mode:0o600});
      }
      await accountKey(db, stage, expected);
      await db.exec("delete from public.bolso_sessions; delete from public.bolso_pairings; update auth.users set encrypted_password=null");
    } finally { await db.close(); }
    writeFileSync(join(dir, "ativo.json"), JSON.stringify({...active, independent:true, migrated:true}), {mode:0o600});
    owner(dir);
    writeFileSync(join(stage, "migrado.json"), JSON.stringify({user_id:expected, at:new Date().toISOString()}), {mode:0o600});
    renameSync(stage, target);
  } finally { rmSync(stage, {recursive:true, force:true}); }
}
