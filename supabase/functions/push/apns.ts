// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// APNs, the pieces that don't need a server: the provider token (ES256 JWT signed with your
// .p8 key) and the notification payload. Web Crypto only, so it runs in Deno (the Edge
// Function) and in Node (tests).

const b64url = (bytes: Uint8Array | string) => {
  const s = typeof bytes === "string" ? btoa(bytes) : btoa(String.fromCharCode(...bytes));
  return s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** The provider token APNs wants in "authorization: bearer …" (valid for up to an hour). */
export async function providerToken(p8: string, keyId: string, teamId: string, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const der = Uint8Array.from(atob(p8.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64url(JSON.stringify({ alg: "ES256", kid: keyId }));
  const body = b64url(JSON.stringify({ iss: teamId, iat: now }));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(`${head}.${body}`)));
  return `${head}.${body}.${b64url(sig)}`;
}

export type PushMessage = { id: string; conversation_id: string; kind: string; body: string; author_bot_id?: string | null; approval_id?: string | null;
  /** A request that can be allowed right on the notification (oneTap below). */
  one_tap?: boolean };

/** Dangerous enough to be seen whole in the app first: deleting, overwriting history, the administrator,
 *  wiping a disk, paying. The same list as the app's (ApprovalRisk in BotKitUI/Chat.swift). */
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

/** Permitir right on the notification: a Bots action. A Terminal command, or what deletes, pays or
 *  transfers, only gets Negar and Ver e decidir (AppModel.oneTap in the app). Sealed (end-to-end
 *  encryption): the server can't tell, so it's never one tap. */
export function oneTap(a: { kind?: string | null; summary?: string | null; payload?: Record<string, unknown> | null }, title: string): boolean {
  const p = a.payload ?? {};
  if ("e1" in p || title.startsWith("e1:") || (a.summary ?? "").startsWith("e1:")) return false;
  const command = typeof p.command === "string" ? p.command.trim() : "";
  const tool = typeof p.tool === "string" ? p.tool : null;
  const shell = a.kind === "shell" || tool === "Bash" || (tool === null && command !== "");
  return !shell && !isDangerous(command, `${title} ${a.summary ?? ""}`);
}

/** What a device shows: the same words as the app's own notifications. */
export function payload(m: PushMessage, botName: string) {
  const title = m.kind === "question" ? `${botName} tem uma pergunta`
    : m.kind === "approval" ? `${botName} precisa da sua aprovação`
    : m.kind === "draft" ? `${botName} deixou um rascunho`
    : m.kind === "voice" ? `${botName} mandou um áudio`
    : botName;
  // Sealed (end-to-end encryption): the server can't read it, so the lock screen says only who.
  const body = m.body.startsWith("e1:") ? "Toque para ler."
    : m.body.replace(/\s+/g, " ").replace(/[*_`#>]/g, "").trim().slice(0, 180);
  // The buttons the app registers (Notifier.swift): a Bots action gets Permitir / Negar; a command or
  // what deletes or pays, Negar and Ver e decidir; the rest, Responder.
  const category = m.kind === "approval" ? (m.approval_id ? (m.one_tap ? "bots.approve" : "bots.approve.open") : undefined)
    : m.kind === "draft" ? undefined : "bots.reply";
  return { aps: { alert: { title, body }, sound: "default", "thread-id": m.conversation_id, ...(category ? { category } : {}) },
    conversation_id: m.conversation_id, message_id: m.id,
    ...(m.author_bot_id ? { bot_id: m.author_bot_id } : {}), ...(m.approval_id ? { approval_id: m.approval_id } : {}) };
}

/** Which device setting a message falls under. */
export function preference(kind: string): "notify_questions" | "notify_approvals" | "notify_results" {
  return kind === "question" ? "notify_questions" : kind === "approval" ? "notify_approvals" : "notify_results";
}
