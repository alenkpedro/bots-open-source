// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The only door between the page and the computer: invoke a main-process handler, or listen
// to its events. Everything typed lives in src/renderer/lib/native.ts.

import { contextBridge, ipcRenderer, webUtils } from "electron";

const listeners = new Map<string, Set<(payload: unknown) => void>>();
ipcRenderer.on("bots:event", (_e, event: string, payload: unknown) => {
  for (const cb of listeners.get(event) ?? []) cb(payload);
});

contextBridge.exposeInMainWorld("bots", {
  platform: process.platform,
  invoke: (channel: string, ...args: unknown[]) => ipcRenderer.invoke("bots:invoke", channel, ...args),
  on: (event: string, cb: (payload: unknown) => void) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event)!.add(cb);
    return () => listeners.get(event)!.delete(cb);
  },
  /** The real path of a dropped or picked File (drag and drop of attachments). */
  pathForFile: (file: File) => webUtils.getPathForFile(file),
});
