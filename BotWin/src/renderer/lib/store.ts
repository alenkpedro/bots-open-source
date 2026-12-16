// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The app's state and actions: a port of BotMac/Sources/AppModel.swift (spec/screens-3.md §26).
// Screens read with useApp(selector) and call actions through useApp.getState().

import { create } from "zustand";
import type {
  ApprovalRow, BotRow, Change, Conversation, ConnectorRow, FileRow, Health, JSONObject, MemoryRow, MessageRow, QuestionRow,
  ReactionRow, ReviewRules, RoutineRow, RoutineRunRow, RunRow, SkillRow, Snapshot, UserProfile, AttachmentJSON, BotTemplate, ConnectorConfig, BundledSkill,
  TeamInfo, TeamItemRow, UsageRow, PageRow, PageVersionRow, EngineInfo, Announcement, KeyEntry, PaymentInfo, OnePasswordInfo, NewBotIds,
} from "./models.ts";
import { parseBrain, brainRaw, isFolder, isTrusted } from "./models.ts";
import { parseRoutines } from "./routineImport.ts";
import { usageSince } from "./usage.ts";
import { alwaysRule } from "./rules.ts";
import { topicOffer } from "./topics.ts";
import { recipients, folders as folderList, primaryBot, myBots, soloBot, hasLockedGroup, unknownGroupBots, isGuest as isGuestOf, group as groupOf, shownSections, thread as threadOf, replyItems, ruleProposal, type ReplyDecision } from "./derive.ts";
import { Db, Said, THIS_DEVICE, type AppCheck } from "./db.ts";
import { importKey, newKey, unb64, b64, recoveryCode, type E2EKey } from "./e2e.ts";
import { type GroupInfo, type GroupPermissions, freeFor, groupCode, groupLink, groupError, INVITE_HOURS, SHARED_GROUP_MAX_BOTS } from "./groups.ts";
import { mergePage, pageIdFromLink } from "./pages.ts";
import { UNHEARD_VOICE, voicePayload, type VoiceRecording } from "./voice.ts";
import { contactChange, contactFrom, loginsFrom, type Allowed, type Contact, type SavedLogin } from "./mydata.ts";
import { roleTemplate, type BotRole } from "./roles.ts";
import { native, on, HOST, type CentralMe } from "./native.ts";
import { type LocalStage, NO_STAGE, firstStep, restoreFailed, restoreFailure } from "./localStart.ts";
import { pref, setPref, type Prefs } from "./prefs.ts";
import { oneLine, logTail } from "./text.ts";
import { cleanIcon, serverPhoto } from "./sidebarExtra.ts";
import { friendlyError, closedQuestion, CLOSED_QUESTION } from "./dbWords.ts";
import { openDemoDb } from "./demo.ts";

export type Connection = { kind: "connecting" } | { kind: "live" } | { kind: "offline"; message: string } | { kind: "signedOut" };
export type Encryption = "unknown" | "off" | "on" | "needsKey";
export type LocalExecution = "always_ask" | "auto_review" | "allow_all" | "off";
export type AccessRequest = { id: string; email: string | null; name: string | null; status: "pending" | "denied"; requestedAt: Date };

/** A context-menu entry (AppMenu.swift). */
export type MenuItem =
  | { kind: "item"; icon?: string; title: string; destructive?: boolean; disabled?: boolean; action: () => void }
  | { kind: "detail"; icon?: string; title: string; value: string; action: () => void }
  | { kind: "submenu"; icon?: string; title: string; items: MenuItem[] }
  | { kind: "custom"; render: () => unknown }
  | { kind: "divider" };
export type AppMenu = { items: MenuItem[]; x: number; y: number };
export type InAppNote = { id: string; conversationId: string; botId: string | null; title: string; body: string };
export type ListOrder = Prefs["listOrder"];
export const LIST_ORDERS: Array<{ id: ListOrder; label: string }> = [
  { id: "recent", label: "Mais recentes" }, { id: "alphabetical", label: "A–Z" }, { id: "hierarchy", label: "Hierarquia" },
];
/** A Bot written by hand (Novo Bot, "+ Novo Bot" in Novo grupo): who it is, what it does, which brain. */
export type NewBotDraft = { id: string; name: string; job: string; label: string; brain: string | null };
export const newBotDraft = (): NewBotDraft => ({ id: "new:" + crypto.randomUUID(), name: "", job: "", label: "", brain: null });
/** "Citar" asked from a message's menu: the composer puts it in as a quote. */
export type QuoteRequest = { message: MessageRow; excerpt: string; at: number };
/** One message for later ("Mandar quando terminar"), with its own id (cancelling by position could take out the wrong one). */
export type Later = { id: string; text: string; tries: number };
/** What didn't go (the row over the field: Tentar de novo, Editar), with why in plain words. */
export type FailedSend = {
  text: string; attachments: PendingAttachment[]; replyTo: MessageRow | null; excerpt: string | null; why: string;
  /** A voice message that didn't go: Tentar de novo sends it again as one (Editar gives back its words and the audio as a file). */
  voice?: VoiceRecording;
};
/** A tap on a reply's quote: the conversation scrolls to that message and flashes it. */
export type JumpRequest = { messageId: string; at: number };

type Table<T> = Record<string, T>;
const byId = <T extends { id: string }>(rows: T[] | undefined): Table<T> => Object.fromEntries((rows ?? []).map((r) => [r.id, r]));
const without = <T>(t: Table<T>, id: string) => { const n = { ...t }; delete n[id]; return n; };

/** At least 2; in a group of more than 6, a message naming nobody goes to its coordinator (migration 30). */
export const GROUP_LIMITS = { min: 2, max: 50 };
export const MAX_ATTACHMENT_BYTES = 150 * 1024 * 1024;
/** In someone else's group files go up to Storage: up to 250 MB, videos up to 1 GB, 20 at once (AppModel.maxUploadBytes…). */
export const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;
export const MAX_ATTACHMENTS = 20;
export const ROUTINE_PROMPT = "Configure uma rotina para ";
export const LOCAL_EXECUTION_MODES: Array<{ id: LocalExecution; title: string; detail: string }> = [
  { id: "always_ask", title: "Sempre perguntar", detail: `Cada comando no seu ${HOST} pede sua aprovação num card.` },
  { id: "auto_review", title: "Decidir por mim", detail: "O Bot decide: o que não muda nada (ler, listar, buscar, ver dados dos seus apps) ele faz sozinho; o que cria, muda, apaga ou envia pede sua aprovação." },
  { id: "allow_all", title: "Permitir tudo", detail: "Tudo roda sem perguntar, comandos e ações nos seus apps. Só o que é perigoso de verdade (apagar o disco, sudo) continua bloqueado." },
  { id: "off", title: "Desligado", detail: `Os Bots não rodam nada no seu ${HOST}; trabalham só no computador deles.` },
];
export const localExecutionDetail = (m: string) => LOCAL_EXECUTION_MODES.find((x) => x.id === m)?.detail ?? "";
export const CONNECTOR_APPROVALS = [
  { id: "ask", title: "Sempre pergunta", short: "pede aprovação" },
  { id: "auto", title: "Pergunta só o que muda", short: "pergunta só o que muda" },
  { id: "free", title: "Livre", short: "usa sem perguntar" },
] as const;
export const approvalShort = (id: string) => CONNECTOR_APPROVALS.find((a) => a.id === id)?.short ?? id;

export type AppState = {
  db: Db | null;
  connection: Connection;
  health: Health | null;
  lastError: string | null;
  linkError: string | null;
  pendingLink: string | null;
  appActive: boolean;
  dark: boolean;

  bots: Table<BotRow>;
  conversations: Table<Conversation>;
  messages: Table<MessageRow>;
  questions: Table<QuestionRow>;
  approvals: Table<ApprovalRow>;
  runs: Table<RunRow>;
  files: Table<FileRow>;
  memories: Table<MemoryRow>;
  reactions: Table<ReactionRow>;
  routines: Table<RoutineRow>;
  routineRuns: Table<RoutineRunRow>;
  connectors: Table<ConnectorRow>;
  skills: Table<SkillRow>;
  /** Teams' notes and tasks (empty until migration 0031). */
  teamItems: Table<TeamItemRow>;
  /** The last 7 days of what the Bots spent (Usage.swift; loadUsage fills it). */
  usageRows: UsageRow[];
  /** Per conversation: what you wrote while a Bot was working, to send when it's done ("Mandar quando terminar", Ctrl+Enter). */
  outbox: Record<string, Later[]>;
  /** Groups with colleagues you own or joined (groups.ts), by conversation, and who you are on this account. */
  groups: Record<string, GroupInfo>;
  me: string | null;
  /** An invite link opened (its code): the confirmation asks before you join (acceptJoinOffer). */
  joinOffer: string | null;
  /** Living pages: the latest ones (html once a page is shown), each one's versions, the one to open, the deleted ones, edits that didn't save. */
  pages: Record<string, PageRow>;
  pageVersions: Record<string, PageVersionRow[]>;
  openPageId: string | null;
  pagesGone: Record<string, true>;
  pageConflicts: Record<string, true>;
  /** Chats whose start is already here (the server had nothing older). */
  historyComplete: Record<string, true>;
  /** What's going up in each chat (how many files), and what didn't go. */
  sendingFiles: Record<string, number>;
  /** Chats whose voice message is being written down (true) or going up (false), for the row over the field. */
  sendingVoice: Record<string, boolean>;
  failedSends: Record<string, FailedSend>;
  jumpRequest: JumpRequest | null;
  /** "Editar" on your last message (the conversation shows the editor). */
  editingMessageId: string | null;
  /** The card just refused, whose "Por quê? (opcional)" shows for a few seconds. */
  reasonFor: string | null;
  /** "Permitir tudo" asked from anywhere: one question first (requestLocalExecution). */
  confirmAllowAll: boolean;
  /** A .bots file opened from outside: imported only once you say so (acceptImportOffer). */
  importOffer: string | null;
  /** The Bot profile's tab ("info", "files", "computer"), kept from Bot to Bot; the Bot to wake on arrival there. */
  profileTab: string;
  autoWakeBot: string | null;
  /** Bots na nuvem (user_settings.cloud_standby) and Modo direto (direct_mode). */
  cloudStandby: boolean;
  /** "Informar minha cidade" (user_settings.share_city): on unless turned off. */
  shareCity: boolean;
  directMode: boolean;
  /** The rules weren't read yet (or couldn't be): changing them now would write over the saved ones. */
  rulesUnread: boolean;
  /** Turned on for this account in the admin panel: "plugins", "nuvem"… */
  features: string[];
  /** A notice from the admin panel not seen on this device yet. */
  announcement: Announcement | null;
  /** Uso: still on its way the first time, or why it couldn't come. */
  usageLoading: boolean;
  usageFailure: string | null;
  /** Engine updates: set aside ("cli:x@1.2"), being updated, just updated (the check for 2 s), the CLI's percentage and when it began. */
  hiddenEngineUpdates: string[];
  updatedEngines: string[];
  updatingEngines: string[];
  engineDone: EngineInfo[];
  engineProgress: Record<string, number>;
  engineUpdateStarted: Record<string, number>;
  /** The list's sections in your order (Mover para cima/baixo). */
  sectionOrder: string[];
  /** The last Testar conexão of each app (connector id). */
  appChecks: Record<string, AppCheck>;
  /** Encryption came on by itself (a new account): its code still has to be seen; or an older account is invited once. */
  recoveryCodePending: boolean;
  offerEncryption: boolean;
  /** Bumped on every data change, so derived lists can memoize on it. */
  version: number;

  selectedConversationId: string | null;
  threadOpenedFrom: string | null;
  openThreadMessageId: string | null;
  showPanel: boolean;

  showNewGroup: boolean; /** The new-group sheet worded as a channel (Novo canal). */ newGroupChannel: boolean; showSearch: boolean; showNewChat: boolean; showConnectors: boolean; connectorToAdd: string | null;
  showSettings: boolean; settingsPage: string | null; showUpdate: boolean; showAbout: boolean; showShortcuts: boolean; showImport: boolean;
  showPhoneQR: boolean; showSetup: boolean;
  /** Bots no iPhone opens on Parear (Ajustes › Conta › Parear o iPhone). */
  phoneQRPair: boolean;
  /** This PC's database on its way (localStart.ts): starting, bringing the data home, a backup to restore… While it isn't
   *  "none", the window shows that instead of the app (LocalStartScreen). */
  localStage: LocalStage;
  /** "Liderar uma equipe…": the new group window opens as a team with this Bot leading. */
  newGroupLeader: string | null;
  /** "Nova mesa" in a folder: the new group window shows only that folder's Bots. */
  newGroupFolder: string | null;
  showNewFolder: boolean;
  /** "Nova pasta com…": the new folder window starts with this Bot picked. */
  newFolderWith: string | null;
  /** Nova pasta… from a team's menu: that team starts picked. */
  newFolderTeam: string | null;
  /** "Mudar o cérebro de vários Bots". */
  showBrainForMany: boolean;
  /** "Novo Bot" by hand (name, job, brain), and the folder it goes into. */
  showNewBot: boolean;
  newBotFolder: string | null;
  quoteRequest: QuoteRequest | null;

  sidebarWidth: number; panelWidth: number;
  appMenu: AppMenu | null;
  inApp: InAppNote | null;

  localExecution: LocalExecution; reviewRules: ReviewRules; primaryBotId: string | null; botsPaused: boolean;
  appearance: Prefs["appearance"]; accentFromBot: boolean; tourDone: boolean; defaultEngine: string;
  listOrder: ListOrder; showModelLogo: boolean; focusFolder: string | null;

  composerFill: Record<string, string>;
  speakingMessageId: string | null;

  profile: UserProfile | null; email: string | null; access: "pending" | "denied" | "approved" | null;
  isAccessAdmin: boolean; accessRequests: AccessRequest[]; encryption: Encryption; osUserName: string;
};

const initial = (): Omit<AppState, "db" | "dark" | "appActive" | "osUserName"> => ({
  connection: { kind: "connecting" }, health: null, lastError: null, linkError: null, pendingLink: null,
  bots: {}, conversations: {}, messages: {}, questions: {}, approvals: {}, runs: {}, files: {}, memories: {}, reactions: {},
  routines: {}, routineRuns: {}, connectors: {}, skills: {}, teamItems: {}, usageRows: [], outbox: {}, version: 0,
  selectedConversationId: null, threadOpenedFrom: null, openThreadMessageId: null, showPanel: false,
  showNewGroup: false, newGroupChannel: false, showSearch: false, showNewChat: false, showConnectors: false, connectorToAdd: null,
  showSettings: false, settingsPage: null, showUpdate: false, showAbout: false, showShortcuts: false, showImport: false, showPhoneQR: false, phoneQRPair: false, showSetup: false, localStage: NO_STAGE,
  newGroupLeader: null, newGroupFolder: null, showNewFolder: false, newFolderWith: null, newFolderTeam: null, showBrainForMany: false, showNewBot: false, newBotFolder: null, quoteRequest: null,
  sidebarWidth: pref("sidebarWidth"), panelWidth: pref("panelWidthV2"), appMenu: null, inApp: null,
  localExecution: "always_ask", reviewRules: { allow: [], ask: [] }, primaryBotId: null, botsPaused: false,
  appearance: pref("appearance"), accentFromBot: pref("accentFromBot"), tourDone: pref("tourDone"), defaultEngine: "auto",
  listOrder: pref("listOrder"), showModelLogo: pref("showModelLogo"), focusFolder: pref("focusFolder"),
  composerFill: {}, speakingMessageId: null,
  profile: null, email: null, access: null, isAccessAdmin: false, accessRequests: [], encryption: "unknown",
  groups: {}, me: null, joinOffer: null, pages: {}, pageVersions: {}, openPageId: null, pagesGone: {}, pageConflicts: {}, historyComplete: {},
  sendingFiles: {}, sendingVoice: {}, failedSends: {}, jumpRequest: null, editingMessageId: null, reasonFor: null, confirmAllowAll: false, importOffer: null,
  profileTab: "info", autoWakeBot: null, cloudStandby: false, shareCity: true, directMode: false, rulesUnread: true, features: [], announcement: null,
  usageLoading: false, usageFailure: null, hiddenEngineUpdates: pref("hiddenEngineUpdates"), updatedEngines: [], updatingEngines: [], engineDone: [],
  engineProgress: {}, engineUpdateStarted: {}, sectionOrder: pref("sectionOrder"), appChecks: {}, recoveryCodePending: pref("e2eCodePending"), offerEncryption: false,
});

export const useApp = create<AppState>(() => ({ ...initial(), db: null, dark: false, appActive: true, osUserName: "" }));
const set = useApp.setState;
const get = useApp.getState;

// ── derived basics used everywhere ──────────────────────────────────────────

export const myName = (s = get()) => s.profile?.name?.trim() || s.osUserName || "Você";
export const myPhoto = (s = get()) => s.profile?.photo ?? null;
export const scripted = (s = get()) => s.health?.model === "scripted";
export const agentOffline = (s = get()) => s.health?.model === "offline";
export const waitingForAccess = (s = get()) => s.access != null && s.access !== "approved";
export const needsProfile = (s = get()) => !!s.profile && !s.profile.done;

