// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A team (TeamViews.swift, 1.2): who leads and each member's role, the task board and the knowledge base, and
// the team's rules. The Bots see the same board and notes in every turn (botd's teams.ts) and keep them up to
// date; you can add, move and fix things here too. Roles, purpose, rules and a name are saved as you leave the
// window: one way out (Pronto) instead of a Salvar next to it (Alex, 22/10).
import { useEffect, useRef, useState } from "react";
import { useApp, useDerived, setTeam, setGroupRules, addTeamItem, updateTeamItem, deleteTeamItem, deleteTeamItems } from "../../lib/store.ts";
import type { Conversation, TeamItemRow } from "../../lib/models.ts";
import { members, primaryBot, teamItemsOf } from "../../lib/derive.ts";
import { BOARD_COLUMNS, tasksDeletedLabel, tasksMovedLabel } from "../../lib/panelExtra.ts";
import { native } from "../../lib/native.ts";
import { Button, Confirm, FloatingField, Popover, Toggle } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar } from "../../ui/Avatar.tsx";
import { Mascot } from "../../ui/Mascot.tsx";
import { EmptyState } from "../../ui/States.tsx";
import { menuHandler } from "../../ui/AppMenu.tsx";
import { useBulk, BulkHeader, BulkList, BulkRow, BulkActionBar, UndoStackToast } from "../../ui/Bulk.tsx";
import { PanelSheet } from "./PanelParts.tsx";
import { PickerButton } from "../../ui/Picker.tsx";
import { botLine } from "../../lib/picker.ts";

const sameRoles = (a: Record<string, string>, b: Record<string, string>) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => (a[k] ?? "") === (b[k] ?? ""));
};

/** "Líder e cargos": turn a team into one with a leader (and roles), or back. */
export function TeamSetup({ conversation }: { conversation: Conversation }) {
  const list = useDerived((s) => members(s, conversation));
  const main = useApp((s) => primaryBot(s)?.id ?? null);
  const leader = conversation.leader_bot_id ?? null;
  const [about, setAbout] = useState(conversation.team?.about ?? "");
  const [roles, setRoles] = useState<Record<string, string>>({ ...(conversation.team?.roles ?? {}) });
  useEffect(() => { setRoles({ ...(conversation.team?.roles ?? {}) }); setAbout(conversation.team?.about ?? ""); }, [conversation.team]);
  const latest = useRef({ conversation, roles, about });
  latest.current = { conversation, roles, about };
  const save = () => void setTeam(conversation, leader, roles, about);
  // Saved as you leave (Pronto, or closing).
  useEffect(() => () => {
    const { conversation: c, roles: r, about: a } = latest.current;
    const now = useApp.getState().conversations[c.id] ?? c;
    if (now.leader_bot_id && (!sameRoles(r, now.team?.roles ?? {}) || a !== (now.team?.about ?? ""))) void setTeam(now, now.leader_bot_id, r, a);
  }, []);
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 12 }}>
        <div className="col grow" style={{ gap: 2 }}>
          <span className="t-body">Equipe com líder</span>
          <span className="t-small muted">Você fala com o líder; ele divide o trabalho e chama os outros pelo cargo.</span>
        </div>
        <Toggle checked={!!leader} label="Equipe com líder" onChange={(on) => void setTeam(conversation, on ? (list.some((b) => b.id === main) ? main : list[0]?.id ?? null) : null, roles, about)} />
      </div>
      {leader && (
        <>
          <div className="row" style={{ gap: 8 }}>
            <span className="t-body">Líder</span>
            {/* The picker with faces, like the roles below it (Iago, approved by Alex 26/10). */}
            <PickerButton noun="Bots" value={leader} label={list.find((b) => b.id === leader)?.name ?? "Escolher"} align="start"
              items={list.map((b) => ({ id: b.id, title: b.name, detail: roles[b.id]?.trim() || botLine(b), bot: b }))}
              leading={(i) => <BotAvatar seed={i.bot.avatar_seed} photo={i.bot.avatar_url} size={24} />}
              onPick={(i) => void setTeam(conversation, i.id, roles, about)} />
          </div>
          <div className="t-caption subtle" style={{ fontWeight: 400, marginTop: 2 }}>Cargos</div>
          {list.map((b) => (
            <div key={b.id} className="row" style={{ gap: 8 }}>
              <BotAvatar seed={b.avatar_seed} photo={b.avatar_url} size={22} />
              <span className="t-small one-line" style={{ minWidth: 70, maxWidth: 140 }}>{b.name}</span>
              <input className="field quiet-field" value={roles[b.id] ?? ""} placeholder={b.id === leader ? "Líder" : "Cargo (ex.: Design)"}
                onChange={(e) => setRoles({ ...roles, [b.id]: [...e.target.value].slice(0, 40).join("") })} onKeyDown={(e) => { if (e.key === "Enter") save(); }} />
            </div>
          ))}
          <div className="t-caption subtle" style={{ fontWeight: 400, marginTop: 2 }}>Para que serve</div>
          <textarea className="field panel-textbox" style={{ minHeight: 80 }} value={about} placeholder="Ex.: lançar o site novo em novembro" aria-label="Para que serve a equipe" onChange={(e) => setAbout(e.target.value)} />
        </>
      )}
    </div>
  );
}

