// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The conversation's sheets and the bottom status line from Mac 1.2: "O que está fazendo" (WorkSheet.swift),
// "Mandar depois" and "Editar mensagem" (ConversationView.swift), the brain-update cards (EngineUpdateViews.swift)
// and the working mascot with what it holds (BotKitUI BotThinking.swift MascotProp).
import { useEffect, useState } from "react";
import { useApp, useDerived, stop, scheduleMessage, editMessage, updateEngine, hideEngineUpdate } from "../../lib/store.ts";
import type { EngineInfo, RunRow } from "../../lib/models.ts";
import { engineLogoDomain } from "../../lib/models.ts";
import { activeRun, activity, doneTurns, engineUpdates, liveSteps } from "../../lib/derive.ts";
import { engineFill, namesSaid, workDuration, workElapsed } from "../../lib/conversationExtra.ts";
import { scheduleChoices } from "../../lib/shellExtra.ts";
import { BotAvatar } from "../../ui/Avatar.tsx";
import { AppLogo } from "../../ui/AppLogo.tsx";
import { BotThinking, type ThinkPhase, type CrewMember } from "../../ui/Indicators.tsx";
import { Button, Dialog, Spinner } from "../../ui/kit.tsx";
import { Glyph } from "./Glyph.tsx";

// ── the working mascot ─────────────────────────────────────────────────────

export type MascotProp = "search" | "read" | "write" | "code" | "computer" | "terminal" | "app" | "message" | "picture";
const PROP_SYMBOL: Record<MascotProp, string> = {
  search: "magnifyingglass", read: "doc.text", write: "pencil", code: "chevron.left.forwardslash.chevron.right", computer: "cursorarrow",
  terminal: "terminal", app: "square.grid.2x2", message: "bubble.left", picture: "paintbrush.pointed",
};

/**
 * "Kirk lendo o arquivo": the Bot's mascot at work with the thing in its hand by the kind of step it's on (a
 * magnifier while it searches, a page while it reads, a pencil while it writes…), bobbing at its lower corner.
 */
export function WorkingMascot({ prop, ...p }: { seed: string; phase: ThinkPhase; name?: string | null; doing?: string | null; since?: string | null; prop?: MascotProp | null; crew?: CrewMember[] }) {
  return (
    <div className="working-mascot">
      <BotThinking {...p} />
      {p.phase === "thinking" && prop && (
        <span key={prop} className="mascot-prop" aria-hidden><Glyph name={PROP_SYMBOL[prop]} size={9} weight="bold" color="var(--text)" /></span>
      )}
    </div>
  );
}

// ── "O que está fazendo" ───────────────────────────────────────────────────

