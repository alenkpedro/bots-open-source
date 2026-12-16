// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Runs one Bot turn through an agent CLI (Claude Code, Codex, OpenCode, Antigravity or Grok) in
// the Bot's workspace.
// The CLI does the work with its own tools; we stream its text into the chat, keep its
// session id so the next message continues the same conversation, turn files it created
// into file cards, and (Claude Code) route its permission requests to approval cards.

import { noteCall } from "./turn-trail.ts";
import { paymentsRule } from "./payments.ts";
import { keysRule } from "./keys.ts";
import { groupAllows } from "./shared-groups.ts";
import { addUsage, estimateCostUsd } from "./usage.ts";
import { addSpan, toolStarted, toolEnded } from "./timings.ts";
import { FolderWatch } from "./folder-access.ts";
import { TEXT_COMMANDS_RULE } from "./agent.ts";
import { accountEnv } from "./accounts.ts";
import { noteClaudeLimit, noteCodexLimits, readCodexLimits } from "./limits.ts";
import { teamsOf, TEAM_RULE, correctionCue } from "./teams.ts";
import { frameioConnection, FRAMEIO_TOOLS, FRAMEIO_RULE } from "./frameio.ts";
import { messagingOn, RELAY_RULE } from "./relay.ts";
import { showPlan, stepsFromTodoWrite, stepsFromCodex, ClaudeTasks, type PlanStep } from "./plan.ts";
import { waitForScreen, holdScreen, releaseScreen, dropScreen, cdpPort, screenHolders, computerUsers, heldScreen, takeoverFile } from "./screens.ts";
import { startWork, noteWork, endWork } from "./work-screen.ts";
import { lastPage } from "./screenshot.ts";
import { isMain, canCreateBots, createRule, CREATE_BOT_RULE } from "./bot-factory.ts";
import { TEAM_SETUP_RULE } from "./team-setup.ts";
import { GENUI_RULE, directRule, toolMentionNote } from "./genui.ts";
import { CONNECTOR_RULE, isTemplateIntro, TEMPLATE_INTRO } from "./onboarding.ts";
import { VOICE_MEMO_RULE } from "./voice-memo.ts";
import { PDF_RULE } from "./pdf.ts";
import { VIDEO_RULE } from "./video-check-text.ts";
import { SLIDES_RULE } from "./slides-text.ts";
import { selfContainedHtml } from "./html-bundle.ts";
import { topicOfRun } from "./topics.ts";
import { PAGES_RULE } from "./pages.ts";
import { IS_WINDOWS, killTree, spawnProgram, HOST, isInside, ownProgram } from "./platform.ts";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join, relative, extname, basename, dirname, resolve, sep, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { CLI, cliPath, cleanEnv, codexHome, type CliName } from "./engines.ts";
import type { ApprovalBridge } from "./approval-bridge.ts";
import type { Judge } from "./reviewer.ts";
import { spreadsheetNote } from "./sheets.ts";
import { noteMacResult, cursorBuddyHere } from "./cursor-buddy.ts";
import { memoryPrompt, elsewhereNote, MEMORY_RULES } from "./memory.ts";
import { ensureBrowser, vmState, VM_CDP_URL, computerRules, VM_OPENCODE_MODEL, VM_HOST_ADDRESS, vmCommand, ensureVmOpencode, touch, startsByItself } from "./vm.ts";
import { startCdpRelay, relayScreen, type RelayHooks } from "./takeover.ts";
import { BROWSER_FLAGS, BROWSER_FREE } from "./browser-hold.ts";
export { BROWSER_FREE };
import { dropSilent, maybeSilent, SILENT } from "./team.ts";
import { isOfferRun } from "./proactive.ts";
import { SOURCES_RULE } from "./xsearch.ts";
import { UNTRUSTED_RULE } from "./untrusted.ts";
import { isLesson, lessonNote, SKILLS_RULE, SAVED_SKILLS_RULE, skillsPrompt } from "./skills.ts";
import { ROUTINES_RULE, routinePrompt } from "./routines.ts";
import { COMPACT_COMMAND, lastCompact } from "./compact.ts";
import { connectorSetup } from "./connectors.ts";
import { googleConnection, GOOGLE_TOOLS, GOOGLE_ASK, googleServices, googleConnections, googleAccountName, googleAccountsNote } from "./google.ts";
import { callOf, splitTone, CALL_RULE, callPrefix, callEndPrompt } from "./voice.ts";

const STREAM_FLUSH_MS = 80;
const MAX_FILE_CARDS = 10;
const MCP_SERVER = ownProgram("approval-mcp");
const APPS_SERVER = ownProgram("apps-mcp");
const BROWSER_MCP = fileURLToPath(new URL("../node_modules/@playwright/mcp/cli.js", import.meta.url));
const LANGUAGES: Record<string, string> = {
  "pt-BR": "Brazilian Portuguese", pt: "Portuguese", "pt-PT": "European Portuguese", en: "English", es: "Spanish", fr: "French",
  de: "German", it: "Italian", nl: "Dutch", ja: "Japanese", ko: "Korean", zh: "Chinese", ru: "Russian",
};
/** "pt-BR" as the model reads it best: by name. "system" (the settings' default) is this computer's own language:
 *  the Bots were told to write "in system" (Alex, 26/10). */
export function languageName(code?: string | null): string {
  const c = !code || code === "system" ? systemLanguage() : code;
  return LANGUAGES[c] ?? LANGUAGES[c.split("-")[0]] ?? (/^[a-z]{2}(-[A-Z]{2})?$/.test(c) ? c : "Brazilian Portuguese");
}
/** This computer's language, as "pt-BR". Under launchd there's no LANG and Node falls back to English, so on a Mac
 *  it's the system's own (AppleLanguages), read once. */
let macLanguage: string | null | undefined;
export function systemLanguage(): string {
  if (macLanguage === undefined) {
    macLanguage = null;
    if (process.platform === "darwin" && !process.env.BOTD_LANGUAGE) {
      try { macLanguage = /"?([a-z]{2}(?:-[A-Za-z]{2,4})?)/.exec(execFileSync("defaults", ["read", "-g", "AppleLanguages"], { encoding: "utf8", timeout: 2000 }))?.[1] ?? null; } catch { /* no preferences: the rest */ }
    }
  }
  const raw = process.env.BOTD_LANGUAGE || macLanguage || process.env.LC_ALL || process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale || "pt-BR";
  const m = /^([a-z]{2})(?:[_-]([A-Za-z]{2}))?/.exec(raw);
  if (!m || m[1] === "c") return "pt-BR";
  return m[2] ? `${m[1]}-${m[2].toUpperCase()}` : m[1];
}
/** The person's own language: whoever writes in English gets English back, not the app's Portuguese
 *  (Alex's friend, 26/10). The setting only decides when there's nothing to go by. */
export const replyLanguage = (code?: string | null) =>
  `the language the user wrote their last message in (${languageName(code)} when that isn't clear, as in a routine or a one-word reply)`;
/** A command's description is the title of its approval card: Claude Code wrote it in English ("Check Bots code
 *  for comparison cards…", Vera for Alex, 28/10). */
export const cardLanguageRule = (code?: string | null) =>
  `- Write the description of every command you run (Bash's description) in ${languageName(code)}, short and plain: the user reads it as the title of the approval card.`;
const BROWSER_HOLD = ownProgram("browser-hold");
const AGY_BROWSER = ownProgram("agy-browser");
const MIME: Record<string, string> = {
  ".txt": "text/plain", ".md": "text/markdown", ".json": "application/json", ".csv": "text/csv", ".html": "text/html",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".pdf": "application/pdf", ".mp4": "video/mp4", ".mov": "video/quicktime",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation", ".zip": "application/zip",
  // Pictures and sound the Biblioteca shows as such (an unknown type landed as a plain document).
  ".gif": "image/gif", ".webp": "image/webp", ".heic": "image/heic", ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".webm": "video/webm",
};

export type CliTurn = {
  store: DataLayer; run: Run; bot: Bot; workspace: string; cli: CliName | "opencode-vm";
  /** The model picked for this Bot ("opus", "gemini-3.8-flash-low"…); none: the engine's default. */
  model?: string;
  /** One of your other accounts for this engine (accounts.ts); none: the engine's own sign-in. */
  account?: string;
  /** Reasoning effort for this turn (brain rotation, rotation.ts): Codex and Grok; none: the engine's default. */
  effort?: "low" | "high";
  bridge: ApprovalBridge;
  waitForApproval: (id: string, signal?: AbortSignal) => Promise<"approved" | "rejected" | "expired">;
  signal: AbortSignal;
  persona: string;
  /** What to read this turn (group chatter, a handoff) and how to work with other Bots. */
  context: { text: string; rules: string };
  handOff: (to: string, text: string) => string;
  postToGroup?: (group: string, text: string) => string;
  wake?: (botId: string, conversationId: string, trigger: Message) => void;
  createTeam?: (input: Record<string, unknown>) => string;
  /** A turn started ahead for a call (prepareCallTurn): its run has no message yet to say so. */
  call?: boolean;
  /** Writes the live line under the working Bot (narrate); none: the step itself shows. */
  narrate?: Judge | null;
};

/** Events every adapter turns its CLI's output into. */
type Ev =
  | { t: "text"; text: string }          // a chunk of the answer
  | { t: "break"; tool?: string; input?: Record<string, unknown> }        // a tool call happened: next text starts a new bubble
  | { t: "session"; id: string }
  | { t: "blocked"; what: string }       // the CLI wanted to do something it isn't allowed to
  | { t: "error"; message: string }
  | { t: "usage"; input: number; output: number; cached?: number; costUsd?: number }   // what the turn spent
  | { t: "context"; tokens: number }   // how much the last call carried (the session's size)
  | { t: "tool_start"; id: string; tool: string } | { t: "tool_end"; id: string }        // timings.ts
  | { t: "plan"; steps: PlanStep[] };    // the engine's own list of steps (plan.ts)

/** "Todas as telas ligadas…": the Bots working on them, and where to see them. Its own screen waits
 *  for a place: as many are on at once as the size chosen, and one with a Bot working never switches off. */
export function screensBusyNote(store: CliTurn["store"]) {
  const names = [...new Set(screenHolders().map((id) => store.get("bots", id)?.name).filter(Boolean))] as string[];
  const who = names.length ? ` (${names.length > 1 ? `${names.slice(0, -1).join(", ")} e ${names.at(-1)}` : names[0]})` : "";
  return `Todas as telas ligadas do computador estão com Bots trabalhando${who}. A minha liga assim que um deles terminar. Veja as telas em Ajustes › Computador dos Bots.`;
}

export async function runCliTurn(turn: CliTurn) {
  const { store, run, bot, workspace, cli } = turn;
  mkdirSync(workspace, { recursive: true });
  const inVm = cli === "opencode-vm";
  // In the computer, the "program" is the tool that runs commands there (limactl or wsl.exe).
  const bin = inVm ? vmCommand([])?.bin ?? null : cliPath(cli);
  if (!bin) throw new Error(`${cli} is no longer installed`);
  if (inVm) {
    let note: Message | null = null;
    const problem = await ensureVmOpencode(() => {
      note = store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status",
        body: "Instalando o OpenCode no computador dos Bots (só desta vez, leva alguns minutos)…", payload: {}, status: "done", client_id: null } as never);
    });
    if (note) store.remove("messages", (note as Message).id);
    if (problem) throw new Error(problem);
  }

  const trigger = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  const attachments = (trigger?.payload?.attachments as Array<{ name: string; path: string; teach?: string; file_id?: string }> | undefined) ?? [];
  // Audio you sent, already written down (audio-text.ts): its words go with it.
  const heard = (trigger?.payload?.transcripts as Record<string, string> | undefined) ?? {};
  // A voice note recorded in the app: its words are already the message text; say what it was, not the words twice.
  const voice = trigger?.payload?.voice != null;
  const attachedNote = attachments.length
    ? `\n\nAnexos (caminhos relativos ficam na sua pasta de trabalho; os que começam com / são do ${HOST}, como um HD externo, e ficam onde estão):\n${attachments.map((a) => `- ${a.path}${a.file_id && heard[a.file_id] ? (voice ? "\n  Mensagem de voz: a transcrição é o texto da mensagem." : `\n  O áudio diz: "${heard[a.file_id]}"`) : ""}${spreadsheetNote(isAbsolute(a.path) ? a.path : join(turn.workspace, a.path))}`).join("\n")}`
    : "";
  // Another account: its sign-in folder, and sessions marked "id~session" (one account can't resume another's).
  const account = turn.account && !inVm ? accountEnv(turn.account, cli) : null;
  if (account && "error" in account) throw new Error(account.error);
  const tag = turn.account && !inVm ? `${turn.account}~` : "";
  const resumable = previousSession(store, run, cli, tag);
  const wornOut = !!resumable && sessionWornOut(store, run, resumable);
  const previous = wornOut ? null : resumable;
  // On a call, the Bot's next turn may already be running and waiting for these words (prepareCallTurn).
  const spare = takeSpare(turn, previous);
  if (spare) addSpan(run.id, "call.ready", Date.now() - spare.startedAt);

  // The Bot's Linux computer wakes as the turn starts (if it exists), so the screen is ready.
  // Claude Code, Codex and OpenCode get it (terminal, browser on the Bot's own screen); see agyArgs for Antigravity.
  const engineHasComputer = cli === "claude" || cli === "codex" || cli === "opencode" || (cli === "antigravity" && agyToolsAllowed()) || cli === "grok" || cli === "cursor";
  const freed = groupAllows(store, run.conversation_id, "computer");   // a group with colleagues: only if freed there
  const vm = engineHasComputer && freed && !spare ? await vmState() : null;
  const installed = vm !== "missing";
  // Off, with "Ligar sozinho quando um Bot precisar" off in Ajustes: only the user turns it on (vm.ts startsByItself).
  const keptOff = vm === "stopped" && !startsByItself();
  const hasComputer = spare ? spare.computer : engineHasComputer && freed && installed && !keptOff;
  // Without the computer the Bot has no browser, and its own terminal has no internet: asked to open a site it
  // blamed "uma configuração salva do navegador" instead of saying what was missing (Pessoa4, 27/10).
  const noComputer = spare || hasComputer || !engineHasComputer ? "" : noComputerNote(!freed ? "group" : keptOff ? "off" : "missing");
  // Each Bot works on its own screen of the computer (screens.ts); 1 when there's only one.
  const screenAsked = Date.now();
  const screen = spare ? spare.screen : hasComputer ? await waitForScreen(bot.id, turn.signal, () => store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status", status: "done", client_id: null,
    body: screensBusyNote(store), payload: {},
  } as never)) : 1;
  if (screen === null) throw new Error("cancelled");
  if (hasComputer && !spare) addSpan(run.id, "screen.wait", Date.now() - screenAsked);
  const holding = hasComputer ? setInterval(() => holdScreen(bot.id), 60_000) : null;
  // Browser commands go through the relay, which holds them while the user is in control of that screen,
  // and wakes the computer on the first one (a turn that only writes leaves it asleep).
  const cdp = spare ? spare.cdp : hasComputer ? `http://127.0.0.1:${await startCdpRelay({ host: "127.0.0.1", port: cdpPort(screen) }, 0, screen, onUse(screen, bot, (what, ms) => addSpan(run.id, what, ms)))}` : VM_CDP_URL;
  if (spare && hasComputer) await startCdpRelay({ host: "127.0.0.1", port: cdpPort(screen) }, 0, screen, onUse(screen, bot));
  // On a call: the call prefix (with the chat's last messages on its first turn) and, at hang-up, the
  // words you were still saying (voice.ts).
  const said = (callOf(store, run) ? callPrefix(store, run, !!previous || wornOut) + "\n" : "") + (trigger?.payload?.call_end ? callEndPrompt(trigger) : (trigger?.author_kind === "system" ? routinePrompt(trigger.payload, trigger.body) : null) || turn.context.text.trim() || trigger?.body?.trim() || (attachments.length ? "Veja os anexos." : isTemplateIntro(run, bot) ? TEMPLATE_INTRO : "Continue."))
    + attachedNote + correctionCue(store, bot, trigger) + (trigger?.author_kind === "user" ? elsewhereNote(store, bot, run.conversation_id) : "")
    + (trigger?.author_kind === "user" ? toolMentionNote(trigger.body, store.all("connectors").filter((c) => c.status === "connected").map((c) => c.display_name)) : "")
    + lessonNote(attachments.filter(isLesson), hasComputer) + (cli === "claude" ? clockLine(store) : "")
    // Resumed sessions imitate their earlier replies: the style reminder goes with every message,
    // except a routine's: it made Vorcaro write "Deixa eu ver os arquivos" every 30 minutes with nothing to do (Pessoa1, 20/10).
    // The language by name: "the user's language" slid into English deep in a browser task, between
    // English pages ("No reply yet, posting now.", Theo for Alex, 21/10).
    + (trigger?.author_kind === "system" && trigger.payload?.routine_id ? "" : `\n\n[Style for this reply: write every line of it in ${replyLanguage(store.settings().language)}, the short notes between steps too, even when the pages and tools are in another language. ` +
      // Modo direto: no "Vou abrir o Google." first (it came back with this reminder, Pessoa4 27/10).
      (store.settings().direct_mode && !callOf(store, run) ? "Work without announcing it, then " : "If you'll search, open pages or run anything, first write one short sentence saying what you'll do " +
      "(e.g. \"Vou comparar os preços nas quatro lojas agora.\"), then work. ") + "Answer: one or two plain sentences with the result; when comparing options " +
      "(stores, products, flights), then a short list, one option per line: [site](url), price and the key detail; an offer at the end only when there's an obvious next step. " +
      "No tables, no headings, no bold, and never a \"Fontes:\" or \"Outras fontes:\" line: links only on the words. " +
      // The user's own format wins: this reminder went with every message and flattened a preference saved in
      // memory ("tópicos curtos") into two sentences and an offer every time (Pessoa1, 22/10).
      "If the user asked for another format, here or in a preference you remember (topics, headings, longer answers, no offers), follow theirs instead." + (trigger?.author_kind === "user" ? noComputer : "") + "]");

  const before = await snapshot(workspace);
  const startedAt = Date.now();
  const mine = startWriting(run);
  try {
    const approval = spare ? spare.bind(turn) : turn.bridge.open({ store, run, bot, waitForApproval: turn.waitForApproval, signal: turn.signal, handOff: turn.handOff, postToGroup: turn.postToGroup, wake: turn.wake, createTeam: turn.createTeam, workspace: turn.workspace });
    try {
      let retold = wornOut ? recentChat(store, run) : "";
      const attempt = async (session: string | null) => {
        const prompt = retold + said;
        // The turn started ahead: only the words go in.
        if (spare && session === previous && !retold) {
          await stream(bin, [], workspace, spare.parse, turn, {}, undefined, tag, { child: spare.child, chunks: spare.chunks, say: prompt });
          return;
        }
        const { args, parse, env, said: words }: { args: string[]; parse: (o: any) => Ev[]; env?: Record<string, string>; said?: string } = cli === "claude" ? claudeArgs(prompt, session, turn, approval.token, hasComputer, cdp)
          : cli === "codex" ? codexArgs(prompt, session, turn, approval.token, hasComputer, cdp)
          : cli === "opencode" ? opencodeArgs(prompt, session, turn, approval.token, hasComputer, cdp)
          : cli === "opencode-vm" ? opencodeVmArgs(prompt, session, turn, approval.token)
          : cli === "antigravity" ? agyArgs(prompt, session, turn, approval.token, hasComputer, cdp)
          : cli === "cursor" ? cursorArgs(prompt, session, turn, approval.token, hasComputer, cdp)
          : grokArgs(prompt, session, turn, approval.token, hasComputer, cdp);
        // Claude Code reads its words on an input left open while it works: what you send meanwhile goes into
        // the same reasoning instead of stopping it (Alex, 22/10: "adicionar ao raciocínio dele").
        const live = cli === "claude";
        if (live) { args.splice(args.indexOf("-p") + 1, 1); args.push("--input-format", "stream-json"); }
        const fitted = live ? { args: fitClaudeSystem(args, join(workspace, "..", ".botd"), run.id), stdin: undefined } : fitCommandLine(cli, args, join(workspace, "..", ".botd"), run.id);
        // A long job in the computer keeps it awake (it sleeps after 30 minutes without use).
        const awake = inVm ? setInterval(touch, 60_000) : null;
        try { await stream(bin, fitted.args, workspace, parse, turn, { ...env, ...(account && "env" in account ? account.env : {}) }, fitted.stdin, tag, undefined, live ? words ?? prompt : undefined); } finally {
          if (awake) clearInterval(awake);
          // Codex writes how much of the plan is used into its session log, not its output (limits.ts).
          if (cli === "codex" && !inVm) { const home = (account && "env" in account ? account.env.CODEX_HOME : undefined) ?? codexHome(); try { noteCodexLimits(readCodexLimits(home), turn.account); } catch { /* no log: nothing to show */ } }
        }
      };
      try { await attempt(previous); }
      catch (e) {
        // The chat's earlier session can't be picked up (it broke when the account hit its limit,
        // or it's another account's): Claude Code just says "error_during_execution", every time.
        // Once, in a fresh session; the Bot still gets this chat's recent messages in its prompt.
        // Refused by the safety filter on a resumed session: once more in a fresh one, without the
        // refused messages (recentChat leaves them out), so one refusal doesn't stick to the chat.
        const why = (e as Error).message;
        if (!previous || turn.signal.aborted || !(brokenSession(why) || safeguardBlock(why))) throw e;
        retold = recentChat(store, run);
        await attempt(null);
      }
    } finally {
      approval.close();
      // Their tokens are dead now anyway.
      for (const id of [run.id, ...(spare ? [spare.id] : [])]) {
        for (const f of [`mcp-${id}.json`, `opencode-${id}.json`, `system-${id}.txt`]) rmSync(join(workspace, "..", ".botd", f), { force: true });
      }
    }
  } finally {
    // Files the Bot made become cards even when the turn ends in an error (the connection dropped
    // after it wrote the spreadsheet: it said "it's in the card" and no card ever came).
    try { await shareNewFiles(turn, before, mine, startedAt); rescuePromisedFiles(turn, startedAt, before); showNamedPictures(turn, startedAt); } catch (e) { console.error("sharing files:", e); }
    if (hasComputer) endWork(screen, bot.name);
    live.delete(run.id); finishSteps(store, run.id); if (holding) { clearInterval(holding); dropScreen(bot.id); }
  }
}

