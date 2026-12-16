// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The window while this PC's database is on its way (LocalServer.swift LocalStartScreen, local by default, 14/11):
// preparing, bringing the data home (with how far it got), the old server not answering, a backup to restore. In the
// sign-in's look (AuthStage), one decision at a time. store.openComputer moves the stage; its buttons call back there.
import { useEffect, useState } from "react";
import { useApp, signOut, restoreLocal, startLocalFresh, retryLocal, askPedroForData } from "../../lib/store.ts";
import { native, HOST, type BolsoBackup, type BolsoState } from "../../lib/native.ts";
import { stageTitle, stageSubtitle, tableLabel, backupWhen, askPedroText, type LocalStage } from "../../lib/localStart.ts";
import { Spinner } from "../../ui/kit.tsx";
import { AuthStage, AuthPrimary, AuthLink } from "./Gates.tsx";

/** `stage`: the demo's look at one stage (BOTS_DEMO_ROUTE=start:…); otherwise the store's. */
export function LocalStartScreen({ stage: shown }: { stage?: LocalStage } = {}) {
  const live = useApp((s) => s.localStage);
  const stage = shown ?? live;
  const [state, setState] = useState<BolsoState | null>(null);
  const [backups, setBackups] = useState<BolsoBackup[]>([]);
  const [picking, setPicking] = useState(false);
  /** "Pedir seus dados ao Alex": null until asked, then whether the note went. */
  const [asked, setAsked] = useState<boolean | null>(null);
  const email = useApp((s) => s.email);
  // Where it is (every second while the data comes home), the drive's name and this account's backups.
  useEffect(() => {
    let alive = true;
    const read = async () => {
      const st = await native.bolso.state().catch(() => null);
      if (!alive) return;
      if (st) setState(st);
      const me = shown ? null : await native.central.current().catch(() => null);
      const list = me ? await native.bolso.backups(me.id).catch(() => []) : stage.kind === "offerBackup" ? [stage.backup] : [];
      if (alive) setBackups(list);
    };
    void read();
    const t = stage.kind === "bringing" ? setInterval(() => void read(), 1000) : null;
    return () => { alive = false; if (t) clearInterval(t); };
  }, [stage.kind]);
  const drive = state?.backup.drive ?? null;
  const progress = state?.progress;

  const note = (text: string) => <div className="auth-note">{text}</div>;
  const secondary = (title: string, onClick: () => void) => <button type="button" className="auth-secondary" onClick={onClick}>{title}</button>;
  const waiting = (text: string) => <div className="auth-waiting"><Spinner size={14} />{text}</div>;
  const picker = picking && backups.length > 0 && (
    <div className="auth-pick" role="list" aria-label="Restaurar qual backup?">
      {backups.map((b) => <button key={b.file} type="button" role="listitem" onClick={() => { setPicking(false); void restoreLocal(b.file); }}>{backupWhen(b.at)}</button>)}
    </div>
  );

  let card;
  switch (stage.kind) {
    case "bringing":
      card = <>
        {progress && progress.server > 0 ? (
          <div className="auth-progress">
            <div className="auth-bar" role="progressbar" aria-valuemin={0} aria-valuemax={progress.server} aria-valuenow={Math.min(progress.here, progress.server)}>
              <span style={{ width: `${(100 * Math.min(progress.here, progress.server)) / progress.server}%` }} />
            </div>
            <div className="auth-progress-text">{`${tableLabel(progress.table)}: ${Math.min(progress.here, progress.server)} de ${progress.server}`}</div>
          </div>
        ) : waiting("Começando…")}
        {note(`Leva alguns minutos. Deixe o ${HOST} ligado até terminar.`)}
      </>;
      break;
    case "serverDown": case "serverClosed": {
      const newest = backups[0];
      card = <>
        {note(`Tente de novo daqui a pouco. Se não der, restaure o backup mais recente do seu ${drive ?? "iCloud Drive ou OneDrive"}.`)}
        {newest ? <>
          <AuthPrimary onClick={() => void restoreLocal(newest.file)}>Restaurar de um backup</AuthPrimary>
          {note(`O mais recente é de ${backupWhen(newest.at)}.`)}
          {backups.length > 1 && <div className="row"><AuthLink onClick={() => setPicking(!picking)}>Escolher outro backup</AuthLink></div>}
          {picker}
        </> : note(drive ? `Não há backup desta conta no ${drive} deste ${HOST}.` : `Este ${HOST} não tem iCloud Drive nem OneDrive com backups.`)}
        {secondary("Tentar de novo", retryLocal)}
        {/* The last way out: the old server's full copy is kept, and Alex sends it. */}
        {note(askPedroText(asked, email))}
        {asked == null && <div className="row"><AuthLink onClick={() => void askPedroForData().then(setAsked)}>Pedir seus dados ao Alex</AuthLink></div>}
      </>;
      break;
    }
    case "offerBackup":
      card = <>
        {note("Restaure para continuar de onde parou. Começar do zero deixa o backup onde está.")}
        <AuthPrimary onClick={() => void restoreLocal(stage.backup.file)}>Restaurar o backup</AuthPrimary>
        {secondary("Começar do zero", startLocalFresh)}
      </>;
      break;
    case "otherAccount":
      card = <>
        {note("Saia e entre com essa conta para ver os dados dela.")}
        {secondary("Sair", () => void signOut())}
      </>;
      break;
    case "failed":
      card = <>
        <div className="auth-problem">{stage.why}</div>
        <AuthPrimary onClick={retryLocal}>Tentar de novo</AuthPrimary>
        {!state?.active && backups.length > 0 && <div className="row"><AuthLink onClick={() => setPicking(!picking)}>Restaurar de um backup</AuthLink></div>}
        {picker}
      </>;
      break;
    default:
      card = waiting(stage.kind === "restoring" ? "Abrindo o backup…" : `Ligando o banco deste ${HOST}…`);
  }
  return <AuthStage title={stageTitle(stage, HOST)} subtitle={stageSubtitle(stage, HOST, drive)}>{card}</AuthStage>;
}
