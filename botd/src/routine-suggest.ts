// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Routines suggested by use (Alex, 18/10): a Bot notices when you ask it the same thing by hand
// again and again, and offers once to do it on its own. Each request you send a Bot in its own
// chat leaves a short signature here: the task in a few words (Claude's small model names it,
// reusing a name it already knows; a plain word match without it), the weekday and the time in your
// time zone. Three requests for the same task in 14 days, near the same time (±1 h) or always on
// the same weekday, become a question card: Sim / Outro horário / Não.
//
// Left out of the count: routines' own runs, groups and teams, and anything another Bot sent.
// At most one suggestion per Bot per day; each task is offered once, and Não is for good.
// Kept on this computer only (routine-suggestions.json in botd's data), the last 14 days.

import { mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import type { Judge } from "./reviewer.ts";

export const WINDOW_DAYS = 14;
export const MIN_TIMES = 3;
/** "Horários parecidos": within an hour of each other's middle. */
export const NEAR_MINUTES = 60;

export type Ask = {
  /** The message it came from (a run continued for the same message counts once). */
  msg: string; key: string; label: string; text: string; at: string;
  /** In the user's time zone: the date (YYYY-MM-DD), weekday (0 = domingo) and minute of the day. */
  day: string; weekday: number; minutes: number;
};
type BotState = { asks: Ask[]; offered: string[]; declined: string[]; last_offer_day?: string };
type State = { version: 1; bots: Record<string, BotState> };

/** What a repeated task looks like as a schedule. days: "weekdays" (1-5), "daily", or one weekday. */
export type Pattern = { key: string; label: string; count: number; hour: number; minute: number; days: "weekdays" | "daily" | number; by: "time" | "weekday"; asks: Ask[] };

// ───────── naming the task ─────────

const STOP = new Set(("a o as os um uma uns umas de da do das dos dum duma em na no nas nos num numa para pra pro por pelo pela pelos pelas com sem " +
  "e ou que se me mim te ti lhe nos vos eu tu ele ela voce voces meu minha meus minhas seu sua seus suas teu tua isso isto esse essa este esta aquele aquela " +
  "ai aqui la ja agora hoje ontem amanha depois antes logo cedo tarde noite manha dia favor porfavor obrigado obrigada valeu oi ola bom boa " +
  "pode poderia consegue quero queria preciso gostaria faz faca fazer manda mande mandar me ve veja ver da de dar tipo bem mais muito muita so tambem " +
  "the a an of to for in on at by with and or me my you your please can could would will i we it this that today now").split(" "));

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const words = (s: string) => plain(s).replace(/https?:\/\/\S+/g, " ").split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));

/** The same task, however it's worded: its meaningful words, sorted. */
export function intentKey(label: string): string {
  return [...new Set(words(label))].sort().join(" ");
}

/** A request to schedule something already (that's a routine, not a repetition). */
const SCHEDULING = /\b(rotina|todo dia|todos os dias|toda (segunda|terca|quarta|quinta|sexta)|todo (sabado|domingo)|cada \d+|lembr[ae]|me cobr[ae]|daqui a|every (day|morning|week)|remind)\b/;

/** Without the small model: the first meaningful words of the request (null when it says too little to be a task). */
export function fallbackIntent(text: string): string | null {
  const t = plain(text);
  if (SCHEDULING.test(t) || (t.trim().endsWith("?") && t.length < 25)) return null;
  const w = [...new Set(words(text))];
  return w.length >= 2 ? w.slice(0, 8).join(" ") : null;
}

export function intentPrompt(text: string, known: string[]): string {
  return [
    "You read one message a person sent to their assistant (a \"Bot\") and name the task it asks for, so the same request made again on other days can be recognized.",
    known.length ? `Tasks this Bot was already asked for (if the message asks for one of these, even in other words, reply with it EXACTLY):\n${known.map((k) => `- ${k}`).join("\n")}` : "",
    "Reply with ONE line: the task in 2 to 6 words, in the message's language, lowercase, without dates, times or words like today/tomorrow.",
    "Reply NONE if it isn't a task someone could want done regularly: small talk, thanks, an answer to the Bot's question, a follow-up about the Bot's last answer, a one-off about a specific file, or a request to schedule or be reminded.",
    `Message: """${text.slice(0, 1200)}"""`,
  ].filter(Boolean).join("\n");
}

