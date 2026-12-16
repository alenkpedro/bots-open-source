// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ajustes › O que podem fazer (SettingsView.swift PermissionsPage, RulesCard, NewRuleSheet, PerBotRules, RuleLine;
// Alex, 25/10 "essa UI aqui é muito feia"): two switches for messages and posts, the commands on this PC as cards
// side by side, and in the advanced mode "Suas regras": one list with tabs (Pode fazer, Sempre pergunta, Pastas,
// Por Bot), each rule one line that shows Remover on hover, Nova regra at its end. "Sempre permitido" is one block
// per Bot (its mascot, how many, folded when long), each rule without its "cd …".
import { useEffect, useState } from "react";
import {
  useApp, setReviewRules, requestLocalExecution, setLocalExecution, loadLocalExecution, directOrders, askOwn, setDirectOrders, setAskOwn,
  proactive, setProactive, PROACTIVE_DETAIL,
  type LocalExecution,
} from "../../lib/store.ts";
import { native, HOST } from "../../lib/native.ts";
import { ruleParts } from "../../lib/rules.ts";
import { policyLines, policyText, folderParts, rulesCount } from "../../lib/settingsExtra.ts";
import type { ReviewRules } from "../../lib/models.ts";
import { SettingsGroup, SettingsRow, SettingsNote, SettingsToggleRow, ChoiceCards, ModalSheet, ModalButtons } from "../../ui/SettingsKit.tsx";
import { SegmentTabs, Toggle, TextField, Button } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar } from "../../ui/Avatar.tsx";

export function PermissionsPage({ advanced }: { advanced: boolean }) {
  const localExecution = useApp((s) => s.localExecution);
  const direct = useApp((s) => directOrders(s));
  const own = useApp((s) => askOwn(s));
  const offers = useApp((s) => proactive(s));
  useEffect(() => { void loadLocalExecution(); }, []);
  const modes: Array<{ id: LocalExecution; symbol: string; title: string; detail: string }> = [
    { id: "always_ask", symbol: "hand.raised", title: advanced ? "Sempre perguntar" : "Perguntar antes", detail: "Cada comando pede seu ok." },
    { id: "auto_review", symbol: "wand.and.stars", title: "Decidir por mim", detail: "Só olhar, roda sozinho. Mudar algo, pede ok." },
    ...(advanced ? [{ id: "allow_all" as const, symbol: "bolt", title: "Permitir tudo", detail: "Roda sem perguntar nada." }] : []),
  ];
  return (
    <>
      <SettingsGroup title="Mensagens e posts">
        <SettingsToggleRow title="Fazer na hora o que eu mandar" detail="Mensagem, e-mail e post para quem você disse, com Desfazer por 10 segundos"
          checked={direct} onChange={(v) => void setDirectOrders(v)} />
        <SettingsToggleRow title="Pedir ok para o que o Bot decidir sozinho" detail="Rotinas e respostas que ninguém pediu"
          checked={own} onChange={(v) => void setAskOwn(v)} />
        <SettingsNote text="E-mail, pagamentos e apagar coisas sempre pedem ok." symbol="lock.fill" />
      </SettingsGroup>
      <SettingsGroup title="Ofertas do dia">
        <SettingsToggleRow title="O Bot principal oferece tarefas" detail={PROACTIVE_DETAIL} checked={offers} onChange={(v) => void setProactive(v)} />
      </SettingsGroup>
      <SettingsGroup title={advanced ? `Comandos no ${HOST}` : `No seu ${HOST}`}>
        {/* "" when off: no card is picked. */}
        <ChoiceCards<LocalExecution | "">
          options={modes} value={localExecution === "off" ? "" : localExecution}
          onChange={(v) => { if (v) requestLocalExecution(v); }} />
        {advanced && (
          <SettingsRow title={`Não rodar nada no meu ${HOST}`} detail="Os Bots trabalham só no computador deles">
            <Toggle label={`Não rodar nada no meu ${HOST}`} checked={localExecution === "off"} onChange={(v) => void setLocalExecution(v ? "off" : "always_ask")} />
          </SettingsRow>
        )}
      </SettingsGroup>
      {advanced ? <RulesCard /> : (
        <div className="t-small muted" style={{ padding: "0 2px" }}>Regras, pastas liberadas e “Permitir tudo” ficam no modo avançado.</div>
      )}
    </>
  );
}

