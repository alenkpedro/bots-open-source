// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The browser's MCP server (Playwright) for a Bot's screen, with one thing added: while you're in
// control of that screen, the Bot's next browser command waits before it starts, and goes on when you
// hand back. Waiting here (not inside Playwright) lets clicks keep a short timeout: a button that
// can't be clicked fails in seconds and the Bot tries another way, instead of hanging 15 minutes.
//   node browser-hold.ts <takeover file> <playwright cli> [its arguments…]
// The DevTools relay (takeover.ts) still pauses a command already running when you take over.
// Its answers go through browser-guard.ts on the way back: passwords hidden, pages shorter, CAPTCHAs
// sent to you, read_page added; and no command runs longer than its wall clock.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { statSync } from "node:fs";
import { postJson } from "./long-post.ts";
import { BrowserGuard, guardResult, readPageResult, readPageCall, sensitiveCall, evalBoolean, listenForSecrets, READ_PAGE_TOOL, type ToolResult } from "./browser-guard.ts";

/**
 * Short waits, so the Bot moves on: a click on something that can't be clicked (covered, hidden) fails in
 * 10 s instead of hanging up to 15 minutes, as it did (Alex, 20/10: "aumentar a velocidade que os Bots
 * mexem na VM"). Only errors from the page's console come back (less to read every step).
 */
export const BROWSER_FLAGS = ["--cdp-timeout", "120000", "--timeout-action", "10000", "--timeout-navigation", "60000", "--console-level", "error"];

/** The browser's tools that only look or move around (Playwright MCP): no card, no check. The others
 *  (browser_type, browser_click, browser_fill_form, browser_evaluate…) go through the safety floor. */
export const BROWSER_FREE = ["browser_snapshot", "browser_take_screenshot", "browser_navigate", "browser_navigate_back", "browser_navigate_forward", "browser_reload",
  "browser_tabs", "browser_wait_for", "browser_hover", "browser_resize", "browser_close", "browser_console_messages", "browser_network_requests", "browser_find",
  "browser_mouse_move_xy", "browser_mouse_wheel", "browser_verify_element_visible", "browser_verify_list_visible", "browser_verify_text_visible", "browser_verify_value",
  "browser_generate_locator", "browser_highlight", "browser_hide_highlight", "browser_pdf_save", "browser_install"];

/** Whether a command asks the approval bridge first (only for an engine that can't ask, which sets BOTD_BRIDGE_URL). */
export const asksFirst = (name: string) => !BROWSER_FREE.includes(name) && name !== "read_page";

/** The commands that land on one element: the computer's mouse goes there first, so you see it (Alex, 29/10). */
export const POINTED = new Set(["browser_click", "browser_type", "browser_hover", "browser_select_option", "browser_drag"]);
/** Where an element is on the computer's screen: its middle, past the browser's own bars (maximized, no borders). */
export const WHERE = "(el) => { const r = el.getBoundingClientRect(); return [Math.round(window.screenX + (window.outerWidth - window.innerWidth) / 2 + r.left + r.width / 2), " +
  "Math.round(window.screenY + window.outerHeight - window.innerHeight + r.top + r.height / 2)]; }";
/** The point in browser_evaluate's answer ("### Result\n[640, 312]…"), or null. */
export function pointFrom(r: ToolResult | undefined): { x: number; y: number } | null {
  const text = (r?.content ?? []).map((c) => (c as { text?: string }).text ?? "").join("\n");
  const m = /\[\s*(-?\d+)\s*,\s*(-?\d+)\s*\]/.exec(text);
  return m && !r?.isError ? { x: Number(m[1]), y: Number(m[2]) } : null;
}

/** Same as screens.ts inControlOf: the mark is there and fresh (an older one is stale). */
export function marked(file: string, now = Date.now()) {
  const st = statSync(file, { throwIfNoEntry: false });
  return !!st && now - st.mtimeMs < 30 * 60_000;
}

/** Runs once the screen is the Bot's again (right away if you aren't in control). */
export async function whenFree(file: string, pollMs = 500) {
  while (file && marked(file)) await new Promise((r) => setTimeout(r, pollMs));
}

/**
 * How long one command may take before the Bot gets an error instead of waiting: 90 s (a page that
 * never settles, an evaluate stuck in a loop). A wait the Bot asked for (browser_wait_for time) gets
 * that much more. BOTD_BROWSER_CALL_MS overrides it (tests).
 */
export function wallClock(name: string, args: Record<string, unknown> = {}) {
  const base = Number(process.env.BOTD_BROWSER_CALL_MS) || 90_000;
  const wait = name === "browser_wait_for" && typeof args.time === "number" ? args.time * 1000 : 0;
  return base + wait;
}

export function timedOut(name: string, ms: number) {
  return {
    content: [{ type: "text", text: `### Error\n${name} didn't finish in ${Math.round(ms / 1000)} s, so it was stopped. The page may be slow or stuck: ` +
      "take a browser_snapshot to see where it is and try another way (a simpler step, or browser_navigate again)." }],
    isError: true,
  };
}

type Rpc = { jsonrpc?: string; id?: string | number; method?: string; params?: { name?: string; arguments?: Record<string, unknown> }; result?: ToolResult & { tools?: unknown[] }; error?: unknown };
const parse = (line: string): Rpc | null => { try { const v = JSON.parse(line); return v && typeof v === "object" ? v : null; } catch { return null; } };

