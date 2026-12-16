// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The pure parts of the servers and the sidebar (BotKitUI Servers.swift ServerLook, ChannelRows.swift ChannelName,
// BotMac SidebarDMs.swift, BrainMenu.swift PlansList / PlanMeters, SideResize.swift, SidebarView.step). No React and no
// window here, so test/port-14-sidebar.test.ts can load it. Apart from store.ts and derive.ts on purpose: other areas
// edit those at the same time.
import { create } from "zustand";
import { hueIndex } from "./mascot.ts";

// ── servers (Alex, 12/11: one per project, like Discord's) ─────────────────

/** The Bot hues as numbers (BotHue.all's order), and which one is the grey. */
const PALETTE: Array<[number, number, number]> = [[255, 90, 95], [255, 138, 61], [34, 197, 94], [56, 189, 248], [167, 139, 250],
  [244, 114, 182], [234, 179, 8], [229, 229, 229], [20, 184, 166], [99, 102, 241], [132, 204, 22], [192, 132, 87]];
export const GREY_HUE = 7;
/** The "redmean" weighting: closer to how far apart two colours look than plain RGB. */
function distance(a: [number, number, number], r: number, g: number, b: number) {
  const rm = (a[0] + r) / 2, dr = a[0] - r, dg = a[1] - g, db = a[2] - b;
  return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
}
/**
 * The palette's hue a photo shows most (ServerLook.hue(ofPhoto:)): each pixel (RGBA, of a ≤ 40 px thumbnail) goes to the
 * nearest palette colour, weighted by how vivid it is; a photo with nearly no colour gets the grey.
 */
export function hueOfPixels(rgba: ArrayLike<number>, width: number, height: number): number {
  const weights = new Array<number>(PALETTE.length).fill(0);
  let vivid = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] <= 128) continue;
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
    const saturation = hi === 0 ? 0 : (hi - lo) / hi, brightness = hi / 255;
    if (saturation <= 0.2 || brightness <= 0.2) continue;
    const weight = saturation * brightness;
    vivid += weight;
    let nearest = -1;
    for (let k = 0; k < PALETTE.length; k++) if (k !== GREY_HUE && (nearest < 0 || distance(PALETTE[k], r, g, b) < distance(PALETTE[nearest], r, g, b))) nearest = k;
    weights[nearest] += weight;
  }
  // Under a tenth of the pixels' worth of colour: a black-and-white or washed-out photo.
  if (vivid <= width * height * 0.06) return GREY_HUE;
  let best = 0;
  for (let k = 1; k < weights.length; k++) if (weights[k] > weights[best]) best = k;
  return best;
}

const graphemes = (s: string): string[] => {
  const Seg = (Intl as unknown as { Segmenter?: new (l: string, o: { granularity: "grapheme" }) => { segment(t: string): Iterable<{ segment: string }> } }).Segmenter;
  return Seg ? Array.from(new Seg("pt-BR", { granularity: "grapheme" }).segment(s), (x) => x.segment) : Array.from(s);
};
/** Swift's Character.isEmoji as the Mac reads it: emoji presentation, or an emoji past Latin-1 ("#" and digits aren't). */
const isEmoji = (g: string) => Array.from(g).some((ch) => /\p{Emoji_Presentation}/u.test(ch) || (/\p{Emoji}/u.test(ch) && ch.codePointAt(0)! > 0xff));
/** What the icon keeps: one letter (in capitals) or one emoji; spaces and punctuation before it are skipped. */
export function cleanIcon(typed: string): string {
  const first = graphemes(typed).find((g) => !/^\s+$/u.test(g) && !(/^\p{P}/u.test(g) && !isEmoji(g)));
  if (!first) return "";
  return /^\p{L}/u.test(first) ? first.toUpperCase() : first;
}
/** The tile's mark: the icon picked, else the name's first letter or emoji, else "#". */
export function serverGlyph(icon: string | null | undefined, title: string | null | undefined): string {
  return cleanIcon(icon ?? "") || cleanIcon(title ?? "") || "#";
}
/** The longest photo kept, in characters (a Bot's has the same limit); the form shrinks pictures to PHOTO_SIDE px. */
export const PHOTO_LIMIT = 400_000, PHOTO_SIDE = 160;
/** The server's photo when the tile can draw it: a small picture as a data URL, kept in the folder's team JSON. */
export const serverPhoto = (dataURL: string | null | undefined): string | null =>
  dataURL && dataURL.startsWith("data:image/") && dataURL.length < PHOTO_LIMIT ? dataURL : null;
