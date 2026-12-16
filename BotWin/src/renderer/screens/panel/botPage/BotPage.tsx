// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A Bot's page (BotMac BotPage.swift, Alex 12/11): its colour on top with the mascot, name, role and Conversar; the
// tabs Visão geral, Instruções, Memória, Atividade and "Mais" (Biblioteca, Computador, Acesso); one bar at the foot
// to save the name, role and instructions together (Ctrl+S). Menus and switches (brain, routines, pause, commands)
// still apply at once, like Ajustes. The side panel and Editar Bot (the list's menu) are this same page. No state
// chip on top: the chat says what it's doing (Alex, 14/11).
import { useEffect, useState } from "react";
import { create } from "zustand";
import { useApp, useDerived, rename, updateBot, setProfileTab, directConversation, openBot, select, loadLocalExecution } from "../../../lib/store.ts";
import type { BotRow } from "../../../lib/models.ts";
import { computerNote, engines } from "../../../lib/derive.ts";
import {
  botOverview, draftChanges, draftProblem, factTarget, jobCount, noTasksLine, overviewWork, pageTab, savePlan, workChip,
  JOB_LIMIT, type BotDraft, type BotPageTab,
} from "../../../lib/botPage.ts";
import { Confirm, IconButton, Popover, useEscape, useLeave } from "../../../ui/kit.tsx";
import { BotAvatar } from "../../../ui/Avatar.tsx";
import { Icon } from "../../../ui/Icon.tsx";
import { HUES } from "../../../ui/Mascot.tsx";
import { hueIndex } from "../../../lib/mascot.ts";
import { useBotScreen, useComputer } from "../../setup/Computer.tsx";
import { useAntigravityAllows } from "../../settings/Antigravity.tsx";
import { AvatarEditor } from "../AvatarEditor.tsx";
import { BrainRows } from "../Brain.tsx";
import { MemoryList, SkillList } from "../Knowledge.tsx";
import { BotComputerTab } from "../BotScreen.tsx";
import { PanelFiles, PanelGroup } from "../PanelParts.tsx";
import { DraftField, PageGroup, PageHero, PageNote, PageRow, PageTabs, SaveBar } from "./Parts.tsx";
import { OverviewView } from "./Overview.tsx";
import { AccessPart, AntigravityNote, QueuePart, RoutinesPart, UsagePart } from "./Sections.tsx";

/** What you typed and haven't saved, per page ("panel:<bot>" or "sheet:<bot>"): going to another Bot and back in the panel keeps it. */
const useDrafts = create<Record<string, BotDraft>>(() => ({}));
const draftKey = (inSheet: boolean, botId: string) => `${inSheet ? "sheet" : "panel"}:${botId}`;
const setDraft = (key: string, d: BotDraft | null) => useDrafts.setState((s) => {
  const next = { ...s };
  if (d) next[key] = d; else delete next[key];
  return next;
}, true);
const NO_DRAFT: BotDraft = {};
/** Whether this page has something to save (Editar Bot asks before closing and holds Esc while it does). */
export const useHasChanges = (bot: BotRow, inSheet: boolean) => useDrafts((s) => draftChanges(bot, s[draftKey(inSheet, bot.id)] ?? NO_DRAFT).length > 0);
/** Editar Bot closed: what it had typed goes with it. */
export const forgetSheetDraft = (botId: string) => setDraft(draftKey(true, botId), null);

