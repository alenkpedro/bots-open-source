// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The cloud botd's side of exec-protocol.ts. As a program it stands in for `limactl shell` (vm.ts's
// cloud backend makes every command in the computer "node exec-client.ts exec [--workdir W] -- argv…"):
// its stdin, stdout, stderr and exit code are the command's. As a module, cloudCall asks the
// supervisor to wake, check or put the computer to sleep.

import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { EXEC_PORT, FrameReader, STDOUT, STDERR, EXIT, FAIL, REPLY, type Request } from "./exec-protocol.ts";

const HOST = "127.0.0.1";

/** A control request ("state", "ensure", "stop"): the supervisor's JSON answer, or null when it can't be reached. */
export function cloudCall(request: Exclude<Request, { op: "exec" }>, timeoutMs = 5 * 60_000, port = EXEC_PORT): Promise<Record<string, unknown> | null> {
  return new Promise((done) => {
    const sock = connect({ host: HOST, port });
    const reader = new FrameReader();
    let answered = false;
    const finish = (v: Record<string, unknown> | null) => { if (answered) return; answered = true; clearTimeout(timer); sock.destroy(); done(v); };
    const timer = setTimeout(() => finish(null), timeoutMs);
    sock.on("connect", () => { sock.write(JSON.stringify(request) + "\n"); sock.end(); });
    sock.on("data", (chunk) => reader.push(chunk, (type, payload) => {
      if (type === REPLY) { try { finish(JSON.parse(payload.toString("utf8"))); } catch { finish(null); } }
      else if (type === FAIL) finish({ ok: false, error: payload.toString("utf8") });
    }));
    sock.on("error", () => finish(null));
    sock.on("close", () => finish(null));
  });
}

/** Runs argv in the computer with this process's stdio; resolves with its exit code. */
export function execThrough(argv: string[], workdir: string | undefined, io: { stdin: NodeJS.ReadableStream; stdout: NodeJS.WritableStream; stderr: NodeJS.WritableStream }, port = EXEC_PORT): Promise<number> {
  return new Promise((done) => {
    const sock = connect({ host: HOST, port });
    const reader = new FrameReader();
    let code: number | null = null;
    sock.on("connect", () => {
      sock.write(JSON.stringify({ op: "exec", argv, ...(workdir ? { workdir } : {}) }) + "\n");
      io.stdin.on("data", (b) => sock.write(b));
      io.stdin.on("end", () => sock.end());
      io.stdin.on("error", () => sock.end());
    });
    sock.on("data", (chunk) => reader.push(chunk, (type, payload) => {
      if (type === STDOUT) io.stdout.write(payload);
      else if (type === STDERR) io.stderr.write(payload);
      else if (type === EXIT) code = payload.readInt32BE(0);
      else if (type === FAIL) { io.stderr.write(`the Bots' computer in the cloud: ${payload.toString("utf8")}\n`); code = 255; }
    }));
    sock.on("error", (e) => { io.stderr.write(`can't reach the Bots' computer in the cloud: ${e.message}\n`); code ??= 255; });
    sock.on("close", () => done(code ?? 255));
  });
}

// As a program: node exec-client.ts exec [--workdir DIR] -- argv…
const SELF = fileURLToPath(import.meta.url);
/** This file's path (vm.ts runs it as the computer's "tool"); sealed (botd/seal), the exec-client.mjs
 *  next to whichever bundle this code was built into. */
export const EXEC_CLIENT = SELF.endsWith(".ts") ? SELF : fileURLToPath(new URL("./exec-client.mjs", import.meta.url));

// The name check too: sealed, this code also sits inside main.mjs, where SELF is main.mjs itself.
if (process.argv[1] && /exec-client\.(ts|mjs)$/.test(process.argv[1]) && resolve(process.argv[1]) === SELF) {
  const args = process.argv.slice(2);
  if (args[0] !== "exec") { process.stderr.write("usage: exec-client.ts exec [--workdir DIR] -- command…\n"); process.exit(2); }
  let i = 1, workdir: string | undefined;
  if (args[i] === "--workdir") { workdir = args[i + 1]; i += 2; }
  if (args[i] === "--") i++;
  const argv = args.slice(i);
  if (!argv.length) { process.stderr.write("no command\n"); process.exit(2); }
  // No top-level await: vm.ts imports this file, and sealed (botd/seal) one would make every module
  // in vm.ts's import cycle start asynchronously, and botd would hang at start.
  void execThrough(argv, workdir, { stdin: process.stdin, stdout: process.stdout, stderr: process.stderr }).then((code) => {
    // Exit once what was written is out (a pipe drops what's still buffered at exit).
    process.stdout.write("", () => process.stderr.write("", () => process.exit(code)));
  });
}
