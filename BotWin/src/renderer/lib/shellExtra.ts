// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The pure parts of the 1.2 shell, sidebar and shared UI kit (the Mac's SidebarView.swift, WaitingCenter.swift,
// Celebration.swift, SleepingMascot.swift, BotBirth.swift, BulkSelection.swift's labels, Notifier.swift), plus the
// few choices this area keeps on the device. No React and no window here, so test/port-12-shell.test.ts can load it.
// Apart from store.ts and prefs.ts on purpose: other areas edit those at the same time.
import { create } from "zustand";
import { themeColor, type ThemeId } from "./theme.ts";

// ── choices kept on this device (the Mac's @AppStorage) ─────────────────────

const KEY = "bots.prefs.";
type ShellPrefs = {
  /** Todos · Não lidas · Equipes · Bots over the list (SidebarView listFilter). */
  listFilter: "Todos" | "Não lidas" | "Equipes" | "Bots";
  /** Sections folded with their ⌄ (SidebarView sidebarFolded). */
  sidebarFolded: string[];
  /** Ajustes › Avisos "Um Bot terminar" (Notifier.doneAlerts). */
  doneAlerts: boolean;
  /** Ajustes › Avisos "Um Bot precisar de você" (Notifier.needAlerts). */
  needAlerts: boolean;
};
const SHELL_DEFAULTS: ShellPrefs = { listFilter: "Todos", sidebarFolded: [], doneAlerts: true, needAlerts: true };
const FILTERS = ["Todos", "Não lidas", "Equipes", "Bots"] as const;

export function shellPref<K extends keyof ShellPrefs>(key: K): ShellPrefs[K] {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY + key);
    if (raw == null) return SHELL_DEFAULTS[key];
    const v = JSON.parse(raw) as unknown;
    const d = SHELL_DEFAULTS[key];
    if (key === "listFilter") return ((FILTERS as readonly unknown[]).includes(v) ? v : d) as ShellPrefs[K];
    if (Array.isArray(d)) return (Array.isArray(v) && v.every((x) => typeof x === "string") ? v : d) as ShellPrefs[K];
    return (typeof v === typeof d ? v : d) as ShellPrefs[K];
  } catch { return SHELL_DEFAULTS[key]; }
}
export function setShellPref<K extends keyof ShellPrefs>(key: K, value: ShellPrefs[K]) {
  try { localStorage.setItem(KEY + key, JSON.stringify(value)); } catch { /* full or blocked */ }
  useShell.setState({ version: useShell.getState().version + 1 });
}

/** The sheets this area opens that the store doesn't know about (Suporte › Enviar feedback / Sugerir uma ideia). */
export const useShell = create<{ suggest: "idea" | "feedback" | null; version: number }>(() => ({ suggest: null, version: 0 }));

// ── bulk selection's words (BulkSelection.swift, SidebarView.hideSelected / move) ──

/** "1 selecionada", "3 selecionadas". */
export const selectedLabel = (n: number) => (n === 1 ? "1 selecionada" : `${n} selecionadas`);
/** "1 Bot oculto", "2 Bots ocultos". */
export const hiddenLabel = (n: number) => (n === 1 ? "1 Bot oculto" : `${n} Bots ocultos`);
/** "1 Bot em Produção", "3 Bots em Sem pasta". */
export const movedLabel = (n: number, where: string) => (n === 1 ? `1 Bot em ${where}` : `${n} Bots em ${where}`);

// ── the sidebar ─────────────────────────────────────────────────────────────

/** The list's default width (Layout.sidebarWidth). */
export const SIDEBAR_DEFAULT = 320;
export const SHOWCASE = ["drive.google.com", "calendar.google.com", "mail.google.com", "github.com", "notion.so", "slack.com", "linear.app"];
/** Logos on "Conectar aplicativos": two at the default width, one more every ~22 px wider, one fewer narrower. */
export const logoCount = (width: number) => Math.min(Math.max(2 + Math.floor((width - SIDEBAR_DEFAULT) / 22), 1), SHOWCASE.length);
/** "Líder", or the role when it already says so ("Líder e montagem"), else "Líder · Produto". */
export function leaderTag(role: string | null | undefined): string {
  if (!role?.trim()) return "Líder";
  return role.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().includes("lider") ? role : `Líder · ${role}`;
}
/** A Bot left alone this long dozes in the list (BotAvatar.dozeAfter). */
export const DOZE_AFTER = 20 * 60_000;
export const isDozing = (idleSince: number | null | undefined, now = Date.now()) => idleSince != null && now - idleSince > DOZE_AFTER;

