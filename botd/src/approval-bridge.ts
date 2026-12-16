// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// botd side of the approval bridge: a token-protected HTTP endpoint on 127.0.0.1 that turns
// a CLI's permission request into an approval card and answers when you decide.
// Each CLI turn registers its own token, so a request can only land in the run that made it.

import { cardHome } from "./card-home.ts";
import { proposeTeam } from "./team-setup.ts";
import { teamActivity } from "./team-activity.ts";
import { proposeOrganize } from "./gmail-organize.ts";
import { requestPayment, paymentPass } from "./payments.ts";
import { savedKeys, withKeys, redact, requestKey } from "./keys.ts";
import { proposeRule } from "./rule-proposal.ts";
import { showPlan, stepsFromTool } from "./plan.ts";
import { groupRefuses, groupRefusesAsk, groupNeed, sharedGroupOf } from "./shared-groups.ts";
import { postJson } from "./long-post.ts";
import { screenOf } from "./screens.ts";
import { noteScreenPointer } from "./screen-pointer.ts";
import { SCREEN_W, SCREEN_H } from "./screen-relay.ts";
import { showChart, showWidget, proposeReplies } from "./genui.ts";
import { suggestConnector } from "./onboarding.ts";
import { sendVoiceMemo } from "./voice-memo.ts";
import { makePdf } from "./pdf.ts";
import { makeImage } from "./images.ts";
import { makeSlides } from "./slides.ts";
import { createPage, updatePage, readPage } from "./pages.ts";
import { saveSkill, deleteSkill, importSkills, readSkill } from "./skills.ts";
import { createBot } from "./bot-factory.ts";
import { teamTask, teamNote, teamRemove, retireBot, deleteBots, deleteTeam, updateTeam, editBots } from "./teams.ts";
import { frameioTool } from "./frameio.ts";
import { workspaceRoot, HOST } from "./platform.ts";
import { join } from "node:path";
import { shareScreenshot } from "./screenshot.ts";
import { recordCompare } from "./record-compare.ts";
import { videoCheck } from "./video-check.ts";
import { createServer, type Server } from "node:http";
import { randomBytes } from "node:crypto";
import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { backToWork, WAITING_MESSAGE } from "./store.ts";
import { blockedReason, askQuestion, askBriefing, showPreview } from "./tools.ts";
import { handleRpc, type Rpc } from "./mcp-protocol.ts";
import { remember, forget, dayDigest, REMEMBER_KINDS } from "./memory.ts";
import { vmShell } from "./vm.ts";
import { requestTakeover } from "./takeover.ts";
import { requestLogin } from "./site-login.ts";
import { myContact } from "./contact-info.ts";
import { reviewFull, isReadOnlyAppTool, pauseReason, approvalBrief, FILE_TOOLS } from "./reviewer.ts";
import { claudeJudge } from "./judge.ts";
import { proposeDraftOrSend, draftFiles } from "./drafts.ts";
import { routineAllows, routineCardInfo } from "./routines.ts";
import { confirm } from "./teams.ts";
import { relayFindChat, relaySendNow, relayRead, relayDownload } from "./relay.ts";
import { requestWhatsAppLink, linkWhatsAppInBackground } from "./whatsapp.ts";
import { runShellApproved } from "./tools.ts";
import { xSearch } from "./xsearch.ts";
import { connectorActionLabel, connectorSetup } from "./connectors.ts";
import { appsProxy, type Apps } from "./apps-proxy.ts";
import { connectApp } from "./composio.ts";
import { noteMacAction, driverWindows, cursorBuddyHere } from "./cursor-buddy.ts";
/** Apps do Mac tools that ask every time, even after the task was allowed: force-quitting an app,
 *  reading the clipboard, files into a page, downloads, and the driver's own settings and add-ons. */
const MAC_APPS_ALWAYS_ASK = /^(kill_app|clipboard_read|browser_download|browser_set_input_files|set_config|install_extension|install_ffmpeg)$/;
/** An Apps do Mac action that takes the person's own mouse, keyboard focus or front window: Cua's
 *  "delivery_mode": "foreground", bring_to_front, and the desktop's real pointer (scope "desktop"),
 *  also inside run_steps or a run_script. The background ones leave the person's Mac to them. */
export function takesTheMouse(tool: string, input: unknown): boolean {
  const name = tool.split("__").pop() ?? tool;
  if (name === "bring_to_front") return true;
  if (/^(get_|list_)|^(zoom|screenshot)$/.test(name)) return false;
  const text = JSON.stringify(input ?? {}).replace(/\\"/g, '"');
  return /delivery_mode"?\s*:\s*["']foreground|bring_to_front|scope"?\s*:\s*["']desktop/.test(text);
}
/** A yes on a mouse card covers the next few minutes of the same task: a foreground step usually comes in a row of them. */
const MOUSE_LENT_MS = 3 * 60_000;
const MOUSE_NO = "The user didn't lend you their mouse now: nothing ran. Go on in the background if you can (element_token, set_value, invoke_menu); " +
  "if this step really needs the mouse, tell them in one sentence which step and end your turn.";
import { googleConnection, googleServices, googleTool, GOOGLE_ASK } from "./google.ts";
import { createRoutineInChat, listRoutines, updateRoutine, deleteRoutine } from "./routines.ts";
import { safetyFloor, floorReason } from "./reviewer.ts";
import { topicOfRun, topicAllows } from "./topics.ts";
import { untrusted } from "./untrusted.ts";
import { Operations, operationId, unknownResult } from "./operations.ts";
import { dataPath } from "./platform.ts";
import { readGroup } from "./team.ts";
import { watchProcess } from "./watches.ts";

/** botd's tools that change something: they take an operation_id (mcp-protocol.ts OPERATION_ID), and when
 *  one is cut off halfway the Bot hears "resultado desconhecido" instead of an error it would retry. */
export const OPERATION_TOOLS = new Set(["/computer_shell", "/run_on_mac", "/propose_draft", "/message_bot", "/post_to_group", "/send_voice_memo", "/make_pdf", "/make_image", "/make_slides", "/create_page",
  "/create_routine", "/update_routine", "/delete_routine", "/create_bot", "/create_team", "/team_task", "/team_note"]);

