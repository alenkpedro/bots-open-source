// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A Bot's routines (RoutineViews.swift, RoutineImport.swift; spec/screens.md §9): each one as three
// blocks (Quando, O quê, Resultado) with a light that runs between them while it works, on/off,
// Testar, the last runs, "Permitir sempre nesta rotina" with its undo, and delete. 1.2: routines woken by
// an e-mail, the calendar, Drive, Notion, a message or another service's webhook, and the check before each
// run. Routines also come from a JSON file (Importar rotina) with a template to download.
import { useState, type KeyboardEvent } from "react";
import { useApp, useDerived, setRoutineEnabled, setRoutineTrusted, deleteRoutine, testRoutine, setSlackSecret, saveDraft, select, directConversation, importRoutines, ROUTINE_PROMPT } from "../../lib/store.ts";
import { isOnce, isTrusted, isWebhook, watchWhen, watchNote, watchSymbol, watchProblem, webhookWhen, type RoutineRow } from "../../lib/models.ts";
import { routinesOf, history, hookURL as hookAddress } from "../../lib/derive.ts";
import { routineCheckLine } from "../../lib/panelExtra.ts";
import { describeCron, nextRun, GITHUB_EVENTS, SLACK_EVENTS } from "../../lib/routineText.ts";
import { ROUTINE_TEMPLATE, ROUTINE_TEMPLATE_NAME } from "../../lib/routineImport.ts";
import { native } from "../../lib/native.ts";
import { Button, Confirm, IconButton, Spinner, Toggle, TextField, useCopied } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Mascot } from "../../ui/Mascot.tsx";

/** Where the other service posts (github-hook, slack-hook, routine-hook with the routine's key). */
const hookURL = (r: RoutineRow) => hookAddress(useApp.getState().db?.config.url ?? "", r);

/** "Nova rotina": starts "Configure uma rotina para " in the Bot's chat (the open composer follows composerFill). */
export function startRoutine(botId: string) {
  const c = directConversation(botId);
  if (!c) return;
  void saveDraft(c.id, ROUTINE_PROMPT);
  useApp.setState((s) => ({ composerFill: { ...s.composerFill, [c.id]: ROUTINE_PROMPT } }));
  select(c.id);
}

/** Importar rotina (JSON): the routines in a file go to this Bot; says how many came in, or what's wrong. */
export async function importRoutineFile(botId: string): Promise<string | null> {
  try {
    const [p] = await native.files.pickFiles({ message: "Escolha o arquivo de rotinas (veja o modelo)", extensions: ["json"] });
    if (!p) return null;
    const text = await native.files.readText(p);
    const n = await importRoutines(text ?? "", botId);
    return n === 1 ? "1 rotina importada." : `${n} rotinas importadas.`;
  } catch (e) { return e instanceof Error ? e.message : String(e); }
}
/** Baixar o modelo: saves the template to edit and import. */
export async function saveRoutineTemplate(): Promise<string | null> {
  try {
    const p = await native.files.saveAs({ defaultName: ROUTINE_TEMPLATE_NAME, content: ROUTINE_TEMPLATE, extensions: ["json"] });
    return p ? "Modelo salvo. Edite e importe aqui." : null;
  } catch { return "Não deu para salvar o modelo."; }
}

/** The routine's "when" in one line, for its row in the panel (pure, in lib/panelExtra.ts). */
export { routineWhen } from "../../lib/panelExtra.ts";

export function RoutineList({ botId }: { botId: string }) {
  const items = useDerived((s) => routinesOf(s, botId));
  return (
    <div className="col" style={{ gap: 8 }}>
      {!items.length && <div className="t-small muted">Peça no chat o que fazer e quando. Por exemplo: “todo dia às 9h, resuma meus e-mails”.</div>}
      {items.map((r) => <RoutineCard key={r.id} r={r} />)}
      <div>
        <Button size="sm" onClick={() => startRoutine(botId)}><span className="row" style={{ gap: 6 }}><Icon name="clock.arrow.circlepath" size={12} />Adicionar rotina</span></Button>
      </div>
    </div>
  );
}

