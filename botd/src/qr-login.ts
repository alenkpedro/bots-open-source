// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Signing in by QR code (WhatsApp Web now; Telegram Web or Discord later, one adapter each) without
// opening the whole screen: the Bot calls request_login with qr: true (or botd spots the QR page on
// its own), and the chat shows a card with just the QR, cropped from the Bot's page and refreshed
// as the site rotates it. On the iPhone you can't scan the phone you're holding, so the card offers
// "Entrar com número de telefone": the number comes over your private channel straight here, is
// typed into the page, and the site's pairing code goes back on the card. The number never reaches
// the Bot, the chat or a log. If anything on the page isn't where it should be, the card says so and
// offers the screen (request_takeover) instead of hanging.
//
// An adapter (QR_SITES) reads what its page shows in one go, with a function that runs in the page,
// so the tests read fixture pages with no browser.

import { chromium, type Page, type Browser } from "playwright-core";
import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { backToWork } from "./store.ts";
import { screenOf, cdpPort, takeoverFile } from "./screens.ts";
import { shareSecrets } from "./browser-guard.ts";
import { cardAnswer, LOGIN_WAIT_MS } from "./site-login.ts";
import { requestTakeover, shareLogins } from "./takeover.ts";

/** What a site's page shows right now. Elements botd may click are tagged data-bots-qr="<role>". */
export type QrState = {
  /** Signed in: the app itself is on screen (WhatsApp's chat list). */
  in: boolean;
  /** The QR's box on the page; `key` changes when the site rotates it ("" when the page doesn't say). */
  qr: { key: string; x: number; y: number; w: number; h: number } | null;
  /** The QR timed out and the page offers a new one (tagged "reload"). */
  reload: boolean;
  /** "Entrar com número de telefone" (tagged "phone-link"). */
  phoneLink: boolean;
  /** Back to the QR from the phone screens (tagged "qr-link"). */
  qrLink: boolean;
  /** The phone number field (tagged "phone-input"). */
  phoneInput: boolean;
  /** Its Avançar / Next (tagged "next"). */
  next: boolean;
  /** The pairing code the page shows, letters and digits only (8 for WhatsApp), or null. */
  code: string | null;
  /** The page refused the number. */
  error: boolean;
};

export type QrSite = {
  id: string;
  name: string;
  /** Where its sign-in page lives (a reload goes back here). */
  url: string;
  /** Hosts that are this site (a page or a site name is matched against them). */
  domains: string[];
  /** Words the page uses, in pt-BR and English (regular expressions, matched without case). */
  words: Record<string, string>;
  /** Runs IN the page (Playwright serializes it): no imports, no closures, only `words`. */
  read: (words: Record<string, string>) => QrState;
  /** What the card says under the QR. */
  scan: string;
  /** It links by phone number with a pairing code shown on the page; `steps` say where to type it. */
  phone?: { steps: string };
};

/**
 * WhatsApp Web. Its QR is a canvas inside a box whose data-ref is the QR's content (it changes every
 * ~20 s); "Entrar com número de telefone" leads to a number field and then to an 8-character code,
 * kept in data-link-code ("ABCD,EFGH") and shown one character per box. Signed in, the chat list
 * (#pane-side) is there. Each thing has a fallback in case WhatsApp renames one.
 */
