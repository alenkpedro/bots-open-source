// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bots in the tray (MenuBarPanel.swift; the Mac's menu bar extra): clicking the icon near the
// clock opens a small window with what's waiting for you (allow, answer) and the latest replies,
// each with a line to answer, without bringing the app's window up. Same list as "Esperando você".
//
// The window is a child of the main page (window.open "about:blank", placed by main/index.ts next
// to the tray icon) that this page renders into with a portal, so it shares the app's state and
// connection. Ajustes › Avisos turns it off (then the icon just opens the app).
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useShallow } from "zustand/react/shallow";
import { useApp, decide, answer, send, select } from "../../lib/store.ts";
import { waitingForYou, approval, question, title as titleOf, type Waiting } from "../../lib/derive.ts";
import type { MessageRow } from "../../lib/models.ts";
import { plainText, relative } from "../../lib/text.ts";
import { native, on } from "../../lib/native.ts";
import { Icon } from "../../ui/Icon.tsx";
import "./onboarding.css";

/** Copies the page's stylesheets into the child window, and keeps copying the ones added later (development). */
function mirrorStyles(child: Window) {
  const copy = (node: Node) => {
    if (node instanceof HTMLStyleElement) child.document.head.appendChild(node.cloneNode(true));
    else if (node instanceof HTMLLinkElement && node.rel === "stylesheet") {
      const l = child.document.createElement("link"); l.rel = "stylesheet"; l.href = node.href; child.document.head.appendChild(l);
    }
  };
  document.head.querySelectorAll("style, link[rel=stylesheet]").forEach(copy);
  const watch = new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach(copy)));
  watch.observe(document.head, { childList: true });
  return () => watch.disconnect();
}

export function TrayPanelHost() {
  const [child, setChild] = useState<Window | null>(null);
  const dark = useApp((s) => s.dark);
  useEffect(() => on("tray:open", () => {
    if (child && !child.closed) return;
    const w = window.open("about:blank", "bots-tray");
    if (!w) return;
    w.document.title = "Bots";
    const meta = w.document.createElement("meta"); meta.setAttribute("charset", "utf-8"); w.document.head.appendChild(meta);
    w.document.body.classList.add("tray-body");
    const stop = mirrorStyles(w);
    w.addEventListener("keydown", (e) => { if (e.key === "Escape") void native.call("shell:hideTray"); });
    w.addEventListener("beforeunload", () => { stop(); setChild(null); });
    setChild(w);
  }), [child]);
  useEffect(() => { if (child) child.document.documentElement.dataset.theme = dark ? "dark" : "light"; }, [child, dark]);
  if (!child) return null;
  return createPortal(<TrayPanel />, child.document.body);
}

/** The newest Bot reply of each conversation in the last day (up to four), for a quick answer. */
function recentReplies(s: ReturnType<typeof useApp.getState>): MessageRow[] {
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const seen = new Set<string>(), out: MessageRow[] = [];
  for (const m of Object.values(s.messages).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))) {
    if (m.created_at <= since || out.length === 4) break;
    if (m.kind !== "text" || !m.author_bot_id || seen.has(m.conversation_id) || !s.conversations[m.conversation_id]) continue;
    seen.add(m.conversation_id); out.push(m);
  }
  return out;
}

const open = (conversationId: string | null) => {
  if (conversationId) select(conversationId);
  void native.app.show();
  void native.call("shell:hideTray");
};

function TrayPanel() {
  // Recomputed when what it reads changes (waitingForYou makes new rows each time).
  useApp(useShallow((s) => [s.messages, s.questions, s.approvals, s.bots, s.conversations]));
  const waiting = waitingForYou(useApp.getState());
  const replies = recentReplies(useApp.getState());
  return (
    <div className="tray-panel col">
      <div className="row" style={{ gap: 8 }}>
        <div className="t-title grow">Esperando você</div>
        <button type="button" className="auth-link" onClick={() => open(null)}>Abrir o Bots</button>
      </div>
      {waiting.length === 0 && <div className="t-small muted">Nada agora. Perguntas e pedidos de permissão dos Bots aparecem aqui.</div>}
      {waiting.map((w) => <WaitingRow key={w.message.id} w={w} />)}
      {replies.length > 0 && (
        <>
          <div className="tray-divider" />
          <div className="t-caption subtle">Últimas respostas</div>
          {replies.map((m) => <ReplyRow key={m.id} message={m} />)}
        </>
      )}
    </div>
  );
}

function AnswerField({ onSend }: { onSend: (text: string) => void }) {
  const [text, setText] = useState("");
  return (
    <input className="field tray-field" value={text} placeholder="Responder…" spellCheck
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); const t = text.trim(); if (t) { onSend(t); setText(""); } } }} />
  );
}

function WaitingRow({ w }: { w: Waiting }) {
  const a = useApp((s) => (w.kind === "approval" ? approval(s, w.message) : null));
  const q = useApp((s) => (w.kind === "question" ? question(s, w.message) : null));
  const command = typeof a?.payload?.command === "string" ? a.payload.command : "";
  return (
    <div className="tray-row col">
      <button type="button" className="tray-row-head row" title={w.title} onClick={() => open(w.message.conversation_id)}>
        <span style={{ width: 18, display: "inline-flex", paddingTop: 1 }}>
          <Icon name={w.kind === "approval" ? "checkmark.shield" : w.kind === "takeover" ? "hand.point.up.left" : "questionmark.bubble"} size={14} color="var(--warning)" />
        </span>
        <span className="col grow" style={{ gap: 1, textAlign: "left" }}>
          <span className="t-small tray-clamp" style={{ color: "var(--text)" }}>{w.title}</span>
          <span className="t-caption subtle" style={{ fontWeight: 400 }}>{relative(w.message.created_at)}</span>
        </span>
      </button>
      {a && (
        <>
          {command && <div className="tray-command mono">{command}</div>}
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void decide(a, false)}>Não permitir</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void decide(a, true)}>Permitir uma vez</button>
          </div>
        </>
      )}
      {q && (
        <>
          {q.options.map((o) => (
            <button key={o} type="button" className="tray-option" title={o} onClick={() => void answer(q, o)}><span className="tray-clamp-2">{o}</span></button>
          ))}
          {(q.allow_custom || q.options.length === 0) && <AnswerField onSend={(t) => void answer(q, t)} />}
        </>
      )}
      {w.kind === "takeover" && <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => open(w.message.conversation_id)}>Abrir a conversa</button></div>}
    </div>
  );
}

function ReplyRow({ message }: { message: MessageRow }) {
  const label = useApp((s) => {
    const who = s.bots[message.author_bot_id ?? ""]?.name ?? "Bot";
    const c = s.conversations[message.conversation_id];
    const conv = c ? titleOf(s, c) : who;
    return conv === who ? who : `${who} · ${conv}`;
  });
  return (
    <div className="col" style={{ gap: 4 }}>
      <button type="button" className="col" style={{ gap: 1, textAlign: "left" }} onClick={() => open(message.conversation_id)}>
        <span className="t-caption subtle one-line" style={{ fontWeight: 400 }}>{label}</span>
        <span className="t-small muted tray-clamp-2">{plainText(message.body)}</span>
      </button>
      <AnswerField onSend={(t) => void send(message.conversation_id, t)} />
    </div>
  );
}
