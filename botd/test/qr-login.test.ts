// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Signing in by QR (WhatsApp Web) on a card: the adapter reads fixture pages (pt-BR and English) with
// a tiny fake DOM, and the card's protocol runs against a fake page: the QR once per rotation, the
// phone number straight from the private channel into the page (never in the chat, the Bot's answer
// or a log), the pairing code back on the card, and every failure offering the screen instead.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.BOTD_DATA_DIR = mkdtempSync(join(tmpdir(), "botd-qr-"));
const { WHATSAPP, requestQrLogin, qrSiteFor, qrPageOn, phoneNumber, showCode } = await import("../src/qr-login.ts");
const { requestLogin, deliverLogin } = await import("../src/site-login.ts");
const { requestTakeover, TAKEOVER_FILE } = await import("../src/takeover.ts");
const { startSecretRelay } = await import("../src/secret-relay.ts");
const { Store } = await import("../src/store.ts");
const { newKey, seal, open } = await import("../src/e2e.ts");
const { parseHtml } = await import("./fixtures/fake-dom.ts");
import type { QrDriver, QrSite, QrState } from "../src/qr-login.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fixture = (name: string) => readFileSync(new URL(`./fixtures/qr/${name}.html`, import.meta.url), "utf8");
rmSync(TAKEOVER_FILE, { force: true });

/** What the adapter reads on a fixture page (the read runs as it would in the page, on a fake `document`). */
function readOn(doc: ReturnType<typeof parseHtml>, site: QrSite = WHATSAPP): QrState {
  (globalThis as { document?: unknown }).document = doc;
  try { return site.read(site.words); } finally { delete (globalThis as { document?: unknown }).document; }
}

/** A page in the Bot's browser: one fixture at a time; clicks (by the adapter's tags) can lead to another. */
class FakePage {
  doc!: ReturnType<typeof parseHtml>;
  name = "";
  shots = 0; reloads = 0; closed = false;
  typed: string[] = []; clicks: string[] = [];
  home: string; next: Record<string, string>;
  constructor(home: string, next: Record<string, string> = {}) { this.home = home; this.next = next; this.go(home); }
  go(name: string) { this.name = name; this.doc = parseHtml(fixture(name)); }
  tagged(role: string) { return this.doc.querySelector(`[data-bots-qr="${role}"]`); }
  driver(): QrDriver {
    return {
      read: async () => readOn(this.doc),
      shot: async () => { this.shots++; return `data:image/png;base64,${Buffer.from(this.doc.querySelector("[data-ref]")?.getAttribute("data-ref") || this.name).toString("base64")}`; },
      click: async (role) => { if (!this.tagged(role)) return false; this.clicks.push(role); if (this.next[role]) this.go(this.next[role]); return true; },
      type: async (role, text) => { if (!this.tagged(role)) return false; this.typed.push(text); return true; },
      press: async (role, key) => { if (!this.tagged(role)) return false; this.clicks.push(`${role}:${key}`); if (this.next[`${role}:${key}`]) this.go(this.next[`${role}:${key}`]); return true; },
      reload: async () => { this.reloads++; this.go(this.home); },
      close: async () => { this.closed = true; },
    };
  }
}

function setup() {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Zap", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never);
  return { store, bot, run };
}
async function until(what: () => unknown, ms = 2000) {
  const end = Date.now() + ms;
  while (!what()) { if (Date.now() > end) throw new Error("timed out waiting"); await sleep(5); }
}
const fast = { pollMs: 5, timeoutMs: 5000 };

