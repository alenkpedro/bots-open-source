// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bot's brain in the conversation's header (BrainChip in DetailsPanel.swift): only the engine's logo in the pill
// (Alex, 14/11; the name and model are in the menu and the tooltip), opening BrainChipMenu (BrainMenu.swift): every
// ready engine as a logo on top, Automático first, to switch right there; the engine's name (or the one under the
// pointer); its models on a scale from fast to capable, Padrão and the ones off the scale as chips; "Raciocínio" as a
// segmented control; and how much of that brain's plan is used ("Uso do plano"). The older page behind "Trocar" is gone.
import { useState } from "react";
import { useApp, useDerived, setEngine, brainWith } from "../../lib/store.ts";
import { engineReady, parseBrain, splitEffort, effortLabel, engineLogoDomain, limitLine, limitName, type BotRow, type BrainChoice, type EngineInfo, type EngineLimits } from "../../lib/models.ts";
import { engines, engineOf, planLimits } from "../../lib/derive.ts";
import { modelLook, strengthSplit, shortEngine, engineLine, pickLine, engineDot, planTone, type PickModel } from "../../lib/conversation14.ts";
import { Popover } from "../../ui/kit.tsx";
import { AppLogo } from "../../ui/AppLogo.tsx";
import { Icon } from "../../ui/Icon.tsx";
import "./conversation-14.css";

export { modelLook };

const MENU_WIDTH = 300;

/** "Opus · Alto", "Automático" (BrainChipMenu.label). */
export function brainLabel(bot: BotRow, engine: EngineInfo | null): string {
  const choice = parseBrain(bot.model);
  if (!choice.engine) return "Automático";
  const picked = splitEffort(choice.model);
  const name = engine?.models?.find((m) => m.id === picked.model)?.label ?? picked.model
    ?? (engine ? shortEngine(engine.label).replace("Claude Code", "Claude") : null) ?? choice.engine;
  return picked.effort ? `${name} · ${effortLabel(picked.effort)}` : name;
}

export function ModelChip({ bot }: { bot: BotRow }) {
  const engine = useApp((s) => engineOf(s, bot));
  const [open, setOpen] = useState<DOMRect | null>(null);
  const label = brainLabel(bot, engine);
  const automatic = !parseBrain(bot.model).engine;
  return (
    <>
      <button type="button" className={`brain-chip no-drag${open ? " open" : ""}`} title={`Cérebro de ${bot.name}: ${label}`} aria-label={`Cérebro de ${bot.name}: ${label}. Trocar`}
        onClick={(e) => setOpen((e.currentTarget as HTMLElement).getBoundingClientRect())}>
        {!automatic && engine ? <AppLogo domain={engineLogoDomain(engine)} size={16} fallback="cpu" /> : <Icon name="wand.and.stars" size={12} weight="medium" />}
        <Icon name="chevron.down" size={8} weight="semibold" />
      </button>
      {open && (
        <Popover anchor={open} onClose={() => setOpen(null)} align="end">
          <BrainChipMenu bot={bot} close={() => setOpen(null)} />
        </Popover>
      )}
    </>
  );
}

