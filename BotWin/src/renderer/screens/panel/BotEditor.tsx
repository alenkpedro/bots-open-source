// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Editar Bot (DetailsPanel.swift `editor: true`, opened from the Bot's menu in the list): since 12/11 it's the Bot's
// page itself (botPage/BotPage.tsx) in a window of 560 by 640, opening on Instruções, with its X on the top right.
// Closing it with something typed and not saved asks first ("Sair sem salvar?"), the X, Esc and Conversar alike.
import { create } from "zustand";
import { useApp } from "../../lib/store.ts";
import type { BotRow } from "../../lib/models.ts";
import { Sheet } from "../create/parts.tsx";
import { BotPage, forgetSheetDraft, useHasChanges } from "./botPage/BotPage.tsx";
import "./panel.css";

/** Which Bot's editor is open (the list's "Editar Bot…"). */
const useEditor = create<{ botId: string | null }>(() => ({ botId: null }));
export const openBotEditor = (botId: string) => useEditor.setState({ botId });

/** Mounted once next to the list: the editor of the Bot picked in its menu. */
export function BotEditorHost() {
  const id = useEditor((s) => s.botId);
  const bot = useApp((s) => (id ? s.bots[id] : undefined));
  return bot ? <BotEditor key={bot.id} bot={bot} onClose={() => { forgetSheetDraft(bot.id); useEditor.setState({ botId: null }); }} /> : null;
}

function BotEditor({ bot, onClose }: { bot: BotRow; onClose: () => void }) {
  // With changes the window holds Esc and a click outside: the page asks before they're lost.
  const dirty = useHasChanges(bot, true);
  return (
    <Sheet width={560} onClose={onClose} busy={dirty} className="bp-sheet">
      <BotPage bot={bot} inSheet onClose={onClose} />
    </Sheet>
  );
}