// ── the board ───────────────────────────────────────────────────────────────

/**
 * The task board: to do, doing, done; who has each task; how far the team is. Picking several tasks: Mover
 * para… and Apagar, with the pile and Desfazer; "Limpar feitas" starts with the done ones picked (Bento's spec, 22/10).
 */
export function TeamBoard({ conversation }: { conversation: Conversation }) {
  const bulk = useBulk<string>();
  const tasks = bulk.visible(useDerived((s) => teamItemsOf(s, conversation.id, "task")));
  const [newTask, setNewTask] = useState("");
  const [showDone, setShowDone] = useState(false);
  const add = () => { if (!newTask.trim()) return; void addTeamItem(conversation.id, "task", newTask); setNewTask(""); };
  const doneOnes = tasks.filter((t) => t.status === "done");
  const order = BOARD_COLUMNS.flatMap((col) => tasks.filter((t) => t.status === col.id && (col.id !== "done" || showDone)).map((t) => t.id));
  const picked = () => tasks.filter((t) => bulk.isSelected(t.id));
  /** Moved now; Desfazer puts each back where it was. */
  const move = (status: TeamItemRow["status"]) => {
    const list = picked();
    for (const t of list) if (t.status !== status) void updateTeamItem({ ...t, status });
    const label = BOARD_COLUMNS.find((c) => c.id === status)?.label ?? status;
    bulk.applied({ ids: list.map((t) => t.id), label: tasksMovedLabel(list.length, label), titles: list.map((t) => t.title), revert: () => { for (const t of list) void updateTeamItem(t); } });
  };
  const remove = () => {
    const list = picked();
    bulk.delete({ ids: list.map((t) => t.id), label: tasksDeletedLabel(list.length), titles: list.map((t) => t.title), commit: deleteTeamItems });
  };
  return (
    <div className="col" style={{ gap: 8 }}>
      {tasks.length > 1 && (
        <div className="row" style={{ gap: 4 }}>
          <div className="grow"><BulkHeader bulk={bulk} title="Quadro" count={tasks.length} destroy={{ title: `Apagar ${bulk.selected.size}`, role: "destroy", run: remove }} /></div>
          {!bulk.active && doneOnes.length > 1 && (
            <Button size="sm" onClick={() => { setShowDone(true); bulk.start(doneOnes.map((t) => t.id)); }}>Limpar feitas ({doneOnes.length})</Button>
          )}
        </div>
      )}
      <UndoStackToast bulk={bulk} />
      <div className="row" style={{ gap: 4 }}>
        <div className="grow"><FloatingField label="Nova tarefa" value={newTask} onChange={setNewTask} limit={400} onEnter={add} /></div>
        <Button size="sm" disabled={!newTask.trim()} onClick={add}>Adicionar</Button>
      </div>
      {tasks.length > 0 && (() => {
        // How far the team is: "3 de 7 feitas", with a bar that fills.
        const done = doneOnes.length;
        return (
          <div className="col" style={{ gap: 4 }} aria-label={`${done} de ${tasks.length} feitas`}>
            <span className="t-caption muted" style={{ fontVariantNumeric: "tabular-nums" }}>{done} de {tasks.length} feitas</span>
            <span className="done-bar"><span style={{ width: `${(100 * done) / Math.max(1, tasks.length)}%` }} /></span>
          </div>
        );
      })()}
      {/* The same empty state as the knowledge base beside it, not a grey sentence (Iago, approved by Alex 26/10). */}
      {!tasks.length && <EmptyState compact title="Nenhuma tarefa ainda" line="O líder monta o quadro quando você passa um trabalho para a equipe." />}
      <BulkList bulk={bulk} order={order} className="col" style={{ gap: 8 }}>
        {BOARD_COLUMNS.map((col) => {
          const list = tasks.filter((t) => t.status === col.id);
          if (!list.length) return null;
          return (
            <div key={col.id} className="col" style={{ gap: 0 }}>
              {col.id === "done" ? (
                <button type="button" className="row t-caption subtle" style={{ gap: 4, fontWeight: 400, alignSelf: "flex-start" }} onClick={() => setShowDone(!showDone)}>
                  <Icon name="chevron.right" size={9} weight="semibold" style={{ transform: showDone ? "rotate(90deg)" : "none", transition: "transform var(--disclose)" }} />{col.label} ({list.length})
                </button>
              ) : <span className="t-caption subtle" style={{ fontWeight: 400 }}>{col.label} ({list.length})</span>}
              {(col.id !== "done" || showDone) && <div className={`col${col.id === "done" ? " disclosed" : ""}`}>{list.map((t) => (
                <BulkRow key={t.id} id={t.id} bulk={bulk} label={t.title}>
                  <TaskRow item={t} conversation={conversation} picking={bulk.active} />
                </BulkRow>
              ))}</div>}
            </div>
          );
        })}
      </BulkList>
      <BulkActionBar bulk={bulk} actions={[
        { title: "Mover para…", menu: BOARD_COLUMNS.map((c) => ({ label: c.label, run: () => move(c.id) })) },
        { title: `Apagar ${bulk.selected.size}`, role: "destroy", run: remove },
      ]} />
    </div>
  );
}

