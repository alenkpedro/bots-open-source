// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The chat's quiet lines and small cards from Mac 1.2 (BotKitUI Chat.swift RefusedLine, UsedLoginLine, SentLine,
// RefusalReason, SendStateRow, StepsLine, ShareSheetCaption, MessageBubble's reactions pill; EmptyState.swift
// StoppedCard; CopyReply.swift; GroupPeople.swift OwnerDecidesLine; Call.swift CallSummaryRow).
import { useEffect, useRef, useState } from "react";
import { useApp, useDerived, setRoutineEnabled, testRoutine } from "../../lib/store.ts";
import type { MessageRow } from "../../lib/models.ts";
import { snake } from "../../lib/models.ts";
import { callLines, stoppedParts, type ReactionGroup } from "../../lib/derive.ts";
import { reactionsWho, sendingText, stepsTime, stepTime, stepsTitle } from "../../lib/conversationExtra.ts";
import { native } from "../../lib/native.ts";
import { Button, Dialog, Spinner } from "../../ui/kit.tsx";
import { Glyph } from "./Glyph.tsx";

/** "Parei por aqui": a Bot that stopped before finishing, a quiet card with what happened and Continuar under it. */
export function StoppedCard({ text, onContinue }: { text: string; onContinue?: (() => void) | null }) {
  const p = stoppedParts(text);
  return (
    <div className="stopped-card">
      <span className="stopped-icon"><Glyph name="pause.fill" size={11} weight="bold" color="var(--warning)" /></span>
      <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
        <span className="t-small semibold">{p.title}</span>
        <span className="t-small muted selectable">{p.detail}</span>
        {/* Under the words, not beside them. */}
        {onContinue && (
          <button type="button" className="pill-btn t-small semibold" style={{ marginTop: 4 }} onClick={onContinue}>
            <Glyph name="arrow.clockwise" size={12} weight="semibold" />Continuar
          </button>
        )}
      </div>
    </div>
  );
}

/** A routine that didn't run (botd routines.ts fatigue), as on the Mac (BotKitUI RoutineNotice): which one, why and
 *  what happens next, with Rodar agora (a test run) or, once it's off, Ligar de novo (Alex, 28/10). */
export function RoutineNotice({ m }: { m: MessageRow }) {
  const id = String(snake(m.payload, "routine_id") ?? "");
  const routine = useApp((s) => s.routines[id]);
  const off = snake(m.payload, "routine_fatigue") === "off";
  const name = routine?.name ?? String(snake(m.payload, "routine_name") ?? "Rotina");
  const reason = String(snake(m.payload, "routine_reason") ?? "");
  const why = reason ? reason.charAt(0).toUpperCase() + reason.slice(1) + "." : "";
  const detail = !why ? m.body : off ? `${why} Falhou 10 vezes seguidas; ligue de novo em Rotinas, no perfil do Bot.` : `${why} A rotina continua ligada e tenta de novo no próximo horário.`;
  const tint = off ? "var(--danger)" : "var(--warning)";
  const action = !routine ? null : off ? (routine.enabled ? null : { label: "Ligar de novo", icon: "power", run: () => void setRoutineEnabled(routine, true) })
    : { label: "Rodar agora", icon: "play.fill", run: () => void testRoutine(routine) };
  return (
    <div className="stopped-card">
      <span className="stopped-icon" style={{ background: `color-mix(in srgb, ${tint} 14%, transparent)` }}><Glyph name={off ? "xmark.circle" : "exclamationmark.circle"} size={13} weight="semibold" color={tint} /></span>
      <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
        <span className="t-caption muted">{off ? "Rotina desligada" : "A rotina não rodou"}</span>
        <span className="t-small semibold">{name}</span>
        <span className="t-small muted selectable" style={{ marginTop: 2 }}>{detail}</span>
        {action && (
          <button type="button" className="pill-btn t-small semibold" style={{ marginTop: 4 }} onClick={action.run}>
            <Glyph name={action.icon} size={12} weight="semibold" />{action.label}
          </button>
        )}
      </div>
    </div>
  );
}

