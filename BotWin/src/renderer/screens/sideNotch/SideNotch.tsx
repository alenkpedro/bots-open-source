// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Mascotes na lateral (NotchIsland.swift, mode .side; the idea is Codenotch's): folded, a pill on the edge of the
// screen; with the mouse near, a black column of up to five Bots in rings. The mouse on one opens a bubble with what
// it asks you (answered right there), what it's doing, or that it's free; a click opens its conversation in the
// bubble, answered from here without bringing the app up (Alex, 14/11).
//
// The window is a child of this page (main/features/sideNotch.ts places it, clear, on top and off the taskbar), drawn
// here with a portal like the tray's, so it reads the same store and acts through the same calls (send, answer,
// decide, select). The main process tells where the mouse is while it's near; clicks reach only what's drawn.
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { useShallow } from "zustand/react/shallow";
import { useApp, decide, answer, send, select, type AppState } from "../../lib/store.ts";
import { waitingForYou, approval, question, sidebar, memberItem, thread, activeRun, activity, waitingForTeamRead, type Waiting } from "../../lib/derive.ts";
import type { RunRow } from "../../lib/models.ts";
import { isDangerous } from "../../lib/rules.ts";
import { plainText } from "../../lib/text.ts";
import { native, on } from "../../lib/native.ts";
import { pref } from "../../lib/prefs.ts";
import { activeLanguage } from "../../lib/i18n.ts";
import { startScreenTranslation } from "../../lib/screenTranslation.ts";
import { Mascot } from "../../ui/Mascot.tsx";
import { Icon } from "../../ui/Icon.tsx";
import {
  COLUMN_WIDTH, BUBBLE_WIDTH, CHAT_WIDTH, TAIL, FOLD_AFTER, PILL_LABEL, shownBots, ringState, pillState, nearPill, onColumn, insideWindow, hoverIndex,
  bubblePlacement, columnHeight, sideColumnPath, bubbleTailPath, workingFor, doingLine, chatLines, optionsHere,
  type BotsNow, type RingState, type Pt, type Size, type SideSettings,
} from "./logic.ts";
import { sideSettings, setSideTops, SIDE_EVENT } from "./prefs.ts";
import "./side.css";

/** The demo's way to open the column (or a Bot's conversation) for a screenshot; nothing else sends it. */
export const DEMO_SIDE_EVENT = "bots-demo-side";

/** The child window's name; main/features/sideNotch.ts gives a window opened with it the side's shape. */
const SIDE_FRAME = "bots-side";

/** Copies the page's stylesheets into the child window, and keeps copying the ones added later (development). */
function mirrorStyles(child: Window) {
  const copy = (node: Node) => {
    if (node instanceof HTMLStyleElement) child.document.head.appendChild(node.cloneNode(true));
    else if (node instanceof HTMLLinkElement && node.rel === "stylesheet") {
      const l = child.document.createElement("link"); l.rel = "stylesheet"; l.href = node.href; child.document.head.appendChild(l);
    }
  };
  document.head.querySelectorAll("style, link[rel=stylesheet]").forEach(copy);
  const watch = new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach(copy)));
  watch.observe(document.head, { childList: true });
  return () => watch.disconnect();
}

/** Mounted once by App: opens the side window while Ajustes › Avisos has it on and someone is signed in. */
export function SideNotchHost() {
  const [settings, setSettings] = useState(sideSettings);
  useEffect(() => {
    const changed = () => setSettings(sideSettings());
    window.addEventListener(SIDE_EVENT, changed);
    return () => window.removeEventListener(SIDE_EVENT, changed);
  }, []);
  const signedIn = useApp((s) => !!s.me);
  const wanted = settings.mode === "side" && signedIn;
  const [child, setChild] = useState<Window | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const w = window.open("about:blank", SIDE_FRAME);
    if (!w) return;
    const d = w.document;
    d.title = "Bots";
    const meta = d.createElement("meta"); meta.setAttribute("charset", "utf-8"); d.head.appendChild(meta);
    d.documentElement.classList.add("side-doc");
    d.documentElement.dataset.theme = "dark";   // black like the notch, in any appearance
    const font = getComputedStyle(document.documentElement).getPropertyValue("--font-sans");
    if (font) d.documentElement.style.setProperty("--font-sans", font);
    d.body.classList.add("side-body");
    const stop = mirrorStyles(w);
    if (activeLanguage(pref("language"), navigator.language) === "en") startScreenTranslation(d.body);
    w.addEventListener("beforeunload", () => { stop(); setChild((c) => (c === w ? null : c)); });
    setChild(w);
    return () => { stop(); setChild(null); try { w.close(); } catch { /* already gone */ } };
  }, [wanted]);
  const left = settings.edge === "left";
  useEffect(() => {
    if (child) void native.call("side:configure", { left, tops: settings.top }).catch(() => {});
  }, [child, left, settings.top.left, settings.top.right]);
  if (!child) return null;
  return createPortal(<SideNotch key={left ? "left" : "right"} left={left} win={child} />, child.document.body);
}

