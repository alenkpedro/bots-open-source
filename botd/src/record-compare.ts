// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// record_compare: "Hoje" e "Ajuste" de uma animação, lado a lado num vídeo (Iago, tela 4, 25/10). O Bot passa
// as duas versões (endereços ou HTML da pasta dele); botd grava uns 4 s de cada uma num Chrome sem janela,
// queima as etiquetas HOJE e AJUSTE com o ffmpeg e manda o vídeo num cartão de aprovação (Recusar, Mudar,
// Aprovar). Saem dois MP4, lado a lado e um em cima do outro, para o app trocar à mão; o padrão vem do
// tamanho da tela: alta (iPhone) lado a lado, larga (Mac) um em cima do outro.

import { cardHome } from "./card-home.ts";
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import type { DataLayer, Run, Bot } from "./store.ts";
import { backToWork, WAITING_MESSAGE } from "./store.ts";
import { markRefused, STOP_AFTER_NO } from "./approval-bridge.ts";
import { chromeBinary } from "./pdf.ts";
import { findProgram, isInside } from "./platform.ts";

export { COMPARE_DESCRIPTION } from "./record-compare-text.ts";

export type Arrangement = "side" | "stacked";
export type Viewport = { width: number; height: number; scale: number };
export type CompareInput = { today?: unknown; adjusted?: unknown; width?: unknown; height?: unknown; seconds?: unknown; click?: unknown; title?: unknown };

/** Tall screen (an iPhone) side by side; wide (a Mac) one above the other, so each side stays big. */
export const pickArrangement = (width: number, height: number): Arrangement => height > width ? "side" : "stacked";

const clamp = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(Math.min(hi, Math.max(lo, n))) : dflt;
};

/** The screen it records: an iPhone unless the Bot says otherwise; a small screen at 2x, so the text stays sharp. */
export function viewportOf(input: CompareInput): Viewport {
  const width = clamp(input.width, 240, 1920, 390), height = clamp(input.height, 240, 1600, 844);
  return { width, height, scale: width <= 600 ? 2 : 1 };
}

