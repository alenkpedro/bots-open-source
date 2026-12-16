// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the fish-tts function accepts and what it asks Fish Audio for. Kept apart from index.ts so botd's
// tests check it (test/fish-tts.test.ts) without Deno or the network.

/** The Bots' cloud voices: the six pt-BR voices Alex heard (23/10/2026), with names of our own. Only
 *  generic voices from Fish's library: none of the clones of real people (politicians, players, hosts). */
export const FISH_VOICES: Record<string, string> = {
  fs_isabela: "5661bf8cb97740fcb10d2f756abf7779",
  fs_carlinha: "767ca9e6962a4bce99538eb3b54e008f",
  fs_helena: "5b5a485751824c1993e210602cee16cb",   // "Voz feminina" on Fish
  fs_rafael: "df1fa6d2ae194b3ebcbae60df48fde35",   // "Narrador Propagandas"
  fs_lucas: "7344de0f70a84483975a5163f2a21837",    // "tiktok curiosidades"
  fs_mateus: "1d8cb595b6284ff7aa7e8fec7b93249d",   // "Modelo 01"
};
/** The free model (free until at least 30/11/2026; Fish has extended it several times). */
export const FISH_MODEL = "s2.1-pro-free";
/** A sentence of a call or a voice message: longer ones are cut by botd before they get here. */
export const MAX_TEXT = 1200;

export type FishAsk = { url: string; model: string; body: Record<string, unknown> };
export type Checked = { status: 400; error: string } | { status: 200; fish: FishAsk; contentType: string };

/** The request from botd ({text, voice, speed?, format?}) as Fish's, or why it's refused. */
export function fishRequest(input: unknown): Checked {
  const b = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const text = typeof b.text === "string" ? b.text.trim() : "";
  if (!text) return { status: 400, error: "text missing" };
  if (text.length > MAX_TEXT) return { status: 400, error: `text over ${MAX_TEXT} characters` };
  const reference = typeof b.voice === "string" ? FISH_VOICES[b.voice] : undefined;
  if (!reference) return { status: 400, error: "unknown voice" };
  const speed = Math.min(1.5, Math.max(0.7, Number(b.speed) || 1));
  // pcm (24 kHz 16-bit mono, as the voice server's) for calls, mp3 for voice messages.
  const format = b.format === "mp3" ? "mp3" : "pcm";
  return {
    status: 200,
    contentType: format === "mp3" ? "audio/mpeg" : "audio/pcm",
    fish: {
      url: "https://api.fish.audio/v1/tts",
      model: FISH_MODEL,
      body: {
        text, reference_id: reference, format, latency: "low", normalize: true, language: "pt-BR",
        ...(format === "pcm" ? { sample_rate: 24000 } : { mp3_bitrate: 64 }),
        ...(Math.abs(speed - 1) > 0.01 ? { prosody: { speed } } : {}),
      },
    },
  };
}
