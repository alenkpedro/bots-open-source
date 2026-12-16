// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The screens before the main layout (spec/screens-2.md §15, §17): sign-in (at the central point, 14/11), the
// encryption key, waiting for access, and creating your profile. Sign-in and "Crie seu perfil" are the Mac's
// redesign (SignInScreen.swift, Profile.swift, design/auth): a title, the Bots peeking over the top
// edge of a card, and everything you touch inside the card.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useApp, connect, signOut, useKey, startOverEncryption, refreshAccess, saveProfile, errorText } from "../../lib/store.ts";
import { pref, setPref } from "../../lib/prefs.ts";
import { keyFromRecoveryCode, handoffRequest, openHandoff } from "../../lib/e2e.ts";
import QRCode from "qrcode";
import { native, on, HOST } from "../../lib/native.ts";
import { Mascot } from "../../ui/Mascot.tsx";
import { PersonAvatar } from "../../ui/Avatar.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Button, Confirm, Spinner } from "../../ui/kit.tsx";
import "./gates.css";

const NBH = "‑"; // "e‑mail" never breaks

/** Local by default (14/11) signs everyone out once (the accounts moved to the central point): said here, where it
 *  matters, for a month (SignInScreen.serverMoveNoticeEnds). */
const SERVER_MOVE_NOTICE_ENDS = Date.parse("2026-12-15T00:00:00-03:00");
export const WRONG_CODE = "Esse código não confere ou venceu. Use o do e-mail mais recente, ou peça outro.";

/** The central point's errors in the app's words (SignInScreen.say): its own are in Portuguese already (wait, too many
 *  codes, e-mail not sent…); the code that doesn't match comes in GoTrue's English. */
export function say(e: unknown): string {
  const text = errorText(e), m = text.toLowerCase();
  if (/expired|invalid/.test(m) && /token|otp/.test(m)) return WRONG_CODE;
  if (/refresh token/.test(m)) return "Sua entrada venceu. Entre de novo.";
  if (/offline|internet|network|failed to fetch/.test(m)) return "Sem conexão com a internet.";
  return text;
}

// ── pieces of the card ─────────────────────────────────────────────────────

/** A pill inside the card, outlined while you type, red when it went wrong (View.authField). */
function AuthField(props: {
  value: string; onChange: (v: string) => void; placeholder: string; secure?: boolean; mono?: boolean; onEnter?: () => void;
  autoFocus?: boolean; error?: boolean; label?: string; onFocusChange?: (f: boolean) => void;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className={`auth-field${props.error ? " error" : ""}`}>
      <input type={props.secure && !show ? "password" : "text"} value={props.value} placeholder={props.placeholder} autoFocus={props.autoFocus} spellCheck={false}
        aria-label={props.label ?? props.placeholder} className={props.mono ? "mono" : ""} onChange={(e) => props.onChange(e.target.value)}
        onFocus={() => props.onFocusChange?.(true)} onBlur={() => props.onFocusChange?.(false)}
        onKeyDown={(e) => { if (e.key === "Enter" && props.onEnter) { e.preventDefault(); props.onEnter(); } }} />
      {props.secure && (
        <button type="button" className="auth-eye" aria-label={show ? "Esconder a senha" : "Mostrar a senha"} title={show ? "Esconder a senha" : "Mostrar a senha"} onClick={() => setShow(!show)}>
          <Icon name={show ? "eye.slash" : "eye"} size={15} color="var(--text-muted)" />
        </button>
      )}
    </div>
  );
}

/** The one big button of a sign-in or profile step (AuthPrimaryButton). Keeps its label for screen readers while busy. */
export function AuthPrimary({ children, enabled = true, busy, onClick }: { children: string; enabled?: boolean; busy?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="auth-primary" disabled={!enabled || busy} aria-label={busy ? `${children}, aguarde` : children} onClick={onClick}>
      <span style={{ opacity: busy ? 0 : 1 }}>{children}</span>
      {busy && <Spinner size={15} className="auth-primary-spin" />}
    </button>
  );
}