/** This chat's last messages, for a Bot starting a fresh session in the middle of it. */
export function recentChat(store: DataLayer, run: Run, max = 20): string {
  // What the safety filter refused stays out (the request and the error), or it would refuse again.
  const refused = new Set(store.all("runs").filter((r) => r.conversation_id === run.conversation_id && safeguardBlock(r.error ?? "")).map((r) => r.trigger_message_id));
  // Compacted (/compactar): its summary, then only what was said after it.
  const compact = lastCompact(store, run.conversation_id);
  const lines = store.all("messages")
    .filter((m) => m.conversation_id === run.conversation_id && m.kind === "text" && m.status === "done" && m.id !== run.trigger_message_id && m.body.trim())
    .filter((m) => !compact || m.created_at > compact.at)
    .filter((m) => !refused.has(m.id) && !(m.author_kind === "bot" && safeguardBlock(m.body)) && !CLEAR_COMMAND.test(m.body) && !COMPACT_COMMAND.test(m.body))
    .slice(-max)
    .map((m) => `[${m.author_kind === "user" ? "Usuário" : store.get("bots", m.author_bot_id ?? "")?.name ?? "Bot"}]: ${m.body.replace(/\s+/g, " ").slice(0, 600)}`);
  const summary = compact ? `[A summary of this chat so far (the user compacted it); continue from it]\n${compact.text}\n\n` : "";
  return summary + (lines.length ? `[The earlier conversation in this chat, for context; continue from it]\n${lines.join("\n")}\n\n` : "");
}

/** The biggest context a run's calls carried (Claude Code says it per call), by run. */
const contextOf = new Map<string, number>();
/** A session this big is costly to carry on every call: Edu's reached 730 thousand tokens (Pessoa1, 20/10). Every step
 *  of a turn re-reads all of it, so 150 thousand, not 200 (Alex, 14/11: the plan's limit went fast). */
export const SESSION_MAX_TOKENS = 150_000;
/** A chat quiet this long starts a new session too (with its last messages to go on). An hour: by then the engine's
 *  prompt cache has gone, and resuming wrote the whole session again at full price, where a fresh start writes only
 *  the chat's last messages. */
export const SESSION_IDLE_MS = 60 * 60_000;

/**
 * Resume it, or start a new one: never forever. A session that grew past SESSION_MAX_TOKENS, or a chat
 * quiet for SESSION_IDLE_MS, starts fresh, with the chat's last messages in the prompt (recentChat),
 * as when a session breaks. Before, botd resumed the same session for good, and every call paid for all of it.
 */
export function sessionWornOut(store: DataLayer, run: Run, session: string, now = Date.now(), context = contextOf): boolean {
  const mine = store.all("runs").filter((r) => r.conversation_id === run.conversation_id && r.bot_id === run.bot_id && r.id !== run.id && r.engine_session?.endsWith(session));
  const last = mine.at(-1);
  if (!last) return false;
  // A routine starts fresh every time, with its brief: resuming made each run re-read every earlier one.
  if (run.routine_id) return true;
  const at = Date.parse(last.finished_at ?? last.started_at ?? last.created_at);
  if (Number.isFinite(at) && now - at > SESSION_IDLE_MS) return true;
  // The safety filter refused its last turn: that session would refuse again.
  if (safeguardBlock(last.error ?? "")) return true;
  // You sent /clear since its last turn began.
  const began = Date.parse(last.started_at ?? last.created_at);
  if (store.all("messages").some((m) => m.conversation_id === run.conversation_id && m.author_kind === "user" && (CLEAR_COMMAND.test(m.body) || COMPACT_COMMAND.test(m.body)) && Date.parse(m.created_at) >= began)) return true;
  return (context.get(last.id) ?? 0) > SESSION_MAX_TOKENS;
}

/** This Bot's latest session in this chat for this engine (and account), to resume; null: start fresh. */
function previousSession(store: DataLayer, run: Run, cli: string, tag: string): string | null {
  return store.all("runs")
    // This Bot's own session in this chat: in a group every Bot shares the conversation, and
    // resuming another one's session made it answer as that Bot.
    .filter((r) => r.conversation_id === run.conversation_id && r.bot_id === run.bot_id && r.id !== run.id && r.engine === `cli:${cli}` && r.engine_session)
    // A topic has its own session, and the group's stays the group's (topics.ts).
    .filter((r) => (topicOfRun(store, r)?.id ?? null) === (topicOfRun(store, run)?.id ?? null))
    .map((r) => r.engine_session!)
    .filter((s) => tag ? s.startsWith(tag) : !/^[a-z0-9]{4,16}~/.test(s))
    .map((s) => s.slice(tag.length))
    // A session another Bot also ran in (from before this was fixed) isn't this Bot's: start fresh.
    .filter((s) => !store.all("runs").some((r) => r.engine_session === tag + s && r.bot_id !== run.bot_id))
    .at(-1) ?? null;
}

// ── Calls: the next turn, started ahead ─────────────────────
// Starting Claude Code (with its tools) takes 3 to 6 seconds before the first word, and on a call
// that was the wait after each thing you said. While a call is on, the Bot's next turn is started
// as soon as the last one ends (and when the call starts), resuming the chat's session, and waits
// with its input open; your words go in when they arrive. It isn't used if anything changed in the
// meantime (another session, model or account), and it ends after a few minutes unused.

type Spare = {
  id: string; key: string; startedAt: number;
  child: ReturnType<typeof spawnProgram>; chunks: Buffer[];
  session: string | null; model?: string; account?: string;
  computer: boolean; screen: number; cdp: string;
  parse: (o: any) => Ev[];
  bind: (turn: CliTurn) => { token: string; close: () => void };
  discard: () => void;
};
const spares = new Map<string, Spare>();
const SPARE_IDLE_MS = 4 * 60_000;
const spareKey = (conversationId: string, botId: string) => `${conversationId}:${botId}`;

/**
 * Starts the Bot's next call turn ahead (Claude Code only, not on Windows). `turn.run` is a stand-in
 * for the run to come (same chat and Bot, an id of its own); `turn.call` is true.
 */
export async function prepareCallTurn(turn: CliTurn): Promise<boolean> {
  const { store, run, bot, cli } = turn;
  if (cli !== "claude" || IS_WINDOWS) return false;
  const key = spareKey(run.conversation_id, bot.id);
  const tag = turn.account ? `${turn.account}~` : "";
  const session = previousSession(store, run, cli, tag);
  const old = spares.get(key);
  if (old && old.session === session && old.model === turn.model && old.account === turn.account) return true;
  old?.discard();
  // Something of this Bot's is still running here (or your next words already came): its session isn't final yet.
  const busy = () => store.all("runs").some((r) => r.conversation_id === run.conversation_id && r.bot_id === bot.id && (r.status === "running" || r.status === "queued"));
  if (busy()) return false;
  const bin = cliPath(cli);
  if (!bin) return false;
  const account = turn.account ? accountEnv(turn.account, cli) : null;
  if (account && "error" in account) return false;
  mkdirSync(turn.workspace, { recursive: true });

  // The computer, as a turn gets it, but only a screen that's free right now (a call doesn't queue for one).
  const stop = new AbortController();
  let computer = (await vmState()) !== "missing";
  let screen = 1, cdp = VM_CDP_URL, holding: ReturnType<typeof setInterval> | null = null;
  if (computer) {
    const got = await waitForScreen(bot.id, stop.signal, () => stop.abort());
    if (got === null) computer = false;
    else {
      screen = got;
      holding = setInterval(() => holdScreen(bot.id), 60_000);
      cdp = `http://127.0.0.1:${await startCdpRelay({ host: "127.0.0.1", port: cdpPort(screen) }, 0, screen, onUse(screen, bot))}`;
    }
  }
  // Checked again after the waits above: your words may have come in the meantime.
  if (busy() || spares.has(key) || previousSession(store, run, cli, tag) !== session) {
    if (holding) { clearInterval(holding); dropScreen(bot.id); }
    return false;
  }
  // A stand-in for the approvals until the real turn arrives (bind swaps it in).
  const standIn: Parameters<ApprovalBridge["open"]>[0] = { store, run, bot, waitForApproval: turn.waitForApproval, signal: stop.signal, workspace: turn.workspace };
  const approval = turn.bridge.open(standIn);
  const { args, parse } = claudeArgs("", session, turn, approval.token, computer, cdp);
  args.splice(args.indexOf("-p") + 1, 1);
  args.push("--input-format", "stream-json");
  const child = spawnProgram(bin, args, { cwd: turn.workspace, env: cleanEnv(account && "env" in account ? account.env : {}), stdio: ["pipe", "pipe", "pipe"] });
  child.stdin!.on("error", () => {});
  const chunks: Buffer[] = [];
  const keep = (c: Buffer) => { chunks.push(c); };
  child.stdout!.on("data", keep);
  child.stderr!.on("data", () => {});
  let taken = false;
  const files = () => { for (const f of [`mcp-${run.id}.json`, `system-${run.id}.txt`]) rmSync(join(turn.workspace, "..", ".botd", f), { force: true }); };
  const spare: Spare = {
    id: run.id, key, startedAt: Date.now(), child, chunks, session, model: turn.model, account: turn.account,
    computer, screen, cdp, parse,
    bind: (real) => {
      taken = true;
      clearTimeout(idle);
      if (holding) clearInterval(holding);
      Object.assign(standIn, { run: real.run, signal: real.signal, waitForApproval: real.waitForApproval, handOff: real.handOff, postToGroup: real.postToGroup, wake: real.wake, createTeam: real.createTeam });
      return approval;
    },
    discard: () => {
      if (spares.get(key) === spare) spares.delete(key);
      if (taken) return;
      taken = true;
      clearTimeout(idle);
      killTree(child);
      approval.close();
      files();
      if (holding) {
        clearInterval(holding);
        // The screen goes back unless a turn of this Bot is using it now.
        if (!store.all("runs").some((r) => r.bot_id === bot.id && r.status === "running")) dropScreen(bot.id);
      }
    },
  };
  const idle = setTimeout(() => spare.discard(), SPARE_IDLE_MS);
  idle.unref?.();
  child.on("close", () => { if (!taken) spare.discard(); });
  spares.set(key, spare);
  return true;
}

/** The turn started ahead for this run, if it matches (same session, model and account); others are dropped. */
function takeSpare(turn: CliTurn, previous: string | null): Spare | null {
  const key = spareKey(turn.run.conversation_id, turn.bot.id);
  const spare = spares.get(key);
  if (!spare) return null;
  spares.delete(key);
  const fits = turn.cli === "claude" && (turn.call || callOf(turn.store, turn.run)) && spare.session === previous
    && spare.model === turn.model && spare.account === turn.account && spare.child.exitCode === null && !spare.child.killed;
  if (!fits) { spare.discard(); return null; }
  return spare;
}

