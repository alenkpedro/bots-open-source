// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ajustes › Conta › Privacidade: a port of BotMac/Sources/E2EViews.swift as the Mac 1.2 has it (EncryptionSettings
// as one row, EncryptionSetupSheet, E2EQRSheet, the code sheet and RecoveryCodeView), the windows with the same
// header and buttons as the other Ajustes windows (Alex, 25/10), and EngineUpdateViews.swift's SetupLayers part:
// after the tour and what's new, the code of a new account to keep, or the invitation to turn it on.
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useApp, newKey, turnOnEncryption, errorText, setRecoveryCodePending } from "../../lib/store.ts";
import { recoveryCode, qrText, type E2EKey } from "../../lib/e2e.ts";
import { Button, useCopied } from "../../ui/kit.tsx";
import { SettingsRow, SettingsLink, SettingsIcon } from "../../ui/SettingsKit.tsx";
import { HOST } from "../../lib/native.ts";
import { createPortal } from "react-dom";
import { useEscape } from "../../ui/kit.tsx";
import "./settings.css";

/** The recovery code of a key (computed asynchronously). */
function useRecoveryCode(raw: Uint8Array | null | undefined) {
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (!raw) { setCode(null); return; }
    void recoveryCode(raw).then((c) => { if (live) setCode(c); });
    return () => { live = false; };
  }, [raw]);
  return code;
}

/** The recovery code, readable: 14 groups of 4 in a monospaced grid. */
export function RecoveryCodeView({ code }: { code: string }) {
  const groups = code.split("-");
  return (
    <div className="recovery-grid selectable" aria-label={`Código de recuperação: ${code}`}>
      {groups.map((g, i) => <div key={i} className="recovery-cell">{g}</div>)}
    </div>
  );
}

/** A window of these: the settings card colour, 24 of padding, Esc or a click outside closes. */
function Sheet({ width, onClose, children, center }: { width: number; onClose: () => void; children: React.ReactNode; center?: boolean }) {
  useEscape(onClose);
  return createPortal(
    <div className="dialog-dim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sk-modal col" role="dialog" style={{ width, padding: 24, gap: 16, alignItems: center ? "center" : "stretch" }}>{children}</div>
    </div>, document.body);
}
const Head = ({ symbol, title }: { symbol: string; title: string }) => (
  <div className="row" style={{ gap: 12 }}><SettingsIcon symbol={symbol} tint="var(--success)" size={36} /><div className="sk-modal-title">{title}</div></div>
);

/** Ajustes › Conta › Privacidade: one row. Turned on from this PC (botd lives here and needs the key too). */
export function EncryptionSettings({ compact = true }: { compact?: boolean }) {
  const encryption = useApp((s) => s.encryption);
  const pending = useApp((s) => s.recoveryCodePending);
  const key = useApp((s) => s.db?.key ?? null);
  const on = encryption === "on";
  const [setup, setSetup] = useState<E2EKey | null>(null);
  const [keep, setKeep] = useState(false);
  const [showQR, setShowQR] = useState(false);
  const [showCode, setShowCode] = useState(false);
  void compact;
  return (
    <>
      <SettingsRow title="Criptografia de ponta a ponta" detail={on ? "Ligada: só os seus aparelhos leem as conversas" : `Conversas e memórias saem do ${HOST} já cifradas`}>
        <div className="row" style={{ gap: 16 }}>
          {on ? (
            <>
              {pending && key && <SettingsLink onClick={() => setKeep(true)}>Guardar o código</SettingsLink>}
              <SettingsLink onClick={() => setShowQR(true)}>QR para o iPhone</SettingsLink>
              <SettingsLink onClick={() => setShowCode(true)}>Código</SettingsLink>
            </>
          ) : <SettingsLink onClick={() => void newKey().then(setSetup)}>Ligar…</SettingsLink>}
        </div>
      </SettingsRow>
      {setup && <EncryptionSetupSheet keyValue={setup} onClose={() => setSetup(null)} />}
      {keep && key && <EncryptionSetupSheet keyValue={key} alreadyOn onClose={() => setKeep(false)} />}
      {showQR && <E2EQRSheet onClose={() => setShowQR(false)} />}
      {showCode && <RecoveryCodeSheet onClose={() => setShowCode(false)} />}
    </>
  );
}

/** "Código de recuperação": the current key's code, with Copiar / Fechar. */
export function RecoveryCodeSheet({ onClose }: { onClose: () => void }) {
  const key = useApp((s) => s.db?.key ?? null);
  const code = useRecoveryCode(key?.raw);
  const [copied, copy] = useCopied();
  return (
    <Sheet width={440} onClose={onClose}>
      <Head symbol="key.fill" title="Código de recuperação" />
      <div className="t-small muted">Com ele você abre as suas conversas num aparelho novo. Guarde fora do Bots.</div>
      {code && <RecoveryCodeView code={code} />}
      <div className="row">
        {code && <Button variant="secondary" onClick={() => copy(code)}>{copied ? "Copiado" : "Copiar"}</Button>}
        <span className="grow" />
        <Button variant="secondary" onClick={onClose}>Fechar</Button>
      </div>
    </Sheet>
  );
}

