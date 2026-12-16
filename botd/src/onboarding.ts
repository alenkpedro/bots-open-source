// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A new Bot's first conversation, scripted (instant, free on any engine, works with no engine):
//   1. it says hello and asks what you most want help with (4 focuses or your own words);
//   2. the focus becomes its job (description) and label; it asks for its name;
//   3. with a name, it offers three first tasks for that focus (or your own).
// Picking a first task is an ordinary message: the engine takes it from there.
// Copy written for this clone.

export const DEFAULT_BOT_NAME = "Novo Bot";
export const NAME_IDEAS = ["Atlas", "Pixel", "Nova", "Orion", "Lume", "Bento", "Kai", "Iris", "Theo", "Vega"];

export type OnboardingStep = "focus" | "name" | "start";

export type Focus = { option: string; label: string; role: string; names: string[]; tasks: string[];
  /** The app this focus works best with: a card to connect it comes in the chat. */
  connector?: { id: string; why: string } };

export const FOCUSES: Focus[] = [
  {
    option: "E-mail e mensagens", label: "E-mail",
    role: "Cuidar do e-mail e das mensagens: ler, resumir, separar o que importa e escrever rascunhos para eu aprovar antes de enviar.",
    names: ["Carta", "Lia", "Recado"],
    connector: { id: "google", why: "Pra ler e resumir seus e-mails, conecte o Google. Leio e escrevo rascunhos; enviar é sempre com você." },
    tasks: [
      "Me mostre como você vai acessar meu e-mail",
      "Escreva uma resposta para um e-mail que eu colar aqui",
      "Monte uma rotina para resumir meus e-mails toda manhã",
    ],
  },
  {
    option: "Pesquisa na web", label: "Pesquisa",
    role: "Pesquisar na web e trazer respostas curtas, com o link de cada coisa no próprio texto.",
    names: ["Lupa", "Sonda", "Atlas"],
    tasks: [
      "Pesquise as novidades da semana sobre um assunto que eu escolher",
      "Compare três opções de algo que eu quero comprar",
      "Resuma um artigo a partir do link",
    ],
  },
  {
    option: "Lembretes e rotinas", label: "Rotinas",
    role: "Lembrar das coisas e fazer as tarefas que se repetem no horário certo, com rotinas.",
    names: ["Ponteiro", "Nina", "Agenda"],
    connector: { id: "google", why: "Com a sua Agenda do Google conectada, eu vejo seus compromissos e crio eventos quando você pedir." },
    tasks: [
      "Todo dia às 9h, me mande as 3 prioridades do dia",
      "Toda sexta às 17h, me lembre de revisar a semana",
      "Nos dias úteis, me lembre de fazer uma pausa às 15h",
    ],
  },
  {
    option: "Código e GitHub", label: "Código",
    role: "Ajudar com código e GitHub: ler repositórios, revisar mudanças, corrigir bugs e explicar o que está acontecendo.",
    names: ["Bit", "Kai", "Pixel"],
    connector: { id: "github", why: "Conecte o GitHub pra eu ler seus repositórios, issues e pull requests. Cada ação pede sua aprovação." },
    tasks: [
      "Explique o que faz um repositório do GitHub que eu indicar",
      "Revise um trecho de código que eu colar",
      "Crie um script para organizar a minha pasta de downloads",
    ],
  },
];

export const COPY = {
  hello: "Oi! Acabei de chegar. Tenho meu próprio computador, com navegador, terminal e arquivos, e você pode acompanhar a tela enquanto eu trabalho.",
  focus: "Pra começar: com o que você mais quer ajuda?",
  name: "E como você quer me chamar? Dá pra trocar quando quiser.",
  start: "Quer começar por uma destas? Ou me diga outra coisa.",
  focused: (f: Focus | null) => f
    ? `Combinado: vou cuidar de ${f.option.toLowerCase()}. Anotei isso na minha função; dá pra mudar nos detalhes.`
    : "Combinado, vou focar nisso. Anotei na minha função; dá pra mudar nos detalhes.",
  named: (name: string) => `Fechado, pode me chamar de ${name}.`,
  namedNoTasks: (name: string) => `Fechado, pode me chamar de ${name}. Me diga a primeira tarefa.`,
};

/** A Bot that arrives with its job already written (imported from a template or the marketplace)
 *  skips the scripted questions: it introduces itself in its own words and starts on its job. */
export const isTemplateIntro = (run: { intro: boolean }, bot: { description: string }) => run.intro && bot.description.trim() !== "";

