// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Sem perder nada" (Alex 14/11): the central point knows who came from the old server (origin "server") and, once a
// computer says so, that their data came home (moved_at). Without it, a brand-new computer of someone whose data
// was still only on the old server started empty, as if the account were new. botd says it after "Trazendo seus
// dados" (ativo.json with the counts) or a restored backup (ativo.json with `restored`), as this computer
// (POST /computer/v1/moved), once per account: noted in bolso/mudanca-avisada. A computer not linked to the central
// point yet (a new one: the app links it at its first sign-in here) says it as soon as it is; without network, at a
// later try. A new account that started empty says nothing: its data never was anywhere else.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CentralLink } from "./link.ts";

type ActiveFile = { user_id?: string; counts?: unknown[]; restored?: string };

/** How this computer's account came home: from the old server, from a backup, or not at all (null). */
export function cameHomeVia(dir: string): { userId: string; via: "server" | "backup" } | null {
  let a: ActiveFile;
  try { a = JSON.parse(readFileSync(join(dir, "ativo.json"), "utf8")) as ActiveFile; } catch { return null; }
  if (!a.user_id) return null;
  if (a.restored) return { userId: a.user_id, via: "backup" };
  if (Array.isArray(a.counts)) return { userId: a.user_id, via: "server" };
  return null;
}

/** Tells the central point once; true when it's said (now or before). */
export async function reportMoved(dir: string, link: CentralLink | null, log: (m: string) => void = () => {}): Promise<boolean> {
  const home = cameHomeVia(dir);
  if (!home) return false;
  const mark = join(dir, "mudanca-avisada");
  if (existsSync(mark) && readFileSync(mark, "utf8").trim() === home.userId) return true;
  if (!link || !link.has(home.userId)) return false;
  try {
    const r = await link.call(home.userId, "/computer/v1/moved", { method: "POST", body: JSON.stringify({ via: home.via }) });
    if (!r?.ok) { log(`central: avisar que os dados chegaram: ${r ? r.status : "sem chave"}`); return false; }
    writeFileSync(mark, home.userId, { mode: 0o600 });
    log(`central: os dados desta conta chegaram a este computador (${home.via === "server" ? "do servidor antigo" : "de um backup"})`);
    return true;
  } catch (e) { log(`central: avisar que os dados chegaram: ${(e as Error).message}`); return false; }
}

/** At start, after this computer is linked (an app's sign-in), and every hour until it's said. */
export function keepReportingMoved(dir: string, link: CentralLink | null, log?: (m: string) => void): { now: () => Promise<boolean>; stop: () => void } {
  let busy: Promise<boolean> | null = null;
  const timer = setInterval(() => void now(), 3600_000);
  timer.unref();
  const now = () => (busy ??= reportMoved(dir, link, log).then((said) => { if (said) clearInterval(timer); return said; }).finally(() => { busy = null; }));
  void now();
  return { now, stop: () => clearInterval(timer) };
}
