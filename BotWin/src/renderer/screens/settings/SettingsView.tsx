// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// S12: Ajustes (Ctrl+,), a port of BotMac/Sources/SettingsView.swift as the Mac 1.2 has it: redone on 25/10 from
// the pages Alex approved (design/settings-mac). The column in three groups (Você, Bots, Onde rodam) with a name
// that says what's inside, one line per setting in the words of whoever uses it, and one kind of control for each
// job (a switch to turn on, a value to pick, blue text to open). The simple mode shows seven pages without groups;
// the switch for the advanced one is at the foot of the column. The pieces are ui/SettingsKit.tsx.
import { useEffect, useMemo, useState } from "react";
import {
  useApp, useDerived, setAppearance, setAccentFromBot, setTourDone, setBotsPaused, setListOrder, setShowModelLogo, loadUsage, LIST_ORDERS,
  signOut, deleteAccount, myName, agentOffline, errorText, advancedMode, setAdvancedMode, setDirectMode, setCloudStandby, setShareCity,
} from "../../lib/store.ts";
import { usageOf, usageByBot, cloudSilent } from "../../lib/derive.ts";
import { usageLabel, usageToday, usageWeek } from "../../lib/usage.ts";
import { limitLine, limitName, nearLimit } from "../../lib/models.ts";
import { planRows, planName, planMissing } from "./plans.ts";
import { native, on, HOST } from "../../lib/native.ts";
import { pref, setPref } from "../../lib/prefs.ts";
import { relative } from "../../lib/text.ts";
import { THEMES, FONTS, themeColor, type ThemeId, type FontId } from "../../lib/theme.ts";
import { shellPref, setShellPref } from "../../lib/shellExtra.ts";
import {
  PAGE_TITLE, PAGE_SYMBOL, PAGE_LEDE, PAGE_GROUPS, SIMPLE_PAGES, ADVANCED_HELP, pageFromLink, statusTitle, statusDetail, barkNote, barkKeyBits,
  releaseCount, type SettingsPage,
} from "../../lib/settingsExtra.ts";
import { OverlaySheet, Toggle, ChoiceMenu, SideTab, Divider, Spinner, TextField, SegmentTabs, Button } from "../../ui/kit.tsx";
import {
  SettingsPageHeader, SettingsGroup, SettingsRow, SettingsToggleRow, SettingsPickRow, SettingsLink, SettingsNote, ModalSheet, ModalButtons, ModalList, tileInk,
  ConfirmSheet,
} from "../../ui/SettingsKit.tsx";
import { ErrorState, LoadingRows } from "../../ui/States.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { PersonAvatar, BotAvatar } from "../../ui/Avatar.tsx";
import { applyAppearance } from "../../ui/appearance.ts";
import { HUES, hueIndex } from "../../ui/Mascot.tsx";
import { LiveScreen } from "../setup/Computer.tsx";
import { WhatBotsKnow, SkillLibrary } from "../panel/Knowledge.tsx";
import { EncryptionSettings } from "./E2ESheets.tsx";
import { ProfileEditSheet, AccessRequestsList } from "./AccountSheets.tsx";
import { BrowserLoginsSheet } from "./BrowserLoginsSheet.tsx";
import { exportAll, baseName } from "./exportAll.ts";
import { setTrayPanel } from "../onboarding/Services.tsx";
import { SideModeRow, SideEdgeRow, useSideSettings } from "../sideNotch/SettingsRows.tsx";
import { RELEASES, compareVersions, releaseShows, ReleaseHistory } from "../onboarding/WhatsNew.tsx";
import { PermissionsPage } from "./Rules.tsx";
import { DataPage } from "./DataPage.tsx";
import { LocalBackupRow } from "./LocalServer.tsx";
import { KeysSettings } from "./Keys.tsx";
import { BrainSettings } from "./Brains.tsx";
import { TINT } from "./parts.tsx";
import "./settings.css";
import { setConversationLook } from "../conversation/MessageLines.tsx";

export function SettingsView() {
  const [page, setPage] = useState<SettingsPage>(() => pageFromLink(useApp.getState().settingsPage) ?? "conta");
  const [advanced, setAdvanced] = useState(advancedMode);
  const link = useApp((s) => s.settingsPage);
  // Another screen asking for a page while Ajustes is open (Editar regra, Uso, a login line).
  useEffect(() => { if (link) { const p = pageFromLink(link); if (p) setPage(p); useApp.setState({ settingsPage: null }); } }, [link]);
  const isAdmin = useApp((s) => s.isAccessAdmin);
  const pending = useApp((s) => s.accessRequests.filter((r) => r.status === "pending").length);
  const close = () => useApp.setState({ showSettings: false });
  const turnAdvanced = (on: boolean) => { setAdvanced(on); setAdvancedMode(on); if (!on && !SIMPLE_PAGES.includes(page)) setPage("conta"); };

  const tab = (p: SettingsPage) => (
    <div key={p} style={{ position: "relative" }}>
      <SideTab icon={PAGE_SYMBOL[p]} title={PAGE_TITLE[p]} selected={page === p} onClick={() => setPage(p)} />
      {p === "conta" && isAdmin && pending > 0 && <span className="settings-side-badge" aria-label={`${pending} pedidos de acesso`}>{pending}</span>}
    </div>
  );
  return (
    <OverlaySheet width={920} height={640} onClose={close}>
      <div className="settings-shell">
        <nav className="settings-side st-side" aria-label="Páginas dos Ajustes">
          {advanced ? PAGE_GROUPS.map(([title, pages], i) => (
            <div key={i} className="col" style={{ gap: 1 }}>
              <div className="st-side-group" aria-hidden={!title} style={{ marginTop: i === 0 ? 0 : 12 }}>{title || " "}</div>
              {pages.map(tab)}
            </div>
          )) : <div className="col" style={{ gap: 1 }}>{SIMPLE_PAGES.map(tab)}</div>}
          <span className="grow" />
          <Divider style={{ marginBottom: 8 }} />
          <div className="row st-advanced" title={ADVANCED_HELP}>
            <Icon name="slider.horizontal.3" size={12} color="var(--text-muted)" />
            <span className="t-small muted grow">Modo avançado</span>
            <Toggle label="Modo avançado" checked={advanced} onChange={turnAdvanced} />
          </div>
        </nav>
        <Divider vertical />
        <div className="settings-scroll st-canvas">
          <div className="st-content">
            <SettingsPageHeader title={PAGE_TITLE[page]} lede={PAGE_LEDE[page]} />
            {page === "conta" && <AccountPage />}
            {page === "aparencia" && <AppearancePage />}
            {page === "avisos" && <NoticesPage />}
            {page === "fazer" && <PermissionsPage advanced={advanced} />}
            {page === "dados" && <DataPage />}
            {page === "habilidades" && <SkillsPage />}
            {page === "memorias" && <WhatBotsKnow />}
            {page === "mac" && <ThisPCPage />}
            {page === "computador" && <ComputerPage />}
            {page === "cerebros" && <BrainSettings />}
            {page === "uso" && <UsageSettings />}
            {page === "atualizacoes" && <UpdatesPage />}
          </div>
        </div>
      </div>
    </OverlaySheet>
  );
}

