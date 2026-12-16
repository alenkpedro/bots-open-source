// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Where things live on this computer. The data folder is botd's own (botd/src/platform.ts
// dataDir): the app and botd share supabase.json, e2e.key, connector-secrets.json, handoff.json,
// takeover and the token, exactly as the Mac app and botd do in ~/Library/Application Support.

import { existsSync } from "node:fs";
import { app } from "electron";
import { homedir } from "node:os";
import { join } from "node:path";

export const IS_WINDOWS = process.platform === "win32";
export const IS_MAC = process.platform === "darwin";

export let independent = false;
export function selectLocal() { independent = true; }
export function dataDir() { return independent ? join(originalDir(), "independente") : originalDir(); }
export function originalDir(): string {
  if (process.env.BOTD_DATA_DIR) return process.env.BOTD_DATA_DIR;
  if (IS_MAC) return join(homedir(), "Library", "Application Support", "BotClone");
  if (IS_WINDOWS) return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "BotClone");
  return join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "BotClone");
}
export const dataPath = (...p: string[]) => join(dataDir(), ...p);

/** ~/BotComputer: the Bots' folder (its workspace subfolder is what they see). */
export const botComputer = () => process.env.BOTD_WORKSPACE ?? (independent && !existsSync(dataPath("migrado.json")) ? dataPath("computador") : join(homedir(), "BotComputer"));
export const workspace = () => join(botComputer(), "workspace");

/** What the installer ships next to the app: runtime/ (node + botd), setup/, supabase.json. */
export function resources(...p: string[]): string {
  return app.isPackaged ? join(process.resourcesPath, ...p) : join(app.getAppPath(), "build", "resources", ...p);
}

export const logsDir = () => dataPath("Logs");
