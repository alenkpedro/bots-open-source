// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bots' cloud voice (Fish Audio): botd sends a sentence with the signed-in user's token and gets the sound
// back as it's made. Alex's Fish key lives only here, as the FISH_AUDIO_KEY secret: it never goes to a Mac,
// the iPhone or the database. Deploy with "Verify JWT" on: only signed-in users get a voice.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { fishRequest } from "./check.ts";

const answer = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return answer(405, { error: "POST only" });
  const key = Deno.env.get("FISH_AUDIO_KEY");
  if (!key) return answer(503, { error: "the cloud voice isn't set up" });
  const checked = fishRequest(await req.json().catch(() => null));
  if (checked.status !== 200) return answer(checked.status, { error: checked.error });
  // Verify JWT already checked the token. tts_take (migration 0051) also asks: a real user (not just the anon
  // key), approved, and still under a day's worth of speech; it counts this sentence. One round trip, as getUser was.
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    auth: { persistSession: false }, global: { headers: { authorization: `Bearer ${token}` } },
  });
  const { data: allowed, error } = await supabase.rpc("tts_take", { p_chars: String(checked.fish.body.text).length });
  if (error) console.error(`tts_take: ${error.message}`);
  if (allowed !== true) return answer(error ? 401 : 429, { error: error ? "sign in first" : "the cloud voice is over today's limit or the account isn't approved yet" });
  const r = await fetch(checked.fish.url, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", model: checked.fish.model },
    body: JSON.stringify(checked.fish.body),
    signal: req.signal,
  });
  if (!r.ok || !r.body) {
    console.error(`fish ${r.status}: ${(await r.text().catch(() => "")).slice(0, 300)}`);
    return answer(502, { error: `cloud voice ${r.status}` });
  }
  // Straight through, piece by piece: the call starts playing before the sentence is done.
  return new Response(r.body, { status: 200, headers: { "content-type": checked.contentType, "cache-control": "no-store" } });
});