/**
 * Runs a store call; failures become the "Não deu certo" banner above the composer. True when it worked.
 * `undo` puts back what the screen already shows when the change isn't saved (a switch left on the new choice
 * said something that wasn't so).
 */
export async function perform(op: () => Promise<unknown>, undo?: () => void): Promise<boolean> {
  // The database's English said in Portuguese (dbWords.ts, AppModel.friendly).
  try { await op(); return true; } catch (e) { undo?.(); set({ lastError: friendlyError(e) }); return false; }
}
/** perform for a call whose result is needed: undefined when it failed. */
export async function performValue<T>(op: () => Promise<T>): Promise<T | undefined> {
  try { return await op(); } catch (e) { set({ lastError: friendlyError(e) }); return undefined; }
}
type RowKey = "routines" | "messages" | "teamItems" | "skills" | "memories" | "conversations";
/** Puts a row back as it was (undefined: takes it out) when the save shown early didn't work. */
function putBack(key: RowKey, id: string, row: { id: string } | undefined) {
  set((s) => {
    const t = s[key] as Table<{ id: string }>;
    return { [key]: row ? { ...t, [id]: row } : without(t, id), version: s.version + 1 } as never;
  });
}
/**
 * The app's own diary of errors (Diagnostics.swift AppLog): one line each (an error shown to you, the connection
 * dropping), the last 500, in memory. It goes with "Enviar feedback" when you tick "Anexar os registros" (appLogText scrubs it).
 */
const diary: string[] = [];
export function noteLog(area: string, text: string) {
  diary.push(`${new Date().toISOString()} [${area}] ${text.replace(/\s+/g, " ").slice(0, 500)}`);
  if (diary.length > 500) diary.splice(0, diary.length - 500);
}
export const appLogText = () => logTail(diary.join("\n"));
useApp.subscribe((s, prev) => {
  if (s.lastError && s.lastError !== prev.lastError) noteLog("erro", s.lastError);
  if (s.connection.kind === "offline" && prev.connection.kind !== "offline") noteLog("conexão", `Sem conexão: ${s.connection.message}`);
});
export const errorText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e));

// ── applying data ──────────────────────────────────────────────────────────

const TABLE_KEY: Record<string, keyof AppState> = {
  bots: "bots", conversations: "conversations", messages: "messages", questions: "questions", approvals: "approvals",
  runs: "runs", files: "files", memories: "memories", reactions: "reactions", routines: "routines", routine_runs: "routineRuns",
  connectors: "connectors", skills: "skills", team_items: "teamItems", pages: "pages",
};

function applySnapshot(s: Snapshot) {
  set((st) => ({
    bots: byId(s.bots), conversations: byId(s.conversations),
    // A reconnect brings only the newest 250: what was loaded stays (unless its chat is gone); the snapshot's rows win.
    messages: { ...Object.fromEntries(Object.entries(st.messages).filter(([, m]) => s.conversations.some((c) => c.id === m.conversation_id))), ...byId(s.messages) },
    questions: byId(s.questions),
    approvals: byId(s.approvals), runs: byId(s.runs), files: byId(s.files), memories: byId(s.memories), reactions: byId(s.reactions),
    routines: byId(s.routines), routineRuns: byId(s.routine_runs), connectors: byId(s.connectors), skills: byId(s.skills),
    teamItems: byId(s.team_items ?? []), version: st.version + 1,
    groups: Object.fromEntries((s.groups ?? []).map((g) => [g.conversationId, g])), me: s.me ?? st.me,
  }));
  void fillCards(Object.values(get().messages));
}

const changeListeners = new Set<(c: Change) => void>();
/** Features that react to rows as they arrive (notifications, calls). */
export const onChange = (fn: (c: Change) => void) => { changeListeners.add(fn); return () => changeListeners.delete(fn); };

function applyChange(c: Change) {
  if (c.table === "groups") { void reloadGroups(); return; }
  // A page deleted: its card says "Página apagada"; a page whose versions are open gets them again.
  if (c.table === "pages") {
    if (c.op === "delete") set((st) => ({ pagesGone: { ...st.pagesGone, [c.row.id]: true }, pageVersions: without(st.pageVersions, c.row.id) }));
    else if (get().pageVersions[c.row.id]) void loadPageVersions(c.row.id);
  }
  const key = TABLE_KEY[c.table];
  if (!key) return;
  set((st) => {
    const table = st[key] as Table<{ id: string }>;
    const next = c.op === "delete" ? without(table, c.row.id) : { ...table, [c.row.id]: { ...(table[c.row.id] ?? {}), ...c.row } };
    const patch: Partial<AppState> = { [key]: next, version: st.version + 1 } as never;
    // A deleted conversation or a hidden bot's chat stops being selected.
    if (c.table === "conversations" && c.op === "delete" && st.selectedConversationId === c.row.id) patch.selectedConversationId = null;
    // Its chat rises to the top of the list at once, like WhatsApp (Alex, 29/10), without waiting for the
    // conversation's own row from the server (the new server's update came late or not at all).
    const m = c.row as { conversation_id?: string; created_at?: string };
    const conv = c.table === "messages" && c.op !== "delete" && m.conversation_id ? st.conversations[m.conversation_id] : undefined;
    if (conv && m.created_at && (!conv.last_message_at || Date.parse(conv.last_message_at) < Date.parse(m.created_at))) {
      patch.conversations = { ...st.conversations, [conv.id]: { ...conv, last_message_at: m.created_at } };
    }
    return patch;
  });
  for (const fn of changeListeners) fn(c);
  if (c.table === "runs") flushOutbox();
  // A Bot someone else added to their group you're in: its row isn't sent to you live (Pessoa1's Chefe, 23/10).
  if (c.table === "conversations" && c.op === "upsert" && unknownGroupBots(get()).length) void fetchUnknownGroupBots();
}

// ── connect loop ───────────────────────────────────────────────────────────

let loop = 0;
let healthTimer: ReturnType<typeof setInterval> | null = null;
const snapshotListeners = new Set<() => void>();
/** After every snapshot (installMissingSkills, pending links, notification baseline, auto-select). */
export const onSnapshot = (fn: () => void) => { snapshotListeners.add(fn); return () => snapshotListeners.delete(fn); };

/** Development's demo mode (BOTS_DEMO=1, lib/demo.ts): its made-up account, never the central point's. */
let demoMode = false;

/** `quiet`: coming back to the app with everything on screen, it reconnects without "Conectando…". */
export async function connect(quiet = false) {
  const me = ++loop;
  if (!(quiet && get().connection.kind === "live" && Object.keys(get().bots).length)) set({ connection: { kind: "connecting" } });
  let db = get().db;
  if (!db && !demoMode) {
    const demo = await openDemoDb();
    if (demo) { demoMode = true; db = demo; set({ db }); }
  }
  if (healthTimer) { clearInterval(healthTimer); healthTimer = null; }
  for (let attempt = 0; me === loop; attempt++) {
    try {
      if (!demoMode) {
        // The account is the central point's, kept on this PC (no network to know it).
        const account = await native.central.current();
        if (!account) { get().db?.stopChanges(); set({ ...initial(), connection: { kind: "signedOut" } }); return; }
        set({ email: account.email });
        // The data lives on this PC (local by default, Alex 14/11): botd's database, started, brought home or restored
        // first (openComputer shows each stage); false while a stage screen waits for the person.
        if (!(await openComputer(account, me))) return;
        db = get().db!;
        db.independent = !!account.independent;
        db.centralMeta = account.meta;
      } else {
        if (!(await db!.session())) { db!.stopChanges(); set({ ...initial(), connection: { kind: "signedOut" } }); return; }
        set({ email: await db!.email() });
      }
      if (!db) return;
      await loadEncryption();
      if (get().encryption === "needsKey") { set({ connection: { kind: "live" } }); return; }
      // The change stream opens before the snapshot, so nothing falls in between.
      await db.detectTeams();
      // Groups with colleagues before the stream opens: their tables are followed only once they exist (migration 49).
      await db.loadGroups().catch(() => {});
      const buffered: Change[] = [];
      let snapshotLoaded = false;
      db.changes((c) => { if (snapshotLoaded) applyChange(c); else buffered.push(c); }, (status) => {
        if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") && me === loop && get().connection.kind === "live") {
          set({ connection: { kind: "offline", message: "A conexão caiu. Tentando de novo…" } });
          setTimeout(() => { if (me === loop) void connect(); }, 1000);
        }
      });
      // Asked together (they went one after the other): the app opens as soon as both are here.
      const [health, snap] = await Promise.all([db.health(), db.snapshot()]);
      set({ health });
      applySnapshot(snap);
      snapshotLoaded = true;
      for (const c of buffered.splice(0)) applyChange(c);
      await Promise.all([loadSettings(), loadProfile(), refreshAccess()]);
      set({ connection: { kind: "live" } });
      for (const fn of snapshotListeners) fn();
      autoSelect();
      void loadPages();
      void backfill();
      void encryptByDefault();
      void afterOpening();
      startPresence(db);
      let groupChecks = 0, ticks = 0;
      healthTimer = setInterval(async () => {
        if (me !== loop) return;
        ticks++;
        set({ health: await db!.health().catch(() => get().health) });
        // A group still locked or a Bot unknown: every 30 s for two minutes (a key usually comes soon), then every 10.
        const st = get();
        if (hasLockedGroup(st) || unknownGroupBots(st).length) {
          groupChecks++;
          if (groupChecks <= 4 || groupChecks % 20 === 0) { if (hasLockedGroup(st)) await reloadGroups(); await fetchUnknownGroupBots(); }
        } else groupChecks = 0;
        void saveBotVersions(); // a version of each Bot that changed (Versões salvas…)
        // The access list lives at the central point: every 5 minutes for the admin (each look may renew the token there,
        // a write in its free plan); every 30 s while this account waits.
        if (waitingForAccess() || (get().isAccessAdmin && ticks % 10 === 0)) void refreshAccess();
      }, 30_000);
      return;
    } catch (e) {
      if (me !== loop) return;
      set({ connection: { kind: "offline", message: errorText(e) } });
      // Signed out at the central point meanwhile (refused, or the account deleted elsewhere): the sign-in, not a retry.
      if (!demoMode && !(await native.central.current().catch(() => null))) { set({ ...initial(), connection: { kind: "signedOut" } }); return; }
      // Spaced out (up to 30 s) with a little chance in it, so every device doesn't come back at the same second.
      await new Promise((r) => setTimeout(r, Math.min(30_000, 1000 * 2 ** attempt) + Math.random() * 500));
    }
  }
}

// ── this PC's database (LocalServer.swift openComputer) ───────────────────

/** "Restaurar de um backup" asked at this moment (its answer must be newer); "Começar do zero" chosen over a backup. */
let restoreAskedAt = 0, skipBackupOffer = false;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** botd installed and running (a new PC has it only after this). False, with the stage saying why, when it can't. */
async function ensureAgent(): Promise<boolean> {
  try {
    const state = await native.botd.state();
    if (state === "missing") await native.botd.install();
    else if (state === "stopped") await native.botd.start();
    return true;
  } catch (e) { set({ localStage: { kind: "failed", why: errorText(e) } }); return false; }
}

/**
 * The data's way in: this PC's database for the signed-in account, started, brought home or restored first. False while
 * a stage screen waits for the person (its buttons call connect() again) or a newer connect() took over.
 */
async function openComputer(account: CentralMe, me: number): Promise<boolean> {
  const alive = () => me === loop;
  const stage = (s: LocalStage) => { if (alive()) set({ localStage: s }); };
  let st = await native.bolso.state();
  let moved = false;
  if (!st.active) {
    moved = true;
    const pending = st.restorePending, came = st.cameFromServer;
    // Asked fresh (a read, no write at the central point): another computer may have brought the data home since.
    const home = pending || came ? null : await native.central.home().catch(() => null);
    const newest = (await native.bolso.backups(account.id).catch(() => []))[0] ?? null;
    const step = firstStep({ restorePending: pending, cameFromServer: came, home, newestBackup: newest, skipBackupOffer });
    if (step.kind === "offerBackup") { stage({ kind: "offerBackup", backup: newest! }); return false; }
    stage({ kind: step.kind === "startFresh" ? "starting" : step.kind });
    // A new PC has no agent yet: installing it starts it, and it reads what was asked (restaurar.json, ligado, ativo.json).
    if (!(await ensureAgent())) return false;
    if (step.kind === "bringing" && step.handOff) {
      // A brand-new PC: no sign-in on the old server here, so the central one opens botd's (handoff.json).
      await native.bolso.turnOn();
      const r = await native.central.handOff().catch(() => "down" as const);
      if (r === "down") { stage({ kind: "serverDown" }); return false; }
      if (r === "refused") { stage({ kind: "serverClosed" }); return false; }
    } else if (step.kind === "bringing") await native.bolso.turnOn();
    if (step.kind === "startFresh") await native.bolso.startFresh(account.id, account.email);
    // Until botd says the account is here. While bringing, the old server is looked at now and then.
    let looked = Date.now();
    while (alive()) {
      st = await native.bolso.state();
      if (st.active) break;
      if (restoreFailed(st.restoreAnswer, restoreAskedAt, st.restorePending)) {
        stage({ kind: "failed", why: restoreFailure(st.restoreAnswer?.error, HOST, st.backup.drive) });
        return false;
      }
      if (get().localStage.kind === "bringing" && Date.now() - looked > 20_000) {
        looked = Date.now();
        // Down, or botd can't sign in there any more (its log says so): the data can't come now.
        if (!(await native.bolso.oldServer())) { stage({ kind: "serverDown" }); return false; }
      }
      await pause(1000);
    }
    if (!alive()) return false;
  }
  if (st.active!.user_id !== account.id) { stage({ kind: "otherAccount", email: st.active!.email }); return false; }
  // botd answering on this PC (it may be starting, after an update or a restart).
  if (!(await native.bolso.answers())) {
    const k = get().localStage.kind;
    if (k === "none" || k === "failed") stage({ kind: "starting" });
    if (!(await ensureAgent())) return false;
    for (let tries = 0; !(await native.bolso.answers()); tries++) {
      if (!alive()) return false;
      if (tries > 90) { stage({ kind: "failed", why: (await native.call<string | null>("botd:failure").catch(() => null)) || "O agente não respondeu em um minuto." }); return false; }
      await pause(1000);
    }
    st = await native.bolso.state();
  }
  // The data goes to this PC's database (its address can change when botd starts again).
  let db = get().db;
  if (st.config && (!db || db.config.url !== st.config.url)) { db?.stopChanges(); db = new Db({ ...st.config, local: true }); set({ db }); }
  if (!db) { stage({ kind: "failed", why: `O banco deste ${HOST} ainda não está pronto.` }); return false; }
  // Another account's session from before (signed out, then in with another): this one's instead.
  const holder = await db.dataUserId();
  if (holder && holder !== account.id) await db.signOut();
  if (moved || !holder || holder !== account.id) {
    try { await db.useSession(await native.central.dataSession(moved)); }
    catch (e) { stage({ kind: "failed", why: errorText(e) }); return false; }
  }
  stage(NO_STAGE);
  return alive();
}

/** The stage screen's buttons. */
export async function restoreLocal(file: string) {
  const account = await native.central.current().catch(() => null);
  if (!account) return;
  restoreAskedAt = Date.now();
  set({ localStage: { kind: "restoring" } });
  await native.bolso.restore(file, account.id, account.email).catch((e) => set({ localStage: { kind: "failed", why: errorText(e) } }));
  void connect();
}
export function startLocalFresh() { skipBackupOffer = true; set({ localStage: { kind: "starting" } }); void connect(); }
export function retryLocal() { set({ localStage: NO_STAGE }); void connect(); }
/** The last way out when neither the old server nor a backup brings the data. True when the note went. */
export const askPedroForData = () => native.central.askForData().then(() => true, () => false);

async function loadSettings() {
  const db = get().db!;
  const [localExecution, botsPaused, primaryBotId, defaultEngine, cloudStandby, directMode, shareCity] = await Promise.all([
    db.localExecution(), db.botsPaused(), db.primaryBotId(), db.defaultEngine(), db.cloudStandby(), db.directMode(), db.shareCity(),
  ]);
  set({ localExecution: localExecution as LocalExecution, botsPaused, primaryBotId, defaultEngine, cloudStandby, directMode, shareCity });
  // Until the rules are read, changing them would write over the saved ones with what this screen has.
  try {
    const r = await db.reviewRules();
    set({ rulesUnread: false, reviewRules: { allow: r?.allow ?? [], ask: r?.ask ?? [], policy: r?.policy ?? null, per_bot: r?.per_bot ?? null, folders: r?.folders ?? null,
      muted_bots: r?.muted_bots ?? null, direct_orders: r?.direct_orders ?? null, ask_own: r?.ask_own ?? null, proactive: r?.proactive ?? null } });
  } catch {
    set({ rulesUnread: true, lastError: "Não deu para ler suas regras de comandos agora; até ler, mudanças nelas ficam em espera." });
  }
}
export const loadLocalExecution = () => perform(loadSettings);
async function loadProfile() { set({ profile: await get().db!.profile() }); }

