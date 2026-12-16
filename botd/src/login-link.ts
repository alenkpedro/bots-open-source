// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Parses the sign-in link from Supabase's default e-mail, so login works without custom SMTP.
/** The e-mail's link is .../auth/v1/verify?token=<token hash>&type=magiclink|signup&redirect_to=... */
export function parseEmailLink(text: string): { tokenHash: string; type: "magiclink" | "signup" | "email" } | null {
  let url: URL;
  try { url = new URL(text); } catch { return null; }
  const tokenHash = url.searchParams.get("token") ?? url.searchParams.get("token_hash");
  if (!tokenHash) return null;
  const t = url.searchParams.get("type");
  return { tokenHash, type: t === "signup" || t === "magiclink" ? t : "email" };
}
