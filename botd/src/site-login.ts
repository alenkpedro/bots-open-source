// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Signing in without the Bot ever seeing the password, like the original's "Entrar no Discord":
// the Bot asks (request_login), the chat shows a card, you type the e-mail and password in the
// app, they come here over your private channel (sealed when encryption is on) and are typed
// straight into the page on the Bot's screen. Nothing is stored, nothing goes into the chat or
// the Bot's context; the Bot only learns that the page was filled.
import { chromium } from "playwright-core";
import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { backToWork } from "./store.ts";
import { screenOf, cdpPort, takeoverFile } from "./screens.ts";
import { shareSecrets } from "./browser-guard.ts";
import { shareLogins, requestTakeover } from "./takeover.ts";
import { onePasswordFor, onePasswordLogin } from "./onepassword.ts";
import { googleConnections } from "./google.ts";
import { defaultVault, loginHost, mayUse, type LoginVault, type LoginMeta } from "./saved-logins.ts";

// ── Entrar no site ou conectar o app (Iago, tela 2, 25/10) ──
// A sign-in on a site that also has an app in Conectar apps offers the app on top: one tap, it doesn't break
// when the site changes, and every Bot gets it. The id is the app's in the catalog (ConnectorCatalog.swift).
const SITE_APPS: Array<[RegExp, string, string]> = [
  [/(^|\.)(google\.com|gmail\.com|googleusercontent\.com)$/, "google", "Google"],
  [/(^|\.)notion\.(so|com)$/, "notion", "Notion"], [/(^|\.)trello\.com$/, "trello", "Trello"], [/(^|\.)linear\.app$/, "linear", "Linear"],
  [/(^|\.)stripe\.com$/, "stripe", "Stripe"], [/(^|\.)airtable\.com$/, "airtable", "Airtable"], [/(^|\.)figma\.com$/, "figma", "Figma"],
  [/(^|\.)monday\.com$/, "monday", "monday.com"], [/(^|\.)canva\.com$/, "canva", "Canva"], [/(^|\.)atlassian\.(net|com)$/, "atlassian", "Jira e Confluence"],
  [/(^|\.)todoist\.com$/, "todoist", "Todoist"], [/(^|\.)clickup\.com$/, "clickup", "ClickUp"], [/(^|\.)miro\.com$/, "miro", "Miro"],
  [/(^|\.)calendly\.com$/, "calendly", "Calendly"], [/(^|\.)gitlab\.com$/, "gitlab", "GitLab"], [/(^|\.)netlify\.(com|app)$/, "netlify", "Netlify"],
  [/(^|\.)mercadolivre\.com\.br$/, "mercado-livre", "Mercado Livre"], [/(^|\.)mercadopago\.com\.br$/, "mercado-pago", "Mercado Pago"],
  [/(^|\.)supabase\.com$/, "supabase", "Supabase"], [/(^|\.)sentry\.io$/, "sentry", "Sentry"], [/(^|\.)posthog\.com$/, "posthog", "PostHog"],
  [/(^|\.)intercom\.com$/, "intercom", "Intercom"], [/(^|\.)zapier\.com$/, "zapier", "Zapier"],
];
/** The app in Conectar apps for a site's address, or null (KaBuM!, a bank: the sign-in card as before). */
export function siteApp(host: string): { id: string; name: string } | null {
  const h = host.toLowerCase().replace(/^www\./, "");
  const hit = SITE_APPS.find(([re]) => re.test(h));
  return hit ? { id: hit[1], name: hit[2] } : null;
}
/**
 * The app's tools do what a sign-in on this address would be for. Google's are Gmail, Agenda and Drive (and Docs):
 * a sign-in for anything else of Google's (Flow, YouTube Studio, AI Studio, a second account) has no tool to stand in
 * for it, and refusing its card left the Bot telling the user to come type the password on its screen, then stopping
 * (Alex, 14/11: Theo and Flow).
 */
export function appCovers(id: string, host: string, url?: string): boolean {
  if (id !== "google") return true;
  const h = host.toLowerCase().replace(/^www\./, "");
  if (/(^|\.)(mail|calendar|drive|docs)\.google\.com$|(^|\.)gmail\.com$/.test(h)) return true;
  // accounts.google.com: covered only when it's signing into one of those (its continue= address says which).
  const next = url ? decodeURIComponent(url) : "";
  return /accounts\.google\.com/.test(h) && /continue=https?:\/\/(mail|calendar|drive|docs)\.google\.com/.test(next);
}

