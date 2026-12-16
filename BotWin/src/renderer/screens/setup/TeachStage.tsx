// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Ensinar uma tarefa" and taking over the computer when a Bot asks (TaskRecorder.swift; spec/screens.md §11).
import { useEffect, useState } from "react";
import { native } from "../../lib/native.ts";
import { mmss } from "../../lib/text.ts";
import { Button, IconButton, useEscape } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { LiveScreen, setTakenOver } from "./Computer.tsx";

type Phase = { kind: "idle" } | { kind: "preparing" } | { kind: "ready" } | { kind: "recording"; since: number; path: string } | { kind: "saving" } | { kind: "failed"; reason: string };
type Mode = { kind: "teach"; conversationId: string } | { kind: "help"; reason: string; conversationId: string };

export function TeachStage() {
  const [mode, setMode] = useState<Mode | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [, tick] = useState(0);

  const open = async (m: Mode) => {
    setMode(m); setPhase({ kind: "preparing" });
    const ok = await native.call<boolean>("computer:wake").catch(() => false);
    if (!ok) { setPhase({ kind: "failed", reason: m.kind === "teach" ? "O computador do Bot não ligou. Veja a aba Computador nos detalhes." : "O computador do Bot não ligou." }); return; }
    await setTakenOver(true);
    setPhase({ kind: "ready" });
  };
  useEffect(() => {
    const teach = (e: Event) => void open({ kind: "teach", conversationId: (e as CustomEvent).detail.conversationId });
    const help = (e: Event) => { const d = (e as CustomEvent).detail; void open({ kind: "help", reason: d.reason, conversationId: d.conversationId }); };
    window.addEventListener("bots:teach", teach);
    window.addEventListener("bots:takeover", help);
    return () => { window.removeEventListener("bots:teach", teach); window.removeEventListener("bots:takeover", help); };
  }, []);
  useEffect(() => { if (phase.kind !== "recording") return; const t = setInterval(() => tick((x) => x + 1), 500); return () => clearInterval(t); }, [phase.kind]);

  const close = async () => {
    if (phase.kind === "recording") await stop();
    await setTakenOver(false);
    setMode(null); setPhase({ kind: "idle" });
  };
  const start = async () => {
    const path = await native.call<string | null>("computer:startRecording").catch(() => null);
    if (!path) { setPhase({ kind: "failed", reason: "Não deu para começar a gravação no computador do Bot." }); return; }
    setPhase({ kind: "recording", since: Date.now(), path });
  };
  const stop = async () => {
    if (phase.kind !== "recording" || !mode) return;
    setPhase({ kind: "saving" });
    const file = await native.call<string | null>("computer:stopRecording", phase.path).catch(() => null);
    if (!file) { setPhase({ kind: "failed", reason: "A gravação não foi salva. Tente de novo." }); return; }
    window.dispatchEvent(new CustomEvent("bots:taught", { detail: { conversationId: mode.conversationId, path: file } }));
    await setTakenOver(false);
    setMode(null); setPhase({ kind: "idle" });
  };
  useEscape(mode ? () => { if (phase.kind !== "saving") void close(); } : null);
  useEffect(() => {
    if (phase.kind !== "recording") return;
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); void stop(); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [phase.kind]);

  if (!mode) return null;
  const elapsed = phase.kind === "recording" ? (Date.now() - phase.since) / 1000 : 0;
  const text = phase.kind === "failed" ? <><Icon name="exclamationmark.triangle" size={14} />{phase.reason}</>
    : phase.kind === "saving" ? "Salvando a gravação…"
    : phase.kind === "recording" ? `Gravando ${mmss(elapsed)}. Faça a tarefa do seu jeito e pare quando terminar.`
    : mode.kind === "help" ? `O Bot pediu: ${mode.reason} Quando terminar, toque em Terminei.`
    : "Faça a tarefa você mesmo enquanto grava. O Bot aprende os passos e consegue repeti-los sozinho depois.";
  return (
    <div className="teach-stage">
      <div className="teach-bar">
        <span className="t-body grow row" style={{ gap: 6 }}>{text}</span>
        {mode.kind === "help" ? <Button variant="primary" disabled={phase.kind !== "ready"} onClick={() => void close()} title="Devolve o computador ao Bot, que continua daqui">Terminei</Button>
          : phase.kind === "recording" ? <button type="button" className="record-btn" title="Ctrl+Enter" onClick={() => void stop()}><Icon name="stop.fill" size={12} />Parar gravação</button>
          : <button type="button" className="record-btn" disabled={phase.kind !== "ready"} onClick={() => void start()}><Icon name="record.circle" size={14} />Iniciar gravação</button>}
        <IconButton icon="xmark" label={phase.kind === "recording" ? "Parar e fechar" : "Fechar"} disabled={phase.kind === "saving"} onClick={() => void close()} />
      </div>
      <div style={{ width: "min(960px, 100%)" }}>
        {phase.kind === "preparing" ? <div className="live-screen center-fill" style={{ color: "#fff" }}>Ligando o computador…</div>
          : phase.kind !== "failed" && <LiveScreen interactive taken recording={phase.kind === "recording"} />}
      </div>
      {(phase.kind === "ready" || phase.kind === "recording") && (
        <div className="teach-pill">
          <span className="t-small">Você está no controle</span>
          {/* Helping the Bot: Terminei is up top already, so just who has the screen. */}
          {mode.kind === "teach" && <Button size="sm" onClick={() => void (phase.kind === "recording" ? stop() : close())}>{phase.kind === "recording" ? "Parar" : "Fechar"}</Button>}
        </div>
      )}
    </div>
  );
}
