// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Bark (free on the App Store) gets the iPhone notices while the Bots app there has no push of its
// own (BarkSettings on the Mac): the key stays on this PC (botd sends), and without an encryption
// key the notice carries only who and what. The key/server/encrypt-key live in connector-secrets
// under "bark"; botd reads them. The test push goes out from here (main process, no CORS).

import { readSecrets as secrets, saveSecret } from "../files.ts";
import { handle } from "../ipc.ts";

type Config = { key: string; server?: string; encrypt_key?: string };

handle("bark", {
  config: (): Config | null => { try { return JSON.parse(secrets().bark) as Config; } catch { return null; } },
  on: () => !!secrets().bark,
  off: () => { saveSecret("bark", null); return true; },
  saveAndTest: async (c: Config): Promise<{ ok: boolean; message: string }> => {
    const key = c.key.trim();
    if (!key) return { ok: false, message: "A chave do dispositivo está vazia." };
    const config: Config = { key };
    if (c.server?.trim()) config.server = c.server.trim();
    // AES-128/192/256: the key must have 16, 24 or 32 characters, else the notice would go in plain text.
    const ek = c.encrypt_key?.trim() ?? "";
    if (ek && ![16, 24, 32].includes(ek.length)) return { ok: false, message: `A chave de encriptação precisa ter 16, 24 ou 32 caracteres (essa tem ${ek.length}).` };
    if (ek) config.encrypt_key = ek;
    saveSecret("bark", JSON.stringify(config));
    const base = (config.server ?? "https://api.day.app").replace(/\/+$/, "");
    try {
      const res = await fetch(`${base}/push`, {
        method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ device_key: key, title: "Bots", body: "Os avisos dos Bots vão chegar assim.", group: "Bots" }),
        signal: AbortSignal.timeout(15_000),
      });
      return res.ok ? { ok: true, message: "Salvo. Chegou o aviso no iPhone?" } : { ok: true, message: "Salvo, mas o Bark recusou o teste: confira a chave." };
    } catch (e) { return { ok: true, message: `Salvo, mas o teste falhou: ${e instanceof Error ? e.message : String(e)}` }; }
  },
});