const onceWhen = (r: RoutineRow) => {
  if (!r.enabled || !r.next_run_at) return "Uma vez · já aconteceu";
  const d = new Date(r.next_run_at);
  return "Uma vez · " + d.toLocaleString("pt-BR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

export function RoutineCard({ r }: { r: RoutineRow }) {
  const runs = useDerived((s) => history(s, r.id));
  const bot = useApp((s) => s.bots[r.bot_id]);
  const [expanded, setExpanded] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const last = runs[0];
  const busy = !!last && (last.status === "queued" || last.status === "running");
  const c = r.trigger_config ?? {};
  const when = r.trigger === "github"
    ? `Quando houver ${(c.events ?? []).map((e) => GITHUB_EVENTS[e] ?? e).join(", ") || "eventos"} em ${c.repo ?? "repositório"}`
    : r.trigger === "slack"
      ? `No Slack: ${(c.events ?? ["message"]).map((e) => SLACK_EVENTS[e] ?? e).join(", ")}${c.channel ? ` em #${c.channel}` : ""}${c.keywords?.length ? ` com “${c.keywords.join(", ")}”` : ""}`
      : isWebhook(r) ? webhookWhen(r) : watchWhen(r) ?? (isOnce(r) ? onceWhen(r) : describeCron(r.cron));
  const check = routineCheckLine(r, bot?.name ?? null);
  const note = watchNote(r), problem = watchProblem(r);
  const result = busy ? "Esperando o resultado" : last?.summary?.trim() || (!last ? "Ainda não rodou" : last.status === "error" ? "Deu erro" : "Feito");
  return (
    <div className="routine-card" style={{ opacity: r.enabled ? 1 : 0.75 }}>
      <div className="row" style={{ gap: 8 }}>
        <span className="t-body semibold grow">{r.name}</span>
        <Toggle checked={r.enabled} onChange={(v) => void setRoutineEnabled(r, v)} label={r.enabled ? `Pausar ${r.name}` : `Ligar ${r.name}`} tint="var(--accent-ink)" />
      </div>
      {/* The routine as a row of blocks: when, then who does what, then how it went. */}
      <div className="col">
        <RoutineNode icon={r.trigger === "github" ? "chevron.left.forwardslash.chevron.right" : r.trigger === "slack" ? "number" : isWebhook(r) ? "antenna.radiowaves.left.and.right"
          : watchWhen(r) != null ? watchSymbol(r) : isOnce(r) ? "bell" : "clock"}
          caption="Quando" title={when} state={busy ? "done" : "idle"} />
        <RoutineWire flowing={busy} />
        <RoutineNode seed={bot?.avatar_seed} caption="O quê" title={`${bot?.name ?? "O Bot"} faz`} detail={r.instructions} expanded={expanded} onToggle={() => setExpanded(!expanded)}
          state={busy ? "running" : "idle"} />
        <RoutineWire flowing={false} />
        <RoutineNode icon={last ? (last.status === "error" ? "exclamationmark.triangle" : last.status === "done" ? "checkmark" : "hourglass") : "tray"}
          caption="Resultado" title={result} state={busy ? "waiting" : last?.status === "error" ? "failed" : last?.status === "done" ? "done" : "idle"} />
      </div>
      {r.trigger === "github" ? <GitHubHookSetup r={r} /> : r.trigger === "slack" ? <SlackHookSetup r={r} /> : isWebhook(r) ? <WebhookSetup r={r} /> : note != null ? (
        <>
          <div className="row t-caption subtle" style={{ gap: 4, fontWeight: 400, alignItems: "flex-start" }}><Icon name={watchSymbol(r)} size={11} style={{ marginTop: 2 }} />{note}</div>
          {/* Something to reconnect (Google without the Agenda, Notion logged out): said here, not just in the chat. */}
          {problem && <div className="row t-caption" style={{ gap: 4, fontWeight: 400, color: "var(--warning)", alignItems: "flex-start" }}><Icon name="exclamationmark.triangle" size={11} style={{ marginTop: 2 }} />Não deu para olhar: {problem}</div>}
        </>
      ) : (
        <>
          <div className="row t-caption subtle" style={{ gap: 4, fontWeight: 400 }}>
            <Icon name={r.enabled ? "clock" : "pause.circle"} size={11} />
            {r.enabled ? `Próxima: ${nextRun(r.next_run_at, r.timezone)}` : "Pausada"}
          </div>
          {/* A check before each run (no model): the Bot wakes only when there's something new. */}
          {check && <div className="row t-caption subtle three-lines" style={{ gap: 4, fontWeight: 400, alignItems: "flex-start" }}><Icon name="line.3.horizontal.decrease.circle" size={11} style={{ marginTop: 2 }} />{check}</div>}
        </>
      )}
      {/* "Permitir sempre nesta rotina" (from an approval card): shown here, and undone here. */}
      {isTrusted(r) && (
        <div className="row" style={{ gap: 6 }}>
          <Icon name="checkmark.shield" size={12} color="var(--text-muted)" />
          <span className="t-caption muted grow" style={{ fontWeight: 400 }}>Age sozinha no que faz parte dela; o resto pergunta</span>
          <Button size="sm" variant="ghost" onClick={() => void setRoutineTrusted(r, false)}>Voltar a perguntar</Button>
        </div>
      )}
      <div className="row" style={{ gap: 6 }}>
        <Button size="sm" disabled={busy} title="Roda a rotina agora, fora do horário" onClick={() => void testRoutine(r)}>
          <span className="row" style={{ gap: 5 }}><Icon name="play" size={11} />{busy ? "Rodando…" : "Testar"}</span>
        </Button>
        <Button size="sm" variant="ghost" disabled={!runs.length} onClick={() => setShowHistory(!showHistory)}>
          <span className="row" style={{ gap: 5 }}><Icon name="list.bullet" size={11} />Histórico</span>
        </Button>
        <span className="grow" />
        <IconButton icon="trash" label={`Apagar ${r.name}`} size={24} onClick={() => setConfirm(true)} />
      </div>
      {showHistory && (
        <div className="col" style={{ gap: 4 }}>
          {runs.slice(0, 20).map((h) => (
            <div key={h.id} className="row t-small" style={{ gap: 6, alignItems: "flex-start" }}>
              <Icon name={h.status === "done" ? "checkmark.circle" : h.status === "error" ? "exclamationmark.triangle" : h.status === "skipped" ? "forward" : "clock"} size={12}
                color={h.status === "done" ? "var(--success)" : h.status === "error" ? "var(--danger)" : "var(--text-muted)"} style={{ marginTop: 2 }} />
              <span className="col grow" style={{ gap: 1 }}>
                <span className="t-caption muted">{nextRun(h.scheduled_for, r.timezone)}{h.is_test && <span className="subtle"> teste</span>}</span>
                {h.summary && <span className="two-lines">{h.summary}</span>}
              </span>
            </div>
          ))}
        </div>
      )}
      {confirm && <Confirm title={`Apagar a rotina “${r.name}”?`} message="Ela para de rodar. O que ela já fez continua no chat." confirm="Apagar" destructive onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); void deleteRoutine(r); }} />}
    </div>
  );
}

