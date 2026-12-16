// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A milestone (1.0, 2.0…) gets a party instead of the plain header (Celebration.swift; Alex, 20/10: "é a tão
// esperada 1.0"): confetti, your own Bots hopping in a row and the big number. Used by the update window and
// by Novidades. The maths is in lib/shellExtra.ts (confettiAt, partyHop).
import { useEffect, useRef, useState } from "react";
import { Mascot, HUES } from "./Mascot.tsx";
import { confettiAt, partyHop, shortVersion } from "../lib/shellExtra.ts";
import "./states.css";

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const COLORS = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10].map((i) => HUES[i]);
const GRADIENT = `linear-gradient(135deg, ${[0, 1, 6, 2, 3, 4].map((i) => HUES[i]).join(", ")})`;

/** Confetti from the middle: pieces fly up and out, tumble, fall and fade in about four seconds. `start`: a new value throws another handful. */
export function Confetti({ start, count = 150, height, style }: { start: number; count?: number; height: number; style?: React.CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || reduced()) return;
    const ctx = c.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    let raf = 0;
    const t0 = performance.now();
    const draw = () => {
      const w = c.clientWidth, h = c.clientHeight;
      if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const t = (performance.now() - t0) / 1000;
      for (const p of confettiAt(t, w, h, count)) {
        ctx.save();
        ctx.globalAlpha = p.opacity;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.fillStyle = COLORS[p.color];
        if (p.shape === 0) ctx.fillRect(-3.5, -6, 7, 12);
        else if (p.shape === 1) { ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.fill(); }
        else { const rw = Math.max(1, p.width); ctx.beginPath(); ctx.roundRect(-rw / 2, -2, rw, 4, 2); ctx.fill(); }
        ctx.restore();
      }
      if (t < 4.6) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [start, count]);
  return <canvas ref={ref} aria-hidden style={{ position: "absolute", left: 0, right: 0, width: "100%", height, pointerEvents: "none", ...style }} />;
}

/** The big number in the Bots' colours. */
export function MilestoneNumber({ version, size = 96, onClick }: { version: string; size?: number; onClick?: () => void }) {
  return (
    <button type="button" className="milestone-number" aria-label={`Versão ${shortVersion(version)}`} onClick={onClick}
      style={{ fontSize: size, letterSpacing: -size / 32, backgroundImage: GRADIENT }}>
      {shortVersion(version)}
    </button>
  );
}

/**
 * The party: confetti bursting from behind the number, your Bots hopping (`cast`: their seeds, the main one in the
 * middle), the number springing in. Clicking the number throws another handful. `tally`: "Seus 18 Bots… comemoram com você."
 */
export function CelebrationHeader({ version, cast, tally }: { version: string; cast: string[]; tally?: string | null }) {
  const [burst, setBurst] = useState(() => performance.now());
  const [t, setT] = useState(0);
  useEffect(() => {
    if (reduced()) return;
    let raf = 0;
    const tick = () => { setT((performance.now() - burst) / 1000); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [burst]);
  return (
    <div className="celebration">
      <Confetti start={burst} height={620} style={{ top: -40 }} />
      <div className="row" style={{ justifyContent: "center", alignItems: "flex-end", paddingBottom: 4 }} aria-hidden>
        {cast.map((seed, i) => {
          const middle = i === Math.floor(cast.length / 2);
          return (
            <span key={i} style={{ marginLeft: i ? -8 : 0, zIndex: middle ? 1 : 0, transform: `translateY(${(middle ? 0 : 6) - partyHop(t, i)}px)` }}>
              <Mascot seed={seed} size={middle ? 58 : 44} blinks={middle} />
            </span>
          );
        })}
      </div>
      <MilestoneNumber version={version} onClick={() => setBurst(performance.now())} />
      <div style={{ font: "700 28px/34px var(--font-sans)", letterSpacing: -0.4, color: "var(--text)" }}>Chegou a {shortVersion(version)}</div>
      <div className="t-small muted" style={{ maxWidth: 380, textAlign: "center" }}>
        {tally ? `Obrigado por construir isso com a gente. ${tally}` : "Obrigado por construir isso com a gente."}
      </div>
    </div>
  );
}
