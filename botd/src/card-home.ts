// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Where a card for the user goes (a question, a team to create, an approval). A Bot answering another Bot in their
// private thread put it there, where the user can only read: "Criar o time" failed with "Essa conversa é entre dois
// Bots" (Alex, 15/11). It goes to the Bot's own chat with the user, under one line saying who asked; the other Bot
// only hears that it's with the user.
import type { DataLayer, Run } from "./store.ts";

/** The conversation for a card this run shows the user; in a thread between two Bots, the Bot's own chat with the user. */
export function cardHome(store: DataLayer, run: Run, botId: string): string {
  const conv = store.get("conversations", run.conversation_id);
  if (conv?.kind !== "pair") return run.conversation_id;
  const home = store.all("conversations").find((c) => c.kind === "direct" && c.bot_ids.length === 1 && c.bot_ids[0] === botId);
  if (!home) return run.conversation_id;
  const otherId = conv.bot_ids.find((id) => id !== botId);
  const other = otherId ? store.get("bots", otherId)?.name : undefined;
  // One line per turn, before its first card: "A Helena me pediu isto…".
  const told = store.all("messages").some((m) => m.conversation_id === home.id && m.payload?.asked_in_pair_run === run.id);
  if (!told) {
    store.insert("messages", {
      conversation_id: home.id, author_kind: "bot", author_bot_id: botId, kind: "text", status: "done", client_id: null,
      body: `${other ? `${other} me pediu isto` : "Outro Bot me pediu isto"} na nossa conversa. Precisa de você:`,
      payload: { asked_in_pair_run: run.id, pair_conversation_id: conv.id, ...(otherId ? { asked_by_bot_id: otherId } : {}) },
    } as never);
  }
  return home.id;
}
