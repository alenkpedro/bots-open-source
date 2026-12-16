// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A Bot asleep, a Bot being born and the loading face (BotKitUI SleepingMascot.swift, LayerAnimations.swift,
// BotBirth.swift, LoadingFace.swift). The breathing and the z's are CSS animations the browser plays by itself
// (on the Mac they moved to Core Animation layers: every Bot asleep in the list recomputing each frame was heavy);
// the birth runs on animation frames for its four seconds, then it's the plain mascot.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Mascot } from "./Mascot.tsx";
import { HUES } from "./Mascot.tsx";
import { hueIndex } from "../lib/mascot.ts";
import { BIRTH_FORMED_AT, birthAt } from "../lib/shellExtra.ts";
import "./sleeping.css";

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The z's of a Bot asleep: three, a new one every 1.4 s, each living 4.2 s, rising off its top right corner. */
function Zs({ size }: { size: number }) {
  return (
    <>
      {[0, 1, 2].map((i) => (
        <span key={i} className="snore-z" aria-hidden
          style={{ "--s": `${size}px`, fontSize: Math.max(7, size * 0.13), animationDelay: `${-i * 1.4}s`, "--still-x": `${size * (0.28 * (i / 3 + 0.15))}px`,
            "--still-y": `${size * (-0.4 * (i / 3 + 0.15))}px` } as CSSProperties}>z</span>
      ))}
    </>
  );
}

/**
 * A Bot dozing in a list, at its avatar's size: eyes shut, breathing and leaning a little, with z's rising off its
 * corner (Alex, 22/10). `crowned`: your main Bot keeps its crown while it sleeps.
 */
export function SleepyMascot({ seed, size, crowned }: { seed: string; size: number; crowned?: boolean }) {
  return (
    <span className="sleepy" style={{ width: size, height: size }} aria-hidden>
      <span className="breathe"><Mascot seed={seed} size={size} asleep crowned={crowned} /></span>
      <Zs size={size} />
    </span>
  );
}

/**
 * The Bot asleep where its screen would be while it isn't working: the same sleeper, bigger, in a box wider and
 * taller than the Bot (1.5 × 1.4) so the z's rise inside it. `awake`: it wakes (a click on the card): the eyes
 * open, the z's go and it hops once, before its screen takes the place.
 */
export function SleepingMascot({ seed, size = 96, awake }: { seed: string; size?: number; awake?: boolean }) {
  const [hop, setHop] = useState(false);
  const was = useRef(awake);
  useEffect(() => {
    if (awake && !was.current && !reduced()) { setHop(true); const t = setTimeout(() => setHop(false), 220); was.current = awake; return () => clearTimeout(t); }
    was.current = awake;
  }, [awake]);
  return (
    <span className={`sleeping${awake ? " awake" : ""}`} style={{ width: size * 1.5, height: size * 1.4 }} aria-hidden>
      <span className="sleeping-bot" style={{ left: size * 0.25, top: size * 0.4, width: size, height: size }}>
        <span className={`breathe${hop ? " hop" : ""}`}><Mascot seed={seed} size={size} asleep={!awake} blinks={awake} /></span>
        <Zs size={size} />
      </span>
    </span>
  );
}

/** A frame clock while `on` (seconds since it started), for the few things drawn by hand. */
function useClock(on: boolean, until = Infinity) {
  const [t, setT] = useState(0);
  useEffect(() => {
    if (!on) return;
    const start = performance.now();
    let raf = 0;
    const tick = () => { const now = (performance.now() - start) / 1000; setT(now); if (now < until) raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [on, until]);
  return t;
}

/**
 * A new Bot being born (Alex, 20/10: "juntando as peças"): in its colour, a ball pops in and bursts into sparks, a
 * dot pulses while it thinks, two more slide out into "•●•", then the three gather and the mascot springs out.
 * After BIRTH_FORMED_AT it stays the mascot. Reduce Motion: the mascot, still.
 */
export function BotBirth({ seed, size = 28 }: { seed: string; size?: number }) {
  const still = reduced();
  const t = useClock(!still, BIRTH_FORMED_AT + 0.7);
  if (still || t > BIRTH_FORMED_AT + 0.6) return <Mascot seed={seed} size={size} blinks />;
  const color = HUES[hueIndex(seed)];
  const b = birthAt(t, size);
  const dot = (d: number, x: number, y: number, opacity: number, key: string) => (
    <span key={key} className="birth-dot" style={{ width: d, height: d, background: color, opacity, transform: `translate(${x - d / 2}px, ${y - d / 2}px)` }} />
  );
  return (
    <span className="birth" style={{ width: size, height: size }} aria-hidden>
      {b.sparks.map((p, i) => dot(size * 0.07, p.x, p.y, b.sparkOpacity, `s${i}`))}
      {b.sides.map((p, i) => dot(p.size, p.x, p.y, p.opacity, `d${i}`))}
      {b.born < 1 && dot(b.centre, 0, 0, b.centreOpacity, "c")}
      {b.born > 0 && (
        <span className="birth-mascot" style={{ opacity: b.mascotOpacity, transform: `scale(${b.mascotScale})` }}>
          <Mascot seed={seed} size={size} blinks />
        </span>
      )}
    </span>
  );
}

/** The app icon's mascot (the round blue one). */
export const LOADING_SEED = "m:0:3";
const GLANCES: Array<[number, number, number]> = [[0, 0, 700], [0.9, -0.8, 900], [-0.8, -0.2, 800], [0, 0, 500]];

/**
 * The loading screen: the app icon's Bot alone in the middle. It pops in, looks up to the side, to the other side,
 * back at you with a little hop, blinking now and then, while your Bots load. In place of a spinner.
 */
export function LoadingFace({ size = 96 }: { size?: number }) {
  const [look, setLook] = useState({ x: 0, y: 0 });
  const [hop, setHop] = useState(false);
  useEffect(() => {
    if (reduced()) return;
    let i = 0, alive = true;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const next = () => {
      if (!alive) return;
      const [x, y, hold] = GLANCES[i++ % GLANCES.length];
      setLook({ x, y });
      // Back to you: a little hop, glad to see you.
      if (x === 0 && y === 0) { setHop(true); timers.push(setTimeout(() => setHop(false), 180)); }
      timers.push(setTimeout(next, hold + (x === 0 && y === 0 ? 180 : 0)));
    };
    next();
    return () => { alive = false; timers.forEach(clearTimeout); };
  }, []);
  return (
    <span className="loading-face" role="img" aria-label="Carregando">
      <span className={`loading-face-hop${hop ? " hop" : ""}`} style={{ "--hop": `${-size * 0.1}px` } as CSSProperties}>
        <Mascot seed={LOADING_SEED} size={size} blinks looking={look} />
      </span>
    </span>
  );
}