/** Approval, admin and the access list from the central point (SupabaseStore.accessStatus / isAccessAdmin): the token's
 *  claim while it says "approved", asked only while waiting; the admin's role kept per account. */
export async function refreshAccess() {
  const db = get().db;
  if (!db) return;
  const before = get().access;
  if (demoMode || db.independent) { set({ access: "approved", isAccessAdmin: false, features: await db.myFeatures() }); return; }
  const [answer, isAccessAdmin, features] = await Promise.all([
    native.central.access().catch(() => ({ status: get().access ?? "approved", changed: false })),
    native.central.isAdmin().catch(() => get().isAccessAdmin), db.myFeatures(),
  ]);
  // The approval changed: this PC's database gets it too (it hides the data until then).
  if (answer.changed) await native.central.dataSession(true).then((s) => db.useSession(s)).catch(() => {});
  const access = answer.status;
  set({ access, isAccessAdmin, features });
  if (isAccessAdmin) {
    const rows = await native.central.accessRequests().catch(() => null);
    if (!rows) return;
    const accessRequests: AccessRequest[] = rows.map((r) => ({ id: r.id, email: r.email, name: r.name, status: r.status === "denied" ? "denied" : "pending", requestedAt: new Date(r.requestedAt) }));
    set({ accessRequests });
    const announced = new Set(pref("accessAnnounced"));
    for (const r of accessRequests.filter((x) => x.status === "pending" && !announced.has(x.id))) {
      announced.add(r.id);
      void native.app.notify({ id: `access-${r.id}`, title: "Pedido de acesso ao Bots", body: `${r.name || r.email || "Alguém"} quer usar o Bots. Aprove em Ajustes → Conta.` });
    }
    setPref("accessAnnounced", [...announced]);
  }
  if (before && before !== "approved" && access === "approved") void connect();
}
export async function decideAccess(r: AccessRequest, approve: boolean) {
  await perform(async () => { await native.central.decide(r.id, approve); await refreshAccess(); });
}

function autoSelect() {
  const s = get();
  if (s.selectedConversationId && s.conversations[s.selectedConversationId]) return;
  // Where to land: the chat you had open last time, else the top of the list.
  const last = pref("lastConversation");
  const first = last && s.conversations[last] ? last : sidebarOrder(s)[0];
  if (first) select(first);
}

/** Sidebar order: pinned first, then newest (groups, direct chats of visible Bots). */
export function sidebarOrder(s = get()): string[] {
  return Object.values(s.conversations)
    .filter((c) => c.kind !== "pair" && (c.kind === "group" || (c.bot_ids[0] && s.bots[c.bot_ids[0]] && !s.bots[c.bot_ids[0]].hidden)))
    .map((c) => ({ id: c.id, pinned: c.kind === "group" ? !!c.pinned : !!(c.pinned || s.bots[c.bot_ids[0]]?.pinned), at: c.last_message_at ?? c.created_at }))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.at < a.at ? -1 : b.at > a.at ? 1 : 0))
    .map((x) => x.id);
}

// ── encryption ─────────────────────────────────────────────────────────────

async function loadEncryption() {
  const db = get().db!;
  const check = await db.e2eCheck();
  if (!check) { db.key = null; set({ encryption: "off" }); return; }
  const stored = await native.files.readE2EKey();
  if (stored) {
    try {
      const key = await importKey(unb64(stored));
      if (await db.keyOpensAccount(key)) { db.key = key; set({ encryption: "on" }); return; }
    } catch { /* bad file */ }
  }
  db.key = null;
  set({ encryption: "needsKey" });
}
export { newKey };
export async function turnOnEncryption(key: E2EKey) {
  const db = get().db!;
  await native.files.writeE2EKey(b64(key.raw));
  await db.setE2ECheck(key);
  db.key = key;
  set({ encryption: "on" });
  await native.botd.restart(); // botd reads the key at start, then seals the history
}
/** "Não tenho como destrancar" (Alex, 30/10): no device with the key, no code. A new key for the account, so it works
 *  again; what was sealed with the old one stays unreadable. */
export async function startOverEncryption() {
  await turnOnEncryption(await newKey());
  void connect();
}
export async function useKey(raw: Uint8Array): Promise<boolean> {
  const db = get().db!;
  const key = await importKey(raw);
  if (!(await db.keyOpensAccount(key))) return false;
  try { await native.files.writeE2EKey(b64(raw)); } catch { set({ lastError: "Não deu para guardar a chave neste aparelho." }); return false; }
  db.key = key;
  set({ encryption: "on" });
  await native.botd.restart();
  void connect();
  return true;
}

// ── account ────────────────────────────────────────────────────────────────

/** Only this PC: the session on its database and the central one (the other devices stay in). */
export async function signOut() {
  if (get().db?.independent) { set({lastError:"Esta instalação usa o perfil local do Windows."}); return; }
  const db = get().db;
  db?.stopChanges();
  stopPresence();
  if (db) { db.key = null; db.forgetGroups(); await db.signOut().catch(() => {}); }
  if (!demoMode) await native.central.signOut().catch(() => {});
  restoreAskedAt = 0; skipBackupOffer = false;
  loop++;
  historyLoading.clear(); pendingPageEdits.clear(); pagesLoading.clear(); lastSeen = {};
  for (const t of Object.values(restTimers)) clearTimeout(t);
  restTimers = {};
  usageLoadedAt = 0;
  set({ ...initial(), connection: { kind: "signedOut" } });
}
/** The data on this PC first (Bots, conversations, files), then the account at the central point. */
export async function deleteAccount() {
  if (get().db?.independent) { set({lastError:"A exclusão da conta online não se aplica ao banco local."}); return; }
  await perform(async () => {
    const db = get().db;
    if (db && (await db.session())) await db.deleteAccount();
    await native.central.deleteAccount();
    await native.bolso.forget(); // this PC's database no longer has an account to open
    await signOut();
  });
}
export async function saveProfile(p: { name: string; photo: string | null; done: boolean }) {
  await perform(async () => { await get().db!.saveProfile(p); set({ profile: { ...(get().profile ?? { name: "", photo: null, done: false }), ...p } }); });
}

// ── selection & overlays ───────────────────────────────────────────────────

/**
 * Opens a chat. The profile stays open from Bot to Bot (a thread closes it); on its Computador tab the Bot you
 * arrive at wakes by itself. A Bot you leave goes back to sleep 30 s later if it isn't working (restLater).
 */
export function select(id: string | null) {
  const s = get(), old = s.selectedConversationId;
  if (old === id) { set({ showNewChat: false }); return; }
  const now = Date.now();
  if (old) lastSeen = { ...lastSeen, [old]: now };
  if (id) lastSeen = { ...lastSeen, [id]: now };
  set({ selectedConversationId: id, showPanel: s.openThreadMessageId ? false : s.showPanel, openThreadMessageId: null, showNewChat: false,
    autoWakeBot: s.showPanel && s.profileTab === "computer" && id ? soloBot(s, id) : null });
  const left = old ? soloBot(s, old) : null;
  if (left) restLater(left);
  if (id) { setPref("lastConversation", id); void loadHistory(id); }
}
export function openThread(pairId: string) {
  set({ threadOpenedFrom: get().selectedConversationId, selectedConversationId: pairId, showPanel: false, openThreadMessageId: null });
}
export const directConversation = (botId: string, s = get()) =>
  Object.values(s.conversations).find((c) => c.kind === "direct" && c.bot_ids[0] === botId) ?? null;
export function openBot(botId: string) {
  const s = get();
  if (s.bots[botId]?.hidden) void setHidden(botId, false);
  const conv = directConversation(botId);
  if (conv) select(conv.id);
}
export const closeOverlays = () => set({ showSearch: false, showNewChat: false, showSettings: false, showConnectors: false, showSetup: false, showUpdate: false, showAbout: false, showShortcuts: false, showImport: false, showPhoneQR: false, phoneQRPair: false, showNewGroup: false, appMenu: null,
  showNewFolder: false, showBrainForMany: false, showNewBot: false, newGroupLeader: null, newGroupFolder: null, newFolderWith: null, newFolderTeam: null, newBotFolder: null });
export const showMenu = (items: MenuItem[], at?: { x: number; y: number }) => set({ appMenu: { items, x: at?.x ?? lastPointer.x, y: at?.y ?? lastPointer.y } });
export const closeMenu = () => set({ appMenu: null });
const lastPointer = { x: 200, y: 200 };
if (typeof window !== "undefined") window.addEventListener("pointerdown", (e) => { lastPointer.x = e.clientX; lastPointer.y = e.clientY; }, true);

export function setSidebarWidth(w: number) { set({ sidebarWidth: w }); setPref("sidebarWidth", w); }
export function setPanelWidth(w: number) { set({ panelWidth: w }); setPref("panelWidthV2", w); }
export async function setAppearance(a: Prefs["appearance"]) { setPref("appearance", a); const t = await native.app.setTheme(a); set({ appearance: a, dark: t === "dark" }); }
export function setAccentFromBot(v: boolean) { setPref("accentFromBot", v); set({ accentFromBot: v }); }
export function setTourDone(v: boolean) { setPref("tourDone", v); set({ tourDone: v }); }

// ── bots ───────────────────────────────────────────────────────────────────

/**
 * A Bot and its chat, made and opened by id (create_bot returns the Bot: its chat is looked for by the Bot's id
 * as it comes in live). The chat's id, or null (the error is in the banner).
 */
export async function createBot(): Promise<string | null> {
  const bot = await performValue(() => get().db!.createBot());
  if (!bot) return null;
  for (let i = 0; i < 80; i++) {
    const c = directConversation(bot);
    if (c) { select(c.id); return c.id; }
    await new Promise((r) => setTimeout(r, 100));
  }
  set({ lastError: "O Bot foi criado e aparece na lista em instantes." });
  return null;
}
/** Bots prontos: a role becomes a Bot (it introduces itself by its job and offers its routine). */
export async function hire(role: BotRole, brain?: string | null): Promise<NewBotIds | undefined> {
  const made = await performValue(() => get().db!.importBot(roleTemplate(role)));
  if (!made) return undefined;
  if (brain) await setEngine(made.bot, brain);
  pendingSelect(made.chat);
  return made;
}
/** Pauses one Bot (what it's doing finishes; its queue waits) or resumes it. */
export async function setPaused(id: string, paused: boolean) {
  const before = get().bots[id]?.paused ?? null;
  set((s) => ({ bots: { ...s.bots, [id]: { ...s.bots[id], paused } }, version: s.version + 1 }));
  return perform(() => get().db!.setPaused(id, paused), () => set((s) => ({ bots: { ...s.bots, [id]: { ...s.bots[id], paused: before } } })));
}
/** Pins one thing on top of a Bot's Biblioteca, or takes it off (AppModel.toggleLibraryPin; painel de ideias, 26/10). */
export async function toggleLibraryPin(botId: string, item: string) {
  const before = get().bots[botId]?.library_pins ?? [];
  const after = before.includes(item) ? before.filter((x) => x !== item) : [item, ...before].slice(0, 50);
  set((s) => ({ bots: { ...s.bots, [botId]: { ...s.bots[botId], library_pins: after } }, version: s.version + 1 }));
  return perform(() => get().db!.setLibraryPins(botId, after), () => set((s) => ({ bots: { ...s.bots, [botId]: { ...s.bots[botId], library_pins: before } } })));
}
/** RPCs return a conversation id before Realtime brings its row: select it when it arrives. */
function pendingSelect(id: string) {
  if (get().conversations[id]) { select(id); return; }
  set({ selectedConversationId: id });
}
export const deleteBot = (id: string) => perform(() => get().db!.deleteBot(id));
export async function rename(id: string, name: string) {
  const n = oneLine(name).slice(0, 60);
  if (!n) return false;
  const before = get().bots[id]?.name;
  set((s) => ({ bots: { ...s.bots, [id]: { ...s.bots[id], name: n } } }));
  return perform(() => get().db!.renameBot(id, n), () => { if (before && get().bots[id]?.name === n) set((s) => ({ bots: { ...s.bots, [id]: { ...s.bots[id], name: before } } })); });
}
export async function updateBot(id: string, v: { label?: string | null; description?: string }) {
  const before = get().bots[id];
  set((s) => ({ bots: { ...s.bots, [id]: { ...s.bots[id], ...(v.label !== undefined ? { label: v.label || null } : {}), ...(v.description !== undefined ? { description: v.description } : {}) } } }));
  return perform(() => get().db!.updateBot(id, v), () => { if (before) set((s) => ({ bots: { ...s.bots, [id]: { ...s.bots[id], label: before.label, description: before.description } } })); });
}
/** Shown at once; if the server didn't keep it, the picker goes back to what the Bot really uses and says why. */
export async function setEngine(botId: string, engine: string | null) {
  const before = get().bots[botId]?.model ?? null;
  set((s) => ({ bots: { ...s.bots, [botId]: { ...s.bots[botId], model: engine } } }));
  try { await get().db!.setEngine(botId, engine); set({ lastError: null }); return true; }
  catch (e) {
    if ((get().bots[botId]?.model ?? null) === engine) set((s) => ({ bots: { ...s.bots, [botId]: { ...s.bots[botId], model: before } } }));
    set({ lastError: errorText(e) });
    return false;
  }
}
/** The Bot's brain on this engine with one part changed (model or account), the rest (and the reserve) kept. */
export function brainWith(bot: BotRow, engine: string, change: (c: ReturnType<typeof parseBrain>) => void): string | null {
  let c = parseBrain(bot.model);
  if (c.engine !== engine) c = { ...parseBrain(engine), reserve: c.reserve };
  change(c);
  return brainRaw(c);
}
/** The reserve brain (used when this one hits its usage limit); null takes it off. */
export async function setReserve(bot: BotRow, reserve: string | null) {
  const c = parseBrain(bot.model);
  if (!c.engine) c.engine = get().health?.model ?? null; // "Automático" gets pinned to what it is now
  c.reserve = reserve?.trim() || null;
  await setEngine(bot.id, brainRaw(c));
}
/** "Mudar o cérebro de vários Bots": one brain for all of them, each keeping its own reserve. How many changed. */
export async function setEngineForMany(botIds: string[], brain: string | null): Promise<number> {
  const ok = await Promise.all(botIds.map((id) => {
    const reserve = parseBrain(get().bots[id]?.model).reserve;
    return setEngine(id, brain ? brain + (reserve ? `|${reserve}` : "") : null);
  }));
  return ok.filter(Boolean).length;
}
/** The brain new and imported Bots start with: the main Bot's (without its reserve), else the one "Automático" uses now. */
export function defaultBrain(s = get()): string | null {
  const main = primaryBot(s);
  const raw = main ? brainRaw(parseBrain(main.model)) : null;
  if (raw) return raw.split("|")[0];
  const m = s.health?.model;
  return m && (m.startsWith("cli:") || m.startsWith("local:")) ? m : null;
}
/** The Bot of a chat that was just made: from the live updates when it's here, else asked to the server (null: none). */
export async function botOf(chat: string): Promise<string | null> {
  const here = get().conversations[chat]?.bot_ids[0];
  if (here) return here;
  return get().db!.botOfChat(chat).catch(() => null);
}
/** Makes these Bots by hand (each with its own chat, no AI asked) and returns their ids in order; null for one that failed. */
export async function createBots(drafts: NewBotDraft[]): Promise<Array<string | null>> {
  const out: Array<string | null> = [];
  for (const d of drafts) {
    const name = d.name.trim();
    if (!name) { out.push(null); continue; }
    const t: BotTemplate = { format: "bots-template", version: 1, name, label: d.label.trim() || null, description: d.job.trim(),
      avatarSeed: `m:${Math.floor(Math.random() * 12)}:${Math.floor(Math.random() * 12)}`, avatarUrl: null, skills: [] };
    try {
      const made = await get().db!.importBot(t);
      if (d.brain) {
        try { await get().db!.setEngine(made.bot, d.brain); }
        catch (e) { set({ lastError: `${name} foi criado, mas o cérebro escolhido não foi salvo: ${errorText(e)}` }); }
      }
      out.push(made.bot);
    } catch (e) { set({ lastError: errorText(e) }); out.push(null); }
  }
  return out;
}
export async function setHidden(id: string, hidden: boolean) {
  const before = get().bots[id]?.hidden;
  set((s) => ({ bots: { ...s.bots, [id]: { ...s.bots[id], hidden } } }));
  if (hidden && get().selectedConversationId === directConversation(id)?.id) select(null);
  await perform(() => get().db!.setHidden(id, hidden), () => { if (before !== undefined) set((s) => ({ bots: { ...s.bots, [id]: { ...s.bots[id], hidden: before } } })); });
}
export async function setAvatarSeed(id: string, seed: string) {
  const before = get().bots[id];
  const hadPhoto = !!before?.avatar_url;
  set((s) => ({ bots: { ...s.bots, [id]: { ...s.bots[id], avatar_seed: seed, avatar_url: null } } }));
  await perform(() => get().db!.setAvatar(id, seed, hadPhoto ? "" : undefined),
    () => { if (before) set((s) => ({ bots: { ...s.bots, [id]: { ...s.bots[id], avatar_seed: before.avatar_seed, avatar_url: before.avatar_url } } })); });
}
export async function setAvatarPhoto(id: string, dataURL: string | null) {
  set((s) => ({ bots: { ...s.bots, [id]: { ...s.bots[id], avatar_url: dataURL } } }));
  await perform(() => get().db!.setAvatar(id, undefined, dataURL ?? ""));
}
export async function setPrimary(botId: string | null) {
  const before = get().primaryBotId;
  set({ primaryBotId: botId });
  await perform(() => get().db!.setPrimaryBot(botId), () => set({ primaryBotId: before }));
}
export async function duplicateBot(id: string) {
  const conv = await performValue(() => get().db!.duplicateBot(id));
  if (conv) pendingSelect(conv);
}
/** A Bot from a template (checked whole before anything is written); an imported Bot thinks with the brain you picked there. */
export async function importTemplate(t: BotTemplate, brain?: string | null) {
  const { checkTemplate } = await import("./export.ts");
  const made = await performValue(() => get().db!.importBot(checkTemplate(t)));
  if (!made) return undefined;
  pendingSelect(made.chat);
  if (brain) await setEngine(made.bot, brain);
  return made.chat;
}
/**
 * Several .bots at once (a whole team exported elsewhere), one after the other: how many came in,
 * which aren't a .bots (unreadable) and which the server refused (failed, with why).
 */
