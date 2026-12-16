// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The parts of the old panel and Editar Bot the Bot's page reuses as they were (DetailsPanel.swift: routinesTab,
// queue, usageTab, access; BotPageParts): its routines with the pile, the queue with Pausar, the plan's use and
// what it may reach. The screen in a window is here too (ScreenSheet), the Computador row and the chat open it.
import { useEffect, useState } from "react";
import {
  useApp, useDerived, setPaused, stop, loadUsage, loadLocalExecution, requestLocalExecution, botUses, advancedMode, select,
  setRoutineEnabled, deleteRoutines, openBot, LOCAL_EXECUTION_MODES, type LocalExecution,
} from "../../../lib/store.ts";
import { limitLine, limitName, nearLimit, type BotRow, type RoutineRow } from "../../../lib/models.ts";
import { computerNote, queue, queueTitle, routinesOf, usageOf, waitingFor, planLimits } from "../../../lib/derive.ts";
import { usageLabel, usageToday, usageWeek, USAGE_NOTE } from "../../../lib/usage.ts";
import { emptyQueueLine, noRoutinesLine, routinesPausedLabel, routinesDeletedLabel, routineWhen } from "../../../lib/panelExtra.ts";
import { Button, Toggle, ChoiceMenu } from "../../../ui/kit.tsx";
import { Icon } from "../../../ui/Icon.tsx";
import { HUES } from "../../../ui/Mascot.tsx";
import { hueIndex } from "../../../lib/mascot.ts";
import { useBulk, BulkHeader, BulkList, BulkRow, BulkActionBar, UndoStackToast } from "../../../ui/Bulk.tsx";
import { ComputerPanel, useBotScreen } from "../../setup/Computer.tsx";
import { AntigravityToolsButton, useAntigravityAllows } from "../../settings/Antigravity.tsx";
import { RoutineCard, importRoutineFile, saveRoutineTemplate } from "../Routines.tsx";
import { ComputerViewer } from "../BotScreen.tsx";
import { PanelGroup, PanelNote, PanelRow, PanelSheet } from "../PanelParts.tsx";

// ── Rotinas ─────────────────────────────────────────────────────────────────

/**
 * Its routines, and a line on how to make one (in the chat, like Grok Bot). Picking several: Pausar and Apagar,
 * with the pile and Desfazer (Bento's spec, 22/10). `onChat`: leaving Editar Bot before opening the chat.
 */
export function BotRoutines({ bot, onChat }: { bot: BotRow; onChat?: () => void }) {
  const bulk = useBulk<string>();
  const all = useDerived((s) => routinesOf(s, bot.id));
  const routines = bulk.visible(all);
  const [open, setOpen] = useState<string | null>(null);
  const openRow = useApp((s) => (open ? s.routines[open] : undefined));
  const picked = () => routines.filter((r) => bulk.isSelected(r.id));
  /** Paused now; Desfazer turns back on the ones that were on. */
  const pause = () => {
    const list = picked(), wereOn = list.filter((r) => r.enabled);
    for (const r of wereOn) void setRoutineEnabled(r, false);
    bulk.applied({ ids: list.map((r) => r.id), label: routinesPausedLabel(list.length), titles: list.map((r) => r.name), revert: () => {
      for (const r of wereOn) { const now = useApp.getState().routines[r.id]; if (now) void setRoutineEnabled(now, true); }
    } });
  };
  const remove = () => {
    const list = picked();
    bulk.delete({ ids: list.map((r) => r.id), label: routinesDeletedLabel(list.length), titles: list.map((r) => r.name), commit: deleteRoutines });
  };
  return (
    <div className="col" style={{ gap: 8 }}>
      {(routines.length > 1 || bulk.batch) && (
        <div className="col" style={{ gap: 4 }}>
          <BulkHeader bulk={bulk} title="Rotinas" count={routines.length} destroy={{ title: `Apagar ${bulk.selected.size}`, role: "destroy", run: remove }} />
          <UndoStackToast bulk={bulk} />
        </div>
      )}
      {!routines.length ? (
        <NoRoutines bot={bot} onChat={onChat} />
      ) : (
        <>
          <PanelGroup title={routines.length > 1 ? undefined : "Rotinas"}>
            <BulkList bulk={bulk} order={routines.map((r) => r.id)}>
              {routines.map((r) => (
                <BulkRow key={r.id} id={r.id} bulk={bulk} label={r.name}>
                  <PanelRow icon="clock" title={r.name} detail={routineWhen(r)} onClick={() => setOpen(r.id)}>
                    <RoutineToggle r={r} />
                  </PanelRow>
                </BulkRow>
              ))}
            </BulkList>
          </PanelGroup>
          <BulkActionBar bulk={bulk} actions={[
            { title: `Pausar ${bulk.selected.size}`, run: pause },
            { title: `Apagar ${bulk.selected.size}`, role: "destroy", run: remove },
          ]} />
        </>
      )}
      {openRow && <PanelSheet title="" width={440} onClose={() => setOpen(null)}><RoutineCard r={openRow} /></PanelSheet>}
    </div>
  );
}

