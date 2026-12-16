// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Mudar suas regras num cartão (Grok Bot 0.75.8, Alex 26/10): quando você diz "pode sempre rodar o brew" ou
// "nunca mexa no Finder sem perguntar", ou depois de aprovar o mesmo cartão várias vezes, o Bot propõe a regra
// num cartão. Nada muda até você tocar em Aceitar no app, que grava em user_settings.auto_review_rules (o mesmo
// lugar dos Ajustes › Aprovações). O botd só confere o pedido e desenha o cartão: um Bot nunca muda as regras.
import type { DataLayer, Run, Bot } from "./store.ts";

export type RuleKind = "allow" | "ask" | "policy";
export type RuleProposal = { action: "add" | "remove"; kind: RuleKind; rule: string; replaces?: string; why: string; status: "pending" | "accepted" | "declined" };

const KIND_LABEL: Record<RuleKind, string> = { allow: "Permitir sem perguntar", ask: "Sempre perguntar", policy: "Suas regras em palavras" };

export const PROPOSE_RULE_DESCRIPTION =
  "Offer the user a change to their approval rules on a card they accept or refuse; nothing changes until they accept. Use it when they say " +
  "something should always run without asking (\"pode sempre rodar o brew\") or always ask (\"nunca apague nada sem perguntar\"), or when they " +
  "approved the same kind of command several times. kind: allow (a command prefix that runs without a card, like \"brew install\"), ask " +
  "(a command prefix that always asks), policy (one sentence in their words for Decidir por mim). action: add or remove; to change a rule, add " +
  "the new one with replaces: the old one. Passwords, money, sharing and deleting always ask, whatever the rules say.";

/** Why an allow rule can't be offered: it would free more than one command, or something that always asks. */
export function unsafeAllow(rule: string): string | null {
  if (/[;&|<>`\n]|\$\(/.test(rule)) return "an allow rule is one plain command, without ; | & > or $(…)";
  const first = rule.trim().split(/\s+/)[0]?.split("/").pop() ?? "";
  if (["sudo", "su", "rm", "rmdir", "dd", "mkfs", "diskutil", "shred", "srm", "chmod", "chown", "launchctl", "osascript", "curl", "wget", "ssh", "scp", "security"].includes(first))
    return `"${first}" always asks, it can't be freed by a rule`;
  if (["sh", "bash", "zsh", "eval", "env", "xargs", "python", "python3", "node", "ruby", "perl"].includes(first) && rule.trim().split(/\s+/).length < 2)
    return `"${first}" alone would free any command; name the script too, like "python3 /path/to/script.py"`;
  if (rule.trim().length < 3) return "the rule is too short";
  return null;
}

type Rules = { allow?: string[]; ask?: string[]; policy?: string };

/** propose_rule: checks the change against your rules as they are now and shows the card. */
export function proposeRule(store: DataLayer, run: Run, bot: Bot, input: { action?: unknown; kind?: unknown; rule?: unknown; replaces?: unknown; why?: unknown }): string {
  const action = input.action === "remove" ? "remove" : input.action === "add" ? "add" : null;
  const kind = (["allow", "ask", "policy"] as const).find((k) => k === input.kind);
  const rule = String(input.rule ?? "").trim().replace(/\s+/g, " ").slice(0, kind === "policy" ? 300 : 120);
  const replaces = typeof input.replaces === "string" && input.replaces.trim() ? input.replaces.trim().replace(/\s+/g, " ") : undefined;
  const why = String(input.why ?? "").trim().slice(0, 300);
  if (!action || !kind) return "action must be add or remove, and kind allow, ask or policy.";
  if (!rule) return "Say the rule.";
  const rules = (store.settings().auto_review_rules ?? {}) as Rules;
  const list = kind === "policy" ? (rules.policy ?? "").split("\n").map((l) => l.trim()).filter(Boolean) : (rules[kind] ?? []);
  const has = (r: string) => list.some((x) => x.toLowerCase() === r.toLowerCase());
  if (action === "remove" && !has(rule)) return `There's no ${kind} rule "${rule}". Current ${kind} rules: ${list.length ? list.map((r) => `"${r}"`).join(", ") : "none"}.`;
  if (action === "add" && has(rule)) return `"${rule}" is already a ${kind} rule.`;
  if (replaces && !has(replaces)) return `There's no ${kind} rule "${replaces}" to replace.`;
  if (action === "add" && kind === "allow") { const no = unsafeAllow(rule); if (no) return `Can't offer that: ${no}.`; }
  const pending = store.all("messages").some((m) => m.conversation_id === run.conversation_id && m.kind === "widget" &&
    (m.payload as { rule_proposal?: RuleProposal }).rule_proposal?.status === "pending" && (m.payload as { rule_proposal?: RuleProposal }).rule_proposal?.rule === rule);
  if (pending) return "That change is already on a card waiting for the user. Remind them in one line.";
  const proposal: RuleProposal = { action, kind, rule, ...(replaces ? { replaces } : {}), why, status: "pending" };
  const verb = action === "remove" ? "Tirar" : replaces ? "Trocar" : "Incluir";
  store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "widget",
    body: `${verb} regra: ${KIND_LABEL[kind]}`,
    payload: { rule_proposal: proposal, html: `<p>${bot.name} sugeriu ${verb.toLowerCase()} a regra “${rule.replace(/[<>&]/g, "")}” (${KIND_LABEL[kind]}). Abra o Bots atualizado para aceitar.</p>` },
    status: "done", client_id: null,
  } as never);
  return "Showed the change on a card. Nothing changes until the user taps Aceitar; don't count on it in this turn. Say it in one short line and go on.";
}
