// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Liberar o Antigravity" (AntigravityTools.swift): the button in Ajustes › Uso › Motores and under the
// note in a Bot's screen window (ScreenSheet), and whether it's done (main/features/antigravity.ts).
import { useEffect, useState } from "react";
import { native } from "../../lib/native.ts";
import { errorText } from "../../lib/store.ts";
import { Button } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";

/** Whether ~/.gemini/antigravity-cli/settings.json allows the Bots' tools (null until known). */
export function useAntigravityAllows(): [boolean | null, (v: boolean) => void] {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => { void native.call<boolean>("antigravity:allows").then(setAllowed).catch(() => setAllowed(true)); }, []);
  return [allowed, setAllowed];
}

export function AntigravityToolsButton({ onAllowed }: { onAllowed?: () => void }) {
  const [allowed, setAllowed] = useAntigravityAllows();
  const [problem, setProblem] = useState<string | null>(null);
  const allow = async () => {
    const p = await native.call<string | null>("antigravity:allow").catch((e) => errorText(e));
    setProblem(p);
    const ok = p == null && await native.call<boolean>("antigravity:allows").catch(() => false);
    setAllowed(ok);
    if (ok) onAllowed?.();
  };
  if (allowed) return <span className="t-small success row" style={{ gap: 4 }}><Icon name="checkmark.circle" size={13} />Ferramentas do Bots liberadas no Antigravity</span>;
  return (
    <div className="col" style={{ gap: 2, alignItems: "flex-end" }}>
      <Button size="sm" variant="primary" onClick={() => void allow()} title="Deixa os Bots no Antigravity usarem as ferramentas do Bots e o computador dos Bots">Liberar o Antigravity</Button>
      {problem && <span className="t-caption danger">{problem}</span>}
    </div>
  );
}
