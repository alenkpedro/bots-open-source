// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The bar under a selected passage (BotKitUI SelectionBar.swift; Alex, 14/11, after a web editor's): in a page, ask
// the page's Bot to change the passage in place (or explain it); in a Bot's message, ask about it in the chat. One
// small pill that changes with what it holds: idle, typing, working, the result. "Explicar"'s words come under it
// (SelectionAnswer).
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../ui/Icon.tsx";
import { Popover, Spinner } from "../../ui/kit.tsx";
import { SELECTION_TONES, selectionGerund, selectionRewrites, type SelectionAction, type SelectionPhase } from "../../lib/pagesExtra.ts";

export function SelectionBar({ kind = "page", phase, draft, setDraft, onAction, onKeep, onDiscard, onRetry, onStop, onClose }: {
  kind?: "page" | "message"; phase: SelectionPhase; draft: string; setDraft: (s: string) => void;
  onAction: (a: SelectionAction) => void; onKeep?: () => void; onDiscard?: () => void; onRetry?: () => void; onStop?: () => void; onClose?: () => void;
}) {
  const [more, setMore] = useState(false);
  const [tones, setTones] = useState<DOMRect | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const hasDraft = !!draft.trim();
  useEffect(() => { if (phase.kind !== "idle") { setMore(false); setTones(null); } }, [phase.kind]);
  // Done: Manter (or Fechar) takes Enter.
  useEffect(() => { if (phase.kind === "result") keep.current?.focus(); }, [phase.kind]);
  const send = () => { const t = draft.trim(); if (t) onAction({ kind: "custom", text: t }); };
  const chip = (title: string, action: () => void) => <button type="button" className="sel-chip" onClick={action}>{title}</button>;

  return (
    <div className="sel-bar" role="group" aria-label={kind === "page" ? "Mudar o trecho" : "Perguntar sobre o trecho"}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (phase.kind === "running") onStop?.(); else onClose?.(); } }}>
      {phase.kind === "idle" ? (
        <div className="sel-part" key="idle">
          <input className="sel-field" style={{ width: kind === "page" ? 176 : 196 }} value={draft} onChange={(e) => setDraft(e.target.value)}
            placeholder={kind === "page" ? "Descreva a mudança" : "Pergunte sobre o trecho"} aria-label={kind === "page" ? "Descreva a mudança" : "Pergunte sobre o trecho"}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
          {hasDraft ? (
            <button type="button" className="sel-send" aria-label="Enviar" title="Enviar" onClick={send}><Icon name="arrow.up" size={13} weight="bold" /></button>
          ) : (
            <>
              <span className="sel-divider" aria-hidden />
              {kind === "page" ? (
                <>
                  {chip("Explicar", () => onAction({ kind: "explain" }))}
                  {chip("Melhorar", () => onAction({ kind: "improve" }))}
                  {more && (
                    <span className="sel-more">
                      {chip("Encurtar", () => onAction({ kind: "shorten" }))}
                      <button type="button" className="sel-chip" aria-haspopup="menu" onClick={(e) => setTones((e.currentTarget as HTMLElement).getBoundingClientRect())}>Mudar o tom</button>
                      {chip("Corrigir", () => onAction({ kind: "fix" }))}
                    </span>
                  )}
                  <button type="button" className="sel-round" aria-label={more ? "Menos ações" : "Mais ações"} title={more ? "Menos ações" : "Mais ações"} onClick={() => setMore(!more)}>
                    <span className="sel-chevron" style={{ transform: more ? "rotate(180deg)" : undefined }}><Icon name="chevron.right" size={11} weight="semibold" /></span>
                  </button>
                </>
              ) : (
                <>
                  {chip("Explicar", () => onAction({ kind: "explain" }))}
                  {chip("Perguntar sobre isso", () => onAction({ kind: "ask" }))}
                </>
              )}
            </>
          )}
        </div>
      ) : phase.kind === "running" ? (
        <div className="sel-part sel-pad" key="running">
          <Spinner size={13} />
          <span className="t-small sel-working shimmer">{selectionGerund(phase.action)}</span>
          <button type="button" className="sel-round" aria-label="Parar" title="Parar" onClick={onStop}><Icon name="stop.fill" size={9} weight="bold" /></button>
        </div>
      ) : phase.kind === "result" ? (
        <div className="sel-part" key="result">
          {selectionRewrites(phase.action) ? (
            <>
              <button ref={keep} type="button" className="sel-solid" onClick={onKeep}>Manter</button>
              {chip("Descartar", () => onDiscard?.())}
            </>
          ) : <button ref={keep} type="button" className="sel-solid" onClick={onClose}>Fechar</button>}
          <span className="sel-divider" aria-hidden />
          <button type="button" className="sel-round" aria-label="Tentar de novo" title="Tentar de novo" onClick={onRetry}><Icon name="arrow.clockwise" size={12} weight="semibold" /></button>
        </div>
      ) : (
        <div className="sel-part sel-pad" key="failed">
          <Icon name="exclamationmark.circle.fill" size={13} color="var(--warning)" />
          <span className="t-small sel-why" title={phase.why}>{phase.why}</span>
          {chip("Tentar de novo", () => onRetry?.())}
          <button type="button" className="sel-round" aria-label="Fechar" title="Fechar" onClick={onClose}><Icon name="xmark" size={11} weight="semibold" /></button>
        </div>
      )}
      {tones && (
        <Popover anchor={tones} onClose={() => setTones(null)}>
          <div className="menu-card" style={{ minWidth: 160, padding: 4 }} role="menu">
            {SELECTION_TONES.map((t) => (
              <button key={t.id} type="button" role="menuitem" className="menu-row" style={{ height: 30 }}
                onClick={() => { setTones(null); onAction({ kind: "tone", tone: t.id }); }}>{t.title}</button>
            ))}
          </div>
        </Popover>
      )}
    </div>
  );
}

/** "Explicar" in a page: the Bot's words under the bar, as they come; selectable to copy. */
export function SelectionAnswer({ text, working }: { text: string; working: boolean }) {
  return (
    <div className="sel-answer t-small selectable" aria-label={working ? "Explicação, chegando" : "Explicação"} aria-live="polite">
      {text || " "}
    </div>
  );
}