/** Whether a turn started ahead is waiting for this chat's next words (tests, and the log). */
export const callTurnWaiting = (conversationId: string) => [...spares.keys()].some((k) => k.startsWith(`${conversationId}:`));

/** Ends the turns started ahead for this chat (the call ended). */
export function dropCallTurns(conversationId: string) {
  for (const s of [...spares.values()]) if (s.key.startsWith(`${conversationId}:`)) s.discard();
}

/**
 * Anthropic's safety filter refused the turn ("Opus 5.5's safeguards flagged this message", details
 * like reasoning_extraction). It sticks to the session: resumed, every next message (even "desculpe")
 * was refused too and the Bot was stuck for good (Pessoa2's Orion, 20/10).
 */
export const safeguardBlock = (message: string) =>
  /safeguards flagged|reasoning_extraction|acceptable use polic|usage polic|legal\/aup/i.test(message);

/** "/clear" (or /limpar) in a chat: the Bot starts a fresh session; the chat's history stays. */
export const CLEAR_COMMAND = /^\s*\/(clear|limpar|nova conversa)\s*$/i;

/** A failure that comes from resuming the chat's earlier session, not from the task itself. */
export const brokenSession = (message: string) =>
  /error_during_execution|no conversation found|session .*not found|could not (resume|find) session|invalid session/i.test(message);

// ── long prompts on Windows ─────────────────────────────────

/** Windows caps a whole command line at 32,767 characters; a Bot's briefing and memory can pass that. */
const maxCommandLine = () => Number(process.env.BOTD_MAX_COMMAND_LINE ?? (IS_WINDOWS ? 30_000 : Infinity));
const commandLength = (args: string[]) => args.reduce((n, a) => n + a.length + 3, 0);

/**
 * Moves what doesn't fit on the command line elsewhere: Claude Code reads the prompt from stdin
 * and the system prompt from a file; Codex reads the prompt from stdin ("-"). The other CLIs
 * have no such way in, so a turn that can't fit says so instead of failing obscurely.
 */
/** Claude Code with its input open (live turns): the prompt already goes in on stdin, only a long system prompt moves to a file. */
export function fitClaudeSystem(args: string[], dir: string, runId: string): string[] {
  if (commandLength(args) <= maxCommandLine()) return args;
  const out = [...args], s = out.indexOf("--append-system-prompt");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `system-${runId}.txt`);
  writeFileSync(file, out[s + 1], { mode: 0o600 });
  out.splice(s, 2, "--append-system-prompt-file", file);
  return out;
}

export function fitCommandLine(cli: string, args: string[], dir: string, runId: string): { args: string[]; stdin?: string } {
  if (commandLength(args) <= maxCommandLine()) return { args };
  if (cli === "claude") {
    const out = [...args];
    const p = out.indexOf("-p");
    const stdin = out[p + 1];
    out.splice(p + 1, 1);
    if (commandLength(out) > maxCommandLine()) {
      const s = out.indexOf("--append-system-prompt");
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `system-${runId}.txt`);
      writeFileSync(file, out[s + 1], { mode: 0o600 });
      out.splice(s, 2, "--append-system-prompt-file", file);
    }
    return { args: out, stdin };
  }
  if (cli === "codex") return { args: [...args.slice(0, -1), "-"], stdin: args.at(-1) };
  throw new Error("Este pedido ficou longo demais para passar a esse motor no Windows. Tente uma mensagem mais curta, ou use o Claude Code ou o Codex.");
}

// ── Claude Code ─────────────────────────────────────────────

/** The memory each Claude Code session started with. A resumed turn keeps it word for word in the system prompt, so
 *  the prompt cache (the whole conversation behind it) holds; what was saved or forgotten since goes with the
 *  message. Saving a memory used to change the system prompt and rebuild that cache (Pessoa1, 22/10). */
const sessionMemory = new Map<string, string>();
export function memoryForTurn(session: string | null, current: string): { system: string; delta: string } {
  const frozen = session ? sessionMemory.get(session) : undefined;
  if (!frozen || frozen === current) return { system: current, delta: "" };
  const before = new Set(frozen.split("\n")), now = new Set(current.split("\n"));
  const added = current.split("\n").filter((l) => l.startsWith("- ") && !before.has(l));
  const gone = frozen.split("\n").filter((l) => /^- \[[0-9a-f]{8}\]/.test(l) && !now.has(l)).map((l) => l.slice(3, 11));
  return { system: frozen, delta: [
    added.length ? "Memories saved since this conversation began (they hold together with the ones in your instructions):\n" + added.join("\n") : "",
    gone.length ? `No longer in your memory (forgotten or replaced): ${gone.join(", ")}.` : "",
  ].filter(Boolean).join("\n") };
}
export function keepSessionMemory(session: string, text: string) {
  if (sessionMemory.size > 500) sessionMemory.delete(sessionMemory.keys().next().value!);
  if (!sessionMemory.has(session)) sessionMemory.set(session, text);
}

function claudeArgs(prompt: string, session: string | null, turn: CliTurn, token: string, computer: boolean, cdp: string) {
  const mcpConfig = join(turn.workspace, "..", ".botd", `mcp-${turn.run.id}.json`);
  mkdirSync(join(turn.workspace, "..", ".botd"), { recursive: true });
  // Google with your own OAuth app: its tools come through botd, which holds the token.
  const google = googleConnection(turn.store, undefined, turn.bot.id);
  const gServices = googleServices(turn.store, turn.bot.id);
  const googleFree = gServices.flatMap((sv) => GOOGLE_TOOLS[sv]).filter((t) => !GOOGLE_ASK.has(t.name)).map((t) => `mcp__botd__${t.name}`);
  const googleNote = google ? `Google is connected (${googleConnections(turn.store, undefined, turn.bot.id).map(googleAccountName).join(", ")}): ${gServices.join(", ")} through the gmail_*, calendar_* and drive_* tools. Gmail: to send an e-mail, use propose_draft: the user approves on the card and Enviar sends it from Gmail. Creating calendar events asks the user.${googleAccountsNote(turn.store, turn.bot.id) ? " " + googleAccountsNote(turn.store, turn.bot.id) : ""}` : "";
  const mcpServers: Record<string, unknown> = {
    botd: { command: process.execPath, args: [MCP_SERVER], env: { BOTD_BRIDGE_URL: turn.bridge.url, BOTD_APPROVE_TOKEN: token, ...(google ? { BOTD_GOOGLE: google.services.join(",") } : {}), ...(isMain(turn.store, turn.bot) ? { BOTD_MAIN: "1" } : canCreateBots(turn.store, turn.bot) ? { BOTD_CREATES: "1" } : {}), ...(teamsOf(turn.store, turn.bot.id).length ? { BOTD_TEAM: "1" } : {}), ...(frameioConnection(turn.store, undefined, turn.bot.id) ? { BOTD_FRAMEIO: "1" } : {}), ...(messagingOn() ? { BOTD_RELAY: "1" } : {}) } },
  };
  // The browser on the computer's screen, driven over Chromium's DevTools port.
  // Listed up front (alwaysLoad): the Bots that have it reach for it in most turns, and each search for one of its
  // tools re-read the whole conversation (85 searches in a day, Alex 14/11).
  if (computer) mcpServers.browser = { ...browserServer(cdp, { url: turn.bridge.url, token }), alwaysLoad: true };
  // Your connectors (Notion, GitHub, …): their own MCP servers, with the token from this Mac.
  const connectors = connectorSetup(turn.store, undefined, turn.bot.id, turn.run.conversation_id);
  Object.assign(mcpServers, connectors.servers);
  writeFileSync(mcpConfig, JSON.stringify({ mcpServers }), { mode: 0o600 });
  const memory = memoryForTurn(session, memoryPrompt(turn.store, turn.bot.id));
  if (memory.delta) prompt = `${prompt}\n\n${memory.delta}`;
  const args = [
    "-p", prompt,
    "--output-format", "stream-json", "--verbose", "--include-partial-messages",
    // Only our MCP server, only project settings (no user hooks/plugins), no skills.
    "--mcp-config", mcpConfig, "--strict-mcp-config", "--setting-sources", "project", "--disable-slash-commands",
    // Reading and editing inside the workspace is free; everything else asks you through a card.
    "--permission-prompt-tool", "mcp__botd__approve",
    ...releasedFolders(turn.store).flatMap((f) => ["--add-dir", f]),
    // Its own question tool would come up as a permission card: questions go through botd's ask_question (buttons in the chat).
    "--disallowedTools", "AskUserQuestion",
    // On its own computer (terminal and browser) the Bot is free.
    // Searching and reading the web is read-only: no card for it.
    "--allowedTools", "Read(./**)", "Edit(./**)", "Write(./**)", "Glob", "Grep", "WebSearch", "WebFetch", "mcp__botd__x_search",
    "mcp__botd__remember", "mcp__botd__forget", "mcp__botd__review_day", "mcp__botd__ask_question", "mcp__botd__show_preview", "mcp__botd__ask_briefing", "mcp__botd__save_skill", "mcp__botd__import_skills", "mcp__botd__delete_skill", "mcp__botd__send_voice_memo", "mcp__botd__make_pdf", "mcp__botd__make_image", "mcp__botd__make_slides", "mcp__botd__suggest_connector", "mcp__botd__show_chart", "mcp__botd__show_widget", "mcp__botd__update_plan", "mcp__botd__propose_replies", "mcp__botd__create_page", "mcp__botd__update_page", "mcp__botd__read_page", "mcp__botd__team_activity", "mcp__botd__message_bot", "mcp__botd__post_to_group", "mcp__botd__read_group", "mcp__botd__wake_when_done", "mcp__botd__propose_draft", "mcp__botd__whatsapp_connect", "mcp__botd__propose_rule",
    ...(isMain(turn.store, turn.bot) ? ["mcp__botd__create_bot", "mcp__botd__create_team", "mcp__botd__propose_team", "mcp__botd__retire_bot", "mcp__botd__delete_bot", "mcp__botd__delete_team", "mcp__botd__edit_bots"] : []),
    ...(!isMain(turn.store, turn.bot) && canCreateBots(turn.store, turn.bot) ? ["mcp__botd__create_bot"] : []),
    ...(teamsOf(turn.store, turn.bot.id).length ? ["mcp__botd__team_task", "mcp__botd__team_note"] : []),
    ...(teamsOf(turn.store, turn.bot.id).length || isMain(turn.store, turn.bot) ? ["mcp__botd__team_remove", "mcp__botd__update_team"] : []),
    ...(frameioConnection(turn.store, undefined, turn.bot.id) ? FRAMEIO_TOOLS.map((t) => `mcp__botd__${t.name}`) : []),
    ...(messagingOn() ? ["mcp__botd__relay_find_chat", "mcp__botd__relay_read", "mcp__botd__relay_download"] : []),
    // Your contact data for forms (Meus dados): botd checks who may use it (contact-info.ts).
    "mcp__botd__my_contact",
    // Hoje/Ajuste: it only reads two pages, and the video comes on its own approval card (record-compare.ts).
    "mcp__botd__record_compare",
    // Measuring a video only reads it (video-check.ts).
    "mcp__botd__video_check",
    "mcp__botd__read_skill", "mcp__botd__create_routine", "mcp__botd__list_routines", "mcp__botd__update_routine", "mcp__botd__delete_routine",
    // The browser is free too, except typing, clicking and running code in a page: those come to botd's
    // approval (approval-bridge.ts), which lets them through unless they touch passwords, money or sharing.
    ...(computer ? ["mcp__botd__computer_shell", "mcp__botd__share_screenshot", ...BROWSER_FREE.map((t) => `mcp__browser__${t}`), "mcp__botd__request_takeover", "mcp__botd__request_login"] : []),
    ...connectors.allowed, ...googleFree,
    // Your released folders (Pastas liberadas): read and edited there without a card.
    ...releasedFolders(turn.store).flatMap((f) => [`Read(/${f}/**)`, `Edit(/${f}/**)`, `Write(/${f}/**)`, `Glob(/${f}/**)`, `Grep(/${f}/**)`]),
    ...claudeModelArgs(turn),
    "--append-system-prompt", [turn.persona, turn.call || callOf(turn.store, turn.run) ? CALL_RULE : "", computer ? computerRules(turn.store.settings().local_execution) : "", SKILLS_RULE, SAVED_SKILLS_RULE, skillsPrompt(turn.store, turn.bot), VOICE_MEMO_RULE, PDF_RULE, VIDEO_RULE, SLIDES_RULE, PAGES_RULE, CONNECTOR_RULE, GENUI_RULE, directRule(turn.store.settings()), cardLanguageRule(turn.store.settings().language), SOURCES_RULE, UNTRUSTED_RULE, ROUTINES_RULE, isMain(turn.store, turn.bot) ? CREATE_BOT_RULE + "\n" + TEAM_RULE + "\n" + TEAM_SETUP_RULE : createRule(turn.store, turn.bot), connectors.note, googleNote, frameioConnection(turn.store, undefined, turn.bot.id) ? FRAMEIO_RULE : "", messagingOn() ? RELAY_RULE : "", keysRule(), paymentsRule(),
      // The day only: the minutes changed the system prompt every turn, and Claude Code's prompt cache (the whole
      // conversation behind it) was rebuilt each time (Pessoa1, 22/10). The minute goes with the message (clockLine).
      timeNote(turn.store, false), turn.context.rules, MEMORY_RULES, memory.system].filter(Boolean).join("\n\n"),
  ];
  if (session) args.push("--resume", session);

  let sawDelta = false;
  let textInBubble = false;
  // Bot no cursor: the Apps do Mac calls by id, so their results (window sizes, element names) can place the next ones.
  const macCalls = new Map<string, { tool: string; input: Record<string, unknown> }>();
  const tasks = new ClaudeTasks();
  const macPrefixes = cursorBuddyHere() ? connectors.perTask.map((n) => `mcp__${n}__`) : [];
  const parse = (o: any): Ev[] => {
    // How much of the plan is used (limits.ts): the app shows it beside the brain.
    if (o.type === "rate_limit_event") { noteClaudeLimit(o.rate_limit_info, turn.account); return []; }
    if (o.type === "system" && o.subtype === "init" && o.session_id) { keepSessionMemory(o.session_id, memory.system); return [{ t: "session", id: o.session_id }]; }
    // A second text block right after another ("…5 segundos." then "Os 5 segundos…"): a new
    // paragraph, not glued to the end of the first.
    if (o.type === "stream_event" && o.event?.type === "content_block_start" && o.event.content_block?.type === "text" && textInBubble) {
      return [{ t: "text", text: "\n\n" }];
    }
    if (o.type === "stream_event" && o.event?.type === "content_block_delta" && o.event.delta?.type === "text_delta") {
      sawDelta = true;
      if (o.event.delta.text) textInBubble = true;
      return [{ t: "text", text: o.event.delta.text }];
    }
    if (o.type === "assistant") {
      const out: Ev[] = [];
      const u = o.message?.usage;
      if (u) out.push({ t: "context", tokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) });
      for (const c of o.message?.content ?? []) {
        // Claude Code's own "Not logged in · Please run /login" isn't the Bot talking.
        if (c.type === "text" && CLAUDE_SIGNED_OUT.test(String(c.text ?? ""))) return [{ t: "error", message: CLAUDE_SIGN_IN }];
        if (c.type === "text" && !sawDelta) out.push({ t: "text", text: c.text });
        if (c.type === "tool_use") {
          textInBubble = false;
          const mac = macPrefixes.find((p) => String(c.name ?? "").startsWith(p));
          if (mac && c.id) macCalls.set(String(c.id), { tool: String(c.name).slice(mac.length), input: c.input ?? {} });
          out.push({ t: "break", tool: String(c.name ?? ""), input: c.input ?? {} });
          if (c.id) out.push({ t: "tool_start", id: String(c.id), tool: String(c.name ?? "") });
          const steps = c.name === "TodoWrite" ? stepsFromTodoWrite(c.input) : tasks.apply(String(c.name ?? ""), c.input);
          if (steps) out.push({ t: "plan", steps });
        }
      }
      return out;
    }
    // A tool's result comes back as the "user" side of the conversation: the tool ended.
    if (o.type === "user") {
      for (const c of o.message?.content ?? []) {
        const call = c?.type === "tool_result" ? macCalls.get(String(c.tool_use_id)) : undefined;
        if (call) { macCalls.delete(String(c.tool_use_id)); noteMacResult(token, call.tool, call.input, c.content); }
      }
      return (o.message?.content ?? []).filter((c: any) => c?.type === "tool_result" && c.tool_use_id).map((c: any) => ({ t: "tool_end", id: String(c.tool_use_id) } as Ev));
    }
    if (o.type === "result") {
      const out: Ev[] = [];
      if (o.session_id) out.push({ t: "session", id: o.session_id });
      if (o.usage) {
        const u = o.usage, cached = (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        out.push({ t: "usage", input: (u.input_tokens ?? 0) + cached, output: u.output_tokens ?? 0, cached: u.cache_read_input_tokens ?? 0,
          ...(typeof o.total_cost_usd === "number" ? { costUsd: o.total_cost_usd } : {}) });
      }
      if (o.is_error) {
        const message = String(o.result ?? o.subtype ?? "Claude Code failed");
        out.push({ t: "error", message: CLAUDE_SIGNED_OUT.test(message) ? CLAUDE_SIGN_IN : message });
      }
      return out;
    }
    return [];
  };
  return { args, parse, said: prompt };
}

