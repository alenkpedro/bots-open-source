// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Engine updates: the newer version of each agent CLI (npm, or Grok's own check) and updating with its
// own command. No network and no real CLI: run and fetch are fakes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EngineUpdates, versionOf, compare, percentIn } from "../src/engine-updates.ts";
import { startSecretRelay } from "../src/secret-relay.ts";

const npm: Record<string, string> = { "@anthropic-ai/claude-code": "2.1.306", "@openai/codex": "0.160.1", "@opencode/cli": "2.1.2" };
function fakes(installed: string[], calls: string[][] = []) {
  return {
    path: (name: string) => installed.includes(name) ? (name === "opencode" ? "/x/node_modules/@opencode/cli/bin/opencode" : `/bin/${name}`) : null,
    fetch: async (url: string) => { const pkg = decodeURIComponent(url.split("registry.npmjs.org/")[1].replace(/\/latest$/, "")); return { ok: !!npm[pkg], json: async () => ({ version: npm[pkg] }) }; },
    run: async (bin: string, args: string[], _t: number, onOut?: (c: string) => void) => {
      calls.push([bin, ...args]);
      if (bin === "/x/node_modules/@opencode/cli/bin/opencode" && args[0] === "upgrade") {
        for (const c of ["Baixando 12%", "\r███ 47%", "\r███ 30%", "\r█████ 100% pronto"]) onOut?.(c);
      }
      if (args[0] === "--version") return { ok: true, out: { "/bin/claude": "2.1.304 (Claude Code)", "/bin/codex": "codex-cli 0.160.1" }[bin] ?? "opencode v2.0.32" };
      if (args.join(" ") === "update --check --json") return { ok: true, out: 'checking…\n{"currentVersion":"1.0.52","latestVersion":"1.0.62","updateAvailable":true}' };
      if (bin === "/bin/grok" && args[0] === "update") return { ok: false, out: "error: network is down" };
      return { ok: true, out: "updated" };
    },
  };
}

test("versions: read from what each CLI prints, compared by number", () => {
  assert.equal(versionOf("codex-cli 0.160.1"), "0.160.1");
  assert.equal(versionOf("opencode v2.0.32"), "2.0.32");
  assert.equal(versionOf("nada"), null);
  assert.equal(compare("2.1.306", "2.1.304"), 1);
  assert.equal(compare("0.163.0", "0.160.10"), 1);
  assert.equal(compare("1.0.9", "1.0.10"), -1);
  assert.equal(compare("2.1.2", "2.1.2"), 0);
});

test("percentIn: the last percentage in a progress line, or none", () => {
  assert.equal(percentIn("Downloading ████░░ 42%"), 42);
  assert.equal(percentIn("10% … 55.5 %"), 55);
  assert.equal(percentIn("Updated to 2.1.306"), null);
  assert.equal(percentIn("250%"), null);
});

test("check: only engines with a newer version, from npm or Grok's own check; one up to date isn't listed", async () => {
  const u = new EngineUpdates(fakes(["claude", "codex", "opencode", "grok"]) as never);
  await u.check(true);
  assert.deepEqual(Object.fromEntries(u.get()), {
    "cli:claude": { current: "2.1.304", latest: "2.1.306" },
    "cli:opencode": { current: "2.0.32", latest: "2.1.2" },
    "cli:grok": { current: "1.0.52", latest: "1.0.62" },
  });
});

test("update: runs the CLI's own command; success clears the notice, failure says why", async () => {
  const calls: string[][] = [];
  const u = new EngineUpdates(fakes(["claude", "opencode", "grok"], calls) as never);
  await u.check(true);
  const seen: number[] = [];
  assert.deepEqual(await u.update("cli:opencode", (p) => seen.push(p)), { ok: true });
  assert.deepEqual(seen, [12, 47, 100], "what the CLI printed, never backwards");
  assert.deepEqual(calls.at(-1), ["/x/node_modules/@opencode/cli/bin/opencode", "upgrade"]);
  assert.equal(u.get().has("cli:opencode"), false);
  const failed = await u.update("cli:grok");
  assert.equal(failed.ok, false);
  assert.match((failed as { why: string }).why, /network is down/);
  assert.equal(u.get().has("cli:grok"), true, "still offered after a failure");
  assert.deepEqual(await u.update("cli:antigravity"), { ok: false, why: "Esse motor não se atualiza por aqui." });
});

test("the private channel's engine_update runs it and answers with the nonce", async () => {
  const sent: Array<[string, Record<string, unknown>]> = [];
  let handler: (event: string, p: Record<string, unknown>) => void = () => {};
  const asked: string[] = [];
  startSecretRelay((fn) => { handler = fn; return { send: async (e: string, p: Record<string, unknown>) => { sent.push([e, p]); } } as never; },
    (v) => v, "/dev/null", undefined, { update: async (id, progress) => { asked.push(id); progress?.(100); return { ok: true }; } });
  handler("engine_update", { nonce: "n1", engine: "cli:claude" });
  handler("engine_update", { nonce: "n2", engine: "rm -rf /" });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(asked, ["cli:claude"]);
  assert.deepEqual(sent, [["engine_progress", { nonce: "n1", engine: "cli:claude", pct: 100 }], ["failed", { nonce: "n2", why: "Pedido inválido." }], ["saved", { nonce: "n1", engine: "cli:claude" }]]);
});