export const AuthLink = ({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) =>
  <button type="button" className="auth-link" disabled={disabled} onClick={onClick}>{children}</button>;
const Foot = ({ children }: { children: ReactNode }) => <div className="auth-foot">{children}</div>;

/** The real Google and GitHub logos (design/auth/assets). */
function ProviderLogo({ provider }: { provider: string }) {
  if (provider === "google") return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden>
      <path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

// ── the stage: title, the Bots peeking over the card, the card ─────────────

/** Where the Bots look: down at the field (or the photo), or up and away while you type a password. */
type Gaze = "field" | "away";
/** Who peeks over the card: the blue Bot; with two friends on the code; five on the profile. */
type Cast = "one" | "three" | "five";
type Member = { seed: string; scale: number; x: number; sink: number; look: { x: number; y: number } };

function members(cast: Cast, gaze: Gaze): Member[] {
  const hero: Member = { seed: "m:0:3", scale: 1, x: 0, sink: 0.36, look: gaze === "away" ? { x: 1, y: -0.9 } : { x: 0, y: 0.9 } };
  if (cast === "one") return [hero];
  if (cast === "three") return [
    { seed: "m:5:5", scale: 0.64, x: -0.37, sink: 0.2, look: { x: 0.5, y: 0.6 } },
    { seed: "m:3:4", scale: 0.64, x: 0.37, sink: 0.17, look: { x: -0.5, y: 0.6 } },
    hero,
  ];
  return [
    { seed: "m:1:1", scale: 0.62, x: -0.34, sink: 0.22, look: { x: 0.4, y: 0.7 } },
    { seed: "m:9:2", scale: 0.62, x: 0.34, sink: 0.22, look: { x: -0.4, y: 0.7 } },
    { seed: "m:5:5", scale: 0.75, x: -0.19, sink: 0.14, look: { x: 0.5, y: 0.6 } },
    { seed: "m:3:4", scale: 0.73, x: 0.19, sink: 0.14, look: { x: -0.5, y: 0.6 } },
    { seed: "m:0:3", scale: 1, x: 0, sink: 0.2, look: { x: 0, y: 0.9 } },
  ];
}

const ROOM = { w: 380, h: 110 };

/** The Bots behind the card, a third of them hidden behind its edge (AuthCastView). They look at the pointer while it moves over the screen. */
function AuthCast({ cast, gaze, pointer }: { cast: Cast; gaze: Gaze; pointer: { x: number; y: number } | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const list = members(cast, gaze);
  const sink = list[list.length - 1].sink;
  const hero = Math.min(cast === "five" ? 130 : 160, ROOM.h / (1 - sink), ROOM.w * 0.5);
  const box = ref.current?.getBoundingClientRect();
  const look = (m: Member, size: number) => {
    if (!pointer || gaze === "away" || !box) return m.look;
    const cx = box.left + box.width / 2 + m.x * ROOM.w, cy = box.bottom + size * m.sink - size / 2;
    const dx = pointer.x - cx, dy = pointer.y - cy, d = Math.hypot(dx, dy);
    if (d <= 1) return { x: 0, y: 0 };
    const reach = Math.min(1, d / (size * 1.2));
    return { x: (dx / d) * reach, y: (dy / d) * reach };
  };
  return (
    <div ref={ref} className="auth-cast" aria-hidden>
      {list.map((m) => {
        const size = hero * m.scale;
        return (
          <div key={m.seed} className="auth-cast-member" style={{ width: size, height: size, transform: `translate(calc(-50% + ${m.x * ROOM.w}px), ${size * m.sink}px)` }}>
            <Mascot seed={m.seed} size={size} blinks looking={look(m, size)} />
          </div>
        );
      })}
    </div>
  );
}

export function AuthStage({ title, subtitle, cast = "one", gaze = "field", children }: { title: string; subtitle: ReactNode; cast?: Cast; gaze?: Gaze; children: ReactNode }) {
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const lastMove = useRef(0);
  const letGoTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(letGoTimer.current), []);
  // A moment after the pointer leaves, the eyes go back to the field.
  const letGo = () => { const at = lastMove.current; clearTimeout(letGoTimer.current); letGoTimer.current = setTimeout(() => { if (lastMove.current === at) setPointer(null); }, 1200); };
  return (
    <div className="auth-page" onMouseMove={(e) => { lastMove.current = Date.now(); setPointer({ x: e.clientX, y: e.clientY }); }} onMouseLeave={letGo}>
      <div className="gate-drag drag" />
      <div className="auth-column">
        <div className="auth-head" role="heading" aria-level={1}>
          <div className="auth-title">{title}</div>
          <div className="auth-subtitle">{subtitle}</div>
        </div>
        <AuthCast cast={cast} gaze={gaze} pointer={pointer} />
        <div className="auth-card">
          <div className="auth-glint" aria-hidden />
          {children}
        </div>
      </div>
    </div>
  );
}

/** One box of the e-mail code: the digit (it hops in), or the blinking line where the next one goes. While checking they make a wave. */
function CodeSlot({ digit, current, index, checking }: { digit: string | null; current: boolean; index: number; checking: boolean }) {
  return (
    <span className={`code-slot${current ? " current" : ""}${checking ? " checking" : ""}`} style={{ animationDelay: checking ? `${45 * index}ms` : undefined }}>
      {digit ? <span key={digit + index} className="code-digit">{digit}</span> : current ? <span className="code-caret" /> : null}
    </span>
  );
}

// ── Entrar ─────────────────────────────────────────────────────────────────

type Step = "email" | "code";
/** The central point's code: 6 digits, in two groups of 3 (SignInScreen.codeLength). */
export const CODE_LENGTH = 6;

/**
 * Signing in at the central point (central/; SignInScreen.swift, 14/11): Google or GitHub, or your e-mail and then the
 * 6-digit code sent to it (it can be pasted, "Colar" does it). The first time, the same code makes the account (Alex,
 * 23/10). No password and no e-mail link any more. `preview`: the demo's look at the code step (BOTS_DEMO_ROUTE).
 */
export function SignInScreen({ preview }: { preview?: "code" | "error" } = {}) {
  const linkError = useApp((s) => s.linkError);
  const [step, setStep] = useState<Step>(preview ? "code" : "email");
  const [email, setEmail] = useState(pref("lastEmail") || (preview ? "pedro@exemplo.com" : ""));
  const [code, setCode] = useState(preview === "error" ? "482193" : preview === "code" ? "4821" : "");
  const [codeFocused, setCodeFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(preview === "error" ? WRONG_CODE : null);
  /** Google and GitHub: only the ones turned on at the central point (its /auth/v1/settings). */
  const [providers, setProviders] = useState<string[]>([]);
  const [resendAt, setResendAt] = useState(preview === "code" ? Date.now() + 42_000 : 0);
  const [now, setNow] = useState(Date.now());
  /** A wrong code: the boxes shake once. */
  const [shakes, setShakes] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);
  useEffect(() => { void native.central.providers().then(setProviders).catch(() => {}); }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { if (step === "code") codeInput.current?.focus(); }, [step]);

  const cleanEmail = email.trim().toLowerCase();
  const valid = cleanEmail.includes("@") && (cleanEmail.split("@").pop() ?? "").includes(".");
  const looksRight = (t: string) => t.replace(/\D/g, "").length >= CODE_LENGTH;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(say(e)); if (step === "code") setShakes((n) => n + 1); } finally { setBusy(false); }
  };
  /** Continuar: the code, for everyone (it signs in, or makes the account). */
  const sendCode = () => { if (valid) void run(async () => {
    setPref("lastEmail", email.trim());
    await native.central.sendCode(cleanEmail);
    setStep("code"); setCode(""); setResendAt(Date.now() + 60_000);
  }); };
  // One check at a time (busy is stale between keystrokes), and a full code is tried on its own only once.
  const checking = useRef(false);
  const autoTried = useRef("");
  const verify = (text = code) => {
    if (!looksRight(text) || checking.current || preview) return;
    checking.current = true;
    void run(async () => { await native.central.verify(cleanEmail, text.replace(/\D/g, "").slice(0, CODE_LENGTH)); useApp.setState({ linkError: null }); await connect(); })
      .finally(() => { checking.current = false; });
  };
  const oauth = (p: string) => void run(async () => { await native.central.oauth(p as "google" | "github"); });
  const changeEmail = () => { setStep("email"); setCode(""); setError(null); };
  const typeCode = (v: string) => {
    const t = v.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(t);
    if (t.length === CODE_LENGTH && t !== autoTried.current) { autoTried.current = t; verify(t); }
  };
  const paste = async () => {
    const t = (await native.files.clipboardRead()).trim();
    if (!t) { setError("Não há nada copiado. Copie o código do e-mail e toque em Colar."); return; }
    const v = t.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(v); if (looksRight(v)) { autoTried.current = v; verify(v); }
  };

  const problems = (
    <>
      {linkError && !error && <div className="auth-problem">{linkError}</div>}
      {error && <div className="auth-problem">{error}</div>}
    </>
  );
  const title = step === "email" ? "Entrar no Bots" : `Confira seu e${NBH}mail`;
  const subtitle = step === "email" ? (Date.now() < SERVER_MOVE_NOTICE_ENDS
      ? <>Agora suas conversas moram neste {HOST}. Entre de novo: seus Bots continuam{"\u00A0"}aqui.</>
      : <>Seus Bots trabalham neste {HOST}.<br />Entre para falar com{"\u00A0"}eles.</>)
    : <>Mandamos um código para <b className="auth-strong">{cleanEmail}</b>.</>;
  const digits = code.replace(/\D/g, "").slice(0, CODE_LENGTH).split("");
  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));

  return (
    <AuthStage title={title} subtitle={subtitle} cast={step === "code" ? "three" : "one"}>
      {step === "email" && (
        <>
          {providers.length > 0 && (
            <>
              {providers.map((p) => (
                <button key={p} type="button" className="auth-provider" disabled={busy} onClick={() => oauth(p)}>
                  <ProviderLogo provider={p} />
                  <span>{p === "google" ? "Continuar com Google" : "Continuar com GitHub"}</span>
                </button>
              ))}
              <div className="auth-or" aria-hidden><span />ou<span /></div>
            </>
          )}
          <AuthField value={email} onChange={setEmail} placeholder={`Seu e${NBH}mail`} label="E-mail" autoFocus onEnter={sendCode} />
          {problems}
          {/* Says what the button does (Alex, 31/10). The same code makes the account the first time (Alex, 23/10). */}
          <AuthPrimary enabled={valid} busy={busy} onClick={sendCode}>{`Receber código por e${NBH}mail`}</AuthPrimary>
        </>
      )}
      {step === "code" && (
        <>
          {/* As many boxes as the e-mail's code has digits, in two groups; a hidden field takes the typing. */}
          <div className="code-row" onClick={() => codeInput.current?.focus()}>
            <input ref={codeInput} className="code-input" value={code} aria-label="Código do e-mail" autoComplete="one-time-code" inputMode="numeric" spellCheck={false}
              onChange={(e) => typeCode(e.target.value)} onFocus={() => setCodeFocused(true)} onBlur={() => setCodeFocused(false)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); verify(); } }} />
            <div key={shakes} className={`code-groups${shakes ? " shake" : ""}`} aria-hidden>
              {[0, CODE_LENGTH / 2].map((from) => (
                <div key={from} className="code-group">
                  {Array.from({ length: CODE_LENGTH / 2 }, (_, k) => from + k).map((i) => (
                    <CodeSlot key={i} index={i} digit={digits[i] ?? null} current={codeFocused && i === digits.length} checking={busy && digits.length >= CODE_LENGTH} />
                  ))}
                </div>
              ))}
            </div>
          </div>
          {problems}
          <AuthPrimary enabled={looksRight(code)} busy={busy} onClick={() => verify()}>Entrar</AuthPrimary>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <AuthLink onClick={changeEmail}>{`Trocar e${NBH}mail`}</AuthLink>
            <AuthLink onClick={() => void paste()}>Colar</AuthLink>
            <AuthLink disabled={wait > 0 || busy} onClick={sendCode}>{wait > 0 ? `Reenviar em ${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, "0")}` : `Reenviar o e${NBH}mail`}</AuthLink>
          </div>
          <Foot>Não chegou? Veja o spam.</Foot>
        </>
      )}
    </AuthStage>
  );
}

