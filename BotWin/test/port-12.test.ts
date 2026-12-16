// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The 1.2 data layer's pure parts, against the Mac's (E2E.swift group keys, GroupPeople.swift, PageMerge.swift,
// Pages.swift PageText, BulkSelection.swift, AppModel.forEveryone / calls / replyRecipients / alwaysRule /
// canRelease, SupabaseStore.mentions, Models.swift routines and engines, ContactInfo, LogScrubber, BotRoles).
// Same vectors as BotMac/Tests and BotKitUI/Tests where they exist. No network, no .env.local.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/renderer/lib/e2e.ts";
import { groupCode, groupLink, freeFor, personLabel, sortedPeople, groupError, canManage, ownWords, type GroupInfo } from "../src/renderer/lib/groups.ts";
import { pageRef, markChanged, pageBlocks, mergePage, pageAgo, pageWhen, pageShortTitle, pageIdFromLink, pageLink } from "../src/renderer/lib/pages.ts";
import { BulkSelection } from "../src/renderer/lib/bulk.ts";
import { mentions, calls, forEveryone, alwaysRule, canRelease, cleanFolder, ruleParts, isDangerous, oneTap, RUNS_ANYTHING } from "../src/renderer/lib/rules.ts";
import { contactChange, contactFrom, emptyContact, loginsFrom, paymentsFrom, addressLine, reais, KEY_NAME } from "../src/renderer/lib/mydata.ts";
import {
  isTeam, isLed, isFolder, isContainer, answersQuestion, watchWhen, watchNote, messageWhen, webhookWhen, splitEffort, effortLabel, engineLogoDomain,
  parseStats, statsLine, type ApprovalRow, type BotRow, type Conversation, type MessageRow, type RoutineRow,
} from "../src/renderer/lib/models.ts";
import { BOT_ROLES, roleJob, roleTemplate } from "../src/renderer/lib/roles.ts";
import { scrubLog, logTail, shellQuoted } from "../src/renderer/lib/text.ts";
import { themeColor } from "../src/renderer/lib/theme.ts";
import { parseRoutines } from "../src/renderer/lib/routineImport.ts";

// derive.ts and store.ts read the preload's window.bots and localStorage when they load.
const g = globalThis as Record<string, unknown>;
g.window ??= { bots: { platform: "win32", invoke: async () => null, on: () => () => {} }, addEventListener: () => {}, removeEventListener: () => {} };
Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null, setItem: () => {}, removeItem: () => {} }, configurable: true });
const D = await import("../src/renderer/lib/derive.ts");
const { portableBrain, checkTemplate } = await import("../src/renderer/lib/export.ts");

// ── encryption: groups with colleagues ─────────────────────────────────────

test("group keys read what botd sealed (BotMacTests.testGroupKeyReadsBotdFormat)", async () => {
  E.forgetGroupKeys();
  const acct = new Uint8Array(32).fill(1), group = new Uint8Array(32).fill(2);
  assert.equal((await E.accountKeyPair(acct)).publicKey, "ddL1xF1wAm6iXpHGKPRCK8RBy72oBOgXpw4yF4jqmnU=");
  const sealed = "aazUvxpfs4nf47zTiCRfQ1ZjkSWX5cWt3uyVKweHFAf2/WzOdTIu9VwEJ0W/+0MhG6tDc4EIOOi5WS9o6NloUnSOS+ANCnXJLOrOh9XeCHNRuwY7mZdzSpexgg8=";
  assert.deepEqual(await E.openGroupKey(acct, sealed), group);
  assert.equal(await E.openGroupKey(crypto.getRandomValues(new Uint8Array(32)), sealed), null);
  const text = "g1:75877bb41d393b5f:EEBkFB4r+JF4cs7OzvuuAPN6mOd9JEAmsZAfnkqiZ45XWbcuFroH";
  assert.equal(await E.open(await E.importKey(acct), text), null, "without the group's key: locked");
  const gk = await E.addGroupKey(group);
  assert.equal(gk.id, "75877bb41d393b5f");
  assert.equal(await E.open(null, text), "olá, grupo");
  const file = E.unb64("Qk9UU0cxNzU4NzdiYjQxZDM5M2I1ZrcpShJ/gu3CCwAVw1tmdOZLToJXDpRBI9yZNYTPajIhlzlN");
  assert.equal(new TextDecoder().decode((await E.openBytes(null, file))!), "arquivo");
  const row = await E.sealRow(null, "messages", { body: "nosso" }, gk);
  assert.ok(row.body.startsWith("g1:75877bb41d393b5f:"));
  assert.equal((await E.openRow(null, "messages", row)).body, "nosso");
  E.forgetGroupKeys();
  assert.equal(await E.open(null, text), null, "forgotten on sign-out");
});

