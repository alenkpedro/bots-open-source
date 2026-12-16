// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { proposeOrganize } from "./gmail-organize.ts";
import { cardHome } from "./card-home.ts";
import { PDF_HOW } from "./pdf-text.ts";
import { WIDGET_HOW } from "./genui-text.ts";
import { requestPayment } from "./payments.ts";
import { savedKeys, withKeys, redact, requestKey } from "./keys.ts";
import { proposeRule, PROPOSE_RULE_DESCRIPTION } from "./rule-proposal.ts";
import { showPlan, stepsFromTool, PLAN_DESCRIPTION } from "./plan.ts";
import { makePdf } from "./pdf.ts";
import { makeImage, ASPECTS, SIZES } from "./images.ts";
import { videoCheck, VIDEO_CHECK_DESCRIPTION } from "./video-check.ts";
import { makeSlides } from "./slides.ts";
import { SLIDES_DESCRIPTION } from "./slides-text.ts";
import { createPage, updatePage, readPage, PAGE_DESCRIPTIONS, PAGE_MAX } from "./pages.ts";
import { teamActivity, TEAM_ACTIVITY_DESCRIPTION } from "./team-activity.ts";
import { screenOf } from "./screens.ts";
import { createBot, isMain, canCreateBots } from "./bot-factory.ts";
import { connectApp } from "./composio.ts";
import { proposeTeam } from "./team-setup.ts";
import { teamsOf, teamTask, teamNote, createTeam, teamRemove, retireBot, deleteBots, deleteTeam, updateTeam, editBots, confirm } from "./teams.ts";
import { frameioConnection, frameioTool, FRAMEIO_TOOLS } from "./frameio.ts";
import { CARD_APPS } from "./onboarding.ts";
// The Bot's tools. Each one acts through the store, so every effect shows up in the chat.
// Shell commands always go through an approval card first (local_execution = "always_ask").

import { showChart, showWidget, proposeReplies, REPLIES_DESCRIPTION } from "./genui.ts";
import { suggestConnector } from "./onboarding.ts";
import { sendVoiceMemo } from "./voice-memo.ts";
import { callOf } from "./voice.ts";
import { saveSkill, deleteSkill, importSkills, readSkill } from "./skills.ts";
import { shareScreenshot } from "./screenshot.ts";
import { recordCompare, COMPARE_DESCRIPTION } from "./record-compare.ts";
import { isInside, killTree, shell, spawnProgram, baseEnv, binPath, HOST } from "./platform.ts";
import { statSync, mkdirSync, realpathSync } from "node:fs";
import { resolve, basename, extname } from "node:path";
import { PREVIEW_DESCRIPTION } from "./preview-text.ts";
import { tool, jsonSchema } from "ai";
import { googleConnection, googleTool, GOOGLE_TOOLS, GOOGLE_ASK, googleServices } from "./google.ts";
import { createRoutineInChat, listRoutines, updateRoutine, deleteRoutine } from "./routines.ts";
import { ROUTINE_TOOLS } from "./mcp-protocol.ts";
import { z } from "zod";
import type { DataLayer, Run, Bot } from "./store.ts";
import { backToWork } from "./store.ts";
import { remember, forget, dayDigest, REMEMBER_KINDS, REVIEW_DAY_DESCRIPTION } from "./memory.ts";
import { vmShell } from "./vm.ts";
import { requestTakeover } from "./takeover.ts";
import { requestLogin } from "./site-login.ts";
import { myContact, MY_CONTACT_DESCRIPTION, CONTACT_FIELDS } from "./contact-info.ts";
import { reviewFull } from "./reviewer.ts";
import { claudeJudge } from "./judge.ts";
import { grantedApproval, recordAutoApproval, requestOf, WAITING_MESSAGE, markRefused, STOP_AFTER_NO } from "./approval-bridge.ts";
import { routineAllows, routineCardInfo } from "./routines.ts";
import { proposeDraftOrSend, draftFiles } from "./drafts.ts";
import { requestWhatsAppLink, WHATSAPP_CONNECT_DESCRIPTION } from "./whatsapp.ts";
import { messagingOn, relayFindChat, relaySendNow, relayRead, relayDownload } from "./relay.ts";
import { xSearch } from "./xsearch.ts";

export type ToolContext = {
  store: DataLayer;
  run: Run;
  bot: Bot;
  workspace: string;
  waitForApproval: (approvalId: string, signal?: AbortSignal) => Promise<"approved" | "rejected" | "expired">;
  handOff?: (to: string, text: string) => string;
  postToGroup?: (group: string, text: string) => string;
  createTeam?: (input: Record<string, unknown>) => string;
};

// Commands we refuse outright, even with approval: they reach outside the Bot's workspace
// into the system, credentials or the disk as a whole.
const BLOCKED = [
  /\bsudo\b/, /\bsu\s/, /\brm\s+-[a-z]*r[a-z]*f?\s+(\/|~|\$HOME)(\s|$)/, /\bmkfs\b/, /\bdd\s+if=/,
  /\bsecurity\s+(find|dump|delete)/, /\bdefaults\s+write\b/, /\blaunchctl\b/, /\bcsrutil\b/,
  /\bshutdown\b/, /\breboot\b/, /:\(\)\s*\{/, /\bchmod\s+-R\s+777\s+\//,
  // Windows: the registry, disks, boot settings, stored credentials, running as administrator.
  /\breg(\.exe)?\s+(delete|add|import)\b/i, /\bformat(-volume)?\s+[a-z]:/i, /\bformat-volume\b/i, /\bbcdedit\b/i, /\bdiskpart\b/i,
  /\bcmdkey\b/i, /\bvssadmin\b/i, /\bcipher\s+\/w/i, /\bstop-computer\b/i, /\brestart-computer\b/i, /-verb\s+runas\b/i,
  /\bremove-item\b.*-recurse.*\s([a-z]:\\?|~|\$env:userprofile)(\s|$)/i, /\bset-executionpolicy\b/i,
];

const OUTPUT_LIMIT = 8000;

export function blockedReason(command: string): string | null {
  const hit = BLOCKED.find((re) => re.test(command));
  return hit ? `blocked by safety rule ${hit}` : null;
}

function insideWorkspace(workspace: string, p: string): string | null {
  const full = resolve(workspace, p);
  let real: string;
  try { real = realpathSync(full); } catch { return null; }
  return isInside(realpathSync(workspace), real) ? real : null;
}

const MIME: Record<string, string> = {
  ".txt": "text/plain", ".md": "text/markdown", ".json": "application/json", ".csv": "text/csv",
  ".html": "text/html", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".pdf": "application/pdf",
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".wav": "audio/wav", ".mp3": "audio/mpeg",
};

export function runShell(command: string, cwd: string, timeoutMs = 120_000): Promise<{ exit_code: number | null; output: string; timed_out: boolean }> {
  return new Promise((done) => {
    // Clean environment: the Bot never sees API keys or the user's tokens.
    // Windows programs need a few system variables to start at all (SystemRoot, TEMP…), none of them secrets.
    const sys = process.platform === "win32" ? baseEnv() : {};
    const env = { ...sys, PATH: binPath(), HOME: cwd, LANG: "en_US.UTF-8", TERM: "dumb" };
    const sh = shell();
    const child = spawnProgram(sh.bin, sh.args(command), { cwd, env });
    let out = "";
    const add = (b: Buffer) => { if (out.length < OUTPUT_LIMIT * 2) out += b.toString(); };
    child.stdout!.on("data", add);
    child.stderr!.on("data", add);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killTree(child, "SIGKILL"); }, timeoutMs);
    child.on("error", (e) => { clearTimeout(timer); done({ exit_code: null, output: `could not start ${sh.name}: ${e.message}`, timed_out: false }); });
    child.on("close", (code) => {
      clearTimeout(timer);
      const output = out.length > OUTPUT_LIMIT ? out.slice(0, OUTPUT_LIMIT) + `\n…[${out.length - OUTPUT_LIMIT} more characters cut]` : out;
      done({ exit_code: code, output, timed_out: timedOut });
    });
  });
}