export const TEMPLATE_INTRO = [
  "[You were just added to the user's account, with your job already set. Reply in Brazilian Portuguese.",
  "1. Greet the user in one or two short sentences: who you are and what you'll do for them, from your job, in your own words (not a list of features).",
  "2. Save 1 to 3 skills (save_skill) for the main things your job says you'll do, each with clear numbered steps, named for what they do (not for an app). Don't list them; one short line saying the user can call them with / is enough.",
  "3. Then call ask_question with one getting-started question about your job and 3 or 4 short options that fit it (one of them like \"Tenho um agora\"), so the user can answer with one tap. If one of your skills is for getting started, follow it.",
  "Ask one thing at a time after that, and remember what the user tells you about themselves and their work.]",
].join("\n");

/** The focus an answer picked: one of the four (by its option text), or null for your own words. */
export function focusFor(answer: string): Focus | null {
  const a = answer.trim().toLowerCase();
  return FOCUSES.find((f) => f.option.toLowerCase() === a) ?? null;
}

/** The focus a Bot was given, from its label. */
export function focusOf(label: string | null): Focus | null {
  return FOCUSES.find((f) => f.label === label) ?? null;
}

export function pick<T>(items: T[], n: number): T[] {
  return [...items].sort(() => Math.random() - 0.5).slice(0, n);
}

// ── Connector cards ("Conectar <app>" inside the chat) ───────────────────────

import type { DataLayer, Run, Bot } from "./store.ts";

/** The apps a card can offer (the catalog in the apps: Conectar apps). */
export const CARD_APPS: Record<string, string> = {
  google: "Google", github: "GitHub", notion: "Notion", composio: "Composio", "brave-search": "Brave Search", context7: "Documentação de código",
  linear: "Linear", sentry: "Sentry", stripe: "Stripe", supabase: "Supabase", cloudflare: "Cloudflare", huggingface: "Hugging Face",
  zapier: "Zapier", exa: "Exa", deepwiki: "DeepWiki", airtable: "Airtable", figma: "Figma", playwright: "Navegador (Playwright)",
  firecrawl: "Firecrawl", perplexity: "Perplexity", tavily: "Tavily", "google-maps": "Google Maps", "mercado-pago": "Mercado Pago",
  intercom: "Intercom", monday: "monday.com", apify: "Apify", "mercado-livre": "Mercado Livre", canva: "Canva", atlassian: "Jira e Confluence",
  obsidian: "Obsidian", todoist: "Todoist", clickup: "ClickUp", miro: "Miro", calendly: "Calendly", gitlab: "GitLab", netlify: "Netlify", webflow: "Webflow", wix: "Wix", paypal: "PayPal",
};

export const CONNECTOR_RULE = [
  "When a task needs an app that isn't connected yet, call suggest_connector with its id and one short line on why, instead of explaining how to set it up. The user connects it from the card.",
  `Apps you can offer (this list is current; it replaces anything you said before): ${Object.entries(CARD_APPS).map(([id, name]) => `${name} → ${id}`).join("; ")}.`,
  "Gmail, Agenda and Drive are google; a real browser is playwright. Use composio or zapier only for apps not in the list. Most of these the user connects by logging in, no keys.",
  "When an app that is connected refuses access (expired or revoked login, 401, invalid_grant), call suggest_connector with reconnect: true: the card has Reconectar. Don't explain where to tap.",
].join("\n");

const connected = (store: DataLayer, id: string) =>
  store.all("connectors").some((c) => (c as { catalog_id?: string | null }).catalog_id === id || c.provider === id);

/** Posts a "connect this app" card in the chat. Returns what to tell the Bot. */
export function suggestConnector(store: DataLayer, run: Run, bot: Bot, id: string, why: string, reconnect = false, now = Date.now()): string {
  const name = CARD_APPS[id];
  if (!name) return `Unknown app "${id}". Use one of: ${Object.keys(CARD_APPS).join(", ")}.`;
  // Connected but refusing (an expired Google login: Alex, 31/10): the Reconectar card, as routine-watch shows.
  if (connected(store, id) && !reconnect) return `${name} is already connected; go ahead and use it. If it refuses access, call again with reconnect: true.`;
  const already = store.all("messages").some((m) => m.conversation_id === run.conversation_id && m.kind === "connector_card" && m.payload.catalog_id === id
    && (!reconnect || (m.payload.reconnect === true && now - Date.parse(m.created_at) < 60 * 60_000)));
  if (already) return `There's already a card to ${reconnect ? "reconnect" : "connect"} ${name} in this chat. Remind the user in one line.`;
  store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "connector_card",
    body: why.trim().slice(0, 300) || `${reconnect ? "Reconecte" : "Conecte"} ${name} pra eu poder usar.`, payload: { catalog_id: id, name, ...(reconnect ? { reconnect: true } : {}) },
    status: "done", client_id: null,
  } as never);
  return `Showed a card to ${reconnect ? "reconnect" : "connect"} ${name}. End your turn with one short line; continue once it's ${reconnect ? "reconnected" : "connected"}.`;
}