test("a group key sealed here opens for its member; group bytes and JSON round trip", async () => {
  E.forgetGroupKeys();
  const member = crypto.getRandomValues(new Uint8Array(32)), group = crypto.getRandomValues(new Uint8Array(32));
  const sealed = await E.sealGroupKey(group, (await E.accountKeyPair(member)).publicKey);
  assert.ok(sealed && E.unb64(sealed).length === 92);
  assert.deepEqual(await E.openGroupKey(member, sealed!), group);
  assert.equal(await E.sealGroupKey(group, "não é uma chave"), null);
  const gk = await E.addGroupKey(group);
  const acct = await E.importKey(new Uint8Array(32).fill(7));
  const bytes = await E.sealBytes(acct, new TextEncoder().encode("vídeo"), gk);
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 6)), "BOTSG1");
  assert.equal(new TextDecoder().decode((await E.openBytes(null, bytes))!), "vídeo");
  const j = (await E.sealJSON(acct, { attachments: [{ file_id: "f" }], x: 1 }, gk)) as { e1: string };
  assert.ok(j.e1.startsWith(`g1:${gk.id}:`));
  assert.deepEqual(await E.openJSON(acct, j), { attachments: [{ file_id: "f" }], x: 1 });
  E.forgetGroupKeys();
});

test("seal: already sealed with this key stays; a text that only starts with e1: is sealed", async () => {
  const k = await E.importKey(new Uint8Array(32).fill(3));
  const once = await E.seal(k, "oi");
  assert.equal(await E.seal(k, once), once);
  const fake = await E.seal(k, "e1:não é selado");
  assert.notEqual(fake, "e1:não é selado");
  assert.equal(await E.open(k, fake), "e1:não é selado");
  assert.ok(E.FIELDS.pages.text!.includes("html") && E.FIELDS.page_versions.text!.includes("note"));
});

// ── groups with colleagues ─────────────────────────────────────────────────

test("invite links and codes (BotMacTests GroupLink)", () => {
  assert.equal(groupLink("0123456789abcdef"), "https://updates.example.invalid/grupo.html#0123456789abcdef");
  assert.equal(groupCode("bots-app://grupo/0123456789abcdef"), "0123456789abcdef");
  assert.equal(groupCode(" https://updates.example.invalid/grupo.html#0123456789ABCDEF "), "0123456789abcdef");
  assert.equal(groupCode(" https://updates.example.invalid/bots/grupo.html#0123456789ABCDEF "), "0123456789abcdef");
  assert.equal(groupCode("0123456789ABCDEF"), "0123456789abcdef");
  assert.equal(groupCode("não é um código"), null);
  assert.equal(groupCode("https://example.com/grupo.html#0123456789abcdef"), null);
});

const person = (userId: string, role: string, name: string) => ({ conversationId: "g", userId, role, name, lastReadAt: null, photo: null });
const info: GroupInfo = { conversationId: "g", ownerId: "dono", people: [person("eu", "member", "Alex"), person("ana", "admin", "Ana"), person("dono", "owner", "Pessoa7")], permissions: {} };

test("people in a group: labels, order, who manages whom, what's freed", () => {
  assert.equal(personLabel(info, "eu", "eu"), "Você");
  assert.equal(personLabel(info, null, "eu"), "Pessoa7", "no author: the owner");
  assert.equal(personLabel({ ...info, people: [person("x", "member", " ")] }, "x", "eu"), "Colega");
  assert.deepEqual(sortedPeople(info, "eu").map((p) => p.userId), ["dono", "ana", "eu"]);
  assert.ok(canManage(person("eu", "member", "P"), "admin", "ana"));
  assert.ok(!canManage(person("ana", "admin", "A"), "admin", "x"), "an admin removes only members");
  assert.ok(!canManage(person("dono", "owner", "K"), "owner", "x"));
  const p = freeFor(freeFor({}, "relay", null, "b1"), "connectors", "c1", "b1");
  assert.deepEqual(p.bots?.b1, { relay: true, connectors: ["c1"] });
  assert.deepEqual(ownWords(p.bots!.b1, { c1: "Notion" }, "PC"), ["conversas do WhatsApp", "Notion"]);
  assert.equal(freeFor(p, "nada", null, "b1"), p);
  assert.equal(groupError(new Error("invite not valid")), "Este convite expirou ou foi cancelado. Peça um novo a quem te convidou.");
});

// ── living pages ───────────────────────────────────────────────────────────

test("pages: the green marks and the blocks (PagesTests)", () => {
  const html = `<p data-b="a">um</p><h2 data-b="b2">dois</h2><p data-b="c">três</p>`;
  const out = markChanged(html, ["b2", "c"]);
  assert.equal(out, `<p data-b="a">um</p><h2 data-b="b2" data-changed>dois</h2><p data-b="c" data-changed>três</p>`);
  assert.equal(markChanged(out, ["c"]), out, "marked once");
  assert.equal(markChanged(html, ["a.*"]), html, "an id is text, not a pattern");
  const b = pageBlocks(`<p data-b="a">um <b>forte</b></p><div data-b="d"><div>dentro</div><p>x</p></div><hr>solto<ul data-b="u"><li>1</li></ul>`);
  assert.deepEqual(b.map((x) => x.id), ["a", "d", null, null, "u"]);
  assert.equal(b[1].html, `<div data-b="d"><div>dentro</div><p>x</p></div>`);
  assert.equal(b[3].html, "solto");
});