/** An info line from a Bot ("Parei de esperar…"), with Continuar when it can pick up from there. */
export function InfoLine({ text, onContinue }: { text: string; onContinue?: (() => void) | null }) {
  return (
    <div className="row t-small status-line" style={{ gap: 8, alignItems: "center" }}>
      <span className="row muted" style={{ gap: 6 }}><Glyph name="info.circle" size={13} color="var(--text-muted)" /><span className="selectable">{text}</span></span>
      {onContinue && <Button size="sm" variant="secondary" onClick={onContinue}>Continuar</Button>}
    </div>
  );
}

/** Under a card you refused: the Bot stopped and won't try another way (Iago, tela 1). */
export function RefusedLine({ bot }: { bot: string }) {
  return <div className="quiet-line t-caption"><Glyph name="hand.raised" size={11} />{bot} parou e não vai tentar de outro jeito.</div>;
}

/** A login saved in Meus dados that botd typed in by itself: "Usei seu login do KaBuM! · Meus dados". */
export function UsedLoginLine({ site, onOpen }: { site: string; onOpen?: () => void }) {
  return (
    <div className="quiet-line t-caption">
      <Glyph name="key" size={10} weight="semibold" />
      <span>Usei seu login do {site}</span>
      {onOpen && <><span>·</span><button type="button" className="link-btn t-caption" onClick={onOpen}>Meus dados</button></>}
    </div>
  );
}

/** A message the Bot sent because you told it to: where and what, with Desfazer while its 10 s run (the bar emptying). */
export function SentLine({ text, undone, until, onUndo }: { text: string; undone: boolean; until: number | null; onUndo: () => void }) {
  const [asked, setAsked] = useState(false);
  const [now, setNow] = useState(Date.now());
  const left = until ? (until - now) / 1000 : 0;
  const open = left > 0 && !undone && !asked;
  useEffect(() => {
    if (!open) return;
    const i = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(i);
  }, [open]);
  return (
    <div className="col sent-line" style={{ gap: 4 }}>
      <div className="row" style={{ gap: 6, alignItems: "baseline" }}>
        <Glyph name={undone ? "arrow.uturn.backward" : "paperplane.fill"} size={11} weight="semibold" color={undone ? "var(--text-subtle)" : "var(--accent)"} style={{ alignSelf: "center" }} />
        <span className={`t-small selectable ${undone ? "subtle" : "muted"}`}>{text}</span>
        {open && <button type="button" className="link-btn t-small semibold" onClick={() => { setAsked(true); onUndo(); }}>Desfazer</button>}
      </div>
      {/* 3 px, emptying until it goes. */}
      {open && <div className="sent-bar"><span style={{ width: `${Math.min(1, left / 10) * 100}%` }} /></div>}
    </div>
  );
}

/** Right after Recusar: "Por quê? (opcional)", focused. Empty for 5 s, it goes away; written, it goes as your message. */
export function RefusalReason({ onSend, onGone }: { onSend: (text: string) => void; onGone: () => void }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  const typed = useRef("");
  typed.current = text;
  useEffect(() => {
    ref.current?.focus();
    const t = setTimeout(() => { if (!typed.current.trim()) onGone(); }, 5000);
    return () => clearTimeout(t);
  }, []);
  return (
    <input ref={ref} className="refusal-reason t-small" value={text} placeholder={"Por quê? (opcional) · ex.: \"eu mesmo respondo\""} aria-label="Por que você recusou (opcional)"
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); const t = text.trim(); if (t) onSend(t); onGone(); } else if (e.key === "Escape") onGone(); }} />
  );
}

/** In someone else's group, a card only its owner decides (his PC, his accounts): you see what waits. */
export function OwnerDecidesLine({ title, owner }: { title: string; owner: string | null }) {
  return (
    <div className="owner-line" aria-label={`${title}. Esperando ${owner ?? "o dono da equipe"} aprovar`}>
      <Glyph name="lock" size={14} color="var(--text-muted)" style={{ marginTop: 3 }} />
      <div className="col" style={{ gap: 2 }}>
        <span className="t-body">{title}</span>
        <span className="t-small muted">Esperando {owner ?? "o dono da equipe"} aprovar: é no computador ou numa conta dele.</span>
      </div>
    </div>
  );
}

