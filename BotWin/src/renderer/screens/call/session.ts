// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A voice call with a Bot (CallSession in Call.swift): you talk, a pause sends what you said, the
// Bot answers in its voice (Kokoro on this PC, streamed through Supabase Realtime), you can cut in.
import { create } from "zustand";
import { useApp, ACTIVE } from "../../lib/store.ts";
import { listen, prepareSpeech, type Recognition } from "../../lib/stt.ts";
import { pref, setPref } from "../../lib/prefs.ts";
import { chime } from "../../lib/sounds.ts";
import { HOST } from "../../lib/native.ts";

export type CallPhase = "connecting" | "listening" | "thinking" | "speaking" | "failed" | "ended";
export const VOICES = [{ id: "pf_dora", name: "Lia" }, { id: "pf_dora,pf_dora,af_heart", name: "Bia" }, { id: "pm_alex", name: "Caio" }, { id: "pm_santa", name: "Rui" }];
export const SPEEDS = [0.8, 1, 1.2, 1.4];
export const LANGUAGES = [{ id: "auto", name: "Auto" }, { id: "pt-BR", name: "Português" }, { id: "en-US", name: "Inglês" }, { id: "es-ES", name: "Espanhol" }];
export const PAUSES = [{ id: "short", name: "Curta", seconds: 1.0 }, { id: "normal", name: "Normal", seconds: 1.5 }, { id: "long", name: "Longa", seconds: 2.8 }] as const;
const UNFINISHED = new Set(["e", "mas", "então", "entao", "tipo", "é", "eh", "né", "ne", "aí", "ai", "que", "pra", "para", "de", "do", "da", "o", "a", "os", "as", "um", "uma", "com", "porque", "por", "se", "quando", "hum", "hmm", "ah", "ahn", "assim", "como", "no", "na", "em", "and", "but", "so", "the", "to", "of", "like", "uh"]);
/** Sounds that don't take the turn from the Bot ("uhum", "tá"). */
const FILLERS = new Set(["uhum", "hum", "hmm", "humm", "aham", "ahã", "ah", "é", "eh", "tá", "ta", "ok", "okay", "certo", "sim", "isso", "uh", "mhm", "yeah", "yes"]);
const words = (t: string) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export type CallState = {
  conversationId: string | null; callId: string; phase: CallPhase; failure: string | null; heard: string; saying: string;
  level: number; levels: number[]; muted: boolean; expanded: boolean; startedAt: number; preparing: number | null; turns: number;
  voice: string; speed: number; language: string; pauseLength: string;
};

export const useCall = create<CallState>(() => ({
  conversationId: null, callId: "", phase: "ended", failure: null, heard: "", saying: "", level: 0, levels: [], muted: false, expanded: false,
  startedAt: 0, preparing: null, turns: 0,
  voice: VOICES.some((v) => v.id === pref("callVoice")) ? pref("callVoice") : "pf_dora", speed: pref("callSpeed"), language: pref("callLanguage"), pauseLength: pref("callPause"),
}));
const set = useCall.setState;
const get = useCall.getState;

let rec: Recognition | null = null;
let pauseTimer: ReturnType<typeof setInterval> | null = null;
let offAudio: (() => void) | null = null;
let queue: Array<{ seq: number; text: string; mp3: string }> = [];
let player: HTMLAudioElement | null = null;
let meter: ReturnType<typeof setInterval> | null = null;
let replyDone = false;
let botWords = new Set<string>();
let bargeOffset = 0;
/** When the microphone last heard a voice, and the room's quiet level (it learns it as you go); when the last words came. */
let lastVoice = 0, lastText = 0, floor = 0.15;

const fail = (msg: string) => { stopListening(); set({ phase: "failed", failure: msg }); };
const setLevel = (l: number) => set((s) => ({ level: l, levels: [...s.levels.slice(-119), l] }));

/**
 * The quiet that ends your turn, like a turn detector: a sentence that's clearly over ("…, pode
 * ser?") ends sooner (0.5 s is the floor), one that trails off waits longer (up to 3 s), the rest
 * waits the pause you picked.
 */
