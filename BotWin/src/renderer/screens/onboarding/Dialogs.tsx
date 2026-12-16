// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The small dialogs (spec/screens-3.md §20–§21): Sobre o Bots (About.swift), Bots no iPhone
// (PhoneQRDialog.swift), Importar Bots (ImportBotDialog.swift), and the updater's dialog and sidebar
// button (Updater.swift UpdateDialog / UpdateButton).
import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { useApp, importTemplate, importTemplates, defaultBrain, makePairing, errorText } from "../../lib/store.ts";
import { native, HOST, IS_MAC } from "../../lib/native.ts";
import { useUpdater } from "../../lib/updater.ts";
import { Dialog, Button, Segmented, Spinner } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Mascot } from "../../ui/Mascot.tsx";
import { pageURL, fetchTemplate, MarketplaceFailure } from "./marketplace.ts";
import type { BotTemplate } from "../../lib/models.ts";
import { BrainMenu } from "../create/parts.tsx";
import { Confetti, MilestoneNumber } from "../../ui/Celebration.tsx";
import { isMilestone, shortVersion } from "../../lib/shellExtra.ts";
import "./onboarding.css";

const ptDate = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", year: "numeric" });
const ptDateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeStyle: "short" });

// ── Sobre o Bots ───────────────────────────────────────────────────────────

export function AboutDialog() {
  const close = () => useApp.setState({ showAbout: false });
  const [version, setVersion] = useState("?");
  const [built, setBuilt] = useState<Date | null>(null);
  const [os, setOS] = useState("?");
  const [icon, setIcon] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    void native.app.version().then(setVersion).catch(() => {});
    void native.app.exeMtime().then((t) => setBuilt(new Date(t))).catch(() => {});
    void native.app.osVersion().then(setOS).catch(() => {});
    void native.call<string | null>("brand:icon").then(setIcon).catch(() => {});
  }, []);
  // Windows has no separate build number: the version stands in for both.
  const info = `Bots ${version} (${version}) · compilado em ${built ? ptDateTime.format(built) : "?"} · ${os}`;
  return (
    <Dialog onClose={close} width={360}>
      <div className="about col">
        {icon ? <img src={icon} alt="" width={84} height={84} className="about-icon" />
          : <span className="about-icon about-icon-fallback"><Mascot seed="m:0:3" size={60} /></span>}
        <div className="about-name">Bots</div>
        <div className="col" style={{ gap: 2, alignItems: "center" }}>
          <div className="t-body muted">Versão {version}</div>
          {built && <div className="t-small muted">Compilado em {ptDate.format(built)}</div>}
        </div>
        <div className="t-caption subtle" style={{ marginTop: 8 }}>© 2026 Pedro Alencar</div>
        <button type="button" className="outline-capsule" style={{ marginTop: 12 }}
          onClick={() => { void native.files.clipboardWrite(info); setCopied(true); }}>
          {copied ? "Copiado" : "Copiar informações da versão"}
        </button>
      </div>
    </Dialog>
  );
}

// ── Atalhos de teclado ─────────────────────────────────────────────────────

const mod = IS_MAC ? "⌘" : "Ctrl";
const SHORTCUTS: Array<[string, Array<[string, string[]]>]> = [
  ["Geral", [
    ["Novo Bot", [mod, "N"]], ["Novo canal", ["Shift", mod, "N"]], ["Buscar conversas e arquivos", [mod, "K"]],
    ["Mostrar ou esconder os detalhes", IS_MAC ? ["⌥", "⌘", "I"] : ["Ctrl", "Alt", "I"]], ["Só não lidas", [mod, "Shift", "U"]],
    ["Conversa anterior", IS_MAC ? ["⌥", "⌘", "↑"] : ["Ctrl", "Alt", "↑"]], ["Conversa seguinte", IS_MAC ? ["⌥", "⌘", "↓"] : ["Ctrl", "Alt", "↓"]], ["Ajustes", [mod, ","]], ["Estes atalhos", [mod, "/"]],
  ]],
  ["Na conversa", [
    ["Enviar", ["Enter"]], ["Nova linha", ["Shift", "Enter"]], ["Mandar para quando o Bot terminar", [mod, "Enter"]],
    ["Mensagem anterior (campo vazio)", ["↑"]], ["Completar @nome ou /habilidade", ["Tab"]], ["Buscar nesta conversa", [mod, "F"]],
    ["Colar arquivos ou imagens", [mod, "V"]],
  ]],
  ["Cartões e arquivos", [
    ["Escolher uma opção da pergunta", [mod, "1…9"]], ["Confirmar o cartão", [mod, "Enter"]], ["Arquivo anterior ou seguinte", ["←", "→"]], ["Fechar", ["Esc"]],
  ]],
  ["Seleção", [["Selecionar tudo", [mod, "A"]], ["Desfazer", [mod, "Z"]]]],
];