/** Each Bot working here with its steps live and Parar, and its finished turns with their steps, newest first. */
export function WorkSheet({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const s = useApp();
  const [now, setNow] = useState(Date.now());
  const [openDone, setOpenDone] = useState<Set<string>>(new Set());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  const ids = s.conversations[conversationId]?.bot_ids ?? [];
  const running = ids.map((id) => activeRun(s, id, conversationId)).filter((r): r is RunRow => !!r).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  const done = doneTurns(s, conversationId);
  return (
    <Dialog onClose={onClose} width={460}>
      <div className="col" style={{ gap: 16, maxHeight: 480 }}>
        <span className="t-title semibold" style={{ paddingRight: 32 }}>{running.length > 1 ? "O que estão fazendo" : "O que está fazendo"}</span>
        <div className="col" style={{ gap: 16, overflowY: "auto", minHeight: 0 }}>
          <div className="col work-group">
            <span className="t-small semibold muted">Em execução</span>
            {!running.length && <span className="t-small muted" style={{ padding: "8px 0" }}>Ninguém está trabalhando aqui agora.</span>}
            {running.map((run) => {
              const bot = s.bots[run.bot_id];
              const steps = liveSteps(s, run, conversationId) ?? [];
              const what = run.status === "queued" ? "na fila" : activity(s, run, conversationId) ?? "trabalhando";
              const shown = steps.slice(-8);
              return (
                <div key={run.id} className="col" style={{ gap: 8, padding: "8px 0" }}>
                  <div className="row" style={{ gap: 8 }}>
                    <BotAvatar seed={bot?.avatar_seed ?? ""} photo={bot?.avatar_url} size={30} working badge={false} />
                    <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
                      <span className="t-body semibold">{bot?.name ?? "Bot"}</span>
                      <span className="t-small" style={{ color: run.status === "waiting_user" ? "var(--warning)" : "var(--success)" }}>
                        {what.slice(0, 1).toUpperCase() + what.slice(1)} · {workElapsed(run.started_at ?? run.created_at, now)}
                      </span>
                    </div>
                    <Button size="sm" title={`Parar ${bot?.name ?? "o Bot"}`} onClick={() => void stop(run.id)}>Parar</Button>
                  </div>
                  {shown.length > 0 && (
                    <div className="col" style={{ gap: 6, paddingLeft: 38 }}>
                      {shown.map((step, i) => {
                        const current = i === shown.length - 1 && run.status === "running";
                        return (
                          <div key={i} className="row" style={{ gap: 8, alignItems: "baseline" }}>
                            <span style={{ width: 16, display: "inline-flex", alignSelf: "center" }}>{current ? <Spinner size={10} /> : <Glyph name="checkmark" size={10} weight="bold" color="var(--success)" />}</span>
                            <span className={`t-small two-lines selectable ${current ? "" : "muted"}`}>{step}</span>
                          </div>
                        );
                      })}
                      {steps.length > 8 && <span className="t-caption subtle" style={{ paddingLeft: 24, fontWeight: 400 }}>e mais {steps.length - 8} antes</span>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {done.length > 0 && (
            <div className="col work-group">
              <span className="t-small semibold muted">Concluídas {done.length}</span>
              {done.map(({ message: m, run, steps }) => {
                const bot = s.bots[run?.bot_id ?? m.author_bot_id ?? ""];
                const seconds = Number(m.payload?.seconds ?? 0) || 0;
                const open = openDone.has(m.id);
                return (
                  <div key={m.id} className="col" style={{ gap: 8, padding: "8px 0" }}>
                    <button type="button" className="row" style={{ gap: 8, textAlign: "left" }} aria-expanded={open}
                      onClick={() => setOpenDone((o) => { const n = new Set(o); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })}>
                      <BotAvatar seed={bot?.avatar_seed ?? ""} photo={bot?.avatar_url} size={24} />
                      <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
                        <span className="t-small one-line">{steps[steps.length - 1] ?? "Concluiu"}</span>
                        <span className="t-caption muted one-line" style={{ fontWeight: 400 }}>
                          {`${bot?.name ?? "Bot"} · ${steps.length} ${steps.length === 1 ? "passo" : "passos"}${seconds > 0 ? " · " + workDuration(seconds) : ""} · ${new Date(m.created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}
                        </span>
                      </span>
                      <Glyph name="chevron.right" size={11} weight="semibold" color="var(--text-subtle)" style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform var(--disclose)" }} />
                    </button>
                    {open && (
                      <div className="col disclosed" style={{ gap: 6, paddingLeft: 32 }}>
                        {steps.map((step, i) => (
                          <div key={i} className="row" style={{ gap: 8, alignItems: "baseline" }}>
                            <span style={{ width: 16, display: "inline-flex", alignSelf: "center" }}><Glyph name="checkmark" size={10} weight="bold" color="var(--success)" /></span>
                            <span className="t-small muted selectable">{step}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

// ── "Mandar depois" and "Editar mensagem" ──────────────────────────────────

/** "2026-10-25T14:30" for the date-time field, in local time. */
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** What you wrote, sent later (a Bot's own chat): a moment at least two minutes from now. */
export function ScheduleSheet({ conversationId, draft, onDone, onClose }: { conversationId: string; draft: string; onDone: () => void; onClose: () => void }) {
  const [at, setAt] = useState(() => localInput(new Date(Date.now() + 3600_000)));
  const [other, setOther] = useState(false);
  const [working, setWorking] = useState(false);
  const min = localInput(new Date(Date.now() + 120_000));
  const choices = scheduleChoices();
  const agendar = async (when = new Date(at)) => {
    setWorking(true);
    const ok = await scheduleMessage(conversationId, draft, when);
    setWorking(false);
    if (ok) { onDone(); onClose(); }
  };
  return (
    <Dialog onClose={onClose} width={420}>
      <form className="col" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); void agendar(); }}>
        <span className="t-title semibold" style={{ paddingRight: 32 }}>Mandar depois</span>
        <span className="t-small muted four-lines">{draft}</span>
        {/* The usual moments in one click; the calendar only under "Outro horário" (Iago, approved by Alex 26/10). */}
        <div className="col schedule-choices">
          {choices.map((c) => (
            <button key={c.label} type="button" className="schedule-choice" disabled={working} onClick={() => void agendar(c.at)}>
              <span className="t-body grow">{c.label}</span>
              <span className="t-small muted">{c.at.toLocaleString("pt-BR", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span>
            </button>
          ))}
          <button type="button" className="schedule-choice" aria-expanded={other} onClick={() => setOther(!other)}>
            <span className="t-body grow">Outro horário</span>
            <Glyph name="chevron.down" size={10} weight="semibold" color="var(--text-muted)" style={{ transform: other ? "rotate(180deg)" : "none", transition: "transform var(--disclose)" }} />
          </button>
        </div>
        {other && (
          <div className="col disclosed" style={{ gap: 12 }}>
            <input type="datetime-local" className="field" aria-label="Mandar em" value={at} min={min} onChange={(e) => setAt(e.target.value)} />
            <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
              <Button onClick={onClose}>Cancelar</Button>
              <Button variant="primary" type="submit" loading={working} disabled={!at || at < min}>Agendar</Button>
            </div>
          </div>
        )}
      </form>
    </Dialog>
  );
}

/** "Editar" on your last message: the Bot answers again, to the edited text. */
export function EditSheet({ messageId, onClose }: { messageId: string; onClose: () => void }) {
  const m = useApp((s) => s.messages[messageId]);
  const [text, setText] = useState(m?.body ?? "");
  if (!m) return null;
  const save = () => { if (text.trim()) void editMessage(m, text); onClose(); };
  return (
    <Dialog onClose={onClose} width={480}>
      <div className="col" style={{ gap: 12 }}>
        <span className="t-title semibold" style={{ paddingRight: 32 }}>Editar mensagem</span>
        <span className="t-small muted">O Bot responde de novo, ao texto editado.</span>
        <textarea autoFocus className="text-box" style={{ minHeight: 120 }} placeholder="Sua mensagem" aria-label="Sua mensagem" value={text}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } }} />
        <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={!text.trim()} onClick={save}>Salvar</Button>
        </div>
      </div>
    </Dialog>
  );
}

// ── brain updates ──────────────────────────────────────────────────────────

/**
 * "Atualização do Claude Code disponível · 2.1.304 → 2.1.306 · Atualizar": one card per engine with a newer
 * version; two or more come as one stacked card that opens on a click (Alex, 22/10). The X hides that version.
 */
export function EngineUpdateCards() {
  const list = useDerived((s) => engineUpdates(s).slice(0, 3));
  const announcement = useApp((s) => s.announcement);
  const updating = useApp((s) => s.updatingEngines);
  const [open, setOpen] = useState(false);
  useEffect(() => { if (list.length < 2) setOpen(false); }, [list.length]);
  if (announcement || !list.length) return null;
  if (list.length > 1 && !open) {
    const busy = list.some((e) => updating.includes(e.id));
    return (
      <div className="engine-updates">
        <div className="engine-card stacked" role="button" tabIndex={0} title="Mostra cada atualização" onClick={() => setOpen(true)} onKeyDown={(e) => { if (e.key === "Enter") setOpen(true); }}>
          <span className="engine-logos" style={{ width: 32 + (list.length - 1) * 10 }}>
            {[...list].reverse().map((e, ri) => <span key={e.id} style={{ left: (list.length - 1 - ri) * 10 }}><AppLogo domain={engineLogoDomain(e)} size={32} fallback="cpu" /></span>)}
          </span>
          <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
            <span className="t-body semibold one-line">{list.length} atualizações de cérebro</span>
            <span className="t-small muted one-line">{namesSaid(list.map((e) => e.label))}</span>
          </span>
          <Button size="sm" disabled={busy} onClick={(ev) => { ev.stopPropagation(); for (const e of list) if (!updating.includes(e.id)) void updateEngine(e); }}>{busy ? "Atualizando…" : "Atualizar todos"}</Button>
          <button type="button" className="mini-btn" aria-label="Agora não" title="Esconder estas versões" onClick={(ev) => { ev.stopPropagation(); list.forEach(hideEngineUpdate); }}><Glyph name="xmark" size={11} weight="semibold" color="var(--text-subtle)" /></button>
        </div>
      </div>
    );
  }
  return (
    <div className="engine-updates">
      {list.map((e) => <EngineCard key={e.id} e={e} />)}
      {list.length > 1 && <button type="button" className="engine-collapse t-caption muted" onClick={() => setOpen(false)}><Glyph name="chevron.up" size={10} />Recolher</button>}
    </div>
  );
}

function EngineCard({ e }: { e: EngineInfo }) {
  const done = useApp((s) => s.engineDone.some((d) => d.id === e.id));
  const u = e.update;
  if (!u) return null;
  return (
    <div className="engine-card">
      <AppLogo domain={engineLogoDomain(e)} size={32} fallback="cpu" />
      <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
        <span className="t-body semibold two-lines">{done ? `${e.label} atualizado` : `Atualização do ${e.label} disponível`}</span>
        <span className="t-small muted" style={{ fontVariantNumeric: "tabular-nums" }}>{done ? `Agora na ${u.latest}` : `${u.current} → ${u.latest}`}</span>
      </span>
      {done ? <span className="row t-small semibold" style={{ gap: 4, color: "var(--success)" }} aria-label={`${e.label} atualizado`}><Glyph name="checkmark.circle.fill" size={13} />Atualizado</span>
        : <>
          <EngineUpdateButton e={e} />
          <button type="button" className="mini-btn" aria-label="Agora não" title="Esconder esta versão" onClick={() => hideEngineUpdate(e)}><Glyph name="xmark" size={11} weight="semibold" color="var(--text-subtle)" /></button>
        </>}
    </div>
  );
}

/** Atualizar; while it updates the button is the progress bar, with the percentage the engine prints ("Atualizando 42%"). */
function EngineUpdateButton({ e }: { e: EngineInfo }) {
  const busy = useApp((s) => s.updatingEngines.includes(e.id));
  const real = useApp((s) => s.engineProgress[e.id] ?? null);
  const since = useApp((s) => s.engineUpdateStarted[e.id] ?? null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!busy) return; const i = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(i); }, [busy]);
  if (!busy) return <Button size="sm" onClick={() => void updateEngine(e)}>Atualizar</Button>;
  const fill = engineFill(real, since ?? now, now);
  return (
    <span className="engine-progress t-small medium" aria-label={real != null ? `Atualizando o ${e.label}, ${real} por cento` : `Atualizando o ${e.label}`}>
      <span className="engine-progress-fill" style={{ width: `${fill * 100}%` }} />
      <span style={{ position: "relative" }}>{real != null ? `Atualizando ${real}%` : "Atualizando…"}</span>
    </span>
  );
}