export async function importTemplates(files: Array<{ name: string; text: string }>, brain?: string | null):
  Promise<{ ok: number; unreadable: string[]; failed: Array<{ name: string; error: string }>; lastChat: string | null }> {
  const { parseTemplate } = await import("./export.ts");
  let ok = 0, last: string | null = null;
  const unreadable: string[] = [], failed: Array<{ name: string; error: string }> = [];
  for (const f of files) {
    let t: BotTemplate;
    try { t = parseTemplate(f.text); } catch { unreadable.push(f.name); continue; }
    try {
      const made = await get().db!.importBot(t);
      ok++; last = made.chat;
      if (brain) await setEngine(made.bot, brain);
    } catch (e) { failed.push({ name: f.name, error: errorText(e) }); }
  }
  if (last) pendingSelect(last);
  return { ok, unreadable, failed, lastChat: last };
}

// ── groups ─────────────────────────────────────────────────────────────────

/** A group; with a leader it's a team from the start (its roles too). Its id from the database (undefined: it failed, the error is in the banner); it opens. */
export async function createGroup(botIds: string[], o: { title?: string | null; leader?: string | null; roles?: Record<string, string>; about?: string } = {}) {
  const name = o.title?.trim() || null;
  // A channel's topic (Novo canal) is kept with or without a leader, as the Mac's createGroupNow.
  const topic = o.about?.replace(/\s+/g, " ").trim().slice(0, 200) || null;
  const id = await performValue(async () => {
    const id = await get().db!.createGroup(botIds, name);
    if (o.leader || topic) await get().db!.setTeam(id, o.leader ?? null, { ...(o.leader ? { roles: cleanRoles(o.roles ?? {}) } : {}), about: topic });
    return id;
  });
  if (id) { set({ lastError: null }); pendingSelect(id); }
  return id;
}
const cleanRoles = (roles: Record<string, string>) => Object.fromEntries(Object.entries(roles).filter(([, v]) => v.trim()));
export async function renameGroup(id: string, title: string) {
  const t = oneLine(title).slice(0, 80);
  const before = get().conversations[id]?.title ?? null;
  set((s) => ({ conversations: { ...s.conversations, [id]: { ...s.conversations[id], title: t || null } } }));
  await perform(() => get().db!.renameGroup(id, t), () => patchConversation(id, { title: before }));
}
/** A group with colleagues holds up to 12 Bots; yours, up to 50. In someone else's group (as an admin) your Bot visits. */
export async function addGroupMember(id: string, botId: string) {
  const c = get().conversations[id];
  if (!c || c.bot_ids.length >= (get().groups[id] ? SHARED_GROUP_MAX_BOTS : GROUP_LIMITS.max) || c.bot_ids.includes(botId)) return;
  set((s) => ({ conversations: { ...s.conversations, [id]: { ...c, bot_ids: [...c.bot_ids, botId] } } }));
  await perform(() => get().db!.addGroupMember(id, botId), () => patchConversation(id, { bot_ids: (get().conversations[id]?.bot_ids ?? []).filter((b) => b !== botId) }));
}
/** In someone else's group you may take your own Bot out even down to one. */
export async function removeGroupMember(id: string, botId: string) {
  const c = get().conversations[id];
  if (!c || (!isGuestOf(get(), id) && c.bot_ids.length <= GROUP_LIMITS.min)) return;
  set((s) => ({ conversations: { ...s.conversations, [id]: { ...c, bot_ids: c.bot_ids.filter((b) => b !== botId) } } }));
  await perform(() => get().db!.removeGroupMember(id, botId), () => patchConversation(id, { bot_ids: c.bot_ids }));
}
/** Deletes a group, a team or a folder (the Bots stay, each with its own chat). Someone else's group: you leave it. */
export async function deleteGroup(id: string) {
  if (isGuestOf(get(), id)) { try { await leaveGroup(id); } catch (e) { set({ lastError: groupError(e) }); } return; }
  // Out of the list at once, not when the live update comes back (with it down, a deleted server stayed put); back in if
  // the server says no (AppModel.deleteGroup).
  const before = get().conversations[id];
  if (get().focusFolder === id) setFocusFolder(null);
  if (get().selectedConversationId === id) select(null);
  if (before) set((s) => ({ conversations: without(s.conversations, id), version: s.version + 1 }));
  await perform(() => get().db!.deleteGroup(id), () => { if (before) set((s) => ({ conversations: { ...s.conversations, [id]: before }, version: s.version + 1 })); });
}

// ── servers (Alex, 12/11): a folder with a letter, emoji or photo, a colour and the project's context ──

/** Opens a server (null: the DMs, what's in no server). */
export const openServer = (id: string | null) => setFocusFolder(id);
/** Novo servidor: a folder with its icon, colour and context, and the Bots it starts with (none is fine); it opens. */
export async function createServer(o: { name: string; icon: string; photo: string | null; hue: number; about: string; botIds: string[] }) {
  const title = o.name.trim() || "Servidor";
  const info: TeamInfo = { about: o.about.trim() || null, folder: true, icon: cleanIcon(o.icon) || null, hue: o.hue, photo: serverPhoto(o.photo) };
  const id = await performValue(async () => {
    const db = get().db!;
    const id = await db.createFolder(title, o.botIds);
    await db.setTeam(id, null, info);
    // A Bot lives in one server: it leaves the others.
    for (const f of folderList(get())) if (f.id !== id) for (const b of o.botIds) if (f.bot_ids.includes(b)) await db.removeFolderMember(f.id, b);
    return id;
  });
  if (id) setFocusFolder(id);
  return id;
}
/** Editar servidor: its name, icon, colour and context; its Bots, channels and the rest of its team JSON stay. */
export async function editServer(f: Conversation, o: { name: string; icon: string; photo: string | null; hue: number; about: string }) {
  const title = o.name.trim();
  if (title && title !== f.title) void renameGroup(f.id, title);
  const before = get().conversations[f.id]?.team ?? null;
  const info: TeamInfo = { ...(before ?? {}), folder: true, icon: cleanIcon(o.icon) || null, hue: o.hue, photo: serverPhoto(o.photo), about: o.about.trim() || null };
  patchConversation(f.id, { team: info });
  return perform(() => get().db!.setTeam(f.id, f.leader_bot_id ?? null, info), () => patchConversation(f.id, { team: before }));
}

// ── teams, folders, group rules (migration 0031) ───────────────────────────

const patchConversation = (id: string, v: Partial<Conversation>) =>
  set((s) => (s.conversations[id] ? { conversations: { ...s.conversations, [id]: { ...s.conversations[id], ...v } }, version: s.version + 1 } : {}));

/** Makes a group a team, changes its leader, roles or purpose, or (leader null) a plain group again. Rules and the folder mark stay. */
export async function setTeam(c: Conversation, leader: string | null, roles: Record<string, string>, about: string) {
  const now = get().conversations[c.id]?.team ?? null;
  let info: TeamInfo | null = leader ? { roles: cleanRoles(roles), about: about.trim() || null } : null;
  if (now?.rules) info = { ...(info ?? {}), rules: now.rules };
  if (now?.folder) info = { ...(info ?? {}), folder: true }; // a folder stays a folder
  const before = get().conversations[c.id];
  patchConversation(c.id, { leader_bot_id: leader, team: info });
  const ok = await perform(() => get().db!.setTeam(c.id, leader, info));
  if (!ok && before) patchConversation(c.id, { leader_bot_id: before.leader_bot_id, team: before.team });
  return ok;
}
/** The group's rules ("cada um fala na sua vez"): every Bot in it reads and follows them. */
export async function setGroupRules(c: Conversation, text: string) {
  const t = text.trim();
  const info: TeamInfo = { ...(get().conversations[c.id]?.team ?? {}), rules: t ? t.slice(0, 2000) : null };
  const empty = !info.rules && !info.roles && !info.about && !info.folder;
  const leader = c.leader_bot_id ?? null;
  patchConversation(c.id, { team: empty ? null : info });
  await perform(() => get().db!.setTeam(c.id, leader, empty ? null : info));
}
export async function addTeamItem(conversationId: string, kind: "note" | "task", title: string, body = "", assignee: string | null = null) {
  const t = title.trim();
  if (!t) return;
  const item: TeamItemRow = { id: crypto.randomUUID(), conversation_id: conversationId, kind, title: t.slice(0, 400), body, status: "todo",
    assignee_bot_id: assignee, author_bot_id: null, position: Date.now() / 1000, created_at: new Date().toISOString() };
  set((s) => ({ teamItems: { ...s.teamItems, [item.id]: item }, version: s.version + 1 }));
  await perform(() => get().db!.saveTeamItem(item, true), () => putBack("teamItems", item.id, undefined));
}
export async function updateTeamItem(item: TeamItemRow) {
  const before = get().teamItems[item.id];
  set((s) => ({ teamItems: { ...s.teamItems, [item.id]: item }, version: s.version + 1 }));
  const ok = await perform(() => get().db!.saveTeamItem(item, false));
  if (!ok) putBack("teamItems", item.id, before);
  return ok;
}
export async function deleteTeamItem(item: TeamItemRow) {
  const before = get().teamItems[item.id] ?? item;
  set((s) => ({ teamItems: without(s.teamItems, item.id), version: s.version + 1 }));
  const ok = await perform(() => get().db!.deleteTeamItem(item.id));
  if (!ok) putBack("teamItems", item.id, before);
  return ok;
}
/** A folder with these Bots (one is enough, migration 39); they leave the top of the list and live inside it. A Bot lives in one folder. */
export async function createFolder(name: string, botIds: string[]) {
  const title = name.trim() || "Pasta";
  return performValue(async () => {
    const db = get().db!;
    const id = await db.createFolder(title, botIds);
    await db.setTeam(id, null, { folder: true });
    for (const f of folderList(get())) if (f.id !== id) for (const b of botIds) if (f.bot_ids.includes(b)) await db.removeFolderMember(f.id, b);
    return id;
  });
}
/** Into the new folder first: if that fails, it stays where it was. */
/** A folder's Bots in the list right away, so a Bot dropped on a folder moves there at once (Alex, 30/10); the server's
 *  copy replaces it when it comes back, and a failure puts the old one back. */
function setFolderBots(change: (f: Conversation) => string[]) {
  const before = folderList(get()).map((f) => [f.id, f.bot_ids] as const);
  set((s) => {
    const conversations = { ...s.conversations };
    for (const f of folderList(s)) conversations[f.id] = { ...f, bot_ids: change(f) };
    return { conversations, version: s.version + 1 };
  });
  return () => set((s) => {
    const conversations = { ...s.conversations };
    for (const [id, bots] of before) if (conversations[id]) conversations[id] = { ...conversations[id], bot_ids: [...bots] };
    return { conversations, version: s.version + 1 };
  });
}
export async function moveToFolder(botId: string, folderId: string) {
  const before = folderList(get());
  const undo = setFolderBots((f) => (f.id === folderId ? (f.bot_ids.includes(botId) ? f.bot_ids : [...f.bot_ids, botId]) : f.bot_ids.filter((b) => b !== botId)));
  await perform(async () => {
    const db = get().db!;
    await db.addGroupMember(folderId, botId);
    for (const f of before) if (f.id !== folderId && f.bot_ids.includes(botId)) await db.removeFolderMember(f.id, botId);
  }, undo);
}
export function removeFromFolder(botId: string, folderId: string) {
  const undo = setFolderBots((f) => (f.id === folderId ? f.bot_ids.filter((b) => b !== botId) : f.bot_ids));
  return perform(() => get().db!.removeFolderMember(folderId, botId), undo);
}
/** A team goes into a folder with all its Bots (the main Bot stays where it is). */
export async function moveTeamToFolder(team: Conversation, folderId: string) {
  const main = primaryBot(get())?.id;
  for (const b of team.bot_ids) if (b !== main) await moveToFolder(b, folderId);
}
export async function removeTeamFromFolder(team: Conversation, folderId: string) {
  const main = primaryBot(get())?.id;
  for (const b of team.bot_ids) if (b !== main) await removeFromFolder(b, folderId);
}
/** "Focar nesta pasta" (null shows every folder again). */
export function setFocusFolder(id: string | null) { setPref("focusFolder", id); set((s) => ({ focusFolder: id, version: s.version + 1 })); }

// ── conversations ──────────────────────────────────────────────────────────

export type PendingAttachment = { path: string; name: string; size?: number };

/**
 * Sends a message: attachments are copied into the workspace and registered first (AppModel.send). In someone
 * else's group they go up to the group's folder in Storage instead, sealed with its key (the owner's botd brings
 * them in). `replyTo` goes as its id (payload.reply_to); `excerpt` is the passage you quoted with "Citar".
 * Replying to a Bot names it; a Bot called by name ("Rui, …") is the one that answers (derive.recipients).
 * Sent with a Bot working, the message joins what it's doing (botd), no interrupting. True when it went; when it
 * didn't, failedSends[conversationId] keeps it for Tentar de novo / Editar.
 */
export async function send(conversationId: string, text: string, attachments: PendingAttachment[] = [], replyTo?: MessageRow | null, excerpt?: string | null): Promise<boolean> {
  const body = text.trim();
  if (!body && !attachments.length) return true;
  const db = get().db!;
  const clientId = crypto.randomUUID().toUpperCase();
  const to = recipients(get(), conversationId, body, replyTo?.id ?? null);
  set((s) => ({ failedSends: without(s.failedSends, conversationId), sendingFiles: { ...s.sendingFiles, [conversationId]: attachments.length } }));
  try {
    const conv = get().conversations[conversationId];
    const guest = isGuestOf(get(), conversationId);
    const atts: AttachmentJSON[] = [];
    for (const a of attachments) {
      const f = await native.files.importIntoWorkspace(a.path);
      let id: string, storage: string | undefined;
      if (guest) {
        const up = await db.upload({ size: f.size_bytes, read: (start, length) => native.files.readRange(f.local_path, start, length) }, f.name, f.mime, conversationId);
        storage = up.path;
        id = await db.addGroupFile(conversationId, f.name, f.mime, f.size_bytes, up.path);
      } else {
        id = await db.registerFile({ bot_id: conv?.kind === "direct" ? conv.bot_ids[0] ?? null : null, conversation_id: conversationId, name: f.name, mime: f.mime, size_bytes: f.size_bytes, local_path: f.local_path });
      }
      atts.push({ file_id: id, name: f.name, path: f.path, mime: f.mime, ...(storage ? { storage_path: storage } : {}), ...(f.name.startsWith("Ensino ") && f.mime.startsWith("video/") ? { teach: "1" as const } : {}) });
    }
    const payload: JSONObject = {};
    if (atts.length) payload.attachments = atts as never;
    if (replyTo) {
      payload.reply_to = replyTo.id;
      if (excerpt?.trim()) payload.reply_excerpt = excerpt.slice(0, 2000);
    }
    await db.send(conversationId, body, clientId, payload, to);
    set({ lastError: null });
    return true;
  } catch (e) {
    set((s) => ({ failedSends: { ...s.failedSends, [conversationId]: { text, attachments, replyTo: replyTo ?? null, excerpt: excerpt ?? null, why: plainError(e) } } }));
    return false;
  } finally {
    set((s) => ({ sendingFiles: without(s.sendingFiles, conversationId) }));
  }
}
/** "Tentar de novo" on what didn't go. */
export function retrySend(conversationId: string) {
  const f = get().failedSends[conversationId];
  if (!f) return;
  set((s) => ({ failedSends: without(s.failedSends, conversationId) }));
  if (f.voice) { void sendVoice(conversationId, f.voice, f.replyTo); return; }
  void send(conversationId, f.text, f.attachments, f.replyTo, f.excerpt);
}
/**
 * A voice message (AppModel.sendVoice): its words written down on this PC first (the text the Bot reads; a note
 * saying they couldn't be when nothing came out), the audio up to Storage so the other devices play it too, then
 * the message with payload.voice for the player. False when it didn't go (it waits over the field).
 */
