// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Your own servers over SSH (Alex 01/11): only the address is kept; the Bot uses this computer's ssh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/store.ts";
import { serverAddress, serversRule, sshServers } from "../src/servers.ts";

test("an address ssh takes: user@host, an optional port", () => {
  assert.deepEqual(serverAddress("pedro@vps.exemplo.com"), { target: "pedro@vps.exemplo.com", port: 22 });
  assert.deepEqual(serverAddress(" ssh root@10.0.0.2:2222 "), { target: "root@10.0.0.2", port: 2222 });
  assert.equal(serverAddress("vps.exemplo.com"), null, "who to sign in as is needed");
  assert.equal(serverAddress("pedro@vps; rm -rf /"), null, "nothing else rides along");
  assert.equal(serverAddress("pedro@vps:99999"), null);
});

test("the Bot is told how to reach each connected server, and only those", () => {
  const store = new Store(null);
  const add = (name: string, url: string, status = "connected") => store.insert("connectors", { kind: "builtin", provider: "ssh", display_name: name, config: { url }, status, approval: "ask" } as never);
  add("VPS", "pedro@vps.exemplo.com:2222");
  add("Velho", "root@old.exemplo.com", "disabled");
  add("Quebrado", "sem-usuario.com");
  assert.deepEqual(sshServers(store).map((s) => s.name), ["VPS"]);
  const rule = serversRule(sshServers(store));
  assert.match(rule, /VPS: ssh -o BatchMode=yes -o ConnectTimeout=15 -p 2222 pedro@vps\.exemplo\.com/);
  assert.equal(serversRule([]), "");
});

test("a local server's environment: a token, or user:password in two, and the site's address", async () => {
  const { stdioEnv } = await import("../src/connectors.ts");
  assert.deepEqual(stdioEnv({ secret: { as: "env", name: "TOKEN" } }, "abc"), { TOKEN: "abc" });
  const wp = { secret: { as: "env-pair", names: ["WP_API_USERNAME", "WP_API_PASSWORD"] }, url: "https://meusite.com", url_env: "WP_API_URL" };
  assert.deepEqual(stdioEnv(wp, "pedro: abcd efgh ijkl"), { WP_API_USERNAME: "pedro", WP_API_PASSWORD: "abcd efgh ijkl", WP_API_URL: "https://meusite.com" });
  assert.deepEqual(stdioEnv(wp, "sem-dois-pontos"), { WP_API_URL: "https://meusite.com" }, "no user: nothing guessed");
});
