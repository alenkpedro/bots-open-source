// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ajustes as the Mac 1.2 has them (SettingsView.swift, redone as Alex approved on 25/10), the pure part: the
// pages and their order, the names other screens use to open one, and the small sentences the rows build
// (Pagamentos e logins, Chaves, Cérebros, Este PC, Bark). No state here: the screens in screens/settings use it.
import { HOST } from "./native.ts";
import type { Allowed, SavedLogin, Contact } from "./mydata.ts";

// ── pages ────────────────────────────────────────────────────────────────────

export type SettingsPage = "conta" | "aparencia" | "avisos" | "fazer" | "dados" | "habilidades" | "memorias"
  | "mac" | "computador" | "cerebros" | "uso" | "atualizacoes" | "plugins";

export const PAGE_TITLE: Record<SettingsPage, string> = {
  conta: "Conta", aparencia: "Aparência", avisos: "Avisos",
  fazer: "O que podem fazer", dados: "Pagamentos e logins", habilidades: "Habilidades", memorias: "Memórias",
  mac: `Este ${HOST}`, computador: "Computador dos Bots", cerebros: "Cérebros",
  uso: "Uso", atualizacoes: "Atualizações", plugins: "Plugins",
};

export const PAGE_SYMBOL: Record<SettingsPage, string> = {
  conta: "person.crop.circle", aparencia: "paintbrush", avisos: "bell",
  fazer: "checkmark.shield", dados: "wallet.pass", habilidades: "sparkles", memorias: "brain.head.profile",
  mac: "laptopcomputer", computador: "cloud", cerebros: "cpu",
  uso: "chart.bar", atualizacoes: "arrow.down.circle", plugins: "puzzlepiece.extension",
};

export const PAGE_LEDE: Record<SettingsPage, string> = {
  conta: "Quem você é no Bots e o que fica guardado.",
  aparencia: "Como o app fica na sua tela.",
  avisos: "Quando e onde os Bots chamam você.",
  fazer: "Escolha o que os Bots fazem sem te perguntar.",
  dados: `O que os Bots usam por você. Fica só neste ${HOST}; eles usam sem ver as senhas.`,
  habilidades: "O que os Bots sabem fazer além de conversar.",
  memorias: "O que os Bots lembram de você.",
  mac: `O ${HOST} onde os Bots trabalham e falam com você.`,
  computador: "Um computador só deles, para abrir sites e apps sem mexer no seu.",
  cerebros: "As IAs que os Bots usam. Cada Bot escolhe a sua no perfil.",
  uso: "O que os Bots fizeram nos últimos 30 dias.",
  atualizacoes: "O Bots se atualiza sozinho e avisa quando tiver versão nova.",
  plugins: "O que foi instalado para estender os Bots.",
};

/** The column in the advanced mode: groups, then Uso and Atualizações at the end (no title). Plugins aren't ported. */
export const PAGE_GROUPS: Array<[string, SettingsPage[]]> = [
  ["Você", ["conta", "aparencia", "avisos"]],
  ["Bots", ["fazer", "dados", "habilidades", "memorias"]],
  ["Onde rodam", ["mac", "computador", "cerebros"]],
  ["", ["uso", "atualizacoes"]],
];

/** The simple mode: seven pages, no groups. */
export const SIMPLE_PAGES: SettingsPage[] = ["conta", "aparencia", "avisos", "fazer", "dados", "memorias", "atualizacoes"];

export const ADVANCED_HELP = `Mostra as páginas técnicas: Habilidades, Este ${HOST}, Computador dos Bots, Cérebros e Uso. Nada é apagado.`;

/** Names other screens use to open a page (older ones included), as the Mac's Page(link:). */
export function pageFromLink(link: string | null | undefined): SettingsPage | null {
  if (!link) return null;
  switch (link) {
    case "Geral": case "Privacidade": case "Seu perfil": return "conta";
    case "Sistema": case `Preparar este ${HOST}`: case "Preparar este Mac": return "mac";
    case "Computador": case `Comandos no ${HOST}`: case "Comandos no Mac": case "Comandos no PC": case "Aprovações": case "Decidir por mim": return "fazer";
    case "Bots": case "Apps conectados": case "Chaves": return "habilidades";
    case "Meus dados": case "Pagamentos": case "1Password": case "Logins": return "dados";
    case "O que sabem de você": return "memorias";
    case "Cérebro": case "Motores": case "Motores disponíveis": case "Contas dos cérebros": return "cerebros";
    case "Este Mac": case "Este PC": return "mac";
  }
  const byKey = (Object.keys(PAGE_TITLE) as SettingsPage[]).find((p) => p === link);
  if (byKey) return byKey;
  return (Object.keys(PAGE_TITLE) as SettingsPage[]).find((p) => PAGE_TITLE[p] === link) ?? null;
}

// ── O que podem fazer ────────────────────────────────────────────────────────

/** The rules "in words": one per line, without a leading "- " (RulesCard.lines). */
export function policyLines(policy: string | null | undefined): string[] {
  return (policy ?? "").split("\n").map((l) => l.trim()).map((l) => (l.startsWith("- ") ? l.slice(2) : l)).filter(Boolean);
}
export const policyText = (lines: string[]) => lines.map((l) => `- ${l}`).join("\n");

