// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The team's panel, like a Bot's (Groups.swift GroupPanel, GroupEditor.swift, 1.2): the faces (a colleague in
// front in a group with colleagues), pills under the name (people, the leader or how many Bots, how it's
// doing), four actions (Adicionar Bot, Convidar, Quadro or Regras, Editar; none in someone else's group), then
// Info / Documentos / Links / Mídia. Info lists people and Bots in one list (Alex, 23/10), how they work
// (rules, leader and roles) and the board and notes; each part opens in a window with Pronto.
import { useEffect, useRef, useState } from "react";
import { useApp, useDerived, renameGroup, addGroupMember, removeGroupMember, deleteGroup, select, directConversation, myName, myPhoto, GROUP_LIMITS } from "../../lib/store.ts";
import { isTeam, type BotRow, type Conversation } from "../../lib/models.ts";
import { members as membersOf, groupTitle, activeRun, teamItemsOf, lessons, lessonsNote, role, group, isGuest, people, groupFace, botOwnerTag, canBringBots, canTakeOut, myBots, replies } from "../../lib/derive.ts";
import { HUES } from "../../ui/Mascot.tsx";
import { hueIndex } from "../../lib/mascot.ts";
import { topic, topicsIn } from "../../lib/topics.ts";
import { NewTopicSheet } from "../conversation/Topics.tsx";
import { personLabel, roleTag, canInvite, groupPerson, SHARED_GROUP_MAX_BOTS, type GroupPerson } from "../../lib/groups.ts";
import { groupStateLine, groupFooter, memberLine, memberSubtitle, groupNameHint } from "../../lib/panelExtra.ts";
import { Confirm, FloatingField, Popover } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar, GroupAvatar, PersonAvatar } from "../../ui/Avatar.tsx";
import { PanelAction, PanelFiles, PanelGroup, PanelPill, PanelRow, PanelSheet, PanelTabs, SheetGroup, SheetRow, SheetTile, GROUP_TABS, useWidth, type PanelTab } from "./PanelParts.tsx";
import { SearchPicker } from "../../ui/Picker.tsx";
import { botItems, botSectionOrder } from "../../lib/picker.ts";
import { GroupRules, NoteEditor, TeamBoard, TeamKnowledge, TeamSetup } from "./TeamViews.tsx";
import { GroupPeopleSection } from "./GroupPeople.tsx";

type Part = "edit" | "members" | "rules" | "team" | "board" | "notes" | "people" | "newTopic" | "lessons";

const openChat = (b: BotRow) => { const d = directConversation(b.id); if (d) select(d.id); };

export function GroupPanel({ conversationId }: { conversationId: string }) {
  const c = useApp((s) => s.conversations[conversationId]);
  return c ? <GroupInfoView key={conversationId} c={c} /> : null;
}

