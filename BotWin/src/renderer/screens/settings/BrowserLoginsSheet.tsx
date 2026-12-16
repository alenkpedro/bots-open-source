// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ajustes › Computador dos Bots › Logins do seu navegador (BrowserLoginsSheet.swift): pick the
// browser, the profile and the sites, and their logins go to the Bots' computer. Or "À mão": sign
// in yourself on the computer's browser, or paste a site's session cookie (a token). Nothing else
// leaves this PC. On Windows the cookie reading lives in main (browserLogins.ts).
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useApp } from "../../lib/store.ts";
import { native, HOST } from "../../lib/native.ts";
import { relative } from "../../lib/text.ts";
import { Button, Segmented, SegmentTabs, Spinner, TextField, useEscape } from "../../ui/kit.tsx";
import { SettingsIcon } from "../../ui/SettingsKit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { LiveScreen, setTakenOver } from "../setup/Computer.tsx";

type Profile = { id: string; name: string };
type Browser = { id: string; name: string; kind: "chromium" | "firefox"; profiles: Profile[] };
type Site = { id: string; cookies: number; lastUsed: number | null };

export function BrowserLoginsSheet({ onClose }: { onClose: () => void }) {
  const busy = useApp((s) => Object.values(s.runs).some((r) => r.status === "running"));
  const [mode, setMode] = useState<"browser" | "manual">("browser");
  useEscape(onClose);
  return createPortal(
    <div className="dialog-dim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sk-modal" style={{ width: 560, padding: 24 }}>
        <div className="col" style={{ gap: 12 }}>
          {/* The same head as every window of Ajustes (25/10). */}
          <div className="row" style={{ alignItems: "flex-start", gap: 12 }}>
            <SettingsIcon symbol="globe" tint="var(--accent)" size={36} />
            <div className="col grow" style={{ gap: 3 }}>
              <div className="sk-modal-title">Logins do seu navegador</div>
              <div className="t-body muted">Os sites em que os Bots podem entrar com a sua conta.</div>
            </div>
            <SegmentTabs compact tabs={[{ id: "browser", title: "Do navegador" }, { id: "manual", title: "À mão" }]} value={mode} onChange={setMode} />
          </div>
          {mode === "browser" ? <FromBrowser busy={busy} onClose={onClose} /> : <Manual busy={busy} onClose={onClose} />}
        </div>
      </div>
    </div>, document.body);
}

