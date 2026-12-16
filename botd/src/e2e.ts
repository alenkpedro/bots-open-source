// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// End-to-end encryption of what people write and what the Bots answer. One key per account, made
// on the Mac (the app writes it to e2e.key next to supabase.json, readable only by you), carried to
// the iPhone by QR and kept on paper as a recovery code. The database only ever sees "e1:…": not
// the server, not whoever runs it. Structure stays readable (ids, kinds, times) so the database can
// still link things and hand out work.
//
// Format: "e1:" + base64(nonce 12 bytes ‖ ciphertext ‖ tag 16 bytes), AES-256-GCM. The same bytes
// CryptoKit's AES.GCM.SealedBox.combined makes, so the apps and botd read each other's.
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const PREFIX = "e1:";
/** What a reader shows for something it can't open (a wrong or missing key). */
export const LOCKED = "🔒 Mensagem protegida";

export type Key = Buffer;

// ── groups with colleagues (migration 0049) ───────────────────────────────
// A shared group has its own key: what's written there is "g1:<key id>:" + the same AES-GCM box, so any
// member's app or botd opens it with the group's key, which none of them has to guess from context.
export const GROUP_PREFIX = "g1:";
export type GroupKey = { id: string; key: Key };
/** The group keys this process holds, by id (botd loads them from group_keys). */
const ring = new Map<string, Key>();
export const groupKeyId = (key: Key) => createHash("sha256").update(key).digest("hex").slice(0, 16);
export function addGroupKey(key: Key): GroupKey {
  const id = groupKeyId(key);
  ring.set(id, key);
  return { id, key };
}
export const forgetGroupKeys = () => ring.clear();
const isGroup = (k: Key | GroupKey): k is GroupKey => !Buffer.isBuffer(k);
const raw = (k: Key | GroupKey) => (isGroup(k) ? k.key : k);

export function newKey(): Key { return randomBytes(32); }

/** The account's key on this Mac, if encryption is on (null: everything stays as it was). */
export function loadKey(dataDir: string): Key | null {
  const p = join(dataDir, "e2e.key");
  if (!existsSync(p)) return null;
  const k = Buffer.from(readFileSync(p, "utf8").trim(), "base64");
  return k.length === 32 ? k : null;
}

export const isSealed = (v: unknown): v is string => typeof v === "string" && (v.startsWith(PREFIX) || v.startsWith(GROUP_PREFIX));

export function seal(key: Key | GroupKey, text: string): string {
  // Nothing to hide, or already sealed with this key; a text that only starts with "e1:" is sealed too.
  if (text === "" || (isSealed(text) && sealedWith(text) === (isGroup(key) ? key.id : PREFIX) && open(raw(key), text) !== null)) return text;
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", raw(key), nonce);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return (isGroup(key) ? `${GROUP_PREFIX}${key.id}:` : PREFIX) + Buffer.concat([nonce, body, c.getAuthTag()]).toString("base64");
}
/** "e1:" for the account's key, or the group key's id. */
const sealedWith = (v: string) => (v.startsWith(GROUP_PREFIX) ? v.slice(GROUP_PREFIX.length).split(":", 1)[0] : PREFIX);

/** Plain text passes through (written before encryption was on); a wrong key gives null. A group's
 *  text opens with that group's key, whatever key is passed. */
export function open(key: Key | null, value: string): string | null {
  if (!isSealed(value)) return value;
  let body = value.slice(PREFIX.length);
  if (value.startsWith(GROUP_PREFIX)) {
    const id = sealedWith(value);
    key = ring.get(id) ?? null;
    body = value.slice(GROUP_PREFIX.length + id.length + 1);
  }
  if (!key) return null;
  try {
    const raw = Buffer.from(body, "base64");
    const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString("utf8");
  } catch { return null; }
}

// ── which columns hold what people wrote ──────────────────────────────────

/** Text columns, and JSON columns (sealed whole as {"e1": …}). Everything else stays readable. */
export const FIELDS: Record<string, { text?: string[]; json?: string[] }> = {
  messages: { text: ["body"], json: ["payload"] },
  approvals: { text: ["summary"], json: ["payload"] },
  questions: { text: ["prompt", "answer"], json: ["options"] },
  memories: { text: ["text"] },
  conversations: { text: ["title", "draft"], json: ["team"] },
  team_items: { text: ["title", "body"] },
  pages: { text: ["title", "html", "note"] },
  page_versions: { text: ["title", "html", "note"] },
  bots: { text: ["description"] },
  routines: { text: ["name", "instructions"] },
  routine_runs: { text: ["summary"] },
  skills: { text: ["when_to_use", "instructions"] },
  runs: { text: ["error"] },
  files: { text: ["name"] },
};

