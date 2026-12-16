// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The work cards a Bot sends as widgets since Mac 1.2: its plan of steps (PlanCard.swift), organizing many
// e-mails (GmailPlanCard.swift), a key it needs (KeyRequestCard.swift: the key goes to the PC over the private
// channel, never into the chat or the database) and replies to approve one by one (RepliesCard.swift).
import { useEffect, useState } from "react";
import { useApp, answerKey, askGmailPlan, answerReplies, answerRuleProposal } from "../../lib/store.ts";
import type { MessageRow } from "../../lib/models.ts";
import { replySiteDomain, REPLY_DECISION_LABEL, type GmailPlan, type KeyRequest, type Plan, type ReplyItem, type RuleProposal } from "../../lib/derive.ts";
import { gmailLine, gmailWorking, planMinutes, repliesLeft } from "../../lib/conversationExtra.ts";
import { HOST, native } from "../../lib/native.ts";
import { Button, CardButton, Dialog, Spinner } from "../../ui/kit.tsx";
import { AppLogo } from "../../ui/AppLogo.tsx";
import { Glyph } from "./Glyph.tsx";

// ── plan ───────────────────────────────────────────────────────────────────

/** Ticks every 30 s while something shows minutes. */
function useMinuteClock(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!active) return; const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i); }, [active]);
  return now;
}

/**
 * The steps of a long piece of work: each ticked as the Bot does it, the current one turning, a bar for how far
 * it is. When the work ends it folds into one line ("5 etapas · 12 min") that opens on a click.
 */
export function PlanCard({ plan }: { plan: Plan }) {
  const [open, setOpen] = useState(false);
  const now = useMinuteClock(!plan.finishedAt);
  const done = plan.steps.filter((s) => s.status === "completed").length;
  const total = plan.steps.length;
  const time = planMinutes(plan.startedAt, plan.finishedAt ?? now);
  if (plan.finishedAt && !open) {
    const ok = plan.outcome === "done";
    return (
      <button type="button" className="folded-line" onClick={() => setOpen(true)} aria-label={ok ? `${total} etapas feitas. Mostrar` : `Parou em ${done} de ${total} etapas. Mostrar`}>
        {ok ? <span className="plan-check"><Glyph name="checkmark" size={9} weight="bold" color="var(--bg)" /></span>
          : <span className="plan-check paused"><Glyph name="pause.fill" size={7} weight="bold" color="var(--text-muted)" /></span>}
        <span className="t-small medium">{ok ? `${total} etapas` : `Parou em ${done} de ${total} etapas`}</span>
        <span className="t-small muted" style={{ fontVariantNumeric: "tabular-nums" }}>{time}</span>
        <Glyph name="chevron.down" size={10} weight="semibold" color="var(--text-muted)" />
      </button>
    );
  }
  return (
    <div className="plan-card" aria-label={`Etapas: ${done} de ${total} feitas`}>
      <div className="row" style={{ gap: 8 }}>
        <span className="t-body semibold grow">Etapas</span>
        <span className="t-small muted" style={{ fontVariantNumeric: "tabular-nums" }}>{done} de {total} · {time}</span>
        {plan.finishedAt && <button type="button" className="mini-btn" aria-label="Recolher as etapas" onClick={() => setOpen(false)}><Glyph name="chevron.up" size={11} weight="semibold" color="var(--text-muted)" /></button>}
      </div>
      <div className="col" style={{ gap: 2 }}>
        {plan.steps.map((s, i) => (
          <div key={i} className="row plan-step" style={{ gap: 8 }}>
            <span className="plan-mark">
              {s.status === "completed" ? <span className="plan-check"><Glyph name="checkmark" size={9} weight="bold" color="var(--bg)" /></span>
                : s.status === "in_progress" && !plan.finishedAt ? <Spinner size={14} />
                : <span className="plan-pending" />}
            </span>
            <span className={`t-body two-lines grow ${s.status === "in_progress" ? "" : "muted"}`} style={{ textDecoration: s.status === "completed" ? "line-through var(--border)" : undefined }}>{s.text}</span>
            {s.status === "in_progress" && !plan.finishedAt && <span className="t-caption subtle" style={{ fontWeight: 400 }}>agora</span>}
          </div>
        ))}
      </div>
      {!plan.finishedAt && <div className="plan-bar" aria-hidden><span style={{ width: `${(done / Math.max(total, 1)) * 100}%` }} /></div>}
    </div>
  );
}