/**
 * A command on the user's Mac, through the Bots' own approval: the user's rules (Decidir por mim,
 * Sempre permitir, Pastas liberadas) let it run or refuse it; otherwise a card asks. Every brain
 * runs commands on the Mac this way (Claude Code through its own permission prompt, the same card).
 */
/** A Mac command with the user's keys: {{NAME}} filled in only now, their values taken out of what it printed (keys.ts). */
async function runKeyed(command: string, cwd: string) {
  const keys = savedKeys(), k = withKeys(command, keys);
  if (k.missing.length) return { exit_code: 1, output: `Not saved yet: ${k.missing.join(", ")}. Ask the user with request_key first.`, timed_out: false };
  const r = await runShell(k.command, cwd);
  return { ...r, output: redact(r.output, keys) };
}

export async function runShellApproved(ctx: ToolContext, command: string, reason: string, abortSignal?: AbortSignal) {
  const { store, run, bot, workspace } = ctx;
  const blocked = blockedReason(command);
  if (blocked) return { refused: true, why: blocked };
  // You approved exactly this on a card the Bot had stopped waiting on: the run woken for it does it, once.
  const grant = grantedApproval(store, run, "Bash", command);
  if (grant) {
    store.update("approvals", grant.id, { payload: { ...grant.payload, grant_used: true } });
    return { ran: true, ...(await runKeyed(command, workspace)) };
  }
  await store.refreshSettings?.().catch(() => {});
  // The read-only review reads POSIX shells; PowerShell commands (Windows without Git Bash) always ask.
  const mode = store.settings().local_execution ?? "always_ask";
  const verdict = await reviewFull(shell().name === "powershell" && mode === "auto_review" ? "always_ask" : mode, "Bash", command, store.settings().auto_review_rules ?? {}, reason, claudeJudge({ store, runId: run.id }), bot.id, undefined,
    // The person's own words for this run: "Decidir por mim" approves only what they asked for.
    { request: requestOf(store, run) });
  if (verdict.decision === "refuse") return { refused: true, why: verdict.why };
  if (verdict.decision === "approve") {
    recordAutoApproval(store, run, bot, reason, command, "Bash", true, verdict.why);
    return { ran: true, auto_reviewed: true, ...(await runKeyed(command, workspace)) };
  }
  // A routine you trusted ("Permitir sempre nesta rotina"): what's part of its job goes on.
  const inRoutine = await routineAllows(store, run, command, reason, claudeJudge({ store, runId: run.id })).catch(() => null);
  if (inRoutine?.decision === "approve") {
    recordAutoApproval(store, run, bot, reason, command, "Bash", true, inRoutine.why);
    return { ran: true, auto_reviewed: true, ...(await runKeyed(command, workspace)) };
  }
  const msg = store.insert("messages", {
    conversation_id: cardHome(store, run, bot.id), author_kind: "bot", author_bot_id: bot.id, kind: "approval", body: reason, payload: { command, ...routineCardInfo(store, run) },
    status: "done", client_id: null,
  } as never) as { id: string };
  const approval = store.insert("approvals", {
    message_id: msg.id, bot_id: bot.id, run_id: run.id, kind: "shell", summary: reason,
    payload: { command, tool: "Bash" }, status: "pending", decided_at: null,
  } as never);
  store.update("messages", msg.id, { payload: { command, approval_id: approval.id, ...routineCardInfo(store, run) } } as never);
  store.update("runs", run.id, { status: "waiting_user" });
  const decision = await ctx.waitForApproval(approval.id, abortSignal);
  backToWork(store, run.id);
  if (decision === "expired") return { ran: false, decision: "waiting", note: WAITING_MESSAGE };
  // Recusou, o Bot para: the rest of this request stops too (approval-bridge.ts).
  if (decision !== "approved") { markRefused(ctx.run.id); return { ran: false, decision, note: STOP_AFTER_NO }; }
  return { ran: true, ...(await runKeyed(command, workspace)) };
}

