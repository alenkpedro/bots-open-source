// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A Bot's mascot look in its seed (what it wears, its eyes) and the plush body, as on the Mac (Mascot3DTests.swift).
import { test } from "node:test";
import assert from "node:assert/strict";
import { hueIndex, shapeIndex } from "../src/renderer/lib/mascot.ts";
import { ACCESSORIES, EYES, bakePlush, bare, drawn, fineness, fitLayout, lookSeed, parseLook, slotOf, toggle, withEyes } from "../src/renderer/lib/mascotLook.ts";

test("the seed carries what it wears and its eyes; shape and colour read as before", () => {
  const look = parseLook("m:6:2:beret,glasses,beads");
  assert.deepEqual(look, { shape: 6, hue: 2, accessories: ["beret", "glasses"], eyes: "beads" });
  assert.equal(lookSeed(look), "m:6:2:beret,glasses,beads");
  assert.equal(shapeIndex("m:6:2:beret,glasses,beads"), 6);
  assert.equal(hueIndex("m:6:2:beret,glasses,beads"), 2);
  assert.equal(lookSeed(parseLook("m:6:2")), "m:6:2");
  // A newer app's words are skipped.
  assert.deepEqual(parseLook("m:6:2:tophat,scarf").accessories, ["scarf"]);
  assert.equal(lookSeed(bare(look)), "m:6:2:beads");
});

test("one on the head, one on the face; frog eyes take the hat, the crown takes the head", () => {
  let l = parseLook("m:0:3");
  l = toggle(toggle(toggle(l, "glasses"), "cap"), "sunglasses");
  assert.deepEqual(l.accessories, ["cap", "sunglasses"]);
  l = withEyes(l, "frog");
  assert.deepEqual(l.accessories, ["sunglasses"]);
  assert.equal(toggle(l, "beret").eyes, "big");
  assert.deepEqual(drawn(parseLook("m:0:3:beret,scarf"), true).accessories, ["scarf"]);
  assert.equal(drawn(parseLook("m:12:3:beads"), false).eyes, "big");
});

test("the longest seed fits botd's 40 characters", () => {
  let longest = 0;
  for (const h of ACCESSORIES.filter((a) => slotOf(a) === "head")) for (const f of ACCESSORIES.filter((a) => slotOf(a) === "face"))
    for (const e of EYES) longest = Math.max(longest, lookSeed({ shape: 13, hue: 11, accessories: [h, f], eyes: e }).length);
  assert.ok(longest <= 40, String(longest));
});

test("the plush bakes, opaque in the middle and clear in the corners; a hat shrinks the body to fit", () => {
  const px = bakePlush(0, [0.2, 0.5, 0.9], 32, 64);
  assert.equal(px.length, 64 * 64 * 4);
  assert.equal(px[(32 * 64 + 32) * 4 + 3], 255);
  assert.equal(px[3], 0);
  assert.equal(fineness(20), 0); assert.equal(fineness(48), 1);
  assert.equal(fitLayout(0, [], "big").body, 1);
  assert.ok(fitLayout(0, ["partyHat"], "big").body < 1);
});
