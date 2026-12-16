// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Working" indicators (BotThinking.swift, TypingIndicator in Chat.swift; spec/design.md §2.6–2.7).
import { useEffect, useRef, useState } from "react";
import { Mascot, HUES } from "./Mascot.tsx";
import { hueIndex } from "../lib/mascot.ts";
import { elapsed } from "../lib/text.ts";
import { Button } from "./kit.tsx";
import "./indicators.css";

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Seconds since it mounted, every frame until `until` (then it stops: what's left moves in CSS). */
function useClock(until: number) {
  const [t, setT] = useState(0);
  const start = useRef(performance.now());
  useEffect(() => {
    if (reduced()) return;
    start.current = performance.now();
    let f = 0;
    const loop = () => {
      const now = (performance.now() - start.current) / 1000;
      setT(Math.min(now, until));
      if (now < until) f = requestAnimationFrame(loop);
    };
    f = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(f);
  }, [until]);
  return t;
}
/** " · 3 min" once a minute has passed, refreshed every 30 s. */
function useElapsed(since?: string | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!since) return; const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i); }, [since]);
  return since ? elapsed(now - Date.parse(since)) : "";
}
const ease = (x: number) => 1 - Math.pow(1 - x, 3);

export type ThinkPhase = "queued" | "thinking" | "arriving" | "typing";
export type CrewMember = { seed: string; name: string };

/** "Davi", "Davi e Júlia", "Davi, Júlia e Nara", "Davi, Júlia e mais 2". */
export function crewNames(all: string[]): string {
  if (all.length > 3) return `${all.slice(0, 2).join(", ")} e mais ${all.length - 2}`;
  if (all.length < 2) return all[0] ?? "";
  return `${all.slice(0, -1).join(", ")} e ${all[all.length - 1]}`;
}

/**
 * What a Bot is doing before its words arrive, like the Grok Bot's: its mascot (28 px) pops in and
 * stays, looking around and blinking, with "Kirk está trabalhando" (or what it's doing: "Kirk
 * lendo o arquivo") under a light that sweeps across. When the answer starts, the mascot rounds into
 * a ball, the ball shrinks to a dot and two smaller ones slide out of it: •●• with "Digitando…".
 * In a group, the others working at the same time stack behind it ("Davi e Júlia estão trabalhando").
 */