/** The task a request asks for, in a few words, or null (not a task). The small model when there is one; word match otherwise, or when it fails. */
export async function intentOf(judge: Judge | null, text: string, known: string[] = [], timeoutMs = 20_000): Promise<string | null> {
  const t = text.trim();
  if (t.length < 8 || SCHEDULING.test(plain(t))) return null;
  if (!judge) return fallbackIntent(t);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  timer.unref?.();
  try {
    const line = (await judge(intentPrompt(t, known.slice(-30)), ctl.signal)).split("\n").map((l) => l.trim()).find(Boolean) ?? "";
    const label = line.replace(/^[-*\s"“'`]+|["”'`.\s]+$/g, "").slice(0, 60);
    if (!label || /^none\b/i.test(label)) return null;
    return intentKey(label) ? label : null;
  } catch { return fallbackIntent(t); } finally { clearTimeout(timer); }
}

// ───────── time in the user's zone ─────────

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function localParts(at: Date, tz: string): { day: string; weekday: number; minutes: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(at).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, weekday: WEEKDAYS.indexOf(p.weekday), minutes: Number(p.hour) * 60 + Number(p.minute) };
}
const dayNumber = (day: string) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / 86400_000;

// ───────── finding the pattern ─────────

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)]; };
/** To the nearest half hour ("perto das 9h"). */
const roundHalfHour = (m: number) => { const r = Math.round(m / 30) * 30 % (24 * 60); return { hour: Math.floor(r / 60), minute: r % 60 }; };

/**
 * The schedule a task's requests suggest, or null. Requests on 3 different days of the window, near
 * the same time (each within an hour of one of them); or else on the same weekday, 3 weeks running.
 * The window is today and the 14 days before it, so a weekly request (d, d+7, d+14) fits.
 */
export function findPattern(asks: Ask[], today: string): Pattern | null {
  const recent = asks.filter((a) => dayNumber(today) - dayNumber(a.day) <= WINDOW_DAYS);
  if (!recent.length) return null;
  const { key, label } = recent.at(-1)!;
  const days = (xs: Ask[]) => new Set(xs.map((a) => a.day)).size;
  let best: Ask[] = [];
  for (const c of recent) {
    const near = recent.filter((a) => Math.abs(a.minutes - c.minutes) <= NEAR_MINUTES);
    if (days(near) > days(best) || (days(near) === days(best) && near.length > best.length)) best = near;
  }
  if (days(best) >= MIN_TIMES) {
    const one = firstOfEachDay(best);
    const wd = new Set(one.map((a) => a.weekday));
    const allWeek = one.every((a) => a.weekday >= 1 && a.weekday <= 5);
    return { key, label, count: one.length, ...roundHalfHour(median(one.map((a) => a.minutes))), days: wd.size === 1 && one.length >= MIN_TIMES && weeksApart(one) ? one[0].weekday : allWeek ? "weekdays" : "daily", by: "time", asks: one };
  }
  for (let d = 0; d < 7; d++) {
    const same = firstOfEachDay(recent.filter((a) => a.weekday === d));
    if (same.length >= MIN_TIMES) return { key, label, count: same.length, ...roundHalfHour(median(same.map((a) => a.minutes))), days: d, by: "weekday", asks: same };
  }
  return null;
}
function firstOfEachDay(xs: Ask[]): Ask[] {
  const seen = new Map<string, Ask>();
  for (const a of xs) if (!seen.has(a.day)) seen.set(a.day, a);
  return [...seen.values()];
}
const weeksApart = (xs: Ask[]) => xs.every((a, i) => i === 0 || dayNumber(a.day) - dayNumber(xs[i - 1].day) >= 7);

// ───────── words for the card and the routine ─────────

const DAY_NAMES = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
export const clock = (hour: number, minute: number) => `${hour}h${minute ? String(minute).padStart(2, "0") : ""}`;
export function cronOf(p: Pick<Pattern, "hour" | "minute" | "days">): string {
  return `${p.minute} ${p.hour} * * ${p.days === "weekdays" ? "1-5" : p.days === "daily" ? "*" : p.days}`;
}
/** "todo dia útil às 9h", "toda segunda às 8h30", "todo sábado às 10h". */
export function whenWords(p: Pick<Pattern, "hour" | "minute" | "days">): string {
  const at = `às ${clock(p.hour, p.minute)}`;
  if (p.days === "weekdays") return `todo dia útil ${at}`;
  if (p.days === "daily") return `todo dia ${at}`;
  return `${p.days === 0 || p.days === 6 ? "todo" : "toda"} ${DAY_NAMES[p.days]} ${at}`;
}
export function suggestionPrompt(p: Pattern): string {
  const where = p.by === "weekday"
    ? `${p.days === 0 || p.days === 6 ? "nos últimos" : "nas últimas"} ${p.count} ${DAY_NAMES[p.days as number]}s`
    : `${p.count} vezes perto das ${clock(p.hour, p.minute)}`;
  return `Você me pediu isso (“${p.label}”) ${where}. Quer que eu faça sozinho ${whenWords(p)}?`.slice(0, 300);
}
export const SUGGESTION_OPTIONS = ["Sim", "Outro horário", "Não"];