/** That app is connected for this Bot (Google through its own sign-in, the others as connectors). */
export function appConnected(store: DataLayer, id: string, botId?: string): boolean {
  if (id === "google") return googleConnections(store, undefined, botId).length > 0;
  return store.all("connectors").some((c) => (c.catalog_id === id || c.provider === id) && c.status === "connected");
}

export const LOGIN_WAIT_MS = 15 * 60_000;

/** What the card asks for: the account (e-mail, phone or user) and the password. */
export const LOGIN_FIELDS = [
  { key: "id", label: "E-mail ou telefone" },
  { key: "password", label: "Senha", secret: true },
];

type Values = Record<string, string>;
const waiting = new Map<string, (v: Values | null) => void>();

/** What a code card asks for: just the code (from an SMS, an e-mail or an authenticator app). */
export const CODE_FIELDS = [{ key: "code", label: "Código", code: true }];

/** Waits for the app's answer to a card (a sign-in, a code, Terminei / Pular): values, null (dismissed) or "timeout". */
export function cardAnswer(id: string, timeoutMs: number, signal?: AbortSignal): Promise<Values | null | "timeout"> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { waiting.delete(id); resolve("timeout"); }, timeoutMs);
    timer.unref?.();
    signal?.addEventListener("abort", () => { clearTimeout(timer); waiting.delete(id); resolve(null); }, { once: true });
    waiting.set(id, (v) => { clearTimeout(timer); resolve(v); });
  });
}

/** The relay hands in what you typed (or null: you dismissed the card). True when a card was waiting. */
export function deliverLogin(messageId: string, values: Values | null): boolean {
  const resolve = waiting.get(messageId);
  if (!resolve) return false;
  waiting.delete(messageId);
  resolve(values);
  return true;
}

/** A sign-in or code typed after its card stopped waiting (the Bot's turn was stopped or ended): the Agent
 *  sets this, the relay calls it instead of answering "já não está esperando" (Alex, 23/10: he typed the X
 *  code a little late and only got an error). */
export const lateLogin: { handle: ((id: string, values: Values) => Promise<boolean>) | null } = { handle: null };

/** Fills the page the card was for with what came late (the Bot never sees it), and wakes the Bot to carry on. */
export async function fillLate(store: DataLayer, id: string, values: Values, wake: (botId: string, conversationId: string, text: string) => void,
                               fill: typeof fillLogin = fillLogin, now = Date.now(), vault: LoginVault | null = defaultVault()): Promise<boolean> {
  const card = store.get("messages", id);
  const p = card?.payload as { login?: string; site?: string; host?: string; screen?: number; fields?: Array<{ key: string }> } | undefined;
  if (!card || !p?.login || !p.host || typeof p.screen !== "number" || ["sent", "escalated"].includes(p.login)) return false;
  if (now - Date.parse(card.created_at) > 30 * 60_000) return false;   // half an hour on, that page is long gone
  await shareSecrets(takeoverFile(p.screen), [values.password, values.code]).catch(() => 0);
  const { save: _save, ...typed } = values;
  const result = await fill(p.screen, p.host, typed).catch((e: Error) => e.message);
  if (result !== true) return false;
  store.update("messages", id, { payload: { ...card.payload, login: "sent" } } as never);
  await shareLogins(p.screen).catch(() => {});
  const code = p.fields?.some((f) => f.key === "code");
  if (!code && vault) {
    const bot = card.author_bot_id ? store.get("bots", card.author_bot_id) : undefined;
    await keepLogin(vault, values, p.site ?? p.host, p.host, bot ? { id: bot.id, name: bot.name } : null, now);
  }
  if (card.author_bot_id) wake(card.author_bot_id, card.conversation_id,
    `The user typed the ${p.site ?? p.host} ${code ? "code" : "sign-in"} after your request had stopped waiting, and it was put into the page (you never see it). ` +
    "Look at the screen: if you're in, carry on with what you were doing; if it still asks, call request_login again.");
  return true;
}

/** "discord.com" from "https://discord.com/login" or "Discord" (the site's own name). */
export function siteHost(site: string, url?: string): string {
  try { if (url) return new URL(url).hostname.replace(/^www\./, ""); } catch { /* a name, not a link */ }
  const s = site.trim().toLowerCase();
  return /\./.test(s) ? s.replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0] : `${s.replace(/\s+/g, "")}.com`;
}

/** A saved login typed in by botd on its own, per chat and site: asked again soon after, the saved one
 *  probably didn't work (a changed password), so that time the card shows instead of a loop of fills. */