// ── the other gates (unchanged on the Mac) ─────────────────────────────────

function Gate({ children, mascot = "m:7:3" }: { children: ReactNode; mascot?: string }) {
  return (
    <div className="gate">
      <div className="gate-drag drag" />
      <div className="gate-col">
        <Mascot seed={mascot} size={84} follow={{ near: 320 }} blinks />
        {children}
      </div>
    </div>
  );
}

export function EncryptionKeyScreen() {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  // No code needed: the iPhone, already open, sends the key to this screen's QR (KeyHandoff), like the Mac's.
  const [qr, setQr] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [startingOver, setStartingOver] = useState(false);
  const [startOverFailed, setStartOverFailed] = useState<string | null>(null);
  useEffect(() => {
    let stop: (() => void) | null = null, live = true;
    void (async () => {
      const r = await handoffRequest();
      const url = await QRCode.toDataURL(r.qr, { errorCorrectionLevel: "M", margin: 0, width: 200 });
      if (!live) return;
      setQr(url);
      stop = await useApp.getState().db!.onKeyHandoff(r.id, (sealed) => {
        void openHandoff(sealed, r.priv).then((raw) => { if (raw) void useKey(raw); });
      });
      if (!live) stop();
    })().catch(() => {});
    return () => { live = false; stop?.(); };
  }, []);
  const submit = async () => {
    setBusy(true); setWrong(false);
    const raw = await keyFromRecoveryCode(code);
    const ok = raw ? await useKey(raw) : false;
    setBusy(false);
    if (!ok) setWrong(true);
  };
  return (
    <div className="gate">
      <div className="gate-drag drag" />
      <div className="gate-col" style={{ maxWidth: 420 }}>
        <Icon name="lock.shield" size={44} color="var(--accent)" />
        <div className="t-display semibold" style={{ textAlign: "center" }}>Suas conversas estão protegidas</div>
        <div className="t-body muted" style={{ textAlign: "center" }}>Para abrir neste {HOST}, use o iPhone onde o Bots já está aberto.</div>
        {qr && <div className="e2e-qr"><img src={qr} width={200} height={200} alt="QR para destrancar com o iPhone" /></div>}
        <div className="t-small muted" style={{ textAlign: "center" }}>No iPhone, abra o Bots › Ajustes › Privacidade › Destrancar um computador e aponte a câmera para cá.</div>
        {!typing ? <Button variant="ghost" onClick={() => setTyping(true)}>Tenho um código de recuperação</Button> : <>
        <textarea className="field mono key-input" rows={3} value={code} placeholder="Código de recuperação" spellCheck={false} autoFocus
          onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (code.replace(/[\s-]/g, "").length >= 50) void submit(); } }} />
        {wrong && <div className="t-small danger">Esse código não abre esta conta. Confira as letras.</div>}
        <Button disabled={code.replace(/[\s-]/g, "").length < 50} loading={busy} onClick={() => void submit()}>{busy ? "Conferindo…" : "Usar este código"}</Button>
        </>}
        {/* Who kept no code and has no other device with the key ("muita gente não salvou", Alex 30/10). */}
        <Button variant="ghost" onClick={() => setStartingOver(true)}>Não tenho como destrancar</Button>
        {startOverFailed && <div className="t-small danger">{startOverFailed}</div>}
        <Button variant="ghost" onClick={() => void signOut()}>Sair desta conta</Button>
      </div>
      {startingOver && (
        <Confirm title="Começar com uma chave nova?" confirm="Começar de novo" destructive
          message="Use só se nenhum aparelho seu abre o Bots e você não tem o código. As conversas protegidas de antes deixam de poder ser lidas, aqui e pelos Bots. Seus Bots, rotinas, apps e a conta continuam, e os outros aparelhos pedem a chave nova pelo QR."
          onCancel={() => setStartingOver(false)}
          onConfirm={() => { setStartingOver(false); void startOverEncryption().catch((e) => setStartOverFailed(`Não deu: ${errorText(e)}`)); }} />
      )}
    </div>
  );
}

