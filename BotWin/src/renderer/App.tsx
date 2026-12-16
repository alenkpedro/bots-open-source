// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// RootView: which screen fills the window (spec/screens.md §0 "RootView gating"), the three
// columns of the main layout, and the layers on top of it.
import { useEffect, useLayoutEffect, useState } from "react";
import {
  useApp, needsProfile, waitingForAccess, setSidebarWidth, setPanelWidth, connect, select, closeOverlays, setLocalExecution, localExecutionDetail,
  acceptImportOffer, declineImportOffer, acceptJoinOffer, declineJoinOffer, dismissAnnouncement,
} from "./lib/store.ts";
import { accentVars } from "./lib/accent.ts";
import { IS_MAC, on, native } from "./lib/native.ts";
import { Button, Confirm, useExit } from "./ui/kit.tsx";
import { LoadingFace } from "./ui/Sleeping.tsx";
import { BotAvatar } from "./ui/Avatar.tsx";
import { ReadyBotsInline } from "./screens/create/NewBot.tsx";
import { applyAppearance } from "./ui/appearance.ts";
import { myBots } from "./lib/derive.ts";
import { Icon } from "./ui/Icon.tsx";
import { PageHost } from "./screens/pages/PageView.tsx";
import { Guard } from "./ui/Guard.tsx";
import { FileViewer } from "./screens/conversation/Media.tsx";
import { AppMenuLayer } from "./ui/AppMenu.tsx";
import { ResizeHandle } from "./ui/ResizeHandle.tsx";
import { Sidebar, RAIL_WIDTH, newChannel, stepConversation } from "./screens/Sidebar.tsx";
import { shownListWidth, draggedListWidth } from "./lib/sidebarExtra.ts";
import { ConversationView } from "./screens/conversation/ConversationView.tsx";
import { StartScreen } from "./screens/conversation/StartScreen.tsx";
import { RightPanel } from "./screens/panel/RightPanel.tsx";
import { NewChatPicker } from "./screens/create/NewChat.tsx";
import { NewGroupSheet } from "./screens/create/NewGroup.tsx";
import { SettingsView } from "./screens/settings/SettingsView.tsx";
import { ConnectorsSheet } from "./screens/connectors/ConnectorsSheet.tsx";
import { SetupView, useAutoSetup } from "./screens/setup/SetupView.tsx";
import { TeachStage } from "./screens/setup/TeachStage.tsx";
import { CallScreen } from "./screens/call/CallScreen.tsx";
import { SignInScreen, EncryptionKeyScreen, WaitingForAccessScreen, ProfileSetupScreen } from "./screens/onboarding/Gates.tsx";
import { LocalStartScreen } from "./screens/onboarding/LocalStart.tsx";
import { demoPreview } from "./lib/demo.ts";
import { OnboardingTour } from "./screens/onboarding/OnboardingTour.tsx";
import { WhatsNewSheet } from "./screens/onboarding/WhatsNew.tsx";
import { SearchPalette } from "./screens/onboarding/SearchPalette.tsx";
import { AboutDialog, PhoneQRDialog, ImportBotDialog, UpdateDialog, ShortcutsDialog, SignedOutUpdate } from "./screens/onboarding/Dialogs.tsx";
import { InAppBannerLayer, installAppServices } from "./screens/onboarding/Services.tsx";
import { TrayPanelHost } from "./screens/onboarding/TrayPanel.tsx";
import { SideNotchHost } from "./screens/sideNotch/SideNotch.tsx";

export function App() {
  const s = useApp();
  const theme = s.dark ? "dark" : "light";
  useLayoutEffect(() => { document.documentElement.dataset.theme = theme; document.documentElement.classList.toggle("mac", IS_MAC); applyAppearance(theme === "dark"); }, [theme]);
  useEffect(() => installAppServices(), []);
  useEffect(() => on("app:menu", (cmd: string) => runMenu(cmd)), []);

  // A new version on the sign-in too: Atualizar lives in the sidebar, out of reach signed out, and an old version
  // may not even sign in to the new server (Alex, 29/10).
  if (s.connection.kind === "signedOut") return <><SignInScreen preview={demoPreview.signIn ?? undefined} /><SignedOutUpdate />{s.showUpdate && <UpdateDialog />}</>;
  // This PC's database on its way (local by default, 14/11): preparing, bringing the data home, a backup.
  if (s.localStage.kind !== "none") return <LocalStartScreen />;
  if (s.encryption === "needsKey") return <EncryptionKeyScreen />;
  if (waitingForAccess(s)) return <WaitingForAccessScreen />;
  if (needsProfile(s)) return <ProfileSetupScreen />;
  // Loading: just the face, in the middle of the whole window, nothing to click beside it (Alex, 20/10: the
  // sidebar's buttons and the off-centre face looked broken).
  if (s.connection.kind === "connecting" && !Object.keys(s.bots).length) return <div className="center-fill" style={{ height: "100%" }}><LoadingFace size={80} /></div>;
  return <MainLayout />;
}

