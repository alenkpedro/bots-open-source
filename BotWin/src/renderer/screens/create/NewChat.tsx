// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Conversar com um Bot…" (Pickers.swift NewChatPicker): who do you want to talk to? Only your Bots (hidden
// ones too; opening one shows it again). Creating and importing stay in the "+" menu (Alex, 28/10).
import { useState } from "react";
import { createPortal } from "react-dom";
import { useApp, openBot } from "../../lib/store.ts";
import { myBots } from "../../lib/derive.ts";
import { useEscape } from "../../ui/kit.tsx";
import { BotAvatar } from "../../ui/Avatar.tsx";

export function NewChatPicker() {
  const s = useApp();
  const [q, setQ] = useState("");
  const close = () => useApp.setState({ showNewChat: false });
  useEscape(close);
  const query = q.trim().toLowerCase();
  // Your own Bots (Pickers.swift uses myBots): a colleague's guest Bot has no chat of yours to open.
  const bots = myBots(s).sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
    .filter((b) => !query || b.name.toLowerCase().includes(query) || (b.label ?? "").toLowerCase().includes(query));
  const open = (id: string) => { close(); openBot(id); };
  return createPortal(
    <div className="popover-catch" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="picker" style={{ left: s.sidebarWidth + 12, top: 8 }}>
        <div className="row" style={{ height: 32, gap: 6, padding: "0 8px" }}>
          <span className="t-small subtle">Para:</span>
          <input className="picker-input" autoFocus value={q} placeholder="Comece uma conversa com…" onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && bots[0]) open(bots[0].id); }} />
        </div>
        <div style={{ height: 1, background: "var(--border)", margin: "0 4px 4px" }} />
        {bots.map((b) => (
          <button key={b.id} type="button" className="picker-row" onClick={() => open(b.id)}>
            <BotAvatar seed={b.avatar_seed} photo={b.avatar_url} size={20} />
            <span className="t-body one-line grow" style={{ textAlign: "left" }}>{b.name}</span>
            {b.hidden && <span className="t-caption subtle">oculto</span>}
          </button>
        ))}
        {q && !bots.length && <div className="t-small subtle" style={{ padding: 8 }}>Nenhum Bot com esse nome</div>}
      </div>
    </div>, document.body);
}
