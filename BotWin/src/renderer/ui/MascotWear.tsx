// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The plush body, the eye styles and what a Bot wears, drawn in the mascot's SVG (frame of 1).
// Port of BotKitUI Mascot.swift / MascotAccessory.swift. The Mac bakes the accessories in felt too; here they are
// vectors with a soft light and shadow (the look matches at list sizes; up close the Mac's have more texture).
import { Geometry, bakePlush, hexLinear, type Accessory } from "../lib/mascotLook.ts";

const PLUSH = new Map<string, string>();
/** The plush body as an image, baked once per shape, colour and pixel size (a list costs what images cost). */
export function plushURL(shape: number, hex: string, size: number): string | null {
  if (typeof document === "undefined") return null;
  const px = Math.max(8, Math.ceil(size * (window.devicePixelRatio || 1)));
  const key = `${shape}|${hex}|${px}|${Math.round(size * 4)}`;
  const hit = PLUSH.get(key);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = px; canvas.height = px;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const albedo: [number, number, number] = shape === 12 ? [0.93, 0.93, 0.93] : hexLinear(hex);
  ctx.putImageData(new ImageData(bakePlush(shape, albedo, size, px) as Uint8ClampedArray<ArrayBuffer>, px, px), 0, 0);
  const url = canvas.toDataURL("image/png");
  if (PLUSH.size > 300) PLUSH.clear();
  PLUSH.set(key, url);
  return url;
}

/** A soft oval on the ground under the body. */
export function ContactShadow({ shape, uid, dark }: { shape: number; uid: string; dark: boolean }) {
  const g = Geometry.of(shape);
  const [l, r] = g.span(g.bottom - 0.12);
  const w = Math.max(0.3, (r - l) * 1.05), h = 0.16, a = (dark ? 0.55 : 0.3) * 0.85;
  return (
    <>
      <defs>
        <radialGradient id={`cs${uid}`}><stop offset="0" stopColor="#000" stopOpacity={a} /><stop offset="0.5" stopColor="#000" stopOpacity={a * 0.35} /><stop offset="1" stopColor="#000" stopOpacity="0" /></radialGradient>
      </defs>
      <ellipse cx={0.5} cy={g.bottom - h * 0.12} rx={w / 2} ry={h / 2} fill={`url(#cs${uid})`} />
    </>
  );
}

const ink = "#121212";
type LookAt = { x: number; y: number; close: boolean };

/** "Pontinhos": two small dark beads, close together, a soft highlight; they blink by squashing. */
export function BeadEyes({ s, eyeY, look, blink, turn, ease }: { s: number; eyeY: number; look: LookAt; blink: boolean; turn: number; ease: string }) {
  const r = Math.max(1.6 / s, 0.055) * (look.close ? 1.12 : 1), gap = 0.11;
  return (
    <g style={{ transform: `translate(${look.x * 0.022 + turn * 0.1}px, ${look.y * 0.018}px)`, transition: `transform ${ease}` }}>
      {[-1, 1].map((side) => {
        const cx = 0.5 + side * gap * (1 - 0.25 * Math.abs(turn)), k = 1 + 0.22 * side * turn;
        return (
          <g key={side} style={{ transformOrigin: `${cx}px ${eyeY}px`, transform: `scale(${k}, ${(blink ? 0.15 : 1) * k})`, transition: `transform ${blink ? "90ms ease-in-out" : ease}` }}>
            <ellipse cx={cx} cy={eyeY} rx={r} ry={r * 1.1} fill={ink} />
            {s >= 20 && <circle cx={cx + r * 0.35} cy={eyeY - r * 0.4} r={r * 0.3} fill="#fff" fillOpacity={0.7} />}
          </g>
        );
      })}
    </g>
  );
}

/** "Sonolentos": closed and calm, lids at rest (asleep, the Bot still closes them and the z's rise). */
export function SleepyEyes({ s, eyeY, turn }: { s: number; eyeY: number; turn: number }) {
  const w = 0.15, h = 0.045, y = eyeY - 0.01 - h / 2;
  return (
    <>
      {[-1, 1].map((side) => {
        const x = 0.5 + side * 0.165 * (1 - 0.25 * Math.abs(turn)) + turn * 0.1 - w / 2;
        return <path key={side} d={`M${x},${y} Q${x + w / 2},${y + h * 1.6} ${x + w},${y}`} fill="none" stroke={ink} strokeOpacity={0.78}
          strokeWidth={Math.max(1.2 / s, 0.034)} strokeLinecap="round" />;
      })}
    </>
  );
}