/** A call in the chat, as one line ("Ligação · 0:38"); a click opens what was said on it. */
export function CallSummaryRow({ m }: { m: MessageRow }) {
  const [open, setOpen] = useState(false);
  const callId = typeof m.payload?.voice_call === "string" ? m.payload.voice_call : typeof m.payload?.call_id === "string" ? m.payload.call_id : null;
  // useDerived: callLines builds a new object on every read; plain useApp re-rendered forever (black window when a call ended, testers 25/10).
  const call = useDerived((s) => (callId ? callLines(s, callId, m.conversation_id) : null));
  const bot = useApp((s) => s.bots[s.conversations[m.conversation_id]?.bot_ids[0] ?? ""]?.name ?? "Bot");
  const late = typeof m.payload?.late === "string" ? m.payload.late : null;
  const secs = call?.seconds ?? 0;
  return (
    <div className="row" style={{ justifyContent: "center", padding: "4px 0" }}>
      <button type="button" className="call-pill t-small muted" onClick={() => setOpen(true)} aria-label="Ligação, ver o que foi dito">
        <Glyph name="phone.fill" size={11} weight="semibold" />
        <span className="medium">Ligação</span>
        {secs > 0 && <span style={{ fontVariantNumeric: "tabular-nums" }}>· {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</span>}
        <span className="subtle">{new Date(m.created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
      </button>
      {open && (
        <Dialog onClose={() => setOpen(false)} width={460}>
          <div className="col" style={{ gap: 16, maxHeight: "70vh" }}>
            <span className="t-title" style={{ paddingRight: 32 }}>Ligação</span>
            <div className="col" style={{ gap: 12, overflowY: "auto" }}>
              {!call?.lines.length && !late && <span className="t-body muted">Nada foi dito nesta ligação.</span>}
              {call?.lines.map((l) => <Said key={l.id} text={l.body} mine={l.author_kind === "user"} bot={bot} />)}
              {late && <Said text={late} mine bot={bot} />}
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
function Said({ text, mine, bot }: { text: string; mine: boolean; bot: string }) {
  return (
    <div className="col" style={{ gap: 2, alignItems: mine ? "flex-end" : "flex-start", textAlign: mine ? "right" : "left" }}>
      <span className="t-small subtle">{mine ? "Você" : bot}</span>
      <span className={`t-body selectable ${mine ? "muted" : ""}`}>{text}</span>
    </div>
  );
}

/** Over the field: what's going up ("Enviando 2 arquivos…"), or what didn't go, with Editar and Tentar de novo. */
/** `voice`: a voice message going up, its words written down first (true) or the recording itself (false); Chat.swift SendStateRow `.voice`. */
export function SendStateRow({ sending, failed, voice, onRetry, onEdit }: { sending?: number; failed?: string; voice?: boolean; onRetry?: () => void; onEdit?: () => void }) {
  if (failed != null) {
    return (
      <div className="row send-state" role="alert">
        <Glyph name="exclamationmark.circle.fill" size={13} color="var(--danger)" />
        <span className="t-small semibold danger" style={{ flexShrink: 0 }}>Não enviou</span>
        <span className="t-caption muted one-line grow" title={failed} style={{ fontWeight: 400 }}>{failed}</span>
        <Button size="sm" variant="ghost" onClick={onEdit}>Editar</Button>
        <Button size="sm" variant="secondary" onClick={onRetry}>Tentar de novo</Button>
      </div>
    );
  }
  return (
    <div className="row send-state" role="status">
      <Spinner size={12} />
      <span className="t-small muted grow">{voice != null ? (voice ? "Transcrevendo o áudio…" : "Enviando o áudio…") : sendingText(sending ?? 0)}</span>
    </div>
  );
}

/** Under a message sent from the iPhone's share sheet: where it came from. */
export function ShareSheetCaption({ mine }: { mine: boolean }) {
  return (
    <div className="t-caption subtle row" style={{ gap: 4, justifyContent: mine ? "flex-end" : "flex-start", padding: "2px 4px 0", fontWeight: 400 }}>
      <Glyph name="square.and.arrow.up" size={11} />Enviado pela folha de compartilhar
    </div>
  );
}

/**
 * What the Bot did in a turn, under its answer, closed: "Kirk fez 4 passos · 1 min 20 s"; open, each step with
 * a check and its own time (the last one "agora" while it works).
 */
export function StepsLine({ steps, seconds, done, who, ms }: { steps: string[]; seconds: number; done: boolean; who: string | null; ms: number[] }) {
  const [open, setOpen] = useState(false);
  const title = stepsTitle(steps.length, who);
  return (
    <div className="steps-line">
      <button type="button" className="row steps-head" onClick={() => setOpen(!open)} aria-expanded={open}
        aria-label={`${title}, ${stepsTime(seconds)}. ${open ? "Esconder" : "Mostrar"} os passos`}>
        <Glyph name="wrench.and.screwdriver" size={12} weight="semibold" color="var(--text-muted)" />
        <span className="t-small medium">{title}</span>
        {seconds > 0 && <span className="t-small muted">· {done ? "" : "até agora "}{stepsTime(seconds)}</span>}
        <span className="grow" />
        <Glyph name="chevron.down" size={11} weight="semibold" color="var(--text-subtle)" style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform var(--disclose)" }} />
      </button>
      {/* Still working and folded: the step it's on with light running over it, the one before fading above
          (ShimmerText in Chat.swift, Alex 29/10). */}
      {!done && !open && steps.length > 0 && (
        <div key={steps.length} className="col steps-now" aria-label={`Agora: ${steps[steps.length - 1]}`}>
          {steps.length > 1 && (
            <div className="row" style={{ gap: 8, alignItems: "baseline" }}>
              <span style={{ width: 14, display: "inline-flex", justifyContent: "center", alignSelf: "center" }}><Glyph name="checkmark" size={10} weight="bold" color="var(--success)" /></span>
              <span className="t-small subtle one-line grow">{steps[steps.length - 2]}</span>
            </div>
          )}
          <div className="row steps-current" style={{ gap: 8, alignItems: "baseline" }}>
            <span style={{ width: 14, display: "inline-flex", justifyContent: "center", alignSelf: "center" }}><Spinner size={10} /></span>
            <span className="t-small two-lines grow shimmer-text">{steps[steps.length - 1]}</span>
          </div>
        </div>
      )}
      {open && <>
        <div className="steps-divider" />
        <div className="col disclosed" style={{ gap: 4 }}>
          {steps.map((s, i) => {
            const current = !done && i === steps.length - 1;
            return (
              <div key={i} className="row" style={{ gap: 8, alignItems: "baseline" }}>
                <span style={{ width: 14, display: "inline-flex", justifyContent: "center", alignSelf: "center" }}>
                  {current ? <Spinner size={10} /> : <Glyph name="checkmark" size={11} weight="bold" color="var(--success)" />}
                </span>
                <span className="t-small two-lines grow selectable">{s}</span>
                {i < ms.length && !current ? <span className="t-caption muted" style={{ fontVariantNumeric: "tabular-nums", fontWeight: 400 }}>{stepTime(ms[i])}</span>
                  : current ? <span className="t-caption muted" style={{ fontWeight: 400 }}>agora</span> : null}
              </div>
            );
          })}
        </div>
      </>}
    </div>
  );
}

/** "Copiar resposta": the Bot's whole answer in one click; the icon turns into a check for a moment. */
export function CopyReplyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" title={copied ? "Copiado" : "Copiar resposta"} aria-label={copied ? "Resposta copiada" : "Copiar resposta"}
      onClick={() => { void native.files.clipboardWrite(text); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
      <Glyph name={copied ? "checkmark" : "doc.on.doc"} size={15} weight="medium" color={copied ? "var(--success)" : undefined} />
    </button>
  );
}

/**
 * Everyone's reactions in one pill on the bubble's bottom edge, like WhatsApp: a click on an emoji reacts with it
 * too (or takes yours back), and the mouse over it shows who reacted, above it (Alex, 21/10).
 */
export function ReactionPill({ groups, mine, onToggle }: { groups: ReactionGroup[]; mine: boolean; onToggle: (emoji: string) => void }) {
  const [hover, setHover] = useState(false);
  return (
    <span className={`reaction-pill2${mine ? " mine" : ""}`} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      {groups.slice(0, 3).map((g) => {
        const yours = g.names.includes("Você");
        return (
          <button key={g.emoji} type="button" className={yours ? "on" : ""} onClick={() => onToggle(g.emoji)}
            aria-label={yours ? `Tirar sua reação ${g.emoji}` : `Reagir com ${g.emoji} também`}>
            <span>{g.emoji}</span>{g.names.length > 1 && <span className="t-small medium muted">{g.names.length}</span>}
          </button>
        );
      })}
      {hover && <span className="reaction-who t-small" role="tooltip">{reactionsWho(groups)}</span>}
    </span>
  );
}