// ── Gmail clean-up ─────────────────────────────────────────────────────────

/** What it found, a few examples, what it will do: Testar com 50 first, then Aplicar no resto; Desfazer for 30 days. Never deletes. */
export function GmailPlanCard({ m, plan }: { m: MessageRow; plan: GmailPlan }) {
  const ask = (status: string) => void askGmailPlan(m, status);
  const working = gmailWorking(plan.status);
  const shown = plan.sample.slice(0, 4);
  const left = Math.max(0, plan.total - plan.done);
  const total = Math.max(plan.status === "tested" || plan.status.startsWith("test") ? Math.min(50, plan.total) : plan.total, 1);
  const line = gmailLine(plan.status, plan.done, plan.total, plan.capped);
  return (
    <div className="work-card">
      <div className="row" style={{ gap: 8 }}>
        <span className="round-badge" style={{ background: "color-mix(in srgb, var(--link) 14%, transparent)" }}><Glyph name="tray.full.fill" size={12} weight="semibold" color="var(--link)" /></span>
        <div className="col" style={{ gap: 1, minWidth: 0 }}>
          <span className="t-body semibold two-lines">{plan.title}</span>
          <span className="t-caption muted one-line" style={{ fontWeight: 400 }}>{plan.why || plan.query}</span>
        </div>
      </div>
      {(plan.status === "proposed" || plan.status === "cancelled") && (
        <div className="col sample-box" style={{ gap: 4 }}>
          {shown.map((x, i) => (
            <div key={i} className="row" style={{ gap: 6 }}>
              <span className="t-small medium one-line" style={{ maxWidth: 120, flexShrink: 0 }}>{x.from}</span>
              <span className="t-small muted one-line">{x.subject}</span>
            </div>
          ))}
          {plan.total > shown.length && <span className="t-caption subtle" style={{ fontWeight: 400 }}>e mais {plan.total - shown.length}{plan.capped ? "+" : ""}</span>}
        </div>
      )}
      {(working || ["tested", "applied", "undone"].includes(plan.status)) && (
        <div className="col" style={{ gap: 4 }}>
          {working && <div className="plan-bar" style={{ height: 4 }}><span style={{ width: `${Math.min(1, plan.done / total) * 100}%` }} /></div>}
          <span className="row t-small" style={{ gap: 6, color: working || plan.status === "undone" ? "var(--text-muted)" : "var(--success)" }}>
            <Glyph name={plan.status === "undone" ? "arrow.uturn.backward" : working ? "hourglass" : "checkmark.circle.fill"} size={12} />{line}
          </span>
        </div>
      )}
      {plan.error && plan.status === "failed" && <span className="t-caption danger" style={{ fontWeight: 400 }}>{plan.error}</span>}
      {(plan.status === "proposed" || plan.status === "failed") && (
        <div className="row" style={{ gap: 4 }}>
          <CardButton onClick={() => ask("cancelled")}>Agora não</CardButton>
          <CardButton variant="primary" onClick={() => ask("test_requested")}>Testar com {Math.min(50, plan.total)}</CardButton>
        </div>
      )}
      {plan.status === "tested" && (
        <div className="row" style={{ gap: 4 }}>
          <CardButton onClick={() => ask("undo_requested")}>Desfazer</CardButton>
          <CardButton variant="primary" disabled={plan.total <= plan.done} onClick={() => { if (plan.total > plan.done) ask("apply_requested"); }}>
            {plan.total > plan.done ? `Aplicar no resto (${left}${plan.capped ? "+" : ""})` : "Pronto"}
          </CardButton>
        </div>
      )}
      {plan.status === "applied" && <div className="row"><CardButton onClick={() => ask("undo_requested")}>Desfazer</CardButton></div>}
      {plan.status === "cancelled" && <span className="t-caption subtle" style={{ fontWeight: 400 }}>Nada foi mudado.</span>}
    </div>
  );
}