type Tab = "allow" | "ask" | "folders" | "perBot";

/** Suas regras: one list with tabs and Nova regra at its end. */
function RulesCard() {
  const rules = useApp((s) => s.reviewRules);
  const localExecution = useApp((s) => s.localExecution);
  const [tab, setTab] = useState<Tab>("allow");
  const [adding, setAdding] = useState(false);
  const [home, setHome] = useState<string | null>(null);
  useEffect(() => { void native.files.home().then(setHome).catch(() => {}); }, []);
  const words = policyLines(rules.policy);
  const perBotCount = Object.values(rules.per_bot ?? {}).reduce((n, l) => n + l.length, 0);
  const save = (r: ReviewRules) => void setReviewRules(r);
  const pickFolders = async () => {
    const dir = await native.files.pickFolder({ message: "Liberar a pasta", buttonLabel: "Liberar" });
    if (!dir) return;
    const folders = rules.folders ?? [];
    if (!folders.includes(dir)) save({ ...rules, folders: [...folders, dir] });
  };
  const chip = (t: Tab, title: string, n: number) => (
    <button type="button" className={`st-tab${tab === t ? " on" : ""}`} aria-pressed={tab === t} onClick={() => setTab(t)}>
      <span>{title}</span>{n > 0 && <span className="st-tab-n">{n}</span>}
    </button>
  );
  const empty = (text: string) => <div className="t-small subtle" style={{ padding: "8px 16px" }}>{text}</div>;

  return (
    <SettingsGroup title="Suas regras">
      <div>
        <div className="row" style={{ gap: 6, padding: "8px 16px 4px" }}>
          {chip("allow", "Pode fazer", words.length + rules.allow.length)}
          {chip("ask", "Sempre pergunta", rules.ask.length)}
          {chip("folders", "Pastas", rules.folders?.length ?? 0)}
          {perBotCount > 0 && chip("perBot", "Por Bot", perBotCount)}
        </div>
        {tab === "allow" && (
          <>
            {words.length === 0 && rules.allow.length === 0 && empty("Nada liberado ainda.")}
            {words.map((w) => <RuleRow key={"w" + w} text={w} kind="frase" mono={false} remove={() => save({ ...rules, policy: policyText(words.filter((x) => x !== w)) })} />)}
            {rules.allow.map((r) => <RuleRow key={"a" + r} text={r} kind="comando" remove={() => save({ ...rules, allow: rules.allow.filter((x) => x !== r) })} />)}
          </>
        )}
        {tab === "ask" && (
          <>
            {rules.ask.length === 0 && empty("Nenhum comando que sempre pergunta.")}
            {rules.ask.map((r) => <RuleRow key={r} text={r} kind="comando" remove={() => save({ ...rules, ask: rules.ask.filter((x) => x !== r) })} />)}
          </>
        )}
        {tab === "folders" && (
          <>
            {(rules.folders ?? []).length === 0 && empty(`Os Bots leem e editam nas pastas liberadas sem pedir. O resto do ${HOST} continua pedindo.`)}
            {(rules.folders ?? []).map((f) => {
              const p = folderParts(f, home);
              return <RuleRow key={f} text={p.name} kind={p.where} mono={false} title={f} remove={() => save({ ...rules, folders: (rules.folders ?? []).filter((x) => x !== f) })} />;
            })}
          </>
        )}
        {tab === "perBot" && <PerBotRules />}
      </div>
      {localExecution !== "auto_review" && <SettingsNote text="As regras valem quando os comandos estão em Decidir por mim." symbol="info.circle" />}
      {tab !== "perBot" && (
        <button type="button" className="st-add-row" onClick={() => { if (tab === "folders") void pickFolders(); else setAdding(true); }}>
          <Icon name="plus" size={13} weight="semibold" /> {tab === "folders" ? "Liberar uma pasta" : "Nova regra"}
        </button>
      )}
      {adding && <NewRuleSheet ask={tab === "ask"} onClose={() => setAdding(false)} />}
    </SettingsGroup>
  );
}

