// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Novo Bot" (NewBotViews.swift NewBotSheet, 1.2; Alex, 23/10, he picked "B" from two drawings): a live
// preview of the Bot on the left (its face, name and role change as you choose), and on the right its name,
// the twelve shapes as tiles, the colours and one card of rows for role, brain and job, like Ajustes.
// "Bots prontos" (BotRoles.swift): a card per role; the one picked shows its routine, apps and what it asks
// first, the brain, and Criar. The new Bot greets you and asks what to help with first.
import { useState } from "react";
import { useApp, defaultBrain, setAvatarSeed, updateBot, setEngine, moveToFolder, select, hire, directConversation, errorText, newBotDraft } from "../../lib/store.ts";
import { BOT_ROLES, type BotRole } from "../../lib/roles.ts";
import { newBotPreview, readyAppsLine, readyRoutineLine } from "../../lib/panelExtra.ts";
import { Button, SegmentTabs } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Mascot, HUES, SHAPE_NAMES, pickableShapes, memoSeed } from "../../ui/Mascot.tsx";
import { Sheet, BrainMenu } from "./parts.tsx";

const SHAPES = 12; // Bix (12) is a character, picked in the profile's editor
const pick = (n: number) => Math.floor(Math.random() * n);

export function NewBotSheet() {
  const folderId = useApp((s) => s.newBotFolder);
  const folder = useApp((s) => (s.newBotFolder ? s.conversations[s.newBotFolder] ?? null : null));
  const [ready, setReady] = useState<"scratch" | "ready">("scratch");
  const [working, setWorking] = useState(false);
  const close = () => useApp.setState({ showNewBot: false, newBotFolder: null });
  return (
    <Sheet width={ready === "ready" ? 560 : 640} onClose={close} busy={working}>
      <div className="row" style={{ gap: 8 }}>
        <span className="t-body semibold grow">{folder ? `Novo Bot em ${folder.title ?? "pasta"}` : "Novo Bot"}</span>
        <SegmentTabs tabs={[{ id: "scratch", title: "Do zero" }, { id: "ready", title: "Bots prontos" }]} value={ready} onChange={setReady} compact />
        <button type="button" className="muted" aria-label="Fechar" title="Fechar" onClick={close}><Icon name="xmark" size={11} weight="semibold" /></button>
      </div>
      {ready === "ready" ? <ReadyBots folder={folderId} working={working} setWorking={setWorking} done={close} />
        : <FromScratch folder={folderId} working={working} setWorking={setWorking} done={close} />}
    </Sheet>
  );
}

/** The ready Bots on their own, for the screen with no Bots yet (RootView.swift EmptyStateView). */
export function ReadyBotsInline() {
  const [working, setWorking] = useState(false);
  return <ReadyBots folder={null} working={working} setWorking={setWorking} done={() => {}} />;
}

