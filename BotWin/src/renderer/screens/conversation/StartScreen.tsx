// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// No conversation open (RootView.swift NothingOpenView; Alex, 14/11): with Bots, Esc closed the chat or none was
// picked yet, a calm start that's ours: the main Bot's mascot, "Oi, Alex" and how to get to a chat. Its eyes follow
// the pointer when it comes near, unless the system asks for less motion.
import { useApp, myName } from "../../lib/store.ts";
import { primaryBot } from "../../lib/derive.ts";
import { greeting } from "../../lib/conversation14.ts";
import { Mascot } from "../../ui/Mascot.tsx";
import "./conversation-14.css";

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function StartScreen() {
  const seed = useApp((s) => primaryBot(s)?.avatar_seed ?? "m:0:4");
  const name = useApp((s) => myName(s));
  const still = reduced();
  return (
    <div className="start-screen">
      <div className="col start-screen-body">
        <span className="start-mascot" aria-hidden><Mascot seed={seed} size={88} follow={still ? undefined : { near: 260 }} blinks={!still} /></span>
        <h1 className="start-title">{greeting(name === "Você" ? "" : name)}</h1>
        <p className="row start-hint t-body muted" aria-label="Escolha uma conversa ou pressione Ctrl K para ir até uma.">
          <span>Escolha uma conversa ou pressione</span>
          <span className="row" style={{ gap: 3 }} aria-hidden><kbd className="keycap">Ctrl</kbd><kbd className="keycap">K</kbd></span>
          <span>para ir até uma.</span>
        </p>
      </div>
    </div>
  );
}
