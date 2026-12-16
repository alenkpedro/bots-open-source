// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// End-to-end encryption, byte-compatible with BotMac/Sources/E2E.swift and botd/src/e2e.ts.
// AES-256-GCM, one 32-byte key per account. See spec/data.md §3.

export const PREFIX = "e1:", LOCKED = "🔒 Mensagem protegida", CHECK_TEXT = "bots-e2e-ok";
const MAGIC = new TextEncoder().encode("BOTSE1");
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32, no I L O U

// Padded standard base64, in chunks (a spread of a whole file would overflow the stack).
export const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
export const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

export type E2EKey = { raw: Uint8Array; key: CryptoKey };
export async function importKey(raw: Uint8Array): Promise<E2EKey> {
  if (raw.length !== 32) throw new Error("key must be 32 bytes");
  return { raw, key: await crypto.subtle.importKey("raw", raw as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]) };
}
export const newKey = () => importKey(crypto.getRandomValues(new Uint8Array(32)));

async function gcmSeal(k: E2EKey, plain: Uint8Array) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, k.key, plain as BufferSource)); // ct ‖ tag
  return cat(iv, ct);
}
async function gcmOpen(k: E2EKey, combined: Uint8Array) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: combined.subarray(0, 12) as BufferSource, tagLength: 128 }, k.key, combined.subarray(12) as BufferSource));
}

// ── groups with colleagues (migration 0049, E2E.swift and botd's e2e.ts) ──
// A shared group has its own key: what's written there is "g1:<key id>:" + the same box, opened with the
// group's key whatever the account's is. The keys this device holds, by id, come from group_keys.
export const GROUP_PREFIX = "g1:";
const GROUP_MAGIC = new TextEncoder().encode("BOTSG1");
export type GroupKey = { id: string; key: E2EKey };
const ring = new Map<string, E2EKey>();
const hex = (u: Uint8Array) => [...u].map((x) => x.toString(16).padStart(2, "0")).join("");
/** The first 16 hex letters of the key's SHA-256: the id written after "g1:". */
export const groupKeyId = async (raw: Uint8Array) => hex(await sha256(raw)).slice(0, 16);
export async function addGroupKey(raw: Uint8Array): Promise<GroupKey> {
  const g = { id: await groupKeyId(raw), key: await importKey(raw) };
  ring.set(g.id, g.key);
  return g;
}
export const groupKey = (id: string) => ring.get(id) ?? null;
export const forgetGroupKeys = () => ring.clear();
/** "e1:" for the account's key, or the group key's id. */
const sealedWith = (v: string) => (v.startsWith(GROUP_PREFIX) ? v.slice(GROUP_PREFIX.length).split(":", 1)[0] : PREFIX);

export const isSealed = (v: unknown): v is string => typeof v === "string" && (v.startsWith(PREFIX) || v.startsWith(GROUP_PREFIX));
/** In a shared group, `group`'s key (the account's is then ignored). Already sealed with that key: as it is;
 *  a text you wrote that only starts with "e1:" is sealed like any other. */
export async function seal(k: E2EKey, text: string, group?: GroupKey | null) {
  if (text === "") return text;
  const key = group?.key ?? k, head = group ? `${GROUP_PREFIX}${group.id}:` : PREFIX;
  if (isSealed(text) && sealedWith(text) === (group?.id ?? PREFIX) && (await open(key, text)) !== null) return text;
  return head + b64(await gcmSeal(key, new TextEncoder().encode(text)));
}
/** Plain text passes through; a wrong or missing key gives null. A group's text opens with that group's key. */
export async function open(k: E2EKey | null, v: string): Promise<string | null> {
  if (!isSealed(v)) return v;
  let key = k, body = v.slice(PREFIX.length);
  if (v.startsWith(GROUP_PREFIX)) {
    const id = sealedWith(v);
    key = ring.get(id) ?? null;
    body = v.slice(GROUP_PREFIX.length + id.length + 1);
  }
  if (!key) return null;
  try { return new TextDecoder().decode(await gcmOpen(key, unb64(body))); } catch { return null; }
}

export const FIELDS: Record<string, { text?: string[]; json?: string[] }> = {
  messages: { text: ["body"], json: ["payload"] }, approvals: { text: ["summary"], json: ["payload"] },
  questions: { text: ["prompt", "answer"], json: ["options"] }, memories: { text: ["text"] },
  conversations: { text: ["title", "draft"], json: ["team"] }, team_items: { text: ["title", "body"] }, bots: { text: ["description"] },
  routines: { text: ["name", "instructions"] }, routine_runs: { text: ["summary"] },
  skills: { text: ["when_to_use", "instructions"] }, runs: { text: ["error"] }, files: { text: ["name"] },
  // Living pages: what the Bot or you wrote (botd's FIELDS.pages); the history the same.
  pages: { text: ["title", "html", "note"] }, page_versions: { text: ["title", "html", "note"] },
};
export const isSealedJSON = (v: unknown): v is { e1: string } =>
  typeof v === "object" && v !== null && !Array.isArray(v) && isSealed((v as any).e1);
