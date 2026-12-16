// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// App-wide services: deep links and .bots files (§23), notifications and the in-app banners (§22,
// Notifier.swift and InAppBanner.swift at 0.9.7), the tray icon's and taskbar's waiting count, and
// the agent's self-heal.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useApp, onChange, onSnapshot, select, openBot, saveDraft, importTemplate } from "../../lib/store.ts";
import { notifiable, answering, waitingForYou, waitingChats, notifies } from "../../lib/derive.ts";
import { shellPref, worthNotifying } from "../../lib/shellExtra.ts";
import { installAgentHeal } from "./agent.ts";
import type { MessageRow } from "../../lib/models.ts";
import type { InAppNote } from "../../lib/store.ts";
import { parseTemplate } from "../../lib/export.ts";
import { pref, setPref } from "../../lib/prefs.ts";
import { IS_MAC, native, on } from "../../lib/native.ts";
import { BotAvatar } from "../../ui/Avatar.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { installAuthLinks } from "./Gates.tsx";
import { chime } from "../../lib/sounds.ts";

// ── deep links ─────────────────────────────────────────────────────────────

async function handleOpen(url: string) {
  const s = useApp.getState();
  if (/\.bots$/i.test(url) && !url.startsWith("bots-app://")) {
    if (s.connection.kind !== "live") { useApp.setState({ pendingLink: url }); return; }
    try {
      const text = await native.files.readText(url);
      await importTemplate(parseTemplate(text ?? ""));
    } catch (e) { useApp.setState({ lastError: e instanceof Error ? e.message : String(e) }); }
    return;
  }
  if (!url.startsWith("bots-app://") || url.startsWith("bots-app://auth-callback")) return;
  const u = new URL(url.replace("bots-app://", "https://x/"));
  const [kind, ...rest] = u.pathname.split("/").filter(Boolean);
  const target = decodeURIComponent(rest.join("/"));
  if (!kind) { void native.app.show(); return; }
  if (s.connection.kind !== "live" || !Object.keys(s.conversations).length) { useApp.setState({ pendingLink: url }); return; }
  const text = u.searchParams.get("texto");
  let convId: string | null = null;
  if (kind === "conversa" && s.conversations[target]) { convId = target; select(target); }
  if (kind === "bot") {
    const bot = s.bots[target] ?? Object.values(s.bots).find((b) => b.name.toLowerCase() === target.toLowerCase());
    if (bot) {
      openBot(bot.id);
      convId = useApp.getState().selectedConversationId;
    }
  }
  if (convId && text) {
    void saveDraft(convId, text);
    useApp.setState((st) => ({ composerFill: { ...st.composerFill, [convId!]: text } }));
  }
}

// ── notifications ──────────────────────────────────────────────────────────

const seen = new Set<string>();
const NOTIFY_KINDS = new Set(["text", "question", "approval", "draft", "voice"]);

function consider(m: MessageRow) {
  if (m.created_at > (pref("notifiedUntil") ?? "")) setPref("notifiedUntil", m.created_at);
  if (m.author_kind !== "bot" || m.status !== "done" || !NOTIFY_KINDS.has(m.kind) || !m.body.trim() || m.payload?.ack) return;
  if (seen.has(m.id)) return;
  const s = useApp.getState();
  // Ajustes › Avisos turns each kind off (a Bot finishing, a Bot needing you), and a Bot's own notices (its profile).
  if (!worthNotifying(m.kind, { doneAlerts: shellPref("doneAlerts"), needAlerts: shellPref("needAlerts") })) { seen.add(m.id); return; }
  if (m.author_bot_id && !notifies(s, m.author_bot_id)) { seen.add(m.id); return; }
  // An approval only once linked to its card and still waiting on you (not one the auto-review let through).
  if (!notifiable(s, m)) return;
  const conv = s.conversations[m.conversation_id];
  if (conv?.kind === "pair" || m.payload?.voice_call || m.payload?.from_call) { seen.add(m.id); return; }
  // Bots talking among themselves (one answering another, not you): quiet unless Ajustes › Avisos
  // turns it on, and then "Kirk → Montador", without sound. A question or an approval is always for you.
  const toBot = answering(s, m);
  const betweenBots = !!toBot && (m.kind === "text" || m.kind === "voice");
  seen.add(m.id);
  if (betweenBots && !pref("botTalkAlerts")) return;
  const bot = s.bots[m.author_bot_id ?? ""]?.name ?? "Bot";
  const title = betweenBots ? `${bot} → ${toBot}` : m.kind === "question" ? `${bot} tem uma pergunta` : m.kind === "approval" ? `${bot} precisa da sua aprovação`
    : m.kind === "draft" ? `${bot} deixou um rascunho` : m.kind === "voice" ? `${bot} mandou um áudio` : bot;
  const body = m.body.replace(/\n+/g, " ").slice(0, 180);
  if (s.appActive) {
    if (s.selectedConversationId === m.conversation_id) return;
    showBanner({ id: m.id, conversationId: m.conversation_id, botId: m.author_bot_id, title, body });
    if (!betweenBots) chime("pop");
  } else {
    void native.app.notify({ id: m.id, title, body, conversationId: m.conversation_id, silent: betweenBots });
  }
}

