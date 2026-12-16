// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Markdown subset Bots write, and the "Fontes:" handling: a port of BotKitUI/Markdown.swift.

export type Block =
  | { kind: "paragraph"; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "bullets"; items: string[] }
  | { kind: "numbered"; start: number; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "code"; language: string | null; code: string }
  | { kind: "table"; header: string[]; rows: string[][] };

const cache = new Map<string, Block[]>();

const cells = (line: string) => {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|")) t = t.slice(0, -1);
  return t.split("|").map((c) => c.trim());
};
const isDivider = (line: string) => { const t = line.trim(); return t.startsWith("|") && t.includes("-") && [...t].every((c) => "|-: ".includes(c)); };
const heading = (s: string): Block | null => {
  const m = /^(#{1,3}) (.*)$/.exec(s);
  return m ? { kind: "heading", level: m[1].length, text: m[2] } : null;
};
const bullet = (s: string) => { for (const mk of ["- ", "* ", "• "]) if (s.startsWith(mk)) return s.slice(mk.length); return null; };
const numbered = (s: string): [number, string] | null => { const m = /^(\d{1,3})[.)] (.*)$/.exec(s); return m ? [Number(m[1]), m[2]] : null; };

export function parse(text: string): Block[] {
  const hit = cache.get(text);
  if (hit) return hit;
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const flush = () => { if (paragraph.length) { blocks.push({ kind: "paragraph", text: paragraph.join("\n") }); paragraph = []; } };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i++];
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      flush();
      const lang = trimmed.slice(3).trim();
      const code: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith("```")) code.push(lines[i++]);
      if (i < lines.length) i++; // closing fence (absent while streaming)
      blocks.push({ kind: "code", language: lang || null, code: code.join("\n") });
    } else if (trimmed.startsWith("|") && i < lines.length && isDivider(lines[i])) {
      flush();
      i++;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(cells(lines[i++]));
      blocks.push({ kind: "table", header: cells(trimmed), rows });
    } else if (!trimmed) {
      flush();
    } else if (heading(trimmed)) {
      flush(); blocks.push(heading(trimmed)!);
    } else if (bullet(trimmed) != null) {
      flush();
      const items = [bullet(trimmed)!];
      while (i < lines.length && bullet(lines[i].trim()) != null) items.push(bullet(lines[i++].trim())!);
      blocks.push({ kind: "bullets", items });
    } else if (numbered(trimmed)) {
      flush();
      const [n, first] = numbered(trimmed)!;
      const items = [first];
      while (i < lines.length && numbered(lines[i].trim())) items.push(numbered(lines[i++].trim())![1]);
      blocks.push({ kind: "numbered", start: n, items });
    } else if (trimmed.startsWith(">")) {
      flush();
      const quoted = [trimmed.slice(1).trim()];
      while (i < lines.length && lines[i].trim().startsWith(">")) quoted.push(lines[i++].trim().slice(1).trim());
      blocks.push({ kind: "quote", text: quoted.join("\n") });
    } else {
      paragraph.push(line);
    }
  }
  flush();
  if (cache.size > 800) cache.clear();
  cache.set(text, blocks);
  return blocks;
}

// ── inline ─────────────────────────────────────────────────────────────────

export type Inline =
  | { t: "text"; s: string; b?: boolean; i?: boolean; code?: boolean; strike?: boolean }
  | { t: "link"; s: string; href: string; first: boolean }
  | { t: "mention"; s: string; id: string; b?: boolean; i?: boolean };

/** Someone a message can mention with "@Name" (Markdown.swift MentionTarget): a Bot, by id. */
export type MentionTarget = { id: string; name: string };

/**
 * The text folded for matching: any case, but accents count (Mac 1.2: the same rule that decides who's woken,
 * so a "@Joao" marked for João woke nobody). One character per character of `s`.
 */
const lowerChar = (c: string) => { const f = c.toLowerCase(); return f.length === c.length ? f : c; };
const fold = (s: string) => Array.from(s, (c) => (c.length === 1 ? lowerChar(c) : c)).join("");

/**
 * "@Name" of every target in `text`, like WhatsApp's mentions (Mentions.ranges): longer names first,
 * so "@Ana Luz" beats "@Ana", "@Anabel" isn't "@Ana", and neither is "joao@ana.com". Plain text in, pieces out.
 */
