// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The parts of bolso.ts that need no Electron (the tests run them): where the backups go on this PC and what the
// pairing QR carries.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Where botd puts the backups (botd/src/bolso/backup.ts cloudDrive): iCloud for Windows' folder, else OneDrive's;
 *  null when this PC has neither (the backup has nowhere to go). On a Mac (developing this app there), iCloud Drive. */
export function backupDrive(home = homedir(), env: Record<string, string | undefined> = process.env, exists: (path: string) => boolean = existsSync,
  platform: string = process.platform): { name: string; folder: string } | null {
  if (platform === "darwin") {
    const icloud = join(home, "Library", "Mobile Documents", "com~apple~CloudDocs");
    return exists(icloud) ? { name: "iCloud Drive", folder: join(icloud, ".bots", "backups") } : null;
  }
  const icloud = join(home, "iCloudDrive");
  if (exists(icloud)) return { name: "iCloud Drive", folder: join(icloud, ".bots", "backups") };
  const onedrive = env.OneDrive;
  return onedrive && exists(onedrive) ? { name: "OneDrive", folder: join(onedrive, ".bots", "backups") } : null;
}

/** What the iPhone reads from the QR (LocalServer.qrPayload): where to reach this PC on the bridge, its publishable key,
 *  the code for once and, when the conversations are encrypted, the account's key (its recovery code). Sorted keys. */
export function pairingQR(p: { bridge?: string; host?: string; code?: string; key: string; e2e?: string | null }): string {
  const obj: Record<string, string> = { bots: "parear", code: p.code ?? "", key: p.key, url: `${p.bridge}/h/${p.host}` };
  if (p.e2e) obj.e2e = p.e2e;
  return JSON.stringify(Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b))));
}
