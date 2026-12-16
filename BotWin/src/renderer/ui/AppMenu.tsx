// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The app's own context menu (AppMenu.swift, spec/screens-3.md §24): opened with showMenu(items)
// or by right-clicking anything wrapped in onContextMenu={menuHandler(() => items)}.
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as RMouseEvent } from "react";
import { createPortal } from "react-dom";
import { useApp, closeMenu, showMenu, type MenuItem } from "../lib/store.ts";
import { Icon } from "./Icon.tsx";
import { useEscape } from "./kit.tsx";

/** onContextMenu handler that opens the app menu at the pointer. */
export const menuHandler = (items: () => MenuItem[]) => (e: RMouseEvent) => {
  e.preventDefault();
  e.stopPropagation();
  showMenu(items(), { x: e.clientX, y: e.clientY });
};

export function AppMenuLayer() {
  const live = useApp((s) => s.appMenu);
  // The menu fades out in --fast whichever way it closed (a pick, Esc, a click outside; AppMenu.swift closeMenu):
  // its last items stay drawn that long, taking no click. A new menu opened meanwhile takes their place at once.
  const [shown, setShown] = useState({ menu: live, n: 0 });
  if (live && shown.menu !== live) setShown({ menu: live, n: shown.n + 1 }); // n: each menu starts as a new card
  useEffect(() => {
    if (live || !shown.menu) return;
    const t = setTimeout(() => setShown((s) => ({ ...s, menu: null })), window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 120);
    return () => clearTimeout(t);
  }, [live, shown.menu]);
  useEscape(live ? closeMenu : null);
  const menu = live ?? shown.menu;
  if (!menu) return null;
  return createPortal(
    <div className="popover-catch" data-closing={live ? undefined : ""} onMouseDown={(e) => { if (e.target === e.currentTarget) closeMenu(); }} onContextMenu={(e) => { e.preventDefault(); closeMenu(); }}>
      <MenuCard key={shown.n} items={menu.items} x={menu.x + 4} y={menu.y + 4} />
    </div>, document.body);
}

function MenuCard({ items, x, y, anchorRight }: { items: MenuItem[]; x: number; y: number; anchorRight?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y, ready: false });
  const [sub, setSub] = useState<{ index: number; rect: DOMRect } | null>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current!;
    const w = el.offsetWidth, h = el.offsetHeight;
    let left = x, top = y;
    if (anchorRight !== undefined && left + w > window.innerWidth - 8) left = anchorRight - w;
    if (top + h > window.innerHeight - 12) top = Math.max(12, y - h - 8);
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    setPos({ left, top, ready: true });
  }, [x, y]);
  useEffect(() => () => clearTimeout(leaveTimer.current), []);
  return (
    <div ref={ref} className="menu-card app-menu" style={{ position: "fixed", left: pos.left, top: pos.top, visibility: pos.ready ? "visible" : "hidden" }}
      onMouseLeave={() => { leaveTimer.current = setTimeout(() => setSub(null), 180); }} onMouseEnter={() => clearTimeout(leaveTimer.current)}>
      {items.map((it, i) => {
        if (it.kind === "divider") return <div key={i} className="menu-divider" />;
        if (it.kind === "custom") return <div key={i}>{it.render() as never}</div>;
        const isSub = it.kind === "submenu";
        return (
          <button key={i} type="button" className={`menu-row${"destructive" in it && it.destructive ? " destructive" : ""}${sub?.index === i ? " hover" : ""}`}
            disabled={"disabled" in it && it.disabled}
            onMouseEnter={(e) => { clearTimeout(leaveTimer.current); setSub(isSub ? { index: i, rect: (e.currentTarget as HTMLElement).getBoundingClientRect() } : null); }}
            onClick={() => { if (isSub) return; closeMenu(); (it as { action: () => void }).action(); }}>
            <span className="menu-icon">{it.icon && <Icon name={it.icon} size={15} />}</span>
            <span className="grow one-line">{it.title}</span>
            {it.kind === "detail" && <span className="t-small muted" style={{ marginLeft: 8 }}>{it.value}</span>}
            {(isSub || it.kind === "detail") && <Icon name="chevron.right" size={11} weight="semibold" color="var(--text-muted)" style={{ marginLeft: 6 }} />}
          </button>
        );
      })}
      {sub && items[sub.index]?.kind === "submenu" && (
        <MenuCard items={(items[sub.index] as { items: MenuItem[] }).items} x={sub.rect.right + 2} y={sub.rect.top - 2} anchorRight={sub.rect.left - 2} />
      )}
    </div>
  );
}

/** The 6-emoji row at the top of a Bot message's menu. */
export const REACTIONS = ["👍", "❤️", "😂", "🎉", "👀", "🙏"];
export function ReactionsRow({ onPick }: { onPick: (e: string) => void }) {
  return (
    <div className="row" style={{ padding: "2px 4px", gap: 2 }}>
      {REACTIONS.map((e) => <button key={e} type="button" className="reaction-cell" onClick={() => { closeMenu(); onPick(e); }}>{e}</button>)}
    </div>
  );
}
