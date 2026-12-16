// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Nova pasta" (NewBotViews.swift NewFolderSheet): a name, and the teams and Bots that live in it (each Bot lives
// in one folder at most; a team is in a folder when all its Bots are). In the sheets' frame, with teams too: it was
// a long grey paragraph over a list of Bots only (Alex, 28/10: "muito feio", no teams). "Nova pasta…" from a Bot's
// or a team's menu opens it with that one picked.
import { useState } from "react";
import { useApp, createFolder } from "../../lib/store.ts";
import { folderOf, folderOfTeam, groupTitle, members, myBots, ownTeams, primaryBot } from "../../lib/derive.ts";
import { Button } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar, GroupAvatar } from "../../ui/Avatar.tsx";
import { Sheet } from "./parts.tsx";

export function NewFolderSheet() {
  const s = useApp();
  const [name, setName] = useState("");
  const [bots, setBots] = useState<string[]>(() => { const b = useApp.getState().newFolderWith; return b ? [b] : []; });
  const [teams, setTeams] = useState<string[]>(() => { const t = useApp.getState().newFolderTeam; return t ? [t] : []; });
  const main = primaryBot(s)?.id;
  // Only your own Bots and teams: a colleague's isn't yours to put in a folder.
  const allBots = myBots(s).filter((b) => !b.hidden && b.id !== main).sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { numeric: true }));
  const allTeams = ownTeams(s);
  const picked = allTeams.filter((t) => teams.includes(t.id));
  const botIds = [...new Set([...bots, ...picked.flatMap((t) => t.bot_ids).filter((b) => b !== main)])];
  const teamOf = (id: string) => picked.find((t) => t.bot_ids.includes(id)) ?? null;
  const ok = botIds.length > 0 && !!name.trim();
  const summary = !teams.length && !botIds.length ? "Escolha o que vai na pasta"
    : [teams.length ? `${teams.length} ${teams.length === 1 ? "equipe" : "equipes"}` : null, `${botIds.length} ${botIds.length === 1 ? "Bot" : "Bots"}`].filter(Boolean).join(" · ");
  const close = () => useApp.setState({ showNewFolder: false, newFolderWith: null, newFolderTeam: null });
  const create = () => { if (!ok) return; void createFolder(name, botIds); close(); };
  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  return (
    <Sheet width={480} onClose={close} className="folder-sheet" onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); create(); } }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div className="folder-sheet-title">Nova pasta</div>
        <button type="button" className="icon-btn" aria-label="Fechar" onClick={close}><Icon name="xmark" size={13} weight="semibold" color="var(--text-muted)" /></button>
      </div>
      <div className="col" style={{ gap: 6 }}>
        <label className="folder-name">
          <Icon name="folder" size={16} color="var(--accent)" />
          <input value={name} placeholder="Nome da pasta" autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="t-small muted">Ficam juntos na lista e só enxergam uns aos outros e o Bot principal.</div>
      </div>
      <div className="folder-pick">
        {allTeams.length > 0 && (
          <>
            <div className="t-small semibold muted">Equipes</div>
            <div className="panel-group">
              {allTeams.map((t) => {
                const on = teams.includes(t.id);
                const f = folderOfTeam(s, t);
                return (
                  <button key={t.id} type="button" className="folder-row" aria-pressed={on} onClick={() => toggle(teams, setTeams, t.id)}>
                    <GroupAvatar members={members(s, t)} person="" size={28} cutout="var(--surface-2)" />
                    <span className="col grow" style={{ minWidth: 0 }}>
                      <span className="t-body one-line">{groupTitle(s, t)}</span>
                      <span className="t-caption subtle one-line">{[f ? `na pasta ${f.title ?? ""}` : null, `${t.bot_ids.length} Bots`].filter(Boolean).join(" · ")}</span>
                    </span>
                    <Icon name={on ? "checkmark.circle.fill" : "circle"} size={18} color={on ? "var(--accent)" : "var(--text-subtle)"} />
                  </button>
                );
              })}
            </div>
          </>
        )}
        <div className="t-small semibold muted">Bots</div>
        <div className="panel-group">
          {allBots.map((b) => {
            const team = teamOf(b.id);
            const on = !!team || bots.includes(b.id);
            const f = folderOf(s, b.id);
            const detail = team ? `com a equipe ${groupTitle(s, team)}` : f ? `na pasta ${f.title ?? ""}` : null;
            return (
              <button key={b.id} type="button" className="folder-row" aria-pressed={on} disabled={!!team} onClick={() => toggle(bots, setBots, b.id)}>
                <BotAvatar seed={b.avatar_seed} photo={b.avatar_url} size={28} />
                <span className="col grow" style={{ minWidth: 0 }}>
                  <span className="t-body one-line">{b.name}</span>
                  {detail && <span className="t-caption subtle one-line">{detail}</span>}
                </span>
                <Icon name={on ? "checkmark.circle.fill" : "circle"} size={18} color={on && !team ? "var(--accent)" : "var(--text-subtle)"} />
              </button>
            );
          })}
        </div>
      </div>
      <div className="row" style={{ gap: 8, alignItems: "center" }}>
        <span className="t-small muted grow">{summary}</span>
        <Button variant="secondary" onClick={close}>Cancelar</Button>
        <Button variant="primary" disabled={!ok} onClick={create}>Criar pasta</Button>
      </div>
    </Sheet>
  );
}