function FromBrowser({ busy, onClose }: { busy: boolean; onClose: () => void }) {
  const [browsers, setBrowsers] = useState<Browser[]>([]);
  const [browserId, setBrowserId] = useState<string>("");
  const [profileId, setProfileId] = useState<string>("");
  const [sites, setSites] = useState<Site[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => { void native.call<Browser[]>("browserLogins:list").then((bs) => { setBrowsers(bs); if (bs[0]) setBrowserId(bs[0].id); }).catch((e) => setError(errText(e))); }, []);
  const browser = browsers.find((b) => b.id === browserId);
  const profiles = browser?.profiles ?? [];
  useEffect(() => { if (profiles.length && !profiles.some((p) => p.id === profileId)) setProfileId(profiles[0].id); }, [browserId]);
  useEffect(() => {
    if (!browserId) return;
    setError(null); setDone(null); setSites([]); setChosen(new Set());
    void native.call<Site[]>("browserLogins:sites", browserId, profileId).then(setSites).catch((e) => setError(errText(e)));
  }, [browserId, profileId]);

  const shown = useMemo(() => { const q = query.trim().toLowerCase(); return q ? sites.filter((s) => s.id.includes(q)) : sites; }, [sites, query]);
  const toggle = (id: string) => setChosen((c) => { const n = new Set(c); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const carry = async () => {
    setWorking(true); setError(null); setDone(null);
    try {
      const r = await native.call<{ count: number; appBound: number }>("browserLogins:carry", browserId, profileId, [...chosen]);
      setDone(`Pronto: ${r.count} site${r.count === 1 ? "" : "s"} com a sua conta no computador dos Bots.${r.appBound ? " Alguns cookies têm proteção nova e ficaram de fora." : ""}`);
      setChosen(new Set());
    } catch (e) { setError(errText(e)); }
    setWorking(false);
  };

  if (browsers.length === 0 && !error) return <div className="t-small muted">Procurando navegadores neste {HOST}…</div>;
  return (
    <>
      {browsers.length === 0 ? <div className="t-small muted">Nenhum navegador encontrado neste {HOST}. Use “À mão”.</div> : (
        <>
          <div className="t-small muted">Escolha os sites em que os Bots podem entrar com a sua conta. Só esses logins vão para o computador dos Bots; o resto fica no seu {HOST}.</div>
          <div className="row" style={{ gap: 8, alignItems: "center" }}>
            <span className="t-small muted">Navegador</span>
            <select className="field" style={{ width: "auto" }} value={browserId} onChange={(e) => setBrowserId(e.target.value)}>
              {browsers.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            {profiles.length > 1 && <>
              <span className="t-small muted">Perfil</span>
              <select className="field" style={{ width: "auto" }} value={profileId} onChange={(e) => setProfileId(e.target.value)}>
                {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </>}
            <span className="grow" />
            <TextField value={query} onChange={setQuery} placeholder="Buscar site" style={{ width: 170 }} />
          </div>
          <div className="bl-sites">
            {shown.map((s) => (
              <label key={s.id} className="bl-site">
                <input type="checkbox" checked={chosen.has(s.id)} onChange={() => toggle(s.id)} />
                <span className="t-body grow">{s.id}</span>
                {s.lastUsed && <span className="t-caption subtle">{relative(s.lastUsed)}</span>}
              </label>
            ))}
            {shown.length === 0 && <div className="t-small muted" style={{ padding: 8 }}>Nenhum site com login aqui.</div>}
          </div>
        </>
      )}
      {error && <div className="t-small danger" style={{ whiteSpace: "pre-wrap" }}>{error}</div>}
      {done && <div className="t-small success row" style={{ gap: 4 }}><Icon name="checkmark.circle" size={13} />{done}</div>}
      {busy && !working && <div className="t-small muted">Um Bot está trabalhando agora. O navegador do computador reinicia para guardar os logins; espere ele terminar.</div>}
      {working && <div className="row t-small muted" style={{ gap: 6 }}><Spinner size={14} />Levando os logins para o computador dos Bots…</div>}
      <div className="row" style={{ gap: 8, alignItems: "center" }}>
        <span className="t-caption subtle grow">Evite banco e e-mail pessoal: o Bot entra como você nesses sites.</span>
        <Button size="sm" variant="ghost" onClick={onClose}>Fechar</Button>
        <Button size="sm" variant="primary" disabled={chosen.size === 0 || working || busy} onClick={() => void carry()}>
          {chosen.size === 0 ? "Trazer logins" : `Trazer ${chosen.size} site${chosen.size === 1 ? "" : "s"}`}
        </Button>
      </div>
    </>
  );
}

function Manual({ busy, onClose }: { busy: boolean; onClose: () => void }) {
  const [address, setAddress] = useState("");
  const [site, setSite] = useState("");
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [taken, setTaken] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => () => { void setTakenOver(false); }, []);
  const take = (v: boolean) => { setTaken(v); void setTakenOver(v); };

  const act = async (fn: () => Promise<void>, ok?: string) => {
    setWorking(true); setError(null); setDone(null);
    try { await fn(); if (ok) setDone(ok); } catch (e) { setError(errText(e)); }
    setWorking(false);
  };
  const open = () => void act(async () => { await native.call("browserLogins:open", address); }, "Aberto. Clique em Assumir controle, entre com seu e-mail e senha, devolva e clique em Guardar o login.");
  const guard = () => {
    const hasToken = site.trim() && name.trim() && value.trim();
    void act(async () => {
      if (hasToken) { await native.call("browserLogins:token", site, name, value); setValue(""); }
      else { await native.call("browserLogins:keep"); }
    }, "Pronto: o login vale para todos os Bots no computador deles.");
  };
  const tokenReady = !!(site.trim() && name.trim() && value.trim());

  return (
    <>
      <div className="t-small muted">Para um navegador que não está na lista, ou um site que você prefere entrar à mão. A senha fica só no navegador do computador dos Bots; o Bots não guarda.</div>
      <div className="t-body semibold">1. Entrar no site</div>
      <div className="row" style={{ gap: 8 }}>
        <TextField value={address} onChange={setAddress} placeholder="Endereço, como app.exemplo.com" style={{ flex: 1 }} />
        <Button size="sm" variant="secondary" disabled={!address.trim() || working} onClick={open}>Abrir no computador</Button>
      </div>
      <div style={{ position: "relative" }}>
        <LiveScreen interactive={taken} taken={taken} />
        <span className="live-badge t-caption"><Icon name={taken ? "hand.point.up.left" : "dot.radiowaves.left.and.right"} size={11} />{taken ? "Você está no controle" : "Ao vivo"}</span>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <Button size="sm" variant={taken ? "primary" : "secondary"} onClick={() => take(!taken)}>{taken ? "Devolver ao Bot" : "Assumir controle"}</Button>
      </div>
      <div className="t-body semibold">2. Ou cole um token (o cookie de sessão do site)</div>
      <div className="row" style={{ gap: 8 }}>
        <TextField value={site} onChange={setSite} placeholder="Site" style={{ flex: 1 }} />
        <TextField value={name} onChange={setName} placeholder="Nome do cookie" style={{ flex: 1 }} />
        <TextField value={value} onChange={setValue} secure placeholder="Valor" style={{ flex: 1 }} />
      </div>
      {error && <div className="t-small danger" style={{ whiteSpace: "pre-wrap" }}>{error}</div>}
      {done && <div className="t-small success row" style={{ gap: 4 }}><Icon name="checkmark.circle" size={13} />{done}</div>}
      {working && <div className="row t-small muted" style={{ gap: 6 }}><Spinner size={14} />Guardando no computador dos Bots…</div>}
      <div className="row" style={{ gap: 8, alignItems: "center" }}>
        <span className="t-caption subtle grow">Evite banco e e-mail pessoal: o Bot entra como você nesses sites.</span>
        <Button size="sm" variant="ghost" onClick={onClose}>Fechar</Button>
        <Button size="sm" variant="primary" disabled={working || busy} onClick={guard}>{tokenReady ? "Guardar o token" : "Guardar o login"}</Button>
      </div>
    </>
  );
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