const autoFilled = new Map<string, number>();
const AUTO_AGAIN_MS = 10 * 60_000;

/** "Salvar para a próxima" on: the login goes to Meus dados (the Keychain), tied to the site and the Bot that
 *  asked. Only a typed account and password, never a code, a QR or what came from 1Password. */
export async function keepLogin(vault: LoginVault, values: Values, site: string, host: string, bot: { id: string; name: string } | null, now = Date.now()): Promise<boolean> {
  if (values.save !== "1" || values.code !== undefined || !values.id?.trim() || !values.password) return false;
  const user = values.id.trim().slice(0, 200);
  const before = await vault.find(host).catch(() => null);
  const same = before?.meta.user === user ? before.meta : null;
  // Kept for the same account: who may use it stays as you set it in Meus dados (plus the Bot that just asked).
  const allowed: LoginMeta["allowed"] = !same || same.allowed === "all" ? "all" : bot && !same.allowed.includes(bot.id) ? [...same.allowed, bot.id] : same.allowed;
  const at = new Date(now).toISOString();
  return vault.save({
    site: site.slice(0, 60), host: loginHost(host), user, bot_id: bot?.id ?? null, bot_name: bot?.name ?? null,
    saved_at: same?.saved_at ?? at, used_at: at, used_by: bot?.name ?? null, used_by_id: bot?.id ?? null, allowed,
  }, values.password).catch(() => false);
}

/** The saved login for this site typed in with no card, when this Bot may use it. What the Bot hears, or null (show the card). */
async function useSaved(store: DataLayer, run: Run, bot: Bot, vault: LoginVault, name: string, host: string, screen: number,
                        fill: typeof fillLogin, now = Date.now()): Promise<string | null> {
  const key = `${run.conversation_id}|${loginHost(host)}`;
  if (now - (autoFilled.get(key) ?? 0) < AUTO_AGAIN_MS) return null;
  const saved = await vault.find(host).catch(() => null);
  if (!saved || !mayUse(saved.meta, bot.id)) return null;
  await shareSecrets(takeoverFile(screen), [saved.password]).catch(() => 0);
  const result = await fill(screen, host, { id: saved.meta.user, password: saved.password }).catch(() => false);
  if (result !== true) return null;   // couldn't fill it: the card, as before
  autoFilled.set(key, now);
  await vault.save({ ...saved.meta, used_at: new Date(now).toISOString(), used_by: bot.name, used_by_id: bot.id }, saved.password).catch(() => false);
  // A quiet line in the chat, with Meus dados as a link in the app; not a status: "trabalhando" stays as it is.
  store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "system", author_bot_id: null, kind: "status",
    body: `Usei seu login do ${saved.meta.site || name}`,
    payload: { used_login: { site: saved.meta.site || name, host: loginHost(host), bot_id: bot.id } }, status: "done", client_id: null,
  } as never);
  await shareLogins(screen).catch(() => {});
  return `The user's saved ${name} sign-in (Meus dados, on this Mac) was typed into the page and sent (you never see it). Look at the screen: ` +
    "if it asks for a verification code, call request_login again with code: true; if it says the password is wrong, call request_login again and the user will be asked. " +
    "When you're in, carry on without mentioning it. Never read or repeat what is in password fields.";
}

