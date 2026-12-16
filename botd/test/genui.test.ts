// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { WIDGET_HOW } from "../src/genui-text.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Bot } from "../src/store.ts";
import { showChart, showWidget, embedPictures, proposeReplies } from "../src/genui.ts";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("charts keep clean data; widgets keep their HTML within limits", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Lupa", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const run = { id: "r", conversation_id: "c", bot_id: bot.id } as any;
  assert.match(showChart(store, run, bot, { title: "Preço do AirPods", type: "bar", labels: ["KaBuM", "Amazon"], series: [{ name: "R$", values: [1349.1, "x", 9] }], unit: "R$" }), /Chart shown/);
  const c = store.all("messages")[0];
  assert.equal(c.kind, "chart");
  assert.deepEqual((c.payload as any).chart, { type: "bar", labels: ["KaBuM", "Amazon"], series: [{ name: "R$", values: [1349.1, 0] }], unit: "R$" });
  assert.match(showChart(store, run, bot, { labels: [], series: [] }), /needs labels/);
  assert.match(await showWidget(store, run, bot, { title: "Calculadora", html: "<button>1</button>" }), /Widget shown/);
  assert.match(await showWidget(store, run, bot, { title: "x", html: "a".repeat(70_000) }), /too big/);
});

test("a widget shows pictures from the Bot's folder only, embedded and shrunk; anything else is left out", async () => {
  const root = mkdtempSync(join(tmpdir(), "botd-ws-"));
  mkdirSync(join(root, "capturas"));
  writeFileSync(join(root, "capturas", "post.png"), "png");
  const outside = mkdtempSync(join(tmpdir(), "botd-out-"));
  writeFileSync(join(outside, "secret.png"), "nope");
  symlinkSync(join(outside, "secret.png"), join(root, "capturas", "link.png"));
  const shrink = async () => Buffer.from("jpg");
  const { html, missing } = await embedPictures(
    `<img src="file:capturas/post.png"><img src='file:/workspace/capturas/post.png'><img src="file:../x.png"><img src="file:capturas/link.png"><img src="file:capturas/none.png">`, root, shrink);
  assert.equal((html.match(/data:image\/jpeg;base64,anBn/g) ?? []).length, 2, "both ways of naming it work");
  assert.deepEqual(missing, ["../x.png", "capturas/link.png", "capturas/none.png"], "outside the folder (or a link out of it) and missing files never show");
  assert.ok(!html.includes("file:"));
});