// ── Grok CLI ────────────────────────────────────────────────

/**
 * Grok reads the MCP servers of the folder it works in (./.grok/config.toml): the Bots workspace lists
 * "bots" (the Bots' tools) and "bots_browser" (the browser on the Bot's own screen), started with this
 * turn's environment and empty outside a Bot's turn; --allow lets them run without asking, this turn only.
 */
function writeGrokServers(workspace: string) {
  const dir = join(workspace, ".grok");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "config.toml");
  const q = (v: string) => JSON.stringify(v);
  const want = [
    "[mcp_servers.bots]", `command = ${q(process.execPath)}`, `args = [${q(MCP_SERVER)}]`, "enabled = true", "",
    "[mcp_servers.bots_browser]", `command = ${q(process.execPath)}`, `args = [${q(AGY_BROWSER)}]`, "enabled = true", "",
    "[mcp_servers.bots_apps]", `command = ${q(process.execPath)}`, `args = [${q(APPS_SERVER)}]`, "enabled = true", "",
  ].join("\n");
  try { if (readFileSync(file, "utf8") === want) return; } catch { /* first time */ }
  writeFileSync(file, want);
}

function grokArgs(prompt: string, session: string | null, turn: CliTurn, token: string, computer: boolean, cdp: string) {
  writeGrokServers(turn.workspace);
  const botd = botdServer(turn, token, computer);
  // Headless Grok cancels anything that needs approval: edits in the workspace are allowed, the Bots'
  // tools are allowed for this turn, terminal commands on the Mac get cancelled (we tell the user).
  // Every turn carries what the Bot remembers right now; the persona only on the first.
  const browserNote = computer ? "For any website, use the bots_browser tools (the browser on your own screen of the Bots' computer, with the user's shared logins)." : "";
  const context = `${session ? "" : `${turn.persona}\n\n`}${turn.context.rules ? turn.context.rules + "\n\n" : ""}${botd.note ? botd.note + "\n" : ""}${appsNote(turn, "bots_apps")}${browserNote ? browserNote + "\n" : ""}${TEXT_COMMANDS_RULE}\n${timeNote(turn.store)}\n\n${memoryPrompt(turn.store, turn.bot.id)}`;
  const args = ["-p", `${context}\n\n---\n\n${prompt}`, "--output-format", "streaming-json", "--permission-mode", "acceptEdits", "--cwd", turn.workspace,
    "--allow", "mcp__bots__*", "--allow", "mcp__bots_apps__*", ...(computer ? ["--allow", "mcp__bots_browser__*"] : []), ...(turn.effort ? ["--reasoning-effort", turn.effort] : [])];
  const env: Record<string, string> = { ...botd.env, ...(computer ? { BOTD_CDP: cdp, BOTD_TAKEOVER: relayScreen(cdp) ? takeoverFile(relayScreen(cdp)!) : "" } : {}) };
  if (session) args.push("--resume", session);
  const parse = (o: any): Ev[] => {
    if (o.type === "text" && typeof o.data === "string") return [{ t: "text", text: o.data }];
    if (o.type === "tool_call") return [{ t: "break", tool: String(o.name ?? o.tool ?? "") }];
    if (o.type === "tool_call_update" && o.status === "failed" && JSON.stringify(o.content ?? "").includes("cancelled")) {
      return [{ t: "blocked", what: "rodar comandos no terminal" }];
    }
    if (o.type === "end") return o.sessionId ? [{ t: "session", id: o.sessionId }] : [];
    if (o.type === "error") return [{ t: "error", message: String(o.message ?? "Grok failed") }];
    return [];
  };
  return { args, parse, env };
}

// ── Cursor CLI ──────────────────────────────────────────────

/**
 * Cursor reads the MCP servers of the folder it works in (./.cursor/mcp.json), like Grok: "bots" and
 * "bots_browser", started with this turn's environment; --approve-mcps lets them run without asking.
 */
function writeCursorServers(workspace: string) {
  const dir = join(workspace, ".cursor");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "mcp.json");
  const want = JSON.stringify({ mcpServers: {
    bots: { command: process.execPath, args: [MCP_SERVER] },
    bots_browser: { command: process.execPath, args: [AGY_BROWSER] },
    bots_apps: { command: process.execPath, args: [APPS_SERVER] },
  } }, null, 2);
  try { if (readFileSync(file, "utf8") === want) return; } catch { /* first time */ }
  writeFileSync(file, want);
}

function cursorArgs(prompt: string, session: string | null, turn: CliTurn, token: string, computer: boolean, cdp: string) {
  writeCursorServers(turn.workspace);
  const botd = botdServer(turn, token, computer);
  // Headless Cursor only proposes changes without --force; with it, its sandbox keeps commands in
  // the Bot's folder and off the network (like Codex's workspace-write). Anything more goes
  // through run_on_mac, which asks on the approval card. Every turn carries what the Bot remembers.
  const browserNote = computer ? "For any website, use the bots_browser tools (the browser on your own screen of the Bots' computer, with the user's shared logins)." : "";
  const context = `${session ? "" : `${turn.persona}\n\n`}${turn.context.rules ? turn.context.rules + "\n\n" : ""}${botd.note ? botd.note + "\n" : ""}${appsNote(turn, "bots_apps")}${browserNote ? browserNote + "\n" : ""}${timeNote(turn.store)}\n\n${memoryPrompt(turn.store, turn.bot.id)}`;
  const args = ["-p", `${context}\n\n---\n\n${prompt}`, "--output-format", "stream-json", "--stream-partial-output",
    "--workspace", turn.workspace, "--trust", "--force", "--sandbox", "enabled", "--approve-mcps",
    ...(turn.model ? ["--model", turn.model] : [])];
  const env: Record<string, string> = { ...botd.env, ...(computer ? { BOTD_CDP: cdp } : {}) };
  if (session) args.push("--resume", session);
  let said = false;
  const parse = (o: any): Ev[] => {
    const out: Ev[] = [];
    if (!said && typeof o.session_id === "string" && o.session_id) { said = true; out.push({ t: "session", id: o.session_id }); }
    // With partial output, only the deltas (timestamp_ms, no model_call_id); the others repeat text already sent.
    if (o.type === "assistant" && o.timestamp_ms && !o.model_call_id) {
      for (const c of o.message?.content ?? []) if (c?.type === "text" && c.text) out.push({ t: "text", text: String(c.text) });
    }
    if (o.type === "tool_call" && o.subtype === "started") {
      const tool = String(o.tool_call?.function?.name ?? Object.keys(o.tool_call ?? {})[0] ?? "");
      out.push({ t: "break", tool }, { t: "tool_start", id: String(o.call_id ?? tool), tool });
    }
    if (o.type === "tool_call" && o.subtype === "completed") out.push({ t: "tool_end", id: String(o.call_id ?? "") });
    if (o.type === "result" && o.is_error) out.push({ t: "error", message: String(o.result ?? "Cursor failed") });
    return out;
  };
  return { args, parse, env };
}

// ── Codex, OpenCode, Antigravity ────────────────────────────
// None of them can route a permission request to the chat like Claude Code does, so each runs
// fenced in: Codex in its workspace-write sandbox (files only in the Bot's folder, no network for
// commands), OpenCode with the terminal off, Antigravity in its terminal sandbox. Codex and
// OpenCode get botd's tools (memory, charts, routines, Google…) minus anything that should ask
// first; Antigravity gets what the Bot remembers in the prompt, like Grok.

/** Why this turn has no browser, for the Bot to say so instead of guessing (see runCliTurn). */
export function noComputerNote(why: "missing" | "group" | "off"): string {
  const fix = why === "missing"
    ? `the Bots' computer isn't installed on this ${HOST} (the user installs it in Ajustes › Preparar este ${HOST})`
    : why === "off" ? "the user keeps the Bots' computer off and only they turn it on (Ligar, in Ajustes › Computador dos Bots); don't try to start it yourself"
    : "this group chat hasn't freed the Bots' computer (an owner or admin frees it in the group's people and permissions)";
  // Nor on the PC's own browser: a Windows Bot opened YouTube in the tester's Chrome (26/10).
  return ` No browser this turn: ${fix}. Your own terminal has no internet, so don't try to open sites with it, nor on the ${HOST} itself (start, open, the user's own browser or windows). ` +
    "To read a page, use web search or fetch if you have them; to use a site (click, log in, fill), say in one sentence why you can't and where the user turns it on.";
}

/** botd's own MCP server, for a CLI that can't ask before a tool runs. */
function botdServer(turn: CliTurn, token: string, computer = false) {
  const google = googleConnection(turn.store, undefined, turn.bot.id);
  return {
    command: process.execPath, args: [MCP_SERVER],
    env: { BOTD_BRIDGE_URL: turn.bridge.url, BOTD_APPROVE_TOKEN: token, BOTD_LIMITED: "1", ...(computer ? { BOTD_COMPUTER: "1" } : {}), ...(google ? { BOTD_GOOGLE: googleServices(turn.store, turn.bot.id).join(",") } : {}), ...(isMain(turn.store, turn.bot) ? { BOTD_MAIN: "1" } : canCreateBots(turn.store, turn.bot) ? { BOTD_CREATES: "1" } : {}), ...(teamsOf(turn.store, turn.bot.id).length ? { BOTD_TEAM: "1" } : {}), ...(frameioConnection(turn.store, undefined, turn.bot.id) ? { BOTD_FRAMEIO: "1" } : {}), ...(messagingOn() ? { BOTD_RELAY: "1" } : {}) },
    note: "Commands on the user's Mac: anything your own terminal can't do (it's sandboxed or off), like using the internet, other folders or installing, goes through run_on_mac, which asks the user on the Bots' approval card when their rules require. Never ask the user to run commands themselves when run_on_mac can.\n" + (computer ? computerRules(turn.store.settings().local_execution) + "\n" : "") + (frameioConnection(turn.store, undefined, turn.bot.id) ? FRAMEIO_RULE + "\n" : "") + (messagingOn() ? RELAY_RULE + "\n" : "") + keysRule() + "\n" + paymentsRule() + "\n" + (google ? `Google is connected (${googleConnections(turn.store, undefined, turn.bot.id).map(googleAccountName).join(", ")}): ${googleServices(turn.store, turn.bot.id).join(", ")} through the gmail_*, calendar_* and drive_* tools. Gmail: to send an e-mail, use propose_draft: the user approves on the card and Enviar sends it from Gmail. Creating a calendar event asks the user on a card first. ${googleAccountsNote(turn.store, turn.bot.id)}` : ""),
  };
}

/**
 * The connected apps for an engine that can't ask (apps-mcp.ts): one server with every app this Bot may
 * use, asking on the approval card where Claude Code would. Null without any app.
 */
function appsServer(turn: CliTurn, token: string) {
  const c = connectorSetup(turn.store, undefined, turn.bot.id, turn.run.conversation_id);
  if (!Object.keys(c.servers).length) return null;
  return { command: process.execPath, args: [APPS_SERVER], env: { BOTD_BRIDGE_URL: turn.bridge.url, BOTD_APPROVE_TOKEN: token }, note: appsNote(turn, "apps") };
}

/** What a Bot on such an engine is told about its apps: where their tools are, under which names. */
function appsNote(turn: CliTurn, server: string): string {
  const c = connectorSetup(turn.store, undefined, turn.bot.id, turn.run.conversation_id);
  if (!c.note) return "";
  return Object.keys(c.servers).length
    ? `${c.note}\nWith this engine the apps' tools are in the ${server} MCP server, named <app server>__<tool> (e.g. ${Object.keys(c.servers)[0]}__<tool>); a use that should ask waits for the user's approval card, so just call it.\n`
    : c.note + "\n";
}

/** What Claude Code gets as its system prompt, as a block at the top of the message instead. */
function briefing(turn: CliTurn, first: boolean, notes: string[]): string {
  const rules = first
    ? [turn.persona, callOf(turn.store, turn.run) ? CALL_RULE : "", SKILLS_RULE, SAVED_SKILLS_RULE, skillsPrompt(turn.store, turn.bot), VOICE_MEMO_RULE, PDF_RULE, VIDEO_RULE, SLIDES_RULE, PAGES_RULE, CONNECTOR_RULE, GENUI_RULE, SOURCES_RULE, UNTRUSTED_RULE, ROUTINES_RULE, isMain(turn.store, turn.bot) ? CREATE_BOT_RULE + "\n" + TEAM_RULE + "\n" + TEAM_SETUP_RULE : createRule(turn.store, turn.bot), ...notes, MEMORY_RULES]
    : [callOf(turn.store, turn.run) ? CALL_RULE : "", ...notes];
  // Turned on or off between messages: said every turn, not only at the start of the session.
  rules.push(directRule(turn.store.settings()));
  const text = [...rules, timeNote(turn.store), turn.context.rules, memoryPrompt(turn.store, turn.bot.id)].filter(Boolean).join("\n\n");
  return `<bots_instructions>\n${text}\n</bots_instructions>\n\n`;
}

/** A TOML value for codex -c (inline tables and arrays; strings JSON-quoted, which TOML accepts). */
export function toml(v: unknown): string {
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(toml).join(", ")}]`;
  if (v && typeof v === "object") return `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)} = ${toml(x)}`).join(", ")} }`;
  return String(v);
}

/**
 * The computer wakes on a Bot's first browser command, not when its turn starts: a routine every 30
 * minutes kept a tester's VM on all day next to Premiere (20/10). Then its browser shows what the Bot is
 * doing (the work page), never a blank tab; while it browses, the computer counts as in use.
 */
export function onUse(screen: number, bot: Bot, onTime?: (what: string, ms: number) => void): RelayHooks {
  let started = false;
  let waking: Promise<boolean> | null = null;
  return {
    wake: () => waking ??= ensureBrowser(screen, onTime, bot.id).then((ok) => {
      if (ok && !started) { started = true; void startWork(screen, bot.name); }
      return ok;
    }).finally(() => { waking = null; }),
    used: touch,
  };
}

/** The browser on the Bot's own screen of the Bots' computer, as an MCP server (Playwright over DevTools). */
/** Codex: the browser tools that only look or move around, approved ahead (codex exec can't ask). */
export const codexBrowserApprovals = () => BROWSER_FREE.flatMap((t) => ["-c", `mcp_servers.browser.tools.${t}.approval_mode="approve"`]);

/** The browser on the Bot's own screen of the Bots' computer, as an MCP server (Playwright over DevTools).
 *  With the bridge, the computer's mouse goes where it clicks (browser-hold.ts); with `ask` too (engines that
 *  can't ask, like Codex), its clicks and typing go to the approval bridge first. */
export function browserServer(cdp: string, bridge?: { url: string; token: string; ask?: boolean }) {
  const screen = relayScreen(cdp);
  return { command: process.execPath, args: [BROWSER_HOLD, screen ? takeoverFile(screen) : "", BROWSER_MCP, ...BROWSER_FLAGS, "--cdp-endpoint", cdp],
    ...(bridge ? { env: { BOTD_BRIDGE_URL: bridge.url, BOTD_APPROVE_TOKEN: bridge.token, ...(bridge.ask ? { BOTD_BROWSER_ASK: "1" } : {}) } } : {}) };
}

/** The Bot's Claude model and effort ("opus" or "opus:max"); "Inteligente" sets only the model. */
export function claudeModelArgs(turn: { model?: string }): string[] {
  const [model, effort] = (turn.model ?? "").split(":");
  return [...(model && /^[\w.-]+$/.test(model) ? ["--model", model] : []), ...(effort && /^[a-z]+$/.test(effort) ? ["--effort", effort] : [])];
}

