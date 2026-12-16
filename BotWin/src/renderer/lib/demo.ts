// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Demo mode, for development only (BotMac's DemoData.swift, `-previewDemo YES`): a made-up account so every screen can
// be looked at and screenshotted without signing in. How to run it (spec/port-1.2-data.md, "Demo mode"):
//
//   cd BotWin && BOTS_DEMO=1 npm run dev
//   BOTS_DEMO=1 BOTS_DEMO_ROUTE=channel:team npm run dev
//
// Routes (BOTS_DEMO_ROUTE): chat:<bot> (chat:pixel, the default) · channel:<conversation> (channel:team, channel:g-colegas)
// · server:<folder> (server:folder-yt) · dms · botpage:<bot> · settings[:<page>] (settings:uso, settings:cerebros…)
// · waiting (Esperando você) · search (Ctrl+K) · page (Pixel's living page) · side (Mascotes na lateral).
//
// The main process says whether it's on (`demo:info`, src/main/features/demo.ts: only with BOTS_DEMO=1 in development,
// never in a packaged build). Then store.connect() gets the database below instead of Supabase's: the same calls, made-up
// rows, no network. What you do changes only this window's copy (a message you send, a card you answer), gone on quit.

import type { Db } from "./db.ts";
import type {
  ApprovalRow, BotRow, Change, Conversation, ConnectorRow, FileRow, Health, JSONObject, JSONValue, MemoryRow, MessageRow, PageRow, PageVersionRow,
  QuestionRow, ReactionRow, RoutineRow, RoutineRunRow, RunRow, SkillRow, Snapshot, TeamItemRow, TableName, UsageRow,
} from "./models.ts";
import type { GroupInfo } from "./groups.ts";

const DEMO_EMAIL = "demo@exemplo.com";
const ME = "demo-me";
export const DEMO_PAGE_ID = "p-demo";

/** The demo's info from the main process, or null (always null outside development). */
export async function demoInfo(): Promise<{ route: string | null } | null> {
  if (!import.meta.env?.DEV || typeof window === "undefined" || !window.bots) return null;
  try { return await window.bots.invoke<{ route: string | null } | null>("demo:info"); } catch { return null; }
}

// ── the made-up account (DemoData.swift snapshot) ─────────────────────────────

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const ahead = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

function bot(id: string, name: string, label: string, seed: string, min: number, model: string | null = null): BotRow {
  return { id, name, label, description: "", avatar_seed: seed, avatar_url: null, model, pinned: false, hidden: false, created_at: ago(min + 5000) };
}
function msg(id: string, conv: string, who: string | null, body: string, min: number, extra: Partial<MessageRow> = {}): MessageRow {
  return {
    id, conversation_id: conv, author_kind: who == null ? "user" : "bot", author_bot_id: who, kind: "text", body, payload: {},
    status: "done", thread_parent_id: null, client_id: null, created_at: ago(min), ...extra,
  };
}
const step = (text: string, status: string): JSONValue => ({ text, status });
const mail = (from: string, subject: string): JSONValue => ({ from, subject });

const PAGE_HTML = `<p class="lead" data-b="a1">Quatro episódios na semana: três no prazo e um esperando o cliente.</p>`
  + `<div class="stats" data-b="a2"><div class="stat"><b>4</b><span>episódios na semana</span><em class="up">+1 vs semana 42</em></div><div class="stat"><b>75%</b><span>entregues no prazo</span><em class="warn">meta 90%</em></div><div class="stat"><b>13,2 mil</b><span>views no Shorts</span><em class="up">+38%</em></div><div class="stat"><b>2 d</b><span>de atraso no EP 216</span><em class="down">cliente</em></div></div>`
  + `<h2 data-b="a3">Onde está o tempo</h2><div class="tabs" data-b="a4"><section data-tab="Por etapa"><ul class="bars"><li data-value="14"><span>Edição</span><b>14 h · 4 eps</b></li><li data-value="6"><span>Cor e som</span><b>6 h</b></li><li data-value="3.5"><span>Revisão do cliente</span><b>3,5 h</b></li><li data-value="2"><span>Shorts</span><b>2 h · 6 cortes</b></li></ul></section><section data-tab="Por episódio"><ul class="bars"><li data-value="7"><span>EP 214</span><b>7 h</b></li><li data-value="6"><span>EP 215</span><b>6 h</b></li><li data-value="8.5"><span>EP 216</span><b>8,5 h</b></li><li data-value="4"><span>EP 217</span><b>4 h</b></li></ul></section></div>`
  + `<figure data-b="c1" data-chart='{"type":"bar","title":"Episódios entregues por semana","labels":["S39","S40","S41","S42","S43"],"series":[{"name":"Entregues","values":[3,4,2,4,3]},{"name":"Meta","values":[4,4,4,4,4]}]}'></figure>`
  + `<div class="grid" data-b="a5"><div class="card"><h3>O que funcionou</h3><p>Cortes do Shorts no mesmo dia da entrega puxaram as views.</p></div><div class="card"><h3>O que travou</h3><p>A aprovação do cliente no Frame.io levou dois dias no EP 216.</p></div><div class="card"><h3>Próximo passo</h3><p>Lembrete automático ao cliente 24 h depois de subir o corte.</p></div></div>`
  + `<h2 data-b="a6">Entregas</h2><table data-b="a7"><tr><th>Episódio</th><th>Status</th><th>Prazo</th></tr><tr><td>EP 214</td><td>Entregue</td><td>seg</td></tr><tr><td>EP 215</td><td>Entregue</td><td>ter</td></tr><tr><td>EP 216</td><td>Esperando o cliente</td><td>qua</td></tr><tr><td>EP 217</td><td>Em edição</td><td>sex</td></tr></table>`
  + `<p class="sources" data-b="a8"><a href="https://frame.io">Frame.io</a><a href="https://youtube.com">YouTube Studio</a></p>`;

function demoPage(): PageRow {
  return {
    id: DEMO_PAGE_ID, conversation_id: "c-pixel", bot_id: "pixel", title: "Canal Exemplo: semana 43", html: PAGE_HTML, note: null, version: 4, changed: ["a2"],
    updated_by_kind: "bot", updated_by_bot_id: "pixel", routine_id: null, created_at: ago(3 * 1440), updated_at: ago(5),
  };
}

