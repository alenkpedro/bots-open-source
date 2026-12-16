// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ajustes › Cérebros (SettingsView.swift BrainSettings, EngineAccounts.swift, EngineUpdateViews.swift
// EngineUpdateButton): the brains this PC has, ready (each with its logo, Sair for the ones with a sign-out, an
// update with its progress in the button), the ones to connect with what to do, and other accounts.
import { useEffect, useState } from "react";
import { useApp, useDerived, updateEngine, signOutEngine, errorText, showMenu } from "../../lib/store.ts";
import { engines as enginesOf } from "../../lib/derive.ts";
import { engineReady, engineLogoDomain, type EngineInfo } from "../../lib/models.ts";
import { native, HOST } from "../../lib/native.ts";
import { splitEngineLabel, canSignOut, updateFill } from "../../lib/settingsExtra.ts";
import { SettingsGroup, SettingsRow, SettingsLink, ModalSheet, ModalButtons, ConfirmSheet, ModalLabel } from "../../ui/SettingsKit.tsx";
import { TextField } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { AppLogo } from "../../ui/AppLogo.tsx";
import { AntigravityToolsButton, useAntigravityAllows } from "./Antigravity.tsx";
import { TINT } from "./parts.tsx";

/** Each engine's logo: the model it runs when the name says it (OpenCode · DeepSeek shows DeepSeek), else the engine's own. */
const Logo = ({ e }: { e: EngineInfo }) => <AppLogo domain={engineLogoDomain(e)} size={26} fallback="cpu" />;

export function BrainSettings() {
  const engines = useDerived((s) => enginesOf(s));
  const ready = engines.filter(engineReady), missing = engines.filter((e) => !engineReady(e));
  const [signingOut, setSigningOut] = useState<EngineInfo | null>(null);
  const [howTo, setHowTo] = useState<EngineInfo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const signOut = async (e: EngineInfo) => {
    setSigningOut(null);
    const ownAccount = await native.files.marker("claude/bots-own-account").catch(() => false);
    const pcAccount = await native.files.marker("codex/use-mac-account").catch(() => false);
    const ok = await signOutEngine(e.id, { ownAccount, pcAccount });
    setProblem(ok ? null : useApp.getState().lastError);
  };

  return (
    <>
      <SettingsGroup title="Prontos" footer={problem ? <span className="danger">{problem}</span> : undefined}>
        {ready.map((e) => <ReadyRow key={e.id} e={e} onSignOut={() => setSigningOut(e)} />)}
        {engines.length === 0 ? <SettingsRow title={`O agente deste ${HOST} está desligado`} detail={`Ligue em Este ${HOST} › Preparar este ${HOST}`} />
          : ready.length === 0 ? <SettingsRow title="Nenhum ainda" detail="Conecte um dos de baixo" /> : null}
      </SettingsGroup>
      {missing.length > 0 && (
        <SettingsGroup title="Para conectar">
          {missing.map((e) => {
            const name = splitEngineLabel(e.label);
            return e.id === "cli:codex" ? (
              <SettingsRow key={e.id} title={name.title} detail="Com a sua conta do ChatGPT (Plus ou Pro)" leading={<Logo e={e} />}>
                <SettingsLink onClick={() => void native.call("setup:signInCodex").catch(() => {})}>Entrar</SettingsLink>
              </SettingsRow>
            ) : (
              <SettingsRow key={e.id} title={name.title} detail={name.detail ?? `Precisa de um passo no ${HOST}`} leading={<Logo e={e} />}>
                {e.setup && <SettingsLink onClick={() => setHowTo(e)}>Como fazer</SettingsLink>}
              </SettingsRow>
            );
          })}
        </SettingsGroup>
      )}
      <EngineAccountsSettings />
      {/* A brain by API key: hundreds of models with OpenRouter's (Pessoa3, 26/10). Nothing said it was possible. */}
      <SettingsGroup title="Pela internet, com a sua chave">
        <SettingsRow title="OpenRouter, xAI, Anthropic ou OpenAI" detail="Guarde a chave em Habilidades › Chaves de serviços com o nome OPENROUTER_API_KEY, XAI_API_KEY, ANTHROPIC_API_KEY ou OPENAI_API_KEY. Ela aparece aqui em Prontos e cada Bot escolhe o modelo no perfil." />
      </SettingsGroup>
      <div className="t-small subtle" style={{ padding: "0 2px" }}>O custo de cada IA fica na conta dela (Claude, xAI…). As que rodam no seu {HOST} não custam nada.</div>

      {signingOut && (
        <ConfirmSheet symbol="rectangle.portrait.and.arrow.right" tint={TINT.graphite} destructive={false}
          title={`Sair da conta do ${splitEngineLabel(signingOut.label).title}?`}
          message="Uma janela abre e sai da conta que os Bots usam nessa IA. Para usar outra, entre de novo em Para conectar."
          action="Sair da conta" onCancel={() => setSigningOut(null)} onConfirm={() => void signOut(signingOut)} />
      )}
      {howTo && (
        <ModalSheet symbol="info.circle" tint={TINT.violet} title={`Usar o ${splitEngineLabel(howTo.label).title}`} subtitle={splitEngineLabel(howTo.label).detail ?? undefined}
          onClose={() => setHowTo(null)} footer={<ModalButtons cancel="Fechar" onCancel={() => setHowTo(null)} />}>
          <div className="t-body selectable" style={{ whiteSpace: "pre-wrap" }}>{howTo.setup}</div>
          <div className="row t-small subtle" style={{ gap: 6 }}><Icon name="magnifyingglass" size={12} />O Bots acha sozinho quando estiver pronto.</div>
        </ModalSheet>
      )}
    </>
  );
}