function FromScratch({ folder, working, setWorking, done }: { folder: string | null; working: boolean; setWorking: (v: boolean) => void; done: () => void }) {
  const [draft, setDraft] = useState(() => ({ ...newBotDraft(), brain: defaultBrain() }));
  const [shape, setShape] = useState(() => pick(SHAPES));
  const [hue, setHue] = useState(() => pick(HUES.length));
  const [problem, setProblem] = useState<string | null>(null);
  const seed = memoSeed(shape, hue);
  const preview = newBotPreview(draft.name, draft.label);

  /** Made the way the first one was (it introduces itself and asks what to help with), then its look, role, job and brain. */
  const create = async () => {
    const name = [...draft.name.trim()].slice(0, 60).join("");
    if (!name || working) return;
    setWorking(true); setProblem(null);
    const d = draft, into = folder;
    // By the id that comes back (create_bot returns the Bot).
    let bot: string;
    try { bot = String(await useApp.getState().db!.createBot(name)); }
    catch (e) { setProblem(`Não deu para criar o Bot: ${errorText(e)}`); setWorking(false); return; }
    void setAvatarSeed(bot, seed);
    const job = d.job.trim(), label = d.label.trim();
    if (job || label) void updateBot(bot, { label: label || null, ...(job ? { description: job } : {}) });
    if (d.brain) void setEngine(bot, d.brain);
    if (into) void moveToFolder(bot, into);
    // Its chat comes with the live updates: opened as soon as it's here.
    for (let i = 0; i < 60 && !directConversation(bot); i++) await new Promise((r) => setTimeout(r, 100));
    setWorking(false);
    const chat = directConversation(bot);
    if (chat) select(chat.id);
    done();
  };

  return (
    <>
      <div className="row" style={{ gap: 16, alignItems: "stretch" }}>
        {/* The Bot as it will be: its face blinking, its name and role, as you type and pick. */}
        <div className="newbot-preview">
          <span key={seed} className="newbot-face"><Mascot seed={seed} size={96} blinks /></span>
          <span className={`t-body semibold one-line${preview.named ? "" : " subtle"}`}>{preview.name}</span>
          <span className="t-small muted one-line">{preview.role}</span>
        </div>
        <div className="col grow" style={{ gap: 12, minWidth: 0 }}>
          <input className="newbot-name" value={draft.name} placeholder="Nome do Bot" aria-label="Nome do Bot" autoFocus maxLength={60}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void create(); } }} />
          <div className="col" style={{ gap: 4 }}>
            <span className="t-caption subtle" style={{ fontWeight: 400 }}>Forma</span>
            <div className="newbot-tiles">
              {pickableShapes().map((i) => (
                <button key={i} type="button" className={`newbot-tile${shape === i ? " on" : ""}`} title={SHAPE_NAMES[i]} aria-label={SHAPE_NAMES[i]} aria-pressed={shape === i} onClick={() => setShape(i)}>
                  <Mascot seed={memoSeed(i, hue)} size={28} />
                </button>
              ))}
            </div>
          </div>
          <div className="col" style={{ gap: 4 }}>
            <span className="t-caption subtle" style={{ fontWeight: 400 }}>Cor</span>
            <div className="newbot-colors">
              {HUES.map((c, i) => (
                <button key={i} type="button" className={`newbot-color${hue === i ? " on" : ""}`} aria-label={`Cor ${i + 1}`} aria-pressed={hue === i} onClick={() => setHue(i)}>
                  <span style={{ background: c }} />
                </button>
              ))}
            </div>
          </div>
          {/* Role, brain and job, one card of rows like Ajustes. */}
          <div className="newbot-card">
            <label className="newbot-cardrow">
              <span className="t-body">Cargo</span>
              <input value={draft.label} placeholder="Opcional" maxLength={40} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
            </label>
            <div className="newbot-cardrow">
              <span className="t-body" style={{ flexShrink: 0 }}>Cérebro</span>
              <span className="grow" />
              <BrainMenu value={draft.brain} onChange={(brain) => setDraft({ ...draft, brain })} />
            </div>
            <div className="newbot-cardjob">
              <span className="t-body">Função</span>
              <textarea value={draft.job} aria-label="Função do Bot" placeholder="O objetivo, como trabalhar, o que precisa da sua aprovação"
                onChange={(e) => setDraft({ ...draft, job: e.target.value })} />
            </div>
          </div>
        </div>
      </div>
      {problem && <div className="create-note bad"><Icon name="exclamationmark.circle" size={13} />{problem}</div>}
      <div className="create-actions">
        <Button variant="ghost" onClick={done} disabled={working}>Cancelar</Button>
        <Button variant="primary" disabled={!draft.name.trim() || working} onClick={() => void create()}>{working ? "Criando…" : "Criar"}</Button>
      </div>
    </>
  );
}

/** Bots prontos: a card per role; the one picked shows its routine, apps and what it asks first, the brain, and Criar. */
function ReadyBots({ folder, working, setWorking, done }: { folder: string | null; working: boolean; setWorking: (v: boolean) => void; done: () => void }) {
  const [picked, setPicked] = useState<BotRole>(BOT_ROLES[0]);
  const [brain, setBrain] = useState<string | null>(() => defaultBrain());
  const [problem, setProblem] = useState<string | null>(null);
  const create = async () => {
    if (working) return;
    setWorking(true); setProblem(null);
    const ids = await hire(picked, brain);
    setWorking(false);
    if (!ids) { setProblem(useApp.getState().lastError ?? "Não deu para criar o Bot. Tente de novo."); return; }
    if (folder) void moveToFolder(ids.bot, folder);
    done();
  };
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="ready-grid">
        {BOT_ROLES.map((r) => (
          <button key={r.id} type="button" className={`ready-card${picked.id === r.id ? " on" : ""}`} aria-pressed={picked.id === r.id} aria-label={`${r.label}, ${r.name}`} onClick={() => setPicked(r)}>
            <Mascot seed={r.seed} size={30} />
            <span className="col" style={{ gap: 1, minWidth: 0, textAlign: "left" }}>
              <span className="t-small semibold one-line">{r.label}</span>
              <span className="t-caption muted one-line" style={{ fontWeight: 400 }}>{r.name}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="ready-detail col">
        <span className="t-body">{picked.blurb}</span>
        <ReadyLine icon="clock" title="Rotina" text={readyRoutineLine(picked)} />
        <ReadyLine icon="hand.raised" title="Pede sua aprovação antes de" text={picked.asks} />
        <ReadyLine icon="app.connected.to.app.below.fill" title="Apps que ajudam" text={readyAppsLine(picked)} />
      </div>
      {problem && <div className="create-note bad"><Icon name="exclamationmark.circle" size={13} />{problem}</div>}
      <div className="row" style={{ gap: 8 }}>
        <span className="t-small muted">Cérebro</span>
        <BrainMenu value={brain} onChange={setBrain} />
        <span className="grow" />
        <Button variant="primary" disabled={working} onClick={() => void create()}>{working ? "Criando…" : `Criar ${picked.name}`}</Button>
      </div>
    </div>
  );
}

function ReadyLine({ icon, title, text }: { icon: string; title: string; text: string }) {
  return (
    <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
      <span style={{ width: 18, display: "inline-flex", justifyContent: "center", paddingTop: 2 }}><Icon name={icon} size={12} weight="semibold" color="var(--text-muted)" /></span>
      <span className="col" style={{ gap: 1 }}>
        <span className="t-caption muted">{title}</span>
        <span className="t-small">{text}</span>
      </span>
    </div>
  );
}