export async function sendVoice(conversationId: string, rec: VoiceRecording, replyTo?: MessageRow | null): Promise<boolean> {
  set((s) => ({ failedSends: without(s.failedSends, conversationId), sendingFiles: { ...s.sendingFiles, [conversationId]: 1 }, sendingVoice: { ...s.sendingVoice, [conversationId]: true } }));
  let heard: string | null = null;
  try {
    heard = await (await import("./voiceRecorder.ts")).voiceWords(rec).catch(() => null);
    set((s) => ({ sendingVoice: { ...s.sendingVoice, [conversationId]: false } }));
    const body = heard ?? UNHEARD_VOICE;
    const db = get().db!;
    // Said out loud like typed: a Bot named in it, or the one you reply to, answers.
    const to = recipients(get(), conversationId, body, replyTo?.id ?? null);
    const conv = get().conversations[conversationId];
    const f = await native.files.importIntoWorkspace(rec.path);
    const bytes = await native.files.read(f.local_path);
    if (!bytes) throw new Said("Não deu para ler o áudio gravado.");
    const up = await db.upload(new Uint8Array(bytes as Uint8Array), f.name, f.mime, conversationId);
    const id = isGuestOf(get(), conversationId)
      ? await db.addGroupFile(conversationId, f.name, f.mime, f.size_bytes, up.path)
      : await db.registerFile({ bot_id: conv?.kind === "direct" ? conv.bot_ids[0] ?? null : null, conversation_id: conversationId, name: f.name, mime: f.mime, size_bytes: f.size_bytes, local_path: f.local_path, storage_path: up.path });
    const att: AttachmentJSON = { file_id: id, name: f.name, path: f.path, mime: f.mime, storage_path: up.path };
    await db.send(conversationId, body, crypto.randomUUID().toUpperCase(), voicePayload(att, rec, heard, replyTo?.id), to);
    set({ lastError: null });
    return true;
  } catch (e) {
    set((s) => ({ failedSends: { ...s.failedSends, [conversationId]: { text: heard ?? "", attachments: [{ path: rec.path, name: rec.name, size: rec.size }], replyTo: replyTo ?? null, excerpt: null, why: plainError(e), voice: rec } } }));
    return false;
  } finally {
    set((s) => ({ sendingFiles: without(s.sendingFiles, conversationId), sendingVoice: without(s.sendingVoice, conversationId) }));
  }
}
export const dismissFailedSend = (conversationId: string) => set((s) => ({ failedSends: without(s.failedSends, conversationId) }));
/** A failure in words for the error states: never a raw "Auth session missing." or a network error (AppModel.plainError). */
export function plainError(e: unknown): string {
  const raw = errorText(e), t = raw.toLowerCase();
  if (t.includes("session") || t.includes("jwt") || t.includes("401")) return "Sua sessão acabou. Saia e entre de novo no app.";
  if (t.includes("offline") || t.includes("network") || t.includes("internet") || t.includes("timed out") || t.includes("failed to fetch") || t.includes("conex")) return "Sem conexão agora. Veja a internet e tente de novo.";
  if (t.includes(HOST.toLowerCase()) || t.includes("agente") || e instanceof Said) return raw;
  return raw.length > 90 ? "O servidor não respondeu direito agora." : raw;
}
/**
 * A tap on a card (its buttons, Continuar, Fazer PDF): the Bot of that card gets it as your answer, and the
 * chat doesn't show it as a message of yours (payload.card_answer).
 */
export async function sendAnswer(conversationId: string, text: string, card: string, replyTo: string | null = null) {
  const to = recipients(get(), conversationId, text, card);
  return perform(() => get().db!.sendAnswer(conversationId, text, crypto.randomUUID().toUpperCase(), card, replyTo, to));
}

// ── messages for later ("Mandar quando terminar") ──────────────────────────

/** Queues a message for when every Bot here is done (Ctrl+Enter); it goes at once if none is working. */
export function sendLater(text: string, conversationId: string) {
  const t = text.trim();
  if (!t) return;
  set((s) => ({ outbox: { ...s.outbox, [conversationId]: [...(s.outbox[conversationId] ?? []), { id: crypto.randomUUID(), text: t, tries: 0 }] } }));
  flushOutbox();
}
export function cancelLater(conversationId: string, id: string) {
  set((s) => ({ outbox: { ...s.outbox, [conversationId]: (s.outbox[conversationId] ?? []).filter((x) => x.id !== id) } }));
}
/** Conversations with a message for later on its way: the next waits for it (order kept). */
const sendingLater = new Set<string>();
/** A conversation whose Bots are all done: its next message for later goes now. One that can't go goes back to the front (three times at most). */
function flushOutbox() {
  const s = get();
  for (const [conv, list] of Object.entries(s.outbox)) {
    // Like the Mac's stoppableRuns: a Bot working or queued here (waiting on you doesn't hold it).
    if (!list.length || sendingLater.has(conv) || Object.values(s.runs).some((r) => r.conversation_id === conv && !r.intro && (r.status === "running" || r.status === "queued"))) continue;
    // A conversation that's gone (a group deleted): its messages for later go with it.
    if (!s.conversations[conv]) { set((st) => ({ outbox: without(st.outbox, conv) })); continue; }
    const next = list[0];
    set((st) => ({ outbox: { ...st.outbox, [conv]: (st.outbox[conv] ?? []).slice(1) } }));
    sendingLater.add(conv);
    void send(conv, next.text).then((sent) => {
      sendingLater.delete(conv);
      if (sent) flushOutbox();
      else if (next.tries + 1 < 3) set((st) => ({ outbox: { ...st.outbox, [conv]: [{ ...next, tries: next.tries + 1 }, ...(st.outbox[conv] ?? [])] } }));
    });
  }
}
/** "Citar": the conversation puts this message (or a passage of it) in the composer as a quote. */
export const requestQuote = (message: MessageRow, excerpt = message.body) => set({ quoteRequest: { message, excerpt, at: Date.now() } });
export const clearQuoteRequest = () => set({ quoteRequest: null });
export const sendInThread = (conversationId: string, text: string, parentId: string) => perform(() => get().db!.sendInThread(conversationId, text, parentId));

/** What a reply carries about the message it answers (shown as the quote on your bubble). */
export function replyQuote(m: MessageRow): JSONObject {
  const s = get();
  const author = m.author_kind === "user" ? "Você" : s.bots[m.author_bot_id ?? ""]?.name ?? "Bot";
  return { id: m.id, author, text: m.body.slice(0, 280) };
}
/** A tap on a reply's quote: the conversation scrolls to the message it answers and flashes it. */
export function jumpToQuoted(m: MessageRow) {
  const id = m.payload?.reply_to;
  if (typeof id === "string" && get().messages[id]) set({ jumpRequest: { messageId: id, at: Date.now() } });
}

/** Not saved: back to what is saved, so the same text is tried again next time. */
export async function saveDraft(id: string, text: string) {
  const c = get().conversations[id];
  if (!c || c.draft === text) return;
  set((s) => ({ conversations: { ...s.conversations, [id]: { ...c, draft: text } } }));
  await perform(() => get().db!.saveDraft(id, text), () => { if (get().conversations[id]?.draft === text) patchConversation(id, { draft: c.draft }); });
}
export async function markRead(id: string) {
  const now = new Date().toISOString();
  set((s) => (s.conversations[id] ? { conversations: { ...s.conversations, [id]: { ...s.conversations[id], last_read_at: now } } } : {}));
  await get().db?.markRead(id).catch(() => {});
}
export async function markUnread(id: string) {
  const lastBot = Object.values(get().messages).filter((m) => m.conversation_id === id && m.author_kind === "bot").sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
  if (!lastBot) return;
  const was = get().conversations[id]?.last_read_at ?? null;
  const before = new Date(Date.parse(lastBot.created_at) - 1000).toISOString();
  set((s) => ({ conversations: { ...s.conversations, [id]: { ...s.conversations[id], last_read_at: before } } }));
  if (get().selectedConversationId === id) select(null);
  await perform(() => get().db!.markUnread(id, lastBot.created_at), () => patchConversation(id, { last_read_at: was }));
}
export async function togglePin(id: string) {
  const s = get();
  const c = s.conversations[id];
  if (!c) return;
  if (c.kind === "group") {
    set({ conversations: { ...s.conversations, [id]: { ...c, pinned: !c.pinned } } });
    await perform(() => get().db!.setPinned(id, !c.pinned));
  } else {
    const bot = s.bots[c.bot_ids[0]];
    const pinned = !(c.pinned || bot?.pinned);
    set({ conversations: { ...s.conversations, [id]: { ...c, pinned } } });
    await perform(async () => { await get().db!.setPinned(id, pinned); if (bot?.pinned && !pinned) await get().db!.setBotPinned(bot.id, false); });
  }
}

// ── runs ───────────────────────────────────────────────────────────────────

export const ACTIVE = new Set(["queued", "running", "waiting_user"]);
export const stop = (runId: string) => perform(() => get().db!.cancelRun(runId));
export async function setBotsPaused(v: boolean) { set({ botsPaused: v }); await perform(() => get().db!.setBotsPaused(v)); }

// ── cards ──────────────────────────────────────────────────────────────────

export async function answer(q: QuestionRow, text: string) {
  set((s) => ({ questions: { ...s.questions, [q.id]: { ...q, answer: text, status: "answered" } } }));
  const conv = get().messages[q.message_id]?.conversation_id ?? null;
  try { await get().db!.answer(q.id, text, conv); }
  catch (e) {
    // Answered elsewhere (the Mac, another tap) or closed by the Bot: the card stays closed here too and says so in
    // Portuguese, not the database's "question not found or already closed" (AppModel.answer, Alex 14/11).
    if (closedQuestion(e)) {
      set((s) => {
        const now = s.questions[q.id];
        const mine = now?.status === "answered" && now.answer === text;
        return { questions: mine ? { ...s.questions, [q.id]: { ...now, answer: q.answer, status: "dismissed" } } : s.questions, lastError: CLOSED_QUESTION };
      });
    } else {
      set((s) => ({ questions: { ...s.questions, [q.id]: q }, lastError: friendlyError(e) }));
    }
  }
}
export async function dismiss(q: QuestionRow) {
  set((s) => ({ questions: { ...s.questions, [q.id]: { ...q, status: "dismissed" } } }));
  await perform(() => get().db!.dismiss(q.id));
}
/** Refused: its "Por quê? (opcional)" shows for a few seconds (reasonFor). In someone else's group, group_decide. */
export async function decide(a: ApprovalRow, approve: boolean) {
  set((s) => ({ approvals: { ...s.approvals, [a.id]: { ...a, status: approve ? "approved" : "rejected" } }, reasonFor: approve ? s.reasonFor : a.message_id }));
  const conv = get().messages[a.message_id]?.conversation_id ?? null;
  await perform(() => get().db!.decide(a.id, approve, conv), () => set((s) => ({ approvals: { ...s.approvals, [a.id]: a } })));
}
export type DraftStatus = "send_requested" | "sent" | "copied" | "discarded";
export async function decideDraft(m: MessageRow, status: DraftStatus, body = m.body) {
  const before = get().messages[m.id] ?? m;
  const payload = { ...m.payload, draft_status: status };
  set((s) => ({ messages: { ...s.messages, [m.id]: { ...m, body, payload } } }));
  const ok = await perform(() => get().db!.updateDraft(m.id, body, payload));
  if (!ok) putBack("messages", m.id, before); // the card goes back to Enviar / Copiar, not "Enviando…" forever
  return ok;
}
/**
 * A draft card's Enviar: one botd can send itself (payload.send_via: Gmail, Relay, Slack…) is asked
 * to (send_requested); an e-mail otherwise opens in your mail app with everything filled in.
 */
export async function sendDraft(m: MessageRow, body: string) {
  if (m.payload?.send_via != null) return decideDraft(m, "send_requested", body);
  const to = String(m.payload?.to ?? ""), subject = String(m.payload?.subject ?? "");
  await native.files.openExternal(`mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`);
  await decideDraft(m, "sent", body);
}
/** Copiar: the text goes to the clipboard; a draft for a Discord or Slack channel also opens it there, ready to paste. */
export async function copyDraft(m: MessageRow, body: string) {
  await native.files.clipboardWrite(body);
  const link = m.payload?.open;
  if (typeof link === "string" && link.startsWith("https://")) await native.files.openExternal(link);
  await decideDraft(m, "copied", body);
}
export async function toggleReaction(m: MessageRow, emoji: string) { await perform(() => get().db!.toggleReaction(m.id, emoji)); }

/** The user's home folder, for "Liberar a pasta" (never offered for it). Filled at boot. */
let homeDir = "";
/** What "Sempre permitir" would cover for this approval card (null: nothing safe to offer). */
export const alwaysRuleFor = (a: ApprovalRow, s = get()) => alwaysRule(a, s.bots[a.bot_id]?.name, homeDir);
/** "Sempre permitir": adds the rule (for this Bot, or the folder for every Bot) and allows this one. */
export async function alwaysAllow(a: ApprovalRow) {
  const r = alwaysRuleFor(a);
  if (!r) return;
  // "Sempre neste grupo": that tool for that Bot in that group (botd shared-groups.ts reads permissions.bots).
  const conv = get().messages[a.message_id]?.conversation_id;
  const g = conv ? get().groups[conv] : undefined;
  if (r.rule.startsWith("group:")) {
    if (!conv || !g) return;
    const use = a.payload?.group_use ?? a.payload?.groupUse, connector = a.payload?.group_connector ?? a.payload?.groupConnector;
    const freed = freeFor(g.permissions, typeof use === "string" ? use : "", typeof connector === "string" ? connector : null, a.bot_id);
    try { await get().db!.setGroupPermissions(conv, freed); await reloadGroups(); } catch (e) { set({ lastError: groupError(e) }); }
    await decide(a, true);
    return;
  }
  const rules = { ...get().reviewRules };
  if (r.rule.startsWith("folder:")) {
    const folder = r.rule.slice(7);
    if (!(rules.folders ?? []).includes(folder)) rules.folders = [...(rules.folders ?? []), folder];
  } else {
    const mine = rules.per_bot?.[a.bot_id] ?? [];
    rules.per_bot = { ...(rules.per_bot ?? {}), [a.bot_id]: mine.includes(r.rule) ? mine : [...mine, r.rule] };
  }
  await Promise.all([setReviewRules(rules), decide(a, true)]);
}
/** A sign-in card answered (null dismisses it): the values go straight to the page on the Bot's screen, never into the chat. */
export const answerLogin = (m: MessageRow, values: Record<string, string> | null) => get().db!.sendLogin(m.id, values);
/** A message sent for you, still in its 10 s (derive.sentUndo): Desfazer. */
export const undoSend = (m: MessageRow) => get().db!.sendLogin(m.id, { undo: "1" }).catch(() => {});
/** A key card answered (null: Agora não). null back when it reached botd, else what went wrong. */
export async function answerKey(m: MessageRow, value: string | null): Promise<string | null> {
  try { await get().db!.sendKey(m.id, value); return null; } catch (e) { return errorText(e); }
}
/** Aceitar or Agora não on a Bot's rule card: the change goes to your rules (as in Ajustes › Aprovações), then the card folds. */
export async function answerRuleProposal(m: MessageRow, accept: boolean): Promise<string | null> {
  const p = ruleProposal(m);
  const r = m.payload?.rule_proposal as JSONObject | undefined;
  if (!p || !r || p.status !== "pending") return null;
  if (accept) {
    if (get().rulesUnread) return "Suas regras ainda não foram lidas; tente de novo em instantes.";
    const same = (a: string, b: string | null) => !!b && a.toLowerCase() === b.toLowerCase();
    const change = (list: string[]) => {
      const l = list.filter((x) => !same(x, p.replaces));
      if (p.remove) return l.filter((x) => !same(x, p.rule));
      return l.some((x) => same(x, p.rule)) ? l : [...l, p.rule];
    };
    const rules = get().reviewRules;
    const next = p.kind === "policy"
      ? { ...rules, policy: change((rules.policy ?? "").split("\n").map((l) => l.trim()).filter(Boolean)).join("\n") }
      : { ...rules, [p.kind]: change(rules[p.kind]) };
    if (!(await setReviewRules(next))) return get().lastError ?? "Não deu para salvar a regra.";
  }
  return (await savePayload(m, { ...m.payload, rule_proposal: { ...r, status: accept ? "accepted" : "declined" } })) === false ? "Não deu para responder o cartão." : null;
}
/** A card's payload changed here and saved (pinning, a reply card's decisions, a Gmail plan's status). */
async function savePayload(m: MessageRow, payload: JSONObject, body: string | null = null) {
  const before = get().messages[m.id] ?? m;
  set((s) => ({ messages: { ...s.messages, [m.id]: { ...before, payload, ...(body != null ? { body } : {}) } }, version: s.version + 1 }));
  return perform(() => get().db!.updateMessage(m.id, body, payload, m.conversation_id), () => putBack("messages", m.id, before));
}
/** "Novo tópico": its title, sent to no one ([]), so no Bot answers it (Topics.swift; botd topics.ts). */
export async function openTopic(conversationId: string, title: string) {
  const t = title.trim().slice(0, 80);
  if (!t) return false;
  return perform(() => get().db!.send(conversationId, t, crypto.randomUUID().toUpperCase(), { topic: { title: t, state: "open" } }, []));
}
/** Changes a topic (closed or open, what's freed in it, "Decidir por mim"), on its message. */
function updateTopic(id: string, change: (t: JSONObject) => JSONObject) {
  const root = get().messages[id];
  const t = root?.payload?.topic as JSONObject | undefined;
  if (!root || !t) return Promise.resolve(false);
  return savePayload(root, { ...root.payload, topic: change({ ...t }) });
}
export const setTopicDecides = (id: string, on: boolean) => updateTopic(id, (t) => ({ ...t, decide: on }));
export const setTopicOpen = (id: string, open: boolean) => updateTopic(id, (t) => ({ ...t, state: open ? "open" : "closed" }));
export const removeTopicRule = (id: string, rule: string) =>
  updateTopic(id, (t) => ({ ...t, allow: (Array.isArray(t.allow) ? t.allow : []).filter((r) => r !== rule) }));
