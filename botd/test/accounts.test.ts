// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, lstatSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listAccounts, accountEnv, accountOf } from "../src/accounts.ts";
import { splitChoice } from "../src/engines.ts";

function account(root: string, id: string, engine: string, label: string, signedIn: boolean) {
  mkdirSync(join(root, id), { recursive: true });
  writeFileSync(join(root, id, "account.json"), JSON.stringify({ engine, label }));
  if (signedIn) writeFileSync(join(root, id, "signed-in"), "");
}

test("a brain choice can name another account: engine, model and account come apart", () => {
  assert.deepEqual(splitChoice("cli:claude#opus~k3f9"), { engine: "cli:claude", model: "opus", account: "k3f9" });
  assert.deepEqual(splitChoice("cli:codex~ab12"), { engine: "cli:codex", model: null, account: "ab12" });
  assert.deepEqual(splitChoice("cli:claude#sonnet"), { engine: "cli:claude", model: "sonnet", account: null });
  assert.deepEqual(accountOf(null), { choice: null, account: null });
});

test("each account keeps its engine's sign-in in its own folder", () => {
  const root = mkdtempSync(join(tmpdir(), "acc-"));
  process.env.BOTD_ACCOUNTS_DIR = root;
  account(root, "work1", "claude", "Claude do trabalho", true);
  account(root, "gpt2", "codex", "ChatGPT da Ana", false);
  account(root, "agy3", "antigravity", "Antigravity 2", true);
  account(root, "nope", "chess", "x", true);
  const list = listAccounts();
  assert.deepEqual(list.map((a) => [a.id, a.engine, a.ready]).sort(), [["agy3", "antigravity", true], ["gpt2", "codex", false], ["work1", "claude", true]]);

  assert.deepEqual(accountEnv("work1", "claude"), { env: { CLAUDE_CONFIG_DIR: join(root, "work1") } });
  assert.match((accountEnv("gpt2", "codex") as { error: string }).error, /ainda não entrou/);
  writeFileSync(join(root, "gpt2", "auth.json"), "{}");
  assert.deepEqual(accountEnv("gpt2", "codex"), { env: { CODEX_HOME: join(root, "gpt2") } });
  assert.match((accountEnv("work1", "codex") as { error: string }).error, /outro cérebro/);
  assert.match((accountEnv("gone", "claude") as { error: string }).error, /não existe mais/);

  // Antigravity: a home of links to yours, except a .gemini of its own.
  const { env } = accountEnv("agy3", "antigravity") as { env: { HOME: string } };
  assert.equal(env.HOME, join(root, "agy3", "home"));
  assert.ok(lstatSync(join(env.HOME, ".gemini")).isDirectory() && !lstatSync(join(env.HOME, ".gemini")).isSymbolicLink());
  assert.ok(existsSync(join(env.HOME, ".gemini")));
  delete process.env.BOTD_ACCOUNTS_DIR;
});