/** No routines yet: what they are and a way to make one, in a card (Alex, 28/10). */
function NoRoutines({ bot, onChat }: { bot: BotRow; onChat?: () => void }) {
  const hue = HUES[hueIndex(bot.avatar_seed)];
  return (
    <div className="col no-routines" style={{ "--hue": hue } as React.CSSProperties}>
      <span className="no-routines-icon"><Icon name="clock.arrow.circlepath" size={18} weight="semibold" color={hue} /></span>
      <span className="no-routines-title">Nenhuma rotina ainda</span>
      <span className="t-small muted">{noRoutinesLine(bot.name)}</span>
      {/* Opens the Bot's chat: you say what and when, it sets the routine up. */}
      <Button size="sm" onClick={() => { onChat?.(); openBot(bot.id); }}><span className="row" style={{ gap: 6 }}><Icon name="bubble.left.and.text.bubble.right" size={12} />Criar no chat</span></Button>
    </div>
  );
}

function RoutineToggle({ r }: { r: RoutineRow }) {
  return <Toggle checked={r.enabled} label={r.name} tint="var(--accent-ink)" onChange={(v) => void setRoutineEnabled(r, v)} />;
}

/** The routines and, in advanced mode, the JSON tools as two quiet buttons under the list (Alex, 28/10). */
export function RoutinesPart({ bot, onChat }: { bot: BotRow; onChat?: () => void }) {
  const advanced = advancedMode();
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="col" style={{ gap: 12 }}>
      <BotRoutines bot={bot} onChat={onChat} />
      {advanced && (
        <div className="row" style={{ gap: 4 }}>
          <Button size="sm" variant="ghost" onClick={async () => { const n = await importRoutineFile(bot.id); if (n) setNote(n); }}><span className="row" style={{ gap: 6 }}><Icon name="square.and.arrow.down" size={12} />Importar JSON</span></Button>
          <Button size="sm" variant="ghost" onClick={async () => { const n = await saveRoutineTemplate(); if (n) setNote(n); }}><span className="row" style={{ gap: 6 }}><Icon name="doc.badge.arrow.up" size={12} />Baixar modelo</span></Button>
        </div>
      )}
      {advanced && note && <div className="t-small muted">{note}</div>}
    </div>
  );
}

// ── Fila ────────────────────────────────────────────────────────────────────

/** What waits for this Bot (routines, other Bots' messages, yours while it's paused), each one cancelable, and the switch that holds the queue. */
export function QueuePart({ bot, onGo }: { bot: BotRow; onGo: (then: () => void) => void }) {
  const waiting = useDerived((s) => queue(s, bot.id));
  // Read as it draws (the titles are new objects each time; the queue's runs redraw this).
  const titles = waiting.map((r) => queueTitle(useApp.getState(), r));
  const paused = bot.paused === true;
  return (
    <PanelGroup title="Fila">
      <PanelRow icon="pause.fill" title={paused ? "Pausado" : `Pausar ${bot.name}`} detail={paused ? "Nada novo começa até você retomar." : "O que está fazendo termina, o resto espera."}>
        <Toggle checked={paused} label={`Pausar ${bot.name}`} tint="var(--accent-ink)" onChange={(v) => void setPaused(bot.id, v)} />
      </PanelRow>
      {waiting.map((run, i) => {
        const q = titles[i];
        if (!q) return null;
        return (
          <PanelRow key={run.id} icon={q.symbol} title={q.title} detail={[q.detail, waitingFor(run.created_at)].filter(Boolean).join(" · ")}
            onClick={() => onGo(() => select(run.conversation_id))}>
            <button type="button" className="icon-btn" style={{ width: 24, height: 24 }} title="Tirar da fila" aria-label={`Tirar da fila: ${q.title}`} onClick={() => void stop(run.id)}>
              <Icon name="xmark" size={11} weight="semibold" color="var(--text-subtle)" />
            </button>
          </PanelRow>
        );
      })}
      {!waiting.length && <PanelNote>{emptyQueueLine(bot.name)}</PanelNote>}
    </PanelGroup>
  );
}

// ── Uso ─────────────────────────────────────────────────────────────────────