/** Emojis to pick from, eight per theme: work, video, money, home, study. */
export const SERVER_EMOJIS = [
  "💼", "📈", "📊", "🗂️", "📝", "📣", "💡", "🎯",
  "🎬", "🎥", "📺", "▶️", "📸", "🎙️", "🎧", "🎮",
  "💰", "💳", "🧾", "🛒", "🏪", "📦", "🏷️", "🤝",
  "🏠", "🍳", "🧹", "🌱", "🐶", "🚗", "✈️", "❤️",
  "📚", "🎓", "🧠", "✏️", "🔬", "💻", "🌎", "⭐️",
];
/** The server's colour: the one picked, else one taken from its id (it never changes by itself). */
export const serverHue = (hue: number | null | undefined, id: string): number =>
  typeof hue === "number" && Number.isInteger(hue) && hue >= 0 && hue < PALETTE.length ? hue : hueIndex(id);
/** The amber count on a tile: up to 9, then "9+", so the badge keeps one size. */
export const serverCount = (n: number) => (n > 9 ? "9+" : String(n));
/** What a screen reader says about a tile. */
export function serverA11y(name: string, selected: boolean, unread: boolean, waiting: number): string {
  const parts = [name];
  if (selected) parts.push("aberto");
  if (waiting > 0) parts.push(waiting === 1 ? "1 esperando você" : `${waiting} esperando você`);
  else if (unread) parts.push("mensagens novas");
  return parts.join(", ");
}
export const SERVER_NAME_LIMIT = 40, SERVER_ABOUT_LIMIT = 600;

/** One tile of the rail: the DMs (serverId null) or a server. */
export type ServerEntry = {
  serverId: string | null; name: string; glyph: string; hue: number; about: string | null; photo: string | null;
  /** Something new to read in it (the bar's dot). */
  unread: boolean;
  /** How many of its chats wait on you (the amber count). */
  waiting: number;
};
export const entryId = (e: ServerEntry) => e.serverId ?? "all";
/** The DMs: the Bots, channels and people in no server (Alex, 13/11: a "Tudo" with every server's mixed in was a mess). */
export const dmsEntry = (unread = false, waiting = 0): ServerEntry =>
  ({ serverId: null, name: "Mensagens diretas", glyph: "", hue: 0, about: null, photo: null, unread, waiting });
/** The thin bar left of a tile: open, pointed at, something new, nothing (ServerRailItem.barHeight). */
export const railBar = (selected: boolean, hover: boolean, e: Pick<ServerEntry, "unread" | "waiting">) =>
  selected ? 24 : hover ? 16 : e.unread || e.waiting > 0 ? 8 : 0;

// ── channels (ChannelRows.swift) ────────────────────────────────────────────

/** How a channel's name reads: lowercase, words joined by "-", no "#" ("Canal do YouTube" → "canal-do-youtube"). */
export const channelName = (title: string) => title.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter(Boolean).join("-");
/** "99+" past 99: the badge keeps one width for big numbers. */
export const channelCount = (n: number) => (n > 99 ? "99+" : String(n));

// ── DMs (SidebarDMs.swift) ──────────────────────────────────────────────────

export type DMFilter = "Todos" | "Não lidas" | "Bots" | "Pessoas";
export const DM_FILTERS: DMFilter[] = ["Todos", "Não lidas", "Bots", "Pessoas"];
export function dmEmptyLine(f: DMFilter): string {
  switch (f) {
    case "Todos": return "Nenhuma conversa fora dos servidores ainda. Os Bots e canais de cada servidor ficam nele.";
    case "Não lidas": return "Tudo lido.";
    case "Bots": return "Nenhum Bot fora dos servidores.";
    case "Pessoas": return "Nenhuma conversa com pessoas ainda.";
  }
}
/** "AB" from "Ana Bia Costa": a person's face without a photo. */
export const initials = (name: string) => name.split(" ").filter(Boolean).slice(0, 2).map((w) => Array.from(w)[0] ?? "").join("").toUpperCase();

