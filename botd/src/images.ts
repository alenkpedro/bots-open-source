// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Pictures made by Nano Banana, Google's image models on the Gemini API, operated by the Bot (Alex, 14/11: "como o
// Voyager faz"). The Bot writes the brief and picks fast or pro; botd calls the API with the user's own key
// (GEMINI_API_KEY in Ajustes › Chaves, keys.ts: the provider bills them directly), saves the picture in the Bot's
// workspace (imagens/) and sends it to the chat. References (pictures from the chat or the workspace) let it edit a
// photo or keep a character the same.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, isAbsolute, join, resolve } from "node:path";
import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { savedKeys, requestKey } from "./keys.ts";

export const IMAGE_KEY = "GEMINI_API_KEY";
const API = "https://generativelanguage.googleapis.com/v1beta";

/** In the order they're tried: the names Google gives these models have changed, so botd asks the API which ones the
 *  key sees and takes the first here. fast = Nano Banana 2 / 2.1, pro = Nano Banana Pro (text, logos, complex briefs). */
export const MODELS: Record<Quality, string[]> = {
  fast: ["gemini-nano-banana-2.1", "gemini-3.1-flash-image", "gemini-3.1-flash-image-preview", "gemini-2.5-flash-image", "gemini-2.5-flash-image-preview"],
  pro: ["gemini-3-pro-image", "gemini-3-pro-image-preview"],
};
export type Quality = "fast" | "pro";
export const ASPECTS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] as const;
export const SIZES = ["1K", "2K", "4K"] as const;
const MAX_REFS = 6, MAX_REF_BYTES = 7 * 1024 * 1024;
const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".heic": "image/heic", ".heif": "image/heif" };
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

