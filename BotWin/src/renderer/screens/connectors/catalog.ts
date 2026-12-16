// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The catalog: each app is an MCP server plus what a Bot knows how to do with it (skills,
// ready as /shortcuts once the app is connected). Only servers that exist and are public.
// Ported verbatim from BotMac/Sources/ConnectorCatalog.swift (+ domains from AppLogo.swift).
// Config objects match the Swift [String: JSONValue] keys exactly (rows in the DB were written by Swift).

import type { ConnectorConfig, BundledSkill } from "../../lib/models.ts";

export type CatalogCategory = "Código" | "Produtividade" | "Pesquisa" | "Comunicação" | "Design" | "Dados" | "Finanças" | "Vendas" | string;
export type CatalogConnector = {
  id: string; name: string; category: CatalogCategory; blurb: string; symbol: string; // SF Symbol name kept as-is
  config: ConnectorConfig; approval: "ask" | "auto" | "free";
  tokenLabel?: string; tokenHelp?: string; urlLabel?: string; urlExample?: string; urlHelp?: string; kind: "mcp" | "oauth" | "builtin";
  skills: BundledSkill[];
  /** A folder on this computer the server works on (an Obsidian vault): asked for, and added as its last argument. */
  folderLabel?: string;
};
type Approval = CatalogConnector["approval"];

const skill = (slug: string, name: string, when: string, steps: string[]): BundledSkill => ({
  slug, name, whenToUse: when,
  instructions: steps.map((s, i) => `${i + 1}. ${s}`).join("\n"),
});

/** A remote server: no secret, or a token sent as a header (or in the URL, for the few that want it). */
const http = (
  id: string, name: string, category: string, blurb: string, symbol: string, url: string | null,
  o: {
    token?: [label: string, help: string]; header?: string; prefix?: string; query?: string; urlLabel?: string; urlExample?: string; urlHelp?: string;
    approval?: Approval; login?: boolean; loginScopes?: string[]; skills?: BundledSkill[];
  } = {},
): CatalogConnector => {
  const { token, header = "Authorization", prefix = "Bearer ", query, urlLabel, urlExample, urlHelp, approval = "ask", login = false, loginScopes, skills = [] } = o;
  const config: ConnectorConfig = { transport: "http" };
  if (url != null) config.url = url;
  if (login) {
    // You log in to the app in the browser (MCP OAuth); nothing to paste.
    config.secret = loginScopes ? { as: "oauth", scopes: loginScopes } : { as: "oauth" };
    return { id, name, category, blurb, symbol, config, approval, urlLabel, urlExample, urlHelp, kind: "mcp", skills };
  }
  if (token) {
    config.secret = query != null ? { as: "query", name: query } : { as: "header", name: header, prefix };
  }
  return { id, name, category, blurb, symbol, config, approval, tokenLabel: token?.[0], tokenHelp: token?.[1], urlLabel, urlExample, urlHelp, kind: "mcp", skills };
};

/** A server this computer starts with npx, with its token (if any) in one environment variable. */
const stdio = (
  id: string, name: string, category: string, blurb: string, symbol: string, args: string[],
  o: { env?: string; token?: [label: string, help: string]; approval?: Approval; skills?: BundledSkill[] } = {},
): CatalogConnector => {
  const { env, token, approval = "ask", skills = [] } = o;
  const config: ConnectorConfig = { transport: "stdio", command: "npx", args };
  if (env != null) config.secret = { as: "env", name: env };
  return { id, name, category, blurb, symbol, config, approval, tokenLabel: token?.[0], tokenHelp: token?.[1], kind: "mcp", skills };
};