/** One rule: its text (a command in monospace), what kind it is on the right, remove on hover. */
function RuleRow({ text, kind, mono = true, title, remove }: { text: string; kind: string; mono?: boolean; title?: string; remove: () => void }) {
  return (
    <div className="st-rule" title={title}>
      {mono ? <code className="st-rule-cmd one-line">{text}</code> : <span className="t-body two-lines grow">{text}</span>}
      <span className="grow" />
      <span className="st-rule-kind t-small subtle one-line">{kind}</span>
      <button type="button" className="st-rule-remove" title="Remover" aria-label={`Remover ${text}`} onClick={remove}>
        <Icon name="xmark" size={10} weight="semibold" />
      </button>
    </div>
  );
}

/** Nova regra: what may run (or always asks), in words or as a command. */
function NewRuleSheet({ ask: ask0, onClose }: { ask: boolean; onClose: () => void }) {
  const [ask, setAsk] = useState<"allow" | "ask">(ask0 ? "ask" : "allow");
  const [asCommand, setAsCommand] = useState<"words" | "command">("words");
  const [text, setText] = useState("");
  const clean = text.trim();
  const mono = ask === "ask" || asCommand === "command";
  const save = () => {
    const c = clean.slice(0, 120);
    if (!c) return;
    const r = useApp.getState().reviewRules;
    if (ask === "ask") void setReviewRules({ ...r, ask: [...r.ask, c] });
    else if (asCommand === "command") void setReviewRules({ ...r, allow: [...r.allow, c] });
    else void setReviewRules({ ...r, policy: policyText([...policyLines(r.policy), c]) });
    onClose();
  };
  return (
    <ModalSheet symbol="plus" tint="var(--accent)" title="Nova regra" subtitle="Diga o que os Bots podem fazer sem te perguntar, ou o que sempre pergunta."
      onClose={onClose} footer={<ModalButtons action="Adicionar" enabled={!!clean} onCancel={onClose} onAction={save} />}>
      <SegmentTabs tabs={[{ id: "allow", title: "Pode fazer" }, { id: "ask", title: "Sempre pergunta" }]} value={ask} onChange={setAsk} />
      {ask === "allow" && <SegmentTabs tabs={[{ id: "words", title: "Em palavras" }, { id: "command", title: "Um comando" }]} value={asCommand} onChange={setAsCommand} />}
      <TextField value={text} onChange={setText} autoFocus mono={mono} onEnter={save}
        placeholder={mono ? "ex.: git push" : "ex.: Pode rodar os testes do projeto"} />
      <div className="row t-small subtle" style={{ gap: 6, alignItems: "flex-start" }}>
        <Icon name="info.circle" size={12} style={{ marginTop: 2 }} />
        <span>{ask === "ask" ? "Vence as outras regras: esse comando sempre pede seu ok."
          : asCommand === "command" ? "O começo do comando. Vale só para um comando simples, sem ; | && nem redirecionar."
          : "Vale quando nenhum comando da lista decide."}</span>
      </div>
    </ModalSheet>
  );
}