export async function sealJSON(k: E2EKey, v: unknown, group?: GroupKey | null): Promise<unknown> {
  if (v == null || isSealedJSON(v)) return v;
  if (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0) return v;
  const out: Record<string, unknown> = { e1: await seal(k, JSON.stringify(v), group) };
  const o = v as any;
  if (Array.isArray(o.attachments)) out.attachments = o.attachments.map((a: any) => ({ file_id: a?.file_id ?? null }));
  if (typeof o.thread_parent_id === "string") out.thread_parent_id = o.thread_parent_id;
  return out;
}
export async function openJSON(k: E2EKey | null, v: unknown) {
  if (!isSealedJSON(v)) return v;
  const t = await open(k, v.e1);
  if (t === null) return { locked: true };
  try { return JSON.parse(t); } catch { return { locked: true }; }
}
/** A row on its way to the database; in a shared group, `group`'s key (with or without an account key). */
export async function sealRow<T extends Record<string, unknown>>(k: E2EKey | null, table: string, row: T, group?: GroupKey | null): Promise<T> {
  const key = group?.key ?? k, f = FIELDS[table]; if (!key || !f) return row;
  const out: any = { ...row };
  for (const c of f.text ?? []) if (typeof out[c] === "string") out[c] = await seal(key, out[c], group);
  for (const c of f.json ?? []) if (c in out) out[c] = await sealJSON(key, out[c], group);
  return out;
}
export async function openRow<T extends Record<string, unknown>>(k: E2EKey | null, table: string, row: T): Promise<T> {
  const f = FIELDS[table]; if (!f) return row;
  let out: any = null;
  for (const c of f.text ?? []) if (isSealed(row[c])) { out ??= { ...row }; out[c] = (await open(k, row[c] as string)) ?? LOCKED; }
  for (const c of f.json ?? []) if (isSealedJSON(row[c])) { out ??= { ...row }; out[c] = await openJSON(k, row[c]); }
  return out ?? row;
}
/** A group's file: "BOTSG1" + the key's id (16 letters), then the same box. */
export async function sealBytes(k: E2EKey, bytes: Uint8Array, group?: GroupKey | null) {
  const head = group ? cat(GROUP_MAGIC, new TextEncoder().encode(group.id)) : MAGIC;
  return cat(head, await gcmSeal(group?.key ?? k, bytes));
}
export async function openBytes(k: E2EKey | null, b: Uint8Array): Promise<Uint8Array | null> {
  let key = k, start = MAGIC.length;
  if (b.length >= 22 && GROUP_MAGIC.every((x, i) => b[i] === x)) {
    key = ring.get(new TextDecoder().decode(b.subarray(6, 22))) ?? null;
    start = 22;
  } else if (b.length < 6 || !MAGIC.every((x, i) => b[i] === x)) return b;
  if (!key) return null;
  try { return await gcmOpen(key, b.subarray(start)); } catch { return null; }
}

// ── handing a group's key to a member ─────────────────────────────────────
// Each account has an X25519 pair derived from its own key (HKDF-SHA256, info "bots-x25519-v1"), so the
// Mac, the iPhone, Windows and botd have the same one; the public half goes in user_keys. A group's key
// reaches a member sealed to it: base64(ephemeral public ‖ nonce ‖ ciphertext ‖ tag), the box's key
// HKDF-SHA256 of the shared secret, salt ephemeral‖recipient public, info "bots-group-key-v1".

const PKCS8_X25519 = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20]);
async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: string) {
  const base = await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: new TextEncoder().encode(info) as BufferSource }, base, 256));
}
const fromB64url = (s: string) => unb64(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
// Unlocking this PC from the iPhone without the recovery code (KeyHandoff in E2E.swift, Alex 30/10): the lock screen
// shows "bots-unlock:<id>.<P-256 public key, x9.63, base64url>"; the iPhone sends the account key sealed to it over the
// private channel: base64(its one-time public key (65) ‖ AES-GCM nonce ‖ ciphertext ‖ tag), the box's key HKDF-SHA256 of
// the ECDH secret, salt "bots-unlock-v1". Only this screen's private half opens it.
export const HANDOFF_SCHEME = "bots-unlock:";
export async function handoffRequest(): Promise<{ id: string; priv: CryptoKey; qr: string }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const id = crypto.randomUUID().toLowerCase();
  return { id, priv: pair.privateKey, qr: `${HANDOFF_SCHEME}${id}.${b64(pub).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}` };
}
export async function openHandoff(sealed: string, priv: CryptoKey): Promise<Uint8Array | null> {
  try {
    const d = unb64(sealed);
    if (d.length <= 65 + 12 + 16) return null;
    const theirs = await crypto.subtle.importKey("raw", d.slice(0, 65) as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, priv, 256));
    const box = await crypto.subtle.importKey("raw", await hkdf(secret, new TextEncoder().encode("bots-unlock-v1"), "") as BufferSource, "AES-GCM", false, ["decrypt"]);
    const raw = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: d.slice(65, 77) as BufferSource }, box, d.slice(77) as BufferSource));
    return raw.length === 32 ? raw : null;
  } catch { return null; }
}

