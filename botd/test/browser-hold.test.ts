// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { BROWSER_FLAGS, marked, pointFrom, POINTED } from "../src/browser-hold.ts";
import { cursorSlide } from "../src/approval-bridge.ts";
import { execFileSync } from "node:child_process";
import { startCdpRelay, relayScreen } from "../src/takeover.ts";
import { browserServer } from "../src/cli-agent.ts";
import { takeoverFile } from "../src/screens.ts";

const HOLD = fileURLToPath(new URL("../src/browser-hold.ts", import.meta.url));

test("clicks fail in seconds, not 15 minutes (a covered button hung the Bot up to 12 min)", () => {
  const at = (flag: string) => Number(BROWSER_FLAGS[BROWSER_FLAGS.indexOf(flag) + 1]);
  assert.ok(at("--timeout-action") <= 15_000);
  assert.ok(at("--timeout-navigation") <= 60_000);
});

test("the takeover mark counts only while fresh", () => {
  const dir = mkdtempSync(join(tmpdir(), "hold-"));
  const file = join(dir, "takeover");
  assert.equal(marked(file), false);
  writeFileSync(file, "");
  assert.equal(marked(file), true);
  const old = new Date(Date.now() - 31 * 60_000);
  utimesSync(file, old, old);
  assert.equal(marked(file), false);
  rmSync(dir, { recursive: true });
});

test("a browser command waits while you're in control of the screen, then goes; the rest pass right away", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hold-"));
  const file = join(dir, "takeover");
  // Stands in for Playwright's server: echoes every line back.
  const echo = join(dir, "echo.mjs");
  writeFileSync(echo, `process.stdin.pipe(process.stdout);`);
  const child = spawn(process.execPath, [HOLD, file, echo], { stdio: ["pipe", "pipe", "inherit"] });
  t.after(() => { child.kill(); rmSync(dir, { recursive: true, force: true }); });
  const got: string[] = [];
  createInterface({ input: child.stdout! }).on("line", (l) => got.push(JSON.parse(l).id));
  const until = async (n: number) => { for (let i = 0; i < 100 && got.length < n; i++) await new Promise((r) => setTimeout(r, 100)); };

  child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id: "list", method: "tools/list" }) + "\n");
  await until(1);
  assert.deepEqual(got, ["list"]);

  writeFileSync(file, "");   // you take over
  child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id: "click", method: "tools/call", params: { name: "browser_click" } }) + "\n");
  child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id: "after", method: "tools/list" }) + "\n");
  await new Promise((r) => setTimeout(r, 1500));
  assert.deepEqual(got, ["list"], "held while you're in control, and what came after it too (in order)");

  rmSync(file);              // you hand back
  await until(3);
  assert.deepEqual(got, ["list", "click", "after"]);
});

test("each Bot's browser server waits on its own screen's mark", async () => {
  const port = await startCdpRelay({ host: "127.0.0.1", port: 1 }, 0, 3);
  const cdp = `http://127.0.0.1:${port}`;
  assert.equal(relayScreen(cdp), 3);
  const { args } = browserServer(cdp);
  assert.equal(args[0], HOLD);
  assert.equal(args[1], takeoverFile(3));
  assert.ok(args.includes("--cdp-endpoint") && args.includes(cdp));
  assert.equal(browserServer("http://127.0.0.1:1").args[1], "", "not one of ours: nothing to wait on");
});

test("the computer wakes on the Bot's first browser command, before any byte reaches it (not when the turn starts)", async () => {
  const { createServer, connect } = await import("node:net");
  const upstream = createServer((s) => s.pipe(s));
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  const target = { host: "127.0.0.1", port: (upstream.address() as { port: number }).port };
  const events: string[] = [];
  const port = await startCdpRelay(target, 0, 7, {
    wake: async () => { events.push("wake"); await new Promise((r) => setTimeout(r, 200)); events.push("awake"); },
    used: () => events.push("used"),
  });
  // length, not deepEqual(events, []): that assertion narrows the list to never[] for the type checker.
  assert.equal(events.length, 0, "nothing woken just for starting the turn");
  const reply = await new Promise<string>((done) => {
    const c = connect(port, "127.0.0.1", () => c.write("ping"));
    c.on("data", (d) => { events.push("echo"); c.destroy(); done(String(d)); });
  });
  assert.equal(reply, "ping");
  assert.deepEqual(events, ["wake", "awake", "used", "echo"]);
  upstream.close();
});