/** What the chip opens; also usable on its own (a panel, a sheet). */
export function BrainChipMenu({ bot, close, width = MENU_WIDTH }: { bot: BotRow; close: () => void; width?: number }) {
  const list = useApp((s) => engines(s));
  const engine = useApp((s) => engineOf(s, bot));
  const plan = useDerived((s) => planLimits(s, bot));
  /** The engine under the pointer, named where the engine's name goes (the logos alone don't say which is which). */
  const [hovered, setHovered] = useState<string | null>(null);
  const choice = parseBrain(bot.model);
  const picked = splitEffort(choice.model);
  const automatic = !choice.engine;
  const current = automatic ? null : engine;
  const models: PickModel[] = current?.models ?? [];
  const ready = list.filter(engineReady);
  const dot = engineDot(ready.length + 1, width);

  const set = (engineId: string, change: (c: BrainChoice) => void) => { void setEngine(bot.id, brainWith(bot, engineId, change)); close(); };

  return (
    <div className="brain-chip-menu" style={{ width }}>
      {/* Automático and every ready engine as logos, to switch right there (Alex, 14/11). */}
      <div className="row brain-engines" role="radiogroup" aria-label="Motor">
        <EngineDot engine={null} on={automatic} size={dot} onHover={(h) => setHovered(h ? "Automático" : null)}
          onClick={() => { void setEngine(bot.id, null); close(); }} />
        {ready.map((e) => {
          const on = !automatic && e.id === current?.id;
          // Another engine: its own model (Padrão) at once, and the menu stays open to pick one of its models.
          return <EngineDot key={e.id} engine={e} on={on} size={dot} onHover={(h) => setHovered(h ? shortEngine(e.label) : null)}
            onClick={() => { if (!on) void setEngine(bot.id, brainWith(bot, e.id, (c) => { c.model = null; })); }} />;
        })}
      </div>
      <div className="col brain-engine-name">
        <span className="t-callout semibold one-line">{hovered ?? (automatic ? "Automático" : current ? shortEngine(current.label) : "Motor")}</span>
        <span className="t-caption muted" style={{ fontWeight: 400, opacity: hovered == null ? 1 : 0 }}>{engineLine(automatic, hovered != null)}</span>
      </div>
      {current && models.length > 0 && <>
        <div className="brain-menu-divider" />
        <ModelSection engine={current} models={models} picked={picked} set={set} />
      </>}
      {/* How much of this brain's plan is used, as its engine says it (the iPhone's brain panel, Alex 14/11). */}
      {plan && <>
        <div className="brain-menu-divider" />
        <div className="col brain-plan">
          <span className="t-caption medium muted">Uso do plano</span>
          <PlanMeters limits={plan.limits} />
        </div>
      </>}
    </div>
  );
}