test("pages: editing together merges by block (PagesTests)", () => {
  const base = `<p data-b="a">A</p><p data-b="b">B</p><p data-b="c">C</p>`;
  const r = mergePage(base, `<p data-b="a">A meu</p><p data-b="b">B</p><p data-b="c">C</p>`, `<p data-b="a">A</p><p data-b="b">B</p><p data-b="n">novo</p><p data-b="c">C dele</p>`);
  assert.equal(r.html, `<p data-b="a">A meu</p><p data-b="b">B</p><p data-b="n">novo</p><p data-b="c">C dele</p>`);
  assert.deepEqual(r.conflicts, []);
  const both = mergePage(base, `<p data-b="a">A</p><p data-b="b">B meu</p><p data-b="c">C</p>`, `<p data-b="a">A</p><p data-b="b">B dele</p><p data-b="c">C</p>`);
  assert.ok(both.html.includes("B meu") && !both.html.includes("B dele"));
  assert.deepEqual(both.conflicts, ["b"]);
  assert.equal(mergePage(base, `<p data-b="a">A</p><p data-b="b">B</p>`, `<p data-b="b">B</p><p data-b="c">C</p>`).html, `<p data-b="b">B</p>`);
  const typed = `<p data-b="a">A</p><p>meu novo</p><p data-b="b">B</p><p data-b="c">C</p>`;
  assert.equal(mergePage(base, typed, base).html, typed);
});

test("pages: references, links and words", () => {
  const m = { body: "Relatório", payload: { page_update: { id: "p1", version: 3 } } } as unknown as MessageRow;
  assert.deepEqual(pageRef(m), { id: "p1", title: "Relatório", version: 3, update: true });
  assert.equal(pageRef({ body: "", payload: {} } as unknown as MessageRow), null);
  assert.equal(pageIdFromLink(pageLink("abc")), "abc");
  const now = new Date(2026, 9, 25, 15, 0);
  assert.equal(pageAgo(new Date(now.getTime() - 60_000), now), "agora há pouco");
  assert.ok(pageWhen(new Date(2026, 9, 25, 9, 5), now).startsWith("hoje 9:05"));
  assert.ok(pageWhen(new Date(2026, 9, 24, 18, 40), now).startsWith("ontem 18:40"));
  assert.equal(pageWhen(new Date(2026, 8, 20, 10, 0), now), "20 set");
  assert.equal(pageShortTitle("Canal Exemplo: semana 43"), "Semana 43");
});

// ── several at once ────────────────────────────────────────────────────────

test("bulk: a deferred delete, Desfazer, and the end of the 8 s", async () => {
  let now = 0;
  const b = new BulkSelection<string>(() => now, 0);
  b.order = ["a", "b", "c", "d"];
  b.toggle("b"); b.extend("d");
  assert.deepEqual([...b.selected].sort(), ["b", "c", "d"]);
  let committed: string[] = [];
  b.delete({ label: "3 memórias apagadas", titles: [], commit: async (ids) => { committed = ids; return ["c"]; } });
  assert.deepEqual(b.visible(["a", "b", "c", "d"].map((id) => ({ id }))).map((x) => x.id), ["a"]);
  assert.equal(b.active, false);
  b.undo();
  assert.deepEqual(committed, [], "nothing deleted by Desfazer");
  assert.equal(b.pending.size, 0);
  b.start(["a"]);
  b.delete({ label: "1", titles: [], commit: async (ids) => { committed = ids; return []; } });
  now = 4000; b.tick();
  assert.ok(b.left > 0.4 && b.left < 0.6);
  b.holding = true; now = 20_000; b.tick();
  assert.ok(b.batch, "paused while held");
  b.holding = false; now = 25_000; b.tick();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(committed, ["a"]);
  assert.equal(b.batch, null);
  let reverted: string[] = [];
  b.applied({ ids: ["x"], label: "1 Bot oculto", titles: [], revert: (ids) => { reverted = ids; } });
  b.undo();
  assert.deepEqual(reverted, ["x"]);
});

// ── who a message is for ───────────────────────────────────────────────────

test("@name is never inside an address, and every @ counts (BotMacTests)", () => {
  assert.ok(mentions("@Ana, veja isso", "Ana"));
  assert.ok(mentions("oi (@ana)", "Ana"));
  assert.ok(!mentions("mande para joao@ana.com", "Ana"));
  assert.ok(!mentions("@Anabel, oi", "Ana"));
  assert.ok(mentions("@Anabel e @Ana", "Ana"));
  assert.ok(!mentions("@Joao", "João"));
});

test("everyone only when the group is called (ExtrasTests.testMessageForEveryone)", () => {
  assert.ok(!forEveryone("o timer travou"));
  for (const yes of ["Pessoal, revisem o roteiro", "bom dia, time!", "obrigado, pessoal!", "todo mundo pronto?", "Bom dia"]) assert.ok(forEveryone(yes), yes);
  for (const no of ["revise todos os arquivos", "vcs viram o vídeo?", "o time de vendas pediu isso", "pode fazer para todas as cenas", "valeu"]) assert.ok(!forEveryone(no), no);
});

