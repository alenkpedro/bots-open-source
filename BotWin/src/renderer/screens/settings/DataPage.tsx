// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ajustes › Pagamentos e logins (SettingsView.swift DataPage, Alex 25/10): the logins saved with "Salvar para a
// próxima" (SavedLoginsSection: Quem pode usar, Trocar a senha, Apagar) and 1Password (OnePasswordSettings.swift),
// your details for forms (ContactSection.swift), the purchases the Bots may make alone (PaymentsSettings.swift),
// and Cartões, coming soon. All of it lives with botd on the computer that runs the Bots: this app reads and
// changes it over the private channel (store.ts listLogins, loadContact, managePayments, manageOnePassword), like
// the iPhone. botd on Windows has no vault for logins and contacts yet: it says so, and the rows show the Mac's
// "only on the Mac" line instead of an error.
import { useEffect, useRef, useState } from "react";
import {
  useDerived, listLogins, setLoginAllowed, changeLoginPassword, deleteLogin, loadContact, saveContact,
  managePayments, manageOnePassword, plainError, showMenu,
} from "../../lib/store.ts";
import { myBots } from "../../lib/derive.ts";
import { HOST, IS_MAC, native } from "../../lib/native.ts";
import { addressLine, emptyContact, type Contact, type SavedLogin, type Allowed } from "../../lib/mydata.ts";
import { reais } from "../../lib/mydata.ts";
import type { OnePasswordInfo, PaymentInfo } from "../../lib/models.ts";
import {
  CONTACT_FIELDS, contactShown, whoTitle, whoDetail, toggleBot, monthFill, loginUsedLine, onlyOnMac,
  LOGINS_ONLY_ON_MAC, CONTACT_ONLY_ON_MAC, type ContactField,
} from "../../lib/settingsExtra.ts";
import { SettingsGroup, SettingsRow, SettingsNote, SettingsLink, SettingsToggleRow, ModalSheet, ModalButtons, ModalList, ModalLabel, ConfirmSheet } from "../../ui/SettingsKit.tsx";
import { TextField, SegmentTabs, Toggle, ChoiceMenu } from "../../ui/kit.tsx";
import { LoadingRows, ErrorState } from "../../ui/States.tsx";
import { AppLogo } from "../../ui/AppLogo.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Tile, TINT, BotChips, BotCheck, MoneyField, ago } from "./parts.tsx";

export function DataPage() {
  return (
    <>
      <SettingsGroup title="Logins"><SavedLoginsSection /></SettingsGroup>
      <SettingsGroup title="Contatos"><ContactSection /></SettingsGroup>
      <SettingsGroup title="Pagamentos"><PaymentsSettings /></SettingsGroup>
      <section className="sk-group" style={{ opacity: 1 }}>
        <div className="row" style={{ gap: 6, paddingLeft: 2 }}>
          <span className="sk-group-title" style={{ padding: 0 }}>Cartões</span>
          <span className="st-soon t-caption">Em breve</span>
        </div>
        <div className="sk-card" style={{ opacity: 0.6 }}>
          <SettingsNote text="Em breve os Bots vão poder usar seus cartões, sempre pedindo seu ok antes de pagar." />
        </div>
      </section>
    </>
  );
}

const visibleBots = (bots: ReturnType<typeof myBots>) => bots.filter((b) => !b.hidden).sort((a, b) => a.name.localeCompare(b.name));

// ── Logins ───────────────────────────────────────────────────────────────────

type LoginSheet = { kind: "who" | "password" | "delete"; login: SavedLogin } | null;

