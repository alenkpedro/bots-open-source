// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Me acorda quando terminar": a Bot leaves a build or an export running and is woken when it ends.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alive, loadWatches, tail, wakeText, watchProcess } from "../src/watches.ts";
import { leftRunning } from "../src/agent.ts";

test("wake_when_done watches a running process; what the Bot reads when it ends has the log's end", async () => {
  const dir = mkdtempSync(join(tmpdir(), "watch-")), path = join(dir, "watches.json"), log = join(dir, "build.log");
  writeFileSync(log, "compilando…\n** BUILD SUCCEEDED **\n");
  const job = spawn("sleep", ["30"], { stdio: "ignore" });
  assert.match(watchProcess("bot", "conv", { pid: job.pid, log, note: "build iOS" }, path), /woken here/);
  assert.equal(loadWatches(path)[0].pid, job.pid);
  assert.match(watchProcess("bot", "conv", { pid: 0, note: "x" }, path), /process id/);
  assert.match(watchProcess("bot", "conv", { pid: 999_999, note: "x" }, path), /isn't running/);
  assert.equal(alive(job.pid!), true);
  job.kill(); await new Promise((r) => job.once("exit", r));
  assert.equal(alive(job.pid!), false);
  const text = wakeText({ ...loadWatches(path)[0], started: Date.now() - 6 * 60_000 });
  assert.match(text, /finished \(6 min\): build iOS/);
  assert.match(text, /BUILD SUCCEEDED/);
  assert.equal(tail(join(dir, "nope.log")), "");
});

test("a turn that ends with something running is looked at again, long reports and gerunds included", () => {
  assert.ok(leftRunning("Parei o build anterior e comecei outro com tudo junto (commit 7067dd8f). Às 15:46 confiro se passou, instalo nos dois simuladores e chamo a Mila e o Iago para conferirem de novo. ".repeat(3)));
  assert.ok(leftRunning("O seu look já está nos 388 outros clipes e todos foram medidos; agora ele está aplicando a correção por clipe e medindo de novo."));
  assert.ok(leftRunning("A exportação está renderizando, te aviso quando acabar."));
  assert.ok(!leftRunning("Pronto, Alex: a v09 tem 11 min, sem os silêncios do começo."));
  assert.ok(!leftRunning("Quer que eu já exporte?"));
});

test("a command still running in a turn is seen, so a new message waits instead of cutting it", async () => {
  const { beginTimings, toolStarted, toolEnded, runningCommand, endTimings } = await import("../src/timings.ts");
  beginTimings("r1", "b1");
  assert.equal(runningCommand("r1"), null);
  toolStarted("r1", "t1", "Read");
  assert.equal(runningCommand("r1"), null, "reading a file isn't a command");
  toolStarted("r1", "t2", "Bash");
  assert.equal(runningCommand("r1"), "Bash");
  toolEnded("r1", "t2");
  assert.equal(runningCommand("r1"), null);
  endTimings("r1");
});

test("a Claude Code session keeps the memory it started with; what changed goes with the message", async () => {
  const { memoryForTurn, keepSessionMemory } = await import("../src/cli-agent.ts");
  const first = "What you remember:\n- [aaaaaaaa] (fact) mora em SP\n- [bbbbbbbb] (preference) respostas curtas";
  assert.deepEqual(memoryForTurn(null, first), { system: first, delta: "" }, "a new session takes it as it is");
  keepSessionMemory("s1", first);
  assert.deepEqual(memoryForTurn("s1", first), { system: first, delta: "" });
  const later = "What you remember:\n- [aaaaaaaa] (fact) mora em SP\n- [cccccccc] (fact) tem um gato";
  const t = memoryForTurn("s1", later);
  assert.equal(t.system, first, "the system prompt stays the same, so the cache holds");
  assert.match(t.delta, /tem um gato/);
  assert.match(t.delta, /forgotten or replaced\): bbbbbbbb/);
});
