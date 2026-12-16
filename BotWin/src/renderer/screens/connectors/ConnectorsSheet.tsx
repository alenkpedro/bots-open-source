// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// S09 "Conectar apps" (Connectors.swift), like the original: a window inside the window with search,
// category pills, the apps of each category in two columns (icon, name, one line, Adicionar), what
// you've connected on top, and your own MCP server at the end.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  useApp, useDerived, addConnector, checkApp, setConnectorEnabled, setConnectorApproval, updateConnectorConfig, removeConnector,
  CONNECTOR_APPROVALS, removeConnectors, appKeys, errorText, directConversation, openBot, send,
} from "../../lib/store.ts";
import { primaryBot } from "../../lib/derive.ts";
import { useBulk, BulkRow, BulkList, BulkHeader, BulkActionBar, UndoStackToast } from "../../ui/Bulk.tsx";
import { ModalSheet, ModalButtons, ModalLabel, ConfirmSheet } from "../../ui/SettingsKit.tsx";
import { appKeyUsedLine } from "../../lib/settingsExtra.ts";
import { relative } from "../../lib/text.ts";
import { native, HOST } from "../../lib/native.ts";
import type { ConnectorConfig, ConnectorRow } from "../../lib/models.ts";
import { OverlaySheet, Button, Toggle, ChoiceMenu, Confirm, TextField, Segmented, Spinner, useEscape } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { AppLogo } from "../../ui/AppLogo.tsx";
import { connectorUses } from "./connectorUse.ts";
import { CATEGORIES, catalogAll, catalogDomain, refreshCatalog, catalogEntry, isLoginConfig, loginScopes, accountOf, allowsAccounts, type CatalogConnector } from "./catalog.ts";
import {
  googleSignIn, googleSharedClientID, mcpOAuthSignIn, parseGoogleCredentials, cancelSignIn, GOOGLE_SERVICES, type GoogleService,
} from "./oauth.ts";
import "./connectors.css";

/** The tab with your connected apps, beside the categories. */
const CONNECTED_TAB = "Conectados";
const hostText = (s: string) => s.replace(/este Mac\b/g, `este ${HOST}`);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isLogin = (c: { config: ConnectorConfig }) => isLoginConfig(c.config);
const needsSecret = (c: ConnectorRow) => c.config?.secret != null;
const enabled = (c: ConnectorRow) => c.status === "connected";
const actionFor = (_item: CatalogConnector) => "Conectar";
const draftOf = (item: CatalogConnector) => ({
  name: item.name, provider: item.id, catalogId: item.id, config: structuredClone(item.config), approval: item.approval, kind: item.kind, skills: item.skills,
});

/** A sheet on top of the overlay (SwiftUI .sheet). */
function Modal({ width, onClose, onEnter, children }: { width: number; onClose: () => void; onEnter?: () => void; children: ReactNode }) {
  useEscape(onClose);
  return createPortal(
    <div className="dialog-dim">
      <div className="dialog-card cx-modal" style={{ width }}
        onKeyDown={(e) => { if (e.key === "Enter" && onEnter && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); onEnter(); } }}>{children}</div>
    </div>, document.body);
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="cx-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="t-body">{children}</span>
    </label>
  );
}

