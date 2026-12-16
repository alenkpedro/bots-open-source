// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the roadmap's "Sugerir uma ideia" form may send, checked before anything is written.
// Kept apart from index.ts (no Deno APIs) so botd's tests can run it.

export const LIMIT_PER_HOUR = 5;
export const ORIGINS = ["https://updates.example.invalid", "https://updates.example.invalid"];

export type Checked = { ok: true; spam: boolean; body: string; contact: string | null } | { ok: false; error: string };

/** The idea and the optional e-mail, trimmed; a filled honeypot ("website") is a bot: accepted quietly, never saved. */
export function cleanIdea(input: unknown): Checked {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (typeof o.website === "string" && o.website.trim()) return { ok: true, spam: true, body: "", contact: null };
  const body = typeof o.body === "string" ? o.body.replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim() : "";
  if (body.length < 10 || body.length > 2000) return { ok: false, error: "A ideia precisa ter entre 10 e 2000 caracteres." };
  if ((body.match(/https?:\/\/|www\./gi) ?? []).length > 2) return { ok: false, error: "Mande no máximo 2 links." };
  const raw = typeof o.contact === "string" ? o.contact.trim() : "";
  if (raw && (raw.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw))) return { ok: false, error: "Esse e-mail não parece certo." };
  return { ok: true, spam: false, body, contact: raw || null };
}

/** The site itself, or a local preview (localhost / 127.0.0.1 on any port). */
export function allowedOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (ORIGINS.includes(origin)) return origin;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ? origin : null;
}

/** Who sent it, without keeping the address: a salted SHA-256 of the IP, only for the hourly limit. */
export async function ipHash(ip: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${ip}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}