/**
 * How much of its brain's plan is used, as the engine says it, for everyone (Alex 01/11, Grok Bot's "9% da cota
 * semanal"); brains that don't say it show what the week cost; today and the week in advanced mode.
 */
export function UsagePart({ bot }: { bot: BotRow }) {
  const advanced = advancedMode();
  const today = useApp((s) => usageLabel(usageOf(s, bot.id, usageToday())));
  const week = useApp((s) => usageLabel(usageOf(s, bot.id, usageWeek())));
  const plan = useDerived((s) => planLimits(s, bot));
  useEffect(() => { void loadUsage(); }, [advanced]);
  return (
    <>
      {plan ? (
        <PanelGroup title={`Plano do ${plan.brain}`}>
          {plan.limits.windows.map((w) => <PanelRow key={`${w.kind}|${w.label ?? ""}`} icon={w.kind === "5h" ? "clock" : "calendar"} title={limitName(w.kind, w.label)} value={limitLine(w)} />)}
          {nearLimit(plan.limits) && <PanelNote>Perto do limite. Quando acabar, o Bot passa para o cérebro reserva, se tiver um.</PanelNote>}
        </PanelGroup>
      ) : !advanced && (
        <PanelGroup title="Uso"><PanelRow icon="calendar" title="Últimos 7 dias" value={week} /></PanelGroup>
      )}
      {advanced && (
        <PanelGroup title="Uso">
          <PanelRow icon="chart.bar" title="Hoje" value={today} />
          <PanelRow icon="calendar" title="Últimos 7 dias" value={week} />
          <PanelNote subtle>{USAGE_NOTE}</PanelNote>
        </PanelGroup>
      )}
    </>
  );
}

// ── Acesso ──────────────────────────────────────────────────────────────────

/** O que pode acessar: its computer (the screen in a window), commands on this PC (a menu that applies at once) and its apps. */
export function AccessPart({ bot }: { bot: BotRow }) {
  const mode = useApp((s) => s.localExecution);
  const apps = useDerived((s) => Object.values(s.connectors).filter((c) => c.status === "connected"));
  const used = apps.filter((c) => botUses(c, bot.id)).length;
  const [screen, setScreen] = useState(false);
  useEffect(() => { void loadLocalExecution(); }, []);
  return (
    <>
      <PanelGroup title="O que pode acessar">
        <PanelRow icon="display" title="Computador" value="Tudo liberado" chevron onClick={() => setScreen(true)} />
        <PanelRow icon="apple.terminal.fill" title="Comandos">
          <ChoiceMenu value={mode} onChange={(v) => requestLocalExecution(v as LocalExecution)} options={LOCAL_EXECUTION_MODES.map((m) => ({ id: m.id, title: m.title }))} />
        </PanelRow>
        <PanelRow icon="square.grid.2x2.fill" title="Apps conectados" value={apps.length ? `${used} de ${apps.length}` : "Nenhum"} chevron onClick={() => useApp.setState({ showConnectors: true })} />
      </PanelGroup>
      {screen && <ScreenSheet bot={bot} onClose={() => setScreen(false)} />}
    </>
  );
}

// ── the screen in a window ──────────────────────────────────────────────────

/** The Bot's screen on the Bots' computer, in a window: big with its own screen; otherwise why there's none yet. */
export function ScreenSheet({ bot, onClose }: { bot: BotRow; onClose: () => void }) {
  const mine = useBotScreen(bot.id);
  useEffect(() => { void loadLocalExecution(); }, []);
  const [allows, setAllows] = useAntigravityAllows();
  const note = useDerived((s) => computerNote(s, bot, allows));
  if (mine.own) return <ComputerViewer bot={bot} onClose={onClose} />;
  return (
    <PanelSheet title={`Tela de ${bot.name}`} width={640} onClose={onClose}>
      <div className="col" style={{ gap: 12 }}>
        <ComputerPanel bot={bot} />
        {note && <AntigravityNote note={note} onAllowed={() => setAllows(true)} />}
      </div>
    </PanelSheet>
  );
}

/** Antigravity only uses the Bots' computer once you allow its tools: the line and the button that does it. */
export function AntigravityNote({ note, onAllowed }: { note: string; onAllowed: () => void }) {
  return (
    <div className="col" style={{ gap: 8, alignItems: "flex-start", paddingBottom: 2 }}>
      <span className="t-small row" style={{ gap: 6, color: "var(--warning)", alignItems: "flex-start" }}>
        <Icon name="exclamationmark.triangle" size={13} style={{ flexShrink: 0, marginTop: 2 }} />{note}
      </span>
      <AntigravityToolsButton onAllowed={onAllowed} />
    </div>
  );
}
