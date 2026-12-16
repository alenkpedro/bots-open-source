// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Saving a password or your contact data with /usr/bin/security put the value in its command line, where
// any program listing the Mac's processes could read it for that instant (Alex, 25/10). `security -i`
// reads its commands from stdin instead: the value never shows up in the process list.

import { spawn } from "node:child_process";

/** One argument for `security -i`'s parser: in double quotes, with \ and " escaped. */
export function quoteArg(a: string): string { return `"${a.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`; }

/** The line `security -i` reads; null for a value it can't carry (a line break would end the command). */
export function interactiveLine(args: string[]): string | null {
  return args.some((a) => /[\r\n]/.test(a)) ? null : args.map(quoteArg).join(" ");
}

/**
 * Runs one `security` command through stdin. `security -i` always exits 0, so a failure is read from
 * what it prints ("returned -25300"); that output never leaves here (it can echo the command).
 */
export function securityViaStdin(args: string[], timeoutMs = 10_000): Promise<{ ok: boolean }> {
  const line = interactiveLine(args);
  if (!line) return Promise.resolve({ ok: false });
  return new Promise((done) => {
    const child = spawn("/usr/bin/security", ["-i"], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => { out += String(d); });
    child.stderr.on("data", (d) => { out += String(d); });
    const timer = setTimeout(() => { child.kill(); done({ ok: false }); }, timeoutMs);
    child.on("error", () => { clearTimeout(timer); done({ ok: false }); });
    child.on("close", () => { clearTimeout(timer); done({ ok: !/returned -\d+|unknown command/i.test(out) }); });
    child.stdin.end(`${line}\n`);   // the end of stdin ends the session (there is no "quit")
  });
}
