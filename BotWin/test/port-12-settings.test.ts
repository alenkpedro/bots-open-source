// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The 1.2 Ajustes, sign-in, Novidades, connectors and call's pure parts (lib/settingsExtra.ts, connectors/catalog.ts),
// against the Mac's SettingsView.swift, ContactSection.swift, KeysList.swift, PaymentsSettings.swift, SignInScreen.swift,
// WhatsNew.swift, ConnectorCatalog.swift (RemoteCatalog), McpOAuth.swift and Call.swift. No network, no .env.local,
// nothing of this computer.
import { test } from "node:test";
import assert from "node:assert/strict";

// settingsExtra.ts reads native.ts (the preload's window.bots) when it loads; storage is a plain map here.
const g = globalThis as Record<string, any>;
g.window ??= { bots: { platform: "win32", invoke: async () => null, on: () => () => {} }, addEventListener: () => {}, removeEventListener: () => {} };
const store = new Map<string, string>();
g.localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) };

const S = await import("../src/renderer/lib/settingsExtra.ts");
const C = await import("../src/renderer/screens/connectors/catalog.ts");
const { emptyContact, addressLine } = await import("../src/renderer/lib/mydata.ts");

test("the column: three groups in the advanced mode, seven pages in the simple one (SettingsView.Page)", () => {
  assert.deepEqual(S.PAGE_GROUPS.map(([t]) => t), ["Você", "Bots", "Onde rodam", ""]);
  assert.deepEqual(S.SIMPLE_PAGES, ["conta", "aparencia", "avisos", "fazer", "dados", "memorias", "atualizacoes"]);
  assert.equal(S.PAGE_TITLE.mac, "Este PC");
  assert.equal(S.PAGE_TITLE.dados, "Pagamentos e logins");
  assert.equal(S.PAGE_LEDE.dados, "O que os Bots usam por você. Fica só neste PC; eles usam sem ver as senhas.");
  // Plugins aren't ported: never in the column.
  assert.ok(!S.PAGE_GROUPS.some(([, p]) => p.includes("plugins")));
});

test("other screens open a page by its old names too (Page(link:))", () => {
  assert.equal(S.pageFromLink("Comandos no PC"), "fazer");
  assert.equal(S.pageFromLink("Decidir por mim"), "fazer");
  assert.equal(S.pageFromLink("Pagamentos e logins"), "dados");
  assert.equal(S.pageFromLink("Chaves"), "habilidades");
  assert.equal(S.pageFromLink("Uso"), "uso");
  assert.equal(S.pageFromLink("Geral"), "conta");
  assert.equal(S.pageFromLink("Contas dos cérebros"), "cerebros");
  assert.equal(S.pageFromLink("Preparar este PC"), "mac");
  assert.equal(S.pageFromLink("nada disso"), null);
  assert.equal(S.pageFromLink(null), null);
});

test("rules in words are one per line without the dash, and go back with it (RulesCard.lines)", () => {
  assert.deepEqual(S.policyLines("- Pode rodar os testes\n\n  - Pode instalar pacotes  \nSem traço"), ["Pode rodar os testes", "Pode instalar pacotes", "Sem traço"]);
  assert.equal(S.policyText(["a", "b"]), "- a\n- b");
  assert.deepEqual(S.policyLines(null), []);
  assert.deepEqual(S.folderParts("C:\\Users\\ana\\Projetos\\site", "C:\\Users\\ana"), { name: "site", where: "~\\Projetos" });
  assert.deepEqual(S.folderParts("/Users/ana/Docs/", "/Users/ana"), { name: "Docs", where: "~" });
  assert.equal(S.rulesCount(1), "1 regra");
  assert.equal(S.rulesCount(4), "4 regras");
});

test("Este PC says what's going on (ThisMacPage.statusTitle / statusDetail)", () => {
  const base = { cloudSilent: false, offline: false, cloud: false, paused: false, running: 0 };
  assert.equal(S.statusTitle(base), "Bots prontos");
  assert.equal(S.statusTitle({ ...base, running: 2 }), "Bots trabalhando agora");
  assert.equal(S.statusTitle({ ...base, paused: true }), "Bots pausados");
  assert.equal(S.statusTitle({ ...base, offline: true, paused: true }), "Agente desligado");
  assert.equal(S.statusTitle({ ...base, cloud: true }), "Bots prontos na nuvem");
  assert.equal(S.statusTitle({ ...base, cloud: true, cloudSilent: true, offline: true }), "A nuvem não responde");
  assert.equal(S.statusDetail({ paused: false, running: 1, routinesToday: 2 }), "1 tarefa · 2 rotinas hoje");
  assert.equal(S.statusDetail({ paused: false, running: 0, routinesToday: 0 }), "Nenhuma tarefa agora");
  assert.equal(S.statusDetail({ paused: true, running: 3, routinesToday: 1 }), "Nada novo começa. O que você mandar fica na fila");
});