/** The logins kept with "Salvar para a próxima", each with its menu, then the 1Password switch. */
function SavedLoginsSection() {
  const [logins, setLogins] = useState<SavedLogin[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [sheet, setSheet] = useState<LoginSheet>(null);
  const reload = async () => {
    try { setLogins(await listLogins()); setFailure(null); }
    catch (e) { setLogins([]); setFailure(plainError(e)); }
  };
  useEffect(() => { void reload(); }, []);

  const empty = failure ? (onlyOnMac(failure) ? LOGINS_ONLY_ON_MAC : failure)
    : "Nenhum login salvo ainda. Quando um Bot pedir para você entrar num site, dá para salvar ali mesmo.";
  return (
    <>
      {logins === null ? <LoadingRows count={2} avatar={false} /> : logins.length === 0 && <SettingsNote text={empty} symbol="key" />}
      {(logins ?? []).map((l) => (
        <SettingsRow key={l.host} title={l.site} detail={loginUsedLine(l, ago)} leading={<AppLogo domain={l.host} size={24} fallback="globe" />}>
          <button type="button" className="st-more" aria-label={`Opções do login do ${l.site}`}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              showMenu([
                { kind: "item", title: "Quem pode usar", action: () => setSheet({ kind: "who", login: l }) },
                { kind: "item", title: "Trocar a senha", action: () => setSheet({ kind: "password", login: l }) },
                { kind: "divider" },
                { kind: "item", title: "Apagar login", destructive: true, action: () => setSheet({ kind: "delete", login: l }) },
              ], { x: r.right - 180, y: r.bottom + 4 });
            }}>
            <Icon name="ellipsis" size={15} color="var(--text-muted)" />
          </button>
        </SettingsRow>
      ))}
      <OnePasswordSettings />
      {sheet?.kind === "who" && <LoginWhoSheet login={sheet.login} onSaved={setLogins} onClose={() => setSheet(null)} />}
      {sheet?.kind === "password" && <LoginPasswordSheet login={sheet.login} onSaved={setLogins} onClose={() => setSheet(null)} />}
      {sheet?.kind === "delete" && (
        <ConfirmSheet symbol="trash" title={`Apagar o login do ${sheet.login.site}?`}
          message={IS_MAC ? "Sai do Keychain na hora. Na próxima vez, o Bot pede para você entrar." : "Sai do cofre na hora. Na próxima vez, o Bot pede para você entrar."}
          action="Apagar" onCancel={() => setSheet(null)}
          onConfirm={() => { const host = sheet.login.host; setSheet(null); void deleteLogin(host).then(setLogins).catch((e) => setFailure(plainError(e))); }} />
      )}
    </>
  );
}

/** Quem pode usar um login salvo: todos os Bots, ou só os marcados. */
function LoginWhoSheet({ login, onSaved, onClose }: { login: SavedLogin; onSaved: (l: SavedLogin[]) => void; onClose: () => void }) {
  const bots = useDerived(myBots);
  const [all, setAll] = useState<"all" | "some">(login.allowed === "all" ? "all" : "some");
  const [picked, setPicked] = useState<string[]>(login.allowed === "all" ? [] : login.allowed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setError(null);
    try { onSaved(await setLoginAllowed(login.host, all === "all" ? "all" : [...picked].sort())); onClose(); }
    catch (e) { setError(plainError(e)); setBusy(false); }
  };
  return (
    <ModalSheet symbol="person.2.fill" title={`Quem pode usar o login do ${login.site}`} subtitle="Só esses Bots entram com ele." onClose={onClose}
      footer={<ModalButtons action="Salvar" enabled={all === "all" || picked.length > 0} busy={busy} onCancel={onClose} onAction={() => void save()} />}>
      <SegmentTabs tabs={[{ id: "all", title: "Todos os Bots" }, { id: "some", title: "Só estes" }]} value={all} onChange={setAll} />
      {all === "some" && (
        <ModalList style={{ maxHeight: 260, overflowY: "auto" }}>
          {bots.map((b) => <BotCheck key={b.id} bot={b} checked={picked.includes(b.id)}
            onChange={(v) => setPicked((p) => (v ? [...p, b.id] : p.filter((x) => x !== b.id)))} />)}
        </ModalList>
      )}
      {error && <div className="t-small danger">{error}</div>}
    </ModalSheet>
  );
}

