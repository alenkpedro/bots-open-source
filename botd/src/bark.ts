// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Notices on the iPhone through Bark (a free app that receives pushes over HTTP), for an iPhone
// app without Apple's push (unsigned): when a Bot finishes, asks or needs your approval. Set up in
// the Mac app (Ajustes › Notificações); the device key stays on this Mac, in the connector secrets
// file, never in Supabase. By default the notice says only who and what kind ("Léo tem uma
// pergunta"); with an encryption key, the text goes too, encrypted, so Bark's server can't read it.

import { createCipheriv, randomBytes } from "node:crypto";
import { readSecrets } from "./connectors.ts";

export type BarkConfig = { key: string; server?: string; encrypt_key?: string };
export const BARK_SECRET_ID = "bark";

export function barkConfig(secrets: Record<string, string> = readSecrets()): BarkConfig | null {
  try {
    const c = JSON.parse(secrets[BARK_SECRET_ID] ?? "") as BarkConfig;
    return c?.key ? c : null;
  } catch { return null; }
}

export type Notice = { botName: string; kind: string; body: string; conversationId: string; botId?: string | null };

/** What the notice says: who and what happened, and the text only when it's encrypted. */
export function barkPayload(n: Notice, withText: boolean) {
  const what = n.kind === "approval" ? "pede sua aprovação" : n.kind === "question" ? "tem uma pergunta" : n.kind === "draft" ? "deixou um rascunho" : "respondeu";
  const text = n.body.replace(/\s+/g, " ").trim();
  return {
    title: n.botName,
    body: withText && text ? (text.length > 240 ? text.slice(0, 240) + "…" : text) : `${n.botName} ${what}.`,
    group: n.botName,
    url: `bots-app://conversa/${n.conversationId}`,
    level: n.kind === "approval" || n.kind === "question" ? "timeSensitive" : "active",
    isArchive: 1,
  };
}

/** A key Bark can use: 16, 24 or 32 plain characters (AES-128, -192 or -256). Counted in bytes:
 *  an accented letter is two, and the cipher would refuse the key. */
export function barkKeyBits(key: string | undefined): 128 | 192 | 256 | null {
  if (!key || !/^[\x20-\x7e]+$/.test(key)) return null;
  const n = Buffer.byteLength(key, "utf8");
  return n === 16 ? 128 : n === 24 ? 192 : n === 32 ? 256 : null;
}

/** Bark's encryption: AES-CBC with your key (its length picks 128, 192 or 256), a fresh 16-character IV each time. */
export function barkEncrypt(payload: object, key: string) {
  const iv = randomBytes(12).toString("base64").slice(0, 16);
  const c = createCipheriv(`aes-${barkKeyBits(key) ?? 128}-cbc`, Buffer.from(key, "utf8"), Buffer.from(iv, "utf8"));
  const ciphertext = Buffer.concat([c.update(JSON.stringify(payload), "utf8"), c.final()]).toString("base64");
  return { ciphertext, iv };
}

/** Sends one notice. Returns why it didn't, or null. */
export async function sendBark(n: Notice, cfg: BarkConfig | null = barkConfig(), f: typeof fetch = fetch): Promise<string | null> {
  if (!cfg) return "Bark isn't set up";
  const server = (cfg.server?.trim() || "https://api.day.app").replace(/\/+$/, "");
  const key = cfg.encrypt_key?.trim();
  const encrypted = barkKeyBits(key) !== null;
  const payload = barkPayload(n, encrypted);
  const body = encrypted ? { device_key: cfg.key, ...barkEncrypt(payload, key!) } : { device_key: cfg.key, ...payload };
  try {
    const r = await f(`${server}/push`, { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify(body) });
    if (!r.ok) return `Bark answered ${r.status}`;
    const j = await r.json().catch(() => ({})) as { code?: number; message?: string };
    return j.code && j.code !== 200 ? `Bark: ${j.message ?? j.code}` : null;
  } catch (e) { return `Bark: ${(e as Error).message}`; }
}