/** Where a side comes from: a web address as it is; an HTML file only from inside the Bot's folder. */
export function sourceUrl(workspace: string, raw: unknown): { url: string } | { error: string } {
  const s = String(raw ?? "").trim();
  if (!s) return { error: "missing" };
  if (/^https?:\/\//i.test(s)) return { url: s };
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^file:/i.test(s)) return { error: `${s} isn't a web address (http/https) or an HTML file in your folder` };
  const path = s.replace(/^file:\/\//i, "");
  let real: string;
  try { real = realpathSync(resolve(workspace, path)); } catch { return { error: `${s} wasn't found in your folder` }; }
  if (!isInside(realpathSync(workspace), real)) return { error: `${s} is outside your folder` };
  if (![".html", ".htm"].includes(extname(real).toLowerCase())) return { error: `${s} isn't an HTML file` };
  return { url: pathToFileURL(real).href };
}

const even = (n: number) => Math.ceil(n / 2) * 2;
/** Dark gap between the two sides, the player's own background (#0d0d0d). */
const GAP = 8;
/** The labels sit 10 pt from the top-left corner of each side. */
const MARGIN = 10;
export const FPS = 30;

/**
 * The ffmpeg command for one arrangement: each side from its frames (a concat list with each frame's duration),
 * at a steady 30 fps, the same size, its label laid on top; then the two together with a dark gap. Both sides
 * start at their page's load, so they play in step.
 */
export function compareArgs(o: { today: string; adjusted: string; todayLabel: string; adjustedLabel: string; viewport: Viewport; arrangement: Arrangement; seconds: number; out: string }): string[] {
  const w = even(o.viewport.width * o.viewport.scale), h = even(o.viewport.height * o.viewport.scale);
  const m = MARGIN * o.viewport.scale, g = GAP * o.viewport.scale;
  const side = (i: number, label: number, name: string) =>
    `[${i}:v]fps=${FPS},scale=${w}:${h}:flags=lanczos,setsar=1[${name}0];[${name}0][${label}:v]overlay=${m}:${m}[${name}]`;
  const join = o.arrangement === "side"
    ? `[a]pad=${w + g}:${h}:0:0:color=0x0d0d0d[ap];[ap][b]hstack=inputs=2,format=yuv420p[v]`
    : `[a]pad=${w}:${h + g}:0:0:color=0x0d0d0d[ap];[ap][b]vstack=inputs=2,format=yuv420p[v]`;
  return [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "concat", "-safe", "0", "-i", o.today,
    "-f", "concat", "-safe", "0", "-i", o.adjusted,
    // The labels as steady streams: a single picture ran out after the first frame now and then, and the label went with it.
    "-loop", "1", "-framerate", String(FPS), "-t", String(o.seconds), "-i", o.todayLabel,
    "-loop", "1", "-framerate", String(FPS), "-t", String(o.seconds), "-i", o.adjustedLabel,
    "-filter_complex", `${side(0, 2, "a")};${side(1, 3, "b")};${join}`,
    "-map", "[v]", "-t", String(o.seconds), "-r", String(FPS),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an",
    o.out,
  ];
}

/** The final size of one arrangement's video (what the app needs to size the player before it loads). */
export function videoSize(viewport: Viewport, arrangement: Arrangement): { width: number; height: number } {
  const w = even(viewport.width * viewport.scale), h = even(viewport.height * viewport.scale), g = GAP * viewport.scale;
  return arrangement === "side" ? { width: w * 2 + g, height: h } : { width: w, height: h * 2 + g };
}

/** A concat list: each frame held until the next one, the last one until the end. */
export function concatList(frames: { file: string; t: number }[], seconds: number): string {
  const lines: string[] = [];
  frames.forEach((f, i) => {
    const next = i + 1 < frames.length ? frames[i + 1].t : seconds * 1000;
    lines.push(`file '${f.file.replace(/'/g, "'\\''")}'`, `duration ${Math.max(0.001, (next - f.t) / 1000).toFixed(3)}`);
  });
  // The demuxer ignores the last entry's duration unless the file is listed once more.
  if (frames.length) lines.push(`file '${frames.at(-1)!.file.replace(/'/g, "'\\''")}'`);
  return lines.join("\n") + "\n";
}

export type Recorded = { today: string; adjusted: string; todayLabel: string; adjustedLabel: string };
export type CompareDeps = {
  ffmpeg: () => string | null;
  browser: () => string | null;
  /** Records both sides and draws both labels in `dir`: the concat lists and the label pictures. */
  record: (browser: string, job: { today: string; adjusted: string; viewport: Viewport; seconds: number; click?: string; dir: string }) => Promise<Recorded>;
  run: (bin: string, args: string[]) => Promise<{ ok: boolean; error: string }>;
};

/** The labels exactly as the spec draws them: 11 pt bold, tracking .04em, radius 6; HOJE on 65% black, AJUSTE on the accent. */
export const LABEL_CSS = {
  today: "background: rgba(0,0,0,.65); color: #fff;",
  adjusted: "background: #2f5bd3; color: #fff;",
  base: "display: inline-block; font: 700 11px/14px -apple-system, 'SF Pro Text', 'Helvetica Neue', system-ui, sans-serif; letter-spacing: .04em; padding: 3px 7px; border-radius: 6px;",
};

/** One page for `seconds` from its load, through Chrome's screencast (frames as the page paints them, with their times). */
async function recordPage(browser: import("playwright-core").Browser, url: string, vp: Viewport, seconds: number, dir: string, click?: string) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.scale, reducedMotion: "no-preference" });
  try {
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    const frames: { file: string; t: number }[] = [];
    const writes: Promise<unknown>[] = [];
    cdp.on("Page.screencastFrame", (f: { data: string; sessionId: number; metadata?: { timestamp?: number } }) => {
      const file = join(dir, `${String(frames.length).padStart(5, "0")}.jpg`);
      frames.push({ file, t: f.metadata?.timestamp ? f.metadata.timestamp * 1000 : Date.now() });
      writeFileSync(file, Buffer.from(f.data, "base64"));
      writes.push(cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}));
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: vp.width * vp.scale, maxHeight: vp.height * vp.scale, everyNthFrame: 1 });
    const sent = Date.now();
    await page.goto(url, { waitUntil: "commit", timeout: 20_000 });
    const committed = Date.now();
    await page.waitForLoadState("load", { timeout: 20_000 }).catch(() => {});
    if (click) await page.click(click, { timeout: 3_000 }).catch(() => {});
    // Time 0 is the page's first paint (its animations start about then), the same for both sides. Measured
    // from the load, a cold Chrome had sometimes already played the whole animation.
    const t0 = click ? Date.now() : (frames.find((f) => f.t >= committed)?.t ?? frames.find((f) => f.t >= sent)?.t ?? Date.now());
    await new Promise((r) => setTimeout(r, Math.max(0, t0 + seconds * 1000 + 250 - Date.now())));
    await cdp.send("Page.stopScreencast").catch(() => {});
    await Promise.all(writes);
    // A page that doesn't change paints once: then a still picture is the whole clip.
    if (!frames.length) {
      const file = join(dir, "00000.jpg");
      await page.screenshot({ path: file, type: "jpeg", quality: 92 });
      frames.push({ file, t: t0 });
    }
    // Time 0 is the load: what was on screen then (the last frame before) opens the clip, and nothing past the end.
    const before = frames.filter((f) => f.t <= t0).at(-1);
    const kept = [...(before ? [{ ...before, t: 0 }] : []), ...frames.filter((f) => f.t > t0).map((f) => ({ ...f, t: f.t - t0 }))]
      .filter((f) => f.t < seconds * 1000);
    if (kept[0]?.t !== 0) kept.unshift({ ...(kept[0] ?? frames[0]), t: 0 });
    const list = join(dir, "frames.txt");
    writeFileSync(list, concatList(kept, seconds));
    return list;
  } finally { await ctx.close().catch(() => {}); }
}

