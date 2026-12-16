// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Signing in from the chat (ConnectorCardView.swift LoginCard and LoginSheet, BotKitUI QrLogin.swift): the site's
// form (e-mail and password, or a code in boxes), "Salvar para a próxima" in Meus dados, the 1Password button,
// "Entrar no site ou conectar o app" when the site has an app in Conectar apps, and a QR sign-in (WhatsApp Web)
// with the number and pairing code way. What you type goes over the private channel straight to the page.
import { useEffect, useRef, useState } from "react";
import { useApp, answerLogin, errorText, perform } from "../../lib/store.ts";
import type { MessageRow } from "../../lib/models.ts";
import { HOST, native } from "../../lib/native.ts";
import { CardButton, Dialog, Spinner, Toggle } from "../../ui/kit.tsx";
import { AppLogo } from "../../ui/AppLogo.tsx";
import { CATALOG, CATALOG_DOMAINS } from "../connectors/catalog.ts";
import { Glyph } from "./Glyph.tsx";

/** A result across a card's foot ("Enviado", "Na tela"…), on a tint of its colour. */
function Outcome({ icon, text, color }: { icon: string; text: string; color: string }) {
  return (
    <div className="card-outcome t-small semibold" style={{ color, minHeight: 44, background: `color-mix(in srgb, ${color} 16%, transparent)` }}>
      <Glyph name={icon} size={13} weight="semibold" />{text}
    </div>
  );
}

const asksCode = (m: MessageRow) => Array.isArray(m.payload?.fields) && (m.payload.fields as unknown[]).some((f) => typeof f === "object" && f !== null && (f as { key?: unknown }).key === "code");
const str = (v: unknown) => (typeof v === "string" ? v : null);
/** The account (never the password) last sent to a site from this device. */
const lastAccountKey = (host: string) => "loginAccount." + host.toLowerCase();
function lastAccount(host: string): string { try { return localStorage.getItem(lastAccountKey(host)) ?? ""; } catch { return ""; } }
function rememberAccount(host: string, account: string) { try { localStorage.setItem(lastAccountKey(host), account); } catch { /* private window: it just isn't kept */ } }

/**
 * "Entrar no Discord": a site wants a sign-in. Continuar opens a short form; what you type goes straight into
 * the page on the Bot's screen over your private channel, and the Bot never sees it.
 */
export function LoginCard({ m }: { m: MessageRow }) {
  const p = m.payload ?? {};
  if (p.qr_login != null) return <QrLoginCard m={m} />;
  const app = p.connector && typeof p.connector === "object" && !Array.isArray(p.connector) ? (p.connector as Record<string, unknown>) : null;
  const state = String(p.login ?? "waiting");
  if (app && typeof app.id === "string" && ["connected", "waiting", "connecting"].includes(state)) return <AppOrSite m={m} id={app.id} name={str(app.name) ?? app.id} />;
  return <FormCard m={m} />;
}

function FormCard({ m }: { m: MessageRow }) {
  const [filling, setFilling] = useState(false);
  const state = String(m.payload?.login ?? "waiting");
  const site = String(m.payload?.site ?? "o site");
  const code = asksCode(m);
  const onePassword = m.payload?.onepassword === true;
  const why = str(m.payload?.why);
  const detail = state === "waiting" ? (code ? `Digite o código que o ${site} te mandou (SMS, e-mail ou app autenticador).`
      : onePassword ? `Use o login do ${site} que está no seu 1Password, ou digite o e-mail e a senha.`
      : `Digite seu e-mail (ou telefone) e senha do ${site} para eu abrir sua conta.`)
    : state === "sent" ? "Preenchido na página. Os valores nunca foram mostrados ao seu Bot."
    : state === "escalated" ? "Você vai digitar direto na tela do computador do Bot."
    : state === "failed" ? (why ? `A página não aceitou: ${why}. ` : "A página não tinha onde preencher. ") + "Entre direto na tela, no cartão abaixo."
    : "Nada foi preenchido.";
  return (
    <div className="login-card">
      <div className="col" style={{ gap: 4 }}>
        <span className="t-callout">{m.body}</span>
        <span className={`t-small ${state === "waiting" ? "" : "muted"}`}>{detail}</span>
      </div>
      {state === "waiting" ? (onePassword ? <>
        {/* botd takes the login from 1Password on the PC: nothing is typed here. */}
        <div className="row" style={{ gap: 4 }}>
          <CardButton onClick={() => setFilling(true)}>Digitar</CardButton>
          <CardButton variant="primary" onClick={() => void perform(() => answerLogin(m, { onepassword: "1" }))}><span className="row" style={{ gap: 6 }}><Glyph name="key.viewfinder" size={13} />Usar o 1Password</span></CardButton>
        </div>
        <span className="t-caption subtle" style={{ fontWeight: 400 }}>O 1Password preenche a página no navegador do Bot. A senha não passa por aqui.</span>
      </> : <CardButton variant="primary" onClick={() => setFilling(true)}>Continuar</CardButton>)
        : state === "sent" ? <Outcome icon="checkmark.circle.fill" text="Enviado" color="var(--success)" />
        : state === "escalated" ? <Outcome icon="desktopcomputer" text="Na tela" color="var(--text-muted)" />
        : state === "dismissed" ? <Outcome icon="xmark.circle.fill" text="Dispensado" color="var(--text-muted)" />
        : state === "failed" ? <Outcome icon="exclamationmark.triangle" text="Não deu para preencher" color="var(--warning)" />
        : <Outcome icon="clock" text="Expirou" color="var(--text-muted)" />}
      {filling && <LoginSheet m={m} site={site} onClose={() => setFilling(false)} />}
    </div>
  );
}