/** The Bot's Codex model and reasoning ("gpt-6.1-sol" or "gpt-6.1-sol:high"); "Inteligente" sets only the reasoning. */
export function codexModelArgs(turn: { model?: string; effort?: string }): string[] {
  const [model, level] = (turn.model ?? "").split(":");
  const effort = turn.effort ?? (/^[a-z]+$/.test(level ?? "") ? level : undefined);
  return [...(model && /^[\w.-]+$/.test(model) ? ["-m", model] : []), ...(effort ? ["-c", `model_reasoning_effort="${effort}"`] : [])];
}

function codexArgs(prompt: string, session: string | null, turn: CliTurn, token: string, computer = false, cdp = "") {
  const botd = botdServer(turn, token, computer);
  const apps = appsServer(turn, token);
  const mcp: string[] = [];
  const add = (name: string, cfg: Record<string, unknown>) => { for (const [k, v] of Object.entries(cfg)) if (v !== undefined) mcp.push("-c", `mcp_servers.${name}.${k}=${toml(v)}`); };
  // The Bots' tools ask on their own approval cards (approval-bridge.ts). Codex also held the ones it
  // reads as writes for its own approval, which "codex exec" (approval_policy never) can't ask: creating
  // or renaming a Bot was refused before any card (Pessoa5, 24/10). An older Codex ignores the key.
  add("botd", { command: botd.command, args: botd.args, env: botd.env, tool_timeout_sec: 900, default_tools_approval_mode: "approve" });
  if (computer) {
    // Codex gives an MCP server 10 s to start; the browser's (node, Playwright) can take longer on a busy Mac.
    // Codex holds an MCP tool that isn't read-only for its own approval, which "codex exec" can't ask: every
    // navigate (Pessoa4, 28/10), then every click (Pessoa4, 29/10) was refused. So Codex approves them all, and the
    // clicks and typing ask the bridge from browser-hold instead, where the safety floor sees them as for Claude.
    add("browser", { ...browserServer(cdp, { url: turn.bridge.url, token, ask: true }), tool_timeout_sec: 900, startup_timeout_sec: 60, default_tools_approval_mode: "approve" });
    mcp.push(...codexBrowserApprovals());
  }
  // The apps ask on the approval card themselves (apps-mcp.ts); starting them all can take a while (npx).
  if (apps) add("apps", { command: apps.command, args: apps.args, env: apps.env, tool_timeout_sec: 900, startup_timeout_sec: 120, default_tools_approval_mode: "approve" });
  const args = [
    "exec", "--json", "--skip-git-repo-check", "--sandbox", "workspace-write", "-C", turn.workspace,
    "-c", `web_search="live"`, ...mcp, ...codexModelArgs(turn),
    ...(session ? ["resume", session] : []),
    briefing(turn, !session, [botd.note, apps?.note ?? ""]) + prompt,
  ];
  const parse = (o: any): Ev[] => {
    if (o.type === "thread.started" && o.thread_id) return [{ t: "session", id: o.thread_id }];
    const item = o.item ?? {};
    if (item.type === "todo_list" && /^item\.(started|updated|completed)$/.test(o.type)) {
      const steps = stepsFromCodex(item);
      return steps ? [{ t: "plan", steps }] : [];
    }
    if (o.type === "item.started") {
      if (item.type === "command_execution") return [{ t: "break", tool: "bash", input: { command: item.command } }];
      if (item.type === "web_search") return [{ t: "break", tool: "websearch", input: { query: item.query } }];
      if (item.type === "mcp_tool_call") return [{ t: "break", tool: String(item.tool ?? ""), input: item.arguments ?? {} }];
      if (item.type === "file_change") return [{ t: "break", tool: "edit" }];
    }
    if (o.type === "item.completed" && item.type === "agent_message" && item.text) return [{ t: "text", text: item.text }, { t: "break" }];
    // What went wrong with a tool or a server goes to the log: a Codex Bot never reached the browser and nothing said why (Pessoa4, 28/10).
    if (o.type === "item.completed" && item.type === "mcp_tool_call" && (item.status === "failed" || item.error)) {
      console.error(`codex: ${item.server ?? "?"}.${item.tool ?? "?"} failed: ${String(item.error?.message ?? item.error ?? item.result ?? "").slice(0, 300)}`);
    }
    if (o.type === "error" || item.type === "error") console.error(`codex: ${String(o.message ?? item.message ?? "").slice(0, 300)}`);
    if (o.type === "turn.completed" && o.usage) {
      return [{ t: "usage", input: o.usage.input_tokens ?? 0, output: o.usage.output_tokens ?? 0, cached: o.usage.cached_input_tokens ?? 0 }];
    }
    if (o.type === "turn.failed") return [{ t: "error", message: codexError(String(o.error?.message ?? "Codex failed")) }];
    return [];
  };
  return { args, parse, env: { CODEX_HOME: codexHome() } };
}

const CLAUDE_SIGNED_OUT = /not logged in|please run \/login|invalid api key|oauth token (has )?expired/i;
const CLAUDE_SIGN_IN = `O Claude Code deste ${HOST} ainda não está conectado a uma conta do Claude. No ${HOST}, abra Preparar este ${HOST} → Cérebro → Claude e toque em Entrar no Claude (ou escreva /login aqui).`;

/** Codex's sign-in problems, in the app's words. */
function codexError(message: string): string {
  if (/401|unauthori|not logged|login/i.test(message)) return "O Codex do Bots não está conectado à sua conta do ChatGPT. Em Ajustes → Motores, toque em Entrar no Codex.";
  if (/usage limit|rate limit|quota|plan/i.test(message)) return `O Codex recusou: ${message}`;
  return message;
}

/** MCP servers in your own OpenCode config, so they can be switched off for Bots. */
function opencodeUserServers(): string[] {
  for (const f of ["opencode.jsonc", "opencode.json", "config.json"]) {
    const path = join(homedir(), ".config", "opencode", f);
    if (!existsSync(path)) continue;
    try {
      const text = readFileSync(path, "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1");
      return Object.keys((JSON.parse(text) as { mcp?: Record<string, unknown> }).mcp ?? {});
    } catch { return []; }
  }
  return [];
}

/**
 * How a turn runs on this OpenCode. Version 2 dropped --pure and --dir (the folder is the working
 * directory, which is the workspace already) and goes through a shared background service unless
 * --standalone, a service that wouldn't read this turn's own config (OPENCODE_CONFIG: the Bots' tools).
 * With the old flags every turn failed, "Unrecognized flag: --pure" (Pessoa7's Bots in the cloud, 21/10).
 */
export function opencodeRunFlags(version: string, dir: string): string[] {
  const major = Number(/(\d+)\.\d+/.exec(version)?.[1] ?? 0);
  return major >= 2 ? ["--standalone"] : ["--pure", "--dir", dir];
}
/** `opencode --version`, asked again when the program changes (an update in the app replaces it). */
const opencodeVersions = new Map<string, string>();
function opencodeVersion(): string {
  const bin = cliPath("opencode");
  if (!bin) return "";
  let stamp = bin;
  try { stamp += ":" + statSync(bin).mtimeMs; } catch { /* asked every time then */ }
  if (!opencodeVersions.has(stamp)) {
    let v = "";
    try { v = execFileSync(bin, ["--version"], { encoding: "utf8", timeout: 15_000, shell: IS_WINDOWS, windowsHide: true }); } catch { /* old flags */ }
    opencodeVersions.set(stamp, v);
  }
  return opencodeVersions.get(stamp)!;
}

/** The same choice inside the computer, in sh: `opencode run <flags> "$@"` by the major version there. */
export const OPENCODE_VM_RUN = 'oc="$HOME/.opencode/bin/opencode"; v=$("$oc" --version 2>/dev/null | sed -n \'s/[^0-9]*\\([0-9][0-9]*\\)\\..*/\\1/p\' | head -n 1); ' +
  'if [ "${v:-0}" -ge 2 ]; then f="--standalone"; else f="--pure --dir /workspace"; fi; exec "$oc" run $f "$@"';

function opencodeArgs(prompt: string, session: string | null, turn: CliTurn, token: string, computer = false, cdp = "") {
  const botd = botdServer(turn, token, computer);
  const apps = appsServer(turn, token);
  const mcp: Record<string, unknown> = {};
  // Your own servers stay yours: off here (hundreds of tools each turn would drown the Bot).
  for (const name of opencodeUserServers()) mcp[name] = { enabled: false };
  mcp.botd = { type: "local", command: [botd.command, ...botd.args], environment: botd.env, enabled: true };
  if (computer) { const b = browserServer(cdp, { url: turn.bridge.url, token }); mcp.browser = { type: "local", command: [b.command, ...b.args], ...(b.env ? { environment: b.env } : {}), enabled: true }; }
  if (apps) mcp.apps = { type: "local", command: [apps.command, ...apps.args], environment: apps.env, enabled: true, timeout: 120_000 };
  const dir = join(turn.workspace, "..", ".botd");
  mkdirSync(dir, { recursive: true });
  const config = join(dir, `opencode-${turn.run.id}.json`);
  writeFileSync(config, JSON.stringify({
    $schema: "https://opencode.ai/config.json", mcp,
    permission: { edit: "allow", webfetch: "allow", bash: "deny", external_directory: "deny" },
  }), { mode: 0o600 });
  const args = ["run", "--format", "json", ...opencodeRunFlags(opencodeVersion(), turn.workspace), ...(turn.model ? ["--model", turn.model] : []), ...(session ? ["--session", session] : []), briefing(turn, !session, [botd.note, apps?.note ?? ""]) + prompt];
  const parse = opencodeParse();
  return { args, parse, env: { OPENCODE_CONFIG: config } };
}

/** OpenCode's JSON events, the same on the Mac and in the computer. */
function opencodeParse() {
  let sent = false;
  return (o: any): Ev[] => {
    const out: Ev[] = [];
    if (!sent && o.sessionID) { sent = true; out.push({ t: "session", id: o.sessionID }); }
    const part = o.part ?? {};
    if (o.type === "text" && part.text && !part.synthetic) out.push({ t: "text", text: part.text }, { t: "break" });
    if (o.type === "tool_use") {
      const state = part.state ?? {};
      if (state.status === "error" && /denied|permission|not allowed|rejected/i.test(String(state.error ?? ""))) out.push({ t: "blocked", what: "rodar comandos no terminal" });
      else out.push({ t: "break", tool: String(part.tool ?? ""), input: state.input ?? {} });
    }
    if (o.type === "error") out.push({ t: "error", message: String(o.error?.data?.message ?? o.error?.message ?? o.error?.name ?? "OpenCode failed") });
    return out;
  };
}
/**
 * OpenCode inside the Bots' computer, with a free model: the terminal is open (it's the Bots' own
 * Linux), the folder is /workspace (the same files as on the Mac), and the Bots' tools reach botd
 * over HTTP at VM_HOST_ADDRESS (host.lima.internal on Lima, localhost on WSL: the VM's way to 127.0.0.1 here).
 */
function opencodeVmArgs(prompt: string, session: string | null, turn: CliTurn, token: string) {
  const google = googleConnection(turn.store, undefined, turn.bot.id);
  const port = new URL(turn.bridge.url).port;
  const mcp: Record<string, unknown> = {
    botd: { type: "remote", url: `http://${VM_HOST_ADDRESS}:${port}/mcp`, headers: { Authorization: `Bearer ${token}` }, enabled: true },
  };
  // The connected apps through this Mac (/apps-mcp): the ones that ask too, and the ones that run here (npx).
  // Only the free web ones came before, so a Bot here never saw n8n or the browser that ask (a tester, 29/10).
  const apps = connectorSetup(turn.store, undefined, turn.bot.id, turn.run.conversation_id);
  if (Object.keys(apps.servers).length) mcp.apps = { type: "remote", url: `http://${VM_HOST_ADDRESS}:${port}/apps-mcp`, headers: { Authorization: `Bearer ${token}` }, enabled: true, timeout: 120_000 };
  // Passed inline (OPENCODE_CONFIG_CONTENT): a config file in the shared folder makes OpenCode hang there.
  const config = JSON.stringify({
    $schema: "https://opencode.ai/config.json", mcp,
    permission: { edit: "allow", webfetch: "allow", bash: "allow", external_directory: "allow" },
  });
  const where = "You are working on the Bots' own Linux computer (Debian, with a browser, git, python3, node). Your folder is /workspace: " +
    `the user sees its files on their ${HOST}. You may run any command here; nothing you do touches the user's ${HOST}.`;
  const googleNote = google ? `Google is connected (${googleServices(turn.store, turn.bot.id).join(", ")}) through the gmail_*, calendar_* and drive_* tools. Gmail: e-mail goes through propose_draft (the user approves and sends on the card). ${googleAccountsNote(turn.store, turn.bot.id)}` : "";
  const text = briefing(turn, !session, [where, googleNote, appsNote(turn, "apps")]) + prompt;
  const { args } = vmCommand(["env", `OPENCODE_CONFIG_CONTENT=${config}`,
    // The computer installs the newest OpenCode: its flags are picked there, by its version (opencodeRunFlags).
    "sh", "-c", OPENCODE_VM_RUN, "opencode",
    "--format", "json", "-m", VM_OPENCODE_MODEL, ...(session ? ["--session", session] : []), text], "/workspace")!;
  return { args, parse: opencodeParse() };
}

/**
 * Antigravity reads the MCP servers of the folder it works in (.agents/mcp_config.json): the Bots
 * workspace lists "bots" (the Bots' tools) and "bots_browser" (the browser on the Bot's own screen),
 * both started with this turn's environment and empty outside a Bot's turn. Antigravity asks before
 * any MCP tool unless the user allowed these two in ~/.gemini/antigravity-cli/settings.json
 * (mcp(bots/*), mcp(bots_browser/*)); until then the Bot acts by text commands (/lembrar…).
 */
export function agyToolsAllowed(file = join(homedir(), ".gemini", "antigravity-cli", "settings.json")): boolean {
  try {
    const allow: string[] = JSON.parse(readFileSync(file, "utf8"))?.permissions?.allow ?? [];
    return allow.includes("mcp(bots/*)") || allow.includes("mcp(*)");
  } catch { return false; }
}
function writeAgyServers(workspace: string) {
  const dir = join(workspace, ".agents");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "mcp_config.json");
  const want = JSON.stringify({ mcpServers: {
    bots: { command: process.execPath, args: [MCP_SERVER] },
    bots_browser: { command: process.execPath, args: [AGY_BROWSER] },
  } }, null, 2);
  try { if (readFileSync(file, "utf8") === want) return; } catch { /* first time */ }
  writeFileSync(file, want);
}