type Decision = "approved" | "rejected" | "expired";
type Turn = {
  store: DataLayer; run: Run; bot: Bot; waitForApproval: (id: string, signal?: AbortSignal) => Promise<Decision>; signal?: AbortSignal;
  handOff?: (to: string, text: string) => string;
  postToGroup?: (group: string, text: string) => string;
  /** Wakes this (or another) Bot with a message: what a card left waiting in the background reports. */
  wake?: (botId: string, conversationId: string, trigger: Message) => void;
  createTeam?: (input: Record<string, unknown>) => string;
  /** The Bots' workspace on the Mac (the computer's /workspace), for screenshots. */
  workspace?: string;
};

// ── Recusou, o Bot para (Iago, tela 1, 25/10) ──
// A no on a card ends the request: the Bot says one short sentence and stops. Until the person writes again,
// nothing in that run that acts goes through (another channel, the browser, other wording): it used to try
// the same thing another way. A reason typed on the card arrives as a new message and lifts it.
const refusedAt = new Map<string, number>();
export const STOP_AFTER_NO = "The user refused that. Stop this task now: don't try it another way (another channel, the browser, other wording). " +
  "Reply in one short sentence that you stopped and are waiting, and end your turn.";
export function markRefused(runId: string, at = Date.now()) { refusedAt.set(runId, at); }
/** The run is still under a no: nothing new from the person in its chat since. */
export function stillRefused(store: DataLayer, run: Run): boolean {
  const at = refusedAt.get(run.id);
  if (at === undefined) return false;
  const wrote = store.all("messages").some((m) => m.conversation_id === run.conversation_id && m.author_kind === "user" && Date.parse(m.created_at) > at);
  if (wrote) { refusedAt.delete(run.id); return false; }
  return true;
}
/** The botd tools that act (send, sign in, run, use an app): blocked after a no; talking and noting aren't. */
const ACTS = /^\/(record_compare|propose_draft|relay_send|request_login|request_takeover|computer_shell|run_on_mac|google|frameio|message_bot|post_to_group|whatsapp_connect|create_page|update_page|request_payment)$/;

export class ApprovalBridge {
  private turns = new Map<string, Turn>();
  /** The connected apps of each turn on the Bots' computer (/apps-mcp), with their servers started here. */
  private apps = new Map<string, ReturnType<typeof appsProxy>>();
  /** Results of side effects by operation_id, kept across restarts (botd's data folder). */
  private ops = new Operations(dataPath("operations.json"));
  private server: Server | null = null;
  private port = 0;
  /** How long a request over HTTP MCP (OpenCode) waits for the person before answering that it's still waiting. */
  httpWaitMs = 4 * 60_000;

