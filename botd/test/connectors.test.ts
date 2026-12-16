// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.ts";
import { connectorSetup, connectorActionLabel, readSecrets, refreshOAuthTokens } from "../src/connectors.ts";
import { skillsPrompt } from "../src/skills.ts";

function add(store: Store, row: Record<string, unknown>) {
  return store.insert("connectors", { kind: "mcp", provider: "custom", url: null, status: "connected", approval: "ask", catalog_id: null, config: {}, ...row } as never);
}

test("connected connectors become MCP servers, with the token from this Mac only", () => {
  const store = new Store(null);
  const docs = add(store, { display_name: "Documentação", config: { transport: "http", url: "https://mcp.example/docs" }, approval: "free" });
  const notion = add(store, { display_name: "Notion", config: { transport: "stdio", command: "npx", args: ["-y", "pkg"], secret: { as: "env", name: "NOTION_TOKEN" } } });
  const gh = add(store, { display_name: "GitHub", config: { transport: "http", url: "https://gh.example/mcp", secret: { as: "header", name: "Authorization", prefix: "Bearer " } } });
  add(store, { display_name: "Pausado", config: { transport: "http", url: "https://x" }, status: "disabled" });
  const setup = connectorSetup(store, { [notion.id]: "ntn_secret", [gh.id]: "ghp_secret" });
  assert.deepEqual(Object.keys(setup.servers).sort(), ["c_documentacao", "c_github", "c_notion"]);
  assert.deepEqual(setup.servers.c_notion, { command: "npx", args: ["-y", "pkg"], env: { NOTION_TOKEN: "ntn_secret" } });
  assert.deepEqual(setup.servers.c_github, { type: "http", url: "https://gh.example/mcp", headers: { Authorization: "Bearer ghp_secret" } });
  assert.deepEqual(setup.servers.c_documentacao, { type: "http", url: "https://mcp.example/docs" });
  assert.deepEqual(setup.allowed, ["mcp__c_documentacao"], "only free connectors skip the card");
  assert.match(setup.note, /Notion .*asks the user/);
  assert.ok(docs);
});

test("a connector waiting for its token is left out and named in the prompt", () => {
  const store = new Store(null);
  add(store, { display_name: "Notion", config: { transport: "stdio", command: "npx", secret: { as: "env", name: "NOTION_TOKEN" } } });
  const setup = connectorSetup(store, {});
  assert.deepEqual(setup.servers, {});
  assert.match(setup.note, /waiting for the user to paste a token.*Notion/);
});

test("two connectors with the same name get different servers; approval cards read like a person", () => {
  const store = new Store(null);
  add(store, { display_name: "Docs", config: { url: "https://a" } });
  add(store, { display_name: "Docs", config: { url: "https://b" } });
  const setup = connectorSetup(store, {});
  assert.deepEqual(Object.keys(setup.servers), ["c_docs", "c_docs_2"]);
  assert.equal(connectorActionLabel("mcp__c_docs_2__resolve-library-id", setup.names), "Docs: resolve library id");
  assert.equal(connectorActionLabel("Bash", setup.names), null);
});

test("the secrets file is read as id → token, and a broken file means no secrets", () => {
  const dir = mkdtempSync(join(tmpdir(), "sec-"));
  writeFileSync(join(dir, "a.json"), JSON.stringify({ x: "1" }));
  writeFileSync(join(dir, "b.json"), "{oops");
  assert.deepEqual(readSecrets(join(dir, "a.json")), { x: "1" });
  assert.deepEqual(readSecrets(join(dir, "b.json")), {});
  assert.deepEqual(readSecrets(join(dir, "none.json")), {});
});

test("a key that goes in the address (Tavily) is added to the URL, not a header", () => {
  const store = new Store(null);
  const t = add(store, { display_name: "Tavily", config: { transport: "http", url: "https://mcp.tavily.com/mcp/", secret: { as: "query", name: "tavilyApiKey" } } });
  const setup = connectorSetup(store, { [t.id]: "tvly-123" });
  assert.deepEqual(setup.servers.c_tavily, { type: "http", url: "https://mcp.tavily.com/mcp/?tavilyApiKey=tvly-123" });
});

