// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The words of a notification on the locked iPhone, written here on the computer (the central point has no
// messages): who and what, a short body, the conversation as the thread, and the buttons the app registers
// (Notifier.swift). The central point (central/src/push.ts) only signs it for Apple and sends it to the account's
// iPhones. The same lines and rules as the old push Edge Function (supabase/functions/push/apns.ts).

export type PushMessage = { id: string; conversation_id: string; kind: string; body: string; author_bot_id?: string | null; approval_id?: string | null; one_tap?: boolean };
export type Notification = { title: string; body: string; thread: string; category?: string; collapse_id: string;
  data: { conversation_id: string; message_id: string; bot_id?: string; approval_id?: string } };

/** Dangerous enough to be seen whole in the app first (the same list as the app's ApprovalRisk in BotKitUI/Chat.swift). */
export function isDangerous(command: string, title: string): boolean {
  const c = ` ${command.toLowerCase().split(/\s+/).filter(Boolean).join(" ")} `;
  const commands = [" rm ", " rm -", " rmdir ", " sudo ", " mkfs", " dd if=", " shred ", " git push --force", " git push -f",
    " git reset --hard", " git clean -f", " drop table", " drop database", " delete from", " truncate ",
    " kill -9", " killall ", " shutdown", " reboot", " diskutil erase", " launchctl unload", " chmod -r", " chown -r",
    "|rm ", ";rm ", "&&rm ", "> /dev/", " trash ", " srm ", " -delete", " -exec rm", "rmtree", "os.remove", "unlink(",
    "fs.rm", "| sh", "| bash", "| zsh", "|sh ", "|bash "];
  if (commands.some((x) => c.includes(x))) return true;
  const programs = new Set(["rm", "rmdir", "sudo", "shred", "srm", "dd", "killall", "shutdown", "reboot", "trash", "unlink", "eval"]);
  const tokens = c.split(/[ ;&|()`$"']/).filter(Boolean);
  if (tokens.some((t) => programs.has(t.split("/").pop() ?? t) || t.startsWith("mkfs"))) return true;
  if (/\b(python3?|node|ruby|perl|php|bash|sh|zsh|osascript|deno|bun)\s+(-[a-z]*[ce]\b)/.test(c)) return true;
  const t = title.toLowerCase();
  return ["apagar", "excluir", "deletar", "remover", "comprar", "pagar", "pagamento", "transferir", "transferência",
    "cancelar a assinatura", "formatar", "delete", "remove", "purchase", "pay "].some((w) => t.includes(w));
}

/** Permitir right on the notification: a Bots action. A Terminal command, what deletes, pays or transfers, or a sealed
 *  request (end-to-end encryption) only gets Negar and Ver e decidir. */
export function oneTap(a: { kind?: string | null; summary?: string | null; payload?: Record<string, unknown> | null }, title: string): boolean {
  const p = a.payload ?? {};
  if ("e1" in p || title.startsWith("e1:") || (a.summary ?? "").startsWith("e1:")) return false;
  const command = typeof p.command === "string" ? p.command.trim() : "";
  const tool = typeof p.tool === "string" ? p.tool : null;
  const shell = a.kind === "shell" || tool === "Bash" || (tool === null && command !== "");
  return !shell && !isDangerous(command, `${title} ${a.summary ?? ""}`);
}

/** The notification for a Bot's message (the app's own words). */
export function notification(m: PushMessage, botName: string): Notification {
  const title = m.kind === "question" ? `${botName} tem uma pergunta`
    : m.kind === "approval" ? `${botName} precisa da sua aprovação`
    : m.kind === "draft" ? `${botName} deixou um rascunho`
    : m.kind === "voice" ? `${botName} mandou um áudio`
    : botName;
  // Sealed (end-to-end encryption): the lock screen says only who.
  const body = m.body.startsWith("e1:") ? "Toque para ler." : m.body.replace(/\s+/g, " ").replace(/[*_`#>]/g, "").trim().slice(0, 180);
  const category = m.kind === "approval" ? (m.approval_id ? (m.one_tap ? "bots.approve" : "bots.approve.open") : undefined)
    : m.kind === "draft" ? undefined : "bots.reply";
  return {
    title, body, thread: m.conversation_id, collapse_id: m.id.slice(0, 64), ...(category ? { category } : {}),
    data: { conversation_id: m.conversation_id, message_id: m.id, ...(m.author_bot_id ? { bot_id: m.author_bot_id } : {}), ...(m.approval_id ? { approval_id: m.approval_id } : {}) },
  };
}
