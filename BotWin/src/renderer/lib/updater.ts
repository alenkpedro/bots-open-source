// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The updater as the page sees it (src/main/features/updater.ts): its state, pushed by the main
// process as "updater:state", and check / install. Menu "Procurar atualizações…" dispatches
// "bots:checkUpdates" (App.tsx), which starts a manual check here.
import { useEffect, useSyncExternalStore } from "react";
import { native, on } from "./native.ts";

export type UpdaterState = {
  phase: "idle" | "checking" | "upToDate" | "downloading" | "ready" | "failed";
  version?: string; progress?: number; error?: string;
};

let current: UpdaterState = { phase: "idle" };
let appVersion = "";
const listeners = new Set<() => void>();
const publish = (s: UpdaterState) => { current = s; for (const l of listeners) l(); };

let started = false;
function ensureStarted() {
  if (started || typeof window === "undefined" || !window.bots) return;
  started = true;
  on("updater:state", (s: UpdaterState) => { if (s && typeof s.phase === "string") publish(s); });
  native.call<UpdaterState>("updater:state").then((s) => { if (s?.phase) publish(s); }).catch(() => {});
  native.app.version().then((v) => { appVersion = v; for (const l of listeners) l(); }).catch(() => {});
  window.addEventListener("bots:checkUpdates", () => void checkForUpdates());
}
ensureStarted();

export async function checkForUpdates(quiet = false): Promise<UpdaterState> {
  // Shown at once, so the dialog never sits on a stale "failed" while the main process starts.
  if (current.phase === "failed" || current.phase === "idle" || current.phase === "upToDate") publish({ phase: "checking" });
  try {
    const s = await native.call<UpdaterState>("updater:check", { quiet });
    if (s?.phase) publish(s);
  } catch {
    publish(quiet ? { phase: "idle" } : { phase: "failed", error: "Não deu para procurar atualizações agora." });
  }
  return current;
}

export async function installUpdate() {
  try { await native.call<boolean>("updater:install"); }
  catch { publish({ phase: "failed", error: "Não deu para instalar a atualização." }); }
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function useUpdater() {
  useEffect(ensureStarted, []);
  const state = useSyncExternalStore(subscribe, () => current);
  const version = useSyncExternalStore(subscribe, () => appVersion);
  return { state, currentVersion: version || "?", check: checkForUpdates, install: installUpdate };
}