export async function requestLogin(store: DataLayer, run: Run, bot: Bot, site: string, url: string | undefined, signal?: AbortSignal,
                                   timeoutMs = LOGIN_WAIT_MS, fill: typeof fillLogin = fillLogin,
                                   opts: { code?: boolean; account?: string; qr?: boolean; connect?: import("./qr-login.ts").QrConnect; vault?: LoginVault | null } = {}): Promise<string> {
  const name = site.trim().slice(0, 60) || "o site";
  const host = siteHost(name, url);
  const screen = screenOf(bot.id);
  // A QR sign-in (WhatsApp Web…): the card shows the QR itself, or the phone-number option (qr-login.ts).
  if (!opts.code) {
    const { qrSiteFor, requestQrLogin } = await import("./qr-login.ts");
    const qr = qrSiteFor(host);
    if (qr) return requestQrLogin(store, run, bot, qr, signal, { timeoutMs, connect: opts.connect });
    if (opts.qr) return requestTakeover(store, run, bot, `Escaneie o QR code do ${name} na tela com o seu celular e toque em Terminei.`, signal, undefined, async () => null, { auth: true });
  }
  const fields = opts.code ? CODE_FIELDS : LOGIN_FIELDS;
  const app = opts.code ? null : siteApp(host);
  if (app && appConnected(store, app.id, bot.id) && appCovers(app.id, host, url)) {
    return `${app.name} is already connected in Conectar apps: use its tools instead of signing in through the browser.`;
  }
  // Saved in Meus dados for this site (and this Bot may use it): typed in with no card. Codes are never saved.
  const vault = opts.vault === undefined ? defaultVault() : opts.vault;
  if (!opts.code && vault) {
    const used = await useSaved(store, run, bot, vault, name, host, screen, fill);
    if (used) return used;
  }
  const card = store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status",
    body: opts.code ? `Código do ${name}` : `Entrar no ${name}`,
    // Pre-filled (like Grok Bot 0.71.2's forms): the account the Bot knows; the app adds the one you used last there.
    payload: { login: "waiting", site: name, host, screen, fields, ...(!opts.code && opts.account?.trim() ? { prefill: { id: opts.account.trim().slice(0, 200) } } : {}),
      // "Usar o 1Password" on the card: botd takes the login from 1Password on this Mac (onepassword.ts).
      ...(!opts.code && onePasswordFor(bot.id) ? { onepassword: true } : {}), ...(app ? { connector: app } : {}) },
    status: "done", client_id: null,
  } as never) as Message;
  store.update("runs", run.id, { status: "waiting_user" });
  let values = await cardAnswer(card.id, timeoutMs, signal);
  backToWork(store, run.id);
  const done = (state: string, extra: Record<string, unknown> = {}) =>
    store.update("messages", card.id, { payload: { login: state, site: name, host, screen, fields, ...extra } });
  // "Prefiro digitar na tela": the card becomes a takeover, on the Bot's own screen.
  const onScreen = async (why: string) => requestTakeover(store, run, bot, why, signal, undefined, async () => null, { auth: true });
  if (values === "timeout") { done("timeout"); return "Nobody filled the sign-in in time. Tell the user and stop here."; }
  if (values === null) { done("dismissed"); return "The user dismissed the sign-in. Don't try again unless they ask."; }
  if (values.connect && app) {
    // Conectar: the app's own connection runs in the app; this waits until it's there, then the Bot goes on with it.
    store.update("messages", card.id, { payload: { login: "connecting", site: name, host, screen, fields, connector: app } });
    store.update("runs", run.id, { status: "waiting_user" });
    const until = Date.now() + timeoutMs;
    while (Date.now() < until && !signal?.aborted && !appConnected(store, app.id, bot.id)) await new Promise((r) => setTimeout(r, 1500));
    backToWork(store, run.id);
    if (!appConnected(store, app.id, bot.id)) {
      done("timeout", { connector: app });
      return `${app.name} wasn't connected in time. Tell the user in one line; they can connect it in Conectar apps or sign in on the site.`;
    }
    // What it freed, in words ("Agenda, Gmail e Drive"), for the card's line.
    const words: Record<string, string> = { calendar: "Agenda", gmail: "Gmail", drive: "Drive" };
    const svc = app.id === "google" ? [...new Set(googleConnections(store, undefined, bot.id).flatMap((g) => g.services))].map((x) => words[x] ?? x) : [];
    const parts = svc.length > 1 ? `${svc.slice(0, -1).join(", ")} e ${svc.at(-1)}` : svc[0];
    done("connected", { connector: app, ...(parts ? { parts } : {}) });
    return `The user connected ${app.name} in Conectar apps. Use its tools from now on instead of the browser (they may show up on your next step); don't ask to sign in again.`;
  }
  if (values.browser_login) {
    // "Usar meu login do Chrome": the app carried that site's login from the user's browser into yours
    // (its browser restarted to take it). Nothing to type.
    done("sent", { via: "browser" });
    await shareLogins(screen).catch(() => {});
    return `The user brought their ${name} sign-in from their own browser into yours (it restarted to take it). Open ${url ?? host} again and check you're in; if it still asks, call request_login again.`;
  }
  if (values.onepassword) {
    // Asked here, never sent by the app: 1Password (Touch ID on the Mac) gives it straight to the page fill.
    const got = onePasswordFor(bot.id) ? await onePasswordLogin(host) : "o 1Password está desligado para este Bot";
    if (typeof got === "string") {
      done("failed", { why: got });
      return `1Password couldn't sign in (${got}), so the user was asked to do it on the screen. ` +
        await onScreen(`O 1Password não preencheu o ${name}: ${got}. Entre direto na tela e toque em Terminei.`);
    }
    values = got;
  }
  if (values.on_screen) {
    done("escalated");
    return onScreen(opts.code ? `Digite o código do ${name} direto na tela e toque em Terminei.` : `Entre no ${name} direto na tela e toque em Terminei.`);
  }
  // Before typing: the Bot's browser (browser-hold) hides the password or code wherever the page shows it
  // back (a snapshot reads a field's value, a password field's too). Never the account: that's no secret.
  await shareSecrets(takeoverFile(screen), [values.password, values.code]).catch(() => 0);
  const { save: _save, ...typed } = values;
  const result = await fill(screen, host, typed).catch((e: Error) => e.message);
  if (result !== true) {
    // Couldn't fill it: you sign in on the screen yourself (like the original's "Na tela").
    done("failed", { why: String(result).slice(0, 200) });
    return `Couldn't fill the page (${result}), so the user was asked to do it on the screen. ` +
      await onScreen(`Não consegui preencher o ${name}. Entre direto na tela e toque em Terminei.`);
  }
  done("sent");
  await shareLogins(screen).catch(() => {});
  if (!opts.code && vault) await keepLogin(vault, values, name, host, { id: bot.id, name: bot.name });
  return opts.code
    ? `The user's ${name} code was typed into the page (you never see it). Look at the screen; when you're in, say so in one line.`
    : `The user's ${name} account and password were typed into the page and sent (you never see them). Look at the screen: if it asks for a verification code, call request_login again with code: true; for a CAPTCHA, request_takeover. When you're in, say so in one line. Never read or repeat what is in password fields.`;
}

