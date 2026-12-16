// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The sidebar (SidebarView.swift, SidebarDMs.swift and BotKitUI Sidebar.swift / Servers.swift / ChannelRows.swift at
// 1.4; spec/port-1.2-shell.md): the servers' rail on the left like Discord's (Mensagens diretas, each server, Novo
// servidor; the plans' gauge and Configurações at its foot), and beside it the list. With no server open, the DMs: recent
// faces, Todos · Não lidas · Bots · Pessoas, every chat out of a server newest first. With one open, its name and what the
// project is, Fixados, its Canais (who said the last thing, in bold) and its Bots; a Bot working says what it does in
// green, one waiting on you in amber. Picking several Bots (Selecionar, Ctrl-click) to Mover para… or Ocultar, with
// Desfazer. Folded all the way, the servers' rail alone.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  useApp, select, togglePin, markRead, markUnread, renameGroup, duplicateBot, setHidden, setPrimary, deleteBot, deleteGroup, connect, signOut,
  moveToFolder, removeFromFolder, placeSection, moveTeamToFolder, removeTeamFromFolder, openServer as openServerAction, setSidebarWidth,
  type MenuItem, showMenu, myName, myPhoto, lastSeenAt, advancedMode,
} from "../lib/store.ts";
import {
  sidebar, primaryBot, folders, folderOf, folderOfTeam, teamAvatar, modelLogo, listSections, listRows, isGuest, groupFace, idleSince, isArriving, leadsTeam,
  myBots, openServer, serverEntry, channelItems, dmItems, chatOrder, waitingForYou, type SidebarItem,
} from "../lib/derive.ts";
import { isContainer, isFolder, type BotRow, type Conversation } from "../lib/models.ts";
import { conversationLink, markdown, template, templateJSON } from "../lib/export.ts";
import { safeName, oneLine } from "../lib/text.ts";
import { native, HOST, FILE_MANAGER } from "../lib/native.ts";
import { shellPref, setShellPref, useShell, hiddenLabel, movedLabel, logoCount, SHOWCASE, unreadPill, SIDEBAR_DEFAULT, type PillRow } from "../lib/shellExtra.ts";
import { SERVER_RAIL, stepTarget, setDMFilter, useSidebarPrefs } from "../lib/sidebarExtra.ts";
import { IconButton, InlineError, Confirm, TextField } from "../ui/kit.tsx";
import { BotAvatar, GroupAvatar, PersonAvatar, RoleTag, LeaderBadge } from "../ui/Avatar.tsx";
import { useBulk, BulkList, BulkRow, BulkHeader, BulkActionBar, UndoStackToast } from "../ui/Bulk.tsx";
import { Icon } from "../ui/Icon.tsx";
import { AppLogo } from "../ui/AppLogo.tsx";
import { menuHandler } from "../ui/AppMenu.tsx";
import { UpdateButton } from "./onboarding/Dialogs.tsx";
import { WaitingCenterButton } from "./create/WaitingCenter.tsx";
import { NewBotSheet } from "./create/NewBot.tsx";
import { BotEditorHost, openBotEditor } from "./panel/BotEditor.tsx";
import { BrainForManySheet } from "./create/BrainForMany.tsx";
import { BotVersionsSheet } from "./create/BotVersions.tsx";
import { brainMenuItems } from "./create/parts.tsx";
import { SuggestIdeaSheet } from "./shell/SuggestIdeaSheet.tsx";
import { ServerRail, ServerHeader, ServerSheet, DRAG_ROW } from "./sidebar/Servers.tsx";
import { SidebarDMs, ChannelRow } from "./sidebar/DMs.tsx";
import "./sidebar.css";

/** Folded all the way: the servers' rail alone (Layout.serverRail). A saved width at or under it is the rail. */
export const RAIL_WIDTH = SERVER_RAIL;
const SITE = "https://updates.example.invalid/";

type Dialog =
  | { kind: "rename"; item: SidebarItem; value: string }
  | { kind: "deleteBot"; bot: BotRow }
  | { kind: "deleteGroup"; item: SidebarItem }
  | { kind: "deleteFolder"; folder: Conversation }
  | { kind: "editServer"; folder: Conversation }
  | { kind: "versions"; bot: BotRow }
  | null;

/** Saves one conversation as Markdown wherever you pick (with the diagnosis: the runs, times and errors too). */
async function exportConversation(id: string, title: string, diagnosis = false) {
  try {
    const path = await native.files.saveAs({
      defaultName: `${safeName(title)}${diagnosis ? " (diagnóstico)" : ""}.md`, content: markdown(id, diagnosis), extensions: ["md"],
      message: diagnosis ? "Junto com a conversa vão o motor, os tempos, os erros e como cada vez terminou, para achar por que um Bot parou." : undefined,
    });
    if (path) void native.files.reveal(path);
  } catch {
    useApp.setState({ lastError: "Não deu para exportar a conversa." });
  }
}
/** Saves a Bot as a .bots file (who it is and its skills; no memories or chats) to send to someone. */
async function exportTemplate(bot: BotRow) {
  const path = await native.files.saveAs({ defaultName: `${safeName(bot.name)}.bots`, message: "O modelo leva o nome, a função, a aparência e as habilidades. Memórias e conversas ficam com você.", content: templateJSON(template(bot.id)), extensions: ["bots"] });
  if (path) void native.files.reveal(path);
}

/** Novo canal: the new-group sheet; with a server open, the new channel's Bots are that server's (Ctrl+Shift+N too). */
export function newChannel() { useApp.setState({ newGroupFolder: openServer(useApp.getState())?.id ?? null, showNewGroup: true, newGroupChannel: true }); }
/** With a server open, a new Bot starts in it. */
function newBot() { useApp.setState({ newBotFolder: openServer(useApp.getState())?.id ?? null, showNewBot: true }); }