/** Trocar a senha de um login salvo: os Bots usam sem ver. */
function LoginPasswordSheet({ login, onSaved, onClose }: { login: SavedLogin; onSaved: (l: SavedLogin[]) => void; onClose: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!password || busy) return;
    setBusy(true); setError(null);
    try { onSaved(await changeLoginPassword(login.host, password)); onClose(); }
    catch (e) { setError(plainError(e)); setBusy(false); }
  };
  return (
    <ModalSheet symbol="key.fill" tint={TINT.warning} title={`Nova senha do ${login.site}`} subtitle={login.user} onClose={onClose}
      footer={<ModalButtons action="Salvar" enabled={!!password} busy={busy} onCancel={onClose} onAction={() => void save()} />}>
      <ModalLabel>Senha</ModalLabel>
      <TextField secure value={password} onChange={setPassword} placeholder="A senha nova" autoFocus onEnter={() => void save()} />
      <div className="row t-small subtle" style={{ gap: 6 }}><Icon name="lock.fill" size={11} />
        {IS_MAC ? "Fica no Keychain deste Mac. Os Bots usam sem ver." : `Fica guardada pelo agente dos Bots. Os Bots usam sem ver.`}</div>
      {error && <div className="t-small danger">{error}</div>}
    </ModalSheet>
  );
}

// ── 1Password ────────────────────────────────────────────────────────────────