/** The Bots working now, longest first (a Bot's own first run, its hello, doesn't count; IslandState.working). */
function workingRuns(s: AppState): RunRow[] {
  const at = (r: RunRow) => r.started_at ?? r.created_at;
  return Object.values(s.runs).filter((r) => r.status === "running" && !r.intro && !!s.bots[r.bot_id] && !waitingForTeamRead(s, r))
    .sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0));
}

type Actions = {
  talk: (id: string) => void;
  endTalk: () => void;
  /** A field here was clicked: the window takes the keyboard (it never does otherwise). */
  wantKeys: () => void;
  openApp: (conversationId: string | null, at?: string) => void;
};

function SideNotch({ left, win }: { left: boolean; win: Window }) {
  // Redrawn when what it reads changes (waitingForYou makes new rows each time).
  useApp(useShallow((s) => [s.messages, s.questions, s.approvals, s.bots, s.conversations, s.runs, s.primaryBotId, s.listOrder]));
  const s = useApp.getState();
  const waiting = waitingForYou(s);
  const working = workingRuns(s);
  const now: BotsNow = {
    waiting: waiting.map((w) => w.message.author_bot_id).filter((id): id is string => !!id),
    working: working.map((r) => r.bot_id),
    list: sidebar(s).filter((i) => i.kind === "direct" && i.bots[0] && !i.bots[0].hidden).map((i) => i.bots[0].id),
    primary: s.primaryBotId,
    exists: (id) => !!s.bots[id],
  };
  const bots = shownBots(now);

  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [chat, setChat] = useState<string | null>(null);
  const live = useRef({ open, hover, chat, bots, left });
  live.current = { open, hover, chat, bots, left };
  const focused = useRef(false);
  const dragging = useRef(false);
  const interactive = useRef(false);
  const foldTimer = useRef<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  /** Opened by the demo for a screenshot (BOTS_DEMO_ROUTE=side:open | side:<bot>): it stays open without the mouse. */
  const held = useRef(false);
  useEffect(() => {
    const show = (e: Event) => {
      const id = (e as CustomEvent<string | null>).detail;
      held.current = true;
      setOpen(true); setHover(id ?? live.current.bots[0] ?? null); setChat(id);
    };
    window.addEventListener(DEMO_SIDE_EVENT, show);
    return () => window.removeEventListener(DEMO_SIDE_EVENT, show);
  }, []);

  // The child's own timers and observer: this page may be hidden in the tray, and its timers are slowed then.
  const setInteractive = (on: boolean) => {
    if (interactive.current === on) return;
    interactive.current = on;
    void native.call("side:interactive", on).catch(() => {});
  };
  const clearFold = () => { if (foldTimer.current != null) { win.clearTimeout(foldTimer.current); foldTimer.current = null; } };
  const giveKeysBack = () => { if (focused.current) { focused.current = false; void native.call("side:focus", false).catch(() => {}); } };
  const fold = () => {
    clearFold();
    setOpen(false); setHover(null); setChat(null);
    giveKeysBack();
    setInteractive(false);
  };
  // Folds 0.3 s after the mouse leaves, unless you're typing here.
  const startFold = () => {
    if (foldTimer.current != null || held.current) return;
    foldTimer.current = win.setTimeout(() => { foldTimer.current = null; if (!focused.current && !dragging.current) fold(); }, FOLD_AFTER);
  };

  const actions: Actions = {
    talk: (id) => {
      clearFold();
      setOpen(true); setHover(id); setChat(id);
      focused.current = true;
      void native.call("side:focus", true).catch(() => {});
    },
    endTalk: () => { setChat(null); giveKeysBack(); },
    wantKeys: () => { if (!focused.current) { focused.current = true; void native.call("side:focus", true).catch(() => {}); } },
    openApp: (conversationId, at) => {
      if (at) useApp.setState({ jumpRequest: { messageId: at, at: Date.now() } });
      if (conversationId) select(conversationId);
      void native.app.show();
      fold();
    },
  };
  const act = useRef(actions);
  act.current = actions;

  // Where the mouse is (from the main process, while it's near): opens, picks the Bot under it, folds.
  useEffect(() => on("side:pointer", (msg: (Pt & Size) | null) => {
    const L = live.current;
    const p: Pt | null = msg ? { x: msg.x, y: msg.y } : null;
    const size: Size = msg ? { width: msg.width, height: msg.height } : { width: 0, height: 0 };
    if (!L.open) {
      setInteractive(false);
      if (nearPill(p, size) && L.bots.length) { clearFold(); setOpen(true); setHover(null); }
      return;
    }
    const el = p ? win.document.elementFromPoint(p.x, p.y) : null;
    const onShape = !!el?.closest("[data-side-hit]");
    setInteractive(onShape || dragging.current);
    const col = onColumn(p, size, L.left);
    if (col || onShape || insideWindow(p, size)) clearFold(); else startFold();
    // A conversation open stays on its Bot: passing over the others doesn't switch it.
    if (!L.chat && col && p) {
      const i = hoverIndex(p.y, L.bots.length);
      if (i != null && L.bots[i] !== L.hover) setHover(L.bots[i]);
    }
  }), [win]);

  // The page still gets the mouse's moves while clicks pass through (forwarded): take them at once over a button,
  // not on the next look from the main process.
  useEffect(() => {
    const move = (e: MouseEvent) => {
      if (!live.current.open) return;
      const t = e.target as Element | null;
      setInteractive(!!t?.closest?.("[data-side-hit]") || dragging.current);
    };
    win.addEventListener("mousemove", move);
    return () => win.removeEventListener("mousemove", move);
  }, [win]);

  // A click in another app while you were typing here folds it (clickedElsewhere); a question's field just lets go.
  useEffect(() => on("side:blur", () => {
    const was = focused.current;
    focused.current = false;
    void native.call("side:focus", false).catch(() => {});
    if (live.current.chat) fold();
    else if (was) startFold();
  }), [win]);

  // Esc goes back from the conversation to the Bot's bubble.
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && live.current.chat) { e.preventDefault(); act.current.endTalk(); } };
    win.addEventListener("keydown", key);
    return () => win.removeEventListener("keydown", key);
  }, [win]);

  // As big as what's drawn: the window follows.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) void native.call("side:fit", { width: Math.ceil(r.width), height: Math.ceil(r.height) }).catch(() => {});
    };
    fit();
    const RO = (win as unknown as typeof globalThis).ResizeObserver ?? ResizeObserver;
    const ro = new RO(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [win]);

  // Nobody left to show: fold.
  useEffect(() => { if (open && !bots.length) fold(); }, [open, bots.length]);
  // The hovered Bot left the column (it stopped waiting and isn't among the five any more).
  useEffect(() => { if (hover && !bots.includes(hover) && hover !== chat) setHover(null); }, [hover, bots.join(","), chat]);
  useEffect(() => () => { clearFold(); }, []);

  // Alt-drag moves the column along its edge; each edge remembers where it was left.
  const onColumnDown = (e: ReactMouseEvent) => {
    if (!e.altKey || e.button !== 0) return;
    e.preventDefault();
    dragging.current = true;
    void native.call("side:dragStart").catch(() => {});
    const move = () => void native.call("side:dragMove").catch(() => {});
    const up = () => {
      dragging.current = false;
      win.removeEventListener("mousemove", move);
      win.removeEventListener("mouseup", up);
      void native.call<SideSettings["top"]>("side:dragEnd").then((t) => { if (t) setSideTops(t); }).catch(() => {});
    };
    win.addEventListener("mousemove", move);
    win.addEventListener("mouseup", up);
  };

  const pill = pillState(waiting.length, working.length);
  const index = hover ? Math.max(0, bots.indexOf(hover)) : 0;
  const chatting = chat != null && chat === hover;
  const place = bubblePlacement(index, chatting);
  const colHeight = columnHeight(bots.length);

  const column = (
    <div className="side-column" data-side-hit onMouseDown={onColumnDown} style={{ height: colHeight }}>
      <svg className="side-column-bg" width={COLUMN_WIDTH} height={colHeight} viewBox={`0 0 ${COLUMN_WIDTH} ${colHeight}`} aria-hidden>
        <path d={sideColumnPath(COLUMN_WIDTH, colHeight)} fill="#000" />
      </svg>
      {bots.map((id, n) => {
        const state = ringState(id, now);
        const name = s.bots[id]?.name ?? "Bot";
        return (
          <button key={id} type="button" className="side-bot" style={{ animationDelay: `${Math.min(n * 45, 180)}ms` }}
            aria-label={`${name} ${state === "waiting" ? "esperando você" : state === "idle" ? "livre" : "trabalhando"}`} title="Abre a conversa aqui"
            onClick={(e) => { if (!e.altKey) actions.talk(id); }}>
            <BotRing seed={s.bots[id]?.avatar_seed ?? "x"} state={state} lifted={hover === id} />
            <span className="side-name" data-no-i18n>{name}</span>
          </button>
        );
      })}
    </div>
  );

  const bubble = hover && (
    <div style={{ paddingTop: place.top }}>
      <div className="side-bubble-row" key={chatting ? "chat" : hover}>
        {left && <Tail top={place.tail} />}
        <div className="side-bubble" data-side-hit style={{ width: chatting ? CHAT_WIDTH : BUBBLE_WIDTH }}>
          {chatting
            ? <SideChat botId={hover} actions={actions} />
            : <HoverCard id={hover} waiting={waiting} working={working} actions={actions} win={win} />}
        </div>
        {!left && <Tail top={place.tail} />}
      </div>
    </div>
  );

  return (
    <div ref={root} className={`side-root ${left ? "left" : "right"}`}>
      {!open
        ? <div className={`side-pill ${pill}`} role="img" aria-label={PILL_LABEL[pill]}><i /></div>
        : left ? <>{column}{bubble}</> : <>{bubble}{column}</>}
    </div>
  );
}