export function BotPage({ bot, inSheet = false, onClose }: { bot: BotRow; inSheet?: boolean; onClose?: () => void }) {
  const key = draftKey(inSheet, bot.id);
  const draft = useDrafts((s) => s[key] ?? NO_DRAFT);
  const edit = (change: Partial<BotDraft>) => setDraft(key, { ...(useDrafts.getState()[key] ?? {}), ...change });
  const changes = draftChanges(bot, draft);
  const problem = draftProblem(draft);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const leave = useLeave();

  // Editar Bot opens on Instruções; the panel keeps its tab in the store, from Bot to Bot.
  const [sheetTab, setSheetTab] = useState<BotPageTab>("instructions");
  const storeTab = useApp((s) => pageTab(s.profileTab));
  const tab = inSheet ? sheetTab : storeTab;
  const setTab = (t: BotPageTab) => {
    if (inSheet) { setSheetTab(t); return; }
    setProfileTab(t);
    // Opening Computador yourself doesn't wake it: a click on the screen does.
    if (t === "computer") useApp.setState({ autoWakeBot: null });
  };

  const close = () => { if (!changes.length) leave(() => onClose?.()); else setConfirmLeave(true); };
  /** Leaves Editar Bot, when the page is one, before going somewhere in the main window. */
  const go = (action: () => void) => {
    if (inSheet) {
      if (changes.length) { setConfirmLeave(true); return; }
      onClose?.();
    }
    action();
  };

  const save = () => {
    if (problem) return;
    const p = savePlan(bot, draft);
    if (p.name) void rename(bot.id, p.name);
    if (p.label != null || p.description != null) {
      void updateBot(bot.id, { ...(p.label != null ? { label: p.label } : {}), ...(p.description != null ? { description: p.description } : {}) });
    }
    setDraft(key, null);
  };
  const discard = () => setDraft(key, null);

  // Its chat is the one open in the window (the page sits beside it, or Editar Bot over it): no Conversar then.
  const chatOpen = useApp((s) => { const id = directConversation(bot.id, s)?.id; return !!id && s.selectedConversationId === id; });
  const working = useApp((s) => Object.values(s.runs).some((r) => r.bot_id === bot.id && r.status === "running"));
  const [avatar, setAvatar] = useState<DOMRect | null>(null);
  const hue = HUES[hueIndex(bot.avatar_seed)];
  useEffect(() => { void loadLocalExecution(); }, []);

  return (
    <div className={`col bp-page${inSheet ? " in-sheet" : ""}`}>
      <div className="bp-scroll">
        <div className="col bp-column">
          <PageHero hue={hue} style={inSheet ? { paddingRight: 40 } : undefined}
            onChat={chatOpen ? null : () => go(() => openBot(bot.id))}
            avatar={
              <button type="button" className="avatar-edit" title="Editar avatar" onClick={(e) => setAvatar((e.currentTarget as HTMLElement).getBoundingClientRect())}>
                <BotAvatar seed={bot.avatar_seed} photo={bot.avatar_url} size={64} follow={{ near: 260 }} blinks working={working} />
                <span className="avatar-pencil"><Icon name="pencil.circle.fill" size={18} /></span>
              </button>
            }
            titles={<>
              <DraftField text={draft.name ?? bot.name} placeholder="Nome" className="bp-name" limit={60} required onChange={(v) => edit({ name: v })} />
              <DraftField text={draft.role ?? bot.label ?? ""} placeholder="Adicionar cargo" className="bp-role" limit={40} onChange={(v) => edit({ role: v })} />
            </>} />
          <PageTabs value={tab} onChange={setTab} />
          <div className="col bp-content">
            {tab === "info" ? <OverviewTab bot={bot} setTab={setTab} go={go} />
              : tab === "instructions" ? <InstructionsTab bot={bot} text={draft.description ?? bot.description} onChange={(v) => edit({ description: v })} />
              : tab === "memory" ? <MemoryTab bot={bot} />
              : tab === "activity" ? <ActivityTab bot={bot} go={go} leaveSheet={inSheet ? onClose : undefined} />
              : tab === "files" ? <LibraryTab bot={bot} />
              : tab === "computer" ? <ComputerTab bot={bot} />
              : <AccessPart bot={bot} />}
          </div>
        </div>
      </div>
      {changes.length > 0 && <SaveBar changes={changes} problem={problem} onDiscard={discard} onSave={save} />}
      {inSheet && <IconButton icon="xmark" label="Fechar" size={32} className="bp-sheet-close" onClick={close} />}
      {inSheet && changes.length > 0 && <EscAsks onEsc={() => setConfirmLeave(true)} />}
      {avatar && <Popover anchor={avatar} onClose={() => setAvatar(null)}><AvatarEditor bot={bot} /></Popover>}
      {confirmLeave && (
        <Confirm title="Sair sem salvar?" message={`O que você mudou em ${bot.name} se perde.`} confirm="Descartar" destructive
          onCancel={() => setConfirmLeave(false)} onConfirm={() => { setConfirmLeave(false); discard(); onClose?.(); }} />
      )}
    </div>
  );
}

/** Esc over Editar Bot with something typed asks first, like closing it (the sheet holds its own Esc meanwhile). */
function EscAsks({ onEsc }: { onEsc: () => void }) {
  useEscape(onEsc);
  return null;
}

// ── Visão geral ─────────────────────────────────────────────────────────────

