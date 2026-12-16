// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Bot no cursor: where an Apps do Mac action lands and what the label says, all with fakes
// (no cua-driver, no network, nothing from this Mac; the file goes to a temp folder).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActionLocator, actionLabel, noteMacAction, noteMacResult, shortName, writeActivity, type Activity } from "../src/cursor-buddy.ts";

// What cua-driver's get_window_state hands the CLI (the text block next to the screenshot).
const STATE = [
  "window_id=501 pid=77 size=1600x1000 elements=4 snapshot_id=s0000000a",
  "element_token for row [N] = s0000000a:N",
  "",
  "- [0] AXWindow \"Nova mensagem\" [actions=[raise]]",
  "  - [1] AXTextField \"Assunto\" = \"Oi, segredo aqui\" [actions=[confirm]]",
  "  - [2] AXButton (Enviar) [help=\"Enviar\" actions=[press]]",
  "  - [3] AXButton (Grupo com Alex, Tati, Davi, uma mensagem bem longa) [actions=[press]]",
].join("\n");
const WINDOWS = { windows: [{ window_id: 501, pid: 77, app_name: "Mail", bounds: { x: 100, y: 50, width: 800, height: 500 }, is_on_screen: true, z_index: 3 }] };

function harness() {
  ActionLocator.windows.clear();
  const lines: Activity[] = [];
  const asked: unknown[] = [];
  const key = `t-${Math.random()}`;
  const deps = {
    fetchWindows: async (f: unknown) => { asked.push(f); return WINDOWS; },
    write: async (a: Activity) => { lines.push(a); },
    now: () => 1000, wait: async () => {},
  };
  return { lines, asked, key, deps };
}

test("labels: short Portuguese, never the typed text or the value", () => {
  assert.equal(actionLabel("click", {}, "Enviar"), "Clicando em Enviar");
  assert.equal(actionLabel("type_text", { text: "minha senha 123" }, "Assunto"), "Digitando em Assunto");
  assert.equal(actionLabel("set_value", { value: "R$ 500" }, "Valor"), "Preenchendo Valor");
  assert.equal(actionLabel("scroll", { direction: "down" }, undefined, "Safari"), "Rolando no Safari");
  assert.equal(actionLabel("launch_app", { name: "Numbers" }), "Abrindo o Numbers");
  assert.equal(actionLabel("launch_app", { bundle_id: "com.apple.Notes" }), "Abrindo o Notes");
  assert.equal(actionLabel("launch_app", { name: "Agenda" }), "Abrindo a Agenda");
  assert.equal(actionLabel("click", {}, undefined, "Notas"), "Clicando nas Notas");
  assert.equal(actionLabel("press_key", { key: "return" }), "Apertando Enter");
  assert.equal(actionLabel("press_key", { key: "k" }), "Apertando uma tecla");
  assert.equal(actionLabel("hotkey", { keys: ["cmd", "v"] }), "Colando");
  assert.equal(actionLabel("hotkey", { keys: ["cmd", "shift", "4"] }), "Usando um atalho");
  assert.equal(shortName("Grupo com Alex, Tati, Davi, uma mensagem bem longa"), "Grupo com Alex");
  for (const tool of ["type_text", "set_value", "browser_type"]) {
    assert.doesNotMatch(actionLabel(tool, { text: "segredo", value: "segredo" }, "Campo"), /segredo/);
  }
});

test("a pixel click: window bounds plus x/y ÷ the screenshot's pixels per point", async () => {
  const h = harness();
  noteMacResult(h.key, "list_windows", {}, [{ type: "text", text: JSON.stringify(WINDOWS) }]);
  noteMacResult(h.key, "get_window_state", { pid: 77, window_id: 501 }, [{ type: "image", data: "…" }, { type: "text", text: STATE }]);
  await noteMacAction(h.key, "bot-1", "click", { pid: 77, window_id: 501, x: 400, y: 200 }, h.deps);
  // 1600 px across an 800 pt window: 2 px per point.
  assert.deepEqual(h.lines, [{ time: 1000, bot_id: "bot-1", tool: "click", x: 300, y: 150, label: "Clicando no Mail" }]);
});

