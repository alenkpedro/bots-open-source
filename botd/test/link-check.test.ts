// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The links a Bot sends: the broken ones come out when its answer is done (painel de ideias, 26/10). No network: a fake fetch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linksIn, isBroken, withoutBroken, dropBrokenLinks, type LinkFetch } from "../src/link-check.ts";
import { Store } from "../src/store.ts";

const site = (pages: Record<string, number | "nxdomain">): LinkFetch => async (url, init) => {
  const s = pages[url] ?? 200;
  if (s === "nxdomain") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
  return { status: init.method === "HEAD" && s === 405 ? 405 : s === 405 ? 200 : s };
};

test("links in an answer: markdown ones and bare ones, without the sentence's punctuation", () => {
  assert.deepEqual(linksIn("o [KaBuM!](https://kabum.com.br/p/1) tem, veja https://a.com/x."), ["https://kabum.com.br/p/1", "https://a.com/x"]);
});

test("only a page that surely isn't there is broken: 404, 410, a site that doesn't exist", async () => {
  const f = site({ "https://a.com/404": 404, "https://a.com/410": 410, "https://nada.invalid/": "nxdomain", "https://a.com/403": 403, "https://a.com/500": 500, "https://a.com/head": 405 });
  assert.equal(await isBroken("https://a.com/404", f), true);
  assert.equal(await isBroken("https://a.com/410", f), true);
  assert.equal(await isBroken("https://nada.invalid/", f), true);
  assert.equal(await isBroken("https://a.com/403", f), false, "a login wall opens fine in the user's browser");
  assert.equal(await isBroken("https://a.com/500", f), false);
  assert.equal(await isBroken("https://a.com/head", f), false, "no HEAD: the page itself decides");
  const slow: LinkFetch = (_u, init) => new Promise((_r, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  assert.equal(await isBroken("https://lento.com/", slow, 20), false, "slow is not broken");
});

test("a broken markdown link keeps its words, a bare one goes, and so does the list item it leaves empty", () => {
  const broken = new Set(["https://a.com/404", "https://b.com/morto"]);
  assert.equal(withoutBroken("o [KaBuM!](https://a.com/404) tem por R$ 1.996", broken), "o KaBuM! tem por R$ 1.996");
  assert.equal(withoutBroken("Opções:\n- https://b.com/morto\n- [Boa](https://c.com/ok)", broken), "Opções:\n- [Boa](https://c.com/ok)");
  assert.equal(withoutBroken("Veja (https://b.com/morto).", broken), "Veja.");
});

test("after a turn, the Bot's answer loses only the links that lead nowhere", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Atlas" } as never);
  const conv = store.insert("conversations", { kind: "direct", bot_ids: [bot.id] } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, status: "done", started_at: new Date(Date.now() - 5000).toISOString() } as never);
  const m = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", status: "done", client_id: null, payload: {},
    body: "o [KaBuM!](https://kabum.com.br/p/1) tem, e o [Pichau](https://pichau.com.br/sumiu) também" } as never);
  assert.equal(await dropBrokenLinks(store, run, site({ "https://pichau.com.br/sumiu": 404 })), 1);
  assert.equal(store.get("messages", m.id)!.body, "o [KaBuM!](https://kabum.com.br/p/1) tem, e o Pichau também");
  assert.deepEqual(store.get("messages", m.id)!.payload.links_removed, ["https://pichau.com.br/sumiu"]);
});