// ── Conta ────────────────────────────────────────────────────────────────────

type AccountSheet = "profile" | "requests" | "export" | "signOut" | "delete" | null;

function AccountPage() {
  const db = useApp((s) => s.db);
  const email = useApp((s) => s.email);
  const isAdmin = useApp((s) => s.isAccessAdmin);
  const shareCity = useApp((s) => s.shareCity);
  const pending = useApp((s) => s.accessRequests.filter((r) => r.status === "pending").length);
  const profile = useApp((s) => s.profile);
  const name = useApp((s) => (s.profile?.name ? s.profile.name : myName(s)));
  const [sheet, setSheet] = useState<AccountSheet>(null);
  const [botComputer, setBotComputer] = useState("BotComputer");
  useEffect(() => { void native.files.botComputer().then((p) => { if (p) setBotComputer(p); }).catch(() => {}); }, []);

  if (!db) return <SettingsGroup><SettingsNote text={`Este ${HOST} usa os Bots sem conta na nuvem.`} /></SettingsGroup>;
  return (
    <>
      <SettingsGroup>
        <div className="row" style={{ gap: 12, padding: "8px 16px" }}>
          <PersonAvatar name={name} size={44} photo={profile?.photo} />
          <div className="grow col" style={{ gap: 2, minWidth: 0 }}>
            <div className="t-body medium one-line">{name}</div>
            <div className="t-small muted one-line">{email ?? "…"}</div>
          </div>
          <SettingsLink onClick={() => setSheet("profile")}>Editar</SettingsLink>
        </div>
      </SettingsGroup>
      <SettingsGroup title="Entrar">
        <SettingsRow title="Parear o iPhone" detail={`Mostra um código para o app do iPhone ler. O iPhone passa a falar com este ${HOST}.`}>
          <SettingsLink onClick={() => useApp.setState({ showSettings: false, phoneQRPair: true, showPhoneQR: true })}>Mostrar código</SettingsLink>
        </SettingsRow>
        {isAdmin && (
          <SettingsRow title="Pedidos de acesso" detail="Pessoas pedindo para usar o Bots" onClick={() => setSheet("requests")}>
            <span className="row t-body muted" style={{ gap: 4 }}>{pending === 0 ? "Nenhum" : pending}<Icon name="chevron.right" size={10} weight="semibold" color="var(--text-subtle)" /></span>
          </SettingsRow>
        )}
      </SettingsGroup>
      <SettingsGroup title="Privacidade">
        <EncryptionSettings compact />
        {/* As on the Mac: the agent's approximate city on the admin's live map (botd city.ts). */}
        <SettingsToggleRow title="Informar minha cidade" detail="Só a cidade aproximada, para quem cuida dos Bots" checked={shareCity} onChange={(v) => void setShareCity(v)} />
      </SettingsGroup>
      <SettingsGroup title="Seus dados">
        <LocalBackupRow />
        <SettingsRow title="Exportar tudo" detail="Conversas, Bots e arquivos, numa pasta"><SettingsLink onClick={() => setSheet("export")}>Exportar…</SettingsLink></SettingsRow>
        <SettingsRow title="Sair desta conta" detail={`Vale só para este ${HOST}`}><SettingsLink onClick={() => setSheet("signOut")}>Sair</SettingsLink></SettingsRow>
        <SettingsRow title="Excluir minha conta" detail={`Apaga Bots, conversas e arquivos deste ${HOST}, e a sua conta.`}><SettingsLink destructive onClick={() => setSheet("delete")}>Excluir…</SettingsLink></SettingsRow>
      </SettingsGroup>

      {sheet === "profile" && <ProfileEditSheet onClose={() => setSheet(null)} />}
      {sheet === "requests" && (
        <ModalSheet symbol="person.badge.plus" tint={TINT.success} title="Pedidos de acesso" subtitle="Quem pediu para usar o Bots com uma conta nova."
          onClose={() => setSheet(null)} footer={<ModalButtons cancel="Fechar" onCancel={() => setSheet(null)} />}>
          <div style={{ maxHeight: 360, overflowY: "auto" }}><AccessRequestsList /></div>
        </ModalSheet>
      )}
      {sheet === "export" && <ExportSheet onClose={() => setSheet(null)} />}
      {sheet === "signOut" && (
        <ConfirmSheet symbol="rectangle.portrait.and.arrow.right" tint={TINT.graphite} destructive={false} title={`Sair deste ${HOST}?`}
          message="Os Bots param aqui até você entrar de novo. O iPhone continua conectado. Nada é apagado." action="Sair"
          onCancel={() => setSheet(null)} onConfirm={() => { setSheet(null); useApp.setState({ showSettings: false }); void signOut(); }} />
      )}
      {sheet === "delete" && (
        <ConfirmSheet symbol="trash" title="Excluir sua conta?" typing="EXCLUIR" action="Excluir conta"
          message={`Apaga Bots, conversas e arquivos deste ${HOST} e a sua conta, e não dá para desfazer. Os backups no iCloud Drive ou no OneDrive e os arquivos em ${botComputer} continuam.`}
          onCancel={() => setSheet(null)} onConfirm={() => { setSheet(null); useApp.setState({ showSettings: false }); void deleteAccount(); }} />
      )}
    </>
  );
}