/** "Saltados": two eyeballs on top of the head, half out of it. Asleep, lids in the body's colour close over them. */
export function FrogEyes({ s, shape, hue, look, blink, turn, asleep, ease, uid }: {
  s: number; shape: number; hue: string; look: LookAt; blink: boolean; turn: number; asleep: boolean; ease: string; uid: string;
}) {
  const g = Geometry.of(shape, "frog"), r = g.eyeR, travel = s < 40 ? 0.5 : 0.4;
  return (
    <>
      <defs>
        <radialGradient id={`fe${uid}`} cx="0.35" cy="0.3" r="0.8"><stop offset="0" stopColor="#fff" /><stop offset="1" stopColor="#dbdbdb" /></radialGradient>
      </defs>
      {[-1, 1].map((side) => {
        const cx = 0.5 + side * g.eyeGap + turn * 0.06, cy = g.eyeY, k = (look.close && !asleep ? 1.1 : 1) * (1 + 0.15 * side * turn);
        return (
          <g key={side} style={{ transformOrigin: `${cx}px ${cy}px`, transform: `scale(${k}, ${(blink && !asleep ? 0.12 : 1) * k})`, transition: `transform ${blink ? "90ms ease-in-out" : ease}` }}>
            {s >= 24 && <circle cx={cx} cy={cy + r * 0.18} r={r} fill="#000" fillOpacity={0.14} />}
            {asleep ? <>
              <circle cx={cx} cy={cy} r={r} fill={hue} />
              <path d={`M${cx - r * 0.65},${cy} Q${cx},${cy + r * 0.55} ${cx + r * 0.65},${cy}`} fill="none" stroke={ink} strokeOpacity={0.75} strokeWidth={Math.max(1 / s, 0.03)} strokeLinecap="round" />
            </> : <>
              <circle cx={cx} cy={cy} r={r} fill={`url(#fe${uid})`} stroke="rgba(0,0,0,0.22)" strokeWidth={Math.max(0.5 / s, 0.012)} />
              <g style={{ transform: `translate(${look.x * r * travel}px, ${(look.x === 0 && look.y === 0 ? 0.1 : look.y) * r * travel}px)`, transition: `transform ${ease}` }}>
                <circle cx={cx} cy={cy} r={r * 0.45} fill={ink} />
                {s >= 24 && <circle cx={cx + r * 0.2} cy={cy - r * 0.2} r={r * 0.14} fill="#fff" fillOpacity={0.9} />}
              </g>
            </>}
          </g>
        );
      })}
      {s >= 30 && <path d={`M${0.4 + turn * 0.06},${g.faceY + 0.01} Q${0.5 + turn * 0.06},${g.faceY + 0.11} ${0.6 + turn * 0.06},${g.faceY + 0.01}`}
        fill="none" stroke="rgba(0,0,0,0.7)" strokeWidth={Math.max(1 / s, 0.026)} strokeLinecap="round" />}
    </>
  );
}

// MARK: Accessories

const rgb = (h: string): [number, number, number] => { const n = parseInt(h.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
/** The first colour that stands apart from the body's. */
function pick(options: string[], body: string): string {
  const b = rgb(body);
  return options.find((o) => { const c = rgb(o); return Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]) > 0.42; }) ?? options[options.length - 1];
}
const shade = (hex: string, k: number) => { const [r, g, b] = rgb(hex); const f = (v: number) => Math.round(v * k * 255).toString(16).padStart(2, "0"); return `#${f(r)}${f(g)}${f(b)}`; };
const circle = (cx: number, cy: number, r: number) => `M${cx - r},${cy} a${r},${r} 0 1,0 ${2 * r},0 a${r},${r} 0 1,0 ${-2 * r},0Z`;

