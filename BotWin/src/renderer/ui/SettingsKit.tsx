// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The pieces of Ajustes (BotKitUI SettingsKit.swift and Panel.swift's SettingsGroup / SettingsRow; Alex, 25/10:
// the look he approved in design/settings-mac): white cards on a lighter page, one line that says what happens, one
// kind of control for each job (a switch to turn on, a value to pick, blue text to open), and every window that
// opens built the same way. kit.tsx's older SettingsGroup / SettingsRow stay for the screens not moved yet.
import { Children, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Toggle, ChoiceMenu, useEscape, TextField, useExit, useLeave, LeaveProvider, useDialogFocus, useEnterAction } from "./kit.tsx";
import { Icon } from "./Icon.tsx";
import "./settingskit.css";

/** The page's name and one sentence on what it's for. */
export function SettingsPageHeader({ title, lede }: { title: string; lede: string }) {
  return (
    <header className="sk-page-header" role="heading" aria-level={1}>
      <div className="sk-page-title">{title}</div>
      <div className="t-body muted">{lede}</div>
    </header>
  );
}

/**
 * The glyph on a coloured tile: white, except on the theme's own colours. Those turn light in the dark theme, where
 * white on them measured 1.7 to 2.8:1; there the glyph takes the ink made for each (the same as white in the light theme).
 */
const TILE_INK: Record<string, string> = { "var(--accent)": "var(--on-accent)", "var(--danger)": "var(--on-danger)", "var(--success)": "var(--bg)", "var(--warning)": "var(--bg)" };
export const tileInk = (tint: string) => TILE_INK[tint] ?? "#fff";

/** A coloured tile with a white glyph, before a row's title (Avisos, Cérebros, the modals). */
export function SettingsIcon({ symbol, tint, size = 28 }: { symbol: string; tint: string; size?: number }) {
  return (
    <span className="sk-icon" aria-hidden style={{ width: size, height: size, borderRadius: size * 0.25, background: tint }}>
      <Icon name={symbol} size={size * 0.5} weight="semibold" color={tileInk(tint)} />
    </span>
  );
}

/**
 * A settings section: its name small above, its rows in one white card with a hairline between them.
 * `footer`: a quiet line under the card.
 */
export function SettingsGroup({ title, children, footer }: { title?: string; children: ReactNode; footer?: ReactNode }) {
  const rows = Children.toArray(children).filter(Boolean);
  return (
    <section className="sk-group">
      {title && <div className="sk-group-title" role="heading" aria-level={2}>{title}</div>}
      <div className="sk-card">
        {rows.map((r, i) => <div key={i} className={i ? "sk-cell sk-hairline" : "sk-cell"}>{r}</div>)}
      </div>
      {footer && <div className="sk-footer">{footer}</div>}
    </section>
  );
}

/** A row: the title in medium weight, what it means below it smaller (three lines at most), the control on the right. */
export function SettingsRow({ title, detail, leading, children, onClick }: {
  title: ReactNode; detail?: ReactNode; leading?: ReactNode; children?: ReactNode; onClick?: () => void;
}) {
  return (
    // A clickable row is a button for the keyboard too (Tab + Enter/Espaço), like the sidebar rows.
    <div className={`sk-row${onClick ? " clickable" : ""}`} onClick={onClick}
      {...(onClick && { role: "button", tabIndex: 0,
        onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => { if (e.target !== e.currentTarget) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } } })}>
      {leading}
      <div className="grow col" style={{ gap: 2 }}>
        <div className="sk-row-title">{title}</div>
        {detail && <div className="sk-row-detail">{detail}</div>}
      </div>
      {children}
    </div>
  );
}

/** A row with the app's switch (the row already says what it is, so the switch has no label of its own). */
export function SettingsToggleRow({ title, detail, leading, checked, onChange, disabled }: {
  title: string; detail?: ReactNode; leading?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean;
}) {
  return (
    <SettingsRow title={title} detail={detail} leading={leading}>
      <Toggle checked={checked} onChange={onChange} disabled={disabled} label={title} />
    </SettingsRow>
  );
}