// ── a key the Bot needs ────────────────────────────────────────────────────

/**
 * A Bot asking for an API key or token: a hidden field right in the chat, and the key goes to the PC over the
 * private channel, never into the conversation. Once saved, one line with its last 4 characters.
 */
export function KeyRequestCard({ m, k }: { m: MessageRow; k: KeyRequest }) {
  const [value, setValue] = useState("");
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (k.status !== "pending") {
    const saved = k.status === "saved";
    return (
      <div className="folded-line static">
        <Glyph name={saved ? "checkmark.seal.fill" : "key.slash"} size={12} weight="semibold" color={saved ? "var(--success)" : "var(--text-muted)"} />
        <span className="t-small medium one-line">{saved ? `${k.name} guardada no ${HOST}` : `Chave ${k.name} não enviada`}</span>
        {saved && k.last4 && <span className="t-small muted mono">····{k.last4}</span>}
      </div>
    );
  }
  const ready = value.trim().length >= 4 && !working;
  const submit = async () => {
    if (!ready) return;
    setWorking(true); setFailure(null);
    const why = await answerKey(m, value.trim());
    setFailure(why);
    if (!why) setValue("");
    setWorking(false);
  };
  return (
    <form className="work-card key-card" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="row" style={{ gap: 8 }}>
        <span className="round-badge" style={{ background: "color-mix(in srgb, var(--warning) 14%, transparent)" }}><Glyph name="key.fill" size={12} weight="semibold" color="var(--warning)" /></span>
        <span className="t-body semibold one-line">Chave {k.name}</span>
      </div>
      {k.why && <span className="t-small muted">{k.why}</span>}
      <input className="key-card-input mono" type="password" autoComplete="off" spellCheck={false} placeholder="Cole a chave aqui" aria-label="Cole a chave aqui"
        value={value} onChange={(e) => setValue(e.target.value)} />
      {k.hint && <span className="row t-caption subtle" style={{ gap: 4, fontWeight: 400, alignItems: "flex-start" }}><Glyph name="questionmark.circle" size={11} style={{ marginTop: 1 }} />{k.hint}</span>}
      <span className="row t-caption subtle" style={{ gap: 4, fontWeight: 400 }}><Glyph name="lock.fill" size={11} />Fica só no seu {HOST}. O Bot usa a chave sem nunca ver o valor.</span>
      {failure && <span className="t-caption danger" style={{ fontWeight: 400 }}>{failure}</span>}
      <div className="row" style={{ gap: 4 }}>
        <CardButton disabled={working} onClick={async () => { setWorking(true); await answerKey(m, null); setWorking(false); }}>Agora não</CardButton>
        <button type="submit" className="card-btn card-btn-primary" disabled={!ready}>{working ? <Spinner size={12} /> : <span className="btn-label">Guardar</span>}</button>
      </div>
    </form>
  );
}

// ── a rule the Bot offers ──────────────────────────────────────────────────

const RULE_KIND = { allow: "Permitir sem perguntar", ask: "Sempre perguntar", policy: "Suas regras em palavras" } as const;