function Tail({ top }: { top: number }) {
  return (
    <svg className="side-tail" data-side-hit width={TAIL.width} height={TAIL.height} viewBox={`0 0 ${TAIL.width} ${TAIL.height}`} style={{ marginTop: top }} aria-hidden>
      <path d={bubbleTailPath()} fill="#000" />
    </svg>
  );
}

/** A Bot in the column: its mascot in a ring, like Codenotch's usage rings (BotRing). */
function BotRing({ seed, state, lifted }: { seed: string; state: RingState; lifted: boolean }) {
  return (
    <span className={`side-ring${lifted ? " lifted" : ""}`}>
      <svg className="ring-art" width={42} height={42} viewBox="0 0 42 42" aria-hidden>
        <circle className="track" cx={21} cy={21} r={19} />
        {state === "waiting" && <circle className="amber" cx={21} cy={21} r={19} />}
        {state === "working" && <circle className="arc" cx={21} cy={21} r={19} pathLength={100} strokeDasharray="32 100" />}
      </svg>
      <Mascot seed={seed} size={26} blinks={state === "idle"} />
    </span>
  );
}

/** The hovered Bot's bubble: its request, its work, or that it's free; and the line to answer it. */
function HoverCard({ id, waiting, working, actions, win }: { id: string; waiting: Waiting[]; working: RunRow[]; actions: Actions; win: Window }) {
  const name = useApp((s) => s.bots[id]?.name ?? "o Bot");
  const w = waiting.find((x) => x.message.author_bot_id === id);
  const runs = working.filter((r) => r.bot_id === id);
  return (
    <>
      {w ? <Request w={w} actions={actions} /> : runs.length ? <WorkingList runs={runs} actions={actions} win={win} /> : <IdleLine id={id} />}
      <button type="button" className="side-hint" onClick={() => actions.talk(id)} aria-label={`Responder a ${name}`}>
        <span>Responder a {name}…</span>
        <Icon name="text.bubble" size={13} weight="medium" />
      </button>
    </>
  );
}

