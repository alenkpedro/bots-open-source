// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A place with nothing in it yet, a list on its way, something that couldn't load, a Bot that stopped (BotKitUI
// EmptyState.swift: Iago's audit and HextaUI's loading and error states, 22–23/10).
import type { ReactNode } from "react";
import { Button } from "./kit.tsx";
import { Icon } from "./Icon.tsx";
import { SleepingMascot } from "./Sleeping.tsx";
import { stoppedParts } from "../lib/derive.ts";
import "./states.css";

/**
 * Nothing here yet (Memórias, Habilidades, Biblioteca, Regras, notas, Pedidos de acesso): a sleeping mascot, what's
 * missing, one line on how it fills, and a way to start when there is one. Centred, no box: a grey sentence alone
 * read like an error. `compact`: a small section among others (a Bot's panel).
 */
export function EmptyState({ title, line, action, compact }: { title: string; line: ReactNode; action?: { label: string; run: () => void }; compact?: boolean }) {
  return (
    <div className={`empty-state${compact ? " compact" : ""}`} role="status">
      <SleepingMascot seed="bots" size={compact ? 44 : 72} />
      <div className="t-title" style={{ color: "var(--text)" }}>{title}</div>
      <div className="t-small muted" style={{ maxWidth: 320 }}>{line}</div>
      {action && <Button size="sm" variant="secondary" onClick={action.run} style={{ marginTop: 2 }}>{action.label}</Button>}
    </div>
  );
}

const WIDE = [220, 180, 240], NARROW = [140, 110, 160];
/**
 * While a list is on its way: a few still rows in its own shape (a circle and two lines), instead of a spinner or a
 * blank space (Alex, 23/10). Still on purpose: nothing animates.
 */
export function LoadingRows({ count = 3, avatar = true }: { count?: number; avatar?: boolean }) {
  return (
    <div className="loading-rows" role="progressbar" aria-label="Carregando">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="row" style={{ gap: 8 }}>
          {avatar && <span className="loading-dot" />}
          <span className="col grow" style={{ gap: 6 }}>
            <span className="loading-line" style={{ height: 10, maxWidth: WIDE[i % 3] }} />
            <span className="loading-line" style={{ height: 8, maxWidth: NARROW[i % 3] }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** Something that couldn't load: what happened, in one line, and Tentar de novo. */
export function ErrorState({ title, line, retry }: { title: string; line: ReactNode; retry?: () => void }) {
  return (
    <div className="error-state" role="alert">
      <Icon name="wifi.exclamationmark" size={22} weight="medium" color="var(--danger)" />
      <div className="t-body semibold" style={{ color: "var(--text)" }}>{title}</div>
      <div className="t-small muted" style={{ maxWidth: 320 }}>{line}</div>
      {retry && <Button size="sm" variant="secondary" onClick={retry} style={{ marginTop: 2 }}>Tentar de novo</Button>}
    </div>
  );
}

/**
 * A Bot that stopped before finishing, in the chat: a quiet card, what happened in plain words and, when it can,
 * Continuar under the words. The red line with a triangle read like an alarm (Alex, 23/10).
 */
export function StoppedCard({ text, onContinue }: { text: string; onContinue?: () => void }) {
  const p = stoppedParts(text);
  return (
    <div className="stopped-card">
      <span className="stopped-icon"><Icon name="pause.fill" size={11} weight="bold" color="var(--warning)" /></span>
      <div className="col grow" style={{ gap: 2 }}>
        <div className="t-small semibold" style={{ color: "var(--text)" }}>{p.title}</div>
        <div className="t-small muted">{p.detail}</div>
        {onContinue && (
          <button type="button" className="stopped-continue" onClick={onContinue}>
            <Icon name="arrow.clockwise" size={12} weight="semibold" />Continuar
          </button>
        )}
      </div>
    </div>
  );
}