function GroupInfoView({ c }: { c: Conversation }) {
  const conversationId = c.id;
  const all = useDerived((s) => membersOf(s, c));
  const title = useApp((s) => groupTitle(s, c));
  const face = useDerived((s) => groupFace(s, c.id));
  const person = useApp((s) => myName(s)), photo = useApp((s) => myPhoto(s));
  const guest = useApp((s) => isGuest(s, c.id));
  const g = useApp((s) => group(s, c.id));
  const me = useApp((s) => s.me);
  const folks = useDerived((s) => people(s, c.id));
  const bring = useApp((s) => canBringBots(s, c.id));
  const workingIds = useDerived((s) => c.bot_ids.filter((id) => !!activeRun(s, id, c.id)));
  const tasks = useDerived((s) => teamItemsOf(s, c.id, "task"));
  const notes = useApp((s) => teamItemsOf(s, c.id, "note").length);
  const leaderName = useApp((s) => (c.leader_bot_id ? s.bots[c.leader_bot_id]?.name ?? null : null));
  const [tab, setTab] = useState<PanelTab>("info");
  const [part, setPart] = useState<Part | null>(null);
  const learned = useDerived((s) => lessons(s, c.id));
  const lessonNote = useApp((s) => lessonsNote(s, c.id));
  const topicRoots = useDerived((s) => topicsIn(s, c.id));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [ref, width] = useWidth<HTMLDivElement>();
  useEffect(() => { setTab("info"); setPart(null); }, [conversationId]);

  const team = isTeam(c);
  const list = c.leader_bot_id ? [...all.filter((b) => b.id === c.leader_bot_id), ...all.filter((b) => b.id !== c.leader_bot_id)] : all;
  const open = tasks.filter((t) => t.status !== "done").length;
  const working = workingIds.length;
  const rules = c.team?.rules?.trim() ?? "";
  const mayInvite = g ? canInvite(groupPerson(g, me)) : !guest;

  return (
    <div className="panel-scroll" ref={ref}>
      <div className="panel-column">
        <div className="col hero-band" style={{ alignItems: "center", "--hue": list[0] ? HUES[hueIndex(list[0].avatar_seed)] : "var(--text-subtle)" } as React.CSSProperties}>
          <div style={{ marginBottom: 8 }}>
            <GroupAvatar members={list} person={face?.name ?? person} personPhoto={face?.photo ?? photo} size={72} personFirst={face != null} />
          </div>
          <div className="panel-name" title="Clique duas vezes para renomear" onDoubleClick={() => setPart("edit")}>{title}</div>
          {/* Pills under the name, like a Bot's panel (Alex, 23/10): who's in it, its leader, and how it's doing. */}
          <div className="row panel-pills">
            {folks.length > 1 && <PanelPill><Icon name="person.2.fill" size={10} weight="semibold" color="var(--text-muted)" /><span className="t-caption one-line">{folks.length} pessoas</span></PanelPill>}
            {leaderName ? <PanelPill><Icon name="crown.fill" size={10} weight="semibold" color="var(--text-muted)" /><span className="t-caption one-line">Líder {leaderName}</span></PanelPill>
              : <PanelPill><Icon name="cpu" size={10} weight="semibold" color="var(--text-muted)" /><span className="t-caption one-line">{c.bot_ids.length} {c.bot_ids.length === 1 ? "Bot" : "Bots"}</span></PanelPill>}
            <PanelPill>
              <span className="state-dot" style={{ background: working > 0 ? "var(--success)" : "var(--text-subtle)" }} />
              <span className="t-caption one-line">{groupStateLine(working, open, team)}</span>
            </PanelPill>
          </div>
        </div>
        {/* Someone else's group (with colleagues): its Bots and settings are the owner's. */}
        {!guest && (
          <div className="panel-actions">
            {team ? <PanelAction title="Quadro" icon="rectangle.split.3x1" onClick={() => setPart("board")} />
              : <PanelAction title="Regras" icon="list.bullet.rectangle" onClick={() => setPart("rules")} />}
            <PanelAction title="Editar" icon="pencil" onClick={() => setPart("edit")} />
          </div>
        )}
        <PanelTabs tabs={GROUP_TABS} value={tab} onChange={setTab} width={width} />
        {tab !== "info" ? <PanelFiles kind={tab} conversationId={c.id} name={title} /> : (
          <div className="col" style={{ gap: 16 }}>
            {/* People and Bots in one list (Alex, 23/10): who's here, whoever they are. */}
            <PanelGroup title="Membros">
              {g && folks.map((p) => <PersonRow key={p.userId} p={p} label={personLabel(g, p.userId, me)} photo={p.userId === me ? photo : p.photo} onClick={() => setPart("people")} />)}
              {list.map((b) => <MemberRow key={b.id} b={b} c={c} working={workingIds.includes(b.id)} />)}
              {/* Adding and inviting live here, not also in the buttons on top, where they competed with Quadro and Editar (Alex, 28/10). */}
              {mayInvite && (
                <PanelRow icon="person.2.fill" title="Convidar pessoas" detail={g ? null : "Colegas com conta no Bots conversam aqui com os seus Bots."} tint="var(--link)" onClick={() => setPart("people")} />
              )}
              {bring && <PanelRow icon="person.badge.plus" title={guest ? "Adicionar meus Bots" : "Adicionar ou tirar Bots"} tint="var(--link)" onClick={() => setPart("members")} />}
            </PanelGroup>
            {!guest && (
              <PanelGroup title="Como trabalham">
                <PanelRow icon="list.bullet.rectangle" title="Regras da equipe" detail={rules || null} value={rules ? null : "Nenhuma"} chevron onClick={() => setPart("rules")} />
                <PanelRow icon="crown.fill" title="Líder e cargos" detail={c.leader_bot_id ? null : "Opcional: um líder coordena e cada Bot ganha um cargo."}
                  value={leaderName} chevron onClick={() => setPart("team")} />
                {/* What the team learned from its mistakes: read and fixed by hand (Alex, 28/10). */}
                {team && learned.length > 0 && <PanelRow icon="lightbulb" title="Lições" detail={learned.at(-1) ?? null} value={String(learned.length)} chevron onClick={() => setPart("lessons")} />}
              </PanelGroup>
            )}
            {/* Projects inside the team, each with its own sessions and approvals (Topics.tsx). */}
            {!guest && (
              <PanelGroup title="Tópicos">
                {topicRoots.slice(0, 6).map((root) => {
                  const t = topic(root);
                  const n = replies(useApp.getState(), root.id).length;
                  return <PanelRow key={root.id} icon={t?.open === false ? "checkmark.circle" : "number"} title={t?.title ?? "Tópico"}
                    value={t?.open === false ? "Fechado" : n > 0 ? String(n) : null} chevron onClick={() => useApp.setState({ openThreadMessageId: root.id, showPanel: true })} />;
                })}
                <PanelRow icon="plus" title="Novo tópico" detail={topicRoots.length ? null : "Um projeto dentro da equipe, com sessões e aprovações só dele."} tint="var(--link)" onClick={() => setPart("newTopic")} />
              </PanelGroup>
            )}
            {team && (
              <PanelGroup title="Trabalho">
                <PanelRow icon="rectangle.split.3x1" title="Quadro de tarefas" value={open > 0 ? `${open} ${open === 1 ? "aberta" : "abertas"}` : null} chevron onClick={() => setPart("board")} />
                <PanelRow icon="books.vertical.fill" title="Base de conhecimento" value={notes > 0 ? `${notes} ${notes === 1 ? "nota" : "notas"}` : null} chevron onClick={() => setPart("notes")} />
              </PanelGroup>
            )}
            <PanelGroup>
              <PanelRow icon="trash" title={guest ? "Sair da equipe" : "Excluir equipe"} detail={guest ? "Você deixa de ver a conversa." : "Os Bots continuam, cada um com a própria conversa."}
                tint="var(--danger)" onClick={() => setConfirmDelete(true)} />
            </PanelGroup>
            <div className="t-caption subtle" style={{ fontWeight: 400, padding: "0 2px" }}>{groupFooter(!!c.leader_bot_id)}</div>
          </div>
        )}
      </div>
      {part === "edit" && <PanelSheet title="Nome da equipe" width={400} done="Pronto" onClose={() => setPart(null)}><GroupNameField c={c} /></PanelSheet>}
      {part === "members" && <PanelSheet title="Membros" subtitle={`${c.bot_ids.length} ${c.bot_ids.length === 1 ? "Bot" : "Bots"}`} done="Pronto" onClose={() => setPart(null)}><GroupMembers c={c} open={(b) => { setPart(null); openChat(b); }} /></PanelSheet>}
      {part === "rules" && <PanelSheet title="Regras da equipe" done="Pronto" onClose={() => setPart(null)}><GroupRules conversation={c} /></PanelSheet>}
      {part === "people" && <PanelSheet title="Pessoas" width={460} done="Pronto" onClose={() => setPart(null)}><GroupPeopleSection conversation={c} /></PanelSheet>}
      {part === "team" && <PanelSheet title="Líder e cargos" done="Pronto" onClose={() => setPart(null)}><TeamSetup conversation={c} /></PanelSheet>}
      {part === "board" && <PanelSheet title="Quadro de tarefas" width={560} done="Pronto" onClose={() => setPart(null)}><TeamBoard conversation={c} /></PanelSheet>}
      {part === "newTopic" && <NewTopicSheet conversationId={c.id} onClose={() => setPart(null)} />}
      {part === "lessons" && lessonNote && <NoteEditor note={lessonNote} conversation={c} onClose={() => setPart(null)} />}
      {part === "notes" && <PanelSheet title="Base de conhecimento" width={560} done="Pronto" onClose={() => setPart(null)}><TeamKnowledge conversation={c} /></PanelSheet>}
      {confirmDelete && (
        <Confirm title={guest ? "Sair desta equipe?" : "Excluir esta equipe?"} message={guest ? "Você deixa de ver a conversa. Para voltar, só com um convite novo." : "Os Bots continuam, cada um com a própria conversa."} confirm={guest ? "Sair da equipe" : "Excluir equipe"} destructive
          onCancel={() => setConfirmDelete(false)} onConfirm={() => { setConfirmDelete(false); void deleteGroup(c.id); }} />
      )}
    </div>
  );
}