/** One task. While picking several, the selection circle takes the place of the status one (Bento's spec). */
function TaskRow({ item, conversation, picking }: { item: TeamItemRow; conversation: Conversation; picking: boolean }) {
  const who = useApp((s) => (item.assignee_bot_id ? s.bots[item.assignee_bot_id] : undefined));
  const team = useDerived((s) => members(s, conversation));
  const [choosing, setChoosing] = useState<DOMRect | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const done = item.status === "done";
  const move = (status: TeamItemRow["status"]) => void updateTeamItem({ ...item, status });
  return (
    <div className="task-row" onContextMenu={menuHandler(() => [
      { kind: "item", title: "A fazer", action: () => move("todo") },
      { kind: "item", title: "Fazendo", action: () => move("doing") },
      { kind: "item", title: "Feito", action: () => move("done") },
      { kind: "divider" },
      // Pasted in any chat, the Bot reads the task (botd: resolvePastedIds).
      { kind: "item", icon: "doc.on.doc", title: "Copiar ID da tarefa", action: () => void native.files.clipboardWrite(item.id.slice(0, 6)) },
      { kind: "item", icon: "trash", title: "Apagar tarefa…", destructive: true, action: () => setConfirmDelete(true) },
    ])}>
      {!picking && (
        <button type="button" className="task-check" onClick={() => move(done ? "todo" : item.status === "doing" ? "done" : "doing")}
          aria-label={done ? "Feita. Reabrir" : item.status === "doing" ? "Fazendo. Marcar como feita" : "A fazer. Começar"}>
          <AnimatedCheck done={done} doing={item.status === "doing"} size={18} />
        </button>
      )}
      <span className="col grow" style={{ gap: 2, minWidth: 0, paddingTop: 3 }}>
        <span className={`t-small strike${done ? " on muted" : ""}`}>{item.title}</span>
        {item.body && <span className="t-caption subtle three-lines" style={{ fontWeight: 400 }}>{item.body}</span>}
      </span>
      {/* Who has it: their mascot (it pops in when it changes); a click picks someone else. */}
      <button type="button" className="task-who" aria-label={who ? `Com ${who.name}. Trocar` : "Ninguém. Escolher quem cuida"} title={who ? `Com ${who.name}` : "Escolher quem cuida"}
        onClick={(e) => setChoosing((e.currentTarget as HTMLElement).getBoundingClientRect())}>
        {who ? <span key={who.id} className="task-who-pop"><BotAvatar seed={who.avatar_seed} photo={who.avatar_url} size={22} /></span>
          : <span className="task-nobody"><Icon name="plus" size={9} weight="bold" color="var(--text-muted)" /></span>}
      </button>
      {choosing && (
        <Popover anchor={choosing} onClose={() => setChoosing(null)} align="end">
          <div className="menu-card" style={{ width: 220, minWidth: 0, padding: 4 }}>
            <div className="t-caption subtle" style={{ fontWeight: 400, padding: "4px 8px 2px" }}>Com quem</div>
            {[null, ...team].map((b) => (
              <button key={b?.id ?? "none"} type="button" className="menu-row" style={{ height: 34, gap: 8 }} aria-pressed={item.assignee_bot_id === (b?.id ?? null)}
                onClick={() => { setChoosing(null); void updateTeamItem({ ...item, assignee_bot_id: b?.id ?? null }); }}>
                {b ? <Mascot seed={b.avatar_seed} size={24} /> : <span className="task-nobody" style={{ width: 24, height: 24 }} />}
                <span className="t-small grow one-line">{b?.name ?? "Ninguém"}</span>
                {item.assignee_bot_id === (b?.id ?? null) && <Icon name="checkmark" size={12} weight="bold" color="var(--accent)" />}
              </button>
            ))}
          </div>
        </Popover>
      )}
      {confirmDelete && <Confirm title={`Apagar a tarefa “${item.title}”?`} message="Ela sai do quadro da equipe para todos os Bots." confirm="Apagar" destructive
        onCancel={() => setConfirmDelete(false)} onConfirm={() => { setConfirmDelete(false); void deleteTeamItem(item); }} />}
    </div>
  );
}

