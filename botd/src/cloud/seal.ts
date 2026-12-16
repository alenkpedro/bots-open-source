// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The hand-off to the cloud, sealed so only the supervisor opens it (Bots na nuvem). The Mac's botd
// puts in it what the cloud copy needs to work as you (a one-time sign-in, the account's encryption
// key, the key of the logins bundle, API keys) and seals it with the supervisor's public key (an
// X25519 key the owner publishes in cloud_config). It goes through the database (cloud_state.handoff)
// but the database only ever sees the sealed text.
//
// Format: "cs1:" + base64(ephemeral public key (raw, 32) | nonce (12) | AES-256-GCM ciphertext | tag (16)),
// the AES key derived with HKDF-SHA256 from the X25519 shared secret.

import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from "node:crypto";

const PREFIX = "cs1:";
const INFO = Buffer.from("bots-cloud-handoff-v1");
// The DER prefix of an X25519 SubjectPublicKeyInfo; the raw 32-byte key follows it.
const SPKI_X25519 = Buffer.from("302a300506032b656e032100", "hex");

/** What the Mac hands to the cloud. */
export type Handoff = {
  /** device-session's one-time magic-link token for the account (botd signs in with it once). */
  token_hash: string;
  /** The account's end-to-end key (e2e.key), base64; absent when encryption is off. */
  e2e_key?: string;
  /** The key that seals the logins bundle between the Mac and the cloud, base64. */
  logins_key: string;
  /** API keys the Mac has (ANTHROPIC_API_KEY…), as environment variables for the cloud botd. */
  env?: Record<string, string>;
  /** Who sent it and when (for the logs). */
  from: string; at: string;
};

export function newSupervisorKeys(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return { publicKey: rawPublic(publicKey).toString("base64"), privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
}

const rawPublic = (k: KeyObject) => (k.export({ type: "spki", format: "der" }) as Buffer).subarray(SPKI_X25519.length);
const publicFromRaw = (raw: Buffer) => createPublicKey({ key: Buffer.concat([SPKI_X25519, raw]), format: "der", type: "spki" });

function aesKey(shared: Buffer, ephemeral: Buffer, recipient: Buffer) {
  return Buffer.from(hkdfSync("sha256", shared, Buffer.concat([ephemeral, recipient]), INFO, 32));
}

/** Seals `value` (JSON) for the holder of `publicKeyB64`'s private key. */
export function sealFor(publicKeyB64: string, value: unknown): string {
  const recipientRaw = Buffer.from(publicKeyB64, "base64");
  if (recipientRaw.length !== 32) throw new Error("the supervisor's public key isn't an X25519 key");
  const eph = generateKeyPairSync("x25519");
  const ephRaw = rawPublic(eph.publicKey);
  const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: publicFromRaw(recipientRaw) });
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", aesKey(shared, ephRaw, recipientRaw), nonce);
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return PREFIX + Buffer.concat([ephRaw, nonce, body, c.getAuthTag()]).toString("base64");
}

/** Opens what sealFor made, with the private key (PEM). Null when it isn't for this key or was changed. */
export function openWith(privateKeyPem: string, sealed: string): unknown | null {
  if (!sealed.startsWith(PREFIX)) return null;
  try {
    const raw = Buffer.from(sealed.slice(PREFIX.length), "base64");
    const ephRaw = raw.subarray(0, 32), nonce = raw.subarray(32, 44), tag = raw.subarray(raw.length - 16), body = raw.subarray(44, raw.length - 16);
    const priv = createPrivateKey(privateKeyPem);
    const myRaw = rawPublic(createPublicKey(priv));
    const shared = diffieHellman({ privateKey: priv, publicKey: publicFromRaw(ephRaw) });
    const d = createDecipheriv("aes-256-gcm", aesKey(shared, ephRaw, myRaw), nonce);
    d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(body), d.final()]).toString("utf8"));
  } catch { return null; }
}