export function WaitingForAccessScreen() {
  const access = useApp((s) => s.access);
  const email = useApp((s) => s.email);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setInterval(() => void refreshAccess(), 15_000); return () => clearInterval(t); }, []);
  const denied = access === "denied";
  return (
    <div className="gate">
      <div className="gate-drag drag" />
      <div className="gate-col">
        <Mascot seed="m:0:4" size={72} blinks />
        <div className="t-display semibold" style={{ textAlign: "center" }}>{denied ? "Acesso não liberado" : "Seu acesso está em análise"}</div>
        <div className="t-body muted" style={{ textAlign: "center" }}>
          {denied ? "O Bots é só para convidados, e esta conta não foi aprovada. Se acha que é engano, fale com quem te mandou o app."
            : "O Bots é só para convidados. Seu pedido já chegou; assim que for aprovado, o app abre sozinho aqui."}
        </div>
        {email && <div className="t-small subtle">{email}</div>}
        {!denied && <Button loading={busy} onClick={async () => { setBusy(true); await refreshAccess(); setBusy(false); }}>{busy ? "Verificando…" : "Verificar agora"}</Button>}
        <Button variant="ghost" onClick={() => void signOut()}>Sair desta conta</Button>
      </div>
    </div>
  );
}

// ── Crie seu perfil ────────────────────────────────────────────────────────

