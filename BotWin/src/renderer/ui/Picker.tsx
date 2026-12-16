// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The picker with a search (lib/picker.ts): a solid popover of 320 with the search on top ("Buscar entre 21 Bots",
// "4 de 21" as you type), rows with a face or logo, the name and one line of what it does, in sections, at most 360
// tall with scrolling, ↑ ↓ and Enter without the mouse (Iago's redesign, approved by Alex 26/10).
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { pickSections, pickCount, moveHighlight, type PickItem } from "../lib/picker.ts";
import { Popover } from "./kit.tsx";
import { Icon } from "./Icon.tsx";
import "./picker.css";

export function SearchPicker<T extends PickItem>({ anchor, items, order, noun, footer, current, mark = "plus", leading, onPick, onClose, align = "start" }: {
  anchor: DOMRect; items: T[]; order?: Array<string | null>; noun: string; footer?: string | null; current?: string | null;
  /** On the highlighted row: ⊕ when it adds (Adicionar Bot), ✓ on the current one when it chooses (Líder, Motor). */
  mark?: "plus" | "check"; leading?: (item: T) => ReactNode; onPick: (item: T) => void; onClose: () => void; align?: "start" | "end" | "center";
}) {
  const [query, setQuery] = useState("");
  const { sections, count } = useMemo(() => pickSections(items, query, order), [items, query, order]);
  const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const [at, setAt] = useState(() => Math.max(0, flat.findIndex((i) => i.id === current)));
  useEffect(() => { setAt(0); }, [query]);
  const list = useRef<HTMLDivElement>(null);
  // The highlighted row stays in view as the arrows move it.
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-index="${at}"]`)?.scrollIntoView({ block: "nearest" }); }, [at]);
  const pick = (i: T | undefined) => { if (i) { onClose(); onPick(i); } };
  let index = -1;
  return (
    <Popover anchor={anchor} onClose={onClose} align={align}>
      <div className="search-picker" role="dialog" aria-label={`Escolher entre ${items.length} ${noun}`}>
        <label className="search-picker-field">
          <Icon name="magnifyingglass" size={12} color="var(--text-muted)" />
          <input autoFocus value={query} placeholder={`Buscar entre ${items.length} ${noun}`} aria-label={`Buscar entre ${items.length} ${noun}`}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setAt((a) => moveHighlight(a, 1, flat.length)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setAt((a) => moveHighlight(a, -1, flat.length)); }
              else if (e.key === "Enter") { e.preventDefault(); pick(flat[at]); }
            }} />
          {query.trim() && <span className="t-caption subtle search-picker-count">{pickCount(count, items.length, query)}</span>}
        </label>
        <div className="search-picker-list" ref={list} role="listbox">
          {!flat.length && <div className="t-small muted" style={{ padding: "10px 12px" }}>Nada com “{query.trim()}”.</div>}
          {sections.map((s) => (
            <div key={s.title ?? "-"} className="col" role="group" aria-label={s.title ?? undefined}>
              {s.title && <div className="search-picker-section">{s.title}</div>}
              {s.items.map((item) => {
                const i = ++index;
                const on = i === at;
                return (
                  <button key={item.id} type="button" role="option" aria-selected={item.id === current} data-index={i}
                    className={`search-picker-row${on ? " on" : ""}`} onMouseEnter={() => setAt(i)} onClick={() => pick(item)}>
                    {leading?.(item)}
                    <span className="col grow" style={{ minWidth: 0, gap: 0 }}>
                      <span className="search-picker-title one-line">{item.title}</span>
                      {item.detail && <span className="search-picker-detail one-line">{item.detail}</span>}
                    </span>
                    {mark === "check" ? item.id === current && <Icon name="checkmark" size={12} weight="semibold" color="var(--accent-ink)" />
                      : on && <Icon name="plus.circle" size={14} color="var(--accent-ink)" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        {footer && <div className="search-picker-footer t-caption">{footer}</div>}
      </div>
    </Popover>
  );
}

/** A choice in a row (Líder, Motor, Modelo, Reserva): the current one with a chevron, the picker on click. */
export function PickerButton<T extends PickItem>({ value, label, disabled, ...picker }: {
  value: string | null; label: string; disabled?: boolean; items: T[]; order?: Array<string | null>; noun: string;
  leading?: (item: T) => ReactNode; onPick: (item: T) => void; align?: "start" | "end" | "center";
}) {
  const [open, setOpen] = useState<DOMRect | null>(null);
  return (
    <>
      <button type="button" className="choice" disabled={disabled} onClick={(e) => setOpen((e.currentTarget as HTMLElement).getBoundingClientRect())}>
        <span className="t-small one-line">{label}</span>
        <Icon name="chevron.down" size={9} weight="semibold" color="var(--text-muted)" />
      </button>
      {open && <SearchPicker {...picker} anchor={open} current={value} mark="check" align={picker.align ?? "end"} onClose={() => setOpen(null)} />}
    </>
  );
}