/** A person in the group: photo or initials, name ("Você" for you), Dono or Admin; opens Pessoas. */
function PersonRow({ p, label, photo, onClick }: { p: GroupPerson; label: string; photo: string | null; onClick: () => void }) {
  const tag = roleTag(p);
  return (
    <button type="button" className="panel-member" onClick={onClick}>
      <PersonAvatar name={p.name || "Colega"} size={28} photo={photo} />
      <span className="col" style={{ gap: 1, minWidth: 0, textAlign: "left" }}>
        <span className="row" style={{ gap: 4 }}>
          <span className="t-small medium one-line">{label}</span>
          {tag && <span className="person-tag">{tag}</span>}
        </span>
        <span className="t-caption muted one-line" style={{ fontWeight: 400 }}>Pessoa</span>
      </span>
      <span className="grow" />
      <Icon name="chevron.right" size={10} weight="semibold" color="var(--text-subtle)" />
    </button>
  );
}

/** A member: face (with its working ring), name, the leader's tag and its role (and whose it is); opens its chat. */
function MemberRow({ b, c, working }: { b: BotRow; c: Conversation; working: boolean }) {
  const owner = useApp((s) => botOwnerTag(s, b, c.id));
  const line = memberLine(role(c, b.id) ?? b.label, owner);
  return (
    <button type="button" className="panel-member" title={`Abrir a conversa com ${b.name}`} onClick={() => openChat(b)}>
      <BotAvatar seed={b.avatar_seed} photo={b.avatar_url} size={28} working={working} />
      <span className="col" style={{ gap: 1, minWidth: 0, textAlign: "left" }}>
        <span className="row" style={{ gap: 4 }}>
          <span className="t-small medium one-line">{b.name}</span>
          {b.id === c.leader_bot_id && <span className="leader-tag">Líder</span>}
        </span>
        {line && <span className="t-caption muted one-line" style={{ fontWeight: 400 }}>{line}</span>}
      </span>
      <span className="grow" />
      <Icon name="chevron.right" size={10} weight="semibold" color="var(--text-subtle)" />
    </button>
  );
}