const ASKS: Record<Waiting["kind"], string> = { approval: "pede sua aprovação", takeover: "precisa das suas mãos", question: "tem uma pergunta" };

/** One request: who asks, what, and the buttons (the island's `request`). */
function Request({ w, actions }: { w: Waiting; actions: Actions }) {
  const bot = useApp((s) => s.bots[w.message.author_bot_id ?? ""]);
  const a = useApp((s) => (w.kind === "approval" ? approval(s, w.message) : null));
  const q = useApp((s) => (w.kind === "question" ? question(s, w.message) : null));
  const openHere = () => actions.openApp(w.message.conversation_id, w.message.id);
  const command = typeof a?.payload?.command === "string" ? a.payload.command.trim() : "";
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="side-head">
        <Mascot seed={bot?.avatar_seed ?? "x"} size={34} blinks />
        <div className="col" style={{ gap: 1 }}>
          <span className="side-title" data-no-i18n>{bot?.name ?? "Bot"}</span>
          <span className="side-asks">{ASKS[w.kind]}</span>
        </div>
      </div>
      {a ? (
        <>
          <div className="side-body-text" data-no-i18n>{w.message.body}</div>
          {command && <div className="side-command" data-no-i18n aria-label={`Comando: ${command}`}>{command}</div>}
          {/* Only a command you can read here is allowed here; a dangerous one is decided in the conversation. */}
          <div className="side-buttons">
            <SideButton title="Negar" style="quiet" onClick={() => void decide(a, false)} />
            {command && !isDangerous(command, w.message.body)
              ? <SideButton title="Permitir" style="go" onClick={() => void decide(a, true)} />
              : <SideButton title="Ver na conversa" style="primary" onClick={openHere} />}
          </div>
        </>
      ) : q ? (
        <>
          <div className="side-body-text" data-no-i18n>{q.prompt || w.message.body}</div>
          {!optionsHere(q.options.length, w.message.payload?.multiple === true)
            ? <SideButton title="Escolher na conversa" style="primary" onClick={openHere} />
            : (
              <>
                {q.options.length > 0 && <div className="side-options">{q.options.map((o) => <SideButton key={o} title={o} style="quiet" leading onClick={() => void answer(q, o)} />)}</div>}
                {(q.allow_custom || q.options.length === 0) && <SideField placeholder="Responder…" onFocus={actions.wantKeys} onSend={(t) => void answer(q, t)} />}
              </>
            )}
        </>
      ) : (
        <>
          <div className="side-body-text" data-no-i18n>{w.message.body}</div>
          <SideButton title="Abrir a conversa" style="primary" onClick={openHere} />
        </>
      )}
    </div>
  );
}

