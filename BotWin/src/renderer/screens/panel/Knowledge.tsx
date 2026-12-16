// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What Bots know and can do: one Bot's memory and skills (MemoryList.swift, SkillList.swift), every Bot's
// memory about you in one place, and the skill library (TeamViews.swift WhatBotsKnow, SkillLibrary: Ajustes ›
// Memórias and Ajustes › Habilidades). Every list picks several at once with the pile and Desfazer (Bento's
// spec, 22/10): Apagar everywhere, Exportar for skills (a .bots with just those).
import { useState } from "react";
import { useApp, useDerived, addMemory, deleteMemory, deleteMemories, editMemory, teachAllBots, deleteSkill, deleteSkills, setSkillOwner } from "../../lib/store.ts";
import type { BotRow, MemoryRow, SkillRow } from "../../lib/models.ts";
import { memoriesOf, memoriesByBot, primaryBot, skillsFor, skillName } from "../../lib/derive.ts";
import { memoriesDeletedLabel, skillsDeletedLabel, skillsFileName } from "../../lib/panelExtra.ts";
import { editedMemory, memoryGroups } from "../../lib/botPage.ts";
import { skillsTemplate, templateJSON } from "../../lib/export.ts";
import { native } from "../../lib/native.ts";
import { oneLine } from "../../lib/text.ts";
import { Button, Confirm, IconButton, SegmentTabs } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar } from "../../ui/Avatar.tsx";
import { EmptyState } from "../../ui/States.tsx";
import { SettingsGroup, SettingsLink } from "../../ui/SettingsKit.tsx";
import { useBulk, BulkHeader, BulkList, BulkRow, BulkActionBar, UndoStackToast } from "../../ui/Bulk.tsx";
import type { BulkSelection } from "../../lib/bulk.ts";

const KIND_LABEL: Record<string, string> = { preference: "Preferência", fact: "Fato", summary: "Trabalho feito" };
// A lesson from one of your corrections is a preference that starts "Lição: " (botd memory.ts).
const LESSON = "Lição: ";
const kindLabel = (m: { kind: string; text: string }) => m.text.startsWith(LESSON) ? "Lição" : KIND_LABEL[m.kind] ?? m.kind;
const shownText = (m: { text: string }) => m.text.startsWith(LESSON) ? m.text.slice(LESSON.length) : m.text;

/** The picked skills in one .bots file, like exporting a Bot but with just these (AppModel.skillsFile). */
async function exportSkills(owner: string, picked: SkillRow[], bulk: BulkSelection<string>) {
  if (!picked.length) return;
  const t = skillsTemplate(owner, picked.map((k) => k.id));
  await native.files.saveAs({ defaultName: skillsFileName(t.name, picked.length), content: templateJSON(t), extensions: ["bots"] }).catch(() => null);
  bulk.clear();
}

/**
 * What this Bot remembers between conversations; you can add, edit in place, and forget what's wrong or stale.
 * Grouped by what it is (MemoryList.swift, Alex 12/11): lessons from your corrections, preferences and facts,
 * summaries of work done.
 */
