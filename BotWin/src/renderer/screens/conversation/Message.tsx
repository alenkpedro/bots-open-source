// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// One row of the chat: bubbles with the time inside (like WhatsApp), hover actions and reactions,
// and every card kind (MessageRow, BotMessage, UserMessage in ConversationView.swift; MessageBubble,
// SystemNote, MessageTime in Chat.swift; spec/screens.md §4).
import { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { voiceNote } from "../../lib/voice.ts";
import { VoiceMessageCard } from "./VoiceMessage.tsx";
import { useApp, toggleReaction, showMenu, requestQuote, togglePinMessage, askPDF, jumpToQuoted, continueWork, undoSend, type MenuItem } from "../../lib/store.ts";
import type { FileRow, MessageRow } from "../../lib/models.ts";
import { isLoginCard, snake } from "../../lib/models.ts";
import {
  myReactions, reactionGroups, canReply, canEdit, canMakePDF, canContinue, file as fileOf, replies, replyQuoteOf, isColleague, attachments as attachmentsOf,
  transcript, keyRequest, ruleProposal, plan as planOf, replyItems, gmailPlan, sentUndo, type ReactionGroup,
} from "../../lib/derive.ts";
import { pageRef } from "../../lib/pages.ts";
import { viaShareSheet } from "../../lib/conversationExtra.ts";
import { inliningSources } from "../../lib/markdown.ts";
import { relative } from "../../lib/text.ts";
import { native } from "../../lib/native.ts";
import { Markdown, MentionText } from "../../ui/Markdown.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar } from "../../ui/Avatar.tsx";
import { BotThinking } from "../../ui/Indicators.tsx";
import { Popover } from "../../ui/kit.tsx";
import { menuHandler, ReactionsRow, REACTIONS } from "../../ui/AppMenu.tsx";
import { speak, isSpeaking } from "../../lib/speech.ts";
import {
  ApprovalMessage, ChartCard, ConnectorCardView, DraftCard, FileOrImage, HandoffMessage, QuestionMessage, RoutineTrigger, TakeoverRequest, VoiceMemoBubble, WidgetCard,
} from "./Cards.tsx";
import { LoginCard } from "./LoginCards.tsx";
import { CallSummaryRow, CopyReplyButton, InfoLine, ReactionPill, RoutineNotice, SentLine, ShareSheetCaption, StepsLine, StoppedCard, UsedLoginLine } from "./Lines.tsx";
import { GmailPlanCard, KeyRequestCard, PlanCard, RepliesCard, RuleProposalCard } from "./WorkCards.tsx";
import { MediaAlbum } from "./Media.tsx";
import { PageCard } from "../pages/PageCard.tsx";

export type RowActions = { onReply: (m: MessageRow) => void; onThread?: (m: MessageRow) => void; inThread?: boolean };

/** "14:32". */
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** Letters and digits only, lowercased: the Markdown drawn may lose its * and #. */
const letters = (s: string) => s.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "");
/** The text selected in this message right now, if it's a passage of it ("Citar"). */
function selectedPassage(m: MessageRow): string | null {
  const picked = window.getSelection()?.toString().trim() ?? "";
  const p = letters(picked);
  return p && letters(m.body).includes(p) ? picked : null;
}

/**
 * A message's menu (right click, or "…"): reactions on top (a Bot's message, from a right click),
 * then Citar (the passage you selected), Responder, Responder em tópico, read aloud, copy and the id.
 */