// Theo (Growth X) asked to approve two replies in plain text (Alex, 20/10): now a native card with each post.
test("propose_replies: one card with each post's screenshot, shrunk within limits, and the drafts", async () => {
  const { proposeReplies, REPLIES_RULE, GENUI_RULE } = await import("../src/genui.ts");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Theo", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const run = { id: "r", conversation_id: "c", bot_id: bot.id } as any;
  const root = mkdtempSync(join(tmpdir(), "botd-ws-"));
  mkdirSync(join(root, "capturas"));
  for (const n of ["p1", "p2", "big", "huge"]) writeFileSync(join(root, "capturas", `${n}.png`), "png");
  const widths: (number | undefined)[] = [];
  // A small JPEG for p1/p2; "big" only fits once narrower; "huge" never fits.
  const shrink = async (path: string, width?: number) => {
    widths.push(width);
    if (path.endsWith("big.png")) return Buffer.alloc(width === 420 ? 50_000 : 100_000);
    if (path.endsWith("huge.png")) return Buffer.alloc(200_000);
    return Buffer.from("jpg");
  };
  const out = await proposeReplies(store, run, bot, { title: "Respostas no X", items: [
    { who: "@perfil_exemplo1", site: "Twitter", post_text: "Qual o melhor app de notas?", post_url: "https://x.com/perfil_exemplo1/status/1", picture: "capturas/p1.png", draft: "Testa o Bots: ele organiza pra você." },
    { who: "@ana", site: "x", post_url: "javascript:alert(1)", picture: "capturas/big.png", draft: "Valeu!" },
    { who: "@rui", picture: "capturas/huge.png", draft: "Boa." },
    { who: "@eva", picture: "../fora.png", draft: "Oi" },
  ] }, root, shrink);
  assert.match(out, /^Card shown\. Wait for the person's answers/);
  assert.match(out, /Publish only what was approved/);
  assert.match(out, /capturas\/huge\.png, \.\.\/fora\.png/, "what didn't fit or is outside the folder is named");
  const m = store.all("messages")[0] as any;
  assert.equal(m.kind, "widget", "no new message kind: the database's check stays as it is");
  // The screenshots shown in the card are listed, so botd doesn't send them again as files (Theo, 22/10).
  const { realpathSync } = await import("node:fs");
  assert.deepEqual(m.payload.pictures, [realpathSync(join(root, "capturas", "p1.png")), realpathSync(join(root, "capturas", "big.png"))]);
  assert.equal(m.body, "Respostas no X");
  const { items, decisions } = m.payload.replies;
  assert.deepEqual(decisions, {});
  assert.equal(items.length, 4);
  assert.deepEqual({ ...items[0], picture: undefined }, { who: "@perfil_exemplo1", site: "x", post_text: "Qual o melhor app de notas?", post_url: "https://x.com/perfil_exemplo1/status/1", draft: "Testa o Bots: ele organiza pra você.", picture: undefined });
  assert.equal(items[0].picture, "data:image/jpeg;base64,anBn");
  assert.equal(items[1].post_url, undefined, "only web links");
  assert.ok(items[1].picture.length > 120_000 * 0.5 && items[1].picture.length <= 120_000, "too big at 640 px: embedded at 420 px");
  assert.ok(widths.includes(420));
  assert.equal(items[2].picture, undefined);
  assert.equal(items[3].picture, undefined);
  assert.ok(JSON.stringify(m.payload).length < 450_000 + 20_000, "the whole card stays small");
  assert.match(m.payload.html, /bots\.reply\(&quot;Aprovo 1 \(@perfil_exemplo1\)&quot;\)/, "older apps still get working buttons");
  assert.ok(!m.payload.html.includes("<script"), "the fallback is plain HTML");

  // Pictures together stay under the total: the fourth 100 KB one is left out.
  const store2 = new Store(null);
  const many = Array.from({ length: 5 }, (_, i) => ({ who: `@p${i}`, picture: "capturas/p1.png", draft: "ok" }));
  await proposeReplies(store2, run, bot, { items: many }, root, async () => Buffer.alloc(80_000));
  const pics = (store2.all("messages")[0] as any).payload.replies.items.filter((i: any) => i.picture).length;
  assert.equal(pics, 4, "4 × ~110 KB fit in 450 KB, the 5th doesn't");
  assert.equal((store2.all("messages")[0] as any).body, "Respostas para aprovar");

  assert.match(await proposeReplies(store2, run, bot, { items: [] }), /at least one/);
  assert.match(await proposeReplies(store2, run, bot, { items: Array(11).fill({ who: "a", draft: "b" }) }), /At most 10/);
  assert.match(await proposeReplies(store2, run, bot, { items: [{ who: "@a" }] }), /needs who and draft/);

  assert.ok(GENUI_RULE.includes(REPLIES_RULE));
  assert.match(REPLIES_RULE, /use propose_replies/);
  assert.match(REPLIES_RULE, /browser_take_screenshot/);
  assert.match(REPLIES_RULE, /capturas\/<name>\.png/);
  assert.match(REPLIES_RULE, /Never list drafts for approval in plain text/);
  // A UI proposal comes animated, before and after, in theme colours (Alex, 29/10): said in every turn, and how it
  // looks in show_widget's description, read when a Bot makes one (Alex, 14/11: fewer tokens in every call).
  assert.match(GENUI_RULE, /animated before\/after/);
  assert.match(WIDGET_HOW, /Antes \| Depois/);
  assert.match(WIDGET_HOW, /prefers-reduced-motion/);
  assert.match(WIDGET_HOW, /bots\.reply/);
  assert.doesNotMatch(GENUI_RULE, /#[0-9a-f]{3,6}\b/i);
});

test("propose_replies is listed and bridged for CLI engines, and a tool for API engines", async () => {
  const { handleRpc } = await import("../src/mcp-protocol.ts");
  const calls: [string, any][] = [];
  const post = async (path: string, body: unknown) => { calls.push([path, body]); return { ok: true, body: { result: "Card shown." } }; };
  for (const limited of [false, true]) {
    const list = await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { post, limited, google: [] }) as any;
    const t = list.result.tools.find((x: any) => x.name === "propose_replies");
    assert.ok(t, `listed (limited: ${limited})`);
    assert.deepEqual(t.inputSchema.required, ["items"]);
    assert.equal(t.inputSchema.properties.items.maxItems, 10);
    assert.deepEqual(t.inputSchema.properties.items.items.required, ["who", "draft"]);
    assert.equal(t.inputSchema.properties.operation_id, undefined, "posts nothing by itself: no operation id");
  }
  const out = await handleRpc({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "propose_replies", arguments: { items: [{ who: "@a", draft: "b" }] } } }, { post, limited: false, google: [] }) as any;
  assert.equal(out.result.content[0].text, "Card shown.");
  assert.equal(calls[0][0], "/propose_replies");
  // API engines: the same tool, its input checked before it runs.
  const { makeTools } = await import("../src/tools.ts");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Theo", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const tools = makeTools({ store, run: { id: "r", conversation_id: "c", bot_id: bot.id } as any, bot, workspace: tmpdir(), waitForApproval: async () => "approved" }) as any;
  const schema = tools.propose_replies.inputSchema;
  assert.equal(schema.safeParse({ items: [{ who: "@a", draft: "b", site: "x", picture: "capturas/p.png" }] }).success, true);
  assert.equal(schema.safeParse({ items: [{ who: "@a" }] }).success, false, "a draft is required");
  assert.equal(schema.safeParse({ items: [] }).success, false, "at least one");
  assert.equal(schema.safeParse({ items: Array(11).fill({ who: "a", draft: "b" }) }).success, false, "at most 10");
  assert.match(await tools.propose_replies.execute({ items: [{ who: "@a", draft: "b" }] }, {} as never), /^Card shown/);
});

