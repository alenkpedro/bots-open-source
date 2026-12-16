// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Edge Function "push": a Bot's message → a notification on your locked iPhone.
// botd calls it (signed in as you) when a Bot finishes a reply, asks something or needs an
// approval. It reads the message and your devices as you (RLS), and sends through APNs with
// your key. Secrets (supabase secrets set …): APNS_KEY_P8, APNS_KEY_ID, APNS_TEAM_ID,
// APNS_TOPIC (the app's bundle id), APNS_ENV ("development" for Xcode/AltStore builds,
// "production" for TestFlight/App Store). See replica/push.md.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { oneTap, payload, preference, providerToken } from "./apns.ts";

let cached: { token: string; at: number } | null = null;

Deno.serve(async (req) => {
  const env = (k: string) => Deno.env.get(k) ?? "";
  const body = await req.json().catch(() => ({}));
  if (body.ping) return Response.json({ ok: true, configured: !!env("APNS_KEY_P8") });
  if (!env("APNS_KEY_P8")) return Response.json({ sent: 0, why: "APNs isn't set up yet" });

  const auth = req.headers.get("authorization") ?? "";
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { authorization: auth } } });
  const { data: m } = await db.from("messages").select("id, conversation_id, kind, body, author_bot_id").eq("id", body.message_id).maybeSingle();
  if (!m) return Response.json({ sent: 0, why: "no such message" }, { status: 404 });
  const { data: bot } = await db.from("bots").select("name").eq("id", m.author_bot_id).maybeSingle();
  // A request: its id, for Permitir / Negar on the notification (Notifier.swift), and what it is (oneTap).
  const { data: ask } = m.kind === "approval" ? await db.from("approvals").select("id, kind, summary, payload").eq("message_id", m.id).maybeSingle() : { data: null };
  const { data: devices } = await db.from("devices").select("id, apns_token, notify_results, notify_questions, notify_approvals")
    .eq("platform", "ios").not("apns_token", "is", null);

  if (!cached || Date.now() - cached.at > 40 * 60_000) {
    cached = { token: await providerToken(env("APNS_KEY_P8"), env("APNS_KEY_ID"), env("APNS_TEAM_ID")), at: Date.now() };
  }
  const host = env("APNS_ENV") === "production" ? "api.push.apple.com" : "api.sandbox.push.apple.com";
  const pref = preference(m.kind);
  let sent = 0;
  for (const d of devices ?? []) {
    if (!d[pref]) continue;
    const res = await fetch(`https://${host}/3/device/${d.apns_token}`, {
      method: "POST",
      headers: { authorization: `bearer ${cached.token}`, "apns-topic": env("APNS_TOPIC"), "apns-push-type": "alert",
                 "apns-collapse-id": m.id.slice(0, 64), "content-type": "application/json" },
      body: JSON.stringify(payload({ ...m, approval_id: ask?.id ?? null, one_tap: ask ? oneTap(ask, m.body) : false }, bot?.name ?? "Bot")),
    });
    if (res.ok) sent++;
    else if (res.status === 410 || res.status === 400) await db.from("devices").update({ apns_token: null }).eq("id", d.id); // gone or bad
  }
  return Response.json({ sent });
});
