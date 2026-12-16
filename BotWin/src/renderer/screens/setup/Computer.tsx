// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bots' computer panel and its live screen (ComputerScreen.swift; spec/screens.md §10).
import { useEffect, useRef, useState } from "react";
import { native, on, HOST } from "../../lib/native.ts";
import { useApp } from "../../lib/store.ts";
import { Button, IconButton, Spinner, Dialog } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { ScreenBuddy } from "../../ui/ScreenBuddy.tsx";

export type Phase = "unknown" | "missing" | "asleep" | "waking" | "awake" | "failed";
export type ComputerState = { phase: Phase; error?: string };

/** Screen N's web viewer (botd's screens.ts): 47080 for screen 1, 47079+N for a Bot's own. */
export const viewerPort = (screen: number) => (screen > 1 ? 47079 + screen : 47080);

/** Polls the computer (and that screen) every 4 s while mounted, and right after it changes. */
export function useComputer(screen = 1) {
  const [st, setSt] = useState<ComputerState>({ phase: "unknown" });
  useEffect(() => {
    let alive = true;
    const refresh = () => native.call<ComputerState>("computer:state", screen).then((s) => alive && setSt(s)).catch(() => alive && setSt({ phase: "missing" }));
    void refresh();
    const t = setInterval(refresh, 4000);
    const off = on("computer:changed", () => void refresh());
    return () => { alive = false; clearInterval(t); off(); };
  }, [screen]);
  return {
    ...st,
    wake: () => { setSt({ phase: "waking" }); return native.call<boolean>("computer:wake", screen); },
    sleep: () => { setSt({ phase: "asleep" }); return native.call("computer:sleep"); },
  };
}

export type BotScreen = { screen: number; own: boolean; multi: boolean };
/** The screen a Bot works on (ComputerModel.screen(of:) / hasScreen), looked at again every 4 s: it changes when the Bot starts or stops using the computer. */
export function useBotScreen(botId: string | null | undefined): BotScreen {
  const [v, setV] = useState<BotScreen>({ screen: 1, own: true, multi: false });
  useEffect(() => {
    if (!botId) { setV({ screen: 1, own: true, multi: false }); return; }
    let alive = true;
    const refresh = () => native.call<BotScreen>("computer:screenOf", botId).then((r) => {
      if (alive) setV((old) => (old.screen === r.screen && old.own === r.own && old.multi === r.multi ? old : r));
    }).catch(() => {});
    void refresh();
    const t = setInterval(refresh, 4000);
    return () => { alive = false; clearInterval(t); };
  }, [botId]);
  return v;
}

/** Takeover: botd makes the Bots on that screen wait while its mark ("takeover", "takeover-N") exists. */
export const setTakenOver = (on: boolean, screen = 1) => native.files.setTakeover(on, screen);

/** noVNC from inside the computer, scaled to fit; view-only unless you have the controls. */
export function LiveScreen({ interactive, taken, recording, style, screen = 1 }: { interactive: boolean; taken?: boolean; recording?: boolean; style?: React.CSSProperties; screen?: number }) {
  const [password, setPassword] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => { void native.call<string>("computer:vncPassword").then(setPassword); }, []);
  useEffect(() => { if (interactive) setTimeout(() => ref.current?.focus(), 300); }, [interactive]);
  if (!password) return <div className="live-screen center-fill"><Spinner size={16} /></div>;
  // noVNC's vnc_lite reads view_only as text, so "false" still meant view only (Assumir controle did nothing,
  // Pessoa3 26/10): it goes in only to watch.
  const src = `http://127.0.0.1:${viewerPort(screen)}/vnc_lite.html?password=${encodeURIComponent(password)}&scale=true${interactive ? "" : "&view_only=1"}&reconnect=true&n=${nonce}`;
  return (
    <div className="live-screen" style={{ borderColor: recording ? "var(--danger)" : taken ? "var(--accent-fill)" : "var(--border)", borderWidth: recording || taken ? 2 : 1, ...style }}>
      <iframe ref={ref} key={`${screen}-${interactive}-${nonce}`} src={src} title="Tela do computador dos Bots" onError={() => setTimeout(() => setNonce(nonce + 1), 1500)} />
      {/* While you only watch: with your hands on it, the pointer is yours. */}
      {!interactive && <ScreenBuddy screen={screen} />}
    </div>
  );
}