/** A row whose value is picked from a menu: the picked option's name, grey, with ⌃⌄ (SelectMenu). */
export function SettingsPickRow<T extends string | number>({ title, detail, leading, options, value, onChange, disabled }: {
  title: string; detail?: ReactNode; leading?: ReactNode; options: Array<{ id: T; title: string; disabled?: boolean; divider?: boolean }>;
  value: T; onChange: (v: T) => void; disabled?: boolean;
}) {
  return (
    <SettingsRow title={title} detail={detail} leading={leading}>
      <ChoiceMenu options={options} value={value} onChange={onChange} disabled={disabled} />
    </SettingsRow>
  );
}

/** A grey value with ⌃⌄ that opens something (a menu of your own). */
export function SettingsValue({ text, onClick }: { text: string; onClick?: (at: DOMRect) => void }) {
  return (
    <button type="button" className="sk-value" onClick={(e) => onClick?.((e.currentTarget as HTMLElement).getBoundingClientRect())}>
      <span className="one-line">{text}</span>
      <Icon name="chevron.up.chevron.down" size={9} weight="semibold" color="var(--text-subtle)" />
    </button>
  );
}

/** Blue text that opens something (Definir, Abrir, Trocar…); red when it deletes. The one button of a row. */
export function SettingsLink({ children, onClick, destructive, disabled, title }: {
  children: ReactNode; onClick?: () => void; destructive?: boolean; disabled?: boolean; title?: string;
}) {
  return <button type="button" className={`sk-link${destructive ? " danger" : ""}`} onClick={onClick} disabled={disabled} title={title}>{children}</button>;
}

/** A plain line at the bottom of a card (a lock and what always asks, a note). */
export function SettingsNote({ text, symbol }: { text: ReactNode; symbol?: string }) {
  return (
    <div className="sk-note">
      {symbol && <Icon name={symbol} size={11} color="var(--text-subtle)" style={{ marginTop: 2 }} />}
      <span>{text}</span>
    </div>
  );
}

/** Choices that change a lot side by side, each with one sentence (Comandos no PC), instead of a menu. */
export function ChoiceCards<T extends string>({ options, value, onChange }: {
  options: Array<{ id: T; symbol: string; title: string; detail: string }>; value: T; onChange: (v: T) => void;
}) {
  return (
    <div className="sk-choices" role="radiogroup">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button key={o.id} type="button" role="radio" aria-checked={on} className={`sk-choice${on ? " on" : ""}`} onClick={() => onChange(o.id)}>
            <span className="row" style={{ gap: 6 }}>
              <Icon name={on ? "checkmark.circle.fill" : o.symbol} size={13} weight="semibold" color={on ? "var(--accent)" : "var(--text-subtle)"} />
              <span className="t-body semibold">{o.title}</span>
            </span>
            <span className="t-small muted">{o.detail}</span>
          </button>
        );
      })}
    </div>
  );
}

// ── windows that open from Ajustes ─────────────────────────────────────────

/**
 * Every window that opens from Ajustes: an icon tile, the title, one line under it, what to fill in, and at the
 * bottom Cancelar with the main action on the right (red when it deletes). Esc or a click outside closes.
 */
export function ModalSheet({ symbol, tint = "#3a3a3a", title, subtitle, width = 460, children, footer, onClose }: {
  symbol?: string; tint?: string; title: string; subtitle?: ReactNode; width?: number; children?: ReactNode; footer: ReactNode; onClose: () => void;
}) {
  // Esc, a click outside and the footer's Cancelar (ModalButtons) fade it out; it takes the keyboard like the kit's dialogs.
  const exit = useExit();
  const close = () => exit.leave(onClose);
  const card = useRef<HTMLDivElement>(null);
  useEscape(close);
  useDialogFocus(card);
  return createPortal(
    <div className="dialog-dim" {...exit.props} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={card} className="sk-modal" style={{ width }} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <div className="row" style={{ alignItems: "flex-start", gap: 12, padding: "22px 24px 0" }}>
          {symbol && <SettingsIcon symbol={symbol} tint={tint} size={36} />}
          <div className="col grow" style={{ gap: 3 }}>
            <div className="sk-modal-title">{title}</div>
            {subtitle && <div className="t-body muted">{subtitle}</div>}
          </div>
        </div>
        <LeaveProvider value={exit.leave}>
          {children && <div className="col" style={{ gap: 12, padding: "18px 24px 0" }}>{children}</div>}
          <div className="row" style={{ gap: 8, padding: "18px 24px 20px" }}>{footer}</div>
        </LeaveProvider>
      </div>
    </div>, document.body);
}