const initialsOf = (name: string) => {
  const words = name.split(" ").filter((w) => /\p{L}/u.test(w[0] ?? ""));
  return [words[0], words.length > 1 ? words[words.length - 1] : undefined].filter(Boolean).map((w) => w![0]).join("").toUpperCase();
};

/** Photo + name, shared by "Crie seu perfil" and Ajustes → Editar perfil (ProfileFields). The photo is picked or dragged in. */
export function ProfileFields({ name, setName, photo, setPhoto, error, setError }: {
  name: string; setName: (v: string) => void; photo: string | null; setPhoto: (v: string | null) => void; error: string | null; setError: (v: string | null) => void;
}) {
  const [drag, setDrag] = useState(false);
  const [loading, setLoading] = useState(false);
  const load = async (path: string) => {
    setLoading(true);
    try { setPhoto(await native.files.imageDataURL(path, 256, "jpeg")); setError(null); } catch { setError("Não consegui abrir essa imagem. Tente outra."); }
    setLoading(false);
  };
  const pick = async () => { const [p] = await native.files.pickFiles({ images: true, message: "Escolha uma foto" }); if (p) void load(p); };
  const size = 80, initials = initialsOf(name);
  return (
    <div className="col" style={{ gap: 8, width: "100%" }}>
      <div className="col" style={{ gap: 8, alignItems: "center", paddingTop: 6 }}>
        <button type="button" className={`profile-photo${drag ? " drag-over" : ""}`} aria-label={photo ? "Trocar a foto" : "Escolher uma foto"} onClick={() => void pick()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) void load(window.bots.pathForFile(f)); }}>
          {photo ? <PersonAvatar name={name || "Você"} size={size} photo={photo} />
            : <span className="profile-disc" style={{ width: size, height: size, fontSize: size * 0.35 }}>
                {initials || <Icon name="person.fill" size={size * 0.38} color="rgba(242,242,242,0.8)" />}
              </span>}
          {loading && <span className="profile-loading"><Spinner size={18} /></span>}
          <span className="camera-badge" style={{ width: size / 3, height: size / 3 }}><Icon name="camera.fill" size={size / 3 * 0.45} weight="semibold" color="var(--text)" /></span>
        </button>
        <div className="row" style={{ gap: 12 }}>
          <AuthLink onClick={() => void pick()}>{photo ? "Trocar foto" : "Escolher foto"}</AuthLink>
          {photo && <button type="button" className="auth-link muted-link" onClick={() => setPhoto(null)}>Remover</button>}
        </div>
      </div>
      {error && <div className="auth-problem">{error}</div>}
      <div className="auth-label">Como os Bots vão te chamar?</div>
      <AuthField value={name} onChange={(v) => setName(v.slice(0, 60))} placeholder="Seu nome" label="Nome" />
    </div>
  );
}