export type PillRow = { id: string; pinned: boolean; unread: boolean; attention: boolean };
/**
 * "⌃ 3 não lidas" over the list or "⌄ 2" under it (SidebarView.unreadPill): unread rows out of sight that way.
 * A Bot waiting on you out there comes first: "Precisa de atenção". `target` is where a click scrolls to.
 */
export function unreadPill(rows: PillRow[], onScreen: Set<string>, up: boolean): { label: string; a11y: string; attention: boolean; target: string } | null {
  const seen = rows.map((r, i) => (onScreen.has(r.id) ? i : -1)).filter((i) => i >= 0);
  if (!seen.length) return null;
  const first = seen[0], last = seen[seen.length - 1];
  const hidden = (up ? rows.slice(0, first) : rows.slice(last + 1)).filter((r) => r.unread || r.attention);
  if (!hidden.length) return null;
  const attention = hidden.filter((r) => r.attention);
  const pick = attention.length ? attention : hidden;
  const t = up ? pick[pick.length - 1] : pick[0];
  const label = attention.length ? "Precisa de atenção" : hidden.length === 1 ? "1 não lida" : `${hidden.length} não lidas`;
  const a11y = attention.length ? (up ? "Precisa de atenção, acima" : "Precisa de atenção, abaixo") : `${hidden.length} não lidas ${up ? "acima" : "abaixo"}`;
  return { label, a11y, attention: attention.length > 0, target: t.pinned ? "pinned" : t.id };
}
/** What the list says when a filter leaves nothing. */
export const emptyListText = (filter: string) => (filter === "Não lidas" ? "Tudo lido." : filter === "Equipes" ? "Nenhuma equipe ainda. Crie uma no +." : "Nenhuma conversa.");

// ── Esperando você (WaitingCenter.swift) ────────────────────────────────────

/** Passwords, money, sharing ("Sempre com você"): never in "Permitir todos", one at a time on purpose. */
export const onTheFloor = (payload: Record<string, unknown> | null | undefined) => payload?.floor != null;

/** A waiting card's tag: what kind of thing it is, in its color (Permissão/Senha warning, Pergunta accent, Computador teal). */
export function waitingTag(kind: "question" | "approval" | "takeover", payload: Record<string, unknown> | null | undefined): { label: string; tone: "warning" | "accent" | "teal" } {
  if (kind === "question") return { label: "Pergunta", tone: "accent" };
  if (kind === "takeover") return { label: "Computador", tone: "teal" };
  const floor = { credentials: "Senha", money: "Dinheiro", security_settings: "Segurança", account_deletion: "Conta" }[String(payload?.floor ?? "")];
  return { label: floor ?? "Permissão", tone: "warning" };
}

/** "Resolvidos hoje": what you answered since midnight, here. */
export const today = <T extends { at: string }>(list: T[], now = new Date()) => {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  return list.filter((r) => r.at >= midnight);
};

// ── notifications (Notifier.swift) ──────────────────────────────────────────

/** What deserves a notice, after Ajustes › Avisos: a Bot finishing (replies, drafts, voice) or needing you (questions, approvals). */
export function worthNotifying(kind: string, o: { doneAlerts: boolean; needAlerts: boolean }): boolean {
  if (kind === "question" || kind === "approval") return o.needAlerts;
  return (kind === "text" || kind === "draft" || kind === "voice") && o.doneAlerts;
}

// ── a milestone's party (Celebration.swift) ─────────────────────────────────

