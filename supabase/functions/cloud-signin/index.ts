// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A new one-time sign-in for someone's cloud botd, asked by the Bots na nuvem supervisor when that
// botd's sign-in ended (Pessoa7, 22/10: it waited for her Mac to send one, and the cloud is there so
// she doesn't need the Mac). Only the supervisor can ask (its secret, checked against cloud_config),
// only for an account with Bots na nuvem on, and it sends no e-mail: the supervisor hands the token
// to that botd, which exchanges it for a session of its own.
// Deploy with "Verify JWT" off: the function checks the supervisor's secret itself.

import { createClient } from "jsr:@supabase/supabase-js@2";

function secretKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try { return Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] as string; } catch { return ""; }
}
const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), { auth: { persistSession: false } });

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const { secret, user_id } = await req.json().catch(() => ({})) as { secret?: string; user_id?: string };
  if (!secret || !user_id) return new Response("secret and user_id", { status: 400 });
  const { data: cfg } = await admin.from("cloud_config").select("value").eq("key", "supervisor_secret_sha256").maybeSingle();
  if (!cfg?.value || cfg.value !== await sha256(secret)) return new Response("not the supervisor", { status: 403 });
  const { data: on } = await admin.from("user_settings").select("cloud_standby").eq("user_id", user_id).maybeSingle();
  if (!on?.cloud_standby) return new Response("Bots na nuvem is off for this account", { status: 409 });
  const { data: { user }, error } = await admin.auth.admin.getUserById(user_id);
  if (error || !user?.email) return new Response("no such account", { status: 404 });
  const { data, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email: user.email });
  const token_hash = data?.properties?.hashed_token;
  if (linkError || !token_hash) return new Response(linkError?.message ?? "no token", { status: 500 });
  return Response.json({ token_hash });
});