/** Exportar tudo: what goes, then where. */
function ExportSheet({ onClose }: { onClose: () => void }) {
  const [exporting, setExporting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const run = async () => {
    const parent = await native.files.pickFolder({ message: "Escolha onde criar a pasta com tudo", buttonLabel: "Exportar aqui" });
    if (!parent) return;
    setExporting(true);
    try {
      const folder = await exportAll(parent);
      setNote(`Pronto: ${baseName(folder)}, em ${baseName(parent)}.`);
      void native.files.reveal(folder);
    } catch (e) { setNote(`Não deu para exportar: ${errorText(e)}`); }
    setExporting(false);
  };
  return (
    <ModalSheet symbol="square.and.arrow.up" title="Exportar tudo" subtitle="Uma pasta com tudo o que é seu no Bots." onClose={onClose}
      footer={<ModalButtons cancel={note == null ? "Cancelar" : "Fechar"} action={note == null ? "Escolher pasta…" : undefined} busy={exporting} onCancel={onClose} onAction={() => void run()} />}>
      <ModalList>
        <span className="row t-body" style={{ gap: 8 }}><Icon name="bubble.left.and.bubble.right" size={14} />Conversas e mensagens</span>
        <span className="row t-body" style={{ gap: 8 }}><Icon name="person.2" size={14} />Bots, rotinas e memórias</span>
        <span className="row t-body" style={{ gap: 8 }}><Icon name="doc" size={14} />Arquivos das conversas</span>
      </ModalList>
      {note && <div className="t-small muted">{note}</div>}
    </ModalSheet>
  );
}

// ── Aparência ────────────────────────────────────────────────────────────────

function AppearancePage() {
  const appearance = useApp((s) => s.appearance);
  const accentFromBot = useApp((s) => s.accentFromBot);
  const listOrder = useApp((s) => s.listOrder);
  const showModelLogo = useApp((s) => s.showModelLogo);
  const directMode = useApp((s) => s.directMode);
  const [theme, setTheme] = useState<ThemeId>(pref("theme"));
  const [font, setFont] = useState<FontId>(pref("font"));
  // Canais: lines or bubbles; a chat with one Bot is always in bubbles (SettingsView.swift, Alex 13/11).
  const [look, setLook] = useState(pref("conversationLook"));
  const pickTheme = (t: ThemeId) => { setTheme(t); setPref("theme", t); applyAppearance(); };
  const pickFont = (f: FontId) => { setFont(f); setPref("font", f); applyAppearance(); };
  // The app's language (i18n.ts): saved here and on the account (botd writes in it when it can't tell), then the
  // window reloads in it.
  const [language, setLanguage] = useState(pref("language"));
  const pickLanguage = (v: "system" | "pt-BR" | "en") => {
    setLanguage(v); setPref("language", v);
    void useApp.getState().db?.setLanguage(v).catch(() => {}).finally(() => window.location.reload());
  };
  return (
    <>
      <SettingsGroup>
        <SettingsRow title="Claro ou escuro">
          <SegmentTabs compact tabs={[{ id: "light", title: "Claro" }, { id: "dark", title: "Escuro" }, { id: "system", title: "Automático" }]}
            value={appearance} onChange={(v) => void setAppearance(v)} />
        </SettingsRow>
        <SettingsRow title="Tema">
          <div className="row" style={{ gap: 8 }}>{THEMES.map((t) => <ThemeSwatch key={t.id} theme={t.id} label={t.label} selected={theme === t.id} onClick={() => pickTheme(t.id)} />)}</div>
        </SettingsRow>
        <SettingsPickRow title="Fonte" options={FONTS.map((f) => ({ id: f.id, title: f.label }))} value={font} onChange={pickFont} />
        <SettingsRow title="Canais" detail="Linhas, com o rosto e o nome de quem fala, ou bolhas. A conversa com um Bot é sempre em bolhas.">
          <SegmentTabs compact tabs={[{ id: "lines", title: "Linhas" }, { id: "bubbles", title: "Bolhas" }]} value={look}
            onChange={(v) => { setLook(v); setConversationLook(v); }} />
        </SettingsRow>
        <SettingsPickRow title="Idioma" detail="Automático segue o do Windows" value={language} onChange={pickLanguage}
          options={[{ id: "system", title: "Automático" }, { id: "pt-BR", title: "Português" }, { id: "en", title: "English" }]} />
        <SettingsPickRow title="Cor de destaque" detail="Botões e suas mensagens" options={[{ id: 1, title: "Cor do Bot" }, { id: 0, title: "Azul" }]}
          value={accentFromBot ? 1 : 0} onChange={(v) => setAccentFromBot(v === 1)} />
      </SettingsGroup>
      <SettingsGroup title="Conversas">
        <SettingsToggleRow title="Respostas diretas" detail="Só o resultado, sem contar cada passo. Gasta menos" checked={directMode} onChange={(v) => void setDirectMode(v)} />
        <SettingsPickRow title="Ordem da lista" options={LIST_ORDERS.map((o) => ({ id: o.id, title: o.label }))} value={listOrder} onChange={setListOrder} />
        <SettingsToggleRow title="Mostrar a IA de cada Bot" detail="Um selo pequeno ao lado do nome; clique nele para trocar" checked={showModelLogo} onChange={setShowModelLogo} />
        <SettingsRow title="IA de vários Bots" detail="Trocar a IA de vários Bots de uma vez">
          <SettingsLink onClick={() => useApp.setState({ showSettings: false, showBrainForMany: true })}>Trocar…</SettingsLink>
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}

/** A theme as two little windows, light and dark, with its name under them (BotKitUI ThemeSwatch). */
function ThemeSwatch({ theme, label, selected, onClick }: { theme: ThemeId; label: string; selected: boolean; onClick: () => void }) {
  const rgb = (c: [number, number, number], dark: boolean) => `rgb(${themeColor(theme, c, dark).map(Math.round).join(",")})`;
  return (
    <button type="button" className={`st-swatch${selected ? " on" : ""}`} aria-label={`Tema ${label}`} aria-pressed={selected} onClick={onClick}>
      <span className="st-swatch-box">
        <span style={{ background: rgb([255, 255, 255], false) }}><i style={{ background: rgb([235, 235, 235], false) }} /></span>
        <span style={{ background: rgb([22, 22, 22], true) }}><i style={{ background: rgb([42, 42, 42], true) }} /></span>
      </span>
      <span className="st-swatch-label">{label}</span>
    </button>
  );
}

// ── Avisos ───────────────────────────────────────────────────────────────────

function NoticesPage() {
  const [done, setDone] = useState(shellPref("doneAlerts"));
  const [need, setNeed] = useState(shellPref("needAlerts"));
  const [botTalk, setBotTalk] = useState(pref("botTalkAlerts"));
  const [tray, setTray] = useState(pref("trayPanel"));
  const side = useSideSettings();
  const [phone, setPhone] = useState(false);
  return (
    <>
      <SettingsGroup title="Me avise quando">
        <SettingsToggleRow title="Um Bot terminar" leading={<SmallTile symbol="checkmark" tint={TINT.success} />} checked={done}
          onChange={(v) => { setDone(v); setShellPref("doneAlerts", v); }} />
        <SettingsToggleRow title="Um Bot precisar de você" detail="Pergunta ou pedido de ok" leading={<SmallTile symbol="questionmark" tint={TINT.red} />} checked={need}
          onChange={(v) => { setNeed(v); setShellPref("needAlerts", v); }} />
        <SettingsToggleRow title="Bots conversarem entre si" detail="Sem som" leading={<SmallTile symbol="bubble.left.and.bubble.right.fill" tint={TINT.purple} />} checked={botTalk}
          onChange={(v) => { setBotTalk(v); setPref("botTalkAlerts", v); }} />
      </SettingsGroup>
      <SettingsGroup title="Onde">
        <SettingsRow title={`Notificações do ${HOST === "PC" ? "Windows" : HOST}`} leading={<SmallTile symbol="bell.badge.fill" tint={TINT.graphite} />}>
          <SettingsLink onClick={() => void native.app.openNotificationSettings()}>Abrir</SettingsLink>
        </SettingsRow>
        {/* The Windows stand-in for the Mac's island at the top of the screen: the tray icon with its small window. */}
        <SettingsToggleRow title="Na área de notificação" detail="Um ícone perto do relógio para permitir e responder sem abrir o Bots"
          leading={<SmallTile symbol="laptopcomputer" tint={TINT.graphite} />} checked={tray} onChange={(v) => { setTray(v); setTrayPanel(v); }} />
        {/* The Mac's island in its side mode (screens/sideNotch): the mascots in a column on the screen's edge. */}
        <SideModeRow leading={<SmallTile symbol="laptopcomputer" tint={TINT.graphite} />} />
        {side.mode === "side" && <SideEdgeRow />}
        <SettingsRow title="No iPhone" detail="Pelo app Bots, ou pelo Bark" leading={<SmallTile symbol="iphone" tint={TINT.accent} />}>
          <SettingsLink onClick={() => setPhone(true)}>Ajustar</SettingsLink>
        </SettingsRow>
      </SettingsGroup>
      {phone && (
        <ModalSheet symbol="iphone" tint={TINT.accent} title="Avisos no iPhone" width={500}
          subtitle="O app Bots do iPhone recebe os avisos sozinho. Se ele não mostrar nenhum, use o Bark, um app de avisos grátis."
          onClose={() => setPhone(false)} footer={<ModalButtons cancel="Fechar" onCancel={() => setPhone(false)} />}>
          <BarkSettings />
        </ModalSheet>
      )}
    </>
  );
}
const SmallTile = ({ symbol, tint }: { symbol: string; tint: string }) => (
  <span className="sk-icon" aria-hidden style={{ width: 28, height: 28, borderRadius: 7, background: tint }}><Icon name={symbol} size={14} weight="semibold" color={tileInk(tint)} /></span>
);

/**
 * Bark (free on the App Store) gets the iPhone notices while the Bots app there has no push of its own: the key
 * stays on this PC (botd sends), and without an encryption key the notice carries only who and what.
 */
function BarkSettings() {
  const [key, setKey] = useState("");
  const [server, setServer] = useState("");
  const [secret, setSecret] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [has, setHas] = useState(false);
  useEffect(() => {
    void native.call<{ key?: string; server?: string; encrypt_key?: string } | null>("bark:config").then((c) => {
      if (c) { setKey(c.key ?? ""); setServer(c.server ?? ""); setSecret(c.encrypt_key ?? ""); setHas(true); }
    }).catch(() => {});
  }, []);
  const note = barkNote(secret);
  const saveAndTest = async () => {
    setTesting(true);
    try {
      const r = await native.call<{ ok: boolean; message: string }>("bark:saveAndTest", { key, server, encrypt_key: barkKeyBits(secret) ? secret : "" });
      setResult(r.message); setHas(true);
    } catch (e) { setResult(errorText(e)); }
    setTesting(false);
  };
  const off = () => { void native.call("bark:off"); setKey(""); setServer(""); setSecret(""); setHas(false); setResult("Desligado."); };
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="t-small muted">Se o app do iPhone não mostra avisos (sem assinatura, ele não recebe push da Apple), instale o Bark no iPhone e cole aqui a chave que ele mostra. O Bots avisa quando um Bot termina, pergunta ou pede aprovação; tocar no aviso abre a conversa.</div>
      <TextField value={key} onChange={setKey} placeholder="Chave do dispositivo (do app Bark)" />
      <TextField value={server} onChange={setServer} placeholder="Servidor (vazio: api.day.app)" />
      <TextField value={secret} onChange={setSecret} secure placeholder="Chave de criptografia, 16, 24 ou 32 letras (opcional)" />
      <div className="t-caption" style={{ color: note.bad ? "var(--danger)" : "var(--text-subtle)" }}>{note.text}</div>
      <div className="row" style={{ gap: 8 }}>
        {result && <span className="t-caption muted">{result}</span>}
        <span className="grow" />
        {has && <Button size="sm" variant="ghost" onClick={off}>Desligar</Button>}
        <Button size="sm" variant="primary" disabled={!key.trim() || note.bad || testing} onClick={() => void saveAndTest()}>{testing ? "Testando…" : "Salvar e testar"}</Button>
      </div>
    </div>
  );
}

// ── Habilidades ──────────────────────────────────────────────────────────────

function SkillsPage() {
  return (
    <>
      <SkillLibrary />
      <SettingsGroup title="Chaves de serviços"><KeysSettings /></SettingsGroup>
    </>
  );
}

// ── Este PC ──────────────────────────────────────────────────────────────────

type Mic = { id: string; name: string };

function ThisPCPage() {
  const running = useApp((s) => Object.values(s.runs).filter((r) => r.status === "running").length);
  const routinesToday = useDerived((s) => Object.values(s.routines).filter((r) => {
    if (!r.enabled || !r.next_run_at) return false;
    return new Date(r.next_run_at).toDateString() === new Date().toDateString();
  }).length);
  const offline = useDerived(agentOffline);
  const silent = useDerived(cloudSilent);
  const paused = useApp((s) => s.botsPaused);
  const cloud = useApp((s) => s.cloudStandby);
  const features = useApp((s) => s.features);
  const isAdmin = useApp((s) => s.isAccessAdmin);
  const [mics, setMics] = useState<Mic[]>([]);
  const [mic, setMic] = useState<string>(pref("microphoneUID") ?? "");
  const [openAtLogin, setOpenAtLogin] = useState<boolean | null>(null);
  useEffect(() => {
    // Listing the microphones takes a moment: after the page is drawn.
    const load = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        setMics(devices.filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications")
          .map((d, i) => ({ id: d.deviceId, name: d.label || `Microfone ${i + 1}` })));
      } catch { setMics([]); }
    };
    void load();
    navigator.mediaDevices?.addEventListener?.("devicechange", load);
    void native.app.openAtLogin().then(setOpenAtLogin).catch(() => setOpenAtLogin(null));
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", load);
  }, []);
  const micOptions = [{ id: "", title: "Padrão do sistema" }, ...mics.map((m) => ({ id: m.id, title: m.name }))];
  if (mic && !mics.some((m) => m.id === mic)) micOptions.push({ id: mic, title: "Microfone desconectado" });
  const tint = offline ? TINT.danger : paused ? TINT.warning : TINT.graphite;
  // Only for the accounts the admin turned it on for, and the admin's own; whoever has it on keeps the switch.
  const showCloud = features.includes("nuvem") || cloud || isAdmin;
  return (
    <>
      <SettingsGroup>
        <SettingsRow title={statusTitle({ cloudSilent: silent, offline, cloud, paused, running })} detail={statusDetail({ paused, running, routinesToday })}
          leading={<SmallTile symbol="laptopcomputer" tint={tint} />}>
          <div className="row" style={{ gap: 8 }}>
            <span className="t-small muted">Pausar todos</span>
            <Toggle label="Pausar todos" checked={paused} tint="var(--warning)" onChange={(v) => void setBotsPaused(v)} />
          </div>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="Som e conexões">
        <SettingsPickRow title="Microfone" detail="Para ditar e para as chamadas" options={micOptions} value={mic}
          onChange={(v) => { const id = String(v); setMic(id); setPref("microphoneUID", id || null); }} />
        {showCloud && (
          <SettingsToggleRow title="Bots na nuvem" detail={`Seguem trabalhando com o ${HOST} desligado. Experimental: o dono do servidor vê o que roda lá`}
            checked={cloud} onChange={(v) => void setCloudStandby(v)} />
        )}
        <SettingsRow title={`Preparar este ${HOST}`} detail="Instala o que falta, com um botão para cada">
          <SettingsLink onClick={() => useApp.setState({ showSettings: false, showSetup: true })}>Abrir</SettingsLink>
        </SettingsRow>
        <SettingsToggleRow title="Abrir com o Windows" detail="O Bots começa escondido na bandeja quando você entra, para os Bots continuarem trabalhando"
          checked={!!openAtLogin} disabled={openAtLogin === null}
          onChange={(v) => { setOpenAtLogin(v); void native.app.setOpenAtLogin(v).then(setOpenAtLogin).catch(() => setOpenAtLogin(!v)); }} />
      </SettingsGroup>
      <SettingsGroup title="Ajuda">
        <SettingsRow title="Apresentação" detail="As telas da primeira abertura">
          <SettingsLink onClick={() => { useApp.setState({ showSettings: false }); setTourDone(false); }}>Ver de novo</SettingsLink>
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}

