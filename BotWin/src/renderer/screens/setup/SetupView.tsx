// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Preparar este PC" (SetupView in Setup.swift; spec/screens-2.md §16). The first time, two cards (the brain and
// the notifications, after the tour's welcome; Alex 29/10: "o resto iria tudo automático"): the agent, the Bots'
// computer and the voice install by themselves, and it closes after the last card. From Ajustes, or Ver tudo, the
// list: one row and one button each.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useApp, setDefaultEngine, perform, agentOffline, setCloudStandby } from "../../lib/store.ts";
import { turnOnAgentAndWait } from "../onboarding/agent.ts";
import type { EngineInfo } from "../../lib/models.ts";
import { engines as enginesOf, cloudSilent } from "../../lib/derive.ts";
import { native, on, HOST } from "../../lib/native.ts";
import { pref, setPref } from "../../lib/prefs.ts";
import { Button, OverlaySheet, Segmented, Spinner } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { AppLogo } from "../../ui/AppLogo.tsx";
import { useComputer } from "./Computer.tsx";
import { OnboardingBackdrop, OnboardingButton, OnboardingCard, OnboardingDots, useEnter } from "../onboarding/OnboardingCard.tsx";
import { NotificationDrawing } from "../onboarding/OnboardingTour.tsx";
import "./setup.css";

type JobKind = "brain" | "codex" | "computer" | "free" | "voice";
type Job = { kind: JobKind; status: "waiting" | "running" | "done" | "failed"; step: string | null; progress: number | null; error: string | null; startedAt: number | null };
type Jobs = Partial<Record<JobKind, Job>>;

function useJobs() {
  const [jobs, setJobs] = useState<Jobs>({});
  useEffect(() => {
    void native.call<Jobs>("setup:jobs").then(setJobs).catch(() => {});
    return on("setup:jobs", (j: Jobs) => setJobs(j));
  }, []);
  return { jobs, start: (k: JobKind) => void native.call("setup:start", k) };
}