/** The footer of a ModalSheet: something quiet on the left (optional), then Cancelar and the action. */
export function ModalButtons({ cancel = "Cancelar", action, destructive, enabled = true, busy, note, onCancel, onAction }: {
  cancel?: string; action?: string; destructive?: boolean; enabled?: boolean; busy?: boolean; note?: ReactNode; onCancel: () => void; onAction?: () => void;
}) {
  const leave = useLeave(); // Cancelar leaves like Esc does; the action stays the parent's (it may wait on something)
  return (
    <>
      {note && <span className="t-small subtle">{note}</span>}
      <span className="grow" />
      <Button variant="secondary" onClick={() => leave(onCancel)}>{cancel}</Button>
      {action && <Button variant={destructive ? "danger" : "primary"} disabled={!enabled} loading={busy} onClick={onAction}>{action}</Button>}
    </>
  );
}

/**
 * "Apagar …?": a small centred window with the question, what happens, and two equal buttons. With `typing`, the
 * action waits until that word is written (Excluir conta).
 */
export function ConfirmSheet({ symbol, tint = "var(--danger)", title, message, action, destructive = true, typing, onCancel, onConfirm }: {
  symbol: string; tint?: string; title: string; message: string; action: string; destructive?: boolean; typing?: string;
  onCancel: () => void; onConfirm: () => void;
}) {
  const [typed, setTyped] = useState("");
  // Like the Mac's: opens with the keyboard on the action (the word's field, if it asks for one), Enter is the
  // action once it's ready, red ones too, and Esc is Cancelar (10/11).
  const exit = useExit();
  const cancel = () => exit.leave(onCancel);
  const card = useRef<HTMLDivElement>(null), actionButton = useRef<HTMLButtonElement>(null);
  useEscape(cancel);
  useDialogFocus(card, actionButton);
  const ready = typing ? typed.trim().toUpperCase() === typing : true;
  useEnterAction(card, () => { if (ready) onConfirm(); });
  return createPortal(
    <div className="dialog-dim" {...exit.props} onMouseDown={(e) => { if (e.target === e.currentTarget) cancel(); }}>
      <div ref={card} className="sk-modal sk-confirm" role="alertdialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <SettingsIcon symbol={symbol} tint={tint} size={36} />
        <div className="sk-modal-title" style={{ textAlign: "center", marginTop: 4 }}>{title}</div>
        <div className="t-body muted" style={{ textAlign: "center" }}>{message}</div>
        {typing && (
          <div className="col" style={{ gap: 6, alignSelf: "stretch", marginTop: 4 }}>
            <span className="t-small muted">Para confirmar, escreva {typing}</span>
            <TextField value={typed} onChange={setTyped} placeholder={typing} autoFocus onEnter={() => { if (ready) onConfirm(); }} />
          </div>
        )}
        <div className="row" style={{ gap: 8, alignSelf: "stretch", marginTop: 8 }}>
          <Button variant="secondary" wide onClick={cancel} style={{ flex: 1 }}>Cancelar</Button>
          <Button ref={actionButton} variant={destructive ? "danger" : "primary"} wide disabled={!ready} onClick={onConfirm} style={{ flex: 1 }}>{action}</Button>
        </div>
      </div>
    </div>, document.body);
}

/** A list inside a modal: rows with a hairline between them, in a thin rounded frame. */
export function ModalList({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  const rows = Children.toArray(children).filter(Boolean);
  return (
    <div className="sk-modal-list" style={style}>
      {rows.map((r, i) => <div key={i} className={i ? "sk-modal-list-row sk-hairline" : "sk-modal-list-row"}>{r}</div>)}
    </div>
  );
}

/** A field's name above it, in a modal. */
export function ModalLabel({ children }: { children: ReactNode }) {
  return <div className="sk-modal-label">{children}</div>;
}