// ── Computador dos Bots ──────────────────────────────────────────────────────

type ComputerPhase = "missing" | "asleep" | "waking" | "awake" | "unknown" | "failed";
type ComputerState = { phase: ComputerPhase; error?: string };

function ComputerPage() {
  const busyBots = useApp((s) => Object.values(s.runs).some((r) => r.status === "running" || r.status === "waiting_user"));
  const [computer, setComputer] = useState<ComputerState>({ phase: "unknown" });
  const [savedAt, setSavedAt] = useState<number | null | undefined>(undefined);
  const [work, setWork] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"logins" | "save" | "restore" | "restart" | null>(null);

  const refresh = async () => {
    try { setComputer(await native.call<ComputerState>("computer:state") ?? { phase: "unknown" }); } catch { setComputer({ phase: "unknown" }); }
    try { const r = await native.call<{ savedAt: number | null }>("computer:restoreInfo"); setSavedAt(r?.savedAt ?? null); } catch { setSavedAt(undefined); }
  };
  useEffect(() => { void refresh(); const t = setInterval(() => void refresh(), 4000); return () => clearInterval(t); }, []);
  const [byItself, setByItself] = useState(true);
  useEffect(() => { void native.call<boolean>("computer:startsByItself").then((v) => setByItself(v !== false)).catch(() => {}); }, []);

  const stateTitle = (c: ComputerState) => c.phase === "missing" ? "Não instalado" : c.phase === "asleep" ? "Dormindo"
    : c.phase === "waking" ? "Ligando…" : c.phase === "awake" ? "Ligado" : c.phase === "failed" ? (c.error ?? "Não deu para ligar.") : "…";
  const power = async (ch: "computer:wake" | "computer:sleep") => {
    if (ch === "computer:wake") setComputer({ phase: "waking" });
    try { await native.call(ch); } catch (e) { setComputer({ phase: "failed", error: errorText(e) }); return; }
    void refresh();
  };
  // Reiniciar (Alex, 28/10): off and on again, for a frozen screen or keyboard.
  const restart = async () => {
    setComputer({ phase: "waking" });
    try { await native.call("computer:sleep"); await native.call("computer:wake"); } catch (e) { setComputer({ phase: "failed", error: errorText(e) }); return; }
    void refresh();
  };
  const withWork = async (label: string, ch: string, ok: string, fail: string) => {
    setWork(label); setResult(null);
    let success = false;
    try { success = (await native.call<unknown>(ch)) !== false; } catch { success = false; }
    setWork(null); setResult(success ? ok : fail); void refresh();
  };
  const locked = work != null || computer.phase === "missing" || busyBots;

  return (
    <>
      <SettingsGroup>
        <SettingsRow title={stateTitle(computer)} detail="Linux, dentro do Windows (WSL)" leading={<SmallTile symbol="power" tint={computer.phase === "awake" ? TINT.success : TINT.grey} />}>
          {(computer.phase === "awake" || computer.phase === "failed") && <SettingsLink disabled={work != null} onClick={() => setSheet("restart")}>Reiniciar</SettingsLink>}
          {computer.phase === "awake" && <SettingsLink onClick={() => void power("computer:sleep")}>Pôr para dormir</SettingsLink>}
          {computer.phase === "asleep" && <SettingsLink onClick={() => void power("computer:wake")}>Ligar</SettingsLink>}
        </SettingsRow>
        {/* Off: it stays off until you click Ligar (Pessoa2, 28/10: the next Bot kept turning it on). */}
        <SettingsToggleRow title="Ligar sozinho quando um Bot precisar" checked={byItself} disabled={computer.phase === "missing"}
          detail={byItself ? "Ao digitar para um Bot ou quando ele abre o navegador" : "Desligado, ele só liga quando você clicar em Ligar"}
          onChange={(v) => { setByItself(v); void native.call("computer:setStartsByItself", v); }} />
      </SettingsGroup>
      <SettingsGroup title="Logins">
        <SettingsRow title="Logins do seu navegador" detail="Leve os sites que você escolher (Chrome, Edge, Firefox, Brave)">
          <SettingsLink disabled={computer.phase === "missing"} onClick={() => setSheet("logins")}>Escolher sites</SettingsLink>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="Segurança">
        <SettingsRow title="Ponto de restauração" detail={savedAt === undefined ? "…" : savedAt ? `Salvo ${relative(savedAt)}` : "Nenhum ainda"}>
          <div className="row" style={{ gap: 16 }}>
            <SettingsLink disabled={locked || savedAt === undefined} onClick={() => setSheet("save")}>Salvar</SettingsLink>
            <SettingsLink disabled={locked || !savedAt} onClick={() => setSheet("restore")}>Restaurar</SettingsLink>
          </div>
        </SettingsRow>
        {work ? <div className="row t-small muted" style={{ gap: 8, padding: "8px 16px" }}><Spinner size={12} />{work}</div>
          : busyBots ? <SettingsNote text="Um Bot está trabalhando agora. Espere ele terminar para salvar ou restaurar." symbol="clock" />
          : result ? <SettingsNote text={result} symbol="checkmark.circle" /> : null}
      </SettingsGroup>
      <ComputerScreens />

      {sheet === "logins" && <BrowserLoginsSheet onClose={() => setSheet(null)} />}
      {sheet === "save" && (
        <ConfirmSheet symbol="externaldrive.badge.checkmark" tint={TINT.accent} destructive={false} title="Salvar o estado do computador?"
          message="Ele para por alguns segundos. Se já houver um ponto salvo, este fica no lugar." action="Salvar" onCancel={() => setSheet(null)}
          onConfirm={() => { setSheet(null); void withWork("Salvando o estado do computador…", "computer:saveRestore", "Estado salvo.", "Não deu para salvar."); }} />
      )}
      {sheet === "restart" && (
        <ConfirmSheet symbol="arrow.clockwise" tint={TINT.warning} title="Reiniciar o computador dos Bots?" action="Reiniciar" onCancel={() => setSheet(null)}
          message="O que um Bot estiver fazendo nele para. Os arquivos continuam onde estão."
          onConfirm={() => { setSheet(null); void restart(); }} />
      )}
      {sheet === "restore" && (
        <ConfirmSheet symbol="clock.arrow.circlepath" tint={TINT.warning} title="Restaurar o computador?" action="Restaurar" onCancel={() => setSheet(null)}
          message="Volta ao estado salvo. O que mudou depois, inclusive logins, some dele. Seus arquivos na pasta de trabalho continuam."
          onConfirm={() => { setSheet(null); void withWork("Restaurando o computador…", "computer:restore", "Computador restaurado.", "Não deu para restaurar."); }} />
      )}
    </>
  );
}