test("a Bot called by name, and replying to a Bot (ExtrasTests.testReplyingToABotWakesThatBot)", () => {
  assert.ok(calls("Tom, olha isso", "Tom", false));
  assert.ok(calls("pode Tom?", "Tom", false));
  assert.ok(calls("Beleza Tom, segue", "Tom", false));
  assert.ok(!calls("o tom disse que sim", "Tom", false));
  assert.ok(!calls("a Tom disse que sim", "Tom", false), "in the middle: not a call");
  assert.ok(calls("pode cuidar disso Tom ali", "Tom", true));
  const bot = (id: string, name: string) => ({ id, name, created_at: id }) as unknown as BotRow;
  const team = { id: "team", kind: "group", bot_ids: ["tom", "nara", "iago"] } as unknown as Conversation;
  const msg = { id: "m1", conversation_id: "team", author_kind: "bot", author_bot_id: "iago" } as unknown as MessageRow;
  const s = { bots: { tom: bot("tom", "Tom"), nara: bot("nara", "Nara"), iago: bot("iago", "Iago") }, conversations: { team }, messages: { m1: msg } } as never;
  assert.deepEqual(D.replyRecipients(s, "team", "e isso aqui?", "m1"), ["iago"]);
  assert.deepEqual(D.replyRecipients(s, "team", "@Tom ajuda aqui", "m1"), ["tom"]);
  assert.deepEqual(D.replyRecipients(s, "team", "pode cuidar disso Tom?", "m1"), ["tom"]);
  assert.equal(D.replyRecipients(s, "team", "pessoal, vejam isso", "m1"), null);
  assert.equal(D.replyRecipients(s, "team", "ok", null), null);
  assert.deepEqual(D.calledRecipients(s, "team", "pode Tom?"), ["tom"]);
  assert.equal(D.calledRecipients(s, "team", "@Tom olha"), null);
  assert.deepEqual(D.calledRecipients(s, "team", "ok Tom, pode continuar? depois o @Nara revisa tudo"), ["nara", "tom"]);
});

// ── "Sempre permitir" ──────────────────────────────────────────────────────

const approval = (payload: Record<string, unknown>, kind = "shell"): ApprovalRow =>
  ({ id: "a", message_id: "m", bot_id: "b", kind, summary: "", payload: payload as never, status: "pending" });
test("Sempre permitir never makes a loose rule (BotMacTests.testAlwaysAllowNeverMakesALooseRule)", () => {
  const rule = (command: string) => alwaysRule(approval({ command, tool: "Bash" }), "Kirk", "/Users/p")?.rule ?? null;
  assert.equal(rule("ffmpeg -i a.mov b.mp4"), "ffmpeg");
  assert.equal(rule("PYTHONPATH=. python3 tests.py"), "like:PYTHONPATH=. python3 tests.py");
  assert.equal(rule("python3 tests.py --id 12"), "like:python3 tests.py --id 12");
  assert.equal(rule("cd /tmp && ls"), "like:cd /tmp && ls");
  assert.equal(rule("echo $(whoami)"), "exact:echo $(whoami)");
  assert.equal(rule("powershell -Command Get-Date"), "like:powershell -Command Get-Date");
  assert.equal(rule("sudo ls"), null);
  assert.ok(RUNS_ANYTHING.has("bash") && RUNS_ANYTHING.has("caffeinate") && !RUNS_ANYTHING.has("ffmpeg"));
  const g = alwaysRule(approval({ group_use: "relay" }, "local_exec"), "Kirk", "/Users/p");
  assert.equal(g?.rule, "group:relay");
  assert.equal(g?.label, "Sempre neste grupo");
});

test("which folders can be released (BotMacTests, and Windows paths)", () => {
  const home = "/Users/p";
  assert.ok(!canRelease(cleanFolder(home + "/"), home));
  assert.ok(!canRelease("/Users/alguem", home));
  assert.ok(!canRelease(cleanFolder(home + "/.ssh"), home));
  assert.ok(!canRelease(cleanFolder(home + "/Projetos/../.aws"), home));
  assert.ok(!canRelease(cleanFolder(home + "/Library/Cookies"), home));
  assert.ok(!canRelease("/etc", home));
  assert.ok(!canRelease("/Volumes/Disco", home));
  assert.ok(canRelease(cleanFolder(home + "/Projetos/site/"), home));
  assert.ok(canRelease("/Volumes/Disco/Videos", home));
  const wh = "C:\\Users\\p";
  assert.equal(cleanFolder("C:\\Users\\p\\Projetos\\..\\Site\\"), "C:\\Users\\p\\Site");
  assert.ok(!canRelease("C:\\", wh));
  assert.ok(!canRelease("C:\\Users\\p", wh));
  assert.ok(!canRelease("C:\\Users\\p\\AppData\\Roaming", wh));
  assert.ok(!canRelease("C:\\Windows\\System32", wh));
  assert.ok(!canRelease("C:\\Users\\p\\.ssh", wh));
  assert.ok(canRelease("C:\\Users\\p\\Projetos", wh));
  assert.ok(canRelease("D:\\Videos", wh));
});