export function BotThinking({ seed, phase, name, doing, since, onStop, crew = [] }: {
  seed: string; phase: ThinkPhase; name?: string | null; doing?: string | null; since?: string | null; onStop?: () => void; crew?: CrewMember[];
}) {
  // Only the pop (0.35 s) and the melt (0.45 s) are drawn frame by frame; the pulse after it is CSS.
  const t = useClock(phase === "typing" ? 0.45 : 0.35);
  const hue = HUES[hueIndex(seed)];
  const time = useElapsed(since);
  const label = phase === "queued" ? "Na fila"
    : phase === "arriving" ? "Chegando"
    : phase === "typing" ? "Digitando…"
    : crew.length ? `${crewNames([name ?? "Bot", ...crew.map((c) => c.name)])} estão trabalhando`
    // The narrator's line stands alone, the mascot beside it says whose ("Preenchendo o cadastro do Instagram", like
    // Grok Bot's, Alex 01/11); a step reads on from the name ("Lino lendo club.html").
    : doing && /^\p{Lu}/u.test(doing) ? doing
    : doing ? (name ? `${name} ${doing}` : doing.slice(0, 1).toUpperCase() + doing.slice(1))
    : name ? `${name} está trabalhando` : "Trabalhando";
  let figure;
  if (reduced()) {
    figure = <div className="row" style={{ gap: 4 }}>{[0, 1, 2].map((i) => <span key={i} style={{ width: 6, height: 6, borderRadius: 3, background: hue, opacity: 0.8 }} />)}</div>;
  } else if (phase === "typing") {
    // The mascot melts into a ball (0–0.18 s), the ball shrinks to a dot (to 0.35 s) and two smaller
    // dots slide out of it (0.2–0.42 s), then they pulse gently.
    const melt = ease(Math.min(1, t / 0.18));
    const shrink = ease(Math.min(1, Math.max(0, (t - 0.1) / 0.25)));
    const out = ease(Math.min(1, Math.max(0, (t - 0.2) / 0.22)));
    const pulsing = t >= 0.45;
    const ball = 24 - 13 * shrink;
    figure = (
      <div style={{ position: "relative", width: 30, height: 26 }}>
        {melt < 1 && <div style={{ position: "absolute", left: 1, top: -1, opacity: 1 - melt, transform: `scale(${1 - 0.2 * melt})` }}><Mascot seed={seed} size={28} /></div>}
        {[-1, 1].map((side) => (
          <span key={side} className={pulsing ? (side < 0 ? "typing-pulse-l" : "typing-pulse-r") : undefined} style={{ position: "absolute", width: 6, height: 6, borderRadius: 3, background: hue, left: 15 - 3 + side * 9 * out, top: 13 - 3,
            opacity: out * 0.65 }} />
        ))}
        <span className={pulsing ? "typing-pulse-ball" : undefined} style={{ position: "absolute", width: ball, height: ball, borderRadius: "50%", background: hue, left: 15 - ball / 2, top: 13 - ball / 2, opacity: melt }} />
      </div>
    );
  } else {
    // It pops in once, then stays still and looks around (its head turns, it blinks).
    const pop = ease(Math.min(1, t / 0.35));
    figure = (
      <div style={{ position: "relative", width: 30, height: 26 }}>
        <div style={{ position: "absolute", left: 1, top: -2, transformOrigin: "50% 100%", opacity: pop, transform: `scale(${0.4 + 0.6 * pop})` }}>
          <Mascot seed={seed} size={28} blinks working={phase !== "queued"} />
        </div>
      </div>
    );
  }
  const others = crew.slice(0, 2);
  return (
    <div className="row bot-thinking" style={{ gap: 12 }} role="status" aria-label={label}>
      <div style={{ position: "relative", width: 30 + others.length * 21, height: 26, flexShrink: 0 }}>
        {[...others].reverse().map((m, ri) => {
          const i = others.length - 1 - ri;
          return (
            <span key={i} className="crew-face" style={{ left: (i + 1) * 21 + 3, top: 2 }}>
              <Mascot seed={m.seed} size={24} blinks working={phase === "thinking"} />
            </span>
          );
        })}
        <div style={{ position: "absolute", left: 0, top: 0 }}>{figure}</div>
      </div>
      <span key={label} className={`t-small medium subtle thinking-label${phase === "thinking" && !reduced() ? " shimmer" : ""}`}>{label + time}</span>
      {onStop && <Button variant="ghost" size="sm" onClick={onStop}>Parar</Button>}
    </div>
  );
}

/** "Trabalhando…" with three pulsing dots (`since`: " · 3 min" after a minute; `onStop`: a "Parar" button). */
export function TypingIndicator({ label = "Trabalhando…", since, onStop }: { label?: string; since?: string | null; onStop?: () => void }) {
  const time = useElapsed(since);
  const still = reduced();
  return (
    <div className="row" style={{ gap: 8 }} role="status" aria-label={label}>
      <div className="row" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 3 }}>
          {[0, 1, 2].map((i) => <span key={i} className={still ? undefined : "typing-dot"} style={{ width: 5, height: 5, borderRadius: 3, background: "var(--text-muted)", opacity: 0.65, animationDelay: `${i * 0.18 - 1.26}s` }} />)}
        </div>
        <span className="t-small muted">{label + time}</span>
      </div>
      {onStop && <Button variant="ghost" size="sm" onClick={onStop}>Parar</Button>}
    </div>
  );
}