/** A JSON value, sealed. What send_message reads stays outside: the attachments' file ids (it
 *  links the files to the message by them) and thread_parent_id. Names and everything else go inside. */
export function sealJSON(key: Key | GroupKey, value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (isSealedJSON(value)) return value;
  if (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0) return value; // {} says nothing
  const out: Record<string, unknown> = { e1: seal(key, JSON.stringify(value)) };
  const v = value as { attachments?: unknown; thread_parent_id?: unknown };
  if (Array.isArray(v.attachments)) out.attachments = v.attachments.map((a) => ({ file_id: (a as { file_id?: unknown })?.file_id ?? null }));
  if (typeof v.thread_parent_id === "string") out.thread_parent_id = v.thread_parent_id; // send_message reads it
  return out;
}

export const isSealedJSON = (v: unknown): v is { e1: string } =>
  typeof v === "object" && v !== null && !Array.isArray(v) && isSealed((v as { e1?: unknown }).e1);

export function openJSON(key: Key | null, value: unknown): unknown {
  if (!isSealedJSON(value)) return value;
  const text = open(key, value.e1);
  if (text === null) return { locked: true };
  try { return JSON.parse(text); } catch { return { locked: true }; }
}

/** A row (or an update's patch) on its way to the database. */
export function sealRow<T extends Record<string, unknown>>(key: Key | GroupKey | null, table: string, row: T): T {
  const f = FIELDS[table];
  if (!key || !f) return row;
  const out: Record<string, unknown> = { ...row };
  for (const c of f.text ?? []) if (typeof out[c] === "string") out[c] = seal(key, out[c] as string);
  for (const c of f.json ?? []) if (c in out) out[c] = sealJSON(key, out[c]);
  return out as T;
}

/** A row from the database, readable again. What can't be opened says so instead of showing noise. */
export function openRow<T extends Record<string, unknown>>(key: Key | null, table: string, row: T): T {
  const f = FIELDS[table];
  if (!f) return row;
  let out: Record<string, unknown> | null = null;
  const set = (c: string, v: unknown) => { out ??= { ...row }; out[c] = v; };
  for (const c of f.text ?? []) if (isSealed(row[c])) set(c, open(key, row[c] as string) ?? LOCKED);
  for (const c of f.json ?? []) if (isSealedJSON(row[c])) {
    const opened = openJSON(key, row[c]) as { locked?: boolean } | unknown[];
    set(c, !Array.isArray(opened) && opened?.locked && c === "options" ? [] : opened); // a list stays a list
  }
  return (out ?? row) as T;
}

/** A row that still has something readable in it (written before encryption, or by an old app). */
export function needsSealing(table: string, row: Record<string, unknown>): boolean {
  const f = FIELDS[table];
  if (!f) return false;
  return (f.text ?? []).some((c) => typeof row[c] === "string" && row[c] !== "" && !isSealed(row[c]))
    || (f.json ?? []).some((c) => row[c] != null && !isSealedJSON(row[c]) && !(typeof row[c] === "object" && !Array.isArray(row[c]) && Object.keys(row[c] as object).length === 0));
}

// ── files in Storage ───────────────────────────────────────────────────────

const FILE_MAGIC = Buffer.from("BOTSE1");
/** A group's file: "BOTSG1" + the key's id (16 letters), then the same box. */
const GROUP_FILE_MAGIC = Buffer.from("BOTSG1");
export function sealBytes(key: Key | GroupKey, bytes: Uint8Array): Uint8Array {
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", raw(key), nonce);
  const body = Buffer.concat([c.update(bytes), c.final()]);
  const head = isGroup(key) ? Buffer.concat([GROUP_FILE_MAGIC, Buffer.from(key.id)]) : FILE_MAGIC;
  return Buffer.concat([head, nonce, body, c.getAuthTag()]);
}
export function openBytes(key: Key | null, bytes: Uint8Array): Uint8Array | null {
  const b = Buffer.from(bytes);
  let start = FILE_MAGIC.length;
  if (b.length >= 22 && b.subarray(0, 6).equals(GROUP_FILE_MAGIC)) {
    key = ring.get(b.subarray(6, 22).toString()) ?? null;
    start = 22;
  } else if (b.length < FILE_MAGIC.length || !b.subarray(0, FILE_MAGIC.length).equals(FILE_MAGIC)) return bytes; // a plain file
  if (!key) return null;
  try {
    const raw = b.subarray(start);
    const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]);
  } catch { return null; }
}

// ── the recovery code (and what the QR carries) ───────────────────────────

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford: no I, L, O, U