/** The models the key can use, cached for the session (the list barely changes). */
let seen: { key: string; names: Set<string> } | null = null;
export async function availableModels(key: string, fetchFn: Fetch): Promise<Set<string>> {
  if (seen?.key === key) return seen.names;
  const names = new Set<string>();
  let page = "";
  for (let i = 0; i < 5; i++) {
    const r = await fetchFn(`${API}/models?pageSize=200${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`, { headers: { "x-goog-api-key": key } });
    if (!r.ok) throw new ImageError(r.status, await r.text().catch(() => ""));
    const body = await r.json() as { models?: Array<{ name?: string }>; nextPageToken?: string };
    for (const m of body.models ?? []) if (m.name) names.add(m.name.replace(/^models\//, ""));
    if (!body.nextPageToken) break;
    page = body.nextPageToken;
  }
  seen = { key, names };
  return names;
}
export function forgetModels() { seen = null; }

/** The first model of that quality the key can use; pro falls back to fast (and the other way) rather than failing. */
export function pickModel(quality: Quality, available: Set<string>): string | null {
  const other: Quality = quality === "pro" ? "fast" : "pro";
  return MODELS[quality].find((m) => available.has(m)) ?? MODELS[other].find((m) => available.has(m)) ?? null;
}

export class ImageError extends Error {
  status: number;
  detail: string;
  constructor(status: number, detail: string) { super(`Gemini ${status}`); this.status = status; this.detail = detail; }
}

/** What the API's error means, said to the Bot in a line it can pass on. */
export function explain(e: unknown): string {
  if (!(e instanceof ImageError)) return `Não consegui gerar a imagem: ${(e as Error)?.message ?? e}.`;
  if (e.status === 400 && /api key/i.test(e.detail)) return "A chave do Gemini não foi aceita. Peça uma nova com request_key (GEMINI_API_KEY).";
  if (e.status === 401 || e.status === 403) return "A chave do Gemini não tem acesso a esse modelo (ou a geração de imagens não está liberada na conta). Diga isso à pessoa.";
  if (e.status === 429) return "O Gemini disse que o limite de uso da chave acabou por agora (ou que a conta precisa de faturamento ativo). Diga isso à pessoa e tente mais tarde.";
  if (e.status >= 500) return "O Gemini está fora do ar agora. Tente de novo em instantes.";
  return `O Gemini recusou o pedido (${e.status}): ${e.detail.slice(0, 200)}`;
}

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "imagem";

/** A reference as the Bot wrote it: relative to its workspace, or a path on this computer (a file you attached). */
export function readReference(path: string, workspace: string): { mime: string; data: string } | string {
  const full = isAbsolute(path) ? path : resolve(join(workspace, path));
  const mime = MIME[extname(full).toLowerCase()];
  if (!mime) return `${path} não é uma imagem (png, jpg, webp ou heic).`;
  if (!existsSync(full)) return `Não achei ${path}.`;
  if (statSync(full).size > MAX_REF_BYTES) return `${path} é grande demais para referência (máximo 7 MB).`;
  return { mime, data: readFileSync(full).toString("base64") };
}

export async function makeImage(store: DataLayer, run: Run, bot: Bot, workspace: string,
  input: { prompt?: unknown; quality?: unknown; aspect_ratio?: unknown; size?: unknown; references?: unknown; file_name?: unknown },
  deps: { fetch?: Fetch; keys?: () => Record<string, string> } = {}): Promise<string> {
  const prompt = String(input.prompt ?? "").trim().slice(0, 4000);
  if (!prompt) return "make_image needs a prompt: what the picture shows, in detail.";
  const keys = (deps.keys ?? savedKeys)();
  const key = keys[IMAGE_KEY];
  if (!key) {
    requestKey(store, run, bot, {
      name: IMAGE_KEY, why: "Para gerar imagens com o Nano Banana (Google). A cobrança vai direto na sua conta do Google.",
      hint: "Crie em aistudio.google.com/apikey (Get API key) e cole aqui.",
    }, keys);
    return `Asked the user for ${IMAGE_KEY} on a safe card (it stays on the Mac). End your turn now; when it's saved you'll be told: then call make_image again.`;
  }
  const fetchFn = deps.fetch ?? (globalThis.fetch as unknown as Fetch);
  const refs = Array.isArray(input.references) ? input.references.map(String).slice(0, MAX_REFS) : [];
  const parts: Array<Record<string, unknown>> = [{ text: prompt }];
  for (const r of refs) {
    const ref = readReference(r, workspace);
    if (typeof ref === "string") return ref;
    parts.push({ inline_data: { mime_type: ref.mime, data: ref.data } });
  }
  const quality: Quality = input.quality === "pro" ? "pro" : "fast";
  const aspect = (ASPECTS as readonly string[]).includes(String(input.aspect_ratio)) ? String(input.aspect_ratio) : undefined;
  const size = (SIZES as readonly string[]).includes(String(input.size)) ? String(input.size) : undefined;
  let model: string | null;
  try { model = pickModel(quality, await availableModels(key, fetchFn)); } catch (e) { return explain(e); }
  if (!model) return "Essa chave do Gemini não enxerga nenhum modelo de imagem (Nano Banana). Diga isso à pessoa: talvez a conta precise liberar a geração de imagens.";

  let image: { mime: string; data: string } | undefined;
  let said = "";
  try {
    const r = await fetchFn(`${API}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { responseModalities: ["TEXT", "IMAGE"], ...(aspect || size ? { imageConfig: { ...(aspect ? { aspectRatio: aspect } : {}), ...(size ? { imageSize: size } : {}) } } : {}) },
      }),
    });
    if (!r.ok) throw new ImageError(r.status, await r.text().catch(() => ""));
    const body = await r.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string; inlineData?: { mimeType?: string; data?: string }; inline_data?: { mime_type?: string; data?: string } }> }; finishReason?: string }>; promptFeedback?: { blockReason?: string } };
    if (body.promptFeedback?.blockReason) return `O Gemini recusou esse pedido (${body.promptFeedback.blockReason}). Reescreva sem o que pode ter barrado e tente de novo.`;
    for (const p of body.candidates?.[0]?.content?.parts ?? []) {
      const inline = p.inlineData ?? (p.inline_data ? { mimeType: p.inline_data.mime_type, data: p.inline_data.data } : undefined);
      if (inline?.data && !image) image = { mime: inline.mimeType ?? "image/png", data: inline.data };
      else if (p.text) said += p.text;
    }
    if (!image) return `O Gemini não devolveu imagem${said ? `, só este texto: "${said.slice(0, 300)}"` : ""}. Ajuste o pedido e tente de novo.`;
  } catch (e) { return explain(e); }

  const day = new Date().toISOString().slice(0, 10);
  const dir = join(workspace, "imagens");
  mkdirSync(dir, { recursive: true });
  const base = `${slug(String(input.file_name ?? "") || prompt)}-${day}`;
  const ext = EXT[image.mime] ?? "png";
  let n = 1, name = `imagens/${base}.${ext}`;
  while (existsSync(join(workspace, name))) name = `imagens/${base}-${++n}.${ext}`;
  const path = join(workspace, name);
  writeFileSync(path, Buffer.from(image.data, "base64"));
  const size_bytes = statSync(path).size;
  const msg = store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "file", body: name,
    payload: {}, status: "done", client_id: null,
  } as never) as Message;
  const file = store.insert("files", {
    bot_id: bot.id, conversation_id: run.conversation_id, message_id: msg.id, origin: "bot_output",
    name, mime: image.mime, size_bytes, local_path: path,
  } as never) as { id: string };
  store.update("messages", msg.id, { payload: { file_id: file.id, name, mime: image.mime, size_bytes, generated: { model, quality } } });
  return `Sent ${name} to the chat (${model}). It's in your workspace at ${name}: pass it in references to change it. Now say in one line what you made; don't describe the picture at length.`;
}
