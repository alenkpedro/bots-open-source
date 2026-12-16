// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the create windows share: the sheet itself and the brain menu (NewBotViews.swift BrainMenu,
// brainMenuItems). The floating-label field is kit.tsx's FloatingField (Interactions.swift).
import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useApp, setEngine, type MenuItem } from "../../lib/store.ts";
import { engineReady, parseBrain, type BotRow, type EngineInfo } from "../../lib/models.ts";
import { ChoiceMenu, useEscape, useExit, useDialogFocus, LeaveProvider } from "../../ui/kit.tsx";
import "./create.css";

/** A window over the app (SwiftUI's .sheet): Esc and a click outside close it, unless `busy`. */
export function Sheet({ width, onClose, busy, children, onKeyDown, className }: {
  width: number; onClose: () => void; busy?: boolean; children: ReactNode; onKeyDown?: (e: React.KeyboardEvent) => void; className?: string;
}) {
  // Esc and a click outside fade it out (kit.tsx useExit), and it takes the keyboard like the kit's dialogs.
  const exit = useExit();
  const close = () => exit.leave(onClose);
  const card = useRef<HTMLDivElement>(null);
  useEscape(busy ? null : close);
  useDialogFocus(card);
  return createPortal(
    <div className="dialog-dim" {...exit.props} onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) close(); }}>
      <div ref={card} className={`create-sheet${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" tabIndex={-1} style={{ width }} onKeyDown={onKeyDown}>
        <LeaveProvider value={exit.leave}>{children}</LeaveProvider>
      </div>
    </div>, document.body);
}

const readyEngines = (list: EngineInfo[] | undefined) => (list ?? []).filter(engineReady);

/** What the closed brain menu shows: "Automático", "Codex" or "Codex · GPT-5". */
export function brainTitle(list: EngineInfo[], selection: string | null): string {
  if (!selection) return "Automático";
  const [engine, model] = selection.split("#", 2);
  const e = list.find((x) => x.id === engine);
  if (!e) return selection;
  const m = model ? e.models?.find((x) => x.id === model.split("~")[0]) : null;
  if (m) return `${e.label} · ${m.label}`;
  return model ? e.label : `${e.label} · padrão`;
}

/** Which brain a new Bot thinks with: "Automático", an engine, or an engine's model. */
export function BrainMenu({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const health = useApp((s) => s.health);
  const list = readyEngines(health?.engines);
  const options: Array<{ id: string; title: string; divider?: boolean }> = [{ id: "", title: "Automático" }];
  for (const e of list) {
    if (e.models?.length) {
      options.push({ id: e.id, title: `${e.label} · padrão`, divider: true });
      for (const m of e.models) options.push({ id: `${e.id}#${m.id}`, title: `${e.label} · ${m.label}` });
    } else options.push({ id: e.id, title: e.label, divider: options.length === 1 });
  }
  // A value the menu doesn't list (an account, an engine not ready now) still shows by its name.
  if (value && !options.some((o) => o.id === value)) options.push({ id: value, title: brainTitle(health?.engines ?? [], value), divider: true });
  return <ChoiceMenu options={options} value={value ?? ""} onChange={(v) => onChange(v ? String(v) : null)} />;
}

/** One Bot's brain menu, opened from its logo in the list. Each choice keeps the Bot's reserve. */
export function brainMenuItems(bot: BotRow): MenuItem[] {
  const reserve = parseBrain(bot.model).reserve;
  const tail = reserve ? `|${reserve}` : "";
  const items: MenuItem[] = [{ kind: "item", icon: "wand.and.stars", title: "Automático", action: () => void setEngine(bot.id, null) }, { kind: "divider" }];
  for (const e of readyEngines(useApp.getState().health?.engines)) {
    if (e.models?.length) for (const m of e.models) items.push({ kind: "item", icon: "cpu", title: `${e.label} · ${m.label}`, action: () => void setEngine(bot.id, `${e.id}#${m.id}${tail}`) });
    else items.push({ kind: "item", icon: "cpu", title: e.label, action: () => void setEngine(bot.id, e.id + tail) });
  }
  items.push({ kind: "divider" });
  items.push({ kind: "item", icon: "square.stack.3d.up", title: "Mudar o cérebro de vários Bots…", action: () => useApp.setState({ showBrainForMany: true }) });
  return items;
}
