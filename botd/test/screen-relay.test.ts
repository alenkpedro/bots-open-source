// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { inputCommand, parseStats } from "../src/screen-relay.ts";

test("the computer's use: processor % between two samples, memory and disk in bytes", () => {
  assert.deepEqual(parseStats("1000 800 1200 900\n4000000000 1000000000\n30000000000 9000000000\n"),
    { cpu: 50, mem_total: 4000000000, mem_used: 1000000000, disk_total: 30000000000, disk_used: 9000000000 });
  assert.equal(parseStats("nada"), null);
});

test("phone input becomes a safe xdotool command, or nothing", () => {
  assert.equal(inputCommand({ type: "tap", x: 0.5, y: 0.5 }), "xdotool mousemove 640 400 click 1");
  assert.equal(inputCommand({ type: "tap", x: 9, y: -3 }), "xdotool mousemove 1279 0 click 1", "clamped to the screen");
  assert.equal(inputCommand({ type: "down", x: 0.5, y: 0.5 }), "xdotool mousemove 640 400 mousedown 1");
  assert.equal(inputCommand({ type: "up", x: 0, y: 1 }), "xdotool mousemove 0 799 mouseup 1");
  assert.equal(inputCommand({ type: "text", text: "it's; rm -rf /" }), `xdotool type --delay 12 -- 'it'\\''s; rm -rf /'`, "quoted, never run");
  assert.equal(inputCommand({ type: "key", key: "Return" }), "xdotool key Return");
  assert.equal(inputCommand({ type: "key", key: "ctrl+alt+Delete; reboot" }), null, "only known keys");
  assert.equal(inputCommand({ type: "scroll", dy: -3 }), "xdotool click --repeat 3 4");
  assert.equal(inputCommand({ type: "shell", cmd: "ls" }), null);
});

test("the phone's gestures become xdotool commands: move, right click, drag, paste, sideways scroll", async () => {
  const { inputCommand } = await import("../src/screen-relay.ts");
  assert.equal(inputCommand({ type: "move", x: 0.5, y: 0.5 }), "xdotool mousemove 640 400");
  assert.equal(inputCommand({ type: "rightclick", x: 0, y: 1 }), "xdotool mousemove 0 799 click 3");
  assert.equal(inputCommand({ type: "drag", x: 0, y: 0, x2: 1, y2: 1 }), "xdotool mousemove 0 0 mousedown 1 mousemove --sync 1279 799 mouseup 1");
  assert.equal(inputCommand({ type: "paste", text: "oi 'Alex'" }), "xdotool type --delay 8 -- 'oi '\\''Alex'\\'''");
  assert.equal(inputCommand({ type: "scroll", dx: -2 }), "xdotool click --repeat 2 6");
  assert.equal(inputCommand({ type: "key", key: "ctrl+v" }), "xdotool key ctrl+v");
  assert.equal(inputCommand({ type: "key", key: "rm -rf" }), null);
});

test("the phone's Atalhos menu: the shortcuts it sends are known keys (Pessoa1)", async () => {
  const { inputCommand } = await import("../src/screen-relay.ts");
  for (const key of ["ctrl+a", "ctrl+x", "ctrl+z", "ctrl+shift+z", "ctrl+f", "ctrl+r", "ctrl+t", "ctrl+shift+t", "ctrl+w", "ctrl+l", "alt+Left", "alt+Right"])
    assert.equal(inputCommand({ type: "key", key }), `xdotool key ${key}`);
  assert.equal(inputCommand({ type: "key", key: "ctrl+alt+Delete" }), null);
  assert.equal(inputCommand({ type: "key", key: "super" }), null);
});

test("Copiar para o telefone reads the clipboard after the ctrl+c before it, in order", async () => {
  const { inputQueue, COPY_COMMAND } = await import("../src/screen-relay.ts");
  const ran: string[] = [];
  let copied = "antes";
  const enqueue = inputQueue(async (cmd) => {
    await new Promise((r) => setTimeout(r, cmd === "xdotool key ctrl+c" ? 20 : 1)); // the copy is the slow one
    ran.push(cmd);
    if (cmd === "xdotool key ctrl+c") copied = "depois";
    return { output: cmd === COPY_COMMAND ? copied : "" };
  }, () => {});
  const got = new Promise<string>((done) => {
    enqueue("xdotool key ctrl+c", false);
    enqueue(COPY_COMMAND, false, 30_000, done);
  });
  assert.equal(await got, "depois");
  assert.deepEqual(ran, ["xdotool key ctrl+c", COPY_COMMAND]);
});

test("pointer moves waiting in the queue collapse into the newest", async () => {
  const { inputQueue } = await import("../src/screen-relay.ts");
  const ran: string[] = [];
  let finish!: () => void;
  const all = new Promise<void>((r) => { finish = r; });
  const enqueue = inputQueue(async (cmd) => { ran.push(cmd); if (cmd === "click") finish(); return { output: "" }; }, () => {});
  enqueue("first", false);
  enqueue("move 1", true); enqueue("move 2", true); enqueue("move 3", true);
  enqueue("click", false);
  await all;
  assert.deepEqual(ran, ["first", "move 3", "click"]);
});