export const CATALOG: CatalogConnector[] = [
  // Your own server or VPS (Alex 01/11): only the address is kept; the Bot uses this computer's ssh and its key (botd servers.ts).
  {
    id: "ssh", name: "Servidor (SSH)", category: "Código",
    blurb: "Seu servidor ou VPS: o Bot roda comandos lá pelo SSH deste computador e pode usar o Codex ou o Claude instalados nele. A chave continua só aqui.",
    symbol: "server.rack", config: {}, approval: "ask", kind: "builtin",
    urlLabel: "Endereço SSH", urlExample: "usuario@meuservidor.com",
    urlHelp: "O mesmo que você usa no terminal: ssh usuario@servidor (com :porta, se não for a 22). Funciona quando a chave SSH deste computador já entra nele sem senha.",
    skills: [],
  },
  {
    id: "google", name: "Google", category: "Produtividade",
    blurb: "Gmail, Agenda e Drive, direto do Google para este Mac.",
    symbol: "envelope", config: {}, approval: "ask",
    tokenHelp: "https://console.cloud.google.com/apis/credentials", kind: "oauth",
    skills: [
      skill("resumo-emails", "Resumo dos e-mails", "o que chegou de importante no Gmail", [
        "Busque no Gmail os e-mails não lidos das últimas 24 horas (ou do período que a pessoa disser).",
        "Separe o que pede resposta ou ação, o que é aviso e o que é propaganda; ignore propaganda.",
        "Responda com no máximo 5 itens: quem, assunto e o que precisa ser feito, em uma linha cada.",
        "Ofereça um rascunho de resposta para o mais urgente (propose_draft); nunca envie nada.",
      ]),
      skill("agenda-semana", "Agenda da semana", "o que tem na agenda nos próximos dias", [
        "Liste os eventos do Google Agenda de hoje até domingo.",
        "Agrupe por dia, com horário e nome; marque conflitos e dias sem intervalo.",
        "Termine com uma linha: o dia mais cheio e um horário livre bom para foco.",
      ]),
    ],
  },
  {
    id: "composio", name: "Composio", category: "Produtividade",
    // Just the key (like OpenDots): botd opens the session, and each app connects from a card in the chat the
    // first time a Bot needs it (composio.ts). No MCP address to set up on Composio's site.
    blurb: "Centenas de apps (GitHub, Slack, Linear, Drive…). Cada um conecta com um toque no chat quando o Bot precisar.",
    symbol: "square.grid.3x3",
    config: { transport: "http", composio: true, secret: { as: "header", name: "x-api-key" } },
    approval: "ask", tokenLabel: "Chave da API do Composio",
    tokenHelp: "https://platform.composio.dev", kind: "mcp",
    skills: [
      // Instagram has no official server: it comes through Composio (Alex 01/11, the Grok Bot video's carousel).
      skill("publicar-instagram", "Publicar no Instagram", "fazer e publicar um carrossel ou post no Instagram", [
        "Combine o tema, o número de slides e o estilo; se a pessoa não disse, proponha e siga.",
        "Faça as imagens (make_slides ou imagens no seu computador) e escreva a legenda com a chamada para ação.",
        "Mostre tudo com show_preview (as peças em ordem e a legenda) e termine a vez: só publique depois do ok.",
        "Com o ok, publique pelo Instagram do Composio (conecte com o cartão, se faltar) e mande o link do post.",
      ]),
    ],
  },
  // Meta's own connector (open beta since 29/04/2026): campaigns, ad sets and ads, with your Meta Business login.
  http("meta-ads", "Meta Ads", "Vendas", "Campanhas, conjuntos e anúncios do Facebook e do Instagram: criar, analisar e ajustar. Conector oficial da Meta.", "megaphone",
    "https://mcp.facebook.com/ads", { login: true, skills: [
      skill("criar-campanha", "Criar campanha no Meta Ads", "montar uma campanha de anúncios no Facebook e no Instagram", [
        "Pergunte o objetivo, o público, o orçamento por dia e a página de destino, se faltar algo.",
        "Monte campanha, conjunto e anúncios com nomes claros, tudo pausado, e escreva as copies.",
        "Mostre os criativos e as copies com show_preview, com o orçamento na legenda, e termine a vez.",
        "Só ative depois do ok: anúncio no ar é dinheiro de verdade. Diga o que ficou no ar e onde ver.",
      ]),
      skill("analisar-anuncios", "Analisar anúncios", "ver como estão as campanhas e onde está vazando dinheiro", [
        "Puxe os números dos últimos 7 dias (ou do período pedido): gasto, resultados, custo por resultado, CTR.",
        "Aponte os 3 anúncios que mais gastam sem resultado e os 3 melhores, em uma linha cada.",
        "Sugira o que pausar ou ajustar; não mude nada sem o ok.",
      ]),
    ] }),
  // Automattic's bridge to a WordPress site with the WordPress MCP plugin: user and application password.
  {
    id: "wordpress", name: "WordPress", category: "Produtividade",
    blurb: "Posts, páginas e mídia do seu site WordPress: escrever, revisar e publicar.",
    symbol: "globe",
    config: { transport: "stdio", command: "npx", args: ["-y", "@automattic/mcp-wordpress-remote@latest"], url_env: "WP_API_URL",
      secret: { as: "env-pair", names: ["WP_API_USERNAME", "WP_API_PASSWORD"] } },
    approval: "ask", tokenLabel: "Usuário e senha de aplicativo (usuario:senha)",
    tokenHelp: "https://wordpress.org/documentation/article/application-passwords/",
    urlLabel: "Endereço do site", urlExample: "https://meusite.com",
    urlHelp: "No site, instale o plugin WordPress MCP e crie uma senha de aplicativo em Usuários › Perfil.",
    kind: "mcp",
    skills: [
      skill("publicar-post", "Publicar no WordPress", "escrever e publicar um post ou página no site", [
        "Leia um ou dois posts recentes para pegar o tom, as categorias e o formato do site.",
        "Escreva o texto com título, subtítulos curtos e imagem de capa; salve como rascunho.",
        "Mostre o rascunho (o link de pré-visualização) e termine a vez: publique só depois do ok.",
      ]),
    ],
  },
  {
    id: "context7", name: "Documentação de código", category: "Código",
    blurb: "Documentação atual de bibliotecas, para o Bot não inventar APIs.",
    symbol: "book.closed", config: { transport: "http", url: "https://mcp.context7.com/mcp" },
    approval: "free", kind: "mcp",
    skills: [
      skill("docs-atualizadas", "Código com a documentação atual", "escrever ou corrigir código que usa uma biblioteca", [
        "Descubra a biblioteca e a versão usadas (package.json, requirements, Podfile…).",
        "Busque a documentação dessa versão pela Documentação de código antes de escrever.",
        "Escreva o código seguindo o exemplo da documentação e diga de qual parte tirou.",
      ]),
    ],
  },
  {
    id: "github", name: "GitHub", category: "Código",
    blurb: "Repositórios, issues e pull requests.",
    symbol: "chevron.left.forwardslash.chevron.right",
    config: {
      transport: "http", url: "https://api.githubcopilot.com/mcp/",
      secret: { as: "header", name: "Authorization", prefix: "Bearer " },
    },
    approval: "ask", tokenLabel: "Token pessoal do GitHub",
    tokenHelp: "https://github.com/settings/personal-access-tokens/new", kind: "mcp",
    skills: [
      skill("revisar-pr", "Revisar um pull request", "olhar um PR antes de aprovar", [
        "Abra o pull request (peça o link ou o número se faltar) e leia a descrição e os arquivos alterados.",
        "Procure erros de lógica, casos sem tratamento, segredos no código e testes faltando.",
        "Responda com: o que o PR faz em uma frase, até 5 problemas (arquivo e linha) e se está pronto.",
        "Só comente no GitHub se a pessoa pedir; cada comentário pede aprovação.",
      ]),
      skill("issues-abertas", "Resumo das issues", "o que está aberto num repositório", [
        "Liste as issues abertas do repositório, das mais recentes para as mais antigas.",
        "Agrupe em bugs, pedidos e dúvidas; destaque as sem resposta há mais de uma semana.",
        "Termine sugerindo as 3 que valem atacar primeiro, com o motivo.",
      ]),
    ],
  },
  http("notion", "Notion", "Produtividade", "Páginas, bancos e comentários do seu Notion.", "doc.text",
    "https://mcp.notion.com/mcp", {
      login: true,
      skills: [
        skill("salvar-no-notion", "Salvar no Notion", "guardar um resultado numa página do Notion", [
          "Pergunte em qual página ou banco salvar, se a pessoa não disse.",
          "Crie uma página com título claro, data e o conteúdo em tópicos curtos; links no próprio texto.",
          "Responda com o link da página criada.",
        ]),
        skill("resumo-notion", "Resumo de uma página", "entender rápido uma página ou banco do Notion", [
          "Abra a página (ou o banco) que a pessoa indicar.",
          "Resuma em até 5 tópicos: decisões, pendências com dono e prazo, e o que mudou por último.",
        ]),
      ],
    }),
  {
    id: "brave-search", name: "Brave Search", category: "Pesquisa",
    blurb: "Busca na web, notícias e imagens pela API do Brave.",
    symbol: "magnifyingglass",
    config: {
      transport: "stdio", command: "npx",
      args: ["-y", "@brave/brave-search-mcp-server"],
      secret: { as: "env", name: "BRAVE_API_KEY" },
    },
    approval: "free", tokenLabel: "Chave da API do Brave Search",
    tokenHelp: "https://api-dashboard.search.brave.com/app/keys", kind: "mcp",
    skills: [
      skill("noticias-hoje", "Notícias de hoje", "o que saiu hoje sobre um assunto", [
        "Busque notícias das últimas 24 horas sobre o assunto (Brave Search, notícias).",
        "Escolha as 3 a 5 mais relevantes, de fontes diferentes; ignore repetidas.",
        "Uma frase por notícia, com o link no nome do site, sem lista de fontes no fim.",
      ]),
    ],
  },

  // ── More apps (official servers, a token you paste or none) ──
  // The apps Grok Bot added (October 2026) that have an official MCP server.
  http("trello", "Trello", "Produtividade", "Quadros, listas e cartões do Trello.", "rectangle.split.3x1",
    "https://mcp.trello.com/v1", {
      login: true,
      skills: [skill("trello-hoje", "Trello de hoje", "o que está pendente nos quadros do Trello", [
        "Liste os cartões atribuídos a mim ou com prazo até amanhã, em todos os quadros.",
        "Agrupe por quadro e lista, com o prazo de cada um.",
        "Termine com o cartão mais urgente e o próximo passo dele, em uma frase.",
      ])],
    }),
  http("posthog", "PostHog", "Dados", "Eventos, funis, retenção e feature flags do PostHog.", "chart.xyaxis.line",
    "https://mcp.posthog.com/mcp", {
      token: ["Chave pessoal (Personal API key)", "https://app.posthog.com/settings/user-api-keys"],
      skills: [skill("posthog-semana", "Produto na semana", "como o produto foi nos últimos 7 dias no PostHog", [
        "Busque os usuários ativos e os eventos principais dos últimos 7 dias, comparando com a semana anterior.",
        "Aponte o que subiu ou caiu mais de 10% e o funil com a maior perda.",
        "Responda em até 5 linhas, com números, e uma hipótese para a maior queda.",
      ])],
    }),
  http("beehiiv", "beehiiv", "Comunicação", "Newsletters, posts, assinantes e métricas do beehiiv.", "newspaper",
    "https://mcp.beehiiv.com/mcp", {
      login: true,
      skills: [skill("newsletter-desempenho", "Desempenho da newsletter", "como foram as últimas edições no beehiiv", [
        "Busque as últimas 5 edições publicadas com abertura, cliques e novos assinantes.",
        "Compare com a média e diga qual assunto e qual link foram melhor.",
        "Termine com uma sugestão de tema para a próxima edição.",
      ])],
    }),
  http("robinhood", "Robinhood", "Finanças", "Posições, saldo e ordens na conta de agentes do Robinhood (EUA).", "chart.line.uptrend.xyaxis",
    "https://agent.robinhood.com/mcp/trading", {
      login: true,
      skills: [skill("carteira-robinhood", "Minha carteira", "como está a carteira no Robinhood", [
        "Liste as posições com valor atual e variação do dia e desde a compra.",
        "Diga o saldo em dinheiro e o total da conta.",
        "Nunca mande ordens: se a pessoa pedir uma, mostre o que faria e peça a confirmação dela.",
      ])],
    }),
  http("linear", "Linear", "Produtividade", "Issues, projetos e ciclos do Linear.", "checklist",
    "https://mcp.linear.app/mcp", {
      login: true,
      skills: [skill("minhas-issues", "Minhas issues", "o que está comigo no Linear", [
        "Liste as issues atribuídas a mim que não estão concluídas.",
        "Agrupe por status (em andamento, a fazer, bloqueadas) com prioridade e prazo.",
        "Termine dizendo qual atacar primeiro e por quê, em uma frase.",
      ])],
    }),
  http("sentry", "Sentry", "Código", "Erros e falhas dos seus apps, com o rastro de cada um.", "ladybug",
    "https://mcp.sentry.dev/mcp", {
      login: true,
      skills: [skill("erros-recentes", "Erros recentes", "o que quebrou nos últimos dias", [
        "Busque os problemas não resolvidos dos últimos 7 dias, dos que mais acontecem para os que menos acontecem.",
        "Para os 3 primeiros: o que quebra, em qual arquivo e linha, quantas pessoas pegaram e desde quando.",
        "Sugira a causa provável de cada um; não marque nada como resolvido sem a pessoa pedir.",
      ])],
    }),
  http("stripe", "Stripe", "Finanças", "Pagamentos, clientes e assinaturas da sua conta Stripe.", "creditcard",
    "https://mcp.stripe.com", {
      login: true,
      skills: [skill("vendas-do-mes", "Vendas do mês", "quanto entrou no Stripe este mês", [
        "Some os pagamentos bem-sucedidos do mês até hoje e compare com o mesmo período do mês passado.",
        "Mostre num gráfico (show_chart) por semana, e cite reembolsos e falhas de cobrança.",
        "Nunca crie cobranças, reembolsos ou clientes sem a pessoa pedir.",
      ])],
    }),
  // Its login only takes apps it already lists (Claude Code, Cursor…): the Bots use a key.
  http("revenuecat", "RevenueCat", "Finanças", "Assinaturas e compras dos seus apps: receita, assinantes, testes e cancelamentos.", "chart.line.uptrend.xyaxis",
    "https://mcp.revenuecat.ai/mcp", {
      approval: "auto", token: ["Chave secreta da API v2 do RevenueCat (de preferência só leitura)", "https://app.revenuecat.com/"],
      skills: [skill("receita-apps", "Receita dos apps", "como estão as assinaturas e a receita no RevenueCat", [
        "Pegue as métricas gerais do projeto: receita dos últimos 28 dias, MRR, assinantes ativos, testes grátis ativos e novos clientes.",
        "Compare com o período anterior quando o RevenueCat der o número, e diga o que subiu ou caiu.",
        "Mostre a receita num gráfico (show_chart) se houver série por dia ou semana.",
        "Termine com uma frase: o que mais chama atenção e onde olhar primeiro. Só leia; nunca mude produtos, ofertas ou clientes.",
      ])],
    }),
  http("supabase", "Supabase", "Dados", "Tabelas, SQL e logs de um projeto do Supabase.", "cylinder.split.1x2",
    "https://mcp.supabase.com/mcp", { login: true }),
  http("cloudflare", "Cloudflare", "Código", "Workers, DNS e configurações da sua conta Cloudflare.", "cloud",
    "https://mcp.cloudflare.com/mcp", { login: true }),
  http("cloudflare-docs", "Documentação da Cloudflare", "Pesquisa", "A documentação oficial da Cloudflare, atualizada.", "book",
    "https://docs.mcp.cloudflare.com/mcp", { approval: "free" }),
  http("huggingface", "Hugging Face", "Código", "Modelos, datasets e Spaces do Hugging Face.", "face.smiling",
    "https://huggingface.co/mcp", {
      approval: "free", login: true,
      skills: [skill("achar-modelo", "Achar um modelo", "qual modelo de IA usar para uma tarefa", [
        "Busque no Hugging Face modelos para a tarefa, com licença aberta, ordenados por downloads.",
        "Compare os 3 melhores: tamanho, licença, se roda num Mac (MLX/GGUF) e um exemplo de uso.",
      ])],
    }),
  // n8n: the workflows of your own n8n (n8n.cloud or yours), through its instance-level MCP; asked by a tester (28/10).
  http("n8n", "n8n", "Produtividade", "Seus fluxos do n8n: procurar, ver e rodar os workflows que você liberar para MCP.", "bolt.horizontal",
    null, {
      token: ["Token de acesso do MCP do n8n", "https://docs.n8n.io/advanced-ai/accessing-n8n-mcp-server/"],
      urlLabel: "Endereço do servidor MCP", urlExample: "https://sua-conta.app.n8n.cloud/mcp-server/http",
      urlHelp: "No n8n: Settings → Instance-level MCP → ligue o acesso e, em Connection details, copie o Server URL e o Access Token. Em cada workflow, ative \"Available in MCP\".",
      skills: [skill("rodar-workflow", "Rodar um workflow do n8n", "disparar uma automação do n8n", [
        "Procure o workflow pelo nome e leia o que ele espera receber.",
        "Confirme com a pessoa os dados que vai mandar, se ela não os deu.",
        "Rode e diga em uma linha o resultado (ou o erro, com o nó onde parou).",
      ])],
    }),
  http("zapier", "Zapier", "Produtividade", "Milhares de apps pelas ações que você liberar no Zapier MCP.", "bolt.horizontal",
    "https://mcp.zapier.com/api/mcp/mcp", { login: true }),
  http("exa", "Exa", "Pesquisa", "Busca na web feita para IA, com o texto das páginas.", "sparkle.magnifyingglass",
    "https://mcp.exa.ai/mcp", { approval: "free", login: true }),
  http("deepwiki", "DeepWiki", "Código", "Explica qualquer repositório público do GitHub.", "books.vertical",
    "https://mcp.deepwiki.com/mcp", { approval: "free" }),
  http("microsoft-learn", "Microsoft Learn", "Pesquisa", "Documentação oficial da Microsoft (Azure, .NET, Office…).", "book.pages",
    "https://learn.microsoft.com/api/mcp", { approval: "free" }),
  http("aws-knowledge", "AWS", "Pesquisa", "Documentação e boas práticas oficiais da AWS.", "server.rack",
    "https://knowledge-mcp.global.api.aws", { approval: "free" }),
  http("airtable", "Airtable", "Dados", "Bases, tabelas e registros do Airtable.", "tablecells",
    "https://mcp.airtable.com/mcp", { login: true }),
  http("figma", "Figma", "Design", "A tela selecionada no Figma vira código (Figma aberto, Dev Mode ligado).", "paintbrush.pointed",
    "http://127.0.0.1:3845/mcp", {
      approval: "free",
      skills: [skill("figma-para-codigo", "Do Figma para o código", "transformar a tela selecionada no Figma em código", [
        "Leia o que está selecionado no Figma: estrutura, cores, textos e espaçamentos.",
        "Escreva o componente no framework do projeto, usando os tokens que já existem nele.",
        "Liste o que ficou diferente do design e por quê.",
      ])],
    }),
  stdio("playwright", "Navegador (Playwright)", "Código", "Um navegador de verdade: clicar, preencher, tirar print.", "safari",
    ["@playwright/mcp@latest"], {
      skills: [skill("testar-site", "Testar um site", "ver se um site funciona como deveria", [
        "Abra o endereço no navegador e tire um print da página inicial.",
        "Siga o caminho principal (ex.: buscar, adicionar ao carrinho, formulário) e anote o que falhar.",
        "Responda com o que funcionou, o que quebrou (com print) e erros do console.",
      ])],
    }),
  // The vault is a folder of notes: the server reads and writes it directly, no Obsidian plugin (ConnectorCatalog.swift).
  {
    ...stdio("obsidian", "Obsidian", "Produtividade", "Suas notas do Obsidian: buscar, ler, criar e editar notas do seu cofre.", "note.text",
      ["-y", "@mauricio.wolff/mcp-obsidian@0.8.2"], {
        skills: [skill("nota-obsidian", "Guardar no Obsidian", "salvar um resumo, uma ideia ou uma lista como nota no Obsidian", [
          "Procure no cofre se já existe uma nota sobre o assunto; se existir, acrescente nela em vez de criar outra.",
          "Escreva em Markdown, com um título claro e [[links]] para as notas relacionadas que achou.",
          "Diga em uma linha o nome da nota e em que pasta ela ficou.",
        ])],
      }),
    folderLabel: "Cofre (a pasta das suas notas)",
  },
  stdio("shopify-dev", "Documentação da Shopify", "Código", "Documentação e APIs da Shopify para quem cria lojas e apps.", "bag",
    ["-y", "@shopify/dev-mcp@latest"], { approval: "free" }),
  http("firecrawl", "Firecrawl", "Pesquisa", "Lê sites inteiros e devolve o texto limpo.", "flame",
    "https://mcp.firecrawl.dev/v2/mcp", {
      token: ["Chave da API do Firecrawl", "https://www.firecrawl.dev/app/api-keys"], approval: "free",
      skills: [skill("ler-site", "Ler um site", "resumir o conteúdo de um site ou documentação", [
        "Leia a página (ou as páginas do site, se a pessoa pedir) com o Firecrawl.",
        "Resuma em tópicos o que importa para a pergunta, com o link de onde tirou cada ponto.",
      ])],
    }),
  http("perplexity", "Perplexity", "Pesquisa", "Respostas da web com fontes, pela API do Perplexity.", "globe",
    "https://api.perplexity.ai/mcp", { approval: "free", login: true }),
  http("tavily", "Tavily", "Pesquisa", "Busca e extração de páginas feitas para agentes.", "magnifyingglass.circle",
    "https://mcp.tavily.com/mcp/", { approval: "free", login: true }),
  http("google-maps", "Google Maps", "Pesquisa", "Lugares, endereços, rotas e horários pelo Google Maps.", "map",
    "https://mapstools.googleapis.com/mcp", {
      token: ["Chave da API do Google Maps", "https://console.cloud.google.com/google/maps-apis/credentials"],
      header: "X-Goog-Api-Key", prefix: "", approval: "free",
    }),
  // Asaas has no MCP server: botd brings one (asaas-mcp.ts) that uses its API with your key; asked by a tester (28/10).
  {
    id: "asaas", name: "Asaas", category: "Finanças",
    blurb: "Cobranças por Pix, boleto e cartão, clientes, saldo e extrato da sua conta Asaas.",
    symbol: "brazilianrealsign.circle",
    config: { transport: "stdio", builtin: "asaas", secret: { as: "env", name: "ASAAS_API_KEY" } },
    approval: "auto", tokenLabel: "Chave de API do Asaas", tokenHelp: "https://docs.asaas.com/docs/autenticacao-1", kind: "mcp",
    skills: [
      skill("cobrancas-vencidas", "Cobranças vencidas", "quem está devendo no Asaas", [
        "Liste as cobranças vencidas no Asaas, com cliente, valor e há quantos dias venceu.",
        "Some o total e ordene do maior atraso para o menor.",
        "Nunca crie nem cancele cobranças sem a pessoa pedir.",
      ]),
      skill("cobrar-cliente", "Cobrar um cliente", "gerar uma cobrança Pix ou boleto no Asaas", [
        "Ache o cliente pelo nome ou CPF/CNPJ; se não existir, confirme os dados com a pessoa e cadastre.",
        "Crie a cobrança com o valor, o vencimento e a forma que a pessoa disse.",
        "Responda com o link da cobrança e, se for Pix, o copia-e-cola.",
      ]),
    ],
  },
  http("mercado-pago", "Mercado Pago", "Finanças", "Pagamentos, links de cobrança e relatórios do Mercado Pago.", "brazilianrealsign.circle",
    "https://mcp.mercadopago.com/mcp", {
      login: true,
      skills: [skill("pagamentos-hoje", "Pagamentos de hoje", "o que entrou no Mercado Pago hoje", [
        "Liste os pagamentos aprovados de hoje com valor, forma (Pix, cartão, boleto) e descrição.",
        "Some o total e destaque pagamentos pendentes ou recusados.",
        "Nunca crie cobranças nem estorne nada sem a pessoa pedir.",
      ])],
    }),
  http("mercado-livre", "Mercado Livre", "Vendas", "Seus anúncios, vendas e perguntas no Mercado Livre.", "shippingbox",
    "https://mcp.mercadolibre.com/mcp", {
      login: true,
      skills: [skill("perguntas-ml", "Perguntas sem resposta", "o que perguntaram nos meus anúncios", [
        "Liste as perguntas sem resposta dos seus anúncios, das mais antigas para as mais novas.",
        "Sugira uma resposta curta para cada uma; só responda no Mercado Livre se a pessoa aprovar.",
      ])],
    }),
  http("intercom", "Intercom", "Comunicação", "Conversas e contatos do atendimento no Intercom.", "bubble.left.and.text.bubble.right",
    "https://mcp.intercom.com/mcp", { login: true }),
  http("monday", "monday.com", "Produtividade", "Quadros, itens e atualizações do monday.com.", "rectangle.split.3x1",
    "https://mcp.monday.com/mcp", { login: true }),
  http("apify", "Apify", "Pesquisa", "Robôs prontos para extrair dados de sites (usa seus créditos).", "ant",
    "https://mcp.apify.com", { login: true }),
  // ── Apps you log in to (the browser opens; nothing to paste) ──
  http("canva", "Canva", "Design", "Seus designs, pastas e modelos do Canva.", "paintpalette",
    "https://mcp.canva.com/mcp", { login: true }),
  http("atlassian", "Jira e Confluence", "Produtividade", "Issues do Jira e páginas do Confluence (Atlassian).", "square.stack.3d.up",
    "https://mcp.atlassian.com/v1/mcp", {
      login: true,
      skills: [skill("resumo-sprint", "Resumo da sprint", "como está a sprint no Jira", [
        "Busque as issues da sprint ativa do projeto que a pessoa disser.",
        "Agrupe por status e destaque as bloqueadas e as sem responsável.",
        "Termine com o risco principal para o fim da sprint, em uma frase.",
      ])],
    }),
  http("todoist", "Todoist", "Produtividade", "Suas tarefas e projetos do Todoist.", "checkmark.circle",
    "https://ai.todoist.net/mcp", {
      login: true,
      skills: [skill("tarefas-hoje", "Tarefas de hoje", "o que tenho para fazer hoje", [
        "Liste as tarefas de hoje e as atrasadas no Todoist, com prioridade e projeto.",
        "Sugira uma ordem para o dia, começando pelo que tem prazo.",
      ])],
    }),
  http("clickup", "ClickUp", "Produtividade", "Tarefas, listas e documentos do ClickUp.", "list.bullet.rectangle",
    "https://mcp.clickup.com/mcp", { login: true }),
  http("miro", "Miro", "Design", "Quadros do Miro: ler, criar notas e diagramas.", "rectangle.on.rectangle",
    "https://mcp.miro.com/", { login: true }),
  http("calendly", "Calendly", "Produtividade", "Seus horários e agendamentos do Calendly.", "calendar.badge.clock",
    "https://mcp.calendly.com", { login: true }),
  http("gitlab", "GitLab", "Código", "Projetos, issues e merge requests do GitLab.", "chevron.left.forwardslash.chevron.right",
    "https://gitlab.com/api/v4/mcp", { login: true }),
  http("netlify", "Netlify", "Código", "Sites, deploys e configurações da Netlify.", "globe.americas",
    "https://netlify-mcp.netlify.app/mcp", { login: true }),
  http("webflow", "Webflow", "Design", "Sites, páginas e CMS do Webflow.", "square.grid.3x1.below.line.grid.1x2",
    "https://mcp.webflow.com/mcp", { login: true }),
  http("wix", "Wix", "Vendas", "Seu site Wix: páginas, produtos e pedidos.", "storefront",
    "https://mcp.wix.com/mcp", { login: true }),
  http("paypal", "PayPal", "Finanças", "Pagamentos, faturas e relatórios do PayPal.", "creditcard.circle",
    "https://mcp.paypal.com/mcp", { login: true }),
];

