// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A Bot's screen, as Grok Bot shows it (ComputerScreen.swift ComputerPanel / ComputerViewer, 1.2; Alex, 20/10:
// "quero essa tela mais simples"): in the profile's Computador tab just the live picture and "Abrir" on it.
// While the Bot's own screen is off it sleeps there instead of an empty screen; a click wakes it and shows its
// screen. Opened, the screen is big with one pill (Assumir controle / Você está no controle · Parar) and the
// rest in "…" (Mexer junto, Pôr para dormir). Builds on setup/Computer.tsx (useComputer, useBotScreen, LiveScreen).
import { useEffect, useRef, useState } from "react";
import { useApp, openScreen } from "../../lib/store.ts";
import type { BotRow } from "../../lib/models.ts";
import { HOST, native } from "../../lib/native.ts";
import { screenCardText, SCREEN_LATE_MS } from "../../lib/panelExtra.ts";
import { Button, Dialog, Popover, Spinner } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { SleepingMascot } from "../../ui/Sleeping.tsx";
import { HUES, Mascot } from "../../ui/Mascot.tsx";
import { hueIndex } from "../../lib/mascot.ts";
import { LiveScreen, setTakenOver, useBotScreen, useComputer } from "../setup/Computer.tsx";

/** "Mexer junto": your mouse and keyboard go to the screen and the Bot keeps working (botd doesn't wait for this mark). */
const setTogether = (on: boolean, screen: number) => native.files.marker(screen === 1 ? "together" : `together-${screen}`, on);

const isWorking = (botId: string) => Object.values(useApp.getState().runs).some((r) => r.bot_id === botId && (r.status === "running" || r.status === "waiting_user"));

