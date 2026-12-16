// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What a Bot's mascot wears and its eyes, kept in its avatar seed, and the plush body baked to pixels.
// Port of BotKitUI MascotAccessory.swift (MascotLook) and Mascot3D.swift (MascotGeometry, MascotBake, Pelúcia).
// Pure: no DOM, so the tests can run it.
import { hueIndex, radiiFor, shapeIndex } from "./mascot.ts";

export type Slot = "head" | "face";
// The words go into the seed: never rename one (a Bot wearing it would lose it).
export const ACCESSORIES = ["glasses", "ovalGlasses", "sunglasses", "bowTie", "beret", "cap", "headphones", "scarf", "partyHat", "flower"] as const;
export type Accessory = (typeof ACCESSORIES)[number];
export const EYES = ["big", "beads", "sleepy", "frog"] as const;
export type Eyes = (typeof EYES)[number];

export const ACCESSORY_LABEL: Record<Accessory, string> = {
  glasses: "Óculos redondos", ovalGlasses: "Óculos ovais", sunglasses: "Óculos escuros", bowTie: "Gravata-borboleta",
  beret: "Boina", cap: "Boné", headphones: "Fone de ouvido", scarf: "Cachecol", partyHat: "Chapéu de festa", flower: "Flor",
};
export const EYES_LABEL: Record<Eyes, string> = { big: "Grandes", beads: "Pontinhos", sleepy: "Sonolentos", frog: "Saltados" };
export const slotOf = (a: Accessory): Slot => (["beret", "cap", "headphones", "partyHat", "flower"].includes(a) ? "head" : "face");
export const onEyes = (a: Accessory) => a === "glasses" || a === "ovalGlasses" || a === "sunglasses";

export interface Look { shape: number; hue: number; accessories: Accessory[]; eyes: Eyes }

/** "m:<shape>:<hue>" and, when it wears something or has other eyes, "…:beret,glasses,beads". Unknown words are skipped. */
export function parseLook(seed: string): Look {
  let look: Look = { shape: shapeIndex(seed), hue: hueIndex(seed), accessories: [], eyes: "big" };
  const p = seed.split(":").filter((x) => x.length);
  if (p.length !== 4 || p[0] !== "m") return look;
  for (const w of p[3].split(",")) {
    if ((ACCESSORIES as readonly string[]).includes(w)) look = wear(look, w as Accessory);
    else if ((EYES as readonly string[]).includes(w)) look = { ...look, eyes: w as Eyes };
  }
  return look;
}

export function lookSeed(l: Look): string {
  const words = [...l.accessories, ...(l.eyes === "big" ? [] : [l.eyes])];
  return `m:${l.shape}:${l.hue}` + (words.length ? ":" + words.join(",") : "");
}

/** One per slot, head first. A hat brings eyes on top of the head back down. */
export function wear(l: Look, a: Accessory): Look {
  const rest = l.accessories.filter((x) => slotOf(x) !== slotOf(a));
  const accessories = [...rest, a].sort((x, y) => (slotOf(x) === "head" ? 0 : 1) - (slotOf(y) === "head" ? 0 : 1));
  return { ...l, accessories, eyes: slotOf(a) === "head" && l.eyes === "frog" ? "big" : l.eyes };
}
export const toggle = (l: Look, a: Accessory): Look =>
  l.accessories.includes(a) ? { ...l, accessories: l.accessories.filter((x) => slotOf(x) !== slotOf(a)) } : wear(l, a);
/** Eyes on top of the head take the hat off. */
export const withEyes = (l: Look, e: Eyes): Look =>
  ({ ...l, eyes: e, accessories: e === "frog" ? l.accessories.filter((x) => slotOf(x) !== "head") : l.accessories });
export const bare = (l: Look): Look => ({ ...l, accessories: [] });
/** What's drawn: the crown takes the head; Bix keeps its own face. */
export const drawn = (l: Look, crowned: boolean) => ({
  accessories: l.accessories.filter((a) => !(crowned && slotOf(a) === "head")),
  eyes: l.shape === 12 ? ("big" as Eyes) : l.eyes,
});

// MARK: Geometry — in a frame of 1 (the SVG's viewBox), the body inset 0.04 like Mascot.swift.

const EYE_Y: Record<number, number> = { 3: 0.6, 12: 0.6, 6: 0.56, 7: 0.56, 13: 0.56, 4: 0.54, 10: 0.5, 5: 0.44 };
const geoCache = new Map<string, Geometry>();

