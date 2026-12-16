// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Charts in a living page (BotKitUI PageCharts.swift; Alex, 22/10: "dashboards com gráficos de verdade"), with no
// script from the Bot: it writes the data, `<figure data-chart='{"type":"bar","labels":[…],"series":[{"name":…,"values":[…]}]}'>`,
// and the app draws it as SVG before the page shows (screen, card and PDF alike). On save the figure goes back to
// its data (the page's script empties it), so the Bot reads and rewrites numbers, not drawings.
// Types: bar (columns, one group per label), hbar (horizontal, for rankings), line, donut (one series). Pure.

type Series = { name?: string; values: number[] };
type Spec = { type?: string; title?: string; labels?: string[]; series?: Series[]; unit?: string };

/** The colors, in order: the page's accent and success, then fixed ones that read on light and dark. */
const COLORS = ["var(--accent)", "var(--success)", "#F59E0B", "#A78BFA", "#F472B6", "#38BDF8"];
const color = (i: number) => COLORS[i % COLORS.length];

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const decodeEntities = (s: string) =>
  s.replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** A spec only when it's the shape the Mac decodes (anything else: the figure stays as it was). */
function parse(raw: string): Spec | null {
  let v: unknown;
  try { v = JSON.parse(decodeEntities(raw)); } catch { return null; }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const str = (x: unknown) => x === undefined || x === null ? undefined : typeof x === "string" ? x : null;
  const type = str(o.type), title = str(o.title), unit = str(o.unit);
  if (type === null || title === null || unit === null) return null;
  let labels: string[] | undefined;
  if (o.labels != null) { if (!Array.isArray(o.labels) || !o.labels.every((l) => typeof l === "string")) return null; labels = o.labels as string[]; }
  let series: Series[] | undefined;
  if (o.series != null) {
    if (!Array.isArray(o.series)) return null;
    series = [];
    for (const s of o.series) {
      if (!s || typeof s !== "object") return null;
      const so = s as Record<string, unknown>;
      if (!Array.isArray(so.values) || !so.values.every((n) => typeof n === "number")) return null;
      const name = str(so.name);
      if (name === null) return null;
      series.push({ name, values: so.values as number[] });
    }
  }
  return { type, title, labels, series, unit };
}

/** Every chart figure in `html` with its drawing; anything that isn't valid data is left as it was. `locked`: in Editar the drawing can't be typed into. */
export function renderCharts(html: string, locked = false): string {
  const re = /<figure\b([^>]*?)(\sdata-chart\s*=\s*(?:'([^']*)'|"([^"]*)"))([^>]*)>[\s\S]*?<\/figure>/gi;
  return html.replace(re, (whole, before: string, attr: string, single: string | undefined, double: string | undefined, after: string) => {
    const spec = parse(single ?? double ?? "");
    const svg = spec && draw(spec);
    if (!svg) return whole;
    const caption = spec!.title != null ? `<figcaption>${esc(spec!.title)}</figcaption>` : "";
    return `<figure${before}${attr}${after} class="chart"${locked ? ` contenteditable="false"` : ""}>${caption}${svg}</figure>`;
  });
}

/** The chart's look on the page (in the page document's css). */
export const CHARTS_CSS = `
  figure.chart { margin: 4px 0 18px; padding: 12px 14px 8px; border: 1px solid var(--border); border-radius: 10px; }
  figure.chart figcaption { font-size: 13px; font-weight: 600; margin: 0 0 6px; }
  figure.chart svg { display: block; width: 100%; height: auto; overflow: visible; }
  figure.chart text { font: 500 13px Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; fill: var(--muted); }
  @media (max-width: 520px) { figure.chart text { font-size: 19px; } figure.chart .legend text { font-size: 19px; } }
  figure.chart .legend text { fill: var(--text); }
  figure[data-chart]:not(.chart):empty::before { content: "Gráfico"; color: var(--muted); font-size: 12px; }
  `;

