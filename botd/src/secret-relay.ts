// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Connecting an app on the iPhone: the token (an app's login, or one you pasted) can't be used
// there, the Bots run on the Mac. The phone sends it here over your private channel
// ("secrets:<your id>", migration 29), sealed when encryption is on; botd puts it in the Mac's
// token file, the same one the Mac app writes, and answers so the phone knows it arrived.
import { checkFolders } from "./folder-access.ts";
import { defaultVault, loginHost, type LoginVault, type LoginMeta } from "./saved-logins.ts";
import { contactForPhone, updateContact, defaultContactVault, type Contact, type ContactVault } from "./contact-info.ts";
import { readOnePassword, setOnePassword, onePasswordStatus } from "./onepassword.ts";
import { readPay, setPay, spentThisMonth, paymentsPath } from "./payments.ts";
import { secretsPath, updateSecrets, readSecrets, connectorSpec } from "./connectors.ts";
import { checkApp, type Spec } from "./apps-proxy.ts";
import type { Channel } from "./screen-relay.ts";
import { deliverLogin, lateLogin } from "./site-login.ts";
import { answerKey, saveKey, deleteKey, keyList, savedKeys, KEY_NAME } from "./keys.ts";
import type { DataLayer, Message } from "./store.ts";
import { speakWhole, voiceText, BASE_TONE, type Speak } from "./voice.ts";

/** Adds (or replaces) one connector's secret in the token file: 0600, written whole, atomically. */
export function writeSecret(id: string, secret: string, path = secretsPath()) {
  updateSecrets((all) => { all[id] = secret.trim(); }, path);
}

/** A call's direct line (call-link.ts): where botd listens for it, or null when it can't. */
export type CallLines = { open(callId: string, key: string): Promise<{ port: number; hosts: string[] } | null>; close(callId: string): void };

/** A key card answered (keys.ts): where it is, and how its Bot is woken. */
export type KeyAnswers = { store: DataLayer; wake?: (botId: string, conversationId: string, trigger: Message) => void };

/** Updating an agent CLI with its own command (engine-updates.ts), asked from the app's Atualizar. */
export type EngineUpdater = { update(engineId: string, progress?: (pct: number) => void): Promise<{ ok: true } | { ok: false; why: string }> };