/** Sign-in cards get "Usar o 1Password"; botd takes the site's login from 1Password straight into the page. */
function OnePasswordSettings() {
  const bots = visibleBots(useDerived(myBots));
  const [info, setInfo] = useState<OnePasswordInfo | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const load = async (change: OnePasswordInfo | null) => {
    try { setInfo(await manageOnePassword(change ? { enabled: change.enabled, bots: change.bots } : null)); setFailure(null); }
    catch (e) { if (!info) setFailure(plainError(e)); }
  };
  useEffect(() => { void load(null); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (edit: (i: OnePasswordInfo) => OnePasswordInfo) => { if (!info) return; const next = edit(info); setInfo(next); void load(next); };

  if (failure) return <SettingsNote text={failure} symbol="exclamationmark.triangle" />;
  if (!info) return <div className="row t-small muted" style={{ gap: 8, minHeight: 44, padding: "0 16px" }}><span className="spinner" style={{ width: 12, height: 12 }} />Perguntando ao {HOST}…</div>;
  return (
    <>
      <SettingsRow title="Usar o 1Password"
        detail={IS_MAC ? "Os Bots entram com os logins de lá, com o seu Touch ID. Ninguém vê a senha" : "Os Bots entram com os logins de lá, com o Windows Hello. Ninguém vê a senha"}
        leading={<Tile symbol="key.fill" tint={TINT.blue} />}>
        <Toggle label="Entrar em sites com o 1Password" checked={info.enabled} onChange={(v) => save((i) => ({ ...i, enabled: v }))} />
      </SettingsRow>
      {info.enabled && (
        <>
          {info.status === "ready" ? (
            <div className="row t-small" style={{ gap: 6, padding: "8px 16px", color: "var(--success)" }}><Icon name="checkmark.circle.fill" size={13} />Pronto no {HOST}</div>
          ) : (
            <SettingsRow title={info.status === "missing" ? `Falta o 1Password CLI no ${HOST}` : "Ligue a integração no app 1Password"}
              detail={info.status === "missing" ? `Instale o 1Password CLI (op) no ${HOST}, depois volte aqui.` : `No app 1Password do ${HOST}: Ajustes › Desenvolvedor › “Integrar com o 1Password CLI”.`}>
              <SettingsLink onClick={() => void native.files.openExternal("https://developer.1password.com/docs/cli/get-started/")}>Como fazer</SettingsLink>
            </SettingsRow>
          )}
          <div className="col" style={{ gap: 6, padding: "8px 16px" }}>
            <span className="t-small medium">Quem pode usar</span>
            <BotChips bots={bots} picked={info.bots} onAll={() => save((i) => ({ ...i, bots: [] }))}
              onToggle={(id) => save((i) => ({ ...i, bots: toggleBot(i.bots, id, bots.map((b) => b.id)) }))} />
          </div>
        </>
      )}
    </>
  );
}

// ── Contatos ─────────────────────────────────────────────────────────────────

/** Your details for forms, one row each, then "Quais Bots podem usar". The CPF never whole on screen. */
function ContactSection() {
  const bots = useDerived(myBots);
  const [state, setState] = useState<{ contact: Contact; cpfEnd: string } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [sheet, setSheet] = useState<ContactField | "who" | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadContact().then((c) => { setState(c); setFailure(null); }).catch((e) => { setState({ contact: emptyContact(), cpfEnd: "" }); setFailure(plainError(e)); });
  }, []);
  const contact = state?.contact ?? emptyContact();
  const save = async (after: Contact) => {
    const next = await saveContact(contact, after);
    if (next) setState(next);
  };
  const names = Object.fromEntries(bots.map((b) => [b.id, b.name]));
  const isEmpty = !state || ([contact.name, contact.email, contact.phone, contact.cpf, state.cpfEnd].every((v) => !v.trim()) && !addressLine(contact.address));

  if (!state) return <LoadingRows count={3} avatar={false} />;
  return (
    <>
      {isEmpty && <SettingsNote symbol="person.text.rectangle"
        text={failure ? (onlyOnMac(failure) ? CONTACT_ONLY_ON_MAC : failure) : "Nenhum dado salvo ainda. Os Bots usam estes dados para preencher formulários por você."} />}
      {CONTACT_FIELDS.map((f) => {
        const value = contactShown(contact, state.cpfEnd, f.id, addressLine);
        return (
          <SettingsRow key={f.id} title={f.title} detail={value ?? (f.id === "cpf" ? "Opcional. Só vai quando o formulário pede." : "Não salvo")}>
            <SettingsLink disabled={!!failure} onClick={() => setSheet(f.id)}>{value == null ? "Adicionar" : "Editar"}</SettingsLink>
          </SettingsRow>
        );
      })}
      <SettingsRow title="Quais Bots podem usar" detail={whoDetail(contact.allowed, names)}>
        <div className="row" style={{ gap: 12 }}>
          {contact.allowed !== "all" && <SettingsLink onClick={() => setSheet("who")}>Mudar</SettingsLink>}
          <ChoiceMenu disabled={!!failure} options={[{ id: "all", title: "Todos os Bots" }, { id: "pick", title: "Escolher…" }]}
            value={contact.allowed === "all" ? "all" : "pick"}
            onChange={(v) => {
              if (v === "pick") { setSheet("who"); return; }
              if (contact.allowed === "all") return;
              save({ ...contact, allowed: "all" }).then(() => setError(null)).catch((e) => setError(plainError(e)));
            }} />
          {contact.allowed !== "all" && <span className="sr-only">{whoTitle(contact.allowed)}</span>}
        </div>
      </SettingsRow>
      {error && <SettingsNote text={error} symbol="exclamationmark.triangle" />}
      {sheet && sheet !== "who" && <ContactFieldSheet field={sheet} contact={contact} save={save} onClose={() => setSheet(null)} />}
      {sheet === "who" && <ContactWhoSheet allowed={contact.allowed} save={(allowed) => save({ ...contact, allowed })} onClose={() => setSheet(null)} />}
    </>
  );
}