/** 1.0, 1.0.0, 2.0…: a new major version. */
export function isMilestone(version: string): boolean {
  const parts = version.split(".").map((x) => (/^\d+$/.test(x) ? Number(x) : NaN)).filter((x) => !Number.isNaN(x));
  if (!parts.length || parts[0] < 1) return false;
  return parts.slice(1).every((x) => x === 0);
}
/** "1.0" for 1.0.0. */
export function shortVersion(version: string): string {
  const parts = version.split(".");
  return parts.length > 2 && parts.slice(2).every((x) => x === "0") ? parts.slice(0, 2).join(".") : version;
}
/** "Seus 18 Bots, 4 equipes e 12 rotinas comemoram com você." */
export function celebrationTally(bots: number, teams: number, routines: number): string | null {
  if (bots <= 0) return null;
  const parts = [`${bots === 1 ? "Seu" : "Seus"} ${bots} ${bots === 1 ? "Bot" : "Bots"}`];
  if (teams > 0) parts.push(`${teams} ${teams === 1 ? "equipe" : "equipes"}`);
  if (routines > 0) parts.push(`${routines} ${routines === 1 ? "rotina" : "rotinas"}`);
  const list = parts.length === 1 ? parts[0] : parts.slice(0, -1).join(", ") + " e " + parts[parts.length - 1];
  return `${list} ${bots === 1 && parts.length === 1 ? "comemora" : "comemoram"} com você.`;
}
/** How high Bot `i` of the party's row is at `t` seconds: a wave along the row, again every 3.5 s. */
export function partyHop(t: number, i: number): number {
  const local = (t % 3.5) - i * 0.09;
  if (local <= 0 || local >= 0.42) return 0;
  return Math.sin((local / 0.42) * Math.PI) * (t < 3.5 ? 22 : 12);
}

/** The same pieces every frame: a tiny seeded generator (Celebration.swift Seeded, splitmix64). */
export function seeded(seed: bigint): (lo: number, hi: number) => number {
  const M = (1n << 64n) - 1n;
  let state = seed & M;
  return (lo, hi) => {
    state = (state + 0x9E3779B97F4A7C15n) & M;
    let z = state;
    z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & M;
    z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & M;
    z ^= z >> 31n;
    return lo + ((hi - lo) * Number(z >> 11n)) / 2 ** 53;
  };
}
export type ConfettiPiece = { x: number; y: number; angle: number; opacity: number; color: number; shape: 0 | 1 | 2; width: number };
/** Every piece of the confetti at `t` seconds in a `w`×`h` box: up and out, tumbling, falling and fading in ~4 s. */
export function confettiAt(t: number, w: number, h: number, count = 150): ConfettiPiece[] {
  const out: ConfettiPiece[] = [];
  if (t >= 4.6) return out;
  for (let i = 0; i < count; i++) {
    const r = seeded(BigInt(i + 1) * 0x9E3779B97F4A7C15n);
    const delay = r(0, 0.18), tt = t - delay;
    const angle = r(-0.92, -0.08) * Math.PI, speed = r(320, 820);
    if (tt <= 0) continue;
    const k = 1.6, travel = (1 - Math.exp(-k * tt)) / k;
    const jitter = r(-30, 30), wobble = r(3, 7), spin = r(3, 11);
    const x = w / 2 + jitter + Math.cos(angle) * speed * travel + Math.sin(tt * wobble + i) * 10 * tt;
    const y = h * 0.36 + Math.sin(angle) * speed * travel + 260 * tt * tt;
    if (y >= h + 20) continue;
    const opacity = tt < 3.2 ? 1 : Math.max(0, 1 - (tt - 3.2) / 1.2);
    out.push({ x, y, angle: tt * spin * (i % 2 === 0 ? 1 : -1), opacity, color: i % 10, shape: (i % 3) as 0 | 1 | 2, width: 10 * Math.abs(Math.cos(tt * 6 + i)) });
  }
  return out;
}

// ── a Bot asleep and a Bot being born (SleepingMascot.swift, BotBirth.swift) ──

/** The i-th z of a Bot asleep at `t` seconds, in the Bot's own frame (0,0 its top left; it's `size` across). */
export function snoreZ(i: number, t: number, size: number, still: boolean): { x: number; y: number; font: number; fade: number } {
  const life = 4.2;
  const p = still ? i / 3 + 0.15 : ((t + i * 1.4) % life) / life;
  const fade = still ? 0.7 : Math.min(1, p * 4) * (1 - p);
  const x = size * (0.83 + 0.28 * p) + Math.sin(p * Math.PI * 2) * size * 0.025;
  const y = size * (0.1 - 0.4 * p);
  return { x, y, font: Math.max(7, size * (0.13 + 0.1 * p)), fade };
}
/** A breath every 4 s, 0…1. */
export const breath = (t: number) => (Math.sin((t * Math.PI) / 2) + 1) / 2;

/** When the new Bot's mascot has formed (the chat's "Pensando bem" turns into "Digitando…"). */
export const BIRTH_FORMED_AT = 3.7;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => 1 - (1 - x) ** 3;
/**
 * The birth at `t` seconds for a `s`-wide avatar: a ball pops in and bursts into sparks, one dot pulses, two more
 * slide out ("•●•"), then the three gather and the mascot springs out. Sizes and offsets in px from the centre.
 */