/**
 * Conversa anterior / seguinte (Ctrl+Alt+↑ / ↓, SidebarView.step): the next chat up or down the list as it stands; from
 * none, the first or the last.
 */
export function stepConversation(delta: number) {
  const s = useApp.getState();
  if (s.connection.kind === "signedOut") return;
  const ids = chatOrder(s, { rail: s.sidebarWidth <= RAIL_WIDTH, folded: shellPref("sidebarFolded"), dmFilter: useSidebarPrefs.getState().dmFilter });
  const next = stepTarget(ids, s.selectedConversationId, delta);
  if (next) select(next);
}

/** What the + makes: a Bot or a channel (Alex, 14/11: no "Nova equipe", servers group the Bots now). */
const createMenu = (): MenuItem[] => [
  { kind: "item", icon: "plus", title: "Novo Bot", action: newBot },
  { kind: "item", icon: "number", title: "Novo canal", action: newChannel },
];
const openCreate = (e: React.MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); showMenu(createMenu(), { x: r.left, y: r.bottom + 6 }); };

/** What a dragged section's name carries (its id). */
const DRAG_SECTION = "application/x-bots-section";

/** A right click on the list's empty space: everything + offers, a new server, importing, a chat with a Bot. */
function listMenu(): MenuItem[] {
  return [
    ...createMenu(),
    { kind: "item", icon: "square.stack.3d.up", title: "Novo servidor…", action: () => useApp.setState({ showNewFolder: true }) },
    { kind: "item", icon: "square.and.arrow.down", title: "Importar Bots…", action: () => useApp.setState({ showImport: true }) },
    { kind: "divider" },
    { kind: "item", icon: "bubble.left", title: "Conversar com um Bot…", action: () => useApp.setState({ showNewChat: true }) },
  ];
}

/** A Bot or a channel dropped on a server (its tile, its section): into it; on the DMs or Sem servidor (no folder): out of the one it's in. */
function dropRow(id: string, folder: Conversation | undefined) {
  const st = useApp.getState();
  const item = sidebar(st).find((x) => x.id === id);
  if (!item || isFolder(item.conversation)) return;
  if (item.kind === "group") {
    const from = folderOfTeam(st, item.conversation);
    if (folder) { if (from?.id !== folder.id) void moveTeamToFolder(item.conversation, folder.id); }
    else if (from) void removeTeamFromFolder(item.conversation, from.id);
  } else {
    const bot = item.bots[0];
    if (!bot) return;
    const from = folderOf(st, bot.id);
    if (folder) { if (from?.id !== folder.id) void moveToFolder(bot.id, folder.id); }
    else if (from) void removeFromFolder(bot.id, from.id);
  }
}

