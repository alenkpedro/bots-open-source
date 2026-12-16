// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the Mac keeps in UserDefaults (spec/screens-3.md §25), in localStorage here.

const KEY = "bots.prefs.";

export type Prefs = {
  appearance: "system" | "light" | "dark";
  accentFromBot: boolean;
  sidebarWidth: number;
  /** The Bot's panel (34e93b9): a new key, so widths saved when the default was 280 start over at 500. */
  panelWidthV2: number;
  tourDone: boolean;
  whatsNewSeen: string | null;
  setupSeen: boolean;
  /** The Ofertas do dia offer after the main Bot's first task was answered: never again (ConversationView.swift). */
  dailyOffered: boolean;
  lastEmail: string;
  accessAnnounced: string[];
  bundledSkillsInstalled: string[];
  notifiedUntil: string | null;
  callVoice: string;
  callSpeed: number;
  callLanguage: string;
  callPause: "short" | "normal" | "long";
  microphoneUID: string | null;
  /** The list's order (Ajustes): most recent first, A to Z, or the hierarchy. */
  listOrder: "recent" | "alphabetical" | "hierarchy";
  /** Ajustes: the brain's logo beside each Bot's name in the list. */
  showModelLogo: boolean;
  /** "Focar nesta pasta": the other folders leave the list until you show them again. */
  focusFolder: string | null;
  /** Where to land when the app opens: the chat you had open last time. */
  lastConversation: string | null;
  /** Avisos: announce a Bot answering another Bot (not you). Off by default, like the Mac. */
  botTalkAlerts: boolean;
  /** Avisos: clicking the tray icon opens the small window to allow and answer (MenuBarPanel); off, it opens the app. */
  trayPanel: boolean;
  /** Engine updates set aside with "Agora não" ("cli:claude@2.3.0": that version only). */
  hiddenEngineUpdates: string[];
  /** Admin notices already shown on this device. */
  seenAnnouncements: string[];
  /** The list's sections in the order you chose (Mover para cima/baixo). */
  sectionOrder: string[];
  /** Modo avançado (Ajustes › Geral): null until the first launch of this version decides it. */
  advancedMode: "on" | "off" | null;
  /** Accounts (by e-mail) already invited once to turn encryption on. */
  e2eOffered: string[];
  /** Encryption came on by itself (a new account): its recovery code still has to be seen and kept. */
  e2eCodePending: boolean;
  /** Ajustes › Aparência: the colour theme and the font (theme.ts). */
  theme: "standard" | "midnight" | "paper" | "forest";
  font: "inter" | "standard" | "rounded" | "serif";
  /** Ajustes › Aparência: the app's language (i18n.ts); Automático follows Windows'. */
  language: "system" | "pt-BR" | "en";
  /** Ajustes › Aparência › Canais: a channel in lines (face, name and time on each message) or bubbles. A chat with one Bot is always in bubbles. */
  conversationLook: "lines" | "bubbles";
};

const DEFAULTS: Prefs = {
  appearance: "system", accentFromBot: true, sidebarWidth: 320, panelWidthV2: 500, tourDone: false, whatsNewSeen: null,
  setupSeen: false, dailyOffered: false, lastEmail: "", accessAnnounced: [], bundledSkillsInstalled: [], notifiedUntil: null,
  callVoice: "pf_dora", callSpeed: 1, callLanguage: "auto", callPause: "normal", microphoneUID: null,
  listOrder: "recent", showModelLogo: true, focusFolder: null, lastConversation: null, botTalkAlerts: false, trayPanel: true,
  hiddenEngineUpdates: [], seenAnnouncements: [], sectionOrder: [], advancedMode: null, e2eOffered: [], e2eCodePending: false,
  theme: "standard", font: "standard", language: "system", conversationLook: "lines",
};

/** What a saved value must look like to be used (else the default): a type, a list of choices, a range. */
const CHOICES: Partial<Record<keyof Prefs, readonly string[]>> = {
  appearance: ["system", "light", "dark"], listOrder: ["recent", "alphabetical", "hierarchy"], callPause: ["short", "normal", "long"],
  advancedMode: ["on", "off"], theme: ["standard", "midnight", "paper", "forest"], font: ["inter", "standard", "rounded", "serif"],
  language: ["system", "pt-BR", "en"], conversationLook: ["lines", "bubbles"],
};
const RANGES: Partial<Record<keyof Prefs, [number, number]>> = { sidebarWidth: [92, 420], panelWidthV2: [300, 1400], callSpeed: [0.25, 4] };
function valid<K extends keyof Prefs>(key: K, v: unknown): Prefs[K] {
  const d = DEFAULTS[key];
  const choices = CHOICES[key];
  if (choices) return (typeof v === "string" && choices.includes(v) ? v : d) as Prefs[K];
  if (Array.isArray(d)) return (Array.isArray(v) && v.every((x) => typeof x === "string") ? v : d) as Prefs[K];
  if (typeof d === "number") {
    if (typeof v !== "number" || !Number.isFinite(v)) return d;
    const r = RANGES[key];
    return (r ? Math.max(r[0], Math.min(r[1], v)) : v) as Prefs[K];
  }
  if (d === null) return (v === null || typeof v === "string" ? v : d) as Prefs[K];
  return (typeof v === typeof d ? v : d) as Prefs[K];
}

/** Writes waiting to be saved: a drag (a column's width) saves once it stops, not on every move. */
const pending = new Map<string, string>();
let timer: ReturnType<typeof setTimeout> | null = null;
function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  for (const [k, v] of pending) { try { localStorage.setItem(k, v); } catch { /* full or blocked */ } }
  pending.clear();
}
window.addEventListener("pagehide", flush);
window.addEventListener("beforeunload", flush);

export function pref<K extends keyof Prefs>(key: K): Prefs[K] {
  try {
    const raw = pending.get(KEY + key) ?? localStorage.getItem(KEY + key);
    return raw == null ? DEFAULTS[key] : valid(key, JSON.parse(raw));
  } catch { return DEFAULTS[key]; }
}

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  pending.set(KEY + key, JSON.stringify(value));
  if (timer) clearTimeout(timer);
  timer = setTimeout(flush, 300);
}