type Slot = { screen: number; bot: string | null; at: number | null; busy: boolean };

/** Each Bot's screen and who has it. Shown only when botd gives each Bot a screen (on WSL, once it hands out a screen 2+). */
function ComputerScreens() {
  const bots = useApp((s) => s.bots);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [viewing, setViewing] = useState<Slot | null>(null);
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      if (!(await native.call<boolean>("computer:multiScreen").catch(() => false))) { if (alive) setSlots(null); return; }
      try { if (alive) setSlots(await native.call<Slot[]>("computer:slots")); } catch { if (alive) setSlots(null); }
    };
    void refresh();
    const t = setInterval(() => void refresh(), 5000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  if (!slots) return null;
  const slotText = (s: Slot) => s.bot == null ? "Livre"
    : s.busy ? `${bots[s.bot]?.name ?? "Um Bot"}, trabalhando agora`
    : `${bots[s.bot]?.name ?? "Um Bot"}, até ${new Date((s.at ?? Date.now()) + 1800_000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}; depois fica livre`;
  return (
    <>
      <SettingsGroup title="Telas do computador" footer="Cada Bot que usa o computador ganha uma tela e fica com ela até 30 minutos depois de terminar. Com todas ocupadas, o próximo espera.">
        <SettingsRow title="Tela 1" detail="A principal: a sua, e a que aparece para um Bot sem tela própria." />
        {slots.map((s) => (
          <SettingsRow key={s.screen} title={`Tela ${s.screen}`} detail={slotText(s)}
            leading={s.bot && bots[s.bot] ? <BotAvatar seed={bots[s.bot].avatar_seed} size={24} photo={bots[s.bot].avatar_url} badge={false} /> : undefined}>
            {s.bot && <SettingsLink onClick={() => setViewing(s)}>Ver</SettingsLink>}
          </SettingsRow>
        ))}
      </SettingsGroup>
      {viewing && <ScreenSheet botName={bots[viewing.bot ?? ""]?.name ?? "um Bot"} screen={viewing.screen} onClose={() => setViewing(null)} />}
    </>
  );
}