/** `forceRail`: the window has no room for the list beside the open panel (App.tsx), so it shows as its rail for now. */
export function Sidebar({ forceRail }: { forceRail?: boolean } = {}) {
  const sidebarWidth = useApp((s) => s.sidebarWidth);
  const rail = forceRail || sidebarWidth <= RAIL_WIDTH;
  // List ⇄ rail moves like the Mac's (RootView), but only its own contents move: the column's width switches at once,
  // so the chat lays out once instead of on every frame of a width animation (10/11). Not on launch, only on a switch.
  const mode = useRef(rail), switched = useRef(false);
  if (mode.current !== rail) { mode.current = rail; switched.current = true; }
  const [dialog, setDialog] = useState<Dialog>(null);
  // Picking several Bots (right click › Selecionar, or Ctrl-click): Mover para… and Ocultar, with the notice and
  // Desfazer. Never delete here: that stays one at a time (Bento's spec, 22/10).
  const bulk = useBulk<string>();
  const [showNewBot, showNewFolder, showBrainForMany] = useApp(useShallow((s) => [s.showNewBot, s.showNewFolder, s.showBrainForMany]));
  const suggest = useShell((s) => s.suggest);

  /** A conversation's menu in the list (right click): the app's own card, as short as Grok Bot's; what's used less is in Mais ›. */
  const menuFor = (item: SidebarItem): MenuItem[] => {
    const st = useApp.getState();
    const bot = item.kind === "direct" ? item.bots[0] : null;
    const pinned = item.conversation.pinned === true || (!!bot && !!bot.pinned);
    const items: MenuItem[] = [{ kind: "item", icon: pinned ? "pin.slash" : "pin", title: pinned ? "Desafixar" : "Fixar", action: () => void togglePin(item.id) }];
    if (bot) {
      items.push({ kind: "item", icon: "checkmark.circle", title: "Selecionar", action: () => bulk.start([item.id]) });
      // Servers: a Bot lives in one (or none).
      const current = folderOf(st, bot.id);
      const move: MenuItem[] = folders(st).filter((f) => f.id !== current?.id).map((f) => ({ kind: "item", icon: "folder", title: f.title ?? "Pasta", action: () => void moveToFolder(bot.id, f.id) }));
      if (current) move.push({ kind: "item", icon: "folder.badge.minus", title: `Tirar do servidor ${current.title ?? ""}`, action: () => void removeFromFolder(bot.id, current.id) });
      if (move.length) move.push({ kind: "divider" });
      move.push({ kind: "item", icon: "folder.badge.plus", title: "Novo servidor…", action: () => useApp.setState({ newFolderWith: bot.id, showNewFolder: true }) });
      items.push({ kind: "submenu", icon: "folder", title: "Mover para", items: move });
    } else if (!isFolder(item.conversation) && !isGuest(st, item.id)) {
      // A channel goes into a server with all its Bots (Alex, 28/10).
      const team = item.conversation;
      const current = folderOfTeam(st, team);
      const move: MenuItem[] = folders(st).filter((f) => f.id !== current?.id).map((f) => ({ kind: "item", icon: "folder", title: f.title ?? "Pasta", action: () => void moveTeamToFolder(team, f.id) }));
      if (current) move.push({ kind: "item", icon: "folder.badge.minus", title: `Tirar do servidor ${current.title ?? ""}`, action: () => void removeTeamFromFolder(team, current.id) });
      if (move.length) move.push({ kind: "divider" });
      move.push({ kind: "item", icon: "folder.badge.plus", title: "Novo servidor…", action: () => useApp.setState({ newFolderTeam: team.id, showNewFolder: true }) });
      items.push({ kind: "submenu", icon: "folder", title: "Mover para", items: move });
    }
    items.push(
      item.unread ? { kind: "item", icon: "checkmark.circle", title: "Marcar como lido", action: () => void markRead(item.id) }
        : { kind: "item", icon: "bell.badge", title: "Marcar como não lido", action: () => void markUnread(item.id) },
      { kind: "divider" },
      bot ? { kind: "item", icon: "square.and.pencil", title: "Editar Bot…", action: () => openBotEditor(bot.id) }
        : { kind: "item", icon: "pencil", title: "Renomear chat", action: () => setDialog({ kind: "rename", item, value: item.title }) },
      { kind: "divider" },
      { kind: "item", icon: "doc.on.doc", title: "Copiar ID da conversa", action: () => void native.files.clipboardWrite(item.id) },
    );
    const more: MenuItem[] = [
      { kind: "item", icon: "link", title: "Copiar link da conversa", action: () => void native.files.clipboardWrite(conversationLink(item.id)) },
      { kind: "item", icon: "square.and.arrow.up", title: "Exportar conversa", action: () => void exportConversation(item.id, item.title) },
      { kind: "item", icon: "stethoscope", title: "Exportar com diagnóstico", action: () => void exportConversation(item.id, item.title, true) },
    ];
    if (bot) {
      const main = primaryBot(st)?.id === bot.id;
      more.push(
        { kind: "divider" },
        { kind: "item", icon: "plus.square.on.square", title: "Duplicar Bot", action: () => void duplicateBot(bot.id) },
        { kind: "item", icon: "square.and.arrow.up.on.square", title: "Compartilhar como modelo", action: () => void exportTemplate(bot) },
        { kind: "item", icon: "clock.arrow.circlepath", title: "Versões salvas…", action: () => setDialog({ kind: "versions", bot }) },
        { kind: "item", icon: "cpu", title: "Mudar o cérebro de vários Bots…", action: () => useApp.setState({ showBrainForMany: true }) },
        { kind: "divider" },
        // The main Bot isn't deleted, it's replaced (the old one stays as a regular Bot).
        main ? { kind: "item", icon: "arrow.left.arrow.right", title: "Substituir por outro Bot", action: () => replacePrimary(bot) }
          : { kind: "item", icon: "star", title: "Tornar Bot principal", action: () => void setPrimary(bot.id) },
      );
    }
    items.push({ kind: "submenu", icon: "ellipsis.circle", title: "Mais", items: more }, { kind: "divider" });
    if (!bot) items.push({ kind: "item", icon: "trash", title: "Excluir", destructive: true, action: () => setDialog({ kind: "deleteGroup", item }) });
    else {
      items.push({ kind: "item", icon: "eye.slash", title: "Ocultar da barra lateral", action: () => void setHidden(bot.id, true) });
      if (primaryBot(st)?.id !== bot.id) items.push({ kind: "item", icon: "trash", title: "Excluir", destructive: true, action: () => setDialog({ kind: "deleteBot", bot }) });
    }
    return items;
  };

  /** A server's menu (its tile, its header, its section): edit it, a channel or a Bot in it, open it, delete it (its Bots and channels go back to the DMs). */
  const folderMenu = (f: Conversation): MenuItem[] => {
    const open = useApp.getState().focusFolder === f.id;
    return [
      { kind: "item", icon: "pencil", title: "Editar servidor…", action: () => setDialog({ kind: "editServer", folder: f }) },
      { kind: "item", icon: "number", title: "Novo canal neste servidor…", action: () => useApp.setState({ newGroupFolder: f.id, showNewGroup: true, newGroupChannel: true }) },
      { kind: "item", icon: "plus", title: "Novo Bot neste servidor…", action: () => useApp.setState({ newBotFolder: f.id, showNewBot: true }) },
      { kind: "item", icon: open ? "square.grid.2x2" : "arrow.right", title: open ? "Mostrar tudo" : "Abrir servidor", action: () => openServerAction(open ? null : f.id) },
      { kind: "divider" },
      { kind: "item", icon: "trash", title: "Apagar servidor…", destructive: true, action: () => setDialog({ kind: "deleteFolder", folder: f }) },
    ];
  };

  // A server picked on the folded rail opens the list beside it (SidebarView: onChange of openServer while folded).
  const opened = (changed: boolean) => { if (changed && !forceRail && useApp.getState().sidebarWidth <= RAIL_WIDTH) setSidebarWidth(SIDEBAR_DEFAULT); };

  return (
    <div className="sidebar">
      <div key={rail ? "rail" : "list"} className={`sidebar-mode${switched.current ? " switched" : ""}`}>
        {rail ? (
          // Folded: the servers alone, now that the narrow column is the servers' (Alex, 14/11: it showed the Bots).
          <ServerRail folderMenu={folderMenu} onDropRow={dropRow} onOpened={opened}>
            <UpdateButton />
            <IconButton icon="square.grid.2x2" label="Conectar aplicativos" size={36} onClick={() => useApp.setState({ showConnectors: true })} />
            <AccountButton />
          </ServerRail>
        ) : (
          <div className="sidebar-split">
            <ServerRail folderMenu={folderMenu} onDropRow={dropRow} />
            <div className="sidebar-list-col">
              <Full bulk={bulk} menuFor={menuFor} folderMenu={folderMenu} onEditServer={(f) => setDialog({ kind: "editServer", folder: f })} />
            </div>
          </div>
        )}
      </div>
      {/* The sheets and dialogs hang on the sidebar whatever its width (the rail's + opened nothing; Alex, 23/10). */}
      {dialog?.kind === "rename" && <RenameDialog dialog={dialog} onClose={() => setDialog(null)} />}
      {dialog?.kind === "deleteBot" && (
        <Confirm title={`Excluir ${dialog.bot.name}?`} message="A conversa e o histórico deste Bot somem. Os arquivos na Biblioteca ficam." confirm="Excluir" destructive
          onCancel={() => setDialog(null)} onConfirm={() => { setDialog(null); void deleteBot(dialog.bot.id); }} />
      )}
      {dialog?.kind === "deleteGroup" && (() => {
        const guest = isGuest(useApp.getState(), dialog.item.id);
        return (
          <Confirm title={guest ? `Sair da equipe ${dialog.item.title}?` : `Excluir a equipe ${dialog.item.title}?`}
            message={guest ? "Você deixa de ver a conversa. Para voltar, só com um convite novo." : "As mensagens da equipe somem. Os Bots e as conversas deles continuam."}
            confirm={guest ? "Sair da equipe" : "Excluir equipe"} destructive
            onCancel={() => setDialog(null)} onConfirm={() => { setDialog(null); void deleteGroup(dialog.item.id); }} />
        );
      })()}
      {dialog?.kind === "deleteFolder" && (
        // It's a conversation underneath: what was said in it goes with it.
        <Confirm title={`Apagar o servidor “${dialog.folder.title ?? ""}”?`} message="Os Bots e os canais dele voltam para Tudo e continuam com as conversas deles. O que estava escrito sobre o projeto some."
          confirm="Apagar servidor" destructive onCancel={() => setDialog(null)} onConfirm={() => { const id = dialog.folder.id; setDialog(null); void deleteGroup(id); }} />
      )}
      {dialog?.kind === "editServer" && <ServerSheet editing={useApp.getState().conversations[dialog.folder.id] ?? dialog.folder} onClose={() => setDialog(null)} />}
      {dialog?.kind === "versions" && <BotVersionsSheet bot={dialog.bot} onClose={() => setDialog(null)} />}
      {showNewBot && <NewBotSheet />}
      <BotEditorHost />
      {showNewFolder && <ServerSheet editing={null} onClose={() => useApp.setState({ showNewFolder: false })} />}
      {showBrainForMany && <BrainForManySheet />}
      {suggest && <SuggestIdeaSheet kind={suggest} onClose={() => useShell.setState({ suggest: null })} />}
    </div>
  );
}