/** A Bot offering a change to your approval rules (botd rule-proposal.ts): nothing changes until Aceitar. As RuleProposalCard.swift. */
export function RuleProposalCard({ m, p }: { m: MessageRow; p: RuleProposal }) {
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (p.status !== "pending") {
    const ok = p.status === "accepted";
    return (
      <div className="folded-line static">
        <Glyph name={ok ? "checkmark.seal.fill" : "xmark.circle"} size={12} weight="semibold" color={ok ? "var(--success)" : "var(--text-muted)"} />
        <span className="t-small medium one-line">{ok ? (p.remove ? "Regra tirada" : "Regra salva") : "Regra não mudou"}</span>
        <span className="t-small muted one-line">{p.rule}</span>
      </div>
    );
  }
  const reply = async (yes: boolean) => { setWorking(true); setFailure(null); setFailure(await answerRuleProposal(m, yes)); setWorking(false); };
  const ruleText = (text: string, struck: boolean) => (
    <span className={p.kind === "policy" ? "t-small" : "t-small mono"} style={{ display: "block", padding: "6px 8px", borderRadius: 8, background: "var(--surface-2)",
      textDecoration: struck ? "line-through" : undefined, color: struck ? "var(--text-muted)" : undefined }}>{text}</span>
  );
  return (
    <div className="work-card">
      <div className="row" style={{ gap: 8 }}>
        <span className="round-badge" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)" }}><Glyph name="checklist" size={12} weight="semibold" color="var(--accent)" /></span>
        <span className="col" style={{ minWidth: 0 }}>
          <span className="t-body semibold one-line">{p.remove ? "Tirar uma regra" : p.replaces ? "Trocar uma regra" : "Nova regra"}</span>
          <span className="t-caption muted one-line" style={{ fontWeight: 400 }}>{RULE_KIND[p.kind]}</span>
        </span>
      </div>
      {p.replaces && ruleText(p.replaces, true)}
      {ruleText(p.rule, p.remove)}
      {p.why && <span className="t-small muted">{p.why}</span>}
      <span className="row t-caption subtle" style={{ gap: 4, fontWeight: 400 }}><Glyph name="lock.fill" size={11} />Senha, dinheiro, compartilhar e apagar continuam pedindo.</span>
      {failure && <span className="t-caption danger" style={{ fontWeight: 400 }}>{failure}</span>}
      <div className="row" style={{ gap: 4 }}>
        <CardButton disabled={working} onClick={() => void reply(false)}>Agora não</CardButton>
        <button type="button" className="card-btn card-btn-primary" disabled={working} onClick={() => void reply(true)}>{working ? <Spinner size={12} /> : <span className="btn-label">Aceitar</span>}</button>
      </div>
    </div>
  );
}

// ── replies to approve ─────────────────────────────────────────────────────

/** Replies to approve one by one, each with the post it answers; each answer goes as yours at once and the card remembers it. */
export function RepliesCard({ m, items }: { m: MessageRow; items: ReplyItem[] }) {
  const pending = items.filter((i) => i.decision == null).length;
  const openMedia = (id: string) => { const f = useApp.getState().files[id]; if (f) window.dispatchEvent(new CustomEvent("bots:viewFile", { detail: f })); };
  return (
    <div className="replies-card">
      <div className="row" style={{ gap: 6 }}>
        <Glyph name="text.bubble" size={14} color="var(--text-muted)" />
        <span className="t-callout medium grow">{m.body}</span>
        <span className="t-caption subtle" style={{ fontWeight: 400 }}>{repliesLeft(pending)}</span>
      </div>
      {items.map((item) => (
        <ReplyBlock key={item.number} item={item} onMedia={openMedia}
          onApprove={() => void answerReplies(m, [item.number], "approved", `Aprovo ${item.number} (${item.who})`)}
          onChange={(text) => void answerReplies(m, [item.number], "changed", `Mudar ${item.number}: ${text}`)}
          onDiscard={() => void answerReplies(m, [item.number], "discarded", `Descarto ${item.number} (${item.who})`)} />
      ))}
      {pending >= 2 && (
        <Button title={`Aprova as ${pending} respostas que faltam, como estão`} onClick={() => void answerReplies(m, items.map((i) => i.number), "approved", "Aprovo todas")}>
          <span className="row" style={{ gap: 6 }}><Glyph name="checkmark.circle" size={14} />Aprovar todas</span>
        </Button>
      )}
    </div>
  );
}

