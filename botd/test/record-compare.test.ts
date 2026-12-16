// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// record_compare (Iago, tela 4): the Hoje/Ajuste recording, with the browser and ffmpeg injected, so nothing
// here needs Chrome, ffmpeg, the network or the Bots' computer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, type Bot, type Run } from "../src/store.ts";
import { recordCompare, compareArgs, concatList, pickArrangement, viewportOf, sourceUrl, videoSize, type CompareDeps } from "../src/record-compare.ts";
import { stillRefused, STOP_AFTER_NO } from "../src/approval-bridge.ts";
import { handleRpc } from "../src/mcp-protocol.ts";

function setup() {
  const ws = mkdtempSync(join(tmpdir(), "compare-"));
  writeFileSync(join(ws, "hoje.html"), "<p>hoje</p>");
  writeFileSync(join(ws, "ajuste.html"), "<p>ajuste</p>");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Bento", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as { id: string };
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, status: "running" } as never) as Run;
  return { ws, store, bot, run };
}

/** Deps that "record" by writing files and "encode" by writing the output: what was asked is kept to check. */
function fakeDeps(over: Partial<CompareDeps> = {}) {
  const calls: { record: unknown[]; run: string[][] } = { record: [], run: [] };
  const deps: CompareDeps = {
    ffmpeg: () => "/fake/ffmpeg",
    browser: () => "/fake/chrome",
    record: async (_b, job) => {
      calls.record.push(job);
      mkdirSync(job.dir, { recursive: true });
      const f = (n: string) => { const p = join(job.dir, n); writeFileSync(p, "x"); return p; };
      return { today: f("hoje.txt"), adjusted: f("ajuste.txt"), todayLabel: f("hoje.png"), adjustedLabel: f("ajuste.png") };
    },
    run: async (_bin, args) => { calls.run.push(args); writeFileSync(args.at(-1)!, "mp4"); return { ok: true, error: "" }; },
    ...over,
  };
  return { deps, calls };
}

test("layout from the screen: tall (iPhone) side by side, wide (Mac) one above the other", () => {
  assert.equal(pickArrangement(390, 844), "side");
  assert.equal(pickArrangement(1280, 800), "stacked");
  assert.deepEqual(viewportOf({}), { width: 390, height: 844, scale: 2 });
  assert.deepEqual(viewportOf({ width: 1280, height: 800 }), { width: 1280, height: 800, scale: 1 });
  assert.deepEqual(viewportOf({ width: 99999, height: -3 }), { width: 1920, height: 844, scale: 1 });
  assert.deepEqual(videoSize({ width: 390, height: 844, scale: 2 }, "side"), { width: 780 * 2 + 16, height: 1688 });
  assert.deepEqual(videoSize({ width: 1280, height: 800, scale: 1 }, "stacked"), { width: 1280, height: 1608 });
});

test("the ffmpeg command: same size per side, labels in the corner, stacked or side by side, H.264 that plays anywhere", () => {
  const base = { today: "a.txt", adjusted: "b.txt", todayLabel: "h.png", adjustedLabel: "j.png", seconds: 4, out: "o.mp4" };
  const side = compareArgs({ ...base, viewport: { width: 390, height: 844, scale: 2 }, arrangement: "side" });
  const graph = side[side.indexOf("-filter_complex") + 1];
  assert.match(graph, /\[0:v\]fps=30,scale=780:1688[^;]*;\[a0\]\[2:v\]overlay=20:20\[a\]/);
  assert.match(graph, /\[1:v\]fps=30,scale=780:1688[^;]*;\[b0\]\[3:v\]overlay=20:20\[b\]/);
  assert.match(graph, /pad=796:1688:0:0:color=0x0d0d0d.*hstack=inputs=2/);
  assert.deepEqual(side.slice(side.indexOf("-c:v"), side.indexOf("-c:v") + 2), ["-c:v", "libx264"]);
  assert.ok(side.includes("+faststart") && side.includes("-an") && side.includes("yuv420p"));
  assert.equal(side[side.indexOf("-t") + 1], "4");
  // The two sides come from concat lists; the labels loop for the whole clip.
  assert.equal(side.filter((a) => a === "concat").length, 2);
  assert.equal(side.filter((a) => a === "-loop").length, 2);
  assert.equal(side.at(-1), "o.mp4");
  const stacked = compareArgs({ ...base, viewport: { width: 1280, height: 800, scale: 1 }, arrangement: "stacked" });
  const g2 = stacked[stacked.indexOf("-filter_complex") + 1];
  assert.match(g2, /overlay=10:10/);
  assert.match(g2, /pad=1280:808:0:0:color=0x0d0d0d.*vstack=inputs=2/);
});

test("frames held until the next one, the last until the end", () => {
  const list = concatList([{ file: "/x/0.jpg", t: 0 }, { file: "/x/it's.jpg", t: 500 }], 4);
  assert.equal(list, "file '/x/0.jpg'\nduration 0.500\nfile '/x/it'\\''s.jpg'\nduration 3.500\nfile '/x/it'\\''s.jpg'\n");
});