export function makeTools(ctx: ToolContext) {
  const { store, run, bot, workspace } = ctx;
  mkdirSync(workspace, { recursive: true });

  const post = (body: string, kind: "text" | "file" | "question" | "approval" = "text", payload: Record<string, unknown> = {}) =>
    store.insert("messages", {
      conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind, body, payload,
      status: "done", client_id: null,
    } as never);

  return {
    send_update: tool({
      description:
        "Post a short message in the chat right away, before the final answer. Use it once at the start of any task that takes more than a moment " +
        "(e.g. 'On it.'), and for progress the user should see. Keep it to one short sentence.",
      inputSchema: z.object({ text: z.string().min(1).max(500) }),
      // Modo direto: the user asked for the result only; on a call the Bot talks as usual.
      execute: async ({ text }) => {
        if (store.settings().direct_mode && !callOf(store, run)) return "Modo direto is on: nothing was posted. Keep working and write only the result at the end.";
        post(text); return "posted";
      },
    }),

    run_shell: tool({
      description:
        `Run a ${shell().name === "powershell" ? "Windows PowerShell" : shell().name} command on this ${HOST} in your workspace (${workspace}). The user must approve every command, so batch steps into one command when you can, ` +
        "and explain the purpose in 'reason'. Returns exit code and combined output (first 8000 characters).",
      inputSchema: z.object({
        command: z.string().min(1).max(4000),
        reason: z.string().min(1).max(300).describe("One sentence the user reads on the approval card."),
      }),
      execute: async ({ command, reason }, { abortSignal }) => runShellApproved(ctx, command, reason, abortSignal),
    }),

    share_screenshot: tool({
      description: "Take a picture of your computer's screen and show it to the user in the chat (e.g. search results, a chart, a page you found). At most one per answer.",
      inputSchema: z.object({}),
      execute: async (_args, { abortSignal }) => shareScreenshot(store, run, bot, workspace, abortSignal),
    }),

    record_compare: tool({
      description: COMPARE_DESCRIPTION,
      inputSchema: z.object({ today: z.string().min(1).max(2000), adjusted: z.string().min(1).max(2000), width: z.number().optional(), height: z.number().optional(),
        seconds: z.number().optional(), click: z.string().max(200).optional(), title: z.string().max(120).optional() }),
      execute: async (input, { abortSignal }) => recordCompare({ ...ctx, signal: abortSignal }, input),
    }),

    video_check: tool({
      description: VIDEO_CHECK_DESCRIPTION,
      inputSchema: z.object({ file: z.string().max(2000).optional(), frames: z.string().max(2000).optional(), size: z.string().max(20).optional(), loudness: z.number().min(-40).max(-5).optional() }),
      execute: async (input) => videoCheck(input, workspace),
    }),

    computer_shell: tool({
      description:
        `Run a bash command on your own Linux computer, in /workspace (the same folder as your workspace on the ${HOST}). ` +
        "No approval needed. Returns exit code and output (first 8000 characters).",
      inputSchema: z.object({ command: z.string().min(1).max(8000), timeout_seconds: z.number().min(1).max(900).optional() }),
      execute: async ({ command, timeout_seconds }, { abortSignal }) =>
        vmShell(command, { timeoutMs: (timeout_seconds ?? 120) * 1000, signal: abortSignal, screen: screenOf(bot.id) }),
    }),

    x_search: tool({
      description: "Search X (Twitter) for what people are posting about something. Returns a short summary and the posts as links.",
      inputSchema: z.object({
        query: z.string().min(1).max(500), from_date: z.string().optional(), to_date: z.string().optional(),
        handles: z.array(z.string()).max(10).optional(),
      }),
      execute: async ({ query, from_date, to_date, handles }, { abortSignal }) =>
        xSearch(query, { fromDate: from_date, toDate: to_date, handles }, abortSignal).catch((e: Error) => `X search failed: ${e.message}`),
    }),

    propose_draft: tool({
      description:
        "Write an e-mail or message as a card the user can edit, then send (Enviar) or discard: you never send by yourself, the user's tap does. With Gmail connected, Enviar sends e-mail from it; for a connected app pass its send tool and arguments. " +
        "When the user told you, with their own words, to send it to someone they named, botd sends it after 10 s with Desfazer for them (it tells you). " +
        "channel 'email' (with to and subject) or 'message' (WhatsApp, Slack, iMessage…; 'to' says to whom).",
      inputSchema: z.object({
        channel: z.enum(["email", "message"]), to: z.string().max(300).optional(), subject: z.string().max(300).optional(),
        body: z.string().min(1).max(20_000), note: z.string().max(300).optional().describe("One line for the user about the draft."),
        open: z.string().max(500).optional().describe("A link to where it goes (a Discord or Slack channel link, a WhatsApp chat link): the card copies the text and opens that place for the user to paste and send."),
       tool: z.string().max(200).optional(), arguments: z.record(z.string(), z.unknown()).optional(),
       relay_chat: z.string().optional().describe("A WhatsApp chat's id (relay_find_chat): Enviar sends it there."), via: z.enum(["imessage"]).optional().describe("imessage: Enviar sends it from this Mac's Messages."),
       files: z.array(z.string()).max(10).optional().describe("Files to attach (paths in your folder): they go with it through WhatsApp, Gmail or iMessage."),
       account: z.string().max(200).optional().describe("E-mail: which connected Google account it goes from (its address), when there are several."),
      }),
      execute: async (d) => proposeDraftOrSend(store, run, bot, d, workspace),
    }),

    ...(messagingOn() ? {
      relay_send: tool({
        description: "Send what the user ordered with their own words (or their routine's instructions say) straight to a WhatsApp chat they named: a text, photos and files (files: paths in your folder), or both. Goes after 10 s with Desfazer. botd refuses otherwise (then use propose_draft).",
        inputSchema: z.object({ chat: z.string(), body: z.string().max(4000).default(""), files: z.array(z.string()).max(10).optional() }),
        execute: async ({ chat, body, files }) => relaySendNow(store, run, bot, chat, body, {}, draftFiles(files, workspace)),
      }),
      relay_find_chat: tool({
        description: "Find the user's WhatsApp chats by name; with no words, the most recent.",
        inputSchema: z.object({ query: z.string().max(80).optional(), network: z.string().optional() }),
        execute: async ({ query, network }) => relayFindChat(query ?? "", network),
      }),
      relay_read: tool({
        description: "Read a WhatsApp chat's messages (by its id from relay_find_chat), oldest first, with who sent each. With no range, the last ones (limit, default 20); " +
          "with since/until (2026-10-19 or 2026-10-19T14:00, the user's time), every message in that period, up to 500 a call (it says how to go on with before). Attachments show their name, size and id.",
        inputSchema: z.object({ chat: z.string(), limit: z.number().optional(), since: z.string().optional(), until: z.string().optional(), before: z.string().optional() }),
        execute: async ({ chat, ...o }) => relayRead(chat, o),
      }),
      relay_download: tool({
        description: "Save attachments of a WhatsApp chat (the ids relay_read shows) in your folder, WhatsApp/<chat>/ by default. transcribe: true also gives the words of voice notes. Over 50 MB goes on in the background.",
        inputSchema: z.object({ chat: z.string(), ids: z.array(z.string()).min(1).max(30), transcribe: z.boolean().optional(), into: z.string().optional() }),
        execute: async ({ chat, ...input }) => relayDownload(chat, input, { workspace, store, run, bot }),
      }),
    } : {}),

    request_takeover: tool({
      description:
        "Ask the user to take over your computer's screen for something only they should do (a code, CAPTCHA, payment). For a sign-in, a QR code included, use request_login. " +
        "Say exactly what to do. Waits until they hand it back (up to 15 minutes).",
      inputSchema: z.object({ reason: z.string().min(1).max(300) }),
      execute: async ({ reason }, { abortSignal }) => requestTakeover(store, run, bot, reason, abortSignal),
    }),

    request_login: tool({
      description: "A site in your browser wants a sign-in, a verification code (code: true) or a QR code scanned (qr: true, like WhatsApp Web): ask the user with a card; they type it in the app, or scan the QR or link by phone number on the card, and it goes straight into the page (you never see it). Waits until filled or signed in; once you're in, say so in one line.",
      inputSchema: z.object({ site: z.string().min(1).max(60), url: z.string().max(500).optional(), code: z.boolean().optional(),
        qr: z.boolean().optional().describe("true: the page shows a QR code to scan with the phone (WhatsApp Web, Telegram Web, Discord)."),
        account: z.string().max(200).optional().describe("The e-mail, phone or user name, when you know it: the card comes filled with it.") }),
      execute: async ({ site, url, code, qr, account }, { abortSignal }) => requestLogin(store, run, bot, site, url, abortSignal, undefined, undefined, { code, qr, account }),
    }),

    // Meus dados › Contatos: botd checks Quais Bots podem usar; the CPF only when asked by name.
    my_contact: tool({
      description: MY_CONTACT_DESCRIPTION,
      inputSchema: z.object({ fields: z.array(z.enum(CONTACT_FIELDS)).max(5).optional() }),
      execute: async ({ fields }) => myContact(bot.id, { fields }),
    }),

    whatsapp_connect: tool({
      description: WHATSAPP_CONNECT_DESCRIPTION,
      inputSchema: z.object({}),
      execute: async (_i, { abortSignal }) => requestWhatsAppLink(store, run, bot, abortSignal),
    }),

    post_to_group: tool({
      description: "Post a message in one of your groups (by its name), as yourself: a note for the whole team, an update. @Name in it wakes that member; without mentions it wakes nobody.",
      inputSchema: z.object({ group: z.string().min(1).max(80), text: z.string().min(1).max(4000) }),
      execute: async ({ group, text }) => ctx.postToGroup ? ctx.postToGroup(group, text) : "Not available here.",
    }),

    message_bot: tool({
      description:
        "Ask another of your user's Bots for something, by name. The request shows up in that Bot's chat; " +
        "its answer comes back to this conversation and wakes you up to continue. After calling it, end your turn with one short line.",
      inputSchema: z.object({ bot: z.string().min(1).max(60), text: z.string().min(1).max(4000) }),
      execute: async ({ bot: to, text }) => ctx.handOff ? ctx.handOff(to, text) : "Not available here.",
    }),

    share_file: tool({
      description: "Show a file from your workspace to the user as a file card in the chat. It also goes into your Library.",
      inputSchema: z.object({ path: z.string().min(1).describe("Path relative to the workspace.") }),
      execute: async ({ path }) => {
        const full = insideWorkspace(workspace, path);
        if (!full) return { shared: false, why: "file not found inside the workspace" };
        const st = statSync(full);
        if (!st.isFile()) return { shared: false, why: "not a file" };
        const name = basename(full);
        const msg = post(name, "file", {});
        const file = store.insert("files", {
          bot_id: bot.id, conversation_id: run.conversation_id, message_id: msg.id, origin: "bot_output",
          name, mime: MIME[extname(name).toLowerCase()] ?? "application/octet-stream", size_bytes: st.size, local_path: full,
        } as never);
        store.update("messages", msg.id, { payload: { file_id: file.id, name, size_bytes: st.size, mime: file.mime } });
        return { shared: true, name, size_bytes: st.size };
      },
    }),

    ask_briefing: tool({
      description: "Only for a video edit (Premiere, Reels, cuts, colour, sound, music, subtitles): before you start one, ask the 2 to 5 things you need in one card instead of one question at a time. Each question has 2 to 5 short options (the user can also type, or leave it to you), or no options for a free answer (a reference, something that can't be missing). For anything that isn't a video edit, use ask_question. After calling this, end your turn: the answers arrive together as the user's next message.",
      inputSchema: z.object({ title: z.string().max(80).optional(), questions: z.array(z.object({ prompt: z.string().min(1).max(200),
        options: z.array(z.string().max(80)).max(5).optional(), multiple: z.boolean().optional() })).min(2).max(5) }),
      execute: async ({ title, questions }) => askBriefing(store, run, bot, title, questions),
    }),
    show_preview: tool({
      description: PREVIEW_DESCRIPTION,
      inputSchema: z.object({ title: z.string().max(80).optional(), files: z.array(z.string().min(1)).min(1).max(20), caption: z.string().max(4000).optional(),
        prompt: z.string().max(300).optional(), options: z.array(z.string().min(1).max(80)).min(2).max(4).optional() }),
      execute: async (input) => showPreview(store, run, bot, workspace, input),
    }),
    ask_question: tool({
      description:
        "Ask the user a question with 2 to 6 short options (lettered A, B, C…); they can also type their own answer. " +
        "multiple: true when they may pick several (they check them and tap Concluído). " +
        "After calling this, stop and end your turn: the answer arrives as the user's next message.",
      inputSchema: z.object({
        prompt: z.string().min(1).max(300),
        options: z.array(z.string().min(1).max(80)).min(2).max(6),
        multiple: z.boolean().optional(),
      }),
      execute: async ({ prompt, options, multiple }) => askQuestion(store, run, bot, prompt, options, multiple),
    }),

    request_payment: tool({
      description: "Right before the click that pays for something (only when the user asked for it), say how much in reais, what it is and the site. botd checks the user's payment limits and tells you whether to finish the checkout by yourself or let the user approve the click on a card. Never type card numbers or passwords.",
      inputSchema: z.object({ amount: z.number(), what: z.string().max(140), site: z.string().max(80).optional() }),
      execute: async (input) => requestPayment(store, run, bot, input),
    }),
    request_key: tool({
      description: "Ask the user for an API key or token on a safe card (it stays on the Mac, never in the chat). name in capitals like ELEVENLABS_KEY; hint: where they find it. Then use {{NAME}} in run_on_mac or computer_shell.",
      inputSchema: z.object({ name: z.string().max(42), why: z.string().max(300).optional(), hint: z.string().max(300).optional() }),
      execute: async (input) => requestKey(store, run, bot, input),
    }),
    propose_rule: tool({
      description: PROPOSE_RULE_DESCRIPTION,
      inputSchema: z.object({ action: z.enum(["add", "remove"]), kind: z.enum(["allow", "ask", "policy"]), rule: z.string().max(300), replaces: z.string().max(300).optional(), why: z.string().max(300) }),
      execute: async (input) => proposeRule(store, run, bot, input),
    }),
    update_plan: tool({
      description: PLAN_DESCRIPTION,
      inputSchema: z.object({ steps: z.array(z.object({ text: z.string().min(1).max(140), status: z.enum(["pending", "in_progress", "completed"]) })).min(1).max(12) }),
      execute: async (input) => { showPlan(store, run, bot, stepsFromTool(input)); return "ok"; },
    }),
    show_chart: tool({
      description: "Show a native chart in the chat (bar, line or pie) from labels and up to 4 series of numbers.",
      inputSchema: z.object({ title: z.string().max(120), type: z.enum(["bar", "line", "pie"]), labels: z.array(z.string()).max(24),
        series: z.array(z.object({ name: z.string(), values: z.array(z.number()) })).max(4), unit: z.string().max(12).optional() }),
      execute: async (input) => showChart(store, run, bot, input),
    }),
    show_widget: tool({
      description: "Show a small self-contained interactive page (HTML/CSS/JS, no network) in the chat: a calculator, converter, sliders, checklist, an approval box. Pictures from your folder via <img src=\"file:capturas/x.png\"> are embedded; bots.reply(\"…\") on a click sends that text as the user's message.\n\n" + WIDGET_HOW,
      inputSchema: z.object({ title: z.string().max(120), html: z.string().max(60_000) }),
      execute: async (input) => showWidget(store, run, bot, input),
    }),
    propose_replies: tool({
      description: REPLIES_DESCRIPTION,
      inputSchema: z.object({ title: z.string().max(120).optional(), items: z.array(z.object({
        who: z.string().min(1).max(80).describe("Whose post, like @perfil_exemplo1."), site: z.string().max(30).optional().describe("x, instagram, linkedin, threads, reddit…"),
        post_text: z.string().max(2000).optional(), post_url: z.string().max(500).optional(),
        picture: z.string().max(300).optional().describe("The post's screenshot in your folder, like capturas/post-1.png."), draft: z.string().min(1).max(4000),
        media: z.string().max(300).optional().describe("A video your reply or post goes with, in your folder (like posts/clip.mp4): it shows in the chat and plays from the card."),
      })).min(1).max(10) }),
      execute: async (input) => proposeReplies(store, run, bot, input),
    }),

    suggest_connector: tool({
      description: `Show the user a card to connect an app this task needs. Pick the app itself when it's listed (${Object.keys(CARD_APPS).join(", ")}); composio or zapier only for apps not listed.`,
      inputSchema: z.object({ app: z.string(), why: z.string().max(300), reconnect: z.boolean().optional() }),
      execute: async ({ app, why, reconnect }) => suggestConnector(store, run, bot, app, why, reconnect === true),
    }),

    connect_app: tool({
      description: "Show the user a card to connect an app with the link Composio's COMPOSIO_MANAGE_CONNECTIONS gave you. They tap it and authorize; then wait with COMPOSIO_WAIT_FOR_CONNECTIONS.",
      inputSchema: z.object({ app: z.string().max(40), link: z.string().max(2000), why: z.string().max(300).optional() }),
      execute: async ({ app, link, why }) => connectApp(store, run, bot, app, link, why),
    }),

    make_slides: tool({
      description: SLIDES_DESCRIPTION,
      inputSchema: z.object({ title: z.string().max(140), style: z.enum(["claro", "escuro", "cor"]).optional(), accent: z.string().max(7).optional(), preview: z.boolean().optional(), file_name: z.string().max(80).optional(),
        slides: z.array(z.object({ layout: z.enum(["title", "section", "bullets", "two", "quote", "number", "image"]), title: z.string().optional(), subtitle: z.string().optional(),
          bullets: z.array(z.string()).optional(), left_title: z.string().optional(), left: z.array(z.string()).optional(), right_title: z.string().optional(), right: z.array(z.string()).optional(),
          quote: z.string().optional(), by: z.string().optional(), number: z.string().optional(), label: z.string().optional(), text: z.string().optional(),
          image: z.string().optional().describe("A png or jpg in your folder."), caption: z.string().optional() })).min(1).max(40) }),
      execute: async (input) => makeSlides(store, run, bot, workspace, input),
    }),
    make_pdf: tool({
      description: "Deliver a report as a well-designed PDF in the chat: title, optional subtitle, and the body in simple HTML (h2, p, ul, table, blockquote, a; div.card with h3, p.meta and span.tag for items; div.stats with div.stat (b, span) for key numbers; p.lead for the summary). Optional design (editorial, dashboard, memo, timeline, comparison) and theme (light, dark; default: the app's). It prints and sends it.\n\n" + PDF_HOW,
      inputSchema: z.object({ title: z.string().min(1).max(140), subtitle: z.string().max(200).optional(), html: z.string().min(1).max(200_000), file_name: z.string().max(60).optional(),
        design: z.enum(["editorial", "dashboard", "memo", "timeline", "comparison"]).optional(), theme: z.enum(["light", "dark"]).optional() }),
      execute: async (input) => makePdf(store, run, bot, workspace, input),
    }),

    make_image: tool({
      description: "Make a picture with Nano Banana (Google's image model) and send it to the chat: a photo, an illustration, a thumbnail, a poster, a mockup. prompt: the picture in detail (subject, style, light, framing, any text written exactly). quality: fast (default) or pro (legible text, logos, complex briefs). aspect_ratio like 16:9 or 9:16; size 1K, 2K or 4K. references: up to 6 image paths (attachments or files in your workspace) to edit a photo or keep a person, product or character the same. Uses the user's GEMINI_API_KEY (botd asks for it on a card if missing).",
      inputSchema: z.object({ prompt: z.string().min(1).max(4000), quality: z.enum(["fast", "pro"]).optional(), aspect_ratio: z.enum(ASPECTS).optional(),
        size: z.enum(SIZES).optional(), references: z.array(z.string().max(500)).max(6).optional(), file_name: z.string().max(60).optional() }),
      execute: async (input) => makeImage(store, run, bot, workspace, input),
    }),

    create_page: tool({
      description: PAGE_DESCRIPTIONS.create_page,
      inputSchema: z.object({ title: z.string().min(1).max(140), html: z.string().min(1).max(PAGE_MAX) }),
      execute: async (input) => createPage(store, run, bot, input),
    }),
    update_page: tool({
      description: PAGE_DESCRIPTIONS.update_page,
      inputSchema: z.object({ page_id: z.string().max(60), version: z.number().int(), html: z.string().max(PAGE_MAX).optional(), title: z.string().max(140).optional(), note: z.string().max(300).optional() }),
      execute: async (input) => updatePage(store, run, bot, input),
    }),
    read_page: tool({
      description: PAGE_DESCRIPTIONS.read_page,
      inputSchema: z.object({ page_id: z.string().max(60).optional() }),
      execute: async (input) => readPage(store, run, bot, input),
    }),
    team_activity: tool({
      description: TEAM_ACTIVITY_DESCRIPTION,
      inputSchema: z.object({ days: z.number().int().min(1).max(30).optional() }),
      execute: async (input) => teamActivity(store, bot, input),
    }),

    send_voice_memo: tool({
      description: "Send the user a voice message (audio) with what you'd say out loud. Short and natural, no lists or links.",
      inputSchema: z.object({ text: z.string().min(1).max(1500) }),
      execute: async ({ text }) => sendVoiceMemo(store, run, bot, workspace, text),
    }),

    ...(canCreateBots(store, bot) ? {
      create_bot: tool({
        description: "Create a new Bot for the user (their main Bot, or a team's leader for its own team, can). Only when they asked or agreed. It gets its own chat and introduces itself.",
        inputSchema: z.object({ name: z.string().min(1).max(60), role: z.string().max(40).optional(), job: z.string().min(1).max(20_000) }),
        execute: async (input) => createBot(store, bot, input, run),
      }),
    } : {}),

    ...(isMain(store, bot) ? {
      propose_team: tool({
        description: "Show the user a whole team made for what they need, on one card (only you, the main Bot): each Bot with a short role, its job in the second person, up to 3 routines and a first task, and optionally the team's channels (one per stage of the work) and the server (project) they live in. Nothing is created until they tap Criar o time. Use it after learning what they need (at most three questions).",
        inputSchema: z.object({ name: z.string().min(1).max(80), about: z.string().max(600).optional(), leader: z.string().max(60).optional(), asks_first: z.string().max(300).optional(),
          bots: z.array(z.object({ name: z.string().min(1).max(60), role: z.string().max(40).optional(), job: z.string().min(1).max(4000), first_task: z.string().max(300).optional(),
            routines: z.array(z.object({ name: z.string().min(1).max(60), cron: z.string().min(1).max(60), instructions: z.string().min(1).max(2000) })).max(3).optional() })).min(1).max(6),
          channels: z.array(z.object({ name: z.string().min(1).max(30).describe("Short, lowercase, no '#' (pauta, roteiro)."), about: z.string().max(200).optional().describe("The channel's topic in one line."),
            bots: z.array(z.string().min(1).max(60)).min(1).max(6).describe("Names of the team's Bots in this channel.") })).max(6).optional().describe("One channel per stage of the work. Without channels the team shares one group."),
          server: z.object({ name: z.string().min(1).max(40), icon: z.string().max(16).optional().describe("One letter or one emoji."), about: z.string().max(600).optional().describe("One or two sentences: who it's for, the tone, what it is.") })
            .optional().describe("The project as a server of its own, holding the team's Bots and channels; each Bot in it reads the about.") }),
        execute: async (input) => proposeTeam(store, run, bot, input),
      }),
      create_team: tool({
        description: "Put a team together for a project (only you, the main Bot): a leader and members in roles, from Bots that exist. Only when the user asked or agreed.",
        inputSchema: z.object({ name: z.string().min(1).max(80), about: z.string().max(1000).optional(), leader: z.string().min(1).max(60), leader_role: z.string().max(40).optional(),
          members: z.array(z.object({ name: z.string().min(1).max(60), role: z.string().max(40).optional() })).max(49) }),
        execute: async (input) => ctx.createTeam ? ctx.createTeam(input) : "Not available here.",
      }),
      delete_bot: tool({
        description: "Delete Bots for good (only you, the main Bot), when the user says delete. A card asks the user to confirm first.",
        inputSchema: z.object({ names: z.array(z.string().min(1).max(60)).min(1).max(24) }),
        execute: async (input, { abortSignal }) => deleteBots(store, bot, run, input, ctx.waitForApproval, abortSignal),
      }),
      edit_bots: tool({
        description: "Rename the user's Bots or change their label (role tag), job, brain or skills, many at once (only you, the main Bot). One card lists every change for the user to approve.",
        inputSchema: z.object({ changes: z.array(z.object({ name: z.string().min(1).max(60), new_name: z.string().max(60).optional(), label: z.string().max(40).optional(), job: z.string().max(20_000).optional(), brain: z.string().max(80).optional(),
          skills: z.array(z.object({ name: z.string().min(1).max(60), when_to_use: z.string().max(300).optional(), instructions: z.string().min(1).max(30_000) })).max(20).optional().describe("Skills to add, or rewrite whole (same name), for this Bot."),
          remove_skills: z.array(z.string().max(60)).max(20).optional().describe("Names (/slug) of this Bot's skills to remove.") })).min(1).max(60) }),
        execute: async (input, { abortSignal }) => editBots(store, bot, run, input, ctx.waitForApproval, abortSignal),
      }),
      delete_team: tool({
        description: "Delete a team or group for good (only you, the main Bot), when the user says delete; with_bots also deletes its Bots. A card asks the user to confirm first.",
        inputSchema: z.object({ name: z.string().min(1).max(80), with_bots: z.boolean().optional() }),
        execute: async (input, { abortSignal }) => deleteTeam(store, bot, run, input, ctx.waitForApproval, abortSignal),
      }),
      retire_bot: tool({
        description: "Fire/retire one of the user's Bots (only you, the main Bot): it leaves their list, hidden, nothing deleted; it can come back from the app. Only when the user asks.",
        inputSchema: z.object({ name: z.string().min(1).max(60) }),
        execute: async (input) => retireBot(store, bot, input),
      }),
    } : {}),

    ...(teamsOf(store, bot.id).length || isMain(store, bot) ? {
      update_team: tool({
        description: "Change a team (you're the main Bot or its leader), when the user asks: leader (a name), roles ({name: role}), add / remove (names), about.",
        inputSchema: z.object({ name: z.string().min(1).max(80), leader: z.string().max(60).optional(), about: z.string().max(1000).optional(),
          roles: z.record(z.string(), z.string().max(40)).optional(), add: z.array(z.string().max(60)).max(49).optional(), remove: z.array(z.string().max(60)).max(49).optional() }),
        execute: async (input) => updateTeam(store, bot, input),
      }),
      team_remove: tool({
        description: "Take a Bot out of a team you lead (by name; team when you lead more than one). Only when the user asks.",
        inputSchema: z.object({ name: z.string().min(1).max(60), team: z.string().max(80).optional() }),
        execute: async (input) => teamRemove(store, bot, run, input),
      }),
    } : {}),

    ...(teamsOf(store, bot.id).length ? {
      team_task: tool({
        description: "Your team's task board: add a task (title, detail, assignee by name) or change one by its id (status todo/doing/done, assignee, title); only the id reads the task in full. team: the team's name when you're in more than one.",
        inputSchema: z.object({ team: z.string().max(80).optional(), id: z.string().max(40).optional(), title: z.string().max(400).optional(), detail: z.string().max(4000).optional(),
          status: z.enum(["todo", "doing", "done"]).optional(), assignee: z.string().max(60).optional() }),
        execute: async (input) => teamTask(store, bot, run, input),
      }),
      team_note: tool({
        description: "Save to your team's knowledge base what it should remember (a decision, a link, how something is done), or rewrite a note by its id. Same title updates that note. lesson: one line about a mistake (what went wrong, what to do instead) added to the team's Lições, which everyone reads before working.",
        inputSchema: z.object({ team: z.string().max(80).optional(), id: z.string().max(40).optional(), title: z.string().max(400).optional(), body: z.string().max(40000).optional(), lesson: z.string().max(400).optional() }),
        execute: async (input) => teamNote(store, bot, run, input),
      }),
    } : {}),

    ...(frameioConnection(store, undefined, bot.id) ? Object.fromEntries(FRAMEIO_TOOLS.map((t) => [t.name, tool({
      description: t.description,
      inputSchema: t.name === "frameio_browse" ? z.object({ id: z.string().optional(), account_id: z.string().optional() })
        : t.name === "frameio_search" ? z.object({ query: z.string().min(1) })
        : z.object({ target: z.string().min(1), all_versions: z.boolean().optional(), into: z.string().optional() }),
      execute: async (input: Record<string, unknown>) => frameioTool(store, run, bot, workspace, t.name, input),
    })])) : {}),

    // Google (Gmail, Agenda, Drive) when connected for this Bot; creating an event asks on a card first.
    ...(() => {
      const services = googleServices(store, bot.id);
      if (!services.length) return {};
      return Object.fromEntries(services.flatMap((sv) => GOOGLE_TOOLS[sv]).map((t) => [t.name, tool({
        description: t.description,
        inputSchema: jsonSchema<Record<string, any>>(t.inputSchema as Parameters<typeof jsonSchema>[0]),
        execute: async (input: Record<string, unknown>, { abortSignal }) => {
          if (GOOGLE_ASK.has(t.name)) {
            const decision = await confirm(store, run, bot, `Criar na Agenda: “${String(input.summary ?? "evento")}”?`,
              [input.start && `Quando: ${String(input.start)}${input.end ? ` até ${String(input.end)}` : ""}`, input.location && `Onde: ${String(input.location)}`].filter(Boolean).join("\n"),
              t.name, ctx.waitForApproval, abortSignal);
            if (decision !== "approved") return decision === "expired" ? WAITING_MESSAGE : "The user said no; nothing was created.";
          }
          const g = googleConnection(store, undefined, bot.id, input.account);
          if (!g) return "Google isn't connected anymore for this Bot.";
          if (t.name === "gmail_organize") return proposeOrganize(store, run, bot, input, g.creds, g.creds.email ?? null);
          return googleTool(t.name, input, g.creds);
        },
      })]));
    })(),

    // Routines: once (in_minutes / at) or on a schedule.
    ...Object.fromEntries(ROUTINE_TOOLS.map((t) => [t.name, tool({
      description: t.description,
      inputSchema: jsonSchema<Record<string, any>>(t.inputSchema as Parameters<typeof jsonSchema>[0]),
      execute: async (input: Record<string, any>) =>
        t.name === "create_routine" ? createRoutineInChat(store, bot, run.conversation_id, input)
        : t.name === "list_routines" ? listRoutines(store, bot)
        : t.name === "update_routine" ? updateRoutine(store, bot, input)
        : deleteRoutine(store, bot, input.id),
    })])),

    import_skills: tool({
      description: "Turn skill files into your skills: every SKILL.md under a folder of your workspace (e.g. \"habilidades\") becomes a /name the user can call. Use this instead of just copying skill folders.",
      inputSchema: z.object({ path: z.string().min(1).max(300) }),
      execute: async (input) => importSkills(store, bot, workspace, input),
    }),

    read_skill: tool({
      description: "One of your saved skills whole, by its /name. Your skills list shows only the start of each; read it before following one that goes on.",
      inputSchema: z.object({ name: z.string().min(1).max(60) }),
      execute: async (input) => readSkill(store, bot, input.name),
    }),

    delete_skill: tool({
      description: "Remove one of your saved skills by its /name (when it's wrong, outdated or the user asks). Skills that came with an app can't be removed here.",
      inputSchema: z.object({ name: z.string().min(1).max(60) }),
      execute: async (input) => deleteSkill(store, bot, input),
    }),

    save_skill: tool({
      description: "Save what you just did as a skill the user can run again by typing /<name>. Only after they said yes.",
      inputSchema: z.object({ name: z.string().min(1).max(60), when_to_use: z.string().max(300).optional(), instructions: z.string().min(1).max(30_000) }),
      execute: async (input) => saveSkill(store, bot, input),
    }),

    remember: tool({
      description: "Save one short, lasting line to your memory: a user preference, an important fact, a lesson from the user's correction, or a one-line summary of finished work. Never secrets.",
      inputSchema: z.object({ kind: z.enum(REMEMBER_KINDS), text: z.string().min(1).max(500) }),
      execute: async ({ kind, text }) => `Remembered [${remember(store, bot, run, kind, text).id.slice(0, 8)}].`,
    }),

    review_day: tool({
      description: REVIEW_DAY_DESCRIPTION,
      inputSchema: z.object({ hours: z.number().min(1).max(72).optional() }),
      execute: async ({ hours }) => dayDigest(store, bot, Date.now(), hours ?? 24),
    }),

    forget: tool({
      description: "Remove a memory line that is wrong or outdated, by the id shown in brackets.",
      inputSchema: z.object({ id: z.string().min(4) }),
      execute: async ({ id }) => (forget(store, bot.id, id) ? "Forgotten." : "No memory with that id."),
    }),

    set_my_name: tool({
      description: "Change your own display name, when the user picks or asks for a new one.",
      inputSchema: z.object({ name: z.string().min(1).max(60) }),
      execute: async ({ name }) => { store.update("bots", bot.id, { name }); bot.name = name; return `Your name is now ${name}.`; },
    }),
  };
}