export function ConnectorsSheet() {
  const connectorsMap = useDerived((s) => s.connectors);
  const connectorToAdd = useApp((s) => s.connectorToAdd);
  const connectors = useMemo(() => Object.values(connectorsMap).sort((a, b) => a.created_at.localeCompare(b.created_at)), [connectorsMap]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("Todos");
  const [adding, setAdding] = useState<CatalogConnector | null>(null);
  const [custom, setCustom] = useState(false);
  const [google, setGoogle] = useState(false);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  /** "+ Conta": the app whose other account is being named; on Google, another Gmail signs in on its own. */
  const [accountFor, setAccountFor] = useState<CatalogConnector | null>(null);
  const [accountName, setAccountName] = useState("");
  const [googleAnother, setGoogleAnother] = useState(false);
  /** The site's catalog (apps that arrive without a new version), checked when the window opens. */
  const [, setCatalogVersion] = useState(0);
  useEffect(() => { void refreshCatalog().then((changed) => { if (changed) setCatalogVersion((v) => v + 1); }); }, []);

  // Re-reads the secrets file after a change.
  const changed = useCallback(() => { void native.files.readSecrets().then((s) => setSecrets(s ?? {})).catch(() => {}); }, []);
  useEffect(() => { changed(); }, [changed, connectorsMap]);

  const open = (c: CatalogConnector) => { if (c.kind === "oauth") setGoogle(true); else setAdding(c); };

  // Opened from a card in a chat: go straight to that app.
  useEffect(() => {
    if (!connectorToAdd) return;
    const c = catalogEntry(connectorToAdd);
    useApp.setState({ connectorToAdd: null });
    if (c) open(c);
  }, [connectorToAdd]);

  useEffect(() => { if (connectors.length === 0 && category === CONNECTED_TAB) setCategory("Todos"); }, [connectors.length, category]);

  const catalog = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalogAll().filter((c) => (category === "Todos" || c.category === category) && (!q || c.name.toLowerCase().includes(q) || c.blurb.toLowerCase().includes(q)));
  }, [query, category, catalogAll()]);

  /** Todos, then Conectados (when you have any), then the categories. */
  const tabs = connectors.length === 0 ? CATEGORIES : [CATEGORIES[0], CONNECTED_TAB, ...CATEGORIES.slice(1)];
  const close = () => useApp.setState({ showConnectors: false });

  return (
    <OverlaySheet width={780} height={820} onClose={close}>
      <div className="cx-sheet">
        <div className="col cx-title" style={{ gap: 2 }}>
          <div className="t-title">Conectar apps</div>
          <div className="t-small muted">{`Os apps que os Bots podem usar por você. O acesso fica só neste ${HOST}.`}</div>
        </div>
        <div className="cx-search">
          <Icon name="magnifyingglass" size={14} color="var(--text-muted)" />
          <input className="t-small" value={query} placeholder="Buscar apps" spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="cx-tabs">
          {tabs.map((c) => (
            <button key={c} type="button" className={`cx-tab t-small${category === c ? " on" : ""}`} onClick={() => setCategory(c)}>
              {c}
              {c === CONNECTED_TAB && <span className="cx-tab-count">{connectors.length}</span>}
            </button>
          ))}
        </div>
        <div className="cx-scroll">
          {category === CONNECTED_TAB ? (
            <ConnectedList connectors={connectors} secrets={secrets} reconnect={() => setGoogle(true)} changed={changed} />
          ) : (
            <>
              {category === "Todos" && !query.trim() && connectors.length > 0 && (
                <Section title={`Seus apps (${connectors.length})`}>
                  <ConnectedList connectors={connectors} secrets={secrets} reconnect={() => setGoogle(true)} changed={changed} />
                </Section>
              )}
              {/* WhatsApp: here with the other apps, no longer in Ajustes (Alex, 20/10). */}
              {category === "Todos" && (!query.trim() || "mensagens whatsapp".includes(query.trim().toLowerCase())) && (
                <Section title="Mensagens"><div className="cx-connected"><MessagingSettings /></div></Section>
              )}
              {CATEGORIES.slice(1).filter((cat) => catalog.some((c) => c.category === cat)).map((cat) => (
                <Section key={cat} title={cat}>
                  <div className="cx-grid">
                    {catalog.filter((c) => c.category === cat).map((c) => (
                      <AppTile key={c.id} domain={catalogDomain(c.id)} symbol={c.symbol} name={c.name} blurb={hostText(c.blurb)}
                        added={connectors.some((x) => x.catalog_id === c.id)} action={actionFor(c)} onAdd={() => open(c)}
                        another={allowsAccounts(c) ? () => { if (c.id === "google") { setGoogleAnother(true); setGoogle(true); } else { setAccountName(""); setAccountFor(c); } } : undefined} />
                    ))}
                  </div>
                </Section>
              ))}
              {/* Other apps on this PC reading the Bots with a key of their own (Pessoa2, 23/10). */}
              {category === "Todos" && (!query.trim() || "apps conectados chave api plugin".includes(query.trim().toLowerCase())) && (
                <Section title="Apps conectados"><div className="cx-connected"><AppKeysSettings /></div></Section>
              )}
              {catalog.length === 0 && <div className="t-small muted">Nenhum app com esse nome.</div>}
              <Section title="Outro app">
                <div className="cx-grid">
                  <AppTile domain={null} symbol="plus" name="Servidor MCP próprio" blurb="Qualquer app com um servidor MCP: o endereço ou o comando."
                    added={false} action="Conectar" onAdd={() => setCustom(true)} />
                </div>
              </Section>
            </>
          )}
          <div className="t-caption subtle cx-footer">Os tokens ficam num arquivo deste {HOST} que só a sua conta lê. Os apps funcionam com o motor Claude Code.</div>
        </div>
      </div>
      {adding && <AddConnectorSheet item={adding} onClose={() => setAdding(null)} added={changed} />}
      {custom && <CustomConnectorSheet onClose={() => setCustom(false)} added={changed} />}
      {google && <GoogleConnectSheet connectors={connectors} secrets={secrets} another={googleAnother} onClose={() => { setGoogle(false); setGoogleAnother(false); }} added={changed} />}
      {accountFor && (
        <ModalSheet symbol="person.badge.plus" tint="var(--accent)" title="Outra conta" subtitle="Ela entra separada, com o próprio token, e os Bots veem as duas pelo nome."
          onClose={() => setAccountFor(null)}
          footer={<ModalButtons action="Continuar" onCancel={() => setAccountFor(null)} onAction={() => { setAdding(accountOf(accountFor, accountName || "2")); setAccountFor(null); }} />}>
          <ModalLabel>Nome da conta</ModalLabel>
          <TextField value={accountName} onChange={setAccountName} placeholder="Nome da conta, como Trabalho" autoFocus maxLength={40}
            onEnter={() => { setAdding(accountOf(accountFor, accountName || "2")); setAccountFor(null); }} />
        </ModalSheet>
      )}
    </OverlaySheet>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="cx-section">
      <div className="t-body semibold">{title}</div>
      {children}
    </div>
  );
}

