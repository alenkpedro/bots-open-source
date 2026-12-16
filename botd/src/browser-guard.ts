// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What browser-hold does to each answer of the browser (Playwright's MCP) before the Bot reads it:
// hides passwords and codes, sends a shorter page (unchanged pages become one line, a page that
// barely changed only its changes, a huge one is cut), spots CAPTCHAs (so the Bot asks you instead of
// looping), and adds read_page, the page's text without the tree. Pure functions plus one small
// listener, so the tests need no browser.
// Masking idea adapted from openbot's agent-computer/src/secret-masking.ts and challenge.ts (MIT).

import { createServer, connect } from "node:net";
import { readdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

/** A snapshot sent to the Bot is at most this long (Edu re-read ~390k tokens a step with whole pages). */
export const SNAPSHOT_BUDGET = 20_000;
/** Any one answer's text, snapshot included. */
export const RESULT_CAP = 25_000;
/** read_page's text. */
export const READ_PAGE_CAP = 30_000;
/** What a hidden value reads as: says something is there, not what. */
export const MASK = "[oculto]";

/**
 * Playwright's snapshot shows what's typed in a field, and an <input type=password> is just a
 * "textbox" there, value and all (`textbox "Senha" [ref=e4]: hunter2`). These fields never show it.
 */
export const SENSITIVE_SELECTOR = [
  "input[type=password]", 'input[autocomplete~="one-time-code"]', 'input[autocomplete~="current-password"]',
  'input[autocomplete~="new-password"]', 'input[autocomplete~="cc-number"]', 'input[autocomplete~="cc-csc"]',
].join(", ");
const SECRET_NAME = /pass(word|code|phrase)?\b|senha|contrase[ñn]a|passwort|mot de passe|\bpin\b|one.?time|\botp\b|2fa|verifica|c[óo]digo|\bcode\b|token|cvv|cvc|security|seguran[çc]a/i;
const PLAIN_CODE = /zip|postal|promo|coupon|cupom|\bcep\b|discount|desconto|country|pa[íi]s|area code|ddd/i;
const VALUE_LINE = /^(\s*-\s+)(textbox|searchbox|combobox|spinbutton)((?:\s+"(?:[^"\\]|\\.)*")?)((?:\s+\[[^\]]*\])*):\s(.+)$/;

/** The field's name says it holds a password or a code (and not a zip or promo code). */
export function secretName(name: string) {
  return SECRET_NAME.test(name) && !PLAIN_CODE.test(name);
}

const unquote = (v: string) => {
  const t = v.trim();
  if (t.startsWith('"') && t.endsWith('"')) { try { return JSON.parse(t) as string; } catch { /* as is */ } }
  if (t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  return t;
};

/** One Bot's browser: what it must never show, and the last page it saw. */
export class BrowserGuard {
  readonly secrets = new Set<string>();
  /** Fields a secret went into, or that the page says are password/code fields. */
  readonly secretRefs = new Set<string>();
  private plainRefs = new Set<string>();
  private last = new Map<string, { text: string; note: boolean }>();
  url = "";

  /** A password or code typed for the Bot (site-login): hidden wherever it shows up from now on. */
  addSecret(value: string) {
    const v = value?.trim();
    if (v && v.length >= 3) this.secrets.add(v);
  }

  /** Every known secret out of a text (also as it looks inside JSON). */
  scrub(text: string) {
    let out = text;
    for (const s of [...this.secrets].sort((a, b) => b.length - a.length)) {
      if (s.length < 4) continue;   // a 3-digit code would wipe numbers all over the page; its field is still hidden
      out = out.split(s).join(MASK);
      const json = JSON.stringify(s).slice(1, -1);
      if (json !== s) out = out.split(json).join(MASK);
    }
    return out;
  }

  /**
   * The snapshot with password and code fields hidden. `ask` asks the page whether a filled field is a
   * password field (by its ref); a field it can't answer for is hidden too (a hidden search box costs
   * little, a shown password a lot).
   */
  async mask(snapshot: string, ask?: (ref: string) => Promise<boolean>): Promise<string> {
    const lines = snapshot.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const m = VALUE_LINE.exec(lines[i]);
      if (!m) continue;
      const [, lead, role, name, attrs, raw] = m;
      const value = unquote(raw);
      if (!value || value === MASK || /^[•*●·]+$/.test(value)) continue;
      const ref = /\[ref=([^\]]+)\]/.exec(attrs)?.[1] ?? "";
      let hide = (ref && this.secretRefs.has(ref)) || this.secrets.has(value) || secretName(unquote(name || '""'));
      if (!hide && ref && !this.plainRefs.has(ref) && ask && role === "textbox") hide = await ask(ref).catch(() => true);
      if (hide) { if (ref) this.secretRefs.add(ref); lines[i] = `${lead}${role}${name}${attrs}: ${MASK}`; }
      else if (ref) this.plainRefs.add(ref);
    }
    return lines.join("\n");
  }

  /** A new page: refs start over there, so what was learned about them goes. */
  visit(url: string) {
    if (!url || url === this.url) return;
    this.url = url;
    this.secretRefs.clear();
    this.plainRefs.clear();
  }

  /**
   * What the Bot gets instead of the whole snapshot: a line when the page is the same as the last time
   * it saw it, only the changes when few lines changed, else the snapshot cut to the budget.
   * `explicit`: the Bot asked (browser_snapshot); asking twice gets the whole page, in case it lost it.
   */
  shorten(snapshot: string, opts: { explicit?: boolean; partial?: boolean; budget?: number } = {}): string {
    const budget = opts.budget ?? SNAPSHOT_BUDGET;
    const key = this.url;
    const prev = opts.partial ? undefined : this.last.get(key);
    const remember = (note: boolean) => { if (!opts.partial) this.last.set(key, { text: snapshot, note }); };
    const lines = snapshot.split("\n");
    if (prev && !(opts.explicit && prev.note)) {
      if (prev.text === snapshot) {
        remember(true);
        return "Page unchanged since your last snapshot of it: the refs you have still work. (browser_snapshot again shows it whole.)";
      }
      const { added, removed } = lineDiff(prev.text.split("\n"), lines);
      if (added.length + removed.length <= Math.max(40, lines.length * 0.1)) {
        const out = renderDiff(lines, added, removed);
        if (out.length < snapshot.length / 2) { remember(true); return out; }
      }
      remember(false);
      return cut(lines, budget, new Set([...added, ...activeLines(lines)]));
    }
    remember(false);
    return cut(lines, budget, new Set(activeLines(lines)));
  }
}

