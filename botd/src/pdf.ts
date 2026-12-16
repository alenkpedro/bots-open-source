// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Reports as a good-looking PDF (Alex, 19/10: "prefiro que me entreguem um pdf bonito"). The Bot
// writes the body in plain HTML; this wraps it in one of five designs, light or dark (report-designs.ts:
// Alex, 14/11, "sempre do mesmo jeito … sempre no tema claro" was the one design before), prints it with a
// Chromium-based browser this computer already has (Chrome, Edge, Brave, Chromium) and puts the
// PDF in the chat as a file. No browser here: the Bots' computer prints it; failing that, the
// HTML goes instead.

import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, mkdtempSync, rmSync, readdirSync, openSync, readSync, closeSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir, homedir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { OS } from "./platform.ts";
import { DESIGNS, pickDesign, designedReport, appAppearance, reportKey, textLanguage, type DesignId, type Theme } from "./report-designs.ts";

export const PDF_RULE = [
  "Reports go as a PDF: when what you deliver is a report (a radar or roundup of news, research, a comparison, an analysis, a plan, a summary of several items or sources, anything with sections or more than ~5 points), call make_pdf with the whole report, then write in the chat only 2 or 3 lines (the gist) and your question, if any. Don't paste the report into the chat too.",
  "- How to write it (its HTML, number tiles, the design and the theme to pick) is in make_pdf's description.",
  "Don't hand the user .md or .txt files: a short answer goes in the chat, anything long as make_pdf. Notes, lists and state you keep for yourself stay in your folder and aren't shown (unless the user asks for that file).",
].join("\n");

const HERE = dirname(fileURLToPath(import.meta.url));

let fontData: string | null | undefined;
function interFont(): string | null {
  if (fontData !== undefined) return fontData;
  try { fontData = readFileSync(join(HERE, "assets", "Inter.ttf")).toString("base64"); } catch { fontData = null; }
  return fontData;
}

/** What the Bot wrote, without anything that runs or loads by itself. */
export function cleanBody(html: string): string {
  return html
    .replace(/<\s*(script|style|iframe|object|embed)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*\/?\s*(script|style|iframe|object|embed|link|meta|base)\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, "$1=\"#\"");
}

/** The whole page: one of the designs (report-designs.ts) around the Bot's body, in a light or dark theme.
 *  No design given: the one that fits the content and the project best. */
export function reportHtml(o: { title: string; subtitle?: string; html: string; bot: string; date: Date; language?: string; design?: DesignId; theme?: Theme;
  timeZone?: string; to?: string | null; place?: string | null; project?: string; last?: string | null; key?: string }): string {
  const font = interFont();
  const fontFace = font ? `@font-face { font-family: Inter; src: url(data:font/ttf;base64,${font}) format("truetype"); font-weight: 100 900; }` : "";
  const body = cleanBody(o.html);
  const design = o.design ?? pickDesign({ title: o.title, subtitle: o.subtitle, html: body, project: o.project, last: o.last });
  return designedReport({ design, theme: o.theme ?? "light", title: o.title, subtitle: o.subtitle, body, bot: o.bot, date: o.date, language: o.language,
    timeZone: o.timeZone, to: o.to, place: o.place, fontFace, key: o.key });
}

/** A Chromium-based browser on this computer that can print to PDF. */
export function chromeBinary(): string | null {
  const env = process.env.BOTS_CHROME;
  if (env && existsSync(env)) return env;
  const mac = (app: string, bin: string) => [`/Applications/${app}.app/Contents/MacOS/${bin}`, join(homedir(), "Applications", `${app}.app/Contents/MacOS/${bin}`)];
  const pf = [process.env["ProgramFiles"], process.env["ProgramFiles(x86)"], process.env["LOCALAPPDATA"]].filter(Boolean) as string[];
  const candidates = OS === "mac"
    ? [...mac("Google Chrome", "Google Chrome"), ...mac("Microsoft Edge", "Microsoft Edge"), ...mac("Brave Browser", "Brave Browser"), ...mac("Chromium", "Chromium"), ...mac("Google Chrome Canary", "Google Chrome Canary")]
    : OS === "windows"
      ? pf.flatMap((d) => [join(d, "Microsoft", "Edge", "Application", "msedge.exe"), join(d, "Google", "Chrome", "Application", "chrome.exe"), join(d, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")])
      : ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"];
  return candidates.find((c) => existsSync(c)) ?? null;
}

/** Prints a page to PDF with a browser in headless mode (its own profile, so an open window doesn't matter).
 *  No --blink-settings=scriptEnabled=false: with it Chrome quits without printing (cleanBody already drops scripts). */
export function printWithChrome(bin: string, htmlPath: string, pdfPath: string, timeoutMs = 60_000): Promise<boolean> {
  const profile = mkdtempSync(join(tmpdir(), "bots-pdf-"));
  return new Promise((resolve) => {
    const child = spawn(bin, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
      `--user-data-dir=${profile}`, "--no-pdf-header-footer", `--print-to-pdf=${pdfPath}`, pathToFileURL(htmlPath).href],
    { stdio: "ignore" });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    const done = () => { clearTimeout(timer); try { rmSync(profile, { recursive: true, force: true }); } catch {} resolve(existsSync(pdfPath) && statSync(pdfPath).size > 1000); };
    child.on("exit", done);
    child.on("error", done);
  });
}

export type Printer = (htmlPath: string, pdfPath: string, workspace: string) => Promise<boolean>;

/** This computer's browser, else the Bots' computer (its /workspace is this same folder). */
export const defaultPrinter: Printer = async (htmlPath, pdfPath, workspace) => {
  const bin = chromeBinary();
  if (bin && await printWithChrome(bin, htmlPath, pdfPath)) return true;
  try {
    const { vmShell } = await import("./vm.ts");
    const rel = (p: string) => "/workspace/" + p.slice(workspace.length).replace(/^[\\/]+/, "").replace(/\\/g, "/");
    const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
    const r = await vmShell(`chromium --headless=new --no-sandbox --disable-gpu --no-pdf-header-footer --print-to-pdf=${q(rel(pdfPath))} ${q("file://" + rel(htmlPath))}`, { timeoutMs: 90_000 });
    return r.exit_code === 0 && existsSync(pdfPath) && statSync(pdfPath).size > 1000;
  } catch { return false; }
};

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "relatorio";

/** The design the same report had last time (its <meta name="bots-report"> in relatorios/, newest first). */
export function lastDesign(dir: string, key: string): DesignId | null {
  let files: { path: string; at: number }[] = [];
  try { files = readdirSync(dir).filter((f) => f.endsWith(".html")).map((f) => ({ path: join(dir, f), at: statSync(join(dir, f)).mtimeMs })); } catch { return null; }
  for (const f of files.sort((a, b) => b.at - a.at).slice(0, 200)) {
    let head = "";
    try { const fd = openSync(f.path, "r"); const buf = Buffer.alloc(600); readSync(fd, buf, 0, 600, 0); closeSync(fd); head = buf.toString("utf8"); } catch { continue; }
    const m = /<meta name="bots-report" content="key=([^;"]*);design=([a-z]+)/.exec(head);
    if (m && m[1] === key && (DESIGNS as readonly string[]).includes(m[2])) return m[2] as DesignId;
  }
  return null;
}

