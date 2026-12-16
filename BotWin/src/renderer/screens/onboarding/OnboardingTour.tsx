// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The first time the app opens on this computer (OnboardingTour.swift): what Bots are, as the first of the
// three first-use cards (OnboardingCard.tsx); the brain and the notifications follow in Preparar este PC.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { setTourDone, useApp } from "../../lib/store.ts";
import { Mascot } from "../../ui/Mascot.tsx";
import { setPref } from "../../lib/prefs.ts";
import { OnboardingBackdrop, OnboardingButton, OnboardingCard } from "./OnboardingCard.tsx";
import "./onboarding.css";

export function OnboardingTour() {
  // The first of three cards; Continuar goes straight into Preparar este PC's two choices (it closes itself
  // if there's nothing to choose).
  // As if new (setupSeen off): with nothing to choose, Preparar closes itself instead of showing Ajustes' list.
  const go = () => { setTourDone(true); setPref("setupSeen", false); useApp.setState({ showSetup: true }); };
  return createPortal(
    <OnboardingBackdrop>
      <OnboardingCard page={0} pages={3} title="Conheça os Bots" text="Assistentes com uma função e um computador próprio. Você pede, eles fazem e voltam com o trabalho pronto."
        visual={<div style={{ transform: "scale(0.8)" }}><CastDrawing /></div>}>
        <OnboardingButton title="Continuar" onClick={go} />
      </OnboardingCard>
    </OnboardingBackdrop>, document.body);
}

/** The cast: five Bots of different shapes and colours, arriving one by one. */
function CastDrawing() {
  const cast: Array<[string, number, number, number]> = [["m:0:3", 96, 0, 0], ["m:5:5", 70, -112, -48], ["m:3:4", 64, 112, -58], ["m:1:1", 58, -104, 70], ["m:9:2", 62, 108, 62]];
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const timers = cast.map((_, i) => setTimeout(() => setShown(i + 1), 110 * (i + 1)));
    return () => timers.forEach(clearTimeout);
  }, []);
  return (
    <div className="tour-cast">
      {cast.map(([seed, size, x, y], i) => (
        <span key={seed} className="tour-cast-member" style={{ width: size, height: size, opacity: i < shown ? 1 : 0, transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y + (i < shown ? 0 : 14)}px))` }}>
          <Mascot seed={seed} size={size} blinks />
        </span>
      ))}
    </div>
  );
}

/** Two notifications sliding in, the way they'd show on the screen. */
export function NotificationDrawing() {
  const card = (seed: string, name: string, when: string, text: string, back?: boolean) => (
    <div className={`tour-note row${back ? " back" : ""}`}>
      <span className="tour-note-icon"><Mascot seed={seed} size={26} /></span>
      <div className="col grow" style={{ gap: 2 }}>
        <div className="row">
          <span className="t-callout grow" style={{ color: "var(--text)" }}>{name}</span>
          <span className="t-caption subtle">{when}</span>
        </div>
        <div className="t-small tour-note-text" style={{ color: "var(--text)" }}>{text}</div>
      </div>
    </div>
  );
  return (
    <div className="tour-notes col">
      {card("m:0:3", "Léo", "agora", "Terminei o resumo de hoje. Uma coisa precisa da sua aprovação.")}
      {card("m:5:5", "Bento", "há 5 min", "Tenho uma pergunta sobre o release.", true)}
    </div>
  );
}
