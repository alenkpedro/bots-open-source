// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export function installation(root: string) {
  const has = (name: string) => existsSync(join(root, name));
  const read = (name: string) => JSON.parse(readFileSync(join(root, name), "utf8"));
  if (has("independente")) {
    if (has("independente/primeiro-inicio") && !has("independente/bolso/ativo.json") &&
        !has("independente/bolso/banco") && !has("bolso") && !has("central/session.json")) return { kind: "local" } as const;
    const a = read("independente/bolso/ativo.json");
    if (a.independent !== true || !a.user_id || (has("bolso/ativo.json") &&
        (!a.migrated || read("bolso/ativo.json").user_id !== a.user_id || read("independente/migrado.json").user_id !== a.user_id)))
      throw new Error("Confira a identidade da instalação independente antes de continuar.");
    return { kind: "local" } as const;
  }
  if (has("bolso/ativo.json") && has("bolso/ligado") && !has("bolso/restaurar.json")) {
    const id = read("bolso/ativo.json").user_id;
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Conta anterior inválida.");
    if (has("central/session.json") && read("central/session.json").user?.id !== id)
      throw new Error("A sessão anterior pertence a outra conta.");
    return { kind: "migrate", id } as const;
  }
  if (["central/session.json", "bolso", "e2e.key", "handoff.json"].some(has) ||
      (has(".") && readdirSync(root).some(n => n.startsWith("session")))) return { kind: "legacy" } as const;
  return { kind: "new" } as const;
}