/** What this area keeps on the device (the Mac's @AppStorage "dmFilterMac"). */
const DM_KEY = "bots.prefs.dmFilter";
function savedDMFilter(): DMFilter {
  try {
    const v = typeof localStorage === "undefined" ? null : JSON.parse(localStorage.getItem(DM_KEY) ?? "null") as unknown;
    return DM_FILTERS.includes(v as DMFilter) ? (v as DMFilter) : "Todos";
  } catch { return "Todos"; }
}
export const useSidebarPrefs = create<{ dmFilter: DMFilter }>(() => ({ dmFilter: savedDMFilter() }));
export function setDMFilter(f: DMFilter) {
  try { localStorage.setItem(DM_KEY, JSON.stringify(f)); } catch { /* full or blocked */ }
  useSidebarPrefs.setState({ dmFilter: f });
}

// ── plans' use (BrainMenu.swift PlansList, PlanMeters) ──────────────────────

/** "OpenCode · DeepSeek grátis (computador dos Bots)" → "OpenCode · DeepSeek grátis": the logo says where it runs. */
export function shortEngineLabel(label: string): string {
  if (!label.endsWith(")")) return label;
  const open = label.lastIndexOf(" (");
  return open < 0 ? label : label.slice(0, open);
}
/** Why a brain has no number yet. */
export function planMissing(engineId: string): string {
  if (engineId === "cli:claude") return "Aparece na próxima vez que um Bot usar o Claude.";
  if (engineId === "cli:codex") return "Aparece quando o Codex responder (alguns minutos).";
  return "O Bots ainda não lê o uso deste cérebro.";
}
/** A window's colour: amber from 80%, red from 95% (where routines wait, botd PAUSE_AT), else the accent. */
export const planTint = (used: number | null | undefined) => {
  const u = used ?? 0;
  return u >= 95 ? "var(--danger)" : u >= 80 ? "var(--warning)" : "var(--accent)";
};

// ── moving through the list, and its width ──────────────────────────────────

/**
 * Conversa anterior / seguinte (SidebarView.step): the next chat up or down the list; from none (or one not in it),
 * the first or the last. Null: nothing to move to.
 */
export function stepTarget(ids: string[], current: string | null, delta: number): string | null {
  if (!ids.length) return null;
  const i = current ? ids.indexOf(current) : -1;
  if (i < 0) return delta > 0 ? ids[0] : ids[ids.length - 1];
  const j = i + delta;
  return j >= 0 && j < ids.length ? ids[j] : null;
}

/** Folded all the way: the servers' rail alone (Layout.serverRail), which also clears the window's buttons. */
export const SERVER_RAIL = 98;
/** The list stops widening where a name and its last line still read in one glance, like Discord's (SideResize.swift). */
export const SIDEBAR_MIN = 220, SIDEBAR_MAX = 340;
/** Dragging the sidebar narrower than this snaps it to the rail. */
export const RAIL_BELOW = 170;
/** The conversation keeps at least this much (SideWidths.conversationMin). */
export const CONVERSATION_MIN = 360;
/**
 * The list's width as drawn (RootView.sidebarShown): the saved one, never past the range (a width saved before the list
 * had its maximum comes down to it) and narrower in a small window so the conversation keeps its minimum.
 */
export function shownListWidth(saved: number, windowWidth: number): number {
  const most = windowWidth - SERVER_RAIL - 1 - CONVERSATION_MIN;
  return Math.min(saved, SIDEBAR_MAX, Math.max(SIDEBAR_MIN, most));
}
/** Where a drag of the edge lands (RootView's ResizeHandle): the rail under RAIL_BELOW, else within the range and the room. */
export function draggedListWidth(w: number, windowWidth: number): number {
  if (w < RAIL_BELOW) return SERVER_RAIL;
  const most = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, windowWidth - SERVER_RAIL - 1 - CONVERSATION_MIN));
  return Math.min(Math.max(w, SIDEBAR_MIN), most);
}
