// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// You in control of the Bots' computer. The app marks it with a file (takeover) in botd's data
// folder while you have the mouse and keyboard; meanwhile the Bot waits:
//  - computer_shell waits before running anything;
//  - browser commands go through a small relay to Chromium's DevTools port that stops passing
//    bytes while you're in control, so they queue and continue when you hand back.
// A Bot can also ask you to take over (login, CAPTCHA, payment): see requestTakeover.

import { createServer, connect, type Socket, type Server } from "node:net";
import { takeoverFile, inControlOf, screenOf, shareLoginsCommand, screenNumbers, forgetTunnel } from "./screens.ts";

/** Screen 1's mark (the original screen); screens 2+ have their own (screens.ts takeoverFile). */
export const TAKEOVER_FILE = takeoverFile(1);

/** You have the mouse and keyboard of that screen (a mark older than 30 minutes is stale). */
export const inControl = (screen = 1) => inControlOf(screen);

/** Resolves once you're not in control of that screen (immediately if you aren't). */
export async function untilHandedBack(signal?: AbortSignal, pollMs = 500, screen = 1) {
  while (inControl(screen) && !signal?.aborted) await new Promise((r) => setTimeout(r, pollMs));
}

/**
 * Waits for you to take over and hand back. Returns "done" (you took over and handed back),
 * or "timeout" if nobody took over in time.
 */
export async function waitForTakeoverAndBack(timeoutMs: number, signal?: AbortSignal, pollMs = 500, screen = 1): Promise<"done" | "timeout"> {
  const end = Date.now() + timeoutMs;
  while (!inControl(screen)) {
    if (signal?.aborted || Date.now() > end) return "timeout";
    await new Promise((r) => setTimeout(r, pollMs));
  }
  await untilHandedBack(signal, pollMs, screen);
  return "done";
}

/**
 * What a relay does around the browser it reaches: wake it before the first byte (the computer sleeps
 * until a Bot really uses it), and mark it in use while bytes flow (so it doesn't sleep mid-task).
 */
export type RelayHooks = { wake?: () => Promise<unknown>; used?: () => void };

/** One relay per screen's browser (keyed by its DevTools port). */
const relays = new Map<number, { server: Server; port: number; screen: number; hooks: RelayHooks }>();

/** The screen whose browser a relay address (http://127.0.0.1:<port>) reaches, if it's one of ours. */
export function relayScreen(cdp: string): number | null {
  const port = Number(/:(\d+)\/?$/.exec(cdp)?.[1]);
  for (const r of relays.values()) if (r.port === port) return r.screen;
  return null;
}

/**
 * Starts (once) the DevTools relay on 127.0.0.1:<port> → target. While you're in control,
 * both directions are paused (data queues in the sockets), and resume when you hand back.
 * Each turn passes its hooks (the latest win: the screen's Bot now).
 */