test("rules in parts, dangerous requests, one tap", () => {
  assert.deepEqual(ruleParts(`like:cd "/Users/p/Bots" && git status`), { tag: "como", command: "git status", folder: "Bots", whole: `cd "/Users/p/Bots" && git status` });
  assert.deepEqual(ruleParts("tool:mcp__c_notion__notion_create_page"), { tag: "app", command: "notion create page", folder: null, whole: "mcp__c_notion__notion_create_page" });
  assert.equal(ruleParts("git").tag, "começa com");
  assert.ok(isDangerous("rm -rf x", ""));
  assert.ok(isDangerous("/bin/rm x", ""));
  assert.ok(isDangerous("python3 -c 'print(1)'", ""));
  assert.ok(isDangerous("", "Pagar a fatura"));
  assert.ok(!isDangerous("ls -la", "Listar"));
  assert.ok(!oneTap("shell", "ls", "Bash", "Listar"));
  assert.ok(oneTap("local_exec", null, "mcp__notion__search", "Buscar no Notion"));
  assert.ok(!oneTap("local_exec", null, "mcp__x__delete", "Apagar o post"));
});

// ── models ─────────────────────────────────────────────────────────────────

test("groups and teams are one thing; a leader makes it hold its members", () => {
  const c = (o: Partial<Conversation>) => ({ kind: "group", leader_bot_id: null, team: null, ...o }) as Conversation;
  assert.ok(isTeam(c({})) && !isLed(c({})) && !isContainer(c({})));
  assert.ok(isLed(c({ leader_bot_id: "x" })) && isContainer(c({ leader_bot_id: "x" })));
  assert.ok(isFolder(c({ team: { folder: true } })) && !isTeam(c({ team: { folder: true } })));
  assert.ok(isFolder(c({ leader_bot_id: "x", team: { folder: true } })), "a folder stays a folder");
  assert.ok(answersQuestion({ author_kind: "user", payload: { card_answer: "m" } } as unknown as MessageRow));
});

test("routines' Quando in words (Models.swift)", () => {
  const r = (trigger: RoutineRow["trigger"], trigger_config: Record<string, unknown>) => ({ trigger, trigger_config }) as unknown as RoutineRow;
  assert.equal(watchWhen(r("email", { query: "from:banco" })), "Quando chegar um e-mail: from:banco");
  assert.equal(watchWhen(r("calendar", { minutes_before: 10, with_guests: true, query: "1:1" })), "10 min antes de cada reunião com “1:1”");
  assert.equal(watchWhen(r("calendar", {})), "15 min antes de cada evento");
  assert.equal(watchWhen(r("drive", { folder_name: "Notas" })), "Arquivo novo em Drive › Notas");
  assert.equal(watchWhen(r("notion", { title: "Roadmap" })), "Quando mudar no Notion: Roadmap");
  assert.equal(messageWhen(r("message", { network: "WhatsApp", chat_name: "Família", from: "Pessoa1", keywords: ["boleto"] })), "Quando chegar mensagem no WhatsApp em Família de Pessoa1 com “boleto”");
  assert.equal(messageWhen(r("message", {})), "Quando chegar mensagem no WhatsApp (fora dos grupos)");
  assert.ok(watchNote(r("message", { per_hour: 30 }))!.endsWith("No máximo 30 vezes por hora."));
  assert.equal(watchWhen(r("schedule", {})), null);
  assert.equal(webhookWhen(r("webhook", { service: "Stripe", events: ["invoice.paid"] })), "Quando Stripe avisar: invoice.paid");
  assert.equal(webhookWhen(r("webhook", {})), "Quando um serviço avisar");
});

test("engines: reasoning levels, logos, the computer's use", () => {
  assert.deepEqual(splitEffort("gpt-6.1-sol:high"), { model: "gpt-6.1-sol", effort: "high" });
  assert.deepEqual(splitEffort(null), { model: null, effort: null });
  assert.equal(effortLabel("xhigh"), "Muito alto");
  assert.equal(engineLogoDomain({ id: "cli:opencode", kind: "cli", label: "OpenCode · DeepSeek" }), "deepseek.com");
  assert.equal(engineLogoDomain({ id: "cli:claude~k3", kind: "cli", label: "Claude Code" }), "claude.ai");
  const st = parseStats("100 50 300 100\n4294967296 1932735283\n32212254720 9663676416\n");
  assert.equal(st?.cpu, 75);
  assert.equal(statsLine(st!), "Processador 75% · Memória 1,8 de 4,0 GB · Disco 9,0 de 30 GB");
  assert.equal(parseStats("nada"), null);
});

test("templates carry a portable brain and are checked whole (BotTemplate.validated)", () => {
  assert.equal(portableBrain("cli:claude#opus~k3f9|cli:codex~x"), "cli:claude#opus|cli:codex");
  assert.equal(portableBrain("x".repeat(301)), null);
  const t = checkTemplate({ format: "bots-template", name: " Lupa ", description: "", avatarSeed: "", avatarUrl: "file:///x.png", skills: [], model: "cli:claude~k" });
  assert.equal(t.name, "Lupa");
  assert.equal(t.avatarSeed, "m:0:0");
  assert.equal(t.avatarUrl, null);
  assert.equal(t.model, "cli:claude");
  assert.throws(() => checkTemplate({ format: "bots-template", name: "X", skills: [{ name: "A", slug: "/a", instructions: "i" }] }), /precisa de nome, \/atalho sem espaços e instruções/);
  assert.throws(() => parseRoutines(JSON.stringify({ nome: "x", instrucoes: "y", cron: "0 8 * * $(x)" })), /não é um cron de 5 campos/);
});

