// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Meus dados (spec "Meus dados", Alex 23/10): contact details, the site logins kept with "Salvar para a
// próxima", keys, payments and 1Password. botd keeps them on the computer that runs the Bots (the Mac's
// Keychain: contact-info.ts, saved-logins.ts; keys.ts, payments.ts, onepassword.ts); Windows reads and changes
// them over the private channel "secrets:<id>", like the iPhone (ContactInfo.swift, SavedLogins.swift,
// SupabaseStore.manage*). Pure: the shapes botd sends and how a change is built.

import type { OnePasswordInfo, PaymentInfo } from "./models.ts";

/** Who may use a login or the contact details: every Bot, or only these (Bot ids). On the wire: "all" or an id list. */
export type Allowed = "all" | string[];
export const allowedFrom = (v: unknown): Allowed => (Array.isArray(v) ? v.map(String) : "all");
export const allows = (a: Allowed, botId: string) => a === "all" || a.includes(botId);

export interface Address { street: string; number: string; complement: string; district: string; city: string; state: string; zip: string }
export interface Contact { name: string; email: string; phone: string; address: Address; cpf: string; allowed: Allowed; updated_at: string | null }
export const emptyAddress = (): Address => ({ street: "", number: "", complement: "", district: "", city: "", state: "", zip: "" });
export const emptyContact = (): Contact => ({ name: "", email: "", phone: "", address: emptyAddress(), cpf: "", allowed: "all", updated_at: null });
const str = (v: unknown) => (typeof v === "string" ? v : "");
/** What botd sends (contactForPhone): every field may be missing; the CPF comes only as its last digits (cpf_end). */
export function contactFrom(raw: unknown): { contact: Contact; cpfEnd: string } {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const a = (o.address && typeof o.address === "object" ? o.address : {}) as Record<string, unknown>;
  return {
    contact: { name: str(o.name), email: str(o.email), phone: str(o.phone), cpf: str(o.cpf), allowed: allowedFrom(o.allowed), updated_at: typeof o.updated_at === "string" ? o.updated_at : null,
      address: { street: str(a.street), number: str(a.number), complement: str(a.complement), district: str(a.district), city: str(a.city), state: str(a.state), zip: str(a.zip) } },
    cpfEnd: str(o.cpf_end),
  };
}
export const addressIsEmpty = (a: Address) => Object.values(a).every((v) => !v.trim());
/** Nothing filled in (who may use it doesn't count). */
export const contactIsEmpty = (c: Contact) => [c.name, c.email, c.phone, c.cpf].every((v) => !v.trim()) && addressIsEmpty(c.address);
/** "Rua das Flores, 123, apto 4 · Centro · São Paulo/SP · 01000-000": the row's detail. */
export function addressLine(a: Address): string {
  const t = (s: string) => s.trim();
  const street = [t(a.street), t(a.number), t(a.complement)].filter(Boolean).join(", ");
  const place = [t(a.city), t(a.state)].filter(Boolean).join("/");
  return [street, t(a.district), place, t(a.zip)].filter(Boolean).join(" · ");
}
const trimmedAddress = (a: Address): Address => ({ street: a.street.trim(), number: a.number.trim(), complement: a.complement.trim(), district: a.district.trim(),
  city: a.city.trim(), state: a.state.trim().toUpperCase(), zip: a.zip.trim() });
const sameAddress = (a: Address, b: Address) => (Object.keys(a) as Array<keyof Address>).every((k) => a[k] === b[k]);
/**
 * Only what changed goes (ContactInfo.save, remote): this device never had the whole CPF to send back, so the
 * CPF goes only when typed. null when nothing changed.
 */
export function contactChange(before: Contact, after: Contact): Record<string, unknown> | null {
  const change: Record<string, unknown> = {};
  if (after.name !== before.name) change.name = after.name.trim();
  if (after.email !== before.email) change.email = after.email.trim();
  if (after.phone !== before.phone) change.phone = after.phone.trim();
  if (after.cpf) change.cpf = after.cpf.trim();
  if (!sameAddress(after.address, before.address)) change.address = trimmedAddress(after.address);
  const ab = JSON.stringify(before.allowed), aa = JSON.stringify(after.allowed);
  if (aa !== ab) change.allowed = after.allowed;
  return Object.keys(change).length ? change : null;
}

/** A saved login as botd lists it (never the password). */
export interface SavedLogin {
  /** "KaBuM!": the name the Bot used. */
  site: string;
  /** "kabum.com.br": for the favicon and the key. */
  host: string;
  /** The e-mail, phone or user name. */
  user: string;
  savedAt: string | null; usedAt: string | null; usedBy: string | null;
  allowed: Allowed;
}
/** botd's list, newest use first. */
export function loginsFrom(raw: unknown): SavedLogin[] {
  const list = Array.isArray(raw) ? raw : [];
  const out = list.filter((x) => x && typeof x === "object").map((x) => {
    const o = x as Record<string, unknown>;
    const host = str(o.host);
    return { site: str(o.site) || host, host, user: str(o.user), savedAt: typeof o.saved_at === "string" ? o.saved_at : null,
      usedAt: typeof o.used_at === "string" ? o.used_at : null, usedBy: typeof o.used_by === "string" ? o.used_by : null, allowed: allowedFrom(o.allowed) };
  });
  return out.sort((a, b) => ((b.usedAt ?? b.savedAt ?? "") < (a.usedAt ?? a.savedAt ?? "") ? -1 : (b.usedAt ?? b.savedAt ?? "") > (a.usedAt ?? a.savedAt ?? "") ? 1 : 0));
}
export type LoginEvent = "logins_list" | "logins_allow" | "logins_password" | "logins_delete";

/** Ajustes › Chaves: a key name botd accepts (uppercase, digits and _, like ELEVENLABS_KEY). */
export const KEY_NAME = /^[A-Z][A-Z0-9_]{1,40}$/;
export type KeyEvent = "keys_list" | "key_put" | "key_delete";

const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
/** botd's payments answer (payments.ts). */
export function paymentsFrom(raw: unknown): PaymentInfo {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const recent = (Array.isArray(p.recent) ? p.recent : []).filter((x) => x && typeof x === "object").map((x) => {
    const o = x as Record<string, unknown>;
    const at = typeof o.at === "string" && !Number.isNaN(Date.parse(o.at)) ? new Date(o.at) : null;
    return { at, amount: num(o.amount, 0), what: str(o.what), site: str(o.site), bot: str(o.bot) };
  });
  return { enabled: p.enabled === true, perPurchase: num(p.per_purchase, 60), perMonth: num(p.per_month, 200),
    bots: Array.isArray(p.bots) ? p.bots.map(String) : [], month: num(p.month, 0), recent };
}
/** What goes to botd to save them. */
export const paymentsMessage = (c: PaymentInfo) => ({ enabled: c.enabled, per_purchase: c.perPurchase, per_month: c.perMonth, bots: c.bots });
export function onePasswordFrom(raw: unknown): OnePasswordInfo {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { enabled: p.enabled === true, bots: Array.isArray(p.bots) ? p.bots.map(String) : [], status: typeof p.status === "string" ? p.status : "missing" };
}
/** "R$ 60" / "R$ 12,50", as Ajustes › Pagamentos shows a limit. */
export const reais = (v: number) => { const d = Math.round(v) === v ? 0 : 2; return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: d, maximumFractionDigits: d }); };
