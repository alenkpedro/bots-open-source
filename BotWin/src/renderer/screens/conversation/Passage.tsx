// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A passage selected in a Bot's message (ConversationView.swift PassageBar, BotKitUI SelectionBar.swift `.message`):
// once the mouse lets go, a small pill under the passage's last line, centred on it, inside the chat (above it near
// the composer): your own question, Explicar, or Perguntar sobre isso. Each goes to the chat quoting the passage
// (Alex, 14/11). It follows the passage while the chat scrolls; Esc or a click elsewhere closes it.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useApp, send, requestQuote } from "../../lib/store.ts";
import type { MessageRow } from "../../lib/models.ts";
import { canReply } from "../../lib/derive.ts";
import { EXPLAIN_PASSAGE, messageHolding, passageBarAt } from "../../lib/conversation14.ts";
import type { SelectionAction } from "../../lib/pagesExtra.ts";
import { useEscape } from "../../ui/kit.tsx";
import { SelectionBar } from "../pages/SelectionBar.tsx";
import "../pages/pages.css";

type Picked = { text: string; message: MessageRow; range: Range; holder: HTMLElement | null };
type Spot = { centerX: number; top: number; bottom: number };

export function PassageBar({ wrap, scroller, conversationId, msgs }: {
  wrap: RefObject<HTMLDivElement | null>; scroller: RefObject<HTMLDivElement | null>; conversationId: string; msgs: MessageRow[];
}) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [draft, setDraft] = useState("");
  const [size, setSize] = useState({ width: 0, height: 0 });
  const bar = useRef<HTMLDivElement>(null);
  const msgsRef = useRef(msgs);
  msgsRef.current = msgs;

  const close = () => { setPicked(null); setSpot(null); setDraft(""); };

  /** Where the passage is, in the chat area's coordinates (its first line's top, its last line's bottom). */
  const measure = (p: Picked | null) => {
    const area = wrap.current;
    if (!p || !area) { setSpot(null); return; }
    const a = area.getBoundingClientRect();
    const rects = [...p.range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    if (!rects.length) { setSpot(null); return; }
    const first = rects[0], last = rects[rects.length - 1];
    // One line: the passage's own middle; several: the middle of the message it's in.
    const oneLine = Math.abs(first.top - last.top) < 4;
    const h = p.holder?.getBoundingClientRect();
    const centerX = oneLine || !h ? (Math.min(...rects.map((r) => r.left)) + Math.max(...rects.map((r) => r.right))) / 2 : h.left + h.width / 2;
    setSpot({ centerX: centerX - a.left, top: first.top - a.top, bottom: last.bottom - a.top });
  };

  // Read the selection after the mouse lets go (or Shift/Ctrl with the keys changed it).
  useEffect(() => {
    const read = (target: EventTarget | null) => {
      if (target instanceof Node && bar.current?.contains(target)) return;
      setTimeout(() => {
        const sel = window.getSelection();
        const text = sel?.toString().trim() ?? "";
        const list = scroller.current;
        if (!sel || sel.isCollapsed || !text || !sel.rangeCount || !list) { close(); return; }
        const range = sel.getRangeAt(0);
        const node = range.commonAncestorContainer;
        const el = node instanceof HTMLElement ? node : node.parentElement;
        if (!el || !list.contains(el)) { close(); return; }
        const s = useApp.getState();
        const holder = el.closest<HTMLElement>("[id^='msg-']");
        const byPlace = holder ? s.messages[holder.id.slice(4)] : undefined;
        const message = byPlace && byPlace.author_kind === "bot" && canReply(byPlace) ? byPlace
          : holder ? null : messageHolding(text, msgsRef.current, (m) => canReply(m));
        if (!message) { close(); return; }
        const p = { text, message, range: range.cloneRange(), holder };
        setPicked(p);
        measure(p);
      }, 0);
    };
    const up = (e: MouseEvent) => { if (e.button === 0) read(e.target); };
    const key = (e: KeyboardEvent) => { if (e.shiftKey || e.ctrlKey || e.metaKey) read(e.target); };
    document.addEventListener("mouseup", up);
    document.addEventListener("keyup", key);
    return () => { document.removeEventListener("mouseup", up); document.removeEventListener("keyup", key); };
  }, []);

  // It follows the passage while the chat scrolls or the window changes size.
  useEffect(() => {
    if (!picked) return;
    const again = () => measure(picked);
    const list = scroller.current;
    list?.addEventListener("scroll", again, { passive: true });
    window.addEventListener("resize", again);
    return () => { list?.removeEventListener("scroll", again); window.removeEventListener("resize", again); };
  }, [picked]);
  useEffect(() => close(), [conversationId]);
  useLayoutEffect(() => {
    const el = bar.current;
    if (el && (el.offsetWidth !== size.width || el.offsetHeight !== size.height)) setSize({ width: el.offsetWidth, height: el.offsetHeight });
  });
  useEscape(picked ? close : null);

  if (!picked || !spot) return null;
  const area = wrap.current;
  const at = passageBarAt(spot, size, { width: area?.clientWidth ?? 0, height: area?.clientHeight ?? 0 });
  const done = () => { close(); window.getSelection()?.removeAllRanges(); };
  const act = (action: SelectionAction) => {
    if (action.kind === "ask") requestQuote(picked.message, picked.text);
    else if (action.kind === "custom") { if (!action.text.trim()) return; void send(conversationId, action.text.trim(), [], picked.message, picked.text); }
    else void send(conversationId, EXPLAIN_PASSAGE, [], picked.message, picked.text);
    done();
  };
  return (
    <div ref={bar} className="passage-bar"
      style={{ left: at.x, top: at.y, opacity: at.shown && size.width ? 1 : 0, pointerEvents: at.shown ? "auto" : "none" }}
      // A click on its buttons keeps the passage selected (the field takes focus as usual).
      onMouseDown={(e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); }}>
      <SelectionBar kind="message" phase={{ kind: "idle" }} draft={draft} setDraft={setDraft} onAction={act} onClose={close} />
    </div>
  );
}