// ── Meus dados and the rest ────────────────────────────────────────────────

test("Meus dados: only what changed goes; logins and payments as botd sends them", () => {
  const { contact, cpfEnd } = contactFrom({ name: "Alex", email: "p@x.com", address: { city: "São Paulo", state: "sp" }, cpf_end: "12", allowed: ["b1"] });
  assert.equal(cpfEnd, "12");
  assert.deepEqual(contact.allowed, ["b1"]);
  assert.equal(contactChange(contact, contact), null);
  assert.deepEqual(contactChange(contact, { ...contact, phone: " 11 9 ", allowed: "all" }), { phone: "11 9", allowed: "all" });
  assert.equal((contactChange(contact, { ...contact, address: { ...contact.address, state: "sp " } }) as any).address.state, "SP");
  assert.equal(addressLine({ ...emptyContact().address, street: "Rua A", number: "1", city: "São Paulo", state: "SP", zip: "01000-000" }), "Rua A, 1 · São Paulo/SP · 01000-000");
  const logins = loginsFrom([{ site: "", host: "a.com", user: "u", saved_at: "2026-10-01T00:00:00Z", allowed: "all" }, { site: "B", host: "b.com", user: "v", used_at: "2026-10-20T00:00:00Z", allowed: ["x"] }]);
  assert.deepEqual(logins.map((l) => l.site), ["B", "a.com"]);
  const pay = paymentsFrom({ enabled: true, per_purchase: 80, recent: [{ at: "2026-10-20T10:00:00.000Z", amount: 32.9, what: "Livro", site: "x.com", bot: "Atlas" }] });
  assert.equal(pay.perMonth, 200);
  assert.equal(pay.recent[0].at?.toISOString(), "2026-10-20T10:00:00.000Z");
  assert.equal(reais(60).replace(/\s/g, " "), "R$ 60");
  assert.equal(reais(32.9).replace(/\s/g, " "), "R$ 32,90");
  assert.ok(KEY_NAME.test("ELEVENLABS_KEY") && !KEY_NAME.test("eleven"));
});

test("Bots prontos, the log scrubber, shell quoting, themes", () => {
  assert.equal(BOT_ROLES.length, 8);
  const clara = BOT_ROLES[0];
  assert.ok(roleJob(clara).startsWith(clara.blurb + "\n\nComo trabalho: "));
  assert.ok(roleJob(clara).includes("Rotina sugerida: dias úteis às 7h30, "));
  assert.equal(roleTemplate(clara).label, "Chefe de gabinete");
  assert.equal(scrubLog(`token=abc123 Bearer xyz.k password: "s3"`), `token=[removido] Bearer [removido] password: [removido]`);
  assert.equal(scrubLog("key sk-abcdefghijklmnopqrstu end"), "key [removido] end");
  assert.equal(logTail("linha 1\nlinha 2\nlinha 3", 10), "linha 3");
  assert.equal(shellQuoted("O'Brien"), `'O'\\''Brien'`);
  assert.deepEqual(themeColor("standard", [22, 22, 22], true), [22, 22, 22]);
  assert.deepEqual(themeColor("midnight", [200, 30, 30], false), [200, 30, 30], "colours stay");
  assert.notDeepEqual(themeColor("midnight", [22, 22, 22], true), [22, 22, 22]);
});

// ── derived: cards, the list, groups ───────────────────────────────────────

test("cards in the chat: taps, the stopped card, albums, nothing to show", () => {
  const html = `<button onclick="bots.reply('Aprovo 2')">x</button><button onclick='bots.reply("Descarto 3")'>y</button>`;
  assert.deepEqual([...D.widgetReplies(html)].sort(), ["Aprovo 2", "Descarto 3"]);
  const msgs = [
    { id: "w", kind: "widget", author_kind: "bot", body: "", payload: { html }, created_at: "1" },
    { id: "t", kind: "text", author_kind: "user", body: "Aprovo 2", payload: {}, created_at: "2" },
    { id: "u", kind: "text", author_kind: "user", body: "outra coisa", payload: {}, created_at: "3" },
  ] as unknown as MessageRow[];
  assert.deepEqual(D.hidingCardTaps(msgs).map((m) => m.id), ["w", "u"]);
  assert.deepEqual(D.stoppedParts("Parei: fiquei 12 minutos sem resposta"), { title: "Parei por aqui", detail: "Fiquei 12 minutos sem resposta" });
  assert.equal(D.stoppedParts("Algo deu errado").title, "Parei antes de terminar");
  const f = (id: string, mime: string) => ({ id, mime, name: id, conversation_id: "c" });
  const s = { files: { f1: f("f1", "image/png"), f2: f("f2", "video/mp4"), f3: f("f3", "application/pdf") }, approvals: {}, questions: {}, bots: {} } as never;
  const file = (id: string, at: string, fid: string) => ({ id, kind: "file", author_kind: "user", author_user_id: null, author_bot_id: null, body: "", payload: { file_id: fid }, created_at: at }) as unknown as MessageRow;
  const r = D.albums(s, [file("a", "2026-10-25T10:00:00Z", "f1"), file("b", "2026-10-25T10:00:30Z", "f2"), file("c", "2026-10-25T10:00:40Z", "f3")]);
  assert.deepEqual(r.shown.map((m) => m.id), ["a", "c"]);
  assert.deepEqual(r.albums.a.map((x) => x.id), ["f1", "f2"]);
  assert.ok(D.rendersNothing(s, { kind: "approval", payload: {} } as unknown as MessageRow));
  assert.ok(D.rendersNothing(s, { kind: "status", body: " ", payload: { steps: [] } } as unknown as MessageRow));
});

