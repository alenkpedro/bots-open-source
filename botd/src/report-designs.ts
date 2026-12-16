// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The looks of a report (Alex, 14/11: "os relatórios são SEMPRE do mesmo jeito, mesmo modelo sempre, e sempre são
// feitos no tema claro"). Five designs, each with its own type, rhythm and structure, not the same page in other
// colours: editorial (a serif paper for news and research), dashboard (numbers first, dense tiles), memo (a short
// note with To/From/Subject), timeline (a rail with the dates) and comparison (landscape, wide tables, side by side).
// Each one has a light and a dark palette taken from the app's tokens (replica/design/tokens*.json), every text
// colour at AA (4.5:1) on the surface it sits on (test/report-designs.test.ts checks them all).
// The Bot picks the design (make_pdf's `design`) or botd picks it by the content and the project, never the same
// one twice in a row for the same report; the theme follows the app's appearance unless the Bot or the person
// chose one. The words the page itself writes (the date, "Para", "página") come in the person's language.

import { execFileSync } from "node:child_process";

export const DESIGNS = ["editorial", "dashboard", "memo", "timeline", "comparison"] as const;
export type DesignId = typeof DESIGNS[number];
export type Theme = "light" | "dark";

// ——— Words the page writes by itself ———

type Words = { months: string[]; date: (d: number, month: string, y: number) => string; of: string; page: string;
  memo: string; to: string; from: string; when: string; subject: string; sections: string; items: string; sources: string };
const WORDS: Record<"pt" | "en" | "es", Words> = {
  pt: { months: ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
    date: (d, m, y) => `${d} de ${m} de ${y}`, of: "de", page: "página", memo: "Memorando", to: "Para", from: "De", when: "Data", subject: "Assunto",
    sections: "seções", items: "itens", sources: "fontes" },
  en: { months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    date: (d, m, y) => `${m} ${d}, ${y}`, of: "of", page: "page", memo: "Memo", to: "To", from: "From", when: "Date", subject: "Subject",
    sections: "sections", items: "items", sources: "sources" },
  es: { months: ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
    date: (d, m, y) => `${d} de ${m} de ${y}`, of: "de", page: "página", memo: "Memorándum", to: "Para", from: "De", when: "Fecha", subject: "Asunto",
    sections: "secciones", items: "elementos", sources: "fuentes" },
};

/** The page's words: Portuguese unless the language is clearly English or Spanish ("system" and unknown ones too:
 *  the app is Brazilian and the PDF said "NOVEMBER 14" with the setting on "system"). */
export function wordsFor(language?: string | null): Words {
  const l = (language ?? "").toLowerCase();
  return l.startsWith("en") ? WORDS.en : l.startsWith("es") ? WORDS.es : WORDS.pt;
}

/** The language the report itself is written in, when its words say so clearly (pt, en or es): the page's own words
 *  follow it, as the Bots' replies follow the language the person wrote in (cli-agent.ts replyLanguage). */
export function textLanguage(html: string): "pt-BR" | "en" | "es" | null {
  const words = plain(html).toLowerCase().split(/[^a-zà-ÿ]+/).slice(0, 3000);
  const hits = (list: string[]) => { const set = new Set(list); return words.filter((w) => set.has(w)).length; };
  const n = { "pt-BR": hits(["não", "você", "está", "são", "também", "então", "isso", "para", "uma", "com", "que", "mais", "ainda", "já"]),
    en: hits(["the", "and", "is", "are", "with", "this", "that", "for", "you", "not", "from", "have"]),
    es: hits(["el", "los", "las", "está", "también", "pero", "usted", "con", "que", "una", "más", "muy", "hay", "ya"]) };
  const [best, second] = Object.entries(n).sort((a, b) => b[1] - a[1]);
  return best[1] >= 5 && best[1] >= second[1] * 1.5 ? best[0] as "pt-BR" | "en" | "es" : null;
}

/** "14 de novembro de 2026", written by hand: no ICU, no locale of the computer, the same everywhere. */
export function reportDate(date: Date, language?: string | null, timeZone = "America/Sao_Paulo"): string {
  const w = wordsFor(language);
  let d = date.getDate(), m = date.getMonth(), y = date.getFullYear();
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, day: "numeric", month: "numeric", year: "numeric" }).formatToParts(date);
    const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    if (n("day") && n("month") && n("year")) { d = n("day"); m = n("month") - 1; y = n("year"); }
  } catch { /* an unknown time zone: the computer's own date */ }
  return w.date(d, w.months[m], y);
}

// ——— Palettes ———

export type Palette = { bg: string; surface: string; text: string; muted: string; border: string; rule: string; accent: string; link: string;
  ok: [string, string]; warn: [string, string]; bad: [string, string]; info: [string, string] };   // [background, text]