/** The account's pair: the private half's 32 bytes come from the account key. publicKey is base64 (user_keys). */
export async function accountKeyPair(account: Uint8Array): Promise<{ priv: CryptoKey; publicKey: string; publicRaw: Uint8Array }> {
  const seed = await hkdf(account, new Uint8Array(0), "bots-x25519-v1");
  const priv = await crypto.subtle.importKey("pkcs8", cat(PKCS8_X25519, seed) as BufferSource, { name: "X25519" }, true, ["deriveBits"]);
  const jwk = await crypto.subtle.exportKey("jwk", priv);
  const publicRaw = fromB64url(jwk.x!);
  return { priv, publicKey: b64(publicRaw), publicRaw };
}
const groupWrapKey = async (shared: Uint8Array, eph: Uint8Array, recipient: Uint8Array) => importKey(await hkdf(shared, cat(eph, recipient), "bots-group-key-v1"));
const x25519 = async (priv: CryptoKey, pubRaw: Uint8Array) => {
  const pub = await crypto.subtle.importKey("raw", pubRaw as BufferSource, { name: "X25519" }, false, []);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "X25519", public: pub } as never, priv, 256));
};
/** A group's key sealed to a member's public key (base64 from user_keys); null if that key isn't one. */
export async function sealGroupKey(group: Uint8Array, recipientPublic: string): Promise<string | null> {
  try {
    const r = unb64(recipientPublic);
    if (r.length !== 32) return null;
    const eph = (await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"])) as CryptoKeyPair;
    const ephRaw = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
    const wrap = await groupWrapKey(await x25519(eph.privateKey, r), ephRaw, r);
    return b64(cat(ephRaw, await gcmSeal(wrap, group)));
  } catch { return null; }
}
/** The group's key from what was sealed to this account; null if it isn't for it. */
export async function openGroupKey(account: Uint8Array, sealed: string): Promise<Uint8Array | null> {
  try {
    const b = unb64(sealed);
    if (b.length !== 32 + 12 + 32 + 16) return null;
    const { priv, publicRaw } = await accountKeyPair(account);
    const eph = b.subarray(0, 32);
    const wrap = await groupWrapKey(await x25519(priv, eph), eph, publicRaw);
    return await gcmOpen(wrap, b.subarray(32));
  } catch { return null; }
}

// Recovery code: 32-byte key + first 3 bytes of SHA-256(key) = 35 bytes = 280 bits
// = 56 base32 chars, in 14 groups of 4 joined by "-".
const sha256 = async (u: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", u as BufferSource));
export async function recoveryCode(raw: Uint8Array): Promise<string> {
  const bytes = cat(raw, (await sha256(raw)).subarray(0, 3));
  let bits = ""; for (const x of bytes) bits += x.toString(2).padStart(8, "0");
  let s = ""; for (let i = 0; i + 5 <= bits.length && s.length < 56; i += 5) s += ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
  return s.match(/.{4}/g)!.join("-");
}
export async function keyFromRecoveryCode(code: string): Promise<Uint8Array | null> {
  const clean = code.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (clean.length !== 56) return null;
  let bits = "";
  for (const ch of clean) { const v = ALPHABET.indexOf(ch); if (v < 0) return null; bits += v.toString(2).padStart(5, "0"); }
  const bytes = Uint8Array.from(bits.slice(0, 280).match(/.{8}/g)!.map(b => parseInt(b, 2)));
  const key = bytes.subarray(0, 32), sum = bytes.subarray(32, 35), h = await sha256(key);
  return h[0] === sum[0] && h[1] === sum[1] && h[2] === sum[2] ? key.slice() : null;
}
export const QR_SCHEME = "bots-key:";
export const qrText = async (raw: Uint8Array) => QR_SCHEME + await recoveryCode(raw);
export const keyFromQR = (s: string) => s.startsWith(QR_SCHEME) ? keyFromRecoveryCode(s.slice(QR_SCHEME.length)) : Promise.resolve(null);
export const keyMatches = async (k: E2EKey, check: string) => (await open(k, check)) === CHECK_TEXT;