/** Editar um dado de contato: um campo, ou os do endereço. Apagar o texto e salvar tira o dado. */
function ContactFieldSheet({ field, contact, save, onClose }: { field: ContactField; contact: Contact; save: (c: Contact) => Promise<void>; onClose: () => void }) {
  const [draft, setDraft] = useState<Contact>({ ...contact, cpf: "", address: { ...contact.address } });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const meta = CONTACT_FIELDS.find((f) => f.id === field)!;
  const go = async () => {
    setBusy(true);
    try { await save(draft); onClose(); } catch (e) { setError(plainError(e)); setBusy(false); }
  };
  const text = (label: string, prompt: string, value: string, set: (v: string) => void, focus = false, width?: number) => (
    <div className="col" style={{ gap: 8, flex: width ? "none" : 1, width }}>
      <ModalLabel>{label}</ModalLabel>
      <TextField value={value} onChange={set} placeholder={prompt} autoFocus={focus} onEnter={() => void go()} />
    </div>
  );
  const addr = (k: keyof Contact["address"]) => (v: string) => setDraft((d) => ({ ...d, address: { ...d.address, [k]: v } }));
  return (
    <ModalSheet symbol={meta.symbol} title={meta.sheet}
      subtitle={IS_MAC ? "Fica no Keychain do Mac. Os Bots usam para preencher formulários por você." : `Fica no computador dos Bots. Os Bots usam para preencher formulários por você.`}
      onClose={onClose} footer={<ModalButtons action="Salvar" busy={busy} onCancel={onClose} onAction={() => void go()} />}>
      {field === "name" && text("Nome completo", "Como aparece nos seus documentos", draft.name, (v) => setDraft((d) => ({ ...d, name: v })), true)}
      {field === "email" && text("E-mail", "voce@exemplo.com", draft.email, (v) => setDraft((d) => ({ ...d, email: v })), true)}
      {field === "phone" && text("Telefone", "(11) 99999-0000", draft.phone, (v) => setDraft((d) => ({ ...d, phone: v })), true)}
      {field === "cpf" && (
        <>
          {text("CPF", "000.000.000-00", draft.cpf, (v) => setDraft((d) => ({ ...d, cpf: v })), true)}
          <div className="row t-small subtle" style={{ gap: 6 }}><Icon name="lock.fill" size={11} />Opcional. Só vai para o Bot quando o formulário pede o CPF.</div>
        </>
      )}
      {field === "address" && (
        <>
          <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>{text("Rua", "Rua das Flores", draft.address.street, addr("street"), true)}{text("Número", "123", draft.address.number, addr("number"), false, 90)}</div>
          <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>{text("Complemento", "Apto 4", draft.address.complement, addr("complement"))}{text("Bairro", "Centro", draft.address.district, addr("district"))}</div>
          <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
            {text("Cidade", "São Paulo", draft.address.city, addr("city"))}{text("Estado", "SP", draft.address.state, addr("state"), false, 70)}{text("CEP", "01000-000", draft.address.zip, addr("zip"), false, 110)}
          </div>
        </>
      )}
      {error && <div className="t-small danger">{error}</div>}
    </ModalSheet>
  );
}

/** Quais Bots podem usar seus dados de contato: só os marcados (Todos os Bots fica no menu da linha). */
function ContactWhoSheet({ allowed, save, onClose }: { allowed: Allowed; save: (a: Allowed) => Promise<void>; onClose: () => void }) {
  const bots = useDerived(myBots);
  const [picked, setPicked] = useState<string[]>(allowed === "all" ? [] : allowed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    try { await save([...picked].sort()); onClose(); } catch (e) { setError(plainError(e)); setBusy(false); }
  };
  return (
    <ModalSheet symbol="person.2.fill" title="Quais Bots podem usar seus dados" subtitle="Só esses Bots preenchem formulários com eles." onClose={onClose}
      footer={<ModalButtons action="Salvar" enabled={picked.length > 0} busy={busy} onCancel={onClose} onAction={() => void go()} />}>
      <ModalList style={{ maxHeight: 280, overflowY: "auto" }}>
        {bots.map((b) => <BotCheck key={b.id} bot={b} checked={picked.includes(b.id)} onChange={(v) => setPicked((p) => (v ? [...p, b.id] : p.filter((x) => x !== b.id)))} />)}
      </ModalList>
      {error && <div className="t-small danger">{error}</div>}
    </ModalSheet>
  );
}