export function startSecretRelay(listen: (fn: (event: string, payload: Record<string, unknown>) => void) => Channel,
                                 open: (value: string) => string | null, path = secretsPath(), calls?: CallLines, updates?: EngineUpdater,
                                 speak: Speak = speakWhole, keys?: KeyAnswers, payPath = paymentsPath(),
                                 contactVault: () => ContactVault | null = defaultContactVault, loginVault: () => LoginVault | null = defaultVault) {
  const channel = listen((event, p) => {
    // Ajustes › 1Password (Mac or iPhone): on or off, who may use it, and whether op is ready on this Mac.
    if (event === "onepassword_get" || event === "onepassword_set") {
      const nonce = String(p.nonce ?? "");
      try {
        const s = event === "onepassword_set" ? setOnePassword(p as never) : readOnePassword();
        void onePasswordStatus().then((status) => channel.send("saved", { nonce, onepassword: { ...s, status } }));
      } catch (e) { void channel.send("failed", { nonce, why: `Não deu para guardar no Mac: ${(e as Error).message}` }); }
      return;
    }
    // Ajustes › Pagamentos (Mac or iPhone): the limits, who may pay, and what went out this month.
    if (event === "payments_get" || event === "payments_set") {
      const nonce = String(p.nonce ?? "");
      try {
        const pay = event === "payments_set" ? setPay(p as never, payPath) : readPay(payPath);
        void channel.send("saved", { nonce, payments: { enabled: pay.enabled, per_purchase: pay.per_purchase, per_month: pay.per_month, bots: pay.bots,
          month: spentThisMonth(pay), recent: pay.spent.slice(-20).reverse() } });
      } catch (e) { void channel.send("failed", { nonce, why: `Não deu para guardar no Mac: ${(e as Error).message}` }); }
      return;
    }
    // Ajustes › Pagamentos e logins › Contatos on the iPhone: the details stay in this Mac's Keychain; the
    // phone reads them without the CPF (its last digits only) and sends changes sealed (contact-info.ts).
    if (event === "contact_get" || event === "contact_set") {
      const nonce = String(p.nonce ?? "");
      const vault = contactVault();
      if (!vault) { void channel.send("failed", { nonce, why: "Os dados de contato ficam no Keychain de um Mac." }); return; }
      void (async () => {
        let c: Contact | null;
        if (event === "contact_set") {
          const raw = typeof p.value === "string" ? open(p.value) : null;
          let change: Record<string, unknown> | null = null;
          try { change = raw ? JSON.parse(raw) : null; } catch { change = null; }
          if (!change) { void channel.send("failed", { nonce, why: "Não deu para abrir o que o iPhone mandou (a chave é outra?)." }); return; }
          c = await updateContact(change, vault);
          if (!c) { void channel.send("failed", { nonce, why: "O Keychain do Mac não aceitou." }); return; }
        } else c = await vault.read();
        void channel.send("saved", { nonce, contact: contactForPhone(c) });
      })();
      return;
    }
    // Ajustes › Pagamentos e logins › Logins on the iPhone: the list (never a password), who may use one, a new
    // password (sealed), or Apagar. Everything stays in this Mac's Keychain (saved-logins.ts).
    if (event === "logins_list" || event === "logins_allow" || event === "logins_password" || event === "logins_delete") {
      const nonce = String(p.nonce ?? "");
      const vault = loginVault();
      if (!vault) { void channel.send("failed", { nonce, why: "Os logins ficam no Keychain de um Mac." }); return; }
      const shown = (m: LoginMeta) => ({ site: m.site, host: m.host, user: m.user, used_at: m.used_at, used_by: m.used_by, saved_at: m.saved_at, allowed: m.allowed });
      void (async () => {
        if (event !== "logins_list") {
          const host = loginHost(String(p.host ?? ""));
          const got = host ? await vault.find(host) : null;
          if (!got) { void channel.send("failed", { nonce, why: "Esse login não está mais no Mac." }); return; }
          let ok: boolean;
          if (event === "logins_delete") ok = await vault.remove(host);
          else if (event === "logins_allow") {
            const allowed = p.allowed === "all" ? "all" as const : Array.isArray(p.allowed) ? (p.allowed as unknown[]).map(String) : null;
            ok = allowed !== null && await vault.save({ ...got.meta, allowed }, got.password);
          } else {
            const pw = typeof p.value === "string" ? open(p.value) : null;
            ok = !!pw && await vault.save(got.meta, pw);
          }
          if (!ok) { void channel.send("failed", { nonce, why: "O Keychain do Mac não aceitou." }); return; }
        }
        void channel.send("saved", { nonce, logins: (await vault.list()).map(shown) });
      })();
      return;
    }
    // Preparar este Mac › Pastas do Mac: each protected folder's state, asked now, while you're there to answer
    // the Mac's question (folder-access.ts).
    if (event === "folders_check") {
      const nonce = String(p.nonce ?? "");
      void checkFolders().then((folders) => channel.send("saved", { nonce, folders }));
      return;
    }
    // Ajustes › Chaves (Mac or iPhone): the list (names and last 4), a new or changed key, or one deleted.
    if (event === "keys_list") { void channel.send("saved", { nonce: String(p.nonce ?? ""), keys: keyList(savedKeys(() => readSecrets(path))) }); return; }
    if ((event === "key_put" && typeof p.name === "string") || event === "key_delete") {
      const nonce = String(p.nonce ?? "");
      const name = String(p.name ?? "").trim().toUpperCase();
      if (!KEY_NAME.test(name)) { void channel.send("failed", { nonce, why: "Use maiúsculas, números e _ no nome (como ELEVENLABS_KEY)." }); return; }
      try {
        if (event === "key_delete") deleteKey(name, path);
        else {
          const value = typeof p.value === "string" ? open(p.value)?.trim() : null;
          if (!value || value.length < 4) { void channel.send("failed", { nonce, why: value ? "A chave parece curta demais." : "Não deu para abrir a chave neste Mac (a chave é outra?)." }); return; }
          saveKey(name, value, path);
        }
        void channel.send("saved", { nonce, keys: keyList(savedKeys(() => readSecrets(path))) });
      } catch (e) { void channel.send("failed", { nonce, why: `Não deu para guardar no Mac: ${(e as Error).message}` }); }
      return;
    }
    // A key card's Guardar (sealed value) or Agora não, from the Mac or the iPhone (Grok idea 3).
    if (event === "key_put") {
      const nonce = String(p.nonce ?? "");
      const id = typeof p.message_id === "string" && /^[0-9a-f-]{36}$/.test(p.message_id) ? p.message_id : null;
      if (!id || !keys) { void channel.send("failed", { nonce, why: "Pedido inválido." }); return; }
      const value = p.dismiss === true ? null : typeof p.value === "string" ? open(p.value) : null;
      if (p.dismiss !== true && !value) { void channel.send("failed", { nonce, why: "Não deu para abrir a chave neste Mac (a chave é outra?)." }); return; }
      try {
        const why = answerKey(keys.store, id, value, keys.wake, path);
        void channel.send(why ? "failed" : "saved", why ? { nonce, why } : { nonce, id });
      } catch (e) { void channel.send("failed", { nonce, why: `Não deu para guardar no Mac: ${(e as Error).message}` }); }
      return;
    }
    // "Ouvir" beside a voice in a call's settings (Mac or iPhone): one sentence in that voice and speed,
    // by the call's own engine, back as MP3 (Pessoa12's idea 1, Alex 22/10).
    if (event === "voice_preview") {
      const nonce = String(p.nonce ?? "");
      const voice = typeof p.voice === "string" && /^[a-z]{2}_[a-z]{2,20}$/.test(p.voice) ? p.voice : null;
      const text = typeof p.text === "string" ? p.text.trim().slice(0, 200) : "";
      const speed = Math.min(2, Math.max(0.5, Number(p.speed) || 1));
      if (!voice || !text) { void channel.send("failed", { nonce, why: "Pedido inválido." }); return; }
      void speak(voiceText(text, voice), voice, speed, BASE_TONE)
        .then((mp3) => channel.send("saved", { nonce, mp3: Buffer.from(mp3).toString("base64") }))
        .catch(() => channel.send("failed", { nonce, why: "A voz deste Mac não respondeu. Instale a voz local e tente de novo." }).catch(() => {}));
      return;
    }
    // Testar conexão on an app (Mac, iPhone or PC), and right after saving one: its server started here, as a Bot's turn
    // would, and its tools listed; the answer says how many, or why not (Pessoa3, 30/10).
    if (event === "app_check") {
      const nonce = String(p.nonce ?? "");
      const id = typeof p.id === "string" && /^[0-9a-f-]{36}$/.test(p.id) ? p.id : null;
      if (!id || !keys) { void channel.send("failed", { nonce, why: "Pedido inválido." }); return; }
      const { spec, name } = connectorSpec(keys.store, id, readSecrets(path));
      if (!spec) { void channel.send("saved", { nonce, id, ok: false, why: name ? "Falta o token deste app neste computador." : "Esse app não está mais conectado." }); return; }
      void checkApp(spec as Spec).then((r) => channel.send("saved", { nonce, id, ...r })).catch(() => {});
      return;
    }
    // Atualizar on an engine's update notice (Mac or iPhone): botd runs that CLI's own update.
    if (event === "engine_update") {
      const nonce = String(p.nonce ?? "");
      const engine = typeof p.engine === "string" && /^cli:[a-z-]{2,20}$/.test(p.engine) ? p.engine : null;
      if (!engine || !updates) { void channel.send("failed", { nonce, why: engine ? "Este Mac ainda não atualiza motores." : "Pedido inválido." }); return; }
      // The percentage the CLI prints goes to the app as it comes (at most a few times a second).
      let sentAt = 0;
      const progress = (pct: number) => {
        if (pct < 100 && Date.now() - sentAt < 250) return;
        sentAt = Date.now();
        void channel.send("engine_progress", { nonce, engine, pct }).catch(() => {});
      };
      void updates.update(engine, progress).then((r) => channel.send(r.ok ? "saved" : "failed", r.ok ? { nonce, engine } : { nonce, why: r.why })).catch(() => {});
      return;
    }
    // A call asks for its direct line on the same Wi-Fi with a key just for it: the key came only over
    // this private channel; the answer says where to connect.
    if (event === "call_line" || event === "call_unlink") {
      const nonce = String(p.nonce ?? "");
      const callId = typeof p.call_id === "string" ? p.call_id : "";
      if (!calls) { void channel.send("failed", { nonce, why: "Sem linha direta neste Mac." }); return; }
      if (event === "call_unlink") { calls.close(callId); void channel.send("saved", { nonce }); return; }
      void calls.open(callId, typeof p.key === "string" ? p.key : "")
        .then((where) => channel.send(where ? "saved" : "failed", where ? { nonce, ...where } : { nonce, why: "Sem linha direta neste Mac." }))
        .catch(() => {});
      return;
    }
    // A sign-in card answered on a phone or the Mac: the values go straight to the waiting page fill.
    if (event === "login") {
      const nonce = String(p.nonce ?? "");
      const id = typeof p.message_id === "string" && /^[0-9a-f-]{36}$/.test(p.message_id) ? p.message_id : null;
      if (!id) { void channel.send("failed", { nonce, why: "Pedido inválido." }); return; }
      if (p.dismiss === true) { deliverLogin(id, null); void channel.send("saved", { nonce, id }); return; }
      const raw = typeof p.values === "string" ? open(p.values) : null;
      let values: Record<string, string> | null = null;
      try { values = raw ? JSON.parse(raw) : null; } catch { values = null; }
      if (!values) { void channel.send("failed", { nonce, why: "Não deu para abrir neste Mac (a chave é outra?)." }); return; }
      const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => typeof v === "string")) as Record<string, string>;
      if (deliverLogin(id, clean)) { void channel.send("saved", { nonce, id }); return; }
      // The card stopped waiting (the Bot's turn ended or was stopped): still filled into the page, the Bot woken.
      void (lateLogin.handle?.(id, clean) ?? Promise.resolve(false)).catch(() => false).then((ok) =>
        channel.send(ok ? "saved" : "failed", { nonce, id, ...(ok ? {} : { why: "Esse pedido já foi encerrado. Peça ao Bot para tentar entrar de novo." }) }));
      return;
    }
    if (event !== "put") return;
    const nonce = String(p.nonce ?? "");
    const id = typeof p.id === "string" && /^[0-9a-f-]{36}$/.test(p.id) ? p.id : null;
    const secret = typeof p.secret === "string" ? open(p.secret) : null;
    if (!id || !secret) { void channel.send("failed", { nonce, why: id ? "Não deu para abrir o token neste Mac (a chave é outra?)." : "Pedido inválido." }); return; }
    try { writeSecret(id, secret, path); void channel.send("saved", { nonce, id }); }
    catch (e) { void channel.send("failed", { nonce, why: `Não deu para guardar no Mac: ${(e as Error).message}` }); }
  });
  return channel;
}