const activeLines = (lines: string[]) => lines.flatMap((l, i) => (/\[active\]/.test(l) ? [i] : []));

/** Lines of `next` not in `prev` (their indexes), and lines of `prev` gone from `next` (multiset). */
export function lineDiff(prev: string[], next: string[]) {
  const count = new Map<string, number>();
  for (const l of prev) count.set(l, (count.get(l) ?? 0) + 1);
  const added: number[] = [];
  next.forEach((l, i) => { const n = count.get(l) ?? 0; if (n > 0) count.set(l, n - 1); else added.push(i); });
  const removed = [...count].flatMap(([l, n]) => Array<string>(n).fill(l)).filter((l) => l.trim());
  return { added, removed };
}

const indent = (l: string) => l.length - l.trimStart().length;

function renderDiff(lines: string[], added: number[], removed: string[]) {
  // Each new line under its parent, so "- button "Enviar" [ref=e40]" says where it is.
  const keep = new Set<number>();
  for (const i of added) {
    keep.add(i);
    for (let j = i - 1, need = indent(lines[i]); j >= 0 && need > 0; j--) {
      if (indent(lines[j]) < need) { keep.add(j); need = indent(lines[j]); if (keep.size > 400) break; }
    }
  }
  const shown = [...keep].sort((a, b) => a - b).map((i) => lines[i]);
  const out = ["Page mostly the same as your last snapshot of it (those refs still work). What changed:"];
  if (shown.length) out.push("```yaml", ...shown, "```");
  if (removed.length) out.push("Gone:", ...removed.slice(0, 20).map((l) => `  ${l.trim()}`), ...(removed.length > 20 ? [`  …and ${removed.length - 20} more`] : []));
  return out.join("\n");
}