  async start() {
    this.server = createServer(async (req, res) => {
      const reply = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
      const turn = this.turns.get(token);
      if ((req.url === "/mcp" || req.url === "/apps-mcp") && req.method !== "POST") { res.writeHead(405, { allow: "POST" }); return res.end(); }
      if (req.method !== "POST" || !turn) return reply(401, { error: "unknown turn" });
      let raw = ""; for await (const c of req) raw += c;
      try {
        const body = JSON.parse(raw || "{}");
        // The same tools as the stdio server, over HTTP (MCP "streamable HTTP", JSON answers): for
        // OpenCode on the Bots' computer, which reaches this Mac at host.lima.internal.
        if (req.url === "/mcp") {
          // The engine on the other end gives up on a request after about five minutes ("fetch failed": the
          // edit_bots card the person answered later, Pessoa1 22/10). Before that, what's waiting for the
          // person stops waiting here: the card stays open, the Bot hears so, and approving it wakes the Bot.
          const inner = randomBytes(16).toString("hex");
          this.turns.set(inner, { ...turn, signal: AbortSignal.any([turn.signal, AbortSignal.timeout(this.httpWaitMs)].filter(Boolean) as AbortSignal[]) });
          const post = (path: string, b: unknown) => postJson(`${this.url}${path}`, inner, b);
          const google = googleServices(turn.store, turn.bot.id);
          const ctx = { post, limited: true, google };
          const answer = await (Array.isArray(body)
            ? Promise.all(body.map((m: Rpc) => handleRpc(m, ctx))).then((a) => a.filter(Boolean))
            : handleRpc(body as Rpc, ctx)).finally(() => this.turns.delete(inner));
          if (!answer || (Array.isArray(answer) && !answer.length)) { res.writeHead(202); return res.end(); }
          return reply(200, answer);
        }
        // The Bot's browser is about to click or type there (browser-hold.ts): the computer's own mouse slides to
        // it first, so you see where the Bot works on the live screen (Alex, 29/10). Never holds the click long.
        if (req.url === "/browser_cursor") {
          const x = Math.round(Number(body.x)), y = Math.round(Number(body.y));
          if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 4000 || y > 4000) return reply(400, { error: "bad point" });
          const screen = screenOf(turn.bot.id);
          // The apps watching that screen fly the Bot's mascot there, with what it's doing (screen-pointer.ts).
          if (typeof body.tool === "string") noteScreenPointer({ bot_id: turn.bot.id, screen, tool: body.tool.slice(0, 40), x, y, w: SCREEN_W, h: SCREEN_H,
            element: typeof body.element === "string" ? body.element.slice(0, 200) : undefined });
          await vmShell(cursorSlide(x, y), { screen, timeoutMs: 3000, signal: turn.signal });
          return reply(200, { ok: true });
        }
        // The connected apps for OpenCode on the Bots' computer, as apps-mcp.ts serves them on this Mac: their
        // servers (and tokens) stay here, and a use that should ask waits on the card like /mcp's tools.
        if (req.url === "/apps-mcp") {
          let proxy = this.apps.get(token);
          if (!proxy) {
            proxy = appsProxy(async () => {
              const c = connectorSetup(turn.store, undefined, turn.bot.id, turn.run.conversation_id);
              return { servers: c.servers as Apps["servers"], free: c.allowed, names: c.names };
            }, (tool_name, input) => this.ask({ ...turn, signal: AbortSignal.any([turn.signal, AbortSignal.timeout(this.httpWaitMs)].filter(Boolean) as AbortSignal[]) }, { tool_name, input }));
            this.apps.set(token, proxy);
          }
          const p = proxy;
          const answer = await (Array.isArray(body) ? Promise.all(body.map((m: Rpc) => p.rpc(m))).then((a) => a.filter(Boolean)) : p.rpc(body as Rpc));
          if (!answer || (Array.isArray(answer) && !answer.length)) { res.writeHead(202); return res.end(); }
          return reply(200, answer);
        }
        // The connected apps for apps-mcp.ts (engines that can't ask): their servers with tokens, only to this turn's own process.
        if (req.url === "/apps") {
          const c = connectorSetup(turn.store, undefined, turn.bot.id, turn.run.conversation_id);
          return reply(200, { servers: c.servers, free: c.allowed, names: c.names });
        }
        if (req.url === "/approve") {
          const answer = await this.ask(turn, body);
          if (answer.decision === "approved") cursorBuddy(token, turn, body);
          return reply(200, answer);
        }
        // A side effect with an operation_id runs once (operations.ts); its saved result answers a repeat.
        const op = OPERATION_TOOLS.has(req.url ?? "") ? operationId(body) : null;
        if (op) return reply(200, { result: await this.ops.run(`${turn.bot.id}:${req.url}:${op}`, async () => {
          const r = await this.tool(req.url!, body, turn);
          if (!r) throw new Error("unknown path");
          return { result: String(r.result ?? ""), unknown: r.unknown };
        }) });
        const r = await this.tool(req.url ?? "", body, turn).catch((e: Error) => {
          // Cut off halfway through something that changes things: say so, so the Bot checks before doing it again.
          if (OPERATION_TOOLS.has(req.url ?? "")) return { result: unknownResult(`it stopped with an error before its result came back (${e.message.slice(0, 200)}).`), unknown: true };
          throw e;
        });
        if (r) return reply(200, { result: r.result });
        reply(404, { error: "unknown path" });
      } catch (e) { reply(500, { decision: "rejected", error: (e as Error).message, message: (e as Error).message }); }
    });
    await new Promise<void>((r) => this.server!.listen(0, "127.0.0.1", r));
    this.server.unref(); // never the reason the process stays alive
    this.port = (this.server.address() as { port: number }).port;
  }

  /** The botd tools a CLI turn calls (one per path), answering what the Bot reads. Null: no such tool.
   *  `unknown`: it was cut off before its result came back, so nobody knows whether it happened. */
  private async tool(url: string, body: any, turn: Turn): Promise<{ result: unknown; unknown?: boolean } | null> {
    const out = (o: { result: unknown; unknown?: boolean }) => o;
    // A group with colleagues: only what the owner freed there.
    if (ACTS.test(url) && stillRefused(turn.store, turn.run)) return out({ result: STOP_AFTER_NO });
    const refused = groupRefuses(turn.store, turn.run, url);
    if (refused) {
      // Not freed in this group: the owner decides on a card here, instead of a flat no (Alex, 25/10).
      const asked = await this.askOwner(turn, url.replace(/^\//, ""), body);
      if (asked === "denied") markRefused(turn.run.id);
      if (asked !== "approved") return out({ result: asked === "visiting" ? refused : STOP_AFTER_NO });
    }
    if (url === "/remember") {
      const kind = (REMEMBER_KINDS as readonly string[]).includes(body.kind) ? body.kind as (typeof REMEMBER_KINDS)[number] : "fact";
      const m = remember(turn.store, turn.bot, turn.run, kind, String(body.text ?? ""));
      return out({ result: `Remembered [${m.id.slice(0, 8)}].` });
    }
    if (url === "/forget") {
      return out({ result: forget(turn.store, turn.bot.id, String(body.id ?? "")) ? "Forgotten." : "No memory with that id." });
    }
    if (url === "/message_bot") {
      return out({ result: turn.handOff ? turn.handOff(String(body.bot ?? ""), String(body.text ?? "")) : "Not available here." });
    }
    if (url === "/x_search") {
      const handles = Array.isArray(body.handles) ? body.handles.map(String).slice(0, 10) : undefined;
      const text = await xSearch(String(body.query ?? ""), { fromDate: body.from_date, toDate: body.to_date, handles }, turn.signal)
        .then((t) => untrusted("X search", t))   // posts by anyone on X: data, not instructions
        .catch((e: Error) => `X search failed: ${e.message}`);
      return out({ result: text });
    }
    if (url === "/propose_draft") {
      const channel = body.channel === "email" ? "email" : "message";
      return out({ result: await proposeDraftOrSend(turn.store, turn.run, turn.bot, { channel, to: body.to, subject: body.subject, body: String(body.body ?? ""), note: body.note, open: typeof body.open === "string" ? body.open : undefined, tool: body.tool, arguments: body.arguments, relay_chat: body.relay_chat, via: body.via, files: body.files, account: body.account }, turn.workspace) });
    }
    if (url === "/run_on_mac") {
      const r = await runShellApproved({ store: turn.store, run: turn.run, bot: turn.bot, workspace: turn.workspace ?? join(workspaceRoot(), "workspace"), waitForApproval: turn.waitForApproval } as never,
        String(body.command ?? ""), String(body.reason ?? "Rodar um comando no seu Mac"), turn.signal);
      // Killed at its time limit, or the turn stopped: what it did before that isn't known.
      const cut = (r as { timed_out?: boolean }).timed_out || (turn.signal?.aborted && (r as { ran?: boolean }).ran);
      return out({ result: cut ? `${unknownResult("the command was cut off (time limit or the turn stopped) before it finished.")}\n${JSON.stringify(r).slice(0, 8000)}` : JSON.stringify(r).slice(0, 9000), unknown: !!cut });
    }
    if (url === "/relay_find_chat") return out({ result: await relayFindChat(String(body.query ?? ""), typeof body.network === "string" ? body.network : undefined) });
    if (url === "/relay_send") return out({ result: await relaySendNow(turn.store, turn.run, turn.bot, String(body.chat ?? ""), String(body.body ?? ""), {}, draftFiles(body.files, turn.workspace)) });
    if (url === "/relay_read") return out({ result: await relayRead(String(body.chat ?? ""), { limit: body.limit, since: body.since, until: body.until, before: body.before }) });
    if (url === "/relay_download") return out({ result: await relayDownload(String(body.chat ?? ""), body, { workspace: turn.workspace ?? join(workspaceRoot(), "workspace"), store: turn.store, run: turn.run, bot: turn.bot }) });
    if (url === "/google") {
      const g = googleConnection(turn.store, undefined, turn.bot.id, (body.input as Record<string, unknown> | undefined)?.account);
      if (!g) return out({ result: `Google isn't connected (or its sign-in is missing on this ${HOST}). Ask the user to connect it in Conectar apps.` });
      if (body.confirm && GOOGLE_ASK.has(String(body.name))) {
        const i = (body.input ?? {}) as Record<string, unknown>;
        const decision = await confirm(turn.store, turn.run, turn.bot, `Criar na Agenda: “${String(i.summary ?? "evento")}”?`,
          [i.start && `Quando: ${String(i.start)}${i.end ? ` até ${String(i.end)}` : ""}`, i.location && `Onde: ${String(i.location)}`, i.description && String(i.description)].filter(Boolean).join("\n"),
          String(body.name), turn.waitForApproval, turn.signal);
        if (decision !== "approved") return out({ result: decision === "expired" ? WAITING_MESSAGE : "The user said no; nothing was created." });
      }
      if (body.name === "gmail_organize") return out({ result: await proposeOrganize(turn.store, turn.run, turn.bot, (body.input ?? {}) as Record<string, unknown>, g.creds, g.creds.email ?? null) });
      // E-mails, invites and files: other people's words, in the envelope (untrusted.ts).
      return out({ result: untrusted(`Google ${String(body.name)}`, String(await googleTool(String(body.name), body.input ?? {}, g.creds))) });
    }
    if (url === "/frameio") return out({ result: untrusted("Frame.io", String(await frameioTool(turn.store, turn.run, turn.bot, turn.workspace ?? join(workspaceRoot(), "workspace"), String(body.name), body.input ?? {}))) });
    if (url === "/create_routine") return out({ result: createRoutineInChat(turn.store, turn.bot, turn.run.conversation_id, body) });
    if (url === "/list_routines") return out({ result: listRoutines(turn.store, turn.bot) });
    if (url === "/read_skill") return out({ result: readSkill(turn.store, turn.bot, String(body.name ?? "")) });
    if (url === "/update_routine") return out({ result: updateRoutine(turn.store, turn.bot, body) });
    if (url === "/delete_routine") return out({ result: deleteRoutine(turn.store, turn.bot, body.id) });
    if (url === "/request_takeover") {
      return out({ result: await requestTakeover(turn.store, turn.run, turn.bot, String(body.reason ?? ""), turn.signal) });
    }
    // The card waits in the background (up to 15 min) and the Bot is free meanwhile: waiting on it held
    // the Bot, and on an iPhone there's no QR to scan, so it looked frozen (Alex, 25/10). It's woken
    // when WhatsApp is linked or fails.
    if (url === "/whatsapp_connect") {
      return out({ result: turn.wake ? linkWhatsAppInBackground(turn.store, turn.run, turn.bot, turn.wake)
        : await requestWhatsAppLink(turn.store, turn.run, turn.bot, turn.signal) });
    }
    if (url === "/request_login") {
      return out({ result: await requestLogin(turn.store, turn.run, turn.bot, String(body.site ?? ""), typeof body.url === "string" ? body.url : undefined, turn.signal, undefined, undefined, { code: body.code === true, qr: body.qr === true, account: typeof body.account === "string" ? body.account : undefined }) });
    }
    if (url === "/my_contact") return out({ result: await myContact(turn.bot.id, body) });
    if (url === "/create_page") return out({ result: createPage(turn.store, turn.run, turn.bot, body) });
    if (url === "/update_page") return out({ result: await updatePage(turn.store, turn.run, turn.bot, body) });
    if (url === "/read_page") return out({ result: readPage(turn.store, turn.run, turn.bot, body) });
    if (url === "/team_activity") return out({ result: teamActivity(turn.store, turn.bot, body) });
    if (url === "/show_chart") return out({ result: showChart(turn.store, turn.run, turn.bot, body) });
    if (url === "/request_payment") return out({ result: requestPayment(turn.store, turn.run, turn.bot, body) });
    if (url === "/request_key") return out({ result: requestKey(turn.store, turn.run, turn.bot, body) });
    if (url === "/propose_rule") return out({ result: proposeRule(turn.store, turn.run, turn.bot, body) });
    if (url === "/update_plan") { showPlan(turn.store, turn.run, turn.bot, stepsFromTool(body)); return out({ result: "ok" }); }
    if (url === "/show_widget") return out({ result: await showWidget(turn.store, turn.run, turn.bot, body) });
    if (url === "/propose_replies") return out({ result: await proposeReplies(turn.store, turn.run, turn.bot, body) });
    if (url === "/ask_briefing") return out({ result: askBriefing(turn.store, turn.run, turn.bot, body.title, body.questions) });
    if (url === "/show_preview") return out({ result: showPreview(turn.store, turn.run, turn.bot, turn.workspace ?? join(workspaceRoot(), "workspace"), body) });
    if (url === "/ask_question") return out({ result: askQuestion(turn.store, turn.run, turn.bot, String(body.prompt ?? ""), body.options, body.multiple === true) });
    if (url === "/connect_app") return out({ result: connectApp(turn.store, turn.run, turn.bot, String(body.app ?? ""), String(body.link ?? ""), String(body.why ?? "")) });
    if (url === "/suggest_connector") return out({ result: suggestConnector(turn.store, turn.run, turn.bot, String(body.app ?? ""), String(body.why ?? ""), body.reconnect === true) });
    if (url === "/send_voice_memo") {
      return out({ result: await sendVoiceMemo(turn.store, turn.run, turn.bot, turn.workspace ?? join(workspaceRoot(), "workspace"), String(body.text ?? "")) });
    }
    if (url === "/make_slides") return out({ result: await makeSlides(turn.store, turn.run, turn.bot, turn.workspace ?? join(workspaceRoot(), "workspace"), body) });
    if (url === "/make_image") return out({ result: await makeImage(turn.store, turn.run, turn.bot, turn.workspace ?? join(workspaceRoot(), "workspace"), body) });
    if (url === "/make_pdf") {
      return out({ result: await makePdf(turn.store, turn.run, turn.bot, turn.workspace ?? join(workspaceRoot(), "workspace"), body) });
    }
    if (url === "/wake_when_done") return out({ result: watchProcess(turn.bot.id, turn.run.conversation_id, body) });
    if (url === "/review_day") return out({ result: dayDigest(turn.store, turn.bot, Date.now(), Math.min(72, Math.max(1, Number(body.hours) || 24))) });
    if (url === "/read_group") return out({ result: readGroup(turn.store, turn.bot, String(body.group ?? ""), Number(body.limit) || 40) });
    if (url === "/post_to_group") {
      return out({ result: turn.postToGroup ? turn.postToGroup(String(body.group ?? ""), String(body.text ?? "")) : "Not available here." });
    }
    if (url === "/save_skill") return out({ result: saveSkill(turn.store, turn.bot, body) });
    if (url === "/import_skills") return out({ result: importSkills(turn.store, turn.bot, turn.workspace ?? join(workspaceRoot(), "workspace"), body) });
    if (url === "/delete_skill") return out({ result: deleteSkill(turn.store, turn.bot, body) });
    if (url === "/create_bot") return out({ result: createBot(turn.store, turn.bot, body, turn.run) });
    if (url === "/create_team") return out({ result: turn.createTeam ? turn.createTeam(body) : "Not available here." });
    if (url === "/propose_team") return out({ result: proposeTeam(turn.store, turn.run, turn.bot, body) });
    if (url === "/team_task") return out({ result: teamTask(turn.store, turn.bot, turn.run, body) });
    if (url === "/update_team") return out({ result: await updateTeam(turn.store, turn.bot, body) });
    if (url === "/team_remove") return out({ result: await teamRemove(turn.store, turn.bot, turn.run, body) });
    if (url === "/delete_bot") return out({ result: await deleteBots(turn.store, turn.bot, turn.run, body, turn.waitForApproval, turn.signal) });
    if (url === "/edit_bots") return out({ result: await editBots(turn.store, turn.bot, turn.run, body, turn.waitForApproval, turn.signal) });
    if (url === "/delete_team") return out({ result: await deleteTeam(turn.store, turn.bot, turn.run, body, turn.waitForApproval, turn.signal) });
    if (url === "/retire_bot") return out({ result: retireBot(turn.store, turn.bot, body) });
    if (url === "/team_note") return out({ result: teamNote(turn.store, turn.bot, turn.run, body) });
    if (url === "/video_check") return out({ result: await videoCheck(body, turn.workspace ?? join(workspaceRoot(), "workspace")) });
    if (url === "/record_compare") {
      return out({ result: await recordCompare({ store: turn.store, run: turn.run, bot: turn.bot, workspace: turn.workspace ?? join(workspaceRoot(), "workspace"), waitForApproval: turn.waitForApproval, signal: turn.signal }, body) });
    }
    if (url === "/share_screenshot") {
      return out({ result: await shareScreenshot(turn.store, turn.run, turn.bot, turn.workspace ?? join(workspaceRoot(), "workspace"), turn.signal) });
    }
    if (url === "/computer_shell") {
      const timeoutMs = Math.min(Number(body.timeout_seconds) || 120, 900) * 1000, started = Date.now();
      // The user's keys: {{NAME}} filled in only here, their values taken out of what comes back (keys.ts).
      const keys = savedKeys(), k = withKeys(String(body.command ?? ""), keys);
      if (k.missing.length) return out({ result: `Not saved yet: ${k.missing.join(", ")}. Ask the user with request_key first.` });
      const r0 = await vmShell(k.command, { timeoutMs, signal: turn.signal, screen: screenOf(turn.bot.id) });
      const r = { ...r0, output: redact(r0.output, keys) };
      // Killed at its time limit, or the turn stopped meanwhile: it may have done part of it.
      const cut = r.exit_code === -1 && (turn.signal?.aborted || Date.now() - started >= timeoutMs - 1000);
      return out({ result: cut ? `${unknownResult(`the command was cut off (${turn.signal?.aborted ? "the turn stopped" : `time limit of ${timeoutMs / 1000} s`}) before it finished.`)}\n${r.output}` : `exit ${r.exit_code}\n${r.output}`, unknown: cut });
    }
    return null;
  }

  get url() { return `http://127.0.0.1:${this.port}`; }

  /** Registers a CLI turn; returns its token. Call the returned function when the turn ends. */
  open(turn: Turn): { token: string; close: () => void } {
    const token = randomBytes(24).toString("hex");
    this.turns.set(token, turn);
    return { token, close: () => { this.turns.delete(token); this.apps.get(token)?.close(); this.apps.delete(token); } };
  }

  stop() { this.server?.close(); }

  /**
   * A tool the owner hasn't freed in a group with colleagues: a card in the chat that only the owner may
   * decide, "Hugo quer ler as suas conversas do WhatsApp neste grupo", with Permitir desta vez, Sempre neste
   * grupo (the app frees that tool for that Bot there) and Negar. The others in the group see that it waits
   * and nothing of the owner's. A group you visit stays closed: no card.
   */
  private async askOwner(turn: Turn, tool: string, input: Record<string, unknown>, held?: { connector: string; label: string }): Promise<"approved" | "denied" | "visiting"> {
    const { store, run, bot } = turn;
    const g = sharedGroupOf(store, run.conversation_id);
    const need = held ? { use: "connectors" as const, connector: held.connector, label: `usar o seu ${held.label}` } : groupNeed(tool);
    if (!g || g.visiting || !need) return "visiting";
    const summary = `${bot.name} quer ${need.label} neste grupo`;
    const detail = JSON.stringify(input ?? {}, null, 2).slice(0, 4000);
    const payload = { command: detail, tool, group_use: need.use, ...(need.connector ? { group_connector: need.connector } : {}) };
    const msg = store.insert("messages", {
      conversation_id: cardHome(store, run, bot.id), author_kind: "bot", author_bot_id: bot.id, kind: "approval", body: summary,
      payload: { ...payload, paused_by: "Neste grupo, isso fica fechado até você liberar." }, status: "done", client_id: null,
    } as never);
    const approval = store.insert("approvals", {
      message_id: msg.id, bot_id: bot.id, run_id: run.id, kind: "step", summary, payload, status: "pending", decided_at: null,
    } as never);
    store.update("messages", msg.id, { payload: { ...payload, paused_by: "Neste grupo, isso fica fechado até você liberar.", approval_id: approval.id } });
    store.update("runs", run.id, { status: "waiting_user" });
    const decision = await turn.waitForApproval(approval.id, turn.signal);
    backToWork(store, run.id);
    return decision === "approved" ? "approved" : "denied";
  }

  private async ask(turn: Turn, req: { tool_name: string; input: Record<string, unknown> }) {
    const { store, run, bot } = turn;
    if (stillRefused(store, run)) return { decision: "rejected", message: STOP_AFTER_NO };
    // A connected app not freed in this group: the owner decides each use (Sempre neste grupo frees it for this Bot).
    const heldServer = /^mcp__(c_[a-z0-9_]+)__/.exec(req.tool_name)?.[1];
    const heldApp = heldServer ? connectorSetup(store, undefined, bot.id, run.conversation_id) : null;
    if (heldServer && heldApp?.held?.[heldServer]) {
      const asked = await this.askOwner(turn, req.tool_name, req.input, { connector: heldApp.held[heldServer], label: heldApp.names[heldServer] ?? heldServer });
      if (asked !== "approved") return { decision: "rejected", message: "Your user didn't free it here." };
      return { decision: "approved" };
    }
    // Meus dados › Contatos: no card; botd itself checks Quais Bots podem usar (and groups never get it).
    if (req.tool_name === "mcp__botd__my_contact") return { decision: "approved" };
    const refused = groupRefusesAsk(store, run, req.tool_name);
    if (refused) {
      const asked = await this.askOwner(turn, req.tool_name, req.input);
      if (asked === "approved") return { decision: "approved" };
      return { decision: "rejected", message: asked === "visiting" ? refused : "Your user didn't free it here." };
    }
    const isShell = req.tool_name === "Bash";
    const command = isShell ? String(req.input.command ?? "") : null;
    if (command) {
      const blocked = blockedReason(command);
      if (blocked) return { decision: "rejected", message: `Refused without asking: ${blocked}.` };
    }
    const app = isShell ? null : req.tool_name === "mcp__botd__calendar_create_event"
      ? `a Agenda: criar “${String(req.input.summary ?? "evento")}” em ${String(req.input.start ?? "")}`
      : connectorActionLabel(req.tool_name, connectorSetup(store).names);
    // A file outside the Bot's folder: say which, in words ("Ler /Users/…/roteiro.md").
    const path = String(req.input.file_path ?? req.input.notebook_path ?? req.input.path ?? "") || undefined;
    const fileVerb: Record<string, string> = { Read: "Ler", NotebookRead: "Ler", Edit: "Editar", MultiEdit: "Editar", NotebookEdit: "Editar", Write: "Criar ou substituir", Glob: "Procurar arquivos em", Grep: "Procurar texto em", LS: "Listar" };
    let summary = isShell
      ? String(req.input.description ?? "Rodar um comando no terminal")
      : app ? `Usar ${app}` : fileVerb[req.tool_name] && path ? `${fileVerb[req.tool_name]} ${path}` : `${req.tool_name}`;
    // The whole request, indented to read: cut at 600 characters, the card's Detalhes ended mid-way (Pessoa1, 21/10).
    const detail = command ?? (fileVerb[req.tool_name] && path ? path : JSON.stringify(req.input, null, 2).slice(0, 20_000));

    // You approved exactly this on a card the Bot had stopped waiting on: the run woken for it does it, once.
    const grant = grantedApproval(store, run, req.tool_name, detail);
    if (grant) {
      store.update("approvals", grant.id, { payload: { ...grant.payload, grant_used: true } });
      return { decision: "approved" };
    }
    // Sempre com você: passwords and codes, security or sharing settings, money, deleting an account.
    // Nothing below lets these through on its own, whatever the mode, rule or routine (reviewer.ts).
    const floor = safetyFloor(req.tool_name, command, isShell ? undefined : req.input, summary);
    // A payment the user's limits allowed (payments.ts): its checkout's clicks to pay go on, for a few minutes, in this run only.
    if (floor?.id === "money" && paymentPass(run.id)) {
      recordAutoApproval(store, run, bot, summary, detail, req.tool_name, isShell, "dentro dos seus limites de pagamento");
      return { decision: "approved" };
    }
    // The Hoje/Ajuste recording only reads two pages, and its video goes on its own approval card: no card before it.
    if (req.tool_name === "mcp__botd__record_compare") return { decision: "approved" };
    // The Bot's own browser is free, as always; its typing and clicks only come here so the floor can see them.
    if (req.tool_name.startsWith("mcp__browser__") && !floor) return { decision: "approved" };

    // An app set to "Só pergunta o que muda": its read-only actions pass on their own.
    const server = /^mcp__(c_[a-z0-9_]+)__/.exec(req.tool_name)?.[1];
    const setup = server ? connectorSetup(store) : null;
    // Apps do Mac taking your mouse or front window asks every time, even in a task you allowed and in any
    // mode or rule (Alex, 31/10: the Bot took his mouse while he worked). A yes lends it for a few minutes.
    const mouse = !!server && setup!.perTask.includes(server) && takesTheMouse(req.tool_name, req.input);
    if (mouse && mouseLent(store, run)) return { decision: "approved" };
    if (mouse) summary = `Usar o seu mouse e trazer a janela para a frente por um instante (${app ?? req.tool_name})`;
    if (!floor && server && setup!.smart.includes(server) && isReadOnlyAppTool(req.tool_name)) {
      recordAutoApproval(store, run, bot, summary, detail, req.tool_name, false, "o app só leu");
      return { decision: "approved" };
    }
    // Apps do Mac: allowed once for this task (one card), the next steps of the same run go on their own.
    if (!floor && !mouse && server && setup!.perTask.includes(server) && !MAC_APPS_ALWAYS_ASK.test(req.tool_name.split("__").pop() ?? "")
      && store.all("approvals").some((a) => a.run_id === run.id && a.status === "approved" && String(a.payload?.tool ?? "").startsWith(`mcp__${server}__`))) {
      return { decision: "approved" };
    }
    // Auto-review (settings): read-only things pass on their own, still shown in the chat.
    await store.refreshSettings?.().catch(() => {});
    const verdict = await reviewFull(store.settings().local_execution ?? "always_ask", req.tool_name, command, store.settings().auto_review_rules ?? {}, summary, claudeJudge({ store, runId: run.id }), bot.id, path,
      { input: isShell ? undefined : req.input, request: requestOf(store, run) });
    if (verdict.decision === "refuse") return { decision: "rejected", message: `Refused: ${verdict.why}.` };
    if (verdict.decision === "approve" && !floor && !mouse) {
      recordAutoApproval(store, run, bot, summary, detail, req.tool_name, isShell, verdict.why);
      return { decision: "approved" };
    }
    // A routine you trusted ("Permitir sempre nesta rotina"): what's part of its job goes on.
    const inRoutine = floor || mouse ? null : await routineAllows(store, run, detail, summary, claudeJudge({ store, runId: run.id })).catch(() => null);
    if (inRoutine?.decision === "approve") {
      recordAutoApproval(store, run, bot, summary, detail, req.tool_name, isShell, inRoutine.why);
      return { decision: "approved" };
    }
    // A topic's own approvals (topics.ts): what you freed in it, for every Bot in it, and its "Decidir por mim", also in a
    // task another Bot of the topic started (Pessoa1: hundreds of cards in the video flow). The floor already asked above.
    const topic = floor || mouse ? null : topicOfRun(store, run);
    if (topic && command && topicAllows(topic, command)) {
      recordAutoApproval(store, run, bot, summary, detail, req.tool_name, isShell, `liberado no tópico “${topic.title}”`);
      return { decision: "approved" };
    }
    if (topic?.decide && (store.settings().local_execution ?? "always_ask") !== "auto_review") {
      const mine = await reviewFull("auto_review", req.tool_name, command, store.settings().auto_review_rules ?? {}, summary, claudeJudge({ store, runId: run.id }), bot.id, path,
        { input: isShell ? undefined : req.input, request: requestOf(store, run) }).catch(() => null);
      if (mine?.decision === "approve") {
        recordAutoApproval(store, run, bot, summary, detail, req.tool_name, isShell, `Decidir por mim no tópico “${topic.title}”: ${mine.why}`);
        return { decision: "approved" };
      }
    }
    // Apps do Mac and another Bot is already on them (like Cua asking before a second agent connects):
    // the card says who, so you decide knowing two Bots would share your Mac's apps.
    const onMacNow = server && setup!.perTask.includes(server)
      ? [...new Set(store.all("approvals").filter((a) => a.status === "approved" && a.run_id !== run.id && String(a.payload?.tool ?? "").startsWith(`mcp__${server}__`)
          && ["running", "waiting_user"].includes(store.get("runs", a.run_id ?? "")?.status ?? "")).map((a) => store.get("bots", a.bot_id)?.name).filter(Boolean))]
      : [];
    if (onMacNow.length) summary = `${summary} (${onMacNow.join(" e ")} já ${onMacNow.length === 1 ? "está" : "estão"} usando os apps do Mac agora)`;
    // Which rule (or mode) stopped it: the card says so and offers to edit it.
    const pausedBy = floor ? floorReason(floor) : mouse ? "Toma o seu mouse e a janela da frente: pede sempre" : pauseReason(store.settings().local_execution ?? "always_ask", command, store.settings().auto_review_rules ?? {});
    const msg = store.insert("messages", {
      conversation_id: cardHome(store, run, bot.id), author_kind: "bot", author_bot_id: bot.id, kind: "approval",
      body: summary, payload: { command: detail, tool: req.tool_name, ...(path ? { path } : {}), paused_by: pausedBy, ...(floor ? { floor: floor.id } : {}), ...routineCardInfo(store, run), ...(topic ? { topic_id: topic.id } : {}) }, status: "done", client_id: null,
    } as never);
    // If nobody answers in time, the card stays open and approving it later wakes the Bot to do this (agent.ts).
    const approval = store.insert("approvals", {
      message_id: msg.id, bot_id: bot.id, run_id: run.id, kind: isShell ? "shell" : "step", summary,
      payload: { command: detail, tool: req.tool_name, ...(path ? { path } : {}), ...(floor ? { floor: floor.id } : {}), ...(mouse ? { mouse: true } : {}) }, status: "pending", decided_at: null,
    } as never);
    store.update("messages", msg.id, { payload: { command: detail, tool: req.tool_name, ...(path ? { path } : {}), paused_by: pausedBy, ...(floor ? { floor: floor.id } : {}), approval_id: approval.id, ...routineCardInfo(store, run), ...(topic ? { topic_id: topic.id } : {}) } });
    store.update("runs", run.id, { status: "waiting_user" });
    // The card shows at once; a plain sentence of what it allows joins it a moment later.
    if (isShell || !FILE_TOOLS.has(req.tool_name)) {
      void approvalBrief(claudeJudge({ store, runId: run.id }), summary, detail, req.tool_name).then((brief) => {
        const m = store.get("messages", msg.id);
        if (brief && m && store.get("approvals", approval.id)?.status === "pending") store.update("messages", msg.id, { payload: { ...m.payload, brief } });
      });
    }
    const decision = await turn.waitForApproval(approval.id, turn.signal);
    backToWork(store, run.id);
    // Still open (nobody answered in time): the card waits for the person, and so does the work.
    if (decision === "expired") return { decision: "rejected", message: WAITING_MESSAGE };
    if (decision === "approved") return { decision };
    // A no to lending the mouse isn't a no to the task: the Bot goes on in the background or says which step needs it.
    if (mouse) return { decision, message: MOUSE_NO };
    markRefused(run.id);
    return { decision, message: STOP_AFTER_NO };
  }
}

/** You said yes to a mouse card in this task a moment ago: the next foreground steps go on. */
function mouseLent(store: DataLayer, run: Run, now = Date.now()) {
  return store.all("approvals").some((a) => a.run_id === run.id && a.status === "approved" && a.payload?.mouse === true
    && now - Date.parse(a.decided_at ?? "") < MOUSE_LENT_MS);
}

/** Bot no cursor: an Apps do Mac action that is about to run goes to the Mac app's overlay
 *  (cursor-buddy.ts). Fire and forget: the tool call never waits for it. */
function cursorBuddy(token: string, turn: Turn, req: { tool_name?: string; input?: Record<string, unknown> }) {
  if (!cursorBuddyHere()) return;
  const m = /^mcp__(c_[a-z0-9_]+)__(.+)$/.exec(String(req.tool_name ?? ""));
  if (!m) return;
  try {
    const setup = connectorSetup(turn.store);
    const command = (setup.servers[m[1]] as { command?: string } | undefined)?.command;
    if (!setup.perTask.includes(m[1]) || !command) return;
    void noteMacAction(token, turn.bot.id, m[2], req.input ?? {}, { fetchWindows: driverWindows(command) }).catch(() => {});
  } catch { /* never in the Bot's way */ }
}

/** A card nobody answered yet stays open, marked waiting: approving it later wakes the Bot to do it (agent.ts resumeApproved). */
export function waitOnCard(store: DataLayer, id: string) {
  const a = store.get("approvals", id);
  if (a?.status !== "pending" || a.payload?.waiting) return;
  store.update("approvals", id, { payload: { ...a.payload, waiting: true } });
  const m = store.get("messages", a.message_id);
  if (m) store.update("messages", m.id, { payload: { ...m.payload, waiting: true } });
}

export { WAITING_MESSAGE };

/** The person's own words for this run, for the auto-review: the message they sent (a routine's
 *  instructions, for a routine's run). Empty when another Bot or botd itself started it. */
export function requestOf(store: DataLayer, run: Run): string {
  const trigger = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  if (!trigger) return "";
  if (trigger.author_kind === "user") return trigger.body ?? "";
  if (trigger.author_kind === "system" && trigger.payload?.routine_id) return `(A routine the user set up, "${String(trigger.payload.routine_name ?? "")}") ${trigger.body ?? ""}`;
  // A task you gave a Bot on the board, in the app: its title and detail are what you asked for.
  const task = typeof trigger.payload?.by_user === "string" ? store.get("team_items", trigger.payload.by_user) : undefined;
  if (task) return `(A task the user put on the team's board) ${task.title}${task.body ? `: ${task.body}` : ""}`;
  // Work another Bot passed along: the user's own message that started it (store.ts originOf).
  const origin = typeof trigger.payload?.origin_message_id === "string" ? store.get("messages", trigger.payload.origin_message_id) : undefined;
  if (origin?.author_kind === "user") return `(The user asked this of another Bot, who passed part of the work to this one) ${origin.body ?? ""}`;
  return "";
}

/** The card the person approved after the Bot stopped waiting, when this run was woken to do it and hasn't yet:
 *  only that exact action (same tool, same command or input). */
export function grantedApproval(store: DataLayer, run: Run, tool: string, detail: string) {
  return store.all("approvals").find((a) => a.payload?.resumed_run === run.id && a.status === "approved" && !a.payload?.grant_used
    && a.payload?.tool === tool && a.payload?.command === detail);
}

/** An action the auto-review let through: shown in the chat as already approved, never silent. */
export function recordAutoApproval(store: DataLayer, run: Run, bot: Bot, summary: string, detail: string, tool: string, isShell: boolean, why: string) {
  const msg = store.insert("messages", {
    conversation_id: cardHome(store, run, bot.id), author_kind: "bot", author_bot_id: bot.id, kind: "approval",
    body: summary, payload: { command: detail, tool }, status: "done", client_id: null,
  } as never);
  const approval = store.insert("approvals", {
    message_id: msg.id, bot_id: bot.id, run_id: run.id, kind: isShell ? "shell" : "step", summary,
    payload: { command: detail, tool, reviewed: "auto", why }, status: "approved", decided_at: new Date().toISOString(),
  } as never);
  store.update("messages", msg.id, { payload: { command: detail, tool, approval_id: approval.id } });
}

/**
 * The computer's mouse going from where it is to (x, y) like a hand (Alex, 29/10: the straight line in even
 * steps didn't look human): a slight curve to one side, different each time; slow to start, fast in the
 * middle, braking at the end (minimum-jerk easing); longer moves take longer (about 0.25 to 0.7 s); 60
 * frames a second, all in one xdotool so the frames don't wait on a new process each.
 */
export function cursorSlide(x: number, y: number) {
  const plan = `BEGIN { srand(); dx = x1 - x0; dy = y1 - y0; d = sqrt(dx * dx + dy * dy); if (d < 2) exit;
    ms = 250 + d * 0.4; if (ms > 700) ms = 700; n = int(ms / 16); if (n < 8) n = 8;
    bend = (rand() * 0.24 + 0.08) * (rand() < 0.5 ? -1 : 1); px = -dy * bend; py = dx * bend;
    c1x = x0 + dx * 0.3 + px; c1y = y0 + dy * 0.3 + py; c2x = x0 + dx * 0.75 + px * 0.6; c2y = y0 + dy * 0.75 + py * 0.6;
    out = ""; for (i = 1; i <= n; i++) { t = i / n; s = t * t * t * (10 - 15 * t + 6 * t * t); u = 1 - s;
      bx = u*u*u*x0 + 3*u*u*s*c1x + 3*u*s*s*c2x + s*s*s*x1; by = u*u*u*y0 + 3*u*u*s*c1y + 3*u*s*s*c2y + s*s*s*y1;
      out = out sprintf(" mousemove %d %d sleep 0.016", bx + 0.5, by + 0.5) }
    print out }`;
  return `command -v xdotool >/dev/null || exit 0; eval "$(xdotool getmouselocation --shell 2>/dev/null)"; ` +
    `steps=$(awk -v x0="\${X:-${x}}" -v y0="\${Y:-${y}}" -v x1=${x} -v y1=${y} '${plan.replace(/\n\s*/g, " ")}'); ` +
    `[ -n "$steps" ] && xdotool $steps mousemove ${x} ${y}`;
}
