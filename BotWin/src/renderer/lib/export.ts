// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Conversation exports (.md), Bot templates (.bots) and links: AppModel.markdown(of:),
// template(of:) and link(to:) (spec/screens-3.md §21, §23).
import { useApp, myName } from "./store.ts";
import type { BotTemplate, MessageRow } from "./models.ts";
import { title, mainThread, replies, file, thread } from "./derive.ts";
import { snake } from "./models.ts";
import { safeName } from "./text.ts";
import { native } from "./native.ts";

export const conversationLink = (id: string) => `bots-app://conversa/${id}`;

/** A chart message as a Markdown table (AppModel.chartTable). */
export function chartTable(m: MessageRow): string {
  const chart = m.payload?.chart as { labels?: string[]; series?: Array<{ name: string; values: number[] }> } | undefined;
  if (!chart?.labels?.length) return m.body;
  const series = chart.series ?? [];
  const head = `| | ${series.map((s) => s.name).join(" | ")} |`;
  const sep = `|---|${series.map(() => "---").join("|")}|`;
  const rows = chart.labels.map((l, i) => `| ${l} | ${series.map((s) => s.values[i] ?? "").join(" | ")} |`);
  return [m.body, "", head, sep, ...rows].join("\n");
}

/** Something to read: text or an attachment (a reply that never got its text has neither). */
export function readable(m: MessageRow): boolean {
  const s = useApp.getState();
  return !!m.body.trim() || (m.kind === "file" && !!file(s, m)) || !!(m.payload?.attachments as unknown[] | undefined)?.length;
}

/** The line that opens a thread between two Bots points there instead of repeating it. In a Bot's own chat
 *  it carried the other Bot's name over this Bot's own answer, and the same words came out three times
 *  (AppModel.markdown, Pessoa1 22/10). */
function pairLine(m: MessageRow): string {
  const s = useApp.getState();
  const sent = m.payload?.direction === "out";
  const otherId = sent ? snake(m.payload, "to_bot_id") as string | undefined : m.author_bot_id;
  const other = (otherId && s.bots[otherId]?.name) || "outro Bot";
  const pc = s.conversations[String(snake(m.payload, "pair_conversation_id"))];
  const pair = pc ? `Entre Bots - ${title(s, pc)}` : "Entre Bots";
  const count = typeof m.payload?.count === "number" ? m.payload.count : 1;
  return sent ? `_Mandou mensagem para ${other} (a conversa está em “${pair}”)_`
    : `_${count === 1 ? "1 mensagem" : `${count} mensagens`} com ${other} (a conversa está em “${pair}”)_`;
}

function line(m: MessageRow): string {
  const s = useApp.getState();
  const who = m.author_kind === "user" ? myName(s) : m.author_kind === "bot" ? s.bots[m.author_bot_id ?? ""]?.name ?? "Bot" : "Sistema";
  const when = new Date(m.created_at).toLocaleString("pt-BR");
  let body = m.body;
  if (m.kind === "chart") body = chartTable(m);
  if (m.kind === "file") body = `📎 ${m.body}${file(s, m)?.local_path ? ` (${file(s, m)!.local_path})` : ""}`;
  if (m.kind === "widget") body = `${m.body} (widget)`;
  const atts = (m.payload?.attachments as Array<{ name: string }> | undefined)?.map((a) => `📎 ${a.name}`).join("\n");
  return `**${who}** · ${when}\n\n${[body, atts].filter(Boolean).join("\n")}`;
}

/** `diagnosis`: also every turn of the Bots in this chat and the app's notices, for finding out why a Bot stopped. */
export function markdown(convId: string, diagnosis = false): string {
  const s = useApp.getState();
  const c = s.conversations[convId];
  if (!c) return "";
  const parts = [`# ${title(s, c)}`, ""];
  for (const m of mainThread(s, convId)) {
    if (m.author_kind === "user" && m.payload?.answers_question_id) continue;
    if (m.kind === "handoff" && snake(m.payload, "pair_conversation_id") != null) { parts.push(pairLine(m), ""); continue; }
    if (!readable(m)) continue;
    parts.push(line(m), "");
    for (const r of replies(s, m.id)) parts.push(`> ${line(r).replace(/\n/g, "\n> ")}`, "");
  }
  if (diagnosis) parts.push(diagnosisOf(convId));
  return parts.join("\n");
}

