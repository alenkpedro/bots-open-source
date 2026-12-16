// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Google sign-in for everyone on this project, with the project's own Google OAuth client: its ID
// and secret live here, as this function's secrets (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET), and
// never ship inside the apps. The Mac app does the browser part (PKCE, a loopback redirect) and
// sends the code here; botd asks here for fresh access tokens. Only signed-in users of the project
// can call it, and it only talks to Google's token endpoint.
// Deploy with "Verify JWT" off: it checks the caller's session itself.
//   POST {action:"config"}                                  → {client_id}
//   POST {action:"exchange", code, code_verifier, redirect_uri} → Google's token answer
//   POST {action:"refresh", refresh_token}                  → {access_token, expires_in}

import { createClient } from "jsr:@supabase/supabase-js@2";

function secretKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try { return Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] as string; } catch { return ""; }
}
const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), { auth: { persistSession: false } });
const clientId = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";

const json = (body: unknown, status = 200) => Response.json(body, { status });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!clientId || !clientSecret) return json({ error: "not configured" }, 404);
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = jwt ? await admin.auth.getUser(jwt) : { data: { user: null } };
  if (!user) return json({ error: "sign in first" }, 401);
  // Signed in isn't enough: an account still waiting for approval doesn't use the project's Google client.
  const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    auth: { persistSession: false }, global: { headers: { authorization: `Bearer ${jwt}` } },
  });
  const { data: approved } = await asUser.rpc("is_approved");
  if (approved !== true) return json({ error: "account not approved yet" }, 403);

  let body: Record<string, string>;
  try { body = await req.json(); } catch { return json({ error: "send JSON" }, 400); }

  if (body.action === "config") return json({ client_id: clientId });

  let form: Record<string, string>;
  if (body.action === "exchange") {
    if (!body.code || !body.code_verifier || !/^http:\/\/127\.0\.0\.1:\d+$/.test(body.redirect_uri ?? "")) return json({ error: "bad request" }, 400);
    form = { grant_type: "authorization_code", code: body.code, code_verifier: body.code_verifier, redirect_uri: body.redirect_uri };
  } else if (body.action === "refresh") {
    if (!body.refresh_token) return json({ error: "bad request" }, 400);
    form = { grant_type: "refresh_token", refresh_token: body.refresh_token };
  } else {
    return json({ error: "unknown action" }, 400);
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...form, client_id: clientId, client_secret: clientSecret }),
  });
  const answer = await res.json();
  // Only what the apps need; never echo the secret or anything else back.
  const { access_token, refresh_token, expires_in, scope, token_type, error, error_description } = answer;
  return json({ access_token, refresh_token, expires_in, scope, token_type, error, error_description }, res.ok ? 200 : 400);
});
