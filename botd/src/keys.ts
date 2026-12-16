// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// API keys a Bot needs (ElevenLabs, a service's token…), typed by the user in a safe field and kept on
// the Mac, never in the chat (Grok Bot comparison, idea 3; Alex 22/10). The Bot only knows the key's
// NAME: it writes {{NAME}} in a command, botd puts the value in when it runs and takes it out of what
// comes back. They live in botd's token file (connector-secrets.json, 0600, written whole), under
// "key:NAME": the Keychain would have macOS ask botd for access on every read.
import { readSecrets, updateSecrets, secretsPath } from "./connectors.ts";
import type { DataLayer, Run, Bot, Message } from "./store.ts";

export const KEY_PREFIX = "key:";
/** ELEVENLABS_KEY, NOTION_TOKEN…: capitals, digits and _ . */
export const KEY_NAME = /^[A-Z][A-Z0-9_]{1,40}$/;

/** The saved keys, by name. */
export function savedKeys(read: () => Record<string, string> = () => readSecrets()): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(read())) if (k.startsWith(KEY_PREFIX) && v) out[k.slice(KEY_PREFIX.length)] = v;
  return out;
}

export function saveKey(name: string, value: string, path = secretsPath()) {
  if (!KEY_NAME.test(name)) throw new Error("bad key name");
  updateSecrets((all) => { all[KEY_PREFIX + name] = value.trim(); }, path);
}

export function deleteKey(name: string, path = secretsPath()) {
  updateSecrets((all) => { delete all[KEY_PREFIX + name]; }, path);
}

/** Ajustes › Chaves: the names and last 4 characters, never a whole value. */
export function keyList(keys: Record<string, string>): { name: string; last4: string }[] {
  return Object.entries(keys).map(([name, v]) => ({ name, last4: v.slice(-4) })).sort((a, b) => a.name.localeCompare(b.name));
}

/** {{NAME}} → its value, for running; the names it used, and the ones it asked for that aren't saved. */
export function withKeys(command: string, keys: Record<string, string>): { command: string; used: string[]; missing: string[] } {
  const used: string[] = [], missing: string[] = [];
  const out = command.replace(/\{\{([A-Z][A-Z0-9_]{1,40})\}\}/g, (all, name: string) => {
    if (keys[name] === undefined) { missing.push(name); return all; }
    used.push(name);
    return keys[name];
  });
  return { command: out, used, missing };
}

/** What a command printed, with every saved key's value replaced by «NAME» (an echo or a log can't leak it). */
export function redact(text: string, keys: Record<string, string>): string {
  let out = text;
  for (const [name, value] of Object.entries(keys).sort((a, b) => b[1].length - a[1].length)) {
    if (value.length >= 6) out = out.split(value).join(`«${name}»`);
  }
  return out;
}

/** request_key: the card with the safe field. The Bot hears the name to use, never a value. */
export function requestKey(store: DataLayer, run: Run, bot: Bot, input: { name?: unknown; why?: unknown; hint?: unknown }, keys = savedKeys()): string {
  const name = String(input.name ?? "").trim().toUpperCase();
  if (!KEY_NAME.test(name)) return "The key's name must be in capitals with _ (like ELEVENLABS_KEY).";
  if (keys[name]) return `${name} is already saved: use {{${name}}} in run_on_mac or computer_shell.`;
  const why = String(input.why ?? "").trim().slice(0, 300), hint = String(input.hint ?? "").trim().slice(0, 300);
  store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "widget",
    body: `Chave ${name}`, payload: { key_request: { name, why, hint, status: "pending" }, html: `<p>${bot.name} pediu a chave ${name}. Abra o Bots atualizado para guardar.</p>` },
    status: "done", client_id: null,
  } as never);
  return `Asked the user for ${name} on a safe card (it goes to the Mac, not the chat). End your turn now; when they've saved it you'll be told, and then use {{${name}}} in run_on_mac or computer_shell commands. Never ask them to paste it in the chat.`;
}

/** For the briefing: how keys work, and which are saved (names only). */
export function keysRule(keys = savedKeys()): string {
  const names = Object.keys(keys);
  return "API keys and tokens: never ask the user to paste one in the chat. Ask with request_key (name like ELEVENLABS_KEY, why, hint: where to find it); " +
    "they type it in a safe field and it stays on the Mac. Use a saved one as {{NAME}} inside run_on_mac or computer_shell: botd puts the value in only when it runs " +
    `and hides it from the output; you never see it.${names.length ? ` Saved keys: ${names.join(", ")}.` : ""}`;
}

/** The card answered (Guardar or Agora não, from the Mac or the iPhone over the private channel): the key
 *  goes in the token file, the card shows only its last 4, and a cue only the Bot reads wakes it to go on. */
export function answerKey(store: DataLayer, messageId: string, value: string | null, wake?: (botId: string, conversationId: string, trigger: Message) => void, path = secretsPath()): string | null {
  const card = store.get("messages", messageId);
  const req = (card?.payload as { key_request?: { name: string; why?: string; hint?: string; status: string } } | undefined)?.key_request;
  if (!card || !req) return "Esse pedido de chave não existe mais.";
  if (req.status !== "pending") return null;
  const v = value?.trim() ?? "";
  if (value !== null && v.length < 4) return "A chave parece curta demais.";
  if (value !== null) saveKey(req.name, v, path);
  const status = value === null ? "dismissed" : "saved";
  store.update("messages", card.id, { payload: { ...(card.payload ?? {}), key_request: { ...req, status, ...(value === null ? {} : { last4: v.slice(-4) }) } } } as never);
  if (wake && card.author_bot_id) {
    const cue = store.insert("messages", {
      conversation_id: card.conversation_id, author_kind: "system", author_bot_id: null, kind: "status",
      body: value === null ? `[O usuário preferiu não passar a chave ${req.name} agora. Siga sem ela, ou diga numa linha o que fica faltando.]`
        : `[O usuário guardou a chave ${req.name}. Use {{${req.name}}} nos comandos de run_on_mac ou computer_shell e continue o que estava fazendo. Não peça o valor nem tente mostrá-lo.]`,
      payload: { hidden: true, key_answer: card.id }, status: "done", client_id: null,
    } as never) as Message;
    wake(card.author_bot_id, card.conversation_id, cue);
  }
  return null;
}
