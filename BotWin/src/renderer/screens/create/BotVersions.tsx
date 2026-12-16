// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Versões de <Bot>" (BotBackups.swift BotVersionsSheet), from "Versões salvas…" in the list: the
// .bots the app saved whenever the name, the função or the skills changed. Go back to one (name,
// cargo and função), or open it as a new Bot to get its skills too.
import { useEffect, useState } from "react";
import { botVersions, botVersionsFolder, restoreBotVersion, importTemplate, BOT_VERSIONS_KEEP, type BotVersion } from "../../lib/store.ts";
import type { BotRow } from "../../lib/models.ts";
import { native, FILE_MANAGER } from "../../lib/native.ts";
import { Button } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Sheet } from "./parts.tsx";

const when = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const whenLong = new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeStyle: "short" });

export function BotVersionsSheet({ bot, onClose }: { bot: BotRow; onClose: () => void }) {
  const [versions, setVersions] = useState<BotVersion[] | null>(null);
  const [chosen, setChosen] = useState<BotVersion | null>(null);
  const [done, setDone] = useState<{ text: string; bad?: boolean } | null>(null);
  const [working, setWorking] = useState(false);
  useEffect(() => { void botVersions(bot.id).then((v) => { setVersions(v); setChosen(v[0] ?? null); }); }, [bot.id]);
  const list = versions ?? [];
  const skills = (v: BotVersion) => v.template.skills?.length ?? 0;

  const restore = async () => {
    if (!chosen || working) return;
    setWorking(true); setDone(null);
    const ok = await restoreBotVersion(bot.id, chosen);
    setWorking(false);
    setDone(ok ? { text: `Pronto: nome, cargo e função voltaram à versão de ${whenLong.format(chosen.date)}.` }
      : { text: "Não deu para voltar a esta versão. Tente de novo.", bad: true });
  };
  const openAsNew = async () => {
    if (!chosen || working) return;
    setWorking(true); setDone(null);
    const chat = await importTemplate(chosen.template);
    setWorking(false);
    if (chat) onClose(); else setDone({ text: "Não deu para abrir como novo Bot. Tente de novo.", bad: true });
  };

  return (
    <Sheet width={620} onClose={onClose}>
      <div style={{ height: 448, display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="create-title">Versões de {bot.name}</div>
        <div className="t-small muted">O app guarda uma cópia sempre que o nome, a função ou as habilidades mudam (as últimas {BOT_VERSIONS_KEEP}). Memórias e conversas não entram.</div>
        {versions && !list.length ? (
          <div className="grow t-body subtle" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>Ainda não há versões salvas.</div>
        ) : (
          <div className="row grow" style={{ alignItems: "stretch", gap: 12, minHeight: 0 }}>
            <div className="versions-list">
              {list.map((v, i) => (
                <button key={v.path} type="button" className={`versions-row${chosen?.path === v.path ? " on" : ""}`} onClick={() => setChosen(v)}>
                  <span className="t-body">{when.format(v.date)}</span>
                  <span className="t-caption subtle">{i === 0 ? "atual" : `${skills(v)} habilidade${skills(v) === 1 ? "" : "s"}`}</span>
                </button>
              ))}
            </div>
            <div className="grow" style={{ overflowY: "auto" }}>
              {chosen ? (
                <div className="col" style={{ gap: 8 }}>
                  <div className="t-body semibold">{chosen.template.name + (chosen.template.label ? ` · ${chosen.template.label}` : "")}</div>
                  <div className="t-small muted" style={{ whiteSpace: "pre-wrap", userSelect: "text" }}>{chosen.template.description || "Sem função."}</div>
                  {skills(chosen) > 0 && <div className="t-caption subtle">Habilidades: {chosen.template.skills.map((k) => k.name).join(", ")}</div>}
                </div>
              ) : <div className="t-small subtle">Escolha uma versão.</div>}
            </div>
          </div>
        )}
        {done && <div className={`create-note${done.bad ? " bad" : ""}`}><Icon name={done.bad ? "exclamationmark.circle" : "checkmark.circle"} size={13} />{done.text}</div>}
        <div className="create-actions">
          <Button variant="ghost" onClick={async () => { const dir = await botVersionsFolder(bot.id).catch(() => null); const p = chosen?.path ?? dir; if (p) void native.files.reveal(p); }}>
            Mostrar no {FILE_MANAGER}
          </Button>
          <span className="grow" />
          <Button variant="ghost" onClick={onClose}>Fechar</Button>
          <Button variant="secondary" disabled={!chosen || working} onClick={() => void openAsNew()}>Abrir como novo Bot</Button>
          <Button variant="primary" disabled={!chosen || chosen.path === list[0]?.path || working} loading={working} onClick={() => void restore()}>Voltar a esta versão</Button>
        </div>
      </div>
    </Sheet>
  );
}