/** A question with options in the chat (the API engines' tool, and botd's MCP tool for the CLIs). */
/** A video edit's briefing (Alex, 30/10, from InVideo's agent): 2 to 5 questions in one card, answered together. The app
 *  joins the answers ("1. … → …") and sends them as one answer; an older app shows the questions as text, typed back. */
export function askBriefing(store: DataLayer, run: Run, bot: Bot, title: unknown, questions: unknown): string {
  const qs = (Array.isArray(questions) ? questions : []).slice(0, 5).map((q: any) => ({
    prompt: String(q?.prompt ?? "").trim().slice(0, 200),
    options: (Array.isArray(q?.options) ? q.options : []).map((o: unknown) => String(o).trim().slice(0, 80)).filter(Boolean).slice(0, 5),
    ...(q?.multiple === true ? { multiple: true } : {}),
  })).filter((q) => q.prompt);
  if (qs.length < 2) return "A briefing has 2 to 5 questions; for one, use ask_question.";
  const head = String(title ?? "").trim().slice(0, 80) || "Antes de editar";
  if (store.all("questions").some((q) => q.bot_id === bot.id && q.status === "open" && q.prompt === head)) return "This briefing is still open. End your turn now and wait for the answers.";
  const text = [head, ...qs.map((q, i) => `${i + 1}. ${q.prompt}${q.options.length ? ` (${q.options.join(" / ")})` : ""}`)].join("\n");
  const msg = store.insert("messages", {
    conversation_id: cardHome(store, run, bot.id), author_kind: "bot", author_bot_id: bot.id, kind: "question", body: text,
    payload: { options: ["Você decide em tudo"], briefing: qs }, status: "done", client_id: null,
  } as never);
  const q = store.insert("questions", {
    message_id: msg.id, bot_id: bot.id, prompt: head, options: ["Você decide em tudo"], allow_custom: true, answer: null, status: "open", answered_at: null,
  } as never);
  store.update("messages", msg.id, { payload: { options: ["Você decide em tudo"], briefing: qs, question_id: q.id } });
  return "Briefing shown. End your turn now and wait for the answers.";
}