/** A round check for a task: half filled while doing, and the tick draws itself in when done. */
export function AnimatedCheck({ done, doing, size = 18 }: { done: boolean; doing?: boolean; size?: number }) {
  const stroke = done ? "var(--success)" : doing ? "var(--accent)" : "var(--text-muted)";
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" className={`check${done ? " done" : ""}`} aria-hidden>
      <circle cx="9" cy="9" r="8.2" fill="none" stroke={stroke} strokeWidth="1.6" style={{ transition: "stroke var(--base)" }} />
      <circle cx="9" cy="9" r="9" className="check-fill" fill="var(--success)" />
      {doing && !done && <path d="M9 3 A6 6 0 0 1 9 15 Z" fill="var(--accent)" />}
      <path d="M4.9 9.3 L7.7 12 L13.1 6.2" className="check-tick" fill="none" stroke="var(--bg)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
    </svg>
  );
}

// ── the knowledge base ──────────────────────────────────────────────────────

/** The knowledge base: what the team should remember. Click a note to read or fix it. */
export function TeamKnowledge({ conversation }: { conversation: Conversation }) {
  const notes = useDerived((s) => [...teamItemsOf(s, conversation.id, "note")].reverse());
  const bots = useApp((s) => s.bots);
  const [editing, setEditing] = useState<TeamItemRow | "new" | null>(null);
  return (
    <div className="col" style={{ gap: 4 }}>
      {!notes.length && <EmptyState compact title="Nenhuma nota ainda" line="Os Bots guardam aqui decisões, links e como as coisas são feitas; você também pode escrever." />}
      {notes.map((n) => (
        <button key={n.id} type="button" className="col note-row" onClick={() => setEditing(n)}>
          <span className="row" style={{ gap: 4 }}>
            <span className="t-small one-line grow" style={{ textAlign: "left" }}>{n.title}</span>
            {n.author_bot_id && bots[n.author_bot_id] && <span className="t-caption subtle" style={{ fontWeight: 400 }}>{bots[n.author_bot_id].name}</span>}
          </span>
          {n.body && <span className="t-caption muted two-lines" style={{ fontWeight: 400, textAlign: "left" }}>{n.body}</span>}
        </button>
      ))}
      <div style={{ marginTop: 2 }}><Button size="sm" onClick={() => setEditing("new")}><span className="row" style={{ gap: 5 }}><Icon name="plus" size={11} />Nova nota</span></Button></div>
      {editing && <NoteEditor note={editing === "new" ? null : editing} conversation={conversation} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function NoteEditor({ note, conversation, onClose }: { note: TeamItemRow | null; conversation: Conversation; onClose: () => void }) {
  const [title, setTitle] = useState(note?.title ?? "");
  const [body, setBody] = useState(note?.body ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  return (
    <PanelSheet title={note ? "Nota" : "Nova nota"} width={460} onClose={onClose} done={null} footer={
      <>
        {note && <Button size="sm" variant="ghost" destructive onClick={() => setConfirmDelete(true)}>Apagar</Button>}
        <span className="grow" />
        <Button size="sm" variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button size="sm" variant="primary" disabled={!title.trim()} onClick={() => {
          if (note) void updateTeamItem({ ...note, title: [...title].slice(0, 400).join(""), body });
          else void addTeamItem(conversation.id, "note", title, body);
          onClose();
        }}>Salvar</Button>
      </>
    }>
      <div className="col" style={{ gap: 8 }}>
        <FloatingField label="Título" value={title} onChange={setTitle} limit={400} autoFocus={!note} />
        <textarea className="field panel-textbox" style={{ minHeight: 180 }} value={body} placeholder="O que a equipe precisa saber" aria-label="Texto da nota" onChange={(e) => setBody(e.target.value)} />
      </div>
      {note && confirmDelete && <Confirm title={`Apagar a nota “${note.title}”?`} message="Os Bots da equipe deixam de consultá-la." confirm="Apagar" destructive
        onCancel={() => setConfirmDelete(false)} onConfirm={() => { void deleteTeamItem(note); onClose(); }} />}
    </PanelSheet>
  );
}

// ── rules ───────────────────────────────────────────────────────────────────

/** "Regras da equipe": what every Bot here follows ("cada um fala na sua vez", "respostas curtas"). Saved as you leave. */
export function GroupRules({ conversation }: { conversation: Conversation }) {
  const saved = conversation.team?.rules ?? "";
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const latest = useRef({ text, conversation });
  latest.current = { text, conversation };
  useEffect(() => () => {
    const { text: t, conversation: c } = latest.current;
    const now = useApp.getState().conversations[c.id] ?? c;
    if (t.trim() !== (now.team?.rules ?? "")) void setGroupRules(now, t);
  }, []);
  return (
    <div className="col" style={{ gap: 4 }}>
      <textarea className="field panel-textbox" style={{ minHeight: 140 }} value={text} maxLength={2000} aria-label="Regras da equipe"
        placeholder="Ex.: cada um fala na sua vez; respostas curtas; nada é publicado sem mim" onChange={(e) => setText(e.target.value)} />
      <span className="t-caption subtle" style={{ fontWeight: 400 }}>Todos os Bots desta equipe seguem estas regras. Salvo quando você fecha.</span>
    </div>
  );
}