/** "system" is this computer's language (cli-agent.ts reads it as the Bots' replies do). */
async function pageLanguage(language?: string): Promise<string> {
  if (language && language !== "system") return language;
  try { return (await import("./cli-agent.ts")).systemLanguage(); } catch { return "pt-BR"; }
}

export async function makePdf(store: DataLayer, run: Run, bot: Bot, workspace: string,
  input: { title?: unknown; subtitle?: unknown; html?: unknown; file_name?: unknown; design?: unknown; theme?: unknown },
  print: Printer = defaultPrinter, appearance: () => Theme = appAppearance): Promise<string> {
  const title = String(input.title ?? "").trim().slice(0, 140);
  const html = String(input.html ?? "");
  if (!title || !html.trim()) return "make_pdf needs a title and the html body.";
  const date = new Date();
  const day = date.toISOString().slice(0, 10);
  const named = slug(String(input.file_name ?? "") || title);
  const base = named.includes(day) ? named : `${named}-${day}`;   // "radar-gta6-2026-11-14" didn't get the date twice
  const dir = join(workspace, "relatorios");
  mkdirSync(dir, { recursive: true });
  const htmlPath = join(dir, `${base}.html`), pdfPath = join(dir, `${base}.pdf`);
  const settings = store.settings() as { language?: string; timezone?: string; display_name?: string | null };
  const language = textLanguage(html) ?? await pageLanguage(settings.language);
  const conv = store.get("conversations", run.conversation_id);
  const folder = store.all("conversations").find((c) => c.kind === "group" && !!c.team?.folder && c.bot_ids.includes(bot.id));
  const project = [folder?.title, folder?.team?.about, conv?.title].filter(Boolean).join(" · ");
  const key = reportKey(String(input.file_name ?? "") || title);
  const asked = (DESIGNS as readonly string[]).includes(String(input.design)) ? input.design as DesignId : undefined;
  const design = asked ?? pickDesign({ title, subtitle: input.subtitle ? String(input.subtitle) : undefined, html: cleanBody(html), project, last: lastDesign(dir, key) });
  const theme: Theme = input.theme === "dark" || input.theme === "light" ? input.theme : appearance();
  writeFileSync(htmlPath, reportHtml({ title, subtitle: input.subtitle ? String(input.subtitle).slice(0, 200) : undefined, html, bot: bot.name, date, language,
    design, theme, timeZone: settings.timezone, to: settings.display_name, place: conv?.kind === "group" && conv.title && conv.id !== folder?.id ? conv.title : folder?.title, key }));
  const ok = await print(htmlPath, pdfPath, workspace).catch(() => false);
  const path = ok ? pdfPath : htmlPath;
  const name = `relatorios/${base}.${ok ? "pdf" : "html"}`;
  const mime = ok ? "application/pdf" : "text/html";
  const size = statSync(path).size;
  const msg = store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "file", body: name,
    payload: {}, status: "done", client_id: null,
  } as never) as Message;
  const file = store.insert("files", {
    bot_id: bot.id, conversation_id: run.conversation_id, message_id: msg.id, origin: "bot_output",
    name, mime, size_bytes: size, local_path: path,
  } as never) as { id: string };
  store.update("messages", msg.id, { payload: { file_id: file.id, name, mime, size_bytes: size } });
  return ok
    ? `Sent ${name} to the chat (design ${design}, ${theme} theme). Now write only 2 or 3 lines with the gist (and your question, if any); don't repeat the report.`
    : `No browser could print the PDF here, so the report went as ${name} (it opens in any browser). Say so in one line, with the gist.`;
}
