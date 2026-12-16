// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Shared controls: a port of BotKitUI Buttons.swift, Overlay.swift, Panel.swift and Foundation.swift
// (spec/design.md §4, spec/screens.md §0 "Shared components").
import { createContext, useContext, useEffect, useRef, useState, type AnimationEvent as RAnimationEvent, type CSSProperties, type ReactNode, type MouseEvent as RMouseEvent, type Ref, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon.tsx";
import "./kit.css";

export type Variant = "primary" | "secondary" | "ghost" | "danger";

export function Button({ children, variant = "secondary", size = "md", disabled, loading, onClick, title, style, className, type, wide, destructive, ref }: {
  children: ReactNode; variant?: Variant; size?: "sm" | "md" | "lg"; disabled?: boolean; loading?: boolean; onClick?: (e: RMouseEvent) => void;
  title?: string; style?: CSSProperties; className?: string; type?: "button" | "submit"; wide?: boolean; destructive?: boolean;
  /** The button itself, for a dialog that hands it the keyboard when it opens. */
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button ref={ref} type={type ?? "button"} title={title} disabled={disabled || loading} onClick={onClick}
      className={`btn btn-${variant} btn-${size}${loading ? " btn-loading" : ""}${wide ? " btn-wide" : ""}${destructive ? " btn-destructive" : ""} ${className ?? ""}`} style={style}>
      <span className="btn-label">{children}</span>
      {loading && <Spinner size={size === "sm" ? 11 : 14} className="btn-spinner" />}
    </button>
  );
}

export function IconButton({ icon, label, size = 28, filled, onClick, disabled, style, className, iconSize, weight }: {
  icon: string; label: string; size?: number; filled?: boolean; onClick?: (e: RMouseEvent) => void; disabled?: boolean;
  style?: CSSProperties; className?: string; iconSize?: number; weight?: "regular" | "medium" | "semibold" | "bold";
}) {
  return (
    <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick}
      className={`icon-btn${filled ? " icon-btn-filled" : ""} ${className ?? ""}`}
      style={{ width: size, height: size, color: filled ? undefined : size > 28 ? "var(--text)" : "var(--text-muted)", ...style }}>
      <Icon name={icon} size={iconSize ?? Math.round(size * 0.46)} weight={weight ?? "medium"} />
    </button>
  );
}

export function Spinner({ size = 14, className, style }: { size?: number; className?: string; style?: CSSProperties }) {
  return <span className={`spinner ${className ?? ""}`} style={{ width: size, height: size, ...style }} role="progressbar" />;
}

/** "Esc" closes the top-most handler only. */
const escStack: Array<() => void> = [];
export function useEscape(fn: (() => void) | null) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!fn) return;
    const h = () => ref.current?.();
    escStack.push(h);
    return () => { const i = escStack.lastIndexOf(h); if (i >= 0) escStack.splice(i, 1); };
  }, [!!fn]);
}
if (typeof window !== "undefined") window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && escStack.length) { e.preventDefault(); e.stopPropagation(); escStack[escStack.length - 1](); }
});

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const EXIT_MS = 120; // --fast

/**
 * Leaving instead of vanishing (every overlay was `{flag && <X/>}`; the Mac fades them out, audit 09/11):
 * `leave(then)` marks the layer `data-closing`, kit.css fades it in --fast, and only after that `then` (the
 * parent's onClose) runs. A parent that takes the layer away by itself still works, since nothing here outlives the
 * unmount; one that keeps it (the next question in the same place) gets it back as it was. With Reduzir movimento,
 * `then` runs at once. Spread `props` on the layer that fades.
 */
