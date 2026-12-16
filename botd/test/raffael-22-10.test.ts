// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Os achados do Pessoa1 no 1.0.4 (relatório do Bento, 22/10): cada teste reproduz um.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { Store, type Bot, type Conversation, type Message } from "../src/store.ts";
import { Agent } from "../src/agent.ts";

const finish = { type: "finish", usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }, finishReason: { unified: "stop", raw: "stop" } };
/** Each turn takes `ms` and stops when it's interrupted, like a real one. */
function slowModel(ms = 300) {
  return new MockLanguageModelV4({
    doStream: async ({ abortSignal }: { abortSignal?: AbortSignal }) => {
      await new Promise<void>((done, fail) => {
        const t = setTimeout(done, ms);
        abortSignal?.addEventListener("abort", () => { clearTimeout(t); fail(new Error("aborted")); });
      });
      return { stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "feito" }, { type: "text-end", id: "t" }, finish] as never[], chunkDelayInMs: 0 }) };
    },
  });
}
function team(names: string[]) {
  const store = new Store(null);
  const bots = names.map((name) => store.insert("bots", { name, label: null, description: "", onboarding_step: "done" } as never) as Bot);
  const conv = store.insert("conversations", { kind: "group", title: "Time", bot_ids: bots.map((b) => b.id), last_message_at: null, last_read_at: null, draft: "" } as never) as Conversation;
  return { store, bots, conv };
}
const settle = async (store: Store) => {
  for (let i = 0; i < 300 && store.all("runs").some((r) => r.status === "queued" || r.status === "running"); i++) await new Promise((r) => setTimeout(r, 20));
};
const running = async (store: Store, n = 1) => {
  for (let i = 0; i < 50 && store.all("runs").filter((r) => r.status === "running").length < n; i++) await new Promise((r) => setTimeout(r, 10));
};

test("5: uma tarefa nova no quadro e a mensagem de outro Bot entram na fila, sem cortar o turno que está rodando", async () => {
  const { store, bots, conv } = team(["Davi", "Júlia"]);
  const [davi, julia] = bots;
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-fila-")), modelOverride: slowModel(), triage: null });
  const ask = store.insert("messages", { conversation_id: conv.id, author_kind: "user", kind: "text", body: "Davi, renderiza o episódio", payload: { to: [davi.id] }, status: "done", client_id: null } as never) as Message;
  const work = agent.enqueue(davi.id, conv.id, ask);
  await running(store);
  // O quadro avisa (autor "system") e a Júlia escreve para ele (autor "bot"), no meio do render.
  const board = store.insert("messages", { conversation_id: conv.id, author_kind: "system", kind: "text", body: "@Davi Quadro: a tarefa “Legendas” agora é sua.", payload: { board: "t1" }, status: "done", client_id: null } as never) as Message;
  const fromBoard = agent.enqueue(davi.id, conv.id, board);
  const note = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: julia.id, kind: "text", body: "@Davi achei as fontes", payload: {}, status: "done", client_id: null } as never) as Message;
  const fromJulia = agent.enqueue(davi.id, conv.id, note);
  await settle(store);
  assert.equal(store.get("runs", work.id)!.status, "done", "o render foi até o fim");
  assert.equal(store.get("runs", fromBoard.id)!.status, "done", "a tarefa do quadro veio depois");
  assert.equal(store.get("runs", fromJulia.id)!.status, "done", "a mensagem da Júlia também");
});

