// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Frame.io: tokens from your sign-in (and a new refresh token saved), links resolved, folders
// downloaded in the background with their subfolders, cards in the chat. A fake API, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import { frameioConnection, frameioToken, frameioDownload, resolveTarget, frameioBrowse } from "../src/frameio.ts";

const ACC = "aaaaaaaa-0000-4000-8000-000000000001";
const PROJ = "bbbbbbbb-0000-4000-8000-000000000002", ROOT = "cccccccc-0000-4000-8000-000000000003";
const SUB = "dddddddd-0000-4000-8000-000000000004", F1 = "eeeeeeee-0000-4000-8000-000000000005", F2 = "ffffffff-0000-4000-8000-000000000006";
const STACK = "abababab-0000-4000-8000-000000000007", V1 = "cdcdcdcd-0000-4000-8000-000000000008", V2 = "efefefef-0000-4000-8000-000000000009";

function fakeApi() {
  const calls: string[] = [];
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("ims/token")) return json({ access_token: "at", refresh_token: "rt2", expires_in: 86399 });
    if (url.startsWith("https://dl/")) return new Response(`conteudo ${url.slice(11)}`);
    const p = url.replace("https://api.frame.io/v4", "").replace(/[?&]page_size=100/, "");
    const table: Record<string, unknown> = {
      "/accounts": { data: [{ id: ACC, display_name: "Alex" }], links: {} },
      [`/accounts/${ACC}/workspaces`]: { data: [{ id: "w1", name: "Estúdio" }], links: {} },
      [`/accounts/${ACC}/workspaces/w1/projects`]: { data: [{ id: PROJ, name: "Comercial" }], links: {} },
      [`/accounts/${ACC}/projects/${PROJ}`]: { data: { id: PROJ, name: "Comercial", root_folder_id: ROOT } },
      [`/accounts/${ACC}/folders/${ROOT}/children`]: { data: [{ id: F1, name: "corte1.mov", type: "file", file_size: 13 }, { id: SUB, name: "Brutos", type: "folder" }, { id: STACK, name: "final.mp4", type: "version_stack" }], links: {} },
      [`/accounts/${ACC}/folders/${SUB}/children`]: { data: [{ id: F2, name: "cam A.mov", type: "file", file_size: 13 }], links: {} },
      [`/accounts/${ACC}/version_stacks/${STACK}/children`]: { data: [{ id: V1, name: "final.mp4", type: "file", created_at: "2026-01-01" }, { id: V2, name: "final.mp4", type: "file", created_at: "2026-02-01" }], links: {} },
    };
    for (const id of [F1, F2, V1, V2]) table[`/accounts/${ACC}/files/${id}?include=media_links.original`] = { data: { id, media_links: { original: { download_url: `https://dl/${id.slice(0, 4)}` } } } };
    if (p in table) return json(table[p]);
    return json({ errors: [{ detail: "not found" }] }, 404);
  }) as typeof fetch;
  return { f, calls };
}

function setup() {
  const store = new Store(null);
  const c = store.insert("connectors", { kind: "oauth", provider: "frameio", display_name: "Frame.io", url: null, status: "connected", approval: "ask", catalog_id: "frameio", config: {} } as never);
  const secrets = { [c.id]: JSON.stringify({ client_id: "cid", client_secret: "sec", refresh_token: "rt1" }) };
  const bot = store.insert("bots", { name: "Edu", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "auto", status: "running", error: null, started_at: null, finished_at: null } as never) as any;
  return { store, c, secrets, bot, conv, run };
}

test("tokens come from the sign-in on this Mac; a new refresh token replaces the old one", async () => {
  const { store, c, secrets, bot } = setup();
  const conn = frameioConnection(store, secrets, bot.id)!;
  assert.ok(conn);
  const saved: Array<[string, string]> = [];
  const { f } = fakeApi();
  assert.equal(await frameioToken(conn, f, (id, s) => { saved.push([id, s]); }), "at");
  assert.equal(saved[0][0], c.id);
  assert.equal(JSON.parse(saved[0][1]).refresh_token, "rt2");
  store.update("connectors", c.id, { config: { off_for: [bot.id] } } as never);
  assert.equal(frameioConnection(store, secrets, bot.id), null, "off for this Bot");
});

test("browse lists projects; a project link resolves to its folder; a folder downloads with subfolders and the latest version", async () => {
  const { store, secrets, bot, run, conv } = setup();
  const conn = frameioConnection(store, secrets)!;
  const { f } = fakeApi();
  assert.match(await frameioBrowse(conn, {}, f), /Comercial \[project bbbbbbbb/);
  const t = await resolveTarget(conn, `https://next.frame.io/project/${PROJ}`, f);
  assert.deepEqual(t, { account: ACC, kind: "folder", id: ROOT, name: "Comercial" });
  const ws = join(mkdtempSync(join(tmpdir(), "fio-")), "workspace");
  const said = await frameioDownload(store, conn, run, bot, ws, { target: `https://next.frame.io/project/${PROJ}` }, f);
  assert.match(said, /Downloading 3 file\(s\)/);
  for (let i = 0; i < 50 && !store.all("messages").some((m) => /^Baixei/.test(m.body)); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(readFileSync(join(ws, "Frame.io", "Comercial", "corte1.mov"), "utf8"), "conteudo eeee");
  assert.equal(readFileSync(join(ws, "Frame.io", "Comercial", "Brutos", "cam A.mov"), "utf8"), "conteudo ffff");
  assert.equal(readFileSync(join(ws, "Frame.io", "Comercial", "final.mp4"), "utf8"), "conteudo efef", "the latest version");
  assert.ok(!existsSync(join(ws, "..", ".botd", "downloads", `${F1}.mov`)), "no temporary file left");
  const msgs = store.all("messages").filter((m) => m.conversation_id === conv.id);
  assert.match(msgs.find((m) => m.kind === "status")!.body, /^Baixei 3 de 3 do Frame\.io/);
  assert.equal(msgs.filter((m) => m.kind === "file").length, 3, "a card per file");
});