export class Geometry {
  readonly radii: number[];
  readonly unit: number;
  readonly origin: [number, number];
  readonly outline: [number, number][];
  readonly shape: number;
  readonly size: number;
  readonly eyes: Eyes;
  constructor(shape: number, size = 1, eyes: Eyes = "big") {
    this.shape = shape; this.size = size; this.eyes = eyes;
    const values = radiiFor(shape).map((r) => Math.max(0.05, r));
    this.radii = values;
    const n = values.length;
    const raw = values.map((r, i) => { const t = (i / n) * 2 * Math.PI; return [r * Math.cos(t), r * Math.sin(t)] as [number, number]; });
    const inset = size * 0.04, side = size - 2 * inset;
    const xs = raw.map((p) => p[0]), ys = raw.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const s = Math.min(side / (maxX - minX), side / (maxY - minY));
    this.unit = s;
    this.origin = [inset + side / 2 - ((minX + maxX) / 2) * s, inset + side / 2 - ((minY + maxY) / 2) * s];
    this.outline = raw.map(([x, y]) => [x * s + this.origin[0], y * s + this.origin[1]]);
  }
  static of(shape: number, eyes: Eyes = "big"): Geometry {
    const k = `${shape}|${eyes}`;
    let g = geoCache.get(k);
    if (!g) { g = new Geometry(shape, 1, eyes); geoCache.set(k, g); }
    return g;
  }
  radiusAt(t: number, radii = this.radii): number {
    const n = radii.length;
    let u = (t / (2 * Math.PI)) * n; u %= n; if (u < 0) u += n;
    const i = Math.floor(u), f = u - i;
    const p0 = radii[(i - 1 + n) % n], p1 = radii[i % n], p2 = radii[(i + 1) % n], p3 = radii[(i + 2) % n];
    return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
  }
  /** Corners and seams rounded off for the light, so the shading has no creases (the outline stays exact). */
  get shadingRadii(): number[] {
    const sigma = [8, 11].includes(this.shape) ? 3.2 : [5, 9].includes(this.shape) ? 2 : [10, 13].includes(this.shape) ? 1.2 : 0;
    if (!sigma) return this.radii;
    const n = this.radii.length, reach = Math.floor(sigma * 3);
    const w: number[] = []; for (let k = -reach; k <= reach; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
    const total = w.reduce((a, b) => a + b, 0);
    return this.radii.map((_, i) => w.reduce((acc, wk, o) => acc + this.radii[(i + o - reach + n * 4) % n] * wk, 0) / total);
  }
  get top() { return Math.min(...this.outline.map((p) => p[1])); }
  get bottom() { return Math.max(...this.outline.map((p) => p[1])); }
  /** The top of the head without its antenna or ears: the median radius around straight up. */
  get crownY(): number {
    const up = -Math.PI / 2;
    const rs = Array.from({ length: 17 }, (_, k) => this.radiusAt(up + (k / 16 - 0.5) * 0.7)).sort((a, b) => a - b);
    return this.origin[1] - rs[8] * this.unit;
  }
  /** Where a horizontal line at `y` enters and leaves the body. */
  span(y: number): [number, number] {
    let lo = Infinity, hi = -Infinity;
    const o = this.outline, n = o.length;
    for (let i = 0; i < n; i++) {
      const a = o[i], b = o[(i + 1) % n];
      if ((a[1] - y) * (b[1] - y) > 0 || a[1] === b[1]) continue;
      const x = a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
      lo = Math.min(lo, x); hi = Math.max(hi, x);
    }
    return Number.isFinite(lo) ? [lo, hi] : [this.size / 2, this.size / 2];
  }
  topAt(x: number): number {
    let top = Infinity;
    const o = this.outline, n = o.length;
    for (let i = 0; i < n; i++) {
      const a = o[i], b = o[(i + 1) % n];
      if ((a[0] - x) * (b[0] - x) > 0 || a[0] === b[0]) continue;
      top = Math.min(top, a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]));
    }
    return Number.isFinite(top) ? top : this.top;
  }
  get faceY() { return this.size * (this.shape === 12 ? 0.6 : EYE_Y[this.shape] ?? 0.47); }
  get eyeY() {
    if (this.eyes !== "frog") return this.faceY;
    return (this.topAt(this.size * 0.3) + this.topAt(this.size * 0.7)) / 2 + this.size * 0.13 * 0.35;
  }
  get eyeGap() { return this.size * (this.eyes === "beads" ? 0.11 : this.eyes === "frog" ? 0.2 : 0.165); }
  get eyeR() { return this.eyes === "beads" ? this.size * 0.055 : this.size * (this.eyes === "frog" ? 0.13 : 0.1); }
  get glassY() { return this.shape === 12 ? this.size * 0.6 : this.eyeY; }
  get glassGap() { return this.size * (this.shape === 12 || this.eyes === "beads" ? 0.15 : this.eyes === "frog" ? 0.2 : 0.165); }
  get glassR() { return this.size * (this.shape === 12 || this.eyes === "beads" ? 0.125 : this.eyes === "frog" ? 0.165 : 0.148); }
}