/**
 * A team's name, editable. Empty goes back to the members' names ("Você, Orion, Vega"). Saved as you leave or
 * press Enter: one way out (Pronto) instead of a Salvar beside it (Alex, 22/10).
 */
function GroupNameField({ c }: { c: Conversation }) {
  const fallback = useApp((s) => groupTitle(s, { ...c, title: null }));
  const [draft, setDraft] = useState(c.title ?? "");
  const latest = useRef({ draft, saved: c.title ?? "" });
  latest.current = { draft, saved: c.title ?? "" };
  // Someone else renamed it: follow along unless you were mid-edit.
  const prev = useRef(c.title ?? "");
  useEffect(() => { if (draft === prev.current) setDraft(c.title ?? ""); prev.current = c.title ?? ""; }, [c.title]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { const { draft: d, saved } = latest.current; if (d !== saved) void renameGroup(c.id, d); }, [c.id]);
  return (
    <div className="col" style={{ gap: 4 }}>
      <FloatingField label="Nome da equipe" value={draft} onChange={setDraft} limit={60} autoFocus onEnter={() => { if (draft !== (c.title ?? "")) void renameGroup(c.id, draft); }} />
      <span className="t-caption subtle" style={{ fontWeight: 400 }}>{groupNameHint(draft, fallback)}</span>
    </div>
  );
}

/**
 * Who's in a team (Iago's redesign, approved by Alex 26/10): each Bot with its face, the Líder tag and its line, the
 * actions in ⋯ (open its chat, take it out: a team keeps 2; in someone else's, only your own), and "Adicionar um Bot
 * seu" last, opening the picker with a search, your Bots grouped by the team they're already in.
 */
