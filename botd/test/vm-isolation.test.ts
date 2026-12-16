// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The Bots' computer: the firewall that keeps it off this Mac, the maintenance mark, and long waits
// to botd (request_login, takeovers) that used to die at 300 s. No VM, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { spawn, execFileSync } from "node:child_process";

process.env.BOTD_DATA_DIR = mkdtempSync(join(tmpdir(), "botd-vmiso-"));
const { firewallScript, inMaintenance, MAINTENANCE_FILE, MANUAL_FILE, ensureVm, TUNE, tuneScript, launcherScript } = await import("../src/vm.ts");
const { BROWSER_SCRIPT } = await import("../src/screens.ts");

test("firewall: replies, DNS and DHCP to the Mac pass, the bridge's port passes, the rest is refused", () => {
  const s = firewallScript([50123, 50123, 0, 70000]);
  const rules = s.slice(s.indexOf("*filter"), s.indexOf("COMMIT") + 6).split("\n");
  assert.deepEqual(rules, [
    "*filter", ":BOTS-HOST - [0:0]", "-F BOTS-HOST",
    "-A BOTS-HOST -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN",
    "-A BOTS-HOST -p udp --dport 53 -j RETURN", "-A BOTS-HOST -p tcp --dport 53 -j RETURN",
    "-A BOTS-HOST -p udp --dport 67 -j RETURN",
    "-A BOTS-HOST -p tcp --dport 50123 -j RETURN",
    "-A BOTS-HOST -j REJECT", "COMMIT",
  ]);
  // Only traffic to the Mac goes through the chain (the internet doesn't), and the jump is added once.
  assert.match(s, /getent ahostsv4 host\.lima\.internal/);
  assert.match(s, /iptables -C OUTPUT -d "\$h" -j BOTS-HOST 2>\/dev\/null \|\| sudo iptables -I OUTPUT 1 -d "\$h" -j BOTS-HOST/);
  assert.match(s, /iptables-restore --noflush/);
  assert.match(s, /echo firewall-ok$/);
});

test("TUNE gives older VMs the launcher that clears a dead Chromium's lock", () => {
  assert.match(TUNE, /grep -q bots-singleton-v1/);
  assert.ok(TUNE.includes(BROWSER_SCRIPT));
});

/** The port a launcher hands Chromium for screen n: run with a stand-in chromium that prints its arguments. */
function launchedPort(script: string, n: number): string {
  const dir = mkdtempSync(join(tmpdir(), "botd-launcher-"));
  writeFileSync(join(dir, "chromium"), "#!/bin/sh\necho \"$@\"\n", { mode: 0o755 });
  writeFileSync(join(dir, "bots-browser"), script, { mode: 0o755 });
  const out = execFileSync("/bin/sh", [join(dir, "bots-browser")], { env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, BOTS_SCREEN: String(n) }, encoding: "utf8" });
  return /--remote-debugging-port=(\d+)/.exec(out)?.[1] ?? "";
}

test("on WSL screen 1's browser listens on 47222 itself; Lima keeps 9222, forwarded to 47222 (testers, 26/10)", { skip: process.platform === "win32" }, () => {
  // Nothing forwards 9222 on WSL: botd knocked on 47222, the browser never answered, the Bot used the PC's own Chrome.
  assert.equal(launchedPort(launcherScript(true), 1), "47222");
  assert.equal(launchedPort(launcherScript(true), 2), "9223");
  assert.equal(launchedPort(launcherScript(false), 1), "9222");
  assert.equal(launcherScript(false), BROWSER_SCRIPT);
});

test("TUNE on WSL replaces the 9222 launcher it gave before and closes the browser left on 9222", () => {
  const wsl = tuneScript(true);
  assert.match(wsl, /grep -q bots-wsl-port-v1/);
  assert.ok(wsl.includes(launcherScript(true)));
  assert.match(launcherScript(true), /bots-wsl-port-v1/);
  assert.match(launcherScript(true), /bots-singleton-v1/);
  assert.match(wsl, /pkill -TERM -f "\[c\]hromium\.\*remote-debugging-port=9222\( \|\$\)"/);
  // Lima's is what it was, and WSL makes no swap file (its interop is off, so the kernel tells it apart).
  assert.equal(TUNE, tuneScript(false));
  assert.doesNotMatch(TUNE, /pkill/);
  assert.match(wsl, /grep -qi microsoft \/proc\/sys\/kernel\/osrelease/);
});