test("WhatsApp's adapter reads its pages, in Portuguese and in English", () => {
  const qr = readOn(parseHtml(fixture("whatsapp-qr-pt")));
  assert.deepEqual(qr.qr, { key: "2@Xk9fQ1,rotation-one", x: 500, y: 200, w: 264, h: 264 });
  assert.equal(qr.in, false); assert.equal(qr.phoneLink, true); assert.equal(qr.reload, false, "a hidden reload button isn't there");
  assert.equal(qr.code, null); assert.equal(qr.phoneInput, false);

  const en = parseHtml(fixture("whatsapp-qr-en"));
  const s = readOn(en);
  assert.equal(s.qr?.key, "2@Ab3,rotation-en"); assert.equal(s.phoneLink, true);
  assert.equal(en.querySelector('[data-bots-qr="phone-link"]')?.tagName, "span", "the innermost element is the one clicked");

  const reload = readOn(parseHtml(fixture("whatsapp-reload-en")));
  assert.equal(reload.qr, null); assert.equal(reload.reload, true);

  const phone = readOn(parseHtml(fixture("whatsapp-phone-pt")));
  assert.equal(phone.phoneInput, true); assert.equal(phone.next, true); assert.equal(phone.qrLink, true); assert.equal(phone.code, null); assert.equal(phone.error, false);

  const bad = readOn(parseHtml(fixture("whatsapp-phone-error-en")));
  assert.equal(bad.error, true); assert.equal(bad.phoneInput, true); assert.equal(bad.next, true);

  // The code: from data-link-code, else from the eight boxes, else from the words under "Enter code on phone".
  assert.equal(readOn(parseHtml(fixture("whatsapp-code-pt"))).code, "K7Q2M9XA");
  assert.equal(readOn(parseHtml(fixture("whatsapp-code-boxes-en"))).code, "R4T8W2P6");
  assert.equal(readOn(parseHtml(fixture("whatsapp-code-text-en"))).code, "HJ5K2LMN");

  const chats = readOn(parseHtml(fixture("whatsapp-chats-pt")));
  assert.equal(chats.in, true); assert.equal(chats.qr, null);
  const loading = readOn(parseHtml(fixture("whatsapp-loading")));
  assert.equal(loading.in, false); assert.equal(loading.qr, null); assert.equal(loading.phoneLink, false);
});

test("which sites have a QR card, and what a typed number becomes", () => {
  assert.equal(qrSiteFor("web.whatsapp.com"), WHATSAPP);
  assert.equal(qrSiteFor("whatsapp.com"), WHATSAPP);
  assert.equal(qrSiteFor("WhatsApp"), WHATSAPP);
  assert.equal(qrSiteFor("discord.com"), null);
  assert.equal(qrSiteFor("notwhatsapp.com"), null);
  assert.equal(phoneNumber("+55 (11) 98765-4321"), "+5511987654321");
  assert.equal(phoneNumber("123"), null);
  assert.equal(phoneNumber("+1 234 567 890 123 456"), null, "longer than any number");
  assert.equal(showCode("K7Q2M9XA"), "K7Q2-M9XA");
});

test("the QR card (Mac): just the QR from the page, once per rotation, and it closes by itself when signed in", async () => {
  const { store, bot, run } = setup();
  const page = new FakePage("whatsapp-qr-pt");
  const pending = requestQrLogin(store, run as never, bot as never, WHATSAPP, undefined, { ...fast, connect: async () => page.driver() });
  await until(() => store.all("messages").at(-1)?.payload.stage === "qr");
  const card = store.all("messages").at(-1)!;
  assert.equal(card.body, "Entrar no WhatsApp");
  assert.equal(card.payload.qr_login, "whatsapp");
  assert.equal(card.payload.login, "waiting");
  assert.match(String(card.payload.qr), /^data:image\/png;base64,/);
  assert.match(String(card.payload.phone_steps), /Conectar com número de telefone/);
  assert.equal(card.payload.steps, undefined, "the app reads \"steps\" as the steps line");
  assert.equal(store.get("runs", run.id)!.status, "waiting_user");
  const first = store.get("messages", card.id)!.payload.qr;
  await sleep(60);
  assert.equal(page.shots, 1, "the same QR isn't cropped again");

  page.go("whatsapp-qr-en");   // WhatsApp rotated it
  await until(() => store.get("messages", card.id)!.payload.qr !== first);
  await sleep(40);
  assert.equal(page.shots, 2, "one picture per rotation");

  page.go("whatsapp-chats-pt");   // scanned: the chat list is there
  const told = await pending;
  assert.match(told, /signed in to WhatsApp/);
  const done = store.get("messages", card.id)!.payload;
  assert.equal(done.login, "done");
  assert.equal(done.qr, undefined, "the QR leaves the message once it's used");
  assert.equal(store.get("runs", run.id)!.status, "running");
  assert.equal(page.closed, true);
  assert.equal(page.reloads, 0);
});