export function MemoryList({ bot }: { bot: BotRow }) {
  const bulk = useBulk<string>();
  const all = useDerived((s) => memoriesOf(s, bot.id));
  const items = bulk.visible(all);
  const groups = memoryGroups(items);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<"fact" | "preference">("fact");
  const [text, setText] = useState("");
  const [forget, setForget] = useState<MemoryRow | null>(null);
  /** The memory being rewritten in place, and its new text. */
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const save = () => { if (!oneLine(text)) return; void addMemory(bot.id, kind, text); setAdding(false); setText(""); };
  const saveEdit = (m: MemoryRow) => {
    const next = editing ? editedMemory(m, editing.text) : null;
    if (!next) return;
    if (next !== m.text) void editMemory(m, next);
    setEditing(null);
  };
  /** The picked ones leave the list now and are deleted when the notice goes; Desfazer brings them back. */
  const remove = () => {
    const picked = items.filter((m) => bulk.isSelected(m.id));
    bulk.delete({ ids: picked.map((m) => m.id), label: memoriesDeletedLabel(picked.length), titles: picked.map((m) => m.text), commit: deleteMemories });
  };
  return (
    <div className="col" style={{ gap: 4 }}>
      {all.length > 0 && (
        <>
          <BulkHeader bulk={bulk} title="Memórias" count={items.length} destroy={{ title: `Apagar ${bulk.selected.size}`, role: "destroy", run: remove }} />
          <UndoStackToast bulk={bulk} />
        </>
      )}
      {!items.length && !adding && <div className="t-small muted">Nada ainda. O Bot guarda aqui o que vale lembrar, e você pode adicionar também.</div>}
      <BulkList bulk={bulk} order={groups.flatMap((g) => g.items.map((m) => m.id))} className="col" style={{ gap: 4 }}>
        {groups.map((g) => (
          <div key={g.title} className="col" style={{ gap: 4 }}>
            <h4 className="t-caption semibold muted memory-group-title">{g.title}</h4>
            {g.items.map((m) => editing?.id === m.id ? (
              <div key={m.id} className="col memory-card" style={{ gap: 6 }}>
                <textarea className="quiet-field" rows={2} autoFocus value={editing.text} placeholder={`O que ${bot.name} deve lembrar`} aria-label="Editar memória"
                  onChange={(e) => setEditing({ id: m.id, text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); saveEdit(m); }
                    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEditing(null); }
                  }} />
                <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancelar</Button>
                  <Button size="sm" variant="primary" disabled={!oneLine(editing.text)} onClick={() => saveEdit(m)}>Guardar</Button>
                </div>
              </div>
            ) : (
              <BulkRow key={m.id} id={m.id} bulk={bulk} label={`${kindLabel(m)}: ${shownText(m)}`}>
                <div className="row memory-row memory-card" style={{ gap: 4, alignItems: "flex-start" }}>
                  <div className="col grow" style={{ gap: 1 }}>
                    <span className="t-caption subtle" style={{ fontWeight: 400 }}>{kindLabel(m)}</span>
                    <span className="t-small selectable">{shownText(m)}</span>
                  </div>
                  {!bulk.active && <IconButton icon="pencil" label={`Editar: ${m.text}`} size={22} className="memory-trash" onClick={() => setEditing({ id: m.id, text: shownText(m) })} />}
                  {!bulk.active && <IconButton icon="trash" label={`Esquecer: ${m.text}`} size={22} className="memory-trash" onClick={() => setForget(m)} />}
                </div>
              </BulkRow>
            ))}
          </div>
        ))}
      </BulkList>
      <BulkActionBar bulk={bulk} actions={[{ title: "Todas", run: () => bulk.selectAll() }, { title: `Apagar ${bulk.selected.size}`, role: "destroy", run: remove }]} />
      {forget && <Confirm title="Esquecer esta memória?" message={`“${forget.text}”. ${bot.name} deixa de saber disso.`} confirm="Esquecer" destructive onCancel={() => setForget(null)} onConfirm={() => { void deleteMemory(forget.id); setForget(null); }} />}
      {adding ? (
        <div className="col" style={{ gap: 4 }}>
          <SegmentTabs tabs={[{ id: "fact", title: "Fato" }, { id: "preference", title: "Preferência" }]} value={kind} onChange={setKind} />
          <textarea className="field" rows={2} autoFocus value={text} placeholder="Ex.: prefere respostas curtas" aria-label="Nova memória" onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); save(); } }} />
          <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
            <Button size="sm" variant="ghost" onClick={() => { setAdding(false); setText(""); }}>Cancelar</Button>
            <Button size="sm" variant="primary" disabled={!oneLine(text)} onClick={save}>Guardar</Button>
          </div>
        </div>
      ) : !bulk.active && <div><Button size="sm" onClick={() => setAdding(true)}>Adicionar memória</Button></div>}
    </div>
  );
}

