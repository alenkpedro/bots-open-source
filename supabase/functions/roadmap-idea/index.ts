// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Sugerir uma ideia" from the site's roadmap → roadmap_ideas (source 'site'), for the admin board.
// The site has no login, so the table takes nothing from the public key; this function writes with the
// secret key after checking the text, a honeypot and a limit of 5 ideas per hour per IP (kept only as
// a salted hash). Deploy with "Verify JWT" off: visitors have no Supabase session.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { allowedOrigin, cleanIdea, ipHash, LIMIT_PER_HOUR } from "./check.ts";

// The project's secret key (the legacy service-role one, or the new secret key), to write past RLS.
function secretKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  try { return Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] as string; } catch { return ""; }
}
const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), { auth: { persistSession: false } });

Deno.serve(async (req) => {
  const origin = allowedOrigin(req.headers.get("origin"));
  const cors: Record<string, string> = origin
    ? { "access-control-allow-origin": origin, "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type, apikey, authorization", "vary": "origin" }
    : {};
  const answer = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: origin ? 204 : 403, headers: cors });
  if (req.method !== "POST") return answer(405, { error: "Use POST." });
  if (!origin) return answer(403, { error: "Origem não permitida." });

  let input: unknown;
  try { input = await req.json(); } catch { return answer(400, { error: "Mande JSON." }); }
  const idea = cleanIdea(input);
  if (!idea.ok) return answer(400, { error: idea.error });
  if (idea.spam) return answer(200, { ok: true });

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "sem-ip";
  const hash = await ipHash(ip, Deno.env.get("SUPABASE_URL") ?? "bots");
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await admin.from("roadmap_ideas").select("id", { count: "exact", head: true }).eq("ip_hash", hash).gte("created_at", hourAgo);
  if ((count ?? 0) >= LIMIT_PER_HOUR) return answer(429, { error: "Muitas sugestões em pouco tempo. Tente de novo mais tarde." });

  const { error } = await admin.from("roadmap_ideas").insert({ body: idea.body, contact: idea.contact, source: "site", ip_hash: hash, user_id: null });
  if (error) return answer(500, { error: "Não deu para guardar agora. Tente de novo." });
  return answer(200, { ok: true });
});
