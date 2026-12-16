// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A channel in lines (Ajustes › Aparência › Canais; MessageLines.swift, BotKitUI ChatLines.swift MessageLine): each
// message a line with its author's face and name, the time and your read marks; cards in the text's column; under
// the pointer a soft ground and the actions on the right. A chat with one Bot stays in bubbles (Alex, 13/11).
import { useEffect, useState, type ReactNode } from "react";
import { useApp, useDerived, myName, myPhoto, directConversation, select } from "../../lib/store.ts";
import type { MessageRow } from "../../lib/models.ts";
import { isColleague, personName, personPhoto } from "../../lib/derive.ts";
import { lineAuthor, type ConversationLook } from "../../lib/conversation14.ts";
import { pref, setPref } from "../../lib/prefs.ts";
import { HUE_INK_DARK, HUE_INK_LIGHT } from "../../ui/Mascot.tsx";
import { hueIndex } from "../../lib/mascot.ts";
import { BotAvatar, PersonAvatar } from "../../ui/Avatar.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Actions, clock, type RowActions } from "./Message.tsx";

/** Where the text starts: the face (32, the list's) and 12 to the text. Cards and notes line up here. */
export const LINE_COLUMN = 44;

/** The look picked in Ajustes › Aparência › Canais ("Linhas" by default, like the Mac); it redraws when it changes. */
export function useConversationLook(): ConversationLook {
  const [look, setLook] = useState<ConversationLook>(() => pref("conversationLook"));
  useEffect(() => {
    const h = () => setLook(pref("conversationLook"));
    window.addEventListener("bots:look", h);
    return () => window.removeEventListener("bots:look", h);
  }, []);
  return look;
}
/** For Ajustes: keeps the look and tells the open conversation. */
export function setConversationLook(look: ConversationLook) {
  setPref("conversationLook", look);
  window.dispatchEvent(new Event("bots:look"));
}

/**
 * One message as a line. `header` false: a message in a row from the same author, without face or name (the time
 * shows on hover where the face would be). `read`: yours, read by the Bot (two checks) or only sent (one).
 */
export function MessageLine({ m, header, read, a, children }: { m: MessageRow; header: boolean; read: boolean | null; a: RowActions; children: ReactNode }) {
  const bot = useApp((s) => (m.author_kind === "bot" ? s.bots[m.author_bot_id ?? ""] ?? null : null));
  const colleague = useApp((s) => isColleague(s, m));
  // useDerived: the object is new on every read, and a plain selector re-rendered forever (Maximum update depth).
  const person = useDerived((s) => (m.author_kind === "user" ? (colleague ? { name: personName(s, m) ?? "Alguém", photo: personPhoto(s, m) } : { name: myName(s), photo: myPhoto(s) }) : null));
  const dark = useApp((s) => s.dark);
  if (lineAuthor(m) == null) return <div className="line-note" style={{ paddingLeft: LINE_COLUMN }}>{children}</div>;
  const name = bot?.name ?? person?.name ?? "";
  const ink = bot ? (dark ? HUE_INK_DARK : HUE_INK_LIGHT)[hueIndex(bot.avatar_seed)] : "var(--text)";
  // The name opens that Bot's own chat, from anywhere but that chat.
  const own = bot ? directConversation(bot.id) : null;
  const openBot = own && own.id !== m.conversation_id ? () => select(own.id) : null;
  // Text, voice and files: react, reply, copy and more (cards carry their own buttons).
  const actions = ["text", "voice", "file"].includes(m.kind) && m.status !== "streaming";
  return (
    <div className={`msg-line-row${actions ? " acts" : ""}`}>
      <div className="line-face">
        {header ? (
          bot ? <BotAvatar seed={bot.avatar_seed} photo={bot.avatar_url} size={32} badge={false} />
            : <PersonAvatar name={person?.name ?? ""} photo={person?.photo} size={32} />
        ) : <span className="line-hover-time t-caption subtle" aria-hidden>{clock(m.created_at)}</span>}
      </div>
      <div className="col grow line-content">
        {header && (
          <div className="row line-name-row">
            {openBot ? (
              <button type="button" className="line-name" style={{ color: ink }} title={`Abrir a conversa com ${name}`} onClick={openBot}>{name}</button>
            ) : <span className="line-name" style={{ color: ink }}>{name}</span>}
            <span className="t-caption subtle line-time" aria-label={`às ${clock(m.created_at)}`}>{clock(m.created_at)}</span>
            {read != null && <ReadMarks read={read} />}
          </div>
        )}
        {children}
      </div>
      {actions && <Actions m={m} a={a} side={m.author_kind === "user" && !colleague ? "user" : "bot"} />}
    </div>
  );
}

/** Yours: one check once sent, two in the app's blue once the Bot read it. */
export function ReadMarks({ read }: { read: boolean }) {
  return (
    <span className="read-marks" role="img" aria-label={read ? "Lida" : "Enviada"} style={{ color: read ? "var(--accent)" : "var(--text-subtle)" }}>
      <Icon name="checkmark" size={10} weight="bold" />
      {read && <Icon name="checkmark" size={10} weight="bold" style={{ marginLeft: -5 }} />}
    </span>
  );
}