/**
 * Turning it on: the code first (written down before anything changes), then the switch. `alreadyOn`: it came on
 * by itself (a new account), so only the code is left to keep ("Depois" brings it back on the next launch).
 */
export function EncryptionSetupSheet({ keyValue, alreadyOn, onClose }: { keyValue: E2EKey; alreadyOn?: boolean; onClose: () => void }) {
  const code = useRecoveryCode(keyValue.raw);
  const [saved, setSaved] = useState(false);
  const [working, setWorking] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [copied, copy] = useCopied();

  const activate = async () => {
    if (!saved || working) return;
    setWorking(true); setFailure(null);
    try { await turnOnEncryption(keyValue); setDone(true); }
    catch (e) { setFailure(`Não deu para ativar: ${errorText(e)}`); }
    setWorking(false);
  };
  const codeBlock = (
    <>
      {code && <RecoveryCodeView code={code} />}
      <div className="row"><Button size="sm" variant="ghost" onClick={() => code && copy(code)}>{copied ? "Copiado" : "Copiar código"}</Button></div>
      <label className="settings-check t-small">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>Guardei este código num lugar seguro (um gerenciador de senhas, papel)</span>
      </label>
    </>
  );

  return (
    <Sheet width={480} onClose={onClose}>
      <Head symbol={done ? "checkmark.shield.fill" : "lock.shield.fill"}
        title={alreadyOn ? "Guarde o código de recuperação" : done ? "Criptografia ligada" : "Ligar a criptografia de ponta a ponta"} />
      {alreadyOn ? (
        <>
          <div className="t-body muted">{`As suas conversas já saem deste ${HOST} cifradas: nem o servidor nem quem cuida do Bots consegue ler. Este código é a única forma de abri-las se você perder este ${HOST} e o iPhone.`}</div>
          {codeBlock}
        </>
      ) : done ? (
        <div className="t-body muted">{`O seu ${HOST} está cifrando as conversas antigas agora, em segundo plano. No iPhone, abra o Bots e escaneie o QR em Ajustes › Privacidade › Mostrar QR para o iPhone.`}</div>
      ) : (
        <>
          <div className="t-body muted">{`Este é o código de recuperação. Ele é a única forma de abrir as suas conversas se você perder este ${HOST} e o iPhone: ninguém, nem quem cuida do Bots, consegue recuperar sem ele.`}</div>
          {codeBlock}
          {failure && <div className="t-small danger">{failure}</div>}
        </>
      )}
      <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
        {alreadyOn ? (
          <>
            <Button variant="secondary" onClick={onClose}>Depois</Button>
            <Button variant="primary" disabled={!saved} onClick={() => { setRecoveryCodePending(false); onClose(); }}>Pronto</Button>
          </>
        ) : done ? (
          <Button variant="primary" onClick={onClose}>Pronto</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>Agora não</Button>
            <Button variant="primary" disabled={!saved || working} onClick={() => void activate()}>{working ? "Ligando…" : "Ligar"}</Button>
          </>
        )}
      </div>
    </Sheet>
  );
}

/** The key for the iPhone, as a QR (the recovery code inside). Shown only on demand. */
export function E2EQRSheet({ onClose }: { onClose: () => void }) {
  const key = useApp((s) => s.db?.key ?? null);
  const [image, setImage] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (!key) return;
    void qrText(key.raw)
      .then((t) => QRCode.toDataURL(t, { errorCorrectionLevel: "M", margin: 0, width: 220 }))
      .then((url) => { if (live) setImage(url); })
      .catch(() => {});
    return () => { live = false; };
  }, [key]);
  return (
    <Sheet width={440} onClose={onClose} center>
      <SettingsIcon symbol="qrcode" tint="var(--accent)" size={36} />
      <div className="sk-modal-title">Trazer a chave para o iPhone</div>
      <div className="t-small muted" style={{ textAlign: "center", maxWidth: 360 }}>
        {/* The iPhone's button is literally named "Escanear o QR do Mac". */}
        No iPhone, abra o Bots e toque em “Escanear o QR do Mac”. Não mostre este QR para ninguém: ele abre as suas conversas.
      </div>
      {image && <div className="e2e-qr"><img src={image} width={220} height={220} alt="QR com a chave" /></div>}
      <Button variant="secondary" onClick={onClose}>Fechar</Button>
    </Sheet>
  );
}

/**
 * The layer over the window once the tour and what's new are done (SetupLayers): a new account's code to keep
 * ("Depois" hides it until the app opens again), or the invitation to turn it on.
 */
export function EncryptionLayer() {
  const pending = useApp((s) => s.recoveryCodePending);
  const offer = useApp((s) => s.offerEncryption);
  const on = useApp((s) => s.encryption === "on");
  const key = useApp((s) => s.db?.key ?? null);
  const [postponed, setPostponed] = useState(false);
  const [offered, setOffered] = useState<E2EKey | null>(null);
  useEffect(() => { if (offer && !offered) void newKey().then(setOffered); }, [offer, offered]);
  if (pending && !postponed && on && key) return <EncryptionSetupSheet keyValue={key} alreadyOn onClose={() => setPostponed(true)} />;
  if (offer && offered) return <EncryptionSetupSheet keyValue={offered} onClose={() => useApp.setState({ offerEncryption: false })} />;
  return null;
}