/** 32 bytes → 52 letters, plus 4 of checksum (a typo is caught), in groups of 4: "7K2M-…". */
export function recoveryCode(key: Key): string {
  const sum = createHash("sha256").update(key).digest().subarray(0, 3);
  let bits = "";
  for (const byte of Buffer.concat([key, sum])) bits += byte.toString(2).padStart(8, "0");
  let s = "";
  for (let i = 0; i + 5 <= bits.length && s.length < 56; i += 5) s += ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
  return s.match(/.{4}/g)!.join("-");
}

/** Back from the code (spaces, dashes, case, O/0 and I/L/1 mix-ups forgiven); null if it doesn't check out. */
export function keyFromRecoveryCode(code: string): Key | null {
  const clean = code.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (clean.length !== 56) return null;
  let bits = "";
  for (const ch of clean) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
    bits += v.toString(2).padStart(5, "0");
  }
  const bytes = Buffer.from(bits.slice(0, 280).match(/.{8}/g)!.map((b) => parseInt(b, 2))); // 35 bytes
  const key = bytes.subarray(0, 32), sum = bytes.subarray(32, 35);
  return createHash("sha256").update(key).digest().subarray(0, 3).equals(sum) ? Buffer.from(key) : null;
}

/** What's stored per account so a device can tell a code or QR is the right one before using it. */
export const CHECK_TEXT = "bots-e2e-ok";
export const keyMatches = (key: Key, check: string) => open(key, check) === CHECK_TEXT;

// ── handing a group's key to a member ─────────────────────────────────────
// Each account has an X25519 pair derived from its own key, so its app (Mac, iPhone) and its botd have
// the same one without passing anything around; the public half goes in user_keys. A group's key goes
// to a member sealed to that public key (group_keys.sealed): only their devices open it.
// Sealed: base64(ephemeral public 32 ‖ nonce 12 ‖ ciphertext 32 ‖ tag 16), the box's key HKDF-SHA256 of
// the shared secret with salt ephemeral‖recipient public and info "bots-group-key-v1".

const PKCS8_X25519 = Buffer.from("302e020100300506032b656e04220420", "hex");

function x25519Private(seed: Buffer) {
  return createPrivateKey({ key: Buffer.concat([PKCS8_X25519, seed]), format: "der", type: "pkcs8" });
}
const publicBytes = (k: ReturnType<typeof createPublicKey>) => (k.export({ format: "der", type: "spki" }) as Buffer).subarray(-32);
const publicKeyOf = (raw32: Buffer) => createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b656e032100", "hex"), raw32]), format: "der", type: "spki" });

/** The account's pair: the private half's 32 bytes come from the account key (HKDF, "bots-x25519-v1"). */
export function accountKeyPair(accountKey: Key) {
  const seed = Buffer.from(hkdfSync("sha256", accountKey, Buffer.alloc(0), "bots-x25519-v1", 32));
  const priv = x25519Private(seed);
  return { priv, publicKey: publicBytes(createPublicKey(priv)).toString("base64") };
}

const wrapKey = (shared: Buffer, eph: Buffer, recipient: Buffer) =>
  Buffer.from(hkdfSync("sha256", shared, Buffer.concat([eph, recipient]), "bots-group-key-v1", 32));

export function sealGroupKey(groupKey: Key, recipientPublic: string): string {
  const recipient = Buffer.from(recipientPublic, "base64");
  const eph = generateKeyPairSync("x25519");
  const ephPub = publicBytes(eph.publicKey);
  const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: publicKeyOf(recipient) });
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", wrapKey(shared, ephPub, recipient), nonce);
  const body = Buffer.concat([c.update(groupKey), c.final()]);
  return Buffer.concat([ephPub, nonce, body, c.getAuthTag()]).toString("base64");
}

/** The group's key from what was sealed to this account; null if it isn't for it. */
export function openGroupKey(accountKey: Key, sealed: string): Key | null {
  try {
    const b = Buffer.from(sealed, "base64");
    if (b.length !== 32 + 12 + 32 + 16) return null;
    const { priv, publicKey } = accountKeyPair(accountKey);
    const eph = b.subarray(0, 32);
    const shared = diffieHellman({ privateKey: priv, publicKey: publicKeyOf(eph) });
    const d = createDecipheriv("aes-256-gcm", wrapKey(shared, eph, Buffer.from(publicKey, "base64")), b.subarray(32, 44));
    d.setAuthTag(b.subarray(b.length - 16));
    return Buffer.concat([d.update(b.subarray(44, 76)), d.final()]);
  } catch { return null; }
}
