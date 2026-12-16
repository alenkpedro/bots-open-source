// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Separate from every migrated account. Losing the identity must never silently create another owner.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Active } from "./index.ts";

import type { PGlite } from "@electric-sql/pglite";
import { loadKey, newKey, open, seal } from "../e2e.ts";

// Keep the old account key for reading history, shared groups and backups.
export function localWrites(): boolean {
  return process.env.BOTD_STANDALONE === "1" && process.env.BOTD_LOCAL_MAC === "1";
}

export function owner(dir: string): Active {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "ativo.json");
  if (!existsSync(file)) {
    if (["banco", "segredo", "central.json", "arquivos"].some(f => existsSync(join(dir, f))))
      throw new Error("Banco existente sem identidade independente. Restaure ativo.json antes de iniciar.");
    const id = randomUUID();
    writeFileSync(file, JSON.stringify({ independent: true, user_id: id, email: id + "@bots.invalid", since: new Date().toISOString() }),
      { flag: "wx", mode: 0o600 });
  }
  const a = JSON.parse(readFileSync(file, "utf8"));
  if (a.independent !== true || !/^[a-f0-9-]{36}$/.test(a.user_id) || !(a.migrated === true && typeof a.email === "string" && a.email) && a.email !== a.user_id + "@bots.invalid")
    throw new Error("Conta incompatível com o modo independente.");
  return a;
}

export async function accountKey(db: PGlite, root: string, id: string): Promise<string> {
  const check = (await db.query<{check_value: string}>("select check_value from public.e2e_keys where user_id=$1", [id])).rows[0];
  let key = loadKey(root);
  if (check && (!key || open(key, check.check_value) !== "bots-e2e-ok"))
    throw new Error("Chave ausente ou incorreta. Restaure e2e.key deste servidor.");
  if (!key) {
    key = newKey();
    writeFileSync(join(root, "e2e.key"), key.toString("base64"), {flag: "wx", mode: 0o600});
  }
  if (!check) await db.query("insert into public.e2e_keys(user_id,check_value) values ($1,$2)", [id, seal(key, "bots-e2e-ok")]);
  return key.toString("base64");
}
