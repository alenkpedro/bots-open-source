// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Esperando você" (WaitingCenter.swift): everything the Bots are waiting on (questions, approvals, your hands on the
// computer), and what they did this week. The hand at the top of the list opens it, with the count on it (on the Mac
// the Dock icon shows the same count).
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useApp, select, decide, dismiss, answer, alwaysAllow, allowInTopic, alwaysRuleFor } from "../../lib/store.ts";
import { isDangerous } from "../../lib/rules.ts";
import { topicOffer } from "../../lib/topics.ts";
import { waitingForYou, approval as approvalOf, question as questionOf, thread, activity, groupTitle, primaryBot, type Waiting } from "../../lib/derive.ts";
import { onTheFloor } from "../../lib/shellExtra.ts";
import { plainText } from "../../lib/text.ts";
import { hueIndex } from "../../lib/mascot.ts";
import { accentVars } from "../../lib/accent.ts";
import {
  INLINE_OPTIONS, requestAgo, requestTag, requestContext, pickOption, answerText, channelDisplay, workDays, workLine, workWhen, type WorkDay, type WorkItem,
} from "../../lib/waitingCenter.ts";
import type { ApprovalRow, QuestionRow } from "../../lib/models.ts";
import { Confirm, Button, IconButton, Popover } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar } from "../../ui/Avatar.tsx";
import { Mascot, useHueInk } from "../../ui/Mascot.tsx";
import { menuHandler } from "../../ui/AppMenu.tsx";
import type { MenuItem } from "../../lib/store.ts";
import "./create.css";

export function WaitingCenterButton() {
  const count = useApp((s) => waitingForYou(s).length);
  const [open, setOpen] = useState<DOMRect | null>(null);
  const label = count > 0 ? `${count} esperando você` : "Esperando você";
  return (
    <>
      <button type="button" className="waiting-btn no-drag" title={label} aria-label={count > 0 ? label : "Esperando você: nada agora"}
        onClick={(e) => setOpen(open ? null : (e.currentTarget as HTMLElement).getBoundingClientRect())}>
        <Icon name={count > 0 ? "hand.raised.fill" : "hand.raised"} size={14} color={count > 0 ? "var(--warning)" : "var(--text-muted)"} />
        {count > 0 && <span className="waiting-count">{count}</span>}
      </button>
      {open && <Popover anchor={open} onClose={() => setOpen(null)} align="center"><WaitingCenter close={() => setOpen(null)} /></Popover>}
    </>
  );
}

/** Clearing the list at once (Pessoa1, 22/10: "bota pra limpar tudo"), each asked before. */
type Bulk = "allow" | "clear";
type S = ReturnType<typeof useApp.getState>;

/** High: it deletes or can't be undone. Sensitive: "Sempre com você" (a password, money). As AppModel.risk. */
function risk(w: Waiting): "high" | "sensitive" | null {
  if (w.kind !== "approval") return null;
  const command = typeof w.message.payload?.command === "string" ? w.message.payload.command : "";
  if (isDangerous(command, w.message.body)) return "high";
  return onTheFloor(w.message.payload) ? "sensitive" : null;
}
const approvalFor = (s: S, w: Waiting) => (w.kind === "approval" ? approvalOf(s, w.message) : null);
const questionFor = (s: S, w: Waiting) => (w.kind === "question" ? questionOf(s, w.message) : null);
/** Answerable without its card: an approval that isn't a password, money or what can't be undone. */
const quickApproval = (s: S, w: Waiting) => (!onTheFloor(w.message.payload) && risk(w) !== "high" ? approvalFor(s, w) : null);

/**
 * The iPhone's Atividade at the PC's size (14/11): "Esperando você" with the amber count, Limpar tudo and Fechar; the
 * request on top a card you answer right there, the others a line each under "Na fila" (Alex, 29/10); then what the
 * Bots did, by day. Solid, not glass (Iago, approved by Alex 26/10). Windows: no arrow, 8 px corners.
 */