function turnPause() {
  const base = PAUSES.find((p) => p.id === get().pauseLength)?.seconds ?? 1.5;
  const t = get().heard.trim().toLowerCase();
  if (t.endsWith(",") || t.endsWith("…") || t.endsWith("...")) return Math.min(3, base * 1.8);
  const last = words(t).at(-1) ?? "";
  if (UNFINISHED.has(last) && !t.endsWith(".") && !t.endsWith("?")) return Math.min(3, base * 1.8);
  if (t.endsWith("?") || t.endsWith(".") || t.endsWith("!")) return Math.max(0.5, base * 0.55);
  return base;
}

/** The microphone's level: a voice is well above the room's quiet. */
function heardLevel(l: number) {
  floor = l < floor ? l : floor + (l - floor) * 0.002;
  if (l > Math.max(floor + 0.18, 0.3)) lastVoice = Date.now();
  if (get().phase === "listening") setLevel(l);
}

async function startListening() {
  const s = get();
  if (s.muted || rec || s.phase === "ended" || s.phase === "connecting" || s.phase === "failed") return;
  set({ heard: "" });
  bargeOffset = 0;
  try {
    rec = await listen({
      language: s.language,
      onText: (text) => {
        lastText = Date.now();
        const p = get().phase;
        if (p === "listening") { set({ heard: bargeOffset ? words(text).slice(bargeOffset).join(" ") : text }); waitForPause(); }
        else if (p === "thinking" || p === "speaking") maybeBargeIn(text);
      },
      onLevel: heardLevel,
    });
  } catch (e) { fail(e instanceof Error ? e.message : "Não deu para usar o microfone."); }
}
function stopListening() {
  if (pauseTimer) clearInterval(pauseTimer);
  pauseTimer = null;
  rec?.stop(); rec = null;
  set({ level: 0 });
}
/**
 * Your turn ends after a pause in the voice AND in the words, so a slow transcription doesn't turn
 * into "pensando" while you're still talking. Never more than 3 s past the last words.
 */
function waitForPause() {
  if (pauseTimer) clearInterval(pauseTimer);
  pauseTimer = setInterval(() => {
    if (get().phase !== "listening") { if (pauseTimer) clearInterval(pauseTimer); pauseTimer = null; return; }
    const quiet = (Date.now() - lastVoice) / 1000, still = (Date.now() - lastText) / 1000, wait = turnPause();
    if ((quiet >= wait && still >= Math.min(wait, 0.4)) || still >= Math.max(wait, 3)) { if (pauseTimer) clearInterval(pauseTimer); pauseTimer = null; void finishTurn(); }
  }, 100);
}

function maybeBargeIn(text: string) {
  const all = words(text);
  const mine = all.filter((w) => !botWords.has(w) && w.length > 1 && !FILLERS.has(w));
  if (mine.length < (get().phase === "speaking" ? 3 : 2)) return;
  silenceBot();
  const first = Math.max(0, all.findIndex((w) => !botWords.has(w) && w.length > 1 && !FILLERS.has(w)));
  bargeOffset = first;
  set({ phase: "listening", heard: all.slice(first).join(" ") });
  waitForPause();
}

async function finishTurn() {
  const text = get().heard.trim();
  if (!text) return;
  // A fresh utterance: a transcription still on its way from before belongs to this turn, not the next.
  rec?.reset();
  if (pauseTimer) clearInterval(pauseTimer);
  pauseTimer = null;
  set((s) => ({ phase: "thinking", heard: "", turns: s.turns + 1 }));
  replyDone = false;
  botWords = new Set();
  bargeOffset = 0;
  const s = get();
  try { await useApp.getState().db!.sendCallMessage(s.conversationId!, text, { voice_call: s.callId, voice: s.voice, speed: s.speed }); }
  catch { fail("A mensagem não foi enviada. Veja a conexão."); }
}

function silenceBot() {
  player?.pause(); player = null;
  if (meter) clearInterval(meter);
  meter = null;
  queue = [];
  replyDone = true;
  set({ saying: "" });
}

