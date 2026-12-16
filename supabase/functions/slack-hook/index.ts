// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Slack Events API → a Bot's routine. Slack posts here (one URL per routine, ?r=<routine id>);
// a request counts only with a valid X-Slack-Signature made with the Slack app's Signing Secret,
// which the user pasted into that routine (routines.hook_secret), and a timestamp under five
// minutes old. Then a queued routine_runs row carries a short summary of the event, and botd
// (on your Mac) wakes the Bot with it. Deploy with "Verify JWT" off: Slack has no Supabase login.

import { createClient } from "jsr:@supabase/supabase-js@2";

function secretKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try { return Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] as string; } catch { return ""; }
}
const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), { auth: { persistSession: false } });
const enc = new TextEncoder();

export async function validSignature(secret: string, body: string, timestamp: string | null, header: string | null, now = Date.now()): Promise<boolean> {
  if (!timestamp || !header?.startsWith("v0=")) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 300) return false;   // replays
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`v0:${timestamp}:${body}`)));
  const hex = "v0=" + Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  if (hex.length !== header.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ header.charCodeAt(i);
  return diff === 0;
}

/** Whether an event is one this routine wants (and isn't a bot talking, which would loop). */
export function wanted(ev: any, cfg: { channel?: string; events?: string[]; keywords?: string[] }): boolean {
  const events = cfg.events?.length ? cfg.events : ["message"];
  if (!events.includes(ev?.type)) return false;
  if (ev.bot_id || ev.subtype === "bot_message" || ev.subtype === "message_changed" || ev.subtype === "message_deleted") return false;
  const channel = ev.channel ?? ev.item?.channel;
  if (cfg.channel && channel !== cfg.channel && ev.channel_name !== cfg.channel) {
    // A channel by name: Slack sends ids; botd resolves names it can't match here, so accept ids only.
    if (/^[CGD][A-Z0-9]{6,}$/.test(cfg.channel)) return false;
  }
  const words = (cfg.keywords ?? []).filter(Boolean);
  if (words.length && ev.type !== "reaction_added") {
    const text = String(ev.text ?? "").toLowerCase();
    if (!words.some((w) => text.includes(w.toLowerCase()))) return false;
  }
  return true;
}

/** What the Bot needs to know, without the whole payload. */
export function summarize(p: any) {
  const ev = p.event ?? {};
  return {
    source: "slack", event: ev.type ?? null, team: p.team_id ?? null,
    channel: ev.channel ?? ev.item?.channel ?? null, by: ev.user ?? null,
    text: typeof ev.text === "string" ? ev.text.slice(0, 1500) : null,
    reaction: ev.reaction ?? null, thread: ev.thread_ts ?? null, ts: ev.ts ?? ev.event_ts ?? null,
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const id = new URL(req.url).searchParams.get("r") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("unknown routine", { status: 404 });
  const body = await req.text();
  const { data: r } = await admin.from("routines").select("id, user_id, enabled, trigger, trigger_config, hook_secret").eq("id", id).maybeSingle();
  if (!r || r.trigger !== "slack") return new Response("unknown routine", { status: 404 });
  if (!(await validSignature(r.hook_secret, body, req.headers.get("x-slack-request-timestamp"), req.headers.get("x-slack-signature")))) {
    return new Response("bad signature", { status: 401 });
  }
  let payload: any;
  try { payload = JSON.parse(body); } catch { return new Response("send application/json", { status: 400 }); }
  // Slack checks the address once when you save it in Event Subscriptions.
  if (payload.type === "url_verification") return new Response(String(payload.challenge ?? ""), { headers: { "content-type": "text/plain" } });
  // Slack retries when we're slow; the first delivery already queued the run.
  if (req.headers.get("x-slack-retry-num")) return new Response("retry ignored");
  if (!r.enabled) return new Response("paused");
  if (payload.type !== "event_callback" || !wanted(payload.event, r.trigger_config ?? {})) return new Response("ignored");
  const { error } = await admin.from("routine_runs").insert({
    user_id: r.user_id, routine_id: r.id, scheduled_for: new Date().toISOString(), is_test: false, status: "queued",
    event: summarize(payload),
  });
  return new Response(error ? error.message : "queued", { status: error ? 500 : 200 });
});
