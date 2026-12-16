// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Mudar o cérebro de vários Bots" (NewBotViews.swift BrainForManySheet): pick them (all, a folder,
// a team, or one by one) and one brain. Each Bot keeps its own reserve.
import { useState } from "react";
import { useApp, setEngineForMany, defaultBrain } from "../../lib/store.ts";
import { modelBadge, myBots } from "../../lib/derive.ts";
import { isContainer } from "../../lib/models.ts";
import { Button } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar } from "../../ui/Avatar.tsx";
import { Sheet, BrainMenu } from "./parts.tsx";

export function BrainForManySheet() {
  const s = useApp();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [brain, setBrain] = useState<string | null>(() => defaultBrain());
  const [done, setDone] = useState<{ text: string; bad?: boolean } | null>(null);
  const [working, setWorking] = useState(false);
  const close = () => useApp.setState({ showBrainForMany: false });
  // Only your own Bots (myBots): a colleague's guest Bot runs on their computer, with their brain.
  const bots = myBots(s).filter((b) => !b.hidden).sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { numeric: true }));
  const containers = Object.values(s.conversations).filter(isContainer).sort((a, b) => ((a.title ?? "") < (b.title ?? "") ? -1 : 1));
  const flip = (id: string) => { const n = new Set(picked); if (n.has(id)) n.delete(id); else n.add(id); setPicked(n); };
  const apply = async () => {
    if (!picked.size || working) return;
    setWorking(true); setDone(null);
    const n = picked.size, ok = await setEngineForMany([...picked], brain);
    setWorking(false);
    if (ok === n) setDone({ text: `Pronto: ${n} Bot${n === 1 ? "" : "s"} com o cérebro novo.` });
    else setDone({ text: ok ? `Só ${ok} de ${n} Bots ficaram com o cérebro novo. Tente de novo.` : "O cérebro não mudou. Tente de novo.", bad: true });
  };
  return (
    <Sheet width={520} onClose={close}>
      <div className="create-title">Mudar o cérebro de vários Bots</div>
      <div className="row" style={{ gap: 4, flexWrap: "wrap" }}>
        <Button variant="ghost" size="sm" onClick={() => setPicked(new Set(bots.map((b) => b.id)))}>Todos</Button>
        <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())}>Nenhum</Button>
        {containers.map((c) => <Button key={c.id} variant="ghost" size="sm" onClick={() => setPicked(new Set([...picked, ...c.bot_ids]))}>{c.title ?? "Equipe"}</Button>)}
      </div>
      <div className="pick-list" style={{ height: 300 }}>
        {bots.map((b) => {
          const on = picked.has(b.id);
          return (
            <button key={b.id} type="button" className="pick-row plain" aria-pressed={on} onClick={() => flip(b.id)}>
              <Icon name={on ? "checkmark.square.fill" : "square"} size={15} color={on ? "var(--accent)" : "var(--text-subtle)"} />
              <BotAvatar seed={b.avatar_seed} photo={b.avatar_url} size={22} />
              <span className="t-body grow one-line">{b.name}</span>
              <span className="t-caption subtle">{modelBadge(s, b) ?? "Automático"}</span>
            </button>
          );
        })}
      </div>
      <div className="row" style={{ gap: 8 }}>
        <span className="t-small muted">Novo cérebro</span>
        <BrainMenu value={brain} onChange={setBrain} />
      </div>
      {done && <div className={`create-note${done.bad ? " bad" : ""}`}><Icon name={done.bad ? "exclamationmark.circle" : "checkmark.circle"} size={13} />{done.text}</div>}
      <div className="create-actions">
        <Button variant="secondary" onClick={close}>Fechar</Button>
        <Button variant="primary" disabled={!picked.size || working} loading={working} onClick={() => void apply()}>{picked.size < 2 ? "Mudar" : `Mudar ${picked.size} Bots`}</Button>
      </div>
    </Sheet>
  );
}
