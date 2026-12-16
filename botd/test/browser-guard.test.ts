// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the Bot reads back from its browser: no passwords or codes, shorter pages, CAPTCHAs handed to
// you, read_page, and no command hanging. A fake Playwright server stands in for the real one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import {
  BrowserGuard, guardResult, readPageResult, challengeOn, cut, capText, shareSecrets, listenForSecrets, secretName,
  MASK, SNAPSHOT_BUDGET, RESULT_CAP, READ_PAGE_CAP, type ToolResult,
} from "../src/browser-guard.ts";
import { wallClock } from "../src/browser-hold.ts";

const HOLD = fileURLToPath(new URL("../src/browser-hold.ts", import.meta.url));

/** A page like the ones Edu worked on: a webmail inbox, 150 rows, each a few elements with refs. */
function inbox(rows = 150, opts: { unread?: number; focus?: number } = {}) {
  let ref = 1;
  const r = () => `[ref=e${ref++}]`;
  const out = [
    `- banner ${r()}:`, `  - link "Webmail" ${r()} [cursor=pointer]:`, "    - /url: /mail/u/0/#inbox",
    `  - search ${r()}:`, `    - textbox "Pesquisar e-mail" ${r()}`, `    - button "Opções de pesquisa" ${r()} [cursor=pointer]`,
    `  - button "Conta: Pedro Alencar" ${r()} [cursor=pointer]`,
    `- navigation ${r()}:`,
    ...["Caixa de entrada", "Com estrela", "Adiados", "Enviados", "Rascunhos", "Spam", "Lixeira"].flatMap((n, i) =>
      [`  - link "${n}${i === 0 ? ` ${opts.unread ?? 12} não lidas` : ""}" ${r()} [cursor=pointer]:`, `    - /url: /mail/u/0/#${n.toLowerCase().replace(/\s/g, "-")}`]),
    `- main ${r()}:`, `  - toolbar "Ações" ${r()}:`, `    - checkbox "Selecionar" ${r()}`, `    - button "Atualizar" ${r()} [cursor=pointer]`,
    `  - table "Mensagens" ${r()}:`, `    - rowgroup ${r()}:`,
  ];
  for (let i = 0; i < rows; i++) {
    out.push(
      `      - row "Remetente ${i} Assunto da mensagem número ${i} sobre o projeto" ${r()}${opts.focus === i ? " [active]" : ""} [cursor=pointer]:`,
      `        - cell ${r()}:`, `          - checkbox "Selecionar conversa" ${r()}`,
      `        - cell ${r()}:`, `          - button "Sem estrela" ${r()} [cursor=pointer]`,
      `        - cell "Remetente ${i}" ${r()}:`, `          - generic ${r()}: Remetente ${i}`,
      `        - cell ${r()}:`, `          - generic ${r()}: Assunto da mensagem número ${i} sobre o projeto`,
      `          - generic ${r()}: "- Olá Alex, segue o resumo da semana com os números e os próximos passos para a reunião de ${i}"`,
      `        - cell "${(i % 28) + 1} de out." ${r()}`,
    );
  }
  return out.join("\n");
}
const pageText = (url: string, title: string, body: string) => `### Page\n- Page URL: ${url}\n- Page Title: ${title}\n${body}`;
const inline = (url: string, snap: string, title = "Webmail") => ({ content: [{ type: "text", text: `${pageText(url, title, "")}### Snapshot\n\`\`\`yaml\n${snap}\n\`\`\`` }] });
const textOf = (r: ToolResult) => (r.content ?? []).map((c) => c.text ?? "").join("\n");

test("password and code fields never show what's in them; other fields do", async () => {
  const g = new BrowserGuard();
  const snap = [
    '- textbox "E-mail" [ref=e3]: eu@x.com',
    '- textbox "Senha" [ref=e4]: hunter2',
    '- textbox "Código de verificação" [ref=e5]: "123456"',
    '- textbox "CEP" [ref=e6]: 01310-100',
    '- textbox [ref=e7]: s3cr3t!',          // no name: the page says it's type=password
    '- button "Entrar" [ref=e8]',
  ].join("\n");
  const asked: string[] = [];
  const out = await g.mask(snap, async (ref) => { asked.push(ref); return ref === "e7"; });
  assert.doesNotMatch(out, /hunter2|123456|s3cr3t/);
  assert.match(out, /textbox "Senha" \[ref=e4\]: \[oculto\]/);
  assert.match(out, /eu@x\.com/, "the account isn't a secret");
  assert.match(out, /01310-100/, "a zip code isn't one either");
  assert.deepEqual(asked.sort(), ["e3", "e6", "e7"], "the page is asked only about filled fields the name doesn't settle");
  // Asked once per field: the answer is kept while on that page.
  await g.mask(snap, async (ref) => { asked.push(ref); return false; });
  assert.equal(asked.length, 3);
  assert.equal(secretName("Promo code"), false);
  assert.equal(secretName("Password"), true);
});