/**
 * Entrar no site ou conectar o app (Iago, tela 2): the site has an app in Conectar apps, so it comes on top,
 * marked as the quicker way; the site's own sign-in stays below. Connected, the card is one line.
 */
function AppOrSite({ m, id, name }: { m: MessageRow; id: string; name: string }) {
  const [filling, setFilling] = useState(false);
  const state = String(m.payload?.login ?? "waiting");
  const site = String(m.payload?.site ?? "o site");
  const item = CATALOG.find((c) => c.id === id);
  const connect = () => {
    if (state === "waiting") void answerLogin(m, { connect: "1" }).catch(() => {});
    useApp.setState({ connectorToAdd: id, showConnectors: true });
  };
  if (state === "connected") {
    const parts = str(m.payload?.parts);
    return (
      <div className="row app-connected">
        <Glyph name="checkmark.circle.fill" size={15} color="var(--success)" />
        <span className="t-small semibold">{name} conectado</span>
        {parts && <span className="t-small muted one-line">· {parts}</span>}
        <span className="grow" />
        <button type="button" className="t-small accent-ink" onClick={() => useApp.setState({ showConnectors: true })}>Conectar apps</button>
      </div>
    );
  }
  return (
    <div className="app-or-site col">
      <div className="row login-choice quick">
        <AppLogo domain={CATALOG_DOMAINS[id]} size={40} fallback={item?.symbol ?? "puzzlepiece.extension"} />
        <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
          <span className="row" style={{ gap: 6 }}><span className="t-small semibold">Conectar o {name}</span><span className="quick-tag">Mais rápido</span></span>
          <span className="t-caption muted" style={{ fontWeight: 400 }}>{state === "connecting" ? "Termine a conexão na janela que abriu; o Bot segue sozinho." : "Um toque, e não cai quando o site muda. Vale para todos os Bots."}</span>
        </div>
        <span style={{ flexShrink: 0, display: "flex" }}><CardButton variant="primary" onClick={connect}>{state === "connecting" ? "Abrir" : "Conectar"}</CardButton></span>
      </div>
      {state === "waiting" && (
        <div className="row login-choice">
          <span className="site-globe"><Glyph name="globe" size={16} color="var(--text-muted)" /></span>
          <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
            <span className="t-small semibold">Entrar no site</span>
            <span className="t-caption muted" style={{ fontWeight: 400 }}>Você digita o login no navegador do Bot. Pode pedir de novo depois.</span>
          </div>
          <span style={{ flexShrink: 0, display: "flex" }}><CardButton onClick={() => setFilling(true)}>Entrar</CardButton></span>
        </div>
      )}
      {filling && <LoginSheet m={m} site={site} onClose={() => setFilling(false)} />}
    </div>
  );
}