let appVersion = "?";
void native.app.version().then((v) => { appVersion = v; }).catch(() => {});
/**
 * For finding out why a Bot stopped (AppModel.diagnosis): every turn in this chat (who, which
 * brain, how long, how it ended, the error), the app's notices (errors, "parei", the reserve brain).
 */
export function diagnosisOf(convId: string): string {
  const s = useApp.getState();
  const t = (iso: string) => new Date(iso).toLocaleString("pt-BR");
  const conn = s.connection.kind === "offline" ? `offline (${s.connection.message})` : s.connection.kind;
  let out = `---\n\n## Diagnóstico\n\n- App ${appVersion} · agente: ${s.health?.model ?? "desligado"} · conexão: ${conn}\n`;
  const msgs = thread(s, convId);
  const mine = Object.values(s.runs).filter((r) => r.conversation_id === convId).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  if (!mine.length) out += "- Nenhuma vez registrada neste app (as mais antigas não ficam guardadas).\n";
  for (const r of mine.slice(-80)) {
    const bot = s.bots[r.bot_id]?.name ?? "Bot";
    const took = r.started_at && r.finished_at ? `${Math.round((Date.parse(r.finished_at) - Date.parse(r.started_at)) / 1000)} s` : "—";
    const steps = msgs.find((m) => m.payload?.steps != null && snake(m.payload, "run_id") === r.id);
    const exit = typeof steps?.payload?.exit === "string" ? steps.payload.exit : null;
    const count = Array.isArray(steps?.payload?.steps) ? (steps!.payload.steps as unknown[]).length : null;
    const trigger = r.trigger_message_id ? s.messages[r.trigger_message_id] : undefined;
    const why = trigger ? (trigger.author_kind === "user" ? "sua mensagem" : snake(trigger.payload, "routine_id") != null ? "rotina" : trigger.kind === "handoff" ? "outro Bot" : trigger.payload?.board != null ? "quadro da equipe" : trigger.author_kind)
      : r.intro ? "apresentação" : "—";
    out += `- ${t(r.created_at)} · ${bot} · ${r.engine ?? r.model} · ${r.status} · ${took} · por: ${why}`;
    if (count != null) out += ` · ${count} passos`;
    if (exit) out += ` · motor ${exit}`;
    if (r.error) out += `\n  erro: ${r.error.replace(/\n/g, " ").slice(0, 400)}`;
    out += "\n";
  }
  const notices = msgs.filter((m) => m.kind === "status" && m.payload?.steps == null);
  if (notices.length) {
    out += "\n### Avisos no chat\n\n";
    for (const m of notices.slice(-60)) {
      out += `- ${t(m.created_at)} · ${m.status === "error" ? "erro" : "aviso"} · ${m.body.replace(/\n/g, " ").slice(0, 300)}`;
      if (typeof m.payload?.error === "string") out += ` (${m.payload.error.slice(0, 200)})`;
      out += "\n";
    }
  }
  return out;
}

/** Writes the conversation as a .md file in the temp folder and returns its path. */
export async function markdownFile(convId: string, diagnosis = false): Promise<string> {
  const s = useApp.getState();
  const c = s.conversations[convId];
  const path = await native.files.tempPath(`${safeName(c ? title(s, c) : "Conversa")}${diagnosis ? " (diagnóstico)" : ""}.md`);
  await native.files.writeText(path, markdown(convId, diagnosis));
  return path;
}

