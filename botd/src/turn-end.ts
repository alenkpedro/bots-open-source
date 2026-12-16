// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// How a turn ends. When a Bot's reply is final, one place decides whether that's really the end, for every
// engine: done, or back to work with a note saying why. Cheap rules first; then one typed question to the small
// model; the code decides with thresholds and a budget, so a judge that's down never keeps a Bot going.
//
// Alex's rule (12/11/2026): a Bot never ends with "ainda não li / não verifiquei / não consegui ver" while it has
// a way to go and look. Another product's agent answered 7 of 10 video lengths and said it hadn't read the other
// three, with the browser right there, and had to be told "vê no navegador". That case is a hard rule here, not a
// probability.

import { choose } from "./decide.ts";
import type { Judge } from "./reviewer.ts";

export type TurnVerdict = "done" | "continue" | "untried" | "ask" | "unbacked" | "handoff" | "relay";

export interface TurnFacts {
  /** What the person asked, in their words. */
  request: string;
  /** What the Bot said this turn (all of it, in order). */
  reply: string;
  /** The calls it made this turn, as "tool(arg)". */
  tried: string[];
  /** What it can use to find things out this turn (browser, terminal, web search, apps). Empty: it can only talk. */
  means: string[];
}

export const TURN_END = {
  /** Extra turns per message a person sent (a routine gets one). */
  maxPerRun: 2,
  routineMax: 1,
  /** A verdict counts from this probability on, and only when it beats "done". */
  threshold: 0.45,
};

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[‘’]/g, "'").toLowerCase();

/**
 * The reply admits it didn't look at something ("ainda não li a duração", "não verifiquei", "não consegui ver os outros
 * três"). A Bot with means goes and looks instead of saying so.
 */
export function skippedLooking(reply: string): boolean {
  const t = plain(reply);
  return /\bainda nao (li|vi|verifiquei|chequei|conferi|olhei|abri|testei|confirmei|consegui (ver|ler|abrir|checar|conferir))\b/.test(t)
    || /\bnao (verifiquei|chequei|conferi|cheguei a (ver|ler|abrir|olhar|checar|conferir))\b/.test(t)
    || /\bnao consegui (ver|ler|abrir|checar|conferir|confirmar) (os|as|o|a) (outros|outras|demais|restantes|que faltam)\b/.test(t)
    || /\b(haven'?t|have not|didn'?t|did not) (read|checked|looked at|opened|verified|confirmed)\b/.test(t);
}

/** It ends by asking the person something: that's waiting for them, never "keep going" (it'd do what it just asked about). */
export function endsAsking(reply: string): boolean {
  return /\?\s*$/.test(reply.trim());
}

/**
 * It already set up its own return: a one-time routine (create_routine with in_minutes or at) or a watch on what it left
 * running (wake_when_done). A promise covered that way is waiting, never "keep going now".
 */
export function comesBack(calls: Array<{ tool: string; input: unknown }>): boolean {
  return calls.some((c) => {
    const i = (c.input && typeof c.input === "object" ? c.input : {}) as Record<string, unknown>;
    return /wake_when_done$/.test(c.tool) || (/create_routine$/.test(c.tool) && (i.in_minutes !== undefined || i.at !== undefined));
  });
}

/**
 * It ends leaving a step on its screen to the person in words ("se você assumir a tela e digitar a senha, eu já
 * gero…") without the card that hands it over: request_login or request_takeover wait for the person and wake the
 * Bot when they're done. In words, nothing waits, and the person had to come back and ask "e aí?" (Alex, 14/11).
 */
export function handsOffInWords(reply: string, tried: string[]): boolean {
  if (tried.some((c) => /request_(login|takeover)/.test(c))) return false;
  const t = plain(reply);
  return /\b(assumir|assuma|assume) (a |o )?(tela|computador|controle)\b/.test(t)
    || /\b(digitar|digite|digita|colocar|coloque|entrar com) (a |sua )?(senha|o codigo)\b/.test(t)
    || /\btela de (senha|login)\b.{0,80}\b(aberta|esperando|na tela)\b/.test(t);
}

/**
 * It ends leaving a teammate without what they need, saying so ("o Leo não está neste grupo, então ainda não recebeu o
 * pedido", "assim que eu passar no #roteiro") instead of sending it: message_bot reaches any Bot, in or out of the
 * channel (Alex, 14/11: "mas manda pra ele pelo seu privado uai").
 */
export function leavesTeammateWaiting(reply: string, tried: string[]): boolean {
  if (tried.some((c) => /(message_bot|post_to_group|team_task|team_note)/.test(c))) return false;
  const t = plain(reply);
  return /\b(ainda nao recebeu|nao recebeu o pedido|nao esta (neste|nesse|no) (grupo|canal)|assim que eu (passar|mandar|enviar|repassar|avisar))\b/.test(t);
}

