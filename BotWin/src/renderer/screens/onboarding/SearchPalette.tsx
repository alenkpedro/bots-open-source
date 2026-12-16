// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ctrl+K (SearchPalette.swift, spec/screens-2.md §18). One list for everything: your Bots and
// groups, files, routines, messages that mention the words, and actions (new Bot, new group, theme,
// the computer). Arrows move, Return opens, Esc closes, Tab moves to the next filter.
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  useApp, openBot, select, directConversation, requestLocalExecution, setAppearance,
  LOCAL_EXECUTION_MODES, myName, myPhoto, type AppState,
} from "../../lib/store.ts";
import { members, groupTitle, searchBots, primaryBot, sidebar } from "../../lib/derive.ts";
import { loadRecentSearches, saveRecentSearch, recentFiles, recentChats } from "../../lib/searchExtra.ts";
import { channelDisplay } from "../../lib/waitingCenter.ts";
import { hueIndex } from "../../lib/mascot.ts";
import { HUES, useHueInk } from "../../ui/Mascot.tsx";
import { searchKey } from "../../lib/rules.ts";
import { relative } from "../../lib/text.ts";
import { native, HOST } from "../../lib/native.ts";
import type { BotRow, FileRow } from "../../lib/models.ts";
import { BotAvatar, GroupAvatar } from "../../ui/Avatar.tsx";
import { Button, useEscape } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { openFile } from "../conversation/Cards.tsx";
import "./onboarding.css";

const FILTERS = ["Tudo", "Mensagens", "Bots", "Equipes", "Arquivos", "Rotinas"] as const;
type Filter = (typeof FILTERS)[number];

type ItemIcon = { kind: "bot"; bot: BotRow } | { kind: "group"; members: BotRow[] } | { kind: "symbol"; name: string } | { kind: "ask"; bot: BotRow };
type Item = {
  id: string; title: string; subtitle: string; icon: ItemIcon; checked?: boolean; run: () => void;
  /** The group it's listed under before you type ("Buscas recentes"); a header shows where it changes. */
  section?: string;
  /** A recent search: it fills the field instead of closing the palette. */
  refills?: boolean;
};

const APPEARANCES = [
  { id: "system", label: "sistema", symbol: "circle.lefthalf.filled" },
  { id: "light", label: "claro", symbol: "sun.max" },
  { id: "dark", label: "escuro", symbol: "moon" },
] as const;

/** The part of a message around the words you looked for. */
export function snippet(body: string, q: string): string {
  const flat = body.replaceAll("\n", " ");
  const at = flat.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return flat.slice(0, 90);
  const start = Math.max(0, at - 30);
  return (start > 0 ? "…" : "") + flat.slice(start, start + 90);
}

const isAwake = (v: unknown) => v === "awake" || (typeof v === "object" && v !== null && (v as { phase?: unknown }).phase === "awake");

/**
 * Before you type (14/11, as the iPhone's Buscar): ask your main Bot, the last searches, the newest files, then the
 * conversations you opened last. The arrows and Enter go through them like any result.
 */
