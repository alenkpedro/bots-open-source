// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ajustes › Conta windows: ProfileEditSheet (Profile.swift), with the header and buttons of
// every Ajustes window (SettingsKit ModalSheet), and AccessRequestsList (AccessViews.swift).
import { useEffect, useState } from "react";
import { useApp, decideAccess, refreshAccess, saveProfile } from "../../lib/store.ts";
import { Button } from "../../ui/kit.tsx";
import { ModalSheet, ModalButtons } from "../../ui/SettingsKit.tsx";
import { ProfileFields } from "../onboarding/Gates.tsx";
import { relative } from "../../lib/text.ts";
import "./settings.css";

/** "Seu perfil": name and photo, as on the first launch. */
export function ProfileEditSheet({ onClose }: { onClose: () => void }) {
  const profile = useApp((s) => s.profile);
  const [name, setName] = useState(profile?.name ?? "");
  const [photo, setPhoto] = useState<string | null>(profile?.photo ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = name !== (profile?.name ?? "") || photo !== (profile?.photo ?? null);
  const canSave = name.trim() !== "" && changed && !busy;

  const save = async () => {
    if (!canSave) return;
    setBusy(true); setError(null);
    const before = useApp.getState().lastError;
    await saveProfile({ name: name.trim(), photo, done: true });
    const after = useApp.getState().lastError;
    setBusy(false);
    // saveProfile reports failures through the banner; here they belong under the fields.
    if (after && after !== before) { useApp.setState({ lastError: before }); setError(after); return; }
    onClose();
  };

  return (
    <ModalSheet symbol="person.crop.circle" tint="var(--accent)" title="Seu perfil" subtitle="Como os Bots e as pessoas dos grupos veem você." onClose={onClose}
      footer={<ModalButtons action="Salvar" enabled={canSave} busy={busy} onCancel={onClose} onAction={() => void save()} />}>
      <div className="col" style={{ gap: 16, alignItems: "center" }}>
        <ProfileFields name={name} setName={setName} photo={photo} setPhoto={setPhoto} error={error} setError={setError} />
      </div>
    </ModalSheet>
  );
}

/** For the admin: who signed up and is waiting, with Aprovar / Recusar. */
export function AccessRequestsList() {
  const requests = useApp((s) => s.accessRequests);
  useEffect(() => { void refreshAccess().catch(() => {}); }, []);
  return (
    <div className="col" style={{ gap: 8 }}>
      {requests.length === 0 && (
        <div className="t-small muted">Ninguém esperando. Quando alguém criar uma conta, aparece aqui para você aprovar.</div>
      )}
      {requests.map((r) => {
        const hasName = !!r.name;
        const detail = [hasName ? r.email : null, r.status === "denied" ? "recusado" : `pediu ${relative(r.requestedAt)}`].filter(Boolean).join(" · ");
        return (
          <div key={r.id} className="row" style={{ gap: 8 }}>
            <div className="grow col" style={{ gap: 2 }}>
              <div className="t-body medium one-line">{hasName ? r.name : r.email ?? "Sem e-mail"}</div>
              <div className="t-small muted one-line">{detail}</div>
            </div>
            {r.status !== "denied" && <Button size="sm" variant="ghost" onClick={() => void decideAccess(r, false)}>Recusar</Button>}
            <Button size="sm" variant="primary" onClick={() => void decideAccess(r, true)}>Aprovar</Button>
          </div>
        );
      })}
    </div>
  );
}
