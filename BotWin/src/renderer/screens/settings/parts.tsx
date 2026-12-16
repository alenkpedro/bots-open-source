// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Small pieces the Ajustes pages share (the Mac's FlowRow of Chips, MoneyField, the hairline between rows, the
// icon tiles of Avisos and Cérebros).
import { useEffect, useState } from "react";
import { Chip } from "../../ui/kit.tsx";
import { BotAvatar } from "../../ui/Avatar.tsx";
import { relative } from "../../lib/text.ts";
import { parseReais } from "../../lib/settingsExtra.ts";
import type { BotRow } from "../../lib/models.ts";
export { SettingsIcon as Tile } from "../../ui/SettingsKit.tsx";

/** The colours the Mac gives its tiles. */
export const TINT = {
  success: "var(--success)", danger: "var(--danger)", warning: "var(--warning)", accent: "var(--accent)",
  graphite: "#3b3b3b", red: "#e6474d", purple: "#8c5cf5", blue: "#1a73e8", grey: "#737373", violet: "#6e4aff",
};

/** "Todos" and one chip per Bot (empty list = everyone): Quem pode pagar, Quem pode usar o 1Password. */
export function BotChips({ bots, picked, onAll, onToggle }: { bots: BotRow[]; picked: string[]; onAll: () => void; onToggle: (id: string) => void }) {
  return (
    <div className="st-flow">
      <Chip selected={picked.length === 0} onClick={onAll}>Todos</Chip>
      {bots.map((b) => <Chip key={b.id} selected={picked.includes(b.id)} onClick={() => onToggle(b.id)}>{b.name}</Chip>)}
    </div>
  );
}

/** One Bot with a checkbox, in a ModalList (Quem pode usar o login, Quais Bots podem usar seus dados). */
export function BotCheck({ bot, checked, onChange }: { bot: BotRow; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="st-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <BotAvatar seed={bot.avatar_seed} size={20} photo={bot.avatar_url} badge={false} />
      <span className="t-body one-line">{bot.name}</span>
    </label>
  );
}

/** "R$ [ 60 ]": a small number field for a limit in reais. Shown at once; `onChange` only gets real numbers. */
export function MoneyField({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const [text, setText] = useState(fmt(value));
  useEffect(() => { if (parseReais(text) !== value) setText(fmt(value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span className="st-money">
      <span className="t-small muted">R$</span>
      <input value={text} aria-label={label} inputMode="decimal" spellCheck={false}
        onChange={(e) => { setText(e.target.value); const n = parseReais(e.target.value); if (n != null) onChange(n); }}
        onBlur={() => setText(fmt(value))} />
    </span>
  );
}
const fmt = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 2, useGrouping: false });

/** "há 2 dias", "agora". */
export const ago = (iso: string) => relative(iso);