test("the phone number (iPhone): straight from the private channel into the page, the code back on the card, the number nowhere else", async () => {
  const { store, bot, run } = setup();
  const key = newKey();
  const sent: Array<[string, Record<string, unknown>]> = [];
  let deliver: (e: string, p: Record<string, unknown>) => void = () => {};
  startSecretRelay((fn) => { deliver = fn; return { send: async (e, p) => { sent.push([e, p]); } }; }, (v) => open(key, v), join(process.env.BOTD_DATA_DIR!, "s.json"));
  const page = new FakePage("whatsapp-qr-pt", { "phone-link": "whatsapp-phone-pt", next: "whatsapp-code-pt" });
  const logged: string[] = [];
  const saved = { log: console.log, error: console.error, warn: console.warn };
  for (const k of ["log", "error", "warn"] as const) console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); };
  try {
    const pending = requestQrLogin(store, run as never, bot as never, WHATSAPP, undefined, { ...fast, connect: async () => page.driver() });
    await until(() => store.all("messages").at(-1)?.payload.stage === "qr");
    const card = store.all("messages").at(-1)!;
    deliver("login", { message_id: card.id, values: seal(key, JSON.stringify({ phone: "+55 (11) 98765-4321" })), nonce: "p1" });
    assert.deepEqual(sent.at(-1), ["saved", { nonce: "p1", id: card.id }]);
    await until(() => store.get("messages", card.id)!.payload.stage === "code");
    const p = store.get("messages", card.id)!.payload;
    assert.equal(p.code, "K7Q2-M9XA");
    assert.equal(p.qr, undefined, "no QR next to the code");
    assert.deepEqual(page.typed, ["+5511987654321"]);
    assert.deepEqual(page.clicks, ["phone-link", "next"]);

    page.go("whatsapp-chats-pt");   // the code went into the phone: linked
    const told = await pending;
    assert.match(told, /signed in to WhatsApp/);
    assert.equal(store.get("messages", card.id)!.payload.code, undefined);
    const everywhere = JSON.stringify(store.all("messages")) + JSON.stringify(store.all("runs")) + told + logged.join("\n");
    assert.doesNotMatch(everywhere, /98765-?4321|5511987654321|987654321/, "the number is in no message, no answer to the Bot, no log");
    assert.doesNotMatch(told, /K7Q2|M9XA/, "nor is the code in the Bot's answer");
  } finally { Object.assign(console, saved); }
});

test("a number that can't be one, or one the page refuses: the card asks again; dismissed, the page goes back to its start", async () => {
  const { store, bot, run } = setup();
  const page = new FakePage("whatsapp-qr-en", { "phone-link": "whatsapp-phone-pt", next: "whatsapp-phone-error-en" });
  const pending = requestQrLogin(store, run as never, bot as never, WHATSAPP, undefined, { ...fast, connect: async () => page.driver() });
  await until(() => store.all("messages").at(-1)?.payload.stage === "qr");
  const card = store.all("messages").at(-1)!;
  deliverLogin(card.id, { phone: "123" });
  await until(() => store.get("messages", card.id)!.payload.stage === "number");
  assert.match(String(store.get("messages", card.id)!.payload.number_error), /código do país/);
  assert.deepEqual(page.typed, [], "nothing typed");

  await sleep(10);
  deliverLogin(card.id, { phone: "+1 555 0100 999" });
  await until(() => /não aceitou/.test(String(store.get("messages", card.id)!.payload.number_error ?? "")));
  assert.equal(store.get("messages", card.id)!.payload.stage, "number");
  assert.deepEqual(page.typed, ["+15550100999"]);

  deliverLogin(card.id, null);
  assert.match(await pending, /dismissed the WhatsApp sign-in/);
  assert.equal(store.get("messages", card.id)!.payload.login, "dismissed");
  assert.equal(page.reloads, 1, "the number doesn't stay on the page");
});