/** The sign-in page open on that screen's browser (a visible password field), or null. */
export async function signInPageOn(screen: number): Promise<{ site: string; host: string; url: string } | null> {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort(screen)}`, { timeout: 8_000 }).catch(() => null);
  if (!browser) return null;
  try {
    for (const page of browser.contexts().flatMap((c) => c.pages()).reverse()) {
      if (!/^https?:/.test(page.url())) continue;
      for (const l of await page.locator('input[type="password"]').all()) {
        if (!(await l.isVisible().catch(() => false))) continue;
        const host = new URL(page.url()).hostname.replace(/^www\./, "");
        const word = host.split(".").at(-2) ?? host;
        return { site: word.charAt(0).toUpperCase() + word.slice(1), host, url: page.url() };
      }
    }
    return null;
  } catch { return null; }
  finally { await browser.close().catch(() => {}); }
}

/** Types the values into the sign-in page open on that screen's browser and presses Enter. */
export async function fillLogin(screen: number, host: string, values: Values): Promise<true | string> {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort(screen)}`, { timeout: 15_000 });
  try {
    const pages = browser.contexts().flatMap((c) => c.pages());
    const page = pages.find((p) => { try { return new URL(p.url()).hostname.endsWith(host); } catch { return false; } }) ?? pages.at(-1);
    if (!page) return "no page is open in the browser";
    await page.bringToFront().catch(() => {});
    const visible = async (sel: string) => {
      for (const l of await page.locator(sel).all()) if (await l.isVisible().catch(() => false)) return l;
      return null;
    };
    if (values.code !== undefined) {
      // One box, or one box per digit (click the first and type: the page moves along).
      const one = await visible('input[autocomplete="one-time-code"], input[name*="code" i], input[name*="otp" i], input[name*="token" i], input[inputmode="numeric"], input[type="tel"], input[type="number"], input[type="text"]');
      if (!one) return "the page has no field for the code";
      const boxes = (await page.locator('input[maxlength="1"]').all()).length;
      if (boxes >= 4) { await one.click({ timeout: 10_000 }); await page.keyboard.type(values.code.replace(/\s+/g, ""), { delay: 60 }); }
      else { await one.fill(values.code.replace(/\s+/g, ""), { timeout: 10_000 }); await one.press("Enter").catch(() => {}); }
      return true;
    }
    const id = await visible('input[autocomplete="username"], input[type="email"], input[type="tel"], input[name*="email" i], input[name*="login" i], input[name*="user" i], input[type="text"]');
    const pw = await visible('input[type="password"]');
    if (!pw && !id) return "the page has no sign-in fields";
    if (id && values.id) await id.fill(values.id, { timeout: 10_000 });
    if (pw && values.password) await pw.fill(values.password, { timeout: 10_000 });
    await (pw ?? id)!.press("Enter").catch(() => {});
    return true;
  } finally {
    await browser.close().catch(() => {});   // over CDP this only disconnects; the browser stays
  }
}