export const cutMark = (n: number) => `… [cortado: ${n} caracteres] …`;
export const CUT_HINT = "(Snapshot cut to fit. For one part of the page call browser_snapshot with target set to a ref (and/or depth); for the page's text, read_page.)";

/** The snapshot within `budget`: its start, and what's around the focused and changed lines. */
export function cut(lines: string[], budget: number, focus = new Set<number>()): string {
  const total = lines.reduce((n, l) => n + l.length + 1, 0);
  if (total <= budget) return lines.join("\n");
  const pick = new Set<number>();
  let used = 0;
  const take = (i: number) => { if (!pick.has(i) && used + lines[i].length + 1 <= budget) { pick.add(i); used += lines[i].length + 1; return true; } return pick.has(i); };
  for (let i = 0; i < lines.length && used < budget * 0.6; i++) if (!take(i)) break;
  for (const f of [...focus].sort((a, b) => a - b)) {
    for (let i = Math.max(0, f - 8); i <= Math.min(lines.length - 1, f + 12); i++) if (!take(i)) break;
    if (used >= budget) break;
  }
  for (let i = 0; i < lines.length; i++) if (!take(i)) break;   // room left: more of the start
  const out: string[] = [];
  let gap = 0;
  lines.forEach((l, i) => {
    if (pick.has(i)) { if (gap) out.push(cutMark(gap)); gap = 0; out.push(l); }
    else gap += l.length + 1;
  });
  if (gap) out.push(cutMark(gap));
  out.push(CUT_HINT);
  return out.join("\n");
}

/** Any text over the cap: its start and its end, with the mark between. */
export function capText(text: string, cap = RESULT_CAP, hint = CUT_HINT) {
  if (text.length <= cap) return text;
  const head = Math.floor(cap * 0.8), tail = cap - head - 200;
  return `${text.slice(0, head)}\n${cutMark(text.length - head - tail)}\n${text.slice(text.length - tail)}\n${hint}`;
}

/** A human check on the page (the kind), or null. Cloudflare, Turnstile, reCAPTCHA, hCaptcha and the like. */
export function challengeOn(text: string): string | null {
  // Not the "protected by reCAPTCHA" footer of every other sign-in page: that one is invisible.
  if (/hcaptcha\.com|iframe "[^"\n]*hcaptcha|checkbox for hcaptcha/i.test(text)) return "hCaptcha";
  if (/iframe "recaptcha|i['’]m not a robot|n[ãa]o sou um rob[ôo]|recaptcha\/api2\/(anchor|bframe)/i.test(text)) return "reCAPTCHA";
  if (/cloudflare security challenge|cf-turnstile|challenges\.cloudflare\.com\/cdn-cgi\/challenge-platform\/[^\s]*turnstile/i.test(text)) return "Cloudflare Turnstile";
  if (/Page Title: (just a moment|um momento)|challenges\.cloudflare\.com|verify you are human|verifique se voc[êe] [ée] humano|confirme que voc[êe] [ée] humano|verificando se voc[êe] [ée] humano|checking (if the site connection is secure|your browser before)/i.test(text)) return "Cloudflare";
  if (/press (&|and) hold|pressione e segure|captcha-delivery\.com|select all (images|squares) with|selecione todas as imagens/i.test(text)) return "CAPTCHA";
  return null;
}

/** What the Bot reads when a page shows a human check: ask, don't loop. */
export function challengeNote(kind: string) {
  return `### Human check\nThis page is showing a ${kind} check, which only a person can pass. Don't click it, solve it or reload in a loop: ` +
    `call request_takeover now with a short reason (for example "Resolva a verificação do site na tela e toque em Terminei."), then continue once the screen is handed back.`;
}

