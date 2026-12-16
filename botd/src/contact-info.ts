// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Meus dados › Contatos (spec "Meus dados", Alex 23/10): your name, e-mail, phone, address and, if you want,
// your CPF, kept in this Mac's Keychain so the Bots fill forms with them without asking you every time. The
// app writes them (BotMac ContactInfo.swift); botd only reads, when a Bot calls my_contact, and only for the
// Bots you allowed ("Quais Bots podem usar"). The CPF is sensitive: it goes only when the Bot asks for it.
//
// One Keychain item (generic password, service botclone.contact, account "contato"); its data is base64 of
// the JSON below. Base64 because `security -w` prints anything outside plain ASCII ("São Paulo") as hex.
import { execFile } from "node:child_process";
import { securityViaStdin } from "./keychain-stdin.ts";
import { trusted } from "./saved-logins.ts";
import { OS } from "./platform.ts";

export const CONTACT_SERVICE = "botclone.contact";
export const CONTACT_ACCOUNT = "contato";

export type ContactAddress = {
  street?: string; number?: string; complement?: string; district?: string;
  city?: string; state?: string; zip?: string;
};

/** What the app keeps (ContactInfo.swift, Contact). Every field may be missing. */
export type Contact = {
  name?: string; email?: string; phone?: string;
  address?: ContactAddress;
  cpf?: string;
  /** "all" (every Bot on this Mac) or the ids of the Bots that may use it. */
  allowed: "all" | string[];
  updated_at?: string;
};

export const CONTACT_FIELDS = ["name", "email", "phone", "address", "cpf"] as const;
export type ContactField = typeof CONTACT_FIELDS[number];

export interface ContactVault {
  /** What's kept, or null when nothing is (or the Keychain said no). */
  read(): Promise<Contact | null>;
  /** Kept whole, replacing what was there. False when the Keychain said no. */
  save(c: Contact): Promise<boolean>;
}

export const encodeContact = (c: Contact) => Buffer.from(JSON.stringify(c), "utf8").toString("base64");
export function decodeContact(s: string): Contact | null {
  try {
    const c = JSON.parse(Buffer.from(s.trim(), "base64").toString("utf8")) as Contact;
    if (!c || typeof c !== "object") return null;
    return { ...c, allowed: Array.isArray(c.allowed) ? c.allowed : "all" };
  } catch { return null; }
}

export function contactMayUse(c: Contact, botId: string): boolean {
  return c.allowed === "all" || c.allowed.includes(botId);
}

/** Tests: a Keychain in memory. */
export function memoryContactVault(start: Contact | null = null): ContactVault & { kept: Contact | null } {
  const v = {
    kept: start,
    async read() { return v.kept ? structuredClone(v.kept) : null; },
    async save(c: Contact) { v.kept = structuredClone(c); return true; },
  };
  return v;
}

/** `security`, quietly: its errors carry the command line, so they never leave here. */
function security(args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((done) => {
    execFile("/usr/bin/security", args, { timeout: 10_000, maxBuffer: 1024 * 1024 }, (err, out) => done({ ok: !err, out: err ? "" : String(out) }));
  });
}

/** This Mac's Keychain (login keychain), through /usr/bin/security. The app creates the item trusting
 *  /usr/bin/security too, so reading it here doesn't make macOS ask. */
export function keychainContactVault(): ContactVault {
  return {
    async read() {
      const r = await security(["find-generic-password", "-s", CONTACT_SERVICE, "-a", CONTACT_ACCOUNT, "-w"]);
      return r.ok ? decodeContact(r.out) : null;
    },
    async save(c) {
      // Through stdin (security -i), so your data never shows in the process list (keychain-stdin.ts).
      const r = await securityViaStdin(["add-generic-password", "-U", "-s", CONTACT_SERVICE, "-a", CONTACT_ACCOUNT, "-l", "Meus dados (Bots)",
        ...trusted(), "-w", encodeContact(c)]);
      return r.ok;
    },
  };
}

/** The Keychain on a Mac; nothing elsewhere or in tests (BOTD_NO_KEYCHAIN). */
export function defaultContactVault(): ContactVault | null {
  return OS === "mac" && !process.env.BOTD_NO_KEYCHAIN ? keychainContactVault() : null;
}