export function template(botId: string): BotTemplate {
  const s = useApp.getState();
  const b = s.bots[botId];
  const skills = Object.values(s.skills).filter((k) => k.bot_id === botId && k.status === "active")
    .map((k) => ({ name: k.name, slug: k.slug, whenToUse: k.when_to_use, instructions: k.instructions }));
  return { format: "bots-template", version: 1, name: b.name, label: b.label, description: b.description, avatarSeed: b.avatar_seed, avatarUrl: b.avatar_url, skills,
    model: portableBrain(b.model) };
}
/** The Bot's file with only the skills you picked ("Exportar habilidades": "Nome · 3 habilidades.bots"). */
export function skillsTemplate(botId: string, skillIds: string[]): BotTemplate {
  const t = template(botId);
  const s = useApp.getState();
  t.skills = skillIds.map((id) => s.skills[id]).filter(Boolean).sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((k) => ({ name: k.name, slug: k.slug, whenToUse: k.when_to_use, instructions: k.instructions }));
  return t;
}
/** A brain choice without the account each part may name ("…~conta"): accounts are this computer's own (BotTemplate.portableBrain). */
export function portableBrain(model: string | null | undefined): string | null {
  if (!model || model.length > 300) return null;
  const parts = model.split("|").map((p) => { const t = p.lastIndexOf("~"); return t >= 0 ? p.slice(0, t) : p; }).filter((p) => p && !/\s/.test(p));
  return parts.length ? parts.join("|") : null;
}
/** A .bots file is at most 5 MB (checked before it's read whole). */
export const TEMPLATE_MAX_BYTES = 5 * 1024 * 1024;
export class TemplateInvalid extends Error {}

/** Pretty JSON with sorted keys, like the Mac's JSONEncoder(.sortedKeys, .prettyPrinted). */
export function templateJSON(t: BotTemplate): string {
  const sort = (v: unknown): unknown => Array.isArray(v) ? v.map(sort) : v && typeof v === "object"
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])])) : v;
  return JSON.stringify(sort(t), null, 2);
}

const NOT_TEMPLATE = "Esse arquivo não é um modelo de Bot.";
/**
 * The one check of a .bots (Importar, a dropped file, the marketplace, saved versions): every field
 * the import reads, with its type, before anything is written. Throws "não é um modelo de Bot".
 */
export function checkTemplate(raw: unknown): BotTemplate {
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  const optStr = (v: unknown) => v == null || typeof v === "string";
  const fail = (): never => { throw new Error(NOT_TEMPLATE); };
  if (!isObj(raw) || raw.format !== "bots-template" || typeof raw.name !== "string" || !raw.name.trim()) fail();
  const o = raw as Record<string, unknown>;
  if (!optStr(o.label) || !optStr(o.description) || !optStr(o.avatarSeed) || !optStr(o.avatarUrl)) fail();
  const skills: unknown = o.skills ?? [], memories: unknown = o.memories ?? [];
  if (!Array.isArray(skills) || !Array.isArray(memories) || !memories.every((m) => typeof m === "string")) return fail();
  const okSkill = (k: unknown) => isObj(k) && typeof k.name === "string" && typeof k.slug === "string" && !!k.slug.trim()
    && typeof k.instructions === "string" && optStr(k.whenToUse);
  if (!(skills as unknown[]).every(okSkill)) fail();
  if (!optStr(o.model)) fail();
  // Checked before anything is written (BotTemplate.validated): what would be refused halfway is refused here.
  const list = skills as Array<Record<string, string>>;
  if (list.length > 50) throw new TemplateInvalid(`O modelo traz ${list.length} habilidades; o limite é 50.`);
  for (const k of list) {
    const slug = k.slug.trim();
    if (!k.name.trim() || !slug || /\s/.test(slug) || slug.startsWith("/") || !k.instructions.trim()) {
      throw new TemplateInvalid(`Uma habilidade do modelo está incompleta (“${k.name || k.slug}”): precisa de nome, /atalho sem espaços e instruções.`);
    }
  }
  const url = (o.avatarUrl as string | null | undefined) ?? null;
  const seed = (o.avatarSeed as string | undefined) ?? "";
  return {
    format: "bots-template", version: 1, name: (o.name as string).trim(), label: (o.label as string | null | undefined) ?? null,
    description: (o.description as string | undefined) ?? "", avatarSeed: !seed || seed.length > 80 ? "m:0:0" : seed,
    avatarUrl: url && (url.startsWith("data:image/") || url.startsWith("https://")) && url.length < 400_000 ? url : null,
    skills: list.map((k) => ({ name: k.name, slug: k.slug.trim(), whenToUse: k.whenToUse ?? "", instructions: k.instructions })),
    ...(memories.length ? { memories: memories as string[] } : {}),
    model: portableBrain(o.model as string | null | undefined),
  };
}
export function parseTemplate(text: string): BotTemplate {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error(NOT_TEMPLATE); }
  return checkTemplate(raw);
}
