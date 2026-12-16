// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The right panel: a Bot's page, a team, or a thread (DetailsPanel.swift, Groups.swift, ThreadPanel.swift). The
// Bot's page (Alex, 12/11) is the same as Editar Bot: Visão geral, Instruções, Memória, Atividade and "Mais", one
// bar to save (botPage/BotPage.tsx).
import { useEffect, useRef, useState } from "react";
import { useApp, sendInThread, type PendingAttachment } from "../../lib/store.ts";
import { replies } from "../../lib/derive.ts";
import { markdownFile } from "../../lib/export.ts";
import { native } from "../../lib/native.ts";
import { IconButton } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { TypingIndicator } from "../../ui/Indicators.tsx";
import { MessageContent } from "../conversation/Message.tsx";
import { useChatMentions } from "../conversation/ConversationView.tsx";
import { MentionProvider } from "../../ui/Markdown.tsx";
import { Composer } from "../conversation/Composer.tsx";
import { GroupPanel } from "./GroupPanel.tsx";
import { BotPage } from "./botPage/BotPage.tsx";
import "./panel.css";
import { TopicHeader } from "../conversation/Topics.tsx";
import { topic } from "../../lib/topics.ts";

export function RightPanel({ conversationId }: { conversationId: string }) {
  // Only what it draws: the whole state would redraw the panel on every token.
  const kind = useApp((s) => s.conversations[conversationId].kind);
  const bot = useApp((s) => s.bots[s.conversations[conversationId].bot_ids[0]]);
  const threadId = useApp((s) => (s.openThreadMessageId && s.messages[s.openThreadMessageId]?.conversation_id === conversationId ? s.openThreadMessageId : null));
  return (
    <div className="right-panel">
      <div className="panel-top-buttons">
        <button type="button" className="panel-circle" title="Compartilhar a conversa" onClick={async () => {
          const path = await markdownFile(conversationId);
          await native.files.saveAs({ defaultName: path.split(/[\\/]/).pop()!, copyFrom: path, extensions: ["md"] }).then((p) => { if (p) void native.files.reveal(p); });
        }}><Icon name="square.and.arrow.up" size={14} /></button>
        <button type="button" className="panel-circle" title="Fechar" aria-label="Fechar o perfil" onClick={() => useApp.setState({ showPanel: false })}><Icon name="xmark" size={13} weight="semibold" /></button>
      </div>
      {/* What scrolls fades under the buttons' line instead of being cut there (Iago's audit, 22/10). */}
      <div className="panel-top-fade" aria-hidden />
      {threadId ? <ThreadPanel parentId={threadId} /> : kind === "group" ? <GroupPanel conversationId={conversationId} /> : bot && <BotPage key={bot.id} bot={bot} />}
    </div>
  );
}

// ── Bot details: the Bot's page (botPage/BotPage.tsx, the Mac's BotPage.swift since 12/11) ──────────────

/** The Bot's screen in a window, opened from the chat too. */
export { ScreenSheet } from "./botPage/Sections.tsx";

// ── thread ─────────────────────────────────────────────────────────────────

function ThreadPanel({ parentId }: { parentId: string }) {
  const s = useApp();
  const parent = s.messages[parentId];
  const list = replies(s, parentId);
  const [draft, setDraft] = useState("");
  const [atts, setAtts] = useState<PendingAttachment[]>([]);
  const end = useRef<HTMLDivElement>(null);
  const mentions = useChatMentions(parent?.conversation_id ?? "");
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [list.length, list[list.length - 1]?.body.length]);
  if (!parent) return null;
  const busy = list[list.length - 1]?.author_kind === "user" && Object.values(s.runs).some((r) => r.conversation_id === parent.conversation_id && ["queued", "running", "waiting_user"].includes(r.status));
  const name = parent.author_bot_id ? s.bots[parent.author_bot_id]?.name : null;
  const actions = { onReply: () => {}, inThread: true };
  const t = topic(parent);
  return (
    <MentionProvider value={mentions}>
    <div className="col" style={{ height: "100%", minHeight: 0 }}>
      {/* Back on the left, not a second ✕ under the panel's: one ✕ closes the panel, this one goes back (ThreadPanel.swift, 10/11). */}
      <div className="row thread-header">
        <IconButton icon="chevron.left" label="Voltar" onClick={() => useApp.setState({ openThreadMessageId: null })} />
        <span className="t-callout grow one-line">{t?.title ?? "Tópico"}</span>
      </div>
      <div className="panel-scroll" style={{ padding: "12px 16px" }}>
        {/* A named topic: its approvals on top instead of the message it hangs from (Topics.tsx). */}
        {t ? <TopicHeader t={t} /> : <>
        {name && <div className="t-small medium muted" style={{ marginBottom: 2 }}>{name}</div>}
        <MessageContent m={parent} a={actions} />
        </>}
        <div className="row t-small muted" style={{ gap: 8, margin: "12px 0" }}>{list.length === 1 ? "1 resposta" : `${list.length} respostas`}<span style={{ flex: 1, height: 1, background: "var(--border)" }} /></div>
        <div className="col" style={{ gap: 12 }}>
          {list.map((m) => <div key={m.id}>{m.author_bot_id && <div className="t-small medium muted" style={{ marginBottom: 2 }}>{s.bots[m.author_bot_id]?.name}</div>}<MessageContent m={m} a={actions} /></div>)}
          {busy && <TypingIndicator label="Trabalhando…" />}
        </div>
        <div ref={end} />
      </div>
      <div style={{ padding: "0 12px 12px" }}>
        <Composer value={draft} onChange={setDraft} placeholder={t ? `Mensagem em ${t.title}` : "Responder no tópico"} allowAttach={false} attachments={atts} setAttachments={setAtts}
          onSend={() => { const t = draft.trim(); if (!t) return; setDraft(""); void sendInThread(parent.conversation_id, t, parent.id); }} disabled={s.connection.kind !== "live"} />
      </div>
    </div>
    </MentionProvider>
  );
}
