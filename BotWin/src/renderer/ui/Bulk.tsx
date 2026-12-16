// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Acting on many rows at once, drawn (BotKitUI BulkSelection.swift; the logic is lib/bulk.ts): the selection
// circles and the picked row's tint, Ctrl-click and Shift-click, a rectangle dragged from the left margin, the
// header ("3 selecionadas", Esc), the actions under the list, and the notice with the pile of what went and
// Desfazer. One piece for every list: the list says which actions it has.
import { useEffect, useReducer, useRef, useState, type CSSProperties, type ReactNode, type MouseEvent as RMouseEvent } from "react";
import { BulkSelection, type BulkBatch } from "../lib/bulk.ts";
import { selectedLabel } from "../lib/shellExtra.ts";
import { Button, Popover } from "./kit.tsx";
import { Icon } from "./Icon.tsx";
import "./bulk.css";

/** Redraws the caller whenever the selection, the pile or the notice's clock change. */
export function useBulkState<ID>(bulk: BulkSelection<ID>) {
  const [, redraw] = useReducer((x: number) => x + 1, 0);
  useEffect(() => bulk.subscribe(redraw), [bulk]);
}

/**
 * A list's selection, kept for the life of the screen. Leaving the screen confirms what's waiting (the delete
 * happens then), as on the Mac. `keys`: Ctrl+A picks every row while picking, Esc stops, Ctrl+Z is Desfazer.
 */
export function useBulk<ID>(o: { keys?: boolean } = {}): BulkSelection<ID> {
  const ref = useRef<BulkSelection<ID> | null>(null);
  if (!ref.current) ref.current = new BulkSelection<ID>();
  const bulk = ref.current;
  useBulkState(bulk);
  useEffect(() => () => { void bulk.finishBatch(); }, [bulk]);
  useEffect(() => {
    if (o.keys === false) return;
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA");
    const h = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key.toLowerCase() === "z" && bulk.batch) { e.preventDefault(); bulk.undo(); return; }
      if (!bulk.active) return;
      if (ctrl && e.key.toLowerCase() === "a") { e.preventDefault(); bulk.selectAll(); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); bulk.clear(); }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [bulk, o.keys]);
  return bulk;
}

/** The selection circle: empty, or filled with the accent and a check. */
export function BulkCircle({ on, size = 16, onClick }: { on: boolean; size?: number; onClick?: (e: RMouseEvent) => void }) {
  return (
    <span className={`bulk-circle${on ? " on" : ""}`} style={{ width: size, height: size }} aria-hidden onClick={onClick}>
      {on && <Icon name="checkmark" size={size * 0.62} weight="bold" color="var(--on-accent)" />}
    </span>
  );
}

/**
 * A row that can be picked: its circle on hover (or only while picking with `hoverCircle={false}`, for a busy list
 * like the sidebar), Ctrl-click toggles, Shift-click a range. While picking, a click anywhere on the row picks it
 * and the row's own action (open the chat) doesn't run.
 */
export function BulkRow<ID>({ id, bulk, label, hoverCircle = true, children, className, style }: {
  id: ID; bulk: BulkSelection<ID>; label: string; hoverCircle?: boolean; children: ReactNode; className?: string; style?: CSSProperties;
}) {
  const [hover, setHover] = useState(false);
  const picked = bulk.isSelected(id);
  const circle = bulk.active || (hover && hoverCircle);
  const back = bulk.returning.get(id);
  return (
    <div className={`bulk-row${picked ? " picked" : ""}${back != null ? " returning" : ""} ${className ?? ""}`} data-bulk-key={String(id)}
      style={{ ...style, animationDelay: back != null ? `${back * 40}ms` : undefined }}
      aria-label={label} aria-selected={bulk.active ? picked : undefined}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onClickCapture={(e) => {
        const ctrl = e.ctrlKey || e.metaKey;
        if (ctrl) { e.preventDefault(); e.stopPropagation(); bulk.toggle(id); return; }
        if (e.shiftKey && (bulk.active || bulk.selected.size)) { e.preventDefault(); e.stopPropagation(); bulk.extend(id); return; }
        if (bulk.active) { e.preventDefault(); e.stopPropagation(); bulk.toggle(id); }
      }}>
      <span className={`bulk-slot${circle ? " shown" : ""}`}>
        {circle && <BulkCircle on={picked} onClick={(e) => { e.stopPropagation(); bulk.toggle(id); }} />}
      </span>
      <div className="grow">{children}</div>
    </div>
  );
}