async function drawLabel(browser: import("playwright-core").Browser, text: string, style: string, scale: number, out: string) {
  const ctx = await browser.newContext({ deviceScaleFactor: scale });
  try {
    const page = await ctx.newPage();
    await page.setContent(`<html><body style="margin:0;background:transparent"><span id="l" style="${LABEL_CSS.base} ${style}">${text}</span></body></html>`);
    await page.locator("#l").screenshot({ path: out, omitBackground: true });
  } finally { await ctx.close().catch(() => {}); }
}

export const chromeRecord: CompareDeps["record"] = async (bin, job) => {
  const browser = await chromium.launch({ executablePath: bin, headless: true, args: ["--hide-scrollbars", "--force-color-profile=srgb", "--no-first-run", "--no-default-browser-check"] });
  try {
    const sub = (n: string) => { const d = join(job.dir, n); mkdirSync(d, { recursive: true }); return d; };
    // One after the other: two pages at once would share the CPU and stutter.
    const today = await recordPage(browser, job.today, job.viewport, job.seconds, sub("hoje"), job.click);
    const adjusted = await recordPage(browser, job.adjusted, job.viewport, job.seconds, sub("ajuste"), job.click);
    const todayLabel = join(job.dir, "hoje.png"), adjustedLabel = join(job.dir, "ajuste.png");
    await drawLabel(browser, "HOJE", LABEL_CSS.today, job.viewport.scale, todayLabel);
    await drawLabel(browser, "AJUSTE", LABEL_CSS.adjusted, job.viewport.scale, adjustedLabel);
    return { today, adjusted, todayLabel, adjustedLabel };
  } finally { await browser.close().catch(() => {}); }
};

export const runProgram: CompareDeps["run"] = (bin, args) => new Promise((done) => {
  const p = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  p.stderr!.on("data", (b: Buffer) => { if (err.length < 4000) err += b.toString(); });
  const timer = setTimeout(() => p.kill("SIGKILL"), 120_000);
  p.on("error", (e) => { clearTimeout(timer); done({ ok: false, error: e.message }); });
  p.on("close", (code) => { clearTimeout(timer); done({ ok: code === 0, error: err.trim() }); });
});