/** Swift order, including the "Todos" (all) filter first. */
export const CATEGORIES: string[] = ["Todos", "Código", "Produtividade", "Pesquisa", "Comunicação", "Design", "Dados", "Finanças", "Vendas"];

/** The site each logo comes from (AppLogo.swift CatalogConnector.domains). */
export const CATALOG_DOMAINS: Record<string, string> = {
  "google": "google.com", "composio": "composio.dev", "context7": "context7.com", "github": "github.com", "notion": "notion.so",
  "brave-search": "search.brave.com", "linear": "linear.app", "trello": "trello.com", "posthog": "posthog.com", "beehiiv": "beehiiv.com", "robinhood": "robinhood.com", "sentry": "sentry.io", "stripe": "stripe.com", "revenuecat": "revenuecat.com", "supabase": "supabase.com",
  "cloudflare": "cloudflare.com", "cloudflare-docs": "developers.cloudflare.com", "huggingface": "huggingface.co", "zapier": "zapier.com",
  "exa": "exa.ai", "deepwiki": "deepwiki.com", "microsoft-learn": "learn.microsoft.com", "aws-knowledge": "aws.amazon.com",
  "airtable": "airtable.com", "figma": "figma.com", "playwright": "chromium.org", "obsidian": "obsidian.md", "shopify-dev": "shopify.dev", "firecrawl": "firecrawl.dev",
  "perplexity": "perplexity.ai", "tavily": "tavily.com", "google-maps": "maps.google.com", "mercado-pago": "mercadopago.com.br", "n8n": "n8n.io", "asaas": "asaas.com",
  "intercom": "intercom.com", "monday": "monday.com", "apify": "apify.com",
  "canva": "canva.com", "atlassian": "atlassian.com", "todoist": "todoist.com", "clickup": "clickup.com", "miro": "miro.com",
  "calendly": "calendly.com", "gitlab": "gitlab.com", "netlify": "netlify.com", "webflow": "webflow.com", "wix": "wix.com", "paypal": "paypal.com", "mercado-livre": "mercadolivre.com.br",
};

