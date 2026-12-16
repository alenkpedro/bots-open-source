// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A Bot's mascot in SVG: port of BotKitUI Mascot.swift (spec/design.md §2.3–2.4).
// Shape changes morph (same 96-point path, CSS `d` transition), the hue cross-fades, the eyes
// follow the pointer when asked, blink, and glance around while the Bot works.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { bodyPath, hueIndex, radiiFor, shapeIndex } from "../lib/mascot.ts";
import { Geometry, drawn, fitLayout, onEyes, parseLook } from "../lib/mascotLook.ts";
import { BeadEyes, ContactShadow, FrogEyes, SleepyEyes, Wear, plushURL } from "./MascotWear.tsx";

export const HUES = ["#FF5A5F", "#FF8A3D", "#22C55E", "#38BDF8", "#A78BFA", "#F472B6", "#EAB308", "#E5E5E5", "#14B8A6", "#6366F1", "#84CC16", "#C08457"];
export const HUE_INK_LIGHT = ["#DA0007", "#B84900", "#157B3B", "#0674A5", "#7346F7", "#D11075", "#876705", "#6D6D6D", "#0D786C", "#5558F0", "#4E790D", "#935F37"];
export const HUE_INK_DARK = ["#FF5A5F", "#FF8A3D", "#22C55E", "#38BDF8", "#A78BFA", "#F472B6", "#EAB308", "#E5E5E5", "#14B8A6", "#7F82F3", "#84CC16", "#C08457"];
export const SHAPE_NAMES = ["Bola", "Quadradinho", "Pílula", "Gota", "Feijão", "Fantasma", "Gato", "Antena", "Hexágono", "Flor", "Estrela", "Losango", "Bix", "Abóbora"];
/** For Halloween (as Mascot.swift): the pumpkin (13) is in the pickers from mid-October to early November; a Bot that has it keeps it. */
export function halloween(now = new Date()): boolean {
  const m = now.getMonth() + 1, d = now.getDate();
  return (m === 10 && d >= 15) || (m === 11 && d <= 7);
}
/** The shapes the pickers show, by seed number: the twelve everyday ones, and the pumpkin in its season. */
export const pickableShapes = (): number[] => [...Array.from({ length: 12 }, (_, i) => i), ...(halloween() ? [13] : [])];
const EYE_Y: Record<number, number> = { 3: 0.6, 12: 0.6, 6: 0.56, 7: 0.56, 13: 0.56, 4: 0.54, 10: 0.5, 5: 0.44 };
const eyeY = (shape: number) => EYE_Y[shape] ?? 0.47;
/** Working: it holds each look a while, like someone thinking: ahead, aside, ahead, the other side, up (6233dac). */
const GLANCES: Array<[number, number, number, number]> = [[0, 0, 1400, 2200], [0.9, -0.2, 1200, 1800], [0, 0, 900, 1400], [-0.8, -0.1, 1000, 1500], [0.3, -0.7, 700, 1000]];
const PATHS = new Map<number, string>();
const pathFor = (shape: number) => {
  if (!PATHS.has(shape)) PATHS.set(shape, bodyPath(radiiFor(shape), 0.04, 0.04, 0.92, 0.92));
  return PATHS.get(shape)!;
};
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export type Follow = { near: number } | { when: boolean } | undefined;

/** Pointer anywhere in the window, shared by every mascot that follows it. */
const pointer = { x: -1e6, y: -1e6 };
const watchers = new Set<() => void>();
if (typeof window !== "undefined") {
  let frame = 0;
  window.addEventListener("mousemove", (e) => {
    pointer.x = e.clientX; pointer.y = e.clientY;
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; for (const w of watchers) w(); });
  });
  document.addEventListener("mouseleave", () => { pointer.x = -1e6; pointer.y = -1e6; for (const w of watchers) w(); });
}