function suggestions(s: AppState, recent: string[], setQuery: (q: string) => void): Item[] {
  const out: Item[] = [];
  const main = primaryBot(s);
  const chat = main ? directConversation(main.id) : null;
  if (main && chat) {
    out.push({ id: "ask", title: `Perguntar ao ${main.name}`, subtitle: "Pergunte o que quiser, numa conversa só com ele.", icon: { kind: "ask", bot: main }, run: () => select(chat.id) });
  }
  for (const q of recent.slice(0, 3)) {
    out.push({ id: `recent-${q}`, title: q, subtitle: "", icon: { kind: "symbol", name: "clock.arrow.circlepath" }, section: "Buscas recentes", refills: true, run: () => setQuery(q) });
  }
  for (const f of recentFiles(Object.values(s.files))) {
    const owner = (f.bot_id && s.bots[f.bot_id]?.name) || "Você";
    out.push({ id: `file-${f.id}`, title: f.name, subtitle: `${owner} · ${relative(f.created_at)}`, icon: { kind: "symbol", name: "doc" }, section: "Arquivos recentes", run: () => void openFile(f) });
  }
  for (const item of recentChats(sidebar(s))) {
    const group = item.kind === "group";
    const line = (item.waiting ?? item.preview).replace(/\n/g, " ").trim();
    const title = group ? `# ${item.conversation.title ? channelDisplay(item.conversation.title) : item.title}` : item.title;
    out.push({ id: `chat-${item.id}`, title, subtitle: line || (group ? "Canal" : item.bots[0]?.label || "Bot"),
      icon: group ? { kind: "group", members: item.bots } : { kind: "bot", bot: item.bots[0] }, section: "Conversas recentes", run: () => select(item.id) });
  }
  return out;
}

function buildItems(s: AppState, query: string, filter: Filter, computerAwake: boolean): Item[] {
  const q = query.trim().toLowerCase();
  // Accents, hyphens and spaces don't matter: "vice" finds "Vice-Chefe".
  const key = searchKey(q);
  const match = (t: string | null | undefined) => !q || (!!key && searchKey(t ?? "").includes(key)) || (t ?? "").toLowerCase().includes(q);
  const out: Item[] = [];
  const all = filter === "Tudo";

  if (all || filter === "Bots") {
    // By name first (starting with it, then containing it), then role or job.
    for (const bot of searchBots(s, q)) {
      out.push({ id: `bot-${bot.id}`, title: bot.name, subtitle: bot.description || (bot.hidden ? "Bot oculto" : "Bot"), icon: { kind: "bot", bot }, run: () => openBot(bot.id) });
    }
  }
  if (all || filter === "Equipes") {
    for (const conv of Object.values(s.conversations)) {
      if (conv.kind !== "group") continue;
      const ms = members(s, conv), title = groupTitle(s, conv);
      if (match(title)) out.push({ id: `group-${conv.id}`, title, subtitle: "Equipe", icon: { kind: "group", members: ms }, run: () => select(conv.id) });
    }
  }
  if ((all && q) || filter === "Arquivos") {
    for (const f of Object.values(s.files).sort((a, b) => (a.created_at > b.created_at ? -1 : a.created_at < b.created_at ? 1 : 0))) {
      if (!match(f.name)) continue;
      const owner = (f.bot_id && s.bots[f.bot_id]?.name) || "Você";
      const file: FileRow = f;
      out.push({ id: `file-${f.id}`, title: f.name, subtitle: `Arquivo · ${owner} · ${relative(f.created_at)}`, icon: { kind: "symbol", name: "doc" }, run: () => void openFile(file) });
      if (out.length > 60) break;
    }
  }
  if ((all && q) || filter === "Rotinas") {
    for (const r of Object.values(s.routines).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (!(match(r.name) || match(r.instructions))) continue;
      const bot = s.bots[r.bot_id];
      out.push({
        id: `routine-${r.id}`, title: r.name, subtitle: `Rotina · ${bot?.name ?? "Bot"} · ${r.enabled ? "ligada" : "pausada"}`, icon: { kind: "symbol", name: "clock.arrow.circlepath" },
        run: () => { const c = directConversation(r.bot_id); if (c) { select(c.id); useApp.setState({ showPanel: true }); } },
      });
    }
  }
  if (!(all || filter === "Mensagens")) return out;

  if (all) {
    const actions: Item[] = [
      { id: "new-bot", title: "Novo Bot", subtitle: "Ações", icon: { kind: "symbol", name: "plus" }, run: () => useApp.setState({ showNewBot: true }) },
      { id: "new-group", title: "Novo canal", subtitle: "Ações", icon: { kind: "symbol", name: "number" }, run: () => useApp.setState({ newGroupFolder: s.focusFolder, showNewGroup: true, newGroupChannel: true }) },
      { id: "connectors", title: "Conectar apps", subtitle: "Ações", icon: { kind: "symbol", name: "puzzlepiece.extension" }, run: () => useApp.setState({ showConnectors: true }) },
      {
        id: "computer", title: computerAwake ? "Computador: pôr para dormir" : "Computador: ligar", subtitle: "Computador dos Bots", icon: { kind: "symbol", name: "desktopcomputer" },
        run: () => { native.call(computerAwake ? "computer:sleep" : "computer:wake").catch(() => {}); },
      },
      ...LOCAL_EXECUTION_MODES.map((m): Item => ({
        id: `exec-${m.id}`, title: `Comandos no ${HOST}: ${m.title}`, subtitle: "Computador", icon: { kind: "symbol", name: "terminal" },
        checked: s.localExecution === m.id, run: () => requestLocalExecution(m.id),
      })),
      ...APPEARANCES.map((a): Item => ({
        id: `theme-${a.id}`, title: `Tema: ${a.label}`, subtitle: "Aparência", icon: { kind: "symbol", name: a.symbol },
        checked: s.appearance === a.id, run: () => void setAppearance(a.id),
      })),
    ];
    out.push(...actions.filter((a) => match(a.title) || match(a.subtitle)));
  }
  // Messages: only when there's something to look for.
  if (q.length >= 2) {
    const hits = Object.values(s.messages)
      .filter((m) => (m.kind === "text" || m.kind === "handoff") && m.payload?.hidden == null && m.body.toLowerCase().includes(q))
      .sort((a, b) => (a.created_at > b.created_at ? -1 : a.created_at < b.created_at ? 1 : 0))
      .slice(0, 12);
    for (const m of hits) {
      const conv = s.conversations[m.conversation_id];
      if (!conv) continue;
      const who = m.author_kind === "user" ? "Você" : (m.author_bot_id && s.bots[m.author_bot_id]?.name) || "Bot";
      const place = conv.kind === "group" ? groupTitle(s, conv) : (conv.bot_ids[0] && s.bots[conv.bot_ids[0]]?.name) || "";
      out.push({ id: `msg-${m.id}`, title: snippet(m.body, q), subtitle: `${who} em ${place} · ${relative(m.created_at)}`, icon: { kind: "symbol", name: "text.bubble" }, run: () => select(conv.id) });
    }
  }
  return out;
}