test("a reply with a video: the video goes to the chat as a file that plays, and the card points to it (Theo, 23/10)", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Theo", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const run = { id: "r", conversation_id: "c", bot_id: bot.id } as any;
  const root = mkdtempSync(join(tmpdir(), "botd-ws-"));
  mkdirSync(join(root, "posts"));
  writeFileSync(join(root, "posts", "clip.mp4"), Buffer.alloc(1000));
  writeFileSync(join(root, "posts", "frame.png"), Buffer.alloc(100));
  await proposeReplies(store, run, bot, { items: [{ who: "@perfil_exemplo3", draft: "olha isso", picture: "posts/frame.png", media: "posts/clip.mp4" }] }, root, async () => Buffer.alloc(100));
  const file = store.all("files").find((f: any) => f.name === "clip.mp4") as any;
  assert.ok(file, "the video is a file in the chat");
  assert.equal(file.mime, "video/mp4");
  const card = store.all("messages").find((m) => m.kind === "widget")!;
  const item = (card.payload as any).replies.items[0];
  assert.equal(item.media_file_id, file.id);
  assert.ok(item.picture, "the frame still shows on the card");
  // A video passed as the picture works the same.
  await proposeReplies(store, run, bot, { items: [{ who: "@x", draft: "oi", picture: "posts/clip.mp4" }] }, root, async () => Buffer.alloc(100));
  assert.equal(store.all("files").filter((f: any) => f.name === "clip.mp4").length, 1, "the same video isn't shared twice");
});