test("WhatsApp's QR timed out: the card asks the page for a new one", async () => {
  const { store, bot, run } = setup();
  const page = new FakePage("whatsapp-reload-en", { reload: "whatsapp-qr-en" });
  const pending = requestQrLogin(store, run as never, bot as never, WHATSAPP, undefined, { ...fast, connect: async () => page.driver() });
  await until(() => store.all("messages").at(-1)?.payload.qr);
  assert.deepEqual(page.clicks, ["reload"]);
  deliverLogin(store.all("messages").at(-1)!.id, null);
  await pending;
});

test("fallbacks: no page, no QR, no phone option: the card says so and offers the screen, never hangs", async () => {
  // No WhatsApp open in the Bot's browser: the card says so; "Prefiro assumir a tela" is today's takeover.
  let { store, bot, run } = setup();
  const pending = requestQrLogin(store, run as never, bot as never, WHATSAPP, undefined, { ...fast, connect: async () => { throw new Error("no page"); } });
  await until(() => store.all("messages").at(-1)?.payload.stage === "failed");
  const card = store.all("messages").at(-1)!;
  assert.match(String(card.payload.why), /Não achei o WhatsApp aberto/);
  deliverLogin(card.id, { on_screen: "1" });
  await until(() => store.all("messages").at(-1)?.payload.takeover === "waiting");
  const takeover = store.all("messages").at(-1)!;
  assert.equal(takeover.payload.auth, true);
  assert.equal(store.get("messages", card.id)!.payload.login, "escalated");
  deliverLogin(takeover.id, { takeover: "done" });
  assert.match(await pending, /handed the computer back/);

  // The page never shows a QR: failed, then dismissed.
  ({ store, bot, run } = setup());
  const page = new FakePage("whatsapp-loading");
  const none = requestQrLogin(store, run as never, bot as never, WHATSAPP, undefined, { ...fast, connect: async () => page.driver(), waits: { noQr: 40 } });
  await until(() => store.all("messages").at(-1)?.payload.stage === "failed");
  assert.match(String(store.all("messages").at(-1)!.payload.why), /Não achei o QR/);
  deliverLogin(store.all("messages").at(-1)!.id, null);
  assert.match(await none, /couldn't work the page/);
  assert.match(String(store.all("messages").at(-1)!.payload.why), /Não achei o QR/, "the card keeps saying why");

  // A QR but no "Entrar com número de telefone": failed, and Tentar de novo goes back to the QR.
  ({ store, bot, run } = setup());
  const noLink = new FakePage("whatsapp-reload-en", { reload: "whatsapp-loading" });
  noLink.go("whatsapp-loading");
  const phone = requestQrLogin(store, run as never, bot as never, WHATSAPP, undefined, { ...fast, connect: async () => noLink.driver(), waits: { noQr: 5000, phoneLink: 40 } });
  await sleep(20);
  const c = store.all("messages").at(-1)!;
  deliverLogin(c.id, { phone: "+55 11 98765 4321" });
  await until(() => store.get("messages", c.id)!.payload.stage === "failed");
  assert.match(String(store.get("messages", c.id)!.payload.why), /Entrar com número de telefone/);
  assert.deepEqual(noLink.typed, []);
  noLink.home = "whatsapp-qr-pt";
  await sleep(10);
  deliverLogin(c.id, { retry: "1" });
  await until(() => store.get("messages", c.id)!.payload.stage === "qr" && store.get("messages", c.id)!.payload.qr);
  assert.equal(store.get("messages", c.id)!.payload.why, undefined);
  noLink.go("whatsapp-chats-pt");
  assert.match(await phone, /signed in/);

  // The page stops answering: after a few misses, failed (still a card to act on).
  ({ store, bot, run } = setup());
  const broken = new FakePage("whatsapp-qr-pt");
  const d = broken.driver();
  let reads = 0;
  const gone = requestQrLogin(store, run as never, bot as never, WHATSAPP, undefined, { ...fast, connect: async () => ({ ...d, read: async () => { if (++reads > 3) throw new Error("Target closed"); return d.read(); } }) });
  await until(() => store.all("messages").at(-1)?.payload.stage === "failed");
  assert.match(String(store.all("messages").at(-1)!.payload.why), /Perdi a página/);
  deliverLogin(store.all("messages").at(-1)!.id, null);
  await gone;
});

test("nobody answers in time: the card expires and the Bot hears so", async () => {
  const { store, bot, run } = setup();
  const page = new FakePage("whatsapp-qr-pt");
  const told = await requestQrLogin(store, run as never, bot as never, WHATSAPP, undefined, { pollMs: 5, timeoutMs: 60, connect: async () => page.driver() });
  assert.match(told, /Nobody signed in/);
  assert.equal(store.all("messages").at(-1)!.payload.login, "timeout");
});

test("request_login for WhatsApp is the QR card; qr: true for a site without one goes to the screen", async () => {
  const { store, bot, run } = setup();
  const page = new FakePage("whatsapp-qr-pt");
  let filled = false;
  const pending = requestLogin(store, run as never, bot as never, "WhatsApp", "https://web.whatsapp.com/", undefined, 5000, async () => { filled = true; return true; },
    { qr: true, connect: async () => page.driver() });
  await until(() => store.all("messages").at(-1)?.payload.stage === "qr");
  assert.equal(store.all("messages").at(-1)!.payload.qr_login, "whatsapp");
  page.go("whatsapp-chats-pt");
  assert.match(await pending, /signed in/);
  assert.equal(filled, false, "no password form");

  const other = requestLogin(store, run as never, bot as never, "Signal", undefined, undefined, 5000, async () => true, { qr: true });
  await until(() => store.all("messages").at(-1)?.payload.takeover === "waiting");
  assert.match(store.all("messages").at(-1)!.body, /QR code do Signal/);
  deliverLogin(store.all("messages").at(-1)!.id, { takeover: "skip" });
  assert.match(await other, /skipped/);
});

test("asking to take over on WhatsApp's QR page shows the QR card instead; spotting it needs the QR on screen", async () => {
  const { store, bot, run } = setup();
  const page = new FakePage("whatsapp-qr-pt");
  assert.equal(await qrPageOn(1, async () => page.driver()), WHATSAPP);
  assert.equal(await qrPageOn(1, async () => new FakePage("whatsapp-chats-pt").driver()), null, "already signed in");
  assert.equal(await qrPageOn(1, async () => { throw new Error("no browser"); }), null);

  const pending = requestTakeover(store, run as never, bot as never, "Escaneie o QR do WhatsApp.", undefined, 5000, undefined,
    { qrPage: async () => WHATSAPP, qrConnect: async () => page.driver(), thumb: async () => null });
  await until(() => store.all("messages").at(-1)?.payload.stage === "qr");
  assert.equal(store.all("messages").at(-1)!.payload.takeover, undefined);
  page.go("whatsapp-chats-pt");
  assert.match(await pending, /QR card instead of taking over.*signed in/s);
});
