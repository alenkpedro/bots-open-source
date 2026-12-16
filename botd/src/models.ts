// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Switchable models. A model id is "provider/model" (e.g. "xai/grok-4.7").
// Keys come from the environment or the system's credential store (service "botclone.<provider>":
// the Keychain on the Mac, Credential Manager on Windows), never from the data store.

import { systemSecret } from "./platform.ts";
import type { LanguageModel } from "ai";
import { createXai } from "@ai-sdk/xai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { savedKeys } from "./keys.ts";

export type ProviderId = "xai" | "anthropic" | "openai" | "openrouter";

export const PROVIDERS: Record<ProviderId, { env: string; defaultModel: string; label: string }> = {
  xai: { env: "XAI_API_KEY", defaultModel: "grok-4.7", label: "xAI" },
  anthropic: { env: "ANTHROPIC_API_KEY", defaultModel: "claude-sonnet-5-5", label: "Anthropic" },
  openai: { env: "OPENAI_API_KEY", defaultModel: "gpt-5.6", label: "OpenAI" },
  // Hundreds of models with one key (Pessoa3, 26/10): its own router picks unless the Bot names one.
  openrouter: { env: "OPENROUTER_API_KEY", defaultModel: "openrouter/auto", label: "OpenRouter" },
};
const ORDER: ProviderId[] = ["xai", "anthropic", "openai", "openrouter"];
export const OPENROUTER_URL = "https://openrouter.ai/api/v1";

const keyCache = new Map<ProviderId, string | null>();

export function apiKey(p: ProviderId): string | null {
  if (keyCache.has(p)) return keyCache.get(p)!;
  let key: string | null = process.env[PROVIDERS[p].env] || null;
  if (!key) key = systemSecret(`botclone.${p}`);
  // A key put in Ajustes › Chaves (keys.ts) counts too: it only reached the Bots' commands, never their brain.
  if (!key) { try { key = savedKeys()[PROVIDERS[p].env] || null; } catch { key = null; } }
  keyCache.set(p, key);
  return key;
}

export function forgetKeys() { keyCache.clear(); }

export function availableProviders(): ProviderId[] { return ORDER.filter((p) => apiKey(p)); }

/** Resolves "auto" / "provider" / "provider/model" into a concrete id, or null when no key is set (scripted mode). */
export function resolveModelId(wanted: string | null | undefined): string | null {
  const want = wanted && wanted !== "auto" ? wanted : null;
  if (want) {
    const [p, m] = want.split("/") as [ProviderId, string | undefined];
    if (p in PROVIDERS && apiKey(p)) return `${p}/${m || PROVIDERS[p].defaultModel}`;
  }
  const first = availableProviders()[0];
  return first ? `${first}/${PROVIDERS[first].defaultModel}` : null;
}

export function languageModel(id: string): LanguageModel {
  const [p, ...rest] = id.split("/");
  const model = rest.join("/");
  const key = apiKey(p as ProviderId);
  if (!key) throw new Error(`No API key for ${p}`);
  switch (p as ProviderId) {
    case "xai": return createXai({ apiKey: key })(model);
    case "anthropic": return createAnthropic({ apiKey: key })(model);
    case "openai": return createOpenAI({ apiKey: key })(model);
    case "openrouter": return createOpenAICompatible({ name: "openrouter", baseURL: OPENROUTER_URL, apiKey: key,
      headers: { "HTTP-Referer": "https://updates.example.invalid", "X-Title": "Bots" } })(model);
    default: throw new Error(`Unknown provider ${p}`);
  }
}

let routerModels: { at: number; list: Array<{ id: string; label: string }> } | null = null;
/** OpenRouter's models (its public list), for the app's Modelo picker; kept an hour, none when it can't be read. */
export async function openRouterModels(): Promise<Array<{ id: string; label: string }>> {
  if (routerModels && Date.now() - routerModels.at < 3_600_000) return routerModels.list;
  try {
    const res = await fetch(`${OPENROUTER_URL}/models`, { signal: AbortSignal.timeout(4000) });
    const body = await res.json() as { data?: Array<{ id?: unknown; name?: unknown }> };
    const list = (body.data ?? []).filter((m) => typeof m.id === "string" && m.id)
      .map((m) => ({ id: String(m.id), label: typeof m.name === "string" && m.name ? m.name : String(m.id) })).slice(0, 400);
    routerModels = { at: Date.now(), list };
    return list;
  } catch { return routerModels?.list ?? []; }
}
