// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Tópicos on Windows (Topics.swift): the card a topic shows in the group's chat, the top of an open topic with its
// approvals, and "Novo tópico" (Pessoa1 22/10, Alex 26/10).
import { useState } from "react";
import { useApp, useDerived, setTopicDecides, setTopicOpen, removeTopicRule, openTopic } from "../../lib/store.ts";
import type { MessageRow } from "../../lib/models.ts";
import { replies } from "../../lib/derive.ts";
import { topic, type TopicInfo } from "../../lib/topics.ts";
import { Button, FloatingField, Toggle } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { PanelSheet } from "../panel/PanelParts.tsx";

/** "agora", "há 6 min", "há 2 h", then the day. */
export function topicAgo(iso: string, now = Date.now()): string {
  const s = (now - Date.parse(iso)) / 1000;
  if (s < 60) return "agora";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86_400) return `há ${Math.floor(s / 3600)} h`;
  return new Date(iso).toLocaleDateString("pt-BR", { day: "numeric", month: "short" });
}

/** A topic in the group's chat: its name, how much was said, Abrir. */
export function TopicCard({ m, onOpen }: { m: MessageRow; onOpen: () => void }) {
  const said = useDerived((s) => replies(s, m.id));
  const t = topic(m);
  if (!t) return null;
  const last = said.at(-1)?.created_at ?? m.created_at;
  return (
    <button type="button" className="topic-card" onClick={onOpen} aria-label={`Tópico ${t.title}. Abrir`}>
      <span className="topic-tile"><Icon name={t.open ? "number" : "checkmark.circle"} size={15} color={t.open ? "var(--accent-ink)" : "var(--text-subtle)"} /></span>
      <span className="col grow" style={{ gap: 1, minWidth: 0, textAlign: "left" }}>
        <span className="row" style={{ gap: 6, alignItems: "center" }}>
          <span className="t-body semibold one-line">{t.title}</span>
          {!t.open && <span className="row-tag">Fechado</span>}
        </span>
        <span className="t-small muted one-line">{said.length ? `${said.length} ${said.length === 1 ? "mensagem" : "mensagens"} · ${topicAgo(last)}` : "Tópico novo"}</span>
      </span>
      <span className="t-small semibold" style={{ color: "var(--accent-ink)" }}>Abrir</span>
    </button>
  );
}

/** The top of an open topic: "Decidir por mim" here, what's freed here (with Tirar), Fechar / Reabrir. */
export function TopicHeader({ t }: { t: TopicInfo }) {
  return (
    <div className="topic-header col" style={{ gap: 6 }}>
      <div className="row" style={{ gap: 10, alignItems: "center" }}>
        <span className="col grow" style={{ gap: 1, minWidth: 0 }}>
          <span className="t-small medium">Decidir por mim neste tópico</span>
          <span className="t-caption muted" style={{ fontWeight: 400 }}>Para todos os Bots daqui. Senha, dinheiro e apagar continuam pedindo.</span>
        </span>
        <Toggle checked={t.decide} onChange={(v) => void setTopicDecides(t.id, v)} label="Decidir por mim neste tópico" />
      </div>
      {t.allow.length > 0 && (
        <div className="col" style={{ gap: 2 }}>
          <span className="t-caption semibold subtle">Liberado neste tópico</span>
          {t.allow.map((rule) => (
            <div key={rule} className="row" style={{ gap: 6, alignItems: "center" }}>
              <span className="mono t-small grow one-line" title={rule}>{rule}</span>
              <Button variant="ghost" size="sm" onClick={() => void removeTopicRule(t.id, rule)}>Tirar</Button>
            </div>
          ))}
        </div>
      )}
      <div><Button variant="ghost" size="sm" onClick={() => void setTopicOpen(t.id, !t.open)}>{t.open ? "Fechar tópico" : "Reabrir tópico"}</Button></div>
    </div>
  );
}

/** "Novo tópico": a name, then it shows in the chat and in the group's panel. */
export function NewTopicSheet({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const live = useApp((s) => s.connection.kind === "live");
  const create = () => { if (!title.trim()) return; void openTopic(conversationId, title); onClose(); };
  return (
    <PanelSheet title="Novo tópico" width={420} done={null} onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!title.trim() || !live} onClick={create}>Criar</Button></>}>
      <div className="col" style={{ gap: 10 }}>
        <span className="t-small muted">Um projeto dentro da equipe: cada Bot tem uma sessão só dele aqui, e as aprovações valem só aqui.</span>
        <FloatingField label="Nome (ex.: Episódio 4)" value={title} onChange={setTitle} limit={80} autoFocus onEnter={create} />
      </div>
    </PanelSheet>
  );
}
