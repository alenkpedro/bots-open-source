// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// GitHub webhook → a Bot's routine. GitHub posts here (one URL per routine, ?r=<routine id>);
// the delivery is accepted only with a valid X-Hub-Signature-256 made with that routine's own
// secret. Then a queued routine_runs row carries a short summary of the event, and botd (on
// your Mac) wakes the Bot with it. Deploy with "Verify JWT" off: GitHub has no Supabase login.

import { createClient } from "jsr:@supabase/supabase-js@2";

// The project's secret key (the legacy service-role one, or the new secret key), to write past RLS.
function secretKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try { return Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] as string; } catch { return ""; }
}
const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), { auth: { persistSession: false } });
const enc = new TextEncoder();

async function validSignature(secret: string, body: string, header: string | null): Promise<boolean> {
  if (!header?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  const given = header.slice(7);
  if (given.length !== hex.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

/** What the Bot needs to know, without the whole payload. */
export function summarize(event: string, p: any) {
  const item = p.pull_request ?? p.issue ?? p.release ?? p.discussion ?? p.check_run ?? p.workflow_run ?? null;
  return {
    event, action: p.action ?? null,
    repo: p.repository?.full_name ?? null,
    by: p.sender?.login ?? null,
    number: item?.number ?? null,
    title: item?.title ?? item?.name ?? p.head_commit?.message?.split("\n")[0] ?? null,
    url: item?.html_url ?? p.compare ?? p.repository?.html_url ?? null,
    body: typeof item?.body === "string" ? item.body.slice(0, 1500) : null,
    comment: typeof p.comment?.body === "string" ? p.comment.body.slice(0, 1500) : null,
    ref: p.ref ?? null,
    commits: Array.isArray(p.commits) ? p.commits.slice(0, 10).map((c: any) => String(c.message ?? "").split("\n")[0]) : null,
    conclusion: p.check_run?.conclusion ?? p.workflow_run?.conclusion ?? null,
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const id = new URL(req.url).searchParams.get("r") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("unknown routine", { status: 404 });
  const body = await req.text();
  const { data: r } = await admin.from("routines").select("id, user_id, enabled, trigger, trigger_config, hook_secret").eq("id", id).maybeSingle();
  if (!r || r.trigger !== "github") return new Response("unknown routine", { status: 404 });
  if (!(await validSignature(r.hook_secret, body, req.headers.get("x-hub-signature-256")))) return new Response("bad signature", { status: 401 });
  const event = req.headers.get("x-github-event") ?? "unknown";
  if (event === "ping") return new Response("pong");
  if (!r.enabled) return new Response("paused", { status: 202 });
  const wanted: string[] = Array.isArray(r.trigger_config?.events) ? r.trigger_config.events : [];
  let payload: any;
  try { payload = JSON.parse(body); } catch { return new Response("send application/json", { status: 400 }); }
  const action = payload.action ? `${event}.${payload.action}` : event;
  if (wanted.length && !wanted.includes(event) && !wanted.includes(action)) return new Response("ignored", { status: 202 });
  const { error } = await admin.from("routine_runs").insert({
    user_id: r.user_id, routine_id: r.id, scheduled_for: new Date().toISOString(), is_test: false, status: "queued",
    event: summarize(event, payload),
  });
  return new Response(error ? error.message : "queued", { status: error ? 500 : 202 });
});