function readWhatsApp(w: Record<string, string>): QrState {
  const all = (sel: string): Element[] => Array.from(document.querySelectorAll(sel));
  const shown = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const words = (el: Element) => (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
  const re = (k: string) => new RegExp(w[k], "i");
  const tag = (el: Element | undefined, role: string) => { if (el) el.setAttribute("data-bots-qr", role); return !!el; };
  for (const el of all("[data-bots-qr]")) el.removeAttribute("data-bots-qr");
  // The innermost visible element whose own words are exactly that (a container's words are longer).
  const said = (k: string, sel = "button, a, [role=button], div, span") => {
    const hits = all(sel).filter((el) => shown(el) && re(k).test(words(el)));
    return hits.find((el) => !hits.some((o) => o !== el && el.contains(o)));
  };

  const signedIn = all("#pane-side, [data-testid=chat-list]").some(shown)
    || all("[aria-label]").some((el) => shown(el) && re("chats").test(el.getAttribute("aria-label") || ""));

  // The QR: the box with a data-ref holding a canvas, else a canvas that says it's a QR.
  let qr: QrState["qr"] = null;
  const box = all("[data-ref]").find((el) => shown(el) && el.querySelector("canvas"));
  const canvas = (box ? box.querySelector("canvas") : null) || all("canvas").find((el) => shown(el) && re("scan").test(el.getAttribute("aria-label") || ""));
  if (canvas && shown(canvas)) {
    const r = canvas.getBoundingClientRect();
    qr = { key: box ? box.getAttribute("data-ref") || "" : "", x: r.x, y: r.y, w: r.width, h: r.height };
  }

  // The number field: the one that says it's for the phone, else the only text field on the page.
  const inputs = all("input").filter((el) => shown(el) && /^(text|tel|number|)$/.test(el.getAttribute("type") || ""));
  const phoneInput = inputs.find((el) => re("phoneField").test(el.getAttribute("aria-label") || el.getAttribute("placeholder") || "")) || (inputs.length === 1 ? inputs[0] : undefined);

  // The pairing code: data-link-code, else eight one-character boxes together, else the words near "Insira o código".
  let code: string | null = null;
  const linked = all("[data-link-code]").find(shown);
  const clean = (s: string) => s.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (linked && clean(linked.getAttribute("data-link-code") || "").length === 8) code = clean(linked.getAttribute("data-link-code") || "");
  if (!code) {
    const leaf = (el: Element) => el.children.length === 0 && /^[A-Za-z0-9]$/.test((el.textContent || "").trim());
    const holder = all("div, span").filter((el) => shown(el) && /^[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}$/.test((el.textContent || "").replace(/\s+/g, "")))
      .find((el) => Array.from(el.querySelectorAll("*")).filter(leaf).length === 8);
    if (holder) code = clean(holder.textContent || "");
  }
  if (!code && !signedIn && all("h1, h2, div, span").some((el) => shown(el) && re("codeTitle").test(words(el)))) {
    const m = /\b([A-Z0-9]{4})[-\s]?([A-Z0-9]{4})\b/.exec(document.body ? document.body.textContent || "" : "");
    if (m) code = m[1] + m[2];
  }

  return {
    in: signedIn,
    qr: signedIn ? null : qr,
    reload: tag(said("reload"), "reload"),
    phoneLink: tag(said("phoneLink"), "phone-link"),
    qrLink: tag(said("qrLink"), "qr-link"),
    phoneInput: tag(phoneInput, "phone-input"),
    next: tag(said("next", "button, [role=button], div, span"), "next"),
    code: signedIn ? null : code,
    error: !!said("badNumber", "div, span, p"),
  };
}

export const WHATSAPP: QrSite = {
  id: "whatsapp",
  name: "WhatsApp",
  url: "https://web.whatsapp.com/",
  domains: ["whatsapp.com"],
  words: {
    chats: "^(chat list|lista de conversas|conversas|chats)$",
    scan: "scan|escaneie|escanear|qr",
    reload: "^(click to reload qr code|reload qr code|clique para (re)?carregar o (código )?qr( code)?( novamente)?|recarregar (o )?(código )?qr( code)?)$",
    phoneLink: "^(link with phone number( instead)?|log ?in with phone number( instead)?|entrar com (o )?(número de )?telefone|conectar com (o )?(número de )?telefone|vincular com (o )?(número de )?telefone)$",
    qrLink: "^(link with qr code( instead)?|log ?in with qr code( instead)?|entrar com (o )?(código )?qr( code)?|conectar com (o )?(código )?qr( code)?)$",
    phoneField: "phone|telefone|número",
    next: "^(next|avançar|próximo|seguinte)$",
    codeTitle: "^(enter (the )?code on (your )?phone|insira o código no (seu )?celular|digite o código no (seu )?celular|insira o código|enter code)",
    badNumber: "^(invalid phone number\\.?|número de telefone inválido\\.?|o número de telefone .*inválido\\.?|this phone number is not valid\\.?)$",
  },
  read: readWhatsApp,
  scan: "No WhatsApp do celular: Aparelhos conectados › Conectar um aparelho, e aponte a câmera para este código.",
  phone: { steps: "No WhatsApp do celular: Aparelhos conectados › Conectar um aparelho › Conectar com número de telefone, e digite este código." },
};

/** Sites with a QR sign-in card. Telegram Web and Discord go here, one adapter each. */
export const QR_SITES: QrSite[] = [WHATSAPP];

/** The QR site a host or a site's name is (web.whatsapp.com, "WhatsApp"), or null. */
export function qrSiteFor(hostOrName: string): QrSite | null {
  const h = hostOrName.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
  return QR_SITES.find((s) => s.id === h.replace(/\s+/g, "") || s.domains.some((d) => h === d || h.endsWith(`.${d}`))) ?? null;
}

/** How botd works the page: one adapter's reads, the QR's picture, clicks and typing by tag. */
export type QrDriver = {
  read(): Promise<QrState>;
  /** A PNG data URL of just the QR (with its white margin), or null. */
  shot(box: NonNullable<QrState["qr"]>): Promise<string | null>;
  click(role: string): Promise<boolean>;
  /** Clears the tagged field and types. Never throws, and never says what it typed. */
  type(role: string, text: string): Promise<boolean>;
  /** A key on the tagged element (Enter on the number field). */
  press(role: string, key: string): Promise<boolean>;
  /** Back to the site's sign-in page (what was typed goes with it). */
  reload(): Promise<void>;
  close(): Promise<void>;
};
export type QrConnect = (screen: number, site: QrSite) => Promise<QrDriver>;

/** The page with that site open on the screen's browser (over its DevTools port, like fillLogin). */
export const cdpDriver: QrConnect = async (screen, site) => {
  const browser: Browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort(screen)}`, { timeout: 15_000 });
  const pages = browser.contexts().flatMap((c) => c.pages());
  const page: Page | undefined = pages.filter((p) => { try { return qrSiteFor(new URL(p.url()).hostname) === site; } catch { return false; } }).at(-1);
  if (!page) { await browser.close().catch(() => {}); throw new Error(`no ${site.name} page is open`); }
  await page.bringToFront().catch(() => {});
  const PAD = 12;   // the QR's quiet zone: a cropped QR without it doesn't scan
  return {
    read: () => page.evaluate(site.read, site.words),
    async shot(b) {
      const buf = await page.screenshot({ type: "png", scale: "css", animations: "disabled", timeout: 10_000,
        clip: { x: Math.max(0, b.x - PAD), y: Math.max(0, b.y - PAD), width: b.w + 2 * PAD, height: b.h + 2 * PAD } }).catch(() => null);
      // A few KB for a QR; anything much bigger isn't one (and would bloat the message row).
      return buf && buf.length < 80_000 ? `data:image/png;base64,${buf.toString("base64")}` : null;
    },
    click: (role) => page.locator(`[data-bots-qr="${role}"]`).first().click({ timeout: 8_000 }).then(() => true, () => false),
    async type(role, text) {
      try {
        await page.locator(`[data-bots-qr="${role}"]`).first().click({ timeout: 8_000 });
        await page.keyboard.press("ControlOrMeta+A");
        await page.keyboard.press("Backspace");
        await page.keyboard.type(text, { delay: 40 });
        return true;
      } catch { return false; }   // Playwright's error repeats what it typed: never passed on
    },
    press: (role, key) => page.locator(`[data-bots-qr="${role}"]`).first().press(key, { timeout: 8_000 }).then(() => true, () => false),
    reload: () => page.goto(site.url, { timeout: 20_000 }).then(() => {}, () => {}),
    close: () => browser.close().catch(() => {}),   // over CDP this only disconnects; the browser stays
  };
};

/** A known QR sign-in page open on that screen's browser (its QR or "Entrar com número de telefone" showing), or null. */
export async function qrPageOn(screen: number, connect: QrConnect = cdpDriver): Promise<QrSite | null> {
  for (const site of QR_SITES) {
    const d = await connect(screen, site).catch(() => null);
    if (!d) continue;
    try {
      const s = await d.read();
      if (!s.in && (s.qr || s.phoneLink || s.reload)) return site;
    } catch { /* not readable: not this one */ }
    finally { await d.close(); }
  }
  return null;
}

/** "+5511987654321" from what was typed on the card (spaces, dashes, parentheses), or null when it can't be a number. */
export function phoneNumber(typed: string): string | null {
  const digits = String(typed ?? "").replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
}

/** The pairing code as the card shows it: "K7Q2-M9XA". */
export const showCode = (code: string) => (code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

const WAITS = { noQr: 25_000, phoneLink: 20_000, code: 30_000, reloadEvery: 10_000, clickEvery: 4_000 };

/**
 * The QR sign-in card, from the Bot's request_login (qr: true) or a takeover asked on a QR page.
 * Returns when signed in, dismissed, handed to the screen, or nobody answered in time; a failure on
 * the page keeps the card open with "Prefiro assumir a tela", so it never hangs on a broken page.
 */
export async function requestQrLogin(store: DataLayer, run: Run, bot: Bot, site: QrSite, signal?: AbortSignal,
                                     opts: { timeoutMs?: number; connect?: QrConnect; pollMs?: number; waits?: Partial<typeof WAITS> } = {}): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? LOGIN_WAIT_MS, pollMs = opts.pollMs ?? 1_000, waits = { ...WAITS, ...opts.waits };
  const screen = screenOf(bot.id);
  // "phone_steps", never "steps": in the app a status with "steps" is the "fez N passos" line, and the card
  // came out blank (the WhatsApp card nobody saw, Alex and Pessoa10, 25/10).
  const base = { site: site.name, host: new URL(site.url).hostname, screen, qr_login: site.id, scan: site.scan, ...(site.phone ? { phone_steps: site.phone.steps } : {}) };
  const card = store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status", body: `Entrar no ${site.name}`,
    payload: { login: "waiting", ...base, stage: "starting" }, status: "done", client_id: null,
  } as never) as Message;
  store.update("runs", run.id, { status: "waiting_user" });
  // What the card shows, merged into its payload only when it changes (the QR: once per rotation).
  let shown: Record<string, unknown> = { stage: "starting" };
  const show = (p: Record<string, unknown>) => {
    const next = { ...shown, ...p };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    if (JSON.stringify(next) === JSON.stringify(shown)) return;
    shown = next;
    store.update("messages", card.id, { payload: { login: "waiting", ...base, ...shown } });
  };

  const deadline = Date.now() + timeoutMs;
  let driver: QrDriver | null = null;
  let mode: "qr" | "phone" | "failed" = "qr";
  let step: "open" | "type" | "next" | "code" | "wait" = "open";
  let number: string | null = null, typed = false;
  let lastKey: string | null = null, lastShot: string | null = null;
  let since = Date.now(), clicked = 0, reloaded = 0, misses = 0;
  const failedNow = () => mode === "failed";   // set inside fail(), which TypeScript's narrowing doesn't see
  const fail = (why: string) => { mode = "failed"; show({ stage: "failed", why, qr: undefined, code: undefined, number_error: undefined }); };
  const connect = async () => {
    driver = await (opts.connect ?? cdpDriver)(screen, site).catch(() => null);
    if (!driver) fail(`Não achei o ${site.name} aberto no navegador do Bot.`);
  };
  const toQr = () => { mode = "qr"; since = Date.now(); lastKey = null; lastShot = null; show({ stage: "qr", why: undefined, code: undefined, number_error: undefined }); };

  // The card's answers, one after another (a number, then maybe another one, then Dispensar…).
  let answer = cardAnswer(card.id, timeoutMs, signal);
  let outcome: "done" | "dismissed" | "timeout" | "screen" = "timeout";
  await connect();
  try {
    while (Date.now() < deadline && !signal?.aborted) {
      let tick: ReturnType<typeof setTimeout> | undefined;
      const got = await Promise.race([answer.then((v) => ({ v })), new Promise<null>((r) => { tick = setTimeout(() => r(null), pollMs); })]);
      clearTimeout(tick);
      if (got) {
        const v = got.v;
        if (v === "timeout") break;
        if (v === null) { outcome = "dismissed"; break; }
        if (v.on_screen) { outcome = "screen"; break; }
        answer = cardAnswer(card.id, Math.max(1, deadline - Date.now()), signal);
        if (v.retry) { if (!driver) await connect(); if (driver) { await (driver as QrDriver).reload(); misses = 0; toQr(); } continue; }
        if (v.qr && site.phone) {
          if (driver && mode === "phone") { if (!(await (driver as QrDriver).click("qr-link"))) await (driver as QrDriver).reload(); }
          if (driver) toQr();
          continue;
        }
        if (typeof v.phone === "string" && site.phone && driver) {
          number = phoneNumber(v.phone);
          if (!number) { show({ stage: "number", number_error: "Esse número não parece completo. Use o código do país, como +55 11 98765-4321." }); continue; }
          // A new number after a code was shown: a fresh start of the phone screens.
          if (mode === "phone" && (step === "code" || step === "next")) await (driver as QrDriver).reload();
          mode = "phone"; step = "open"; since = Date.now(); clicked = 0;
          show({ stage: "phone", qr: undefined, code: undefined, why: undefined, number_error: undefined });
          continue;
        }
        continue;
      }
      if (!driver) continue;   // failed to connect: only the card's answers now
      const d: QrDriver = driver;
      let st: QrState;
      try { st = await d.read(); misses = 0; }
      catch {
        if (++misses >= 5 && !failedNow()) fail(`Perdi a página do ${site.name} no navegador do Bot.`);
        continue;
      }
      if (st.in) { outcome = "done"; break; }
      const now = Date.now();
      if (mode === "qr") {
        if (st.qr) {
          // Once per rotation: a new data-ref (or, when the page has none, a different picture).
          if (st.qr.key !== lastKey || !st.qr.key) {
            const pic = await d.shot(st.qr);
            if (pic && (st.qr.key || pic !== lastShot)) { lastKey = st.qr.key; lastShot = pic; show({ stage: "qr", qr: pic, why: undefined }); }
          }
          since = now;
        } else if (st.reload && now - reloaded > waits.reloadEvery) {
          reloaded = now; await d.click("reload");   // the QR timed out: a new one while the card waits
        } else if ((st.phoneInput || st.code) && st.qrLink && now - clicked > waits.clickEvery) {
          clicked = now; await d.click("qr-link");   // left on the phone screens by an earlier try
        } else if (now - since > waits.noQr) {
          fail(`Não achei o QR do ${site.name} na página.`);
        }
      } else if (mode === "phone") {
        if (step === "open") {
          if (st.phoneInput) step = "type";
          else if (st.phoneLink && now - clicked > waits.clickEvery) { clicked = now; await d.click("phone-link"); }
          else if (now - since > waits.phoneLink) fail(`Não achei “Entrar com número de telefone” no ${site.name}.`);
        }
        if (step === "type" && number) {
          // Hidden from the Bot wherever the page shows it back, before it's typed (browser-guard).
          const digits = number.slice(1);
          await shareSecrets(takeoverFile(screen), [number, digits, digits.slice(-8)]).catch(() => 0);
          const ok = await d.type("phone-input", number);
          typed = true; number = null;   // not kept: a new try needs it typed again on the card
          if (!ok) { fail(`Não consegui digitar o número no ${site.name}.`); continue; }
          if (!(st.next && (await d.click("next")))) await d.press("phone-input", "Enter");
          step = "next"; since = now;
          show({ stage: "phone" });
        } else if (step === "next") {
          if (st.code) { step = "code"; show({ stage: "code", code: showCode(st.code) }); }
          else if (st.error) { step = "wait"; show({ stage: "number", number_error: `O ${site.name} não aceitou esse número. Confira o código do país e tente de novo.` }); }
          else if (now - since > waits.code) fail(`O ${site.name} não mostrou o código.`);
        } else if (step === "code" && st.code && showCode(st.code) !== shown.code) {
          show({ code: showCode(st.code) });   // the site made a new one
        }
      }
    }
  } finally {
    backToWork(store, run.id);
    if (driver) {
      // Not signed in after the number went in: the page goes back to its start, so it doesn't stay on it.
      if (outcome !== "done" && typed) await (driver as QrDriver).reload();
      await (driver as QrDriver).close();
    }
  }
  if (signal?.aborted && outcome === "timeout") outcome = "dismissed";
  const failed = failedNow() ? String(shown.why ?? "") : "";
  const end = (login: string) => store.update("messages", card.id, { payload: { login, ...base, ...(failed && login !== "done" ? { why: failed } : {}) } });
  if (outcome === "done") {
    end("done");
    await shareLogins(screen).catch(() => {});   // those logins become every screen's
    return `The user signed in to ${site.name} in your browser (on the card; you never saw their number or code). You're in: say so in one line and continue.`;
  }
  if (outcome === "screen") {
    end("escalated");
    return requestTakeover(store, run, bot, `Entre no ${site.name} direto na tela (escaneie o QR ou use o número de telefone) e toque em Terminei.`,
      signal, undefined, async () => null, { auth: true });
  }
  if (outcome === "dismissed") {
    end("dismissed");
    return failed ? `The ${site.name} sign-in card couldn't work the page (${failed}) and the user dismissed it. Tell them in one line; don't try again unless they ask.`
      : `The user dismissed the ${site.name} sign-in. Don't try again unless they ask.`;
  }
  end("timeout");
  return `Nobody signed in to ${site.name} in time. Tell the user and stop here.`;
}
