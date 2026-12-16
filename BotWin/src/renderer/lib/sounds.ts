// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Short synthesized sounds: the in-app "Pop" and the call chimes (CallChime.swift: two notes,
// sine + 0.25 of its octave, 6 ms attack, exp(−14t) decay).
let ctx: AudioContext | null = null;
const audio = () => (ctx ??= new AudioContext());

function note(at: number, freq: number, dur: number, volume: number) {
  const c = audio();
  const g = c.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(volume, at + 0.006);
  g.gain.setTargetAtTime(0, at + 0.006, 1 / 14);
  g.connect(c.destination);
  for (const [f, v] of [[freq, 1], [freq * 2, 0.25]] as const) {
    const o = c.createOscillator();
    const og = c.createGain();
    o.type = "sine"; o.frequency.value = f; og.gain.value = v;
    o.connect(og).connect(g);
    o.start(at); o.stop(at + dur + 0.3);
  }
}

export function chime(kind: "pop" | "connect" | "end") {
  try {
    const c = audio();
    const t = c.currentTime + 0.01;
    if (kind === "pop") { note(t, 880, 0.08, 0.25); return; }
    const [a, b] = kind === "connect" ? [784, 1174.66] : [1174.66, 784];
    note(t, a, 0.16, 0.55);
    note(t + 0.18, b, 0.16, 0.55);
  } catch { /* no audio device */ }
}