export function WaitingCenter({ close }: { close: () => void }) {
  const s = useApp();
  const waiting = waitingForYou(s);
  const days = useMemo(() => workDays(Object.values(s.runs), (id) => !!s.bots[id]), [s.runs, s.bots]);
  const [confirm, setConfirm] = useState<Bulk | null>(null);
  /** The request picked from "Na fila" to answer first (else the list's first). */
  const [top, setTop] = useState<string | null>(null);
  const first = waiting.find((w) => w.message.id === top) ?? waiting[0];
  const rest = waiting.filter((w) => w !== first);
  // Opens on the request itself, not at the chat's end (Alex, 28/10).
  const openChat = (w: Waiting) => { useApp.setState({ jumpRequest: { messageId: w.message.id, at: Date.now() } }); select(w.message.conversation_id); close(); };
  // Passwords, money and sharing ("Sempre com você") stay one by one, and what can't be undone too.
  const allowable = waiting.map((w) => quickApproval(s, w)).filter((a): a is ApprovalRow => !!a);
  const clearable = waiting.some((w) => w.kind === "approval" || w.kind === "question");
  const run = (bulk: Bulk) => {
    const now = useApp.getState();
    for (const w of waitingForYou(now)) {
      if (bulk === "allow") { const a = quickApproval(now, w); if (a) void decide(a, true); continue; }
      // Approvals refused, questions dismissed; your hands on a computer stay (only you can do that).
      const a = approvalFor(now, w), q = questionFor(now, w);
      if (a) void decide(a, false); else if (q) void dismiss(q);
    }
  };
  const main = primaryBot(s);
  return (
    <div className="waiting-center">
      {/* Centred, not on the baseline: the round Fechar has no text to line up. */}
      <div className="row waiting-head">
        <span className="waiting-title" role="heading" aria-level={2}>Esperando você</span>
        {waiting.length > 0 && <span className="waiting-pill" aria-label={waiting.length === 1 ? "1 pedido" : `${waiting.length} pedidos`}>{waiting.length}</span>}
        <span className="grow" />
        {clearable && waiting.length > 1 && <button type="button" className="waiting-link t-body" onClick={() => setConfirm("clear")}>Limpar tudo</button>}
        {/* A visible way out, not only Esc or a click outside (Alex, 14/11); Esc still closes. */}
        <IconButton icon="xmark" label="Fechar" size={28} onClick={close} />
      </div>
      <div className="col waiting-body">
        {!waiting.length && (days.length ? (
          <div className="row" style={{ gap: 12, alignItems: "center" }}>
            <Mascot seed={main?.avatar_seed ?? "m:0:4"} size={36} asleep />
            <span className="col" style={{ gap: 2 }}>
              <span className="t-body semibold" style={{ color: "var(--text)" }}>Nada esperando você</span>
              <span className="t-small muted">Perguntas e permissões dos Bots aparecem aqui.</span>
            </span>
          </div>
        ) : (
          <div className="col waiting-quiet">
            <Mascot seed={main?.avatar_seed ?? "m:0:4"} size={64} asleep />
            <span className="t-title" style={{ color: "var(--text)" }}>Nada esperando você</span>
            <span className="t-small muted" style={{ textAlign: "center" }}>Quando um Bot precisar de você, aparece aqui.</span>
          </div>
        ))}
        {/* The one on top a card, the others a line each under "Na fila": a card for every request buried the second one
            under the first's buttons (Alex, 29/10, again 14/11). ⏎ and N answer the card. */}
        {first && <WaitingCard key={first.message.id} w={first} open={() => openChat(first)} keys />}
        {rest.length > 0 && (
          <div className="col" style={{ gap: 4, paddingTop: 4 }}>
            <div className="waiting-section" role="heading" aria-level={3} aria-label={rest.length === 1 ? "Na fila, 1 pedido" : `Na fila, ${rest.length} pedidos`}>{`Na fila · ${rest.length}`}</div>
            <div className="waiting-group col">
              {rest.map((w) => <QueueRow key={w.message.id} w={w} pick={() => setTop(w.message.id)} open={() => openChat(w)} />)}
            </div>
          </div>
        )}
        {allowable.length > 1 && (
          <button type="button" className="waiting-link row t-body semibold" style={{ gap: 6, alignSelf: "flex-start" }} onClick={() => setConfirm("allow")}>
            <Icon name="checkmark.circle" size={14} />{`Permitir os ${allowable.length} pedidos`}
          </button>
        )}
        {days.length > 0 && (
          <>
            <div className="waiting-subtitle" role="heading" aria-level={3} style={{ paddingTop: waiting.length ? 12 : 0 }}>Trabalho recente</div>
            {days.map((d) => <Day key={d.day} d={d} open={(id) => { select(id); close(); }} />)}
          </>
        )}
      </div>
      {confirm && (
        <Confirm title={confirm === "allow" ? `Permitir os ${allowable.length} pedidos?` : "Limpar tudo o que está esperando você?"}
          message={confirm === "allow" ? "Cada Bot segue com o que pediu. Senhas, dinheiro e compartilhamento continuam um por um."
            : "Os pedidos de permissão são negados e as perguntas dispensadas. Os Bots seguem sem elas."}
          confirm={confirm === "allow" ? "Permitir todos" : "Limpar tudo"} destructive={confirm === "clear"}
          onCancel={() => setConfirm(null)} onConfirm={() => { const b = confirm; setConfirm(null); run(b); }} />
      )}
    </div>
  );
}