test("a group with colleagues: names, faces, guests, the title", () => {
  const conv = { id: "g", kind: "group", title: null, bot_ids: ["k1"], created_at: "1" } as unknown as Conversation;
  const s = {
    me: "eu", groups: { g: info }, conversations: { g: conv }, bots: { k1: { id: "k1", name: "Atlas", user_id: "dono", created_at: "1" } },
    profile: { name: "Alex", photo: "data:eu" }, osUserName: "", connectors: {},
  } as never;
  const m = (author_user_id: string | null) => ({ conversation_id: "g", author_kind: "user", author_user_id }) as unknown as MessageRow;
  assert.equal(D.personName(s, m("ana")), "Ana");
  assert.equal(D.personName(s, m("eu")), "Você");
  assert.equal(D.personPhoto(s, m("eu")), "data:eu");
  assert.ok(D.isColleague(s, m(null)), "no author: the owner, not you");
  assert.ok(D.isGuest(s, "g"));
  assert.equal(D.myRole(s, "g"), "member");
  assert.ok(!D.canBringBots(s, "g"));
  assert.equal(D.botOwnerTag(s, { id: "k1", user_id: "dono" } as BotRow, "g"), "de Pessoa7");
  assert.equal(D.groupTitle(s, conv), "Pessoa7, Ana, Atlas", "the other people first, not you");
  assert.deepEqual(D.groupFace(s, "g"), { name: "Pessoa7", photo: null });
  assert.ok(D.ownerDecides(s, { owner_only: null } as unknown as ApprovalRow, "g"));
  assert.deepEqual(D.mentionOptions(s, "g", [], "a").map((o) => o.name), ["Ana"]);
});

test("waiting for you comes from the cards, and a team's quick read isn't work", () => {
  const msg = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({ id, kind, conversation_id: "c", author_kind: "bot", author_bot_id: "b", body: id, payload: {}, created_at: id, ...extra });
  const s = {
    bots: { b: { name: "Kirk" } }, conversations: { c: { id: "c", kind: "group" } }, version: 999,
    messages: { q: msg("q", "question"), a: msg("a", "approval"), t: msg("t", "status", { payload: { takeover: "waiting" } }), u: { id: "u", author_kind: "user", conversation_id: "c", created_at: "0" } },
    questions: { q1: { message_id: "q", status: "open" } }, approvals: { a1: { message_id: "a", status: "pending" } },
    runs: { r: { id: "r", bot_id: "b", conversation_id: "c", status: "running", trigger_message_id: "u", engine: null, routine_id: null } },
  } as never;
  assert.deepEqual(D.waitingForYou(s).map((w) => w.kind), ["takeover", "question", "approval"]);
  assert.ok(D.waitingForTeamRead(s, (s as any).runs.r));
  assert.equal(D.activeRun(s, "b", "c"), null);
  assert.equal(D.waitingFor(new Date(Date.now() - 125 * 60_000).toISOString()), "há 2 h");
});

// ── export: the thread between two Bots (ExtrasTests.testExportPointsToTheThreadBetweenBotsWithTheRightNames) ──