test("a field the page can't answer for is hidden (a hidden search costs little, a shown password a lot)", async () => {
  const g = new BrowserGuard();
  const out = await g.mask('- textbox "x" [ref=e9]: abc', async () => { throw new Error("modal open"); });
  assert.match(out, /\[oculto\]/);
});

test("the password typed by site-login is hidden in every later answer, by field and by value", async () => {
  const g = new BrowserGuard();
  g.addSecret("Tr0ub4dor&3");
  // The field it went into is a plain text box with an innocent name: hidden by value, then by ref.
  let out = await g.mask('- textbox "Usuário ou chave" [ref=e2]: Tr0ub4dor&3', async () => false);
  assert.doesNotMatch(out, /Tr0ub4dor/);
  out = await g.mask('- textbox "Usuário ou chave" [ref=e2]: Tr0ub4dor&3x', async () => false);
  assert.doesNotMatch(out, /Tr0ub4dor/, "that field stays secret even after the value changes");
  // Anywhere else in any answer (an evaluate that read the field, Playwright's code echo).
  const r = await guardResult(g, "browser_evaluate", {}, { content: [{ type: "text", text: '### Result\n"Tr0ub4dor&3"\n### Ran Playwright code\nawait page.fill("Tr0ub4dor&3")' }] });
  assert.doesNotMatch(textOf(r), /Tr0ub4dor/);
  assert.match(textOf(r), new RegExp(MASK.replace(/[[\]]/g, "\\$&")));
});

test("secrets reach the browser-hold of that screen over a local socket, one way; none running is fine", async () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-"));
  const takeover = join(dir, "takeover-2");
  assert.equal(await shareSecrets(takeover, ["x1y2z3"]), 0, "no hold running: nothing happens");
  const g = new BrowserGuard();
  const stop = await listenForSecrets(takeover, g);
  assert.equal(readdirSync(dir).filter((n) => n.startsWith("takeover-2.guard-")).length, 1);
  assert.equal(await shareSecrets(join(dir, "takeover"), ["other-screen"]), 0, "screen 1's secrets don't go to screen 2");
  assert.equal(await shareSecrets(takeover, ["x1y2z3", ""]), 1);
  for (let i = 0; i < 50 && !g.secrets.size; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([...g.secrets], ["x1y2z3"]);
  stop();
  assert.equal(readdirSync(dir).length, 0, "its mark goes with it");
  rmSync(dir, { recursive: true, force: true });
});

test("smaller pages: unchanged is one line, a small change only the change, a huge page cut (measured)", async () => {
  const g = new BrowserGuard();
  const url = "https://mail.example.com/mail/u/0/#inbox";
  const full = inbox();
  // Before: Playwright sends (or links to, for the Bot to read) the whole snapshot on every step.
  const before = [full, full, inbox(150, { unread: 11 }), inbox(150, { focus: 120 })].map((s) => s.length);

  const step1 = textOf(await guardResult(g, "browser_navigate", { url }, inline(url, full)));
  assert.ok(step1.length <= RESULT_CAP, `${step1.length}`);
  assert.match(step1, /\[cortado: \d+ caracteres\]/);
  assert.match(step1, /browser_snapshot with target/);
  // A click that changed nothing on the page.
  const step2 = textOf(await guardResult(g, "browser_click", { target: "e40" }, inline(url, full)));
  assert.match(step2, /Page unchanged since your last snapshot/);
  // Mark-as-read: one link's text changed.
  const step3 = textOf(await guardResult(g, "browser_click", { target: "e41" }, inline(url, inbox(150, { unread: 11 }))));
  assert.match(step3, /What changed:[\s\S]*11 não lidas/);
  assert.match(step3, /Gone:[\s\S]*12 não lidas/);
  assert.match(step3, /- navigation/, "under its parent, so the Bot knows where it is");
  // Focus moved far down the page: the cut keeps what's around the focused row.
  const step4 = textOf(await guardResult(g, "browser_press_key", { key: "j" }, inline(url, inbox(150, { focus: 120 }))));
  assert.ok(step4.length <= RESULT_CAP);
  assert.match(step4, /Remetente 120 .*\[active\]/);

  const after = [step1, step2, step3, step4].map((s) => s.length);
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  console.log(`snapshot sizes, before → after (chars): ${before.map((b, i) => `${b}→${after[i]}`).join(", ")}; ` +
    `4 steps ${sum(before)}→${sum(after)} (−${Math.round(100 - (100 * sum(after)) / sum(before))}%)`);
  assert.ok(sum(after) < sum(before) / 3);
  assert.ok(full.length > SNAPSHOT_BUDGET * 2, "the fixture is big enough to measure");
});