/** "Sempre neste tópico": this kind of command freed for every Bot in the topic, and this card allowed. */
export async function allowInTopic(a: ApprovalRow) {
  const offer = topicOffer(get(), a);
  if (!offer) return;
  await updateTopic(offer.topicId, (t) => {
    const now = (Array.isArray(t.allow) ? t.allow : []).filter((r): r is string => typeof r === "string");
    return { ...t, allow: now.includes(offer.rule) ? now : [...now, offer.rule].slice(-50) };
  });
  await decide(a, true);
}
/** Fixar / Desafixar a message in its chat (payload.pinned_at). */
export function togglePinMessage(m: MessageRow) {
  const p = { ...(get().messages[m.id] ?? m).payload };
  if (p.pinned_at != null) delete p.pinned_at; else p.pinned_at = new Date().toISOString();
  return savePayload(m, p);
}
/** "Editar" on your last message (derive.canEdit): the new text, marked edited_at. */
export function editMessage(m: MessageRow, text: string) {
  const body = text.trim();
  if (!body || body === m.body) return Promise.resolve(false);
  return savePayload(m, { ...(get().messages[m.id] ?? m).payload, edited_at: new Date().toISOString() }, body);
}
/** "Continuar" on a Bot that stopped before finishing (derive.canContinue). */
export const continueWork = (m: MessageRow) => sendAnswer(m.conversation_id, "Continue de onde parou.", m.id, m.id);
/** "Fazer PDF" on a long answer (derive.canMakePDF). */
export const askPDF = (m: MessageRow) => sendAnswer(m.conversation_id, "Transforme esta resposta num PDF bonito (make_pdf), com tudo o que ela tem.", m.id, m.id);
/** A Gmail plan card's Aprovar / Cancelar ("approved", "cancelled"…): the plan's status, saved on the card. */
export function askGmailPlan(m: MessageRow, status: string) {
  const current = get().messages[m.id] ?? m;
  const plan = current.payload?.gmail_plan;
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return Promise.resolve(false);
  const next: JSONObject = { ...(plan as JSONObject), status };
  delete next.error;
  return savePayload(m, { ...current.payload, gmail_plan: next });
}
/** A reply card: these items decided (only the ones still open), saved on the card, and `say` sent as your answer. */
export async function answerReplies(m: MessageRow, numbers: number[], decision: ReplyDecision, say: string) {
  const current = get().messages[m.id] ?? m;
  const r = current.payload?.replies;
  if (!r || typeof r !== "object" || Array.isArray(r) || !replyItems(current)) return false;
  const decisions = { ...(((r as JSONObject).decisions as JSONObject | undefined) ?? {}) };
  for (const n of numbers) if (decisions[String(n)] == null) decisions[String(n)] = decision;
  void sendAnswer(m.conversation_id, say, m.id);
  return savePayload(m, { ...current.payload, replies: { ...(r as JSONObject), decisions } });
}
/** "Agendar mensagem" in a Bot's chat: a one-off routine at that moment (at least a minute from now). */
export async function scheduleMessage(conversationId: string, text: string, at: Date) {
  const bot = get().conversations[conversationId]?.bot_ids[0];
  const body = text.trim();
  if (!bot || !body) return false;
  if (at.getTime() <= Date.now() + 60_000) { set({ lastError: "Escolha um horário daqui a pelo menos um minuto." }); return false; }
  return perform(() => get().db!.createRoutine(bot, { name: "Mensagem agendada", instructions: `Mensagem que o usuário agendou para agora; trate como se ele tivesse acabado de mandar:\n\n${body}`,
    cron: "", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, at }));
}

// ── memories, skills, connectors, routines ─────────────────────────────────

export const addMemory = (botId: string, kind: string, text: string) => perform(() => get().db!.addMemory(botId, kind, oneLine(text).slice(0, 500)));
export async function deleteMemory(id: string) {
  const before = get().memories[id];
  set((s) => ({ memories: without(s.memories, id) }));
  const ok = await perform(() => get().db!.deleteMemory(id));
  if (!ok) putBack("memories", id, before);
  return ok;
}
/** "O que os Bots sabem de você" › Editar: the new text is added first (same Bot, same kind), then the old one goes; a failure loses nothing. */
export async function editMemory(m: MemoryRow, text: string) {
  if (!oneLine(text)) return false;
  if (!(await addMemory(m.bot_id, m.kind, text))) return false;
  return deleteMemory(m.id);
}
/** "Ensinar para todos os Bots": it goes to your main Bot's memory, which every Bot reads. */
export async function teachAllBots(text: string) {
  const main = primaryBot(get());
  if (!main || !oneLine(text)) return;
  await addMemory(main.id, "preference", text);
}
export async function deleteSkill(s0: SkillRow) {
  const before = get().skills[s0.id] ?? s0;
  set((s) => ({ skills: without(s.skills, s0.id) }));
  const ok = await perform(() => get().db!.deleteSkill(s0.id));
  if (!ok) putBack("skills", s0.id, before);
  return ok;
}
/** Into the skill library (null: every Bot uses it; Bots can't change it), or back to one Bot. */
export async function setSkillOwner(sk: SkillRow, botId: string | null) {
  const before = get().skills[sk.id] ?? sk;
  set((s) => ({ skills: { ...s.skills, [sk.id]: { ...sk, bot_id: botId } } }));
  await perform(() => get().db!.setSkillOwner(sk.id, botId), () => putBack("skills", sk.id, before));
}

// ── several at once (the pile's delete, after its 8 s: bulk.ts); each returns the ids that failed (they stay) ──

async function deleteMany(ids: string[], del: (id: string) => Promise<unknown>, key: "memories" | "skills" | "routines" | "teamItems" | "connectors"): Promise<string[]> {
  const results = await Promise.all(ids.map(async (id) => { try { await del(id); return null; } catch { return id; } }));
  const failed = results.filter((x): x is string => !!x);
  set((s) => { const t = { ...(s[key] as Table<unknown>) }; for (const id of ids) if (!failed.includes(id)) delete t[id]; return { [key]: t, version: s.version + 1 } as never; });
  return failed;
}
export const deleteMemories = (ids: string[]) => deleteMany(ids, (id) => get().db!.deleteMemory(id), "memories");
export const deleteSkills = (ids: string[]) => deleteMany(ids, (id) => get().db!.deleteSkill(id), "skills");
export const deleteRoutines = (ids: string[]) => deleteMany(ids, (id) => get().db!.deleteRoutine(id), "routines");
export const deleteTeamItems = (ids: string[]) => deleteMany(ids, (id) => get().db!.deleteTeamItem(id), "teamItems");
/** Each connection, then its token. */
export async function removeConnectors(ids: string[]): Promise<string[]> {
  const failed: string[] = [];
  for (const id of ids) {
    try { await get().db!.deleteConnector(id); await native.files.saveSecret(id, null); set((s) => ({ connectors: without(s.connectors, id), version: s.version + 1 })); }
    catch { failed.push(id); }
  }
  return failed;
}

export async function addConnector(d: { name: string; provider: string; catalogId: string | null; config: ConnectorConfig; approval: string; kind: string; skills: BundledSkill[] }, secret?: string | null) {
  const id = await performValue(() => get().db!.addConnector(d));
  if (id && secret) await native.files.saveSecret(id, secret);
  // Tested as soon as it's saved, so a refused token shows now, not when a Bot can't find its tools.
  if (id && d.kind === "mcp") void checkApp(id, 2000);
  if (id && d.catalogId) setPref("bundledSkillsInstalled", [...new Set([...pref("bundledSkillsInstalled"), id])]);
  return id;
}
/** Starts the app's server on the computer and lists its tools, as a Bot's turn would (like OpenBot's, Pessoa3 30/10). */
export async function checkApp(id: string, waitMs = 0) {
  const put = (c: AppCheck) => set((s) => ({ appChecks: { ...s.appChecks, [id]: c } }));
  put({ kind: "checking" });
  // Right after adding: botd sees the new app a moment later.
  if (waitMs) await new Promise((r) => setTimeout(r, waitMs));
  try { put(await get().db!.checkApp(id)); } catch (e) { put({ kind: "failed", why: errorText(e) }); }
}
const putConnector = (c: ConnectorRow | undefined) => { if (c) set((s) => ({ connectors: { ...s.connectors, [c.id]: c } })); };
export async function setConnectorEnabled(c: ConnectorRow, on: boolean) {
  const status = on ? "connected" : "disabled", before = get().connectors[c.id];
  set((s) => ({ connectors: { ...s.connectors, [c.id]: { ...c, status } } }));
  await perform(() => get().db!.updateConnector(c.id, { status }), () => putConnector(before));
}
export async function setConnectorApproval(c: ConnectorRow, approval: "ask" | "auto" | "free") {
  const before = get().connectors[c.id];
  set((s) => ({ connectors: { ...s.connectors, [c.id]: { ...c, approval } } }));
  await perform(() => get().db!.updateConnector(c.id, { approval }), () => putConnector(before));
}
export async function updateConnectorConfig(c: ConnectorRow, config: ConnectorConfig) {
  const before = get().connectors[c.id];
  set((s) => ({ connectors: { ...s.connectors, [c.id]: { ...c, config } } }));
  await perform(() => get().db!.updateConnector(c.id, { config }), () => putConnector(before));
}
/** Whether a Bot uses an app: every app, unless you turned it off for that Bot (config.off_for). */
export const offFor = (c: ConnectorRow): string[] => (Array.isArray(c.config?.off_for) ? (c.config.off_for as unknown[]).filter((x): x is string => typeof x === "string") : []);
export const botUses = (c: ConnectorRow, botId: string) => !offFor(c).includes(botId);
export async function setBotUses(c: ConnectorRow, botId: string, use: boolean) {
  const ids = offFor(c).filter((x) => x !== botId);
  if (!use) ids.push(botId);
  const config = { ...(get().connectors[c.id]?.config ?? c.config) };
  if (ids.length) config.off_for = ids; else delete config.off_for;
  await updateConnectorConfig(c, config);
}
/** The token goes once the connection is gone (a failed delete used to leave the connection back without it). */
export async function removeConnector(c: ConnectorRow) {
  set((s) => ({ connectors: without(s.connectors, c.id) }));
  await perform(async () => { await get().db!.deleteConnector(c.id); await native.files.saveSecret(c.id, null); }, () => putConnector(c));
}
export async function setRoutineEnabled(r: RoutineRow, enabled: boolean) {
  const before = get().routines[r.id] ?? r;
  set((s) => ({ routines: { ...s.routines, [r.id]: { ...r, enabled, ...(enabled ? { next_run_at: null } : {}) } } }));
  await perform(() => get().db!.setRoutineEnabled(r.id, enabled), () => putBack("routines", r.id, before));
}
export const deleteRoutine = (r: RoutineRow) => { set((s) => ({ routines: without(s.routines, r.id) })); return perform(() => get().db!.deleteRoutine(r.id), () => putBack("routines", r.id, r)); };
export const testRoutine = (r: RoutineRow) => perform(() => get().db!.testRoutine(r.id));
/** "Permitir sempre nesta rotina": it acts on its own in what's part of it (botd checks); anything else still asks. */
export async function setRoutineTrusted(r: RoutineRow, on: boolean) {
  const before = get().routines[r.id] ?? r;
  const trigger_config = { ...(before.trigger_config ?? {}), trusted: on };
  set((s) => ({ routines: { ...s.routines, [r.id]: { ...r, trigger_config } } }));
  await perform(() => get().db!.setRoutineConfig(r.id, trigger_config as JSONObject), () => putBack("routines", r.id, before));
}
/** What an approval card offers for its routine (null: not a routine's run, or already trusted). */
export function routineOffer(m: MessageRow, s = get()): { routine: RoutineRow; label: string; explains: string } | null {
  const id = m.payload?.routine_id;
  const r = typeof id === "string" ? s.routines[id] : undefined;
  if (!r || isTrusted(r)) return null;
  return { routine: r, label: "Permitir sempre nesta rotina", explains: `Vale só para a rotina “${r.name}”: o que faz parte dela segue sozinho, e qualquer coisa fora dela volta a perguntar. Dá para desfazer na rotina.` };
}
/**
 * Adds the routines in a JSON file's text to a Bot (botd schedules them); says how many came in.
 * The whole file is checked before any is made. Throws the sentence to show, with how many were
 * made when one fails in the middle (so importing again doesn't make them twice by surprise).
 */
export async function importRoutines(text: string, botId: string): Promise<number> {
  const items = parseRoutines(text);
  // The same file brought in again doesn't make each routine twice (a one-off always goes).
  const have = new Set(Object.values(get().routines).filter((r) => r.bot_id === botId).map((r) => `${r.name}|${r.cron}`));
  const fresh = items.filter((i) => i.at || !have.has(`${i.name}|${i.cron}`));
  let made = 0;
  for (const item of fresh) {
    try { await get().db!.createRoutine(botId, item); made++; }
    catch (e) {
      // Said with what already came in, so trying again is safe (the ones made are skipped).
      throw new Error(`${made} de ${fresh.length} rotinas entraram; “${item.name}” não: ${errorText(e)}. Importe o arquivo de novo para trazer as que faltam.`);
    }
  }
  return made;
}
export async function setSlackSecret(r: RoutineRow, secret: string) {
  const before = get().routines[r.id];
  const trigger_config = { ...(r.trigger_config ?? {}), secret_set: true };
  set((s) => ({ routines: { ...s.routines, [r.id]: { ...r, trigger_config } } }));
  const ok = await perform(() => get().db!.setRoutineHookSecret(r.id, secret, trigger_config as JSONObject));
  if (!ok) putBack("routines", r.id, before);
  return ok;
}

// ── settings ───────────────────────────────────────────────────────────────

export async function setLocalExecution(m: LocalExecution) {
  const before = get().localExecution;
  set({ localExecution: m });
  await perform(() => get().db!.setLocalExecution(m), () => { if (get().localExecution === m) set({ localExecution: before }); });
}
/** "Permitir tudo" asked from anywhere (a list, a menu, the search): one question first (confirmAllowAll), then setLocalExecution. */
export function requestLocalExecution(m: LocalExecution) {
  if (m === "allow_all" && get().localExecution !== "allow_all") set({ confirmAllowAll: true }); else void setLocalExecution(m);
}
export async function setReviewRules(r: ReviewRules) {
  // Not read yet: saving now would write over the saved rules with only what this screen has.
  if (get().rulesUnread) { set({ lastError: "Suas regras ainda não foram lidas; tente de novo em instantes." }); void loadLocalExecution(); return false; }
  const clean = (xs: string[]) => [...new Set(xs.map((x) => x.trim().replace(/\s{2,}/g, " ").slice(0, 120)).filter(Boolean))];
  // "Sempre permitir" per Bot, "Pastas liberadas", muted Bots and Aprovações go along as they are.
  const rules: ReviewRules = { allow: clean(r.allow), ask: clean(r.ask), policy: (r.policy ?? "").trim().slice(0, 2000) || null, per_bot: r.per_bot ?? null, folders: r.folders ?? null,
    muted_bots: r.muted_bots?.length ? r.muted_bots : null, direct_orders: r.direct_orders ?? null, ask_own: r.ask_own ?? null, proactive: r.proactive ?? null };
  const before = get().reviewRules;
  set({ reviewRules: rules });
  return perform(() => get().db!.setReviewRules(rules), () => { if (get().reviewRules === rules) set({ reviewRules: before }); });
}
/** A Bot's notices on or off (its profile), for every device: kept with the account's rules (botd's push and Bark skip it too). */
export function setNotifies(botId: string, on: boolean) {
  const r = get().reviewRules;
  const muted = new Set(r.muted_bots ?? []);
  if (on) muted.delete(botId); else muted.add(botId);
  return setReviewRules({ ...r, muted_bots: [...muted].sort() });
}
/** Ajustes › Aprovações: both on unless you turned them off (null = on). */
export const directOrders = (s = get()) => s.reviewRules.direct_orders ?? true;
export const askOwn = (s = get()) => s.reviewRules.ask_own ?? true;
export const setDirectOrders = (on: boolean) => setReviewRules({ ...get().reviewRules, direct_orders: on ? null : false });
export const setAskOwn = (on: boolean) => setReviewRules({ ...get().reviewRules, ask_own: on ? null : false });
/** Ofertas do dia: off unless you turned them on (they use the AI every day; botd proactive.ts). */
export const proactive = (s = get()) => s.reviewRules.proactive === true;
export const setProactive = (on: boolean) => setReviewRules({ ...get().reviewRules, proactive: on ? true : null });
export const PROACTIVE_DETAIL = "Às 9h, o Bot principal olha e-mail, agenda e conversas e oferece até 3 coisas que pode fazer. Usa IA todo dia.";
/** What asks for ok whatever the switches say (botd keeps the same lines). */
export const ALWAYS_ASK = ["Dinheiro, senha ou código numa mensagem", "Pagamentos e compras", "Apagar arquivos, mensagens ou posts"];
export const DIRECT_ORDERS_DETAIL = "Mensagem, e-mail e post para quem você disse, com Desfazer por 10 s.";
export const ASK_OWN_DETAIL = "Rotinas, respostas que ninguém pediu, qualquer coisa fora do que você disse.";
/** Bots na nuvem: with this computer off, a copy in the cloud answers (user_settings.cloud_standby). */
export async function setCloudStandby(on: boolean) {
  const before = get().cloudStandby;
  set({ cloudStandby: on });
  return perform(() => get().db!.setCloudStandby(on), () => set({ cloudStandby: before }));
}
/** "Informar minha cidade": the agent sends this computer's approximate city once a day to the admin's live map. */
export async function setShareCity(on: boolean) {
  const before = get().shareCity;
  set({ shareCity: on });
  return perform(() => get().db!.setShareCity(on), () => set({ shareCity: before }));
}
/** Modo direto: the Bots don't tell each step; only the result and errors. */
export async function setDirectMode(on: boolean) {
  const before = get().directMode;
  set({ directMode: on });
  return perform(() => get().db!.setDirectMode(on), () => set({ directMode: before }));
}
export async function setDefaultEngine(id: string) { set({ defaultEngine: id }); await perform(() => get().db!.setDefaultEngine(id)); }
export function setListOrder(o: ListOrder) { setPref("listOrder", o); set((s) => ({ listOrder: o, version: s.version + 1 })); }
export function setShowModelLogo(v: boolean) { setPref("showModelLogo", v); set({ showModelLogo: v }); }