/**
 * The computer's screen with its controls (ComputerPanel in ComputerScreen.swift). With a Bot, it is
 * that Bot's screen: its own (2 and up) while it uses the computer, never another Bot's; on one
 * screen for all (WSL today), the main one, which is everyone's.
 */
export function ComputerPanel({ bot }: { bot?: { id: string; name: string } } = {}) {
  const mine = useBotScreen(bot?.id);
  const n = mine.screen;
  const c = useComputer(n);
  const [taken, setTaken] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => () => { if (taken) void setTakenOver(false, n); }, [taken, n]);
  const take = (v: boolean) => { setTaken(v); void setTakenOver(v, n); };

  if (bot && !mine.own) {
    // Never another Bot's screen: this one has none until it uses the computer.
    return (
      <div className="card" style={{ padding: 12 }}>
        <div className="screen-placeholder col">
          <Icon name="display" size={24} color="var(--text-muted)" />
          <span className="t-body">{bot.name} não está usando o computador agora</span>
          <span className="t-caption subtle">Quando começar, a tela de {bot.name} aparece aqui.</span>
        </div>
      </div>
    );
  }

  let screen;
  if (c.phase === "awake") screen = (
    <div style={{ position: "relative" }}>
      <LiveScreen interactive={taken} taken={taken} screen={n} />
      <span className="live-badge t-caption"><Icon name={taken ? "cursorarrow" : "dot.radiowaves.left.and.right"} size={11} />{taken ? "Você está no controle" : "Ao vivo"}</span>
    </div>
  );
  else if (c.phase === "asleep") screen = (
    <div className="screen-placeholder col"><Icon name="moon.zzz" size={22} color="var(--text-muted)" /><span className="t-small muted">O computador está descansando</span><Button size="sm" onClick={() => void c.wake()}>Ligar</Button></div>
  );
  else if (c.phase === "missing") screen = (
    <div className="screen-placeholder col"><Icon name="desktopcomputer.trianglebadge.exclamationmark" size={22} color="var(--text-muted)" /><span className="t-small muted" style={{ textAlign: "center" }}>O computador dos Bots ainda não foi criado neste {HOST}.</span>
      <Button size="sm" onClick={() => useApp.setState({ showSetup: true, showSettings: false })}>Preparar este {HOST}</Button></div>
  );
  else if (c.phase === "failed") screen = (
    <div className="screen-placeholder col"><Icon name="exclamationmark.triangle" size={20} color="var(--danger)" /><span className="t-small">Não deu para ver a tela</span><span className="t-small muted">{c.error}</span></div>
  );
  else screen = <div className="screen-placeholder col"><Spinner size={16} /></div>;

  return (
    <div className="card" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
      {bot && n > 1 && <span className="t-caption subtle">Tela {n}, de {bot.name}.</span>}
      {screen}
      {c.phase === "awake" && (
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <Button size="sm" variant={taken ? "primary" : "secondary"} onClick={() => take(!taken)}
            title={taken ? "Seu mouse e teclado param de ir para a tela." : "Use mouse e teclado na tela do computador, por exemplo para entrar numa conta."}>{taken ? "Devolver ao Bot" : "Assumir controle"}</Button>
          <IconButton icon="arrow.up.left.and.arrow.down.right" label="Ampliar" size={24} onClick={() => setExpanded(true)} />
          <span className="grow" />
          <Button size="sm" variant="ghost" onClick={() => { take(false); void c.sleep(); }}>Pôr para dormir</Button>
        </div>
      )}
      {expanded && (
        <Dialog width={Math.min(window.innerWidth - 80, 1100)} onClose={() => setExpanded(false)}>
          <div className="col" style={{ gap: 10 }}>
            <LiveScreen interactive={taken} taken={taken} screen={n} style={{ minWidth: 640 }} />
            <div className="row" style={{ gap: 8 }}>
              <Button size="sm" variant={taken ? "primary" : "secondary"} onClick={() => take(!taken)}>{taken ? "Devolver ao Bot" : "Assumir controle"}</Button>
              <span className="grow" />
              <Button size="sm" onClick={() => setExpanded(false)}>Fechar</Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