/** The Computador tab of a Bot's profile. */
export function BotComputerTab({ bot }: { bot: BotRow }) {
  const mine = useBotScreen(bot.id);
  const c = useComputer(mine.screen);
  const working = useApp((s) => Object.values(s.runs).some((r) => r.bot_id === bot.id && (r.status === "running" || r.status === "waiting_user")));
  const [peek, setPeek] = useState(false);
  const [waking, setWaking] = useState(false);
  const [askedAt, setAskedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [hover, setHover] = useState(false);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  /** Wakes it: the eyes open, a hop, then its screen. botd switches its own screen on and the computer if it slept. */
  const wakeNow = () => {
    if (c.phase === "asleep" || c.phase === "failed") void c.wake();
    openScreen(bot.id);
    setAskedAt(Date.now()); setWaking(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { setPeek(true); setWaking(false); }, reduce ? 0 : 650);
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  // You came to this Bot with the profile on Computador: it wakes by itself (Grok Bot).
  useEffect(() => {
    if (useApp.getState().autoWakeBot !== bot.id) return;
    useApp.setState({ autoWakeBot: null });
    if (isWorking(bot.id)) return;
    // Not when you keep the computer off (Ajustes): then only Ligar turns it on.
    if (c.phase === "awake") wakeNow();
    else void native.call<boolean>("computer:startsByItself").then((on) => { if (on !== false) wakeNow(); }).catch(() => wakeNow());
  }, [bot.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Its screen switched off while shown (it rested, or another Bot needed the place): asleep again.
  useEffect(() => { if (!mine.own) { setPeek(false); setAskedAt(null); } }, [mine.own]);
  // The "Nenhuma tela livre agora" clock, only while waiting for the screen.
  useEffect(() => {
    if (!peek || mine.own) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [peek, mine.own]);

  let body;
  if (!peek && !mine.own) {
    // Asleep only while its screen is off; a turn ending doesn't put it to sleep (botd switches it off).
    const t = screenCardText(bot.name, waking, working);
    body = (
      <button type="button" className="screen-card" disabled={c.phase === "missing"} onClick={wakeNow} aria-label={`Acordar ${bot.name} e ver a tela`}>
        <SleepingMascot seed={bot.avatar_seed} size={64} awake={waking} />
        <span className="col" style={{ gap: 2, alignItems: "center" }}>
          <span className="t-body semibold">{t.title}</span>
          <span className="t-caption subtle" style={{ fontWeight: 400, textAlign: "center" }}>{t.line}</span>
        </span>
      </button>
    );
  } else if (peek && !mine.own) {
    // Woken, its screen not on yet. If it isn't in 20 s, every screen on has a Bot working now.
    const late = now - (askedAt ?? now) > SCREEN_LATE_MS;
    body = (
      <div className="screen-card still">
        {late ? (
          <>
            <Icon name="display.2" size={22} color="var(--text-muted)" />
            <span className="t-body semibold">Nenhuma tela livre agora</span>
            <span className="t-caption subtle" style={{ fontWeight: 400, textAlign: "center" }}>Todas as telas ligadas estão com Bots trabalhando. Tente de novo daqui a pouco.</span>
            <Button size="sm" onClick={wakeNow}>Tentar de novo</Button>
          </>
        ) : (
          // The screen turning on, like the Mac (Alex, 28/10): a glow in the Bot's colour, the mascot floating, a light along a bar.
          <div className="col screen-waking" style={{ "--hue": HUES[hueIndex(bot.avatar_seed)] } as React.CSSProperties} aria-label={`Abrindo a tela de ${bot.name}…`}>
            <span className="screen-waking-glow"><span className="screen-waking-bob"><Mascot seed={bot.avatar_seed} size={52} /></span></span>
            <span className="screen-waking-bar"><span /></span>
            <span className="t-caption subtle" style={{ fontWeight: 400 }}>Abrindo a tela de {bot.name}…</span>
          </div>
        )}
      </div>
    );
  } else if (c.phase === "awake") {
    body = (
      <button type="button" className="screen-live" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onClick={() => setOpen(true)} aria-label={`Abrir a tela de ${bot.name}`}>
        <LiveScreen interactive={false} screen={mine.screen} style={{ pointerEvents: "none" }} />
        {hover && <span className="screen-open t-small"><Icon name="arrow.up.left.and.arrow.down.right" size={12} />Abrir</span>}
      </button>
    );
  } else {
    body = <ScreenState phase={c.phase} error={c.error} onWake={() => void c.wake()} onRetry={() => { void c.wake(); openScreen(bot.id); }} />;
  }
  return (
    <div className="col" style={{ gap: 4, alignItems: "center" }}>
      {body}
      <span className="t-caption subtle" style={{ fontWeight: 400 }}>Tela de {bot.name}</span>
      {open && <ComputerViewer bot={bot} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** The screen when it isn't showing: waking, asleep (with Ligar), missing or broken. */
function ScreenState({ phase, error, onWake, onRetry }: { phase: string; error?: string; onWake: () => void; onRetry: () => void }) {
  if (phase === "asleep") return (
    <div className="screen-card still"><Icon name="moon.zzz" size={22} color="var(--text-muted)" /><span className="t-small muted">O computador está descansando</span><Button size="sm" onClick={onWake}>Ligar</Button></div>
  );
  if (phase === "missing") return (
    <div className="screen-card still">
      <Icon name="desktopcomputer.trianglebadge.exclamationmark" size={20} color="var(--text-muted)" />
      <span className="t-small muted" style={{ textAlign: "center" }}>O computador dos Bots ainda não foi criado neste {HOST}.</span>
      <Button size="sm" onClick={() => useApp.setState({ showSetup: true, showSettings: false })}>Preparar este {HOST}</Button>
    </div>
  );
  if (phase === "failed") return (
    <div className="screen-card still">
      <Icon name="exclamationmark.triangle" size={20} color="var(--danger)" />
      <span className="t-small">Não deu para ver a tela</span>
      {error && <span className="t-caption subtle" style={{ fontWeight: 400, textAlign: "center" }}>{error}</span>}
      <Button size="sm" onClick={onRetry}>Tentar de novo</Button>
    </div>
  );
  return <div className="screen-card still"><Spinner size={14} /><span className="t-caption subtle" style={{ fontWeight: 400 }}>Conectando…</span></div>;
}

/**
 * A Bot's screen, big. You watch; "Assumir controle" sends your mouse and keyboard to it (the Bot waits), and
 * the pill turns into "Você está no controle · Parar". Everything else is in "…". Closing hands the screen back.
 */
export function ComputerViewer({ bot, onClose }: { bot: BotRow; onClose: () => void }) {
  const mine = useBotScreen(bot.id);
  const n = mine.screen;
  const c = useComputer(n);
  const [taken, setTaken] = useState(false);
  const [together, setTogetherState] = useState(false);
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const take = (v: boolean) => { setTaken(v); void setTakenOver(v, n); if (v && together) { setTogetherState(false); void setTogether(false, n); } };
  const join = (v: boolean) => { setTogetherState(v); void setTogether(v, n); if (v && taken) { setTaken(false); void setTakenOver(false, n); } };
  // The Bot never waits on a window you closed.
  useEffect(() => () => { void setTakenOver(false, n); void setTogether(false, n); }, [n]);
  const control = taken || together;
  return (
    <Dialog width={Math.min(window.innerWidth - 80, 1280)} onClose={onClose}>
      <div className="col" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 6, paddingRight: 28 }}>
          <span className="t-title grow">Tela de {bot.name}</span>
          {c.phase === "awake" && (
            <button type="button" className="icon-btn" style={{ width: 28, height: 28 }} aria-label="Mais opções da tela" title="Mais opções da tela"
              onClick={(e) => setMenu((e.currentTarget as HTMLElement).getBoundingClientRect())}>
              <Icon name="ellipsis" size={14} />
            </button>
          )}
        </div>
        {c.phase === "awake"
          ? <LiveScreen interactive={control} taken={control} screen={n} style={{ minWidth: 640, aspectRatio: "16 / 10" }} />
          : <ScreenState phase={c.phase} error={c.error} onWake={() => void c.wake()} onRetry={() => { void c.wake(); openScreen(bot.id); }} />}
        {c.phase === "awake" && (
          <div className="row" style={{ justifyContent: "center" }}>
            <span className="screen-pill row">
              {control ? (
                <>
                  <span className="row t-small" style={{ gap: 6 }}><Icon name={taken ? "hand.point.up.left" : "person.2"} size={13} />{taken ? "Você está no controle" : "Você e o Bot, juntos"}</span>
                  <Button size="sm" variant="primary" onClick={() => { take(false); join(false); }}>Parar</Button>
                </>
              ) : (
                <>
                  <span className="row t-small muted" style={{ gap: 6 }}><Icon name="dot.radiowaves.left.and.right" size={13} />Ao vivo</span>
                  <Button size="sm" variant="primary" title="Use mouse e teclado na tela, por exemplo para entrar numa conta. O Bot espera até você parar." onClick={() => take(true)}>Assumir controle</Button>
                </>
              )}
            </span>
          </div>
        )}
      </div>
      {menu && (
        <Popover anchor={menu} onClose={() => setMenu(null)} align="end">
          <div className="menu-card" style={{ minWidth: 240 }}>
            <button type="button" className="menu-row" onClick={() => { setMenu(null); join(!together); }}>
              <span className="menu-icon"><Icon name="person.2" size={13} /></span>{together ? "Parar de mexer junto" : "Mexer junto (o Bot continua)"}
            </button>
            <div className="menu-divider" />
            <button type="button" className="menu-row" onClick={() => { setMenu(null); take(false); join(false); void c.sleep(); }}>
              <span className="menu-icon"><Icon name="moon" size={13} /></span>Pôr para dormir
            </button>
          </div>
        </Popover>
      )}
    </Dialog>
  );
}