function runMenu(cmd: string) {
  const s = useApp.getState();
  const set = useApp.setState;
  switch (cmd) {
    case "about": set({ showAbout: true }); break;
    case "phoneQR": set({ showPhoneQR: true }); break;
    case "checkUpdates": set({ showUpdate: true }); window.dispatchEvent(new CustomEvent("bots:checkUpdates")); break;
    case "settings": set({ showConnectors: false, showSettings: true }); break;
    case "newBot": set({ showNewBot: true }); break;
    case "newGroup": set({ showNewGroup: true, newGroupChannel: true }); break;
    // Servers group the Bots now (Alex, 14/11): Ctrl+Shift+N makes a channel in the open one.
    case "newChannel": newChannel(); break;
    case "previousConversation": stepConversation(-1); break;
    case "nextConversation": stepConversation(1); break;
    case "search": set({ showSearch: !s.showSearch }); break;
    case "togglePanel": set({ showPanel: !s.showPanel }); break;
    case "shortcuts": set({ showShortcuts: true }); break;
  }
}

function MainLayout() {
  const s = useApp();
  useAutoSetup();
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => { const f = () => setWidth(window.innerWidth); window.addEventListener("resize", f); return () => window.removeEventListener("resize", f); }, []);
  const conv = s.selectedConversationId ? s.conversations[s.selectedConversationId] : null;
  const firstBot = conv ? s.bots[conv.bot_ids[0]] : null;
  const panelOpen = s.showPanel && !!conv && conv.kind !== "pair" && !!firstBot;
  // Closed on the same conversation, the panel slides out and fades for --base instead of vanishing (RootView.swift
  // animates both ways): it stays drawn that long, taking no click. Changing conversation takes it away at once.
  const convId = conv?.id ?? null;
  const [panelWas, setPanelWas] = useState({ open: panelOpen, id: convId });
  const [panelLeaving, setPanelLeaving] = useState<string | null>(null);
  if (panelWas.open !== panelOpen || panelWas.id !== convId) {
    setPanelWas({ open: panelOpen, id: convId });
    setPanelLeaving(panelWas.open && !panelOpen && !!convId && panelWas.id === convId && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? convId : null);
  }
  useEffect(() => {
    if (!panelLeaving) return;
    const t = setTimeout(() => setPanelLeaving(null), 200);
    return () => clearTimeout(t);
  }, [panelLeaving]);
  const panelGoing = !panelOpen && !!panelLeaving && panelLeaving === convId && !!conv && conv.kind !== "pair" && !!firstBot;
  const panelVisible = panelOpen || panelGoing;
  // A narrow window (820 at least) with the panel open: the panel gives way so the conversation keeps its 360
  // (RootView.swift), and when even the panel's 300 doesn't fit, the list goes to its rail while it's open.
  // The servers' rail comes on top of the list's own width (RootView.swift, 12/11); the list stays within 220–340 and
  // narrower in a small window (SideResize.swift sidebarRange, shownListWidth).
  const column = (saved: number) => (saved <= RAIL_WIDTH ? RAIL_WIDTH : shownListWidth(saved, width) + RAIL_WIDTH + 1);
  const room = (list: number) => width - list - 360 - 2;
  const railed = panelVisible && s.sidebarWidth > RAIL_WIDTH && room(column(s.sidebarWidth)) < 300;
  const sidebarWidth = railed ? RAIL_WIDTH : column(s.sidebarWidth);
  const panelMax = Math.max(300, Math.min(1400, room(sidebarWidth)));
  const panelWidth = Math.min(s.panelWidth, panelMax);
  const accent = conv && conv.kind === "direct" && s.accentFromBot && firstBot ? accentVars(firstBot.avatar_seed, s.dark) : {};
  const noBots = Object.keys(s.bots).length === 0;

  useEffect(() => {
    // Opening the app on a Bot just created by an RPC: select once its row arrives.
    if (s.selectedConversationId && !conv && s.connection.kind === "live") {
      const t = setTimeout(() => { if (!useApp.getState().conversations[s.selectedConversationId!]) select(null); }, 10_000);
      return () => clearTimeout(t);
    }
  }, [s.selectedConversationId, !!conv]);

  let center;
  if (s.connection.kind === "offline" && noBots) center = <OfflineView message={s.connection.message} />;
  else if (conv) center = <ConversationView key={conv.id} conversationId={conv.id} />;
  else if (s.selectedConversationId) center = <div className="center-fill"><LoadingFace size={64} /></div>;
  else center = <EmptyStateView />;

  const overlay = s.showSetup ? <SetupView /> : s.showSettings ? <SettingsView /> : s.showConnectors ? <ConnectorsSheet /> : null;

  return (
    <div className="main-layout">
      <aside className="sidebar-col" style={{ width: sidebarWidth }}>
        <Guard label="lista"><Sidebar forceRail={railed} /></Guard>
      </aside>
      <div className="col-divider">
        <ResizeHandle
          onDrag={(dx, start) => setSidebarWidth(draggedListWidth(start + dx, width))}
          start={() => (s.sidebarWidth <= RAIL_WIDTH ? RAIL_WIDTH : shownListWidth(s.sidebarWidth, width))}
          onDoubleClick={() => setSidebarWidth(s.sidebarWidth <= RAIL_WIDTH ? 320 : RAIL_WIDTH)} />
      </div>
      <main className="center-col" style={accent}><Guard key={conv?.id ?? "none"} label="conversa">{center}</Guard></main>
      {panelVisible && (
        <>
          <div className="col-divider">
            <ResizeHandle onDrag={(dx, start) => setPanelWidth(Math.max(300, Math.min(panelMax, start - dx)))} start={() => panelWidth} onDoubleClick={() => setPanelWidth(500)} />
          </div>
          <section className={`panel-col${panelGoing ? " leaving" : ""}`} style={{ width: panelWidth, ...accent }}>
            <Guard key={conv!.id} label="painel"><RightPanel conversationId={conv!.id} /></Guard>
          </section>
        </>
      )}
      {!IS_MAC && <div className="caption-safe drag" />}
      <TeachStage />
      {s.showSearch && <SearchPalette />}
      {s.showNewChat && <NewChatPicker />}
      {s.showNewGroup && <NewGroupSheet />}
      {overlay && <Guard label="ajustes">{overlay}</Guard>}
      <InAppBannerLayer />
      <TrayPanelHost />
      <SideNotchHost />
      <AppMenuLayer />
      {s.showUpdate && <UpdateDialog />}
      {s.showAbout && <AboutDialog />}
      {s.showShortcuts && <ShortcutsDialog />}
      {s.showImport && <ImportBotDialog />}
      {s.showPhoneQR && <PhoneQRDialog />}
      <Guard label="ligação"><CallScreen /></Guard>
      <Guard label="página"><PageHost /></Guard>
      {/* Files open from the panel and the search too, not only from a chat on screen. */}
      <Guard label="arquivo"><FileViewer /></Guard>
      <AnnouncementCard />
      <AppQuestions />
      {!s.tourDone ? <OnboardingTour /> : <WhatsNewSheet />}
    </div>
  );
}