const done = (u: "stop" | "tool-calls") => ({ ...finish, finishReason: { unified: u, raw: u } });
const say = (t: string) => [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: t }, { type: "text-end", id: "t" }, done("stop")];
const call = (toolName: string, input: unknown) => [{ type: "tool-call", toolCallId: Math.random().toString(36).slice(2), toolName, input: JSON.stringify(input) }, done("tool-calls")];
const scripted = (steps: unknown[][]) => { let i = 0; return new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks: (steps[i++] ?? say("ok")) as never[], chunkDelayInMs: 0 }) }) }); };
function direct(name = "B") {
  const store = new Store(null);
  const bot = store.insert("bots", { name, label: null, description: "", onboarding_step: "done" } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as Conversation;
  const say = (body: string) => store.insert("messages", { conversation_id: conv.id, author_kind: "user", kind: "text", body, payload: {}, status: "done", client_id: null } as never) as Message;
  return { store, bot, conv, say };
}

test("20: o cartão que ninguém respondeu continua esperando; aprovado depois, o Bot faz o pedido sem cartão novo", async () => {
  const { store, bot, conv, say: ask } = direct();
  const dir = mkdtempSync(join(tmpdir(), "botd-cartao-"));
  const command = "touch depois.txt";
  const agent = new Agent({ store, workspaceRoot: dir, approvalTimeoutMs: 30, modelOverride: scripted([
    call("run_shell", { command, reason: "Criar o arquivo" }), say("Esperando você aprovar."),
    // Acordado pela aprovação: o mesmo comando.
    call("run_shell", { command, reason: "Criar o arquivo" }), say("Criei."),
  ]) });
  agent.enqueue(bot.id, conv.id, ask("cria depois.txt"));
  await agent.idle();
  const card = store.all("approvals")[0];
  assert.equal(card.status, "pending", "o cartão não expira");
  assert.equal(card.payload.waiting, true);
  assert.equal(store.get("messages", card.message_id)!.payload.waiting, true, "o app mostra que ele espera");
  agent.decideApproval(card.id, "approved");
  await new Promise((r) => setTimeout(r, 20));
  await agent.idle();
  assert.equal(store.all("approvals").length, 1, "sem cartão novo");
  assert.equal(store.get("approvals", card.id)!.payload.grant_used, true);
  assert.ok(store.all("messages").some((m) => m.body === "Criei."));
});

test("20: um cartão aberto quando o botd reinicia continua respondível", () => {
  const path = join(mkdtempSync(join(tmpdir(), "botd-reinicio-")), "db.json");
  const first = new Store(path);
  const msg = first.insert("messages", { conversation_id: "c", author_kind: "bot", kind: "approval", body: "Mudar a Bia?", payload: {}, status: "done", client_id: null } as never);
  const a = first.insert("approvals", { message_id: msg.id, bot_id: "b", run_id: "r", kind: "step", summary: "Mudar a Bia?", payload: { command: "x", tool: "edit_bots" }, status: "pending", decided_at: null } as never);
  first.flush();
  const again = new Store(path);
  assert.equal(again.get("approvals", a.id)!.status, "pending");
  assert.equal(again.get("approvals", a.id)!.payload.waiting, true);
  assert.equal(again.get("messages", msg.id)!.payload.waiting, true);
});

test("20: Parar a tarefa encerra os cartões dela (aprovar depois não a recomeça)", async () => {
  const { store, bot, conv } = direct();
  new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-parar-")), modelOverride: null });
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "waiting_user" } as never);
  const a = store.insert("approvals", { message_id: "m", bot_id: bot.id, run_id: run.id, kind: "shell", summary: "x", payload: { waiting: true }, status: "pending", decided_at: null } as never);
  store.update("runs", run.id, { status: "cancelled" });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(store.get("approvals", a.id)!.status, "expired");
});