/** A Bot's saved skills: its own first; the ones that came with connected apps folded below. */
export function SkillList({ botId }: { botId: string }) {
  const bulk = useBulk<string>();
  const all = bulk.visible(useDerived((s) => skillsFor(s, [botId])));
  const own = all.filter((k) => !k.connector_id), fromApps = all.filter((k) => k.connector_id);
  const [showApps, setShowApps] = useState(false);
  const [confirm, setConfirm] = useState<SkillRow | null>(null);
  const picked = () => all.filter((k) => bulk.isSelected(k.id));
  const remove = () => {
    const list = picked();
    bulk.delete({ ids: list.map((k) => k.id), label: skillsDeletedLabel(list.length), titles: list.map((k) => `/${skillName(useApp.getState(), k)}`), commit: deleteSkills });
  };
  const rows = (list: SkillRow[]) => list.map((k) => (
    <BulkRow key={k.id} id={k.id} bulk={bulk} label={`/${k.slug}: ${k.name}`}>
      <SkillRowView k={k} onDelete={bulk.active ? null : () => setConfirm(k)} />
    </BulkRow>
  ));
  return (
    <div className="col" style={{ gap: 6 }}>
      {all.length > 1 && <BulkHeader bulk={bulk} title="Habilidades" count={all.length} destroy={{ title: `Apagar ${bulk.selected.size}`, role: "destroy", run: remove }} />}
      <UndoStackToast bulk={bulk} />
      {!own.length && <EmptyState compact title="Nenhuma habilidade ainda" line="Depois de uma tarefa de vários passos, o Bot oferece salvar como habilidade; aí é só digitar /nome." />}
      <BulkList bulk={bulk} order={[...own, ...(showApps ? fromApps : [])].map((k) => k.id)} className="col" style={{ gap: 6 }}>
        {rows(own)}
        {fromApps.length > 0 && (
          <>
            <button type="button" className="row" style={{ gap: 4, alignSelf: "flex-start", marginTop: own.length ? 4 : 0 }} onClick={() => setShowApps(!showApps)}>
              <span className="t-small medium muted">Dos apps conectados ({fromApps.length})</span>
              <Icon name="chevron.down" size={9} weight="semibold" color="var(--text-subtle)" style={{ transform: showApps ? "rotate(180deg)" : "none", transition: "transform var(--disclose)" }} />
            </button>
            {showApps && <div className="col disclosed" style={{ gap: 6 }}>{rows(fromApps)}</div>}
          </>
        )}
      </BulkList>
      <BulkActionBar bulk={bulk} actions={[
        { title: "Exportar", role: "plain", run: () => void exportSkills(botId, picked(), bulk) },
        { title: `Apagar ${bulk.selected.size}`, role: "destroy", run: remove },
      ]} />
      {confirm && <Confirm title={`Apagar /${skillName(useApp.getState(), confirm)}?`} confirm="Apagar" destructive onCancel={() => setConfirm(null)} onConfirm={() => { void deleteSkill(confirm); setConfirm(null); }} />}
    </div>
  );
}

function SkillRowView({ k, onDelete }: { k: SkillRow; onDelete: (() => void) | null }) {
  const app = useApp((s) => (k.connector_id ? s.connectors[k.connector_id]?.display_name : undefined));
  return (
    <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
      <span style={{ width: 18, display: "inline-flex", paddingTop: 2 }}><Icon name="sparkles" size={13} color="var(--text-muted)" /></span>
      <div className="col grow" style={{ gap: 1, minWidth: 0 }}>
        <span className="t-small semibold">/{skillName(useApp.getState(), k)}</span>
        <span className="t-small muted two-lines">{k.when_to_use ? `${k.name} · ${k.when_to_use}` : k.name}</span>
        {app && <span className="t-caption subtle" style={{ fontWeight: 400 }}>Veio com {app}</span>}
      </div>
      {onDelete && <IconButton icon="trash" label={`Apagar a habilidade ${k.name}`} size={22} onClick={onDelete} />}
    </div>
  );
}

/** A block of a Bot (or the library) that opens and closes: its face, its name, how many, the chevron. */
function Block({ header, count, open, onToggle, children }: { header: React.ReactNode; count: number; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <div className="know-block">
      <button type="button" className="know-head" aria-expanded={open} onClick={onToggle}>
        {header}
        <span className="grow" />
        <span className="t-small subtle" style={{ fontVariantNumeric: "tabular-nums" }}>{count}</span>
        <Icon name="chevron.right" size={11} weight="semibold" color="var(--text-subtle)" className={`know-chev${open ? " open" : ""}`} />
      </button>
      {open && <div className="disclosed">{children}</div>}
    </div>
  );
}

/**
 * Ajustes › Memórias: every Bot's memory in one place, to fix or remove; and a line to teach all of them at once
 * (it goes to your main Bot's memory, which every Bot reads). One block per Bot, closed (the main Bot's open);
 * each memory two lines, with edit and delete on hover. Draws its own cards: mount it bare.
 */