// ── the waiting count: tray icon and taskbar badge ─────────────────────────

/** A red badge with the count, drawn on a canvas (main has no canvas): the taskbar's overlay (32 px, shown at 16) and the tray icon. */
function badgeImage(count: number, base: HTMLImageElement | null) {
  const size = base ? 64 : 32;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  if (base) g.drawImage(base, 0, 0, size, size);
  const r = base ? 15 : 16, cx = size - r, cy = r;
  const label = count > 9 ? "9+" : String(count);
  g.fillStyle = "#E53935";
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  if (base) { g.lineWidth = 3; g.strokeStyle = "rgba(0,0,0,0.35)"; g.stroke(); }
  g.fillStyle = "#fff";
  g.font = `700 ${label.length > 1 ? r * 1.05 : r * 1.35}px "Segoe UI", system-ui, sans-serif`;
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(label, cx, cy + 1);
  return c.toDataURL("image/png");
}

function installWaitingBadge() {
  let base: HTMLImageElement | null = null;
  let last = "";
  const update = () => {
    const s = useApp.getState();
    const live = s.connection.kind === "live";
    const count = live ? waitingForYou(s).length : 0, chats = live ? waitingChats(s) : 0;
    const key = `${count}/${chats}/${!!base}`;
    if (key === last) return;
    last = key;
    void native.call("shell:setWaiting", {
      count, chats,
      tray: count > 0 && base ? badgeImage(count, base) : null,
      overlay: chats > 0 ? badgeImage(chats, null) : null,
    }).catch(() => {});
  };
  void native.call<string | null>("shell:trayBase").then((url) => {
    if (!url) return;
    const img = new Image();
    img.onload = () => { base = img; update(); };
    img.src = url;
  }).catch(() => {});
  let t: ReturnType<typeof setTimeout> | null = null;
  const off = useApp.subscribe(() => { if (!t) t = setTimeout(() => { t = null; update(); }, 300); });
  update();
  return () => { off(); if (t) clearTimeout(t); };
}

/**
 * The window buttons (Windows' title bar, drawn by the system) on a dark layer over the whole window: in the light
 * theme they were near-black on black (audit 09/11). While one is open, main draws them light.
 */
const DARK_LAYERS = ".viewer, .compare-full, .teach-stage, .search-dim";
function installDarkLayerWatch() {
  if (IS_MAC) return () => {}; // the Mac's traffic lights look after themselves
  let dark = false, frame = 0;
  const check = () => {
    frame = 0;
    const now = !!document.querySelector(DARK_LAYERS);
    if (now !== dark) { dark = now; void native.app.setDarkLayer(now).catch(() => {}); }
  };
  // These layers sit at the body's top level (portals) or inside the app's root; one look per frame whatever changed.
  const watch = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(check); });
  watch.observe(document.body, { childList: true, subtree: true });
  return () => { watch.disconnect(); cancelAnimationFrame(frame); if (dark) void native.app.setDarkLayer(false).catch(() => {}); };
}