/** Google's products share google.com's favicon (the "G"); these are each product's own icon (AppLogo.swift LogoCache.productIcons). */
export const PRODUCT_ICONS: Record<string, string> = {
  "drive.google.com": "https://ssl.gstatic.com/images/branding/product/2x/drive_2020q4_48dp.png",
  "calendar.google.com": "https://ssl.gstatic.com/images/branding/product/2x/calendar_2020q4_48dp.png",
  "mail.google.com": "https://ssl.gstatic.com/images/branding/product/2x/gmail_2020q4_48dp.png",
};

// ── the catalog from the site (ConnectorCatalog.swift RemoteCatalog) ──

/**
 * One app in updates/catalog.json on the Pages site, the same shape as the built-in ones; a token instead of a login:
 * "token": { "label", "help" } (and "header", "prefix" or "query"); started with npx: "npx": [...], "env"; "hidden"
 * takes a built-in app out. A new app reaches everyone without a new version of Bots.
 */
export type RemoteCatalogEntry = {
  id: string; name?: string; category?: string; blurb?: string; symbol?: string; domain?: string; url?: string; url_label?: string;
  login?: boolean; scopes?: string[]; token?: { label: string; help: string }; header?: string; prefix?: string; query?: string;
  approval?: Approval; npx?: string[]; env?: string; skills?: Array<{ slug: string; name: string; when: string; steps: string[] }>; hidden?: boolean;
};
export const CATALOG_FEED = "https://updates.example.invalid/updates/catalog.json";