/** A row of bars (`<ul class="bars"><li data-value="5.4"><span>EMEA</span><b>$5,4M · 52</b></li>…`): each row's length as --v, from its data-value over the list's highest. */
export function renderBars(html: string): string {
  const list = /<ul\b[^>]*\bclass\s*=\s*["'][^"']*\bbars\b[^"']*["'][^>]*>[\s\S]*?<\/ul>/gi;
  const item = /<li\b([^>]*?)\sdata-value\s*=\s*["']\s*(-?[\d.,]+)\s*["']([^>]*)>/gi;
  const value = (raw: string) => { const n = Number(raw.replace(/,/g, ".")); return Number.isFinite(n) ? n : 0; };
  return html.replace(list, (block) => {
    const rows = [...block.matchAll(item)];
    const top = rows.length ? Math.max(...rows.map((r) => value(r[2]))) : 0;
    return block.replace(item, (_m, a: string, raw: string, b: string) => {
      const v = top > 0 ? Math.max(0, Math.min(1, value(raw) / top)) : 0;
      return `<li${a} data-value="${raw}"${b} style="--v:${v.toFixed(3)}">`;
    });
  });
}

// ── drawing ────────────────────────────────────────────────────────────────

const WIDTH = 640, HEIGHT = 240, LEFT = 44, RIGHT = 8, TOP = 14, BOTTOM = 34;
/** The legend's own strip below the chart (it used to touch the axis' labels). */
const LEGEND_ROOM = 30;

function draw(s: Spec): string | null {
  const series = (s.series ?? []).filter((x) => x.values.length > 0);
  if (!series.length || !series.every((x) => x.values.every(Number.isFinite))) return null;
  const labels = s.labels ?? series[0].values.map((_, i) => String(i + 1));
  const unit = s.unit ?? "";
  switch ((s.type ?? "bar").toLowerCase()) {
    case "line": return line(series, labels, unit, s.title);
    case "donut": case "pie": return donut(series[0], labels, unit, s.title);
    case "hbar": return hbar(series, labels, unit, s.title);
    default: return bars(series, labels, unit, s.title);
  }
}

/** A round step for the axis (1, 2, 2.5, 5 × 10ⁿ) giving at most 5 lines above zero. */
export function niceStep(v: number): number {
  if (!(v > 0)) return 1;
  const raw = v / 5, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
/** The axis' top: the highest value rounded up to a step (4 → 4, 37 → 40), so the lines read as numbers. */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const step = niceStep(v);
  return Math.ceil(v / step) * step;
}
/** "1,5%", "R$ 30", "12 kg": the unit before short symbols, after words. */
export function chartNumber(v: number, unit: string): string {
  const s = Math.round(v) === v ? String(Math.trunc(v)) : v.toFixed(1).replace(".", ",");
  if (!unit) return s;
  if (unit === "%") return s + "%";
  const first = [...unit][0] ?? "";
  const isLetter = /\p{L}/u.test(first);
  return unit.endsWith(" ") || ([...unit].length <= 3 && !isLetter) ? unit + s : s + " " + unit;
}

const open = (title: string | undefined, legend = false) =>
  `<svg viewBox="0 0 ${WIDTH} ${HEIGHT + (legend ? LEGEND_ROOM : 0)}" role="img" aria-label="${esc(title ?? "Gráfico")}" xmlns="http://www.w3.org/2000/svg">`;

function grid(max: number, unit: string): string {
  const h = HEIGHT - TOP - BOTTOM, step = niceStep(max), lines = Math.round(max / step);
  let out = "";
  for (let i = 0; i <= lines; i++) {
    const v = step * i, y = TOP + h - (h * v) / max;
    out += `<line x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${y}" y2="${y}" style="stroke:var(--border);stroke-width:1"/>`
      + `<text x="${LEFT - 6}" y="${y + 4}" text-anchor="end">${esc(chartNumber(v, unit))}</text>`;
  }
  return out;
}
function legend(series: Series[]): string {
  if (series.length <= 1) return "";
  let x = LEFT, out = `<g class="legend">`;
  series.forEach((s, i) => {
    out += `<rect x="${x}" y="${HEIGHT + LEGEND_ROOM - 18}" width="10" height="10" rx="2" style="fill:${color(i)}"/><text x="${x + 15}" y="${HEIGHT + LEGEND_ROOM - 8}">${esc(s.name ?? `Série ${i + 1}`)}</text>`;
    x += 30 + [...(s.name ?? "Série 0")].length * 11; // room for the phone's larger letters
  });
  return out + "</g>";
}
function xLabels(labels: string[], centers: number[], y: number): string {
  const step = Math.max(1, Math.ceil(labels.length / 12)); // at most 12 labels under the axis
  return labels.map((l, i) => (i % step === 0 && i < centers.length ? `<text x="${centers[i]}" y="${y}" text-anchor="middle">${esc([...l].slice(0, 14).join(""))}</text>` : "")).join("");
}
const tip = (label: string | undefined, v: number, unit: string) => `<title>${esc(label ?? "")}: ${esc(chartNumber(v, unit))}</title>`;

function bars(series: Series[], labels: string[], unit: string, title?: string): string {
  const n = Math.max(labels.length, ...series.map((s) => s.values.length));
  const top = niceMax(Math.max(...series.flatMap((s) => s.values))), h = HEIGHT - TOP - BOTTOM;
  const slot = (WIDTH - LEFT - RIGHT) / n, group = slot * 0.72, bar = group / series.length;
  let out = open(title, series.length > 1) + grid(top, unit);
  const centers: number[] = [];
  for (let i = 0; i < n; i++) {
    const x0 = LEFT + slot * i + (slot - group) / 2;
    centers.push(x0 + group / 2);
    series.forEach((s, k) => {
      if (i >= s.values.length) return;
      const v = Math.max(0, s.values[i]), bh = (h * v) / top;
      out += `<rect x="${x0 + bar * k + 1}" y="${TOP + h - bh}" width="${Math.max(1, bar - 2)}" height="${bh}" rx="3" style="fill:${color(k)}">${tip(labels[i], s.values[i], unit)}</rect>`;
      if (n * series.length <= 12) out += `<text x="${x0 + bar * k + bar / 2}" y="${TOP + h - bh - 4}" text-anchor="middle">${esc(chartNumber(s.values[i], unit))}</text>`;
    });
  }
  return out + xLabels(labels, centers, TOP + h + 16) + legend(series) + "</svg>";
}

function hbar(series: Series[], labels: string[], unit: string, title?: string): string {
  const values = series[0].values, n = values.length;
  const top = niceMax(Math.max(...values)), labelW = 140, row = Math.min(28, (HEIGHT - 8) / n);
  let out = `<svg viewBox="0 0 ${WIDTH} ${Math.trunc(row * n + 8)}" role="img" aria-label="${esc(title ?? "Gráfico")}" xmlns="http://www.w3.org/2000/svg">`;
  values.forEach((v, i) => {
    const y = 4 + row * i, w = ((WIDTH - labelW - 70) * Math.max(0, v)) / top;
    out += `<text x="${labelW - 8}" y="${y + row * 0.62}" text-anchor="end">${esc([...(labels[i] ?? "")].slice(0, 22).join(""))}</text>`;
    out += `<rect x="${labelW}" y="${y + row * 0.18}" width="${Math.max(1, w)}" height="${row * 0.64}" rx="3" style="fill:${color(0)}"/>`;
    out += `<text x="${labelW + w + 6}" y="${y + row * 0.62}">${esc(chartNumber(v, unit))}</text>`;
  });
  return out + "</svg>";
}

function line(series: Series[], labels: string[], unit: string, title?: string): string {
  const n = Math.max(labels.length, ...series.map((s) => s.values.length));
  const top = niceMax(Math.max(...series.flatMap((s) => s.values))), h = HEIGHT - TOP - BOTTOM;
  const step = n > 1 ? (WIDTH - LEFT - RIGHT - 20) / (n - 1) : 0;
  const xs = Array.from({ length: n }, (_, i) => LEFT + 10 + step * i);
  let out = open(title, series.length > 1) + grid(top, unit);
  series.forEach((s, k) => {
    const pts = s.values.slice(0, n).map((v, i) => [xs[i], TOP + h - (h * Math.max(0, v)) / top] as const);
    const c = color(k);
    out += `<polyline points="${pts.map((p) => `${p[0]},${p[1]}`).join(" ")}" style="fill:none;stroke:${c};stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round"/>`;
    pts.forEach((p, i) => { out += `<circle cx="${p[0]}" cy="${p[1]}" r="3.5" style="fill:${c}">${tip(labels[i], s.values[i], unit)}</circle>`; });
  });
  return out + xLabels(labels, xs, TOP + h + 16) + legend(series) + "</svg>";
}

function donut(s: Series, labels: string[], unit: string, title?: string): string {
  const values = s.values.map((v) => Math.max(0, v)), total = values.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return open(title) + "</svg>";
  const cx = 120, cy = HEIGHT / 2, r = 92, r2 = 58;
  let out = open(title), angle = -Math.PI / 2;
  const p = (rad: number, a: number) => [cx + rad * Math.cos(a), cy + rad * Math.sin(a)];
  values.forEach((v, i) => {
    if (!(v > 0)) return;
    const sweep = (2 * Math.PI * v) / total, end = angle + Math.min(sweep, 2 * Math.PI - 0.0001);
    const large = sweep > Math.PI ? 1 : 0;
    const [x1, y1] = p(r, angle), [x2, y2] = p(r, end), [x3, y3] = p(r2, end), [x4, y4] = p(r2, angle);
    out += `<path d="M${x1},${y1} A${r},${r} 0 ${large} 1 ${x2},${y2} L${x3},${y3} A${r2},${r2} 0 ${large} 0 ${x4},${y4} Z" style="fill:${color(i)}">${tip(labels[i], v, unit)}</path>`;
    angle = end;
  });
  out += `<text x="${cx}" y="${cy + 5}" text-anchor="middle" style="font-size:26px;font-weight:650;fill:var(--text)">${esc(chartNumber(total, unit))}</text><g class="legend">`;
  for (let i = 0; i < values.length; i++) {
    const y = 30 + i * 24;
    if (y >= HEIGHT - 8) break;
    const pct = Math.round((values[i] / total) * 100);
    out += `<rect x="250" y="${y - 9}" width="10" height="10" rx="2" style="fill:${color(i)}"/><text x="266" y="${y}">${esc([...(labels[i] ?? "")].slice(0, 30).join(""))} · ${esc(chartNumber(values[i], unit))} (${pct}%)</text>`;
  }
  return out + "</g></svg>";
}