/** How far each accessory reaches (frame of 1), so the body can shrink to fit everything in a list's square. */
export function accessoryBox(a: Accessory, g: Geometry): [number, number, number, number] {
  const cx = 0.5, crown = g.crownY, eyeTop = g.faceY - 0.1;
  switch (a) {
    case "glasses": case "ovalGlasses": case "sunglasses": {
      const [l, r] = g.span(g.glassY - 0.03);
      return [Math.min(l, cx - g.glassGap - g.glassR), g.glassY - g.glassR, Math.max(r, cx + g.glassGap + g.glassR), g.glassY + g.glassR];
    }
    case "bowTie": { const ny = Math.min(g.faceY + 0.31, g.bottom - 0.14); return [cx - 0.18, ny - 0.09, cx + 0.18, ny + 0.09]; }
    case "beret": { const base = Math.min(crown + 0.15, eyeTop - 0.05); return [cx - 0.3, base - 0.31, cx + 0.38, base + 0.05]; }
    case "cap": { const base = Math.min(crown + 0.13, eyeTop - 0.12); return [cx - 0.34, base - 0.26, cx + 0.34, base + 0.11]; }
    case "partyHat": { const by = Math.min(crown + 0.09, eyeTop - 0.04); return [cx - 0.16, by - 0.53, cx + 0.3, by + 0.06]; }
    case "headphones": {
      const yc = g.faceY - 0.04, [l, r] = g.span(yc), top = Math.min(crown, g.top + 0.08) - 0.06;
      return [l - 0.07, top - 0.1, r + 0.07, yc + 0.13];
    }
    case "scarf": { const sy = Math.min(g.faceY + 0.3, g.bottom - 0.16), [l, r] = g.span(sy); return [l - 0.06, sy - 0.07, r + 0.06, sy + 0.34]; }
    case "flower": {
      const at = -Math.PI / 2 + 0.78, rr = g.radiusAt(at) * g.unit;
      const ex = g.origin[0] + rr * Math.cos(at), ey = g.origin[1] + rr * Math.sin(at);
      const c = [ex + (g.origin[0] - ex) * 0.16, ey + (g.origin[1] - ey) * 0.16];
      return [c[0] - 0.16, c[1] - 0.16, c[0] + 0.25, c[1] + 0.16];
    }
  }
}