export function remoteConnector(e: RemoteCatalogEntry): CatalogConnector | null {
  if (e.hidden === true || !e.name || !e.category || !e.blurb) return null;
  const symbol = e.symbol ?? "square.grid.2x2";
  const skills = (e.skills ?? []).map((k) => skill(k.slug, k.name, k.when, k.steps));
  const token = e.token ? [e.token.label, e.token.help] as [string, string] : undefined;
  if (e.npx) return stdio(e.id, e.name, e.category, e.blurb, symbol, e.npx, { env: e.env, token, approval: e.approval ?? "ask", skills });
  if (e.url == null && e.url_label == null) return null;
  return http(e.id, e.name, e.category, e.blurb, symbol, e.url ?? null, { token, header: e.header ?? "Authorization", prefix: e.prefix ?? "Bearer ",
    query: e.query, urlLabel: e.url_label, approval: e.approval ?? "ask", login: e.login === true, loginScopes: e.scopes, skills });
}
/** The built-in apps with the site's changes: same id replaces, "hidden" takes out, new ones go at the end. */
export function mergeCatalog(builtIn: CatalogConnector[], entries: RemoteCatalogEntry[]): CatalogConnector[] {
  if (!entries.length) return builtIn;
  const byId = new Map(entries.map((e) => [e.id, e]));
  const out = builtIn.flatMap((c) => {
    const e = byId.get(c.id);
    if (!e) return [c];
    return e.hidden === true ? [] : [remoteConnector(e) ?? c];
  });
  const known = new Set(builtIn.map((c) => c.id));
  return [...out, ...entries.filter((e) => !known.has(e.id)).map(remoteConnector).filter((c): c is CatalogConnector => c != null)];
}
export function parseCatalogFeed(text: string): RemoteCatalogEntry[] | null {
  try {
    const j = JSON.parse(text);
    return Array.isArray(j?.apps) ? j.apps.filter((a: unknown) => a && typeof a === "object" && typeof (a as { id?: unknown }).id === "string") : null;
  } catch { return null; }
}

