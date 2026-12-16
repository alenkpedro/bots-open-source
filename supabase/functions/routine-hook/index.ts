// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Any service's webhook → a Bot's routine (Stripe, HubSpot, Typeform, Zapier, Calendly…). It posts
// to ?r=<routine id>&k=<that routine's secret>: the key in the address works for services that
// don't sign what they send. A queued routine_runs row carries a short summary of the event, and
// botd (on your Mac) wakes the Bot with it. Deploy with "Verify JWT" off: these services have no
// Supabase login.

import { createClient } from "jsr:@supabase/supabase-js@2";

function secretKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try { return Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] as string; } catch { return ""; }
}
const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), { auth: { persistSession: false } });

/** A service sending without pause can't flood the Bot (each event is a model turn). Counted on the
 *  routine itself: routine_runs keeps only the last 20 rows, so it can't be counted there. */
const PER_HOUR = 30;
const MAX_BODY = 256 * 1024;

function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The event's type, as each service names it: Stripe's type, HubSpot's subscriptionType, or a generic event/type field. */
export function eventType(p: any): string | null {
  const one = Array.isArray(p) ? p[0] : p;
  const t = one?.type ?? one?.subscriptionType ?? one?.event_type ?? one?.event ?? one?.topic ?? null;
  return typeof t === "string" ? t.slice(0, 120) : null;
}

/** What the Bot needs, without the whole payload: the type, and the payload's first fields, short. */
export function summarize(service: string, p: any, raw: string) {
  const data = p?.data?.object ?? (Array.isArray(p) ? p.slice(0, 5) : p);
  let fields: string;
  try { fields = JSON.stringify(data ?? raw); } catch { fields = raw; }
  return { source: "webhook", service, type: eventType(p), data: fields.slice(0, 3000) };
}

Deno.serve(async (req) => {
  // Some services check the address with a GET first (and a few echo a challenge back).
  const url = new URL(req.url);
  if (req.method === "GET") return new Response(url.searchParams.get("challenge") ?? "ok");
  if (req.method !== "POST") return new Response("ok");
  const id = url.searchParams.get("r") ?? "", key = url.searchParams.get("k") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("unknown routine", { status: 404 });
  const { data: r } = await admin.from("routines").select("id, user_id, enabled, trigger, trigger_config, hook_secret").eq("id", id).maybeSingle();
  if (!r || r.trigger !== "webhook") return new Response("unknown routine", { status: 404 });
  if (!key || !same(key, r.hook_secret)) return new Response("bad key", { status: 401 });
  if (!r.enabled) return new Response("paused", { status: 202 });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return new Response("too large", { status: 413 });
  let payload: any = null;
  try { payload = JSON.parse(raw); } catch { payload = Object.fromEntries(new URLSearchParams(raw)); }   // form posts too
  const wanted: string[] = Array.isArray(r.trigger_config?.events) ? r.trigger_config.events : [];
  const type = eventType(payload);
  if (wanted.length && (!type || !wanted.includes(type))) return new Response("ignored", { status: 202 });
  const hour = new Date().toISOString().slice(0, 13);
  const hits = r.trigger_config?.hits?.hour === hour ? Number(r.trigger_config.hits.n ?? 0) : 0;
  if (hits >= PER_HOUR) return new Response("too many events this hour", { status: 429 });
  await admin.from("routines").update({ trigger_config: { ...r.trigger_config, hits: { hour, n: hits + 1 } } }).eq("id", r.id);
  const { error } = await admin.from("routine_runs").insert({
    user_id: r.user_id, routine_id: r.id, scheduled_for: new Date().toISOString(), is_test: false, status: "queued",
    event: summarize(String(r.trigger_config?.service ?? "webhook"), payload, raw),
  });
  return new Response(error ? error.message : "queued", { status: error ? 500 : 202 });
});
