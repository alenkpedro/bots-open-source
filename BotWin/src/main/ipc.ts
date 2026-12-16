// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// One generic bridge: the renderer calls window.bots.invoke("area:name", ...args), and each area
// of the main process registers its handlers here. Areas live in their own files (files.ts,
// botd.ts, setup.ts, …) so they can grow independently.

import { ipcMain, type WebContents } from "electron";

type Handler = (...args: any[]) => unknown;
const handlers = new Map<string, Handler>();

export function handle(area: string, fns: Record<string, Handler>) {
  for (const [name, fn] of Object.entries(fns)) {
    const channel = `${area}:${name}`;
    if (handlers.has(channel)) throw new Error(`duplicate IPC handler ${channel}`);
    handlers.set(channel, fn);
  }
}

/** Development's demo mode (features/demo.ts) answers some channels itself: `{ value }` or `{ error }`, null to go on. */
type Override = (channel: string, args: unknown[]) => { value: unknown } | { error: string } | null;
let override: Override | null = null;
export const overrideInvoke = (fn: Override) => { override = fn; };

export function installIpc() {
  ipcMain.handle("bots:invoke", async (_e, channel: string, ...args: unknown[]) => {
    const o = override?.(channel, args);
    if (o) { if ("error" in o) throw new Error(o.error); return o.value; }
    const fn = handlers.get(channel);
    if (!fn) throw new Error(`no IPC handler for ${channel}`);
    return fn(...args);
  });
}

/** Events to the renderer (window.bots.on(event, cb)). */
let target: WebContents | null = null;
export const setEventTarget = (w: WebContents) => { target = w; };
export function emit(event: string, payload?: unknown) {
  if (target && !target.isDestroyed()) target.send("bots:event", event, payload);
}