/** The code in boxes, six to start and up to eight as you type; letters and numbers both. */
function CodeBoxes({ code, setCode, onEnter, checking }: { code: string; setCode: (c: string) => void; onEnter: () => void; checking: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(true);
  const chars = [...code.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "")].slice(0, 8);
  const count = Math.max(6, chars.length + (chars.length < 8 && chars.length >= 6 ? 1 : 0));
  return (
    <div className="col" style={{ gap: 8, alignItems: "center" }}>
      <div className="code-boxes" onClick={() => ref.current?.focus()}>
        {Array.from({ length: count }, (_, i) => (
          <span key={i} className={`login-code-slot${focused && i === chars.length ? " current" : ""}${checking ? " checking" : ""}`}>{chars[i] ?? ""}</span>
        ))}
        {/* The field that takes the typing (and a code pasted), drawn invisible over the boxes. */}
        <input ref={ref} autoFocus className="login-code-input" value={code} aria-label="Código" autoComplete="one-time-code" spellCheck={false}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onChange={(e) => setCode(e.target.value.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 12))}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onEnter(); } }} />
      </div>
      <button type="button" className="t-small link-btn" style={{ alignSelf: "center" }}
        onClick={() => void navigator.clipboard.readText().then((t) => { if (t) setCode(t.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 12)); ref.current?.focus(); }).catch(() => {})}>Colar</button>
    </div>
  );
}

/** The form: account and password (or the code), Salvar para a próxima, a line on where they go, Dispensar and Continuar. */
function LoginSheet({ m, site, onClose }: { m: MessageRow; site: string; onClose: () => void }) {
  const host = String(m.payload?.host ?? site);
  const isCode = asksCode(m);
  // Comes filled: the account the Bot knows, else the one you used last on this site (this device).
  const prefill = m.payload?.prefill && typeof m.payload.prefill === "object" && !Array.isArray(m.payload.prefill) ? str((m.payload.prefill as Record<string, unknown>).id) : null;
  const [account, setAccount] = useState(() => (isCode ? "" : prefill ?? lastAccount(host)));
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  /** "Salvar para a próxima" (Meus dados): on unless you turn it off. */
  const [save, setSave] = useState(true);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const ready = isCode ? !!code.trim() : !!account.trim() && !!password;
  const reply = async (values: Record<string, string> | null) => {
    setWorking(true); setFailure(null);
    try { await answerLogin(m, values); setPassword(""); setCode(""); onClose(); } catch (e) { setFailure(errorText(e)); }
    setWorking(false);
  };
  const send = () => {
    if (!ready || working) return;
    if (!isCode) rememberAccount(host, account.trim());
    void reply(isCode ? { code: code.trim() } : { id: account.trim(), password, ...(save ? { save: "1" } : {}) });
  };
  return (
    <Dialog onClose={onClose} width={440}>
      <form className="col login-sheet" style={{ minHeight: isCode ? 340 : undefined }} onSubmit={(e) => { e.preventDefault(); send(); }}>
        <div className="row" style={{ gap: 8, paddingRight: 36 }}>
          <span className="t-title grow">{isCode ? `Código do ${site}` : `Entrar no ${site}`}</span>
          {/* Do it on the Bot's screen yourself instead (the card becomes "Na tela"). */}
          <button type="button" className="round-btn" title="Digitar direto na tela do computador" aria-label="Digitar direto na tela do computador" onClick={() => void reply({ on_screen: "1" })}>
            <Glyph name="desktopcomputer" size={14} weight="semibold" />
          </button>
        </div>
        <div className="t-body muted">{isCode ? `Digite o código que o ${site} te mandou (SMS, e-mail ou app autenticador).` : `Digite seu e-mail (ou telefone) e senha do ${site} para eu abrir sua conta.`}</div>
        {isCode ? (
          <div className="col" style={{ gap: 12, flex: 1, justifyContent: "center" }}>
            <CodeBoxes code={code} setCode={setCode} onEnter={send} checking={working} />
            <span className="t-caption subtle" style={{ textAlign: "center", fontWeight: 400 }}>Preenche só a página aberta no navegador em {host}. O código nunca é mostrado ao Bot.</span>
            {failure && <span className="t-small danger" style={{ textAlign: "center" }}>{failure}</span>}
          </div>
        ) : <>
          <label className="col login-field"><span className="t-small medium muted">E-mail ou telefone *</span>
            <input autoFocus={!account} className="login-input" autoComplete="username" spellCheck={false} value={account} onChange={(e) => setAccount(e.target.value)} />
          </label>
          <label className="col login-field"><span className="t-small medium muted">Senha *</span>
            <input autoFocus={!!account} className="login-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {/* Once the page is filled, botd keeps this login and types it in by itself the next time a Bot needs the site. */}
          <div className="row" style={{ gap: 8 }}>
            <div className="col grow" style={{ gap: 2 }}>
              <span className="t-small medium">Salvar para a próxima</span>
              <span className="t-caption subtle" style={{ fontWeight: 400 }}>Fica em Meus dados, só neste {HOST}.</span>
            </div>
            <Toggle checked={save} onChange={setSave} label="Salvar para a próxima" />
          </div>
          <div className="row t-caption subtle" style={{ gap: 6, alignItems: "flex-start", fontWeight: 400 }}>
            <Glyph name="checkmark.shield" size={12} style={{ marginTop: 1 }} />Preenche só a página aberta no navegador em {host}. A senha nunca é mostrada ao Bot.
          </div>
          {failure && <div className="t-small danger">{failure}</div>}
        </>}
        <div className="row" style={{ gap: 12, marginTop: 8 }}>
          <CardButton variant="text" onClick={() => void reply(null)}>Dispensar</CardButton>
          <button type="submit" className="card-btn card-btn-primary" disabled={!ready || working}>{working ? "Enviando…" : "Continuar"}</button>
        </div>
      </form>
    </Dialog>
  );
}