/** The Bot's own colour for a glyph (its ink), as BotHue.inkColor. */
function useInk(seed: string | null | undefined): string | null {
  const ink = useHueInk(useApp((s) => s.dark));
  return seed ? ink[hueIndex(seed)] : null;
}
const toneColor = (tone: "warning" | "accent" | "teal") => (tone === "warning" ? "var(--warning)" : tone === "teal" ? "var(--teal, #0F766E)" : "var(--link)");

/**
 * A request as an object you act on, the iPhone's Atividade card at the PC's size (14/11): the Bot, the kind and the
 * time on one line; what it asks as the title; why under it; the answer right here (the options, a line to write,
 * Permitir); the main action on the right, in the Bot's colour. ⏎ and N (Negar) on the first card.
 */
function WaitingCard({ w, open, keys }: { w: Waiting; open: () => void; keys?: boolean }) {
  const s = useApp();
  const bot = s.bots[w.message.author_bot_id ?? ""];
  const ink = useInk(bot?.avatar_seed);
  const [picked, setPicked] = useState<string[]>([]);
  const [reply, setReply] = useState("");
  const [always, setAlways] = useState(false);
  const a = approvalFor(s, w), q = questionFor(s, w);
  const tag = requestTag(w.kind, w.message.payload);
  const r = risk(w);
  const floor = onTheFloor(w.message.payload);
  const multiple = w.message.payload?.multiple === true;
  const command = typeof w.message.payload?.command === "string" ? w.message.payload.command : "";
  const why = requestContext({ brief: w.message.payload?.brief, kind: w.kind, options: q?.options.length, multiple });
  const topic = a && !floor && r !== "high" ? topicOffer(s, a) : null;
  const rule = a && !floor && r !== "high" ? topic ?? alwaysRuleFor(a, s) : null;
  const quick = !!keys && !!a && !floor && r !== "high";
  const allow = () => { if (!a) return; if (always && rule) void (topic ? allowInTopic(a) : alwaysAllow(a)); void decide(a, true); };
  const said = answerText(picked, reply);
  const send = () => { if (q && said) { void answer(q, said); setPicked([]); setReply(""); } };
  // ⏎ allows and N refuses the one on top, unless you're typing (a bare "n" in a field never refuses).
  useEffect(() => {
    if (!quick) return;
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      // A button inside the popover keeps its own Enter; a dialog over it (Limpar tudo?) keeps both keys.
      if (e.metaKey || e.ctrlKey || e.altKey || el?.closest("input, textarea, [contenteditable], .waiting-center button")
        || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (e.key === "Enter") { e.preventDefault(); allow(); }
      else if (e.key.toLowerCase() === "n") { e.preventDefault(); if (a) void decide(a, false); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });
  // Amber for what asks permission (the "waiting" colour), else the Bot's own colour.
  const glyph = w.kind === "approval" ? toneColor(tag.tone) : ink ?? toneColor(tag.tone);
  const style = accentVars(bot?.avatar_seed ?? null, s.dark) as CSSProperties;
  const custom = !!q && (q.allow_custom || !q.options.length);
  return (
    <div className="waiting-card col" style={style} role="group" aria-label={`${bot?.name ?? "Bot"}: ${tag.text}`}>
      <div className="row t-small" style={{ gap: 8, minWidth: 0 }}>
        <BotAvatar seed={bot?.avatar_seed ?? w.message.author_bot_id ?? "bot"} photo={bot?.avatar_url ?? null} size={24} />
        <span className="one-line" style={{ minWidth: 0 }}>
          <span className="semibold" style={{ color: "var(--text)" }}>{bot?.name ?? "Bot"}</span>{"  "}
          <Icon name={tag.symbol} size={11} color={glyph} style={{ verticalAlign: -1 }} />
          <span className="muted">{` ${tag.text} · ${requestAgo(w.message.created_at)}`}</span>
        </span>
      </div>
      {/* 14 semibold, not the title: three cards fit before it scrolls (critic, 14/11). */}
      <div className="waiting-ask">{plainText(w.message.body)}</div>
      {why && <div className="t-small muted" style={{ marginTop: 6 }}>{why}</div>}
      {command && <pre className="request-command" aria-label={`Comando: ${command}`}>{command}</pre>}
      {r === "high" && <RiskNote symbol="exclamationmark.triangle.fill" tint="var(--danger)"
        text={command ? "Esse comando não dá para desfazer. Confira na conversa antes." : "Isso não dá para desfazer. Confira na conversa antes."} />}
      {r === "sensitive" && <RiskNote symbol={tag.symbol} tint="var(--warning)" text={`${tag.text} só na conversa: lá você vê o pedido inteiro.`} />}
      {rule && (
        // A box, not a switch: it goes with Permitir, it doesn't act on its own.
        <button type="button" className="waiting-check row t-small" title={rule.explains} aria-pressed={always} onClick={() => setAlways((v) => !v)}>
          <Icon name={always ? "checkmark.square.fill" : "square"} size={14} color={always ? "var(--accent-ink)" : "var(--text-subtle)"} />
          <span style={{ color: "var(--text)" }}>{rule.label}</span>
        </button>
      )}
      {q && q.options.length <= INLINE_OPTIONS && (
        // The options as one list with hairlines, not boxes in the card; a free answer is its last line.
        <div className="col waiting-options" role={multiple ? "group" : "radiogroup"}>
          {q.options.map((o) => {
            const on = picked.includes(o);
            return (
              <button key={o} type="button" className="waiting-option row t-body" role={multiple ? "checkbox" : "radio"} aria-checked={on}
                onClick={() => { setPicked(pickOption(picked, o, multiple)); if (!multiple && !on) setReply(""); }}>
                <Icon name={multiple ? (on ? "checkmark.square.fill" : "square") : (on ? "largecircle.fill.circle" : "circle")} size={16}
                  color={on ? "var(--accent-ink)" : "var(--text-subtle)"} />
                <span className={on ? "semibold" : undefined} style={{ color: "var(--text)" }}>{o}</span>
              </button>
            );
          })}
          {custom && (
            <label className="waiting-option row t-body">
              <Icon name="pencil" size={15} color={reply ? "var(--accent-ink)" : "var(--text-subtle)"} />
              <input className="waiting-field grow" placeholder={q.options.length ? "Outra resposta" : "Sua resposta"} value={reply}
                onChange={(e) => { setReply(e.target.value); if (e.target.value && !multiple) setPicked([]); }}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); send(); } }} />
            </label>
          )}
        </div>
      )}
      <div className="row" style={{ gap: 4, marginTop: 10, alignItems: "center" }}>
        {a ? <ApprovalActions a={a} floor={floor} high={r === "high"} quick={quick} open={open} allow={allow} />
          : q ? <>
            <Button size="sm" variant="ghost" onClick={() => void dismiss(q)}>Dispensar</Button>
            <span className="grow" />
            {q.options.length <= INLINE_OPTIONS ? <>
              <Button size="sm" onClick={open}>Abrir a conversa</Button>
              <Button size="sm" variant="primary" disabled={!said} onClick={send}>Responder</Button>
            </> : <Button size="sm" variant="primary" onClick={open}>{`Ver as ${q.options.length} opções`}</Button>}
          </>
          : <><span className="grow" /><Button size="sm" variant="primary" onClick={open}>Assumir o computador</Button></>}
      </div>
    </div>
  );
}