function ReadyRow({ e, onSignOut }: { e: EngineInfo; onSignOut: () => void }) {
  const name = splitEngineLabel(e.label);
  if (e.id.startsWith("cli:antigravity")) return <AntigravityRow e={e} />;
  if (e.update) {
    // A newer version (engine-updates.ts in botd): its own update command, from here.
    return <SettingsRow title={name.title} detail={`Atualização: ${e.update.current} → ${e.update.latest}`} leading={<Logo e={e} />}><EngineUpdateButton e={e} /></SettingsRow>;
  }
  return (
    <SettingsRow title={name.title} detail={name.detail ?? undefined} leading={<Logo e={e} />}>
      <div className="row" style={{ gap: 16 }}>
        <span className="row t-body" style={{ gap: 4, color: "var(--success)" }}><Icon name="checkmark" size={13} weight="semibold" />Pronto</span>
        {/* Leaving a brain's account (Pessoa2, 22/10: "como desloga uma conta do brain?"). */}
        {canSignOut(e.id) && <SettingsLink onClick={onSignOut}>Sair</SettingsLink>}
      </div>
    </SettingsRow>
  );
}

function AntigravityRow({ e }: { e: EngineInfo }) {
  const [allows] = useAntigravityAllows();
  const name = splitEngineLabel(e.label);
  return (
    <SettingsRow title={name.title} detail={allows === false ? "Libere as ferramentas do Bots nele" : name.detail ?? undefined} leading={<Logo e={e} />}>
      <AntigravityToolsButton />
    </SettingsRow>
  );
}

/**
 * Atualizar, and while it updates the button is the progress bar: it fills with the percentage the engine's own
 * update prints. One that prints none fills by an estimate (up to 90%) and says only "Atualizando…".
 */
export function EngineUpdateButton({ e }: { e: EngineInfo }) {
  const busy = useApp((s) => s.updatingEngines.includes(e.id));
  const real = useApp((s) => s.engineProgress[e.id]);
  const since = useApp((s) => s.engineUpdateStarted[e.id]);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!busy) return; const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t); }, [busy]);
  if (!busy) return <SettingsLink onClick={() => void updateEngine(e)}>Atualizar</SettingsLink>;
  const fill = updateFill(real, ((now - (since ?? now)) / 1000));
  return (
    <span className="st-progress-btn tabular" role="progressbar" aria-valuenow={real ?? undefined}
      aria-label={real != null ? `Atualizando o ${e.label}, ${real} por cento` : `Atualizando o ${e.label}`}>
      <span className="st-progress-fill" style={{ width: `${fill * 100}%` }} />
      <span className="st-progress-text">{real != null ? `Atualizando ${real}%` : "Atualizando…"}</span>
    </span>
  );
}