function useLook(size: number, follow: Follow, working: boolean) {
  const ref = useRef<SVGSVGElement>(null);
  const [look, setLook] = useState({ x: 0, y: 0, close: false });
  const active = follow && ("when" in follow ? follow.when : true);
  useEffect(() => {
    if (!active) { setLook({ x: 0, y: 0, close: false }); return; }
    const near = follow && "near" in follow ? follow.near : Infinity;
    const update = () => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vx = pointer.x - (r.left + r.width / 2), vy = pointer.y - (r.top + r.height / 2);
      const d = Math.hypot(vx, vy);
      if (d > near || d > 5000) { setLook((l) => (l.x || l.y || l.close ? { x: 0, y: 0, close: false } : l)); return; }
      const reach = Math.min(1, d / (1.5 * size));
      setLook({ x: d ? (vx / d) * reach : 0, y: d ? (vy / d) * reach : 0, close: d < 0.75 * size });
    };
    watchers.add(update);
    update();
    return () => { watchers.delete(update); };
  }, [active, size, follow && "near" in follow ? follow.near : 0]);

  // Busy: glance around while the Bot works (not when following, not with reduced motion).
  const [glance, setGlance] = useState<[number, number] | null>(null);
  useEffect(() => {
    if (!working || active || reducedMotion()) { setGlance(null); return; }
    let i = 0, t: ReturnType<typeof setTimeout>;
    const next = () => { const [x, y, lo, hi] = GLANCES[i++ % GLANCES.length]; setGlance([x, y]); t = setTimeout(next, lo + Math.random() * (hi - lo)); };
    next();
    return () => clearTimeout(t);
  }, [working, active]);
  const effective = glance && !active ? { x: glance[0], y: glance[1], close: false } : look;
  return { ref, look: effective, following: !!active, glancing: !!glance && !active };
}

function useBlink(enabled: boolean) {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!enabled || reducedMotion()) return;
    let t: ReturnType<typeof setTimeout>;
    const loop = () => {
      t = setTimeout(() => { setClosed(true); t = setTimeout(() => { setClosed(false); loop(); }, 70 + 110); }, 2500 + Math.random() * 3500);
    };
    loop();
    return () => clearTimeout(t);
  }, [enabled]);
  return closed;
}

/**
 * `working`: it looks around, turning its head (the face slides toward where it looks and the far eye
 * shrinks). `looking`: the eyes held one way (-1…1 across, -1…1 down), for screens and the drop target.
 */
