// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Audio you send a Bot (a WhatsApp voice note forwarded, a recording) gets its words written down
// (Alex, 20/10): this Mac's voice server hears it (Parakeet, the one calls use), the text goes on the
// message (payload.transcripts, by file id) so the app shows it under the audio, and the Bot reads it
// with the attachment. Nothing leaves the Mac. Without the voice server, the audio goes as it was.

import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, isAbsolute } from "node:path";
import type { DataLayer, Run, Message } from "./store.ts";
import { parakeetHear, voiceServerHears, type Hear } from "./call-link.ts";

const AUDIO = /\.(m4a|mp3|wav|aac|ogg|oga|opus|caf|aiff?|flac|webm|amr)$/i;
type Attachment = { file_id?: string; name: string; path: string; mime?: string };

/** 16 kHz mono 16-bit PCM of an audio file: ffmpeg when it's there (it reads WhatsApp's .ogg), else macOS's afconvert. */
export function toPcm16k(file: string): Promise<Buffer | null> {
  const dir = mkdtempSync(join(tmpdir(), "bots-audio-"));
  const out = join(dir, "a.raw"), wav = join(dir, "a.wav");
  const run = (bin: string, args: string[]) => new Promise<boolean>((ok) => execFile(bin, args, { timeout: 120_000 }, (e) => ok(!e)));
  return (async () => {
    try {
      for (const ff of ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "ffmpeg"]) {
        if (await run(ff, ["-v", "error", "-y", "-i", file, "-ac", "1", "-ar", "16000", "-f", "s16le", out]) && existsSync(out)) return readFileSync(out);
      }
      if (process.platform === "darwin" && await run("/usr/bin/afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", file, wav]) && existsSync(wav)) {
        const b = readFileSync(wav);
        const data = b.indexOf("data");   // past the WAV header, to the samples
        return data > 0 ? b.subarray(data + 8) : null;
      }
      return null;
    } finally { rmSync(dir, { recursive: true, force: true }); }
  })();
}

/** Writes down the run's audio attachments (once each); returns them by file id. */
export async function transcribeAttachments(store: DataLayer, run: Run, workspace: string, hear: Hear = parakeetHear, hears = voiceServerHears): Promise<Record<string, string>> {
  const m = run.trigger_message_id ? store.get("messages", run.trigger_message_id) as Message | undefined : undefined;
  if (!m || m.author_kind !== "user") return {};
  const done = { ...((m.payload?.transcripts as Record<string, string> | undefined) ?? {}) };
  const audio = ((m.payload?.attachments as Attachment[] | undefined) ?? []).filter((a) => (a.mime?.startsWith("audio/") || AUDIO.test(a.name)) && a.file_id && !done[a.file_id]);
  if (!audio.length || !(await hears())) return done;
  for (const a of audio.slice(0, 5)) {
    const file = isAbsolute(a.path) ? a.path : join(workspace, a.path);
    if (!existsSync(file)) continue;
    const pcm = await toPcm16k(file);
    if (!pcm?.length) continue;
    // Parakeet takes a while per minute of audio: long notes in pieces of ~45 s.
    const words: string[] = [];
    const step = 16000 * 2 * 45;
    for (let i = 0; i < pcm.length; i += step) {
      try { words.push((await hear(pcm.subarray(i, i + step))).trim()); } catch { break; }
    }
    const text = words.filter(Boolean).join(" ").trim();
    if (text) done[a.file_id!] = text.slice(0, 20_000);
  }
  if (Object.keys(done).length) store.update("messages", m.id, { payload: { ...m.payload, transcripts: done } } as never);
  return done;
}

/** A message that is only voice: audio attachments and nothing else (what it says may still be typed beside it). */
export function onlyAudio(m: Message | undefined): boolean {
  const atts = (m?.payload?.attachments as Attachment[] | undefined) ?? [];
  return m?.author_kind === "user" && !m.payload?.answers_question_id && atts.length > 0 && atts.every((a) => (a.mime?.startsWith("audio/") || AUDIO.test(a.name)) && !!a.file_id);
}