// ── QR sign-in ─────────────────────────────────────────────────────────────

const pictureOf = (v: unknown) => (typeof v === "string" && v.startsWith("data:image/") ? v : null);

/**
 * "Entrar no WhatsApp" by QR (botd's qr-login.ts): the QR cropped from the Bot's page and refreshed as the site
 * rotates it, or "Entrar com número de telefone": the number goes over the private channel straight to the page,
 * and the pairing code comes back here with Copiar. The card closes by itself once the site's app is on screen.
 */
function QrLoginCard({ m }: { m: MessageRow }) {
  const p = m.payload ?? {};
  const site = String(p.site ?? "o site");
  const state = String(p.login ?? "waiting");
  const stage = String(p.stage ?? "starting");
  const qr = pictureOf(p.qr), code = str(p.code), why = str(p.why), numberError = str(p.number_error ?? p.numberError);
  const scan = str(p.scan), steps = str(p.steps);
  const phone = p.steps != null;
  // The Bot's screen is an option (WhatsApp Web in its browser); not when botd links WhatsApp itself.
  const screen = p.qr_login !== "whatsapp-direct";
  const [askingNumber, setAskingNumber] = useState(false);
  const [country, setCountry] = useState("+55");
  const [number, setNumber] = useState("");
  const [waitingBotd, setWaitingBotd] = useState(false);
  const [copied, setCopied] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    // botd took the number (or refused it): its stage leads again.
    if (stage !== "qr" && stage !== "starting") setWaitingBotd(false);
    if (stage === "code" || stage === "phone") setAskingNumber(false);
    if (stage === "number") setAskingNumber(true);
  }, [stage]);
  const send = (values: Record<string, string> | null, then?: () => void) => {
    setFailure(null);
    answerLogin(m, values).then(() => then?.()).catch((e: unknown) => { setWaitingBotd(false); setFailure(errorText(e)); });
  };
  const digits = (country + number).replace(/\D/g, "");
  const sendNumber = () => { if (digits.length < 8) return; setWaitingBotd(true); send({ phone: "+" + digits }, () => setNumber("")); };
  const showQR = () => { setAskingNumber(false); if (stage === "code" || stage === "number") send({ qr: "1" }); };
  const showing = stage === "failed" ? "failed" : stage === "phone" || waitingBotd ? "working" : stage === "number" || askingNumber ? "number"
    : stage === "code" && code ? "code" : stage === "qr" && qr ? "qr" : "starting";
  const detail = state === "waiting" ? (showing === "number" ? `Digite o seu número do ${site}, com o código do país. Ele vai direto para a página no navegador do Bot.`
      : showing === "code" ? `Digite este código no ${site} do seu celular.` : showing === "failed" ? "Não deu para mostrar o login aqui."
      : showing === "working" ? `Pedindo o código ao ${site}…` : `Escaneie o código com o ${site} do seu celular.`)
    : state === "done" ? `O ${site} está conectado no navegador do Bot.` : state === "escalated" ? "Você vai entrar direto na tela do computador do Bot."
    : state === "dismissed" ? "Nada foi conectado." : "O código expirou e nada foi conectado.";
  const onScreen = screen && <CardButton variant="text" onClick={() => send({ on_screen: "1" })}>Prefiro assumir a tela</CardButton>;
  const progress = (text: string) => <div className="row qr-progress"><Spinner size={12} /><span className="t-small muted">{text}</span></div>;
  const copy = () => { void native.files.clipboardWrite((code ?? "").replace(/[^\p{L}\p{N}]/gu, "")); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  // One card, like Grok Bot's "Link your phone" (QrLogin.swift linkView): the QR on top and, under it, the code's place,
  // which is the number's field until there's a code (Alex, 28/10: "o código embaixo").
  const linked = phone && ["qr", "number", "working", "code"].includes(showing);
  const linkView = (
    <div className="col qr-link">
      {qr && <img className="qr-picture" src={qr} alt={`QR code do ${site}`} />}
      {qr && <span className="t-small muted qr-center">{scan ?? (showing === "code" ? `Escaneie com a câmera do ${site} do seu celular` : `Escaneie com a câmera do ${site} do seu celular, ou receba um código pelo seu número`)}</span>}
      {!qr && showing !== "code" && progress(`Abrindo o login do ${site}…`)}
      {showing === "code" ? (
        <button type="button" className="qr-code-pill" onClick={copy} aria-label={`Código: ${[...(code ?? "")].join(" ")}. Clique para copiar`}>
          <span className="mono">{code}</span>
          <span className="row t-caption" style={{ gap: 4, color: copied ? "var(--success)" : "var(--text-subtle)" }}><Glyph name={copied ? "checkmark" : "doc.on.doc"} size={12} />{copied ? "Copiado" : "Clique para copiar"}</span>
        </button>
      ) : showing === "working" ? progress(`Pedindo o código ao ${site}…`) : (
        <form className="qr-number-pill" onSubmit={(e) => { e.preventDefault(); sendNumber(); }}>
          <input value={country} aria-label="Código do país" style={{ width: 44, textAlign: "center" }} onChange={(e) => setCountry(e.target.value)} />
          <span className="qr-pill-divider" />
          <input className="grow" placeholder="Seu número" inputMode="tel" autoComplete="tel" value={number} aria-label="Número de telefone" onChange={(e) => setNumber(e.target.value)} />
          <button type="submit" className={`qr-pill-send${digits.length < 8 ? "" : " on"}`} disabled={digits.length < 8}>Receber código</button>
        </form>
      )}
      {numberError && stage === "number" && <span className="t-small danger qr-center">{numberError}</span>}
      <span className="t-caption subtle qr-center" style={{ fontWeight: 400 }}>{showing === "code" ? (steps ?? `Digite este código no ${site} do seu celular.`) : "O QR muda a cada 20 segundos; este cartão acompanha."}</span>
      {showing === "code" && <CardButton variant="text" onClick={() => { send({ qr: "1" }); setAskingNumber(false); setNumber(""); }}>Usar outro número</CardButton>}
      {onScreen}
    </div>
  );
  return (
    <div className="login-card">
      <div className="row" style={{ alignItems: "flex-start", gap: 8 }}>
        <div className="col grow" style={{ gap: 4 }}>
          <span className="t-callout">{m.body}</span>
          {!(state === "waiting" && (linked || showing === "qr" || showing === "code")) && <span className={`t-small ${state === "waiting" ? "" : "muted"}`}>{detail}</span>}
        </div>
        {state === "waiting" && <button type="button" className="round-btn" style={{ width: 28, height: 28 }} title="Dispensar" aria-label="Dispensar" onClick={() => send(null)}><Glyph name="xmark" size={12} weight="semibold" color="var(--text-muted)" /></button>}
      </div>
      {state !== "waiting" ? (
        state === "done" ? <Outcome icon="checkmark.circle.fill" text="Pronto, entrou" color="var(--success)" />
          : state === "escalated" ? <Outcome icon="desktopcomputer" text="Na tela" color="var(--text-muted)" />
          : state === "dismissed" ? <Outcome icon="xmark.circle.fill" text="Dispensado" color="var(--text-muted)" />
          : <Outcome icon="clock" text="Expirou" color="var(--text-muted)" />
      ) : linked ? linkView
        : showing === "starting" ? progress(`Abrindo o login do ${site}…`)
        : showing === "working" ? progress(`Pedindo o código ao ${site}…`)
        : showing === "qr" ? (
          <div className="col" style={{ gap: 12 }}>
            {/* The QR on white, pixels kept sharp (a smoothed QR scans worse). */}
            <img className="qr-picture" src={qr!} alt={`QR code do ${site}`} />
            {scan && <span className="t-small muted">{scan}</span>}
            <span className="t-caption subtle" style={{ fontWeight: 400 }}>O código muda a cada 20 segundos; este cartão acompanha.</span>
            <div className="col" style={{ gap: 4 }}>
              {phone && <CardButton onClick={() => setAskingNumber(true)}>Entrar com número de telefone</CardButton>}
              {onScreen}
            </div>
          </div>
        ) : showing === "number" ? (
          <form className="col" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); sendNumber(); }}>
            <div className="row" style={{ gap: 4 }}>
              <input className="login-input" style={{ width: 64, textAlign: "center", height: 44 }} value={country} aria-label="Código do país" onChange={(e) => setCountry(e.target.value)} />
              <input autoFocus className="login-input grow" style={{ height: 44 }} placeholder="11 98765-4321" inputMode="tel" autoComplete="tel" value={number} aria-label="Número de telefone" onChange={(e) => setNumber(e.target.value)} />
            </div>
            {numberError && stage === "number" && <span className="t-small danger">{numberError}</span>}
            <span className="row t-caption subtle" style={{ gap: 4, fontWeight: 400, alignItems: "flex-start" }}><Glyph name="checkmark.shield" size={11} style={{ marginTop: 1 }} />O número vai direto para a página do {site}. O Bot não vê, e nada fica guardado.</span>
            <div className="col" style={{ gap: 4 }}>
              <button type="submit" className="card-btn card-btn-primary" disabled={digits.length < 8}>Receber código</button>
              <div className="row" style={{ gap: 4 }}><CardButton variant="text" onClick={showQR}>Voltar ao QR</CardButton>{onScreen}</div>
            </div>
          </form>
        ) : showing === "code" ? (
          <div className="col" style={{ gap: 12 }}>
            <div className="row qr-code-box">
              <span className="mono selectable grow" style={{ fontSize: 28, fontWeight: 600 }} aria-label={`Código: ${[...(code ?? "")].join(" ")}`}>{code}</span>
              <span style={{ display: "flex", flexShrink: 0 }}>
                <CardButton onClick={() => { void native.files.clipboardWrite((code ?? "").replace(/[^\p{L}\p{N}]/gu, "")); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
                  <span className="row" style={{ gap: 4 }}><Glyph name={copied ? "checkmark" : "doc.on.doc"} size={13} />{copied ? "Copiado" : "Copiar"}</span>
                </CardButton>
              </span>
            </div>
            {steps && <span className="t-small muted">{steps}</span>}
            <span className="t-caption subtle" style={{ fontWeight: 400 }}>Este cartão fecha sozinho quando o {site} conectar.</span>
            <div className="row" style={{ gap: 4 }}><CardButton variant="text" onClick={() => { setAskingNumber(true); setNumber(""); }}>Usar outro número</CardButton>{onScreen}</div>
          </div>
        ) : (
          <div className="col" style={{ gap: 12 }}>
            <span className="row t-small" style={{ gap: 6, color: "var(--warning)", alignItems: "flex-start" }}><Glyph name="exclamationmark.triangle" size={13} style={{ marginTop: 2 }} />{why ?? `Algo na página do ${site} não estava onde eu esperava.`}</span>
            <span className="t-small muted">{screen ? "Você pode entrar direto na tela do computador do Bot, ou eu tento de novo." : "Eu posso tentar de novo."}</span>
            <div className="col" style={{ gap: 4 }}>
              {screen && <CardButton variant="primary" onClick={() => send({ on_screen: "1" })}>Prefiro assumir a tela</CardButton>}
              <CardButton variant={screen ? "outline" : "primary"} onClick={() => { setAskingNumber(false); send({ retry: "1" }); }}>Tentar de novo</CardButton>
            </div>
          </div>
        )}
      {failure && <span className="t-small danger">{failure}</span>}
    </div>
  );
}