test("11: o Decidir por mim lê o pedido do usuário também quando outro Bot passou o trabalho (handoff, @menção, quadro)", async () => {
  const { handOff, postToGroup } = await import("../src/team.ts");
  const { requestOf } = await import("../src/approval-bridge.ts");
  const { store, bots, conv } = team(["Davi", "Júlia"]);
  const [davi, julia] = bots;
  const woke: Message[] = [];
  const enqueue = (botId: string, convId: string, m: Message) => { woke.push(m); store.insert("runs", { bot_id: botId, conversation_id: convId, trigger_message_id: m.id, model: "x", status: "queued" } as never); };
  const pedido = store.insert("messages", { conversation_id: conv.id, author_kind: "user", kind: "text", body: "Davi, renderiza os 3 cortes e pede para a Júlia legendar", payload: {}, status: "done", client_id: null } as never) as Message;
  const run = store.insert("runs", { bot_id: davi.id, conversation_id: conv.id, trigger_message_id: pedido.id, model: "x", status: "running" } as never) as never;
  handOff(store, enqueue, run, davi, "Júlia", "legenda os 3 cortes");
  const juliaRun = store.all("runs").find((r) => r.bot_id === julia.id)!;
  assert.match(requestOf(store, juliaRun), /renderiza os 3 cortes e pede para a Júlia legendar/);
  // E a Júlia passando adiante de novo: o pedido continua sendo o do usuário.
  postToGroup(store, enqueue, juliaRun, julia, "Time", "@Davi pronto, legendas em /cortes");
  const back = store.all("runs").at(-1)!;
  assert.equal(back.bot_id, davi.id);
  assert.match(requestOf(store, back), /renderiza os 3 cortes/);
  // Sem usuário no começo (uma rotina interna, outro Bot por conta própria): continua sem pedido.
  const solto = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: davi.id, kind: "text", body: "@Júlia oi", payload: {}, status: "done", client_id: null } as never) as Message;
  assert.equal(requestOf(store, { trigger_message_id: solto.id } as never), "");
});

test("11: tarefa que você deu no quadro conta como pedido seu", async () => {
  const { watchBoard } = await import("../src/teams.ts");
  const { requestOf } = await import("../src/approval-bridge.ts");
  const { store, bots, conv } = team(["Davi", "Júlia"]);
  const woke: Message[] = [];
  watchBoard(store, (_b, _c, m) => { woke.push(m); });
  store.insert("team_items", { conversation_id: conv.id, kind: "task", title: "Exportar o episódio 4", body: "em 4K", status: "todo", assignee_bot_id: bots[0].id, author_bot_id: null, position: 1 } as never);
  assert.equal(woke.length, 1);
  assert.match(requestOf(store, { trigger_message_id: woke[0].id } as never), /Exportar o episódio 4: em 4K/);
});

test("11: regra por pasta para scripts: “python3 ~/Projetos/X/” deixa rodar os scripts dessa pasta, nada além", async () => {
  const { scriptFolderRule, review } = await import("../src/reviewer.ts");
  const rule = "python3 ~/Projetos/Cliente/";
  assert.ok(scriptFolderRule("python3 ~/Projetos/Cliente/scripts/render.py --cut 3", rule));
  assert.ok(scriptFolderRule(`python3 -u ${process.env.HOME}/Projetos/Cliente/a.py`, rule), "o caminho completo também");
  assert.ok(!scriptFolderRule("python3 -c 'import os; os.system(\"rm -rf ~\")'", rule), "código escrito na linha");
  assert.ok(!scriptFolderRule("python3 -m http.server", rule));
  assert.ok(!scriptFolderRule("python3 ~/Projetos/Cliente/../Outro/x.py", rule), "saindo da pasta");
  assert.ok(!scriptFolderRule("python3 ~/Projetos/ClienteB/x.py", rule));
  assert.ok(!scriptFolderRule("python3 ~/Projetos/Cliente/x.py; rm -rf ~", rule), "encadeado");
  assert.ok(!scriptFolderRule("python3 ~/Projetos/Cliente/x.py > /etc/hosts", rule));
  assert.ok(!scriptFolderRule("node ~/Projetos/Cliente/x.js", rule), "outro programa");
  assert.ok(!scriptFolderRule("python3 ~/Projetos/Cliente/x.py", "python3 /"), "a raiz não é uma pasta de projeto");
  // Do card ("Sempre permitir para este Bot") e das suas regras no Decidir por mim.
  assert.equal(review("always_ask", "Bash", "python3 ~/Projetos/Cliente/r.py", { per_bot: { b1: [rule] } }, "b1").decision, "approve");
  assert.equal(review("auto_review", "Bash", "python3 ~/Projetos/Cliente/r.py", { allow: [rule] }).decision, "approve");
  assert.equal(review("auto_review", "Bash", "python3 ~/Outro/r.py", { allow: [rule] }).decision, "ask");
});