test("export points to the thread between Bots with the right names, and skips what has nothing to read (Pessoa1, 22/10)", async () => {
  const { useApp } = await import("../src/renderer/lib/store.ts");
  const { markdown, readable } = await import("../src/renderer/lib/export.ts");
  const t0 = "2026-10-22T10:00:00Z", t1 = "2026-10-22T10:05:00Z";
  const bot = (id: string, name: string) => ({ id, name, created_at: t0 }) as unknown as BotRow;
  const conv = (id: string, kind: string, bot_ids: string[]) => ({ id, kind, title: null, bot_ids, last_message_at: t1, created_at: t0 }) as unknown as Conversation;
  const msg = (id: string, conversation_id: string, author_bot_id: string, kind: string, body: string, payload: Record<string, unknown>, created_at = t0) =>
    ({ id, conversation_id, author_kind: "bot", author_bot_id, kind, body, payload, status: "done", client_id: null, created_at }) as unknown as MessageRow;
  const messages = [
    msg("m1", "c1", "b1", "handoff", "Corta o episódio 4", { direction: "out", to_bot_id: "b2", pair_conversation_id: "p1" }),
    msg("m2", "p1", "b1", "text", "Corta o episódio 4", {}),
    msg("m3", "p1", "b2", "text", "Cortado, está em /cortes", {}, t1),
    // In Pixel's own chat: the thread's line, "authored" by the other Bot, with Pixel's own answer as its preview.
    msg("m4", "c2", "b1", "handoff", "Cortado, está em /cortes", { direction: "in", from_bot_id: "b1", pair_conversation_id: "p1", count: 2, last_author_bot_id: "b2" }, t1),
    msg("m5", "p9", "gone", "text", "", {}, t1),
  ];
  useApp.setState({
    bots: { b1: bot("b1", "Atlas"), b2: bot("b2", "Pixel") },
    conversations: { c1: conv("c1", "direct", ["b1"]), c2: conv("c2", "direct", ["b2"]), p1: conv("p1", "pair", ["b1", "b2"]), p9: conv("p9", "pair", ["gone", "gone2"]) },
    messages: Object.fromEntries(messages.map((m) => [m.id, m])),
    version: (useApp.getState().version ?? 0) + 1,
  } as never);
  const pixel = markdown("c2");
  assert.ok(!pixel.includes("**Atlas**"), "Pixel's answer isn't Atlas's");
  assert.ok(!pixel.includes("Cortado, está em /cortes"), "said once, in the thread");
  assert.match(pixel, /2 mensagens com Atlas \(a conversa está em “Entre Bots - Atlas e Pixel”\)/);
  assert.match(markdown("c1"), /Mandou mensagem para Pixel/);
  assert.match(markdown("p1"), /Cortado, está em \/cortes/);
  assert.match(markdown("p9"), /^# Bots que não existem mais/);
  assert.ok(!messages.filter((m) => m.conversation_id === "p9").some(readable), "no file for a thread with nothing to read");
});

test("an imported Bot's copy of a skill is called by its own name, as botd runs it (AppModel.slug)", () => {
  const sk = (id: string, slug: string, bot_id: string | null) => ({ id, slug, bot_id, name: slug, status: "active" }) as never;
  const s = { skills: { a: sk("a", "relatorio", "b1"), b: sk("b", "relatorio-2", "b2"), c: sk("c", "resumo-3", "b2"), d: sk("d", "resumo", "b2"), e: sk("e", "pauta-2", "b1"), f: sk("f", "pauta", null) } } as never;
  const k = (id: string) => (s as { skills: Record<string, never> }).skills[id];
  assert.equal(D.skillName(s, k("b")), "relatorio");
  assert.equal(D.skillName(s, k("c")), "resumo-3");
  assert.equal(D.skillName(s, k("e")), "pauta-2");
  assert.equal(D.skillName(s, k("a")), "relatorio");
});

// ── tópicos (Topics.swift; ExtrasTests.testWhatATopicFrees) ──────────────────

test("Sempre neste tópico frees a script's folder for python3/node, or the program; never chained, sudo, rm or a home", async () => {
  const T = await import("../src/renderer/lib/topics.ts");
  assert.equal(T.topicRule("python3 /Users/r/proj/scripts/cortar.py --ep 4"), "python3 /Users/r/proj/scripts/");
  assert.equal(T.topicRule("node /Users/r/proj/tools/render.mjs"), "node /Users/r/proj/tools/");
  assert.equal(T.topicRule("ffmpeg -i a.mp4 b.mp4"), "ffmpeg");
  assert.equal(T.topicRule("python3 cortar.py"), null, "a relative script: no folder to say");
  assert.equal(T.topicRule("python3 /Users/x.py"), null, "too close to the root");
  assert.equal(T.topicRule("ffmpeg -i a && rm -rf ~"), null);
  assert.equal(T.topicRule("sudo ffmpeg"), null);
  assert.equal(T.topicRule("xargs ffmpeg"), null, "a program that runs anything else");
});

test("a message is in the topic of its thread's root; a card in a topic offers Sempre neste tópico", async () => {
  const T = await import("../src/renderer/lib/topics.ts");
  const root = { id: "r", conversation_id: "c", thread_parent_id: null, created_at: "2026-10-26T15:00:00Z",
    payload: { topic: { title: "Episódio 4", state: "open", allow: ["ffmpeg"], decide: true } } } as unknown as MessageRow;
  const inIt = { id: "m", conversation_id: "c", thread_parent_id: "r", created_at: "2026-10-26T15:01:00Z", payload: {} } as unknown as MessageRow;
  const s = { messages: { r: root, m: inIt } };
  assert.deepEqual(T.topicOf(s, inIt), { id: "r", title: "Episódio 4", open: true, allow: ["ffmpeg"], decide: true });
  assert.equal(T.topic(inIt), null);
  const card = { payload: { topic_id: "r", tool: "Bash", command: "python3 /Users/r/proj/scripts/cortar.py" } } as never;
  assert.equal(T.topicOffer(s, card)?.rule, "python3 /Users/r/proj/scripts/");
  assert.equal(T.topicOffer(s, { payload: { tool: "Bash", command: "ffmpeg" } } as never), null, "outside a topic, the usual Sempre permitir");
});