function agyArgs(prompt: string, session: string | null, turn: CliTurn, token: string, computer: boolean, cdp: string) {
  const tools = agyToolsAllowed();
  if (tools) writeAgyServers(turn.workspace);
  const botd = botdServer(turn, token, computer);
  // No botd tools until they're allowed: the Bot knows what it remembers from the prompt (like Grok).
  const rules = tools ? turn.context.rules : turn.context.rules.split("\n").filter((l) => !l.includes("message_bot")).join("\n");
  const files = "Files you create in your folder reach the user as cards on their own: never write file:// links or full paths, just the file's name.";
  const browserNote = computer ? "For any website, use the bots_browser tools (the browser on your own screen of the Bots' computer, with the user's shared logins), not your own browser or the user's Chrome." : "";
  const context = [session ? "" : turn.persona, files, rules, tools ? botd.note : "", browserNote, tools ? "" : TEXT_COMMANDS_RULE, timeNote(turn.store), memoryPrompt(turn.store, turn.bot.id)].filter(Boolean).join("\n\n");
  const args = ["-p", `${context}\n\n---\n\n${prompt}`, "--output-format", "stream-json", "--mode", "accept-edits", "--sandbox", ...(session ? ["--conversation", session] : []),
    ...(turn.model ? ["--model", turn.model] : [])];
  const env: Record<string, string> = tools ? { ...botd.env, ...(computer ? { BOTD_CDP: cdp, BOTD_TAKEOVER: relayScreen(cdp) ? takeoverFile(relayScreen(cdp)!) : "" } : {}) } : {};
  const parse = (o: any): Ev[] => {
    if (o.event === "init" && o.conversation_id) return [{ t: "session", id: o.conversation_id }];
    const s = o.step_update;
    if (s?.step_type === "agent_response" && s.text_delta) return [{ t: "text", text: s.text_delta }];
    if (s?.step_type === "tool" && s.state === "ACTIVE") {
      const params = Object.fromEntries(Object.entries(s.tool_info?.parameters ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
      return [{ t: "break", tool: String(s.tool_name ?? ""), input: { ...params, command: params.commandline } }];
    }
    if (o.event === "result" && o.result?.status && o.result.status !== "SUCCESS") return [{ t: "error", message: String(o.result.error ?? o.result.response ?? `Antigravity: ${o.result.status}`) }];
    return [];
  };
  return { args, parse, env };
}

// ── shared ──────────────────────────────────────────────────

/** Turns that can take more words while they work (Claude Code with its input open): run → how to tell it. */
const liveTurns = new Map<string, (text: string) => boolean>();

/** Your message into a Bot's turn that's still working, as if you'd said it right then. False when that
 *  turn can't take it (another engine, or it's already ending): then it stops to read you, as before. */
export function tellRunning(runId: string, text: string): boolean {
  return liveTurns.get(runId)?.(text) ?? false;
}

const userLine = (text: string) => JSON.stringify({ type: "user", message: { role: "user", content: text } }) + "\n";

function stream(bin: string, args: string[], cwd: string, parse: (o: any) => Ev[], turn: CliTurn, env: Record<string, string> = {}, stdin?: string, tag = "",
                ready?: { child: ReturnType<typeof spawnProgram>; chunks: Buffer[]; say: string }, live?: string): Promise<void> {
  const { store, run, bot } = turn;
  return new Promise((resolve, reject) => {
    const spawnedAt = Date.now();
    let firstOutput = false;
    // Started ahead (a call): it's been waiting with its input open; the words go in as one message.
    const child = ready?.child ?? spawnProgram(bin, args, { cwd, env: cleanEnv(env), stdio: [stdin === undefined && live === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
    if (ready) child.stdout!.removeAllListeners("data");   // what it said while waiting is in ready.chunks
    if (stdin !== undefined && !ready) { child.stdin!.on("error", () => {}); child.stdin!.end(stdin); }
    // A CLI that ignores the polite stop is ended 10 s later: otherwise its run and its "Digitando…" stayed forever.
    turn.signal.addEventListener("abort", () => { killTree(child); setTimeout(() => killTree(child, "SIGKILL"), 10_000).unref(); }, { once: true });

    let current: Message | null = null, buffer = "", lastFlush = 0, failure: string | null = null, blocked: string | null = null;
    let tail: ReturnType<typeof setTimeout> | null = null;
    // A tool held by the Mac's question about Documentos (or Mesa, Transferências): the chat says so (folder-access.ts).
    const folders = new FolderWatch(store, run, bot.id);
    let lastInput: unknown = null;
    let saidSomething = false, acked = false;
    let stderr = "", pending = "";
    // On a call the reply starts with a tone mark ("[tom: acolhedor]", voice.ts): the voice gets it,
    // kept on the message (payload.tone); the chat never shows it.
    let toned = false;
    const flush = (final: boolean) => {
      if (final && tail) { clearTimeout(tail); tail = null; }
      if (!current) return;
      const t = splitTone(buffer);
      if (t.waiting && !final) return;   // "[to…": maybe a mark still being written
      const tone = t.tone && !toned ? { payload: { ...(store.get("messages", current.id)?.payload ?? {}), tone: t.tone } } : {};
      if (t.tone) toned = true;
      // Finished, it takes the time it was ready: it started as "Digitando…" when the Bot began, and kept that
      // place, above what others said meanwhile; the answer came in up there (Alex, 22/10).
      store.update("messages", current.id, { body: t.body, status: final ? "done" : "streaming", ...(final ? { created_at: new Date().toISOString() } : {}), ...tone } as never);
      lastFlush = Date.now();
    };
    // In a group a Bot can stay quiet (SILENT); its bubble appears only once the text can't be that.
    const close = () => {
      buffer = dropSilent(buffer);
      const said = splitTone(buffer).body.trim();
      if (current) { if (said && said !== SILENT) flush(true); else store.remove("messages", current.id); }
      toned = false;
      current = null; buffer = "";
    };
    const direct = !!store.settings().direct_mode && !callOf(store, run);
    const quiet = !!run.routine_id || isOfferRun(store, run);
    // Modo direto: words not shown yet. After a step they wait in case nothing follows (then they were the
    // result); between messages with no step (Codex, OpenCode) they pile up until a step proves them narration.
    let held = "", heldStep = false;
    const handle = (ev: Ev) => {
      if (ev.t === "text") {
        if (ev.text.trim() && heldStep) { held = ""; heldStep = false; }
        buffer += ev.text;
        if (buffer.trim() && !maybeSilent(buffer)) saidSomething = true;
        if (!current && maybeSilent(buffer)) return;
        current ??= store.insert("messages", {
          conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "text",
          body: "", payload: {}, status: "streaming", client_id: null,
        } as never) as Message;
        if (Date.now() - lastFlush > STREAM_FLUSH_MS) flush(false);
        // The tail of a burst (the last few letters before the engine goes quiet to think or run a
        // tool) is written shortly after too: it used to wait for the next event, leaving "T▍" on screen.
        else if (!tail) tail = setTimeout(() => { tail = null; if (current?.status !== "done") flush(false); }, STREAM_FLUSH_MS * 2);
      } else if (ev.t === "break") {
        lastInput = ev.input;
        if (ev.tool) noteCall(run.id, ev.tool, ev.input ?? {});
        noteWritten(run.id, ev.input, turn.workspace);
        // Starting real work without a word to the user yet: say what's happening first, like
        // the original ("Vou pesquisar isso agora."), so the chat isn't silent for a minute.
        if (!saidSomething && !acked && ev.tool && !quiet && !direct) {   // a routine (and the day's offer) works quietly ("Deixa eu ver os arquivos." every 30 min, Pessoa1)
          const line = ackFor(ev.tool, ev.input);
          if (line) {
            acked = true;
            store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "text",
              body: line, payload: { ack: true }, status: "done", client_id: null } as never);
          }
        }
        if (ev.tool) {
          // Its page, for the picture's tab (screenshot.ts).
          if (/browser_navigate$/.test(ev.tool) && typeof ev.input?.url === "string") lastPage.set(bot.id, ev.input.url);
          const step = stepLabel(ev.tool, ev.input);
          recordStep(store, run, bot, step, nowLabel(ev.tool, ev.input));
          // What it wrote before this step, as the narrator's context (in modo direto it stays out of the chat).
          const words = splitTone(dropSilent(buffer)).body.trim();
          if (words && words !== SILENT) heardBefore(run.id, words);
          if (!quiet && !callOf(store, run)) narrate(store, run, bot, turn.narrate);
          const on = heldScreen(bot.id);
          if (on !== null) noteWork(on, bot.name, step);
        }
        // Modo direto: what it wrote before a step was narration, not the result; it stays out of the chat.
        if (direct) {
          // Kept aside: when nothing comes after it (it said "Pronto" and then shared the file), it was the result.
          // Codex and OpenCode end each message with a break of no step: "Vou mandar as DMs." stayed in the chat
          // (Theo, Alex 26/10). Those wait too, joined, and a step after them drops them.
          const said = splitTone(dropSilent(buffer)).body.trim();
          const kept = said && said !== SILENT ? said : "";
          if (ev.tool) { held = kept; heldStep = true; }
          else if (kept) { held = held ? `${held}\n\n${kept}` : kept; heldStep = false; }
          if (current) store.remove("messages", current.id);
          current = null; buffer = ""; toned = false;
        }
        else close();
      }
      else if (ev.t === "session") store.update("runs", run.id, { engine_session: tag + ev.id });
      else if (ev.t === "blocked") blocked = ev.what;
      else if (ev.t === "error") failure = ev.message;
      else if (ev.t === "tool_start") { toolStarted(run.id, ev.id, ev.tool); folders.started(ev.id, lastInput); if (/browser|computer_shell|screenshot|takeover/.test(ev.tool)) computerUsers.set(bot.id, Date.now()); }
      else if (ev.t === "tool_end") { toolEnded(run.id, ev.id); folders.ended(ev.id); }
      else if (ev.t === "plan") showPlan(store, run, bot, ev.steps);
      else if (ev.t === "context") contextOf.set(run.id, Math.max(contextOf.get(run.id) ?? 0, ev.tokens));
      else if (ev.t === "usage") {
        const model = turn.model || (turn.cli === "codex" ? "gpt-5" : turn.cli === "claude" ? "sonnet" : String(turn.cli));
        addUsage(store, run.id, { input: ev.input, output: ev.output, costUsd: ev.costUsd ?? estimateCostUsd(model, ev.input, ev.output, ev.cached) });
      }
    };

    child.stdout!.on("data", (chunk: Buffer) => {
      if (!firstOutput) { firstOutput = true; addSpan(run.id, "engine.first_output", Date.now() - spawnedAt); }
      pending += chunk.toString();
      let nl: number;
      while ((nl = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, nl).trim(); pending = pending.slice(nl + 1);
        if (!line) continue;
        try {
          const o = JSON.parse(line);
          if (o?.type === "result") endLive();
          for (const ev of parse(o)) handle(ev);
        } catch { /* non-JSON noise */ }
      }
    });
    child.stderr!.on("data", (c: Buffer) => {
      stderr = (stderr + c.toString()).slice(-2000);
      // An app server the engine couldn't start or list (Codex's "MCP client for `apps` failed…"): into botd's log, the one
      // place a tester can send, since the turn itself goes on without those tools (n8n on Windows, Pessoa3 30/10).
      for (const line of c.toString().split("\n")) if (/mcp/i.test(line) && /fail|error|timed out|timeout/i.test(line) && !/127\.0\.0\.1:\d+\/mcp\)/.test(line)) console.error(`${turn.cli}: ${line.trim().slice(0, 400)}`);
    });
    child.on("error", (e) => reject(e));
    // Live: the words go in now and the input stays open; what you send meanwhile is read at its next step.
    // Its answer (the "result") closes the input, so it ends; from then on your words start a new turn.
    let open = live !== undefined;
    const endLive = () => { if (!open) return; open = false; liveTurns.delete(run.id); child.stdin!.end(); };
    if (live !== undefined) {
      child.stdin!.on("error", () => {});
      child.stdin!.write(userLine(live));
      liveTurns.set(run.id, (text) => {
        if (!open || turn.signal.aborted) return false;
        // What it was writing ends here: its next words come after yours in the chat.
        close();
        child.stdin!.write(userLine(text));
        return true;
      });
    }
    if (ready) {
      // What it printed while waiting (its start), then the words; closing the input ends it after this turn.
      firstOutput = true;   // its start isn't the answer: the first output is timed from the words
      for (const c of ready.chunks.splice(0)) child.stdout!.emit("data", c);
      firstOutput = false;
      child.stdin!.end(JSON.stringify({ type: "user", message: { role: "user", content: ready.say } }) + "\n");
    }
    child.on("close", (code, sig) => {
      folders.close();
      open = false; liveTurns.delete(run.id);
      addSpan(run.id, "engine.turn", Date.now() - spawnedAt);
      close();
      // Modo direto: the turn ended on a step, so its last words before it were the result.
      if (direct && held) store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: held, payload: {}, status: "done", client_id: null } as never);
      exits.set(run.id, sig ? `encerrado pelo sistema (${sig}${sig === "SIGKILL" ? ", código 137" : ""})` : `saiu com código ${code}`);
      if (blocked) {
        store.insert("messages", {
          conversation_id: run.conversation_id, author_kind: "system", author_bot_id: null, kind: "status",
          body: `Este Bot usa o ${turn.cli === "opencode-vm" ? "OpenCode" : CLI[turn.cli].label}, que não pode ${blocked} por aqui. Para isso, troque o motor dele para Claude Code nos detalhes.`,
          payload: {}, status: "done", client_id: null,
        } as never);
      }
      if (turn.signal.aborted) return reject(new Error("cancelled"));
      if (failure) return reject(new Error(failure));
      if (sig) return reject(new Error(`killed by ${sig}${sig === "SIGKILL" ? " (exit 137)" : ""}${stderr.trim() ? ": " + stderr.trim().split("\n").slice(-2).join(" ") : ""}`));
      if (code !== 0) return reject(new Error(stderr.trim().split("\n").slice(-3).join(" ") || `exited with ${code}`));
      resolve();
    });
  });
}

type Snap = Map<string, number> & { truncated?: boolean };

/**
 * The workspace's files and when each changed, to see what a turn made. Without blocking botd (it read
 * every folder synchronously, and the other Bots and the app waited), deeper and wider than before (it
 * stopped at 4 levels and 5000 files without a word: what a Bot wrote further in never became a card,
 * Pessoa1 22/10). Past the limits it says so in the log, and what the Bot's own tools wrote still counts.
 */
export const SNAPSHOT_LIMITS = { depth: 8, files: 20_000 };
async function snapshot(dir: string): Promise<Snap> {
  const out: Snap = new Map();
  let truncated = false;
  const walk = async (d: string, depth: number): Promise<void> => {
    if (depth > SNAPSHOT_LIMITS.depth) { truncated = true; return; }
    let entries: import("node:fs").Dirent[];
    try { entries = await readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.size >= SNAPSHOT_LIMITS.files) { truncated = true; return; }
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p, depth + 1);
      else if (e.isFile()) { const st = await stat(p).catch(() => null); if (st) out.set(p, st.mtimeMs); }
    }
  };
  await walk(dir, 0);
  if (truncated) console.log(`workspace ${dir}: more than ${SNAPSHOT_LIMITS.files} files or ${SNAPSHOT_LIMITS.depth} levels; files past that only become cards when the Bot's own tools wrote them`);
  out.truncated = truncated;
  return out;
}

function safeList(d: string) { try { return readdirSync(d); } catch { return []; } }

// Every Bot works in the same folder, so "what changed during this turn" can be another Bot's work
// (Orion's .md showed up in Claudin's chat). Each turn notes the files its own tools wrote; when
// another Bot worked at the same time, only those count.
type Writer = { botId: string; written: Set<string>; overlapped: boolean };
const live = new Map<string, Writer>();
function startWriting(run: Run): Writer {
  const me: Writer = { botId: run.bot_id, written: new Set(), overlapped: false };
  for (const w of live.values()) if (w.botId !== run.bot_id) { w.overlapped = true; me.overlapped = true; }
  live.set(run.id, me);
  return me;
}
function noteWritten(runId: string, input: Record<string, unknown> | undefined, workspace: string) {
  const w = live.get(runId);
  if (!w || !input) return;
  for (const key of ["file_path", "path", "notebook_path", "filePath", "target_file"]) {
    const v = input[key];
    if (typeof v === "string" && v) w.written.add(resolve(workspace, v)); // resolve also turns C:/x into C:\\x on Windows
  }
}

/** Files the CLI created or changed in the workspace become file cards (and Library rows). */
/** "Pastas liberadas" that exist on this computer. */
function releasedFolders(store: DataLayer): string[] {
  return (store.settings().auto_review_rules?.folders ?? []).map((f) => f.replace(/\/+$/, "")).filter((f) => f.startsWith("/") && existsSync(f));
}

/** Versions bigger than this aren't copied: their card opens the file as it is now. */
const VERSION_MAX_BYTES = 50 * 1024 * 1024;
/** A copy of this version of a shared file (the Bot may rewrite the original later). */
export function keepVersion(path: string, size: number, dir: string): string {
  if (size > VERSION_MAX_BYTES) return path;
  try {
    // Its own folder, so the copy keeps the file's name (that's what an app shows when it opens it).
    const folder = join(dir, randomUUID());
    mkdirSync(folder, { recursive: true });
    const copy = join(folder, basename(path));
    // A page takes its pictures, styles and fonts along: next to the copy there's nothing (html-bundle.ts).
    if (/\.html?$/i.test(path)) writeFileSync(copy, selfContainedHtml(readFileSync(path, "utf8"), dirname(path)));
    else copyFileSync(path, copy);
    return copy;
  } catch { return path; }
}

/** What a Bot keeps for itself (notes, lists, state: "radar/lista.md" rewritten every run): it stays in
 *  its folder instead of landing in the chat as "Versão 5" (Alex, 20/10: "não sou muito fã dessas
 *  entregas em .md"), unless the Bot says it sent that file. Reports go as PDF (PDF_RULE). */
// Code and its supporting files (a page's CSS and JS, a script) are work too: a card only when the Bot says it made them.
export const WORKING_FILE = /\.(md|markdown|txt|json|jsonl|log|ya?ml|css|scss|js|mjs|cjs|jsx|ts|tsx|map|py|sh|toml|lock)$/i;

