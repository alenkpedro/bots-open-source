// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ajustes › Avisos › Onde: Mascotes na lateral (the Mac's "No topo da tela" picker and its "Lado da tela" row; a PC has
// no camera notch, so only the side mode is here). Two rows, each its own child of the SettingsGroup.
import { useEffect, useState, type ReactNode } from "react";
import { SettingsPickRow, SettingsRow, SettingsLink } from "../../ui/SettingsKit.tsx";
import { SegmentTabs } from "../../ui/kit.tsx";
import { sideSettings, setSideMode, setSideEdge, recenterSide, SIDE_EVENT } from "./prefs.ts";
import type { SideEdge, SideMode } from "./logic.ts";

/** The saved settings, redrawn when they change (here or after an Alt-drag). */
export function useSideSettings() {
  const [s, set] = useState(sideSettings);
  useEffect(() => {
    const changed = () => set(sideSettings());
    window.addEventListener(SIDE_EVENT, changed);
    return () => window.removeEventListener(SIDE_EVENT, changed);
  }, []);
  return s;
}

const MODES: Array<{ id: SideMode; title: string }> = [{ id: "off", title: "Desligado" }, { id: "side", title: "Mascotes na lateral" }];

export function SideModeRow({ leading }: { leading?: ReactNode }) {
  const s = useSideSettings();
  return (
    <SettingsPickRow title="Na borda da tela" detail={s.mode === "side" ? "Os mascotes numa coluna na borda da tela" : "Desligado"}
      leading={leading} options={MODES} value={s.mode} onChange={setSideMode} />
  );
}

/** Shown only with the side mode on (the page checks: an empty row would still get its cell). */
export function SideEdgeRow() {
  const s = useSideSettings();
  return (
    <SettingsRow title="Lado da tela" detail="Segure Alt e arraste os mascotes para subir ou descer.">
      <div className="row" style={{ gap: 8 }}>
        <SettingsLink onClick={recenterSide}>Voltar ao meio</SettingsLink>
        <SegmentTabs<SideEdge> tabs={[{ id: "left", title: "Esquerda" }, { id: "right", title: "Direita" }]} value={s.edge} onChange={setSideEdge} compact />
      </div>
    </SettingsRow>
  );
}
