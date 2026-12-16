// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Every Bot's past versions, kept on this PC (BotBackups.swift): when its name, label, função or
// skills change, the app saves a .bots copy in <data folder>/Versões/<bot>/. The last 30 stay.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { handle } from "../ipc.ts";
import { dataPath } from "../paths.ts";

const KEEP = 30;
/** Only a Bot id (a uuid) names a folder here. */
const folder = (botId: string) => {
  if (!/^[0-9a-zA-Z-]{1,64}$/.test(botId)) throw new Error("bad bot id");
  return dataPath("Versões", botId);
};
const pad = (n: number) => String(n).padStart(2, "0");
/** "2026-10-18 14.03.22", like the Mac's file names. */
const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`;
const saved = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".bots")).sort().reverse() : []);

handle("backups", {
  /** Saves a version of each Bot whose template (sorted, pretty JSON) differs from its newest saved one. */
  save: (list: Array<{ botId: string; json: string }>) => {
    let n = 0;
    for (const { botId, json } of list) {
      try {
        const dir = folder(botId);
        mkdirSync(dir, { recursive: true });
        const files = saved(dir);
        if (files[0] && readFileSync(join(dir, files[0]), "utf8") === json) continue;
        writeFileSync(join(dir, `${stamp()}.bots`), json);
        n++;
        for (const old of files.slice(KEEP - 1)) rmSync(join(dir, old), { force: true });
      } catch { /* next Bot */ }
    }
    return n;
  },
  /** The saved versions of a Bot, with their text and modification time (the renderer parses them). */
  versions: (botId: string) => {
    const dir = folder(botId);
    return saved(dir).map((f) => {
      const p = join(dir, f);
      try { return { path: p, mtimeMs: statSync(p).mtimeMs, text: readFileSync(p, "utf8") }; } catch { return null; }
    }).filter(Boolean);
  },
  /** The folder (made if missing), for Mostrar no Explorer. */
  folder: (botId: string) => { const dir = folder(botId); mkdirSync(dir, { recursive: true }); return dir; },
});
