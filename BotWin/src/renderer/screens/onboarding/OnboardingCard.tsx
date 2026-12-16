// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The first-use cards (OnboardingCard.swift, Alex 29/10 after two references): one card on a backdrop that
// takes the whole window, a picture on a glow of the app's color on top, then the dots, a title, one sentence
// and one button. The tour's welcome and Preparar este PC's two steps are the same card, so the three read as one.
import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "../../ui/kit.tsx";
import "./onboarding-card.css";

/** The whole window behind the cards: the conversations stay out of sight until you're done. */
export function OnboardingBackdrop({ children }: { children: ReactNode }) {
  return (
    <div className="ob-backdrop">
      <div className="tour-drag drag" />
      {children}
    </div>
  );
}

export function OnboardingDots({ page, pages }: { page: number; pages: number }) {
  return (
    <div className="ob-dots" role="img" aria-label={`Passo ${page + 1} de ${pages}`}>
      {Array.from({ length: pages }, (_, i) => <span key={i} className={i === page ? "on" : ""} />)}
    </div>
  );
}

/** Return presses the card's main button, unless another button has the focus. */
export function useEnter(action: () => void) {
  const ref = useRef(action);
  ref.current = action;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.repeat) return;
      if (e.target instanceof HTMLElement && e.target.closest("button")) return;
      e.preventDefault(); ref.current();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
}

export function OnboardingCard({ page, pages, title, text, visual, children }: { page: number; pages: number; title: string; text: string; visual: ReactNode; children: ReactNode }) {
  return (
    <div className="ob-card">
      <div className="ob-visual" aria-hidden>{visual}</div>
      <div className="ob-body col">
        <OnboardingDots page={page} pages={pages} />
        <div className="ob-title">{title}</div>
        <div className="ob-text">{text}</div>
        {children}
      </div>
    </div>
  );
}

/** The card's one button: a pill, not the full width. */
export function OnboardingButton({ title, onClick, loading }: { title: string; onClick: () => void; loading?: boolean }) {
  useEnter(onClick);
  return <Button variant="primary" size="md" style={{ minWidth: 180 }} loading={loading} onClick={onClick}>{title}</Button>;
}