/** "Substituir por outro Bot": the other Bots, one click makes it the main one. */
function replacePrimary(current: BotRow) {
  const others = myBots(useApp.getState()).filter((b) => !b.hidden && b.id !== current.id).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  if (others.length) setTimeout(() => showMenu(others.map((o) => ({ kind: "item", icon: "star", title: `${o.name} vira o principal`, action: () => void setPrimary(o.id) }))), 0);
}

function RenameDialog({ dialog, onClose }: { dialog: Extract<Dialog, { kind: "rename" }>; onClose: () => void }) {
  const [value, setValue] = useState(dialog.value);
  const save = () => {
    const v = oneLine(value);
    onClose();
    if (v) void renameGroup(dialog.item.id, v);
  };
  return (
    <Confirm title="Renomear chat" confirm="Salvar" onCancel={onClose} onConfirm={save}>
      <div style={{ marginTop: 12 }}><TextField value={value} onChange={setValue} placeholder="Nome" autoFocus onEnter={save} /></div>
    </Confirm>
  );
}

// ── the full list ───────────────────────────────────────────────────────────

/** Which rows are on screen now (for the "não lidas" pills): measured on scroll and after each draw. */
function useOnScreen(ref: React.RefObject<HTMLDivElement | null>) {
  const [ids, setIds] = useState<Set<string>>(new Set());
  const measure = () => {
    const box = ref.current;
    if (!box) return;
    const b = box.getBoundingClientRect();
    const next = new Set<string>();
    box.querySelectorAll<HTMLElement>("[data-row-id]").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.bottom > b.top + 4 && r.top < b.bottom - 4) next.add(el.dataset.rowId!);
    });
    setIds((old) => (old.size === next.size && [...next].every((x) => old.has(x)) ? old : next));
  };
  useLayoutEffect(measure);
  return { ids, measure };
}

/** A section's name that folds it (ListSectionLabel): its count when folded, and its "+" on the right (SectionAddButton). */
function SectionHead({ id, title, folded, count, onFold, add, menu, drag }: {
  id: string; title: string; folded: boolean; count: number; onFold: () => void; add?: { label: string; run: () => void }; menu: () => MenuItem[];
  drag?: React.HTMLAttributes<HTMLElement> & { draggable?: boolean };
}) {
  return (
    <div className="section-head" data-pinned={id === "pinned" ? true : undefined}>
      <button type="button" className="list-section" aria-label={folded ? `Mostrar ${title}` : `Esconder ${title}`} aria-expanded={!folded} onClick={onFold} onContextMenu={menuHandler(menu)} {...drag}>
        <span>{title}</span>
        <Icon name="chevron.down" size={9} weight="bold" color="var(--text-subtle)" style={{ transform: folded ? "rotate(-90deg)" : "none", transition: "transform var(--disclose)" }} />
        {folded && count > 0 && <span className="section-count" style={{ marginRight: add ? 28 : 0 }}>{count}</span>}
      </button>
      {add && <button type="button" className="section-add" title={add.label} aria-label={add.label} onClick={add.run}><Icon name="plus" size={13} weight="semibold" /></button>}
    </div>
  );
}