test("an element token: the row's name in the label; no frame, so the window's middle, marked approx", async () => {
  const h = harness();
  noteMacResult(h.key, "get_window_state", { pid: 77, window_id: 501 }, [{ type: "text", text: STATE }]);
  await noteMacAction(h.key, "bot-1", "click", { element_token: "s0000000a:2" }, h.deps);
  assert.deepEqual(h.asked, [{ pid: 77 }]);               // bounds asked of the driver (read-only list_windows)
  assert.deepEqual(h.lines[0], { time: 1000, bot_id: "bot-1", tool: "click", x: 500, y: 300, label: "Clicando em Enviar", approx: true });
  await noteMacAction(h.key, "bot-1", "type_text", { element_token: "s0000000a:1", text: "Oi, segredo aqui" }, h.deps);
  assert.equal(h.lines[1].label, "Digitando em Assunto");
  assert.doesNotMatch(JSON.stringify(h.lines), /segredo/);
});

test("element frames (tree_format elements): the element's centre, in screen points", async () => {
  const h = harness();
  const json = { window_id: 501, pid: 77, app_name: "Mail", window_bounds: WINDOWS.windows[0].bounds, screenshot_width: 1600, snapshot_id: "s0000000b",
    elements: [{ element_index: 2, element_token: "s0000000b:2", role: "AXButton", label: "Enviar", frame: { x: 820, y: 500, w: 60, h: 20 } }],
    tree_markdown: "- [2] AXButton \"Enviar\"" };
  noteMacResult(h.key, "get_window_state", { pid: 77, window_id: 501 }, [{ type: "text", text: JSON.stringify(json) }]);
  await noteMacAction(h.key, "bot-1", "click", { element_token: "s0000000b:2" }, h.deps);
  assert.deepEqual(h.lines[0], { time: 1000, bot_id: "bot-1", tool: "click", x: 850, y: 510, label: "Clicando em Enviar" });
  // Keys go where the last action was.
  await noteMacAction(h.key, "bot-1", "press_key", { key: "return", pid: 77 }, h.deps);
  assert.deepEqual([h.lines[1].x, h.lines[1].y, h.lines[1].label], [850, 510, "Apertando Enter"]);
});

test("run_steps: one line per step, by name; launch_app finds the app's window a moment later", async () => {
  const h = harness();
  await noteMacAction(h.key, "bot-2", "run_steps", { pid: 77, window_id: 501, steps: [{ set_value: { role: "textfield", name: "Assunto", value: "x" } }, { tool: "click", args: { role: "button", name: "Enviar" } }] }, h.deps);
  assert.deepEqual(h.lines.map((l) => l.label), ["Preenchendo Assunto", "Clicando em Enviar"]);
  await noteMacAction(h.key, "bot-2", "launch_app", { name: "Mail" }, h.deps);
  assert.deepEqual(h.asked.at(-1), { app: "Mail" });
  assert.equal(h.lines.at(-1)!.label, "Abrindo o Mail");
  // Reads aren't shown.
  const before = h.lines.length;
  await noteMacAction(h.key, "bot-2", "get_window_state", { pid: 77, window_id: 501 }, h.deps);
  assert.equal(h.lines.length, before);
});

test("nothing known about the window: no line (never a made-up point)", async () => {
  const h = harness();
  ActionLocator.windows.clear();
  await noteMacAction(h.key, "bot-3", "click", { element_token: "s000000ff:1" }, { ...h.deps, fetchWindows: async () => null });
  assert.equal(h.lines.length, 0);
});

test("the file: folder 0700, file 0600, and it stays small", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "buddy-")), "BotClone");
  const file = join(dir, "agent-activity.jsonl");
  await writeActivity({ time: 1, bot_id: "b", tool: "click", x: 1, y: 2, label: "Clicando" }, file);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8").trim()), { time: 1, bot_id: "b", tool: "click", x: 1, y: 2, label: "Clicando" });
  writeFileSync(file, `${JSON.stringify({ time: 0, pad: "x".repeat(300) })}\n`.repeat(800));
  await writeActivity({ time: 2, bot_id: "b", tool: "click", x: 3, y: 4, label: "Clicando" }, file);
  const text = readFileSync(file, "utf8");
  assert.ok(text.length < 60 * 1024, `kept ${text.length} bytes`);
  const lines = text.trim().split("\n");
  for (const l of lines) JSON.parse(l);                   // only whole lines
  assert.equal(JSON.parse(lines.at(-1)!).time, 2);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});
