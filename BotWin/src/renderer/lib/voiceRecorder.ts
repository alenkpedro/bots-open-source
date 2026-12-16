// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The composer's microphone recording a voice message (BotKitUI VoiceRecorder.swift): the microphone chosen in
// Configurações › Microfone, 16 kHz mono, kept as a WAV every device plays; the loudness of every 20 ms for the
// message's wave, and the last moments' for the strip while it records. Stops by itself at 5 minutes (what's there
// is sent). Its words are written down on this PC afterwards (stt.ts transcribe), as the Mac does.
import { useEffect, useRef, useState } from "react";
import { native } from "./native.ts";
import { pref } from "./prefs.ts";
import { transcribe } from "./stt.ts";
import {
  Envelope, VOICE_MAX, VOICE_MIN, VOICE_RATE, cleanTranscript, encodeWav, levelOf, pushLevel, voiceFileName, voicePeaks,
  type VoiceRecording,
} from "./voice.ts";

export type RecorderState =
  | { kind: "idle" } | { kind: "starting" } | { kind: "recording" }
  | { kind: "denied"; why: string } | { kind: "failed"; why: string };

/** What's open while it records: the microphone and what it heard so far. */
type Take = {
  stream: MediaStream; ctx: AudioContext; source: MediaStreamAudioSourceNode; proc: ScriptProcessorNode;
  pcm: Float32Array[]; length: number; envelope: Envelope;
};

export function useVoiceRecorder() {
  const [state, setStateRaw] = useState<RecorderState>({ kind: "idle" });
  const [levels, setLevels] = useState<number[]>([]);
  const [startedAt, setStartedAt] = useState(0);
  const now = useRef<RecorderState>(state);
  const take = useRef<Take | null>(null);
  const limit = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Each start gets its own number: a start cancelled while the microphone was asked doesn't come back to life. */
  const attempt = useRef(0);
  const setState = (s: RecorderState) => { now.current = s; setStateRaw(s); };

  const close = () => {
    if (limit.current) { clearTimeout(limit.current); limit.current = null; }
    const t = take.current;
    take.current = null;
    if (t) {
      t.proc.onaudioprocess = null;
      t.proc.disconnect(); t.source.disconnect();
      t.stream.getTracks().forEach((x) => x.stop());
      void t.ctx.close().catch(() => {});
    }
    setLevels([]);
    return t;
  };

  /** Stops and keeps it. null when it was too short (the reason shows over the field) or it couldn't be saved. */
  const finish = async (): Promise<VoiceRecording | null> => {
    const was = now.current.kind;
    if (was !== "recording" && was !== "starting") return null;
    attempt.current++;
    const t = close();
    setState({ kind: "idle" });
    if (was !== "recording" || !t) return null;
    const duration = t.length / VOICE_RATE;
    if (duration < VOICE_MIN) { setState({ kind: "failed", why: "Curto demais para enviar. Grave pelo menos 1 segundo." }); return null; }
    const pcm = new Float32Array(t.length);
    let at = 0;
    for (const c of t.pcm) { pcm.set(c, at); at += c.length; }
    const name = voiceFileName(new Date());
    const bytes = encodeWav(pcm);
    const path = await native.files.tempPath(name).catch(() => null);
    const ok = path ? await native.files.writeBytes(path, bytes).catch(() => false) : false;
    if (!path || !ok) { setState({ kind: "failed", why: "Não deu para salvar o áudio." }); return null; }
    return { path, name, size: bytes.length, duration, peaks: voicePeaks(t.envelope.finish()), pcm };
  };

  /** Stops and throws it away. */
  const cancel = () => {
    const was = now.current.kind;
    if (was !== "recording" && was !== "starting") return;
    attempt.current++;
    close();
    setState({ kind: "idle" });
  };

  /** Records with Cancelar and Enviar out; the 5 minutes running out sends what's there (`onLimit`). */
  const start = async (onLimit: (rec: VoiceRecording) => void) => {
    const k = now.current.kind;
    if (k === "recording" || k === "starting") return;
    const mine = ++attempt.current;
    setState({ kind: "starting" });
    setLevels([]);
    let stream: MediaStream;
    try {
      const deviceId = pref("microphoneUID");
      stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      if (attempt.current !== mine) return;
      const name = (e as DOMException).name;
      setState(name === "NotAllowedError" ? { kind: "denied", why: "Para gravar áudios, permita o microfone nas Configurações do Windows (Privacidade → Microfone)." }
        : name === "NotFoundError" || name === "OverconstrainedError" ? { kind: "failed", why: "Nenhum microfone disponível neste aparelho." }
        : { kind: "failed", why: "Não deu para usar o microfone." });
      return;
    }
    // Cancelled while the microphone was asked.
    if (attempt.current !== mine) { stream.getTracks().forEach((x) => x.stop()); return; }
    try {
      const ctx = new AudioContext({ sampleRate: VOICE_RATE });
      const source = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(2048, 1, 1);
      const mute = ctx.createGain();
      mute.gain.value = 0;
      source.connect(proc).connect(mute).connect(ctx.destination);
      const t: Take = { stream, ctx, source, proc, pcm: [], length: 0, envelope: new Envelope() };
      proc.onaudioprocess = (ev) => {
        if (take.current !== t || t.length >= VOICE_MAX * VOICE_RATE) return;
        const data = new Float32Array(ev.inputBuffer.getChannelData(0));
        t.pcm.push(data); t.length += data.length;
        t.envelope.push(data);
        let sum = 0;
        for (const v of data) sum += v * v;
        const level = levelOf(Math.sqrt(sum / data.length));
        setLevels((l) => pushLevel(l, level));
      };
      take.current = t;
      setStartedAt(Date.now());
      setState({ kind: "recording" });
      limit.current = setTimeout(() => {
        if (take.current !== t) return;
        void finish().then((rec) => { if (rec) onLimit(rec); });
      }, VOICE_MAX * 1000);
    } catch {
      stream.getTracks().forEach((x) => x.stop());
      if (attempt.current === mine) setState({ kind: "failed", why: "Não deu para usar o microfone." });
    }
  };

  /** Clears a message about a failure. */
  const dismiss = () => { if (now.current.kind === "denied" || now.current.kind === "failed") setState({ kind: "idle" }); };

  // Leaving the conversation: a recording left that way is thrown away, not sent.
  useEffect(() => () => { attempt.current++; close(); }, []);

  const active = state.kind === "recording" || state.kind === "starting";
  return { state, levels, startedAt, active, start, finish, cancel, dismiss };
}

/** A recording's words, written down on this PC: null when nothing came out (the message then says so). */
export async function voiceWords(rec: VoiceRecording): Promise<string | null> {
  let pcm = rec.pcm;
  if (!pcm) {
    // Tentar de novo after the app lost the memory of it: the file is read back (WAV, 16 kHz).
    const bytes = await native.files.read(rec.path).catch(() => null);
    if (!bytes) return null;
    try {
      const ctx = new AudioContext({ sampleRate: VOICE_RATE });
      const buf = await ctx.decodeAudioData(new Uint8Array(bytes as Uint8Array).buffer);
      void ctx.close();
      pcm = buf.getChannelData(0);
    } catch { return null; }
  }
  return cleanTranscript(await transcribe(pcm));
}
