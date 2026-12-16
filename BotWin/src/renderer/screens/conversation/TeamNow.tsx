// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Agora" in the team chat's top bar, where the gallery button was (the Biblioteca is the gallery): who's working,
// waiting for you or for a teammate, at a glance; a click lists each member with its step, time and task (TeamViews.swift
// TeamNowButton). It used to be a section of the panel, repeating the members listed right under it (Alex, 28/10).
import { useEffect, useState } from "react";
import { useDerived, select, directConversation } from "../../lib/store.ts";
import { teamNow, type MemberNow } from "../../lib/derive.ts";
import type { Conversation } from "../../lib/models.ts";
import { elapsed } from "../../lib/text.ts";
import { Popover } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar } from "../../ui/Avatar.tsx";
import { Mascot } from "../../ui/Mascot.tsx";

const TINT: Record<MemberNow["kind"], string> = { working: "var(--success)", waitingYou: "var(--warning)", waitingBot: "var(--link)", queued: "var(--text-muted)", free: "var(--text-subtle)" };

export function TeamNowButton({ c }: { c: Conversation }) {
  const all = useDerived((s) => teamNow(s, c));
  const [at, setAt] = useState<DOMRect | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i); }, []);
  const working = all.filter((m) => m.kind === "working");
  const busy = all.filter((m) => m.kind !== "free"), free = all.filter((m) => m.kind === "free");
  const open = (botId: string) => { const d = directConversation(botId); if (d) { setAt(null); select(d.id); } };
  const waitingYou = all.some((m) => m.kind === "waitingYou");
  const label = waitingYou ? "Esperando você" : working.length ? `${working.length} trabalhando`
    : all.some((m) => m.kind === "waitingBot") ? "Esperando" : all.some((m) => m.kind === "queued") ? "Na fila" : null;
  return (
    <>
      <button type="button" className={label ? "team-now-pill" : "icon-btn"} style={label ? undefined : { width: 32, height: 32, color: "var(--text-muted)" }}
        title="Quem está fazendo o quê agora" aria-label={label ? `Equipe: ${label}` : "Equipe: ninguém trabalhando"}
        onClick={(e) => setAt(at ? null : e.currentTarget.getBoundingClientRect())}>
        {label ? (
          <>
            {working.length > 0 && (
              <span className="team-now-stack" style={{ width: 18 + (Math.min(working.length, 3) - 1) * 12 }}>
                {working.slice(0, 3).map((m, i) => <span key={m.bot.id} style={{ left: i * 12, zIndex: 3 - i }}><Mascot seed={m.bot.avatar_seed} size={18} /></span>)}
              </span>
            )}
            <span className="team-now-dot" style={{ background: waitingYou ? "var(--warning)" : working.length ? "var(--success)" : "var(--link)" }} />
            <span className="t-small medium one-line">{label}</span>
          </>
        ) : <Icon name="person.3" size={14} />}
      </button>
      {at && (
        <Popover anchor={at} onClose={() => setAt(null)} align="end">
          {/* One line per member at work, in a queue or waiting; the free ones together at the end (Alex, 28/10:
              two lines and the board's icon on each was too much). */}
          <div className="team-now-list">
            <div className="t-small semibold muted" style={{ padding: "12px 14px 4px" }}>Agora</div>
            {busy.map((m) => (
              <button key={m.bot.id} type="button" className="team-now-row" title={m.task ? `${m.bot.name}: ${m.task}` : `Abrir a conversa de ${m.bot.name}`} onClick={() => open(m.bot.id)}>
                <BotAvatar seed={m.bot.avatar_seed} photo={m.bot.avatar_url} size={20} working={m.kind === "working"} />
                <span className="t-small medium one-line" style={{ flexShrink: 0 }}>{m.bot.name}</span>
                <span className="t-small one-line grow" style={{ color: m.kind === "working" ? "var(--text-muted)" : TINT[m.kind] }}>{[m.state, m.kind === "working" ? null : m.task].filter(Boolean).join(" · ")}</span>
                {m.kind === "working" && m.since && <span className="t-caption subtle" style={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{elapsed(now - Date.parse(m.since)).replace(/^ · /, "")}</span>}
              </button>
            ))}
            {free.length > 0 && (
              <div className="team-now-free" style={busy.length ? undefined : { borderTop: "none" }}>
                <span className="t-small subtle">{busy.length ? "Livres" : "Todos livres"}</span>
                {free.map((m) => (
                  <button key={m.bot.id} type="button" className="row t-small muted" style={{ gap: 4 }} title={m.task ? `${m.bot.name}: ${m.task}` : `Abrir a conversa de ${m.bot.name}`} onClick={() => open(m.bot.id)}>
                    <BotAvatar seed={m.bot.avatar_seed} photo={m.bot.avatar_url} size={16} />{m.bot.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </Popover>
      )}
    </>
  );
}
