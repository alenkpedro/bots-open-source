// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Apps conectados (AppKeys.swift; botd/src/app-api.ts): another app on this PC reads your Bots (their memories
// and their work as it happens) with a key of its own, only reading. The key is shown once; app-keys.json keeps
// only its sha256. Revoking removes the line and botd refuses it at once. botd writes when it last saw each key
// (app-keys-used.json) and where it listens (app-api.json), in the same data folder.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { handle } from "../ipc.ts";
import { dataPath } from "../paths.ts";

type Entry = { id: string; name: string; hash: string; created_at: string };
const file = () => dataPath("app-keys.json");
const readJSON = <T>(p: string, fallback: T): T => { try { return JSON.parse(readFileSync(p, "utf8")) as T; } catch { return fallback; } };
const all = () => { const v = readJSON<Entry[]>(file(), []); return Array.isArray(v) ? v : []; };
export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

/** Only the app writes this file; written whole and put in place in one step (0600 where that means something). */
function save(entries: Entry[]) {
  mkdirSync(dirname(file()), { recursive: true });
  const tmp = file() + ".app.tmp";
  rmSync(tmp, { force: true });
  writeFileSync(tmp, JSON.stringify(entries), { mode: 0o600 });
  renameSync(tmp, file());
}

handle("appKeys", {
  list: () => all(),
  lastUsed: () => readJSON<Record<string, string>>(dataPath("app-keys-used.json"), {}),
  address: () => readJSON<{ url?: string }>(dataPath("app-api.json"), {}).url ?? "http://127.0.0.1:4518/v1",
  /** A new key for an app: returned once (to show); only its hash is kept. */
  create: (name: string) => {
    const key = "bk_" + randomBytes(32).toString("hex");
    save([...all(), { id: randomUUID(), name: String(name ?? "").trim().slice(0, 60) || "App", hash: hashKey(key), created_at: new Date().toISOString() }]);
    return key;
  },
  revoke: (id: string) => { save(all().filter((e) => e.id !== id)); return true; },
});
