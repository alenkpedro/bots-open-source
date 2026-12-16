// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Voice messages (BotKitUI VoiceMessage.swift, VoiceRecorder.swift; AppModel.sendVoice): a text message whose body
// is its words, the audio as its attachment, and payload.voice with its length and the shape of its wave. Recorded
// here too (lib/voiceRecorder.ts): what's below is the pure part, shared with the tests.
import type { AttachmentJSON, JSONObject, MessageRow } from "./models.ts";

export type VoiceNote = { duration: number; peaks: number[]; transcribed: boolean };

/** payload.voice, read forgivingly (as VoiceNote's decoder): null when the message isn't a voice message. */
export function voiceNote(m: Pick<MessageRow, "kind" | "payload">): VoiceNote | null {
  const v = m.kind === "text" ? m.payload?.voice : null;
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const d = Number(o.duration);
  const peaks = Array.isArray(o.peaks) ? o.peaks.slice(0, 64).map((p) => Math.min(100, Math.max(0, Math.round(Number(p) || 0)))) : [];
  return { duration: Number.isFinite(d) && d > 0 ? d : 0, peaks, transcribed: o.transcribed !== false };
}

/** The payload's bars spread over `bars` drawn ones, 0…1 each (VoiceWaveform.resample). */
export function resample(peaks: number[], bars: number): number[] {
  if (bars <= 0) return [];
  if (!peaks.length) return Array(bars).fill(0.12);
  return Array.from({ length: bars }, (_, i) => {
    const at = ((i + 0.5) / bars) * peaks.length - 0.5;
    const lo = Math.floor(at), t = at - lo;
    const a = peaks[Math.min(peaks.length - 1, Math.max(0, lo))], b = peaks[Math.min(peaks.length - 1, Math.max(0, lo + 1))];
    return Math.max(0.08, Math.min(1, (a * (1 - t) + b * t) / 100));
  });
}

export const SPEEDS = [1, 1.5, 2];
export const nextSpeed = (r: number) => SPEEDS[(Math.max(0, SPEEDS.indexOf(r)) + 1) % SPEEDS.length];
/** "1×", "1,5×", "2×". */
export const speedLabel = (r: number) => `${String(r).replace(".", ",")}×`;

// ── recording (VoiceRecorder.swift) ────────────────────────────────────────────

/** 5 minutes: a message, not a podcast. */
export const VOICE_MAX = 300;
/** Shorter than this is a slip of the finger, not a message. */
export const VOICE_MIN = 1;
/** Bars kept in the payload (VoiceWaveform.count). */
export const PEAK_COUNT = 48;
/** The microphone's rate here: what Whisper reads, and plenty for a voice. */
export const VOICE_RATE = 16_000;
/** 20 ms of audio per point of the loudness kept for the wave (VoiceFileWriter.slice). */
export const SLICE = VOICE_RATE / 50;

/** A finished recording, ready to send: the file on disk (WAV, mono), how long it is, and its wave. `pcm` (in memory
 *  only) saves decoding the file again for its words. */
export type VoiceRecording = { path: string; name: string; size: number; duration: number; peaks: number[]; pcm?: Float32Array };

/** The note a Bot reads when the device couldn't write the words down (AppModel.unheardVoice): the audio still goes. */
export const UNHEARD_VOICE = "[Mensagem de voz: não deu para transcrever no aparelho; o áudio está anexado.]";

/** Each bar is the loudest slice in its stretch, against the loudest of all, lifted so a quiet voice still shows (VoiceWaveform.peaks). */
export function voicePeaks(envelope: ArrayLike<number>, count = PEAK_COUNT): number[] {
  if (count <= 0) return [];
  const n = envelope.length;
  if (!n) return Array(count).fill(6);
  let top = 0.02;   // silence stays low instead of blowing noise up to full bars
  for (let i = 0; i < n; i++) top = Math.max(top, envelope[i]);
  return Array.from({ length: count }, (_, i) => {
    const lo = Math.floor((i * n) / count), hi = Math.max(lo + 1, Math.floor(((i + 1) * n) / count));
    let v = 0;
    for (let k = lo; k < Math.min(hi, n); k++) v = Math.max(v, envelope[k]);
    const shaped = 0.06 + 0.94 * Math.sqrt(Math.min(1, Math.max(0, v / top)));
    return Math.min(100, Math.max(4, Math.round(shaped * 100)));
  });
}

