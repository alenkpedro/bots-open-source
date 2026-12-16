// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// MarkdownView and CodeBlock (BotKitUI/Markdown.swift): links underlined in the accent ink with
// the site's favicon in front, code blocks with "Copiar", tables that wrap, and "@Name" mentions
// in bold in that Bot's colour that open its chat (c5d346a).
import { createContext, Fragment, useContext, useState, type ReactNode } from "react";
import { parse, inline, splitMentions, numberColumns, fractionDigits, paddedNumber, isTotalRow, type Block, type MentionTarget } from "../lib/markdown.ts";
import { Button, useCopied } from "./kit.tsx";

/** The Bots a chat's messages can mention (set once on the conversation), with their colour and what a click does. */
export type Mentions = { targets: Array<MentionTarget & { color: string }>; open: (id: string) => void };
const MentionContext = createContext<Mentions | null>(null);
export function MentionProvider({ value, children }: { value: Mentions; children: ReactNode }) {
  return <MentionContext.Provider value={value}>{children}</MentionContext.Provider>;
}
export const useMentions = () => useContext(MentionContext);

function Mention({ id, text, ink, b, i }: { id: string; text: string; ink?: string; b?: boolean; i?: boolean }) {
  const m = useMentions();
  const color = ink ?? m?.targets.find((t) => t.id === id)?.color;
  // Already semibold: inside **bold** it goes bold like the words around it.
  const el = <button type="button" className="md-mention" style={{ color, fontWeight: b ? 700 : undefined }} onClick={(e) => { e.stopPropagation(); m?.open(id); }}>{text}</button>;
  return i ? <em>{el}</em> : el;
}

/** Plain text (your bubble, the board's notes) with its "@Name" mentions marked; `ink` replaces each Bot's colour (on your own bubble). */
export function MentionText({ text, ink }: { text: string; ink?: string }) {
  const m = useMentions();
  if (!m) return <>{text}</>;
  return <>{splitMentions(text, m.targets).map((p, k) => (p.id ? <Mention key={k} id={p.id} text={p.s} ink={ink} /> : <Fragment key={k}>{p.s}</Fragment>))}</>;
}

function Favicon({ href }: { href: string }) {
  const [step, setStep] = useState(0);
  let host = "";
  try { host = new URL(href).host; } catch { return null; }
  if (!host || step > 1) return null;
  const src = step === 0 ? `https://${host}/favicon.ico` : `https://icons.duckduckgo.com/ip3/${host}.ico`;
  return <img src={src} alt="" className="md-favicon" onError={() => setStep(step + 1)} onLoad={(e) => { if ((e.target as HTMLImageElement).naturalWidth < 8) setStep(step + 1); }} />;
}

export function Inline({ text }: { text: string }) {
  const m = useMentions();
  return (
    <>
      {inline(text, m?.targets).map((r, i) => {
        if (r.t === "mention") return <Mention key={i} id={r.id} text={r.s} b={r.b} i={r.i} />;
        if (r.t === "link") return <Fragment key={i}>{r.first && r.href.startsWith("http") && <Favicon href={r.href} />}<a href={r.href} target="_blank" rel="noreferrer">{r.s}</a></Fragment>;
        let el: React.ReactNode = r.s;
        if (r.code) el = <code>{el}</code>;
        if (r.b) el = <strong>{el}</strong>;
        if (r.i) el = <em>{el}</em>;
        if (r.strike) el = <s>{el}</s>;
        return <Fragment key={i}>{el}</Fragment>;
      })}
    </>
  );
}

export function CodeBlock({ language, code }: { language: string | null; code: string }) {
  const [copied, copy] = useCopied();
  return (
    <div className="md-code">
      <div className="row" style={{ padding: "2px 8px 0" }}>
        <span className="t-caption subtle grow">{language ?? "código"}</span>
        <Button variant="ghost" size="sm" onClick={() => copy(code)}>{copied ? "Copiado" : "Copiar"}</Button>
      </div>
      <pre className="selectable"><code>{code}</code></pre>
    </div>
  );
}

function BlockView({ b }: { b: Block }) {
  switch (b.kind) {
    case "paragraph": return <p className="md-p"><Inline text={b.text} /></p>;
    case "heading": return <div className={b.level === 1 ? "t-title" : "t-callout"}><Inline text={b.text} /></div>;
    case "bullets": return <ul className="md-list">{b.items.map((it, i) => <li key={i}><span className="md-marker">•</span><span><Inline text={it} /></span></li>)}</ul>;
    case "numbered": return <ol className="md-list">{b.items.map((it, i) => <li key={i}><span className="md-marker num">{b.start + i}.</span><span><Inline text={it} /></span></li>)}</ol>;
    case "quote": return <blockquote className="md-quote"><Inline text={b.text} /></blockquote>;
    case "code": return <CodeBlock language={b.language} code={b.code} />;
    case "table": {
      // A column of numbers to the right with its decimals lined up; a closing "Total" row stands out.
      const numeric = numberColumns(b.header, b.rows);
      const frac = new Map([...numeric].map((c) => [c, Math.max(0, ...b.rows.map((r) => fractionDigits(r[c] ?? "")))]));
      const total = b.rows.length > 1 && isTotalRow(b.rows[b.rows.length - 1][0] ?? "");
      return (
        <div className="md-table" style={{ gridTemplateColumns: `repeat(${b.header.length}, minmax(0, 1fr))` }}>
          {b.header.map((c, i) => <div key={`h${i}`} className={`md-th${numeric.has(i) ? " num" : ""}`}><Inline text={c} /></div>)}
          <div className="md-rule" style={{ gridColumn: `1 / span ${b.header.length}` }} />
          {b.rows.map((row, r) => (
            <Fragment key={r}>
              {b.header.map((_, c) => (
                <div key={c} className={`md-td${numeric.has(c) ? " num" : ""}${total && r === b.rows.length - 1 ? " total" : ""}`}>
                  <Inline text={numeric.has(c) ? paddedNumber(row[c] ?? "", frac.get(c) ?? 0) : row[c] ?? ""} />
                </div>
              ))}
              {r < b.rows.length - 1 && <div className={`md-rule${total && r === b.rows.length - 2 ? "" : " half"}`} style={{ gridColumn: `1 / span ${b.header.length}` }} />}
            </Fragment>
          ))}
        </div>
      );
    }
  }
}

export function Markdown({ text, className }: { text: string; className?: string }) {
  // What someone wrote: never translated (screenTranslation.ts).
  return <div className={`md selectable ${className ?? ""}`} data-no-i18n="">{parse(text).map((b, i) => <BlockView key={i} b={b} />)}</div>;
}