/** The scale, what the pick is for, Padrão and the other chips, then the reasoning levels. */
function ModelSection({ engine, models, picked, set }: {
  engine: EngineInfo; models: PickModel[]; picked: { model: string | null; effort: string | null }; set: (engineId: string, change: (c: BrainChoice) => void) => void;
}) {
  const { stops, offScale } = strengthSplit(models);
  const current = models.find((m) => m.id === picked.model) ?? null;
  const line = pickLine(current, picked.model, engine.label);
  const efforts = current?.efforts ?? [];
  return (
    <div className="col brain-models">
      {stops.length >= 2 && <StrengthScale stops={stops} picked={picked.model} pick={(m) => set(engine.id, (c) => { c.model = m.id; })} />}
      {line && <span className="t-small muted one-line">{line}</span>}
      <div className="row brain-chips">
        <ModelPill title="Padrão" on={picked.model == null} onClick={() => set(engine.id, (c) => { c.model = null; })} />
        {offScale.map((m) => <ModelPill key={m.id} title={m.label} on={picked.model === m.id} onClick={() => set(engine.id, (c) => { c.model = m.id; })} />)}
      </div>
      {current && efforts.length > 0 && (
        <div className="col" style={{ gap: 4 }}>
          <span className="t-caption medium muted">Raciocínio</span>
          {/* A level picked again goes back to the model's own (Padrão). */}
          <div className="row brain-levels" role="radiogroup" aria-label="Raciocínio">
            {efforts.map((e) => {
              const on = picked.effort === e;
              return (
                <button key={e} type="button" role="radio" aria-checked={on} className={`brain-level t-small${on ? " on" : ""}`}
                  onClick={() => set(engine.id, (c) => { c.model = on ? current.id : `${current.id}:${e}`; })}>{effortLabel(e)}</button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** An engine in the top row: its logo on a round tile, a ring on the Bot's; Automático's wand when there's none. */
function EngineDot({ engine, on, size, onClick, onHover }: { engine: EngineInfo | null; on: boolean; size: number; onClick: () => void; onHover: (h: boolean) => void }) {
  const name = engine ? shortEngine(engine.label) : "Automático";
  return (
    <button type="button" role="radio" aria-checked={on} aria-label={name} title={name} className={`engine-dot${on ? " on" : ""}`} style={{ width: size, height: size }}
      onClick={onClick} onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)} onFocus={() => onHover(true)} onBlur={() => onHover(false)}>
      {engine ? <AppLogo domain={engineLogoDomain(engine)} size={Math.round(size * 0.56)} fallback="cpu" />
        : <Icon name="wand.and.stars" size={Math.round(size * 0.4)} weight="medium" color={on ? "var(--accent)" : "var(--text-muted)"} />}
    </button>
  );
}

/** The models from fast to capable as stops on a track: the picked one large, the track filled up to it, each name under its stop. */
function StrengthScale({ stops, picked, pick }: { stops: PickModel[]; picked: string | null; pick: (m: PickModel) => void }) {
  const on = stops.findIndex((m) => m.id === picked);
  const at = (i: number) => `calc(9px + (100% - 18px) * ${i / (stops.length - 1)})`;
  return (
    <div className="col strength-scale">
      <div className="row t-caption subtle strength-ends">
        <span className="row" style={{ gap: 4 }}><Icon name="hare" size={11} />Rápido</span>
        <span className="row" style={{ gap: 4 }}><Icon name="brain.head.profile" size={11} />Capaz</span>
      </div>
      <div className="strength-track" role="radiogroup" aria-label="Modelo">
        <span className="strength-rail" />
        {on > 0 && <span className="strength-fill" style={{ width: `calc((100% - 18px) * ${on / (stops.length - 1)})` }} />}
        {stops.map((m, i) => (
          <button key={m.id} type="button" role="radio" aria-checked={i === on} aria-label={m.label} className={`strength-stop${i === on ? " on" : ""}`}
            style={{ left: at(i) }} onClick={() => pick(m)}><span /></button>
        ))}
      </div>
      <div className="row strength-names" aria-hidden>
        {stops.map((m, i) => (
          <button key={m.id} type="button" tabIndex={-1} className={`t-small one-line${i === on ? " semibold" : " muted"}`} onClick={() => pick(m)}>{m.label}</button>
        ))}
      </div>
    </div>
  );
}

/** Padrão and the models off the scale: a small capsule, in the accent when it's the Bot's. */
function ModelPill({ title, on, onClick }: { title: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`model-pill t-small${on ? " on" : ""}`} aria-pressed={on} onClick={onClick}>
      {on && <Icon name="checkmark" size={9} weight="bold" />}
      <span className="one-line">{title}</span>
    </button>
  );
}

const TONE: Record<ReturnType<typeof planTone>, string> = { danger: "var(--danger)", warning: "var(--warning)", accent: "var(--accent)" };

/** One plan's use: a thin bar per window (5 horas, Semana), its percent and when it starts over. Amber from 80%, red from 95%. */
export function PlanMeters({ limits }: { limits: EngineLimits }) {
  return (
    <div className="col plan-meters">
      {limits.windows.map((w) => {
        const used = w.used ?? 0;
        const line = limitLine(w);
        return (
          <div key={`${w.kind}|${w.label ?? ""}`} className="col" style={{ gap: 3 }} aria-label={`${limitName(w.kind, w.label)}: ${line}`}>
            <div className="row" style={{ gap: 4 }}>
              <span className="t-caption muted grow" style={{ fontWeight: 400 }}>{limitName(w.kind, w.label)}</span>
              <span className="t-caption" style={{ fontWeight: 400, fontVariantNumeric: "tabular-nums", color: used >= 80 ? TONE[planTone(used)] : "var(--text-subtle)" }}>{line}</span>
            </div>
            <span className="limit-bar"><span style={{ width: used > 0 ? `max(3px, ${Math.min(100, used)}%)` : 0, background: TONE[planTone(used)] }} /></span>
          </div>
        );
      })}
    </div>
  );
}