// ── usage (Usage.swift) ────────────────────────────────────────────────────

let usageLoadedAt = 0;
/** Fetches the last 7 days of usage (when it's older than a minute). usageLoading the first time; usageFailure says why it didn't come. */
export async function loadUsage(force = false) {
  if (!force && Date.now() - usageLoadedAt < 60_000) return;
  usageLoadedAt = Date.now();
  if (!get().usageRows.length) set({ usageLoading: true });
  try {
    const rows = await get().db!.usage(usageSince());
    set({ usageRows: rows, usageFailure: null });
  } catch (e) {
    usageLoadedAt = 0;
    if (!get().usageRows.length) set({ usageFailure: plainError(e) });
  } finally { set({ usageLoading: false }); }
}

// ── botd sign-in (Preparar este PC, Ligar o agente) ────────────────────────

/** Install or start botd. No sign-in to hand it: it opens this PC's database with this PC's key (bolso.ts, 14/11). */
export async function turnOnAgent() {
  return perform(async () => {
    const state = await native.botd.state();
    if (state === "developer") { await native.botd.restart(); return; }
    // botd reads the old server's address to bring the data home the first time.
    await native.files.ensureSupabaseConfig();
    if (state === "missing") await native.botd.install(); else await native.botd.start();
  });
}

// ── boot ───────────────────────────────────────────────────────────────────

// ── saved versions of each Bot (BotBackups.swift) ──────────────────────────

export type BotVersion = { path: string; date: Date; template: BotTemplate };
/** Saves a .bots of each visible Bot whose template differs from its newest saved one (the last 30 stay). */
export async function saveBotVersions() {
  const { template, templateJSON } = await import("./export.ts");
  const s = get();
  const list = Object.values(s.bots).filter((b) => !b.hidden).map((b) => ({ botId: b.id, json: templateJSON(template(b.id)) }));
  if (list.length) await native.call("backups:save", list).catch(() => {});
}
/** A Bot's saved versions, newest first. */
export async function botVersions(botId: string): Promise<BotVersion[]> {
  const { parseTemplate } = await import("./export.ts");
  const rows = await native.call<Array<{ path: string; mtimeMs: number; text: string }>>("backups:versions", botId).catch(() => []);
  const out: BotVersion[] = [];
  for (const r of rows) {
    try { out.push({ path: r.path, date: new Date(r.mtimeMs), template: parseTemplate(r.text) }); } catch { /* not a template */ }
  }
  return out.sort((a, b) => b.date.getTime() - a.date.getTime());
}
/** Where a Bot's versions are kept (Mostrar no Explorer). */
export const botVersionsFolder = (botId: string) => native.call<string>("backups:folder", botId);
/** "Voltar a esta versão": name, label and função come back on this Bot (that version's skills stay in the file). */
export async function restoreBotVersion(botId: string, v: BotVersion) {
  const t = v.template;
  if (t.name !== get().bots[botId]?.name && !(await rename(botId, t.name))) return false;
  return updateBot(botId, { label: t.label ?? "", description: t.description });
}
export const BOT_VERSIONS_KEEP = 30;

export async function boot() {
  void native.files.home().then((h) => { homeDir = h; }).catch(() => {});
  const [dark, osUserName] = await Promise.all([native.app.setTheme(pref("appearance")), native.files.userName()]);
  set({ dark: dark === "dark", osUserName });
  on("app:theme", (t: "light" | "dark") => set({ dark: t === "dark" }));
  on("app:active", (a: boolean) => set({ appActive: a }));
  on("app:resume", () => void connect(true));
  await connect();
}

/** A derived value from the state, re-rendering only when it changes. Compared a few levels deep, not
 *  just shallow: helpers that build fresh objects inside a list (usageByBot's totals, a group's people)
 *  looked new on every call, and zustand 5 then re-rendered forever ("Maximum update depth", the black
 *  window in Ajustes › Uso, testers 25/10). */
import { useRef } from "react";
export function sameDerived(a: unknown, b: unknown, depth = 3): boolean {
  if (Object.is(a, b)) return true;
  if (depth === 0 || typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((v, i) => sameDerived(v, (b as unknown[])[i], depth - 1));
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k)
    && sameDerived((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], depth - 1));
}
/** `depth`: how deep two answers are compared; a deeper shape (the Bot page's Visão geral) needs more, or every read
 *  is "new" and React redraws without end ("Maximum update depth"). */
export function useDerived<T>(fn: (s: AppState) => T, depth = 3): T {
  const last = useRef<{ v: T } | null>(null);
  return useApp((s) => {
    const next = fn(s);
    if (last.current && sameDerived(last.current.v, next, depth)) return last.current.v;
    last.current = { v: next };
    return next;
  });
}

// ── groups with colleagues (GroupPeople.swift; migration 49 and 53) ─────────

/** The groups again (someone joined, left, a role or a key changed). A key that just arrived opens what showed as locked: those chats are read again. */
export async function reloadGroups() {
  const db = get().db;
  if (!db) return;
  let list: GroupInfo[];
  try { list = await db.groups(); } catch { return; }
  set((s) => ({ groups: Object.fromEntries(list.map((g) => [g.conversationId, g])), me: db.me ?? s.me, version: s.version + 1 }));
  const st = get();
  const lockedNames = list.map((g) => g.conversationId).filter((id) => st.conversations[id]?.title === "🔒 Mensagem protegida");
  if (lockedNames.length) {
    const rows = await db.conversations(lockedNames).catch(() => [] as Conversation[]);
    set((s) => ({ conversations: { ...s.conversations, ...Object.fromEntries(rows.map((c) => [c.id, c])) }, version: s.version + 1 }));
  }
  for (const g of list) {
    if (!threadOf(get(), g.conversationId).some((m) => m.body === "🔒 Mensagem protegida")) continue;
    const rows = await db.messages(g.conversationId, null, 150).catch(() => [] as MessageRow[]);
    if (rows.length) set((s) => ({ messages: { ...s.messages, ...byId(rows) }, version: s.version + 1 }));
  }
}
/** When each unknown group Bot was last asked for: one that can't be read isn't asked again for 10 minutes. */
const groupBotsAskedAt = new Map<string, number>();
let fetchingGroupBots = false;
/** Reads the rows of a group's Bots this app doesn't have (one its owner added after you joined). */
export async function fetchUnknownGroupBots() {
  const db = get().db;
  if (!db || fetchingGroupBots) return;
  const now = Date.now();
  const ids = unknownGroupBots(get()).filter((id) => now - (groupBotsAskedAt.get(id) ?? 0) > 600_000);
  if (!ids.length) return;
  fetchingGroupBots = true;
  try {
    for (const id of ids) groupBotsAskedAt.set(id, now);
    const rows = await db.bots(ids).catch(() => [] as BotRow[]);
    if (rows.length) set((s) => ({ bots: { ...s.bots, ...byId(rows) }, version: s.version + 1 }));
  } finally { fetchingGroupBots = false; }
}
/** "Convidar pessoas": the group becomes one with colleagues (once), and a new link (good for 3 days). */
export async function inviteLink(conversationId: string): Promise<string> {
  const db = get().db!;
  if (!get().groups[conversationId]) { await db.shareGroup(conversationId, get().profile?.name ?? ""); await reloadGroups(); }
  return groupLink(await db.createInvite(conversationId, INVITE_HOURS));
}
/** In through a link's code: the group comes in with its history, and opens. */
export async function joinGroup(code: string) {
  const conv = await get().db!.joinGroup(code, get().profile?.name ?? "");
  await connect(true);
  pendingSelect(conv);
  return conv;
}
/** A link (or a pasted code) to a group: the confirmation asks first (joinOffer). True when it was one. */
export function offerJoin(text: string): boolean {
  const code = groupCode(text);
  if (code) set({ joinOffer: code });
  return !!code;
}
/** The link's confirmation said "Entrar". */
export async function acceptJoinOffer() {
  const code = get().joinOffer;
  if (!code) return;
  set({ joinOffer: null });
  try { await joinGroup(code); } catch (e) { set({ lastError: groupError(e) }); }
}
export const declineJoinOffer = () => set({ joinOffer: null });
/** Sair da equipe: you leave someone else's group (only a new invite brings you back). */
export async function leaveGroup(conversationId: string) {
  const db = get().db!;
  if (!db.me) return;
  await db.removeMember(conversationId, db.me);
  set((s) => ({ conversations: without(s.conversations, conversationId), groups: without(s.groups, conversationId), version: s.version + 1 }));
  if (get().selectedConversationId === conversationId) select(null);
}
/** The owner makes admins (or takes it back); errors are said in the group's words. */
export async function setMemberRole(conversationId: string, userId: string, admin: boolean) {
  try { await get().db!.setMemberRole(conversationId, userId, admin); await reloadGroups(); return true; } catch (e) { set({ lastError: groupError(e) }); return false; }
}
/** The owner or an admin takes someone out (groups.canManage says who may). */
export async function removeMember(conversationId: string, userId: string) {
  try { await get().db!.removeMember(conversationId, userId); await reloadGroups(); return true; } catch (e) { set({ lastError: groupError(e) }); return false; }
}
/** What your Bots may use in the group besides talking and searching the web (the owner's switches; "Tirar" a Bot's own: bots[id] removed). */
export async function setGroupPermissions(conversationId: string, permissions: GroupPermissions) {
  const g = get().groups[conversationId];
  if (g) set((s) => ({ groups: { ...s.groups, [conversationId]: { ...g, permissions } } }));
  try { await get().db!.setGroupPermissions(conversationId, permissions); await reloadGroups(); return true; }
  catch (e) { if (g) set((s) => ({ groups: { ...s.groups, [conversationId]: g } })); set({ lastError: groupError(e) }); return false; }
}

// ── history: each chat's own messages (AppModel.backfill / loadEarlier) ─────

const historyLoading = new Set<string>();
const markComplete = (id: string) => set((s) => ({ historyComplete: { ...s.historyComplete, [id]: true } }));
function addMessages(rows: MessageRow[]): MessageRow[] {
  const have = get().messages;
  const fresh = rows.filter((m) => !have[m.id]);
  if (fresh.length) set((s) => ({ messages: { ...s.messages, ...byId(fresh) }, version: s.version + 1 }));
  return fresh;
}
/**
 * After opening: first the chats that came with nothing (their row said "Equipe criada" while the rest loaded),
 * then the rest of the latest 2000 (the app opens with the newest 250).
 */
export async function backfill() {
  const s = get();
  const have = new Set(Object.values(s.messages).map((m) => m.conversation_id));
  const missing = Object.values(s.conversations).filter((c) => c.last_message_at && !have.has(c.id)).map((c) => c.id);
  await Promise.all(missing.map((id) => loadEarlier(id, 40)));
  const more = await s.db?.recentMessages(Db.openingMessages, 2000).catch(() => null);
  if (more) await fillCards(addMessages(more));
}
/** The approvals, questions and files these messages point to and that aren't here yet (older than the newest 1000): fetched by id. */
export async function fillCards(list: MessageRow[]) {
  const s = get();
  if (!s.db || !list.length) return;
  const missing = (key: string, have: Record<string, unknown>) =>
    [...new Set(list.map((m) => m.payload?.[key] ?? m.payload?.[key.replace(/_(\w)/g, (_, c: string) => c.toUpperCase())]).filter((x): x is string => typeof x === "string" && !!x && !have[x]))];
  const a = missing("approval_id", s.approvals), q = missing("question_id", s.questions), f = missing("file_id", s.files);
  if (!a.length && !q.length && !f.length) return;
  const got = await s.db.cardRows(a, q, f).catch(() => null);
  if (!got) return;
  set((st) => ({
    approvals: { ...byId(got.approvals), ...st.approvals }, questions: { ...byId(got.questions), ...st.questions }, files: { ...byId(got.files), ...st.files }, version: st.version + 1,
  }));
}
/** Opening a chat: at least its last 150 messages, whatever the others said meanwhile. */
export async function loadHistory(conversationId: string) {
  if (threadOf(get(), conversationId).length < 150) await loadEarlier(conversationId, 150);
}
/** More of a chat from the server, before the oldest one here (scrolling up). false: nothing older came. */
export async function loadEarlier(conversationId: string, count = 100): Promise<boolean> {
  const db = get().db;
  if (!db || get().historyComplete[conversationId] || historyLoading.has(conversationId)) return false;
  historyLoading.add(conversationId);
  try {
    const oldest = threadOf(get(), conversationId)[0]?.created_at ?? null;
    const rows = await db.messages(conversationId, oldest, count).catch(() => null);
    if (!rows) return false;
    if (rows.length < count) markComplete(conversationId);
    const fresh = addMessages(rows);
    await fillCards(fresh);
    return fresh.length > 0;
  } finally { historyLoading.delete(conversationId); }
}
/** The chat may have older messages on the server than the ones here. */
export const mayHaveEarlier = (conversationId: string) => !get().historyComplete[conversationId];

// ── living pages (PagesModel.swift) ─────────────────────────────────────────

const pagesLoading = new Set<string>();
/** Your edit that didn't save (the page moved on), kept for "Juntar". */
const pendingPageEdits = new Map<string, string>();
/** The latest pages (without their text), after the rest has loaded. */
export async function loadPages() {
  const list = await get().db?.pages().catch(() => null);
  if (!list) return;
  set((s) => {
    const pages = { ...s.pages };
    for (const p of list) if (pages[p.id]?.html == null) pages[p.id] = p;
    return { pages, version: s.version + 1 };
  });
}
/** A page whole (its text); asked once while it's loading. derive.pageInfo shows "writing" until it's here. */
export async function loadPage(id: string) {
  if (pagesLoading.has(id) || !get().db) return;
  pagesLoading.add(id);
  try {
    const p = await get().db!.page(id);
    if (p) set((s) => ({ pages: { ...s.pages, [id]: p }, pagesGone: without(s.pagesGone, id), version: s.version + 1 }));
    else set((s) => ({ pagesGone: { ...s.pagesGone, [id]: true }, version: s.version + 1 }));
  } catch { /* stays as it was */ } finally { pagesLoading.delete(id); }
}
export async function loadPageVersions(id: string) {
  const rows = await get().db?.pageVersions(id).catch(() => null);
  if (rows) set((s) => ({ pageVersions: { ...s.pageVersions, [id]: rows }, version: s.version + 1 }));
}
const setConflict = (id: string, on: boolean) => set((s) => ({ pageConflicts: on ? { ...s.pageConflicts, [id]: true } : without(s.pageConflicts, id) }));
/**
 * Your edit, on top of `base`. When the Bot (or another device) saved first, both are put together block by block
 * (pages.mergePage) and saved on top of his; only a block you both changed shows the conflict notice.
 */