export function splitMentions(text: string, targets: readonly MentionTarget[]): Array<{ s: string; id?: string }> {
  if (!targets.length || !text.includes("@")) return [{ s: text }];
  const plain = fold(text);
  const taken: Array<[number, number, string]> = [];
  for (const t of [...targets].sort((a, b) => b.name.length - a.name.length)) {
    if (!t.name) continue;
    const needle = "@" + fold(t.name);
    for (let from = 0, at = plain.indexOf(needle); at >= 0; from = at + 1, at = plain.indexOf(needle, from)) {
      const end = at + needle.length;
      // "joao@ana.com" is an address, not "@Ana": the @ starts a word.
      if (at > 0 && /[\p{L}\p{N}_.@-]/u.test(text[at - 1])) continue;
      if (end < text.length && /[\p{L}\p{N}_]/u.test(text[end])) continue;
      if (taken.some(([a, b]) => at < b && end > a)) continue;
      taken.push([at, end, t.id]);
    }
  }
  if (!taken.length) return [{ s: text }];
  taken.sort((a, b) => a[0] - b[0]);
  const out: Array<{ s: string; id?: string }> = [];
  let last = 0;
  for (const [a, b, id] of taken) {
    if (a > last) out.push({ s: text.slice(last, a) });
    out.push({ s: text.slice(a, b), id });
    last = b;
  }
  if (last < text.length) out.push({ s: text.slice(last) });
  return out;
}

/** Inline Markdown (bold, italic, `code`, ~~strike~~, links), whitespace preserved; "@Name" of a target is a mention. */
export function inline(src: string, mentions: readonly MentionTarget[] = []): Inline[] {
  const runs = inlineRuns(src);
  if (!mentions.length) return runs;
  return runs.flatMap((r): Inline[] => r.t !== "text" || r.code ? [r]
    : splitMentions(r.s, mentions).map((p) => (p.id ? { t: "mention", s: p.s, id: p.id, b: r.b, i: r.i } : { ...r, s: p.s })));
}

function inlineRuns(src: string): Inline[] {
  const out: Inline[] = [];
  const re = /\[([^\]]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+)\)|(https?:\/\/[^\s)\]>]+[^\s)\]>.,;:!?])|`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|(?<![\w*])\*([^*\n]+)\*(?!\w)|(?<![\w_])_([^_\n]+)_(?![\w_])/g;
  let last = 0, lastHref = "";
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m.index > last) out.push({ t: "text", s: src.slice(last, m.index) });
    if (m[1] != null) { out.push({ t: "link", s: m[1], href: m[2], first: m[2] !== lastHref }); lastHref = m[2]; last = re.lastIndex; continue; }
    if (m[3] != null) out.push({ t: "link", s: m[3], href: m[3], first: m[3] !== lastHref }), lastHref = m[3];
    else if (m[4] != null) out.push({ t: "text", s: m[4], code: true });
    else if (m[5] != null || m[6] != null) out.push({ t: "text", s: (m[5] ?? m[6])!, b: true });
    else if (m[7] != null) out.push({ t: "text", s: m[7], strike: true });
    else if (m[8] != null || m[9] != null) out.push({ t: "text", s: (m[8] ?? m[9])!, i: true });
    last = re.lastIndex;
  }
  if (last < src.length) out.push({ t: "text", s: src.slice(last) });
  return out;
}

// ── sources ────────────────────────────────────────────────────────────────

type Link = { title: string; url: string };

export function sourceLinks(text: string): Link[] {
  const out: Link[] = [], seen = new Set<string>();
  for (const m of text.matchAll(/\[([^\]]{1,200})\]\((https?:\/\/[^)\s]+)\)/g)) if (!seen.has(m[2])) { seen.add(m[2]); out.push({ title: m[1], url: m[2] }); }
  for (const m of text.matchAll(/(?<![(\[])https?:\/\/[^\s)\]>]+/g)) {
    const url = m[0].replace(/[.,;:]+$/, "");
    if (!seen.has(url)) { seen.add(url); try { out.push({ title: new URL(url).host, url }); } catch { /* bad url */ } }
  }
  return out;
}

const INLINE_SOURCES = /^\s*(\*\*)?((outras|mais|other)\s+)?(fontes?|sources?|refer[eê]ncias?)(\*\*)?\s*:(\*\*)?\s*\S/i;
const SOURCES_PREFIX = /^\s*(\*\*)?((outras|mais|other)\s+)?(fontes?|sources?|refer[eê]ncias?)(\*\*)?\s*:(\*\*)?\s*/i;
const HEADER = /^\s*(#{1,3}\s*)?(\*\*)?\s*((outras|mais|other)\s+)?(fontes?|sources?|refer[eê]ncias?|links?)\s*:?\s*(\*\*)?\s*:?\s*$/i;

/** The reply without a trailing "Fontes:" list made only of links. */
export function withoutSourcesBlock(text: string): string {
  let lines = text.split("\n");
  const lastIdx = (ls: string[]) => { for (let i = ls.length - 1; i >= 0; i--) if (ls[i].trim()) return i; return -1; };
  const last = lastIdx(lines);
  if (last >= 0) {
    lines = lines.filter((line, i) => {
      if (i === last || !INLINE_SOURCES.test(line)) return true;
      const rest = line.replace(/\[[^\]]*\]\([^)]*\)|https?:\/\/\S+|[,;·|.]|^[^:]*:/g, "");
      return !!rest.trim();
    });
  }
  const cleaned = lines.join("\n").trim();
  const li = lastIdx(lines);
  if (li >= 0) {
    const m = SOURCES_PREFIX.exec(lines[li]);
    if (m && lines[li].slice(m[0].length)) { const rest = lines[li].slice(m[0].length); lines[li] = "Fontes:"; lines.splice(li + 1, 0, rest); }
  }
  let start = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (HEADER.test(lines[i])) { start = i; break; }
  if (start < 0) {
    let cut = lines.length;
    while (cut > 0) {
      const line = lines[cut - 1].trim();
      if (!line) { cut--; continue; }
      const stripped = line.replace(/\[[^\]]*\]\([^)]*\)|https?:\/\/\S+|^[-*•]\s*|[,;·|]/g, "").trim();
      if (stripped || !sourceLinks(line).length) break;
      cut--;
    }
    const body = lines.slice(0, cut).join("\n").trim();
    return cut < lines.length && body ? body : cleaned;
  }
  const rest = lines.slice(start + 1).filter((l) => l.trim());
  if (!rest.length || !rest.every((l) => sourceLinks(l).length)) return cleaned;
  return lines.slice(0, start).join("\n").trim();
}

function candidateNames(link: Link): string[] {
  const names: string[] = [];
  const head = link.title.split(/[–—\-|:(]/)[0].trim();
  if (head.length >= 3 && head.length <= 40) names.push(head);
  try {
    const label = new URL(link.url).host.toLowerCase().replace("www.", "").split(".")[0];
    if (label.length >= 3) names.push(label);
    if (label === "magazineluiza") names.push("Magalu", "Magazine Luiza");
    if (label === "mercadolivre") names.push("Mercado Livre");
  } catch { /* bad url */ }
  return names;
}

function plainOccurrence(name: string, text: string): [number, number] | null {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?<![\\p{L}\\p{N}\\[/.])${esc}(?![\\p{L}\\p{N}\\]])`, "giu");
  const links = [...text.matchAll(/\[[^\]]*\]\([^)]*\)/g)].map((m) => [m.index!, m.index! + m[0].length]);
  for (const m of text.matchAll(re)) {
    const a = m.index!, b = a + m[0].length;
    if (links.some(([x, y]) => a < y && b > x)) continue;
    return [a, b];
  }
  return null;
}