/** One tile of the catalog grid: same height for every app, so the columns line up. */
function AppTile({ domain, symbol, name, blurb, added, action, onAdd, another }: {
  domain: string | null | undefined; symbol: string; name: string; blurb: string; added: boolean; action: string; onAdd: () => void;
  /** Already added: another account of it ("+ Conta"). */
  another?: () => void;
}) {
  return (
    <div className="cx-tile">
      <AppLogo domain={domain} size={36} fallback={symbol} />
      <div className="grow col" style={{ gap: 2 }} title={blurb}>
        <div className="t-small semibold one-line">{name}</div>
        <div className="t-caption muted two-lines cx-blurb">{blurb}</div>
      </div>
      {added ? (
        <>
          {another && <Button size="sm" variant="ghost" title="Conectar outra conta deste app" onClick={another}>+ Conta</Button>}
          <span aria-label="Conectado" title="Conectado" style={{ display: "inline-flex" }}><Icon name="checkmark.circle.fill" size={17} weight="semibold" color="var(--success)" /></span>
        </>
      ) : <Button size="sm" variant="secondary" onClick={onAdd}>{action}</Button>}
    </div>
  );
}

/** One connected app: on/off, ask before each use, the token (paste or change), remove. */
function ConnectedRow({ connector, secret, uses, reconnect, changed }: { connector: ConnectorRow; secret: string | undefined; uses: number[]; reconnect: () => void; changed: () => void }) {
  const [token, setToken] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [open, setOpen] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const item = catalogEntry(connector.catalog_id);
  const hasToken = !!secret?.trim();
  const name = connector.display_name;
  const on = enabled(connector);
  const check = useApp((s) => s.appChecks[connector.id]);
  const failed = on && check?.kind === "failed";
  // Tested when the list shows, once per session: "Ligado" alone didn't say whether its server answers (Alex, 30/10).
  useEffect(() => { if (connector.kind === "mcp" && on && !useApp.getState().appChecks[connector.id]) void checkApp(connector.id); }, [connector.id, on]);
  // Your own server's site, for its icon (catalog apps have theirs).
  const ownDomain = (() => {
    try { const h = new URL(String(connector.config.url ?? connector.url ?? "")).hostname; return h.startsWith("mcp.") && h.split(".").length > 2 ? h.slice(4) : h || null; }
    catch { return null; }
  })();

  const status = (() => {
    if (!on) return "Desligado";
    if (connector.kind === "oauth") return hasToken ? "Ligado" : "Falta entrar com a conta";
    if (isLogin(connector) && !hasToken) return "Falta entrar na conta";
    if (needsSecret(connector) && !hasToken) return "Falta o token";
    // The last test: how many tools the Bots get, or why none.
    if (check?.kind === "checking") return "Testando a conexão…";
    if (check?.kind === "failed") return check.why;
    if (check?.kind === "ok") return `Conectado · ${check.tools === 1 ? "1 ferramenta" : `${check.tools} ferramentas`}`;
    return connector.approval === "ask" ? "Ligado · pede aprovação" : connector.approval === "auto" ? "Ligado · pergunta só o que muda" : "Ligado · usa sem perguntar";
  })();

  const signIn = async () => {
    setSigningIn(true);
    try {
      const json = await mcpOAuthSignIn((connector.config.url as string | undefined) ?? connector.url ?? "", loginScopes(connector.config));
      await native.files.saveSecret(connector.id, json);
      changed();
    } catch { /* like the Mac: a failed login leaves things as they were */ }
    setSigningIn(false);
  };

  const saveToken = async () => { await native.files.saveSecret(connector.id, token.trim() || null); setToken(""); changed(); void checkApp(connector.id); };

  return (
    <div className="cx-row">
      <div className="row" style={{ gap: 8 }}>
        {/* A live dot on its corner (ConnectorUse.swift): green working, amber missing a sign-in or token, red failing, grey off. */}
        <span className="cx-logo">
          <AppLogo domain={item ? catalogDomain(item.id) : ownDomain} size={32} fallback={item?.symbol ?? "puzzlepiece.extension"} />
          <span className={`cx-dot ${connector.status === "error" || failed ? "bad" : !on ? "off" : connector.status === "needs_auth" || ((connector.kind === "oauth" || needsSecret(connector) || isLogin(connector)) && !hasToken) ? "warn"
            : connector.kind === "mcp" && check?.kind !== "ok" ? "off" : "ok"}`} />
        </span>
        <div className="grow col" style={{ gap: 1 }}>
          <div className="t-small semibold one-line">{name}</div>
          <div className="t-caption" style={{ color: failed ? "var(--danger)" : needsSecret(connector) && !hasToken ? "var(--warning)" : "var(--text-muted)" }}>{status}</div>
        </div>
        {on && uses.length > 0 && <UseTicks uses={uses} />}
        <button type="button" className="cx-chevron" aria-label={open ? "Esconder opções" : "Mostrar opções"} title={open ? "Esconder opções" : "Mostrar opções"} onClick={() => setOpen(!open)}>
          <Icon name="chevron.down" size={11} weight="semibold" color="var(--text-muted)" style={{ transform: `rotate(${open ? 180 : 0}deg)`, transition: "transform var(--disclose)" }} />
        </button>
        <Toggle checked={on} onChange={(v) => void setConnectorEnabled(connector, v)} label={on ? `Desligar ${name}` : `Ligar ${name}`} />
      </div>
      {(open || (needsSecret(connector) && !hasToken)) && (
        <div className="cx-details disclosed">
          {connector.kind === "oauth" ? (
            <>
              <div className="row">
                <span className="t-small muted grow">{hasToken ? `Conta: ${parseGoogleCredentials(secret)?.email ?? "conectada"}` : "Falta entrar com a conta"}</span>
                <Button size="sm" variant="secondary" onClick={reconnect}>{hasToken ? "Entrar de novo" : "Entrar com Google"}</Button>
              </div>
              <div className="t-caption subtle">Ler e salvar rascunhos não pede aprovação; criar eventos na Agenda pede.</div>
            </>
          ) : (
            <div className="row">
              <span className="t-small muted grow">Aprovação</span>
              <ChoiceMenu options={CONNECTOR_APPROVALS.map((a) => ({ id: a.id as string, title: a.title }))} value={connector.approval}
                onChange={(v) => void setConnectorApproval(connector, v as "ask" | "auto" | "free")} />
            </div>
          )}
          {isLogin(connector) ? (
            <div className="row">
              <span className="t-small muted grow">{hasToken ? `Conta conectada neste ${HOST}` : "Falta entrar na conta"}</span>
              <Button size="sm" variant="secondary" disabled={signingIn} onClick={() => void signIn()}>
                {signingIn ? "Esperando…" : hasToken ? "Entrar de novo" : "Entrar"}
              </Button>
            </div>
          ) : needsSecret(connector) ? (
            <div className="row" style={{ gap: 8 }}>
              <TextField secure value={token} onChange={setToken} placeholder={hasToken ? "Trocar o token" : "Cole o token aqui"} onEnter={() => { if (token.trim()) void saveToken(); }} />
              <Button size="sm" variant="secondary" disabled={!token.trim()} onClick={() => void saveToken()}>{hasToken ? "Trocar" : "Salvar"}</Button>
            </div>
          ) : null}
          <div className="row" style={{ justifyContent: "flex-end" }}>
            {/* Starts its server on this computer and lists its tools, as a Bot's turn would (Pessoa3, 30/10). */}
            {connector.kind === "mcp" && on && (
              <Button size="sm" variant="secondary" disabled={check?.kind === "checking"} onClick={() => void checkApp(connector.id)}>
                {check?.kind === "checking" ? "Testando…" : "Testar conexão"}
              </Button>
            )}
            <span className="grow" />
            <Button size="sm" variant="ghost" destructive onClick={() => setConfirmRemove(true)}>Remover</Button>
          </div>
        </div>
      )}
      {confirmRemove && (
        <Confirm title={`Remover ${name}?`} message={`Os Bots deixam de usar esse app, e o token sai deste ${HOST}.`} confirm="Remover" destructive
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() => { setConfirmRemove(false); void removeConnector(connector).then(changed); }} />
      )}
    </div>
  );
}