test("Cérebros: the name and what's in parentheses, who can sign out, the update's fill (BrainSettings.split, EngineUpdateButton)", () => {
  assert.deepEqual(S.splitEngineLabel("OpenCode · DeepSeek grátis (computador dos Bots)"), { title: "OpenCode · DeepSeek grátis", detail: "Computador dos Bots" });
  assert.deepEqual(S.splitEngineLabel("Claude Code"), { title: "Claude Code", detail: null });
  assert.ok(S.canSignOut("cli:claude") && S.canSignOut("cli:codex") && S.canSignOut("cli:opencode"));
  assert.ok(!S.canSignOut("cli:grok") && !S.canSignOut("cli:antigravity"));
  assert.equal(S.updateFill(42, 100), 0.42);
  assert.equal(S.updateFill(undefined, 0), 0);
  assert.ok(S.updateFill(undefined, 1000) <= 0.9 && S.updateFill(undefined, 1000) > 0.85);
});

test("Pagamentos e logins: the login's line, the contact's rows, who may use them (SavedLoginsSection, ContactSection)", () => {
  const ago = () => "há 2 dias";
  const login = { site: "KaBuM!", host: "kabum.com.br", user: "ana@x.com", savedAt: null, usedAt: "2026-10-20T10:00:00Z", usedBy: "Kirk", allowed: "all" as const };
  assert.equal(S.loginUsedLine(login, ago), "ana@x.com · usado há 2 dias pelo Kirk");
  assert.equal(S.loginUsedLine({ ...login, usedAt: null }, ago), "ana@x.com");
  const c = { ...emptyContact(), name: "Ana Souza", cpf: "123.456.789-09" };
  assert.equal(S.contactShown(c, "", "name", addressLine), "Ana Souza");
  assert.equal(S.contactShown(c, "", "cpf", addressLine), "Termina em 09");
  assert.equal(S.contactShown({ ...c, cpf: "" }, "45", "cpf", addressLine), "Termina em 45");
  assert.equal(S.contactShown(c, "", "phone", addressLine), null);
  assert.equal(S.whoTitle("all"), "Todos os Bots");
  assert.equal(S.whoTitle(["a"]), "1 Bot");
  assert.equal(S.whoTitle(["a", "b"]), "2 Bots");
  assert.equal(S.whoDetail("all", {}), "Todos os seus Bots usam sem perguntar.");
  assert.equal(S.whoDetail(["b", "a"], { a: "Léo", b: "Kirk" }), "Só Kirk, Léo.");
  assert.equal(S.whoDetail(["gone"], {}), "Nenhum Bot usa.");
  assert.deepEqual(S.toggleBot([], "b", ["a", "b", "c"]), ["b"]);
  assert.deepEqual(S.toggleBot(["c", "b"], "a", ["a", "b", "c"]), ["a", "b", "c"]);
  assert.deepEqual(S.toggleBot(["a", "b"], "a", ["a", "b"]), ["b"]);
});

test("botd on Windows has no vault for logins and contacts: that answer is the Mac's line, not an error", () => {
  assert.ok(S.onlyOnMac("Os logins ficam no Keychain de um Mac."));
  assert.ok(!S.onlyOnMac("O PC não respondeu. Abra o Bots no PC (com o agente ligado) e tente de novo."));
  assert.ok(!S.onlyOnMac(null));
  assert.equal(S.LOGINS_ONLY_ON_MAC, "Os logins ficam no Keychain do Mac. Veja e mude em Ajustes no Mac.");
});

test("Pagamentos: the month bar and a limit typed in reais (PaymentsSettings.month, MoneyField)", () => {
  assert.deepEqual(S.monthFill(50, 200), { fill: 0.25, full: false });
  assert.deepEqual(S.monthFill(250, 200), { fill: 1, full: true });
  assert.deepEqual(S.monthFill(0, 0), { fill: 0, full: true });
  assert.equal(S.parseReais("60"), 60);
  assert.equal(S.parseReais("12,50"), 12.5);
  assert.equal(S.parseReais("R$ 1.200,00"), 1200);
  assert.equal(S.parseReais("abc"), null);
  assert.equal(S.parseReais(""), null);
});

test("Chaves: a name botd takes, from what you typed (KeysList.cleanName)", () => {
  assert.equal(S.cleanKeyName("elevenlabs key"), "ELEVENLABS_KEY");
  assert.equal(S.cleanKeyName("notion-token"), "NOTION_TOKEN");
  assert.equal(S.cleanKeyName("1abc"), "");
  assert.equal(S.cleanKeyName("x"), "");
});