/** Skills and tools a Bot installs or keeps (habilidades/…, .claude/…, node_modules/…): its own kit, never cards.
 *  Installing skills sent every file of them to the chat, examples and scripts included (Alex, 22/10). */
export function toolingPath(workspace: string, path: string): boolean {
  return relative(workspace, path).split(sep).slice(0, -1).some((d) => /^(habilidades|skills|\.claude|\.agents|\.codex|\.cursor|node_modules|\.git|\.venv|venv|__pycache__|vendor)$/i.test(d));
}

async function shareNewFiles(turn: CliTurn, before: Snap, mine?: Writer, startedAt = 0) {
  const { store, run, bot, workspace } = turn;
  const after = await snapshot(workspace);
  // What this turn's own tools wrote, also past the snapshot's limits.
  for (const p of mine?.written ?? []) {
    if (after.has(p) || !isInside(workspace, p)) continue;
    const st = statSync(p, { throwIfNoEntry: false });
    if (st?.isFile() && st.mtimeMs >= startedAt - 1000) after.set(p, st.mtimeMs);
  }
  const othersWrote = (p: string) => [...live.entries()].some(([id, w]) => id !== run.id && w.written.has(p));
  const promised = new Set(store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_bot_id === bot.id
    && m.kind === "text" && Date.parse(m.created_at) >= startedAt - 1000).flatMap((m) => promisedFiles(m.body)));
  // Screenshots this turn already showed inside a replies card (propose_replies): not again as files.
  const carded = new Set(store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_bot_id === bot.id
    && m.kind === "widget" && Date.parse(m.created_at) >= startedAt - 1000).flatMap((m) => (m.payload?.pictures as string[] | undefined) ?? []));
  const inACard = (p: string) => { if (!carded.size) return false; try { return carded.has(realpathSync(p)); } catch { return carded.has(p); } };
  const changed = [...after].filter(([p, m]) => before.get(p) !== m).map(([p]) => p)
    .filter((p) => mine?.written.has(p) || (!mine?.overlapped && !othersWrote(p)))
    .filter((p) => !WORKING_FILE.test(p) || promised.has(basename(p)))
    .filter((p) => !toolingPath(workspace, p))
    .filter((p) => !sourceOfPdf(p, after))
    .filter((p) => !inACard(p));
  const shared = new Set(changed);
  for (const path of changed.filter((p) => !pictureOfPage(p, shared)).slice(0, MAX_FILE_CARDS)) shareFile(turn, path);
  if (after.truncated) warnBigWorkspace(turn);
}

/** Past the snapshot's limits only what the Bot's own tools wrote becomes a card; a script's output deep
 *  in a huge folder doesn't. Said once per conversation, so nobody waits for a file that won't show up
 *  (painel de ideias, 26/10). */
const warnedBig = new Set<string>();
function warnBigWorkspace({ store, run }: CliTurn) {
  if (warnedBig.has(run.conversation_id)) return;
  warnedBig.add(run.conversation_id);
  store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "system", author_bot_id: null, kind: "status",
    body: `A pasta de trabalho deste Bot passou de ${SNAPSHOT_LIMITS.files.toLocaleString("pt-BR")} arquivos ou ${SNAPSHOT_LIMITS.depth} níveis de pastas. O que ele mesmo escreve continua chegando aqui, mas um arquivo criado por um programa lá no fundo pode não aparecer. Se faltar algum, peça pelo nome.`,
    payload: {}, status: "done", client_id: null,
  } as never);
}

/** A picture of a page shared in the same turn (previa.png next to previa.html or .pdf): the page's own
 *  card already shows it, so the chat got the same thing twice (Alex, 22/10). */
export function pictureOfPage(path: string, shared: Set<string>): boolean {
  const ext = extname(path).toLowerCase();
  if (![".png", ".jpg", ".jpeg", ".webp"].includes(ext)) return false;
  const stem = path.slice(0, -ext.length);
  return [".html", ".htm", ".pdf"].some((e) => shared.has(stem + e));
}

/** What a PDF was made from (relatorio.html or .md next to relatorio.pdf): the PDF is the delivery, so
 *  the source stays in the folder. Both used to land in the chat with the same content (Theo, 22/10). */
export function sourceOfPdf(path: string, folder: Map<string, unknown>): boolean {
  const ext = extname(path).toLowerCase();
  if (![".html", ".htm", ".md", ".markdown", ".txt", ".docx", ".typ", ".tex"].includes(ext)) return false;
  return folder.has(path.slice(0, -ext.length) + ".pdf");
}

/** One file of the Bot's folder as a card in the chat (and a Library row). */
function shareFile(turn: CliTurn, path: string) {
  const { store, run, bot, workspace } = turn;
  {
    const st = statSync(path, { throwIfNoEntry: false });
    if (!st) return;
    if (store.all("files").some((f) => f.local_path === path)) return; // already shared (e.g. share_screenshot)
    const rel = relative(workspace, path).split(sep).join("/"); // the same name on every device
    const name = rel.includes("/") ? rel : basename(path);
    // The same file again (the Bot revised it): a new version. Each version keeps its own copy, so
    // the card of version 1 still opens version 1 after the Bot rewrites the file.
    const version = store.all("files").filter((f) => f.conversation_id === run.conversation_id && f.origin === "bot_output" && f.name === name).length + 1;
    const kept = keepVersion(path, st.size, join(workspace, "..", ".botd", "versions"));
    const msg = store.insert("messages", {
      conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "file", body: name,
      payload: {}, status: "done", client_id: null,
    } as never);
    const file = store.insert("files", {
      bot_id: bot.id, conversation_id: run.conversation_id, message_id: msg.id, origin: "bot_output", name,
      mime: MIME[extname(path).toLowerCase()] ?? "application/octet-stream", size_bytes: st.size, local_path: kept,
    } as never);
    store.update("messages", msg.id, { payload: { file_id: file.id, name, size_bytes: st.size, mime: file.mime, version } });
  }
}

// ── files the Bot said it sent ──────────────────────────────

const FILE_NAME = /(?<![\p{L}\p{N}_./-])([\p{L}\p{N}_][\p{L}\p{N}_.()-]{0,80}?\.(?:xlsx|xls|csv|pdf|docx|doc|pptx|ppt|png|jpe?g|txt|md|zip|json|html|mp3|mp4|mov|svg|py|ts|js))(?![\p{L}\p{N}])/giu;
// Said as delivered here ("já está no card", "segue em anexo", "criei X"), not merely mentioned.
const SAYS_SENT = /(est[áa]|estão|ficou|ficaram|já está|vai)\s+(dispon[ií]vel\s+)?(no|num|neste)\s+card|dispon[ií]ve(l|is)\s+(no|para|pra)\s+(card|voc[êe]|baixar)|segue(m)?\s+(em\s+)?anexo|em anexo|anexei|aqui est[áa]o?\s+o?s?\s*arquivo|\b(criei|gerei|salvei|exportei)\b/i;
// …and not a reply explaining that it couldn't ("o card não aceita", "não consegui anexar").
const SAYS_NOT = /n[ãa]o\s+(aceita|coube|cabe|consegui|consigo|posso|deu|foi poss[ií]vel)|grande demais|acima do limite/i;

/** File names a reply says it delivered ("o arquivo pacientes.xlsx já está no card"). Only the names in
 *  the sentence that says so: "li o roteiro.md e criei o resumo.pdf" promises resumo.pdf, and a file only
 *  mentioned elsewhere in the answer isn't one it owes (Pessoa1, 19/10: a false "não chegou"). */
export function promisedFiles(text: string): string[] {
  const names: string[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+(?=[\p{Lu}\d*-])|\n+/u)) {
    if (!SAYS_SENT.test(sentence) || SAYS_NOT.test(sentence)) continue;
    // In a sentence about several files, the one right after the verb ("criei X", "segue em anexo X")
    // or before "está no card"; reading/opening another one in the same sentence doesn't count.
    const read = /\b(li|lendo|abri|olhei|usei|baseado em|a partir d[oa]|com base n[oa]|conforme|segundo)\s+(o\s+|a\s+)?(arquivo\s+)?$/i;
    for (const m of sentence.matchAll(FILE_NAME)) {
      const before = sentence.slice(0, m.index ?? 0);
      if (read.test(before)) continue;
      if (!m[1].includes("://")) names.push(m[1].trim());
    }
  }
  return [...new Set(names)];
}

/** Where a Bot's engine may have saved a file outside its folder (a sandbox, a temp folder, the user's usual folders). */
function strayFolders(): string[] {
  const h = homedir();
  return [tmpdir(), "/tmp", "/private/tmp", join(h, ".gemini"), join(h, "Downloads"), join(h, "Desktop"), join(h, "Documents")];
}

/** The newest file with this name under a folder (a few levels down), changed since `since`. The most
 *  recently changed entries are looked at first: the file is new, and a temp folder can hold thousands. */
function findNamed(dir: string, name: string, since: number, depth = 0, budget = { left: 20_000 }): string | null {
  if (depth > 4 || budget.left <= 0) return null;
  const entries = safeList(dir)
    .filter((e) => e !== "node_modules" && e !== "Library" && e !== ".git")
    .map((e) => ({ p: join(dir, e), name: e, st: statSync(join(dir, e), { throwIfNoEntry: false }) }))
    .filter((e) => e.st)
    .sort((a, b) => b.st!.mtimeMs - a.st!.mtimeMs);
  for (const e of entries) {
    if (--budget.left <= 0) break;
    if (e.st!.isFile() && e.name === name && e.st!.mtimeMs >= since) return e.p;   // newest first: the first match is the newest here
    if (e.st!.isDirectory()) {
      const found = findNamed(e.p, name, since, depth + 1, budget);
      if (found) return found;
    }
  }
  return null;
}

/**
 * A file the Bot said it sent that didn't become a card: found where its engine left it (a sandbox
 * or temp folder), copied into the Bot's folder and shared; or, if it's nowhere, a line saying so,
 * instead of the user looking for a card that never comes.
 */
function rescuePromisedFiles(turn: CliTurn, startedAt: number, before: Snap) {
  const { store, run, bot, workspace } = turn;
  const said = store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_bot_id === bot.id && m.kind === "text"
    && Date.parse(m.created_at) >= startedAt - 1000);
  const names = [...new Set(said.flatMap((m) => promisedFiles(m.body)))].slice(0, 5);
  if (!names.length) return;
  const files = store.all("files").filter((f) => f.conversation_id === run.conversation_id);
  // …or a screenshot shown in a replies card it made this turn: delivered there.
  const carded = store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_bot_id === bot.id && m.kind === "widget"
    && Date.parse(m.created_at) >= startedAt - 1000).flatMap((m) => ((m.payload?.pictures as string[] | undefined) ?? []).map((p) => basename(p)));
  const known = new Set([...files.map((f) => basename(f.name)), ...[...before.keys()].map((p) => basename(p)), ...carded]);
  for (const name of names) {
    if (known.has(name)) continue;   // a card already (now or earlier), or a file that was already in the folder
    const inFolder = findNamed(workspace, name, startedAt - 60_000);
    const stray = inFolder ?? strayFolders().map((d) => findNamed(d, name, startedAt - 60_000)).find(Boolean) ?? null;
    if (stray) {
      let path = stray;
      if (!inFolder) {
        path = join(workspace, name);
        try { copyFileSync(stray, path); } catch { continue; }
      }
      shareFile(turn, path);
    } else if (!findNamed(workspace, name, 0)) {
      // Nowhere at all (an older copy in its folder is a file it mentioned, not one it lost).
      store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status", status: "done", client_id: null,
        body: `${bot.name} disse que mandou ${name}, mas o arquivo não chegou aqui. Peça para criar de novo.`, payload: { missing_file: name } } as never);
    }
  }
}

// ── pictures a reply presents by name ───────────────────────

