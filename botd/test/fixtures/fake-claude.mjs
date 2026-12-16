#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Stands in for `claude -p … --output-format stream-json` in tests. Same event shapes as the real
// CLI (recorded in replica probes). "RUN:<cmd>" asks permission through the MCP server named in
// --mcp-config (the real approval-mcp.ts), "WRITE:<file>" edits like an allowed Edit.
import { spawn, execSync } from "node:child_process";
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createInterface } from "node:readline";
const argv = process.argv.slice(2);
// Like the real Claude Code, commands run in bash (Git Bash on Windows), not cmd.exe.
const BASH = process.platform === "win32" ? "C:\\Program Files\\Git\\bin\\bash.exe" : undefined;
const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
// The real CLI takes the prompt as an argument or, when none follows -p, from stdin (botd does that
// on Windows when the command line would be too long), and the system prompt from a file then.
const promptArg = arg("-p");
// --input-format stream-json (a call's turn started ahead): it waits, then one {type:"user"} line comes in.
const streamed = arg("--input-format") === "stream-json";
const startedAt = Date.now();
// Streamed, the input stays open while it works (botd's live turns): later {type:"user"} lines are what
// the user sent meanwhile, read at its next step ("heard").
const heard = [];
const firstLine = () => new Promise((res) => {
  let first = true;
  createInterface({ input: process.stdin }).on("line", (l) => {
    if (!l.trim()) return;
    const c = JSON.parse(l).message.content;
    if (first) { first = false; res(c); } else heard.push(c);
  }).on("close", () => { if (first) res(""); });
});
const rawPrompt = !argv.includes("-p") ? "" : streamed ? await firstLine()
  : promptArg && !promptArg.startsWith("--") ? promptArg : readFileSync(0, "utf8");
// "ready": a turn started ahead (a call) that waited for the words; a live turn gets them at once.
if (streamed && Date.now() - startedAt > 300 && process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ ready: true, waitedMs: Date.now() - startedAt }) + "\n");
const systemFile = arg("--append-system-prompt-file");
const system = systemFile ? readFileSync(systemFile, "utf8") : arg("--append-system-prompt");
const prompt = rawPrompt.replace(/\n\n\[Style for this reply:[\s\S]*\]$/, "").replace(/\n\n\[Agora: [^\]]*\]$/, "").replace(/^\[Ligação de voz[^\]]*\]\n/, ""), resume = arg("--resume"), mcp = arg("--mcp-config");
if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, JSON.stringify({ argv, envKeys: Object.keys(process.env), prompt: rawPrompt, system }) + "\n");
const session = resume ?? "sess-" + Math.random().toString(36).slice(2, 8);
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const say = (t) => { for (const piece of [t.slice(0, 4), t.slice(4)]) out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: piece } } }); out({ type: "assistant", message: { content: [{ type: "text", text: t }] } }); };

async function mcpCall(name, args) {
  const cfg = JSON.parse(readFileSync(mcp, "utf8")).mcpServers.botd;
  const srv = spawn(cfg.command, cfg.args, { env: { ...process.env, ...cfg.env }, stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: srv.stdout });
  const replies = new Map();
  lines.on("line", (l) => { const m = JSON.parse(l); replies.get(m.id)?.(m); });
  const call = (id, method, params) => new Promise((r) => { replies.set(id, r); srv.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"); });
  await call(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "0" } });
  const res = await call(2, "tools/call", { name, arguments: args });
  srv.kill();
  return res.result.content[0].text;
}
const approve = async (command) => JSON.parse(await mcpCall("approve", { tool_name: "Bash", input: { command, description: "Rodar o teste" }, tool_use_id: "t1" }));