/** Moves the links of a trailing "Fontes:" list onto the words that name their site. */
export function inliningSources(text: string): { body: string; leftover: Link[] } {
  const body = withoutSourcesBlock(text);
  if (body === text) return { body: text, leftover: [] };
  let out = body;
  const leftover: Link[] = [];
  const already = new Set(sourceLinks(body).map((l) => l.url));
  for (const link of sourceLinks(text)) {
    if (already.has(link.url)) continue;
    let placed = false;
    for (const name of candidateNames(link)) {
      const r = plainOccurrence(name, out);
      if (r) { out = `${out.slice(0, r[0])}[${out.slice(r[0], r[1])}](${link.url})${out.slice(r[1])}`; placed = true; break; }
    }
    if (!placed) leftover.push(link);
  }
  return { body: out, leftover };
}

// Numbers in a table (as TableNumbers in Markdown.swift; Grok Bot 0.75.2, Alex 26/10): which columns are numbers,
// the padding that lines their decimals up (figure spaces, as wide as a digit), and a closing "Total" row.
const NUMBER = /^[+\-−]?\s?(R\$|US\$|\$|€|£)?\s?[+\-−]?\d[\d.,\s]*(%|x|k|mil|mi|bi|tri|GB|MB|KB|TB|h|min|s|ms|kg|g|km|m)?\*{0,2}$/i;
export const isNumberCell = (cell: string) => { const t = cell.replace(/\*\*/g, "").trim(); return !!t && NUMBER.test(t); };
export function numberColumns(header: string[], rows: string[][]): Set<number> {
  return new Set(header.map((_, c) => c).filter((c) => {
    const cells = rows.map((r) => (r[c] ?? "").trim()).filter((x) => x && x !== "—" && x !== "-");
    return cells.length >= 2 && cells.every(isNumberCell);
  }));
}
export function fractionDigits(cell: string): number {
  const d = cell.replace(/[^\d.,]/g, "");
  const comma = d.lastIndexOf(",");
  if (comma >= 0) { const f = d.slice(comma + 1); return f.includes(".") ? 0 : f.length; }
  const dot = d.lastIndexOf(".");
  if (dot >= 0 && d.indexOf(".") === dot) { const n = d.length - dot - 1; return n === 3 ? 0 : n; }
  return 0;
}
export function paddedNumber(cell: string, fraction: number): string {
  const missing = fraction - fractionDigits(cell);
  const last = cell.search(/\d(?!.*\d)/);
  if (missing <= 0 || !isNumberCell(cell) || last < 0) return cell;
  const pad = (fractionDigits(cell) === 0 ? "\u2008" : "") + "\u2007".repeat(missing);
  return cell.slice(0, last + 1) + pad + cell.slice(last + 1);
}
export const isTotalRow = (cell: string) => ["total", "soma", "totais", "total geral", "subtotal"].includes(cell.replace(/\*/g, "").trim().toLowerCase());
