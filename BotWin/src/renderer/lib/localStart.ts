// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Where this PC's database is on its way to opening (LocalServer.swift LocalStage, local by default, Alex 14/11): the
// window shows it instead of the app until it's "none". The words of each stage, Mac → PC. store.openComputer moves it.
import type { BolsoBackup } from "./native.ts";

export type LocalStage =
  | { kind: "none" }
  /** botd starting, the database opening: "Preparando este PC". */
  | { kind: "starting" }
  /** "Trazendo seus dados" from the old server (progress in bolso/progresso.json). */
  | { kind: "bringing" }
  /** The old server didn't answer while the data was still there: say so, and offer a backup. */
  | { kind: "serverDown" }
  /** The old server answered but didn't open the account on this PC (a new PC: its device-session doesn't take the
   *  central sign-in yet). The same ways out as serverDown. */
  | { kind: "serverClosed" }
  /** A new PC (or one starting again) with a backup of this account in iCloud Drive or OneDrive. */
  | { kind: "offerBackup"; backup: BolsoBackup }
  | { kind: "restoring" }
  /** This PC's database is another account's. */
  | { kind: "otherAccount"; email: string }
  | { kind: "failed"; why: string };

export const NO_STAGE: LocalStage = { kind: "none" };
const NB = " ";

/** A backup's moment as the Mac says it (date abbreviated, time short). */
export const backupWhen = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "medium", timeStyle: "short" });
/** The cloud drive's name, or both when this PC has neither (the words still make sense). */
const driveName = (drive: string | null) => drive ?? "iCloud Drive ou OneDrive";

export function stageTitle(s: LocalStage, host: string): string {
  switch (s.kind) {
    case "bringing": return "Trazendo seus dados";
    case "serverDown": return "O servidor antigo não respondeu";
    case "serverClosed": return "O servidor antigo não abriu sua conta";
    case "offerBackup": return "Achamos um backup";
    case "restoring": return "Restaurando o backup";
    case "otherAccount": return `Este ${host} é de outra conta`;
    case "failed": return "Não deu para abrir";
    default: return `Preparando este ${host}`;
  }
}

export function stageSubtitle(s: LocalStage, host: string, drive: string | null): string {
  switch (s.kind) {
    case "bringing": return `Suas conversas, Bots e memórias passam a morar neste${NB}${host}.`;
    case "serverDown": return `Seus dados ainda estão lá e nada se perdeu. Ele só não respondeu${NB}agora.`;
    case "serverClosed": return `Seus dados continuam lá e nada se perdeu. Este ${host} só ainda não consegue buscá-los${NB}lá.`;
    case "offerBackup": return `Do seu ${driveName(drive)}, de ${backupWhen(s.backup.at)}.`;
    case "restoring": return `Suas conversas voltam para este${NB}${host}.`;
    case "otherAccount": return s.email ? `Os dados deste ${host} são de ${s.email}.` : `Os dados deste ${host} são de outra${NB}conta.`;
    case "failed": return "Nada foi apagado.";
    default: return `Suas conversas, Bots e memórias moram neste${NB}${host}.`;
  }
}

/** botd's answer to "Restaurar de um backup" (backup.ts restoreRequested), in words. */
export function restoreFailure(code: string | null | undefined, host: string, drive: string | null): string {
  switch (code) {
    case "no_key": return `Esse backup não abre com a chave deste ${host}. Abra o Bots num aparelho que já esteja com as suas conversas e tente de novo.`;
    case "missing": return `O arquivo do backup não está no ${driveName(drive)} deste ${host}. Espere ele terminar de baixar e tente de novo.`;
    case "not_this_account": return "Esse backup é de outra conta.";
    default: return `Não deu para restaurar o backup (${code || "erro desconhecido"}).`;
  }
}

/** The words for a table botd is bringing home. */
export function tableLabel(table: string): string {
  return ({ bots: "Bots", conversations: "Conversas", messages: "Mensagens", memories: "Memórias", files: "Arquivos",
    routines: "Rotinas", skills: "Habilidades", pages: "Páginas", storage: "Arquivos" } as Record<string, string>)[table] ?? "Outros dados";
}

/**
 * The way in for an account with no data on this PC yet (openComputer's first step, LocalServer.firstStep): a restore
 * asked for, the data coming home from the old server (`handOff`: this PC has no sign-in there, the central one opens
 * botd's), a backup to offer, or a new account starting empty. Someone from the old server whose data no computer
 * brought home yet is never a new account ("sem perder nada", 14/11).
 */
export type FirstStep = { kind: "restoring" } | { kind: "bringing"; handOff: boolean } | { kind: "offerBackup" } | { kind: "startFresh" };
export function firstStep(o: { restorePending: boolean; cameFromServer: boolean; home: { fromServer: boolean; moved: boolean } | null;
  newestBackup: BolsoBackup | null; skipBackupOffer: boolean }): FirstStep {
  if (o.restorePending) return { kind: "restoring" };
  if (o.cameFromServer) return { kind: "bringing", handOff: false };
  if (o.home?.fromServer && !o.home.moved) return { kind: "bringing", handOff: true };
  if (!o.skipBackupOffer && o.newestBackup) return { kind: "offerBackup" };
  return { kind: "startFresh" };
}

/** What the "Pedir seus dados ao Alex" line says: before asking, once it went, or when it didn't. */
export function askPedroText(asked: boolean | null, email: string | null): string {
  if (asked === true) return `Pedido enviado. O Alex tem a cópia completa do servidor antigo e manda para ${email || "o seu e-mail"}.`;
  if (asked === false) return `O pedido não saiu. Escreva para o Alex pelo site: a cópia completa do servidor antigo está guardada e ele${NB}manda.`;
  return `Se nada disso der certo, a cópia completa do servidor antigo está guardada e o Alex pode mandar para${NB}você.`;
}

/** The backup row's line about attachments left out by size (backup.ts: over 150 MB, or past 2 GB in all). */
export function skippedLine(skipped: number | undefined, host: string): string {
  if (!skipped) return "";
  return `${skipped === 1 ? "1 anexo ficou" : `${skipped} anexos ficaram`} de fora por tamanho (continua${skipped === 1 ? "" : "m"} neste${NB}${host}).`;
}

/** A restore that failed after it was asked (its answer is newer than the ask, with 2 s to spare). */
export const restoreFailed = (answer: { ok: boolean; at: string } | null, askedAt: number, pending: boolean) =>
  !!askedAt && !pending && !!answer && !answer.ok && Date.parse(answer.at) >= askedAt - 2000;