/** The engines a computer like the Mac demo's has, with the plans' use (the rail's gauge, Ajustes › Uso, the Bot's brain). */
export function demoHealth(): Health {
  return {
    ok: true, version: "demo", model: "auto", providers: [], engines: [
      { id: "cli:claude", kind: "cli", label: "Claude Code", update: { current: "2.1.304", latest: "2.1.306" },
        models: [{ id: "opus", label: "Opus" }, { id: "sonnet", label: "Sonnet" }],
        limits: [{ windows: [{ kind: "5h", used: 42, resets_at: ahead(120) }, { kind: "week", used: 18, resets_at: ahead(3 * 1440) }] }] },
      { id: "cli:codex", kind: "cli", label: "Codex",
        limits: [{ windows: [{ kind: "5h", used: 86, resets_at: ahead(55) }, { kind: "week", used: 61, resets_at: ahead(4 * 1440 + 300) }], status: "allowed_warning" }] },
      { id: "cli:opencode", kind: "cli", label: "OpenCode",
        limits: [{ windows: [{ kind: "month", used: 27, resets_at: ahead(17 * 1440), label: "Zen" }] }] },
      { id: "cli:antigravity", kind: "cli", label: "Antigravity" },
      { id: "cli:grok", kind: "cli", label: "Grok CLI", update: { current: "1.0.52", latest: "1.0.62" } },
      { id: "vm:opencode", kind: "cli", label: "OpenCode · DeepSeek grátis (computador dos Bots)" },
      { id: "local:lmstudio", kind: "local", label: "LM Studio", ready: false, setup: "Instale o LM Studio (lmstudio.ai), baixe um modelo e ligue o servidor local (Developer → Start Server)." },
      { id: "local:ollama", kind: "local", label: "Ollama", ready: false, setup: "Abra o Ollama e baixe um modelo, por exemplo no Terminal: ollama pull qwen3" },
    ],
  };
}

type Tables = {
  bots: BotRow[]; conversations: Conversation[]; messages: MessageRow[]; questions: QuestionRow[]; approvals: ApprovalRow[]; runs: RunRow[];
  files: FileRow[]; memories: MemoryRow[]; reactions: ReactionRow[]; routines: RoutineRow[]; routine_runs: RoutineRunRow[]; connectors: ConnectorRow[];
  skills: SkillRow[]; team_items: TeamItemRow[]; groups: GroupInfo[];
};