export function installAppServices() {
  const signInClaude = () => void native.files.marker("claude/bots-own-account").then((own) => native.call("setup:signInClaude", own));
  window.addEventListener("bots:signInClaude", signInClaude);
  // Something else that sets the store's single `inApp` note joins the pile.
  const offInApp = useApp.subscribe((s) => { if (s.inApp) { showBanner(s.inApp); useApp.setState({ inApp: null }); } });
  void native.call("shell:setTrayPanel", pref("trayPanel")).catch(() => {});
  const offs = [
    () => window.removeEventListener("bots:signInClaude", signInClaude),
    offInApp,
    installErrorBanner(),
    installDarkLayerWatch(),
    installAuthLinks(),
    installWaitingBadge(),
    installAgentHeal(),
    on("app:open", (url: string) => void handleOpen(url)),
    on("app:openConversation", (id: string) => { if (useApp.getState().conversations[id]) select(id); }),
    onChange((c) => { if (c.table === "messages" && c.op === "upsert") consider(c.row as unknown as MessageRow); }),
    onSnapshot(() => {
      // Nothing that was already there when the app opened becomes a notification.
      for (const m of Object.values(useApp.getState().messages)) seen.add(m.id);
      const link = useApp.getState().pendingLink;
      if (link) { useApp.setState({ pendingLink: null }); void handleOpen(link); }
    }),
  ];
  void native.app.takePendingOpens().then((urls) => urls.forEach((u) => void handleOpen(u)));
  return () => offs.forEach((f) => f());
}

/** Ajustes › Avisos: whether clicking the tray icon opens the small window (on) or the app (off). */
export function setTrayPanel(on: boolean) {
  setPref("trayPanel", on);
  void native.call("shell:setTrayPanel", on).catch(() => {});
}

// ── in-app banners ─────────────────────────────────────────────────────────

/**
 * News from another chat while the app is in front. Several at once pile up, the newest on top
 * with "+n": point at the pile to spread it out, click one to open its chat, drag one up to send
 * it away. The pile leaves by itself after a few seconds (not while you point at it).
 */
const LIMIT = 4;
const useBanners = create<{ notes: InAppNote[] }>(() => ({ notes: [] }));
export function showBanner(note: InAppNote) {
  useBanners.setState((s) => {
    const notes = [...s.notes.filter((n) => n.conversationId !== note.conversationId), note]; // one per chat: the newest
    return { notes: notes.slice(-LIMIT) };
  });
}
const clearBanners = () => useBanners.setState({ notes: [] });
const dropBanner = (id: string) => useBanners.setState((s) => (s.notes.some((n) => n.id === id) ? { notes: s.notes.filter((n) => n.id !== id) } : s));
/** Sent away by hand: gone from the pile, and an error is read (like the message field's "Ok"). */
const dismissBanner = (id: string) => { dropBanner(id); if (id === ERROR_NOTE) useApp.setState({ lastError: null }); };

/**
 * An error where you are (audit 09/11, S5). `lastError` was drawn only above the message field: with no chat open,
 * or behind Ajustes, Conectar apps or a page's window, nobody saw it, and later it sat in every chat until "Ok".
 * There it goes to the banners' pile instead, and the message field leaves it alone while it is up (useErrorAbove).
 * Clicked or dragged away, it is read; if the pile leaves by itself, the message field shows it as before, so it
 * is never lost and never drawn twice.
 */
const ERROR_NOTE = "erro";
export const useErrorAbove = () => useBanners((s) => s.notes.some((n) => n.id === ERROR_NOTE));
function installErrorBanner() {
  return useApp.subscribe((s, before) => {
    if (s.lastError === before.lastError) return;
    if (!s.lastError) { dropBanner(ERROR_NOTE); return; }
    const noChat = !s.selectedConversationId || !s.conversations[s.selectedConversationId];
    const covered = !!document.querySelector(".overlay-dim, .page-dim"); // the windows inside the window (kit.tsx OverlaySheet, a page)
    const up = useBanners.getState().notes.some((n) => n.id === ERROR_NOTE);
    if (noChat || covered || up) showBanner({ id: ERROR_NOTE, conversationId: "", botId: null, title: "Não deu certo", body: s.lastError });
  });
}

