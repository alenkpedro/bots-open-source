// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The PC's lock screen unlocked by the iPhone (KeyHandoff, E2E.swift): what the phone seals to the QR's key opens here,
// and nothing else does. The sealing below mirrors CryptoKit's (checked against Swift once, 30/10).
import { test } from "node:test";
import assert from "node:assert/strict";
import { handoffRequest, openHandoff, b64, unb64 } from "../src/renderer/lib/e2e.ts";

async function sealLikeThePhone(qr: string, key: Uint8Array): Promise<string> {
  const pub = qr.slice("bots-unlock:".length).split(".")[1];
  const theirs = await crypto.subtle.importKey("raw", unb64(pub.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (pub.length % 4)) % 4)) as BufferSource,
    { name: "ECDH", namedCurve: "P-256" }, false, []);
  const once = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, once.privateKey, 256);
  const base = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  const boxRaw = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("bots-unlock-v1"), info: new Uint8Array() }, base, 256);
  const box = await crypto.subtle.importKey("raw", boxRaw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, box, key as BufferSource));
  const pubOnce = new Uint8Array(await crypto.subtle.exportKey("raw", once.publicKey));
  return b64(new Uint8Array([...pubOnce, ...iv, ...ct]));
}

test("the iPhone's key reaches this lock screen only (Alex, 30/10)", async () => {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const r = await handoffRequest();
  assert.match(r.qr, /^bots-unlock:[0-9a-f-]{36}\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(await openHandoff(await sealLikeThePhone(r.qr, key), r.priv), key);
  const other = await handoffRequest();
  assert.equal(await openHandoff(await sealLikeThePhone(other.qr, key), r.priv), null, "sealed to another screen");
  assert.equal(await openHandoff("bm9wZQ==", r.priv), null);
});