test("a browser that doesn't answer is said, never replaced by the user's own (testers, 26/10)", async () => {
  const { COMPUTER_RULES } = await import("../src/vm.ts");
  const { noComputerNote } = await import("../src/cli-agent.ts");
  assert.match(COMPUTER_RULES, /If the browser_\* tools fail, don't open the site on the (Mac|PC) instead \(a command like start or open, the user's own browser/);
  assert.match(noComputerNote("missing"), /nor on the (Mac|PC) itself \(start, open, the user's own browser or windows\)/);
});

test("the maintenance mark (the app resizing or restoring the VM) counts while fresh, not when left behind", () => {
  rmSync(MAINTENANCE_FILE(), { force: true });
  assert.equal(inMaintenance(), false);
  writeFileSync(MAINTENANCE_FILE(), "resize");
  assert.equal(inMaintenance(), true);
  const old = new Date(Date.now() - 16 * 60_000);
  utimesSync(MAINTENANCE_FILE(), old, old);
  assert.equal(inMaintenance(), false);
  rmSync(MAINTENANCE_FILE(), { force: true });
});

test("kept off in Ajustes, botd doesn't start the computer by itself; Acordar on the phone still does (Pessoa2, 28/10)", { skip: process.platform === "win32" }, async () => {
  // A limactl of our own: the computer is off, and every "start" is written down.
  const dir = mkdtempSync(join(tmpdir(), "botd-limactl-"));
  const starts = join(dir, "starts");
  const bin = join(dir, "limactl");
  writeFileSync(bin, `#!/bin/sh\nif [ "$1" = list ]; then echo '{"status":"Stopped"}'; exit 0; fi\nif [ "$1" = start ]; then echo start >> "${starts}"; exit 1; fi\nexit 0\n`, { mode: 0o755 });
  const before = process.env.BOTD_LIMACTL;
  process.env.BOTD_LIMACTL = bin;
  const started = () => { try { return readFileSync(starts, "utf8").split("\n").filter(Boolean).length; } catch { return 0; } };
  try {
    writeFileSync(MANUAL_FILE(), "");
    assert.equal(await ensureVm(), false);
    assert.equal(started(), 0);
    await ensureVm({ byYou: true });
    assert.equal(started(), 1);
    rmSync(MANUAL_FILE(), { force: true });
    await ensureVm();
    assert.equal(started(), 2);
  } finally {
    rmSync(MANUAL_FILE(), { force: true });
    if (before === undefined) delete process.env.BOTD_LIMACTL; else process.env.BOTD_LIMACTL = before;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the Bot's tools wait for botd's answer however long it takes (Node's http, not fetch)", async () => {
  // botd's bridge answering only after a while (you typing a sign-in): the answer still arrives.
  const server = createServer((req, res) => {
    let body = ""; req.on("data", (c) => { body += c; });
    req.on("end", () => setTimeout(() => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ result: `got ${JSON.parse(body).text} with ${req.headers.authorization}` })); }, 400));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const child = spawn(process.execPath, [join(import.meta.dirname, "..", "src", "approval-mcp.ts")], {
    env: { ...process.env, BOTD_BRIDGE_URL: `http://127.0.0.1:${port}`, BOTD_APPROVE_TOKEN: "t0k" }, stdio: ["pipe", "pipe", "inherit"],
  });
  let out = "";
  child.stdout.on("data", (b) => { out += b; });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "remember", arguments: { text: "isso", kind: "fact" } } }) + "\n");
  const end = Date.now() + 8000;
  while (!out.includes("\n") && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  child.kill(); server.close();
  const answer = JSON.parse(out.split("\n")[0]);
  assert.equal(answer.id, 1);
  assert.match(JSON.stringify(answer.result), /got isso with Bearer t0k/);
});