export async function savePage(id: string, html: string, base: number, title: string | null = null) {
  const db = get().db!;
  try {
    if (await db.savePage(id, title, html, base)) { setConflict(id, false); pendingPageEdits.delete(id); }
    else {
      const merged = await mergeIntoNewer(id, html, base, title);
      if (merged) { pendingPageEdits.delete(id); setConflict(id, merged.conflicts.length > 0); }
      else { pendingPageEdits.set(id, html); setConflict(id, true); }
    }
    await loadPage(id);
  } catch (e) { set({ lastError: `A página não foi salva: ${errorText(e)}` }); }
}
async function mergeIntoNewer(id: string, mine: string, base: number, title: string | null) {
  const db = get().db!;
  let baseHTML = get().pageVersions[id]?.find((v) => v.version === base)?.html;
  if (baseHTML == null) baseHTML = (await db.pageVersions(id)).find((v) => v.version === base)?.html;
  if (baseHTML == null) return null;
  for (let i = 0; i < 2; i++) { // twice at most: the Bot may save again meanwhile
    const theirs = await db.page(id);
    if (!theirs?.html) return null;
    const merged = mergePage(baseHTML, mine, theirs.html);
    if (await db.savePage(id, title, merged.html, theirs.version)) return merged;
  }
  return null;
}
/** "Juntar": your text over the Bot's newer version (his stays in Versões). */
export function mergePageEdit(id: string) {
  const html = pendingPageEdits.get(id), page = get().pages[id];
  if (html == null || !page) { setConflict(id, false); return; }
  void savePage(id, html, page.version);
}
/** "Ver as dele": drop your unsaved edit, show his. */
export function dropPageEdit(id: string) { pendingPageEdits.delete(id); setConflict(id, false); }
/** An older version back, as a new one (the current stays in the list). */
export function restorePage(id: string, version: number) {
  const old = get().pageVersions[id]?.find((v) => v.version === version), page = get().pages[id];
  if (!old || !page) return;
  void savePage(id, old.html, page.version, old.title === page.title ? null : old.title);
}
export const deletePage = (id: string) => perform(async () => { await get().db!.deletePage(id); set((s) => ({ pagesGone: { ...s.pagesGone, [id]: true } })); });
/** "Pedir mudança": a message in the page's chat that names the page (payload.page_id), so the Bot reads it first. */
export function askAboutPage(id: string, text: string) {
  const conv = get().pages[id]?.conversation_id;
  if (!conv) return Promise.resolve(false);
  return perform(() => get().db!.sendAboutPage(conv, text, crypto.randomUUID().toUpperCase(), id));
}
/** The bar under a selected passage (PagesModel.pageAssist): the page's Bot rewrites or explains it, quietly (no
 *  message in its chat), its words as they're written. Rejects with why it couldn't; `signal` stops it. */
export function pageAssist(id: string, r: { action: string; instruction: string; selection: string; paragraph: string }, onText: (text: string) => void, signal: AbortSignal): Promise<void> {
  const db = get().db;
  if (!db) return Promise.reject(new Said("Sem conexão agora. Veja a internet e tente de novo."));
  return db.pageAssist({ pageId: id, ...r }, onText, signal);
}
/** "Parar de atualizar": the routine that keeps it up to date pauses. */
export function stopUpdatingPage(id: string) {
  const r = get().routines[get().pages[id]?.routine_id ?? ""];
  if (r) void setRoutineEnabled(r, false);
}
/** "Manter atualizada…": its routine back on, or asked of the Bot in the page's chat. */
export function keepPageUpdated(id: string) {
  const r = get().routines[get().pages[id]?.routine_id ?? ""];
  if (r && !r.enabled) { void setRoutineEnabled(r, true); return; }
  void askAboutPage(id, "Quero que você mantenha esta página atualizada. Me diga de quanto em quanto tempo faz sentido e crie a rotina.");
}
/** A page's link opened (bots-app://pagina?id=…): its screen picks openPageId up and clears it. True when it was one. */
export function openPageLink(url: string): boolean {
  const id = pageIdFromLink(url);
  if (id) set({ openPageId: id });
  return !!id;
}

// ── engine updates (EngineUpdateViews.swift) ────────────────────────────────

/** "Agora não": that version only. */
export function hideEngineUpdate(e: EngineInfo) {
  if (!e.update) return;
  const list = [...get().hiddenEngineUpdates, `${e.id}@${e.update.latest}`].slice(-40);
  setPref("hiddenEngineUpdates", list);
  set({ hiddenEngineUpdates: list });
}
/** Atualizar: botd runs that CLI's own update (secrets channel); the card shows the percentage, then a check for 2 s. */
export async function updateEngine(e: EngineInfo) {
  const u = e.update;
  if (!u || get().updatingEngines.includes(e.id)) return;
  set((s) => ({ updatingEngines: [...s.updatingEngines, e.id], engineUpdateStarted: { ...s.engineUpdateStarted, [e.id]: Date.now() }, engineProgress: without(s.engineProgress, e.id) }));
  const ok = await perform(() => get().db!.updateEngine(e.id, (pct) => set((s) => ({ engineProgress: { ...s.engineProgress, [e.id]: Math.max(pct, s.engineProgress[e.id] ?? 0) } }))),
    () => set((s) => ({ updatingEngines: s.updatingEngines.filter((x) => x !== e.id), engineProgress: without(s.engineProgress, e.id) })));
  if (!ok) return;
  set((s) => ({ engineProgress: { ...s.engineProgress, [e.id]: 100 }, engineDone: [...s.engineDone, e], updatingEngines: s.updatingEngines.filter((x) => x !== e.id),
    updatedEngines: [...s.updatedEngines, `${e.id}@${u.latest}`] }));
  setTimeout(() => set((s) => ({ engineDone: s.engineDone.filter((x) => x.id !== e.id), engineProgress: without(s.engineProgress, e.id), engineUpdateStarted: without(s.engineUpdateStarted, e.id) })), 2000);
}
/** "Sair da conta" of a brain on this PC: its own logout, in a console window (main: accounts.signOut). */
export const signOutEngine = (engineId: string, o: { ownAccount?: boolean; pcAccount?: boolean } = {}) =>
  native.call<string | null>("accounts:signOut", engineId, o).then((why) => { if (why) set({ lastError: why }); return !why; });

// ── Meus dados, keys, payments, 1Password (over botd's private channel; mydata.ts) ──

/** Ajustes › Chaves: the list (names and last 4), or after a change. Throws the sentence to show. */
export const manageKeys = (event: "keys_list" | "key_put" | "key_delete", name?: string | null, value?: string | null): Promise<KeyEntry[]> => get().db!.manageKeys(event, name, value);
/** Meus dados › Logins: the list (never a password), newest use first. */
export const listLogins = async (): Promise<SavedLogin[]> => loginsFrom(await get().db!.manageLogins("logins_list"));
export const setLoginAllowed = async (host: string, allowed: Allowed): Promise<SavedLogin[]> => loginsFrom(await get().db!.manageLogins("logins_allow", host, allowed));
/** Trocar senha: only the password changes (sealed on its way). */
export const changeLoginPassword = async (host: string, password: string): Promise<SavedLogin[]> => loginsFrom(await get().db!.manageLogins("logins_password", host, null, password));
/** Apagar: the next time a Bot needs the site, the card asks again. */
export const deleteLogin = async (host: string): Promise<SavedLogin[]> => loginsFrom(await get().db!.manageLogins("logins_delete", host));
/** Meus dados › Contatos: what's kept (the CPF only as its last digits, cpfEnd). */
export const loadContact = async () => contactFrom(await get().db!.manageContact(null));
/** Keeps these details: only what changed goes. The details after (same shape as loadContact), or null when nothing changed. */
export async function saveContact(before: Contact, after: Contact) {
  const change = contactChange(before, after);
  if (!change) return null;
  return contactFrom(await get().db!.manageContact(JSON.stringify(change)));
}
/** Ajustes › Pagamentos: null reads them; a value saves it. */
export const managePayments = (change: PaymentInfo | null) => get().db!.managePayments(change);
/** Ajustes › 1Password: null reads it; a value saves it. */
export const manageOnePassword = (change: { enabled: boolean; bots: string[] } | null): Promise<OnePasswordInfo> => get().db!.manageOnePassword(change);
/** Preparar › Pastas: each protected folder's state ("ok", "pending", "denied"), asked now. */
export const checkFolders = () => get().db!.checkFolders();
/** "Ouvir" a voice in a call's settings: the MP3 of one sentence. */
export const previewVoice = (voice: string, speed: number, text: string) => get().db!.previewVoice(voice, speed, text);

// ── apps that read your Bots (AppKeys.swift; main: app-keys) ────────────────

export type AppKey = { id: string; name: string; hash: string; created_at: string };
export const appKeys = {
  list: () => native.call<AppKey[]>("appKeys:list"),
  /** When botd last saw each key (ISO), by id. */
  lastUsed: () => native.call<Record<string, string>>("appKeys:lastUsed"),
  /** Where botd listens for them. */
  address: () => native.call<string>("appKeys:address"),
  /** A new key for an app: shown once; only its hash is kept. */
  create: (name: string) => native.call<string>("appKeys:create", name),
  revoke: (id: string) => native.call<boolean>("appKeys:revoke", id),
};

// ── where you are: presence, typing, screens ────────────────────────────────

/** When you last had each conversation open: a Bot you woke by opening it stays awake a while after. */
let lastSeen: Record<string, number> = {};
export const lastSeenAt = () => lastSeen;
let restTimers: Record<string, ReturnType<typeof setTimeout>> = {};
/** You left this Bot's chat: 30 s later, if you haven't come back and it isn't working, it goes back to sleep (its screen freed). */
export function restLater(botId: string) {
  clearTimeout(restTimers[botId]);
  restTimers[botId] = setTimeout(() => {
    delete restTimers[botId];
    const s = get();
    if (s.selectedConversationId && soloBot(s, s.selectedConversationId) === botId) return;
    if (Object.values(s.runs).some((r) => r.bot_id === botId && (r.status === "running" || r.status === "waiting_user"))) return;
    void s.db?.sayRestScreen(botId);
  }, 30_000);
}
/** Open this Bot's screen on the Bots' computer (the sleeping card's click). */
export const openScreen = (botId: string) => void get().db?.sayOpenScreen(botId);
const typingSaid: Record<string, number> = {};
/** The draft went from empty to something: tell botd (once a minute at most), so it wakes the computer ahead. */
export function noteTyping(conversationId: string) {
  if (Date.now() - (typingSaid[conversationId] ?? 0) < 60_000) return;
  typingSaid[conversationId] = Date.now();
  void get().db?.sayTyping(conversationId);
}
/** The other device in use ("mac", "ios") and when it last said so: notices go only where you are. */
export const inUseElsewhere: Record<string, number> = {};
let presenceTimer: ReturnType<typeof setInterval> | null = null, presenceOff: (() => void) | null = null;
function startPresence(db: Db) {
  stopPresence();
  presenceOff = db.inUseElsewhere((d) => { if (d !== THIS_DEVICE) inUseElsewhere[d] = Date.now(); });
  const say = () => { if (get().appActive) void db.sayInUse(true); };
  say();
  presenceTimer = setInterval(say, 30_000);
}
function stopPresence() { if (presenceTimer) clearInterval(presenceTimer); presenceTimer = null; presenceOff?.(); presenceOff = null; }

// ── after opening: install report, notices, encryption by default ──────────

async function afterOpening() {
  const db = get().db;
  if (!db) return;
  const [appVersion, osVersion] = await Promise.all([native.app.version().catch(() => "?"), native.app.osVersion().catch(() => "Windows")]);
  await db.reportInstall(appVersion, osVersion);
  await checkAnnouncements();
}
/** The newest notice from the admin panel that this device hasn't shown yet. */
export async function checkAnnouncements() {
  const seen = new Set(pref("seenAnnouncements"));
  const next = (await get().db?.announcements().catch(() => []))?.find((a) => !seen.has(a.id));
  if (next) set({ announcement: next });
}
/** Shown once: closing it (or opening its link) marks it seen on this device. */
export function dismissAnnouncement() {
  const a = get().announcement;
  if (!a) return;
  setPref("seenAnnouncements", [...pref("seenAnnouncements"), a.id].slice(-50));
  set({ announcement: null });
}
/** "Sugerir uma ideia": to the public roadmap's ideas. */
export const suggestIdea = async (text: string) => perform(async () => get().db!.suggestIdea(text.trim(), await native.app.version().catch(() => "?")));
/** "Enviar feedback": with the end of the agent's log if you want (text.ts logTail scrubs it) and a JPEG of the screen. True when the picture went too. */
export async function sendFeedback(text: string, logs: string | null, screenshot?: Uint8Array | null) {
  const [appVersion, osVersion] = await Promise.all([native.app.version().catch(() => "?"), native.app.osVersion().catch(() => "Windows")]);
  return get().db!.sendFeedback(text.trim(), logs, { appVersion, osVersion }, screenshot);
}
/**
 * On by default (the Mac's encryptByDefault): a new account (nothing written by you yet) starts encrypted, and
 * its code is shown to keep right after (recoveryCodePending). An older account is invited once (offerEncryption).
 */
export async function encryptByDefault() {
  const s = get();
  if (s.encryption !== "off" || !s.email || !s.db) return;
  if (Object.values(s.messages).some((m) => m.author_kind === "user")) {
    const asked = pref("e2eOffered");
    if (!asked.includes(s.email)) { setPref("e2eOffered", [...asked, s.email]); set({ offerEncryption: true }); }
    return;
  }
  // Checked again just before: another device of this account may have turned it on meanwhile.
  if (await s.db.e2eCheck().catch(() => "?")) return;
  try { await turnOnEncryption(await newKey()); setRecoveryCodePending(true); } catch { set({ offerEncryption: true }); }
}
export function setRecoveryCodePending(v: boolean) { setPref("e2eCodePending", v); set({ recoveryCodePending: v }); }
/** What the iPhone scans (Bots no iPhone › Parear): this PC on the bridge, a code for once (10 minutes) and, when the
 *  conversations are encrypted, their key (LocalServer.makePairing). */
export async function makePairing(): Promise<{ link: string; expires: number }> {
  const account = await native.central.current();
  if (!account || (await native.bolso.state()).active?.user_id !== account.id) throw new Error(`Este ${HOST} ainda está preparando os seus dados.`);
  const db = get().db;
  const e2e = get().encryption === "on" && db?.key ? await recoveryCode(db.key.raw) : null;
  const p = await native.bolso.pair(account.id, e2e);
  return { link: p.qr, expires: Date.parse(p.expires_at) || Date.now() + 600_000 };
}

// ── links, offers, the list's sections, appearance ──────────────────────────

/**
 * The links that ask first (AppModel.handle): a group invite (joinOffer), a page (openPageId) or a .bots file
 * (importOffer). True when it was one of these; the screens still handle conversa/bot/auth links.
 */
export function handleOfferLink(url: string): boolean {
  if (/\.bots$/i.test(url) && !url.startsWith("bots-app://")) { set({ importOffer: url }); return true; }
  return offerJoin(url) || openPageLink(url);
}
/** The .bots file's Importar said yes. */
export async function acceptImportOffer() {
  const path = get().importOffer;
  if (!path) return;
  set({ importOffer: null });
  try {
    const { parseTemplate } = await import("./export.ts");
    await importTemplate(parseTemplate((await native.files.readText(path)) ?? ""));
  } catch (e) { set({ lastError: errorText(e) }); }
}
export const declineImportOffer = () => set({ importOffer: null });
/** A section dragged onto another: it takes that one's place, the others shift (Alex, 30/10). */
export function placeSection(id: string, target: string) {
  const shown = shownSections(get());
  const from = shown.indexOf(id), to = shown.indexOf(target);
  if (id === target || from < 0 || to < 0) return;
  const next = shown.filter((x) => x !== id);
  next.splice(to, 0, id);
  const order = [...next, ...get().sectionOrder.filter((x) => !next.includes(x))];
  setPref("sectionOrder", order);
  set((s) => ({ sectionOrder: order, version: s.version + 1 }));
}
/** Moves a section of the list one place up (-1) or down (+1) among those shown; the others keep their place. */
export function moveSection(id: string, step: -1 | 1) {
  const shown = shownSections(get());
  const i = shown.indexOf(id);
  if (i < 0 || i + step < 0 || i + step >= shown.length) return;
  const next = [...shown];
  [next[i], next[i + step]] = [next[i + step], next[i]];
  const order = [...next, ...get().sectionOrder.filter((x) => !next.includes(x))];
  setPref("sectionOrder", order);
  set((s) => ({ sectionOrder: order, version: s.version + 1 }));
}
export function canMoveSection(id: string, step: -1 | 1) {
  const shown = shownSections(get());
  const i = shown.indexOf(id);
  return i >= 0 && i + step >= 0 && i + step < shown.length;
}
/** The profile's tab, kept from Bot to Bot. */
export const setProfileTab = (tab: string) => set({ profileTab: tab });
/** Modo avançado (Ajustes › Geral): off on a new install, on for whoever already used the app. Decided once. */
export function advancedMode(): boolean {
  let v = pref("advancedMode");
  if (v === null) { v = pref("whatsNewSeen") != null ? "on" : "off"; setPref("advancedMode", v); }
  return v === "on";
}
export const setAdvancedMode = (on: boolean) => setPref("advancedMode", on ? "on" : "off");
