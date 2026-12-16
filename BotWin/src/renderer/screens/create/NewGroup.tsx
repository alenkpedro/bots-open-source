// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Nova equipe" (Groups.swift NewGroupSheet, 1.2; Alex, 23/10: "essa UI de nova equipe tá muito feia"): the
// team's face and name on top (the face is built from the Bots you pick), the Bots as a grid of mascots to
// tap with a check on who's in, Bots written here by hand ("Novo Bot", made with the team), and the two ways
// to work as a two-sided pick with a line under it explaining the one chosen. "Nova equipe liderada por X…"
// opens it with a leader, and "Nova mesa de trabalho…" in a folder shows only that folder's Bots.
import { useEffect, useState } from "react";
import { useApp, useDerived, createBots, createGroup, newBotDraft, GROUP_LIMITS, type NewBotDraft } from "../../lib/store.ts";
import { myBots } from "../../lib/derive.ts";
import type { BotRow, Conversation } from "../../lib/models.ts";
import { newTeamStatus, pickTitle, teamModeLine } from "../../lib/panelExtra.ts";
import { Button, ChoiceMenu } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar, GroupAvatar } from "../../ui/Avatar.tsx";
import { Sheet, BrainMenu } from "./parts.tsx";

export function NewGroupSheet() {
  const all = useApp((s) => s.bots);
  const mine = useDerived((s) => myBots(s));
  // Read once when the window opens, then cleared (like the Mac's onAppear).
  const [opening] = useState(() => {
    const s = useApp.getState();
    const folder: Conversation | null = s.newGroupFolder ? s.conversations[s.newGroupFolder] ?? null : null;
    const lead = s.newGroupLeader && s.bots[s.newGroupLeader] ? s.newGroupLeader : null;
    return { folder, lead, channel: s.newGroupChannel };
  });
  useEffect(() => { useApp.setState({ newGroupFolder: null, newGroupLeader: null, newGroupChannel: false }); }, []);
  // Novo canal (Mac Groups.swift, 12/11): the same sheet, worded as a channel, with its topic in one line.
  const channel = opening.channel;
  const [topic, setTopic] = useState("");
  const inFolder = opening.folder;
  const [picked, setPicked] = useState<string[]>(opening.lead ? [opening.lead] : []);
  const [title, setTitle] = useState("");
  const [team, setTeam] = useState(!!opening.lead);
  const [leader, setLeader] = useState<string | null>(opening.lead);
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<NewBotDraft[]>([]);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const close = () => useApp.setState({ showNewGroup: false });

  const bots = mine.filter((b) => !b.hidden && (!inFolder || inFolder.bot_ids.includes(b.id))).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  const valid = picked.length >= GROUP_LIMITS.min && picked.length <= GROUP_LIMITS.max && drafts.every((d) => d.name.trim());
  const name = (id: string) => all[id]?.name ?? (() => { const d = drafts.find((x) => x.id === id); return d ? d.name || "Novo Bot" : "?"; })();
  const lead = leader && picked.includes(leader) ? leader : picked[0] ?? null;
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : picked.length < GROUP_LIMITS.max ? [...picked, id] : picked);
  const editDraft = (id: string, patch: Partial<NewBotDraft>) => setDrafts(drafts.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  // The face: the Bots picked so far (a draft shows as a fresh mascot of its own id).
  const faces = picked.map((id) => all[id] ?? ({ id, name: name(id), avatar_seed: id, avatar_url: null } as unknown as BotRow));

  const create = async () => {
    if (!valid || working) return;
    setWorking(true); setProblem(null);
    // The Bots written here first; then the team, with them in their places.
    const made = await createBots(drafts);
    const real: Record<string, string> = {};
    drafts.forEach((d, i) => { const id = made[i]; if (id) real[d.id] = id; });
    const ids = picked.map((id) => real[id] ?? (useApp.getState().bots[id] ? id : null)).filter((x): x is string => !!x);
    const leadId = lead ? real[lead] ?? lead : null;
    const r: Record<string, string> = {};
    for (const [k, v] of Object.entries(roles)) r[real[k] ?? k] = v;
    for (const d of drafts) if (d.label.trim()) { const id = real[d.id]; if (id && r[id] == null) r[id] = d.label; }
    // What was made stays made (picked, as Bots now), so trying again doesn't make it twice.
    const keep = (failed: NewBotDraft[]) => {
      setPicked(picked.map((id) => real[id] ?? id));
      setDrafts(failed); setRoles(r); if (leadId) setLeader(leadId);
    };
    const failed = drafts.filter((_, i) => !made[i]);
    if (failed.length) {
      keep(failed); setWorking(false);
      setProblem(`Não deu para criar ${failed.map((d) => d.name.trim()).join(", ")}. ${useApp.getState().lastError ?? ""} Tente de novo.`.replace(/\s+/g, " "));
      return;
    }
    if (ids.length < 2) { keep([]); setWorking(false); setProblem(channel ? "O canal precisa de pelo menos 2 Bots." : "A equipe precisa de pelo menos 2 Bots."); return; }
    // A channel's name without the "#" someone typed in front of it.
    const name = channel ? title.replace(/#/g, "").trim() : title;
    const id = await createGroup(ids, { title: name, leader: team ? leadId : null, roles: team ? r : {}, about: channel ? topic : "" });
    setWorking(false);
    if (!id) { keep([]); setProblem(`Não deu para criar ${channel ? "o canal" : "a equipe"}. ${useApp.getState().lastError ?? ""} Tente de novo.`.replace(/\s+/g, " ")); return; }
    close();
  };

  return (
    <Sheet width={drafts.length ? 640 : 520} onClose={close} busy={working}
      onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.classList.contains("team-title")) { e.preventDefault(); void create(); } }}>
      <div className="row" style={{ gap: 12 }}>
        <span className="team-face">
          {picked.length > 1 ? <GroupAvatar members={faces} person="" size={56} />
            : picked.length === 1 ? <BotAvatar seed={faces[0].avatar_seed} photo={faces[0].avatar_url} size={56} />
            : <span className="team-face-empty"><Icon name={channel ? "number" : "person.2"} size={20} color="var(--text-subtle)" /></span>}
        </span>
        <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
          <input className="team-title" value={title} maxLength={channel ? 30 : 60} placeholder={channel ? "nome-do-canal" : inFolder ? `Mesa em ${inFolder.title ?? "pasta"}` : "Nova equipe"}
            aria-label={channel ? "Nome do canal" : "Nome da equipe"} onChange={(e) => setTitle(e.target.value)} />
          {channel && <input className="field quiet-field" value={topic} maxLength={200} placeholder="Assunto do canal, numa linha" aria-label="Assunto do canal"
            onChange={(e) => setTopic(e.target.value.replace(/\n/g, " "))} />}
          <span className={`t-small one-line ${picked.length < 2 ? "muted" : "subtle"}`}>{newTeamStatus(picked.map(name))}</span>
        </span>
      </div>
      <div className="col" style={{ gap: 8 }}>
        <span className="t-caption semibold subtle">{channel && picked.length <= 6 ? "Quem entra no canal" : pickTitle(picked.length)}</span>
        <div className="team-grid">
          {bots.map((b) => <Tile key={b.id} bot={b} on={picked.includes(b.id)} full={picked.length >= GROUP_LIMITS.max} onClick={() => toggle(b.id)} />)}
          <button type="button" className="team-tile" title="Cria um Bot aqui mesmo, com nome, função e cérebro" disabled={picked.length >= GROUP_LIMITS.max}
            onClick={() => { const d = newBotDraft(); setDrafts([...drafts, d]); setPicked([...picked, d.id]); }}>
            <span className="team-plus"><Icon name="plus" size={16} weight="semibold" color="var(--text-muted)" /></span>
            <span className="t-small muted">Novo Bot</span>
          </button>
        </div>
        {drafts.map((d) => (
          <div key={d.id} className="draft-row">
            <span style={{ width: 24, display: "inline-flex", justifyContent: "center" }}><Icon name="sparkle" size={14} color="var(--accent)" /></span>
            <input className="field quiet-field" style={{ width: 110, flex: "none" }} value={d.name} placeholder="Nome" autoFocus onChange={(e) => editDraft(d.id, { name: e.target.value })} />
            <input className="field quiet-field grow" value={d.job} placeholder="Função (o que ele faz)" onChange={(e) => editDraft(d.id, { job: e.target.value })} />
            <span style={{ width: 130, display: "inline-flex", overflow: "hidden" }}><BrainMenu value={d.brain} onChange={(brain) => editDraft(d.id, { brain })} /></span>
            <button type="button" className="muted" title="Tirar" aria-label="Tirar" onClick={() => { setPicked(picked.filter((x) => x !== d.id)); setDrafts(drafts.filter((x) => x.id !== d.id)); }}>
              <Icon name="minus.circle" size={15} />
            </button>
          </div>
        ))}
      </div>
      <div className="col" style={{ gap: 8, paddingBottom: 4 }}>
        {/* The two ways the team works: a two-sided pick, the line under it says what the chosen one means. */}
        <div className="team-mode row" role="radiogroup" aria-label="Como a equipe trabalha">
          <button type="button" role="radio" aria-checked={!team} className={!team ? "on" : ""} onClick={() => setTeam(false)}>
            <Icon name="bubble.left.and.bubble.right" size={12} weight="semibold" />Todos conversam
          </button>
          <button type="button" role="radio" aria-checked={team} className={team ? "on" : ""} onClick={() => setTeam(true)}>
            <Icon name="crown" size={12} weight="semibold" />Com líder
          </button>
        </div>
        <span key={String(team)} className="t-small muted team-mode-line">{teamModeLine(team)}</span>
      </div>
      {team && picked.length >= 2 && (
        <>
          <div className="row" style={{ gap: 8 }}>
            <span className="t-small muted">Líder</span>
            <ChoiceMenu options={picked.map((id) => ({ id, title: name(id) }))} value={lead ?? ""} onChange={(v) => setLeader(String(v))} />
          </div>
          <div className="col" style={{ gap: 2, maxHeight: 160, overflowY: "auto" }}>
            {picked.map((id) => (
              <div key={id} className="row" style={{ gap: 8 }}>
                <span className="t-small one-line" style={{ width: 110, flexShrink: 0 }}>{name(id)}</span>
                <input className="field quiet-field" value={roles[id] ?? ""} placeholder={id === lead ? "Cargo do líder" : "Cargo (ex.: Design)"}
                  onChange={(e) => setRoles({ ...roles, [id]: [...e.target.value].slice(0, 40).join("") })} />
              </div>
            ))}
          </div>
        </>
      )}
      {problem && <div className="create-note bad"><Icon name="exclamationmark.circle" size={13} />{problem}</div>}
      <div className="create-divider" />
      <div className="create-actions">
        <Button variant="ghost" onClick={close} disabled={working}>Cancelar</Button>
        <Button variant="primary" disabled={!valid || working} onClick={() => void create()}>{working ? "Criando…" : channel ? "Criar canal" : "Criar equipe"}</Button>
      </div>
    </Sheet>
  );
}

/** A Bot to pick: its mascot and name, lit with a check when it's in. */
function Tile({ bot, on, full, onClick }: { bot: BotRow; on: boolean; full: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`team-tile${on ? " on" : ""}`} disabled={!on && full} aria-pressed={on} aria-label={bot.name} title={bot.label || bot.description || undefined} onClick={onClick}>
      <span className="team-tile-face">
        <BotAvatar seed={bot.avatar_seed} photo={bot.avatar_url} size={44} />
        {on && <span className="team-check"><Icon name="checkmark" size={10} weight="bold" color="var(--on-accent)" /></span>}
      </span>
      <span className={`t-small one-line${on ? " semibold" : " muted"}`}>{bot.name}</span>
    </button>
  );
}