/** A line with a link in it (InlineEmpty). */
const InlineEmpty = ({ text, link, after, run }: { text: string; link?: string; after?: string; run?: () => void }) => (
  <div className="inline-empty">{text}{link && <button type="button" onClick={run}>{link}</button>}{after}</div>
);

function Full({ bulk, menuFor, folderMenu, onEditServer }: {
  bulk: ReturnType<typeof useBulk<string>>; menuFor: (i: SidebarItem) => MenuItem[]; folderMenu: (f: Conversation) => MenuItem[]; onEditServer: (f: Conversation) => void;
}) {
  useShell((s) => s.version);   // the folded sections live on the device
  const dmFilter = useSidebarPrefs((p) => p.dmFilter);
  const s = useApp();
  // Ctrl+Shift+U: só as conversas com algo novo, and back (the Mac's ⇧⌘U): the DMs' Não lidas.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "u") {
        e.preventDefault(); setDMFilter(useSidebarPrefs.getState().dmFilter === "Não lidas" ? "Todos" : "Não lidas");
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  const folded = new Set(shellPref("sidebarFolded"));
  /** Teams opened to show their Bots (⌄ beside the row). */
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setExpanded((e) => { const n = new Set(e); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const fold = (id: string) => { const n = new Set(folded); if (n.has(id)) n.delete(id); else n.add(id); setShellPref("sidebarFolded", [...n].sort()); };
  const signedOut = s.connection.kind === "signedOut";
  const offline = s.connection.kind === "offline" && Object.keys(s.bots).length > 0;
  const main = primaryBot(s)?.id ?? null;
  const sel = s.selectedConversationId;
  const seen = lastSeenAt();
  const hasBots = Object.keys(s.bots).length > 0;
  const server = openServer(s);
  // No server open: the DMs, as the iPhone's tab (Alex, 14/11).
  const dms = !server && !signedOut && hasBots;

  const pinned = dms ? [] : listSections(s).pinned;
  const channels = !dms && hasBots ? channelItems(s) : [];
  const sections = dms ? [] : listRows(s, "Todos");
  const shownSecs = sections.filter((x) => x.items.length || x.folder);
  const empty = !dms && sections.every((x) => !x.items.length && !x.folder) && !channels.length;

  // The pills: unread rows above or below what you see; a Bot waiting on you comes first.
  const listRef = useRef<HTMLDivElement>(null);
  const { ids: onScreen, measure } = useOnScreen(listRef);
  const shownRows = dms ? dmItems(s, dmFilter)
    : [...(folded.has("pinned") ? [] : pinned), ...(folded.has("channels") ? [] : channels), ...sections.filter((x) => !x.title || !folded.has(x.id)).flatMap((x) => x.items)];
  const pillRows: PillRow[] = shownRows.map((x) => ({ id: x.id, pinned: false, unread: x.unread, attention: x.waiting != null }));
  const scrollTo = (target: string, up: boolean) => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(target)}"]`);
    el?.scrollIntoView({ block: up ? "start" : "end", behavior: "smooth" });
  };

  const order = sections.flatMap((x) => x.items).filter((x) => x.kind !== "group").map((x) => x.id);
  const pickedBots = () => bulk.order.filter((id) => bulk.selected.has(id)).map((id) => useApp.getState().conversations[id]?.bot_ids[0]).map((id) => useApp.getState().bots[id ?? ""]).filter((b): b is BotRow => !!b);
  /** Hidden now (out of the list, as the menu's Ocultar); Desfazer shows them again. */
  const hideSelected = () => {
    const bots = pickedBots();
    for (const b of bots) void setHidden(b.id, true);
    bulk.applied({ label: hiddenLabel(bots.length), titles: bots.map((b) => b.name), revert: () => { for (const b of bots) void setHidden(b.id, false); } });
  };
  /** Into a server or out of the one they're in; Desfazer puts each Bot back where it was. */
  const move = (folder: string | null) => {
    const st = useApp.getState();
    const bots = pickedBots();
    const before = new Map(bots.map((b) => [b.id, folderOf(st, b.id)?.id ?? null]));
    for (const b of bots) {
      if (folder) void moveToFolder(b.id, folder);
      else { const from = before.get(b.id); if (from) void removeFromFolder(b.id, from); }
    }
    const name = folder ? st.conversations[folder]?.title ?? "Pasta" : "Sem servidor";
    bulk.applied({ label: movedLabel(bots.length, name), titles: bots.map((b) => b.name), revert: () => {
      for (const b of bots) {
        const back = before.get(b.id);
        if (back) void moveToFolder(b.id, back);
        else { const now = folderOf(useApp.getState(), b.id); if (now) void removeFromFolder(b.id, now.id); }
      }
    } });
  };
  const moveMenu = () => [...folders(s).map((f) => ({ label: f.title ?? "Pasta", run: () => move(f.id) })), { label: "Sem servidor", run: () => move(null) }];

  // Drag a Bot or a channel to another server: onto its section or any of its rows, or onto its tile in the rail.
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  // The section whose name is being dragged: the others make room as it passes over them (Alex, 30/10).
  const draggingSection = useRef<string | null>(null);
  const dropZone = (sec: { id: string; folder?: Conversation }) => ({
    onDragOver: (e: React.DragEvent) => {
      // Moving, not copying: the pointer without the "+" (Alex, 30/10).
      if (e.dataTransfer.types.includes(DRAG_SECTION)) {
        e.preventDefault(); e.dataTransfer.dropEffect = "move";
        if (draggingSection.current && draggingSection.current !== sec.id) placeSection(draggingSection.current, sec.id);
        return;
      }
      if (!e.dataTransfer.types.includes(DRAG_ROW)) return;
      e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dropTarget !== sec.id) setDropTarget(sec.id);
    },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget((t) => (t === sec.id ? null : t)); },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault(); setDropTarget(null);
      // A section's name dropped on another section: they change places.
      const section = e.dataTransfer.getData(DRAG_SECTION);
      draggingSection.current = null;
      if (section) return placeSection(section, sec.id);
      const id = e.dataTransfer.getData(DRAG_ROW); if (id) dropRow(id, sec.folder);
    },
  });
  const drag = (item: SidebarItem) => ({
    draggable: true, onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData(DRAG_ROW, item.id); e.dataTransfer.effectAllowed = "move"; }, onDragEnd: () => setDropTarget(null),
  });
  const row = (item: SidebarItem) => item.kind === "group" && !isFolder(item.conversation) ? (
    // A group conversation is a channel (12/11): # and its name, who spoke last, the count of what's new; on hover its settings.
    <div key={item.id} data-row-id={item.id} {...drag(item)}>
      <ChannelRow item={item} selected={item.id === sel} onOpen={() => select(item.id)} menu={() => menuFor(item)}
        onSettings={() => { select(item.id); useApp.setState({ showPanel: true }); }} />
    </div>
  ) : (
    <div key={item.id} {...drag(item)}>
      <ConversationRow item={item} open={expanded.has(item.id)} onToggle={() => toggle(item.id)} mainId={main} selected={item.id === sel}
        idle={item.id === sel ? null : idleSince(s, item, seen)} menuFor={menuFor} folderMenu={folderMenu} />
    </div>
  );
  const up = unreadPill(pillRows, onScreen, true), down = unreadPill(pillRows, onScreen, false);
  const waiting = waitingForYou(s).length, botCount = myBots(s).filter((b) => !b.hidden).length;

  return (
    <>
      <div className="sidebar-top drag">
        {!signedOut && (
          <div className="row no-drag" style={{ gap: 4, marginLeft: "auto" }}>
            <WaitingCenterButton />
            {/* 32: one size for the round buttons of the top row, here, in the chat's header and in the panel (10/11). */}
            <IconButton icon="magnifyingglass" label="Buscar (Ctrl+K)" size={32} onClick={() => useApp.setState({ showSearch: true })} />
            <IconButton icon="plus" label="Criar" size={32} onClick={openCreate} />
          </div>
        )}
      </div>
      {/* How things stand: "8 Bots · 2 esperando você" (ListSummary). */}
      {!signedOut && (
        <div className="t-small" style={{ padding: "0 20px 8px", color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
          {botCount === 1 ? "1 Bot" : `${botCount} Bots`}
          {waiting > 0 && <> · <span className="semibold" style={{ color: "var(--warning)" }}>{waiting} esperando você</span></>}
        </div>
      )}
      {offline && <InlineError message="Sem conexão com o agente. Tentando de novo…" onRetry={() => void connect()} />}
      {/* A server open: its name and what the project is on top; the list below is only its channels and Bots. */}
      {server && <ServerHeader entry={serverEntry(s, server)} onEdit={() => onEditServer(server)} menu={() => folderMenu(server)} />}
      <div className="sidebar-list-wrap">
        <div ref={listRef} className="sidebar-scroll" onScroll={measure}
          onContextMenu={(e) => { if (!(e.target as HTMLElement).closest("[data-row-id], .section-head, .dm-tile, .dm-pills")) menuHandler(listMenu)(e); }}>
          {dms ? <SidebarDMs menu={menuFor} /> : (
            <BulkList bulk={bulk} order={order} className="sidebar-list">
              {/* Fixados as rows under their own header, as on the iPhone (it was a big card, side by side). */}
              {pinned.length > 0 && (
                <>
                  <SectionHead id="pinned" title="Fixados" folded={folded.has("pinned")} count={pinned.length} onFold={() => fold("pinned")} menu={listMenu} />
                  {!folded.has("pinned") && <div className="col disclosed" style={{ gap: 2 }}>{pinned.map(row)}</div>}
                </>
              )}
              {/* Canais, on top (12/11): folding like the other sections, the empty line inside it, Novo canal as its "+". */}
              {hasBots && (
                <>
                  <SectionHead id="channels" title="Canais" folded={folded.has("channels")} count={channels.length} onFold={() => fold("channels")}
                    add={{ label: "Novo canal", run: newChannel }} menu={() => [{ kind: "item", icon: "number", title: "Novo canal", action: newChannel }]} />
                  {!folded.has("channels") && (
                    <div className="col disclosed" style={{ gap: 2 }}>
                      {!channels.length && <InlineEmpty text="Nenhum canal ainda. " link="Crie um canal" after=" para cada assunto, com os Bots que cuidam dele." run={newChannel} />}
                      {channels.map(row)}
                    </div>
                  )}
                </>
              )}
              {empty && (!server && myBots(s).length
                ? <InlineEmpty text="Nenhuma conversa fora dos servidores. Os Bots e canais de cada servidor ficam nele. " link="Novo Bot" run={newBot} />
                : <div className="row" style={{ gap: 6, padding: "0 8px" }}><Icon name="bot.glyph" size={15} color="var(--text-subtle)" /><InlineEmpty text="Nenhum Bot ainda. " link="Crie o primeiro" after=" e diga o que ele faz por você." run={newBot} /></div>)}
              {shownSecs.map((sec) => {
                const botsSection = sec.id === "all" || sec.id === "server-bots";
                return (
                  <div key={sec.id} className={`col${dropTarget === sec.id ? " list-drop" : ""}`} style={{ gap: 2 }} {...dropZone(sec)}>
                    {sec.title && (
                      <SectionHead id={sec.id} title={sec.title} folded={folded.has(sec.id)} count={sec.items.length} onFold={() => fold(sec.id)}
                        add={botsSection ? { label: "Novo Bot", run: newBot } : undefined} menu={() => (sec.folder ? folderMenu(sec.folder) : listMenu())}
                        drag={{ draggable: true, onDragStart: (e) => { draggingSection.current = sec.id; e.dataTransfer.setData(DRAG_SECTION, sec.id); e.dataTransfer.effectAllowed = "move"; },
                          onDragEnd: () => { draggingSection.current = null; } }} />
                    )}
                    {(!sec.title || !folded.has(sec.id)) && (
                      // a box of its own (same column, same gap) so the rows fade in together when the section opens
                      <div className="col disclosed" style={{ gap: 2 }}>
                        {sec.folder && !sec.items.length && (
                          <InlineEmpty text="Nenhum Bot aqui. Arraste um Bot para cá ou " link="crie um Bot neste servidor" after="." run={() => useApp.setState({ newBotFolder: sec.folder!.id, showNewBot: true })} />
                        )}
                        {sec.items.map((item) => item.kind === "group" ? row(item) : (
                          <BulkRow key={item.id} id={item.id} bulk={bulk} label={item.title} hoverCircle={false}>{row(item)}</BulkRow>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </BulkList>
          )}
        </div>
        {up && <UnreadPill pill={up} up onClick={() => scrollTo(up.target, true)} />}
        {down && <UnreadPill pill={down} onClick={() => scrollTo(down.target, false)} />}
      </div>
      {(bulk.active || bulk.batch || bulk.failure) && (
        <div className="sidebar-bulk col">
          <UndoStackToast bulk={bulk} />
          {bulk.active && (
            <>
              <BulkHeader bulk={bulk} title="Bots" count={0} />
              <BulkActionBar bulk={bulk} actions={[
                { title: "Mover para…", menu: moveMenu() },
                { title: `Ocultar ${bulk.selected.size}`, role: "primary", run: hideSelected },
              ]} />
            </>
          )}
        </div>
      )}
      <div className="sidebar-bottom">
        <AccountButton />
        <ConnectAppsButton width={s.sidebarWidth} />
        <span className="update-slot"><UpdateButton /></span>
      </div>
    </>
  );
}

function UnreadPill({ pill, up, onClick }: { pill: NonNullable<ReturnType<typeof unreadPill>>; up?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`unread-pill${up ? " up" : " down"}${pill.attention ? " attention" : ""}`} aria-label={pill.a11y} onClick={onClick}>
      <Icon name={up ? "chevron.up" : "chevron.down"} size={10} weight="bold" color="currentColor" />
      {pill.label}
    </button>
  );
}

/** One row of the list; a team opens in place to show its tables and Bots. */
function ConversationRow({ item, open, onToggle, mainId, selected, idle, menuFor, folderMenu }: {
  item: SidebarItem; open: boolean; onToggle: () => void; mainId: string | null; selected: boolean; idle: number | null;
  menuFor: (i: SidebarItem) => MenuItem[]; folderMenu: (f: Conversation) => MenuItem[];
}) {
  const s = useApp();
  const c = item.conversation;
  const team = isContainer(c);
  const folder = isFolder(c);
  const group = item.kind === "group";
  const bot = item.bots[0];
  const logo = !group && bot ? modelLogo(s, bot) : null;
  const face = group ? groupFace(s, item.id) : null;
  return (
    <div className="col" style={{ gap: 2, flexShrink: 0 }} data-row-id={item.id}>
      <div className="conv-row-wrap">
        {/* A folder isn't a chat: a click opens or closes it. */}
        <BotRowView item={item} selected={selected} menu={() => (folder ? folderMenu(c) : menuFor(item))} onOpen={() => (folder ? onToggle() : select(item.id))}
          members={group ? (team ? teamAvatar(s, c) : item.bots) : []} person={face?.name ?? myName(s)} photo={group ? face?.photo ?? myPhoto(s) : bot?.avatar_url ?? null}
          personFirst={!!face} unread={item.unread}
          waiting={item.waiting} crowned={!group && !!bot && bot.id === mainId}
          leads={!group && !!bot && leadsTeam(s, bot.id)} arriving={!group && !!bot && isArriving(s, bot.id)} idle={idle}
          accessory={logo && bot ? (
            // A click on the logo: this Bot's brain menu, right there.
            <button type="button" className="brain-logo" title={`${logo.name} · clique para trocar`} aria-label={`Cérebro: ${logo.name}. Trocar`}
              onClick={(e) => { e.stopPropagation(); showMenu(brainMenuItems(bot)); }}>
              <AppLogo domain={logo.domain} size={14} fallback="cpu" />
            </button>
          ) : null} />
      </div>
    </div>
  );
}

/**
 * One row (BotKitUI BotRow): avatar, name with its role and brain, then what it's doing in green while it works, what
 * it wants from you in amber, or the last message (botd's one italic line for several unread); unread dot.
 */
function BotRowView({ item, selected, menu, onOpen, members, person, photo, personFirst, unread, waiting, crowned, leads, arriving, idle, accessory }: {
  item: SidebarItem; selected: boolean; menu: () => MenuItem[]; onOpen: () => void; members: BotRow[]; person: string; photo: string | null; personFirst: boolean;
  unread: boolean; waiting: string | null; crowned: boolean; leads: boolean; arriving: boolean; idle: number | null; accessory: React.ReactNode;
}) {
  const [hover, setHover] = useState(false);
  const bot = item.bots[0];
  const tag = item.kind === "direct" ? bot?.label?.trim() : null;
  const working = item.working && !waiting;
  const summary = item.summarized && !waiting && !item.working;
  return (
    <div role="button" tabIndex={0} aria-pressed={selected} className={`bot-row${selected ? " selected" : ""}`} onClick={onOpen}
      onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onContextMenu={menuHandler(menu)}>
      {members.length > 1 || personFirst
        ? <GroupAvatar members={members} person={person} personPhoto={personFirst ? photo : null} personFirst={personFirst} size={36} working={item.working}
            idleSince={selected ? null : idle} cutout={selected ? "var(--surface-hover)" : hover ? "var(--surface-2)" : "var(--sidebar)"} />
        : bot && (
          <span className="avatar">
            {/* A click wakes it, not the pointer passing by (Alex, 22/10). */}
            <BotAvatar seed={bot.avatar_seed} size={36} photo={item.kind === "group" ? null : bot.avatar_url} working={item.working} follow={{ when: hover }}
              crowned={crowned} arriving={arriving} idleSince={selected ? null : idle} />
            {leads && !item.working && !arriving && !waiting && <LeaderBadge size={13} />}
          </span>
        )}
      <div className="grow col" style={{ gap: 1, textAlign: "left" }}>
        <div className="row" style={{ gap: 4, minWidth: 0 }}>
          <span className="t-body semibold one-line" style={{ flexShrink: 1 }}>{item.title}</span>
          {tag && <RoleTag label={tag} />}
          {accessory}
        </div>
        <span className={`t-small one-line${working ? " shimmer" : ""}`}
          style={waiting ? { color: "var(--warning)", fontWeight: 500 } : working ? { color: "var(--success)", fontWeight: 500 } : { color: "var(--text-muted)" }}>
          {summary && <Icon name="text.line.first.and.arrowtriangle.forward" size={11} color="var(--text-muted)" style={{ verticalAlign: -1, marginRight: 4 }} />}
          {summary ? <i>{item.preview}</i> : waiting ?? item.preview}
        </span>
      </div>
      {waiting && <span aria-label="Esperando você"><Icon name="hand.raised.fill" size={11} color="var(--warning)" /></span>}
      {item.pinned && !unread && <span aria-label="Fixada"><Icon name="pin.fill" size={10} color="var(--text-subtle)" /></span>}
      {unread && <span className="unread-dot" aria-label="Não lida" />}
    </div>
  );
}

// ── the bottom row ──────────────────────────────────────────────────────────

/** You, at the bottom: a menu with your usage (advanced mode), support, Configurações and Sair. It lifts under the pointer and presses in when clicked. */
function AccountButton() {
  const person = useApp((s) => myName(s)), personPhoto = useApp((s) => myPhoto(s));
  const open = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const month = Date.now() - 30 * 86_400_000;
    const tasks = Object.values(useApp.getState().runs).filter((x) => Date.parse(x.created_at) > month).length;
    // Uso is for the advanced mode (Ajustes › Geral); the rest is for everyone.
    const usage: MenuItem[] = advancedMode()
      ? [{ kind: "detail", icon: "chart.bar", title: "Uso", value: `${tasks} tarefa${tasks === 1 ? "" : "s"} no mês`, action: () => useApp.setState({ settingsPage: "Uso", showSettings: true }) }]
      : [];
    showMenu([
      ...usage,
      { kind: "item", icon: "iphone", title: "Bots no iPhone", action: () => useApp.setState({ showPhoneQR: true }) },
      { kind: "submenu", icon: "questionmark.circle", title: "Suporte", items: [
        { kind: "item", icon: "book", title: "Central de ajuda", action: () => void native.files.openExternal(SITE + "ajuda.html") },
        { kind: "item", icon: "bubble.left", title: "Enviar feedback", action: () => useShell.setState({ suggest: "feedback" }) },
        { kind: "item", icon: "lightbulb", title: "Sugerir uma ideia", action: () => useShell.setState({ suggest: "idea" }) },
        { kind: "item", icon: "info.circle", title: "Sobre o Bots", action: () => useApp.setState({ showAbout: true }) },
      ] },
      { kind: "item", icon: "gearshape", title: "Configurações", action: () => useApp.setState({ showSettings: true }) },
      { kind: "divider" },
      { kind: "item", icon: "rectangle.portrait.and.arrow.right", title: "Sair", action: () => void signOut() },
    ], { x: r.left, y: r.top - 8 });
  };
  return (
    <button type="button" className="account-btn" title="Sua conta" aria-label="Sua conta" onClick={open}>
      <PersonAvatar name={person} size={36} photo={personPhoto} />
    </button>
  );
}

/** "Conectar aplicativos", with a showcase of what you can connect: two logos at the default width, one more every ~22 px wider. */
function ConnectAppsButton({ width }: { width: number }) {
  const connectors = useApp((s) => s.connectors);
  const enabled = Object.values(connectors).filter((c) => c.status === "connected").map((c) => c.display_name);
  const count = logoCount(width);
  const [hover, setHover] = useState(false);
  return (
    <button type="button" className="connect-apps" title={enabled.length ? enabled.join(", ") : "Conecte seus apps aos Bots"}
      aria-label={enabled.length ? `Conectar aplicativos, ${enabled.length} conectado${enabled.length === 1 ? "" : "s"}` : "Conectar aplicativos"}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onClick={() => useApp.setState({ showConnectors: true })}>
      <span className="one-line" style={{ font: "500 13px/19px var(--font-sans)" }}>Conectar aplicativos</span>
      <span className="logo-fan" style={{ gap: hover ? 1 : 0, width: count * 18 - Math.max(count - 1, 0) * 4 }}>
        {SHOWCASE.slice(0, count).map((d, i) => {
          const mid = (count - 1) / 2, k = mid ? (i - mid) / mid : -0.8;
          return <span key={d} className="logo-tile" style={{ transform: hover ? `rotate(${k * 10}deg) translateY(-1px)` : "none", marginLeft: i ? -4 : 0, zIndex: i }}><AppLogo domain={d} size={15} /></span>;
        })}
      </span>
    </button>
  );
}

export { HOST, FILE_MANAGER };