function GroupMembers({ c, open }: { c: Conversation; open: (b: BotRow) => void }) {
  const list = useDerived((s) => membersOf(s, c));
  const others = useDerived((s) => myBots(s).filter((b) => !b.hidden && !c.bot_ids.includes(b.id)).sort((a, b) => (a.created_at < b.created_at ? -1 : 1)));
  const teams = useDerived((s) => Object.values(s.conversations).filter((x) => x.kind === "group").map((x) => ({ conversation: x, title: groupTitle(s, x) })));
  const title = useApp((s) => groupTitle(s, c));
  const working = useDerived((s) => c.bot_ids.filter((id) => !!activeRun(s, id, c.id)));
  const guest = useApp((s) => isGuest(s, c.id));
  const takeOut = useDerived((s) => list.map((b) => canTakeOut(s, b, c.id)));
  const owners = useDerived((s) => list.map((b) => botOwnerTag(s, b, c.id)));
  const [menu, setMenu] = useState<{ at: DOMRect; bot: BotRow; i: number } | null>(null);
  const [picker, setPicker] = useState<DOMRect | null>(null);
  // Someone else's group: you take out only your own Bots, whatever the count (it's not your group to keep at two).
  const canRemove = guest || list.length > GROUP_LIMITS.min;
  const team = isTeam(c);
  // A group with colleagues holds fewer Bots (the same limit store.addGroupMember checks).
  const max = useApp((s) => (group(s, c.id) ? SHARED_GROUP_MAX_BOTS : GROUP_LIMITS.max));
  const items = botItems(others, teams, c.id);
  const addWhy = list.length >= max ? `Uma equipe tem no máximo ${max} Bots` : !others.length ? "Todos os seus Bots já estão aqui" : undefined;
  const ordered = c.leader_bot_id ? [...list.filter((b) => b.id === c.leader_bot_id), ...list.filter((b) => b.id !== c.leader_bot_id)] : list;
  return (
    <SheetGroup title={`Na equipe ${title}`}>
      {ordered.map((b) => {
        const i = list.indexOf(b);
        return (
          <SheetRow key={b.id} leading={<BotAvatar seed={b.avatar_seed} photo={b.avatar_url} size={32} working={working.includes(b.id)} />}
            title={b.name} tags={b.id === c.leader_bot_id ? <span className="sheet-tag accent">Líder</span> : null}
            detail={[memberSubtitle(c, b, team), owners[i]].filter(Boolean).join(" · ") || null}>
            <button type="button" className="sheet-more" aria-label={`Opções para ${b.name}`} title="Opções"
              onClick={(e) => setMenu({ at: (e.currentTarget as HTMLElement).getBoundingClientRect(), bot: b, i })}>
              <Icon name="ellipsis" size={14} />
            </button>
          </SheetRow>
        );
      })}
      <SheetRow leading={<SheetTile icon="plus" tint="var(--link)" size={32} />} title={<span className="sheet-row-title link">Adicionar um Bot seu</span>}
        disabled={!!addWhy} help={addWhy} onClick={(e) => setPicker(e.currentTarget.getBoundingClientRect())} />
      {picker && (
        <SearchPicker anchor={picker} items={items} order={botSectionOrder(items)} noun="Bots" onClose={() => setPicker(null)}
          footer={guest ? "Entra como seu Bot, com o seu nome" : null}
          leading={(i) => <BotAvatar seed={i.bot.avatar_seed} photo={i.bot.avatar_url} size={24} />}
          onPick={(i) => void addGroupMember(c.id, i.id)} />
      )}
      {menu && (
        <Popover anchor={menu.at} onClose={() => setMenu(null)} align="end">
          <div className="menu-card" style={{ minWidth: 200 }}>
            <button type="button" className="menu-row" onClick={() => { const b = menu.bot; setMenu(null); open(b); }}>
              <span className="grow" style={{ paddingLeft: 6 }}>Abrir a conversa</span>
            </button>
            {takeOut[menu.i] && (
              <button type="button" className="menu-row destructive" disabled={!canRemove} title={canRemove ? undefined : "Uma equipe precisa de pelo menos 2 Bots"}
                onClick={() => { const b = menu.bot; setMenu(null); void removeGroupMember(c.id, b.id); }}>
                <span className="grow" style={{ paddingLeft: 6 }}>Tirar da equipe</span>
              </button>
            )}
          </div>
        </Popover>
      )}
    </SheetGroup>
  );
}