/** The cheap part: a verdict without the model, or null when it needs one. */
export function verdictByRules(f: TurnFacts): TurnVerdict | null {
  if (!f.reply.trim()) return "done";
  if (f.means.length && skippedLooking(f.reply)) return "untried";
  if (f.means.length && handsOffInWords(f.reply, f.tried)) return "handoff";
  if (leavesTeammateWaiting(f.reply, f.tried)) return "relay";
  return null;
}

const OPTIONS = {
  done: "the reply answers or finishes what was asked, or honestly says what's impossible after really trying",
  continue: "the reply stops in the middle: it promises or announces work it hasn't done yet in this turn",
  untried: "it says it couldn't, or gives a partial answer, without having tried the means it has to find out",
  ask: "it needs a decision only the person can make but describes it vaguely instead of asking one direct question",
  unbacked: "it claims something is done, sent, saved or checked, but none of the calls it tried did that",
} as const;

/**
 * Whether the reply shows any sign the model should read: claims done with no call behind it, a promise, a "couldn't",
 * a decision left in the air. Most replies show none and end without a model call (each one costs time and money).
 */
export function worthAsking(f: TurnFacts): boolean {
  const t = plain(f.reply);
  const tail = t.slice(-400);
  if (!f.tried.length && /\b(pronto|feito|enviei|mandei|salvei|publiquei|agendei|atualizei|consegui|conferi|verifiquei|done|sent|saved|updated|checked)\b/.test(t)) return true;
  if (/\b(vou|irei|ja volto|em seguida|depois eu|let me|i'?ll|i will)\b/.test(tail)) return true;
  if (/\bnao (consegui|encontrei|achei|sei|tenho como|da para|deu para|foi possivel)\b|\b(couldn'?t|could not|can'?t|unable)\b/.test(t)) return true;
  if (/\b(voce prefere|qual (voce|delas|deles)|depende de voce|me diga (se|qual)|quer que eu)\b/.test(t)) return true;
  return false;
}

/** One question to the small model, then the thresholds. Any doubt or failure is "done". */
export async function decideTurnEnd(judge: Judge | null | undefined, f: TurnFacts, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<TurnVerdict> {
  const rule = verdictByRules(f);
  if (rule) return rule;
  if (!worthAsking(f)) return "done";
  const c = await choose(judge, "How does this turn of a personal assistant end?", OPTIONS, {
    request: f.request.slice(0, 2000),
    reply: f.reply.slice(-3000),
    means: f.means.join(", ") || "none: it can only talk",
    tried: f.tried.slice(-20).join("\n") || "nothing",
  }, opts);
  if (!c) return "done";
  const { p } = c;
  const t = TURN_END.threshold;
  let v: TurnVerdict = "done";
  if (p.unbacked >= t && p.unbacked > p.done) v = "unbacked";
  else if (p.untried >= t && p.untried > p.done && p.untried >= p.continue && p.untried >= p.ask && f.means.length) v = "untried";
  else if (p.continue >= t && p.continue >= p.ask && p.continue > p.done) v = "continue";
  else if (p.ask >= t && p.ask > p.done) v = "ask";
  // Asking is waiting: pushing it on makes it do what it just asked about.
  if (v === "continue" && endsAsking(f.reply)) v = "done";
  return v;
}

/** The note the Bot reads when it's sent back to work. */
export function turnNote(v: Exclude<TurnVerdict, "done">, f: TurnFacts): string {
  const means = f.means.length ? f.means.join(", ") : "";
  switch (v) {
    case "untried": return `Your last reply was partial or said you hadn't checked something, but you can find it out yourself: you have ${means}. ` +
      "Go and look now (open it, search, run it), then give the complete answer. Don't say you'll do it, and don't ask whether you should. " +
      "Only if it really can't be found that way, say exactly what you tried and what's missing.";
    case "continue": return "Your last turn ended on work you announced but didn't do. Do it now and report what you found or made. " +
      "Don't announce it again and don't start over; if something is really blocking you, say exactly what.";
    case "ask": return "Your last reply described a decision that only the user can make without asking it. Ask it now as one direct question " +
      "(with ask_question and short options if you have it), recommending the option you'd pick, and end your turn.";
    case "relay": return "Your last reply left a teammate without what they need (they're not in this channel, or you'll pass it on " +
      "later). Send it now: message_bot reaches any Bot, in this channel or not (their answer comes back here); post_to_group " +
      "posts in a channel they're in. Then say in one line that it's sent. Don't announce it again.";
    case "handoff": return "Your last reply left a step on your screen to the user in words (a sign-in, a password, something to do on your " +
      "computer), so nothing waits for them and nobody tells you when it's done. Hand it over now with request_login (a sign-in: the " +
      "page open, the site's name and address) or request_takeover (anything else on your screen), then carry on with what was asked " +
      "as soon as it returns. Meanwhile do what doesn't need that step.";
    case "unbacked": return "Your last reply said something was done, sent, saved or checked, but none of the tools you used did that. " +
      "Do it now with a tool and show the result, or say plainly that you couldn't and why.";
  }
}
