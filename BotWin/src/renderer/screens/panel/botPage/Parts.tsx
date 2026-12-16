// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The pieces of a Bot's page (BotKitUI BotPage.swift): groups and rows, the state chip, the tabs that fold into
// "Mais", the top on the Bot's colour, the text that turns into a field, and the one bar to save. They know nothing
// of the store but what they're handed, like the Mac's.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { showMenu } from "../../../lib/store.ts";
import { chipInk, changesLabel, changesUnsaved, moreTitle, pickLayout, tabLayouts, type BotPageTab, type Chip, type DraftChange, type TabLayout } from "../../../lib/botPage.ts";
import { oneLine } from "../../../lib/text.ts";
import { Button, Popover } from "../../../ui/kit.tsx";
import { Icon } from "../../../ui/Icon.tsx";
import "./botPage.css";

// ── groups and rows ─────────────────────────────────────────────────────────

/** A state as a chip: an icon and a word on a sunken capsule, never a coloured dot alone. */
export function StateChip({ chip }: { chip: Chip }) {
  return (
    <span className={`bp-chip${chip.tone === "quiet" ? " quiet" : ""}`}>
      <Icon name={chip.symbol} size={9} weight="bold" color={chipInk(chip.tone)} />
      <span className="one-line">{chip.text}</span>
    </span>
  );
}

/**
 * A section of the page: its name small above (and a count or a link on the right), its rows in one card with a
 * hairline between them.
 */
export function PageGroup({ title, count, link, onLink, children }: { title: string; count?: number; link?: string | null; onLink?: () => void; children: ReactNode }) {
  return (
    <section className="col bp-group">
      <div className="row bp-group-head">
        <h3 className="bp-group-title">{title}</h3>
        {/* The one "esperando você" look: warning with the page's ink. */}
        {count != null && count > 0 && <span className="bp-count">{count}</span>}
        <span className="grow" />
        {link && onLink && <button type="button" className="bp-link" onClick={onLink}>{link}</button>}
      </div>
      <div className="bp-card">{children}</div>
    </section>
  );
}

/** One row of a page group: an icon on a tile, the title and a line under it, then a value, a chip or a chevron. */
export function PageRow({ icon, title, detail, value, chip, tint, onClick }: {
  icon: string; title: string; detail?: string | null; value?: string | null; chip?: Chip | null; tint?: string; onClick?: () => void;
}) {
  const body = (
    <>
      <span className="bp-row-icon" style={tint ? { background: `color-mix(in srgb, ${tint} 16%, transparent)` } : undefined}>
        <Icon name={icon} size={12} weight="semibold" color={tint ?? "var(--text)"} />
      </span>
      {/* Side by side when the value or chip fits next to a readable title; else under it (a narrow panel, a long brain name). */}
      <span className="bp-row-main">
        <span className="col bp-row-text">
          <span className="bp-row-title">{title}</span>
          {detail && <span className="bp-row-detail one-line">{detail}</span>}
        </span>
        {(value || chip) && (
          <span className="bp-row-trail">
            {value && <span className="bp-row-value">{value}</span>}
            {chip && <StateChip chip={chip} />}
          </span>
        )}
      </span>
      {onClick && <Icon name="chevron.right" size={10} weight="semibold" color="var(--text-subtle)" />}
    </>
  );
  return onClick
    ? <button type="button" className="bp-row action" onClick={onClick}>{body}</button>
    : <div className="bp-row">{body}</div>;
}

/** A line of text inside a group (an empty part says so in its card). */
export function PageNote({ children }: { children: ReactNode }) {
  return <div className="bp-note">{children}</div>;
}

// ── tabs ────────────────────────────────────────────────────────────────────

/**
 * The page's fixed tabs and, after them, "Mais" with the rest (a menu); with a page of "Mais" open, the pill says its
 * name. Narrower and narrower (BotPageTabs): at ease; sharing the width; the last tab moved into "Mais"; only then
 * sliding sideways. Each way is measured as it's drawn, so English and a bolder picked tab are measured too.
 */
export function PageTabs({ value, onChange }: { value: BotPageTab; onChange: (t: BotPageTab) => void }) {
  const [layouts] = useState(() => tabLayouts());
  const wrap = useRef<HTMLDivElement>(null);
  const probes = useRef<Array<HTMLDivElement | null>>([]);
  const [pick, setPick] = useState(0);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setPick(pickLayout(probes.current.map((p) => p?.scrollWidth ?? 0), el.clientWidth));
    measure();
    const o = new ResizeObserver(measure);
    o.observe(el);
    // The probes too: their words change size when the app turns them into English after drawing.
    for (const p of probes.current) if (p) o.observe(p);
    return () => o.disconnect();
  }, [value]);
  const scroll = pick >= layouts.length;
  return (
    <div ref={wrap} className={`bp-tabs-wrap${scroll ? " scroll" : ""}`}>
      <TabBar layout={layouts[scroll ? 0 : pick]} value={value} onChange={onChange} />
      {/* The ways it can be drawn, unseen, to know which fits (ViewThatFits). */}
      <div className="bp-tabs-probes" aria-hidden>
        {layouts.map((l, i) => <div key={i} ref={(el) => { probes.current[i] = el; }} className="bp-tabs-probe"><TabBar layout={l} value={value} probe /></div>)}
      </div>
    </div>
  );
}