const SEMANTIC: Record<Theme, Pick<Palette, "ok" | "warn" | "bad" | "info">> = {
  light: { ok: ["#e5f3ea", "#17643e"], warn: ["#fbefd8", "#764c00"], bad: ["#fbe8e6", "#a3211b"], info: ["#e7edfb", "#2147ab"] },
  dark: { ok: ["#15301f", "#7be8a9"], warn: ["#352a0c", "#fcd34d"], bad: ["#3b1816", "#ffa39c"], info: ["#1b2747", "#adc4ff"] },
};
const P = (theme: Theme, p: Omit<Palette, "ok" | "warn" | "bad" | "info">): Palette => ({ ...p, ...SEMANTIC[theme] });

/** Light from tokens.light.json, dark from tokens.json, each design tinted its own way (paper, cool, neutral, green, blue). */
export const PALETTES: Record<DesignId, Record<Theme, Palette>> = {
  editorial: {
    light: P("light", { bg: "#fbfaf6", surface: "#f2f0e8", text: "#1b1a17", muted: "#59564e", border: "#dcd8cd", rule: "#1b1a17", accent: "#a3271f", link: "#1f4fb8" }),
    dark: P("dark", { bg: "#161513", surface: "#22201c", text: "#ece9e1", muted: "#aaa599", border: "#36332c", rule: "#ece9e1", accent: "#ff907e", link: "#9cb8ff" }),
  },
  dashboard: {
    light: P("light", { bg: "#ffffff", surface: "#f1f3f7", text: "#14171c", muted: "#535a65", border: "#dfe3ea", rule: "#14171c", accent: "#1a65a5", link: "#2450c4" }),
    dark: P("dark", { bg: "#121418", surface: "#1d2128", text: "#e9edf2", muted: "#a3abb7", border: "#2d333c", rule: "#e9edf2", accent: "#6cc0f5", link: "#8fb0ff" }),
  },
  memo: {
    light: P("light", { bg: "#ffffff", surface: "#f5f5f5", text: "#171717", muted: "#555555", border: "#e2e2e2", rule: "#171717", accent: "#9c4700", link: "#2450c4" }),
    dark: P("dark", { bg: "#161616", surface: "#222222", text: "#ececec", muted: "#a3a3a3", border: "#2e2e2e", rule: "#ececec", accent: "#ffa25c", link: "#8fb0ff" }),
  },
  timeline: {
    light: P("light", { bg: "#ffffff", surface: "#f0f5f2", text: "#151a17", muted: "#525a55", border: "#d5e2da", rule: "#9cc3ad", accent: "#16704a", link: "#2450c4" }),
    dark: P("dark", { bg: "#131715", surface: "#1c2420", text: "#e6efe9", muted: "#a0b1a7", border: "#2a342f", rule: "#356b4f", accent: "#5ee39a", link: "#8fb0ff" }),
  },
  comparison: {
    light: P("light", { bg: "#ffffff", surface: "#f2f3f9", text: "#16171d", muted: "#555968", border: "#dfe1eb", rule: "#16171d", accent: "#2f5bd3", link: "#2450c4" }),
    dark: P("dark", { bg: "#15161b", surface: "#1f2129", text: "#eceef4", muted: "#a5a9b9", border: "#2e313c", rule: "#eceef4", accent: "#8fb0ff", link: "#8fb0ff" }),
  },
};

