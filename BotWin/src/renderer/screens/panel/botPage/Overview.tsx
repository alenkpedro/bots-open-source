// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Visão geral in one column (BotKitUI BotOverviewView): what waits for you (only when something does), what it does
// in three lines, how it works and with whom, then its recent work. Empty parts say so in a line, inside their card.
import type { BotOverview, OverviewFact } from "../../../lib/botPage.ts";
import { doesPlaceholder, noTeamsLine, noWorkLine, workChip } from "../../../lib/botPage.ts";
import { PageGroup, PageNote, PageRow } from "./Parts.tsx";

export function OverviewView({ data, onWaiting, onEditJob, onFact, onWork, onAllWork }: {
  data: BotOverview; onWaiting: (id: string) => void; onEditJob: () => void; onFact: (id: string) => void; onWork: (id: string) => void; onAllWork: () => void;
}) {
  const facts = (list: OverviewFact[]) => list.map((f) => (
    <PageRow key={f.id} icon={f.symbol} title={f.title} detail={f.detail} value={f.value} onClick={f.opens ? () => onFact(f.id) : undefined} />
  ));
  return (
    <div className="col bp-sections">
      {data.waiting.length > 0 && (
        <PageGroup title="Esperando você" count={data.waiting.length}>
          {data.waiting.map((w) => <PageRow key={w.id} icon={w.symbol} title={w.title} detail={w.detail} tint="var(--warning)" onClick={() => onWaiting(w.id)} />)}
        </PageGroup>
      )}
      <PageGroup title="O que faz" link="Editar" onLink={onEditJob}>
        <button type="button" className={`bp-does three-lines${data.does ? "" : " empty"}`} onClick={onEditJob} title="Abre as instruções">
          {data.does || doesPlaceholder(data.name)}
        </button>
      </PageGroup>
      <PageGroup title="Como trabalha">{facts(data.howItWorks)}</PageGroup>
      <PageGroup title="Com quem">
        {data.withWhom.length ? facts(data.withWhom) : <PageNote>{noTeamsLine(data.name)}</PageNote>}
      </PageGroup>
      <PageGroup title="Trabalho recente" link={data.recent.length ? "Ver tudo" : null} onLink={onAllWork}>
        {data.recent.length
          ? data.recent.map((w) => <PageRow key={w.id} icon={w.symbol} title={w.title} detail={w.detail} chip={workChip(w.state)} onClick={() => onWork(w.id)} />)
          : <PageNote>{noWorkLine(data.name)}</PageNote>}
      </PageGroup>
    </div>
  );
}
