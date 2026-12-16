// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A Bot's brain in Editar Bot (DetailsPanel.swift `brain`): Motor, Modelo, Raciocínio (a model that thinks
// more or less, Codex; Pessoa4, 24/10) and, in advanced mode, Conta and Reserva.
// The brain menu of new Bots, the logo's menu and "Mudar o cérebro de vários Bots" are in screens/create/.
import { useApp, setEngine, setReserve, brainWith, advancedMode } from "../../lib/store.ts";
import { engineReady, parseBrain, splitEffort, effortLabel, engineLogoDomain, type BotRow, type EngineInfo } from "../../lib/models.ts";
import { engines, engineOf } from "../../lib/derive.ts";
import { ChoiceMenu } from "../../ui/kit.tsx";
import { PickerButton } from "../../ui/Picker.tsx";
import { AppLogo } from "../../ui/AppLogo.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { PanelRow } from "./PanelParts.tsx";

/** An engine's logo in the picker (a sparkle for Automático / Nenhuma / Padrão). */
const logo = (e: EngineInfo | undefined) => (e ? <AppLogo domain={engineLogoDomain(e)} size={24} fallback="cpu" />
  : <span className="sheet-tile" style={{ width: 24, height: 24 }}><Icon name="sparkles" size={12} color="var(--text-muted)" /></span>);

/** "+ |reserve" to keep a Bot's reserve on a new brain. */
const keepReserve = (bot: BotRow | undefined) => { const r = parseBrain(bot?.model).reserve; return r ? `|${r}` : ""; };

/** Motor, Modelo, Conta and Reserva, each a menu in its row. */
export function BrainRows({ bot }: { bot: BotRow }) {
  const list = useApp((s) => engines(s));
  const engine = useApp((s) => engineOf(s, bot));
  const choice = parseBrain(bot.model);
  const advanced = advancedMode();
  const picked = splitEffort(choice.model);
  const model = engine?.models?.find((m) => m.id === picked.model);
  const efforts = (model as { efforts?: string[] } | undefined)?.efforts ?? [];
  const reserves = list.filter((e) => e.kind === "cli" && engineReady(e));
  const reserveTitle = (value: string | null) => {
    if (!value) return "Nenhuma";
    const [id, m] = value.split("#");
    const e = list.find((x) => x.id === id);
    if (!e) return value;
    const model = m ? e.models?.find((x) => x.id === m) : null;
    return model ? `${e.label} · ${model.label}` : e.label;
  };
  return (
    <>
      {/* Motor, Modelo and Reserva in the picker with a search, with each engine's logo (Iago, approved by Alex 26/10):
          the menus listed every engine × model as loose text, with "(configurar)" in the names. */}
      <PanelRow icon="cpu" title="Motor">
        <PickerButton noun="motores" value={choice.engine ?? "auto"}
          label={choice.engine ? list.find((e) => e.id === choice.engine)?.label ?? `${choice.engine} (indisponível)` : "Automático"}
          items={[
            { id: "auto", title: "Automático", detail: "O Bots escolhe o melhor que estiver pronto", engine: undefined as EngineInfo | undefined },
            ...list.map((e) => ({ id: e.id, title: e.label, detail: engineReady(e) ? null : "Falta configurar", engine: e })),
          ]}
          leading={(i) => logo(i.engine)}
          // Another engine keeps this Bot's reserve; "Automático" keeps it only with an engine to pin.
          onPick={(i) => void setEngine(bot.id, i.id === "auto" ? null : i.id + keepReserve(bot))} />
      </PanelRow>
      {engine?.models?.length ? (
        <PanelRow icon="sparkles" title="Modelo">
          <PickerButton noun="modelos" value={picked.model ?? ""} label={model?.label ?? (picked.model || "Padrão")}
            items={[{ id: "", title: "Padrão", detail: `O que o ${engine.label} usar` }, ...engine.models.map((m) => ({ id: m.id, title: m.label }))]}
            leading={() => logo(engine)}
            onPick={(i) => void setEngine(bot.id, brainWith(bot, engine.id, (c) => { c.model = i.id || null; }))} />
        </PanelRow>
      ) : null}
      {engine && model && efforts.length > 0 && (
        <PanelRow icon="gauge.with.dots.needle.50percent" title="Raciocínio">
          <ChoiceMenu value={picked.effort ?? ""} onChange={(e) => void setEngine(bot.id, brainWith(bot, engine.id, (c) => { c.model = e ? `${model.id}:${e}` : model.id; }))}
            options={[{ id: "", title: "Padrão" }, ...efforts.map((e, i) => ({ id: e, title: effortLabel(e), divider: i === 0 }))]} />
        </PanelRow>
      )}
      {advanced && engine?.accounts?.length ? (
        <PanelRow icon="person.crop.circle" title="Conta">
          <ChoiceMenu value={choice.account ?? ""} onChange={(a) => void setEngine(bot.id, brainWith(bot, engine.id, (c) => { c.account = a ? String(a) : null; }))}
            options={[{ id: "", title: "Principal" }, ...engine.accounts.map((a, i) => ({ id: a.id, title: (a as { ready?: boolean }).ready === false ? `${a.label} (falta entrar)` : a.label, divider: i === 0 }))]} />
        </PanelRow>
      ) : null}
      {advanced && <PanelRow icon="arrow.triangle.2.circlepath" title="Reserva" help="Quando a cota do cérebro deste Bot acabar, ele avisa e continua com a reserva.">
        {/* Each engine's own section: the engine as it is, then its models. */}
        <PickerButton noun="cérebros" value={choice.reserve ?? ""} label={reserveTitle(choice.reserve ?? null)}
          order={[null, ...reserves.map((e) => e.label)]}
          items={[
            { id: "", title: "Nenhuma", detail: "Sem cota, o Bot avisa e para", section: null, engine: undefined as EngineInfo | undefined },
            ...reserves.flatMap((e) => [
              { id: e.id, title: e.label, detail: "Modelo padrão", section: e.label, engine: e },
              ...(e.models ?? []).map((m) => ({ id: `${e.id}#${m.id}`, title: m.label, detail: null, section: e.label, engine: e })),
            ]),
            ...(choice.reserve && !reserves.some((e) => choice.reserve === e.id || choice.reserve!.startsWith(e.id + "#"))
              ? [{ id: choice.reserve, title: reserveTitle(choice.reserve), detail: "Indisponível", section: null, engine: undefined }] : []),
          ]}
          leading={(i) => logo(i.engine)}
          onPick={(i) => void setReserve(bot, i.id || null)} />
      </PanelRow>}
    </>
  );
}
