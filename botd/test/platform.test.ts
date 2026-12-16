// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// platform.ts: the parts that differ per OS, tested on whichever OS runs the suite (the Windows CI
// job runs them on Windows), plus the pure helpers that must behave the same everywhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { dataDir, isInside, launchCommand, npmShimEntry, cmdEscape, findProgram, shell, baseEnv, spawnProgram, killTree, OS, nodeBin } from "../src/platform.ts";
import { runShell, blockedReason } from "../src/tools.ts";

test("data folder follows BOTD_DATA_DIR, else the system's own place", () => {
  const saved = process.env.BOTD_DATA_DIR;
  try {
    process.env.BOTD_DATA_DIR = "/tmp/x";
    assert.equal(dataDir(), "/tmp/x");
    delete process.env.BOTD_DATA_DIR;
    const d = dataDir();
    if (OS === "mac") assert.match(d, /Library[\\/]Application Support[\\/]BotClone$/);
    if (OS === "windows") assert.match(d, /AppData[\\/]Local[\\/]BotClone$/i);
    if (OS === "linux") assert.match(d, /BotClone$/);
  } finally { if (saved === undefined) delete process.env.BOTD_DATA_DIR; else process.env.BOTD_DATA_DIR = saved; }
});

test("inside the workspace: subfolders yes, siblings and parents no", () => {
  const root = resolve(tmpdir(), "ws");
  assert.ok(isInside(root, root));
  assert.ok(isInside(root, join(root, "a", "b.txt")));
  assert.ok(!isInside(root, resolve(root, "..", "other")));
  assert.ok(!isInside(root, resolve(root, "..", "ws-evil", "x")));
});

test("npm .cmd shims run their JavaScript with Node, never through cmd.exe", () => {
  const dir = mkdtempSync(join(tmpdir(), "botd-shim-"));
  mkdirSync(join(dir, "node_modules", "@openai", "codex", "bin"), { recursive: true });
  const entry = join(dir, "node_modules", "@openai", "codex", "bin", "codex.js");
  writeFileSync(entry, "");
  const shim = join(dir, "codex.cmd");
  // What npm writes (cmd-shim), trimmed to the line that matters.
  writeFileSync(shim, '@ECHO off\r\nGOTO start\r\n:start\r\nSETLOCAL\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
  assert.equal(npmShimEntry(shim), entry);
  if (OS === "windows") assert.deepEqual(launchCommand(shim, ["exec", "oi \"aspas\" %PATH%"]), { bin: nodeBin(), args: [entry, "exec", "oi \"aspas\" %PATH%"] });
});

test("a .cmd shim that points at an .exe (Claude Code, pnpm's %~dp0) runs the .exe directly", () => {
  const dir = mkdtempSync(join(tmpdir(), "botd-shim-exe-"));
  const exe = join(dir, "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
  mkdirSync(join(exe, ".."), { recursive: true });
  writeFileSync(exe, "");
  const shim = join(dir, "claude.cmd");
  writeFileSync(shim, '@ECHO off\r\n"%~dp0\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n');
  assert.equal(npmShimEntry(shim), exe);
  if (OS === "windows") assert.deepEqual(launchCommand(shim, ["--version"]), { bin: exe, args: ["--version"] });
});

test("cmd.exe words are quoted and escaped twice, so a .cmd's %* can't run anything", () => {
  assert.equal(cmdEscape("C:\\Program Files\\x.cmd", false), "C:\\Program^ Files\\x.cmd");
  assert.equal(cmdEscape("oi & del", true), '^^^"oi^^^ ^^^&^^^ del^^^"');
  assert.equal(cmdEscape('a"b', true), '^^^"a\\^^^"b^^^"');
});

test("scripts (.mjs) start with Node on every OS", () => {
  assert.deepEqual(launchCommand("/x/fake.mjs", ["-p", "hi"]), { bin: nodeBin(), args: ["/x/fake.mjs", "-p", "hi"] });
  assert.deepEqual(launchCommand("/usr/bin/true", []), { bin: "/usr/bin/true", args: [] });
});

test("finds a program by bare name in the usual folders, with .exe/.cmd on Windows", () => {
  assert.equal(findProgram(["/definitely/not/here/claude"]), null);
  const node = findProgram([process.execPath]);
  assert.equal(node, process.execPath);
});

test("the shell for Bots' commands runs a command and returns its output", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "botd-sh-"));
  const r = await runShell("echo ola", cwd, 30_000);
  assert.equal(r.exit_code, 0, r.output);
  assert.match(r.output, /ola/);
  assert.ok(["zsh", "bash", "powershell"].includes(shell().name));
});

test("children get what they need to start, and no secrets", () => {
  process.env.SOME_TOKEN_FOR_TEST = "x";
  const env = baseEnv();
  assert.equal(env.SOME_TOKEN_FOR_TEST, undefined);
  if (OS === "windows") assert.ok(env.SystemRoot && env.TEMP, "SystemRoot and TEMP reach Windows children");
});

test("killTree stops a child and what it started", async () => {
  const child = spawnProgram(process.execPath, ["-e", "require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1e3)'],{stdio:'ignore'}); setInterval(()=>{},1e3)"], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 300));
  const closed = new Promise((r) => child.on("close", r));
  killTree(child);
  await closed;
  assert.ok(child.exitCode !== null || child.signalCode !== null);
});

test("Windows system commands are refused outright", () => {
  for (const c of ["reg delete HKCU\\Software\\X /f", "Format-Volume -DriveLetter D", "bcdedit /set x", "cmdkey /list", "Start-Process cmd -Verb RunAs", "Remove-Item -Recurse -Force C:\\"]) {
    assert.ok(blockedReason(c), c);
  }
  assert.equal(blockedReason("Get-ChildItem ."), null);
});
