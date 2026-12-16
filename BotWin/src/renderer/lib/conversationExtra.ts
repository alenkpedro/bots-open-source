// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The conversation's pure rules from Mac 1.2 that the data layer didn't need (BotKitUI ListTyping.swift,
// SecretLooks.swift, ChatScroll.swift, Chat.swift QuestionCard/ApprovalCard/StepsLine/SendStateRow,
// PlanCard.swift, GmailPlanCard.swift, RepliesCard.swift, ConversationView.swift). No React and no store,
// so they're tested in test/port-12-conversation.test.ts.

// ── the chat's scroll (ChatScroll.swift) ────────────────────────────────────

/**
 * Drawn while a chat opens; the rest comes a page at a time as you scroll up near the top. 120 at once
 * measured every bubble on each switch (Alex, 22/10).
 */
export const FIRST_PAGE = 24;
export const PAGE = 40;
/** Within this distance of the top, the next page of older messages comes in. */
export const NEAR_TOP = 400;
/** Within this distance of the end counts as "at the end". */
export const NEAR_END = 80;

/** How many to draw after a jump to `index` (a quote's tap, Ctrl+F, a pin): that one and a few above it. */
export const shownFor = (shown: number, total: number, index: number) => Math.max(shown, total - index + 5);

// ── lists while you type (ListTyping.swift) ─────────────────────────────────

/** What to replace (offsets in the text) and with what; the caret goes after it. */
export type ListEdit = { start: number; end: number; text: string };

const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;

/** A space typed at `at`: "- " or "* " opening the line turns into a bullet. */
export function listSpace(text: string, at: number): ListEdit | null {
  const start = lineStart(text, at);
  const before = text.slice(start, at);
  return before === "-" || before === "*" ? { start, end: at, text: "• " } : null;
}

/** A new line typed at `at`: the next item ("• ", "2. "), or the list's end on an empty item; null outside a list. */
export function listNewline(text: string, at: number): ListEdit | null {
  const start = lineStart(text, at);
  const line = text.slice(start, at);
  let marker: string, next: string;
  const numbered = /^(\d+)\. /.exec(line);
  if (line.startsWith("• ")) { marker = "• "; next = "• "; }
  else if (numbered && Number(numbered[1]) < 1000) { const n = Number(numbered[1]); marker = `${n}. `; next = `${n + 1}. `; }
  else return null;
  if (line === marker) return { start, end: at, text: "" };
  return { start: at, end: at, text: "\n" + next };
}

/** The text with the edit applied, and where the caret goes. */
export function applyListEdit(text: string, e: ListEdit): { text: string; caret: number } {
  return { text: text.slice(0, e.start) + e.text + text.slice(e.end), caret: e.start + e.text.length };
}

// ── a key pasted in the chat (SecretLooks.swift) ────────────────────────────