/** The routine, with instructions written from what you actually asked. */
export function routineFrom(p: Pick<Pattern, "label" | "asks" | "hour" | "minute" | "days">): { name: string; cron: string; instructions: string } {
  const label = p.label.trim();
  const name = (label[0]?.toUpperCase() ?? "") + label.slice(1);
  const asked = p.asks.slice(-5).map((a) => `- “${a.text.replace(/\s+/g, " ").trim().slice(0, 400)}”`).join("\n");
  return {
    name: name.slice(0, 80) || "Rotina",
    cron: cronOf(p),
    instructions: [
      `O usuário costumava pedir isto à mão (${label}). Os pedidos dele, do mais antigo ao mais recente:`,
      asked,
      "Faça agora o que esses pedidos pedem, do jeito que o último pediu (as mesmas fontes, o mesmo formato), com as informações de hoje, e mande o resultado aqui de forma breve.",
    ].join("\n"),
  };
}

/** A time typed as an answer: "8h", "8:30", "às 18h", "18", "8 da manhã", "7 da noite". */
export function parseClock(text: string): { hour: number; minute: number } | null {
  const t = plain(text).trim();
  const m = /(?:^|\s)(\d{1,2})(?:\s*(?:h|:)\s*(\d{2})?|\s*horas?)?(?:\s*(da manha|da tarde|da noite|am|pm))?\s*$/.exec(t);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? 0);
  const part = m[3];
  if ((part === "da tarde" || part === "da noite" || part === "pm") && hour < 12) hour += 12;
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}
/** A few other times for the "Outro horário" card (you can also type one). */
export function otherTimes(hour: number, minute: number): string[] {
  return [...new Set([hour - 1, hour + 1, hour + 3].filter((h) => h >= 6 && h <= 22).map((h) => clock(h, minute)))].slice(0, 3);
}

// ───────── what's kept ─────────

export class RoutineSuggestions {
  private file: string | null;
  private state: State;

  /** file: where it's kept (null: only in memory, for tests). */
  constructor(file: string | null) {
    this.file = file;
    let s: State | null = null;
    if (file) try { s = JSON.parse(readFileSync(file, "utf8")) as State; } catch { /* first time */ }
    this.state = s?.version === 1 && s.bots ? s : { version: 1, bots: {} };
  }

  private bot(botId: string): BotState {
    return (this.state.bots[botId] ??= { asks: [], offered: [], declined: [] });
  }

  private save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (e) { console.error("routine suggestions: couldn't save:", (e as Error).message); }
  }

  /** Task names this Bot was asked for lately (so the small model reuses them). */
  known(botId: string): string[] {
    return [...new Set(this.bot(botId).asks.map((a) => a.label))];
  }

  has(botId: string, msgId: string) { return this.bot(botId).asks.some((a) => a.msg === msgId); }

  /** One request. Requests older than the window go. Returns its key, or null when it isn't a task. */
  note(botId: string, msgId: string, text: string, label: string | null, at: Date, tz: string): string | null {
    const b = this.bot(botId);
    const today = localParts(at, tz).day;
    b.asks = b.asks.filter((a) => dayNumber(today) - dayNumber(a.day) <= WINDOW_DAYS);
    const key = label ? intentKey(label) : "";
    if (!key || b.asks.some((a) => a.msg === msgId)) { this.save(); return null; }
    b.asks.push({ msg: msgId, key, label: label!, text: text.slice(0, 400), at: at.toISOString(), ...localParts(at, tz) });
    this.save();
    return key;
  }

  /** The suggestion to make now for this task, if any (not offered before, not refused, none today). */
  suggestion(botId: string, key: string, now: Date, tz: string): Pattern | null {
    const b = this.bot(botId);
    const today = localParts(now, tz).day;
    if (b.last_offer_day === today || b.offered.includes(key) || b.declined.includes(key)) return null;
    return findPattern(b.asks.filter((a) => a.key === key), today);
  }

  offered(botId: string, key: string, now: Date, tz: string) {
    const b = this.bot(botId);
    if (!b.offered.includes(key)) b.offered.push(key);
    b.last_offer_day = localParts(now, tz).day;
    this.save();
  }

  /** "Não": never suggested again. */
  decline(botId: string, key: string) {
    const b = this.bot(botId);
    if (!b.declined.includes(key)) b.declined.push(key);
    this.save();
  }

  declined(botId: string, key: string) { return this.bot(botId).declined.includes(key); }

  forgetBot(botId: string) { delete this.state.bots[botId]; this.save(); }
}