export function Mascot({ seed, size, follow, blinks, working, looking, style, asleep, crowned, flat }: {
  seed: string; size: number; follow?: Follow; blinks?: boolean; working?: boolean; looking?: { x: number; y: number }; style?: React.CSSProperties;
  /** Eyes shut in two small arcs, no mouth, no glances (SleepingMascot adds the breathing and the z's). */
  asleep?: boolean;
  /** Your main Bot: a king's crown sitting straight on its head, part of the mascot, so it tilts and hops with it. */
  crowned?: boolean;
  /** The flat drawing of before the plush (the app's icon mark keeps it, to match the real icon). */
  flat?: boolean;
}) {
  const shape = shapeIndex(seed), hue = hueIndex(seed);
  const live = useLook(size, asleep ? undefined : follow, !!working && !looking && !asleep);
  const { ref, following } = live;
  const look = looking ? { x: looking.x, y: looking.y, close: false } : live.look;
  // Pelúcia (Alex, 14/11): what it wears and its eyes come from the seed (mascotLook.ts); a hat or eyes on top of the
  // head shrink the body so everything fits the square.
  const worn = drawn(parseLook(seed), !!crowned);
  const accessories = flat || size < 16 ? [] : worn.accessories;
  const eyes = flat ? "big" : worn.eyes;
  const lay = fitLayout(shape, accessories, eyes);
  // Under glasses the face holds still while it works (it slid out from under the frames); the pupils still move.
  const steady = accessories.some(onEyes);
  const turn = working && !steady ? look.x : 0;
  const blink = useBlink(!!blinks && !asleep);
  const uid = useId().replace(/:/g, "");
  const s = size * lay.body;
  const path = pathFor(shape);
  const plush = flat ? null : plushURL(shape, HUES[hue], s);
  const dark = typeof document !== "undefined" && document.documentElement.dataset.theme === "dark";
  const fill = shape === 12 ? "#F7F7F7" : HUES[hue];
  const tilt = look.x * (s < 40 ? 10 : 7);
  const ease = following ? "120ms cubic-bezier(0.2, 0.8, 0.3, 1)" : "450ms cubic-bezier(0.45, 0, 0.55, 1)";
  const stroke = Math.max(0.5, s * 0.012) / s;

  return (
    <svg ref={ref} width={s} height={s} viewBox="0 0 1 1" style={{ overflow: "visible", flexShrink: 0, display: "block", ...style }} aria-hidden>
      <defs>
        <linearGradient id={`g${uid}`} x1="0.04" y1="0.04" x2="0.96" y2="0.96" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff" stopOpacity="0.22" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.12" />
        </linearGradient>
      </defs>
      <g style={{ transformOrigin: "0.5px 1px", transform: `translate(${look.x * 0.03}px, ${look.y * 0.02}px) rotate(${tilt}deg)`, transition: `transform ${ease}` }}>
        <g transform={`translate(${lay.x} ${lay.y}) scale(${lay.body})`}>
        {plush ? <>
          {s >= 28 && <ContactShadow shape={shape} uid={uid} dark={dark} />}
          <image href={plush} x={0} y={0} width={1} height={1} />
        </> : <>
          <path style={{ d: `path("${path}")`, transition: "d 550ms var(--bounce-soft), fill var(--slow) ease-in-out" } as React.CSSProperties} fill={fill} />
          <path style={{ d: `path("${path}")`, transition: "d 550ms var(--bounce-soft)" } as React.CSSProperties} fill={`url(#g${uid})`} stroke="rgba(0,0,0,0.10)" strokeWidth={stroke} />
        </>}
        {eyes === "frog" ? <FrogEyes s={s} shape={shape} hue={HUES[hue]} look={look} blink={blink} turn={turn} asleep={!!asleep} ease={ease} uid={uid} />
          : asleep ? <SleepEyes s={s} eyeY={shape === 12 ? 0.6 : eyeY(shape)} dark={shape === 12} />
          : shape === 12 ? <BixFace s={s} hue={hue} look={look} blink={blink} uid={uid} ease={ease} turn={turn} crowned={!!crowned || accessories.some((a) => ["beret", "cap", "headphones", "partyHat", "flower"].includes(a))} />
          : eyes === "beads" ? <BeadEyes s={s} eyeY={eyeY(shape)} look={look} blink={blink} turn={turn} ease={ease} />
          : eyes === "sleepy" ? <SleepyEyes s={s} eyeY={eyeY(shape)} turn={turn} />
          : <Eyes s={s} shape={shape} look={look} blink={blink} ease={ease} turn={turn} busy={!!working && !steady} />}
        {accessories.length > 0 && <Wear accessories={accessories} shape={shape} eyes={eyes} body={HUES[hue]} uid={uid} bodyPath={path} />}
        {/* Eyes on top of the head: the crown sits on them. */}
        {crowned && <Crown uid={uid} cx={0.5 + look.x * 0.05} cy={shape === 12 ? 0.16 : eyes === "frog" ? Geometry.of(shape, "frog").eyeY - 0.13 - 0.09 : 0.04 + 0.3 * 0.12} />}
        </g>
      </g>
    </svg>
  );
}