test("12: share, visibility e permissions dentro de um script não pedem cartão no Permitir tudo; mudar a configuração de verdade ainda pede", async () => {
  const { review, safetyFloor } = await import("../src/reviewer.ts");
  const heredoc = `python3 - <<'EOF'\nimport json\nseq = {"name": "Corte share", "visibility": True}\n# permissions: só leitura\nprint(json.dumps(seq))\nEOF`;
  assert.equal(safetyFloor("Bash", heredoc), null);
  assert.equal(review("allow_all", "Bash", heredoc).decision, "approve");
  assert.equal(safetyFloor("Bash", `python3 -c "clip.share_link = None; layer.visibility = 1"`), null);
  // O ExtendScript de um app (Premiere, AE) também: o código não é a ação.
  assert.equal(safetyFloor("mcp__c_premiere__execute_extendscript", null, { script: "var p = app.project; p.sequences[0].visibility = true; // share" }), null);
  // O que muda mesmo continua com você.
  assert.equal(safetyFloor("Bash", "gh repo edit --visibility public")?.id, "security_settings");
  assert.equal(safetyFloor("Bash", `curl -X POST "https://www.googleapis.com/drive/v3/files/abc/permissions" -d '{"role":"reader","type":"anyone"}'`)?.id, "security_settings");
  assert.equal(safetyFloor("Bash", `sh -c "spctl --master-disable"`)?.id, "security_settings");
  assert.equal(safetyFloor("Bash", `osascript -e 'tell application "System Settings" to reveal pane "Sharing"'`)?.id, "security_settings");
  assert.equal(safetyFloor("mcp__c_drive__share_file", null, { role: "reader", type: "anyone" })?.id, "security_settings");
  // E as senhas dentro do script continuam pedindo (só compartilhamento ficou mais estreito).
  assert.equal(safetyFloor("Bash", `python3 -c "login(password='x')"`)?.id, "credentials");
});