/** A Bot's screen on the Bots' computer, in a window (ScreenSheet). */
function ScreenSheet({ botName, screen, onClose }: { botName: string; screen: number; onClose: () => void }) {
  const [taken, setTaken] = useState(false);
  const take = (v: boolean) => { setTaken(v); void native.files.setTakeover(v, screen); };
  useEffect(() => () => { void native.files.setTakeover(false, screen); }, [screen]);
  return (
    <ModalSheet symbol="display" tint={TINT.graphite} title={`Tela de ${botName}`} subtitle="Um Linux só dos Bots. Lá eles trabalham livres; o que sai dele passa por você." width={700}
      onClose={onClose} footer={<ModalButtons cancel="Fechar" action={taken ? "Devolver ao Bot" : "Assumir controle"} onCancel={onClose} onAction={() => take(!taken)} />}>
      <div style={{ position: "relative" }}>
        <LiveScreen interactive={taken} taken={taken} screen={screen} />
        <span className="live-badge t-caption"><Icon name={taken ? "hand.point.up.left" : "dot.radiowaves.left.and.right"} size={11} />{taken ? "Você está no controle" : "Ao vivo"}</span>
      </div>
    </ModalSheet>
  );
}

// ── Uso ──────────────────────────────────────────────────────────────────────

function UsageSettings() {
  const runs = useApp((s) => s.runs);
  const bots = useApp((s) => s.bots);
  const routinesOn = useDerived((s) => Object.values(s.routines).filter((r) => r.enabled).length);
  const usage = useDerived(usageByBot);
  const todayAll = useDerived((s) => usageOf(s, null, usageToday()));
  const weekAll = useDerived((s) => usageOf(s, null, usageWeek()));
  const loading = useApp((s) => s.usageLoading);
  const failure = useApp((s) => s.usageFailure);
  const [spendOpen, setSpendOpen] = useState(false);
  useEffect(() => { void loadUsage(true); }, []);

  const { recent, errors, byBot } = useMemo(() => {
    const since = Date.now() - 30 * 86400000;
    const recent = Object.values(runs).filter((r) => Date.parse(r.created_at) >= since);
    const groups = new Map<string, number>();
    for (const r of recent) groups.set(r.bot_id, (groups.get(r.bot_id) ?? 0) + 1);
    const byBot = [...groups.entries()].map(([id, n]) => ({ id, n })).sort((a, b) => b.n - a.n);
    return { recent: recent.length, errors: recent.filter((r) => r.status === "error").length, byBot };
  }, [runs]);
  const max = byBot[0]?.n ?? 1;
  const engineList = useApp((s) => s.health?.engines);
  // Every ready brain, the ones without a reading yet with why (BrainMenu.swift PlansList, Alex 14/11).
  const plans = useMemo(() => planRows(engineList ?? []), [engineList]);

  return (
    <>
      <div className="row" style={{ gap: 8, alignItems: "stretch" }}>
        <Stat value={`${recent}`} label="tarefas" />
        <Stat value={`${errors}`} label="com erro" />
        <Stat value={`${routinesOn}`} label="rotinas ligadas" />
      </div>
      {/* How much of each brain's plan is used, as the engine says it (botd limits.ts, Alex 01/11). */}
      {plans.length > 0 && (
        <SettingsGroup title="Plano dos cérebros">
          {plans.map(({ engine, limits }, i) => {
            const near = !!limits && nearLimit(limits);
            return (
              <SettingsRow key={`${engine.id}-${limits?.account ?? i}`} title={planName(engine, limits)} detail={near ? "Perto do limite" : undefined}>
                {limits ? <span className="t-small" style={{ color: near ? "var(--warning)" : "var(--text-subtle)", textAlign: "right" }}>{limits.windows.map((w) => `${limitName(w.kind, w.label)}: ${limitLine(w)}`).join("  ·  ")}</span>
                  : <span className="t-caption muted" style={{ textAlign: "right", maxWidth: 260 }}>{planMissing(engine)}</span>}
              </SettingsRow>
            );
          })}
        </SettingsGroup>
      )}
      <SettingsGroup title="Tarefas por Bot">
        {byBot.length === 0 ? <SettingsNote text="Nenhuma tarefa nos últimos 30 dias." /> : (
          <div className="col" style={{ gap: 8, padding: 16 }}>
            {byBot.map((b) => {
              const bot = bots[b.id];
              return (
                <div key={b.id} className="row" style={{ gap: 8 }}>
                  <span className="t-body one-line" style={{ width: 90 }}>{bot?.name ?? "Bot apagado"}</span>
                  <span className="st-bar grow"><span style={{ width: `${(b.n / max) * 100}%`, background: botHue(bot?.avatar_seed ?? b.id) }} /></span>
                  <span className="t-body muted tabular" style={{ width: 36, textAlign: "right" }}>{b.n}</span>
                </div>
              );
            })}
          </div>
        )}
      </SettingsGroup>
      <SettingsGroup title="Gasto">
        <SettingsRow title="Todos os Bots" detail={`Hoje: ${usageLabel(todayAll)}`}><span className="t-body semibold">7 dias: {usageLabel(weekAll)}</span></SettingsRow>
        {failure ? <ErrorState title="Não deu para carregar o uso" line={failure} retry={() => void loadUsage(true)} />
          : loading ? <LoadingRows count={2} avatar={false} />
          : usage.length > 0 && (
            <div>
              <button type="button" className="st-add-row" onClick={() => setSpendOpen(!spendOpen)}>
                <Icon name="chevron.down" size={12} weight="semibold" style={{ transform: spendOpen ? "rotate(180deg)" : "none", transition: "transform var(--disclose)" }} />{spendOpen ? "Esconder cada Bot" : `Ver cada Bot (${usage.length})`}
              </button>
              {spendOpen && <div className="disclosed">{usage.map((u) => (
                <SettingsRow key={u.botId} title={bots[u.botId]?.name ?? "Bot apagado"} detail={`Hoje: ${usageLabel(u.today)}`}>
                  <span className="t-body muted">7 dias: {usageLabel(u.week)}</span>
                </SettingsRow>
              ))}</div>}
            </div>
          )}
      </SettingsGroup>
      <div className="row t-small muted" style={{ gap: 6, alignItems: "flex-start", padding: "0 2px" }}>
        <Icon name="info.circle" size={12} style={{ marginTop: 2 }} />
        <span>Nas assinaturas (Claude, ChatGPT) você não paga por tarefa; isto mostra quem gasta mais da sua cota.</span>
      </div>
    </>
  );
}