/** Who's working: one row each (this Bot's runs), a click opens the chat in the app. */
function WorkingList({ runs, actions, win }: { runs: RunRow[]; actions: Actions; win: Window }) {
  const bots = useApp((s) => s.bots);
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = win.setInterval(() => setNow(Date.now()), 30_000); return () => win.clearInterval(t); }, [win]);
  return (
    <div className="side-working">
      {runs.slice(0, 4).map((r) => {
        const bot = bots[r.bot_id];
        if (!bot) return null;
        return (
          <button key={r.id} type="button" className="side-working-row" onClick={() => actions.openApp(r.conversation_id)}>
            <Mascot seed={bot.avatar_seed} size={28} working />
            <span className="col grow" style={{ gap: 1 }}>
              <span className="side-title" style={{ fontSize: 14 }} data-no-i18n>{bot.name}</span>
              <span className="side-sub">{workingFor(now - Date.parse(r.started_at ?? r.created_at))}</span>
            </span>
            <Icon name="chevron.right" size={11} weight="semibold" color="rgba(255,255,255,0.35)" />
          </button>
        );
      })}
      {runs.length > 4 && <span className="side-more">e mais {runs.length - 4}</span>}
    </div>
  );
}

/** A Bot with nothing on: who it is and that it's free. */
function IdleLine({ id }: { id: string }) {
  const bot = useApp((s) => s.bots[id]);
  const label = bot?.label?.trim();
  return (
    <div className="col" style={{ gap: 4 }}>
      <span className="side-title" data-no-i18n>{bot?.name ?? "Bot"}</span>
      <span className="side-sub">{label ? `${label} · livre` : "Livre"}</span>
    </div>
  );
}