/** "Sempre permitido": one block per Bot; rules of Bots that no longer exist together, with Limpar. */
function PerBotRules() {
  const rules = useApp((s) => s.reviewRules);
  const bots = useApp((s) => s.bots);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const all = Object.entries(rules.per_bot ?? {}).filter(([, l]) => l.length > 0);
  if (!all.length) return null;
  const alive = all.filter(([id]) => bots[id]).sort((a, b) => bots[a[0]].name.localeCompare(bots[b[0]].name));
  const gone = all.filter(([id]) => !bots[id]);
  const removeRule = (botId: string, rule: string) => {
    const r = useApp.getState().reviewRules;
    const left = (r.per_bot?.[botId] ?? []).filter((x) => x !== rule);
    const per: Record<string, string[]> = { ...(r.per_bot ?? {}) };
    if (left.length) per[botId] = left; else delete per[botId];
    void setReviewRules({ ...r, per_bot: per });
  };
  const block = (id: string, title: string, avatar: React.ReactNode, list: Array<[string, string]>, clear?: () => void) => {
    const isOpen = open.has(id) || list.length <= 3;
    return (
      <div key={id} className="st-perbot">
        <div className="row" style={{ gap: 8, padding: "0 8px", minHeight: 34 }}>
          <button type="button" className="row grow" style={{ gap: 8, textAlign: "left" }}
            onClick={() => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; })}>
            {avatar}
            <span className="t-small medium">{title}</span>
            <span className="t-caption subtle">{rulesCount(list.length)}</span>
            <span className="grow" />
            {list.length > 3 && <Icon name="chevron.right" size={10} weight="semibold" color="var(--text-subtle)" style={{ transform: isOpen ? "rotate(90deg)" : undefined, transition: "transform var(--disclose)" }} />}
          </button>
          {clear && <Button size="sm" variant="ghost" onClick={clear}>Limpar</Button>}
        </div>
        {isOpen && <div className="disclosed">{list.map(([botId, rule], i) => <RuleLine key={i} rule={rule} remove={() => removeRule(botId, rule)} />)}</div>}
      </div>
    );
  };
  return (
    <div className="col" style={{ gap: 6, padding: "8px 16px" }}>
      <div className="col" style={{ gap: 1 }}>
        <span className="t-body medium">Sempre permitido, por Bot</span>
        <span className="t-small muted">O que você liberou num cartão com “Sempre permitir”.</span>
      </div>
      {alive.map(([botId, list]) => block(botId, bots[botId].name, <BotAvatar seed={bots[botId].avatar_seed} size={20} photo={bots[botId].avatar_url} badge={false} />, list.map((r) => [botId, r])))}
      {gone.length > 0 && block("gone", gone.length === 1 ? "Bot apagado" : "Bots apagados",
        <Icon name="person.crop.circle.badge.xmark" size={15} color="var(--text-subtle)" style={{ width: 20 }} />,
        gone.flatMap(([id, l]) => l.map((r) => [id, r] as [string, string])),
        () => {
          const r = useApp.getState().reviewRules;
          const per: Record<string, string[]> = { ...(r.per_bot ?? {}) };
          for (const [id] of gone) delete per[id];
          void setReviewRules({ ...r, per_bot: per });
        })}
    </div>
  );
}

/** One allowed rule: a small tag (igual, começa com, app), the command without its "cd …", the whole on hover. */
function RuleLine({ rule, remove }: { rule: string; remove: () => void }) {
  const p = ruleParts(rule);
  return (
    <div className="st-ruleline" title={p.whole}>
      <span className="st-ruleline-tag t-caption">{p.tag}</span>
      <code className="st-rule-cmd one-line" style={{ background: "none", padding: 0 }}>{p.command}</code>
      {p.folder && <span className="t-caption subtle" style={{ whiteSpace: "nowrap" }}>em {p.folder}</span>}
      <span className="grow" />
      <button type="button" className="st-ruleline-remove" title="Remover" aria-label={`Remover ${p.command}`} onClick={remove}>
        <Icon name="minus.circle" size={13} color="var(--text-muted)" />
      </button>
    </div>
  );
}