test("asking for the snapshot twice gets it whole (the Bot may have lost it), and partial snapshots aren't compared", async () => {
  const g = new BrowserGuard();
  const url = "https://a.example/";
  const snap = '- heading "Olá" [ref=e1]\n- button "Ok" [ref=e2]';
  await guardResult(g, "browser_snapshot", {}, inline(url, snap));
  assert.match(textOf(await guardResult(g, "browser_snapshot", {}, inline(url, snap))), /unchanged/);
  assert.match(textOf(await guardResult(g, "browser_snapshot", {}, inline(url, snap))), /button "Ok"/);
  assert.match(textOf(await guardResult(g, "browser_snapshot", { target: "e1" }, inline(url, snap))), /heading "Olá"/);
});

test("an action's snapshot file is masked in place and the Bot gets it inline (it would read the whole file)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-"));
  mkdirSync(join(dir, ".playwright-mcp"));
  const file = join(dir, ".playwright-mcp", "page-1.yml");
  writeFileSync(file, '- textbox "Password" [ref=e4]: hunter2\n- button "Sign in" [ref=e5]');
  const g = new BrowserGuard();
  const r = await guardResult(g, "browser_type", {}, { content: [{ type: "text", text: `${pageText("https://x.example/login", "Login", "")}### Snapshot\n- [Snapshot](./.playwright-mcp/page-1.yml)` }] }, { cwd: dir });
  assert.doesNotMatch(readFileSync(file, "utf8"), /hunter2/);
  assert.doesNotMatch(textOf(r), /hunter2/);
  assert.match(textOf(r), /button "Sign in"/);
  rmSync(dir, { recursive: true, force: true });
});