/** "Pasta" rows: the folder's own name and where it is (home as ~). Windows and Mac paths. */
export function folderParts(path: string, home?: string | null): { name: string; where: string } {
  const clean = path.replace(/[\\/]+$/, "");
  const i = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  const name = i >= 0 ? clean.slice(i + 1) : clean;
  let where = i >= 0 ? clean.slice(0, i) : "";
  if (home && where.toLowerCase().startsWith(home.replace(/[\\/]+$/, "").toLowerCase())) where = "~" + where.slice(home.replace(/[\\/]+$/, "").length);
  return { name: name || clean, where };
}

export const rulesCount = (n: number) => (n === 1 ? "1 regra" : `${n} regras`);

// ── Este PC ──────────────────────────────────────────────────────────────────

export function statusTitle(o: { cloudSilent: boolean; offline: boolean; cloud: boolean; paused: boolean; running: number }): string {
  if (o.cloudSilent) return "A nuvem não responde";
  if (o.offline) return "Agente desligado";
  if (o.cloud) return o.running > 0 ? "Bots trabalhando na nuvem" : "Bots prontos na nuvem";
  if (o.paused) return "Bots pausados";
  return o.running > 0 ? "Bots trabalhando agora" : "Bots prontos";
}
export function statusDetail(o: { paused: boolean; running: number; routinesToday: number }): string {
  if (o.paused) return "Nada novo começa. O que você mandar fica na fila";
  return [o.running > 0 ? `${o.running} ${o.running === 1 ? "tarefa" : "tarefas"}` : "Nenhuma tarefa agora",
    o.routinesToday > 0 ? `${o.routinesToday} ${o.routinesToday === 1 ? "rotina" : "rotinas"} hoje` : null].filter(Boolean).join(" · ");
}

// ── Cérebros ─────────────────────────────────────────────────────────────────

/** "OpenCode · DeepSeek grátis (computador dos Bots)" → the name, and what's in parentheses (capitalised) below it. */
export function splitEngineLabel(label: string): { title: string; detail: string | null } {
  if (!label.endsWith(")")) return { title: label, detail: null };
  const open = label.lastIndexOf(" (");
  if (open < 0) return { title: label, detail: null };
  const inside = label.slice(open + 2, -1);
  return { title: label.slice(0, open), detail: inside.charAt(0).toUpperCase() + inside.slice(1) };
}
/** The brains whose program has a sign-out of its own (EngineSetup.canSignOut; Grok isn't offered on Windows). */
export const canSignOut = (id: string) => ["cli:claude", "cli:codex", "cli:opencode"].includes(id);
/** What an engine update's button fills to: the real percentage, else an estimate up to 90% (never a made-up number shown). */
export const updateFill = (real: number | undefined, secondsSince: number) =>
  (real ?? Math.floor(90 * (1 - Math.exp(-Math.max(0, secondsSince) / 25)))) / 100;

// ── Pagamentos e logins ──────────────────────────────────────────────────────

/** "a@b.com · usado há 2 dias pelo Kirk": a saved login's detail. `ago` says the relative time. */
export function loginUsedLine(l: SavedLogin, ago: (iso: string) => string): string {
  const parts = [l.user].filter(Boolean);
  if (l.usedAt) parts.push(`usado ${ago(l.usedAt)}` + (l.usedBy ? ` pelo ${l.usedBy}` : ""));
  return parts.join(" · ");
}

/**
 * botd on Windows keeps no logins or contacts yet (its vaults are the Mac's Keychain): it answers with a
 * sentence about the Mac. That case gets the Mac's own "only on the Mac" line instead of an error.
 */
export const onlyOnMac = (why: string | null | undefined) => !!why && /keychain|só no mac|de um mac|do mac/i.test(why);
export const LOGINS_ONLY_ON_MAC = "Os logins ficam no Keychain do Mac. Veja e mude em Ajustes no Mac.";
export const CONTACT_ONLY_ON_MAC = "Os dados de contato ficam no Keychain do Mac. Veja e mude em Ajustes no Mac.";

export type ContactField = "name" | "email" | "phone" | "address" | "cpf";
export const CONTACT_FIELDS: Array<{ id: ContactField; title: string; sheet: string; symbol: string }> = [
  { id: "name", title: "Nome", sheet: "Seu nome", symbol: "person.fill" },
  { id: "email", title: "E-mail", sheet: "Seu e-mail", symbol: "envelope.fill" },
  { id: "phone", title: "Telefone", sheet: "Seu telefone", symbol: "phone.fill" },
  { id: "address", title: "Endereço", sheet: "Seu endereço", symbol: "house.fill" },
  { id: "cpf", title: "CPF", sheet: "Seu CPF", symbol: "person.text.rectangle.fill" },
];