/** Adding a catalog app: what it does, the token if it needs one. */
/** An address you typed (CatalogConnector.addressOK): https, or your own computer (an n8n running here). */
/** An SSH address for Servidor (SSH): "usuario@servidor", ":porta" optional (botd serverAddress). */
const sshOK = (text: string) => /^\s*(ssh\s+)?[A-Za-z0-9._-]+@[A-Za-z0-9.-]+(:\d{1,5})?\s*$/.test(text);
const addressOK = (text: string) => /^https:\/\//.test(text.trim()) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(text.trim());

function AddConnectorSheet({ item, onClose, added }: { item: CatalogConnector; onClose: () => void; added: () => void }) {
  const [token, setToken] = useState("");
  const [url, setUrl] = useState("");
  const [folder, setFolder] = useState<string | null>(null);
  const [ask, setAsk] = useState(item.approval === "ask");
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const login = isLogin(item);
  useEffect(() => () => cancelSignIn(), []);

  const doLogin = async () => {
    setSigningIn(true); setError(null);
    try {
      const tokens = await mcpOAuthSignIn((item.config.url as string | undefined) ?? "", loginScopes(item.config));
      const d = draftOf(item); d.approval = ask ? "ask" : item.approval === "auto" ? "auto" : "free";
      await addConnector(d, tokens);
      added(); onClose();
    } catch (e) { setError(errText(e)); }
    setSigningIn(false);
  };
  const urlOK = (item.urlLabel == null || (item.id === "ssh" ? sshOK(url) : addressOK(url))) && (item.folderLabel == null || !!folder);
  const pickVault = async () => {
    const p = await native.files.pickFolder({ message: item.folderLabel, buttonLabel: "Escolher", defaultPath: folder ?? undefined });
    if (p) setFolder(p);
  };
  const doAdd = async () => {
    if (!urlOK) return;
    const d = draftOf(item); d.approval = ask ? "ask" : item.approval === "auto" ? "auto" : "free";
    if (item.urlLabel != null) d.config.url = url.trim();
    if (item.folderLabel != null && folder && Array.isArray(d.config.args)) d.config.args = [...(d.config.args as string[]), folder];
    await addConnector(d, token);
    added(); onClose();
  };

  return (
    <Modal width={440} onClose={onClose} onEnter={() => { if (login) { if (!signingIn) void doLogin(); } else void doAdd(); }}>
      <div className="cx-form">
        <div className="t-title">Adicionar {item.name}</div>
        <div className="t-body muted">{hostText(item.blurb)}</div>
        {item.skills.length > 0 && (
          <div className="col" style={{ gap: 2 }}>
            <div className="t-caption subtle">Vem com {item.skills.length === 1 ? "a habilidade" : "as habilidades"}</div>
            {item.skills.map((s) => (
              <div key={s.slug} className="t-small"><span className="semibold">/{s.slug}  </span><span className="muted">{s.name}</span></div>
            ))}
          </div>
        )}
        {item.urlLabel != null && (
          <div className="col" style={{ gap: 4 }}>
            <div className="t-small semibold">{item.urlLabel}</div>
            <TextField value={url} onChange={setUrl} placeholder={item.urlExample ?? "https://…"} />
            {item.urlHelp && <div className="t-caption subtle">{item.urlHelp}</div>}
          </div>
        )}
        {item.folderLabel != null && (
          <div className="col" style={{ gap: 4 }}>
            <div className="t-small semibold">{item.folderLabel}</div>
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              <span className={`t-small grow ${folder ? "" : "subtle"}`} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", direction: "rtl", textAlign: "left" }}>{folder ?? "Nenhuma escolhida"}</span>
              <Button variant="secondary" size="sm" onClick={() => void pickVault()}>Escolher…</Button>
            </div>
            <div className="t-caption subtle">Os Bots leem e escrevem as notas dessa pasta direto, com o Obsidian aberto ou não.</div>
          </div>
        )}
        {item.tokenLabel != null && (
          <div className="col" style={{ gap: 4 }}>
            <div className="t-small semibold">{item.tokenLabel}</div>
            <TextField secure value={token} onChange={setToken} placeholder="Cole aqui" />
            {item.tokenHelp && <button type="button" className="cx-link t-small" onClick={() => void native.files.openExternal(item.tokenHelp!)}>Criar o token no site</button>}
            <div className="t-caption subtle">Fica só neste {HOST}. Dá para colar depois, em Conectados.</div>
          </div>
        )}
        {login && (
          <div className="t-small muted">O navegador abre para você entrar na sua conta do {item.name} e autorizar. O acesso fica só neste {HOST}; dá para desligar ou remover quando quiser.</div>
        )}
        {error && <div className="t-small danger">{error}</div>}
        <Check checked={ask} onChange={setAsk}>Pedir minha aprovação antes de cada uso</Check>
        <div className="row cx-buttons">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          {login
            ? <Button variant="primary" disabled={signingIn} onClick={() => void doLogin()}>{signingIn ? "Esperando o login…" : `Entrar no ${item.name}`}</Button>
            : <Button variant="primary" disabled={!urlOK} onClick={() => void doAdd()}>Adicionar</Button>}
        </div>
      </div>
    </Modal>
  );
}