/** WCAG contrast ratio of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

// ——— Choosing a design ———

const WORDS_FOR: Record<DesignId, RegExp> = {
  editorial: /\b(radar|not[ií]cias?|novidades|boletim|newsletter|pesquisa|an[aá]lise|pauta|tend[eê]ncias?|resumo da semana|roundup|news|research|clipping|rumou?rs?|boatos?|vazamentos?)\b/i,
  dashboard: /\b(m[eé]tricas?|n[uú]meros|financeir[oa]|finan[cç]as|receitas?|vendas|faturamento|desempenho|kpis?|resultados?|or[cç]amento|custos?|gastos?|despesas|views|visualiza[cç][oõ]es|inscritos|analytics|dashboard|painel|mensal|trimestre|revenue|metrics|budget)\b/i,
  memo: /\b(memo|memorando|decis[aã]o|decidir|parecer|recomenda[cç][aã]o|proposta|status|atualiza[cç][aã]o r[aá]pida|briefing|aviso|nota|jur[ií]dico|contratos?|decision|recommendation)\b/i,
  timeline: /\b(cronograma|linha do tempo|roadmap|plano|planejamento|etapas|semana a semana|dia a dia|hist[oó]rico|agenda|calend[aá]rio|lan[cç]amento|marcos?|prazos?|sprints?|timeline|schedule|produ[cç][aã]o|grava[cç][aã]o)\b/i,
  comparison: /\b(comparativo|compara[cç][aã]o|comparar|versus|vs\.?|pr[oó]s e contras|op[cç][oõ]es|alternativas|fornecedores|or[cç]amentos|cota[cç][oõ]es|qual escolher|melhor (?:op[cç][aã]o|plano)|compare|comparison|options)\b/i,
};
/** What a project (server, channel) leans to: a news channel reads, a finance one counts, a product plans. */
const PROJECT_WORDS: Partial<Record<DesignId, RegExp>> = {
  editorial: /\b(youtube|v[ií]deos?|conte[uú]do|canal|m[ií]dia|jornal|not[ií]cias|blog|podcast|newsletter|pesquisa|marketing)\b/i,
  dashboard: WORDS_FOR.dashboard,
  memo: /\b(jur[ií]dico|contratos?|diretoria|rh|pessoas|administra[cç][aã]o|legal)\b/i,
  timeline: /\b(produto|projetos?|obras?|eventos?|lan[cç]amentos?|produ[cç][aã]o|dev|desenvolvimento|engenharia)\b/i,
  comparison: /\b(compras|fornecedores|suprimentos|equipamentos?|loja)\b/i,
};
const DATE_HEAD = /\b(\d{1,2}\/\d{1,2}|\d{1,2} de [a-zç]+|semana \d|dia \d|m[eê]s \d|q[1-4]\b|(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.? ?\d|\d{1,2}h\d{0,2}|\b20\d\d\b|segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo|fase \d|etapa \d|week \d|day \d)/i;

const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

/** How well each design fits a report: its own words in the title, its shape in the body, the project's leaning. */
export function designScores(o: { title: string; subtitle?: string; html: string; project?: string }): Record<DesignId, number> {
  const h = o.html, text = plain(h), heads = `${o.title} ${o.subtitle ?? ""}`;
  const cards = count(h, /class=["']card\b/g), stats = count(h, /class=["']stat\b/g), links = count(h, /<a\s[^>]*href=/gi);
  const rows = count(h, /<tr\b/gi), tables = count(h, /<table\b/gi);
  const cols = Math.max(0, ...(h.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? []).map((r) => count(r, /<t[hd]\b/gi)));
  const numbers = count(text, /(?:R\$|US\$|€)\s?\d|\d[\d.,]*\s?(?:%|mil\b|mi\b|bi\b|k\b|reais|d[oó]lares)/gi);
  const datedHeads = (h.match(/<h[23]\b[^>]*>[\s\S]*?<\/h[23]>/gi) ?? []).filter((x) => DATE_HEAD.test(plain(x))).length;
  const len = text.length;
  const titled = (d: DesignId) => WORDS_FOR[d].test(heads) ? 3 : 0;
  const leaning = (d: DesignId) => o.project && PROJECT_WORDS[d]?.test(o.project) ? 1.5 : 0;
  const s: Record<DesignId, number> = {
    editorial: 1 + (cards >= 4 ? 1.5 : 0) + (links >= 6 ? 1.5 : 0) + (len > 4500 ? 1 : 0) - (stats ? 1 : 0),
    dashboard: Math.min(stats, 4) * 1.2 + (numbers >= 10 ? 2.5 : numbers >= 5 ? 1.2 : 0) + (rows >= 6 ? 0.8 : 0),
    memo: (len < 1600 ? 3 : len < 2800 ? 1.2 : -1.5) - (tables ? 0.8 : 0) - (cards >= 4 ? 1 : 0),
    timeline: datedHeads >= 3 ? 3.5 : datedHeads * 0.9,
    comparison: (cols >= 4 ? 2.5 : cols === 3 ? 1.2 : 0) + (tables >= 2 ? 0.6 : 0),
  };
  for (const d of DESIGNS) s[d] += titled(d) + leaning(d);
  return s;
}

/** The design for this report: the best fit, never the one the same report had last time, ties broken by the report
 *  itself (stable, not random: the same report on another day may still land differently through `last`). */
export function pickDesign(o: { title: string; subtitle?: string; html: string; project?: string; last?: string | null }): DesignId {
  const s = designScores(o);
  const seed = o.title.toLowerCase();
  const order = [...DESIGNS].sort((a, b) => (s[b] - s[a]) || (hash(seed + a) - hash(seed + b)));
  return order[0] === o.last ? order[1] : order[0];
}

/** "Radar GTA 6 · semana até 14/11" and "radar-gta6-2026-11-21" are the same report: its words without numbers. */
export function reportKey(name: string): string {
  return name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\d+/g, " ")
    .replace(/\b(semana|ate|de|da|do|dia|week|the|of)\b/g, " ").replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "relatorio";
}

// ——— The app's appearance ———

let cached: { at: number; theme: Theme } | null = null;
/** Light or dark as the person sees the app on this Mac: Ajustes › Aparência (the app's `appearance`, Bots or Bots
 *  Beta), and on "Automático" the Mac's own. Elsewhere (Windows, the Bots' computer) light. */
export function appAppearance(): Theme {
  if (process.env.BOTS_REPORT_THEME === "dark" || process.env.BOTS_REPORT_THEME === "light") return process.env.BOTS_REPORT_THEME;
  if (process.platform !== "darwin") return "light";
  if (cached && Date.now() - cached.at < 60_000) return cached.theme;
  const read = (args: string[]) => { try { return execFileSync("defaults", ["read", ...args], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };
  const chosen = ["com.pedroalencar.botclone.mac", "com.pedroalencar.botclone.mac.beta"].map((d) => read([d, "appearance"])).find((v) => v === "light" || v === "dark");
  const theme: Theme = chosen === "light" || chosen === "dark" ? chosen : /dark/i.test(read(["-g", "AppleInterfaceStyle"])) ? "dark" : "light";
  cached = { at: Date.now(), theme };
  return theme;
}

// ——— The pages ———

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cssString = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/[\r\n]+/g, " ")}"`;
const SERIF = `Charter, "Bitstream Charter", "Iowan Old Style", Georgia, "DejaVu Serif", serif`;
const MONO = `"SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace`;

/** Runs of cards in one box, tables in a wrapper: each design lays them out its own way (a list, tiles, a rail). */
export function shapeBody(html: string): string {
  return html
    .replace(/(?:<div class=["']card\b[^"']*["'][^>]*>[\s\S]*?<\/div>\s*)+/g, (run) => `<div class="cards">${run.trim()}</div>\n`)
    .replace(/<table\b[\s\S]*?<\/table>/gi, (t) => `<div class="table">${t}</div>`);
}

/** What a report holds, for the dashboard's cover: sections, items and sources, only those it has. */
function facts(html: string, w: Words): string {
  const n = [[count(html, /<h2\b/gi), w.sections], [count(html, /class=["']card\b/g), w.items], [count(html, /<a\s[^>]*href=/gi), w.sources]] as const;
  return n.filter(([v]) => v > 0).map(([v, label]) => `<div class="fact"><b>${v}</b><span>${label}</span></div>`).join("");
}

type Page = { title: string; subtitle?: string; body: string; bot: string; when: string; w: Words; to?: string; place?: string };

const vars = (p: Palette) => `:root { --bg: ${p.bg}; --surface: ${p.surface}; --text: ${p.text}; --muted: ${p.muted}; --border: ${p.border}; --rule: ${p.rule};
  --accent: ${p.accent}; --link: ${p.link}; --ok-bg: ${p.ok[0]}; --ok: ${p.ok[1]}; --warn-bg: ${p.warn[0]}; --warn: ${p.warn[1]};
  --bad-bg: ${p.bad[0]}; --bad: ${p.bad[1]}; --info-bg: ${p.info[0]}; --info: ${p.info[1]}; }`;

/** What every design shares: the page's colour to the edge (dark PDFs have no white frame), links, code, the tags' colours. */
const BASE = `
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; background: var(--bg); }
body { margin: 0; background: var(--bg); color: var(--text); font-feature-settings: "cv11", "ss01"; }
a { color: var(--link); text-decoration: none; border-bottom: 1px solid color-mix(in srgb, var(--link) 40%, transparent); }
strong { font-weight: 650; }
p { margin: 0 0 3mm; } ul, ol { margin: 0 0 4mm; padding-left: 5mm; } li { margin: 0 0 1.5mm; padding-left: 1mm; }
code { font: 0.86em ${MONO}; background: var(--surface); padding: 0.2mm 1.2mm; border-radius: 3px; }
hr { border: 0; border-top: 1px solid var(--border); margin: 6mm 0; }
.table { margin: 0 0 5mm; } table { width: 100%; border-collapse: collapse; break-inside: auto; } tr { break-inside: avoid; }
th { text-align: left; } td, th { vertical-align: top; }
.meta { color: var(--muted); }
.tag { --tag-bg: var(--info-bg); --tag: var(--info); }
.tag.baixa, .tag.low { --tag-bg: var(--ok-bg); --tag: var(--ok); }
.tag.media, .tag.medium { --tag-bg: var(--warn-bg); --tag: var(--warn); }
.tag.alta, .tag.high { --tag-bg: var(--bad-bg); --tag: var(--bad); }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; } .grid > .cards { display: contents; }
h1, h2, h3 { break-after: avoid; } .card, .stat, blockquote { break-inside: avoid; }
`;

type Design = { page: (o: Page) => string; css: string; cover: (o: Page) => string; after?: (o: Page) => string; landscape?: boolean };

const DESIGN: Record<DesignId, Design> = {
  // A paper: masthead with a double rule, a serif title, a drop cap, sections as small caps over a rule, entries as a list.
  editorial: {
    page: (o) => `@page { size: A4; margin: 17mm 19mm 19mm; @bottom-center { content: counter(page); font: italic 9pt ${SERIF}; color: var(--muted); }
      @bottom-left { content: ${cssString(o.title)}; font: 7.5pt Inter, sans-serif; letter-spacing: 0.04em; color: var(--muted); } }`,
    cover: (o) => `<header class="cover"><div class="masthead"><span>${esc(o.bot)}</span><span>${esc(o.when)}</span></div><h1>${esc(o.title)}</h1>${o.subtitle ? `<p class="subtitle">${esc(o.subtitle)}</p>` : ""}</header>`,
    css: `
body { font: 10.8pt/1.58 ${SERIF}; }
.masthead { display: flex; justify-content: space-between; border-top: 2.5pt solid var(--rule); border-bottom: 0.6pt solid var(--rule); padding: 1.8mm 0 1.6mm;
  font: 600 7.5pt Inter, sans-serif; text-transform: uppercase; letter-spacing: 0.16em; color: var(--text); }
h1 { font: 700 33pt/1.06 ${SERIF}; letter-spacing: -0.012em; margin: 9mm 0 3mm; max-width: 150mm; }
.subtitle { font: italic 13pt/1.4 ${SERIF}; color: var(--muted); margin: 0; }
header.cover { padding-bottom: 7mm; margin-bottom: 7mm; border-bottom: 0.6pt solid var(--border); }
p.lead { font-size: 13.2pt; line-height: 1.5; margin-bottom: 7mm; }
p.lead::first-letter { float: left; font-size: 3.35em; line-height: 0.82; font-weight: 700; color: var(--accent); padding: 1.2mm 2mm 0 0; }
h2 { font: 700 8pt Inter, sans-serif; text-transform: uppercase; letter-spacing: 0.16em; color: var(--accent); border-top: 0.6pt solid var(--rule); padding-top: 2.4mm; margin: 9mm 0 4mm; }
h3 { font: 700 12.8pt/1.3 ${SERIF}; margin: 5mm 0 1.4mm; }
li::marker { color: var(--accent); }
.cards { margin: 0 0 5mm; }
.card { padding: 3.6mm 0 1mm; border-top: 0.5pt solid var(--border); }
.card:first-child { border-top: 0; padding-top: 0; }
.card h3 { margin-top: 0; }
.meta { font: 8.5pt/1.5 Inter, sans-serif; }
.tag { font: 700 6.8pt Inter, sans-serif; text-transform: uppercase; letter-spacing: 0.12em; color: var(--tag); margin-right: 2mm; }
.tag::before { content: ""; display: inline-block; width: 1.6mm; height: 1.6mm; background: var(--tag); margin-right: 1.2mm; vertical-align: 0.15mm; }
blockquote { font: italic 14pt/1.45 ${SERIF}; margin: 6mm 0; padding: 4mm 0; border-top: 0.6pt solid var(--rule); border-bottom: 0.6pt solid var(--rule); }
table { font: 9pt/1.45 Inter, sans-serif; font-variant-numeric: tabular-nums; }
th { font-weight: 700; font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.1em; border-bottom: 1pt solid var(--rule); padding: 1.8mm 2mm; }
td { border-bottom: 0.5pt solid var(--border); padding: 2mm; }
.grid { gap: 0 8mm; }
.stats { display: flex; gap: 8mm; margin: 0 0 6mm; border-bottom: 0.5pt solid var(--border); padding-bottom: 4mm; }
.stat b { display: block; font: 700 22pt/1.1 ${SERIF}; color: var(--accent); } .stat span { font: 8pt Inter, sans-serif; color: var(--muted); }
`,
  },

  // Numbers first: a band with what the report holds, tiles for numbers and items, zebra tables, solid tags.
  dashboard: {
    page: (o) => `@page { size: A4; margin: 13mm 13mm 16mm; @bottom-right { content: counter(page) " / " counter(pages); font: 600 7.5pt Inter, sans-serif; color: var(--muted); }
      @bottom-left { content: ${cssString(o.bot + " · " + o.when)}; font: 500 7.5pt Inter, sans-serif; color: var(--muted); } }`,
    cover: (o) => `<header class="cover"><div class="band"><div class="by"><span class="dot"></span>${esc(o.bot)} · ${esc(o.when)}</div><h1>${esc(o.title)}</h1>${o.subtitle ? `<p class="subtitle">${esc(o.subtitle)}</p>` : ""}</div><div class="facts">${facts(o.body, o.w)}</div></header>`,
    css: `
body { font: 9.6pt/1.5 Inter, sans-serif; letter-spacing: -0.003em; font-variant-numeric: tabular-nums; }
header.cover { display: grid; grid-template-columns: 1fr auto; gap: 3mm; margin-bottom: 6mm; }
.band { background: var(--surface); border-radius: 3mm; padding: 5.5mm 6mm; }
.by { font: 600 7.5pt Inter, sans-serif; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); display: flex; align-items: center; gap: 2mm; }
.dot { width: 2.2mm; height: 2.2mm; border-radius: 0.6mm; background: var(--accent); }
h1 { font: 760 21pt/1.12 Inter, sans-serif; letter-spacing: -0.025em; margin: 3mm 0 1.5mm; }
.subtitle { color: var(--muted); margin: 0; font-size: 10pt; }
.facts { display: grid; gap: 3mm; align-content: stretch; }
.fact { background: var(--surface); border-radius: 3mm; padding: 3mm 5mm; min-width: 30mm; display: flex; flex-direction: column; justify-content: center; }
.fact b { font: 760 18pt/1 Inter, sans-serif; color: var(--accent); } .fact span { font-size: 7.5pt; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; margin-top: 1mm; }
p.lead { font-size: 11pt; line-height: 1.5; margin-bottom: 5mm; padding: 0 1mm; }
h2 { font: 760 8.5pt Inter, sans-serif; text-transform: uppercase; letter-spacing: 0.08em; margin: 7mm 0 3mm; padding-bottom: 1.8mm; border-bottom: 1px solid var(--border); display: flex; align-items: center; gap: 2mm; }
h2::before { content: ""; width: 2.4mm; height: 2.4mm; border-radius: 0.6mm; background: var(--accent); }
h3 { font: 650 10.2pt/1.35 Inter, sans-serif; margin: 4mm 0 1mm; }
li::marker { color: var(--accent); }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(36mm, 1fr)); gap: 3mm; margin: 0 0 5mm; }
.stat { background: var(--surface); border-radius: 3mm; padding: 4mm; }
.stat b { display: block; font: 760 19pt/1.1 Inter, sans-serif; letter-spacing: -0.02em; } .stat span { display: block; font-size: 8pt; color: var(--muted); margin-top: 1mm; }
.cards { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm; margin: 0 0 4mm; }
.card { background: var(--surface); border-radius: 3mm; padding: 3.5mm 4mm 1mm; }
.card h3 { margin-top: 0; } .card p { font-size: 9pt; }
.meta { font-size: 8pt; }
.tag { display: inline-block; font: 650 7pt Inter, sans-serif; padding: 0.5mm 2mm; border-radius: 1mm; background: var(--tag-bg); color: var(--tag); margin-right: 1.2mm; }
blockquote { margin: 0 0 4mm; padding: 3mm 4mm; background: var(--surface); border-radius: 3mm; border-left: 1mm solid var(--accent); }
table { font-size: 8.8pt; }
th { font: 650 7pt Inter, sans-serif; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); background: var(--surface); padding: 2mm 2.5mm; }
td { padding: 1.8mm 2.5mm; border-bottom: 1px solid var(--border); }
td:first-child { font-weight: 600; }
`,
  },

  // A note: To / From / Date / Subject in a mono block, a narrow column, numbered sections, a signature.
  memo: {
    page: (o) => `@page { size: A4; margin: 24mm 30mm 24mm; @bottom-center { content: counter(page) " ${o.w.of} " counter(pages); font: 7.5pt ${MONO}; color: var(--muted); } }`,
    cover: (o) => {
      const rows = [[o.w.to, o.to || o.place], [o.w.from, o.bot], [o.w.when, o.when], [o.w.subject, o.title]].filter(([, v]) => v) as [string, string][];
      return `<header class="cover"><div class="kind">${esc(o.w.memo)}</div><dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>${o.subtitle ? `<p class="subtitle">${esc(o.subtitle)}</p>` : ""}</header>`;
    },
    after: (o) => `<footer class="sign">— ${esc(o.bot)}</footer>`,
    css: `
body { font: 10.6pt/1.68 Inter, sans-serif; counter-reset: sec; }
.kind { font: 700 8pt ${MONO}; text-transform: uppercase; letter-spacing: 0.3em; color: var(--accent); margin-bottom: 6mm; }
dl { display: grid; grid-template-columns: 24mm 1fr; margin: 0; font: 9pt/1.5 ${MONO}; border-top: 1.2pt solid var(--rule); border-bottom: 1.2pt solid var(--rule); padding: 3mm 0; }
dt { color: var(--muted); text-transform: uppercase; letter-spacing: 0.08em; font-size: 7.5pt; padding: 0.9mm 0; }
dd { margin: 0; padding: 0.6mm 0; } dd:last-of-type { font-weight: 700; }
.subtitle { margin: 4mm 0 0; color: var(--muted); }
header.cover { margin-bottom: 9mm; }
p.lead { font-size: 11.6pt; line-height: 1.6; margin-bottom: 7mm; }
h2 { font: 700 11pt/1.35 Inter, sans-serif; margin: 8mm 0 2.5mm; counter-increment: sec; }
h2::before { content: counter(sec) "."; font: 700 9.5pt ${MONO}; color: var(--accent); margin-right: 2.5mm; }
h3 { font: 650 10.6pt/1.4 Inter, sans-serif; margin: 4mm 0 0.8mm; }
li::marker { color: var(--accent); font-family: ${MONO}; }
.cards { margin: 0 0 4mm; }
.card { border-left: 1.2pt solid var(--border); padding: 0.5mm 0 0.5mm 4.5mm; margin: 0 0 4.5mm; }
.card h3 { margin-top: 0; }
.meta { font-size: 8.6pt; }
.tag { font: 700 7.2pt ${MONO}; text-transform: uppercase; letter-spacing: 0.06em; color: var(--tag); margin-right: 1.5mm; }
.tag::before { content: "["; } .tag::after { content: "]"; }
blockquote { margin: 0 0 4mm; padding-left: 6mm; font-style: italic; color: var(--text); border-left: 0; position: relative; }
blockquote::before { content: "“"; position: absolute; left: 0; top: -1.5mm; font: 700 18pt ${MONO}; color: var(--accent); }
table { font-size: 9pt; } th { font: 700 7.5pt ${MONO}; text-transform: uppercase; color: var(--muted); border-bottom: 1pt solid var(--rule); padding: 1.6mm 2mm 1.6mm 0; }
td { border-bottom: 0.5pt solid var(--border); padding: 1.8mm 2mm 1.8mm 0; }
.stats { display: flex; flex-wrap: wrap; gap: 2mm 7mm; margin: 0 0 5mm; font: 9pt ${MONO}; }
.stat b { font-weight: 700; color: var(--accent); margin-right: 1.5mm; } .stat span { color: var(--muted); }
.sign { margin-top: 10mm; font: italic 11pt ${SERIF}; color: var(--muted); }
`,
  },

  // A rail down the page: sections are stops on it, items hang off it; a big title with the Bot and the date at the side.
  timeline: {
    page: () => `@page { size: A4; margin: 16mm 16mm 18mm; @bottom-right { content: counter(page) " / " counter(pages); font: 700 7.5pt Inter, sans-serif; color: var(--muted); } }`,
    cover: (o) => `<header class="cover"><div class="side"><span class="bot">${esc(o.bot)}</span><span>${esc(o.when)}</span></div><div><h1>${esc(o.title)}</h1>${o.subtitle ? `<p class="subtitle">${esc(o.subtitle)}</p>` : ""}</div></header>`,
    css: `
body { font: 10pt/1.58 Inter, sans-serif; }
header.cover { display: grid; grid-template-columns: 34mm 1fr; gap: 6mm; padding-bottom: 7mm; margin-bottom: 2mm; }
.side { display: flex; flex-direction: column; gap: 1mm; font: 600 7.8pt Inter, sans-serif; color: var(--muted); padding-top: 2.4mm; border-top: 2.5pt solid var(--accent); }
.side .bot { color: var(--accent); text-transform: uppercase; letter-spacing: 0.1em; font-weight: 800; }
h1 { font: 800 27pt/1.06 Inter, sans-serif; letter-spacing: -0.03em; margin: 0 0 2.5mm; }
.subtitle { color: var(--muted); font-size: 11pt; margin: 0; }
main > * { margin: 0 0 0 3mm !important; padding: 0 0 3.5mm 9mm; border-left: 1.4pt solid var(--rule); }
main > :last-child { padding-bottom: 1mm; }
p.lead { font-size: 11.6pt; line-height: 1.55; padding-bottom: 6mm; }
h2 { position: relative; font: 800 8.5pt Inter, sans-serif; text-transform: uppercase; letter-spacing: 0.12em; color: var(--accent); padding-top: 3mm !important; padding-bottom: 3mm !important; }
h2::before { content: ""; position: absolute; left: calc(-2.4mm - 0.7pt); top: 3.1mm; width: 4.8mm; height: 4.8mm; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 1.4mm var(--bg); }
h3 { font: 700 10.8pt/1.35 Inter, sans-serif; margin: 0 0 1mm; }
li::marker { color: var(--accent); }
.cards { display: block; }
.card { position: relative; background: var(--surface); border-radius: 2.5mm; padding: 3.2mm 4.5mm 0.8mm; margin: 0 0 3mm; }
.card::before { content: ""; position: absolute; left: calc(-9mm - 1.6mm - 0.7pt); top: 4.2mm; width: 3.2mm; height: 3.2mm; border-radius: 50%; background: var(--bg); border: 1.4pt solid var(--accent); }
.card::after { content: ""; position: absolute; left: -9mm; top: 5.75mm; width: 7.4mm; border-top: 1pt dotted var(--rule); }
.meta { font-size: 8.4pt; }
.tag { display: inline-block; font: 700 7pt Inter, sans-serif; padding: 0.4mm 2mm; border-radius: 99px; border: 0.8pt solid var(--tag); color: var(--tag); margin-right: 1.2mm; }
blockquote { font: 500 11pt/1.5 Inter, sans-serif; color: var(--text); }
blockquote > * { border-left: 0; } blockquote p { padding: 3mm 4mm; background: var(--surface); border-radius: 2.5mm; margin: 0; }
table { font-size: 9pt; } th { font: 700 7.5pt Inter, sans-serif; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); border-bottom: 1pt solid var(--border); padding: 1.6mm 2mm; }
td { border-bottom: 0.5pt solid var(--border); padding: 1.8mm 2mm; } td:first-child { color: var(--accent); font-weight: 700; white-space: nowrap; }
.stats { display: flex; gap: 6mm; } .stat b { display: block; font: 800 16pt Inter, sans-serif; color: var(--accent); } .stat span { font-size: 8pt; color: var(--muted); }
`,
  },

  // Landscape, for what is weighed side by side: a header bar, wide tables with a strong first column, items in three columns.
  comparison: {
    landscape: true,
    page: (o) => `@page { size: A4 landscape; margin: 13mm 15mm 15mm; @bottom-right { content: ${cssString(o.w.page + " ")} counter(page) " ${o.w.of} " counter(pages); font: 600 7.5pt Inter, sans-serif; color: var(--muted); }
      @bottom-left { content: ${cssString(o.title)}; font: 500 7.5pt Inter, sans-serif; color: var(--muted); } }`,
    cover: (o) => `<header class="cover"><div><h1>${esc(o.title)}</h1>${o.subtitle ? `<p class="subtitle">${esc(o.subtitle)}</p>` : ""}</div><div class="by"><b>${esc(o.bot)}</b><span>${esc(o.when)}</span></div></header>`,
    css: `
body { font: 9.4pt/1.5 Inter, sans-serif; font-variant-numeric: tabular-nums; }
header.cover { display: flex; justify-content: space-between; align-items: flex-end; gap: 10mm; padding-bottom: 4mm; margin-bottom: 6mm; border-bottom: 2pt solid var(--accent); }
h1 { font: 720 20pt/1.12 Inter, sans-serif; letter-spacing: -0.02em; margin: 0; }
.subtitle { color: var(--muted); margin: 1.5mm 0 0; font-size: 10pt; }
.by { text-align: right; display: flex; flex-direction: column; font-size: 8pt; color: var(--muted); white-space: nowrap; } .by b { color: var(--text); font-size: 9pt; }
p.lead { font-size: 11pt; line-height: 1.5; max-width: 205mm; margin-bottom: 5mm; }
h2 { font: 720 11.5pt Inter, sans-serif; letter-spacing: -0.01em; color: var(--accent); margin: 6mm 0 2.5mm; }
h3 { font: 680 10pt/1.35 Inter, sans-serif; margin: 3mm 0 1mm; }
li::marker { color: var(--accent); }
.cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4mm; margin: 0 0 4mm; }
.card { border: 0.8pt solid var(--border); border-top: 2.4pt solid var(--accent); border-radius: 1.5mm; padding: 3mm 3.8mm 0.8mm; }
.card h3 { margin-top: 0; } .card p { font-size: 8.8pt; }
.meta { font-size: 7.8pt; }
.tag { display: inline-block; font: 650 6.8pt Inter, sans-serif; text-transform: uppercase; letter-spacing: 0.05em; padding: 0.4mm 1.6mm; border-radius: 1mm; background: var(--tag-bg); color: var(--tag); margin-right: 1mm; }
blockquote { margin: 0 0 4mm; padding: 2.5mm 4mm; border-left: 1.2mm solid var(--accent); background: var(--surface); }
.table { border: 0.8pt solid var(--border); border-radius: 1.5mm; overflow: hidden; }
table { font-size: 8.8pt; }
th { font: 680 7.6pt Inter, sans-serif; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); background: var(--surface); padding: 2.2mm 3mm; border-bottom: 1pt solid var(--border); }
td { padding: 2mm 3mm; border-bottom: 0.5pt solid var(--border); } tr:last-child td { border-bottom: 0; }
td:first-child, th:first-child { font-weight: 700; color: var(--text); border-right: 0.8pt solid var(--border); width: 1%; white-space: nowrap; }
tbody tr:nth-child(even) td { background: color-mix(in srgb, var(--surface) 55%, transparent); }
.grid { grid-template-columns: repeat(3, 1fr); }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(40mm, 1fr)); gap: 4mm; margin: 0 0 5mm; }
.stat { border-left: 1.2mm solid var(--accent); padding: 1mm 0 1mm 3mm; } .stat b { display: block; font: 720 16pt Inter, sans-serif; } .stat span { font-size: 8pt; color: var(--muted); }
`,
  },
};

/** The whole page for one design and theme. `fontFace` is Inter's @font-face (or empty). */
export function designedReport(o: { design: DesignId; theme: Theme; title: string; subtitle?: string; body: string; bot: string; date: Date;
  language?: string | null; timeZone?: string; to?: string | null; place?: string | null; fontFace: string; key?: string }): string {
  const w = wordsFor(o.language);
  const d = DESIGN[o.design];
  const page: Page = { title: o.title, subtitle: o.subtitle, body: shapeBody(o.body), bot: o.bot, when: reportDate(o.date, o.language, o.timeZone), w,
    to: o.to ?? undefined, place: o.place ?? undefined };
  const lang = /^[a-z]{2}(-[A-Z]{2})?$/.test(o.language ?? "") ? o.language! : w === WORDS.en ? "en" : w === WORDS.es ? "es" : "pt-BR";
  const meta = `key=${o.key ?? ""};design=${o.design};theme=${o.theme}`;
  // The page's own box (margins and page numbers) doesn't see :root's variables: its colours go in literally,
  // and its background is the theme's, so a dark report has no white frame.
  const pal = PALETTES[o.design][o.theme];
  const pageCss = `@page { background: ${pal.bg}; }` + d.page(page).replace(/var\(--([a-z]+)\)/g, (m, k: string) => typeof pal[k as keyof Palette] === "string" ? pal[k as keyof Palette] as string : m);
  return `<!doctype html><html lang="${esc(lang)}" class="${o.design} ${o.theme}"><head><meta charset="utf-8"><meta name="bots-report" content="${esc(meta)}"><title>${esc(o.title)}</title>`
    + `<style>${o.fontFace}${vars(pal)}${pageCss}${BASE}${d.css}</style></head><body>\n`
    + `${d.cover(page)}\n<main>${page.body}</main>${d.after ? d.after(page) : ""}</body></html>`;
}