/** Something quiet on the left, then the second action and the main one on the right (the Mac's order). */
function ApprovalActions({ a, floor, high, quick, open, allow }: { a: ApprovalRow; floor: boolean; high: boolean; quick: boolean; open: () => void; allow: () => void }) {
  return (
    <>
      {/* When the main button already opens the chat (a password, what can't be undone), no second way there. */}
      {!floor && !high && <Button size="sm" variant="ghost" onClick={open}>Abrir a conversa</Button>}
      <span className="grow" />
      {floor ? <Button size="sm" variant="primary" onClick={open}>Decidir na conversa</Button> : <>
        <Button size="sm" onClick={() => void decide(a, false)}>Negar{quick && <span className="waiting-key">N</span>}</Button>
        {/* What can't be undone isn't a "go" in the Bot's colour: the main button only opens the chat. */}
        {high ? <Button size="sm" onClick={open}>Ver na conversa</Button>
          : <Button size="sm" variant="primary" onClick={allow}>Permitir{quick && <span className="waiting-key">⏎</span>}</Button>}
      </>}
    </>
  );
}

function RiskNote({ symbol, text, tint }: { symbol: string; text: string; tint: string }) {
  return (
    <div className="waiting-risk row t-small" style={{ color: tint, background: `color-mix(in srgb, ${tint} 10%, transparent)` }}>
      <Icon name={symbol} size={12} color={tint} style={{ marginTop: 2 }} /><span>{text}</span>
    </div>
  );
}