/** Google with the project's client (simple) or your own OAuth app (advanced): the services, then the browser. */
function GoogleConnectSheet({ connectors, secrets, another, onClose, added }: { connectors: ConnectorRow[]; secrets: Record<string, string>; another?: boolean; onClose: () => void; added: () => void }) {
  const anyGoogle = connectors.find((c) => c.kind === "oauth" && c.provider === "google");
  /** Another Google account (another Gmail) next to the one already connected: a new connector. */
  const existing = another ? undefined : anyGoogle;
  // Your own Google client, from the account already connected (another account signs in with the same one).
  const saved = anyGoogle ? parseGoogleCredentials(secrets[anyGoogle.id]) : null;
  const [clientID, setClientID] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [services, setServices] = useState<Set<GoogleService>>(new Set(["gmail", "calendar", "drive"]));
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The project's shared Google client (google-oauth function), when it's set up. */
  const [sharedClientID, setSharedClientID] = useState<string | null>(null);
  const [ownClient, setOwnClient] = useState(false);
  const simple = sharedClientID != null && !ownClient;

  useEffect(() => { let alive = true; void googleSharedClientID().then((id) => { if (alive) setSharedClientID(id); }); return () => { alive = false; cancelSignIn(); }; }, []);
  // Advanced: prefill the ID and secret already on this computer.
  useEffect(() => {
    if (simple || !saved) return;
    if (!clientID) setClientID(saved.client_id);
    if (!clientSecret) setClientSecret(saved.client_secret);
  }, [simple, !!saved]);

  const connect = async (shared: string | null) => {
    setWorking(true); setError(null);
    try {
      const chosen = GOOGLE_SERVICES.map((s) => s.id).filter((id) => services.has(id));
      const json = shared
        ? await googleSignIn({ services: chosen, clientId: shared, shared: true })
        : await googleSignIn({ services: chosen, clientId: clientID.trim(), clientSecret: clientSecret.trim(), shared: false });
      const config: ConnectorConfig = { services: chosen };
      if (existing) {
        const ok = await native.files.saveSecret(existing.id, json);
        if (ok === false) throw new Error(`Não deu para salvar o login neste ${HOST}.`);
        await updateConnectorConfig(existing, config);
        if (!enabled(existing)) await setConnectorEnabled(existing, true);
      } else {
        // A second one is named by its e-mail ("Google · trabalho@empresa.com"), so you and the Bots tell them apart.
        const name = anyGoogle ? `Google · ${parseGoogleCredentials(json)?.email ?? "outra conta"}` : "Google";
        await addConnector({ name, provider: "google", catalogId: "google", config, approval: "ask", kind: "oauth", skills: catalogEntry("google")?.skills ?? [] }, json);
      }
      added(); onClose();
    } catch (e) {
      setError(errText(e));
    }
    setWorking(false);
  };

  const serviceToggles = (
    <div className="settings-card">
      {GOOGLE_SERVICES.map((sv) => (
        <div key={sv.id} className="settings-row">
          <div className="grow col" style={{ gap: 1 }}>
            <div className="t-body">{sv.label}</div>
            <div className="t-caption muted">{sv.detail}</div>
          </div>
          <Toggle checked={services.has(sv.id)} label={sv.label} onChange={(v) => setServices((s) => { const n = new Set(s); if (v) n.add(sv.id); else n.delete(sv.id); return n; })} />
        </div>
      ))}
    </div>
  );
  const status = (
    <>
      {error && <div className="t-small danger">{error}</div>}
      {working && <div className="row" style={{ gap: 4 }}><Spinner size={12} /><span className="t-small muted">Termine o login no navegador…</span></div>}
    </>
  );

  if (simple) {
    return (
      <Modal width={520} onClose={onClose}>
        <div className="cx-form">
          <div className="t-title">Conectar Google</div>
          <div className="t-small muted">Entre com a sua conta do Google e escolha o que os Bots podem usar. Dá para mudar ou desconectar depois.</div>
          {serviceToggles}
          {status}
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="cx-plain t-caption subtle" onClick={() => setOwnClient(true)}>Usar meu próprio cliente do Google Cloud</button>
            <span className="grow" />
            <Button variant="ghost" onClick={onClose}>Cancelar</Button>
            <Button variant="primary" disabled={working || services.size === 0} onClick={() => void connect(sharedClientID)}>Entrar com Google</Button>
          </div>
        </div>
      </Modal>
    );
  }

  const step = (n: number, text: string) => (
    <div className="row t-small muted" style={{ gap: 4, alignItems: "baseline" }}>
      <span style={{ fontVariantNumeric: "tabular-nums" }}>{n}.</span><span className="grow">{text}</span>
    </div>
  );
  return (
    <Modal width={520} onClose={onClose}>
      <div className="cx-form">
        <div className="t-title">Conectar Google</div>
        <div className="col" style={{ gap: 4 }}>
          <div className="t-small semibold">Uma vez só, no Google Cloud:</div>
          {step(1, "Crie um projeto e ative as APIs do Gmail, do Google Calendar e do Google Drive.")}
          {step(2, "Na tela de consentimento, escolha Externo e publique o app (Em produção). Em teste, o login expira a cada 7 dias.")}
          {step(3, "Em Credenciais, crie um ID do cliente OAuth do tipo App para computador e copie o ID e a chave secreta.")}
          <button type="button" className="cx-link t-small" onClick={() => void native.files.openExternal("https://console.cloud.google.com/apis/credentials")}>Abrir o Google Cloud</button>
        </div>
        <div className="settings-card">
          <div className="settings-row">
            <span className="t-body grow">ID do cliente</span>
            <TextField value={clientID} onChange={setClientID} placeholder="…apps.googleusercontent.com" style={{ width: 280 }} />
          </div>
          <div className="settings-row">
            <span className="t-body grow">Chave secreta do cliente</span>
            <TextField secure value={clientSecret} onChange={setClientSecret} style={{ width: 280 }} />
          </div>
        </div>
        {serviceToggles}
        {status}
        <div className="row" style={{ gap: 8 }}>
          <span className="t-caption subtle grow">O ID, a chave e o login ficam só neste {HOST}.</span>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={working || services.size === 0 || !clientID.trim() || !clientSecret.trim()} onClick={() => void connect(null)}>Entrar com Google</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Your own MCP server: a URL (with an optional token in a header) or a command. */
function CustomConnectorSheet({ onClose, added }: { onClose: () => void; added: () => void }) {
  const [name, setName] = useState("");
  const [remote, setRemote] = useState<"http" | "stdio">("http");
  const [url, setUrl] = useState("");
  const [command, setCommand] = useState("");
  const [secretName, setSecretName] = useState("");
  const [token, setToken] = useState("");
  const [ask, setAsk] = useState(true);

  const urlOK = (() => { try { return new URL(url.trim()).protocol.startsWith("http"); } catch { return false; } })();
  const valid = !!name.trim() && (remote === "http" ? urlOK : !!command.trim());

  const save = async () => {
    if (!valid) return;
    const config: ConnectorConfig = {};
    const header = secretName.trim();
    if (remote === "http") {
      config.transport = "http"; config.url = url.trim();
      if (header) config.secret = { as: "header", name: header, prefix: header.toLowerCase() === "authorization" ? "Bearer " : "" };
    } else {
      const parts = command.split(" ").filter((p) => p.length > 0);
      config.transport = "stdio"; config.command = parts[0] ?? ""; config.args = parts.slice(1);
      if (header) config.secret = { as: "env", name: header };
    }
    await addConnector({ name: name.trim(), provider: "custom", catalogId: null, config, approval: ask ? "ask" : "free", kind: "mcp", skills: [] }, token);
    added(); onClose();
  };

  const row = (label: string, field: ReactNode) => (
    <div className="settings-row"><span className="t-body grow">{label}</span><div style={{ width: 260 }}>{field}</div></div>
  );
  return (
    <Modal width={480} onClose={onClose} onEnter={() => void save()}>
      <div className="cx-form">
        <div className="t-title">Servidor MCP próprio</div>
        <div className="settings-card">
          {row("Nome", <TextField value={name} onChange={setName} placeholder="ex.: Linear" />)}
          {row("Tipo", <Segmented options={[{ id: "http", title: "Endereço (HTTP)" }, { id: "stdio", title: `Comando neste ${HOST}` }]} value={remote} onChange={setRemote} width={260} />)}
          {remote === "http" ? (
            <>
              {row("Endereço", <TextField value={url} onChange={setUrl} placeholder="https://…/mcp" />)}
              {row("Cabeçalho do token", <TextField value={secretName} onChange={setSecretName} placeholder="Authorization (opcional)" />)}
            </>
          ) : (
            <>
              {row("Comando", <TextField value={command} onChange={setCommand} placeholder="npx -y pacote-do-servidor" />)}
              {row("Variável do token", <TextField value={secretName} onChange={setSecretName} placeholder="ex.: API_KEY (opcional)" />)}
            </>
          )}
          {secretName.trim() && row("Token", <TextField secure value={token} onChange={setToken} />)}
          <div className="settings-row">
            <span className="t-body grow">Pedir minha aprovação antes de cada uso</span>
            <Toggle checked={ask} onChange={setAsk} label="Pedir minha aprovação antes de cada uso" />
          </div>
        </div>
        <div className="row cx-buttons">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={!valid} onClick={() => void save()}>Adicionar</Button>
        </div>
      </div>
    </Modal>
  );
}

/** The last 14 days, a tick each: taller the more its Bots used it that day, faint when they didn't (UseTicks). */
function UseTicks({ uses }: { uses: number[] }) {
  const top = Math.max(1, ...uses), total = uses.reduce((a, b) => a + b, 0);
  const label = total === 0 ? "Sem uso nos últimos 14 dias" : total === 1 ? "1 uso nos últimos 14 dias" : `${total} usos nos últimos 14 dias`;
  return (
    <span className="cx-ticks" title={label} aria-label={label} role="img">
      {uses.map((n, i) => <span key={i} className={n ? "on" : ""} style={{ height: n ? 4 + (12 * n) / top : 3 }} />)}
    </span>
  );
}

/** Your connected apps, each with its switch and settings; pick several to Remover (they disconnect when the notice goes). */
function ConnectedList({ connectors, secrets, reconnect, changed }: { connectors: ConnectorRow[]; secrets: Record<string, string>; reconnect: () => void; changed: () => void }) {
  const bulk = useBulk<string>();
  const list = bulk.visible(connectors);
  const messages = useApp((s) => s.messages);
  const uses = useMemo(() => connectorUses(list, Object.values(messages)), [list, messages]);
  const removeSelected = () => {
    const picked = list.filter((c) => bulk.isSelected(c.id));
    bulk.delete({ label: picked.length === 1 ? "1 app removido" : `${picked.length} apps removidos`, titles: picked.map((c) => c.display_name),
      commit: async (ids) => { const failed = await removeConnectors(ids); changed(); return failed; } });
  };
  return (
    <div className="col" style={{ gap: 8 }}>
      {(list.length > 1 || bulk.batch) && <BulkHeader bulk={bulk} title="Conectados" count={list.length} destroy={{ title: `Remover ${bulk.selected.size}`, role: "destroy", run: removeSelected }} />}
      <UndoStackToast bulk={bulk} />
      <BulkList bulk={bulk} order={list.map((c) => c.id)}>
        <div className="cx-connected">
          {list.map((c, i) => (
            // The circle only while picking (on hover it pushed the row sideways), clear of the card's edge (Alex, 30/10).
            <BulkRow key={c.id} id={c.id} bulk={bulk} label={c.display_name} hoverCircle={false} style={bulk.active ? { paddingLeft: 8 } : undefined}>
              {i > 0 && <div className="cx-divider" />}
              <ConnectedRow connector={c} secret={secrets[c.id]} uses={uses[c.id] ?? []} reconnect={reconnect} changed={changed} />
            </BulkRow>
          ))}
        </div>
      </BulkList>
      <BulkActionBar bulk={bulk} actions={[{ title: "Todas", run: () => bulk.selectAll() }, { title: `Remover ${bulk.selected.size}`, role: "destroy", run: removeSelected }]} />
    </div>
  );
}

/**
 * Mensagens: WhatsApp, linked straight to this PC by botd. Many people don't know they can ask "conecte meu
 * WhatsApp", so the row has a Conectar that asks the main Bot in its chat, which shows the QR card (Alex,
 * 28/10). iMessage is the Mac's.
 */
function MessagingSettings() {
  const [linked, setLinked] = useState(false);
  useEffect(() => { void native.call<boolean>("whatsapp:linked").then(setLinked).catch(() => {}); }, []);
  const connect = () => {
    const bot = primaryBot(useApp.getState());
    const chat = bot ? directConversation(bot.id) : null;
    if (!bot || !chat) { useApp.setState({ lastError: "Crie um Bot primeiro e peça a ele: “Conecte meu WhatsApp”." }); return; }
    useApp.setState({ showConnectors: false });
    openBot(bot.id);
    void send(chat.id, "Conecte meu WhatsApp");
  };
  return (
    <div className="cx-row">
      <div className="row" style={{ gap: 8 }}>
        <AppLogo domain="whatsapp.com" size={32} fallback="message" />
        <div className="grow col" style={{ gap: 1 }}>
          <div className="t-small semibold one-line">WhatsApp</div>
          <div className="t-caption muted">{linked ? `Conectado neste ${HOST} · cada envio tem Desfazer` : "Os Bots leem e mandam mensagens no seu WhatsApp"}</div>
        </div>
        {!linked && <Button size="sm" variant="secondary" onClick={connect}>Conectar</Button>}
      </div>
    </div>
  );
}

type AppKey = { id: string; name: string; created_at: string };

/** Apps conectados (AppKeys.swift): another app on this PC reads your Bots, only reading, with a key of its own, shown once. */
function AppKeysSettings() {
  const [keys, setKeys] = useState<AppKey[]>([]);
  const [used, setUsed] = useState<Record<string, string>>({});
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [shown, setShown] = useState<{ name: string; key: string } | null>(null);
  const [address, setAddress] = useState("http://127.0.0.1:4518/v1");
  const [revoking, setRevoking] = useState<AppKey | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reload = () => { void appKeys.list().then((k) => setKeys(k ?? [])).catch(() => {}); void appKeys.lastUsed().then((u) => setUsed(u ?? {})).catch(() => {}); };
  useEffect(() => {
    reload();
    void appKeys.address().then((a) => { if (a) setAddress(a); }).catch(() => {});
    // botd writes "último uso" now and then: read it again while the window is open.
    const t = setInterval(() => void appKeys.lastUsed().then((u) => setUsed(u ?? {})).catch(() => {}), 30_000);
    return () => clearInterval(t);
  }, []);
  const create = async () => {
    const clean = name.trim() || "App sem nome";
    setNaming(false);
    try { const key = await appKeys.create(clean); setShown({ name: clean, key }); setCopied(false); setError(null); reload(); }
    catch (e) { setError(`Não deu para criar a chave: ${errorText(e)}`); }
  };
  const revoke = async (k: AppKey) => {
    setRevoking(null);
    try { await appKeys.revoke(k.id); setError(null); if (shown?.name === k.name) setShown(null); reload(); }
    catch (e) { setError(`Não deu para revogar: ${errorText(e)}`); }
  };
  return (
    <div className="col">
      {keys.map((k) => (
        <div key={k.id}>
          <div className="cx-row row" style={{ gap: 8 }}>
            <AppLogo domain={null} size={32} fallback="key.horizontal" />
            <div className="grow col" style={{ gap: 1 }}>
              <div className="t-small semibold one-line">{k.name}</div>
              <div className="t-caption muted">{appKeyUsedLine(used[k.id], relative)}</div>
            </div>
            <Button size="sm" variant="ghost" destructive onClick={() => setRevoking(k)}>Revogar</Button>
          </div>
          <div className="cx-divider" />
        </div>
      ))}
      {shown && (
        // Shown once: this PC keeps only its hash, so a lost key is revoked and made again.
        <div className="cx-row col" style={{ gap: 4 }}>
          <span className="t-caption muted">Chave de {shown.name}. Copie agora: ela não aparece de novo.</span>
          <div className="row" style={{ gap: 6 }}>
            <span className="t-caption mono selectable one-line grow">{shown.key}</span>
            <Button size="sm" variant="secondary" onClick={() => { void native.files.clipboardWrite(shown.key); setCopied(true); }}>{copied ? "Copiada" : "Copiar"}</Button>
            <Button size="sm" variant="ghost" onClick={() => { setShown(null); setCopied(false); }}>Pronto</Button>
          </div>
          <span className="t-caption subtle selectable">Endereço: {address} · envie a chave em Authorization: Bearer</span>
        </div>
      )}
      <div className="cx-row row" style={{ gap: 8 }}>
        {/* A key, not a "+": the plus looked like a button that did nothing (Pessoa3, 26/10). */}
        <AppLogo domain={null} size={32} fallback="key.horizontal" />
        <div className="grow col" style={{ gap: 1 }}>
          <div className="t-small semibold">{keys.length === 0 ? "Nenhum app conectado" : "Outro app"}</div>
          <div className="t-caption muted">Um app deste {HOST} lê os Bots, as memórias e os trabalhos ao vivo. Só lê.</div>
        </div>
        <Button size="sm" variant="secondary" onClick={() => { setName(""); setNaming(true); }}>Nova chave</Button>
      </div>
      {error && <div className="t-caption muted" style={{ padding: "0 16px 8px 56px" }}>{error}</div>}
      {naming && (
        <ModalSheet symbol="key.fill" tint="var(--accent)" title="Nova chave" subtitle="O app vai poder ler os Bots, as memórias e os trabalhos, sem mandar nada. Grupos com colegas ficam de fora."
          onClose={() => setNaming(false)} footer={<ModalButtons action="Criar" onCancel={() => setNaming(false)} onAction={() => void create()} />}>
          <TextField value={name} onChange={setName} placeholder="Nome do app, como App do Pessoa2" autoFocus maxLength={60} onEnter={() => void create()} />
        </ModalSheet>
      )}
      {revoking && (
        <ConfirmSheet symbol="key.fill" title={`Revogar a chave de ${revoking.name}?`} message="O app para de ler na hora. Para voltar, crie uma chave nova."
          action="Revogar" onCancel={() => setRevoking(null)} onConfirm={() => void revoke(revoking)} />
      )}
    </div>
  );
}