/** The questions asked from anywhere before acting (App.swift): Permitir tudo, a .bots file, an invite to a team. */
function AppQuestions() {
  // One selector each: a selector returning a new array every time makes zustand re-render without end.
  const allowAll = useApp((s) => s.confirmAllowAll);
  const importOffer = useApp((s) => s.importOffer);
  const joinOffer = useApp((s) => s.joinOffer);
  if (allowAll) return (
    <Confirm title="Permitir tudo no PC?" message={localExecutionDetail("allow_all")} confirm="Permitir tudo" destructive
      onCancel={() => useApp.setState({ confirmAllowAll: false })} onConfirm={() => { useApp.setState({ confirmAllowAll: false }); void setLocalExecution("allow_all"); }} />
  );
  if (importOffer) {
    const name = importOffer.split(/[\\/]/).pop()?.replace(/\.bots$/i, "") || "do arquivo";
    return <Confirm title={`Importar o Bot “${name}”?`} message="Um novo Bot, com a função e as habilidades do arquivo, e a conversa dele." confirm="Importar"
      onCancel={declineImportOffer} onConfirm={() => void acceptImportOffer()} />;
  }
  // An invite to a group with colleagues (bots-app://grupo/<code>): asked before joining.
  if (joinOffer) return (
    <Confirm title="Entrar na equipe?" message="Você vê tudo o que já foi dito nele e conversa com as pessoas e os Bots de quem te convidou. Os Bots de lá não usam nada seu."
      confirm="Entrar" onCancel={declineJoinOffer} onConfirm={() => void acceptJoinOffer()} />
  );
  return null;
}