const botHue = (seed: string) => HUES[hueIndex(seed)];

function Stat({ value, label }: { value: string; label: string }) {
  return <div className="st-stat"><div className="st-stat-value">{value}</div><div className="t-small muted">{label}</div></div>;
}

// ── Atualizações ─────────────────────────────────────────────────────────────

function UpdatesPage() {
  const isAdmin = useApp((s) => s.isAccessAdmin);
  const [version, setVersion] = useState("");
  const [all, setAll] = useState(false);
  useEffect(() => { void native.app.version().then(setVersion).catch(() => {}); }, []);
  // The releases this app has reached (BotWin's version can trail the Mac's list), with something for this device.
  const releases = RELEASES.filter((r) => (!version || compareVersions(r.version, version) <= 0)
    && (r.fixes.length > 0 || r.items.some((i) => releaseShows(i, isAdmin))));
  const now = releases[0];
  return (
    <>
      <SettingsGroup><UpdateRow version={version} /></SettingsGroup>
      {now && (
        <SettingsGroup title="Novidades desta versão">
          <div className="col" style={{ gap: 8, padding: 16 }}>
            {now.items.filter((i) => releaseShows(i, isAdmin)).map((item) => (
              <div key={item.title} className="row t-body" style={{ gap: 8, alignItems: "flex-start" }}>
                <span style={{ width: 18, display: "inline-flex", justifyContent: "center", marginTop: 2 }}><Icon name={item.symbol} size={12} color="var(--text-muted)" /></span>
                <span><span className="medium">{item.title}. </span><span className="muted">{item.text}</span></span>
              </div>
            ))}
            {now.fixes.map((fix) => (
              <div key={fix} className="row t-body muted" style={{ gap: 8, alignItems: "flex-start" }}>
                <span style={{ width: 18, display: "inline-flex", justifyContent: "center", marginTop: 2 }}><Icon name="wrench.and.screwdriver" size={12} /></span>
                <span>{fix}</span>
              </div>
            ))}
          </div>
        </SettingsGroup>
      )}
      {releases.length > 1 && (
        <SettingsGroup title="Versões anteriores">
          {releases.slice(1, 3).map((r) => (
            <SettingsRow key={r.version} title={`Versão ${r.version}`} detail={releaseCount(r.items.filter((i) => releaseShows(i, isAdmin)).length, r.fixes.length)} />
          ))}
          <button type="button" className="st-add-row" onClick={() => setAll(true)}>Ver todas as versões</button>
        </SettingsGroup>
      )}
      {all && (
        <ModalSheet symbol="clock.arrow.circlepath" tint={TINT.accent} title="Todas as versões" subtitle="O que entrou em cada uma." width={560}
          onClose={() => setAll(false)} footer={<ModalButtons cancel="Fechar" onCancel={() => setAll(false)} />}>
          <div style={{ height: 440, overflowY: "auto" }}><ReleaseHistory isAdmin={isAdmin} current={version} releases={releases} /></div>
        </ModalSheet>
      )}
    </>
  );
}