const KNOWN_KEY = /(?<![A-Za-z0-9])(sk-[A-Za-z0-9_-]{20,}|sk_[A-Za-z0-9]{20,}|(ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16}|ntn_[A-Za-z0-9]{20,}|secret_[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
/** A long word of letters, digits, _ and -: tokens, not words or links. */
const LONG_WORD = /(?<![\w/.@:-])[A-Za-z0-9_-]{32,}(?![\w/.@])/g;

/** The draft has what looks like an API key or token (sk-…, ghp_…, a long mixed run): the composer says so before it goes. */
export function looksLikeKey(text: string): boolean {
  if (KNOWN_KEY.test(text)) return true;
  for (const m of text.matchAll(LONG_WORD)) {
    const w = m[0];
    if (/\d/.test(w) && /[A-Z]/.test(w) && /[a-z]/.test(w)) return true;
  }
  return false;
}
export const KEY_WARNING = "Isso parece uma chave. Chaves no chat ficam na conversa; guarde em Ajustes › Chaves ou peça ao Bot o campo seguro.";

// ── cards ───────────────────────────────────────────────────────────────────

/** A question's option letter: A, B… Z, then AA, AB… (past 26 it used to become "["). */
export function optionLetter(i: number): string {
  return i < 26 ? String.fromCharCode(65 + i) : optionLetter(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26));
}
/** Several options picked: sent joined, in the options' order. */
export const pickedAnswer = (options: string[], picked: Iterable<number>) => [...picked].sort((a, b) => a - b).map((i) => options[i]).join("; ");
export const pickedCount = (n: number) => (n === 0 ? "Nenhuma escolhida" : n === 1 ? "1 escolhida" : `${n} escolhidas`);

/** A command longer than the card shows (8 lines, or 480 letters): the card offers the whole. */
export const commandLines = (detail: string) => detail.split("\n").length;
export const commandIsLong = (detail: string) => commandLines(detail) > 8 || detail.length > 480;

/** "14:32", the time a card was decided or a message sent. */
export const hourMinute = (iso: string | number | Date) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
/** "Você recusou · 09:13" (or "Você pediu para mudar", when Mudar was the answer). */
export const refusedFoot = (decidedAt: string | null | undefined, changeAsked = false) =>
  (changeAsked ? "Você pediu para mudar" : "Você recusou") + (decidedAt ? ` · ${hourMinute(decidedAt)}` : "");

/** "12 s", "3 min", "3 min 20 s" (StepsLine). */
export const stepsTime = (s: number) => (s < 60 ? `${s} s` : s % 60 === 0 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 60)} min ${s % 60} s`);
/** A step's own time: "0,4 s" under a second, else like stepsTime. */
export const stepTime = (ms: number) => (ms < 1000 ? `${(ms / 1000).toFixed(1).replace(".", ",")} s` : stepsTime(Math.round(ms / 1000)));
/** "Kirk fez 4 passos", or "4 passos" when who did it isn't known. */
export function stepsTitle(count: number, who?: string | null): string {
  const n = `${count} ${count === 1 ? "passo" : "passos"}`;
  return who ? `${who} fez ${n}` : n;
}

/** "agora", "3 min", "1 h 05" (PlanCard). */
export function planMinutes(fromISO: string, to: number | string = Date.now()): string {
  const m = Math.max(0, Math.floor(((typeof to === "string" ? Date.parse(to) : to) - Date.parse(fromISO)) / 60_000));
  if (m < 1) return "agora";
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}

/** A Gmail plan's work in progress or its result, in one line (GmailPlanCard). */
export function gmailLine(status: string, done: number, total: number, capped: boolean): string {
  const count = `${total}${capped ? "+" : ""}`;
  switch (status) {
    case "test_requested": case "testing": return `Testando em ${Math.min(50, total)}…`;
    case "apply_requested": case "applying": return `Aplicando… ${done} de ${count}`;
    case "undo_requested": case "undoing": return `Desfazendo… ${done}`;
    case "tested": return `Feito em ${done}. Confira no Gmail antes de seguir.`;
    case "applied": return `Feito em ${done} e-mails. Dá para desfazer por 30 dias.`;
    case "undone": return `Desfeito: ${done} e-mails voltaram como estavam.`;
    default: return "";
  }
}
export const gmailWorking = (status: string) => ["test_requested", "testing", "apply_requested", "applying", "undo_requested", "undoing"].includes(status);

/** "1 para aprovar", "3 para aprovar", "Tudo respondido" (RepliesCard). */
export const repliesLeft = (n: number) => (n === 0 ? "Tudo respondido" : n === 1 ? "1 para aprovar" : `${n} para aprovar`);

/** "Enviando 2 arquivos…" over the field while what you sent goes up (SendStateRow). */
export const sendingText = (n: number) => (n === 0 ? "Enviando…" : n === 1 ? "Enviando 1 arquivo…" : `Enviando ${n} arquivos…`);

/** Pinned messages under the header: "Fixada", or "Fixada 2 de 3" when they take turns. */
export const pinLabel = (index: number, count: number) => (count > 1 ? `Fixada ${(index % count) + 1} de ${count}` : "Fixada");

/** What a widget's button sent lands in the composer added to what you were writing, never in its place. */
export function composerFillMerge(draft: string, text: string): string {
  const had = draft.trim();
  return !had || text.startsWith(had) ? text : `${had}\n\n${text}`;
}
/** "Editar" on what didn't go: its text back in the field, before what you've typed since. */
export const failedBack = (draft: string, failed: string) => (draft.trim() ? `${failed}\n\n${draft}` : failed);

/** Sent from another app's share sheet (the iPhone's): "Enviado pela folha de compartilhar" under it. */
export const viaShareSheet = (m: { author_kind: string; payload?: Record<string, unknown> | null }) => m.author_kind === "user" && m.payload?.via === "share_sheet";

/** Who reacted, for the label over the reactions pill: "👍 Você, Kirk  ·  🎉 Nara". */
export const reactionsWho = (groups: Array<{ emoji: string; names: string[] }>) => groups.map((g) => `${g.emoji} ${g.names.join(", ")}`).join("  ·  ");

/** A file the window shows itself (FileViewer): pictures, videos, PDFs and plain text. Others open in their app. */
export function viewerKind(name: string, mime: string): "image" | "video" | "pdf" | "text" | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (mime.startsWith("image/") && !mime.includes("svg")) return "image";
  if (mime.startsWith("video/") || ["mp4", "mov", "m4v", "webm"].includes(ext)) return "video";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  if (mime.startsWith("text/") || ["txt", "md", "markdown", "csv", "json", "log"].includes(ext)) return "text";
  return null;
}

/** The arrows in the viewer: the next or previous index, or null past either end. */
export const viewerStep = (index: number, count: number, by: -1 | 1) => (index + by >= 0 && index + by < count ? index + by : null);

/** "45 s", "3 min", "1 h 5 min": how long a Bot has been at it (WorkSheet). */
export function workElapsed(fromISO: string, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - Date.parse(fromISO)) / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}
/** "40 s", "2 min 5 s": how long a finished turn took (WorkSheet). */
export const workDuration = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);

/** "2 atualizações de cérebro" stacked card: "Claude Code e Grok CLI", "A, B e C" (EngineUpdateViews). */
export function namesSaid(names: string[]): string {
  if (names.length < 2) return names[0] ?? "";
  return names.length === 2 ? `${names[0]} e ${names[1]}` : `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;
}
/** An engine's update estimate while it prints no percentage: up to 90% as it works, never a made-up number. */
export const engineFill = (real: number | null | undefined, sinceMs: number, now = Date.now()) =>
  (real ?? Math.floor(90 * (1 - Math.exp(-(now - sinceMs) / 1000 / 25)))) / 100;