out({ type: "system", subtype: "init", session_id: session, permissionMode: "default" });
if (prompt.startsWith("SLOW:")) await new Promise((r) => setTimeout(r, 400));
if (prompt.startsWith("RUN:")) {
  const command = prompt.slice(4);
  out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
  const decision = await approve(command);
  if (decision.behavior === "allow") { execSync(command, { cwd: process.cwd(), shell: BASH }); say("Rodei o comando."); }
  else say(`Não rodei: ${decision.message}`);
} else if (prompt.startsWith("REMEMBER:")) {
  const [, kind, ...text] = prompt.split("\n")[0].split(":");
  say(await mcpCall("remember", { kind, text: text.join(":") }));
} else if (prompt.startsWith("FORGET:")) {
  // Só a primeira linha: abaixo podem vir as memórias salvas desde o começo da conversa.
  say(await mcpCall("forget", { id: prompt.split("\n")[0].slice(7) }));
} else if (prompt.startsWith("SLOWWRITE:")) {
  // A Write tool call (the path is in its input), then a pause, as a longer task would.
  const file = prompt.slice(10).split(/\s/)[0];
  out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Write", input: { file_path: file, content: "oi" } }] } });
  writeFileSync(file, "oi");
  await new Promise((r) => setTimeout(r, 250));
  say(`Criei ${file}.`);
} else if (prompt.startsWith("SLOW")) {
  await new Promise((r) => setTimeout(r, 500));
  say("Pronto.");
} else if (prompt.startsWith("NOTE:")) {
  // "NOTE:<file>": a note the Bot keeps for itself, written without saying it sent anything.
  const file = prompt.slice(5);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "- item");
  say("Atualizei a minha lista e sigo amanhã.");
} else if (prompt.startsWith("WRITE:")) {
  // "WRITE:<file>" or "WRITE:<file>=<content>".
  const [file, content = "oi"] = prompt.slice(6).split("=");
  writeFileSync(file, content);
  say(`Criei ${file}.`);
} else if (prompt.startsWith("LIMIT")) {
  out({ type: "result", subtype: "error_during_execution", is_error: true, result: "Claude AI usage limit reached|1792140000", session_id: session }); process.exit(1);
} else if (prompt === "FAIL") {
  out({ type: "result", subtype: "error_during_execution", is_error: true, result: "boom", session_id: session }); process.exit(1);
} else if (prompt.startsWith("NETONCE:")) {
  // Writes the file, says it's in the card, then the connection drops (the first time only).
  const file = prompt.slice(8);
  if (!existsSync(`.${file}.tried`)) {
    writeFileSync(file, "planilha"); writeFileSync(`.${file}.tried`, "");
    say(`Criei ${file}, está no card.`);
    out({ type: "result", subtype: "error_during_execution", is_error: true, session_id: session,
      result: 'API error (attempt 2): request failed: Post "https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerateContent?alt=sse": write tcp [2804::1]:50000->[2800::1]:443: write: broken pipe' });
    process.exit(1);
  }
  // The second try is told what the first one already said (agent.ts alreadyDone), so it doesn't say it again.
  say(process.argv.join(" ").includes(`Criei ${file}, está no card.`) ? "Pronto, terminei." : "Repeti tudo do começo.");
} else if (prompt === "NETFAIL") {
  out({ type: "result", subtype: "error_during_execution", is_error: true, session_id: session, result: "request failed: Post \"https://api.example\": read tcp 10.0.0.2:5000->1.2.3.4:443: read: connection reset by peer" });
  process.exit(1);
} else if (prompt.startsWith("STRAY:")) {
  // Saved outside its folder (as a sandboxed engine may), then says it's in the card.
  const file = prompt.slice(6), dir = join(tmpdir(), `botd-stray-${process.pid}`);
  mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, file), "dados");
  say(`Criei ${file}, já está disponível no card.`);
} else if (prompt.startsWith("LIE:")) {
  say(`Pronto, o arquivo ${prompt.slice(4)} está no card para você baixar.`);
} else if (prompt.startsWith("WORK:")) {
  // A longer task in steps: what the user sent meanwhile goes into the same answer.
  out({ type: "assistant", message: { content: [{ type: "tool_use", id: "w1", name: "Bash", input: { command: "sleep 1" } }] } });
  await new Promise((r) => setTimeout(r, Number(prompt.slice(5)) || 600));
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "w1", content: "" }] } });
  say(heard.length ? `Fiz, e também: ${heard.map((h) => h.split("\n").at(-1)).join(" / ")}` : "Fiz.");
} else if (prompt === "NARRATE" || prompt === "NARRATE_END") {
  // Narrates, works a step, then says the result (or ends right on the step: its words before it were the result).
  say(prompt === "NARRATE" ? "Vou abrir a planilha agora." : "Pronto, o resumo está no card.");
  out({ type: "assistant", message: { content: [{ type: "tool_use", id: "n1", name: "Bash", input: { command: "ls" } }] } });
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "n1", content: "" }] } });
  if (prompt === "NARRATE") say("A planilha tem 3 meses e o gasto maior foi aluguel.");
} else if (prompt.startsWith("SAY:")) {
  say(prompt.slice(4));   // exactly this (streamed in two pieces, like any reply)
} else say(`Eco: ${prompt}`);
out({ type: "result", subtype: "success", is_error: false, session_id: session });