type NodeState = "idle" | "running" | "waiting" | "done" | "failed";

/** One block of a routine: an icon (or the Bot), a small caption ("Quando"), what it is. */
function RoutineNode({ icon, seed, caption, title, detail, expanded, onToggle, state }: {
  icon?: string; seed?: string; caption: string; title: string; detail?: string; expanded?: boolean; onToggle?: () => void; state: NodeState;
}) {
  const tint = state === "failed" ? "var(--danger)" : state === "done" ? "var(--success)" : "var(--text-muted)";
  return (
    <div className={`routine-node${state === "running" ? " running" : ""}`}>
      <span className="routine-node-icon">{seed ? <Mascot seed={seed} size={22} /> : icon && <Icon name={icon} size={12} weight="semibold" color={tint} />}</span>
      <span className="col grow" style={{ gap: 1, minWidth: 0 }}>
        <span className="t-caption subtle" style={{ fontWeight: 400 }}>{caption}</span>
        <span className="t-small medium two-lines">{title}</span>
        {detail && <span className={`t-small muted selectable ${expanded ? "" : "two-lines"}`} style={{ whiteSpace: "pre-wrap" }} onClick={onToggle}
          // expands from the keyboard too, not only with the mouse
          {...(onToggle && { role: "button", tabIndex: 0, "aria-expanded": !!expanded,
            onKeyDown: (e: KeyboardEvent<HTMLSpanElement>) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle(); } } })}>{detail}</span>}
      </span>
      {state === "running" ? <Spinner size={12} /> : state === "done" ? <Icon name="checkmark.circle.fill" size={14} color="var(--success)" className="routine-pop" />
        : state === "failed" ? <Icon name="exclamationmark.circle.fill" size={14} color="var(--danger)" /> : null}
    </div>
  );
}

/** The line between two blocks; while the routine runs, a light runs down it. */
function RoutineWire({ flowing }: { flowing: boolean }) {
  return <span className={`routine-wire${flowing ? " flowing" : ""}`} aria-hidden />;
}