/** The loudest sample of every 20 ms, as the microphone's pieces come in. */
export class Envelope {
  private peak = 0;
  private count = 0;
  readonly points: number[] = [];
  private slice: number;
  constructor(slice = SLICE) { this.slice = slice; }
  push(samples: ArrayLike<number>) {
    for (let i = 0; i < samples.length; i++) {
      this.peak = Math.max(this.peak, Math.abs(samples[i]));
      if (++this.count === this.slice) { this.points.push(this.peak); this.peak = 0; this.count = 0; }
    }
  }
  finish(): number[] { if (this.count > 0) { this.points.push(this.peak); this.peak = 0; this.count = 0; } return this.points; }
}

/** A piece's loudness as the strip draws it, 0…1 (the same scale as dictation's). */
export const levelOf = (rms: number) => Math.max(0, Math.min(1, (20 * Math.log10(rms + 1e-6) + 50) / 45));
/** The voice's loudness lately: the last 160, dropping 40 at a time (VoiceRecorder.heard). */
export function pushLevel(levels: number[], level: number): number[] {
  const next = [...levels, level];
  return next.length > 160 ? next.slice(40) : next;
}

/** "0:07", "4:59" (VoiceNote.clock). */
export function voiceClock(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
/** What a screen reader says for a length: "12 segundos", "1 minuto e 5 segundos" (VoiceNote.spoken). */
export function spokenLength(seconds: number): string {
  const s = Math.max(0, Math.round(seconds)), m = Math.floor(s / 60), r = s % 60;
  const secs = r === 1 ? "1 segundo" : `${r} segundos`;
  if (m === 0) return secs;
  const mins = m === 1 ? "1 minuto" : `${m} minutos`;
  return r === 0 ? mins : `${mins} e ${secs}`;
}
/** The last 15 seconds before the limit show it ("máx. 5:00"). */
export const nearLimit = (elapsed: number) => VOICE_MAX - elapsed <= 15;

/** "Mensagem de voz 2026-11-14 09.05.33.wav": a name that says what it is (the Bot sees the name). */
export function voiceFileName(d: Date, ext = "wav"): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `Mensagem de voz ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}.${ext}`;
}

/** The words as one line, or null when nothing came out (VoiceTranscriber.clean). */
export function cleanTranscript(s: string | null | undefined): string | null {
  const t = (s ?? "").split(/\s+/).filter(Boolean).join(" ");
  return t ? t : null;
}

/** 16-bit PCM WAV, mono: every Mac, iPhone and PC plays it as it is. */
export function encodeWav(pcm: Float32Array, rate = VOICE_RATE): Uint8Array {
  const out = new Uint8Array(44 + pcm.length * 2);
  const v = new DataView(out.buffer);
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  text(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); text(8, "WAVE");
  text(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, "data"); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const x = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(44 + i * 2, x < 0 ? Math.round(x * 0x8000) : Math.round(x * 0x7fff), true);
  }
  return out;
}

/** payload.voice as the Mac writes it (VoiceNote.encode): the length to a tenth of a second, up to 64 bars of 0…100. */
export function voiceNoteJSON(duration: number, peaks: number[], transcribed: boolean): VoiceNote {
  return {
    duration: Math.round(Math.max(0, duration) * 10) / 10,
    peaks: peaks.slice(0, 64).map((p) => Math.min(100, Math.max(0, Math.round(p)))),
    transcribed,
  };
}
/**
 * The message's payload (SupabaseStore.sendVoice): the audio as its one attachment, payload.voice for the player, and
 * the words by the audio's file (payload.transcripts) so botd reads them as the audio's and doesn't transcribe it again.
 */
export function voicePayload(att: AttachmentJSON, rec: Pick<VoiceRecording, "duration" | "peaks">, heard: string | null, replyTo?: string | null): JSONObject {
  const p: JSONObject = { attachments: [att] as never, voice: voiceNoteJSON(rec.duration, rec.peaks, heard != null) as never };
  if (heard) p.transcripts = { [att.file_id]: heard };
  if (replyTo) p.reply_to = replyTo;
  return p;
}