function Eyes({ s, shape, look, blink, ease, turn, busy }: { s: number; shape: number; look: { x: number; y: number; close: boolean }; blink: boolean; ease: string; turn: number; busy: boolean }) {
  const r = 0.1, ey = eyeY(shape), grow = look.close ? 1.15 : 1, travel = s < 40 ? 0.6 : 0.45, gap = 0.165;
  const px = look.x * r * travel, py = (look.x === 0 && look.y === 0 ? -0.15 : look.y) * r * travel;
  const sw = Math.max(0.5, 0.012 * s) / s;
  // Working, it turns its head: the eyes slide toward the look, close up, and the far one shrinks.
  const eye = (side: number) => {
    const cx = 0.5 + side * gap;
    const dx = -side * gap * 0.25 * Math.abs(turn) + turn * 0.1, dy = busy ? look.y * 0.03 : 0;
    const k = grow * (1 + 0.22 * side * turn);
    return (
      <g key={side} style={{ transform: `translate(${dx}px, ${dy}px)`, transition: `transform ${ease}` }}>
        <g style={{ transformOrigin: `${cx}px ${ey}px`, transform: `scale(${k}, ${blink ? 0.1 * k : k})`, transition: `transform ${blink ? "90ms ease-in-out" : ease}` }}>
          <circle cx={cx} cy={ey} r={r} fill="#fff" stroke="rgba(0,0,0,0.18)" strokeWidth={sw} />
          <g style={{ transform: `translate(${px}px, ${py}px)`, transition: `transform ${ease}` }}>
            <circle cx={cx} cy={ey} r={0.55 * r} fill="#141414" />
            {s >= 24 && <circle cx={cx + 0.29 * r} cy={ey - 0.27 * r} r={0.16 * r} fill="#fff" fillOpacity={0.9} />}
          </g>
        </g>
      </g>
    );
  };
  const mx = 0.5 + look.x * 0.03 + turn * 0.1, my = ey + 0.17 + look.y * 0.02, w = 0.12, h = 0.05;
  return (
    <>
      {eye(-1)}
      {eye(1)}
      {s >= 44 && (look.close
        ? <ellipse cx={mx} cy={my} rx={0.035} ry={0.045} fill="rgba(0,0,0,0.75)" />
        : <path d={`M${mx - w / 2},${my - h / 2} Q${mx},${my - h / 2 + 1.6 * h} ${mx + w / 2},${my - h / 2}`} fill="none" stroke="rgba(0,0,0,0.7)" strokeWidth={0.028} strokeLinecap="round" />)}
    </>
  );
}

/** Shut eyes: two arcs where the eyes are, a little lower, like lids at rest. */
function SleepEyes({ s, eyeY: ey, dark }: { s: number; eyeY: number; dark: boolean }) {
  const gap = dark ? 0.105 : 0.165, w = dark ? 0.11 : 0.15, h = 0.04, y = ey + 0.01 - h / 2;
  return (
    <>
      {[-1, 1].map((side) => {
        const x = 0.5 + side * gap - w / 2;
        return <path key={side} d={`M${x},${y} Q${x + w / 2},${y + h * 1.6} ${x + w},${y}`} fill="none"
          stroke={`rgba(0,0,0,${dark ? 0.85 : 0.72})`} strokeWidth={Math.max(1, s * 0.032) / s} strokeLinecap="round" />;
      })}
    </>
  );
}