/** A preview to approve, like Grok Bot's carousel (Alex 01/11): the pieces numbered in a grid, the caption, then the
 *  question's buttons. It's a question with the pictures in it, so the answer goes the way every answer goes. */
export function showPreview(store: DataLayer, run: Run, bot: Bot, workspace: string, input: { title?: unknown; files?: unknown; caption?: unknown; prompt?: unknown; options?: unknown }): string {
  const paths = (Array.isArray(input.files) ? input.files : []).map(String).slice(0, 20);
  const found = paths.map((p) => ({ p, full: insideWorkspace(workspace, p) })).filter((x): x is { p: string; full: string } => !!x.full && statSync(x.full).isFile());
  if (!found.length) return "None of those files is in your workspace (give paths relative to it).";
  const kind = found.every((x) => /\.(mp4|mov|m4v|webm)$/i.test(x.full)) ? "vídeos" : found.length > 1 ? "peças" : "peça";
  const title = String(input.title ?? "").trim().slice(0, 80) || (found.length > 1 ? `Prévia das ${found.length} ${kind === "vídeos" ? "partes" : "peças"}` : "Prévia");
  const prompt = String(input.prompt ?? "").trim().slice(0, 300) || "Posso publicar assim?";
  const given = (Array.isArray(input.options) ? input.options : []).map((o) => String(o).trim().slice(0, 80)).filter(Boolean).slice(0, 4);
  const options = given.length >= 2 ? given : ["Pode publicar", "Quero ajustar"];
  const caption = String(input.caption ?? "").trim().slice(0, 4000);
  const said = askQuestion(store, run, bot, prompt, options);
  if (!said.startsWith("Question shown")) return said;
  const msg = store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.kind === "question" && m.author_bot_id === bot.id).at(-1)!;
  const ids = found.map(({ full }) => {
    const st = statSync(full), name = basename(full);
    return (store.insert("files", { bot_id: bot.id, conversation_id: run.conversation_id, message_id: msg.id, origin: "bot_output",
      name, mime: MIME[extname(name).toLowerCase()] ?? (/\.webp$/i.test(name) ? "image/webp" : "application/octet-stream"), size_bytes: st.size, local_path: full } as never) as { id: string }).id;
  });
  store.update("messages", msg.id, { payload: { ...msg.payload, preview: { title, file_ids: ids, ...(caption ? { caption } : {}) } } } as never);
  return `Preview shown (${ids.length} file${ids.length > 1 ? "s" : ""}). End your turn now and wait for the answer.`;
}