export function messageMenu(m: MessageRow, a: RowActions, reactions = m.author_kind === "bot"): MenuItem[] {
  const items: MenuItem[] = [];
  if (reactions) items.push({ kind: "custom", render: () => <ReactionsRow onPick={(e) => void toggleReaction(m, e)} /> }, { kind: "divider" });
  const replyable = !a.inThread && canReply(m);
  const picked = replyable ? selectedPassage(m) : null;
  // "Citar": the passage goes to the composer as a quote, and the Bot reads only that.
  if (picked) items.push({ kind: "item", icon: "text.quote", title: "Citar", action: () => requestQuote(m, picked) });
  if (canReply(m)) items.push({ kind: "item", icon: "arrowshape.turn.up.left", title: "Responder", action: () => a.onReply(m) });
  if (!a.inThread && !m.thread_parent_id && a.onThread) items.push({ kind: "item", icon: "bubble.left.and.bubble.right", title: "Responder em tópico", action: () => a.onThread!(m) });
  if (m.author_kind === "bot") {
    const on = isSpeaking(m.id);
    items.push({ kind: "item", icon: on ? "stop.fill" : "speaker.wave.2", title: on ? "Parar leitura" : "Ler em voz alta", action: () => speak(m) });
  }
  if (["text", "voice", "file", "question"].includes(m.kind)) {
    const pinned = m.payload?.pinned_at != null;
    items.push({ kind: "item", icon: pinned ? "pin.slash" : "pin", title: pinned ? "Desafixar" : "Fixar", action: () => void togglePinMessage(m) });
  }
  if (canEdit(useApp.getState(), m)) items.push({ kind: "item", icon: "pencil", title: "Editar", action: () => useApp.setState({ editingMessageId: m.id }) });
  if (canMakePDF(m)) items.push({ kind: "item", icon: "doc.richtext", title: "Gerar PDF", action: () => void askPDF(m) });
  items.push({ kind: "item", icon: "doc.on.doc", title: "Copiar", action: () => void native.files.clipboardWrite(m.body) });
  items.push({ kind: "item", icon: "number", title: "Copiar ID da mensagem", action: () => void native.files.clipboardWrite(m.id) });
  return items;
}