/** The main Bot's crown (SF crown.fill), gold, its band a little into the top of the head; (cx, cy) is its middle. */
function Crown({ uid, cx, cy }: { uid: string; cx: number; cy: number }) {
  const w = 0.36, h = 0.28, x = cx - w / 2, y = cy - h / 2;
  const P = (px: number, py: number) => `${x + px * w},${y + py * h}`;
  return (
    <g style={{ filter: "drop-shadow(0 0.012px 0.01px rgba(0,0,0,0.25))" }}>
      <defs>
        <linearGradient id={`cr${uid}`} x1="0" y1={y} x2="0" y2={y + h} gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="rgb(255,217,82)" /><stop offset="1" stopColor="rgb(242,161,20)" />
        </linearGradient>
      </defs>
      <path fill={`url(#cr${uid})`} d={`M${P(0.06, 0.74)} L${P(0, 0.2)} L${P(0.3, 0.48)} L${P(0.5, 0.04)} L${P(0.7, 0.48)} L${P(1, 0.2)} L${P(0.94, 0.74)} Z`} />
      <rect fill={`url(#cr${uid})`} x={x + 0.06 * w} y={y + 0.8 * h} width={0.88 * w} height={0.2 * h} rx={0.06 * h} />
      {[[0, 0.2], [0.5, 0.04], [1, 0.2]].map(([px, py]) => <circle key={px} cx={x + px * w} cy={y + py * h} r={0.05 * w} fill="rgb(255,217,82)" />)}
    </g>
  );
}

function BixFace({ s, hue, look, blink, uid, ease, turn, crowned }: { s: number; hue: number; look: { x: number; y: number; close: boolean }; blink: boolean; uid: string; ease: string; turn: number; crowned?: boolean }) {
  const k = s < 40 ? 0.035 : 0.028;
  // Working, Bix turns its head too: face, brow and mouth slide aside, the far eye shrinks, the X follows (e099426).
  const shift = turn * 0.09;
  const gx = look.x * k + shift, gy = look.y * k;
  const w = 0.36, cx = 0.5 + look.x * 0.02 + shift * 0.5, cy = 0.16;
  const rot = -3 + look.x * 14 + (look.close ? 10 : 0);
  const bar = (deg: number) => <rect x={cx - w / 2} y={cy - 0.18 * w} width={w} height={0.36 * w} rx={0.18 * w} transform={`rotate(${deg} ${cx} ${cy})`} />;
  const ew = 0.115 * (look.close ? 1.1 : 1), eh = 0.175 * (look.close ? 1.08 : 1);
  const eye = (side: number, y: number) => {
    const x = 0.5 + side * 0.105 * (1 - 0.25 * Math.abs(turn)), t = 1 + 0.22 * side * turn;
    return (
    <g key={side} style={{ transformOrigin: `${x}px ${y}px`, transform: `scale(${t}, ${(blink ? 0.1 : 1) * t})`, transition: `transform ${blink ? "90ms ease-in-out" : ease}` }}>
      <ellipse cx={x} cy={y} rx={ew / 2} ry={eh / 2} fill="#242424" />
      {s >= 44 && <ellipse cx={x + ew / 2 - 0.02 - 0.015} cy={y - eh / 2 + 0.02 + 0.0225} rx={0.015} ry={0.0225} fill="#fff" fillOpacity={0.18} />}
    </g>
    );
  };
  return (
    <>
      <defs>
        <clipPath id={`x${uid}`}>{bar(45)}{bar(-45)}</clipPath>
        <radialGradient id={`xr${uid}`} cx={cx - w / 2 + 0.32 * w} cy={cy - w / 2 + 0.22 * w} r={0.55 * w} gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff" stopOpacity="0.5" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`xl${uid}`} x1="0" y1={cy - w / 2 + 0.45 * w} x2="0" y2={cy + w / 2} gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#000" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity="0.22" />
        </linearGradient>
        <filter id={`xs${uid}`} x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy={0.04 * w} stdDeviation={0.04 * w} floodColor="#000" floodOpacity="0.18" /></filter>
      </defs>
      {/* Crowned, the crown takes the X's place (both looked odd; Alex, 22/10). */}
      {!crowned && <g style={{ transformOrigin: `${cx}px ${cy}px`, transform: `rotate(${rot}deg) scale(${look.close ? 1.08 : 1})`, transition: `transform ${ease}` }} filter={`url(#xs${uid})`}>
        <g clipPath={`url(#x${uid})`}>
          <rect x={cx - w} y={cy - w} width={2 * w} height={2 * w} fill={HUES[hue]} style={{ transition: "fill var(--slow) ease-in-out" }} />
          <rect x={cx - w} y={cy - w} width={2 * w} height={2 * w} fill={`url(#xr${uid})`} />
          <rect x={cx - w} y={cy - w} width={2 * w} height={2 * w} fill={`url(#xl${uid})`} />
        </g>
        {s * w >= 14 && <>
          <rect x={cx - w / 2 + 0.27 * w - 0.1 * w} y={cy - w / 2 + 0.24 * w - 0.0375 * w} width={0.2 * w} height={0.075 * w} rx={0.0375 * w} fill="#fff" fillOpacity={0.75} transform={`rotate(45 ${cx - w / 2 + 0.27 * w} ${cy - w / 2 + 0.24 * w})`} />
          <circle cx={cx - w / 2 + 0.73 * w} cy={cy - w / 2 + 0.2 * w} r={0.03 * w} fill="#fff" fillOpacity={0.6} />
        </>}
      </g>}
      <g style={{ transform: `translate(${gx * 0.6 + shift * 0.4}px, ${gy * 0.5}px)`, transition: `transform ${ease}` }}>
        <g style={{ transformOrigin: "0.52px 0.45px", transform: `scaleX(${1 - 0.18 * Math.abs(turn)})`, transition: `transform ${ease}` }}>
        <rect x={0.52 - 0.18} y={(look.close ? 0.425 : 0.45) - Math.max(1.2 / s, 0.052) / 2} width={0.36} height={Math.max(1.2 / s, 0.052)} rx={Math.max(1.2 / s, 0.052) / 2} fill="#292929"
          transform={`rotate(${look.close ? -9 : -5} 0.52 ${look.close ? 0.425 : 0.45})`} />
        </g>
      </g>
      <g style={{ transform: `translate(${gx}px, ${gy}px)`, transition: `transform ${ease}` }}>
        {eye(-1, 0.61)}
        {eye(1, 0.595)}
      </g>
      {s >= 24 && <ellipse cx={0.535 + gx * 0.8 + shift * 0.2} cy={0.775 + gy * 0.6} rx={(look.close ? 0.06 : 0.035) / 2} ry={(look.close ? 0.07 : 0.045) / 2} fill="#292929" style={{ transition: `all ${ease}` }} />}
    </>
  );
}

