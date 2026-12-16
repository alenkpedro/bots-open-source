// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the download function accepts. Kept apart from index.ts so botd's tests check it
// (test/agent-update.test.ts) without Deno or the network.

/** The private repository with the update files (the app's zips, botd's agent). */
export const RELEASES_REPO = "example/bots-releases";

/** "<tag>/<file>" as in a feed (v1.1/Bots-mac.zip, v1.0.9/Bots-mac-arm64.zip, agent-1792771234/botd-1792771234.tar.gz,
 *  beta-91/BotsBeta.ipa), or null. */
export function releaseFile(input: unknown): { tag: string; name: string } | null {
  const file = input && typeof input === "object" ? (input as Record<string, unknown>).file : undefined;
  if (typeof file !== "string") return null;
  const m = /^((?:v\d+\.\d+(?:\.\d+)?)|(?:agent-\d+)|(?:beta-\d+))\/([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/.exec(file);
  return m && !m[2].includes("..") ? { tag: m[1], name: m[2] } : null;
}

/** A feed's url for a file in the private repository (what the apps and botd recognize). */
export function downloadUrl(functionsBase: string, file: string) {
  return `${functionsBase.replace(/\/$/, "")}/download?file=${encodeURIComponent(file)}`;
}

/** The beta's secret link (AltStore can't sign in): only a beta's files, and only with the secret. */
export function betaAllowed(tag: string, given: string | null, secret: string | undefined) {
  if (!tag.startsWith("beta-") || !secret || secret.length < 24 || !given || given.length !== secret.length) return false;
  let diff = 0;   // every character compared, so the time doesn't tell how much of it was right
  for (let i = 0; i < secret.length; i++) diff |= secret.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}