type UpdaterState = { phase: "idle" | "checking" | "upToDate" | "downloading" | "ready" | "failed"; version?: string; progress?: number; error?: string };

/** "Bots 1.2 · Procurar agora", with what happened. */
function UpdateRow({ version }: { version: string }) {
  const [state, setState] = useState<UpdaterState>({ phase: "idle" });
  useEffect(() => {
    native.call<UpdaterState>("updater:state").then((s) => { if (s) setState(s); }).catch(() => {});
    let off: (() => void) | undefined;
    try { off = on("updater:state", (s: UpdaterState) => { if (s) setState(s); }); } catch { /* not wired yet */ }
    return () => off?.();
  }, []);
  const pct = Math.round((state.progress ?? 0) * 100);
  const ready = state.phase === "ready";
  const busy = state.phase === "checking" || state.phase === "downloading";
  const detail = state.phase === "checking" ? "Procurando…"
    : state.phase === "upToDate" ? "Você está na versão mais nova."
    : state.phase === "downloading" ? `Baixando a versão nova… ${pct}%`
    : state.phase === "ready" ? `A versão ${state.version ?? ""} está pronta: o Bots reinicia para instalar.`
    : state.phase === "failed" ? (state.error ?? "Não deu para procurar atualizações.")
    : "O Bots procura versões novas sozinho e avisa quando uma estiver pronta.";
  const act = async () => {
    try {
      if (ready) await native.call("updater:install");
      else { setState({ phase: "checking" }); const s = await native.call<UpdaterState | undefined>("updater:check"); if (s && typeof s === "object" && "phase" in s) setState(s); }
    } catch (e) { setState({ phase: "failed", error: errorText(e) }); }
  };
  return (
    <SettingsRow title={`Bots ${version}`.trim()} detail={detail} leading={<SmallTile symbol="arrow.down.circle.fill" tint={TINT.accent} />}>
      <SettingsLink disabled={busy} onClick={() => void act()}>
        {state.phase === "checking" ? "Procurando…" : state.phase === "downloading" ? `Baixando… ${pct}%` : ready ? "Atualizar agora" : "Procurar agora"}
      </SettingsLink>
    </SettingsRow>
  );
}