function OverviewTab({ bot, setTab, go }: { bot: BotRow; setTab: (t: BotPageTab) => void; go: (action: () => void) => void }) {
  // The computer asleep says so when it has its own screen (ComputerModel.hasScreen) and nothing is going on.
  const mine = useBotScreen(bot.id);
  const phase = useComputer(mine.screen).phase;
  const data = useDerived((s) => {
    const free = !Object.values(s.runs).some((r) => r.bot_id === bot.id && (r.status === "running" || r.status === "waiting_user"));
    const computer = free && mine.own && phase === "asleep" && s.health?.model !== "offline" ? "Dormindo" : null;
    // Windows keeps no site logins per Bot (the Mac's Keychain): the Navegador row stays out.
    return botOverview(s, bot, { logins: null, computer });
  }, 6);
  const openFact = (id: string) => {
    const t = factTarget(id);
    if (!t) return;
    if ("tab" in t) setTab(t.tab);
    else if ("apps" in t) useApp.setState({ showConnectors: true });
    else if (useApp.getState().conversations[t.chat]) go(() => select(t.chat));
  };
  return (
    <OverviewView data={data}
      onWaiting={(id) => { const m = useApp.getState().messages[id]; if (m) go(() => select(m.conversation_id)); }}
      onEditJob={() => setTab("instructions")}
      onFact={openFact}
      onWork={(id) => {
        const s = useApp.getState();
        if (id.startsWith("routine:")) { setTab("activity"); return; }
        const run = s.runs[id];
        if (run) go(() => select(run.conversation_id));
      }}
      onAllWork={() => setTab("activity")} />
  );
}

// ── Instruções ──────────────────────────────────────────────────────────────

/** Edited in place, saved with the bar; the brain under it (its menus apply at once). */
function InstructionsTab({ bot, text, onChange }: { bot: BotRow; text: string; onChange: (v: string) => void }) {
  const hasEngines = useApp((s) => engines(s).length > 0);
  const over = text.length > JOB_LIMIT;
  return (
    <div className="col bp-sections">
      <div className="col" style={{ gap: 8 }}>
        <span className="t-small muted">O objetivo, como trabalhar, que ferramentas usar e o que precisa da sua aprovação.</span>
        <textarea className="field bp-job" value={text} aria-label={`Instruções de ${bot.name}`}
          placeholder="Ex.: Cuida da minha caixa de entrada. Responde o que for simples e me pergunta antes de mandar algo importante."
          onChange={(e) => onChange(e.target.value)} />
        <span className={`t-caption bp-job-count ${over ? "danger" : "subtle"}`}>{jobCount(text.length)}</span>
      </div>
      {hasEngines && <PanelGroup title="Cérebro"><BrainRows bot={bot} /></PanelGroup>}
    </div>
  );
}

// ── Memória ─────────────────────────────────────────────────────────────────

function MemoryTab({ bot }: { bot: BotRow }) {
  return (
    <div className="col bp-sections">
      <MemoryList bot={bot} />
      <div className="col" style={{ gap: 8 }}>
        <h3 className="bp-group-title">Habilidades</h3>
        <span className="t-small muted">Digite /nome na conversa para usar.</span>
        <SkillList botId={bot.id} />
      </div>
    </div>
  );
}

// ── Atividade ───────────────────────────────────────────────────────────────

/** The recent tasks, the queue, the routines and the use of its plan. */
function ActivityTab({ bot, go, leaveSheet }: { bot: BotRow; go: (action: () => void) => void; leaveSheet?: () => void }) {
  const tasks = useDerived((s) => overviewWork(s, bot.id, 20).filter((w) => !w.id.startsWith("routine:")));
  return (
    <div className="col bp-sections">
      <PageGroup title="Tarefas recentes">
        {tasks.length ? tasks.map((w) => (
          <PageRow key={w.id} icon={w.symbol} title={w.title} detail={w.detail} chip={workChip(w.state)}
            onClick={() => { const run = useApp.getState().runs[w.id]; if (run) go(() => select(run.conversation_id)); }} />
        )) : <PageNote>{noTasksLine(bot.name)}</PageNote>}
      </PageGroup>
      <QueuePart bot={bot} onGo={go} />
      {/* "Criar no chat" leaves Editar Bot for the chat, like the Mac's. */}
      <RoutinesPart bot={bot} onChat={leaveSheet} />
      <UsagePart bot={bot} />
    </div>
  );
}

// ── Mais ────────────────────────────────────────────────────────────────────

function LibraryTab({ bot }: { bot: BotRow }) {
  const conversationId = useApp((s) => directConversation(bot.id, s)?.id ?? null);
  return <PanelFiles kind="library" conversationId={conversationId} botId={bot.id} name={bot.name} />;
}

/** Its screen (wakes on a click), and why Antigravity can't use it yet when that's the case. */
function ComputerTab({ bot }: { bot: BotRow }) {
  const [allows, setAllows] = useAntigravityAllows();
  const note = useDerived((s) => computerNote(s, bot, allows));
  return (
    <div className="col" style={{ gap: 12 }}>
      <BotComputerTab key={bot.id} bot={bot} />
      {note && <AntigravityNote note={note} onAllowed={() => setAllows(true)} />}
    </div>
  );
}