/** A contact row's value, or null when it's not saved. The CPF never whole on screen: only its end. */
export function contactShown(c: Contact, cpfEnd: string, f: ContactField, addressLine: (a: Contact["address"]) => string): string | null {
  const v = f === "name" ? c.name : f === "email" ? c.email : f === "phone" ? c.phone : f === "address" ? addressLine(c.address)
    : c.cpf ? `Termina em ${c.cpf.replace(/\D/g, "").slice(-2)}` : cpfEnd ? `Termina em ${cpfEnd}` : "";
  return v ? v : null;
}
export const whoTitle = (a: Allowed) => (a === "all" ? "Todos os Bots" : a.length === 1 ? "1 Bot" : `${a.length} Bots`);
/** "Todos os seus Bots usam sem perguntar." / "Só Kirk, Léo." / "Nenhum Bot usa." */
export function whoDetail(a: Allowed, names: Record<string, string>): string {
  if (a === "all") return "Todos os seus Bots usam sem perguntar.";
  const list = a.map((id) => names[id]).filter(Boolean).sort((x, y) => x.localeCompare(y));
  return list.length ? `Só ${list.join(", ")}.` : "Nenhum Bot usa.";
}
/** Toggling one Bot in "Quem pode pagar" / "Quem pode usar" (empty = all), in the list's own order. */
export function toggleBot(picked: string[], botId: string, order: string[]): string[] {
  const set = new Set(picked);
  if (set.has(botId)) set.delete(botId); else set.add(botId);
  return order.filter((id) => set.has(id));
}
/** The month bar: how full (0–1) and whether it's at the limit. */
export const monthFill = (month: number, perMonth: number) => ({ fill: Math.min(1, perMonth > 0 ? month / perMonth : 0), full: month >= perMonth });
/** A limit typed in reais ("60", "12,50", "1.200"): the number, or null while it isn't one. */
export function parseReais(text: string): number | null {
  const t = text.trim().replace(/^R\$\s*/, "");
  if (!t) return null;
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

// ── Chaves ───────────────────────────────────────────────────────────────────

/** ELEVENLABS_KEY from "elevenlabs key": capitals, spaces and dashes as _; "" when it isn't a name botd takes. */
export function cleanKeyName(name: string): string {
  const n = name.toUpperCase().replace(/ /g, "_").replace(/-/g, "_");
  return /^[A-Z][A-Z0-9_]{1,40}$/.test(n) ? n : "";
}

// ── Avisos › Bark ────────────────────────────────────────────────────────────

/** AES-128, -192 or -256: the key's length in bytes, plain characters only (an accented letter is two bytes). */
export function barkKeyBits(key: string): number | null {
  if (![...key].every((c) => c.charCodeAt(0) >= 0x20 && c.charCodeAt(0) < 0x7f)) return null;
  return ({ 16: 128, 24: 192, 32: 256 } as Record<number, number>)[key.length] ?? null;
}
export function barkNote(secret: string): { text: string; bad: boolean } {
  if (!secret) return { text: "Sem criptografia, o aviso diz só quem e o quê, sem o texto, porque passa pelo servidor do Bark.", bad: false };
  const bits = barkKeyBits(secret);
  return bits ? { text: `Com criptografia: o texto vai junto, cifrado. No Bark, em Criptografia, use AES-${bits}-CBC com a mesma chave.`, bad: false }
    : { text: "A chave precisa ter 16, 24 ou 32 letras e números, sem acentos nem espaços.", bad: true };
}

// ── Atualizações ─────────────────────────────────────────────────────────────

/** "3 novidades · 2 correções" (ReleaseHistory.count). */
export function releaseCount(items: number, fixes: number): string {
  const a = items ? `${items} ${items === 1 ? "novidade" : "novidades"}` : null;
  const b = fixes ? `${fixes} ${fixes === 1 ? "correção" : "correções"}` : null;
  return [a, b].filter(Boolean).join(" · ");
}

// ── Apps que leem seus Bots ──────────────────────────────────────────────────

export const appKeyUsedLine = (lastUsed: string | null | undefined, ago: (iso: string) => string) =>
  lastUsed ? `Só leitura · último uso ${ago(lastUsed)}` : "Só leitura · ainda não usada";

// ── a call's voices (Call.swift CallSession.about, preview, CallSettings.speedName) ──

/** A few words on each voice, under its name in the list. */
export function voiceAbout(id: string): string {
  if (id === "pf_dora" || id.startsWith("pf_") || id.startsWith("af_")) return "Feminina · Kokoro";
  if (id.startsWith("pm_") || id.startsWith("am_")) return "Masculina · Kokoro";
  return "";
}
/** "Oi, Alex, eu sou o Kirk. É assim que eu vou falar com você." (your first name, the call's Bot). */
export function voicePreviewText(myName: string, botName: string | null | undefined): string {
  const me = myName.trim().split(/\s+/)[0] ?? "";
  return `Oi${me ? `, ${me}` : ""}, eu sou o ${botName || "seu Bot"}. É assim que eu vou falar com você.`;
}
/** "1x", "0,8x", "1,2x". */
export const speedName = (x: number) => (x === 1 ? "1x" : `${x.toFixed(1).replace(".", ",")}x`);