export function demoTables(): Tables {
  const bots = [
    // Some dressed and with other eyes (MascotLook), so the screenshots show them.
    bot("pixel", "Pixel", "CEO", "m:2:4:sunglasses", 900, "cli:claude#opus"), bot("kirk", "Kirk", "Editor", "m:0:1:beret,glasses", 800, "cli:claude"),
    bot("nara", "Nara", "Decupagem e roteiro", "m:5:7:flower,beads", 700, "cli:codex"), bot("tom", "Tom", "Áudio e trilha", "m:3:9:headphones", 600),
    bot("iris", "Iris", "Cor e finalização", "m:6:3:bowTie,frog", 500), bot("lena", "Lena", "Legendas e redes", "m:9:11:scarf,sleepy", 400, "cli:opencode"),
    bot("atlas", "Atlas", "Financeiro", "m:4:6:ovalGlasses", 300), bot("lupa", "Lupa", "Pesquisadora", "m:8:2", 200, "cli:codex"),
  ];
  // Atlas paused, with work waiting (Fila).
  bots.find((b) => b.id === "atlas")!.paused = true;
  const lastAt: Record<string, number> = { pixel: 0.5, kirk: 2.5, nara: 40, tom: 2.4, iris: 40, lena: 7, atlas: 1, lupa: 1.8 };
  const conversations: Conversation[] = bots.map((b) => ({
    id: `c-${b.id}`, kind: "direct", title: null, bot_ids: [b.id], last_message_at: ago(lastAt[b.id] ?? 100),
    last_read_at: b.id === "lena" || b.id === "atlas" ? ago((lastAt[b.id] ?? 100) + 1) : new Date().toISOString(),
    draft: "", created_at: ago(5000), pinned: b.id === "pixel" || b.id === "iris",
  }));
  conversations.push(
    { id: "team", kind: "group", title: "Edição de Vídeos", bot_ids: ["kirk", "nara", "tom", "iris", "lena"], last_message_at: ago(4.4), last_read_at: ago(5),
      draft: "", created_at: ago(3000), leader_bot_id: "kirk",
      team: { roles: { kirk: "Líder e montagem", nara: "Decupagem e roteiro", tom: "Áudio e trilha", iris: "Cor e finalização", lena: "Legendas e redes" }, about: "Edição dos vídeos da produtora" } },
    { id: "team-shorts", kind: "group", title: "Cortes do Shorts", bot_ids: ["lena", "kirk"], last_message_at: ago(30), last_read_at: new Date().toISOString(),
      draft: "", created_at: ago(2500) },
    // A folder as a section of its own, and two servers (12/11): a folder with its icon, colour and what the project is.
    { id: "folder-fin", kind: "group", title: "Finanças", bot_ids: ["atlas", "lupa"], last_message_at: ago(90), last_read_at: new Date().toISOString(),
      draft: "", created_at: ago(4000), team: { folder: true, icon: "F", hue: 9, about: "As contas da produtora: notas, boletos e o fluxo de caixa da semana." } },
    { id: "folder-yt", kind: "group", title: "YouTube", bot_ids: ["kirk", "nara", "tom", "iris", "lena"], last_message_at: ago(4.4), last_read_at: new Date().toISOString(),
      draft: "", created_at: ago(4500), team: { about: "Canal sobre GTA 6 para quem joga no console. Tom leve e direto.", folder: true, icon: "▶️", hue: 0 } },
    // A group with colleagues (migration 49): yours, with Pixel and Lupa, and two people who joined by the link.
    { id: "g-colegas", kind: "group", title: "Lançamento do curso", bot_ids: ["pixel", "lupa"], last_message_at: ago(2), last_read_at: ago(9),
      draft: "", created_at: ago(2000) },
  );

  const speech: number[] = Array.from({ length: 48 }, (_, i) => (i % 11 === 0 ? 12 : 30 + ((i * 37) % 70)));
  const keyAsk = (name: string, why: string, hint: string, status: string, last4: string | null): JSONObject =>
    ({ key_request: { name, why, hint, status, ...(last4 ? { last4 } : {}) }, html: "<p>Chave</p>" });
  const messages: MessageRow[] = [
    // The team's channel, in lines: Kirk's board, Nara answering three times, a thread, the board's notice.
    msg("m1", "team", "kirk", "Montei o quadro: cinco tarefas, uma para cada função. @Nara, você abre o fluxo com a decupagem.", 6),
    msg("m2", "team", "nara", "Fico com a decupagem e o roteiro de edição, Kirk.", 5),
    msg("m2b", "team", "nara", "Já separei as melhores tomadas do bruto.", 4.8),
    msg("m2c", "team", "nara", "Te mando o roteiro em 10 minutos.", 4.6),
    msg("m2t1", "team", null, "Separa também as tomadas do drone, se tiver.", 4.7, { thread_parent_id: "m2b" }),
    msg("m2t2", "team", "nara", "Tem três do drone. Coloquei na pasta Tomadas/drone.", 4.65, { thread_parent_id: "m2b" }),
    msg("m2d", "team", null, "@Tom Quadro: a tarefa “Trilha do episódio 4” agora é sua, por Kirk. Comece por ela.", 4.4, { author_kind: "system", payload: { board: "t-demo" } }),
    msg("m2e", "team", null, "Kirk, deixa o corte 1 pronto até as 15h? O cliente quer ver antes da reunião.", 4.3),
    msg("m2f", "team", "kirk", "Deixo, Alex. A Nara me passa o roteiro e eu já começo a montar.", 4.2),
    msg("ts1", "team-shorts", "lena", "Seis cortes do EP 215 prontos para o Shorts. Subo amanhã às 12h?", 30),
    // Lena wrote several while you were away (one line for them in the list), then stopped before finishing.
    msg("m3", "c-lena", "lena", "Terminei as legendas do episódio 3. Quer revisar antes de eu gerar os cortes?", 8,
      { payload: { digest: { text: "Legendas do episódio 3 prontas; cortes esperando sua revisão", count: 3 } } }),
    msg("m3s", "c-lena", "lena", "Parei: fiquei 12 minutos sem avançar. Me peça de novo, se quiser, talvez de outro jeito.", 7, { kind: "status", status: "error" }),
    // Pixel: the morning, the steps done, the living page and its update, a question with several answers.
    msg("m4", "c-pixel", "pixel", "Bom dia, Alex. Hoje tem a entrega do Canal Exemplo às 16h.", 2),
    msg("m7", "c-pixel", "pixel", "Passo a passo", 1.9, { kind: "status",
      payload: { run_id: "r-pixel", done: true, seconds: 14, steps: ["Leu a agenda de hoje", "Conferiu o prazo no Frame.io"] } }),
    msg("m-plan2", "c-pixel", "pixel", "Etapas", 1.85, { kind: "widget", payload: { plan: { run_id: "r-pixel", started_at: ago(14), finished_at: ago(2), outcome: "done",
      steps: [step("Ler a agenda", "completed"), step("Conferir o prazo", "completed"), step("Escrever o resumo", "completed")] } } }),
    msg("m-page", "c-pixel", "pixel", "Canal Exemplo: semana 43", 1.8, { kind: "widget",
      payload: { page: { id: DEMO_PAGE_ID, title: "Canal Exemplo: semana 43", version: 1 }, html: "<p>Página</p>" } }),
    msg("m-page2", "c-pixel", "pixel", "Atualizei", 1.75, { kind: "widget",
      payload: { page_update: { id: DEMO_PAGE_ID, title: "Canal Exemplo: semana 43", version: 4, changed: 2 }, html: "<p>Atualizei</p>" } }),
    msg("m-pixel-ask", "c-pixel", null, "Monta um relatório da semana para os sócios?", 1),
    msg("m-q", "c-pixel", "pixel", "Quais seções o relatório deve ter?", 0.5, { kind: "question", payload: { question_id: "q-multi", multiple: true } }),
    // Kirk at work: your request, a voice message of yours, the live steps.
    msg("m5", "c-kirk", null, "Monta o corte 1 do episódio 4 com a decupagem da Nara", 3),
    msg("m5v", "c-kirk", null, "Ah, e usa a trilha nova que o Tom mandou ontem, a do violão. Deixa ela baixinha embaixo das falas e sobe só na abertura.", 2.7, {
      payload: { voice: { duration: 14.2, peaks: speech, transcribed: true },
        attachments: [{ file_id: "f-voz", name: "Mensagem de voz.m4a", path: "anexos/mensagem-de-voz.m4a", mime: "audio/mp4" }] } }),
    msg("m-plan", "c-kirk", "kirk", "Etapas", 2.9, { kind: "widget", payload: { plan: { run_id: "r-kirk", started_at: ago(3), steps: [
      step("Baixar o bruto do Frame.io", "completed"), step("Sincronizar as duas câmeras", "completed"),
      step("Tirar silêncios e falsos começos", "in_progress"), step("Trocar câmeras e J-cuts", "pending"), step("Exportar e mandar para revisão", "pending")] } } }),
    msg("m6", "c-kirk", "kirk", "Passo a passo", 2.5, { kind: "status", payload: { run_id: "r-kirk",
      steps: ["Leu a decupagem da Nara", "Abriu o projeto no Premiere", "Montou as 12 primeiras cenas", "Ajustando os cortes do segundo bloco"] } }),
    // Lupa: a key asked for and one saved, the inbox plan, an approval already given.
    msg("m9", "c-lupa", "lupa", "Rodar no seu Mac?", 20, { kind: "approval",
      payload: { command: "open -a Safari https://reddit.com/r/videography", tool: "Bash", approval_id: "a2", paused_by: "Suas regras do Decidir por mim" } }),
    msg("m-key2", "c-lupa", "lupa", "Chave NOTION_TOKEN", 1.83, { kind: "widget", payload: keyAsk("NOTION_TOKEN", "", "", "saved", "x9Qa") }),
    msg("m-key", "c-lupa", "lupa", "Chave ELEVENLABS_KEY", 1.82, { kind: "widget",
      payload: keyAsk("ELEVENLABS_KEY", "Para gerar a narração do episódio com a sua voz clonada.", "elevenlabs.io › Developers › API Keys", "pending", null) }),
    msg("m-gmail", "c-lupa", "lupa", "Arquivar (tirar da caixa de entrada): 1.284 e-mails", 1.81, { kind: "widget", payload: {
      gmail_plan: { query: "category:promotions older_than:30d", action: "archive", why: "Promoções com mais de 30 dias", total: 1284, capped: false, status: "proposed", done: 0,
        sample: [mail("Amazon", "Ofertas do dia para você"), mail("iFood", "Cupom de R$ 15 só hoje"), mail("Netshoes", "Black Week antecipada"), mail("Zara", "Nova coleção chegou")] },
      html: "<p>Plano</p>" } }),
    // Atlas: a question you asked, one Pixel asked, and the command waiting for your permission.
    msg("m-atlas-ask", "c-atlas", null, "Quanto falta receber das notas de outubro?", 42),
    msg("m-atlas-pixel", "c-atlas", "pixel", "Fecha o fluxo de caixa da semana para a reunião de sexta?", 7),
    msg("m8", "c-atlas", "atlas", "Rodar no seu Mac?", 1, { kind: "approval",
      payload: { command: "rm ~/Downloads/extrato-setembro.csv", tool: "Bash", approval_id: "a1", paused_by: "Sempre perguntar: “rm”" } }),
    // Tom wants a sign-in: the login card.
    msg("m10", "c-tom", null, "abre meu Discord", 3),
    msg("m11", "c-tom", "tom", "O Discord pediu login aqui. Tudo o que você digitar vai direto pra página, e eu não vejo nada.", 2.5),
    msg("m12", "c-tom", "tom", "Entrar no Discord", 2.4, { kind: "status", payload: { login: "waiting", site: "Discord", host: "discord.com", onepassword: true } }),
    msg("m-nara", "c-nara", "nara", "Tranquilo, Alex. Fico no aguardo.", 40),
    msg("m-iris", "c-iris", "iris", "Apliquei a LUT do canal no EP 215. Ficou mais quente na pele, como você pediu.", 40),
    // The group with colleagues.
    msg("gc1", "g-colegas", null, "Pessoal, o Pixel e a Lupa vão ajudar a gente no lançamento.", 12),
    msg("gc2", "g-colegas", null, "Boa! @Lupa, acha 3 cursos parecidos e quanto cobram?", 10, { author_user_id: "demo-pessoa1" }),
    msg("gc3", "g-colegas", null, "Pode ser em tabela.", 9.8, { author_user_id: "demo-pessoa1" }),
    msg("gc4", "g-colegas", "lupa", "Achei três, Pessoa1: R$ 297, R$ 397 e R$ 497. O do meio tem mentoria em grupo, como o nosso.", 8),
    msg("gc5", "g-colegas", null, "Então a gente fica nos R$ 397 com bônus?", 2, { author_user_id: "demo-pessoa2" }),
  ];

  const questions: QuestionRow[] = [{ id: "q-multi", message_id: "m-q", bot_id: "pixel", prompt: "Quais seções o relatório deve ter?",
    options: ["Receita e gastos", "Contratações da semana", "Lançamentos do produto", "Pedidos aos investidores"], allow_custom: true, answer: null, status: "open", created_at: ago(0.5) }];
  const approvals: ApprovalRow[] = [
    { id: "a1", message_id: "m8", bot_id: "atlas", run_id: "r-atlas-0", kind: "shell", summary: "Rodar no seu Mac?", payload: { command: "rm ~/Downloads/extrato-setembro.csv", tool: "Bash" }, status: "pending", created_at: ago(1) },
    { id: "a2", message_id: "m9", bot_id: "lupa", kind: "shell", summary: "Rodar no seu Mac?", payload: { command: "open -a Safari https://reddit.com/r/videography", tool: "Bash" }, status: "approved", created_at: ago(20) },
  ];
  const run = (id: string, botId: string, conv: string, status: RunRow["status"], min: number, extra: Partial<RunRow> = {}): RunRow =>
    ({ id, bot_id: botId, conversation_id: conv, model: "cli:claude", intro: false, status, created_at: ago(min), started_at: status === "queued" ? null : ago(min), ...extra });
  const runs: RunRow[] = [
    run("r-kirk", "kirk", "c-kirk", "running", 3),
    run("r-nara-team", "nara", "team", "running", 1), run("r-tom-team", "tom", "team", "running", 1),
    // Waiting for you: Atlas on the command (Pixel's question waits by itself).
    run("r-atlas-0", "atlas", "c-atlas", "waiting_user", 1.2),
    run("r-atlas-1", "atlas", "c-atlas", "queued", 42, { trigger_message_id: "m-atlas-ask" }),
    run("r-atlas-2", "atlas", "c-atlas", "queued", 7, { trigger_message_id: "m-atlas-pixel" }),
    run("r-pixel", "pixel", "c-pixel", "done", 14, { finished_at: ago(2), input_tokens: 18_400, output_tokens: 2_100, cost_microusd: 0 }),
  ];
  const file = (id: string, botId: string | null, conv: string, name: string, mime: string, size: number, min: number, origin: FileRow["origin"] = "bot_output"): FileRow =>
    ({ id, bot_id: botId, conversation_id: conv, message_id: null, origin, name, mime, size_bytes: size, storage_path: null, local_path: `workspace/${name}`, created_at: ago(min) });
  const files: FileRow[] = [
    file("f-voz", "kirk", "c-kirk", "Mensagem de voz.m4a", "audio/mp4", 182_000, 2.7, "user_upload"),
    file("f-corte", "kirk", "c-kirk", "EP 214 corte final.mp4", "video/mp4", 1_480_000_000, 1440),
    file("f-roteiro", "nara", "team", "Roteiro de edição EP 4.pdf", "application/pdf", 240_000, 30),
    file("f-legendas", "lena", "c-lena", "EP 3 legendas.srt", "text/plain", 38_000, 9),
    file("f-fluxo", "atlas", "c-atlas", "Fluxo de caixa semana 45.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 64_000, 2880),
  ];
  const memories: MemoryRow[] = [
    { id: "mem1", bot_id: "pixel", kind: "preference", text: "Prefere respostas curtas, em português, sem listas longas.", created_at: ago(9000) },
    { id: "mem2", bot_id: "pixel", kind: "fact", text: "A equipe de edição é liderada pelo Kirk; a Nara cuida da decupagem e do roteiro, o Tom do áudio e a Iris da cor.", created_at: ago(8000) },
    { id: "mem3", bot_id: "kirk", kind: "fact", text: "Projetos do cliente ficam no SSD externo, na pasta Canal Exemplo, uma pasta por vídeo com Audio, Music e SFX dentro.", created_at: ago(7000) },
    { id: "mem4", bot_id: "kirk", kind: "preference", text: "Cortes secos, sem respiros; J-cuts só depois de pausa.", created_at: ago(6000) },
    { id: "mem5", bot_id: "atlas", kind: "fact", text: "As contas do mês ficam no Notion, no banco Gerenciamento de gastos, uma linha por conta com valor, status, quem pagou e data.", created_at: ago(5000) },
  ];
  const reactions: ReactionRow[] = [
    { id: "rx1", message_id: "m2", by_kind: "user", by_bot_id: null, emoji: "👍" },
    { id: "rx2", message_id: "m2", by_kind: "bot", by_bot_id: "kirk", emoji: "🔥" },
    { id: "rx3", message_id: "m2t1", by_kind: "bot", by_bot_id: "nara", emoji: "👍" },
  ];
  const routine = (id: string, botId: string, name: string, cron: string, instructions: string, nextMin: number | null, lastMin: number | null, extra: Partial<RoutineRow> = {}): RoutineRow =>
    ({ id, bot_id: botId, name, cron, timezone: "America/Sao_Paulo", instructions, enabled: true, next_run_at: nextMin == null ? null : ahead(nextMin),
      last_run_at: lastMin == null ? null : ago(lastMin), created_at: ago(20_000), trigger: "schedule", trigger_config: {}, ...extra });
  const routines: RoutineRow[] = [
    routine("rt-manha", "pixel", "Resumo da manhã", "0 8 * * 1-5", "Leia a agenda e os e-mails da noite e me mande o que importa hoje, em cinco linhas.", 15 * 60, 9 * 60),
    routine("rt-caixa", "atlas", "Fluxo de caixa da semana", "0 17 * * 5", "Feche o fluxo de caixa da semana no Notion e me mande o saldo.", 3 * 1440, 4 * 1440),
    routine("rt-shorts", "lena", "Cortes do Shorts", "0 12 * * *", "Gere três cortes do episódio mais novo e deixe para eu aprovar.", 22 * 60, 2 * 60, { enabled: false }),
    routine("rt-notas", "atlas", "Notas fiscais por e-mail", "", "Quando chegar uma nota, lance no Notion e arquive o e-mail.", null, 300,
      { trigger: "email", trigger_config: { query: "from:nfe subject:(nota fiscal)" } }),
  ];
  const routine_runs: RoutineRunRow[] = [
    { id: "rr1", routine_id: "rt-manha", run_id: null, scheduled_for: ago(9 * 60), is_test: false, status: "done", summary: "Três reuniões e a entrega do Canal Exemplo às 16h.", created_at: ago(9 * 60) },
    { id: "rr2", routine_id: "rt-caixa", run_id: null, scheduled_for: ago(4 * 1440), is_test: false, status: "done", summary: "Saldo da semana: R$ 18.420.", created_at: ago(4 * 1440) },
    { id: "rr3", routine_id: "rt-shorts", run_id: null, scheduled_for: ago(2 * 60), is_test: false, status: "error", summary: "O episódio novo ainda não estava no Drive.", created_at: ago(2 * 60) },
  ];
  const connectors: ConnectorRow[] = [
    { id: "cn-google", kind: "oauth", provider: "google", display_name: "Google", url: null, status: "connected", config: {}, approval: "ask", catalog_id: "google", created_at: ago(30_000) },
    { id: "cn-github", kind: "mcp", provider: "github", display_name: "GitHub", url: "https://api.githubcopilot.com/mcp/", status: "connected",
      config: { transport: "http", url: "https://api.githubcopilot.com/mcp/" }, approval: "ask", catalog_id: "github", created_at: ago(25_000) },
    { id: "cn-notion", kind: "mcp", provider: "notion", display_name: "Notion", url: "https://mcp.notion.com/mcp", status: "needs_auth",
      config: { transport: "http", url: "https://mcp.notion.com/mcp" }, approval: "auto", catalog_id: null, created_at: ago(20_000) },
  ];
  const skills: SkillRow[] = [
    { id: "sk1", name: "Decupagem", slug: "decupagem", when_to_use: "separar as melhores tomadas de um bruto", instructions: "Assista ao bruto e liste as tomadas boas com o tempo de cada uma.",
      status: "active", bot_id: "nara", connector_id: null, created_at: ago(9000) },
    { id: "sk2", name: "Resumo dos e-mails", slug: "resumo-emails", when_to_use: "o que chegou de importante no Gmail", instructions: "Busque os não lidos das últimas 24 horas e resuma em até 5 itens.",
      status: "active", bot_id: null, connector_id: "cn-google", created_at: ago(30_000) },
  ];
  const task = (id: string, title: string, status: TeamItemRow["status"], assignee: string | null, position: number): TeamItemRow =>
    ({ id, conversation_id: "team", kind: "task", title, body: "", status, assignee_bot_id: assignee, author_bot_id: "kirk", position, created_at: ago(6) });
  const team_items: TeamItemRow[] = [
    task("t1", "Decupar o bruto do episódio 4", "doing", "nara", 1), task("t2", "Montagem do corte 1", "todo", "kirk", 2),
    task("t-demo", "Trilha do episódio 4", "todo", "tom", 3), task("t4", "Cor do episódio 4", "todo", "iris", 4),
    task("t3", "Legendas do episódio 3", "done", "lena", 5),
    { id: "n1", conversation_id: "team", kind: "note", title: "Ordem do fluxo", body: "Nara → Kirk → Tom e Iris → Lena. Nada é publicado sem o Alex.",
      status: "todo", assignee_bot_id: null, author_bot_id: "kirk", position: 1, created_at: ago(6) },
  ];
  const groups: GroupInfo[] = [{ conversationId: "g-colegas", ownerId: ME, permissions: {}, people: [
    { conversationId: "g-colegas", userId: ME, role: "owner", name: "Alex", lastReadAt: ago(9), photo: null },
    { conversationId: "g-colegas", userId: "demo-pessoa1", role: "admin", name: "Pessoa1", lastReadAt: ago(3), photo: null },
    { conversationId: "g-colegas", userId: "demo-pessoa2", role: "member", name: "Pessoa2 Exemplo", lastReadAt: ago(2), photo: null },
  ] }];
  return { bots, conversations, messages, questions, approvals, runs, files, memories, reactions, routines, routine_runs, connectors, skills, team_items, groups };
}

/** A week of what the Bots spent (Ajustes › Uso, the Bot's panel), the same every launch. */
function demoUsage(): UsageRow[] {
  const out: UsageRow[] = [];
  const weight: Record<string, number> = { pixel: 5, kirk: 8, nara: 4, tom: 2, iris: 2, lena: 3, atlas: 1, lupa: 3 };
  for (let day = 0; day < 7; day++) {
    for (const [id, w] of Object.entries(weight)) {
      for (let i = 0; i < ((w + day) % 4) + 1; i++) {
        const k = (day * 7 + i * 3 + w) % 10;
        out.push({ bot_id: id, created_at: ago(day * 1440 + i * 95 + w * 7), input_tokens: 9_000 + k * 3_100 * w, output_tokens: 700 + k * 260, cost_microusd: id === "lena" ? 0 : (k + 1) * 9_000 * w });
      }
    }
  }
  return out;
}

// ── the database stand-in ─────────────────────────────────────────────────────

const NOT_HERE = "Modo demonstração: isto não existe aqui.";

/** Supabase's Db, played locally: the reads give the tables above, the writes change this window's copy through the
 *  change stream (as the server's echo would), and what can't be faked says so (perform shows it). */
function makeDemoDb(): Db {
  const t = demoTables();
  let page = demoPage();
  let onChange: ((c: Change) => void) | null = null;
  const emit = (table: TableName, row: { id: string } & Record<string, unknown>, op: Change["op"] = "upsert") => { onChange?.({ table, op, row }); };
  const byId = <T extends { id: string }>(rows: T[], id: string) => rows.find((r) => r.id === id);
  const conv = (id: string) => byId(t.conversations, id);
  const now = () => new Date().toISOString();

  /** A Bot's answer a moment after you write (only to show the chat moving; it never does anything). */
  const answerLater = (conversationId: string) => {
    const c = conv(conversationId);
    const who = c?.leader_bot_id ?? c?.bot_ids[0];
    if (!who || c?.team?.folder) return;
    setTimeout(() => {
      const row = msg(crypto.randomUUID(), conversationId, who, "Isto é uma demonstração: aqui eu começaria a trabalhar no que você pediu.", 0);
      t.messages.push(row);
      emit("messages", row as never);
      emit("conversations", { id: conversationId, last_message_at: row.created_at, last_read_at: now() });
    }, 1400);
  };
  const send = async (conversationId: string, body: string, clientId: string, payload: JSONObject = {}) => {
    const thread = typeof payload.thread_parent_id === "string" ? payload.thread_parent_id : null;
    const row = msg(crypto.randomUUID(), conversationId, null, body, 0, { client_id: clientId, payload, thread_parent_id: thread });
    t.messages.push(row);
    emit("messages", row as never);
    emit("conversations", { id: conversationId, last_message_at: row.created_at, last_read_at: now(), draft: "" });
    if (payload.card_answer == null && payload.voice_call == null) answerLater(conversationId);
    return null;
  };
  const patch = (table: TableName, id: string, values: Record<string, unknown>) => emit(table, { id, ...values });

  const db: Record<string, unknown> = {
    config: { url: "https://demo.invalid", publishable_key: "demo", local: false },
    key: null, me: ME, hasTeams: true, hasGroups: true,
    // account
    session: async () => ({ user: { id: ME, email: DEMO_EMAIL } }), userId: async () => ME, email: async () => DEMO_EMAIL,
    accessStatus: async () => "approved", isAdmin: async () => false, myFeatures: async () => [], accessRequests: async () => [], announcements: async () => [],
    profile: async () => ({ name: "Alex", photo: null, done: true }), oauthProviders: async () => [],
    localExecution: async () => "always_ask", reviewRules: async () => ({ allow: [], ask: [] }), defaultEngine: async () => "auto",
    botsPaused: async () => false, primaryBotId: async () => "pixel", cloudStandby: async () => false, shareCity: async () => true, directMode: async () => false,
    e2eCheck: async () => null, keyOpensAccount: async () => false,
    // reading
    health: async () => demoHealth(),
    detectTeams: async () => {}, loadGroups: async () => {}, groups: async () => t.groups, forgetGroups: () => {},
    groupOf: (id: string) => t.groups.find((g) => g.conversationId === id) ?? null, groupKey: () => null, isGuest: () => false,
    snapshot: async (): Promise<Snapshot> => ({ ...t, messages: [...t.messages], me: ME }),
    recentMessages: async () => [], messages: async () => [], botMessages: async () => [],
    cardRows: async () => ({ approvals: [], questions: [], files: [] }),
    conversations: async (ids: string[]) => t.conversations.filter((c) => ids.includes(c.id)),
    bots: async (ids: string[]) => t.bots.filter((b) => ids.includes(b.id)),
    usage: async () => demoUsage(),
    pages: async () => [{ ...page, html: undefined }], page: async (id: string) => (id === page.id ? page : null),
    pageVersions: async (id: string): Promise<PageVersionRow[]> => (id !== page.id ? [] : [4, 3, 2, 1].map((v) => ({
      id: `pv${v}`, page_id: id, version: v, title: page.title, html: page.html ?? "", note: v === 1 ? "Primeira versão" : "",
      author_kind: "bot", author_bot_id: "pixel", created_at: ago((4 - v) * 1440 + 5) }))),
    allRows: async () => [], manageKeys: async () => [{ name: "NOTION_TOKEN", last4: "x9Qa" }], manageLogins: async () => [], checkFolders: async () => ({}),
    // the change stream and presence
    changes: (fn: (c: Change) => void) => { onChange = fn; }, stopChanges: () => { onChange = null; },
    inUseElsewhere: () => () => {}, callAudio: () => () => {}, onKeyHandoff: async () => () => {},
    sayInUse: async () => {}, sayOpenScreen: async () => {}, sayRestScreen: async () => {}, sayTyping: async () => {}, reportInstall: async () => {},
    // writing: this window's copy only
    send, sendAnswer: (c: string, body: string, clientId: string, card: string, replyTo: string | null = null) => send(c, body, clientId, { card_answer: card, ...(replyTo ? { reply_to: replyTo } : {}) }),
    sendInThread: (c: string, body: string, parentId: string) => send(c, body, crypto.randomUUID(), { thread_parent_id: parentId }),
    sendAboutPage: (c: string, body: string, clientId: string, pageId: string) => send(c, body, clientId, { page_id: pageId }),
    registerFile: async () => crypto.randomUUID(),
    saveDraft: async (id: string, draft: string) => patch("conversations", id, { draft }),
    markRead: async (id: string) => patch("conversations", id, { last_read_at: now() }),
    markUnread: async (id: string, before: string) => patch("conversations", id, { last_read_at: new Date(Date.parse(before) - 1000).toISOString() }),
    setPinned: async (id: string, pinned: boolean) => patch("conversations", id, { pinned }),
    renameGroup: async (id: string, title: string) => patch("conversations", id, { title }),
    setTeam: async (id: string, leader: string | null, team: unknown) => patch("conversations", id, { leader_bot_id: leader, team }),
    setBotPinned: async (id: string, pinned: boolean) => patch("bots", id, { pinned }),
    setHidden: async (id: string, hidden: boolean) => patch("bots", id, { hidden }),
    setPaused: async (id: string, paused: boolean) => patch("bots", id, { paused }),
    setLibraryPins: async (id: string, pins: string[]) => patch("bots", id, { library_pins: pins }),
    renameBot: async (id: string, name: string) => patch("bots", id, { name }),
    updateBot: async (id: string, v: Record<string, unknown>) => patch("bots", id, v),
    setEngine: async (id: string, model: string | null) => patch("bots", id, { model }),
    setAvatar: async (id: string, seed?: string, photo?: string | null) => patch("bots", id, { ...(seed ? { avatar_seed: seed } : {}), ...(photo !== undefined ? { avatar_url: photo } : {}) }),
    answer: async (id: string, answer: string) => patch("questions", id, { status: "answered", answer, answered_at: now() }),
    dismiss: async (id: string) => patch("questions", id, { status: "dismissed" }),
    decide: async (id: string, approve: boolean) => patch("approvals", id, { status: approve ? "approved" : "rejected", decided_at: now() }),
    cancelRun: async (id: string) => patch("runs", id, { status: "cancelled", finished_at: now() }),
    toggleReaction: async (messageId: string, emoji: string) => {
      const mine = t.reactions.find((r) => r.message_id === messageId && r.by_kind === "user" && r.emoji === emoji);
      if (mine) { t.reactions = t.reactions.filter((r) => r !== mine); emit("reactions", mine as never, "delete"); return; }
      const row: ReactionRow = { id: crypto.randomUUID(), message_id: messageId, by_kind: "user", by_bot_id: null, emoji };
      t.reactions.push(row);
      emit("reactions", row as never);
    },
    addMemory: async (botId: string, kind: string, text: string) => emit("memories", { id: crypto.randomUUID(), bot_id: botId, kind, text, created_at: now() }),
    deleteMemory: async (id: string) => emit("memories", { id }, "delete"),
    setRoutineEnabled: async (id: string, enabled: boolean) => patch("routines", id, { enabled }),
    deleteRoutine: async (id: string) => emit("routines", { id }, "delete"),
    deleteSkill: async (id: string) => emit("skills", { id }, "delete"),
    saveTeamItem: async (item: TeamItemRow) => emit("team_items", item as never),
    deleteTeamItem: async (id: string) => emit("team_items", { id }, "delete"),
    updateConnector: async (id: string, v: Record<string, unknown>) => patch("connectors", id, v),
    deleteConnector: async (id: string) => emit("connectors", { id }, "delete"),
    updateMessage: async (id: string, body: string | null, payload: JSONObject) => patch("messages", id, { ...(body != null ? { body } : {}), payload }),
    updateDraft: async (id: string, body: string, payload: JSONObject) => patch("messages", id, { body, payload }),
    savePage: async (id: string, title: string | null, html: string) => {
      if (id !== page.id) return false;
      page = { ...page, html, title: title ?? page.title, version: page.version + 1, changed: [], updated_by_kind: "user", updated_at: now() };
      emit("pages", page as never);
      return true;
    },
    deletePage: async (id: string) => emit("pages", { id }, "delete"),
    signOut: async () => {}, useSession: async () => {}, dataUserId: async () => ME,
  };
  // What makes something new on the server (a Bot, a group, an upload, an invite…) says it can't, instead of half-doing it.
  for (const name of ["createBot", "createGroup", "createFolder", "importBot", "duplicateBot", "joinGroup", "shareGroup", "createInvite", "upload", "download",
    "deleteAccount", "deleteBot", "deleteGroup", "addConnector", "createRoutine", "sendFeedback", "suggestIdea", "pageAssist", "previewVoice",
    "managePayments", "manageOnePassword", "manageContact", "checkApp", "updateEngine", "sendLogin", "sendKey", "callFunction"]) {
    db[name] = async () => { throw new Error(NOT_HERE); };
  }
  // Anything else: done, nothing back. Never a thenable: `await` on the Db must not take it for a promise.
  return new Proxy(db, {
    get(target, prop) {
      if (typeof prop !== "string" || prop === "then") return undefined;
      return prop in target ? target[prop] : async () => undefined;
    },
  }) as unknown as Db;
}

// ── turning it on ─────────────────────────────────────────────────────────────

/**
 * store.connect()'s hook: in the demo, the made-up database (and this window's prefs set as for someone who has used
 * the app: the tour seen, Modo avançado on), then the route asked for once the list is on screen. null otherwise.
 */
export async function openDemoDb(): Promise<Db | null> {
  const info = await demoInfo();
  if (!info) return null;
  const store = await import("./store.ts");
  const { setPref } = await import("./prefs.ts");
  const version = await window.bots.invoke<string>("app:version").catch(() => "0");
  setPref("whatsNewSeen", version);
  setPref("setupSeen", true);
  setPref("advancedMode", "on");
  setPref("e2eOffered", [DEMO_EMAIL]);
  setPref("dailyOffered", true);
  store.setTourDone(true);
  // The two engine updates set aside, as "Agora não" does: their banner would sit over every screenshot's header
  // (Ajustes › Cérebros still lists them).
  const hidden = ["cli:claude@2.1.306", "cli:grok@1.0.62"];
  setPref("hiddenEngineUpdates", hidden);
  store.useApp.setState({ hiddenEngineUpdates: hidden });
  const off = store.useApp.subscribe((s) => {
    if (s.connection.kind !== "live" || !Object.keys(s.bots).length) return;
    off();
    // After autoSelect (which runs right after "live"), so the route has the last word.
    setTimeout(() => void openRoute(info.route ?? "chat:pixel"), 300);
  });
  return makeDemoDb();
}

/** The screens before the app, shown in the demo for a look (BOTS_DEMO_ROUTE=signin[:code|error], start:<stage>). The
 *  account is never asked of the central point: the sign-in's buttons go nowhere (main's demo.ts refuses "central"). */
export const demoPreview: { signIn: "code" | "error" | null } = { signIn: null };

/** Opens one screen of the demo (BOTS_DEMO_ROUTE). Unknown routes leave the app where it opened. */
export async function openRoute(route: string) {
  const store = await import("./store.ts");
  const derive = await import("./derive.ts");
  const set = store.useApp.setState;
  const s = () => store.useApp.getState();
  const [what, arg] = [route.split(":")[0], route.split(":").slice(1).join(":")];
  const chatOf = (botId: string) => {
    const c = store.directConversation(botId);
    if (!c) return;
    const folder = derive.folders(s()).find((f) => f.bot_ids.includes(botId));
    store.openServer(folder?.id ?? null);
    store.select(c.id);
  };
  store.closeOverlays();
  switch (what) {
    case "chat": chatOf(arg || "pixel"); break;
    case "botpage": chatOf(arg || "pixel"); set({ showPanel: true, profileTab: "info" }); break;
    case "channel": {
      const c = s().conversations[arg || "team"];
      if (!c) break;
      store.openServer(derive.folderOfTeam(s(), c)?.id ?? null);
      store.select(c.id);
      break;
    }
    case "server": store.openServer(arg || "folder-yt"); break;
    case "signin":
      demoPreview.signIn = arg === "code" || arg === "error" ? arg : null;
      set({ connection: { kind: "signedOut" } });
      break;
    case "start": {
      // The stage screen as openComputer would show it; "bringing" with a made-up progress in the demo's own folder.
      const at = new Date(Date.now() - 86_400_000).toISOString();
      if (arg === "bringing") {
        const dir = await window.bots.invoke<string>("files:dataDir");
        await window.bots.invoke("files:mkdir", `${dir}/bolso`);
        await window.bots.invoke("files:writeText", `${dir}/bolso/progresso.json`, JSON.stringify({ table: "messages", server: 4300, here: 1200 }));
      }
      const stages: Record<string, import("./localStart.ts").LocalStage> = {
        starting: { kind: "starting" }, bringing: { kind: "bringing" }, serverDown: { kind: "serverDown" }, serverClosed: { kind: "serverClosed" }, restoring: { kind: "restoring" },
        offerBackup: { kind: "offerBackup", backup: { file: "bots-demo-backup.bak", at, bytes: 48_000_000 } },
        otherAccount: { kind: "otherAccount", email: "ana@exemplo.com" },
        failed: { kind: "failed", why: "Esse backup não abre com a chave deste PC. Abra o Bots num aparelho que já esteja com as suas conversas e tente de novo." },
      };
      set({ localStage: stages[arg] ?? { kind: "starting" } });
      break;
    }
    case "dms": store.openServer(null); break;
    case "settings": set({ showSettings: true, settingsPage: arg || "conta" }); break;
    case "search": set({ showSearch: true }); break;
    case "page": chatOf("pixel"); set({ openPageId: DEMO_PAGE_ID }); break;
    case "side": {
      const { setSideMode } = await import("../screens/sideNotch/prefs.ts");
      setSideMode("side");
      // side:open shows the column with the first Bot's bubble; side:<bot> that Bot's conversation.
      if (arg) {
        const { DEMO_SIDE_EVENT } = await import("../screens/sideNotch/SideNotch.tsx");
        setTimeout(() => window.dispatchEvent(new CustomEvent(DEMO_SIDE_EVENT, { detail: arg === "open" ? null : arg })), 1500);
      }
      break;
    }
    case "waiting": {
      // Its popover is the button's own: pressed once it's drawn.
      for (let i = 0; i < 40; i++) {
        const b = document.querySelector<HTMLButtonElement>(".waiting-btn");
        if (b) { b.click(); break; }
        await new Promise((r) => setTimeout(r, 100));
      }
      break;
    }
  }
}