/** Ctrl+/ (⌘/ on a Mac): every shortcut on one screen (ShortcutsDialog.swift). When one changes, change it here too. */
export function ShortcutsDialog() {
  const close = () => useApp.setState({ showShortcuts: false });
  return (
    <Dialog onClose={close} width={440}>
      <div className="col" style={{ gap: 16, maxHeight: 620, overflowY: "auto" }}>
        <div className="t-title semibold">Atalhos de teclado</div>
        {SHORTCUTS.map(([section, rows]) => (
          <div key={section} className="col" style={{ gap: 4 }}>
            <div className="t-small semibold subtle">{section}</div>
            {rows.map(([label, keys]) => (
              <div key={label} className="row" style={{ gap: 8, minHeight: 28, alignItems: "center" }}>
                <span className="t-body grow">{label}</span>
                <span className="row" style={{ gap: 4 }}>{keys.map((k) => <kbd key={k} className="keycap">{k}</kbd>)}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </Dialog>
  );
}

// ── Bots no iPhone ─────────────────────────────────────────────────────────

// The AltStore source stays on github.io: its address is how AltStore knows the source already added.
const PHONE_SOURCE = "https://updates.example.invalid/bots/updates/altstore.json";
const PHONE_SITE = "https://updates.example.invalid/#instalar";
const PHONE_SOURCE_PAGE = "https://updates.example.invalid/fonte.html";
type PhoneTarget = "source" | "site" | "pair";
const CODE_SIZE = 168;
/** The code's tile, and so the row's height on every tab. */
const TILE = CODE_SIZE + 24;

/** What to do, one step per line: the camera, then what happens on the iPhone (PhoneQRDialog.stepTexts). */
function phoneSteps(target: PhoneTarget, encrypted: boolean): string[] {
  if (target === "source") return ["Aponte a câmera do iPhone para o código.", "Na página que abrir, copie o link da fonte.",
    "Adicione na sua loja (FlareStore, AltStore…). As atualizações chegam por lá."];
  if (target === "site") return ["Aponte a câmera do iPhone para o código.", "Siga o passo a passo para instalar o Bots num iPhone sem loja."];
  const key = encrypted ? ", já com a chave das suas conversas" : "";
  return ["No iPhone, entre no Bots com a mesma conta.", "Na tela de parear, aponte a câmera para este código.", `Ele passa a falar com este ${HOST}${key}.`];
}

/**
 * "Bots no iPhone" (PhoneQRDialog.swift): a QR to scan with the iPhone's camera, for the store source, the install
 * page, or to pair it with this PC (Parear: the iPhone, signed in to the same account, then reads and writes the data
 * here through the bridge; the code also carries the encryption key). The name on the ✕'s line and the modes under it as one control (Alex, 14/11: a big centred title over loose
 * words read as a poster, not a window); every tab the same size, the code on the left, the steps on the right, the
 * buttons under them (Alex, 22/10: the window changed size from tab to tab and read as a wall of text).
 */
export function PhoneQRDialog() {
  const close = () => useApp.setState({ showPhoneQR: false, phoneQRPair: false });
  const encrypted = useApp((s) => s.encryption === "on");
  // Ajustes › Conta › Parear o iPhone opens it on Parear.
  const [target, setTarget] = useState<PhoneTarget>(() => (useApp.getState().phoneQRPair ? "pair" : "source"));
  const [qr, setQR] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [login, setLogin] = useState<{ link: string; expires: number } | null>(null);
  const [making, setMaking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = login ? Math.max(0, Math.floor((login.expires - now) / 1000)) : 0;
  // What the QR opens on the iPhone (a page with "Copiar link da fonte": the camera opens links, it can't copy
  // them), the install steps, or the sign-in link; what "Copiar" copies here.
  const direct = useApp(s => !!s.db?.independent) && target === "pair";
  const qrText = direct ? null : target === "pair" ? (left > 0 ? login!.link : null) : target === "source" ? PHONE_SOURCE_PAGE : PHONE_SITE;
  const link = target === "source" ? PHONE_SOURCE : PHONE_SITE;
  useEffect(() => {
    let alive = true;
    if (!qrText) { setQR(null); return; }
    QRCode.toDataURL(qrText, { errorCorrectionLevel: "M", margin: 0, width: 400, color: { dark: "#000000", light: "#ffffff" } })
      .then((u) => { if (alive) setQR(u); }).catch(() => { if (alive) setQR(null); });
    return () => { alive = false; };
  }, [qrText]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const make = async () => {
    setMaking(true); setFailure(null);
    try { setLogin(await makePairing()); } catch (e) { setFailure(`Não deu para gerar: ${errorText(e)}`); }
    setMaking(false);
  };
  const copy = () => {
    void native.files.clipboardWrite(link);
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };
  const shown = !!(qrText && qr);
  return (
    <Dialog onClose={close} width={560} className="phone-qr-dialog">
      <div className="phone-qr col">
        <div className="phone-qr-title" role="heading" aria-level={2}>Bots no iPhone</div>
        <Segmented<PhoneTarget> value={target} onChange={setTarget}
          options={[{ id: "source", title: "Pela loja" }, { id: "site", title: "Sem loja" }, { id: "pair", title: "Parear" }]} />
        <div className="row" style={{ gap: 20, alignItems: "stretch", height: TILE }}>
          {/* The code, always this size and here; on Parear before there's one, its quiet place. */}
          <div className={shown ? "qr-card" : "qr-card qr-empty"} style={{ width: TILE, height: TILE, flexShrink: 0 }}>
            {direct && left > 0 ? <strong style={{overflowWrap:"anywhere",userSelect:"text"}}>{login?.link}</strong> : shown ? <img src={qr!} alt={target === "pair" ? "QR para parear o iPhone" : `QR code de ${qrText}`} width={CODE_SIZE} height={CODE_SIZE} />
              : <div className="col" style={{ alignItems: "center", justifyContent: "center", gap: 8, height: "100%" }}>
                  {making ? <Spinner size={14} /> : <Icon name="qrcode" size={44} weight="regular" color="color-mix(in srgb, var(--text-subtle) 70%, transparent)" />}
                  <span className="t-small subtle">{making ? "Gerando…" : "Ainda sem código"}</span>
                </div>}
          </div>
          <div className="col grow" style={{ minWidth: 0 }}>
            <ol className="phone-qr-steps col">
              {(direct ? ["Configure o acesso HTTPS ao PC, por exemplo com Tailscale Serve.", "No iPhone, escolha No meu Mac.", "Informe o endereço HTTPS e o código de uso único."] : phoneSteps(target, encrypted)).map((line, i) => {
                // On Parear, the code is up: the first step is the iPhone's, nothing to tick here.
                const done = false;
                return (
                  <li key={i} className="row" aria-label={`Passo ${i + 1}: ${line}`}>
                    <span className={`phone-qr-step${done ? " done" : ""}`} aria-hidden>{done ? <Icon name="checkmark" size={9} weight="bold" /> : i + 1}</span>
                    <span className="t-body" style={{ color: done ? "var(--text-muted)" : "var(--text)" }}>{line}</span>
                  </li>
                );
              })}
            </ol>
            <span className="grow" style={{ minHeight: 12 }} />
            {/* Under the steps, only on Parear: how long the code lasts, or why it couldn't be made. */}
            {target === "pair" && (failure ? <span className="row t-small" style={{ gap: 6, color: "var(--danger)", alignItems: "flex-start" }}><Icon name="exclamationmark.circle" size={13} style={{ marginTop: 2 }} />{failure}</span>
              : left > 0 ? <span className="t-small"><span style={{ color: left < 30 ? "var(--warning)" : "var(--text)", fontVariantNumeric: "tabular-nums" }}>{`Vence em ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`}</span><span className="muted"> · Vale uma vez. Não mostre para ninguém.</span></span>
              : <span className="t-small muted">Vale por 10 minutos e uma vez só.</span>)}
            {/* The main action on the right, the other beside it. */}
            <div className="row" style={{ gap: 8, marginTop: 12, justifyContent: "flex-end" }}>
              {target === "pair" ? (
                <Button variant={left > 0 ? "secondary" : "primary"} disabled={making} onClick={() => void make()}>
                  <span className="row" style={{ gap: 6 }}><Icon name={left > 0 ? "arrow.clockwise" : "qrcode"} size={13} />{making ? "Gerando…" : left > 0 ? "Gerar outro" : "Gerar código"}</span>
                </Button>
              ) : (
                <>
                  <Button variant="secondary" onClick={() => void native.files.openExternal(PHONE_SITE)}>
                    <span className="row" style={{ gap: 6 }}><Icon name="safari" size={13} />Abrir página</span>
                  </Button>
                  <Button variant="primary" onClick={copy}>
                    <span className="row" style={{ gap: 6 }}><Icon name={copied ? "checkmark" : "doc.on.doc"} size={13} />{copied ? "Copiado" : target === "source" ? "Copiar fonte" : "Copiar link"}</span>
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

// ── Importar Bots ──────────────────────────────────────────────────────────

/**
 * "Importar Bots": one or many .bots files (a whole team exported from somewhere else), chosen or
 * dropped here; or a link to a shared Bot. The brain they think with is shown and chosen here.
 */
export function ImportBotDialog() {
  const close = () => useApp.setState({ showImport: false });
  const [link, setLink] = useState("");
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const [brain, setBrain] = useState<string | null>(() => defaultBrain());
  /** The Bot read from the link, shown before it's brought in (TemplatePreview on the Mac). */
  const [preview, setPreview] = useState<BotTemplate | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    // A shared Bot's link already on the clipboard fills itself in.
    void native.files.clipboardRead().then((s) => { if (s && pageURL(s)) setLink((l) => l || s.trim()); }).catch(() => {});
  }, []);

  const importLink = async () => {
    if (working || !link.trim()) return;
    setWorking(true); setProblem(null);
    try {
      // First what it comes with; the second click brings it.
      if (!preview) setPreview(await fetchTemplate(link));
      else {
        if (!(await importTemplate(preview, brain))) throw new MarketplaceFailure("Não deu para importar agora. Tente de novo.");
        close();
      }
    } catch (e) {
      setProblem(e instanceof MarketplaceFailure ? e.message : "Não deu para importar agora. Tente de novo.");
    }
    setWorking(false);
  };

  const importFiles = async (files: Array<{ name: string; text: string | null }>) => {
    if (!files.length || busy.current) return;
    busy.current = true;
    setWorking(true); setProblem(null); setDone(null);
    const unread = files.filter((f) => f.text == null).map((f) => f.name);
    const r = await importTemplates(files.filter((f) => f.text != null) as Array<{ name: string; text: string }>, brain);
    // Not a .bots (or unreadable) and refused by the server are different problems, said apart.
    const unreadable = [...unread, ...r.unreadable];
    busy.current = false;
    setWorking(false);
    if (r.ok > 0) setDone(r.ok === 1 ? "1 Bot importado." : `${r.ok} Bots importados.`);
    const problems = [
      unreadable.length ? `Não deu para ler: ${unreadable.join(", ")}.` : "",
      r.failed.length ? `Não deu para importar ${r.failed.map((f) => f.name).join(", ")} agora (${r.failed[0].error}). Tente de novo.` : "",
    ].filter(Boolean);
    if (problems.length) setProblem(problems.join(" "));
    if (!problems.length && r.ok === 1 && r.lastChat) close();
  };

  const chooseFiles = async () => {
    const paths = await native.files.pickFiles({ message: "Escolha um ou vários arquivos .bots", extensions: ["bots"], multiple: true }).catch(() => [] as string[]);
    if (!paths.length) return;
    const files = await Promise.all(paths.map(async (p) => ({ name: p.split(/[\\/]/).pop() ?? p, text: await native.files.readText(p).catch(() => null) })));
    await importFiles(files);
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault(); setDropping(false);
    const dropped = [...e.dataTransfer.files].filter((f) => f.name.toLowerCase().endsWith(".bots"));
    await importFiles(await Promise.all(dropped.map(async (f) => ({ name: f.name, text: await f.text().catch(() => null) }))));
  };

  return (
    <Dialog onClose={() => { if (!working) close(); }} busy={working} width={460}>
      <div className="import-bot col" style={{ gap: 8 }}>
        <div className="t-title semibold">Importar Bots</div>
        <div className="t-body muted">Escolha um ou vários arquivos .bots (ou arraste para cá). Cada Bot chega com o nome, a função, o que já sabe e as habilidades dele.</div>
        <button type="button" className={`import-drop${dropping ? " dropping" : ""}`} disabled={working} onClick={() => void chooseFiles()}
          onDragOver={(e) => { e.preventDefault(); if (!dropping) setDropping(true); }} onDragLeave={() => setDropping(false)} onDrop={(e) => void onDrop(e)}>
          <Icon name="square.and.arrow.down.on.square" size={22} color="var(--text-muted)" />
          <span className="t-body">{dropping ? "Solte para importar" : "Escolher arquivos .bots…"}</span>
        </button>
        <div className="row" style={{ gap: 8, marginTop: 4 }}>
          <span className="t-small muted">Cérebro dos Bots importados</span>
          <BrainMenu value={brain} onChange={setBrain} />
        </div>
        {!brain && <div className="t-caption subtle">Automático usa o primeiro cérebro pronto deste {HOST}, e gasta a cota dele.</div>}
        <div className="t-small subtle" style={{ marginTop: 4 }}>Ou cole o link de um Bot compartilhado</div>
        <input className="import-field" value={link} placeholder="Link do Bot (opcional)" spellCheck={false} disabled={working}
          onChange={(e) => { setLink(e.target.value); setPreview(null); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void importLink(); } }} />
        {preview && <TemplatePreview t={preview} />}
        {problem && <div className="t-small" style={{ color: "var(--danger)" }}>{problem}</div>}
        {done && <div className="t-small row" style={{ gap: 6, color: "var(--success)" }}><Icon name="checkmark.circle" size={13} />{done}</div>}
        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          {working && <><Spinner size={13} /><span className="t-small muted">{preview ? "Importando…" : "Lendo o Bot…"}</span></>}
          <span className="grow" />
          <Button variant="secondary" disabled={working} onClick={close}>{done == null ? "Cancelar" : "Fechar"}</Button>
          <Button variant="primary" disabled={working || !link.trim()} onClick={() => void importLink()} style={{ minWidth: 60 }}>{preview ? `Importar ${preview.name}` : "Ver o Bot"}</Button>
        </div>
      </div>
    </Dialog>
  );
}

/** What a Bot from a link comes with, before you bring it (Alex 01/11, Grok Bot's marketplace page): what it does,
 *  what it already knows, its skills, and the routines and apps its job mentions (TemplatePreview on the Mac). */
function TemplatePreview({ t }: { t: BotTemplate }) {
  const blocks = t.description.split("\n\n");
  const listed = (heading: string) => (blocks.find((b) => b.startsWith(heading))?.split("\n").slice(1) ?? []).map((l) => l.replace(/^- /, "")).filter(Boolean);
  const summary = blocks.filter((b) => !b.startsWith("Rotinas para combinar") && !b.startsWith("Aplicativos que ajudam")).slice(0, 2).join("\n\n");
  const parts: [string, string, string[]][] = [
    ["O que já sabe", "brain", t.memories ?? []],
    ["Habilidades", "bolt", t.skills.map((k) => (k.whenToUse ? `${k.name}: ${k.whenToUse}` : k.name))],
    ["Rotinas", "clock", listed("Rotinas para combinar")],
    ["Apps que usa", "square.grid.2x2", listed("Aplicativos que ajudam")],
  ];
  return (
    <div className="col" style={{ gap: 12, padding: 12, maxHeight: 360, overflowY: "auto", borderRadius: 10, background: "var(--surface-2)", border: "1px solid var(--border)" }}>
      <div className="row" style={{ gap: 8 }}>
        <Mascot seed={t.avatarSeed} size={36} blinks />
        <div className="col"><span className="t-title semibold">{t.name}</span>{t.label && <span className="t-caption subtle">{t.label}</span>}</div>
      </div>
      {summary && <div className="t-small muted" style={{ display: "-webkit-box", WebkitLineClamp: 6, WebkitBoxOrient: "vertical", overflow: "hidden", whiteSpace: "pre-wrap" }}>{summary}</div>}
      {parts.filter(([, , items]) => items.length).map(([title, icon, items]) => (
        <div key={title} className="col" style={{ gap: 4 }}>
          <span className="t-small semibold row" style={{ gap: 6 }}><Icon name={icon} size={12} />{title} · {items.length}</span>
          {items.slice(0, 4).map((line, i) => <span key={i} className="t-small muted one-line">{line}</span>)}
          {items.length > 4 && <span className="t-caption subtle">e mais {items.length - 4}</span>}
        </div>
      ))}
    </div>
  );
}

// ── Updater ────────────────────────────────────────────────────────────────

/**
 * The update dialog: opened by the blue button or by "Procurar atualizações", it always says
 * what's happening (looking, downloading, up to date, what went wrong) instead of staying silent.
 */
export function UpdateDialog() {
  const close = () => useApp.setState({ showUpdate: false });
  const { state, currentVersion, check, install } = useUpdater();
  const [party] = useState(() => performance.now());

  const buttons = (cancel: string | null, main: string, action: () => void) => (
    <div className="row update-buttons">
      {cancel && <Button variant="secondary" wide onClick={close}>{cancel}</Button>}
      <Button variant="primary" wide onClick={action}>{main}</Button>
    </div>
  );
  const progressRow = (text: string) => (
    <div className="row" style={{ gap: 12 }}>
      <Spinner size={14} />
      <span className="t-body grow">{text}</span>
      <Button variant="ghost" size="sm" onClick={close}>Fechar</Button>
    </div>
  );

  let body;
  let main: (() => void) | null = null;
  switch (state.phase) {
    case "ready":
      main = () => void install();
      // A milestone (1.0, 2.0…): the big number in the Bots' colours and confetti (Updater.swift, Celebration.swift).
      if (isMilestone(state.version ?? "")) {
        body = (
          <>
            <div className="col" style={{ alignItems: "center", gap: 8, position: "relative" }}>
              <Confetti start={party} count={90} height={360} style={{ top: -60 }} />
              <MilestoneNumber version={state.version!} size={64} />
              <div className="t-title">O Bots {shortVersion(state.version!)} chegou</div>
              <div className="t-body muted" style={{ textAlign: "center" }}>Reinicie para comemorar com a gente. Suas conversas, seus Bots e as tarefas em andamento continuam onde estão.</div>
            </div>
            {buttons("Agora não", "Atualizar", main)}
          </>
        );
        break;
      }
      body = (
        <>
          <div className="t-title">Nova versão pronta</div>
          <div className="t-body muted">Reinicie para terminar de instalar o Bots {state.version}. Suas conversas, seus Bots e as tarefas em andamento continuam onde estão.</div>
          {buttons("Agora não", "Atualizar", main)}
        </>
      );
      break;
    case "downloading": {
      const p = state.progress ?? 0;
      body = (
        <>
          {progressRow(p > 0 ? `Baixando a versão nova… ${Math.floor(p * 100)}%` : "Baixando a versão nova…")}
          <div className="linear-progress"><span style={{ width: `${Math.round(p * 100)}%` }} /></div>
        </>
      );
      break;
    }
    case "upToDate":
      main = close;
      body = (
        <>
          <div className="t-title">Você está na versão mais nova</div>
          <div className="t-body muted">O Bots {currentVersion} é a versão mais recente. Ele procura sozinho de tempos em tempos e avisa quando sair outra.</div>
          {buttons(null, "Ok", close)}
        </>
      );
      break;
    case "failed":
      main = () => void check();
      body = (
        <>
          <div className="t-title">Não deu para procurar</div>
          <div className="t-body muted">{state.error ?? "Não deu para procurar atualizações agora."}</div>
          {buttons("Fechar", "Tentar de novo", main)}
        </>
      );
      break;
    default:
      body = progressRow("Procurando atualizações…");
  }

  // Return is the main button.
  const mainRef = useRef(main);
  mainRef.current = main;
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Enter" && mainRef.current && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); mainRef.current(); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  return (
    <Dialog onClose={close} width={420}>
      <div className="update-dialog col" key={state.phase}>{body}</div>
    </Dialog>
  );
}

/**
 * When a version is ready: a round blue button beside "Conectar aplicativos" (it slides in and
 * opens into "Atualizar" under the pointer); clicking it opens UpdateDialog.
 */
/** Signed out, a new version downloaded: a bar on top of the sign-in with Atualizar (SignedOutUpdate in Updater.swift). */
export function SignedOutUpdate() {
  const { state } = useUpdater();
  if (state.phase !== "ready") return null;
  return (
    <div className="signed-out-update row" role="status">
      <Icon name="icloud.and.arrow.down" size={14} weight="semibold" color="var(--accent)" />
      <span className="t-body">O Bots {state.version ?? ""} está pronto. Atualize antes de entrar.</span>
      <Button size="sm" variant="primary" onClick={() => useApp.setState({ showUpdate: true })}>Atualizar</Button>
    </div>
  );
}

export function UpdateButton() {
  const { state } = useUpdater();
  if (state.phase !== "ready") return null;
  return (
    <button type="button" className="update-button" title="Nova versão pronta" aria-label="Atualizar o Bots"
      onClick={() => useApp.setState({ showUpdate: true })}>
      <Icon name="icloud.and.arrow.down" size={14} weight="semibold" />
      <span className="update-button-label">Atualizar</span>
    </button>
  );
}

