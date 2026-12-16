// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The update files (the Mac app's zips, botd's agent, the beta) live in a private repository (example/bots-releases),
// so nobody outside downloads old versions or the agent's code. An approved account asks here and gets a link
// to the file from GitHub that works for a few minutes. The GitHub token (read-only, that repository only)
// lives only here, as the GITHUB_RELEASES_TOKEN secret.
//   POST {file: "v1.1/Bots-mac-arm64.zip"} with the account's session → {url}
//   GET ?beta=<BETA_LINK_SECRET>&file=beta-92/BotsBeta.ipa → the file (a redirect): the beta's AltStore source
//     can't sign in, so its links carry a long secret instead (they're only in Alex's secret gist).
// Deploy with "Verify JWT" off (--no-verify-jwt): the beta's GET comes without a session; POST checks it here.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { RELEASES_REPO, betaAllowed, releaseFile } from "./check.ts";

const answer = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** A link to the file from GitHub, a few minutes long, or why there's none. */
async function githubLink(gh: string, want: { tag: string; name: string }): Promise<string | Response> {
  const api = `https://api.github.com/repos/${RELEASES_REPO}`;
  const headers = { authorization: `Bearer ${gh}`, "x-github-api-version": "2022-11-28", "user-agent": "bots-download" };
  const rel = await fetch(`${api}/releases/tags/${encodeURIComponent(want.tag)}`, { headers });
  if (!rel.ok) { console.error(`release ${want.tag}: ${rel.status}`); return answer(404, { error: "not found" }); }
  const asset = ((await rel.json()).assets ?? []).find((a: { name: string }) => a.name === want.name) as { id: number } | undefined;
  if (!asset) return answer(404, { error: "not found" });
  // GitHub answers the file itself with a redirect to a short-lived link: that link is what gets downloaded
  // (straight from GitHub, so the file never passes through here).
  const file = await fetch(`${api}/releases/assets/${asset.id}`, { headers: { ...headers, accept: "application/octet-stream" }, redirect: "manual" });
  const url = file.headers.get("location");
  await file.body?.cancel();
  if (!url) { console.error(`asset ${asset.id}: ${file.status}`); return answer(502, { error: "no link from GitHub" }); }
  return url;
}

Deno.serve(async (req) => {
  const gh = Deno.env.get("GITHUB_RELEASES_TOKEN");
  if (!gh) return answer(503, { error: "downloads aren't set up" });

  if (req.method === "GET") {
    const q = new URL(req.url).searchParams;
    const want = releaseFile({ file: q.get("file") });
    if (!want || !betaAllowed(want.tag, q.get("beta"), Deno.env.get("BETA_LINK_SECRET"))) return answer(404, { error: "not found" });
    const link = await githubLink(gh, want);
    return typeof link === "string" ? Response.redirect(link, 302) : link;
  }
  if (req.method !== "POST") return answer(405, { error: "POST or the beta's GET" });
  const want = releaseFile(await req.json().catch(() => null));
  if (!want) return answer(400, { error: "file must look like v1.1/Bots-mac.zip" });

  // Signed in isn't enough: only an approved account gets the files.
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return answer(401, { error: "sign in first" });
  const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    auth: { persistSession: false }, global: { headers: { authorization: `Bearer ${token}` } },
  });
  const { data: approved } = await asUser.rpc("is_approved");
  if (approved !== true) return answer(403, { error: "account not approved yet" });

  const link = await githubLink(gh, want);
  return typeof link === "string" ? answer(200, { url: link }) : link;
});
