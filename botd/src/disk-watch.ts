// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Disco quase cheio (Grok Bot 0.71.2, Alex 26/10): quando o disco do Mac (ou do PC) onde os Bots trabalham fica
// com pouco espaço, o Bot principal avisa uma vez no chat dele, diz os maiores arquivos da pasta dos Bots e
// pergunta o que apagar. Ele só apaga o que você disser, e apagar continua pedindo o seu ok no cartão.
import { statfsSync, readdirSync, lstatSync } from "node:fs";
import { join, relative } from "node:path";
import type { DataLayer, Message } from "./store.ts";
import { primaryBot } from "./store.ts";
import { directConversation } from "./team.ts";
import { workspaceRoot, HOST } from "./platform.ts";

/** Low: under 5 GB free, or under 3% of the disk. */
export const LOW_BYTES = 5 * 1024 ** 3;
const LOW_SHARE = 0.03;
/** Said again only after this long (and only if it's still low). */
export const WARN_EVERY_MS = 3 * 86_400_000;
const GB = 1024 ** 3, MB = 1024 ** 2;

export type Disk = { free: number; total: number };
export type BigFile = { path: string; size: number };

export function diskOf(path = workspaceRoot()): Disk | null {
  try { const s = statfsSync(path); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; }
}
export const isLow = (d: Disk) => d.free < LOW_BYTES || d.free < d.total * LOW_SHARE;

/** The biggest files in the Bots' folder (over 50 MB), biggest first; a walk with a limit, so a huge folder doesn't stall botd. */
export function biggestFiles(root = workspaceRoot(), count = 5, maxEntries = 50_000): BigFile[] {
  const found: BigFile[] = [];
  const stack = [root];
  let seen = 0;
  while (stack.length && seen < maxEntries) {
    const dir = stack.pop()!;
    let names: string[];
    try { names = readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (++seen > maxEntries) break;
      const path = join(dir, name);
      try {
        const st = lstatSync(path);
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) stack.push(path);
        else if (st.isFile() && st.size >= 50 * MB) found.push({ path, size: st.size });
      } catch { /* gone */ }
    }
  }
  return found.sort((a, b) => b.size - a.size).slice(0, count);
}

const size = (n: number) => n >= GB ? `${(n / GB).toFixed(1).replace(".", ",")} GB` : `${Math.round(n / MB)} MB`;

/** The warning, in the main Bot's own chat; null when there's nothing to say (not low, said recently, no main Bot). */
export function warnLowDisk(store: DataLayer, disk: Disk | null, files: () => BigFile[], now = Date.now(), root = workspaceRoot()): Message | null {
  if (!disk || !isLow(disk)) return null;
  const bot = primaryBot(store);
  const conv = bot && directConversation(store, bot.id);
  if (!bot || !conv) return null;
  const last = store.all("messages").filter((m) => (m.payload as { disk_low?: unknown })?.disk_low).map((m) => Date.parse(m.created_at)).sort().at(-1);
  if (last && now - last < WARN_EVERY_MS) return null;
  const big = files();
  const list = big.map((f) => `• ${relative(root, f.path) || f.path} (${size(f.size)})`).join("\n");
  const body = `O disco do ${HOST} está quase cheio: sobram ${size(disk.free)}. ` +
    (big.length ? `Os maiores arquivos na pasta dos Bots são:\n${list}\n\nQuer que eu apague algum? Só apago o que você disser.`
      : "Na pasta dos Bots não há arquivos grandes; vale olhar os outros arquivos do disco.");
  return store.insert("messages", {
    conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body,
    payload: { disk_low: { free: disk.free, files: big.map((f) => ({ path: f.path, size: f.size })) } }, status: "done", client_id: null,
  } as never) as Message;
}

/** Checked a minute after start, then every hour. */
export function startDiskWatch(store: () => DataLayer | null, log: (m: string) => void = console.log): () => void {
  const pass = () => {
    const s = store();
    if (!s) return;
    try { if (warnLowDisk(s, diskOf(), () => biggestFiles())) log("disk: low, told the main Bot's chat"); } catch (e) { log(`disk: ${(e as Error).message}`); }
  };
  const first = setTimeout(pass, 60_000);
  const t = setInterval(pass, 3600_000);
  first.unref?.(); t.unref?.();
  return () => { clearTimeout(first); clearInterval(t); };
}