export function WhatBotsKnow() {
  // Its rows are new objects each time: computed from the fields it reads, not in the selector.
  useApp((s) => s.memories); useApp((s) => s.bots); useApp((s) => s.primaryBotId);
  const bulk = useBulk<string>();
  const mainId = useApp((s) => primaryBot(s)?.id ?? null);
  const [fact, setFact] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  /** You opened or closed one: from then on only `open` decides (the main Bot's starts open; Alex, 20/10). */
  const [touched, setTouched] = useState(false);
  const [editing, setEditing] = useState<MemoryRow | null>(null);
  const [editText, setEditText] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<MemoryRow | null>(null);
  const q = search.trim().toLowerCase();
  const byBot = memoriesByBot(useApp.getState())
    .map((g) => ({ ...g, memories: g.memories.filter((m) => !bulk.pending.has(m.id) && (!q || m.text.toLowerCase().includes(q))) }))
    .filter((g) => g.memories.length > 0);
  const isOpen = (id: string) => !!q || open.has(id) || (!touched && id === mainId);
  const shown = byBot.filter((g) => isOpen(g.bot.id)).flatMap((g) => g.memories);
  const toggle = (id: string) => {
    const next = new Set(open);
    if (!touched && mainId) next.add(mainId);
    setTouched(true);
    if (next.has(id)) next.delete(id); else next.add(id);
    setOpen(next);
  };
  // The editor closes only when the new text was saved (the old one is never lost on the way).
  const saveEdit = async (m: MemoryRow) => { if (saving) return; setSaving(true); if (await editMemory(m, editText)) setEditing(null); setSaving(false); };
  const teach = () => { if (!fact.trim()) return; void teachAllBots(fact); setFact(""); };
  const remove = () => {
    const picked = shown.filter((m) => bulk.isSelected(m.id));
    bulk.delete({ ids: picked.map((m) => m.id), label: memoriesDeletedLabel(picked.length), titles: picked.map((m) => m.text), commit: deleteMemories });
  };
  const bots = useApp((s) => s.bots);
  return (
    <div className="col" style={{ gap: 16 }}>
      <SettingsGroup title="Ensinar a todos os Bots">
        <div className="row" style={{ gap: 6, padding: "8px 12px" }}>
          <input className="field quiet-field" value={fact} placeholder="Ex.: prefiro respostas curtas" onChange={(e) => setFact(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") teach(); }} />
          <SettingsLink disabled={!fact.trim() || !mainId} onClick={teach}>Ensinar</SettingsLink>
        </div>
      </SettingsGroup>
      <div className="col" style={{ gap: 6 }}>
        <div className="row" style={{ gap: 8, paddingLeft: 4 }}>
          <span className="t-small semibold muted grow">O que cada Bot guardou</span>
          <span className="know-search row">
            <Icon name="magnifyingglass" size={12} color="var(--text-subtle)" />
            <input value={search} placeholder="Buscar" aria-label="Buscar memórias" onChange={(e) => setSearch(e.target.value)} />
          </span>
        </div>
        {(shown.length > 0 || bulk.batch) && (
          <>
            <BulkHeader bulk={bulk} title="Memórias abertas" count={shown.length} destroy={{ title: `Apagar ${bulk.selected.size}`, role: "destroy", run: remove }} />
            <UndoStackToast bulk={bulk} />
          </>
        )}
        {!byBot.length && (q ? <div className="t-small muted" style={{ paddingLeft: 4 }}>Nenhuma memória com “{search}”.</div>
          : <EmptyState title="Nenhuma memória ainda" line="Os Bots ainda não guardaram nada sobre você." />)}
        <BulkList bulk={bulk} order={shown.map((m) => m.id)} className="col" style={{ gap: 6 }}>
          {byBot.map(({ bot, memories, forAll }) => (
            <Block key={bot.id} count={memories.length} open={isOpen(bot.id)} onToggle={() => toggle(bot.id)} header={
              <>
                <BotAvatar seed={bot.avatar_seed} photo={bot.avatar_url} size={22} />
                <span className="t-body medium">{bot.name}</span>
                {forAll && <span className="t-caption subtle" style={{ fontWeight: 400 }}>vale para todos</span>}
              </>
            }>
              {memories.map((m) => (
                <BulkRow key={m.id} id={m.id} bulk={bulk} label={m.text} className="know-row">
                  <MemoryLine m={m} editing={editing?.id === m.id} editText={editText} saving={saving} setEditText={setEditText}
                    edit={() => { setEditing(m); setEditText(m.text); }} save={() => void saveEdit(m)} cancel={() => setEditing(null)} remove={() => setDeleting(m)} />
                </BulkRow>
              ))}
            </Block>
          ))}
        </BulkList>
        <BulkActionBar bulk={bulk} actions={[{ title: "Todas", run: () => bulk.selectAll() }, { title: `Apagar ${bulk.selected.size}`, role: "destroy", run: remove }]} />
      </div>
      {deleting && <Confirm title="Apagar esta memória?" message={`“${deleting.text}”. ${bots[deleting.bot_id]?.name ?? "O Bot"} deixa de saber disso.`} confirm="Apagar" destructive
        onCancel={() => setDeleting(null)} onConfirm={() => { void deleteMemory(deleting.id); setDeleting(null); }} />}
    </div>
  );
}

/** One memory: two lines (a click shows it all), edit and delete as icons on hover. */
function MemoryLine({ m, editing, editText, saving, setEditText, edit, save, cancel, remove }: {
  m: MemoryRow; editing: boolean; editText: string; saving: boolean; setEditText: (t: string) => void; edit: () => void; save: () => void; cancel: () => void; remove: () => void;
}) {
  const [whole, setWhole] = useState(false);
  if (editing) {
    return (
      <div className="row know-line" style={{ gap: 6 }}>
        <textarea className="field quiet-field" rows={2} autoFocus value={editText} onChange={(e) => setEditText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); save(); } if (e.key === "Escape") { e.stopPropagation(); cancel(); } }} />
        <Button size="sm" variant="primary" disabled={saving || !editText.trim()} loading={saving} onClick={save}>Salvar</Button>
      </div>
    );
  }
  return (
    <div className="row know-line hover-actions" style={{ gap: 6, alignItems: "flex-start" }}>
      {/* expands from the keyboard too, not only with the mouse */}
      <span className={`t-small grow selectable${whole ? "" : " two-lines"}`} onClick={() => setWhole(!whole)} role="button" tabIndex={0} aria-expanded={whole}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setWhole(!whole); } }}>{m.text}</span>
      <span className="row know-icons" style={{ gap: 2 }}>
        <IconButton icon="pencil" label="Editar" size={24} onClick={edit} />
        <IconButton icon="trash" label="Apagar" size={24} onClick={remove} />
      </span>
    </div>
  );
}