export function useExit() {
  const [closing, setClosing] = useState(false);
  const after = useRef<(() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const finish = () => {
    const then = after.current;
    if (!then) return;
    after.current = null;
    clearTimeout(timer.current);
    then();
    setClosing(false);
  };
  const leave = (then: () => void) => {
    if (after.current) return;
    if (reducedMotion()) { then(); return; }
    after.current = then;
    setClosing(true);
    // animationend may never come (the window hidden, the animation cut): the timer closes it all the same.
    timer.current = setTimeout(finish, EXIT_MS + 150);
  };
  const onAnimationEnd = (e: RAnimationEvent) => { if (e.target === e.currentTarget && e.animationName.endsWith("-out")) finish(); };
  return { closing, leave, props: { "data-closing": closing ? "" : undefined, onAnimationEnd } };
}

const LeaveContext = createContext<((then: () => void) => void) | null>(null);
/** Wraps what an overlay shows, so a button inside (useLeave) closes it with the same exit as its X. */
export const LeaveProvider = LeaveContext.Provider;
const runNow = (then: () => void) => then();
/** For a footer's "Pronto" or "Cancelar": `leave(onClose)` closes the overlay it sits in like its X does; outside one, it just runs. */
export const useLeave = () => useContext(LeaveContext) ?? runNow;

/**
 * A dialog takes the keyboard (audit 09/11: with the focus left in the message field, Enter on a confirmation went to
 * the chat behind it). On opening, the focus goes to `first` or to the card itself, unless a field inside asked for
 * it (autoFocus); Tab stays inside the dialog on top; closing hands the focus back to where it was.
 */
const focusTraps: HTMLElement[] = [];
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), iframe, [tabindex]:not([tabindex="-1"])';
export function useDialogFocus(card: RefObject<HTMLElement | null>, first?: RefObject<HTMLElement | null>) {
  // Read while rendering: by the time effects run, an autoFocus field inside has already taken the focus.
  const [before] = useState(() => (typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    if (!el.contains(document.activeElement)) (first?.current ?? el).focus({ preventScroll: true });
    focusTraps.push(el);
    return () => {
      const i = focusTraps.lastIndexOf(el);
      if (i >= 0) focusTraps.splice(i, 1);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
}
if (typeof window !== "undefined") window.addEventListener("keydown", (e) => {
  const el = focusTraps[focusTraps.length - 1];
  if (e.key !== "Tab" || !el?.isConnected) return;
  const active = document.activeElement;
  const inside = !!active && el.contains(active);
  // A menu or a picker opened later, over the dialog, keeps its own keys.
  if (active && active !== document.body && !inside && el.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING) return;
  const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length);
  const start = items[0], end = items[items.length - 1];
  if (!start) { e.preventDefault(); el.focus(); return; }
  if (!inside || active === el) { e.preventDefault(); (e.shiftKey ? end : start).focus(); }
  else if (e.shiftKey && active === start) { e.preventDefault(); end.focus(); }
  else if (!e.shiftKey && active === end) { e.preventDefault(); start.focus(); }
}, true);

/**
 * Enter is a confirmation's answer, like the Mac's ConfirmSheet (.defaultAction, 10/11): from the card or a field in
 * it, and from anywhere behind it too, so the chat's composer never gets an Enter while the question is up. A button
 * with the focus keeps its own Enter (Tab to Cancelar and Enter cancels, as everywhere on Windows), a textarea keeps
 * its new line, a field that took it (onEnter) is left alone, and a menu opened over the card keeps its keys.
 */
export function useEnterAction(card: RefObject<HTMLElement | null>, action: () => void) {
  const ref = useRef(action);
  ref.current = action;
  useEffect(() => {
    const fire = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); ref.current(); };
    const isField = (t: Element) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);
    // Capture, so it's decided before anyone behind hears it (the chat, the request on top of Esperando você).
    const first = (e: KeyboardEvent) => {
      const el = card.current;
      if (e.key !== "Enter" || e.isComposing || !el?.isConnected) return;
      const t = e.target instanceof Element ? e.target : null;
      if (!t || !el.contains(t)) {
        if (t && t !== document.body && el.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) return;
        fire(e);
      } else if (t instanceof HTMLButtonElement) e.stopPropagation(); // it presses itself; nobody else acts on it
      else if (!isField(t)) fire(e);
    };
    // A field in the card: after its own onEnter had the chance to take it (a textarea keeps its new line).
    const then = (e: KeyboardEvent) => {
      const el = card.current;
      if (e.key !== "Enter" || e.defaultPrevented || e.isComposing || !el?.isConnected) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t && el.contains(t) && isField(t) && !(t instanceof HTMLTextAreaElement)) fire(e);
    };
    window.addEventListener("keydown", first, true);
    window.addEventListener("keydown", then);
    return () => { window.removeEventListener("keydown", first, true); window.removeEventListener("keydown", then); };
  }, []);
}