test("sides: web addresses, or HTML files inside the Bot's folder only", () => {
  const { ws } = setup();
  assert.deepEqual(sourceUrl(ws, "http://localhost:5173/x"), { url: "http://localhost:5173/x" });
  assert.match((sourceUrl(ws, "hoje.html") as { url: string }).url, /^file:\/\/.*hoje\.html$/);
  assert.match((sourceUrl(ws, "../../etc/hosts") as { error: string }).error, /wasn't found|outside/);
  assert.match((sourceUrl(ws, "javascript:alert(1)") as { error: string }).error, /isn't a web address/);
  writeFileSync(join(ws, "notas.txt"), "x");
  assert.match((sourceUrl(ws, "notas.txt") as { error: string }).error, /isn't an HTML file/);
});

test("no ffmpeg or no browser on the Mac: one clear line back to the Bot, and nothing in the chat", async () => {
  const { ws, store, bot, run } = setup();
  const ctx = { store, run, bot, workspace: ws, waitForApproval: async () => "approved" as const };
  const noFfmpeg = await recordCompare(ctx, { today: "hoje.html", adjusted: "ajuste.html" }, fakeDeps({ ffmpeg: () => null }).deps);
  assert.match(noFfmpeg, /^Not recorded: ffmpeg isn't installed on this Mac/);
  assert.doesNotMatch(noFfmpeg, /\n/);
  const noBrowser = await recordCompare(ctx, { today: "hoje.html", adjusted: "ajuste.html" }, fakeDeps({ browser: () => null }).deps);
  assert.match(noBrowser, /^Not recorded: there's no Chrome/);
  const failed = await recordCompare(ctx, { today: "hoje.html", adjusted: "ajuste.html" }, fakeDeps({ run: async () => ({ ok: false, error: "Unknown encoder\n'libx264'" }) }).deps);
  assert.equal(failed, "Not recorded: ffmpeg failed (Unknown encoder 'libx264').");
  const missing = await recordCompare(ctx, { today: "nao-existe.html", adjusted: "ajuste.html" }, fakeDeps().deps);
  assert.match(missing, /^Not recorded: today nao-existe\.html wasn't found/);
  assert.equal(store.all("messages").length, 0);
  assert.equal(store.all("approvals").length, 0);
});

test("the card: an approval with both videos, the default layout, and Aprovar goes ahead", async () => {
  const { ws, store, bot, run } = setup();
  const { deps, calls } = fakeDeps();
  let waited = "";
  const out = await recordCompare({ store, run, bot, workspace: ws, waitForApproval: async (id) => { waited = id; return "approved"; } },
    { today: "hoje.html", adjusted: "ajuste.html", title: "animação da folha Meus dados", click: "#abrir" }, deps);
  assert.match(out, /^The user approved the Ajuste/);
  assert.equal(calls.run.length, 2);
  assert.equal((calls.record[0] as { click?: string }).click, "#abrir");
  const msg = store.all("messages")[0];
  assert.equal(msg.kind, "approval");
  assert.equal(msg.body, "animação da folha Meus dados");
  const c = msg.payload.compare as { side: { file_id: string; width: number; height: number }; stacked: { file_id: string }; layout: string; seconds: number };
  assert.equal(c.layout, "side");
  assert.equal(c.seconds, 4);
  assert.deepEqual([c.side.width, c.side.height], [1576, 1688]);
  const side = store.get("files", c.side.file_id)!, stacked = store.get("files", c.stacked.file_id)!;
  assert.equal(side.mime, "video/mp4");
  assert.equal(side.message_id, msg.id);
  assert.match(side.name, /lado-a-lado\.mp4$/);
  assert.match(stacked.name, /um-em-cima\.mp4$/);
  assert.ok(existsSync(side.local_path!) && existsSync(stacked.local_path!));
  const a = store.get("approvals", String(msg.payload.approval_id))!;
  assert.equal(waited, a.id);
  assert.equal(a.payload.tool, "record_compare");
  assert.deepEqual(a.payload.compare, msg.payload.compare);
  // The scratch frames don't stay in the Bot's folder.
  assert.ok(!existsSync(join(ws, "gravacoes", ".animacao-da-folha-meus-dados")));
});

test("Recusar stops the Bot; Mudar brings what to change and doesn't", async () => {
  const { ws, store, bot, run } = setup();
  const no = await recordCompare({ store, run, bot, workspace: ws, waitForApproval: async () => "rejected" }, { today: "hoje.html", adjusted: "ajuste.html" }, fakeDeps().deps);
  assert.equal(no, STOP_AFTER_NO);
  assert.equal(stillRefused(store, run), true);

  const s2 = setup();
  const out = await recordCompare({ store: s2.store, run: s2.run, bot: s2.bot, workspace: s2.ws, waitForApproval: async () => {
    s2.store.insert("messages", { conversation_id: s2.run.conversation_id, author_kind: "user", author_bot_id: null, kind: "text", body: "Mudar: mola mais suave", payload: {}, status: "done", client_id: null } as never);
    return "rejected";
  } }, { today: "hoje.html", adjusted: "ajuste.html", width: 1280, height: 800 }, fakeDeps().deps);
  assert.match(out, /wants a change before approving: "mola mais suave"/);
  assert.equal(stillRefused(s2.store, s2.run), false);
  const card = s2.store.all("messages").find((m) => m.kind === "approval")!;
  assert.equal((card.payload.compare as { layout: string }).layout, "stacked");
  assert.equal(s2.store.get("approvals", String(card.payload.approval_id))!.payload.changed, true);
});

test("Claude Code and the others see record_compare among botd's tools", async () => {
  const post = async () => ({ ok: true, body: { result: "ok" } });
  const list = await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { post, limited: false, google: [] }) as { result: { tools: { name: string; inputSchema: { required: string[] } }[] } };
  const t = list.result.tools.find((x) => x.name === "record_compare");
  assert.deepEqual(t?.inputSchema.required, ["today", "adjusted"]);
});
