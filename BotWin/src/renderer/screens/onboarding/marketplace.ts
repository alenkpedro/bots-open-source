// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A Bot from the public marketplace (x.ai/bot/marketplace/bots/<slug>), turned into a BotTemplate
// (port of BotMac/Sources/MarketplaceImport.swift). Reads only the public page, as a browser shows
// it: its name, what it does, the facts it starts with (memories), its skills (name and when to use),
// and, as part of its job, the routines and apps it's meant for. Nothing else is taken, and nothing
// is sent anywhere but that one page. The GET runs in the main process (web:get) to avoid CORS.
import { native } from "../../lib/native.ts";
import type { BotTemplate } from "../../lib/models.ts";

export class MarketplaceFailure extends Error {}

/** Accepts "x.ai/bot/marketplace/bots/pg", with or without https, query or trailing slash. */
export function pageURL(text: string): string | null {
  let s = text.trim();
  if (!s.includes("://")) s = "https://" + s;
  let url: URL;
  try { url = new URL(s); } catch { return null; }
  const host = url.hostname.toLowerCase();
  if (host !== "x.ai" && host !== "www.x.ai") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 4 || parts[0] !== "bot" || parts[1] !== "marketplace" || parts[2] !== "bots" || !/^[A-Za-z0-9_-]{1,80}$/.test(parts[3])) return null;
  return `https://x.ai/bot/marketplace/bots/${parts[3]}`;
}

export async function fetchTemplate(text: string): Promise<BotTemplate> {
  const url = pageURL(text);
  if (!url) throw new MarketplaceFailure("Esse link não é de um Bot compartilhado. Para importar arquivos .bots, use Escolher arquivos.");
  let res: { status: number; text: string };
  try { res = await native.call<{ status: number; text: string }>("web:get", url); } catch { throw new MarketplaceFailure("Não achei esse Bot pelo link."); }
  if (res.status !== 200 || typeof res.text !== "string") throw new MarketplaceFailure("Não achei esse Bot pelo link.");
  return templateFromPage(res.text, url.split("/").pop()!);
}

// ── reading the page ──────────────────────────────────────────────────────

type Item = { name?: string; description?: string; content?: string; summary?: string };
type Page = { name: string; description?: string; categories?: string[]; instructions?: string; memories?: Item[]; skills?: Item[]; routines?: Item[]; integrations?: Item[] };

export function templateFromPage(html: string, slug: string): BotTemplate {
  const flight = flightData(html);
  const page = templateObject(flight);
  if (!page) {
    // An older or simpler page: at least the name and the summary.
    const name = meta(html, { property: "og:title" })?.split(" · ")[0];
    if (!name) throw new MarketplaceFailure("Não deu para ler esse Bot pelo link.");
    return { format: "bots-template", version: 1, name, label: null, description: meta(html, { name: "description" }) ?? "", avatarSeed: `mkt-${slug}`, skills: [] };
  }
  const text = (s: unknown) => resolve(typeof s === "string" ? s : "", flight).trim();

  const job = [text(page.description)];
  if (text(page.instructions)) job.push(text(page.instructions));
  const routines = (page.routines ?? []).flatMap((r) => {
    const n = text(r.name), s = text(r.summary ?? r.description);
    return n ? [s ? `- ${n}: ${s}` : `- ${n}`] : [];
  });
  if (routines.length) job.push("Rotinas para combinar com a pessoa:\n" + routines.join("\n"));
  const apps = (page.integrations ?? []).flatMap((i) => {
    const n = text(i.name), d = text(i.description);
    return n ? [d ? `- ${n}: ${d}` : `- ${n}`] : [];
  });
  if (apps.length) job.push("Aplicativos que ajudam (se estiverem conectados):\n" + apps.join("\n"));

  const used = new Set<string>();
  const skills = (page.skills ?? []).flatMap((s) => {
    const name = text(s.name);
    if (!name) return [];
    let skillSlug = slugify(`${slug}-${name}`).slice(0, 40);
    while (used.has(skillSlug)) skillSlug += "-2";
    used.add(skillSlug);
    const when = text(s.description), body = text(s.content);
    return [{ name, slug: skillSlug, whenToUse: when, instructions: body || when }];
  });
  const memories = (page.memories ?? []).map((m) => text(m.description ?? m.content)).filter(Boolean).flatMap((m) => pieces(m));
  const label = (page.categories ?? []).find((c) => !c.toLowerCase().startsWith("from ")) ?? null;

  return {
    format: "bots-template", version: 1, name: String(page.name), label, description: job.filter(Boolean).join("\n\n"),
    avatarSeed: `mkt-${slug}`, skills, ...(memories.length ? { memories } : {}),
  };
}