/** The message you're replying to, quoted: a bar, who said it, two lines of it (Replies.swift ReplyQuote). */
export const oneLine = (s: string) => s.replace(/(\*\*|__|`|^#+\s*)/gm, "").replace(/\s+/g, " ").trim();
export function ReplyQuoteView({ author, text, onBubble }: { author: string; text: string; onBubble?: boolean }) {
  return (
    <div className={`reply-quote${onBubble ? " on-bubble" : ""}`} aria-label={`Em resposta a ${author}: ${oneLine(text)}`}>
      <span className="reply-quote-bar" />
      <span className="col" style={{ gap: 1, minWidth: 0 }}>
        <span className="t-small semibold reply-quote-author">{author}</span>
        <span className="t-small two-lines reply-quote-text">{oneLine(text)}</span>
      </span>
    </div>
  );
}

/** Beside a message on hover: react (Bot messages), reply, and more (also on a line's top right, MessageLines.tsx). */
export function Actions({ m, a, side }: { m: MessageRow; a: RowActions; side: "bot" | "user" }) {
  const [react, setReact] = useState<DOMRect | null>(null);
  const mine = useApp(useShallow((s) => myReactions(s, m).map((r) => r.emoji)));
  return (
    <div className={`msg-actions ${side}${react ? " open" : ""}`}>
      {side === "bot" && <button type="button" title="Reagir" aria-label="Reagir" onClick={(e) => setReact((e.currentTarget as HTMLElement).getBoundingClientRect())}><Icon name="face.smiling" size={15} weight="medium" /></button>}
      {canReply(m) && !a.inThread && <button type="button" title="Responder" aria-label="Responder" onClick={() => a.onReply(m)}><Icon name="arrowshape.turn.up.left" size={15} weight="medium" /></button>}
      {/* The Bot's answer, whole, in one click. */}
      {m.author_kind === "bot" && m.body && <CopyReplyButton text={m.body} />}
      <button type="button" title="Mais ações" aria-label="Mais ações" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); showMenu(messageMenu(m, a, false), { x: r.left, y: r.bottom }); }}><Icon name="ellipsis" size={15} weight="medium" /></button>
      {react && (
        <Popover anchor={react} onClose={() => setReact(null)} placement="below" align="center">
          <div className="reaction-picker">
            {REACTIONS.map((e) => (
              <button key={e} type="button" className={mine.includes(e) ? "on" : ""} aria-label={mine.includes(e) ? `Remover reação ${e}` : `Reagir com ${e}`}
                onClick={() => { setReact(null); void toggleReaction(m, e); }}>{e}</button>
            ))}
          </div>
        </Popover>
      )}
    </div>
  );
}

/** Everyone's reactions on a message, as strings (fresh objects would never compare equal and re-render forever). */
function useReactionGroups(m: MessageRow): ReactionGroup[] {
  const keys = useApp(useShallow((s) => reactionGroups(s, m).map((g) => `${g.emoji}\u0000${g.names.join("\u0000")}`)));
  return useMemo(() => keys.map((k) => { const [emoji, ...names] = k.split("\u0000"); return { emoji, names }; }), [keys]);
}

/** The time in the bubble's bottom corner (WhatsApp). */
function BubbleTime({ at }: { at: string }) {
  return <span className="bubble-time" aria-label={`Enviada às ${clock(at)}`}>{clock(at)}</span>;
}

/** A Bot message (the one still writing shows in the working line at the end, not here); hover shows the actions. */
export function BotMessage({ m, a }: { m: MessageRow; a: RowActions }) {
  const seed = useApp((s) => s.bots[m.author_bot_id ?? ""]?.avatar_seed ?? "");
  const groups = useReactionGroups(m);
  const body = useMemo(() => inliningSources(m.body).body, [m.body]);
  if (m.status === "streaming") return <div className="msg-line bot"><BotThinking key="typing" seed={seed} phase="typing" /></div>;
  return (
    <div className="msg-line bot">
      <div className={`bubble-wrap${groups.length ? " has-reactions" : ""}`} onContextMenu={menuHandler(() => messageMenu(m, a))}>
        <div className="bubble bot">
          <Markdown text={body} className="bubble-md" />
          <BubbleTime at={m.created_at} />
          {/* Everyone's reactions in one pill on the bubble's edge, like WhatsApp; a click on an emoji joins or leaves it. */}
          {groups.length > 0 && <ReactionPill groups={groups} mine={false} onToggle={(e) => void toggleReaction(m, e)} />}
        </div>
        <Actions m={m} a={a} side="bot" />
      </div>
    </div>
  );
}

/**
 * Your message: the quote of what it replies to (a click goes to it), "@Name" in bold, the time inside, the
 * reactions on its edge. A colleague's (a group with colleagues) sits on the left, without your colour.
 */
export function UserMessage({ m, a }: { m: MessageRow; a: RowActions }) {
  const quote = useApp(useShallow((s) => replyQuoteOf(s, m)));
  const colleague = useApp((s) => isColleague(s, m));
  const groups = useReactionGroups(m);
  return (
    <div className={`msg-line ${colleague ? "bot" : "user"}`}>
      <div className={`bubble-wrap${groups.length ? " has-reactions" : ""}`} onContextMenu={menuHandler(() => messageMenu(m, a, false))}>
        <div className={`bubble ${colleague ? "person" : "user"}`}>
          {quote && (
            <button type="button" className="quote-btn" title="Vai para a mensagem respondida" onClick={() => jumpToQuoted(m)}>
              <ReplyQuoteView author={quote.author} text={quote.text} onBubble={!colleague} />
            </button>
          )}
          <span className="selectable user-text" data-no-i18n=""><MentionText text={m.body} ink={colleague ? undefined : "var(--accent-on-bubble)"} /><span className="time-room" aria-hidden>{" " + clock(m.created_at)}</span></span>
          <BubbleTime at={m.created_at} />
          {groups.length > 0 && <ReactionPill groups={groups} mine={!colleague} onToggle={(e) => void toggleReaction(m, e)} />}
        </div>
        <Actions m={m} a={a} side={colleague ? "bot" : "user"} />
      </div>
    </div>
  );
}

/**
 * A message's words in a channel drawn in lines (ChatLines.swift LineText): a Bot's in markdown (while it writes, the
 * dots), yours or a colleague's as written with what it replies to on top, everyone's reactions under it. No bubble.
 */
function LineBody({ m, a }: { m: MessageRow; a: RowActions }) {
  const seed = useApp((s) => s.bots[m.author_bot_id ?? ""]?.avatar_seed ?? "");
  const quote = useApp(useShallow((s) => (m.author_kind === "user" ? replyQuoteOf(s, m) : null)));
  const groups = useReactionGroups(m);
  const body = useMemo(() => (m.author_kind === "bot" ? inliningSources(m.body).body : m.body), [m.body, m.author_kind]);
  if (m.author_kind === "bot" && m.status === "streaming") return <BotThinking key="typing" seed={seed} phase="typing" />;
  return (
    <div className="line-body" onContextMenu={menuHandler(() => messageMenu(m, a, m.author_kind === "bot"))}>
      {quote && (
        <button type="button" className="quote-btn" title="Vai para a mensagem respondida" onClick={() => jumpToQuoted(m)}>
          <ReplyQuoteView author={quote.author} text={quote.text} />
        </button>
      )}
      {m.author_kind === "bot" ? <Markdown text={body} className="line-md" />
        : <span className="selectable line-text" data-no-i18n=""><MentionText text={m.body} /></span>}
      {groups.length > 0 && <div className="line-reactions"><ReactionPill groups={groups} mine={false} onToggle={(e) => void toggleReaction(m, e)} /></div>}
    </div>
  );
}

function Attachments({ m, right }: { m: MessageRow; right: boolean }) {
  const files = useApp(useShallow((s) => attachmentsOf(s, m)));
  if (!files.length) return null;
  return (
    <div className={`col attachments ${right ? "user" : ""}`}>
      {files.map((f) => {
        // An audio you sent: its words, written down on this PC.
        const words = transcript(f, m);
        return <div key={f.id} className="col" style={{ gap: 4, alignItems: right ? "flex-end" : "flex-start" }}>
          <FileOrImage f={f} />
          {words && <span className="t-small muted selectable" style={{ maxWidth: 420, textAlign: right ? "right" : "left" }}>{words}</span>}
        </div>;
      })}
    </div>
  );
}

export function ThreadSummary({ m, onOpen }: { m: MessageRow; onOpen: () => void }) {
  // Under every message: only its replies and the Bots, not the whole state (it redrew each row on every token).
  const list = useApp(useShallow((s) => replies(s, m.id)));
  const bots = useApp((s) => s.bots);
  if (!list.length) return null;
  const faces = [...new Set(list.map((r) => r.author_bot_id ?? "user"))].slice(0, 3);
  return (
    <button type="button" className="thread-summary" onClick={onOpen}>
      <span className="row">{faces.map((id, i) => {
        const b = bots[id];
        return <span key={id} style={{ marginLeft: i ? -4 : 0 }}>{b ? <BotAvatar seed={b.avatar_seed} photo={b.avatar_url} size={16} /> : <span className="person-avatar" style={{ width: 16, height: 16 }} />}</span>;
      })}</span>
      <span className="t-small semibold" style={{ color: "var(--link)" }}>{list.length === 1 ? "1 resposta" : `${list.length} respostas`}</span>
      <span className="t-caption subtle" style={{ fontWeight: 400 }}>{relative(list[list.length - 1].created_at)}</span>
      <Icon name="chevron.right" size={9} color="var(--text-subtle)" />
    </button>
  );
}

/**
 * A line from the app itself in the chat (the task board telling a Bot "Quadro: …"): small and muted
 * with its icon, like the other notices, not a bubble with nobody behind it; its "@Name" mentions open that Bot's chat.
 */
export function SystemNote({ text, board }: { text: string; board?: boolean }) {
  return (
    <div className="system-note t-small muted">
      <Icon name={board ? "checklist" : "info.circle"} size={11} weight="medium" color="var(--text-subtle)" style={{ marginTop: 2 }} />
      <span className="selectable"><MentionText text={text} /></span>
    </div>
  );
}

/** Under this card (voice, draft, question, file): the last of its speaker's run, or the next one comes 5+ minutes later. */
export function showsTime(m: MessageRow, next: MessageRow | undefined): boolean {
  if (!["voice", "draft", "question", "file"].includes(m.kind) || m.author_kind === "system" || m.status === "streaming") return false;
  if (!next) return true;
  return next.author_kind !== m.author_kind || next.author_bot_id !== m.author_bot_id || Date.parse(next.created_at) - Date.parse(m.created_at) > 300_000;
}
export function MessageTime({ at, mine, leading = 0 }: { at: string; mine: boolean; leading?: number }) {
  return <div className="message-time t-caption subtle" style={{ textAlign: mine ? "right" : "left", paddingLeft: mine ? 4 : 4 + leading }} aria-label={`Enviada às ${clock(at)}`}>{clock(at)}</div>;
}

/** The message's own view (no avatar or name column; the list adds those). `inGroup`: notices line up with the bubbles. `album`: photos and videos sent in a row with it. */
/** `lines`: a channel in lines (MessageLines.tsx): the words without a bubble, the face and name drawn around them. */
export function MessageContent({ m, a, inGroup, album, lines }: { m: MessageRow; a: RowActions; inGroup?: boolean; album?: FileRow[]; lines?: boolean }) {
  const f = useApp((s) => (m.kind === "file" ? fileOf(s, m) : null));
  const right = useApp((s) => m.author_kind === "user" && !isColleague(s, m));
  const bot = useApp((s) => s.bots[m.author_bot_id ?? ""]?.name ?? null);
  const continues = useApp((s) => (m.kind === "status" ? canContinue(s, m) : false));
  if (snake(m.payload, "call_end") != null) return <CallSummaryRow m={m} />;
  if (m.author_kind === "system" && snake(m.payload, "routine_fatigue") != null) return <RoutineNotice m={m} />;
  if (m.author_kind === "system" && m.payload?.routine_id) return <RoutineTrigger m={m} />;
  switch (m.kind) {
    case "handoff": return <HandoffMessage m={m} />;
    case "question": return <QuestionMessage m={m} />;
    case "approval": return <ApprovalMessage m={m} />;
    case "connector_card": return <ConnectorCardView m={m} />;
    case "chart": return <ChartCard m={m} />;
    case "widget": {
      // Organizing many e-mails, a key the Bot needs, its plan of steps, replies to approve: native cards, not the page.
      const gp = gmailPlan(m); if (gp) return <GmailPlanCard m={m} plan={gp} />;
      const k = keyRequest(m); if (k) return <KeyRequestCard m={m} k={k} />;
      const rp = ruleProposal(m); if (rp) return <RuleProposalCard m={m} p={rp} />;
      const pl = planOf(m); if (pl) return <PlanCard plan={pl} />;
      const items = replyItems(m); if (items) return <RepliesCard m={m} items={items} />;
      // A living page: its card, or one line when the Bot updated it (screens/pages).
      if (pageRef(m)) return <PageCard m={m} />;
      return <WidgetCard m={m} />;
    }
    case "voice": return <VoiceMemoBubble m={m} />;
    case "file":
      if (album && album.length > 1) return <MediaAlbum files={album} />;
      return f ? <FileOrImage f={f} /> : null;
    case "draft": return <DraftCard key={`${m.id}-${String(m.payload?.draft_status ?? "")}`} m={m} />;
    case "status": {
      const steps = m.payload?.steps;
      if (Array.isArray(steps)) {
        // What the Bot did in this turn, under its answer, closed (isBackstage keeps the rest out).
        const ms = Array.isArray(m.payload?.ms) ? (m.payload.ms as unknown[]).filter((x): x is number => typeof x === "number") : [];
        return <div style={{ paddingLeft: 4 }}><StepsLine steps={steps.filter((x): x is string => typeof x === "string")} seconds={Number(m.payload?.seconds ?? 0) || 0} done={m.payload?.done != null} who={bot} ms={ms} /></div>;
      }
      if (snake(m.payload, "relay_sent") != null) return <div style={{ paddingLeft: 4 }}><SentLine text={m.body} undone={m.payload?.undone != null} until={sentUndo(m)} onUndo={() => void undoSend(m)} /></div>;
      const used = snake(m.payload, "used_login");
      if (used != null) {
        const site = typeof used === "object" && used && !Array.isArray(used) && typeof (used as Record<string, unknown>).site === "string" ? (used as Record<string, string>).site : "site";
        return <UsedLoginLine site={site} onOpen={() => useApp.setState({ settingsPage: "Pagamentos e logins", showSettings: true })} />;
      }
      if (m.payload?.takeover != null) return <TakeoverRequest m={m} />;
      if (isLoginCard(m)) return <LoginCard m={m} />;
      // It stopped: a card, and one click picks up where it was.
      if (m.status === "error") return <div style={{ paddingLeft: 4 }}><StoppedCard text={m.body} onContinue={continues ? () => void continueWork(m) : null} /></div>;
      return <InfoLine text={m.body} onContinue={continues ? () => void continueWork(m) : null} />;
    }
    case "text":
      if (m.author_kind === "system") return <div style={{ paddingLeft: inGroup ? 26 + 8 : 4 }}><SystemNote text={m.body} board={m.payload?.board != null} /></div>;
  }
  // A voice message from the Mac or the iPhone: the player and its words, not the text with an audio file.
  const voice = voiceNote(m);
  if (voice) return <div className={`msg-line ${right && !lines ? "user" : "bot"}`} onContextMenu={menuHandler(() => messageMenu(m, a, false))}><VoiceMessageCard m={m} note={voice} mine={right && !lines} /></div>;
  const hasFiles = Array.isArray(m.payload?.attachments) && (m.payload.attachments as unknown[]).length > 0;
  return (
    <>
      {(m.body.trim() || !hasFiles || m.status === "streaming") && (lines ? <LineBody m={m} a={a} /> : m.author_kind === "user" ? <UserMessage m={m} a={a} /> : <BotMessage m={m} a={a} />)}
      <Attachments m={m} right={right && !lines} />
      {viaShareSheet(m) && <ShareSheetCaption mine={right && !lines} />}
    </>
  );
}
