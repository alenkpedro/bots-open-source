// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Bot mascots: seeds, shapes and the body outline. Port of BotKitUI Mascot.swift (spec/design.md §2).

const codepoints = (s: string) => Array.from(s, ch => ch.codePointAt(0)!);
const isInt = (s: string) => /^[+-]?\d+$/.test(s);

export function hueIndex(seed: string): number {
  if (seed.startsWith("hue:") && isInt(seed.slice(4))) { const n = +seed.slice(4); if (n >= 0 && n < 12) return n; }
  const p = seed.split(":").filter(x => x.length);
  // A fourth part (what it wears, its eyes: mascotLook.ts) doesn't change the colour or the shape.
  if ((p.length === 3 || p.length === 4) && p[0] === "m" && isInt(p[2])) { const n = +p[2]; if (n >= 0 && n < 12) return n; }
  let h = 7;
  for (const cp of codepoints(seed)) h = (Math.imul(h, 31) + cp) >>> 0;
  return h % 8;                       // only the first 8 hues (legacy)
}
export function shapeIndex(seed: string): number {
  const p = seed.split(":").filter(x => x.length);
  if ((p.length === 3 || p.length === 4) && p[0] === "m" && isInt(p[1])) { const n = +p[1]; if (n >= 0 && n <= 13) return n; }
  let h = 17;
  for (const cp of codepoints(seed)) h = (Math.imul(h, 131) + cp) >>> 0;
  return h % 12;                      // never Bix (12) from a hash
}
export const seedFor = (shape: number, hue: number) => `m:${shape}:${hue}`;

const SAMPLES = 96, UP = -Math.PI / 2;
export function radius(shape: number, t: number): number {
  const c = Math.cos(t), s = Math.sin(t);
  const se = (a: number, b: number, n: number) => Math.pow(Math.pow(Math.abs(c) / a, n) + Math.pow(Math.abs(s) / b, n), -1 / n);
  const bump = (at: number, w: number) => { const d = Math.atan2(Math.sin(t - at), Math.cos(t - at)); return Math.exp(-(d * d) / (2 * w * w)); };
  const poly = (n: number, rot: number) => {
    const seg = 2 * Math.PI / n; let a = (t - rot) % seg; if (a < 0) a += seg;
    return 0.82 * Math.cos(Math.PI / n) / Math.cos(a - Math.PI / n) + 0.18;   // softened polygon
  };
  switch (shape) {
    case 0:  return 1;                                                    // round
    case 1:  return se(1, 1, 4);                                          // squircle
    case 2:  return se(1, 0.72, 2.6);                                     // pill
    case 3:  return 0.82 + 0.5 * Math.pow(Math.max(0, -s), 7);            // drop (point up)
    case 4:  return se(1, 0.8, 2.2) - 0.13 * bump(UP, 0.35);              // bean (dent on top)
    case 5:  return s < 0 ? 1 : se(1, 1.12, 3.2) * (1 + 0.05 * Math.cos(8 * t)); // ghost (wavy hem)
    case 6:  return se(1, 0.92, 3) + 0.36 * bump(UP - 0.62, 0.14) + 0.36 * bump(UP + 0.62, 0.14); // cat ears
    case 7:  return se(1, 0.78, 5) + 0.42 * bump(UP, 0.06);               // tv / antenna
    case 8:  return poly(6, 0);                                           // hex
    case 9:  return 1 + 0.12 * Math.cos(6 * t);                           // flower
    case 10: return 0.82 + 0.18 * Math.cos(5 * (t - UP));                 // star
    case 11: return poly(4, UP);                                          // gem (diamond)
    case 13: {                                                            // pumpkin (Halloween): lobes, a dip, its stem
      const lobes = 1 + 0.05 * Math.pow(Math.abs(Math.cos(4 * (t - UP))), 0.6) - 0.025;
      return se(1.1, 0.84, 2.2) * lobes - 0.08 * bump(UP, 0.3) + 0.26 * bump(UP + 0.1, 0.07);
    }
    case 12: {                                                            // bix: onigiri head
      const top = Math.max(0, -s);
      const a = 1 - 0.3 * Math.pow(top, 1.7);
      const b = s < 0 ? 1.0 : 0.62;
      const n = s < 0 ? 2.0 : 3.2;
      return Math.pow(Math.pow(Math.abs(c) / a, n) + Math.pow(Math.abs(s) / b, n), -1 / n);
    }
  }
  return 1;
}
export const radiiFor = (shape: number) =>
  Array.from({ length: SAMPLES }, (_, i) => radius(shape, i / SAMPLES * 2 * Math.PI));

/** Fit into rect by the samples' bounding box (aspect kept, centred), then a closed Catmull-Rom curve. */
export function bodyPath(radii: number[], x: number, y: number, w: number, h: number): string {
  const n = radii.length;
  let pts = radii.map((r0, i) => { const t = i / n * 2 * Math.PI, r = Math.max(0.05, r0); return [r * Math.cos(t), r * Math.sin(t)]; });
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const k = Math.min(w / (maxX - minX), h / (maxY - minY));
  const dx = x + w / 2 - (minX + maxX) / 2 * k, dy = y + h / 2 - (minY + maxY) / 2 * k;
  pts = pts.map(([px, py]) => [px * k + dx, py * k + dy]);
  const f = (v: number) => v.toFixed(2);
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)},${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)},${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])},${f(p2[1])}`;
  }
  return d + "Z";
}
