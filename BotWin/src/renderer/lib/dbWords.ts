// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the database says in English (its `raise exception`s), said in Portuguese (AppModel.friendly / databaseWords,
// Alex 14/11). Pure: store.ts hands in the error. Tested in test/port-14-small.test.ts.

/** The more specific first ("only the owner decides this one" before "only the owner"). */
export const DATABASE_WORDS: ReadonlyArray<readonly [string, string]> = [
  ["question not found", "Essa pergunta já tinha sido respondida ou fechada."],
  ["approval not found or already decided", "Esse pedido já tinha sido decidido."],
  ["message is empty", "A mensagem está vazia."],
  ["this conversation is between two Bots", "Essa conversa é entre dois Bots: dá para ler, não para escrever."],
  ["routine limit reached", "Esse Bot já tem 50 rotinas, o máximo."],
  ["a group has 2 to 6 of your Bots", "Um canal tem de 2 a 6 Bots seus."],
  ["a group has 2 to 50 of your Bots", "Um canal tem de 2 a 50 Bots seus."],
  ["only the owner or an admin invites", "Só o dono ou um admin pode convidar."],
  ["only the owner or an admin brings Bots", "Só o dono ou um admin pode trazer Bots."],
  ["only the owner decides this one", "Só o dono decide este pedido."],
  ["only your own Bots", "Só dá para usar Bots seus."],
  ["only the owner", "Só o dono pode fazer isso."],
  ["the owner stays", "O dono não pode sair da própria conversa."],
  ["account not approved", "Sua conta ainda não foi aprovada."],
  ["invite not valid", "Esse convite não vale mais. Peça um novo."],
  ["not your computer", "Esse computador não é seu."],
  ["not your group", "Essa conversa não é sua."],
  ["not the group", "Essa conversa não é a certa para isso."],
  ["not your Bot", "Esse Bot não é seu."],
  ["not the supervisor", "Só o supervisor pode fazer isso."],
  ["not a member", "Você não faz parte dessa conversa."],
  ["not allowed", "Você não tem permissão para isso."],
];

/** The error's own words, wherever it keeps them (an Error, PostgREST's { message, details }, a string). */
function said(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e) {
    const o = e as { message?: unknown; details?: unknown; hint?: unknown };
    return [o.message, o.details, o.hint].filter((x) => typeof x === "string" && x).join(" ") || String(e);
  }
  return String(e);
}

/** The database's English in Portuguese; anything else as it came. */
export function friendlyError(e: unknown): string {
  const raw = said(e);
  for (const [en, pt] of DATABASE_WORDS) if (raw.includes(en)) return pt;
  return e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
}

/** A question answered elsewhere (another device, another tap) or closed by the Bot. */
export const closedQuestion = (e: unknown) => said(e).includes("question not found");

/** What the card says when its question was already answered or closed (AppModel.answer). */
export const CLOSED_QUESTION = "Essa pergunta já tinha sido respondida ou fechada. Se ainda quiser falar disso, escreva na conversa.";