export function SearchPalette() {
  const s = useApp();
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState(0);
  const [filter, setFilter] = useState<Filter>("Tudo");
  const [awake, setAwake] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const close = () => useApp.setState({ showSearch: false });
  useEscape(close);

  useEffect(() => {
    input.current?.focus();
    native.call<unknown>("computer:state").then((v) => setAwake(isAwake(v))).catch(() => {});
  }, []);

  const [recent] = useState(loadRecentSearches);
  const items = useMemo(() => (!query.trim() && filter === "Tudo" ? suggestions(s, recent, (q) => { setQuery(q); setSelection(0); input.current?.focus(); })
    : buildItems(s, query, filter, awake)),
    [s.version, s.bots, s.conversations, s.files, s.routines, s.messages, s.localExecution, s.appearance, query, filter, awake, recent]);

  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>(`[data-index="${selection}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [selection]);

  const run = (i: number) => {
    const item = items[i];
    if (!item) return;
    if (item.refills) { item.run(); return; }
    saveRecentSearch(query);
    close();
    item.run();
  };
  const pick = (f: Filter) => { setFilter(f); setSelection(0); input.current?.focus(); };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSelection((v) => Math.min(v + 1, Math.max(items.length - 1, 0))); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSelection((v) => Math.max(v - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); run(selection); }
    else if (e.key === "Tab") { e.preventDefault(); pick(FILTERS[(FILTERS.indexOf(filter) + (e.shiftKey ? FILTERS.length - 1 : 1)) % FILTERS.length]); }
  };

  const icon = (it: Item): ReactNode => {
    switch (it.icon.kind) {
      case "bot": return <BotAvatar seed={it.icon.bot.avatar_seed} size={26} photo={it.icon.bot.avatar_url} />;
      case "group": return <GroupAvatar members={it.icon.members} person={myName(s)} personPhoto={myPhoto(s)} size={26} cutout="var(--surface)" />;
      case "ask": return <BotAvatar seed={it.icon.bot.avatar_seed} size={26} photo={it.icon.bot.avatar_url} />;
      default: return <span className="search-symbol"><Icon name={it.icon.name} size={15} color="var(--text-muted)" /></span>;
    }
  };

  return createPortal(
    <div className="search-dim" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="search-card" role="dialog" aria-label="Buscar">
        <div className="search-field row">
          <Icon name="magnifyingglass" size={15} color="var(--text-muted)" />
          <input ref={input} value={query} placeholder="Buscar" spellCheck={false}
            onChange={(e) => { setQuery(e.target.value); setSelection(0); }} onKeyDown={onKey} />
        </div>
        <div className="search-filters row">
          {FILTERS.map((f) => (
            <Button key={f} size="sm" variant={filter === f ? "secondary" : "ghost"} onClick={() => pick(f)}>
              <span aria-selected={filter === f}>{f}</span>
            </Button>
          ))}
        </div>
        <div className="search-divider" />
        <div className="search-list" ref={list}>
          {items.map((it, i) => (
            <Fragment key={it.id}>
              {it.section && (i === 0 || items[i - 1].section !== it.section) && <div className="search-section t-small" role="heading" aria-level={3}>{it.section}</div>}
              {it.icon.kind === "ask" ? <AskRow it={it} bot={it.icon.bot} selected={i === selection} index={i} hover={() => { if (selection !== i) setSelection(i); }} run={() => run(i)} /> : (
                <div data-index={i} role="button" aria-selected={i === selection}
                  className={`search-row row${it.subtitle ? "" : " short"}${i === selection ? " on" : ""}`}
                  onMouseMove={() => { if (selection !== i) setSelection(i); }} onClick={() => run(i)}>
                  {icon(it)}
                  <div className="col grow" style={{ gap: 1, minWidth: 0 }}>
                    <div className="t-body one-line" style={{ color: "var(--text)" }}>{it.title}</div>
                    {it.subtitle && <div className="t-small muted one-line">{it.subtitle}</div>}
                  </div>
                  {it.checked && <Icon name="checkmark" size={14} color="var(--text-muted)" />}
                </div>
              )}
            </Fragment>
          ))}
          {items.length === 0 && <div className="t-small subtle search-empty">Nada encontrado</div>}
        </div>
      </div>
    </div>, document.body);
}

/** The one thing only Bots has here leads: a block in the main Bot's colour (the iPhone's, 14/11). */
function AskRow({ it, bot, selected, index, hover, run }: { it: Item; bot: BotRow; selected: boolean; index: number; hover: () => void; run: () => void }) {
  const dark = useApp((s) => s.dark);
  const i = hueIndex(bot.avatar_seed);
  const ink = useHueInk(dark)[i];
  return (
    <div data-index={index} role="button" aria-selected={selected} className="search-ask row" onMouseMove={hover} onClick={run}
      style={{ background: `color-mix(in srgb, ${HUES[i]} ${selected ? 20 : 12}%, transparent)` }}>
      <BotAvatar seed={bot.avatar_seed} size={32} photo={bot.avatar_url} />
      <div className="col grow" style={{ gap: 1, minWidth: 0 }}>
        <div className="t-body semibold one-line" style={{ color: "var(--text)" }}>{it.title}</div>
        <div className="t-small muted one-line">{it.subtitle}</div>
      </div>
      <Icon name="arrow.up.right" size={12} weight="semibold" color={ink} />
    </div>
  );
}