/** The page's data stream (Next.js sends it as `self.__next_f.push([1,"…"])` chunks). */
export function flightData(html: string): string {
  const re = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
  let out = "";
  for (const m of html.matchAll(re)) {
    try { out += JSON.parse(`"${m[1]}"`) as string; } catch { /* skip a chunk that isn't a JSON string */ }
  }
  return out;
}

/** The `"template":{…}` object in the stream. */
export function templateObject(flight: string): Page | null {
  const at = flight.indexOf('"template":{');
  if (at < 0) return null;
  const start = at + '"template":'.length;
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < flight.length; i++) {
    const c = flight[i];
    if (inString) {
      if (escaped) escaped = false; else if (c === "\\") escaped = true; else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        try {
          const p = JSON.parse(flight.slice(start, i + 1)) as Page;
          return p && typeof p.name === "string" ? p : null;
        } catch { return null; }
      }
    }
  }
  return null;
}

/**
 * Long texts come as a reference ("$42") to a text chunk elsewhere in the stream ("42:T49a,…",
 * the length in UTF-8 bytes, in hex).
 */
export function resolve(value: string, flight: string): string {
  if (!/^\$[0-9a-f]+$/.test(value)) return value;
  const id = value.slice(1);
  const m = new RegExp(`(?<![0-9a-f])${id}:T([0-9a-f]+),`).exec(flight);
  if (!m) return "";
  const length = parseInt(m[1], 16);
  if (!Number.isFinite(length)) return "";
  const rest = flight.slice(m.index + m[0].length);
  // Only the first `length` bytes matter: encode a prefix that's surely long enough (≥ 1 char/byte).
  const bytes = new TextEncoder().encode(rest.slice(0, length));
  return new TextDecoder().decode(bytes.subarray(0, length));
}

export function meta(html: string, key: { property?: string; name?: string }): string | null {
  const attr = key.property != null ? `property="${key.property}"` : `name="${key.name ?? ""}"`;
  const needle = `<meta ${attr} content="`;
  const at = html.indexOf(needle);
  if (at < 0) return null;
  const rest = html.slice(at + needle.length);
  const end = rest.indexOf('"');
  if (end < 0) return null;
  return rest.slice(0, end)
    .replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">");
}

/** A memory holds at most 500 characters: longer ones are split between sentences. */
export function pieces(text: string, max = 500): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let current = "";
  const sentences = typeof Intl !== "undefined" && "Segmenter" in Intl
    ? [...new Intl.Segmenter("pt-BR", { granularity: "sentence" }).segment(text)].map((s) => s.segment)
    : text.split(/(?<=[.!?])\s+/);
  for (const raw of sentences) {
    let sentence = raw.trim();
    if (!sentence) continue;
    if (sentence.length > max) sentence = sentence.slice(0, max - 1) + "…";
    if (current.length + sentence.length + 1 > max) { if (current) out.push(current); current = sentence; }
    else current = current ? current + " " + sentence : sentence;
  }
  if (current) out.push(current);
  return out;
}

export function slugify(s: string): string {
  const folded = s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const dashed = [...folded].map((c) => (/[\p{L}\p{N}]/u.test(c) ? c : "-")).join("");
  const slug = dashed.split("-").filter(Boolean).join("-").slice(0, 40);
  return slug || "skill";
}