/**
 * Ajustes › Habilidades, laid out like Memórias (Alex, 20/10): a search, the library (every Bot uses it) on top,
 * then one closed block per Bot with its mascot and count; each skill on one line, its command and what it's for,
 * with "Pôr na biblioteca" and "Apagar" as icons on hover. Draws its own cards: mount it bare.
 */
export function SkillLibrary() {
  const bulk = useBulk<string>();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState<SkillRow | null>(null);
  const q = query.trim().toLowerCase();
  const all = useDerived((s) => Object.values(s.skills).filter((k) => !k.connector_id).sort((a, b) => a.slug.localeCompare(b.slug)))
    .filter((k) => !bulk.pending.has(k.id) && (!q || k.slug.toLowerCase().includes(q) || k.name.toLowerCase().includes(q) || (k.when_to_use ?? "").toLowerCase().includes(q)));
  const bots = useApp((s) => s.bots);
  const mainId = useApp((s) => primaryBot(s)?.id ?? null);
  const library = all.filter((k) => !k.bot_id);
  const byBot = [...new Set(all.filter((k) => k.bot_id && bots[k.bot_id]).map((k) => k.bot_id!))]
    .map((id) => ({ bot: bots[id], list: all.filter((k) => k.bot_id === id) }))
    .sort((a, b) => (a.bot.name < b.bot.name ? -1 : a.bot.name > b.bot.name ? 1 : 0));
  const isOpen = (id: string, n = 0) => !!q || open.has(id) || (id === "library" && n <= 5);
  const shown = [...(isOpen("library", library.length) ? library : []), ...byBot.filter((g) => isOpen(g.bot.id)).flatMap((g) => g.list)];
  const toggle = (id: string) => { const next = new Set(open); if (next.has(id)) next.delete(id); else next.add(id); setOpen(next); };
  const picked = () => shown.filter((k) => bulk.isSelected(k.id));
  const remove = () => {
    const list = picked();
    bulk.delete({ ids: list.map((k) => k.id), label: skillsDeletedLabel(list.length), titles: list.map((k) => `/${skillName(useApp.getState(), k)}`), commit: deleteSkills });
  };
  /** Named after the first one's Bot, or your main Bot for the library's. */
  const exportPicked = () => { const list = picked(); const owner = list[0]?.bot_id ?? mainId; if (owner) void exportSkills(owner, list, bulk); };
  const row = (k: SkillRow) => (
    <BulkRow key={k.id} id={k.id} bulk={bulk} label={`/${k.slug}: ${k.name}`} className="know-row">
      <div className="row know-line hover-actions" style={{ gap: 8 }} title={k.name}>
        <span className="t-small semibold mono">/{skillName(useApp.getState(), k)}</span>
        <span className="t-small muted one-line grow">{k.when_to_use || k.name}</span>
        <span className="row know-icons" style={{ gap: 2 }}>
          {k.bot_id && <IconButton icon="books.vertical" label="Pôr na biblioteca (todos os Bots usam)" size={24} onClick={() => void setSkillOwner(k, null)} />}
          <IconButton icon="trash" label="Apagar" size={24} onClick={() => setDeleting(k)} />
        </span>
      </div>
    </BulkRow>
  );
  return (
    <div className="col" style={{ gap: 8 }}>
      <span className="know-search wide row">
        <Icon name="magnifyingglass" size={12} color="var(--text-subtle)" />
        <input value={query} placeholder="Buscar habilidades" aria-label="Buscar habilidades" onChange={(e) => setQuery(e.target.value)} />
      </span>
      {(shown.length > 0 || bulk.batch) && (
        <>
          <BulkHeader bulk={bulk} title="Habilidades abertas" count={shown.length} destroy={{ title: `Apagar ${bulk.selected.size}`, role: "destroy", run: remove }} />
          <UndoStackToast bulk={bulk} />
        </>
      )}
      <BulkList bulk={bulk} order={shown.map((k) => k.id)} className="col" style={{ gap: 8 }}>
        {(library.length > 0 || !q) && (
          <Block count={library.length} open={isOpen("library", library.length)} onToggle={() => toggle("library")} header={
            <>
              <span style={{ width: 22, display: "inline-flex", justifyContent: "center" }}><Icon name="books.vertical" size={13} color="var(--text-muted)" /></span>
              <span className="t-body medium">Biblioteca</span>
              <span className="t-caption subtle" style={{ fontWeight: 400 }}>todos os Bots usam</span>
            </>
          }>
            {!library.length && <div className="t-small muted" style={{ padding: "0 12px 8px" }}>Nenhuma ainda. Ponha aqui as que valem para todos.</div>}
            {library.map(row)}
          </Block>
        )}
        {byBot.map(({ bot, list }) => (
          <Block key={bot.id} count={list.length} open={isOpen(bot.id)} onToggle={() => toggle(bot.id)} header={
            <>
              <BotAvatar seed={bot.avatar_seed} photo={bot.avatar_url} size={22} />
              <span className="t-body medium">{bot.name}</span>
            </>
          }>
            {list.map(row)}
          </Block>
        ))}
      </BulkList>
      {!all.length && q && <span className="t-small muted">Nenhuma habilidade com esse nome.</span>}
      <BulkActionBar bulk={bulk} actions={[{ title: "Exportar", role: "plain", run: exportPicked }, { title: `Apagar ${bulk.selected.size}`, role: "destroy", run: remove }]} />
      {deleting && <Confirm title={`Apagar a habilidade /${skillName(useApp.getState(), deleting)}?`} message={`${deleting.name}. Nenhum Bot vai saber mais fazer isso pelo /${deleting.slug}.`} confirm="Apagar" destructive
        onCancel={() => setDeleting(null)} onConfirm={() => { void deleteSkill(deleting); setDeleting(null); }} />}
    </div>
  );
}
