// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The central point's routes the app reaches through this PC's botd (botd bolso/link.ts CENTRAL_ROUTES): the notices on
// now and "Sugerir uma ideia". The old server's tables for them are gone (central/README.md, "Quadro, avisos").
import type { Announcement } from "./models.ts";

/** An idea botd couldn't send now (an older botd without the route: 404; not linked yet or the central point
 *  unreachable: 5xx) is kept in this PC's database, and botd sends it later (bolso/signals.ts). Anything else (too
 *  short, too many today, not approved) is the central point's answer, said to the person. */
export const ideaKeptHere = (status: number) => status === 404 || status >= 500;

/** What the central point said (`{error}`), or a plain line with the status. */
export function refusal(status: number, text: string): string {
  try { const e = (JSON.parse(text) as { error?: unknown }).error; if (typeof e === "string" && e) return e; } catch { /* not JSON */ }
  return `Não deu para enviar (HTTP ${status}).`;
}

/** The notices as the app shows them, from what the central point answered (extra fields, like the dates, dropped). */
export function noticesFrom(json: unknown): Announcement[] {
  if (!Array.isArray(json)) return [];
  return json.filter((n): n is Record<string, unknown> => !!n && typeof n === "object" && typeof n.id === "string" && typeof n.title === "string")
    .map((n) => ({ id: n.id as string, title: n.title as string, body: typeof n.body === "string" ? n.body : "", link: typeof n.link === "string" ? n.link : null }));
}