// ── Pagamentos ───────────────────────────────────────────────────────────────

/** Small purchases the Bots may make alone, within limits kept by botd. Off until you turn it on. */
function PaymentsSettings() {
  const bots = visibleBots(useDerived(myBots));
  const [info, setInfo] = useState<PaymentInfo | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const saving = useRef<ReturnType<typeof setTimeout> | null>(null);
  const load = async (change: PaymentInfo | null) => {
    try { setInfo(await managePayments(change)); setFailure(null); }
    catch (e) { setInfo((i) => { if (!i) setFailure(plainError(e)); return i; }); }
  };
  useEffect(() => { void load(null); return () => { if (saving.current) clearTimeout(saving.current); }; }, []);
  /** Shown at once, saved a moment later (typing a limit doesn't send every digit). */
  const change = (edit: (p: PaymentInfo) => PaymentInfo) => {
    if (!info) return;
    const next = edit(info);
    setInfo(next);
    if (saving.current) clearTimeout(saving.current);
    saving.current = setTimeout(() => void load(next), 600);
  };

  if (failure) return <ErrorState title="Não deu para ver os pagamentos" line={failure} retry={() => { setFailure(null); void load(null); }} />;
  if (!info) return <LoadingRows count={3} avatar={false} />;
  const m = monthFill(info.month, info.perMonth);
  return (
    <>
      <SettingsToggleRow title="Bots podem pagar sozinhos" detail="Só o que você pediu, dentro dos limites. Acima deles, você aprova no cartão"
        checked={info.enabled} onChange={(v) => change((p) => ({ ...p, enabled: v }))} />
      {info.enabled && <SettingsRow title="Por compra" detail="O máximo de cada pagamento"><MoneyField label="Por compra" value={info.perPurchase} onChange={(v) => change((p) => ({ ...p, perPurchase: v }))} /></SettingsRow>}
      {info.enabled && (
        <div>
          <SettingsRow title="Por mês"><MoneyField label="Por mês" value={info.perMonth} onChange={(v) => change((p) => ({ ...p, perMonth: v }))} /></SettingsRow>
          <div className="col" style={{ gap: 4, padding: "0 16px 10px" }}>
            <div className="st-bar"><span style={{ width: `${m.fill * 100}%`, background: m.full ? "var(--warning)" : "var(--success)" }} /></div>
            <span className="t-caption subtle tabular">{reais(info.month)} de {reais(info.perMonth)} este mês</span>
          </div>
        </div>
      )}
      {info.enabled && (
        <div className="col" style={{ gap: 6, padding: "8px 16px" }}>
          <span className="t-small medium">Quem pode pagar</span>
          <BotChips bots={bots} picked={info.bots} onAll={() => change((p) => ({ ...p, bots: [] }))}
            onToggle={(id) => change((p) => ({ ...p, bots: toggleBot(p.bots, id, bots.map((b) => b.id)) }))} />
        </div>
      )}
      {info.enabled && info.recent.length > 0 && (
        <div className="col" style={{ gap: 6, padding: "8px 16px" }}>
          <span className="t-small medium">Últimos pagamentos</span>
          {info.recent.slice(0, 5).map((p, i) => (
            <div key={i} className="row t-small" style={{ gap: 8 }}>
              <span className="medium">{p.bot}</span>
              <span className="muted one-line grow">{[p.site, p.what].filter(Boolean).join(" · ")}</span>
              <span className="tabular">{reais(p.amount)}</span>
              {p.at && <span className="t-caption subtle">{p.at.toLocaleDateString("pt-BR", { day: "numeric", month: "2-digit" })}</span>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