/** Outras contas: the accounts you added (Entrar in a console, Remover), and adding one. */
function EngineAccountsSettings() {
  const engines = useDerived((s) => enginesOf(s));
  const all = engines.flatMap((e) => (e.accounts ?? []).map((a) => ({ e, a })));
  const [installed, setInstalled] = useState<Array<{ id: string; label: string }>>([]);
  const [adding, setAdding] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [removing, setRemoving] = useState<{ id: string; label: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Removed here: gone from the list at once (the agent reports its accounts again only on its next check).
  const [gone, setGone] = useState<string[]>([]);
  useEffect(() => { void native.call<Array<{ id: string; label: string }>>("accounts:engines").then(setInstalled).catch(() => {}); }, []);
  const rows = all.filter(({ a }) => !gone.includes(a.id));
  const remove = async (id: string) => {
    const ok = await native.call<boolean>("accounts:remove", id).catch(() => false);
    if (ok) setGone((g) => [...g, id]);
    setProblem(ok ? null : "Não deu para remover essa conta. Feche a janela de login dela, se ainda estiver aberta, e tente de novo.");
  };
  const add = async (engine: string) => {
    setAdding(null);
    const r = await native.call<{ id: string } | { error: string }>("accounts:add", engine, name.trim() || "Outra conta").catch((e) => ({ error: errorText(e) }));
    setProblem("error" in r ? r.error : null);
  };
  const signIn = async (id: string, engine: string, label: string) =>
    setProblem(await native.call<string | null>("accounts:signIn", id, engine, label).catch((e) => errorText(e)));
  return (
    <>
      <SettingsGroup title="Outras contas" footer={problem ? <span className="danger">{problem}</span> : undefined}>
        {rows.map(({ e, a }) => (
          <SettingsRow key={a.id} title={a.label} detail={a.ready === false ? `${e.label} · falta entrar` : e.label}>
            <div className="row" style={{ gap: 12 }}>
              {a.ready === false && <SettingsLink onClick={() => void signIn(a.id, e.id, a.label)}>Entrar</SettingsLink>}
              <SettingsLink destructive onClick={() => setRemoving({ id: a.id, label: a.label })}>Remover</SettingsLink>
            </div>
          </SettingsRow>
        ))}
        <SettingsRow title="Adicionar uma conta" detail="Outro Claude, outro ChatGPT ou outro Google. Cada Bot escolhe a sua no perfil">
          <SettingsLink disabled={installed.length === 0}
            title={installed.length === 0 ? `Instale o Claude Code, o Codex ou o OpenCode em Preparar este ${HOST}` : undefined}
            onClick={() => {
              const el = document.activeElement as HTMLElement | null;
              const r = el?.getBoundingClientRect();
              showMenu(installed.map((x) => ({ kind: "item", title: x.label, action: () => { setName(""); setAdding(x.id); } })), r ? { x: r.left, y: r.bottom + 4 } : undefined);
            }}>Adicionar</SettingsLink>
        </SettingsRow>
      </SettingsGroup>
      {adding && (
        <ModalSheet symbol="person.badge.plus" tint={TINT.accent} title="Nome da conta" subtitle="Abre uma janela para entrar com a outra conta. Aparece aqui uns segundos depois."
          onClose={() => setAdding(null)} footer={<ModalButtons action="Entrar" onCancel={() => setAdding(null)} onAction={() => void add(adding)} />}>
          <ModalLabel>Nome</ModalLabel>
          <TextField value={name} onChange={setName} placeholder="Ex.: Claude do trabalho" maxLength={40} autoFocus onEnter={() => void add(adding)} />
        </ModalSheet>
      )}
      {removing && (
        <ConfirmSheet symbol="trash" title={`Remover ${removing.label}?`} action="Remover conta"
          message="Os Bots que usam essa conta passam a dar erro até você escolher outra no perfil deles."
          onCancel={() => setRemoving(null)}
          onConfirm={() => { const id = removing.id; setRemoving(null); void remove(id); }} />
      )}
    </>
  );
}