test("16: editar a habilidade de novo sobrescreve, em vez de criar “-2”, “-3”…", async () => {
  const { saveSkill } = await import("../src/skills.ts");
  const store = new Store(null);
  const [chefe, antigo, novo] = ["Chefe", "Editor", "Editor"].map((name) => store.insert("bots", { name, label: null, description: "" } as never) as Bot);
  store.updateSettings({ primary_bot_id: chefe.id } as never);
  // O .bots importado de novo: o Editor novo ficou com /legendar-2, porque /legendar é do Editor antigo.
  store.insert("skills", { name: "Legendar", slug: "legendar", when_to_use: "", instructions: "v1", status: "active", bot_id: antigo.id } as never);
  const copia = store.insert("skills", { name: "Legendar", slug: "legendar-2", when_to_use: "", instructions: "v1", status: "active", bot_id: novo.id } as never);
  assert.match(saveSkill(store, novo, { name: "Legendar", instructions: "v2: fonte maior" }), /Updated the skill \/legendar-2/);
  assert.equal(store.get("skills", copia.id)!.instructions, "v2: fonte maior");
  assert.equal(store.all("skills").length, 2, "nenhuma cópia nova");
  // O Bot principal cuida dos Bots: muda a do Editor antigo no lugar.
  assert.match(saveSkill(store, chefe, { name: "Legendar", instructions: "v3" }), /Updated the skill \/legendar \(Editor's\)/);
  assert.equal(store.all("skills").find((s) => s.slug === "legendar")!.instructions, "v3");
  // Outro Bot qualquer continua sem poder mudar a habilidade dos outros.
  const terceiro = store.insert("bots", { name: "Nara", label: null, description: "" } as never) as Bot;
  assert.match(saveSkill(store, terceiro, { name: "Legendar", instructions: "x" }), /only that Bot, the main Bot or the user/);
});

test("6: passando de 60 memórias, as mais novas continuam no prompt (as do Bot principal também)", async () => {
  const { memoryPrompt } = await import("../src/memory.ts");
  const store = new Store(null);
  const [main, bot] = ["Chefe", "Editor"].map((name) => store.insert("bots", { name, label: null, description: "" } as never) as Bot);
  store.updateSettings({ primary_bot_id: main.id } as never);
  const at = (i: number) => new Date(Date.UTC(2026, 9, 1) + i * 60_000).toISOString();
  for (let i = 0; i < 80; i++) store.insert("memories", { bot_id: bot.id, kind: "fact", text: `fato ${i}`, source_run_id: null, created_at: at(i) } as never);
  for (let i = 0; i < 40; i++) store.insert("memories", { bot_id: main.id, kind: "preference", text: `gosto ${i}`, source_run_id: null, created_at: at(i) } as never);
  const p = memoryPrompt(store, bot.id);
  assert.match(p, /fato 79\b/, "a mais nova está lá");
  assert.doesNotMatch(p, /fato 0\b/, "a mais velha saiu");
  assert.match(p, /20 older memories aren't shown/);
  assert.match(p, /gosto 39\b/);
  assert.doesNotMatch(p, /gosto 0\b/);
});

test("14: update_routine muda e pausa rotina sem cron (lembrete único, e-mail, webhook)", async () => {
  const { createRoutine, updateRoutine } = await import("../src/routines.ts");
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Bia", label: null, description: "" } as never) as Bot;
  const id = (r: string) => /\[([0-9a-f]{8})\]/.exec(r)![1];
  const lembrete = id(createRoutine(store, bot, { name: "Cobrar o render", instructions: "confere o render", in_minutes: 30 }));
  const quando = store.all("routines")[0].next_run_at;
  assert.match(updateRoutine(store, bot, { id: lembrete, enabled: false }), /paused, once/);
  assert.equal(store.all("routines")[0].enabled, false);
  assert.equal(store.all("routines")[0].next_run_at, quando, "a hora do lembrete fica");
  assert.match(updateRoutine(store, bot, { id: lembrete, instructions: "confere o render e avisa" }), /updated/);
  // Um webhook (sem cron): pausa também.
  const hook = store.insert("routines", { bot_id: bot.id, name: "Pagou", cron: "", timezone: "America/Sao_Paulo", instructions: "agradece", enabled: true, next_run_at: null, last_run_at: null, trigger: "webhook", trigger_config: {} } as never);
  assert.match(updateRoutine(store, bot, { id: hook.id, enabled: false }), /paused, woken by webhook/);
  // Um cron ruim continua recusado, e um lembrete com cron vira rotina.
  assert.match(updateRoutine(store, bot, { id: lembrete, cron: "* * * * *" }), /Refused/);
  assert.match(updateRoutine(store, bot, { id: lembrete, cron: "0 9 * * 1" }), /0 9 \* \* 1/);
  assert.equal(store.get("routines", store.all("routines")[0].id)!.trigger_config?.once, undefined);
});

test("9: um anexo novo com o mesmo caminho de um arquivo antigo é baixado de novo (o Bot lia a versão velha)", async () => {
  const { fetchUploads } = await import("../src/uploads.ts");
  const { readFileSync, writeFileSync, mkdirSync } = await import("node:fs");
  const ws = mkdtempSync(join(tmpdir(), "ws-"));
  mkdirSync(join(ws, "anexos"));
  writeFileSync(join(ws, "anexos/roteiro.pdf"), "versão 1");
  const { store, bot, conv } = direct();
  const msg = store.insert("messages", { conversation_id: conv.id, author_kind: "user", kind: "text", body: "", payload: { attachments: [{ name: "roteiro.pdf", path: "anexos/roteiro.pdf", storage_path: "u1/v2/roteiro.pdf" }] }, status: "done", client_id: null } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: msg.id, status: "queued" } as never);
  let asked = 0;
  (store as any).download = async () => { asked++; return new TextEncoder().encode("versão 2"); };
  assert.deepEqual(await fetchUploads(store, run as never, ws), []);
  assert.equal(readFileSync(join(ws, "anexos/roteiro.pdf"), "utf8"), "versão 2");
  await fetchUploads(store, run as never, ws);
  assert.equal(asked, 1, "o mesmo envio não baixa duas vezes");
});

test("2: na conversa entre Bots, “Vou verificar…” seguido do resultado acorda quem pediu uma vez só", async () => {
  const { handOff } = await import("../src/team.ts");
  const store = new Store(null);
  const [ana, beto] = ["Ana", "Beto"].map((name) => store.insert("bots", { name, label: null, description: "", onboarding_step: "done" } as never) as Bot);
  for (const b of [ana, beto]) store.insert("conversations", { kind: "direct", title: null, bot_ids: [b.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const home = store.all("conversations").find((c) => c.bot_ids[0] === ana.id)!;
  let n = 0;
  const reply = (t: string) => ({ stream: simulateReadableStream({ chunks: say(t) as never[], chunkDelayInMs: 0 }) });
  const model = new MockLanguageModelV4({ doStream: async () => reply(n++ === 0 ? "Vou verificar a planilha agora." : "Pronto: a planilha tem 3 linhas.") });
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "dup-")), modelOverride: model });
  const ask = store.insert("messages", { conversation_id: home.id, author_kind: "user", kind: "text", body: "peça ao Beto", payload: {}, status: "done", client_id: null } as never) as Message;
  const run = store.insert("runs", { bot_id: ana.id, conversation_id: home.id, trigger_message_id: ask.id, status: "done", model: "mock", intro: false } as never) as never;
  handOff(store, (agent as any).wake, run, ana, "Beto", "veja a planilha");
  await agent.idle(); await new Promise((r) => setTimeout(r, 50)); await agent.idle();
  const woken = store.all("runs").filter((r) => r.bot_id === ana.id && r.conversation_id === home.id && r.id !== (run as any).id);
  assert.equal(woken.length, 1);
  assert.match(store.get("messages", woken[0].trigger_message_id!)!.body, /Pronto/, "pelo resultado, não pelo anúncio");
});

test("4: o nome de um Bot no meio da frase não decide sozinho quem responde; chamado pelo nome, sim", async () => {
  const { whoAnswers, calledByName } = await import("../src/group-triage.ts");
  const { store, bots, conv } = team(["Davi", "Júlia", "Nara"]);
  const msg = (body: string) => store.insert("messages", { conversation_id: conv.id, author_kind: "user", kind: "text", body, payload: {}, status: "done", client_id: null } as never) as Message;
  let asked = 0;
  const judge = async () => { asked++; return "Nara, Davi"; };
  const names = (s: Set<string> | null) => [...(s ?? [])].map((id) => bots.find((b) => b.id === id)!.name).sort();
  assert.deepEqual(names(await whoAnswers(store, conv, msg("o corte que a Júlia fez ficou escuro, quem arruma a cor e revisa?"), judge)), ["Davi", "Nara"]);
  assert.equal(asked, 1, "a leitura rápida decidiu");
  assert.deepEqual(names(await whoAnswers(store, conv, msg("Júlia, refaz a cor?"), judge)), ["Júlia"]);
  assert.deepEqual(names(await whoAnswers(store, conv, msg("ficou ótimo, Davi"), judge)), ["Davi"]);
  assert.deepEqual(calledByName(bots, "Davi e Júlia: revisem").map((b) => b.name).sort(), ["Davi", "Júlia"]);
  assert.equal(asked, 1);
});

test("7: o system prompt do Claude Code leva só o dia; a hora vai na mensagem, e o cache do prompt não quebra a cada minuto", async () => {
  const { timeNote, clockLine } = await import("../src/cli-agent.ts");
  const { readFileSync } = await import("node:fs");
  const store = new Store(null);
  assert.doesNotMatch(timeNote(store, false), /\d{2}:\d{2}/);
  assert.match(clockLine(store), /\[Agora: \d{2}:\d{2}\]/);
  // No --append-system-prompt do Claude Code entra a versão sem minutos.
  const src = readFileSync(new URL("../src/cli-agent.ts", import.meta.url), "utf8");
  const claude = src.slice(src.indexOf("function claudeArgs"), src.indexOf("if (session) args.push(\"--resume\", session);"));
  assert.match(claude, /timeNote\(turn\.store, false\)/);
});

test("8: as leituras rápidas do Haiku entram na conta de uso do run", async () => {
  const { judgeResult, claudeJudge } = await import("../src/judge.ts");
  const r = judgeResult(JSON.stringify({ type: "result", result: "ALLOW\nok", total_cost_usd: 0.0012, usage: { input_tokens: 900, cache_read_input_tokens: 100, output_tokens: 20 } }));
  assert.equal(r.text, "ALLOW\nok");
  assert.deepEqual(r.usage, { input: 1000, output: 20, costUsd: 0.0012 });
  assert.equal(judgeResult("ALLOW\nantigo").text, "ALLOW\nantigo", "texto puro (CLI antigo) continua valendo");
  // Com um "claude" de mentira que responde em JSON, o custo vai para o run.
  const { mkdtempSync, writeFileSync, chmodSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "fake-haiku-"));
  const bin = join(dir, "claude");
  writeFileSync(bin, `#!/bin/sh\necho '{"type":"result","result":"Davi","total_cost_usd":0.002,"usage":{"input_tokens":500,"output_tokens":3}}'\n`);
  chmodSync(bin, 0o755);
  const before = process.env.BOTD_CLAUDE_BIN;
  process.env.BOTD_CLAUDE_BIN = bin;
  try {
    const { store, bots, conv } = team(["Davi", "Júlia"]);
    const run = store.insert("runs", { bot_id: bots[0].id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running" } as never);
    assert.equal(await claudeJudge({ store, runId: run.id })!("quem responde?"), "Davi");
    const after = store.get("runs", run.id) as unknown as { input_tokens: number; cost_microusd: number };
    assert.equal(after.input_tokens, 500);
    assert.equal(after.cost_microusd, 2000);
  } finally { if (before === undefined) delete process.env.BOTD_CLAUDE_BIN; else process.env.BOTD_CLAUDE_BIN = before; }
});

test("13: pelo MCP em HTTP (OpenCode), edit_bots esperando o cartão responde antes do motor desistir: o cartão fica aberto, sem “fetch failed”", async () => {
  const { ApprovalBridge, WAITING_MESSAGE } = await import("../src/approval-bridge.ts");
  const store = new Store(null);
  const [chefe] = ["Chefe", "Bia"].map((name) => store.insert("bots", { name, label: null, description: "" } as never) as Bot);
  store.updateSettings({ primary_bot_id: chefe.id } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [chefe.id], last_message_at: null, last_read_at: null, draft: "" } as never) as Conversation;
  const run = store.insert("runs", { bot_id: chefe.id, conversation_id: conv.id, trigger_message_id: null, model: "x", status: "running" } as never) as never;
  const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-mcp-")), modelOverride: null });
  const bridge = new ApprovalBridge();
  bridge.httpWaitMs = 50;
  await bridge.start();
  const { token, close } = bridge.open({ store, run, bot: chefe, waitForApproval: (id, signal) => (agent as any).waitForApproval(id, signal) });
  try {
    const r = await fetch(`${bridge.url}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "edit_bots", arguments: { changes: [{ name: "Bia", label: "Legendas" }] } } }) });
    const text = ((await r.json()) as any).result.content[0].text;
    assert.equal(text, WAITING_MESSAGE);
    const card = store.all("approvals")[0];
    assert.equal(card.status, "pending");
    assert.equal(card.payload.waiting, true);
  } finally { close(); bridge.stop(); }
});

test("15: “o render está rodando” não acorda o Bot 4 vezes na hora: ele confere uma vez, minutos depois", async () => {
  const { CHECK_BACK } = await import("../src/agent.ts");
  const was = CHECK_BACK.ms;
  CHECK_BACK.ms = 80;
  try {
    const { store, bot, conv, say: ask } = direct();
    const agent = new Agent({ store, workspaceRoot: mkdtempSync(join(tmpdir(), "botd-render-")), modelOverride: scripted([
      say("Comecei o render, está rodando em segundo plano; te aviso quando terminar."),
      say("O render terminou: está em /exports/final.mov."),
    ]) });
    agent.enqueue(bot.id, conv.id, ask("renderiza o episódio"));
    await agent.idle();
    assert.equal(store.all("runs").length, 1, "nada na hora");
    await new Promise((r) => setTimeout(r, 150));
    await agent.idle();
    assert.equal(store.all("runs").length, 2, "uma checagem depois");
    assert.ok(store.all("messages").some((m) => m.body.startsWith("O render terminou")));
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(store.all("runs").length, 2, "e só uma");
  } finally { CHECK_BACK.ms = was; }
});

test("18: o Claude Code espera as ferramentas do botd mais do que o cartão espera você (edit_bots com vários jobs longos)", async () => {
  const { cleanEnv, MCP_TOOL_WAIT_MS } = await import("../src/engines.ts");
  assert.ok(Number(cleanEnv().MCP_TOOL_TIMEOUT) >= 15 * 60_000 + 60_000);
  assert.equal(Number(cleanEnv().MCP_TOOL_TIMEOUT), MCP_TOOL_WAIT_MS);
});

test("19: habilidade longa não é cortada em silêncio: até 30 mil caracteres inteira, acima disso o Bot ouve o porquê", async () => {
  const { saveSkill, readSkill, MAX_SKILL_CHARS } = await import("../src/skills.ts");
  const { store, bot } = direct();
  const longa = "1. passo\n".repeat(1300);   // ~11 700 caracteres
  assert.match(saveSkill(store, bot, { name: "Montagem", instructions: longa }), /Saved/);
  assert.equal(store.all("skills")[0].instructions, longa.trim(), "inteira");
  assert.ok(readSkill(store, bot, "montagem").endsWith("1. passo"));
  assert.match(saveSkill(store, bot, { name: "Gigante", instructions: "x".repeat(MAX_SKILL_CHARS + 1) }), /Not saved: the instructions have 30001 characters/);
  assert.equal(store.all("skills").length, 1);
});

test("16: edit_bots também reescreve a cópia /x-2 do próprio Bot, sem recusar por causa da /x de outro", async () => {
  const { editBots } = await import("../src/teams.ts");
  const store = new Store(null);
  const [chefe, antigo, novo] = ["Chefe", "Editor", "Editor 2"].map((name) => store.insert("bots", { name, label: null, description: "" } as never) as Bot);
  store.updateSettings({ primary_bot_id: chefe.id } as never);
  store.insert("skills", { name: "Legendar", slug: "legendar", when_to_use: "", instructions: "v1", status: "active", bot_id: antigo.id } as never);
  const copia = store.insert("skills", { name: "Legendar", slug: "legendar-2", when_to_use: "", instructions: "v1", status: "active", bot_id: novo.id } as never);
  const run = store.insert("runs", { bot_id: chefe.id, conversation_id: "c", trigger_message_id: null, model: "x", status: "running" } as never) as never;
  const out = await editBots(store, chefe, run, { changes: [{ name: "Editor 2", skills: [{ name: "Legendar", instructions: "v2" }] }] }, async () => "approved");
  assert.match(out, /Changed 1 Bot/);
  assert.equal(store.get("skills", copia.id)!.instructions, "v2");
  assert.equal(store.get("skills", copia.id)!.slug, "legendar-2");
});

test("21: o lembrete de estilo de cada mensagem deixa o formato que a pessoa pediu vencer, e a oferta no fim não é obrigatória", async () => {
  const { readFileSync } = await import("node:fs");
  const { STYLE_RULE } = await import("../src/agent.ts");
  const src = readFileSync(new URL("../src/cli-agent.ts", import.meta.url), "utf8");
  const reminder = src.slice(src.indexOf("[Style for this reply"), src.indexOf("follow theirs instead.") + 25);
  assert.match(reminder, /in a preference you remember \(topics, headings, longer answers, no offers\), follow theirs instead/);
  assert.doesNotMatch(reminder, /end with one offer as a question/);
  assert.match(STYLE_RULE, /The user's own format comes first/);
});
