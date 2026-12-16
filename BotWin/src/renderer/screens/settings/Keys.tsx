// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ajustes › Habilidades › Chaves de serviços (KeysSettings.swift + BotKitUI KeysList.swift): the API keys the Bots
// use, asked from botd, which keeps them (keys.ts). Only names and the last 4 characters ever come back, with
// Trocar, Apagar and Nova chave.
import { useEffect, useState } from "react";
import { manageKeys, plainError } from "../../lib/store.ts";
import { cleanKeyName } from "../../lib/settingsExtra.ts";
import type { KeyEntry } from "../../lib/models.ts";
import { Button, CardButton, FloatingField } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { ConfirmSheet } from "../../ui/SettingsKit.tsx";
import { EmptyState, ErrorState, LoadingRows } from "../../ui/States.tsx";

export function KeysSettings() {
  const [keys, setKeys] = useState<KeyEntry[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  /** One request; the list comes back after it. Null when it went, or what went wrong. */
  const run = async (event: "keys_list" | "key_put" | "key_delete", name: string | null, value: string | null): Promise<string | null> => {
    try { setKeys(await manageKeys(event, name, value)); setFailure(null); return null; }
    catch (e) {
      const why = plainError(e);
      setKeys((k) => { if (!k) setFailure(why); return k; });
      return why;
    }
  };
  useEffect(() => { void run("keys_list", null, null); }, []);
  return <KeysList keys={keys} failure={failure} retry={() => { setFailure(null); void run("keys_list", null, null); }}
    save={(n, v) => run("key_put", n, v)} remove={(n) => run("key_delete", n, null)} />;
}

function KeysList({ keys, failure, retry, save, remove }: {
  keys: KeyEntry[] | null; failure: string | null; retry: () => void;
  save: (name: string, value: string) => Promise<string | null>; remove: (name: string) => Promise<string | null>;
}) {
  /** The key being changed ("" for a new one), null when no editor is open. */
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const open = (k: string) => { setEditing(k); setName(""); setValue(""); setError(null); };
  const clean = cleanKeyName(editing === "" ? name : editing ?? "");
  const ok = value.trim().length >= 4 && !!clean;
  const submit = async () => {
    if (!ok || working) return;
    setWorking(true); setError(null);
    const why = await save(clean, value.trim());
    setWorking(false); setError(why);
    if (!why) { setEditing(null); setValue(""); }
  };

  if (failure) return <ErrorState title="Não deu para ver as chaves" line={failure} retry={retry} />;
  if (!keys) return <LoadingRows count={3} avatar={false} />;
  const editor = (
    <div className="col" style={{ gap: 8, padding: 16 }}>
      {editing === "" ? <FloatingField label="Nome (como ELEVENLABS_KEY)" value={name} onChange={setName} mono autoFocus />
        : <div className="t-small semibold">Nova chave para {editing}</div>}
      <FloatingField label="Cole a chave aqui" value={value} onChange={setValue} secure mono autoFocus={editing !== ""} onEnter={() => void submit()} />
      {error && <div className="t-caption danger">{error}</div>}
      <div className="card-buttons">
        <CardButton variant="outline" disabled={working} onClick={() => { setEditing(null); setError(null); }}>Cancelar</CardButton>
        <CardButton variant="primary" disabled={!ok} loading={working} onClick={() => void submit()}>Guardar</CardButton>
      </div>
    </div>
  );
  return (
    <div className="col">
      {keys.length === 0 && editing === null && <EmptyState compact title="Nenhuma chave ainda" line="Quando um Bot precisar de uma, ele pede no chat. Ou guarde uma aqui." />}
      {keys.map((k) => (
        <div key={k.name} className="st-hair-below">
          {editing === k.name ? editor : (
            <div className="row" style={{ gap: 8, padding: "8px 16px", opacity: working ? 0.6 : 1 }}>
              <span className="st-key-dot"><Icon name="key.fill" size={12} weight="semibold" color="var(--warning)" /></span>
              <div className="col grow" style={{ gap: 1, minWidth: 0 }}>
                <span className="t-body medium one-line">{k.name}</span>
                <span className="t-small muted mono">····{k.last4}</span>
              </div>
              <Button size="sm" variant="secondary" disabled={working} onClick={() => open(k.name)}>Trocar</Button>
              <button type="button" className="st-icon-btn" aria-label={`Apagar ${k.name}`} disabled={working} onClick={() => setConfirmDelete(k.name)}>
                <Icon name="trash" size={13} color="var(--text-muted)" />
              </button>
            </div>
          )}
        </div>
      ))}
      {editing === "" ? editor : (
        <button type="button" className="st-add-row" onClick={() => open("")}>
          <Icon name="plus" size={13} weight="semibold" /> Nova chave
        </button>
      )}
      {confirmDelete && (
        <ConfirmSheet symbol="trash" title={`Apagar a chave ${confirmDelete}?`} message="Os Bots que usam essa chave vão pedir de novo quando precisarem."
          action="Apagar" onCancel={() => setConfirmDelete(null)}
          onConfirm={() => { const n = confirmDelete; setConfirmDelete(null); setWorking(true); void remove(n).then((why) => { setWorking(false); setError(why); }); }} />
      )}
    </div>
  );
}