function TabBar({ layout, value, onChange, probe }: { layout: TabLayout; value: BotPageTab; onChange?: (t: BotPageTab) => void; probe?: boolean }) {
  const picked = layout.more.find((t) => t.id === value);
  return (
    <div className={`bp-tabs${layout.shared ? " shared" : ""}`} role={probe ? undefined : "tablist"}>
      {layout.shown.map((t) => (
        <button key={t.id} type="button" role={probe ? undefined : "tab"} aria-selected={t.id === value} tabIndex={probe ? -1 : undefined}
          className={`bp-tab${t.id === value ? " on" : ""}`} onClick={() => onChange?.(t.id)}>{t.title}</button>
      ))}
      {layout.more.length > 0 && (
        <button type="button" tabIndex={probe ? -1 : undefined} className={`bp-tab bp-more${picked ? " on" : ""}`}
          aria-label={picked ? `Mais: ${picked.title}` : "Mais"} aria-haspopup="menu"
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            showMenu(layout.more.map((t) => ({ kind: "item" as const, icon: t.icon ?? "list.bullet.rectangle", title: t.title, action: () => onChange?.(t.id) })), { x: r.left, y: r.bottom + 4 });
          }}>
          <span>{moreTitle(layout.more, value)}</span><Icon name="chevron.down" size={8} weight="bold" />
        </button>
      )}
    </div>
  );
}

// ── the top ─────────────────────────────────────────────────────────────────

/**
 * The top of the page on a band of the Bot's colour: the mascot, the name and role, and Conversar. Narrow, Conversar
 * goes under the name instead of squeezing it.
 */
export function PageHero({ hue, avatar, titles, onChat, style }: { hue: string; avatar: ReactNode; titles: ReactNode; onChat?: (() => void) | null; style?: CSSProperties }) {
  return (
    <div className="bp-hero-wrap" style={style}>
      <div className={`bp-hero${onChat ? " with-chat" : ""}`} style={{ "--hue": hue } as CSSProperties}>
        <div className="bp-hero-avatar">{avatar}</div>
        <div className="col bp-hero-titles">{titles}</div>
        {onChat && (
          <div className="bp-hero-chat">
            <Button variant="primary" onClick={onChat}><span className="row" style={{ gap: 6 }}><Icon name="bubble.left.fill" size={12} />Conversar</span></Button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Text that turns into a field when clicked, writing into the page's draft (the save bar saves it): Enter or clicking
 * away keeps it, Esc puts back what was there before you clicked. `required`: a name can't be left empty, it comes back.
 */
export function DraftField({ text, placeholder, className, limit, required, onChange }: {
  text: string; placeholder: string; className?: string; limit: number; required?: boolean; onChange: (v: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const before = useRef("");
  const finish = () => {
    if (required && !oneLine(text)) onChange(before.current);
    setEditing(false);
  };
  if (editing) {
    return (
      <input className={`bp-draft-field ${className ?? ""}`} autoFocus value={text} placeholder={placeholder} aria-label={placeholder}
        onChange={(e) => onChange([...e.target.value].slice(0, limit).join(""))} onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); finish(); }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onChange(before.current); setEditing(false); }
        }} />
    );
  }
  const start = () => { before.current = text; setEditing(true); };
  return (
    <span className={`bp-draft-text ${className ?? ""}${text ? "" : " empty"}`} title="Clique para mudar" role="button" tabIndex={0}
      onClick={start} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); start(); } }}>
      {text || placeholder}
    </span>
  );
}

// ── the save bar ────────────────────────────────────────────────────────────

/**
 * One bar to save what you changed on the page, fixed at its foot while there are changes:
 * "2 alterações · Ver · Descartar · Salvar" (Ctrl+S). Ver lists what changed.
 */
export function SaveBar({ changes, problem, onDiscard, onSave }: { changes: DraftChange[]; problem: string | null; onDiscard: () => void; onSave: () => void }) {
  const [showing, setShowing] = useState<DOMRect | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const save = useRef(onSave);
  save.current = onSave;
  // Ctrl+S saves the page you're on: not the panel's while Editar Bot (or another window) is open over it.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s") return;
      const modals = document.querySelectorAll('[aria-modal="true"]');
      const top = modals[modals.length - 1];
      if (top && !top.contains(root.current)) return;
      e.preventDefault();
      save.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <div ref={root} className="row bp-savebar" role="region" aria-label={changesUnsaved(changes.length)}>
      <span className="bp-savebar-count">{changesLabel(changes.length)}</span>
      <button type="button" className="bp-link" onClick={(e) => setShowing((e.currentTarget as HTMLElement).getBoundingClientRect())}>Ver</button>
      {problem && <span className="bp-savebar-problem one-line">{problem}</span>}
      <span className="grow" />
      <Button onClick={onDiscard}>Descartar</Button>
      <Button variant="primary" disabled={problem != null} title="Salvar (Ctrl+S)" onClick={onSave}>Salvar</Button>
      {showing && (
        <Popover anchor={showing} placement="above" onClose={() => setShowing(null)}>
          <div className="col bp-changes">
            <span className="bp-group-title">O que mudou</span>
            {changes.map((c) => (
              <div key={c.title} className="col" style={{ gap: 1 }}>
                <span className="t-small medium">{c.title}</span>
                <span className="t-caption muted bp-change-detail">{c.detail}</span>
              </div>
            ))}
          </div>
        </Popover>
      )}
    </div>
  );
}