function GitHubHookSetup({ r }: { r: RoutineRow }) {
  const [c1, copyURL] = useCopied();
  const [c2, copySecret] = useCopied();
  const repo = r.trigger_config?.repo;
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="t-caption subtle" style={{ fontWeight: 400 }}>No GitHub: Settings → Webhooks → Add webhook. Cole o endereço e o segredo, tipo application/json, e escolha os eventos.</div>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        <Button size="sm" onClick={() => copyURL(hookURL(r) ?? "")}><span className="row" style={{ gap: 5 }}><Icon name={c1 ? "checkmark" : "doc.on.doc"} size={11} />{c1 ? "Copiado" : "Copiar endereço"}</span></Button>
        {r.hook_secret && <Button size="sm" onClick={() => copySecret(r.hook_secret ?? "")}><span className="row" style={{ gap: 5 }}><Icon name={c2 ? "checkmark" : "doc.on.doc"} size={11} />{c2 ? "Copiado" : "Copiar segredo"}</span></Button>}
        {repo && <button type="button" className="auth-link row t-small" style={{ gap: 4 }} onClick={() => void native.files.openExternal(`https://github.com/${repo}/settings/hooks/new`)}><Icon name="arrow.up.right.square" size={12} />Abrir no GitHub</button>}
      </div>
    </div>
  );
}

/**
 * What to paste in the other service (Stripe, HubSpot…) for a webhook routine: one address, with its own key
 * inside, so it's copied and never shown. Up to 30 events an hour wake the Bot.
 */
function WebhookSetup({ r }: { r: RoutineRow }) {
  const [copied, copy] = useCopied();
  const service = typeof r.trigger_config?.service === "string" ? r.trigger_config.service : "o outro serviço";
  const url = hookURL(r);
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="t-caption subtle" style={{ fontWeight: 400 }}>Em {service}, crie um webhook (às vezes chamado de URL de notificação) e cole este endereço. Ele já leva a chave da rotina: não compartilhe. No máximo 30 avisos por hora acordam o Bot.</div>
      {url ? <div><Button size="sm" onClick={() => copy(url)}><span className="row" style={{ gap: 5 }}><Icon name={copied ? "checkmark" : "doc.on.doc"} size={11} />{copied ? "Copiado" : "Copiar endereço"}</span></Button></div>
        : <div className="t-caption subtle" style={{ fontWeight: 400 }}>O endereço aparece quando a rotina terminar de salvar.</div>}
    </div>
  );
}

function SlackHookSetup({ r }: { r: RoutineRow }) {
  const [copied, copy] = useCopied();
  const [secret, setSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const has = !!r.trigger_config?.secret_set;
  // The field is cleared only when it was saved; a failure keeps it to try again (lastError says why).
  const save = async () => { setSaving(true); if (await setSlackSecret(r, secret.trim())) setSecret(""); setSaving(false); };
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="t-caption subtle" style={{ fontWeight: 400 }}>No Slack: crie um app em api.slack.com/apps. Em Event Subscriptions, ligue os eventos, cole o endereço abaixo e assine message.channels, app_mention ou reaction_added. Instale o app no workspace, adicione ao canal e cole aqui o Signing Secret (Basic Information).</div>
      <div className="row" style={{ gap: 6 }}>
        <Button size="sm" onClick={() => copy(hookURL(r) ?? "")}><span className="row" style={{ gap: 5 }}><Icon name={copied ? "checkmark" : "doc.on.doc"} size={11} />{copied ? "Copiado" : "Copiar endereço"}</span></Button>
        <button type="button" className="auth-link row t-small" style={{ gap: 4 }} onClick={() => void native.files.openExternal("https://api.slack.com/apps")}><Icon name="arrow.up.right.square" size={12} />Abrir o Slack</button>
      </div>
      <div className="row" style={{ gap: 6 }}>
        <TextField secure value={secret} onChange={setSecret} placeholder={has ? "Signing Secret salvo · cole outro para trocar" : "Signing Secret do app"} style={{ height: 28, maxWidth: 280 }} />
        <Button size="sm" disabled={secret.trim().length < 16 || saving} loading={saving} onClick={() => void save()}>Salvar</Button>
        {has && <span className="row t-caption success" style={{ gap: 4 }}><Icon name="checkmark.circle" size={11} />Salvo</span>}
      </div>
    </div>
  );
}
