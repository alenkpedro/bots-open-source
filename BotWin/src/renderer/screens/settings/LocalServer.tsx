// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ajustes › Conta › Seus dados: the daily backup of this PC's database (LocalServer.swift LocalBackupRow). Local by
// default (14/11): the data always lives on this PC, so there's no switch to turn that on any more; the backup goes to
// iCloud for Windows or, without it, OneDrive (botd/src/bolso/backup.ts).
import { useEffect, useState } from "react";
import { native, HOST, type BolsoState } from "../../lib/native.ts";
import { SettingsToggleRow } from "../../ui/SettingsKit.tsx";
import { errorText } from "../../lib/store.ts";
import { backupWhen, skippedLine } from "../../lib/localStart.ts";

/** The backup row's words: off, nowhere to go, the last one, or the first one coming. */
export function backupDetail(b: BolsoState["backup"], host = HOST): string {
  if (!b.on) return `Desligado: se este ${host} se perder, as conversas vão junto.`;
  if (!b.drive) return "Entre no iCloud para Windows ou no OneDrive para o backup ter onde ficar.";
  // The attachments go too (backup.ts); past the limits the oldest stay out, and it's said here (LocalBackupRow).
  if (b.last) return [`Último: ${backupWhen(b.last)}.`, skippedLine(b.status?.skipped, host) || `Uma vez por dia, com os anexos, cifrado, os últimos 7 no seu ${b.drive}.`].join(" ");
  return `Uma vez por dia, com os anexos, cifrado com a sua chave, no seu ${b.drive}. O primeiro sai em instantes.`;
}

export function LocalBackupRow() {
  const [backup, setBackup] = useState<BolsoState["backup"] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const read = () => native.bolso.state().then((s) => setBackup(s.backup)).catch(() => {});
  useEffect(() => { void read(); }, []);
  if (!backup) return null;
  const toggle = async (on: boolean) => {
    setFailed(null);
    setBackup({ ...backup, on });
    await native.bolso.backup(on).catch((e: unknown) => setFailed(errorText(e)));
    await read();
  };
  return <SettingsToggleRow title="Backup" detail={failed ?? backupDetail(backup)} checked={backup.on} onChange={(v) => void toggle(v)} />;
}