export const realDeps: CompareDeps = {
  ffmpeg: () => findProgram(["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "ffmpeg"]),
  browser: chromeBinary,
  record: chromeRecord,
  run: runProgram,
};

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 240);
const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "animacao";

type Ctx = { store: DataLayer; run: Run; bot: Bot; workspace: string; waitForApproval: (id: string, signal?: AbortSignal) => Promise<"approved" | "rejected" | "expired">; signal?: AbortSignal };

/** A "Mudar: …" the person sent with the card's Mudar, after the card: what to change. */
function changeAsked(store: DataLayer, conversationId: string, since: string): string | null {
  const m = store.all("messages").filter((x) => x.conversation_id === conversationId && x.author_kind === "user" && Date.parse(x.created_at) >= Date.parse(since) && /^mudar\b/i.test(x.body.trim())).at(-1);
  return m ? m.body.trim().replace(/^mudar\s*:?\s*/i, "") : null;
}

export async function recordCompare(ctx: Ctx, input: CompareInput, deps: CompareDeps = realDeps): Promise<string> {
  const { store, run, bot, workspace } = ctx;
  const today = sourceUrl(workspace, input.today), adjusted = sourceUrl(workspace, input.adjusted);
  if ("error" in today) return `Not recorded: today ${today.error}.`;
  if ("error" in adjusted) return `Not recorded: adjusted ${adjusted.error}.`;
  // What's missing on this Mac, said in one line, before anything starts.
  const ffmpeg = deps.ffmpeg();
  if (!ffmpeg) return "Not recorded: ffmpeg isn't installed on this Mac (the user can install it with: brew install ffmpeg).";
  const browser = deps.browser();
  if (!browser) return "Not recorded: there's no Chrome, Edge, Brave or Chromium on this Mac to record with (the user can install Google Chrome).";

  const viewport = viewportOf(input);
  const seconds = clamp(input.seconds, 2, 8, 4);
  const click = typeof input.click === "string" && input.click.trim() ? input.click.trim().slice(0, 200) : undefined;
  const title = String(input.title ?? "").trim().slice(0, 120) || "Hoje e Ajuste";
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const name = `${slug(title)}-${stamp}`;
  const outDir = join(workspace, "gravacoes");
  const work = join(outDir, `.${name}`);
  mkdirSync(work, { recursive: true });

  let rec: Recorded;
  try { rec = await deps.record(browser, { today: today.url, adjusted: adjusted.url, viewport, seconds, click, dir: work }); }
  catch (e) { rmSync(work, { recursive: true, force: true }); return `Not recorded: the browser couldn't record the pages (${oneLine((e as Error).message)}).`; }

  const outs = { side: join(outDir, `${name}-lado-a-lado.mp4`), stacked: join(outDir, `${name}-um-em-cima.mp4`) };
  for (const arrangement of ["side", "stacked"] as const) {
    const r = await deps.run(ffmpeg, compareArgs({ ...rec, viewport, arrangement, seconds, out: outs[arrangement] }));
    if (!r.ok || !existsSync(outs[arrangement])) {
      rmSync(work, { recursive: true, force: true });
      return `Not recorded: ffmpeg failed (${oneLine(r.error) || "no video came out"}).`;
    }
  }
  rmSync(work, { recursive: true, force: true });

  const arrangement = pickArrangement(viewport.width, viewport.height);
  const detail = `Hoje: ${String(input.today)}\nAjuste: ${String(input.adjusted)}\nTela: ${viewport.width}×${viewport.height}, ${seconds} s`;
  const msg = store.insert("messages", {
    conversation_id: cardHome(store, run, bot.id), author_kind: "bot", author_bot_id: bot.id, kind: "approval", body: title,
    payload: {}, status: "done", client_id: null,
  } as never) as { id: string; created_at: string };
  // The two videos as the card's files: the Library has them, and botd's mirror sends them to the iPhone.
  const file = (path: string, arr: Arrangement) => {
    const f = store.insert("files", {
      bot_id: bot.id, conversation_id: run.conversation_id, message_id: msg.id, origin: "bot_output",
      name: basename(path), mime: "video/mp4", size_bytes: statSync(path).size, local_path: path,
    } as never) as { id: string };
    return { file_id: f.id, ...videoSize(viewport, arr) };
  };
  const compare = { side: file(outs.side, "side"), stacked: file(outs.stacked, "stacked"), layout: arrangement, seconds, viewport: { width: viewport.width, height: viewport.height } };
  const approval = store.insert("approvals", {
    message_id: msg.id, bot_id: bot.id, run_id: run.id, kind: "step", summary: title,
    payload: { tool: "record_compare", command: detail, compare }, status: "pending", decided_at: null,
  } as never) as { id: string };
  store.update("messages", msg.id, { payload: { tool: "record_compare", command: detail, compare, approval_id: approval.id } } as never);
  store.update("runs", run.id, { status: "waiting_user" });

  const decision = await ctx.waitForApproval(approval.id, ctx.signal);
  backToWork(store, run.id);
  const saved = `Saved as gravacoes/${basename(outs.side)} and gravacoes/${basename(outs.stacked)}.`;
  if (decision === "approved") return `The user approved the Ajuste. Go ahead with it. ${saved}`;
  // Mudar: the app sends "Mudar: …" and then closes the card; on a slow network the message can still land
  // after the answer, so a refusal waits up to 10 s for it before it counts as Recusar.
  for (let i = 0; i < 50; i++) {
    const change = changeAsked(store, run.conversation_id, msg.created_at);
    if (change !== null) {
      const a = store.get("approvals", approval.id) as { payload?: Record<string, unknown> } | undefined;
      store.update("approvals", approval.id, { payload: { ...(a?.payload ?? {}), changed: true } } as never);
      return `The user wants a change before approving: "${change}". Make it, then record_compare again.`;
    }
    if (decision === "expired") break;   // the turn stopped (a new message) or nobody answered: no waiting here
    await new Promise((r) => setTimeout(r, 200));
  }
  if (decision === "expired") return WAITING_MESSAGE;
  markRefused(run.id);
  return STOP_AFTER_NO;
}
