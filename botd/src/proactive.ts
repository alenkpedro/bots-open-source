// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// O Bot principal oferece tarefas (Grok Bot, Alex 27/10): uma vez por dia, às 9h no seu fuso, ele olha
// e-mail, agenda, rotinas e conversas e oferece até 3 coisas que pode fazer por você, num cartão com as
// opções. Só oferece: nada é feito antes da sua resposta. Gasta IA todo dia, por isso fica desligado até
// você ligar em Ajustes (auto_review_rules.proactive). Sem nada que valha, ele não diz nada; e se a oferta
// de ontem ficou sem resposta, não oferece de novo até você falar com ele.
import type { DataLayer, Message, Run } from "./store.ts";
import { primaryBot } from "./store.ts";
import { directConversation, SILENT } from "./team.ts";

/** The hour (in the account's time zone) the offer comes. */
export const OFFER_HOUR = 9;

export const OFFER_PROMPT = [
  "[Ofertas do dia: você é o Bot principal e o usuário pediu que, uma vez por dia, você ofereça ajuda sem ele pedir.]",
  "Olhe, só lendo, o que você consegue ver: e-mails recentes que pedem resposta ou ação, a agenda de hoje e de amanhã, rotinas que falharam, e as conversas dos últimos dias com algo que ficou pela metade.",
  "Escolha até 3 coisas concretas que você pode fazer por ele agora (responder um e-mail, preparar a reunião das 14h, terminar o que ficou pela metade…). Cada uma precisa vir de algo que você viu, não de um palpite.",
  "Não faça nenhuma delas ainda, não mande nada, não mude nada e não avise o que está olhando.",
  "Se achar, chame ask_question uma vez: prompt curto (ex.: \"Posso tirar isto do seu prato hoje?\"), as opções com até 80 caracteres cada, multiple: true, e por último a opção \"Hoje não\". Depois encerre o turno sem escrever mais nada.",
  `Se não houver nada que valha a pena oferecer, responda exatamente ${SILENT} e nada mais.`,
  "Quando ele responder, faça o que ele escolheu, seguindo as regras de aprovação de sempre.",
].join("\n");

/** Today in the account's time zone (YYYY-MM-DD) and the hour there. */
function localNow(timezone: string, now: Date): { day: string; hour: number } {
  const tz = timezone || undefined;
  let day: string, hour: number;
  try {
    day = now.toLocaleDateString("en-CA", { timeZone: tz });
    hour = Number(now.toLocaleString("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }));
  } catch {
    day = now.toLocaleDateString("en-CA"); hour = now.getHours();
  }
  return { day, hour };
}

const offerOf = (m: Message) => (m.payload as { proactive?: { day?: string } } | undefined)?.proactive;

/** The offer to make now, or null: off, before 9h, done today, Bots paused, or yesterday's still unanswered. */
export function offerDue(store: DataLayer, now = new Date()): { botId: string; conversationId: string; day: string } | null {
  const s = store.settings();
  if (s.auto_review_rules?.proactive !== true || s.bots_paused) return null;
  const { day, hour } = localNow(s.timezone, now);
  if (hour < OFFER_HOUR) return null;
  const bot = primaryBot(store);
  const conv = bot && directConversation(store, bot.id);
  if (!bot || !conv) return null;
  const mine = store.all("messages").filter((m) => m.conversation_id === conv.id);
  const last = mine.filter((m) => offerOf(m)).sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1);
  if (last) {
    if (offerOf(last)?.day === day) return null;
    // An offer that's still waiting: none piles on top of it, until you speak to the Bot again.
    const answered = mine.some((m) => m.author_kind === "user" && m.created_at > last.created_at);
    const offered = mine.some((m) => m.author_kind === "bot" && m.created_at > last.created_at && m.kind === "question");
    if (offered && !answered) return null;
  }
  return { botId: bot.id, conversationId: conv.id, day };
}

/** Posts the hidden cue in the main Bot's chat and starts its run. */
export function offerTasks(store: DataLayer, enqueue: (botId: string, conversationId: string, trigger: Message) => Run, now = new Date()): Run | null {
  const due = offerDue(store, now);
  if (!due) return null;
  const trigger = store.insert("messages", {
    conversation_id: due.conversationId, author_kind: "system", author_bot_id: null, kind: "text", body: OFFER_PROMPT,
    payload: { hidden: true, proactive: { day: due.day } }, status: "done", client_id: null,
  } as never) as Message;
  return enqueue(due.botId, due.conversationId, trigger);
}

/** The run is one of these offers (it works quietly: no "Vou ver seu e-mail." first). */
export function isOfferRun(store: DataLayer, run: Run): boolean {
  const trigger = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  return !!trigger && !!offerOf(trigger);
}