/**
 * The list around the rows: a drag that starts in the left margin (where the circles are) draws a rectangle and
 * picks every row it touches, added to what was picked before. Keeps `bulk.order` from `order`.
 */
export function BulkList<ID>({ bulk, order, children, className, style, margin = 34, onContextMenu }: {
  bulk: BulkSelection<ID>; order: ID[]; children: ReactNode; className?: string; style?: CSSProperties; margin?: number;
  onContextMenu?: (e: RMouseEvent) => void;
}) {
  bulk.order = order;
  const ref = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const begin = (e: RMouseEvent) => {
    const box = ref.current;
    if (!box || e.button !== 0 || e.clientX - box.getBoundingClientRect().left > margin) return;
    const start = { x: e.clientX, y: e.clientY }, base = [...bulk.selected];
    let moved = false;
    const move = (m: MouseEvent) => {
      if (!moved && Math.hypot(m.clientX - start.x, m.clientY - start.y) < 6) return;
      moved = true;
      const b = box.getBoundingClientRect();
      const l = Math.min(start.x, m.clientX), r = Math.max(start.x, m.clientX), t = Math.min(start.y, m.clientY), bt = Math.max(start.y, m.clientY);
      setRect({ x: l - b.left + box.scrollLeft, y: t - b.top + box.scrollTop, w: r - l, h: bt - t });
      const hits: ID[] = [];
      box.querySelectorAll<HTMLElement>("[data-bulk-key]").forEach((el) => {
        const f = el.getBoundingClientRect();
        if (f.right < l || f.left > r || f.bottom < t || f.top > bt) return;
        const id = bulk.order.find((x) => String(x) === el.dataset.bulkKey);
        if (id !== undefined) hits.push(id);
      });
      bulk.start([...base, ...hits]);
    };
    const up = () => { setRect(null); window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  return (
    <div ref={ref} className={`bulk-list ${className ?? ""}`} style={style} onMouseDown={begin} onContextMenu={onContextMenu}>
      {children}
      {rect && <div className="bulk-rect" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />}
    </div>
  );
}

/** One action of a list ("Apagar 3", "Ocultar 3"), or a menu instead ("Mover para…": A fazer, Fazendo, Feito). */
export type BulkAction = { title: string; role?: "destroy" | "primary" | "plain"; run?: () => void; menu?: Array<{ label: string; run: () => void }> };

/** The list's header while picking: "3 selecionadas", the delete when there is one, and Esc. Otherwise the title, the count and Selecionar. */
export function BulkHeader<ID>({ bulk, title, count, destroy }: { bulk: BulkSelection<ID>; title: string; count: number; destroy?: BulkAction }) {
  useBulkState(bulk);
  if (bulk.active) {
    return (
      <div className="bulk-header row">
        <span className="t-body semibold one-line" aria-live="polite">{selectedLabel(bulk.selected.size)}</span>
        <span className="grow" />
        {destroy && bulk.selected.size > 0 && (
          <button type="button" className="bulk-destroy" onClick={destroy.run}>
            <Icon name="trash" size={12} weight="semibold" />{destroy.title}
          </button>
        )}
        <Button variant="ghost" size="sm" onClick={() => bulk.clear()} title="Parar de selecionar (Esc)">Esc</Button>
      </div>
    );
  }
  return (
    <div className="bulk-header row">
      <span className="t-body semibold">{title}</span>
      <span className="t-small subtle">{count}</span>
      <span className="grow" />
      {count > 1 && <Button variant="ghost" size="sm" onClick={() => bulk.start()}>Selecionar</Button>}
    </div>
  );
}

/** The actions under a list while picking, sharing the width. */
export function BulkActionBar<ID>({ bulk, actions }: { bulk: BulkSelection<ID>; actions: BulkAction[] }) {
  useBulkState(bulk);
  const [menu, setMenu] = useState<{ at: DOMRect; items: Array<{ label: string; run: () => void }> } | null>(null);
  if (!bulk.active) return null;
  const none = bulk.selected.size === 0;
  return (
    <div className="bulk-bar row">
      {actions.map((a) => {
        const off = none && (a.menu ? true : a.role !== "plain" && a.role !== undefined);
        return (
          <button key={a.title} type="button" disabled={off} className={`bulk-action ${a.role ?? "plain"}`}
            onClick={(e) => { if (a.menu) setMenu({ at: (e.currentTarget as HTMLElement).getBoundingClientRect(), items: a.menu }); else a.run?.(); }}>
            <span className="one-line">{a.title}</span>
          </button>
        );
      })}
      {menu && (
        <Popover anchor={menu.at} onClose={() => setMenu(null)} placement="above">
          <div className="menu-card" style={{ minWidth: 180 }}>
            {menu.items.map((i) => (
              <button key={i.label} type="button" className="menu-row" onClick={() => { setMenu(null); i.run(); }}>
                <span className="grow one-line" style={{ paddingLeft: 6 }}>{i.label}</span>
              </button>
            ))}
          </div>
        </Popover>
      )}
    </div>
  );
}

/**
 * "3 memórias apagadas · Desfazer ✕" over a pile of up to three cards of what went, with the time left as a thin
 * bar. Desfazer (or Ctrl+Z) puts them back; ✕ or the end of 8 s deletes. Paused under the pointer.
 */
export function UndoStackToast<ID>({ bulk }: { bulk: BulkSelection<ID> }) {
  useBulkState(bulk);
  const b = bulk.batch;
  if (b) return <Notice key={b.id} bulk={bulk} b={b} />;
  if (bulk.failure) return <div className="bulk-failure" role="alert">{bulk.failure}</div>;
  return null;
}

function Notice<ID>({ bulk, b }: { bulk: BulkSelection<ID>; b: BulkBatch<ID> }) {
  const pile = b.titles.slice(0, 3);
  return (
    <div className="bulk-notice" style={{ paddingBottom: pile.length * 6 }} role="status" aria-live="polite" aria-label={`${b.label}. Desfazer disponível`}
      onMouseEnter={() => { bulk.holding = true; }} onMouseLeave={() => { bulk.holding = false; }}>
      {pile.map((t, i) => (
        <div key={i} className="bulk-pile-card one-line" aria-hidden
          style={{ transform: `translateY(${(i + 1) * 6}px) scale(${0.97 ** (i + 1)})`, zIndex: 3 - i }}>{t}</div>
      )).reverse()}
      <div className="bulk-notice-bar">
        <div className="row" style={{ gap: 8, height: 44, padding: "0 12px" }}>
          <span className="t-small medium one-line grow">{b.label}</span>
          <button type="button" className="bulk-undo" onClick={() => bulk.undo()} title="Desfazer (Ctrl+Z)">Desfazer</button>
          <button type="button" className="bulk-close" aria-label={b.commit ? "Apagar agora" : "Fechar"} title={b.commit ? "Apagar agora" : "Fechar"}
            onClick={() => void bulk.finishBatch()}>
            <Icon name="xmark" size={11} weight="bold" />
          </button>
        </div>
        <div className="bulk-clock"><span style={{ width: `${Math.max(0, bulk.left) * 100}%` }} /></div>
      </div>
    </div>
  );
}