test("Bark's key is 16, 24 or 32 plain characters (BarkSettings.keyBits)", () => {
  assert.equal(S.barkKeyBits("a".repeat(16)), 128);
  assert.equal(S.barkKeyBits("a".repeat(24)), 192);
  assert.equal(S.barkKeyBits("a".repeat(32)), 256);
  assert.equal(S.barkKeyBits("ã".repeat(16)), null);
  assert.equal(S.barkKeyBits("a".repeat(20)), null);
  assert.equal(S.barkNote("").bad, false);
  assert.match(S.barkNote("a".repeat(32)).text, /AES-256-CBC/);
  assert.equal(S.barkNote("curta").bad, true);
});

test("Atualizações counts like the Mac's history, and app keys say when they were used (ReleaseHistory.count, AppKeys)", () => {
  assert.equal(S.releaseCount(3, 2), "3 novidades · 2 correções");
  assert.equal(S.releaseCount(1, 0), "1 novidade");
  assert.equal(S.releaseCount(0, 1), "1 correção");
  assert.equal(S.releaseCount(0, 0), "");
  assert.equal(S.appKeyUsedLine(null, () => "x"), "Só leitura · ainda não usada");
  assert.equal(S.appKeyUsedLine("2026-10-24T10:00:00Z", () => "ontem"), "Só leitura · último uso ontem");
});

test("a call's voices: a few words on each, the preview's sentence and the speeds (Call.swift)", () => {
  assert.equal(S.voiceAbout("pf_dora"), "Feminina · Kokoro");
  assert.equal(S.voiceAbout("pm_alex"), "Masculina · Kokoro");
  assert.equal(S.voiceAbout("x"), "");
  assert.equal(S.voicePreviewText("Alex Silva", "Kirk"), "Oi, Alex, eu sou o Kirk. É assim que eu vou falar com você.");
  assert.equal(S.voicePreviewText("", null), "Oi, eu sou o seu Bot. É assim que eu vou falar com você.");
  assert.deepEqual([0.8, 1, 1.2].map(S.speedName), ["0,8x", "1x", "1,2x"]);
});

test("the catalog from the site replaces, hides and adds apps (RemoteCatalog.merge)", () => {
  const built = C.CATALOG;
  assert.ok(built.some((c) => c.id === "trello") && built.some((c) => c.id === "posthog"));
  // Composio is just the key now: no MCP address to paste.
  const composio = built.find((c) => c.id === "composio")!;
  assert.equal(composio.urlLabel, undefined);
  assert.equal(composio.config.composio, true);
  const entries = C.parseCatalogFeed(JSON.stringify({ apps: [
    { id: "trello", hidden: true },
    { id: "notion", name: "Notion novo", category: "Produtividade", blurb: "x", url: "https://mcp.notion.com/mcp", login: true },
    { id: "novo", name: "Novo", category: "Dados", blurb: "y", url: "https://novo.dev/mcp", token: { label: "Chave", help: "https://novo.dev" } },
    { id: "quebrado", name: "Sem endereço", category: "Dados", blurb: "z" },
    { id: "npx-app", name: "Local", category: "Código", blurb: "w", npx: ["-y", "pacote"], env: "API_KEY" },
  ] }))!;
  const merged = C.mergeCatalog(built, entries);
  assert.ok(!merged.some((c) => c.id === "trello"));
  assert.equal(merged.find((c) => c.id === "notion")!.name, "Notion novo");
  const novo = merged.find((c) => c.id === "novo")!;
  assert.equal(novo.tokenLabel, "Chave");
  assert.deepEqual(novo.config.secret, { as: "header", name: "Authorization", prefix: "Bearer " });
  assert.ok(!merged.some((c) => c.id === "quebrado"));
  assert.deepEqual(merged.find((c) => c.id === "npx-app")!.config, { transport: "stdio", command: "npx", args: ["-y", "pacote"], secret: { as: "env", name: "API_KEY" } });
  assert.equal(merged.at(-1)!.id, "npx-app");
  assert.equal(C.mergeCatalog(built, []), built);
  assert.equal(C.parseCatalogFeed("não é json"), null);
});

test("another account of an app is its own connector, named after it (CatalogConnector.account)", () => {
  const notion = C.CATALOG.find((c) => c.id === "notion")!;
  assert.equal(C.accountOf(notion, " Trabalho ").name, "Notion · Trabalho");
  assert.equal(C.accountOf(notion, "").name, "Notion");
  assert.ok(C.allowsAccounts(notion));
  assert.ok(C.allowsAccounts(C.CATALOG.find((c) => c.id === "google")!));
});