function JobStatus({ job, fallback }: { job?: Job; fallback: React.ReactNode }) {
  const [, tick] = useState(0);
  useEffect(() => { if (job?.status !== "running") return; const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, [job?.status]);
  if (!job) return <>{fallback}</>;
  if (job.status === "waiting") return <span className="t-small muted">Esperando a instalação anterior terminar…</span>;
  if (job.status === "done") return <span className="t-small muted">Pronto.</span>;
  if (job.status === "failed") return <span className="t-small danger">{job.error}</span>;
  const secs = job.startedAt ? Math.floor((Date.now() - job.startedAt) / 1000) : 0;
  const el = secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)} min ${secs % 60} s`;
  return (
    <span className="col" style={{ gap: 4 }}>
      <span className="t-small muted">{job.step ?? "Começando…"} · {el}</span>
      {job.progress != null && <span className="progress"><span style={{ width: `${Math.round(job.progress * 100)}%` }} /></span>}
    </span>
  );
}

function Row({ done, job, title, detail, children }: { done: boolean; job?: Job; title: string; detail: React.ReactNode; children?: React.ReactNode }) {
  const icon = job?.status === "running" ? <Spinner size={18} />
    : done ? <Icon name="checkmark.circle.fill" size={22} color="var(--success)" />
    : job?.status === "failed" ? <Icon name="exclamationmark.circle.fill" size={22} color="var(--danger)" />
    : <Icon name="circle.dashed" size={22} color="var(--text-subtle)" />;
  return (
    <div className="setup-row">
      <span style={{ width: 26, display: "inline-flex", justifyContent: "center", paddingTop: 2 }}>{icon}</span>
      <div className="col grow" style={{ gap: 2 }}>
        <span className="t-body semibold">{title}</span>
        {job && job.status !== "done" ? <JobStatus job={job} fallback={detail} /> : <span className="t-small muted">{detail}</span>}
      </div>
      {children}
    </div>
  );
}

type Tile = { id: string; name: string; domain: string; blurb: string; engine: string };
const ORDER = ["cli:claude", "cli:codex", "cli:opencode", "cli:antigravity", "cli:grok", "local:", "api", "cli:opencode-vm"];

export function SetupView() {
  const s = useApp();
  const { jobs, start } = useJobs();
  const computer = useComputer();
  const [agent, setAgent] = useState<string>("missing");
  const [claudeInstalled, setClaudeInstalled] = useState(false);
  const [voice, setVoice] = useState(false);
  const [notifications, setNotifications] = useState(typeof Notification !== "undefined" && Notification.permission === "granted");
  const [busyAgent, setBusyAgent] = useState(false);
  const [agentProblem, setAgentProblem] = useState<string | null>(null);
  const [chooser, setChooser] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const [claudeOwn, setClaudeOwn] = useState(false);
  const [codexPC, setCodexPC] = useState(false);
  const close = () => { setPref("setupSeen", true); useApp.setState({ showSetup: false }); };
  const [loaded, setLoaded] = useState(false);
  const [skipped, setSkipped] = useState<Array<"brain" | "notifications">>([]);
  const [showAll, setShowAll] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [askedSettings, setAskedSettings] = useState(false);
  const hadSteps = useRef(false), agentTried = useRef(false), autoStarted = useRef(false);
  // Return on the brain card: its button (the notifications card's OnboardingButton has its own).
  const brainGo = useRef<(() => void) | null>(null);
  useEnter(() => brainGo.current?.());

  // "Ligar o agente": the same path as the conversation's banner (onboarding/agent.ts): install/start,
  // sign in again, wait up to a minute; if it doesn't answer, why (botd:failure), as the Mac does.
  const turnOn = async () => {
    setBusyAgent(true); setAgentProblem(null);
    const why = await turnOnAgentAndWait();
    setBusyAgent(false);
    setAgentProblem(why);
  };

  useEffect(() => {
    const refresh = async () => {
      setAgent(await native.botd.state());
      setClaudeInstalled(await native.call<boolean>("setup:claudeInstalled").catch(() => false));
      setVoice(await native.call<boolean>("setup:voiceRunning").catch(() => false));
      setClaudeOwn(await native.files.marker("claude/bots-own-account"));
      setCodexPC(await native.files.marker("codex/use-mac-account"));
      setNotifications(Notification.permission === "granted");
      setLoaded(true);
    };
    void refresh();
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, []);

  const all = enginesOf(s);
  const ready = all.filter((e) => e.ready !== false);
  const agentOn = !agentOffline(s) && !!s.health;
  const pick = (id: string) => (id === "local" ? ready.find((e) => e.id.startsWith("local:")) : ready.find((e) => e.id === id));
  const inUse: EngineInfo | undefined = (s.defaultEngine !== "auto" ? pick(s.defaultEngine) : undefined)
    ?? ORDER.map((o) => ready.find((e) => (o.endsWith(":") ? e.id.startsWith(o) : o === "api" ? e.kind === "api" : e.id === o))).find(Boolean);
  const brainDone = ready.length > 0;
  useEffect(() => { if (!brainDone) setChooser(true); }, [brainDone]);

  const tiles: Tile[] = [
    { id: "claude", name: "Claude", domain: "claude.ai", blurb: "O melhor para tarefas longas. Precisa de uma conta Claude Pro ou Max (não precisa do app).", engine: "cli:claude" },
    { id: "codex", name: "ChatGPT", domain: "chatgpt.com", blurb: "Pelo Codex, da OpenAI, com a sua conta do ChatGPT Plus ou Pro.", engine: "cli:codex" },
    ...(["grok", "antigravity", "opencode"] as const).filter((n) => ready.some((e) => e.id === `cli:${n}`)).map((n) => ({
      id: n, name: n === "grok" ? "Grok" : n === "antigravity" ? "Antigravity" : "OpenCode", domain: n === "grok" ? "x.ai" : n === "antigravity" ? "antigravity.google" : "opencode.ai",
      blurb: `Já está no seu ${HOST} e usa o login que você fez nele.`, engine: `cli:${n}`,
    })),
    { id: "free", name: "Grátis", domain: "deepseek.com", blurb: "DeepSeek, no computador dos Bots. Sem conta e sem custo; mais lento e mais simples.", engine: "cli:opencode-vm" },
    { id: "local", name: `No seu ${HOST}`, domain: "lmstudio.ai", blurb: `Um modelo que roda aqui, sem internet, pelo LM Studio ou Ollama. Pede um ${HOST} com bastante memória.`, engine: "local" },
  ];
  const status = (t: Tile) => {
    if (inUse && (inUse.id === t.engine || (t.engine === "local" && inUse.id.startsWith("local:")))) return "Em uso";
    if (pick(t.engine)) return "Pronto";
    if (t.id === "claude" && claudeInstalled) return "Entrar";
    return "Instalar";
  };
  // Until you pick: the one in use, else one this PC already has signed in, else Grátis (Setup.swift, 28/10): Claude
  // first asked a newcomer for a Pro or Max plan before the Bots had done anything.
  const shown = focus ?? (tiles.find((t) => status(t) === "Em uso") ?? tiles.find((t) => status(t) === "Pronto"))?.id ?? "free";
  const tile = tiles.find((t) => t.id === shown) ?? tiles[0];
  const tileJob = tile.id === "claude" ? jobs.brain : tile.id === "codex" ? jobs.codex : tile.id === "free" ? jobs.free : undefined;
  const use = (t: Tile) => { const e = pick(t.engine); if (e) void setDefaultEngine(t.engine === "local" ? e.id : t.engine); };

  const brainAction = () => {
    const st = status(tile);
    if (st === "Em uso") return <span className="t-small success row" style={{ gap: 4 }}><Icon name="checkmark" size={12} />Em uso</span>;
    if (st === "Pronto") return <Button size="sm" variant="primary" onClick={() => use(tile)}>Usar {tile.name}</Button>;
    const retry = tileJob?.status === "failed";
    switch (tile.id) {
      case "claude":
        if (!claudeInstalled) return <Button size="sm" variant="primary" disabled={tileJob?.status === "running"} onClick={() => { start("brain"); void setDefaultEngine("cli:claude"); }}>{retry ? "Tentar de novo" : "Instalar o Claude Code"}</Button>;
        return <Button size="sm" variant="primary" onClick={() => { void native.call("setup:signInClaude", claudeOwn); void setDefaultEngine("cli:claude"); }}>{claudeOwn ? "Entrar com a conta dos Bots" : "Entrar no Claude"}</Button>;
      case "codex":
        return <Button size="sm" variant="primary" disabled={tileJob?.status === "running"} onClick={() => { start("codex"); void setDefaultEngine("cli:codex"); }}>{retry ? "Tentar de novo" : codexPC ? "Instalar o Codex" : "Instalar e entrar"}</Button>;
      case "free":
        return <Button size="sm" variant="primary" disabled={tileJob?.status === "running"} onClick={() => { start("free"); void setDefaultEngine("cli:opencode-vm"); }}>{retry ? "Tentar de novo" : "Instalar o grátis"}</Button>;
      case "local":
        return <Button size="sm" variant="primary" onClick={() => void native.files.openExternal("https://lmstudio.ai")}>Baixar o LM Studio</Button>;
    }
    return null;
  };

  const computerReady = ["asleep", "waking", "awake"].includes(computer.phase);
  const current: "brain" | "notifications" | null = !brainDone && !skipped.includes("brain") ? "brain"
    : !notifications && !skipped.includes("notifications") ? "notifications" : null;

  // Opened with nothing to choose: the first time (right after the tour) it just closes; from Ajustes, the list.
  useEffect(() => {
    if (!loaded) return;
    if (current === null) { if (!pref("setupSeen")) close(); else setShowAll(true); } else hadSteps.current = true;
  }, [loaded]);
  // What nobody needs to choose, without a click: the agent first, then (after the brain, whose installer goes
  // first in the line) the computer and the voice. The last card done: it closes, the installers carry on.
  useEffect(() => {
    if (!loaded) return;
    if (!agentOn && agent !== "developer" && !s.cloudStandby && !busyAgent && !agentTried.current) { agentTried.current = true; void turnOn(); }
    if (!autoStarted.current && (brainDone || skipped.includes("brain") || jobs.brain || jobs.codex || jobs.free)) {
      autoStarted.current = true;
      if (!computerReady && !jobs.computer) start("computer");
      if (!voice && !jobs.voice) start("voice");
    }
    if (hadSteps.current && current === null && !showAll) close();
  });

  if (current && !showAll) {
    const skip = () => setSkipped((x) => [...x, current]);
    if (current === "notifications") {
      return createPortal(
        <OnboardingBackdrop>
          <OnboardingCard page={2} pages={3} title="Saiba quando um Bot precisar de você" text="Avisamos quando um Bot terminar, tiver uma pergunta ou pedir sua aprovação." visual={<NotificationDrawing />}>
            <OnboardingButton title={askedSettings ? "Conferir" : "Permitir avisos"} onClick={async () => {
              const p = await Notification.requestPermission();
              setNotifications(p === "granted");
              if (p !== "granted") { setAskedSettings(true); void native.app.openNotificationSettings(); }
            }} />
            {askedSettings && <span className="t-small muted">Ligue os avisos do Bots nas configurações do Windows e volte aqui.</span>}
            <div className="ob-links">
              <button type="button" className="ob-link" onClick={skip}>Agora não</button>
              <button type="button" className="ob-link" onClick={() => setShowAll(true)}>Ver tudo</button>
            </div>
          </OnboardingCard>
        </OnboardingBackdrop>, document.body);
    }
    return createPortal(<OnboardingBackdrop>{brainStep()}</OnboardingBackdrop>, document.body);
  }
  brainGo.current = null;

  /** The brain as a question about you (Setup.swift brainStep): the tiles on the left, the chosen one big on the right. */
  function brainStep() {
    const answers = tiles.filter((t) => t.id !== "local");
    const chosenId = answer ?? answers.find((t) => status(t) === "Em uso" || status(t) === "Pronto")?.id ?? (claudeInstalled ? "claude" : "free");
    const b = answers.find((t) => t.id === chosenId) ?? answers[0];
    const kind: JobKind | null = b.id === "claude" ? "brain" : b.id === "codex" ? "codex" : b.id === "free" ? "free" : null;
    const job = kind ? jobs[kind] : undefined;
    const isReady = !!pick(b.engine);
    const line = (t: Tile) => pick(t.engine) ? "Já está pronto" : t.id === "claude" ? "Plano Pro ou Max" : t.id === "codex" ? "Plano Plus ou Pro" : t.id === "free" ? "Sem conta, sem custo" : `Já está neste ${HOST}`;
    const go = () => {
      setAnswer(b.id);
      if (b.id === "claude") { void setDefaultEngine("cli:claude"); if (claudeInstalled) void native.call("setup:signInClaude", claudeOwn); else start("brain"); }
      else if (b.id === "codex") { void setDefaultEngine("cli:codex"); start("codex"); }
      else if (b.id === "free") { void setDefaultEngine("cli:opencode-vm"); start("free"); }
      else use(b);
    };
    const running = job?.status === "running" || job?.status === "waiting";
    brainGo.current = running ? null : go;
    return (
      <div className="ob-split">
        <div className="ob-left">
          <div className="col" style={{ gap: 4 }}>
            <div className="ob-title">Qual IA você já usa?</div>
            <div className="t-small muted">Os Bots pensam com ela, pelo plano que você já paga. Sem plano, use o grátis.</div>
          </div>
          <div className="ob-tiles" role="radiogroup" aria-label="Cérebro">
            {answers.map((t) => (
              <button key={t.id} type="button" role="radio" aria-checked={t.id === b.id} className={`ob-tile${t.id === b.id ? " on" : ""}`} onClick={() => setAnswer(t.id)}>
                <AppLogo domain={t.domain} size={30} />
                <span className="ob-tile-name">{t.name}</span>
                <span className="ob-tile-sub">{line(t)}</span>
              </button>
            ))}
          </div>
          <div className="grow" />
          {running ? <JobStatus job={job} fallback={null} /> : (
            <Button variant="primary" size="md" wide className="ob-go" onClick={go}>
              <span>{job?.status === "failed" ? "Tentar de novo" : b.id === "free" ? "Usar o grátis" : isReady ? `Usar ${b.name}` : `Continuar com ${b.name}`}</span>
              <Icon name="arrow.right" size={14} />
            </Button>
          )}
          {job?.status === "failed" && <JobStatus job={job} fallback={null} />}
          {!running && b.id === "claude" && claudeInstalled && !isReady && <span className="t-small muted">Abre o Claude para você entrar com a sua conta.</span>}
          <div className="ob-foot">
            <OnboardingDots page={1} pages={3} />
            <span className="grow" />
            <button type="button" className="ob-link" onClick={() => setShowAll(true)}>Ver tudo</button>
            <button type="button" className="ob-link" style={{ fontWeight: 600 }} onClick={() => setSkipped((x) => [...x, "brain"])}>Pular</button>
          </div>
        </div>
        <div className="ob-right" aria-hidden key={b.id}>
          <span className="ob-logo"><AppLogo domain={b.domain} size={72} /></span>
          <div className="col" style={{ gap: 6, alignItems: "center" }}>
            <div className="ob-right-name">{b.name}</div>
            <div className="ob-right-text">{b.blurb}</div>
          </div>
          {isReady && <span className="t-small semibold success row" style={{ gap: 4 }}><Icon name="checkmark.circle.fill" size={14} />Já está pronto neste {HOST}</span>}
        </div>
      </div>
    );
  }

  return (
    <OverlaySheet width={720} height={640} onClose={close}>
      <div className="setup">
        <div className="t-title" style={{ paddingRight: 44 }}>Preparar este {HOST}</div>
        <div className="t-body muted">O que os seus Bots precisam para trabalhar aqui. Um botão para cada coisa; o resto é com a gente.</div>
        <div className="col" style={{ gap: 8, marginTop: 8 }}>
          <Row done={agentOn} title="Agente do Bots"
            detail={s.cloudStandby
              // Bots na nuvem: this PC's agent stands by while the cloud answers.
              ? (agentOn ? "Em espera: seus Bots estão trabalhando na nuvem." : `Seus Bots estão na nuvem, e ela não está respondendo agora. Volte para o ${HOST} para eles trabalharem aqui.`)
              : agentOn ? (agent === "developer" ? "Ligado (a sua versão de desenvolvimento)." : "Ligado. Ele começa sozinho quando você entra no PC.") : busyAgent ? "Ligando o agente…" : agentProblem ? agentProblem : `O programa que faz os Bots trabalharem neste ${HOST}. Fica ligado em segundo plano.`}>
            {s.cloudStandby && cloudSilent(s) && <Button size="sm" variant="primary" onClick={() => void setCloudStandby(false)}>{`Voltar para o ${HOST}`}</Button>}
            {agent !== "developer" && !agentOn && !s.cloudStandby && (
              <Button size="sm" loading={busyAgent} onClick={() => void turnOn()}>{agent === "missing" ? "Instalar e ligar" : "Ligar de novo"}</Button>
            )}
          </Row>

          <div className="setup-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
            <div className="row" style={{ gap: 12, alignItems: "flex-start" }}>
              <span style={{ width: 26, display: "inline-flex", justifyContent: "center", paddingTop: 2 }}>
                {brainDone ? <Icon name="checkmark.circle.fill" size={22} color="var(--success)" /> : <Icon name="circle.dashed" size={22} color="var(--text-subtle)" />}
              </span>
              <div className="col grow" style={{ gap: 2 }}>
                <span className="t-body semibold">Cérebro</span>
                <span className="t-small muted">{inUse ? `Usando ${inUse.label}.` : "O que faz os Bots pensarem. Escolha um:"}</span>
              </div>
              {brainDone && <Button size="sm" variant="ghost" onClick={() => setChooser(!chooser)}>{chooser ? "Fechar" : "Trocar"}</Button>}
            </div>
            {chooser && (
              <div className="col" style={{ gap: 8, marginTop: 10 }}>
                <div className="brain-grid">
                  {tiles.map((t) => {
                    const st = status(t);
                    return (
                      <button key={t.id} type="button" className={`brain-tile${shown === t.id ? " on" : ""}`} onClick={() => setFocus(t.id)}>
                        <AppLogo domain={t.domain} size={30} />
                        <span className="t-small semibold">{t.name}</span>
                        <span className="t-caption muted row" style={{ gap: 4, fontWeight: 400 }}>{st === "Em uso" && <span className="dot-green" />}{st}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="brain-detail">
                  <JobStatus job={tileJob?.status === "done" ? undefined : tileJob} fallback={<span className="t-small muted">{tile.blurb}</span>} />
                  {(tile.id === "claude" || tile.id === "codex") && (
                    <div className="row" style={{ gap: 8 }}>
                      <span className="t-small muted">Conta</span>
                      <Segmented width={280} options={[{ id: "pc", title: `Login deste ${HOST}` }, { id: "bots", title: "Conta só dos Bots" }]}
                        value={tile.id === "claude" ? (claudeOwn ? "bots" : "pc") : codexPC ? "pc" : "bots"}
                        onChange={async (v) => {
                          if (tile.id === "claude") {
                            await native.files.marker("claude/bots-own-account", v === "bots", "Os Bots usam a conta do Claude desta pasta.\n");
                            setClaudeOwn(v === "bots");
                            if (v === "bots" && claudeInstalled) void native.call("setup:signInClaude", true);
                          } else {
                            await native.files.marker("codex/use-mac-account", v === "pc", "");
                            setCodexPC(v === "pc");
                            if (v === "bots") start("codex");
                          }
                        }} />
                    </div>
                  )}
                  <div className="row" style={{ justifyContent: "flex-end" }}>{brainAction()}</div>
                </div>
              </div>
            )}
          </div>

          <Row done={["asleep", "waking", "awake"].includes(computer.phase) && jobs.computer?.status !== "running"} job={jobs.computer} title="Computador dos Bots"
            detail={["asleep", "waking", "awake"].includes(computer.phase) ? "Pronto. Os Bots usam navegador e terminal nele." : `Opcional. Um Linux só deles, para navegar e rodar programas sem mexer no seu ${HOST}.`}>
            {!["asleep", "waking", "awake"].includes(computer.phase) && jobs.computer?.status !== "running" && jobs.computer?.status !== "waiting" && (
              <Button size="sm" onClick={() => start("computer")}>{jobs.computer?.status === "failed" ? "Tentar de novo" : "Criar computador"}</Button>
            )}
          </Row>

          <Row done={voice} job={jobs.voice} title="Voz local" detail={voice ? "Ligada: os Bots falam nas ligações e nos áudios." : "Opcional. Para ligar para os Bots e ouvir as respostas."}>
            {!voice && jobs.voice?.status !== "running" && jobs.voice?.status !== "waiting" && <Button size="sm" onClick={() => start("voice")}>{jobs.voice?.status === "failed" ? "Tentar de novo" : "Instalar voz"}</Button>}
          </Row>

          <Row done={notifications} title="Notificações" detail={notifications ? "Ligadas." : "Para saber quando um Bot termina ou precisa de você."}>
            {!notifications && <Button size="sm" onClick={async () => { const p = await Notification.requestPermission(); setNotifications(p === "granted"); if (p !== "granted") void native.app.openNotificationSettings(); }}>Permitir</Button>}
          </Row>
        </div>
        <div className="row" style={{ marginTop: 12, gap: 12 }}>
          <span className="t-small muted grow">Dá para voltar aqui em Ajustes → Uso → Preparar este {HOST}.</span>
          {agentOn && brainDone ? <Button variant="primary" onClick={close}>Pronto</Button> : <Button variant="ghost" onClick={close}>Depois</Button>}
        </div>
      </div>
    </OverlaySheet>
  );
}

/** Opens the checklist 6 s after the first live connection when something is missing (RootView). */
export function useAutoSetup() {
  const live = useApp((s) => s.connection.kind === "live");
  useEffect(() => {
    if (!live || pref("setupSeen")) return;
    const t = setTimeout(() => {
      const s = useApp.getState();
      const noEngine = !(s.health?.engines ?? []).some((e) => e.ready !== false);
      if (agentOffline(s) || !s.health || noEngine) useApp.setState({ showSetup: true }); else setPref("setupSeen", true);
    }, 6000);
    return () => clearTimeout(t);
  }, [live]);
}