/** Where the figure (body and face, `body` across) sits in the frame of 1, so hats and eyes on top fit too. */
export function fitLayout(shape: number, accessories: Accessory[], eyes: Eyes): { body: number; x: number; y: number } {
  if (!accessories.length && eyes !== "frog") return { body: 1, x: 0, y: 0 };
  const g = Geometry.of(shape, eyes);
  let [x0, y0, x1, y1] = [0, 0, 1, 1];
  const boxes = accessories.map((a) => accessoryBox(a, g));
  if (eyes === "frog") { const r = g.eyeR * 1.05; boxes.push([0.5 - g.eyeGap - r, g.eyeY - r, 0.5 + g.eyeGap + r, g.eyeY + r]); }
  for (const b of boxes) { x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
  x0 -= 0.03; y0 -= 0.03; x1 += 0.03; y1 += 0.03;
  const f = Math.min(1, 1 / Math.max(x1 - x0, y1 - y0));
  return { body: f, x: (1 - (x1 - x0) * f) / 2 - x0 * f, y: (1 - (y1 - y0) * f) / 2 - y0 * f };
}

// MARK: Plush ("Pelúcia", Alex 14/11): the body lit pixel by pixel once per shape, colour and size.

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const toSRGB = (v: number) => { const x = clamp01(v); return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055; };
export function hash(x: number, y: number, s: number): number {
  let h = (Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(s, 0xcb1ab31f)) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0; h = Math.imul(h, 0x5bd1e995) >>> 0; h = (h ^ (h >>> 15)) >>> 0;
  return (h & 0xffffff) / 0x1000000;
}
function valueNoise(x: number, y: number, s: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  let fx = x - xi, fy = y - yi;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * fx + (c + (d - c) * fx - (a + (b - a) * fx)) * fy;
}
const L = (() => { const v = [-0.5, -0.72, 0.78], m = Math.hypot(...v); return v.map((x) => x / m); })();

/** 0 at list sizes (22 px and below), 1 from 44: how much fuzz and grain the felt gets (below 32 the full grain was noise). */
export function fineness(size: number): number { const t = clamp01((size - 22) / 22); return t * t * (3 - 2 * t); }

export function hexLinear(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [toLinear(((n >> 16) & 255) / 255), toLinear(((n >> 8) & 255) / 255), toLinear((n & 255) / 255)];
}

/** The plush body as straight (not premultiplied) RGBA, `px` pixels square, for a mascot `size` px across. */
export function bakePlush(shape: number, albedo: [number, number, number], size: number, px: number): Uint8ClampedArray {
  const g = new Geometry(shape, size), w = px, h = px, sc = px / size;
  const rho = new Float32Array(w * h).fill(2);
  const soft = g.shadingRadii, smoothed = soft !== g.radii;
  const lit = smoothed ? new Float32Array(w * h).fill(2) : rho;
  for (let j = 0; j < h; j++) {
    const y = (j + 0.5) / sc - g.origin[1];
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) / sc - g.origin[0];
      const d = Math.hypot(x, y) / g.unit, t = Math.atan2(y, x);
      rho[j * w + i] = d / g.radiusAt(t);
      if (smoothed) lit[j * w + i] = d / g.radiusAt(t, soft);
    }
  }
  const unitPx = g.unit * sc, top = g.top * sc, bottom = g.bottom * sc;
  const fuzz = Math.max(0.8, size * sc * 0.008), cell = Math.max(2, size * sc * 0.035);
  const fine = fineness(size), grainK = 0.3 + 0.7 * fine;
  const p = 2.6, depth = 0.75;
  const sat = Math.max(1e-4, ...albedo), tone = albedo.map((c) => c * (1 + (c / sat - 1) * 0.45));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = j * w + i, r = rho[k];
      if (r > 1.25) continue;
      const gx = (rho[j * w + Math.min(w - 1, i + 1)] - rho[j * w + Math.max(0, i - 1)]) * 0.5;
      const gy = (rho[Math.min(h - 1, j + 1) * w + i] - rho[Math.max(0, j - 1) * w + i]) * 0.5;
      const edge = (1 - r) / Math.max(1e-6, Math.hypot(gx, gy));
      // A fuzzy edge where there's room for it; small, a clean one (the fibres read as a ragged outline).
      const nz = hash(i, j, 11) * 2 - 1;
      const alpha = clamp01((edge + fuzz * 0.5 * nz + 0.15 * fuzz) / fuzz + 0.5) * fine + clamp01(edge + 0.5) * (1 - fine);
      if (alpha <= 0.002) continue;
      const lx = (lit[j * w + Math.min(w - 1, i + 1)] - lit[j * w + Math.max(0, i - 1)]) * 0.5;
      const ly = (lit[Math.min(h - 1, j + 1) * w + i] - lit[Math.max(0, j - 1) * w + i]) * 0.5;
      const rc = Math.min(lit[k], 0.985), rp = Math.pow(rc, p);
      const z = depth * unitPx * (-Math.pow(rc, p - 1) * Math.pow(Math.max(1e-4, 1 - rp), 1 / p - 1));
      let nx = -z * lx, ny = -z * ly, nzz = 1;
      const m = Math.hypot(nx, ny, nzz); nx /= m; ny /= m; nzz /= m;
      const ground = (j - top) / Math.max(1, bottom - top);
      const grain = (hash(i, j, 3) * 2 - 1) * grainK, mottle = (valueNoise(i / cell, j / cell, 7) * 2 - 1) * grainK;
      // Felt: soft wrap-around light, a lighter rim where the fibres catch it, light bounced from the table.
      const ndl = nx * L[0] + ny * L[1] + nzz * L[2], rim = 1 - Math.max(0, nzz);
      const wrap = Math.max(0, (ndl + 0.6) / 1.6), sheen = Math.pow(rim, 2.4) * 0.34 * (0.45 + 0.55 * wrap);
      const o = k * 4;
      for (let c = 0; c < 3; c++) {
        let col = tone[c] * 0.4 + (albedo[c] * 1.04 - tone[c] * 0.4) * wrap;
        col += (albedo[c] + (1 - albedo[c]) * 0.45) * sheen;
        col += albedo[c] * 0.12 * Math.max(0, ny) * (0.4 + 0.6 * ground);
        out[o + c] = Math.round(toSRGB(col * (1 + 0.085 * grain + 0.05 * mottle)) * 255);
      }
      out[o + 3] = Math.round(alpha * 255);
    }
  }
  return out;
}