export async function startCdpRelay(target: { host: string; port: number }, port = 0, screen = 1, hooks: RelayHooks = {}): Promise<number> {
  const known = relays.get(target.port);
  if (known) { if (hooks.wake || hooks.used) known.hooks = hooks; return known.port; }
  const sockets = new Set<Socket>();
  const self = { hooks };
  let paused = false;
  const server = createServer((client) => {
    client.pause();
    client.on("error", () => client.destroy());
    // The computer and the Bot's browser first (they may be asleep): the browser command waits for them.
    void Promise.resolve(self.hooks.wake?.()).catch(() => false).then((woke) => {
      if (client.destroyed) return;
      // The browser couldn't be woken (the computer off, its screen not starting): the connection
      // ends now, instead of being piped to a port nothing answers, where the Bot waited for nothing.
      if (woke === false) { client.destroy(); return; }
      const upstream = connect(target.port, target.host);
      // Nothing listening here for a screen 2+: its SSH forward is gone (the shared connection
      // restarted), so it's set up again on the next wake.
      upstream.on("error", (e: NodeJS.ErrnoException) => { if (e.code === "ECONNREFUSED" && screen > 1) forgetTunnel(screen); });
      for (const s of [client, upstream]) { sockets.add(s); s.on("close", () => sockets.delete(s)); s.on("error", () => { client.destroy(); upstream.destroy(); }); }
      let last = 0;
      client.on("data", () => { if (Date.now() - last > 30_000) { last = Date.now(); self.hooks.used?.(); } });
      client.pipe(upstream); upstream.pipe(client);
      if (paused) { client.pause(); upstream.pause(); }
    });
  });
  // Pause or resume every open connection as control changes hands.
  const timer = setInterval(() => {
    const now = inControl(screen);
    if (now === paused) return;
    paused = now;
    for (const s of sockets) (paused ? s.pause() : s.resume());
  }, 300);
  timer.unref();
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  server.unref();
  const relay = { server, port: (server.address() as { port: number }).port, screen, get hooks() { return self.hooks; }, set hooks(h: RelayHooks) { self.hooks = h; } };
  relays.set(target.port, relay);
  return relay.port;
}

import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { backToWork } from "./store.ts";

export const TAKEOVER_WAIT_MS = 15 * 60_000;
/** The takeover card's picture: how often, and how many at most (see requestTakeover). */
const THUMB_EVERY_MS = 60_000, THUMB_MAX = 10;

/**
 * The Bot asks you to take over its computer (a code, a CAPTCHA, a payment...). A card shows in the
 * chat with a live picture of the screen and Assumir controle, Terminei (done, from any device) and
 * Pular (the Bot goes on without it); the Bot waits until one of them (or 15 minutes pass).
 */
