// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Speech to text on this PC (Whisper, stt.worker.ts): a voice message's words once it's recorded (transcribe), and
// live recognition with the same shape as SFSpeechRecognizer's partial results: while you
// talk, `onText` gets the whole utterance so far, refreshed about every second; silence brings no
// updates (which is what ends a turn). The microphone uses Chromium's echo cancellation, so the
// Bot's voice from the speakers mostly doesn't count as you talking.
import { pref } from "./prefs.ts";

const RATE = 16000;
const MAX_SECONDS = 28;

let worker: Worker | null = null;
let nextId = 0;
const waiting = new Map<number, (r: { ok: boolean; text?: string; error?: string }) => void>();
const progressListeners = new Set<(p: number) => void>();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./stt.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e) => {
    if (e.data.type === "progress") { for (const l of progressListeners) l(e.data.progress); return; }
    waiting.get(e.data.id)?.(e.data);
    waiting.delete(e.data.id);
  };
  return worker;
}
function ask(msg: { type: "load" | "transcribe"; audio?: Float32Array; language?: string }) {
  return new Promise<{ ok: boolean; text?: string; error?: string }>((done) => {
    const id = ++nextId;
    waiting.set(id, done);
    getWorker().postMessage({ id, ...msg }, msg.audio ? [msg.audio.buffer] : []);
  });
}
/** Loads the model (first use downloads it); onProgress gets 0…1. */
export async function prepareSpeech(onProgress?: (p: number) => void) {
  if (onProgress) progressListeners.add(onProgress);
  try { const r = await ask({ type: "load" }); if (!r.ok) throw new Error(r.error); } finally { if (onProgress) progressListeners.delete(onProgress); }
}

/**
 * A whole recording's words (a voice message, VoiceTranscriber): 16 kHz mono, in Portuguese like the Mac's, Whisper
 * reading it 30 s at a time. null when nothing came out, it failed, or it took longer than `timeout` ms.
 */
export async function transcribe(audio: Float32Array, timeout = 60_000 + (audio.length / RATE) * 2000): Promise<string | null> {
  const work = (async () => {
    try {
      await prepareSpeech();
      // A copy goes to the worker (its buffer moves there): the recording keeps its own for Tentar de novo.
      const r = await ask({ type: "transcribe", audio: audio.slice() });
      return r.ok ? r.text ?? null : null;
    } catch { return null; }
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), timeout); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

export type Recognition = { stop(): void; reset(): void };

export async function hasMicrophone() {
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  return devices.some((d) => d.kind === "audioinput");
}

/**
 * Starts listening. Rejects with a Portuguese reason when the microphone can't be used.
 * reset() starts a fresh utterance (after a turn is sent) without reopening the microphone.
 */
export async function listen(opts: { language?: string; onText: (text: string) => void; onLevel?: (level: number) => void }): Promise<Recognition> {
  const deviceId = pref("microphoneUID");
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch (e) {
    const name = (e as DOMException).name;
    throw new Error(name === "NotFoundError" || name === "OverconstrainedError" ? "Nenhum microfone disponível neste aparelho." : name === "NotAllowedError" ? "Para ligar, permita o microfone nas Configurações do Windows (Privacidade → Microfone)." : "Não deu para usar o microfone.");
  }
  const ctx = new AudioContext({ sampleRate: RATE });
  const source = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const mute = ctx.createGain();
  mute.gain.value = 0;
  source.connect(proc).connect(mute).connect(ctx.destination);

  let chunks: Float32Array[] = [];
  let length = 0;
  let noise = 0.004;            // adaptive noise floor
  let spokeSinceLast = false, everSpoke = false, busy = false, stopped = false, generation = 0;
  // The last second before you start talking (Call.swift MicFeed): the first syllables are often
  // below the voice threshold, and cutting them lost the start of what you said.
  let preroll: Float32Array[] = [];

  proc.onaudioprocess = (ev) => {
    if (stopped) return;
    const data = new Float32Array(ev.inputBuffer.getChannelData(0));
    let sum = 0;
    for (const v of data) sum += v * v;
    const rms = Math.sqrt(sum / data.length);
    const speaking = rms > Math.max(0.012, noise * 3);
    if (!speaking) noise = noise * 0.98 + rms * 0.02;
    opts.onLevel?.(Math.max(0, Math.min(1, (20 * Math.log10(rms + 1e-6) + 50) / 45)));
    if (speaking && !everSpoke) { for (const c of preroll) { chunks.push(c); length += c.length; } preroll = []; }
    if (speaking) { spokeSinceLast = true; everSpoke = true; }
    if (!everSpoke) {           // leading silence isn't kept (Whisper invents words in silence), but its last second is
      preroll.push(data);
      let kept = preroll.reduce((n, c) => n + c.length, 0);
      while (kept > RATE && preroll.length > 1) kept -= preroll.shift()!.length;
      return;
    }
    chunks.push(data);
    length += data.length;
    while (length > MAX_SECONDS * RATE && chunks.length > 1) length -= chunks.shift()!.length;
  };

  const timer = setInterval(async () => {
    if (busy || stopped || !spokeSinceLast) return;
    busy = true; spokeSinceLast = false;
    const gen = generation;
    const audio = new Float32Array(length);
    let o = 0;
    for (const c of chunks) { audio.set(c, o); o += c.length; }
    const r = await ask({ type: "transcribe", audio, language: opts.language });
    busy = false;
    if (!stopped && gen === generation && r.ok && r.text) opts.onText(r.text);
  }, 900);

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
      proc.disconnect(); source.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
    reset() { generation++; chunks = []; length = 0; everSpoke = false; spokeSinceLast = false; preroll = []; },
  };
}
