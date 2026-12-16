#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// CI smoke test of a packaged build (there's no Windows machine here): starts Bots.exe with an
// empty data folder, checks the page loads without errors and shows the sign-in screen, saves a
// screenshot, then installs the bundled agent and checks botd really starts with the bundled
// node.exe (it stops at "not signed in", which proves the code and its packages load).
//
//   node scripts/smoke.mjs <path to Bots.exe> <screenshot.png>
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [exe, shot = "smoke.png"] = process.argv.slice(2);
const data = mkdtempSync(join(tmpdir(), "bots-smoke-"));
const port = 9444;
const app = spawn(exe, [`--remote-debugging-port=${port}`], { env: { ...process.env, BOTD_DATA_DIR: data, BOTD_WORKSPACE: join(data, "BotComputer") }, stdio: "inherit" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
let ws;
function finish(code) {
  try { ws?.close(); } catch {}
  try { execFileSync("taskkill", ["/pid", String(app.pid), "/T", "/F"], { stdio: "ignore" }); } catch { app.kill(); }
  process.exit(code);
}
setTimeout(() => { console.error("smoke: timed out"); finish(1); }, 120_000);

let page;
for (let i = 0; i < 60 && !page; i++) {
  await sleep(1000);
  page = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((t) => t.find((x) => x.type === "page")).catch(() => null);
}
if (!page) { console.error("smoke: the window never opened"); finish(1); }
ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.value;
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result ?? d.error); pending.delete(d.id); }
  else if (d.method === "Runtime.exceptionThrown") problems.push("exception: " + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text));
  else if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") problems.push("console.error: " + d.params.args.map((a) => a.value ?? a.description).join(" "));
};
await new Promise((r) => (ws.onopen = r));
await send("Runtime.enable");
await send("Page.enable");
await send("Page.reload");
await sleep(8000);

const text = await evaluate("document.body.innerText");
console.log("page text:", JSON.stringify(text?.slice(0, 300)));
if (!text || !/Entrar|e-mail|Continuar/i.test(text)) problems.push("the sign-in screen didn't show");
const r = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(shot, Buffer.from(r.data, "base64"));

// The agent: copy the runtime into the data folder and start it.
const installed = await evaluate("window.bots.invoke('botd:install').then((pid) => ({ pid }), (e) => ({ error: String(e) }))");
console.log("botd install:", JSON.stringify(installed));
if (!installed?.pid) problems.push(`botd didn't start: ${JSON.stringify(installed)}`);
await sleep(15000);
const log = join(data, "Logs", "botd.log");
const out = existsSync(log) ? readFileSync(log, "utf8") : "";
console.log("botd.log:\n" + out.slice(-3000));
if (/ERR_MODULE_NOT_FOUND|SyntaxError|Cannot find module|ERR_UNKNOWN_FILE_EXTENSION/.test(out)) problems.push("botd failed to load its code");
// With the server configured and nobody signed in, botd says so and stops: code, packages and config all loaded.
if (!/isn't signed in/.test(out)) problems.push("botd didn't reach the Supabase sign-in check (wrong backend or failed start)");

console.log(problems.length ? "PROBLEMS:\n- " + problems.join("\n- ") : "smoke test passed");
finish(problems.length ? 1 : 0);