export function birthAt(t: number, s: number) {
  const grow = ease(clamp(t / 0.25)), burst = ease(clamp((t - 0.25) / 0.3));
  const split = ease(clamp((t - 1.9) / 0.2)), gather = ease(clamp((t - 3.3) / 0.25)), born = clamp((t - 3.45) / 0.25);
  const pulse = Math.sin(t * 6);
  const ball = t < 0.25 ? 0.8 * s * grow : t < 0.55 ? 0.8 * s - (0.8 * s - 0.22 * s) * burst : 0.22 * s;
  const sparks = t > 0.25 && t < 0.85
    ? Array.from({ length: 6 }, (_, i) => { const a = (i / 6) * 2 * Math.PI + 0.4, r = s * (0.18 + 0.32 * burst); return { x: Math.cos(a) * r, y: Math.sin(a) * r }; })
    : [];
  const sparkOpacity = 1 - clamp((t - 0.45) / 0.4);
  const sides = split > 0 && born < 1 ? [-1, 1].map((side) => {
    const wave = (Math.sin(t * 6 - (side < 0 ? 0 : 1.8)) + 1) / 2;
    return { x: side * s * 0.3 * split * (1 - gather), y: -s * 0.08 * wave * (1 - gather), opacity: (0.5 + 0.5 * wave) * (1 - gather), size: s * 0.17 };
  }) : [];
  const centre = born < 1 ? ball * (t >= 0.55 ? 1 + 0.12 * pulse * (1 - gather) : 1) + s * 0.55 * gather : 0;
  const pop = born <= 0 ? 0 : born < 1 ? 0.6 + 0.55 * ease(born) : 1 + 0.15 * Math.max(0, 1 - (t - 3.7) / 0.35) * Math.sin((t - 3.7) * 18);
  return { sparks, sparkOpacity, sides, centre, centreOpacity: 1 - born, mascotScale: Math.min(1.15, pop), mascotOpacity: ease(born), born };
}

// ── Ajustes › Aparência's theme on the page's tokens (ui/appearance.ts applies it) ──

/** The neutral tokens of tokens.css and settingskit.css, light and dark. */
const NEUTRALS: Record<"light" | "dark", Record<string, string>> = {
  light: { bg: "FFFFFF", sidebar: "F5F5F5", surface: "F2F2F2", "surface-2": "EBEBEB", "surface-hover": "E3E3E3", border: "E2E2E2", "border-input": "767676",
    text: "171717", "text-muted": "555555", "text-subtle": "666666", "settings-canvas": "FAFAFA", "settings-card": "FFFFFF" },
  dark: { bg: "161616", sidebar: "101010", surface: "222222", "surface-2": "2A2A2A", "surface-hover": "303030", border: "2E2E2E", "border-input": "808080",
    text: "ECECEC", "text-muted": "A3A3A3", "text-subtle": "969696", "settings-canvas": "181818", "settings-card": "242424" },
};
const hex = (h: string): [number, number, number] => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
const css = (c: [number, number, number]) => `rgb(${c.map((x) => Math.round(Math.max(0, Math.min(255, x)))).join(", ")})`;

/** The neutral tokens for a theme ({} for Padrão: the stylesheet's own). Pure, for tests. */
export function themeTokens(theme: ThemeId, dark: boolean): Record<string, string> {
  if (theme === "standard") return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(NEUTRALS[dark ? "dark" : "light"])) out[`--${k}`] = css(themeColor(theme, hex(v), dark));
  return out;
}


/**
 * "Mandar depois" in one click (Iago, approved by Alex 26/10): Em 1 hora, Hoje às 18h (while it's still ahead) and
 * Amanhã às 9h; any other moment under "Outro horário".
 */
export function scheduleChoices(now = new Date()): Array<{ label: string; at: Date }> {
  const at = (days: number, h: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, h, 0, 0, 0);
  const out = [{ label: "Em 1 hora", at: new Date(now.getTime() + 3600_000) }];
  if (at(0, 18).getTime() - now.getTime() > 30 * 60_000) out.push({ label: "Hoje às 18h", at: at(0, 18) });
  out.push({ label: "Amanhã às 9h", at: at(1, 9) });
  return out;
}