/** "A window inside the window": Settings, Connectors, Setup, What's new. */
export function OverlaySheet({ children, onClose, width, height, fitsContent, padding = 0 }: {
  children: ReactNode; onClose: () => void; width: number; height?: number; fitsContent?: boolean; padding?: number;
}) {
  const exit = useExit();
  const close = () => exit.leave(onClose);
  const card = useRef<HTMLDivElement>(null);
  useEscape(close);
  useDialogFocus(card);
  return createPortal(
    <div className="overlay-dim" {...exit.props} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={card} className="overlay-sheet" role="dialog" aria-modal="true" tabIndex={-1} style={{ width, height: fitsContent ? undefined : height, maxHeight: fitsContent ? height : undefined, padding }}>
        <IconButton icon="xmark" label="Fechar" className="overlay-close" onClick={close} />
        <LeaveProvider value={exit.leave}>{children}</LeaveProvider>
      </div>
    </div>, document.body);
}

/** About, Update, QR, Import: smaller cards on a 45% dim. While `busy`, Esc, the X and a click outside don't close it. */
export function Dialog({ children, onClose, width, className, busy }: { children: ReactNode; onClose: () => void; width: number; className?: string; busy?: boolean }) {
  const exit = useExit();
  const close = () => { if (!busy) exit.leave(onClose); };
  const card = useRef<HTMLDivElement>(null);
  useEscape(close);
  useDialogFocus(card);
  return createPortal(
    <div className="dialog-dim" {...exit.props} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={card} className={`dialog-card${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" tabIndex={-1} style={{ width }}>
        <button className="dialog-close" aria-label="Fechar" title="Fechar" onClick={close}><Icon name="xmark" size={13} weight="semibold" /></button>
        <LeaveProvider value={exit.leave}>{children}</LeaveProvider>
      </div>
    </div>, document.body);
}

/**
 * A confirm/alert like the Mac's ConfirmSheet: it opens with the keyboard on the action button, Enter is the action
 * (red ones too) and Esc is Cancelar (10/11; it used to open on Cancelar when it deleted).
 */
export function Confirm({ title, message, confirm, cancel = "Cancelar", destructive, onConfirm, onCancel, children }: {
  title: string; message?: string; confirm: string; cancel?: string; destructive?: boolean; onConfirm: () => void; onCancel: () => void; children?: ReactNode;
}) {
  const exit = useExit();
  const no = () => exit.leave(onCancel), yes = () => exit.leave(onConfirm);
  const card = useRef<HTMLDivElement>(null), yesButton = useRef<HTMLButtonElement>(null);
  useEscape(no);
  useDialogFocus(card, yesButton);
  useEnterAction(card, yes);
  return createPortal(
    <div className="dialog-dim" {...exit.props} onMouseDown={(e) => { if (e.target === e.currentTarget) no(); }}>
      <div ref={card} className="dialog-card confirm" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} style={{ width: 380 }}>
        <div className="t-title">{title}</div>
        {message && <div className="t-body muted" style={{ marginTop: 6 }}>{message}</div>}
        {children}
        <div className="row" style={{ gap: 8, marginTop: 16, justifyContent: "flex-end" }}>
          <Button variant="secondary" onClick={no}>{cancel}</Button>
          <Button ref={yesButton} variant={destructive ? "danger" : "primary"} onClick={yes}>{confirm}</Button>
        </div>
      </div>
    </div>, document.body);
}

export function Banner({ title, detail, action, onAction }: { title: string; detail?: string; action?: string; onAction?: () => void }) {
  return (
    <div className="banner">
      <div className="grow col" style={{ gap: 1 }}>
        <div className="t-small">{title}</div>
        {detail && <div className="t-caption muted" style={{ fontWeight: 400 }}>{detail}</div>}
      </div>
      {/* The way out of what the banner says (Retomar, Ligar): the main button, not a grey one (Chat.swift Banner). */}
      {action && <Button size="sm" variant="primary" onClick={onAction}>{action}</Button>}
    </div>
  );
}

export function InlineError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="row" style={{ gap: 8, padding: "0 12px 8px" }}>
      <span className="t-small muted grow">{message}</span>
      {onRetry && <Button size="sm" onClick={onRetry}>Tentar novamente</Button>}
    </div>
  );
}

/**
 * The app's switch (Interactions.swift LiquidSwitch): green when on, and the knob stretches on the
 * way and settles on the other side, like a drop of liquid. `size` "md" is the regular 40×22.
 * `tint` replaces the green (kept for the few places that want another colour).
 */
export function Toggle({ checked, onChange, disabled, label, tint, size = "sm" }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string; tint?: string; size?: "sm" | "md" }) {
  const [stretch, setStretch] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      className={`toggle toggle-${size}${checked ? " on" : ""}${stretch ? " stretch" : ""}`} style={checked && tint ? { background: tint } : undefined}
      onClick={() => {
        setStretch(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setStretch(false), 170);
        onChange(!checked);
      }}>
      <span className="toggle-knob" />
    </button>
  );
}

/**
 * The buttons inside a chat card (approval, draft, computer, sign-in; CardButtonStyle): square
 * corners (8), the card's width shared between them, the label centred. Put them in a `.card-buttons` row.
 */
export function CardButton({ children, variant = "outline", onClick, disabled, title, loading }: {
  children: ReactNode; variant?: "primary" | "outline" | "text" | "danger" | "neutral"; onClick?: (e: RMouseEvent) => void; disabled?: boolean; title?: string; loading?: boolean;
}) {
  return (
    <button type="button" title={title} disabled={disabled || loading} onClick={onClick} className={`card-btn card-btn-${variant}${loading ? " btn-loading" : ""}`}>
      <span className="btn-label one-line">{children}</span>
      {loading && <Spinner size={13} className="btn-spinner" />}
    </button>
  );
}

/** A text field whose hint becomes its title once you type (FloatingField); with `limit`, it counts ("8/24") while you type. */
export function FloatingField({ label, value, onChange, limit, autoFocus, onEnter, secure, mono }: {
  label: string; value: string; onChange: (v: string) => void; limit?: number; autoFocus?: boolean; onEnter?: () => void;
  /** A password, token or secret: typed hidden. */
  secure?: boolean;
  /** A command, an address, a key: in the monospaced face. */
  mono?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const up = focused || !!value;
  return (
    <div className={`floating-field${focused ? " focused" : ""}${up ? " up" : ""}`} onClick={() => ref.current?.focus()}>
      <span className="floating-label">{label}</span>
      <input ref={ref} value={value} aria-label={label} autoFocus={autoFocus} spellCheck={false} type={secure ? "password" : "text"} className={mono ? "mono" : undefined}
        onChange={(e) => onChange(limit ? e.target.value.slice(0, limit) : e.target.value)}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onKeyDown={(e) => { if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(); } }} />
      {limit != null && focused && !!value && <span className="floating-count">{value.length}/{limit}</span>}
    </div>
  );
}

export function SegmentTabs<T extends string>({ tabs, value, onChange, compact }: { tabs: Array<{ id: T; title: string }>; value: T; onChange: (v: T) => void; compact?: boolean }) {
  return (
    <div className="row" style={{ gap: 2 }}>
      {tabs.map((t) => (
        <button key={t.id} type="button" className={`segtab${t.id === value ? " on" : ""}`} style={{ padding: compact ? "0 5px" : "0 10px" }} onClick={() => onChange(t.id)}>{t.title}</button>
      ))}
    </div>
  );
}

/** Native segmented control (memory type, QR dialog, setup account). */
export function Segmented<T extends string>({ options, value, onChange, width }: { options: Array<{ id: T; title: string }>; value: T; onChange: (v: T) => void; width?: number }) {
  return (
    <div className="segmented" style={{ width }}>
      {options.map((o) => <button key={o.id} type="button" className={o.id === value ? "on" : ""} onClick={() => onChange(o.id)}>{o.title}</button>)}
    </div>
  );
}

export function Chip({ children, selected, onClick, height = 24 }: { children: ReactNode; selected?: boolean; onClick?: () => void; height?: number }) {
  return <button type="button" className={`chip${selected ? " on" : ""}`} style={{ height }} onClick={onClick}>{children}</button>;
}

/** A value with a dropdown (ChoiceMenu): "Valor ⌄" opening a menu with a check on the current one. */
export function ChoiceMenu<T extends string | number>({ options, value, onChange, disabled }: {
  options: Array<{ id: T; title: string; disabled?: boolean; divider?: boolean }>; value: T; onChange: (v: T) => void; disabled?: boolean;
}) {
  const [open, setOpen] = useState<DOMRect | null>(null);
  const current = options.find((o) => o.id === value);
  return (
    <>
      <button type="button" className="choice" disabled={disabled} onClick={(e) => setOpen((e.currentTarget as HTMLElement).getBoundingClientRect())}>
        <span className="t-small">{current?.title ?? String(value)}</span>
        <Icon name="chevron.down" size={9} weight="semibold" color="var(--text-muted)" />
      </button>
      {open && (
        <Popover anchor={open} onClose={() => setOpen(null)} align="end">
          <div className="menu-card" style={{ minWidth: 200 }}>
            {options.map((o, i) => (
              <div key={String(o.id) + i}>
                {o.divider && <div className="menu-divider" />}
                <button type="button" className="menu-row" disabled={o.disabled} onClick={() => { setOpen(null); onChange(o.id); }}>
                  <span style={{ width: 22, display: "inline-flex" }}>{o.id === value && <Icon name="checkmark" size={13} weight="semibold" />}</span>
                  <span className="grow one-line">{o.title}</span>
                </button>
              </div>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}

/** Content floating next to an anchor rect (popovers); click outside or Esc closes. */
export function Popover({ anchor, onClose, children, align = "start", placement = "below", gap = 6 }: {
  anchor: DOMRect; onClose: () => void; children: ReactNode; align?: "start" | "end" | "center"; placement?: "below" | "above"; gap?: number;
}) {
  // Esc and a click outside fade it out; a pick inside is the parent taking it away, as before.
  const exit = useExit();
  const close = () => exit.leave(onClose);
  useEscape(close);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    let left = align === "end" ? anchor.right - w : align === "center" ? anchor.left + anchor.width / 2 - w / 2 : anchor.left;
    let top = placement === "above" ? anchor.top - h - gap : anchor.bottom + gap;
    if (top + h > window.innerHeight - 8) top = anchor.top - h - gap;
    if (top < 8) top = 8;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    setPos({ left, top });
  }, [anchor]);
  return createPortal(
    <div className="popover-catch" data-closing={exit.props["data-closing"]} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }} onContextMenu={(e) => { e.preventDefault(); close(); }}>
      <div ref={ref} className="popover" onAnimationEnd={exit.props.onAnimationEnd} style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}>{children}</div>
    </div>, document.body);
}

export function SettingsGroup({ title, children, footer }: { title?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="col" style={{ gap: 4 }}>
      {title && <div className="t-small muted" style={{ paddingLeft: 2 }}>{title}</div>}
      <div className="settings-card">{children}</div>
      {footer && <div className="t-caption subtle" style={{ fontWeight: 400, padding: "2px 2px 0" }}>{footer}</div>}
    </div>
  );
}

export function SettingsRow({ title, detail, children }: { title: ReactNode; detail?: ReactNode; children?: ReactNode }) {
  return (
    <div className="settings-row">
      <div className="grow col" style={{ gap: 2 }}>
        <div className="t-small semibold">{title}</div>
        {detail && <div className="t-small muted">{detail}</div>}
      </div>
      {children}
    </div>
  );
}

export function SideTab({ icon, title, selected, onClick }: { icon: string; title: string; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`sidetab${selected ? " on" : ""}`} onClick={onClick}>
      <span style={{ width: 18, display: "inline-flex", justifyContent: "center" }}><Icon name={icon} size={13} /></span>
      <span className="t-small">{title}</span>
    </button>
  );
}

export function Divider({ vertical, style }: { vertical?: boolean; style?: CSSProperties }) {
  return <div style={{ background: "var(--border)", ...(vertical ? { width: 1, alignSelf: "stretch" } : { height: 1 }), ...style }} />;
}

export function TextField({ value, onChange, placeholder, onEnter, autoFocus, secure, mono, style, maxLength, className }: {
  value: string; onChange: (v: string) => void; placeholder?: string; onEnter?: () => void; autoFocus?: boolean; secure?: boolean;
  mono?: boolean; style?: CSSProperties; maxLength?: number; className?: string;
}) {
  return (
    <input className={`field ${mono ? "mono" : ""} ${className ?? ""}`} type={secure ? "password" : "text"} value={value} placeholder={placeholder}
      autoFocus={autoFocus} maxLength={maxLength} spellCheck={false} style={style}
      onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(); } }} />
  );
}

/** Copies, then says "Copiado" for 1.5 s. */
export function useCopied(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  return [copied, (text) => { void navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }];
}