const PICTURE_NAME = /(?<![\p{L}\p{N}_./-])([\p{L}\p{N}_][\p{L}\p{N}_.()-]{0,80}?\.(?:png|jpe?g|webp))(?![\p{L}\p{N}])/giu;
/** Text that ends in a folder: words (a name may have spaces) and slashes, "Clone Video/canais/thumbs/". */
const FOLDER_TEXT = /((?:[^\s/:"'`*,()]+(?: [^\s/:"'`*,()]+)*\/)+)/gu;

/** The pictures a reply names (thumb04-a.jpg) and the folders it names, each folder also without the words before it
 *  ("Estão em Clone Video/canais/" → "Clone Video/canais/", "Video/canais/"…), since the sentence runs into it. */
export function picturesNamed(text: string): { names: string[]; folders: string[] } {
  const names = [...new Set([...text.matchAll(PICTURE_NAME)].map((m) => m[1]))];
  const folders: string[] = [];
  for (const m of text.matchAll(FOLDER_TEXT)) {
    const path = m[1];
    const cut = path.indexOf("/");
    const words = path.slice(0, cut).split(" ");
    for (let i = 0; i < words.length; i++) folders.push(words.slice(i).join(" ") + path.slice(cut));
  }
  return { names, folders: [...new Set(folders)] };
}

/** Where a folder a reply names can be: in the Bot's folder, in the home folder, on a disk, or as written. */
function folderRoots(workspace: string): string[] {
  const disks = safeList("/Volumes").map((v) => join("/Volumes", v));
  return [workspace, homedir(), ...disks];
}

/**
 * Pictures a reply presents by name without sending them ("A, thumb04-a-v2.jpg: …, B, …; qual vai ao ar?", Alex,
 * 14/11: "cadê o preview delas?"): found in the folder it names (on a disk, in the home folder) or in its own folder,
 * and sent to the chat, so the choice is made looking at them. Only pictures, changed in the last day, not already in
 * this chat, at most six.
 */
function showNamedPictures(turn: CliTurn, startedAt: number) {
  const { store, run, bot, workspace } = turn;
  const said = store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_bot_id === bot.id && m.kind === "text"
    && Date.parse(m.created_at) >= startedAt - 1000);
  if (!said.length) return;
  const { names, folders } = picturesNamed(said.map((m) => m.body).join("\n"));
  if (!names.length) return;
  const here = new Set(store.all("files").filter((f) => f.conversation_id === run.conversation_id).map((f) => basename(f.name)));
  const dirs = folders.flatMap((f) => (isAbsolute(f) || f.startsWith("~") ? [f.replace(/^~/, homedir())] : folderRoots(workspace).map((r) => join(r, f))))
    .filter((d) => statSync(d, { throwIfNoEntry: false })?.isDirectory());
  const dayAgo = Date.now() - 24 * 3600_000;
  let sent = 0;
  for (const name of names) {
    if (sent >= 6 || here.has(name)) continue;
    const found = dirs.map((d) => join(d, name)).find((p) => (statSync(p, { throwIfNoEntry: false })?.mtimeMs ?? 0) >= dayAgo)
      ?? findNamed(workspace, name, dayAgo);
    if (!found) continue;
    let path = found;
    if (!isInside(workspace, found)) {
      mkdirSync(join(workspace, "imagens"), { recursive: true });
      path = join(workspace, "imagens", name);
      try { copyFileSync(found, path); } catch { continue; }
    }
    shareFile(turn, path);
    here.add(name);
    sent++;
  }
}

/** Now, in the user's time zone: routines need it to turn "amanhã às 9" into a schedule. */
export function timeNote(store: DataLayer, precise = true): string {
  const tz = store.settings().timezone;
  if (!precise) {
    const today = new Date().toLocaleString("pt-BR", { timeZone: tz, weekday: "long", year: "numeric", month: "2-digit", day: "2-digit" });
    return `The user's time zone is ${tz}; today is ${today} there. The exact time comes with each message ([Agora: …]).`;
  }
  const now = new Date().toLocaleString("pt-BR", { timeZone: tz, weekday: "long", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  return `The user's time zone is ${tz}; it is now ${now} there.`;
}

/** The time of this message, for the turn's own text (Claude Code: the system prompt keeps only the day). */
export const clockLine = (store: DataLayer) =>
  `\n\n[Agora: ${new Date().toLocaleString("pt-BR", { timeZone: store.settings().timezone, hour: "2-digit", minute: "2-digit" })}]`;

/** A site's name from its address: "www.amazon.com.br" → "Amazon", "kabum.com.br" → "KaBuM". */
const SITE_NAMES: Record<string, string> = { kabum: "KaBuM!", magazineluiza: "Magalu", mercadolivre: "Mercado Livre", youtube: "YouTube", github: "GitHub" };
export function siteName(url: string): string | null {
  try {
    const label = new URL(url).hostname.replace(/^www\./, "").split(".")[0];
    if (!label || label.length < 2) return null;
    return SITE_NAMES[label] ?? label[0].toUpperCase() + label.slice(1);
  } catch { return null; }
}

/**
 * The short line before a Bot's first piece of real work, from what it's about to do: the
 * search terms, the site it opens. Generic only when the tool says nothing useful.
 */
// ── the step by step (what the Bot did, under its answer) ───────────────────

type Live = { id: string; steps: string[]; at: number[]; started: number; now?: string;
  /** The narrator's line (narrate) and when; what the Bot last wrote before a step; one read at a time. */
  told?: string; toldAt?: number; heard?: string; asking?: boolean };
const stepsOf = new Map<string, Live>();
/** How long each step took, in ms: until the next one began (the last, until now or the end). */
export function stepDurations(at: number[], end: number): number[] {
  return at.map((t, i) => Math.max(0, (i + 1 < at.length ? at[i + 1] : end) - t));
}
/** One line in the run's "Passo a passo": a status message updated as the Bot works. Each step keeps when it
 *  began, so the line under the answer says how long each one took (Alex, 23/10, the HextaUI drawings). */
function stepsMessage(store: DataLayer, run: Run, bot: Bot) {
  let s = stepsOf.get(run.id);
  if (!s) {
    const m = store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status", status: "done", client_id: null,
      body: "Passo a passo", payload: { steps: [], run_id: run.id } } as never) as Message;
    s = { id: m.id, steps: [], at: [], started: Date.now() };
    stepsOf.set(run.id, s);
  }
  return s;
}
/** The live part of the steps message: `now`, the line under the working Bot. */
function livePayload(s: Live, runId: string) {
  return { steps: [...s.steps], ms: stepDurations(s.at, Date.now()), run_id: runId, seconds: Math.round((Date.now() - s.started) / 1000),
    ...(s.now ? { now: s.now } : {}) };
}
/** A narrator's line holds this long without a new one; then the step itself shows ("rodando remotion"). */
const TOLD_HOLDS_MS = 45_000;
function recordStep(store: DataLayer, run: Run, bot: Bot, label: string | null, now: string | null = null) {
  if (!label) return;
  const s = stepsMessage(store, run, bot);
  const line = s.told && Date.now() - (s.toldAt ?? 0) < TOLD_HOLDS_MS ? s.told : now ?? undefined;
  if (s.steps.at(-1) === label && s.now === line) return;
  if (s.steps.at(-1) !== label) { s.steps.push(label); s.at.push(Date.now()); }
  s.now = line;
  if (s.steps.length > 80) { s.steps.splice(0, s.steps.length - 80); s.at.splice(0, s.at.length - 80); }
  store.update("messages", s.id, { payload: livePayload(s, run.id) });
}
function heardBefore(runId: string, words: string) {
  const s = stepsOf.get(runId);
  if (s) s.heard = words.slice(-600);
}

/** At most one new line this often, while steps keep coming. */
const NARRATE_EVERY_MS = 12_000;
/**
 * The live line about the task, short like Grok Bot's ("Preenchendo o cadastro do Instagram", "Vendo as condições
 * na página da Caixa"): Claude Code's small model reads the request, the last steps and what the Bot last wrote,
 * and says where it is. "Max clicando em Enviar" and the Bot's own first sentence ("Pronto, Alex, o
 * Instagram foi criado", while it still worked) weren't it (Alex, 01/11). It counts in the run's usage (judge.ts).
 */
function narrate(store: DataLayer, run: Run, bot: Bot, judge: Judge | null | undefined) {
  const s = stepsOf.get(run.id);
  if (!judge || !s || s.asking || Date.now() - (s.toldAt ?? 0) < NARRATE_EVERY_MS) return;
  s.asking = true;
  const task = run.trigger_message_id ? store.get("messages", run.trigger_message_id)?.body ?? "" : "";
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 20_000);
  judge(livePrompt(bot.name, task, s.steps.slice(-6), s.heard ?? "", s.told ?? ""), ctl.signal)
    .then((raw) => {
      const line = liveLine(raw);
      if (!line || stepsOf.get(run.id) !== s) return;
      s.told = line; s.toldAt = Date.now(); s.now = line;
      store.update("messages", s.id, { payload: livePayload(s, run.id) });
    })
    .catch(() => { /* the step itself shows */ })
    .finally(() => { clearTimeout(timer); s.asking = false; });
}

export function livePrompt(bot: string, task: string, steps: string[], heard: string, last: string): string {
  return `Você é ${bot}, trabalhando agora nesta tarefa do usuário: "${task.replace(/\s+/g, " ").slice(0, 600)}".\n` +
    (steps.length ? `Seus últimos passos, do mais antigo ao atual:\n${steps.map((x) => `- ${x}`).join("\n")}\n` : "") +
    (heard ? `O que você escreveu por último: "${heard.replace(/\s+/g, " ").slice(-400)}"\n` : "") +
    (last ? `Sua frase anterior foi "${last}": não repita, diga o que mudou.\n` : "") +
    "Escreva o que você está fazendo agora, em 2 a 6 palavras, começando pelo verbo no gerúndio, no idioma do usuário, " +
    "curto e objetivo como um status. Fale do conteúdo da tarefa (o site, o assunto, a peça, a conta), não da ferramenta: " +
    "sem nome de arquivo, comando, código ou seletor. Sem \"vou\", sem \"eu\", sem resultado, sem ponto final, sem emoji, sem aspas. Só a frase. " +
    "Os exemplos mostram só o formato, de outras tarefas: \"Lendo as avaliações do restaurante\" / \"Comparando os preços das passagens\" / " +
    "\"Montando o roteiro do vídeo\" / \"Ajustando as cores do logo\"";
}
/** The narrator's answer as the line: one plain sentence with no end mark, or nothing when it came back odd. */
export function liveLine(raw: string): string | null {
  const t = raw.replace(/^["'“”\s]+|["'“”\s]+$/g, "").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").replace(/[.…!]+$/, "").trim();
  if (t.length < 6 || t.length > 64 || /\n|^(error|erro)\b/i.test(t) || /^(pronto|feito|terminei|conclu)/i.test(t)) return null;
  return t.charAt(0).toUpperCase() + t.slice(1);
}
/** When the turn ends: how long it took, once. */
/** How each run's engine process ended ("saiu com código 0"), for the steps line and the export's diagnosis. */
const exits = new Map<string, string>();
export function finishSteps(store: DataLayer, runId: string) {
  const exit = exits.get(runId); exits.delete(runId);
  const s = stepsOf.get(runId);
  if (!s) return;
  stepsOf.delete(runId);
  // The turn's time at its end: the line shows under the answer, not above it where the work began.
  store.update("messages", s.id, { created_at: new Date().toISOString(), payload: { steps: s.steps, ms: stepDurations(s.at, Date.now()), run_id: runId, seconds: Math.round((Date.now() - s.started) / 1000), done: true, ...(exit ? { exit } : {}) } } as never);
}

/** A tool call, in a few words ("Leu roteiro.md", "Rodou: ffmpeg -i …"). */
export function stepLabel(tool: string, input: Record<string, unknown> = {}): string | null {
  const str = (k: string) => (typeof input[k] === "string" ? String(input[k]) : "");
  const file = (str("file_path") || str("path") || str("notebook_path")).split("/").pop() ?? "";
  const cut = (t: string, n = 70) => (t.length > n ? t.slice(0, n) + "…" : t);
  const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return cut(u, 40); } };
  const name = tool.replace(/^mcp__/, "");
  switch (tool) {
    case "Read": case "NotebookRead": return file ? `Leu ${file}` : "Leu um arquivo";
    case "Write": return file ? `Criou ${file}` : "Criou um arquivo";
    case "Edit": case "MultiEdit": case "NotebookEdit": return file ? `Editou ${file}` : "Editou um arquivo";
    case "Glob": case "LS": return "Procurou arquivos";
    case "Grep": return str("pattern") ? `Procurou “${cut(str("pattern"), 40)}”` : "Procurou nos arquivos";
    case "Bash": return str("command") ? `Rodou: ${cut(str("command"))}` : "Rodou um comando";
    case "WebSearch": return str("query") ? `Buscou na web: ${cut(str("query"), 60)}` : "Buscou na web";
    case "WebFetch": return str("url") ? `Abriu ${host(str("url"))}` : "Abriu uma página";
    case "TodoWrite": case "TaskCreate": case "TaskUpdate": return "Organizou os próximos passos";
    case "Task": return "Pediu ajuda a um assistente";
  }
  if (name.startsWith("browser__")) {
    if (name.includes("navigate")) return str("url") ? `Abriu ${host(str("url"))} no navegador` : "Abriu uma página no navegador";
    if (name.includes("click")) return "Clicou no navegador";
    if (name.includes("type") || name.includes("fill")) return "Preencheu no navegador";
    if (name.includes("snapshot") || name.includes("screenshot")) return null; // looking, not doing
    return "Usou o navegador";
  }
  if (name.startsWith("botd__")) {
    const t = name.slice(6);
    const known: Record<string, string> = { computer_shell: `Rodou no computador: ${cut(str("command"))}`, remember: "Guardou na memória", forget: "Apagou uma memória",
      review_day: "Releu o dia", ask_question: "Fez uma pergunta a você", show_preview: "Mostrou a prévia para você aprovar", ask_briefing: "Fez as perguntas da edição", message_bot: `Chamou ${str("bot") || "outro Bot"}`, post_to_group: `Escreveu no grupo ${str("group")}`, read_group: str("group") ? `Leu o grupo ${str("group")}` : "Viu os grupos dele", wake_when_done: `Ficou de olho: ${str("note") || "o que deixou rodando"}`,
      team_task: "Atualizou o quadro da equipe", team_note: "Anotou na base da equipe", share_screenshot: "Mostrou a tela", request_takeover: "Pediu para você assumir a tela", request_login: "Pediu para você entrar num site", my_contact: "Usou seus dados de contato", record_compare: "Gravou o Hoje e o Ajuste", video_check: str("frames") ? "Conferiu os quadros" : `Conferiu ${str("file").split("/").pop() || "o vídeo"}`, whatsapp_connect: "Pediu para conectar o WhatsApp",
      propose_draft: "Escreveu um rascunho", propose_replies: "Mostrou as respostas para você aprovar", save_skill: "Salvou uma habilidade", approve: "" };
    if (t in known) return known[t] || null;
    if (t.startsWith("frameio_")) return t === "frameio_download" ? "Baixou do Frame.io" : "Procurou no Frame.io";
    if (/^(gmail|calendar|drive)_/.test(t)) return `Google: ${t.replace(/_/g, " ")}`;
    return t.replace(/_/g, " ");
  }
  const app = /^c_([a-z0-9_]+?)__(.+)$/.exec(name);
  if (app) return `${app[1].replace(/_/g, " ")}: ${app[2].replace(/[_-]/g, " ")}`;
  return name.replace(/_/g, " ");
}

/** The live line under a working Bot ("Lino lendo club.html", "Lino clicando em Enviar"): the step as it
 *  happens, with what it's on, instead of the app's stock phrases ("Resolvendo"), like Grok Bot's (Alex, 01/11). */
export function nowLabel(tool: string, input: Record<string, unknown> = {}): string | null {
  const step = stepLabel(tool, input);
  if (!step) return null;
  const str = (k: string) => (typeof input[k] === "string" ? String(input[k]).trim() : "");
  const cut = (t: string, n = 48) => (t.length > n ? t.slice(0, n) + "…" : t);
  const page = (u: string) => { try { const x = new URL(u); return cut(x.hostname.replace(/^www\./, "") + (x.pathname.length > 1 ? x.pathname.replace(/\/$/, "") : "")); } catch { return cut(u, 40); } };
  const name = tool.replace(/^mcp__/, "");
  if (name.startsWith("browser__")) {
    const el = str("element");
    if (name.includes("click") && el) return `clicando em ${cut(el, 40)}`;
    if ((name.includes("type") || name.includes("fill")) && el) return `preenchendo ${cut(el, 40)}`;
    if (name.includes("navigate") && str("url")) return `abrindo ${page(str("url"))}`;
  }
  if (tool === "WebFetch" && str("url")) return `lendo ${page(str("url"))}`;
  if (tool === "WebSearch" && str("query")) return `pesquisando “${cut(str("query"), 44)}”`;
  if (tool === "Bash" || name === "botd__computer_shell") {
    // The program, not the whole line: "cd ~/x && npx remotion render …" is "rodando remotion".
    const words = str("command").split(/&&|;|\|/).map((p) => p.trim().split(/\s+/)).find((w) => w[0] && !/^(cd|export|set|source|sleep|echo)$/.test(w[0]));
    const prog = words ? (/^(npx|bunx|pnpm|yarn|npm|python3?|node|uv|uvx)$/.test(words[0]) && words[1] && !words[1].startsWith("-") ? words[1] : words[0]).split("/").pop() : "";
    return prog ? `rodando ${cut(prog, 30)}` : "rodando um comando";
  }
  const verbs: [RegExp, string][] = [[/^Leu /, "lendo "], [/^Releu /, "relendo "], [/^Criou /, "criando "], [/^Editou /, "editando "], [/^Procurou /, "procurando "],
    [/^Abriu /, "abrindo "], [/^Organizou /, "organizando "], [/^Pediu /, "pedindo "], [/^Clicou /, "clicando "], [/^Preencheu /, "preenchendo "], [/^Usou /, "usando "],
    [/^Guardou /, "guardando "], [/^Apagou /, "apagando "], [/^Chamou /, "chamando "], [/^Escreveu /, "escrevendo "], [/^Atualizou /, "atualizando "], [/^Anotou /, "anotando "],
    [/^Mostrou /, "mostrando "], [/^Gravou /, "gravando "], [/^Conferiu /, "conferindo "], [/^Fez /, "fazendo "], [/^Salvou /, "salvando "], [/^Baixou /, "baixando "],
    [/^Viu /, "vendo "], [/^Ficou de olho: /, "de olho em "], [/^Google: /, "no Google: "]];
  for (const [re, now] of verbs) if (re.test(step)) return step.replace(re, now);
  // A connected app ("notion: notion search").
  const app = /^([^:]{1,24}): /.exec(step);
  return app ? `usando o ${app[1]}` : step.charAt(0).toLowerCase() + step.slice(1);
}

export function ackFor(tool: string, input: Record<string, unknown> = {}): string | null {
  const t = tool.toLowerCase();
  if (/todo|taskcreate|taskupdate|toolsearch|remember|forget|review_day|message_bot|post_to_group|read_group|wake_when_done|create_bot|create_team|propose_team|team_task|team_note|team_remove|update_team|retire_bot|delete_bot|delete_team|edit_bots|frameio_|ask_question|share_|propose_draft|routine|takeover|save_skill|import_skills|delete_skill|voice_memo|suggest_connector|propose_rule|show_chart|show_widget|show_preview|propose_replies|_page/.test(t)) return null;
  const url = typeof input.url === "string" ? input.url : null;
  const query = typeof input.query === "string" && !input.query.startsWith("select:") ? input.query.trim().replace(/\s+/g, " ") : null;
  if (/websearch|web_search|search|brave/.test(t)) {
    return query && query.length <= 60 ? `Vou pesquisar “${query}” agora.` : "Vou pesquisar isso agora.";
  }
  if (/webfetch|fetch|browser|navigate|playwright/.test(t)) {
    const site = url ? siteName(url) : null;
    if (!site) return "Vou abrir a página e já te conto.";
    const prep = /^(YouTube|GitHub|Mercado Livre|Google|Reddit|X|Instagram|Facebook|LinkedIn|Spotify)$/.test(site) ? "no" : "na";
    return `Vou ver agora ${prep} ${site}${/[.!?]$/.test(site) ? "" : "."}`;
  }
  if (/bash|shell|computer_shell|run/.test(t)) return "Vou cuidar disso no meu computador.";
  if (/gmail/.test(t)) return "Vou dar uma olhada no seu e-mail.";
  if (/calendar/.test(t)) return "Vou ver sua agenda.";
  if (/drive|google/.test(t)) return "Vou procurar nos seus arquivos do Google.";
  const file = typeof input.file_path === "string" ? input.file_path : "";
  if (/read/.test(t) && /\.(png|jpe?g|heic|webp|gif)$/i.test(file)) return "Deixa eu ver a imagem.";
  if (/read/.test(t) && /\.pdf$/i.test(file)) return "Deixa eu ler o PDF.";
  if (/read|glob|grep|ls|write|edit/.test(t)) return "Deixa eu ver os arquivos.";
  return "Já estou vendo isso.";
}