export async function requestTakeover(store: DataLayer, run: Run, bot: Bot, reason: string, signal?: AbortSignal, timeoutMs = TAKEOVER_WAIT_MS,
                                      signInPage?: (screen: number) => Promise<{ site: string; host: string; url: string } | null>,
                                      opts: { auth?: boolean; thumb?: (screen: number) => Promise<string | null>; qrPage?: (screen: number) => Promise<import("./qr-login.ts").QrSite | null>; qrConnect?: import("./qr-login.ts").QrConnect } = {}): Promise<string> {
  const screen = screenOf(bot.id);   // the card opens this Bot's own screen
  const { requestLogin, signInPageOn, cardAnswer } = await import("./site-login.ts");
  // A QR sign-in page is open (WhatsApp Web…): the QR card instead of the whole screen. Not when the
  // caller already chose the screen (an explicit signInPage: the QR card's own "Prefiro assumir a tela").
  const qrPage = opts.qrPage ?? (signInPage ? null : (await import("./qr-login.ts")).qrPageOn);
  const qr = qrPage ? await qrPage(screen).catch(() => null) : null;
  if (qr) {
    const { requestQrLogin } = await import("./qr-login.ts");
    const r = await requestQrLogin(store, run, bot, qr, signal, { timeoutMs, connect: opts.qrConnect });
    return `(A ${qr.name} QR sign-in was open, so the user got the QR card instead of taking over.) ${r}`;
  }
  // A sign-in page is open: the safe sign-in card instead (you type it in the app, the Bot never sees it).
  const login = await (signInPage ?? signInPageOn)(screen).catch(() => null);
  if (login) {
    const r = await requestLogin(store, run, bot, login.site, login.url, signal);
    return `(A sign-in page was open, so the user got the safe sign-in card instead of taking over.) ${r}`;
  }
  // For a sign-in, the card says the login stays in the Bot's browser and the site may e-mail a new-device alert.
  const auth = opts.auth ?? /\b(entr(ar|e|a)|login|logar|logue|conta|senha|sign.?in|log.?in)\b/i.test(reason);
  const body = reason.trim().slice(0, 300) || "Preciso que você assuma o meu computador por um momento.";
  const card = store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status", body,
    payload: { takeover: "waiting", screen, ...(auth ? { auth: true } : {}) }, status: "done", client_id: null,
  } as never) as Message;
  store.update("runs", run.id, { status: "waiting_user" });
  // The picture on the card while it waits. It lives in the message's payload (that's where the
  // apps read it), so it's small and rare: every 15 s it rewrote ~40 KB into the row, and those rows
  // made botd's start-up read of the messages time out. Now: at once, then once a minute and only
  // when the screen changed, for the first 10 minutes.
  const stop = new AbortController();
  const shoot = opts.thumb ?? screenThumb;
  void (async () => {
    let last: string | null = null;
    for (let i = 0; i < THUMB_MAX && !stop.signal.aborted; i++) {
      const thumb = await shoot(screen).catch(() => null);
      const now = store.get("messages", card.id);
      if (stop.signal.aborted || !now || now.payload?.takeover !== "waiting") break;
      if (thumb && thumb !== last) { last = thumb; store.update("messages", card.id, { payload: { ...now.payload, thumb } }); }
      await new Promise((r) => { const t = setTimeout(r, THUMB_EVERY_MS); t.unref?.(); stop.signal.addEventListener("abort", () => { clearTimeout(t); r(null); }, { once: true }); });
    }
  })();
  const both = AbortSignal.any([stop.signal, ...(signal ? [signal] : [])]);
  const answer = cardAnswer(card.id, timeoutMs, both).then((v) => (typeof v !== "object" || !v ? null : v.takeover === "skip" ? "skipped" : v.takeover === "done" ? "done" : null));
  const viewer = waitForTakeoverAndBack(timeoutMs, both, 500, screen);
  const result = await Promise.race([answer.then((a) => a ?? new Promise<never>(() => {})), viewer]);
  stop.abort();
  backToWork(store, run.id);
  store.update("messages", card.id, { payload: { takeover: result, screen, ...(auth ? { auth: true } : {}) } });
  // You signed in somewhere: those logins become every screen's.
  if (result === "done") await shareLogins(screen).catch(() => {});
  if (result === "done") return "The user took over and has handed the computer back. Check the screen (it may have changed) and continue." +
    (auth ? " If you're signed in now, say so in one line." : "");
  if (result === "skipped") return "The user skipped this step (Pular). Go on without it if you can, or tell them in one line what's left undone.";
  return "Nobody took over in time. Tell the user what you needed and stop here.";
}

/** A small picture of a screen (JPEG data URL, 360 wide) for the takeover card. Null when the computer is off. */
export async function screenThumb(screen: number): Promise<string | null> {
  const { vmRaw } = await import("./vm.ts");
  const r = await vmRaw(`DISPLAY=:${screen} import -window root -resize 360x -quality 45 jpeg:- 2>/dev/null | base64 -w0`, 15_000);
  const b64 = r.output.trim();
  return r.exit_code === 0 && b64.length > 200 && b64.length < 120_000 ? `data:image/jpeg;base64,${b64}` : null;
}

/** A screen's logins become the shared ones (the browsers of other screens start with them). */
export async function shareLogins(screen: number) {
  const { vmRaw } = await import("./vm.ts");
  await vmRaw(shareLoginsCommand(screen), 15_000);
  // Bots na nuvem: the other side gets them soon too.
  (await import("./cloud/logins-sync.ts")).loginsChanged();
}

/**
 * You took over a screen yourself ("Assumir controle" in the app) and handed it back: you may have
 * signed in somewhere, so that screen's logins become the shared ones. Checked every few seconds.
 */
export function watchHandBacks(everyMs = 3_000) {
  const was = new Map<number, boolean>();
  const timer = setInterval(() => {
    for (const n of screenNumbers()) {
      const now = inControl(n);
      if (was.get(n) && !now) void shareLogins(n).catch(() => {});
      was.set(n, now);
    }
  }, everyMs);
  timer.unref();
}
