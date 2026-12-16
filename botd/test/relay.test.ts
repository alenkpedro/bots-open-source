// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The chats' tools (relay.ts): WhatsApp linked straight; Relay left on 28/10.
import { test } from "node:test";
import assert from "node:assert/strict";
import { relayWhen, relayRead, relayDownload, relaySend } from "../src/relay.ts";

test("relayWhen reads a day (a bare until runs to its end) and a time", () => {
  assert.equal(relayWhen("2026-10-19"), new Date(2026, 9, 19).getTime());
  assert.equal(relayWhen("2026-10-19", true), new Date(2026, 9, 20).getTime() - 1);
  assert.equal(relayWhen("2026-10-19T14:00"), new Date(2026, 9, 19, 14).getTime());
  assert.equal(relayWhen("ontem"), null);
});

test("a Relay chat id (an old routine or card) gets told to find the chat again, nothing is sent", async () => {
  assert.match(await relayRead("!beta:relay.local"), /Relay, which isn't part of the Bots anymore/);
  assert.match(await relayDownload("!beta:relay.local", { ids: ["$1"] }, { workspace: "/tmp" }), /relay_find_chat/);
  await assert.rejects(relaySend("!beta:relay.local", "oi"), /era do Relay/);
});