type Section = { title: string; body: string };
/** Playwright's answer text, by its "### Title" sections (the text before the first one is kept as "" ). */
export function sections(text: string): Section[] {
  const parts = text.split(/^### /m);
  const out: Section[] = parts[0] ? [{ title: "", body: parts[0] }] : [];
  for (const p of parts.slice(1)) {
    const nl = p.indexOf("\n");
    out.push(nl < 0 ? { title: p, body: "" } : { title: p.slice(0, nl), body: p.slice(nl + 1) });
  }
  return out;
}
export const joinSections = (s: Section[]) => s.map((x) => (x.title ? `### ${x.title}\n${x.body}` : x.body)).join("").replace(/\n+$/, "");

type Content = { type: string; text?: string };
export type ToolResult = { content?: Content[]; isError?: boolean; [k: string]: unknown };

/**
 * One tool's answer, made safe and short for the Bot. `cwd` finds the snapshot file Playwright wrote
 * (actions answer with a link to it, and the Bot would read the whole file, password included):
 * the file is masked in place and a short version goes inline instead.
 */
export async function guardResult(guard: BrowserGuard, tool: string, args: Record<string, unknown>, result: ToolResult,
                                  opts: { cwd?: string; ask?: (ref: string) => Promise<boolean> } = {}): Promise<ToolResult> {
  if (!Array.isArray(result?.content)) return result;
  const content: Content[] = [];
  for (const c of result.content) {
    if (c.type !== "text" || typeof c.text !== "string") { content.push(c); continue; }
    const secs = sections(c.text);
    const page = secs.find((s) => s.title === "Page");
    const url = page && /- Page URL: (.*)/.exec(page.body)?.[1]?.trim();
    if (url) guard.visit(url);
    let challenge: string | null = null;
    for (const s of secs) {
      if (s.title !== "Snapshot") continue;
      const link = /^- \[Snapshot\]\(([^)]+)\)/m.exec(s.body)?.[1];
      let snap: string | undefined, file: string | undefined;
      if (link) {
        file = isAbsolute(link) ? link : resolve(opts.cwd ?? process.cwd(), link);
        try { snap = readFileSync(file, "utf8"); } catch { file = undefined; }
      } else {
        snap = s.body.replace(/^```yaml\n?/, "").replace(/\n?```\s*$/, "");
      }
      if (snap === undefined) continue;
      const masked = guard.scrub(await guard.mask(snap, opts.ask));
      if (file && masked !== snap) { try { writeFileSync(file, masked); } catch { /* read-only: the inline copy is masked anyway */ } }
      challenge ??= challengeOn(`${page?.body ?? ""}\n${masked}`);
      const short = guard.shorten(masked, { explicit: tool === "browser_snapshot", partial: tool === "browser_snapshot" && !!(args.target || args.depth) });
      s.body = short.startsWith("Page ") ? `${short}\n` : `\`\`\`yaml\n${short}\n\`\`\`\n`;
    }
    let text = capText(guard.scrub(joinSections(secs)));
    if (challenge) text += `\n${challengeNote(challenge)}`;
    content.push({ ...c, text });
  }
  return { ...result, content };
}

/** read_page's answer, from the browser_evaluate it ran as: just the page's text, capped. */
export function readPageResult(guard: BrowserGuard, result: ToolResult): ToolResult {
  if (!Array.isArray(result?.content)) return result;
  const raw = result.content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
  const secs = sections(raw);
  const url = /- Page URL: (.*)/.exec(secs.find((s) => s.title === "Page")?.body ?? "")?.[1]?.trim();
  if (url) guard.visit(url);
  const error = secs.find((s) => s.title === "Error");
  if (error || result.isError) return { content: [{ type: "text", text: guard.scrub(capText(raw)) }], isError: true };
  let body = secs.find((s) => s.title === "Result")?.body.trim() ?? raw;
  try { const v = JSON.parse(body); body = typeof v === "string" ? v : JSON.stringify(v, null, 2); } catch { /* already text */ }
  body = body.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const text = guard.scrub(capText(body, READ_PAGE_CAP, "(Text cut to fit. read_page with target set to a ref or a selector reads just that part.)"));
  const challenge = challengeOn(body);
  return { content: [{ type: "text", text: `${guard.url ? `Page: ${guard.url}\n\n` : ""}${text || "(the page has no text)"}${challenge ? `\n${challengeNote(challenge)}` : ""}` }] };
}