/** A notice from the admin panel ("Versões e avisos"): a card at the top, shown once on this device. */
function AnnouncementCard() {
  const a = useApp((s) => s.announcement);
  const exit = useExit();
  if (!a) return null;
  // It leaves the way it came (up, fading; InAppBanner.swift) and only then is marked as seen: this notice, not one that came meanwhile.
  const close = () => exit.leave(() => { if (useApp.getState().announcement?.id === a.id) dismissAnnouncement(); });
  return (
    <div className="announcement" {...exit.props} role="status" aria-label={`Aviso: ${a.title}`}>
      <div className="row" style={{ alignItems: "flex-start", gap: 8 }}>
        <Icon name="megaphone.fill" size={15} color="var(--accent)" style={{ marginTop: 2 }} />
        <div className="col grow" style={{ gap: 2 }}>
          <div className="semibold" style={{ color: "var(--text)" }}>{a.title}</div>
          {a.body && <div className="t-small muted">{a.body}</div>}
        </div>
        <button type="button" className="announcement-close" aria-label="Fechar o aviso" onClick={close}><Icon name="xmark" size={12} weight="semibold" /></button>
      </div>
      {a.link && (
        <button type="button" className="announcement-link" onClick={() => { void native.files.openExternal(a.link!); close(); }}>Saiba mais</button>
      )}
    </div>
  );
}

/**
 * No Bots yet: the ready Bots first, each already with its job, so the first one starts working (it introduces itself
 * and offers its routine) instead of a blank Bot to fill in (RootView.swift EmptyStateView; activation review, 28/10).
 */
function EmptyStateView() {
  // With Bots, nothing open (Esc closed it, or none yet): the start screen. Without, the first Bot (RootView.swift).
  const hasBots = useApp((s) => myBots(s).length > 0);
  if (hasBots) return <StartScreen />;
  return (
    <div className="center-fill col" style={{ gap: 16, padding: 32, textAlign: "center", overflowY: "auto" }}>
      <div className="t-display">Seu primeiro Bot</div>
      <div className="t-body muted" style={{ whiteSpace: "pre-line", maxWidth: 460 }}>
        {"Escolha um pronto: ele se apresenta e começa pelo trabalho dele.\nVocê aprova cada comando antes de ele rodar."}
      </div>
      <div style={{ width: 560, maxWidth: "100%", textAlign: "left" }}><ReadyBotsInline /></div>
      {/* The same Novo Bot as the list's +: createBot() alone made a Bot with no name and opened nothing (Pessoa3, 26/10). */}
      <button type="button" className="t-small" style={{ color: "var(--link)" }} onClick={() => useApp.setState({ showNewBot: true })}>Ou crie um do zero</button>
    </div>
  );
}

function OfflineView({ message }: { message: string }) {
  return (
    <div className="center-fill">
      <div className="col" style={{ maxWidth: 420, padding: 32, gap: 10 }}>
        <div className="t-title">Não consegui falar com o agente</div>
        <div className="t-body muted">{message}</div>
        <div className="t-body muted">Abra Preparar este PC para ligar o agente; eu reconecto sozinho.</div>
        <div><Button onClick={() => { closeOverlays(); void connect(); }}>Tentar agora</Button></div>
      </div>
    </div>
  );
}