export function askQuestion(store: DataLayer, run: Run, bot: Bot, prompt: string, options: string[], multiple = false): string {
  const text = String(prompt ?? "").trim().slice(0, 300);
  const opts = (Array.isArray(options) ? options : []).map((o) => String(o).trim().slice(0, 80)).filter(Boolean).slice(0, 6);
  if (!text || opts.length < 2) return "Give a question and 2 to 6 short options.";
  // Several can be picked (Grok's new cards): the app shows checkboxes and Concluído; the answer is the picks, joined.
  const many = multiple === true ? { multiple: true } : {};
  // A sign-in isn't a question: the safe sign-in card (request_login) or the screen (request_takeover).
  if (/\b(saiu da conta|entr(e|ar) (de novo|na (sua )?conta|no)|fa(ç|c)a login|logue|logar|qr ?code|senha)\b/i.test(text)) {
    return "Don't ask for a sign-in as a question. Open the site's sign-in page and call request_login (the user types it safely in the app); " +
      "for a QR code (WhatsApp Web…) call request_login with qr: true (the card shows the QR, or links by phone number); for a CAPTCHA, call request_takeover saying exactly what to do.";
  }
  // The same question still open (asked again by a later turn): don't show it twice.
  const open = store.all("questions").find((q) => q.bot_id === bot.id && q.status === "open" && q.prompt === text);
  if (open) return "You already asked this and it's still open. End your turn now and wait for the answer.";
  const msg = store.insert("messages", {
    conversation_id: cardHome(store, run, bot.id), author_kind: "bot", author_bot_id: bot.id, kind: "question", body: text,
    payload: { options: opts, ...many }, status: "done", client_id: null,
  } as never);
  const q = store.insert("questions", {
    message_id: msg.id, bot_id: bot.id, prompt: text, options: opts, allow_custom: true, answer: null,
    status: "open", answered_at: null,
  } as never);
  store.update("messages", msg.id, { payload: { options: opts, question_id: q.id, ...many } });
  return "Question shown. End your turn now and wait for the answer.";
}