test("Codex: a click asks the approval bridge first and a refusal comes back as the tool's error; looking doesn't ask (Pessoa4, 29/10)", async (t) => {
  const { createServer } = await import("node:http");
  const asked: string[] = [];
  const bridge = createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const body = JSON.parse(raw);
    asked.push(`${req.headers.authorization} ${body.tool_name}`);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(body.input.element === "Pagar" ? { decision: "rejected", message: "Recusado." } : { decision: "approved" }));
  });
  await new Promise<void>((r) => bridge.listen(0, "127.0.0.1", r));
  const dir = mkdtempSync(join(tmpdir(), "hold-"));
  const echo = join(dir, "echo.mjs");
  writeFileSync(echo, `process.stdin.pipe(process.stdout);`);
  const url = `http://127.0.0.1:${(bridge.address() as { port: number }).port}`;
  const child = spawn(process.execPath, [HOLD, "", echo], { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, BOTD_BRIDGE_URL: url, BOTD_APPROVE_TOKEN: "tok", BOTD_BROWSER_ASK: "1" } });
  t.after(() => { child.kill(); bridge.close(); rmSync(dir, { recursive: true, force: true }); });
  const got = new Map<string, any>();
  createInterface({ input: child.stdout! }).on("line", (l) => { const m = JSON.parse(l); got.set(m.id, m); });
  const call = (id: string, name: string, args: Record<string, unknown>) => child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }) + "\n");
  call("look", "browser_snapshot", {});
  call("ok", "browser_click", { element: "Play" });
  call("no", "browser_click", { element: "Pagar" });
  for (let i = 0; i < 100 && got.size < 3; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(asked, ["Bearer tok mcp__browser__browser_click", "Bearer tok mcp__browser__browser_click"], "only the clicks asked");
  assert.equal(got.get("look").method, "tools/call", "the snapshot went to the browser");
  assert.equal(got.get("ok").method, "tools/call", "the approved click went to the browser");
  assert.equal(got.get("no").result.isError, true);
  assert.equal(got.get("no").result.content[0].text, "Recusado.");
});

test("the browser server gets the bridge (for the mouse); only an engine that can't ask has it ask too", () => {
  assert.deepEqual(browserServer("http://127.0.0.1:1", { url: "http://b", token: "t" }).env, { BOTD_BRIDGE_URL: "http://b", BOTD_APPROVE_TOKEN: "t" });
  assert.deepEqual(browserServer("http://127.0.0.1:1", { url: "http://b", token: "t", ask: true }).env, { BOTD_BRIDGE_URL: "http://b", BOTD_APPROVE_TOKEN: "t", BOTD_BROWSER_ASK: "1" });
  assert.equal(browserServer("http://127.0.0.1:1").env, undefined);
});

test("the mouse goes to the element: its point read from browser_evaluate's answer (Alex, 29/10)", () => {
  assert.deepEqual(pointFrom({ content: [{ type: "text", text: "### Result\n[640, 312]\n\n### Ran Playwright code" }] }), { x: 640, y: 312 });
  assert.equal(pointFrom({ content: [{ type: "text", text: "### Error\nRef not found" }], isError: true }), null);
  assert.equal(pointFrom(undefined), null);
  assert.ok(POINTED.has("browser_click") && POINTED.has("browser_type") && !POINTED.has("browser_snapshot"));
  const slide = cursorSlide(640, 312);
  execFileSync("bash", ["-n"], { input: slide });
  // A hand, not a ruler: from (100, 700) the frames bend off the straight line and end exactly on the point.
  const frames = execFileSync("bash", ["-c", slide.replace(/^.*?eval "[^"]*"; /, "X=100; Y=700; ").replace(/\[ -n "\$steps" \] && xdotool \$steps.*$/, 'echo "$steps"')], { encoding: "utf8" });
  const pts = [...frames.matchAll(/mousemove (\d+) (\d+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.ok(pts.length >= 20 && pts.length <= 45, `about 60 frames a second for 0.3–0.7 s (got ${pts.length})`);
  assert.deepEqual(pts.at(-1), [640, 312]);
  const off = Math.max(...pts.map(([px, py]) => Math.abs((312 - 700) * px - (640 - 100) * py + 640 * 700 - 312 * 100) / Math.hypot(312 - 700, 640 - 100)));
  assert.ok(off > 10, `a curve, not a straight line (furthest ${off.toFixed(1)} px off it)`);
  const gaps = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  assert.ok(gaps[0] < gaps[Math.floor(gaps.length / 2)] && gaps.at(-1)! < gaps[Math.floor(gaps.length / 2)], "slow, fast, slow");
});