test("apps you log in to: the access token goes in the header and is renewed before it expires", async () => {
  const dir = mkdtempSync(join(tmpdir(), "oauth-"));
  const path = join(dir, "connector-secrets.json");
  const store = new Store(null);
  const slack = add(store, { display_name: "Slack", config: { transport: "http", url: "https://mcp.slack.example/mcp", secret: { as: "oauth" } } });
  const tokens = { access_token: "old", refresh_token: "r1", expires_at: 1000, token_endpoint: "https://login.example/token", client_id: "cid", resource: "https://mcp.slack.example/mcp" };
  writeFileSync(path, JSON.stringify({ [slack.id]: JSON.stringify(tokens), other: "plain-token" }));
  assert.deepEqual((connectorSetup(store, readSecrets(path)).servers.c_slack as any).headers, { Authorization: "Bearer old" });
  let sent = "";
  const fake = (async (_url: string, init: any) => { sent = String(init.body); return new Response(JSON.stringify({ access_token: "new", expires_in: 3600 })); }) as typeof fetch;
  assert.equal(await refreshOAuthTokens(path, 900, fake), 1);
  assert.match(sent, /grant_type=refresh_token&refresh_token=r1&client_id=cid/);
  const after = readSecrets(path);
  assert.equal(JSON.parse(after[slack.id]).access_token, "new");
  assert.equal(JSON.parse(after[slack.id]).refresh_token, "r1", "kept when the server doesn't rotate it");
  assert.equal(after.other, "plain-token");
  assert.equal(await refreshOAuthTokens(path, 900, fake), 0, "fresh tokens are left alone");
});

test("an app turned off for a Bot is left out of that Bot's turns only, and the others keep their names", () => {
  const store = new Store(null);
  add(store, { display_name: "Docs", config: { url: "https://a", off_for: ["bot-a"] } });
  add(store, { display_name: "Docs", config: { url: "https://b" } });
  const skill = store.insert("skills", { slug: "resumo-docs", name: "Resumo", instructions: "x", when_to_use: null, status: "active", bot_id: null, connector_id: store.all("connectors")[0].id } as never);
  assert.deepEqual(Object.keys(connectorSetup(store, {}, "bot-a").servers), ["c_docs_2"]);
  assert.deepEqual(Object.keys(connectorSetup(store, {}, "bot-b").servers), ["c_docs", "c_docs_2"]);
  assert.deepEqual(Object.keys(connectorSetup(store, {}).servers), ["c_docs", "c_docs_2"]);
  const bot = (id: string) => ({ id }) as never;
  assert.doesNotMatch(skillsPrompt(store, bot("bot-a")), /resumo-docs/);
  assert.match(skillsPrompt(store, bot("bot-b")), /resumo-docs/);
  assert.ok(skill);
});

test("Apps do Mac (Cua Driver): the home folder in its command, one card per task, and how to use it in the prompt", async () => {
  const { homedir } = await import("node:os");
  const { isReadOnlyAppTool } = await import("../src/reviewer.ts");
  const store = new Store(null);
  add(store, { display_name: "Apps do Mac", provider: "mac-apps", catalog_id: "mac-apps", approval: "auto", config: { transport: "stdio", command: "~/.local/bin/cua-driver", args: ["mcp"] } });
  const setup = connectorSetup(store, {});
  const [name] = Object.keys(setup.servers);
  assert.deepEqual(setup.servers[name], { command: `${homedir()}/.local/bin/cua-driver`, args: ["mcp"] });
  assert.deepEqual(setup.perTask, [name]);
  assert.match(setup.note, /get_guide.*background/s);
  const bot = store.insert("bots", { name: "Lia", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  assert.match(connectorSetup(store, {}, bot.id).note, /session "Lia".*set_agent_cursor_enabled/s, "her own cursor, by her name");
  assert.ok(isReadOnlyAppTool(`mcp__${name}__screenshot`) && isReadOnlyAppTool(`mcp__${name}__get_window_state`));
  assert.ok(!isReadOnlyAppTool(`mcp__${name}__click`) && !isReadOnlyAppTool(`mcp__${name}__type_text`));
});