/** A Bot's body outline at `size`, for cut-outs (GroupAvatar). */
export function mascotOutline(seed: string) { return pathFor(shapeIndex(seed)); }
export { hueIndex, shapeIndex };
export const useHueInk = (dark: boolean) => (dark ? HUE_INK_DARK : HUE_INK_LIGHT);
export const memoSeed = (shape: number, hue: number) => `m:${shape}:${hue}`;
export function useStableRandomSeeds(n: number, nonce: number) {
  return useMemo(() => Array.from({ length: n }, () => `m:${Math.floor(Math.random() * 12)}:${Math.floor(Math.random() * 12)}`), [n, nonce]);
}

/**
 * The app's icon, "Espiando", drawn live: the blue mascot peeking up from the bottom of a dark tile
 * (Mascot.swift AppIconMark), for the sign-in and the first screens.
 */
export function AppIconMark({ size = 80, style }: { size?: number; style?: React.CSSProperties }) {
  return (
    <span aria-hidden style={{
      width: size, height: size, borderRadius: size * 0.225, overflow: "hidden", position: "relative", display: "inline-block", flexShrink: 0,
      background: "linear-gradient(rgb(41, 43, 51), rgb(18, 18, 23))", boxShadow: `0 ${size * 0.05}px ${size * 0.24}px rgba(0,0,0,0.25), inset 0 0 0 1px rgba(255,255,255,0.08)`, ...style,
    }}>
      <span style={{ position: "absolute", left: size * 0.07, top: size * 0.07 + size * 0.27 }}><Mascot seed="m:0:3" size={size * 0.86} blinks flat /></span>
    </span>
  );
}