/**
 * A request under "Na fila", a line (Alex, 29/10; back 14/11): the Bot and the kind, what it asks, how long ago. A click
 * brings it up as the card on top; on hover a quick answer where one is safe, and the chat from the right click.
 */
function QueueRow({ w, pick, open }: { w: Waiting; pick: () => void; open: () => void }) {
  const s = useApp();
  const [hover, setHover] = useState(false);
  const bot = s.bots[w.message.author_bot_id ?? ""];
  const ink = useInk(bot?.avatar_seed);
  const tag = requestTag(w.kind, w.message.payload);
  const high = risk(w) === "high";
  const a = quickApproval(s, w), q: QuestionRow | null = questionFor(s, w);
  // Amber for what asks permission, red for what can't be undone, else the Bot's colour.
  const glyph = high ? "var(--danger)" : w.kind === "approval" ? toneColor(tag.tone) : ink ?? toneColor(tag.tone);
  const asks = plainText(w.message.body).replace(/\n/g, " ");
  const ago = requestAgo(w.message.created_at);
  const quick = hover && (!!a || !!q);
  const menu = (): MenuItem[] => [
    { kind: "item", icon: "bubble.left.and.bubble.right.fill", title: "Abrir a conversa", action: open },
    ...(a ? [{ kind: "item", icon: "checkmark", title: "Permitir", action: () => void decide(a, true) } as MenuItem,
      { kind: "item", icon: "xmark", title: "Negar", destructive: true, action: () => void decide(a, false) } as MenuItem] : []),
    ...(q ? [{ kind: "item", icon: "xmark", title: "Dispensar", destructive: true, action: () => void dismiss(q) } as MenuItem] : []),
  ];
  return (
    <div className="waiting-row row" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onContextMenu={menuHandler(menu)}>
      <button type="button" className="row grow waiting-row-pick" onClick={pick} title="Mostrar este pedido em cima"
        aria-label={`${bot?.name ?? "Bot"}, ${high ? "Sem volta" : tag.text}, ${ago}: ${asks}`}>
        <BotAvatar seed={bot?.avatar_seed ?? w.message.author_bot_id ?? "bot"} photo={bot?.avatar_url ?? null} size={24} />
        <span className="col grow" style={{ gap: 1, minWidth: 0 }}>
          <span className="row t-small" style={{ gap: 4, minWidth: 0 }}>
            <span className="one-line grow" style={{ minWidth: 0 }}>
              <span className="semibold" style={{ color: "var(--text)" }}>{bot?.name ?? "Bot"}</span>{"  "}
              <Icon name={high ? "exclamationmark.triangle.fill" : tag.symbol} size={10} color={glyph} style={{ verticalAlign: -1 }} />
              <span className="muted">{` ${high ? "Sem volta" : tag.text}`}</span>
            </span>
            {!quick && <span className="subtle" style={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{ago}</span>}
          </span>
          <span className="t-small one-line" style={{ color: "var(--text)" }}>{asks}</span>
        </span>
      </button>
      {/* Negar or Dispensar beside Permitir, round and quiet: the card is where you read before you go. */}
      {quick && a && <><IconButton icon="xmark" label="Negar" size={24} onClick={() => void decide(a, false)} /><IconButton icon="checkmark" label="Permitir" size={24} onClick={() => void decide(a, true)} /></>}
      {quick && !a && q && <IconButton icon="xmark" label="Dispensar" size={24} onClick={() => void dismiss(q)} />}
    </div>
  );
}

/** One day of work: "Hoje", "Ontem" or the date, then its rows in one group, like Ajustes'. */
function Day({ d, open }: { d: WorkDay; open: (conversationId: string) => void }) {
  return (
    <div className="col" style={{ gap: 4 }}>
      <div className="waiting-section" role="heading" aria-level={4}>{d.title}</div>
      <div className="waiting-group col">
        {d.items.map((work) => <WorkRow key={work.run.id} work={work} open={() => open(work.run.conversation_id)} />)}
      </div>
    </div>
  );
}

const TONE = { success: "var(--success)", warning: "var(--warning)", muted: "var(--text-muted)", danger: "var(--danger)" } as const;

/** One piece of work: the Bot and where, what it did (its last words) or is doing now, and the hour. */
function WorkRow({ work, open }: { work: WorkItem; open: () => void }) {
  const r = work.run;
  const bot = useApp((s) => s.bots[r.bot_id]);
  const said = useApp((s) => {
    if (r.status !== "done") return null;
    const m = [...thread(s, r.conversation_id)].reverse().find((x) => x.author_bot_id === r.bot_id && x.kind === "text" && x.created_at >= r.created_at);
    return m ? plainText(m.body) || null : null;
  });
  const doing = useApp((s) => (r.status === "running" ? activity(s, r, r.conversation_id) : null));
  const place = useApp((s) => {
    const c = s.conversations[r.conversation_id];
    return c?.kind === "group" ? `#${channelDisplay(c.title ?? groupTitle(s, c))}` : null;
  });
  const line = workLine({ status: r.status, count: work.count, said, activity: doing });
  const hour = new Date(workWhen(r)).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return (
    <button type="button" className="waiting-work row" onClick={open} title="Abre a conversa">
      {/* Working shows in the green line, not as a dot on the face. */}
      <BotAvatar seed={bot?.avatar_seed ?? r.bot_id} photo={bot?.avatar_url ?? null} size={28} working={r.status === "running"} />
      <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
        <span className="row" style={{ gap: 4, minWidth: 0, alignItems: "baseline" }}>
          <span className="t-body semibold one-line" style={{ color: "var(--text)", flexShrink: 0, maxWidth: "60%" }}>{bot?.name ?? "Bot"}</span>
          {place && <span className="t-small muted one-line" style={{ minWidth: 0 }}>{place}</span>}
          <span className="grow" />
          <span className="t-small subtle" style={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{hour}</span>
        </span>
        <span className="t-small waiting-work-line" style={{ color: TONE[line.tone] }}>{line.text}</span>
      </span>
    </button>
  );
}