const clean = (s: string | undefined) => (s ?? "").trim();

/** "Rua X, 123, apto 4 - Centro, São Paulo/SP, CEP 01000-000": the address on one line, for a single field. */
export function addressLine(a: ContactAddress): string {
  const street = [clean(a.street), clean(a.number), clean(a.complement)].filter(Boolean).join(", ");
  const place = [clean(a.city), clean(a.state)].filter(Boolean).join("/");
  return [street, clean(a.district), place, clean(a.zip) ? `CEP ${clean(a.zip)}` : ""].filter(Boolean).join(" - ");
}

export const MY_CONTACT_DESCRIPTION = "Your user's own contact details from Meus dados (name, e-mail, phone, address; CPF only if you list it), " +
  "to fill a form or a checkout for them without asking. 'fields' picks which (all but cpf when left out); ask for cpf only when the form really needs it. " +
  "Use them only in that form: don't repeat them in the chat, save them in your memory or files, or give them to anyone else.";

/** my_contact: the fields this Bot may use, as JSON for the form; a one-line way on when there's nothing. */
export async function myContact(botId: string, input: { fields?: unknown }, vault: ContactVault | null = defaultContactVault()): Promise<string> {
  const none = "Your user has no contact details in Meus dados: ask them for what the form needs, in one line, or go on without.";
  if (!vault) return none;
  const c = await vault.read();
  if (!c) return none;
  if (!contactMayUse(c, botId)) return "Your user hasn't let you use their contact details (Meus dados › Contatos › Quais Bots podem usar): ask them for what the form needs, in one line, or go on without.";
  const asked = Array.isArray(input.fields) ? input.fields.filter((f): f is ContactField => (CONTACT_FIELDS as readonly string[]).includes(f)) : [];
  // The CPF only when asked for by name: it's the one that can do harm in the wrong form.
  const want = new Set<ContactField>(asked.length ? asked : CONTACT_FIELDS.filter((f) => f !== "cpf"));
  const out: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const f of want) {
    if (f === "address") {
      const a = Object.fromEntries(Object.entries(c.address ?? {}).map(([k, v]) => [k, clean(v)]).filter(([, v]) => v)) as ContactAddress;
      if (Object.keys(a).length) out.address = { ...a, one_line: addressLine(a) };
      else missing.push("address");
    } else if (clean(c[f])) out[f] = clean(c[f]);
    else missing.push(f);
  }
  if (!Object.keys(out).length) return `Your user hasn't saved ${[...want].join(", ")} in Meus dados: ask them for it in one line, or go on without.`;
  return `Your user's details (Meus dados), for this form only: ${JSON.stringify(out)}` +
    (missing.length ? `\nNot saved: ${missing.join(", ")}. Ask them in one line if the form needs it.` : "");
}

/** For the iPhone (Ajustes › Pagamentos e logins › Contatos, through the private channel): everything but the
 *  CPF, which goes only as its last two digits. */
export function contactForPhone(c: Contact | null): Record<string, unknown> {
  const { cpf, ...rest } = c ?? { allowed: "all" as const };
  const digits = (cpf ?? "").replace(/\D/g, "");
  return { ...rest, cpf_end: digits ? digits.slice(-2) : "" };
}

/** A change from the iPhone: the fields it sent replace what's kept; the CPF only when it was sent. */
export async function updateContact(change: Record<string, unknown>, vault: ContactVault | null = defaultContactVault()): Promise<Contact | null> {
  if (!vault) return null;
  const now = (await vault.read()) ?? { allowed: "all" as const };
  const next: Contact = { ...now };
  for (const k of ["name", "email", "phone", "cpf"] as const) if (typeof change[k] === "string") next[k] = String(change[k]).trim();
  if (change.address && typeof change.address === "object") next.address = change.address as ContactAddress;
  if (change.allowed === "all" || Array.isArray(change.allowed)) next.allowed = change.allowed === "all" ? "all" : (change.allowed as unknown[]).map(String);
  next.updated_at = new Date().toISOString();
  return (await vault.save(next)) ? next : null;
}