/** The conversation in the bubble: its last messages, what it's doing, and a field to answer (IslandChat). */
function SideChat({ botId, actions }: { botId: string; actions: Actions }) {
  useApp(useShallow((s) => [s.messages, s.runs, s.bots, s.conversations]));
  const s = useApp.getState();
  const bot = s.bots[botId];
  const name = bot?.name ?? "o Bot";
  const conv = memberItem(s, botId)?.id ?? null;
  const lines = conv ? chatLines(thread(s, conv)) : [];
  const run = conv ? activeRun(s, botId, conv) : null;
  const doing = run ? doingLine(activity(s, run, conv!)) : null;
  const list = useRef<HTMLDivElement>(null);
  const last = lines[lines.length - 1]?.id;
  useLayoutEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [last, !!doing]);
  return (
    <div className="side-chat">
      <div className="side-chat-head">
        <button type="button" className="side-icon-btn" style={{ width: 22, height: 22 }} aria-label="Todos os Bots" onClick={actions.endTalk}>
          <Icon name="chevron.left" size={12} weight="semibold" />
        </button>
        <Mascot seed={bot?.avatar_seed ?? "x"} size={22} blinks working={!!run} />
        <span className="side-title grow" style={{ fontSize: 14 }} data-no-i18n>{bot?.name ?? "Bot"}</span>
        <button type="button" className="side-icon-btn" aria-label="Abrir no Bots" title="Abrir no Bots" onClick={() => actions.openApp(conv)}>
          <Icon name="arrow.up.forward.app" size={14} weight="semibold" />
        </button>
      </div>
      <div className="side-lines" ref={list}>
        {lines.length === 0 && <span className="side-empty">Diga oi para {name}.</span>}
        {lines.map((m) => (
          <div key={m.id} className={`side-line ${m.author_kind === "user" ? "mine" : "theirs"}`} data-no-i18n>{plainText(m.body)}</div>
        ))}
        {doing && <span className="side-doing">{doing}</span>}
      </div>
      <SideField placeholder={`Mensagem para ${name}…`} autoFocus onFocus={actions.wantKeys} onCancel={actions.endTalk}
        onSend={(t) => { if (conv) void send(conv, t); }} />
    </div>
  );
}

/** The bubble's field: a dark capsule, Enter sends, Esc goes back. */
function SideField({ placeholder, autoFocus, onFocus, onCancel, onSend }: {
  placeholder: string; autoFocus?: boolean; onFocus: () => void; onCancel?: () => void; onSend: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // After the window has taken the keyboard (talk), or the focus goes nowhere.
  useEffect(() => {
    if (!autoFocus) return;
    const view = input.current?.ownerDocument.defaultView;
    const t = view?.setTimeout(() => input.current?.focus(), 120);
    return () => { if (t != null) view?.clearTimeout(t); };
  }, [autoFocus]);
  const go = () => { const t = text.trim(); if (!t) return; onSend(t); setText(""); };
  return (
    <div className="side-field">
      <input ref={input} value={text} placeholder={placeholder} spellCheck aria-label={placeholder}
        onMouseDown={onFocus} onFocus={onFocus}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); go(); }
          else if (e.key === "Escape" && onCancel) { e.preventDefault(); e.stopPropagation(); onCancel(); }
        }} />
      {text.trim() !== "" && (
        <button type="button" className="side-send" aria-label="Enviar" onClick={go}><Icon name="arrow.up" size={12} weight="bold" color="#000" /></button>
      )}
    </div>
  );
}

function SideButton({ title, style, leading, onClick }: { title: string; style: "go" | "quiet" | "primary"; leading?: boolean; onClick: () => void }) {
  return <button type="button" className={`side-btn ${style}${leading ? " leading" : ""}`} title={title} onClick={onClick}><span>{title}</span></button>;
}