export function InAppBannerLayer() {
  const live = useBanners((s) => s.notes);
  // Emptied (its seconds ran out, a note opened), the pile goes back up and fades for --base instead of vanishing
  // (InAppBanner.swift clear()): its last notes stay drawn that long, taking no click.
  const [kept, setKept] = useState(live);
  if (live.length && kept !== live) setKept(live);
  const leaving = !live.length && kept.length > 0;
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setKept([]), window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200);
    return () => clearTimeout(t);
  }, [leaving]);
  const notes = live.length ? live : kept;
  const [hover, setHover] = useState(false);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const spread = hover && notes.length > 1;
  const newest = notes[notes.length - 1]?.id;
  useEffect(() => {
    if (!live.length || hover) return;
    const t = setTimeout(clearBanners, live.length > 1 ? 6000 : 4000);
    return () => clearTimeout(t);
  }, [newest, live.length, hover]);
  if (!notes.length) return null;
  const offset = (depth: number) => spread
    ? notes.slice(notes.length - depth).reduce((sum, n) => sum + (heights[n.id] ?? 60), 0) + depth * 8
    : Math.min(depth, 3) * 14;
  const top = heights[newest!] ?? 60;
  const height = spread ? offset(notes.length - 1) + (heights[notes[0].id] ?? 60) : top + Math.min(notes.length - 1, 2) * 14;
  return (
    <div className={`inapp-stack${leaving ? " leaving" : ""}${notes.some((n) => n.id === ERROR_NOTE) ? " over" : ""}`} style={{ height }} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      {notes.map((note, index) => {
        const depth = notes.length - 1 - index; // 0 = the newest, on top
        return (
          <Banner key={note.id} note={note} count={depth === 0 && !spread ? notes.length : 1} interactive={!leaving && (spread || depth === 0)}
            style={{ zIndex: index, opacity: !spread && depth > 2 ? 0 : 1, transform: `translateY(${offset(depth)}px) scale(${spread ? 1 : 1 - Math.min(depth, 3) * 0.05})` }}
            onHeight={(h) => setHeights((hs) => (hs[note.id] === h ? hs : { ...hs, [note.id]: h }))} />
        );
      })}
    </div>
  );
}

function Banner({ note, count, interactive, style, onHeight }: { note: InAppNote; count: number; interactive: boolean; style: React.CSSProperties; onHeight: (h: number) => void }) {
  const bot = useApp((s) => (note.botId ? s.bots[note.botId] : null));
  const ref = useRef<HTMLButtonElement>(null);
  const start = useRef<number | null>(null);
  const [drag, setDrag] = useState(0);
  useLayoutEffect(() => { if (ref.current) onHeight(ref.current.offsetHeight); });
  const error = note.id === ERROR_NOTE; // not news from a chat: a click reads it instead of opening one
  return (
    <button ref={ref} type="button" className="inapp-banner" aria-label={`${note.title}: ${note.body}`}
      title={error ? "Dispensar" : count > 1 ? `Abre a conversa. Mais ${count - 1} avisos embaixo.` : "Abre a conversa"}
      style={{ ...style, pointerEvents: interactive ? "auto" : "none", ...(drag ? { transform: `${style.transform} translateY(${drag}px)`, transition: "none" } : {}) }}
      onPointerDown={(e) => { start.current = e.clientY; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { if (start.current != null) setDrag(Math.min(0, e.clientY - start.current)); }}
      onPointerUp={(e) => {
        const dy = start.current == null ? 0 : e.clientY - start.current;
        start.current = null; setDrag(0);
        if (dy < -24) { dismissBanner(note.id); return; }
        if (Math.abs(dy) >= 8) return;
        if (error) dismissBanner(note.id);
        else { clearBanners(); select(note.conversationId); }
      }}
      onKeyDown={(e) => { if (e.key === "Delete" || e.key === "Backspace") dismissBanner(note.id); }}>
      {bot ? <BotAvatar seed={bot.avatar_seed} photo={bot.avatar_url} size={36} />
        : <span style={{ width: 36, display: "inline-flex", justifyContent: "center" }}>{error && <Icon name="exclamationmark.circle.fill" size={20} color="var(--danger)" />}</span>}
      <span className="col grow" style={{ textAlign: "left", gap: 2 }}>
        <span className="one-line t-callout" style={{ color: "var(--text)" }}>{note.title}</span>
        <span className="two-lines muted t-body">{note.body}</span>
      </span>
      {count > 1 && <span className="inapp-count">+{count - 1}</span>}
    </button>
  );
}
