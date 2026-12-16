// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Plain HTTPS reads for the page, from the main process (no CORS): the marketplace import
// (MarketplaceImport.swift reads the public Bot page with URLSession). Also the app's own icon for
// "Sobre o Bots" (the Mac shows NSApp.applicationIconImage).
import { app, nativeImage } from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { handle } from "../ipc.ts";
import { resources } from "../paths.ts";

const MAX_BYTES = 20 * 1024 * 1024;

async function get(url: string): Promise<{ status: number; text: string }> {
  const u = new URL(String(url));
  if (u.protocol !== "https:") throw new Error("Só endereços https.");
  const res = await fetch(u, { headers: { Accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_BYTES) throw new Error("Página grande demais.");
  return { status: res.status, text: new TextDecoder("utf-8").decode(buf) };
}

handle("web", { get });

/** The app icon as a data URL (null when this build has none). */
function icon(): string | null {
  const candidates = [
    resources("icon.png"),
    // In development the Mac app's icon stands in.
    join(app.getAppPath(), "..", "BotMac", "Resources", "Assets.xcassets", "AppIcon.appiconset", "icon_256@2x.png"),
  ];
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    const img = nativeImage.createFromPath(p);
    if (!img.isEmpty()) return img.resize({ width: 168, height: 168, quality: "best" }).toDataURL();
  }
  return null;
}

handle("brand", { icon });