/** Right after the first sign-in: your name and picture. "Agora não" skips it; the settings have the same fields later. */
export function ProfileSetupScreen() {
  const profile = useApp((s) => s.profile);
  const osName = useApp((s) => s.osUserName);
  const [name, setName] = useState(profile?.name || profile?.suggestedName || (osName && osName !== "Você" ? osName : ""));
  const [photo, setPhoto] = useState<string | null>(profile?.photo ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** You picked or removed a photo: the suggested one, if it arrives late, stays out. */
  const touched = useRef(false);
  useEffect(() => {
    // An https photo from Google/GitHub, brought in as a data URL like the Mac does.
    // Only a real image, and never over one you picked or removed meanwhile.
    if (photo || !profile?.suggestedPhoto) return;
    const ac = new AbortController();
    void fetch(profile.suggestedPhoto, { signal: ac.signal })
      .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); })
      .then((b) => { if (!b.type.startsWith("image/")) throw new Error(b.type); return new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(fr.error); fr.readAsDataURL(b); }); })
      .then((url) => { if (!ac.signal.aborted && !touched.current) setPhoto((p) => p ?? url); }).catch(() => {});
    return () => ac.abort();
  }, []);
  const choosePhoto = (p: string | null) => { touched.current = true; setPhoto(p); };
  const clean = name.trim();
  const ok = !!clean;
  const finish = async (skipping: boolean) => {
    setBusy(true); setError(null);
    try {
      await saveProfile({ name: skipping ? profile?.name ?? "" : clean, photo: skipping ? profile?.photo ?? null : photo, done: true });
    } catch (e) { setError(say(e)); } finally { setBusy(false); }
  };
  return (
    <AuthStage title="Crie seu perfil" subtitle="Seus Bots vão te chamar pelo nome." cast="five">
      <ProfileFields name={name} setName={setName} photo={photo} setPhoto={choosePhoto} error={null} setError={setError} />
      {error && <div className="auth-problem">{error}</div>}
      <AuthPrimary enabled={ok} busy={busy} onClick={() => void finish(false)}>Salvar perfil</AuthPrimary>
      <button type="button" className="auth-skip" disabled={busy} onClick={() => void finish(true)}>Agora não</button>
    </AuthStage>
  );
}

/** Back from Google or GitHub in the browser (bots-app://auth-callback?code=…, PKCE): the one-time code becomes the
 *  central session. Only while signed out: an old link changes nothing. */
export function installAuthLinks() {
  return on("app:open", async (url: string) => {
    if (!url.startsWith("bots-app://auth-callback")) return;
    if (useApp.getState().connection.kind !== "signedOut") return;
    try { await native.central.callback(url); useApp.setState({ linkError: null }); await connect(); }
    catch (e) {
      const said = errorText(e);
      useApp.setState({ linkError: /venceu|cancelad/i.test(said) ? said
        : `Essa entrada não funcionou aqui. Tente de novo pelo botão do Google ou do GitHub, ou receba um código por e${NBH}mail.` });
    }
  });
}