// Run as a program (the source in development, the sealed .mjs in the apps), not just imported.
if (/browser-hold\.(ts|mjs)$/.test(process.argv[1] ?? "")) {
  const [file, ...server] = process.argv.slice(2);
  const child = spawn(process.execPath, server, { stdio: ["pipe", "pipe", "inherit"] });
  child.on("exit", (code) => process.exit(code ?? 0));
  const guard = new BrowserGuard();
  if (file) void listenForSecrets(file, guard);
  const out = (msg: unknown) => process.stdout.write(JSON.stringify(msg) + "\n");
  const toChild = (msg: unknown) => child.stdin.write(JSON.stringify(msg) + "\n");
  const bridge = process.env.BOTD_BRIDGE_URL ?? "";
  const post = (path: string, body: unknown) => postJson(`${bridge}${path}`, process.env.BOTD_APPROVE_TOKEN ?? "", body);

  // The Bot's calls waiting for an answer (what they were, so the answer can be guarded), and ours.
  const calls = new Map<string, { name: string; args: Record<string, unknown>; timer: NodeJS.Timeout }>();
  const lists = new Set<string>();
  const late = new Set<string>();   // timed out: their answer, if it ever comes, is dropped
  const ours = new Map<string, (r: ToolResult | undefined) => void>();
  let n = 0;
  const ask = (ref: string) => new Promise<boolean>((done) => {
    const id = `browser-hold-${++n}`;
    const timer = setTimeout(() => { ours.delete(id); done(true); }, 5_000);
    ours.set(id, (r) => { clearTimeout(timer); const b = evalBoolean(r); done(b ?? true); });
    toChild({ jsonrpc: "2.0", id, method: "tools/call", params: sensitiveCall(ref) });
  });
  const locate = (args: Record<string, unknown>) => new Promise<{ x: number; y: number } | null>((done) => {
    const id = `browser-hold-${++n}`;
    const timer = setTimeout(() => { ours.delete(id); done(null); }, 2_000);
    ours.set(id, (r) => { clearTimeout(timer); done(pointFrom(r)); });
    toChild({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "browser_evaluate", arguments: { function: WHERE, element: String(args.element ?? "o elemento"), target: args.target ?? args.ref } } });
  });
  const arm = (key: string, id: string | number, name: string, ms: number): NodeJS.Timeout => setTimeout(() => {
    const call = calls.get(key);
    if (!call) return;
    // You're at the screen (the relay paused it for you): that time isn't the command's.
    if (file && marked(file)) { call.timer = arm(key, id, name, ms); return; }
    calls.delete(key);
    late.add(key);
    out({ jsonrpc: "2.0", id, result: timedOut(name, ms) });
    toChild({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id, reason: "timeout" } });
  }, ms);

  // In order: a command held for you holds the ones after it too.
  let queue = Promise.resolve();
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    queue = queue.then(async () => {
      const msg = parse(line);
      if (msg?.method === "tools/call" && msg.id !== undefined) {
        await whenFree(file);
        const name = String(msg.params?.name ?? ""), args = msg.params?.arguments ?? {};
        // An engine that can't ask (Codex): the clicks and typing go to the bridge, where the floor sees them.
        if (bridge && process.env.BOTD_BROWSER_ASK === "1" && asksFirst(name)) {
          const refused = await post("/approve", { tool_name: `mcp__browser__${name}`, input: args })
            .then(({ ok, body }) => ok && body.decision === "approved" ? null : String(body.message ?? "The owner did not allow this."))
            .catch((e: Error) => `Couldn't reach the owner for approval (${e.message}).`);
          if (refused) { out({ jsonrpc: "2.0", id: msg.id, result: { isError: true, content: [{ type: "text", text: refused }] } }); return; }
        }
        // The computer's mouse slides to the element first (a little over 0.2 s; never more than 1.5 s held).
        if (bridge && POINTED.has(name) && (args.target ?? args.ref)) {
          const at = await locate(args);
          // What and on which element too, for the Bot's mascot on the apps watching (screen-pointer.ts).
          if (at) await Promise.race([post("/browser_cursor", { ...at, tool: name, element: typeof args.element === "string" ? args.element : undefined }).catch(() => null), new Promise((r) => setTimeout(r, 1_500))]);
        }
        const key = JSON.stringify(msg.id), ms = wallClock(name, args);
        calls.set(key, { name, args, timer: arm(key, msg.id, name, ms) });
        if (name === "read_page") { toChild({ ...msg, params: { ...msg.params, ...readPageCall(args) } }); return; }
      } else if (msg?.method === "tools/list" && msg.id !== undefined) lists.add(JSON.stringify(msg.id));
      child.stdin.write(line + "\n");
    });
  });
  lines.on("close", () => { void queue.then(() => child.stdin.end()); });

  // Answers, in the order they're ready (JSON-RPC matches them by id).
  createInterface({ input: child.stdout }).on("line", (line) => {
    const msg = parse(line);
    const key = msg?.id !== undefined ? JSON.stringify(msg.id) : "";
    if (msg && typeof msg.id === "string" && ours.has(msg.id)) { ours.get(msg.id)!(msg.result); ours.delete(msg.id); return; }
    if (msg && lists.delete(key) && Array.isArray(msg.result?.tools)) {
      out({ ...msg, result: { ...msg.result, tools: [...msg.result.tools, READ_PAGE_TOOL] } });
      return;
    }
    const call = msg && key ? calls.get(key) : undefined;
    if (!call) { if (!late.delete(key)) process.stdout.write(line + "\n"); return; }
    calls.delete(key);
    clearTimeout(call.timer);
    if (!msg!.result) { process.stdout.write(line + "\n"); return; }
    const guarded = call.name === "read_page" ? Promise.resolve(readPageResult(guard, msg!.result))
      : guardResult(guard, call.name, call.args, msg!.result, { ask });
    // A check that broke never lets the raw answer through: it could hold a password.
    void guarded.catch(() => ({ content: [{ type: "text", text: "### Error\nThe browser's answer couldn't be checked, so it was withheld. Try again." }], isError: true }))
      .then((result) => out({ ...msg, result }));
  });
}