test("CAPTCHAs: the Bot is told to call request_takeover instead of looping; a reCAPTCHA footer isn't one", async () => {
  assert.equal(challengeOn("- Page Title: Just a moment...\n- heading \"www.site.com\""), "Cloudflare");
  assert.equal(challengeOn('- iframe "Widget containing a Cloudflare security challenge" [ref=e3]'), "Cloudflare Turnstile");
  assert.equal(challengeOn('- iframe "reCAPTCHA" [ref=e9]:\n  - checkbox "I\'m not a robot"'), "reCAPTCHA");
  assert.equal(challengeOn('- iframe "Widget containing checkbox for hCaptcha security challenge"'), "hCaptcha");
  assert.equal(challengeOn("- text: Verifique se você é humano concluindo a ação abaixo."), "Cloudflare");
  assert.equal(challengeOn("- text: This site is protected by reCAPTCHA and the Google Privacy Policy"), null);
  assert.equal(challengeOn('- heading "Caixa de entrada"'), null);
  const g = new BrowserGuard();
  const r = textOf(await guardResult(g, "browser_navigate", {}, inline("https://site.example/", '- heading "site.example" [ref=e1]\n- text: Verify you are human by completing the action below.', "Just a moment...")));
  assert.match(r, /### Human check[\s\S]*request_takeover/);
});

test("read_page: the page's text, capped, with secrets hidden", () => {
  const g = new BrowserGuard();
  g.addSecret("p4ssw0rd!");
  const long = "Linha de texto da página.\n".repeat(3000) + "fim p4ssw0rd!";
  const r = readPageResult(g, { content: [{ type: "text", text: `### Result\n${JSON.stringify(long)}\n### Ran Playwright code\n\`\`\`js\nawait page.evaluate('() => document.body.innerText');\n\`\`\`` }] });
  const t = textOf(r);
  assert.ok(t.length <= READ_PAGE_CAP + 300, `${t.length}`);
  assert.match(t, /\[cortado: \d+ caracteres\]/);
  assert.doesNotMatch(t, /p4ssw0rd|Ran Playwright code/);
  assert.match(t, /^Linha de texto/);
});

test("cut and capText stay within budget and say how much went", () => {
  const lines = Array.from({ length: 2000 }, (_, i) => `- item ${i} [ref=e${i}]`);
  const out = cut(lines, 5000, new Set([1500]));
  assert.ok(out.length < 5000 + 400);
  assert.match(out, /item 1500 /);
  assert.match(capText("x".repeat(100_000)), /\[cortado: 75\d{3} caracteres\]/);
});

test("the wall clock: 90 s per command, more for a wait the Bot asked for", () => {
  assert.equal(wallClock("browser_click"), 90_000);
  assert.equal(wallClock("browser_run_code_unsafe"), 90_000);
  assert.equal(wallClock("browser_wait_for", { time: 30 }), 120_000);
});

test("through browser-hold: read_page is listed and runs as an evaluate, passwords are hidden, a stuck command errors", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hold-guard-"));
  const takeover = join(dir, "takeover-4");
  // A fake Playwright MCP: lists two tools, answers evaluate and snapshot, never answers browser_hang.
  const fake = join(dir, "fake.mjs");
  writeFileSync(fake, `
    import { createInterface } from "node:readline";
    const say = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
    const text = (t) => ({ content: [{ type: "text", text: t }] });
    createInterface({ input: process.stdin }).on("line", (l) => {
      const m = JSON.parse(l);
      if (m.method === "tools/list") return say({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "browser_snapshot" }, { name: "browser_evaluate" }] } });
      if (m.method !== "tools/call") return;
      const { name, arguments: a } = m.params;
      if (name === "browser_hang") return;
      if (name === "browser_evaluate" && a.function.includes("matches")) return say({ jsonrpc: "2.0", id: m.id, result: text("### Result\\n" + (a.target === "e7")) });
      if (name === "browser_evaluate") return say({ jsonrpc: "2.0", id: m.id, result: text("### Result\\n" + JSON.stringify("Texto da página " + a.function)) });
      if (name === "browser_snapshot") return say({ jsonrpc: "2.0", id: m.id, result: text("### Page\\n- Page URL: https://x.example/\\n### Snapshot\\n\`\`\`yaml\\n- textbox \\"E-mail\\" [ref=e3]: eu@x.com\\n- textbox [ref=e7]: hunter2\\n- textbox [ref=e8]: Tr0ub4dor&3\\n\`\`\`") });
    });`);
  const child = spawn(process.execPath, [HOLD, takeover, fake], { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, BOTD_BROWSER_CALL_MS: "800" } });
  t.after(() => { child.kill(); rmSync(dir, { recursive: true, force: true }); });
  const got = new Map<string, { result: ToolResult & { tools?: Array<{ name: string }> } }>();
  createInterface({ input: child.stdout! }).on("line", (l) => { const m = JSON.parse(l); got.set(String(m.id), m); });
  const send = (m: object) => child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  const wait = async (id: string) => { for (let i = 0; i < 100 && !got.has(id); i++) await new Promise((r) => setTimeout(r, 50)); return got.get(id)!; };

  send({ id: 1, method: "tools/list" });
  assert.deepEqual((await wait("1")).result.tools!.map((x) => x.name), ["browser_snapshot", "browser_evaluate", "read_page"]);

  send({ id: 2, method: "tools/call", params: { name: "read_page", arguments: {} } });
  assert.match(textOf((await wait("2")).result), /Texto da página \(\) => document\.body/);

  // site-login hands this screen's hold the password before typing it.
  for (let i = 0; i < 40 && !readdirSync(dir).some((n) => n.startsWith("takeover-4.guard-")); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(await shareSecrets(takeover, ["Tr0ub4dor&3"]), 1);
  await new Promise((r) => setTimeout(r, 100));
  send({ id: 3, method: "tools/call", params: { name: "browser_snapshot", arguments: {} } });
  const snap = textOf((await wait("3")).result);
  assert.doesNotMatch(snap, /hunter2|Tr0ub4dor/);
  assert.match(snap, /eu@x\.com/);

  send({ id: 4, method: "tools/call", params: { name: "browser_hang", arguments: {} } });
  const hung = (await wait("4")).result;
  assert.equal(hung.isError, true);
  assert.match(textOf(hung), /didn't finish in 1 s/);
});