function receive(c: { seq: number; text: string; mp3?: string; done?: boolean; error?: string }) {
  const p = get().phase;
  if (p !== "thinking" && p !== "speaking") return; // interrupted: drop the rest
  if (c.done) {
    replyDone = true;
    if (c.error && !queue.length && !player) { fail(`A voz do ${HOST} não respondeu. Instale a voz local em Preparar este ${HOST} e tente de novo.`); return; }
    if (!player && !queue.length) backToListening();
    return;
  }
  for (const w of words(c.text)) botWords.add(w);
  if (!c.mp3) return;
  queue.push({ seq: c.seq, text: c.text, mp3: c.mp3 });
  queue.sort((a, b) => a.seq - b.seq);
  if (!player) playNext();
}

let audioCtx: AudioContext | null = null;
function playNext() {
  const next = queue.shift();
  if (!next) {
    player = null;
    if (meter) clearInterval(meter);
    set({ level: 0 });
    if (replyDone) backToListening();
    return;
  }
  const a = new Audio(`data:audio/mpeg;base64,${next.mp3}`);
  player = a;
  set({ phase: "speaking", saying: next.text });
  audioCtx ??= new AudioContext();
  const src = audioCtx.createMediaElementSource(a);
  const an = audioCtx.createAnalyser();
  an.fftSize = 512;
  src.connect(an).connect(audioCtx.destination);
  const buf = new Float32Array(an.fftSize);
  if (meter) clearInterval(meter);
  meter = setInterval(() => {
    an.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    const db = 20 * Math.log10(Math.sqrt(sum / buf.length) + 1e-6);
    setLevel(Math.max(0, Math.min(1, (db + 45) / 45)));
  }, 60);
  a.onended = a.onerror = () => { if (player === a) playNext(); };
  void a.play().catch(() => { if (player === a) playNext(); });
}

function backToListening() {
  set({ saying: "", phase: "listening" });
  rec?.reset();
}

// ── public ─────────────────────────────────────────────────────────────────

export async function startCall(conversationId: string) {
  if (get().phase !== "ended" && get().phase !== "failed") { set({ expanded: true }); return; }
  endCall();
  const callId = crypto.randomUUID().toLowerCase();
  set({ conversationId, callId, phase: "connecting", failure: null, heard: "", saying: "", levels: [], level: 0, muted: false, expanded: false, startedAt: Date.now(), turns: 0, preparing: 0 });
  const db = useApp.getState().db!;
  void db.warmVoice(get().voice);
  try { await prepareSpeech((p) => set({ preparing: p })); }
  catch { set({ preparing: null }); fail("Não deu para preparar o reconhecimento de fala. Veja sua internet e tente de novo."); return; }
  set({ preparing: null });
  if (get().callId !== callId) return;
  offAudio = db.callAudio(callId, receive);
  chime("connect");
  set({ phase: "listening" });
  await startListening();
}

export function endCall() {
  const s = get();
  if (s.phase === "ended") return;
  if (s.turns > 0 && s.conversationId) void useApp.getState().db?.sendCallMessage(s.conversationId, "A ligação terminou.", { voice_call: s.callId, call_end: true }).catch(() => {});
  const wasLive = s.phase !== "connecting";
  stopListening();
  offAudio?.(); offAudio = null;
  silenceBot();
  if (wasLive) chime("end");
  set({ phase: "ended", expanded: false });
}

export function interrupt() {
  const p = get().phase;
  if (p !== "speaking" && p !== "thinking") return;
  silenceBot();
  set({ phase: "listening", heard: "" });
  rec?.reset();
}

export function setMuted(m: boolean) {
  set({ muted: m });
  if (m) stopListening(); else if (get().phase === "listening" || get().phase === "thinking" || get().phase === "speaking") void startListening();
}

export function setCallSetting(k: "voice" | "speed" | "language" | "pauseLength", v: string | number) {
  set({ [k]: v } as Partial<CallState>);
  if (k === "voice") { setPref("callVoice", String(v)); void useApp.getState().db?.warmVoice(String(v)); }
  if (k === "speed") setPref("callSpeed", Number(v));
  if (k === "language") setPref("callLanguage", String(v));
  if (k === "pauseLength") setPref("callPause", v as never);
}

/** Bot is working on this call's turn (shown as "pensando…"). */
export const callBusy = (convId: string) => Object.values(useApp.getState().runs).some((r) => r.conversation_id === convId && ACTIVE.has(r.status));

if (typeof window !== "undefined") window.addEventListener("bots:startCall", (e) => void startCall((e as CustomEvent).detail));