/** Everything it wears, back to front, each with a soft light from the top left and a little shadow. */
export function Wear({ accessories, shape, eyes, body, uid, bodyPath }: {
  accessories: Accessory[]; shape: number; eyes: "big" | "beads" | "sleepy" | "frog"; body: string; uid: string; bodyPath: string;
}) {
  const order: Accessory[] = ["scarf", "bowTie", "glasses", "ovalGlasses", "sunglasses", "beret", "cap", "partyHat", "headphones", "flower"];
  const g = Geometry.of(shape, eyes);
  return (
    <g>
      <defs>
        <linearGradient id={`lit${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.3" /><stop offset="0.5" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity="0.22" />
        </linearGradient>
        <filter id={`ash${uid}`} x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0.012" dy="0.022" stdDeviation="0.014" floodColor="#000" floodOpacity="0.28" /></filter>
        <clipPath id={`body${uid}`}><path d={bodyPath} transform="translate(0.5 0.5) scale(1.06) translate(-0.5 -0.5)" /></clipPath>
      </defs>
      {order.filter((a) => accessories.includes(a)).map((a) => <g key={a} filter={`url(#ash${uid})`}>{piece(a, g, body, uid)}</g>)}
    </g>
  );
}

/** A filled shape with the light over it. */
function Lit({ d, fill, uid, transform }: { d: string; fill: string; uid: string; transform?: string }) {
  return <g transform={transform}><path d={d} fill={fill} /><path d={d} fill={`url(#lit${uid})`} /></g>;
}

function piece(a: Accessory, g: Geometry, body: string, uid: string) {
  const cx = 0.5, crown = g.crownY, eyeTop = g.faceY - 0.1;
  switch (a) {
    case "glasses": case "ovalGlasses": case "sunglasses": {
      const dark = a === "sunglasses";
      const frame = dark ? "#1c1b20" : pick(["#242228", "#c49646"], body);
      const [rx, ry, th] = a === "ovalGlasses" ? [g.glassR * 0.72, g.glassR, 0.017] : dark ? [g.glassR * 0.86, g.glassR * 0.86, 0.02] : [g.glassR, g.glassR, 0.03];
      const cy = g.glassY, [l, r] = g.span(cy - 0.03);
      return (
        <>
          {dark && <defs><linearGradient id={`sg${uid}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#030304" /><stop offset="1" stopColor="#1a2333" /></linearGradient></defs>}
          {[-1, 1].map((side) => {
            const ex = cx + side * g.glassGap, rim = ex + side * rx, edge = side < 0 ? l : r;
            return (
              <g key={side}>
                {(edge - rim) * side > 0.01 && <rect x={Math.min(rim, edge) - 0.005} y={cy - ry * 0.3 - 0.01} width={Math.abs(edge - rim) + 0.01} height={a === "glasses" ? 0.024 : 0.016} rx={0.01} fill={frame} />}
                <ellipse cx={ex} cy={cy} rx={rx - th / 2} ry={ry - th / 2} fill={dark ? `url(#sg${uid})` : "rgba(204,230,255,0.1)"} stroke={frame} strokeWidth={th} />
                <path d={`M${ex - rx * 0.55},${cy - ry * 0.15} L${ex - rx * 0.15},${cy - ry * 0.55}`} stroke="#fff" strokeOpacity={dark ? 0.5 : 0.45} strokeWidth={0.02} strokeLinecap="round" />
              </g>
            );
          })}
          <path d={`M${cx - g.glassGap + rx - 0.01},${cy - ry * 0.2} Q${cx},${cy - ry * 0.2 - 0.045} ${cx + g.glassGap - rx + 0.01},${cy - ry * 0.2}`} fill="none" stroke={frame} strokeWidth={a === "glasses" ? 0.026 : 0.016} strokeLinecap="round" />
        </>
      );
    }
    case "bowTie": {
      const main = pick(["#d42e46", "#2c4eaa", "#1e1e24"], body), ny = Math.min(g.faceY + 0.31, g.bottom - 0.14);
      const lobe = (s: number) => `M${cx + s * 0.02},${ny - 0.032} Q${cx + s * 0.08},${ny - 0.075} ${cx + s * 0.15},${ny - 0.072} Q${cx + s * 0.19},${ny} ${cx + s * 0.15},${ny + 0.072} Q${cx + s * 0.08},${ny + 0.075} ${cx + s * 0.02},${ny + 0.032}Z`;
      return (
        <>
          <defs><pattern id={`dots${uid}`} width="0.062" height="0.062" patternUnits="userSpaceOnUse" x={cx} y={ny}>
            <rect width="0.062" height="0.062" fill={main} /><circle cx="0.031" cy="0.031" r="0.016" fill="#fcf0de" /></pattern></defs>
          <Lit d={lobe(-1) + lobe(1)} fill={`url(#dots${uid})`} uid={uid} />
          <Lit d={`M${cx - 0.036},${ny - 0.044} h0.072 v0.088 h-0.072Z`} fill={shade(main, 0.86)} uid={uid} />
        </>
      );
    }
    case "beret": {
      const main = pick(["#cc3632", "#262e4a", "#e2a828"], body), base = Math.min(crown + 0.15, eyeTop - 0.05);
      return (
        <>
          <ellipse cx={cx} cy={base} rx={0.24} ry={0.045} fill={shade(main, 0.78)} />
          <rect x={cx - 0.012} y={base - 0.3} width={0.03} height={0.08} rx={0.015} fill={shade(main, 0.9)} transform={`rotate(14 ${cx} ${base - 0.22})`} />
          <Lit d={`M${cx - 0.29},${base - 0.115} a0.33,0.115 0 1,0 0.66,0 a0.33,0.115 0 1,0 -0.66,0Z`} fill={main} uid={uid} transform={`rotate(-8 ${cx + 0.04} ${base - 0.12})`} />
        </>
      );
    }
    case "cap": {
      const main = pick(["#2e70e0", "#f08028", "#28282e"], body), base = Math.min(crown + 0.13, eyeTop - 0.12), rx = 0.3, ry = 0.25;
      const dome = `M${cx - rx},${base} A${rx},${ry} 0 0,1 ${cx + rx},${base}Z`;
      return (
        <>
          <Lit d={dome} fill={main} uid={uid} />
          <path d={`M${cx - rx * 0.5},${base} A${rx * 0.5},${ry * 0.92} 0 0,1 ${cx + rx * 0.5},${base}Z`} fill="#faf6ee" />
          <circle cx={cx} cy={base - ry + 0.012} r={0.028} fill={shade(main, 0.85)} />
          <Lit d={`M${cx - 0.33},${base + 0.005} A0.33,0.075 0 0,0 ${cx + 0.33},${base + 0.005} L${cx + 0.33},${base}Z`} fill={shade(main, 0.92)} uid={uid} />
        </>
      );
    }
    case "partyHat": {
      const main = pick(["#7a5cfa", "#ff607a", "#1ea69c"], body), by = Math.min(crown + 0.09, eyeTop - 0.04), bx = cx + 0.02, w = 0.32, h = 0.44;
      return (
        <g transform={`rotate(11 ${bx} ${by})`}>
          <defs><pattern id={`st${uid}`} width="0.15" height="0.15" patternUnits="userSpaceOnUse" patternTransform="rotate(-30)">
            <rect width="0.15" height="0.15" fill={main} /><rect width="0.15" height="0.075" fill="#ffde78" /></pattern></defs>
          <Lit d={`M${bx - w / 2},${by} L${bx},${by - h} L${bx + w / 2},${by} Q${bx},${by + 0.06} ${bx - w / 2},${by}Z`} fill={`url(#st${uid})`} uid={uid} />
          <Lit d={circle(bx, by - h - 0.01, 0.058)} fill="#fffaf2" uid={uid} />
        </g>
      );
    }
    case "headphones": {
      const shell = pick(["#f4f0e8", "#2e2e34"], body), yc = g.faceY - 0.04, [l, r] = g.span(yc), cupW = 0.13, cupH = 0.25;
      const top = Math.min(crown, g.top + 0.08) - 0.06;
      return (
        <>
          <path d={`M${l - 0.012},${yc - cupH * 0.3} C${l - 0.05},${top - 0.1} ${r + 0.05},${top - 0.1} ${r + 0.012},${yc - cupH * 0.3}`} fill="none" stroke={shade(shell, 0.94)} strokeWidth={0.05} strokeLinecap="round" />
          {[[l, -1], [r, 1]].map(([edge, side]) => (
            <g key={side}>
              <rect x={edge - side * 0.01 - 0.03} y={yc - cupH * 0.42} width={0.06} height={cupH * 0.84} rx={0.03} fill="#3a3a42" />
              <rect x={edge + side * 0.025 - cupW / 2} y={yc - cupH / 2} width={cupW} height={cupH} rx={cupW * 0.48} fill={shell} />
              <rect x={edge + side * 0.025 - cupW / 2} y={yc - cupH / 2} width={cupW} height={cupH} rx={cupW * 0.48} fill={`url(#lit${uid})`} />
            </g>
          ))}
        </>
      );
    }
    case "scarf": {
      const main = pick(["#e6a622", "#208e8a", "#ce3a48"], body), sy = Math.min(g.faceY + 0.3, g.bottom - 0.16), th = 0.13, sag = 0.07, [l, r] = g.span(sy);
      const band = `M${l - 0.05},${sy - th / 2} Q${cx},${sy - th / 2 + sag} ${r + 0.05},${sy - th / 2} L${r + 0.05},${sy + th / 2} Q${cx},${sy + th / 2 + sag} ${l - 0.05},${sy + th / 2}Z`;
      const tx = cx + 0.1, ty = sy + 0.01;
      return (
        <>
          <defs>
            <pattern id={`sa${uid}`} width="0.15" height="1" patternUnits="userSpaceOnUse" x={cx}><rect width="0.075" height="1" fill={main} /><rect x="0.075" width="0.075" height="1" fill="#faf4e6" /></pattern>
            <pattern id={`sd${uid}`} width="1" height="0.14" patternUnits="userSpaceOnUse" y={sy}><rect width="1" height="0.07" fill={main} /><rect y="0.07" width="1" height="0.07" fill="#faf4e6" /></pattern>
          </defs>
          <g clipPath={`url(#body${uid})`}><Lit d={band} fill={`url(#sa${uid})`} uid={uid} /></g>
          <g transform={`rotate(-7 ${tx} ${ty})`}>
            {[0, 1, 2, 3].map((i) => <rect key={i} x={tx + 0.012 + i * 0.028} y={ty + 0.255} width={0.016} height={0.05} rx={0.008} fill={shade(main, 0.9)} />)}
            <Lit d={`M${tx},${ty} h0.12 v0.27 h-0.12Z`} fill={`url(#sd${uid})`} uid={uid} />
          </g>
          <Lit d={`M${tx - 0.01},${sy + 0.035} a0.075,0.055 0 1,0 0.15,0 a0.075,0.055 0 1,0 -0.15,0Z`} fill={main} uid={uid} />
        </>
      );
    }
    case "flower": {
      const petal = pick(["#fff8ec", "#ff8aae"], body), leaf = pick(["#46ac5c", "#1a6838"], body);
      const at = -Math.PI / 2 + 0.78, rr = g.radiusAt(at) * g.unit;
      const ex = g.origin[0] + rr * Math.cos(at), ey = g.origin[1] + rr * Math.sin(at);
      const c = [ex + (g.origin[0] - ex) * 0.16, ey + (g.origin[1] - ey) * 0.16];
      const petals = Array.from({ length: 5 }, (_, i) => { const t = -Math.PI / 2 + (i * 2 * Math.PI) / 5 + 0.2; return circle(c[0] + Math.cos(t) * 0.085, c[1] + Math.sin(t) * 0.085, 0.072); }).join("");
      return (
        <>
          <Lit d={`M${c[0]},${c[1]} Q${c[0] + 0.15},${c[1] - 0.05} ${c[0] + 0.24},${c[1] + 0.09} Q${c[0] + 0.08},${c[1] + 0.16} ${c[0]},${c[1]}Z`} fill={leaf} uid={uid} />
          <Lit d={petals} fill={petal} uid={uid} />
          <Lit d={circle(c[0], c[1], 0.052)} fill="#f6b622" uid={uid} />
        </>
      );
    }
  }
}