const CACHE_KEY = "bots-catalog";
let remote: RemoteCatalogEntry[] = (() => { try { return parseCatalogFeed(globalThis.localStorage?.getItem(CACHE_KEY) ?? "") ?? []; } catch { return []; } })();
let merged = mergeCatalog(CATALOG, remote);
let fetchedAt = 0;
/** The catalog now: the built-in apps and the site's (kept on this device: it works offline with the last one). */
export const catalogAll = () => merged;
/** Checks the site's catalog at most every 6 hours; true when it changed. */
export async function refreshCatalog(): Promise<boolean> {
  if (Date.now() - fetchedAt < 6 * 3600_000) return false;
  fetchedAt = Date.now();
  try {
    const r = await fetch(CATALOG_FEED, { cache: "no-store" });
    if (!r.ok) return false;
    const text = await r.text();
    const fresh = parseCatalogFeed(text);
    if (!fresh) return false;
    try { localStorage.setItem(CACHE_KEY, text); } catch { /* full */ }
    remote = fresh; merged = mergeCatalog(CATALOG, remote);
    return true;
  } catch { fetchedAt = 0; return false; }
}
/** The site each logo comes from, the site's own first. */
export const catalogDomain = (id: string) => remote.find((e) => e.id === id)?.domain ?? CATALOG_DOMAINS[id];
export const catalogEntry = (id: string | null | undefined): CatalogConnector | undefined => (id ? merged.find((c) => c.id === id) : undefined);
/** Another account of the same app ("Notion · Trabalho"): its own connector, token and tools. */
export const accountOf = (c: CatalogConnector, label: string): CatalogConnector => (label.trim() ? { ...c, name: `${c.name} · ${label.trim()}` } : c);
/** Google too (several Gmails: each sign-in is its own account); other sign-in apps keep one. */
export const allowsAccounts = (c: CatalogConnector) => c.kind !== "oauth" || c.id === "google";

/** You log in to it in the browser (MCP OAuth) instead of pasting a token. */
export const isLoginConfig = (c: ConnectorConfig): boolean => c?.secret?.as === "oauth";

/** The permissions an app's login should ask for (secret.scopes), when set. */
export const loginScopes = (c: ConnectorConfig): string[] | undefined =>
  Array.isArray(c?.secret?.scopes) ? c.secret!.scopes!.filter((s): s is string => typeof s === "string") : undefined;