/** The tool browser-hold adds next to Playwright's. */
export const READ_PAGE_TOOL = {
  name: "read_page",
  description: "Read the page's visible text (no element tree, no refs): much shorter than a snapshot, for reading an article, an e-mail, a list or a results page. target (optional): a ref from a snapshot, or a CSS selector, to read just that part. Use browser_snapshot when you need refs to click or type.",
  inputSchema: { type: "object", properties: { target: { type: "string", description: "A ref from the page snapshot, or a unique CSS selector" } } },
};

/** The browser_evaluate call that read_page runs as. */
export function readPageCall(args: Record<string, unknown>) {
  const target = typeof args?.target === "string" && args.target.trim() ? args.target.trim() : undefined;
  return target
    ? { name: "browser_evaluate", arguments: { function: "(el) => el.innerText", target, element: "the part to read" } }
    : { name: "browser_evaluate", arguments: { function: "() => document.body ? document.body.innerText : ''" } };
}

/** The browser_evaluate call that asks the page whether a field is a password/code field. */
export const sensitiveCall = (ref: string) => ({
  name: "browser_evaluate",
  arguments: { function: `(el) => el.matches(${JSON.stringify(SENSITIVE_SELECTOR)})`, target: ref, element: "a filled field" },
});

/** A browser_evaluate answer read as true/false (null: no answer). */
export function evalBoolean(result: ToolResult | undefined): boolean | null {
  if (!result || result.isError) return null;
  const text = (result.content ?? []).map((c) => c.text ?? "").join("\n");
  const r = sections(text).find((s) => s.title === "Result")?.body.trim();
  return r === "true" ? true : r === "false" ? false : null;
}

// ── Secrets from site-login (botd) to the browser-hold of that screen (a process the CLI started) ──
// Over a local socket, one way only: botd hands over the password it's about to type, the hold keeps it
// in memory to hide it; nothing is ever read back and nothing is written to disk.

const guardPrefix = (takeover: string) => `${basename(takeover)}.guard-`;

/** Listens for secrets for this screen (its takeover file names it); returns a stop function. */
export function listenForSecrets(takeover: string, guard: BrowserGuard): Promise<() => void> {
  return new Promise((done) => {
    const server = createServer((sock) => {
      let buf = "";
      sock.setEncoding("utf8");
      sock.on("data", (d) => { buf += d; if (buf.length > 64_000) sock.destroy(); });
      sock.on("end", () => {
        try { for (const s of (JSON.parse(buf).secrets ?? []) as unknown[]) if (typeof s === "string") guard.addSecret(s); } catch { /* not ours */ }
        sock.end();
      });
      sock.on("error", () => {});
    });
    server.on("error", () => done(() => {}));
    server.listen(0, "127.0.0.1", () => {
      const file = join(dirname(takeover), `${guardPrefix(takeover)}${process.pid}`);
      try { writeFileSync(file, String((server.address() as { port: number }).port), { mode: 0o600 }); } catch { /* no folder: nothing will find it */ }
      server.unref();
      const stop = () => { server.close(); try { unlinkSync(file); } catch { /* gone */ } };
      process.on("exit", stop);
      done(stop);
    });
  });
}

/** Hands secrets to every browser-hold of that screen (none running: nothing happens). */
export async function shareSecrets(takeover: string, secrets: string[], timeoutMs = 1500): Promise<number> {
  const values = secrets.filter((s) => typeof s === "string" && s.trim());
  if (!takeover || !values.length) return 0;
  const dir = dirname(takeover);
  let names: string[] = [];
  try { names = readdirSync(dir).filter((n) => n.startsWith(guardPrefix(takeover))); } catch { return 0; }
  const sent = await Promise.all(names.map((n) => new Promise<boolean>((ok) => {
    const file = join(dir, n);
    let port = 0;
    try { port = Number(readFileSync(file, "utf8").trim()); } catch { return ok(false); }
    if (!port) return ok(false);
    const sock = connect(port, "127.0.0.1", () => sock.end(JSON.stringify({ secrets: values })));
    const timer = setTimeout(() => { sock.destroy(); ok(false); }, timeoutMs);
    sock.on("close", () => { clearTimeout(timer); ok(true); });
    sock.on("error", (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (e.code === "ECONNREFUSED") { try { unlinkSync(file); } catch { /* gone */ } }   // that hold has ended
      ok(false);
    });
  })));
  return sent.filter(Boolean).length;
}