function ReplyBlock({ item, onApprove, onChange, onDiscard, onMedia }: {
  item: ReplyItem; onApprove: () => void; onChange: (text: string) => void; onDiscard: () => void; onMedia: (fileId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [zoomed, setZoomed] = useState(false);
  const domain = replySiteDomain(item);
  const lines = item.picture ? 2 : 3;
  return (
    <div className="reply-block" style={{ opacity: item.decision === "discarded" ? 0.6 : 1 }}>
      <div className="row" style={{ gap: 6 }}>
        {domain && <AppLogo domain={domain} size={20} fallback="globe" />}
        {item.postURL ? <button type="button" className="t-callout accent-ink" title="Abrir o post" onClick={() => void native.files.openExternal(item.postURL!)}>{item.who}</button>
          : <span className="t-callout">{item.who}</span>}
        <span className="grow" />
        <span className="reply-number t-caption subtle" aria-label={`Resposta ${item.number}`}>{item.number}</span>
      </div>
      {!item.picture && item.mediaFileId && <div className="row"><Button size="sm" onClick={() => onMedia(item.mediaFileId!)}><span className="row" style={{ gap: 4 }}><Glyph name="play.rectangle.fill" size={13} />Ver o vídeo</span></Button></div>}
      {item.picture && (
        // The post as it looks on the site; a click shows it big. With a video, a click plays it.
        <button type="button" className="reply-picture" title="Ver o post maior" aria-label={`Post de ${item.who}. Ver maior`}
          onClick={() => (item.mediaFileId ? onMedia(item.mediaFileId) : setZoomed(true))}>
          <img src={item.picture} alt="" />
          {item.mediaFileId && <span className="video-play" style={{ width: 52, height: 52 }}><Glyph name="play.fill" size={20} weight="bold" color="#fff" /></span>}
        </button>
      )}
      {item.postText && (
        <div className="col" style={{ gap: 2 }}>
          <span className="reply-post t-small muted selectable" style={expanded ? undefined : { WebkitLineClamp: lines }}>{item.postText}</span>
          {item.postText.length > lines * 60 && <button type="button" className="t-caption accent-ink" style={{ alignSelf: "flex-start", paddingLeft: 8 }} onClick={() => setExpanded(!expanded)}>{expanded ? "Mostrar menos" : "Mostrar tudo"}</button>}
        </div>
      )}
      <div className="col" style={{ gap: 2 }}>
        <span className="t-caption subtle" style={{ fontWeight: 400 }}>{editing ? "Sua versão" : "Resposta"}</span>
        {editing ? <textarea className="text-box" style={{ minHeight: 90 }} value={text} placeholder="Sua versão da resposta" aria-label={`Nova versão da resposta ${item.number}`} autoFocus onChange={(e) => setText(e.target.value)} />
          : <div className="reply-draft t-body selectable">{item.draft}</div>}
      </div>
      {item.decision ? (
        <span className="row t-small" style={{ gap: 4, color: item.decision === "discarded" ? "var(--text-subtle)" : "var(--success)" }}>
          <Glyph name={item.decision === "approved" ? "checkmark.circle.fill" : item.decision === "changed" ? "pencil.circle.fill" : "xmark.circle"} size={13} />{REPLY_DECISION_LABEL[item.decision]}
        </span>
      ) : editing ? (
        <div className="row" style={{ gap: 4 }}>
          <Button variant="primary" disabled={!text.trim()} onClick={() => { setEditing(false); onChange(text.trim()); }}>Enviar</Button>
          <Button variant="ghost" onClick={() => setEditing(false)}>Cancelar</Button>
        </div>
      ) : (
        <div className="row" style={{ gap: 4 }}>
          <Button variant="primary" onClick={onApprove}>Aprovar</Button>
          <Button onClick={() => { setText(item.draft); setEditing(true); }}>Mudar</Button>
          <Button variant="ghost" onClick={onDiscard}>Descartar</Button>
        </div>
      )}
      {zoomed && item.picture && (
        <Dialog onClose={() => setZoomed(false)} width={640}>
          <div className="col" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 8, paddingRight: 36 }}>
              <span className="t-title grow">Post de {item.who}</span>
              {item.postURL && <button type="button" className="t-callout link-btn" onClick={() => void native.files.openExternal(item.postURL!)}>Abrir no site</button>}
            </div>
            <div style={{ maxHeight: "70vh", overflowY: "auto" }}><img src={item.picture} alt="" style={{ width: "100%", borderRadius: 10 }} /></div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
