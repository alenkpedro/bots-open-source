// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Small text helpers shared by the sidebar, previews, exports and notifications (AppModel statics).

/** Markdown down to one plain line: links → their text, no headers/bullets/quotes/bold/code. */
export function plainText(s: string): string {
  return s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*•]|\d{1,3}[.)])\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/\*\*|__|`+|~~/g, "")
    .replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

export const firstLine = (s: string) => s.split("\n").find((l) => l.trim())?.trim() ?? "";
export const plainPreview = (s: string) => plainText(firstLine(s) || s);
export const withoutLinks = (s: string) => s.replace(/https?:\/\/\S+/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
/** One line, trimmed and collapsed (names). */
export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** A file name that works everywhere (Windows forbids / \ : ? % * | " < > and control chars). */
export function safeName(s: string, fallback = "Conversa") {
  const n = s.replace(/[\/\\:?%*|"<>\n\r\t]/g, "-").trim().slice(0, 80);
  return n || fallback;
}

const rtf = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });
/** "há 3 minutos", "ontem"… like RelativeDateTimeFormatter (pt-BR). */
export function relative(date: string | number | Date, now = Date.now()): string {
  const d = (typeof date === "object" ? date.getTime() : typeof date === "string" ? Date.parse(date) : date) - now;
  const abs = Math.abs(d) / 1000;
  if (abs < 45) return "agora";
  if (abs < 3600) return rtf.format(Math.round(d / 60000), "minute");
  if (abs < 86400) return rtf.format(Math.round(d / 3600000), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(d / 86400000), "day");
  if (abs < 86400 * 365) return rtf.format(Math.round(d / (86400000 * 30)), "month");
  return rtf.format(Math.round(d / (86400000 * 365)), "year");
}

/** "Hoje", "Ontem" or "15 de outubro". */
export function dayLabel(date: string | Date, now = new Date()): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86400000);
  if (diff === 0) return "Hoje";
  if (diff === 1) return "Ontem";
  return d.toLocaleDateString("pt-BR", { day: "numeric", month: "long" });
}

export function bytes(n: number): string {
  if (n < 1000) return `${n} bytes`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1000, i = 0;
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  return `${v.toLocaleString("pt-BR", { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`;
}

/** Elapsed time in the thinking indicator: " · 3 min", " · 1 h 5 min" (after a minute). */
export function elapsed(ms: number): string {
  const min = Math.floor(ms / 60000);
  if (min < 1) return "";
  const h = Math.floor(min / 60);
  return h ? ` · ${h} h ${min % 60} min` : ` · ${min} min`;
}

export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** For a shell script: in single quotes, with each ' inside written as '\'' (TextRules.swift shellQuoted). */
export const shellQuoted = (s: string) => `'${s.replace(/'/g, "'\\''")}'`;

/**
 * What "Enviar feedback" may attach from the agent's log (LogScrubber): anything that looks like a secret is
 * replaced before it leaves this computer. E-mails and the rest of the line stay, so the log still reads.
 */
export const SCRUB_REMOVED = "[removido]";
const SCRUB: Array<[RegExp, string]> = [
  [/("?(?:password|passwd|senha|secret|client_secret|token|access_token|refresh_token|id_token|api[_-]?key|apikey|authorization|cookie|session)"?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}&]+)/gi, `$1${SCRUB_REMOVED}`],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, `Bearer ${SCRUB_REMOVED}`],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, SCRUB_REMOVED], // JWT
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, SCRUB_REMOVED], // OpenAI, Anthropic
  [/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{8,}/g, SCRUB_REMOVED], // Supabase
  [/\b(?:xai|gsk|AIza)[A-Za-z0-9_-]{20,}/g, SCRUB_REMOVED], // xAI, Groq, Google
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, SCRUB_REMOVED], // GitHub
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, SCRUB_REMOVED], // Slack
  [/\bAKIA[0-9A-Z]{16}\b/g, SCRUB_REMOVED], // AWS
  [/(?<![A-Za-z0-9/_.-])[A-Za-z0-9+/_-]{40,}={0,2}(?![A-Za-z0-9/_.-])/g, SCRUB_REMOVED], // long random strings
];
export const scrubLog = (text: string) => SCRUB.reduce((out, [re, to]) => out.replace(re, to), text);
/** The last `limit` characters, scrubbed, starting at a whole line. */
export function logTail(text: string, limit = 120_000): string {
  let t = text.length > limit ? text.slice(-limit) : text;
  if (text.length > limit) { const nl = t.indexOf("\n"); if (nl >= 0) t = t.slice(nl + 1); }
  return scrubLog(t);
}
