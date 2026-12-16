// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// X search: what people are posting on X, through xAI's own X search tool (needs your xAI API
// key: XAI_API_KEY or the Keychain item "botclone.xai"). Without a key, the Bot is told why.

import { generateText } from "ai";
import { createXai, xaiTools } from "@ai-sdk/xai";
import { apiKey, PROVIDERS } from "./models.ts";

export const SOURCES_RULE =
  "Links: put each link on the words of the sentence it supports, as a markdown link " +
  "(e.g. \"o [KaBuM!](url) tem por R$ 1.996\", \"[Miami no Skyscanner](url), a partir de R$ 2.311\"); the app shows the site's icon before it. " +
  "Never write a \"Fonte:\", \"Fontes:\" or \"Sources:\" line, and never a list of links at the end, even if you did so earlier in this conversation. " +
  "Only send a link you opened or got from a search in this task, never one you guessed or remember; links that lead nowhere are taken out of your answer.";

export async function xSearch(query: string, opts: { fromDate?: string; toDate?: string; handles?: string[] } = {}, signal?: AbortSignal): Promise<string> {
  const key = apiKey("xai");
  if (!key) {
    return "X search isn't set up: it needs the user's xAI API key (Keychain item 'botclone.xai' or XAI_API_KEY). " +
      "Tell the user that, and use web search instead if it helps.";
  }
  const model = createXai({ apiKey: key }).responses(process.env.BOTD_XSEARCH_MODEL ?? PROVIDERS.xai.defaultModel);
  const result = await generateText({
    model,
    tools: { x_search: xaiTools.xSearch({ fromDate: opts.fromDate, toDate: opts.toDate, allowedXHandles: opts.handles?.length ? opts.handles : undefined }) },
    prompt: `Search X for: ${query}\nSummarize what people are saying in a few lines, then list the posts you used as markdown links: [@author: short quote](url).`,
    abortSignal: signal,
  });
  const links = (result.sources ?? []).flatMap((s) => (s.sourceType === "url" ? [`- ${s.url}`] : []));
  return [result.text.trim(), links.length ? `\nSources:\n${links.join("\n")}` : ""].join("").slice(0, 12_000);
}
