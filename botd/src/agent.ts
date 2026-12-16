// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The agent loop: takes queued runs (one active run per Bot), talks to the model with tools,
// streams the reply into the chat. Without any API key it falls back to a scripted mode that
// still does onboarding, so the app works end to end on a fresh machine.

import { waitingOnFolder } from "./folder-access.ts";
import { ROTATE, ROTATE_LABEL, levelFor, rotated, rotationNote } from "./rotation.ts";
import { watchGmailPlans } from "./gmail-organize.ts";
import { paymentsRule } from "./payments.ts";
import { keysRule } from "./keys.ts";
import { digestUnread } from "./digest.ts";
import { finishPlan } from "./plan.ts";
import { addUsage, estimateCostUsd } from "./usage.ts";
import { watchHandBacks } from "./takeover.ts";
import { reopenTunnels, waitForScreen, holdScreen, releaseScreen, dropScreen, claimScreen, restScreen, cdpPort, releaseIdleScreens, usesComputer } from "./screens.ts";
import { isMain, CREATE_BOT_RULE, createRule } from "./bot-factory.ts";
import { teamAnswer, TEAM_SETUP_RULE } from "./team-setup.ts";
import { createTeam, TEAM_RULE, watchBoard, isTeam } from "./teams.ts";
import { watchApprovedDrafts } from "./send.ts";
import { appTools } from "./direct-apps.ts";
import { simpleBrowserTools, SIMPLE_BROWSER_RULE } from "./simple-browser.ts";
import { startCdpRelay } from "./takeover.ts";
import { vmShell, vmState, ensureBrowser, ensureVm, touch, allowHostPort, startsByItself } from "./vm.ts";
import { screenOf } from "./screens.ts";
import { messagingOn, RELAY_RULE } from "./relay.ts";
import { startWhatsApp } from "./whatsapp.ts";
import { whoAnswers, toEveryone, teammateReactions } from "./group-triage.ts";
import { claudeJudge } from "./judge.ts";
import { decideTurnEnd, turnNote, comesBack, TURN_END, type TurnVerdict } from "./turn-end.ts";
import { noteCall, noteResult, onTrail, trailOf, callLine, type TrailCall } from "./turn-trail.ts";
import { stuckSignal, confirmStuck, stuckNote, stuckStop } from "./stuck.ts";
import { beginTimings, endTimings, addSpan, runningCommand } from "./timings.ts";
import { RoutineSuggestions, intentOf, suggestionPrompt, SUGGESTION_OPTIONS, routineFrom, whenWords, parseClock, otherTimes } from "./routine-suggest.ts";
import type { Judge } from "./reviewer.ts";
import { frameioConnection, FRAMEIO_RULE } from "./frameio.ts";
import { startSecretRelay } from "./secret-relay.ts";
import { pageAssist, isAssistEvent } from "./page-assist.ts";
import { engineUpdates } from "./engine-updates.ts";
import { refreshOAuthTokens } from "./connectors.ts";
import { GENUI_RULE, directRule } from "./genui.ts";
import { suggestConnector, CONNECTOR_RULE } from "./onboarding.ts";
import { VOICE_MEMO_RULE } from "./voice-memo.ts";
import { PDF_RULE } from "./pdf.ts";
import { VIDEO_RULE } from "./video-check-text.ts";
import { SLIDES_RULE } from "./slides-text.ts";
import { dropBrokenLinks } from "./link-check.ts";
import { PAGES_RULE, pageNote } from "./pages.ts";
import { onlyAudio, transcribeAttachments } from "./audio-text.ts";
import { serversRule, sshServers } from "./servers.ts";
import { streamText, stepCountIs, hasToolCall, type ModelMessage, type LanguageModel, type SystemModelMessage } from "ai";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { threadRoutes, callRoutes, now, type DataLayer, type Run, type Bot, type Message, type Conversation } from "./store.ts";
import { topicOf, opensTopic } from "./topics.ts";
import { makeTools } from "./tools.ts";
import { languageModel, forgetKeys } from "./models.ts";
import { resolveEngine, engineNeedingSetup, localLanguageModel, splitChoice, fallbackOf, isLimitError, isNetworkError, cliPath, type CliName } from "./engines.ts";
import { runCliTurn, prepareCallTurn, CLEAR_COMMAND, tellRunning } from "./cli-agent.ts";
import { COMPACT_COMMAND, compactChat } from "./compact.ts";
import { computerRules, sendRule } from "./vm.ts";
import { fetchUploads } from "./uploads.ts";
import { callOf, speakRun, warmVoice, useCloudVoice, CALL_RULE, CALL_PREFIX, callEndPrompt, isWritten } from "./voice.ts";
import { callLinks, warmEar } from "./call-link.ts";
import { RoutineScheduler, ROUTINES_RULE, routinePrompt, createRoutine } from "./routines.ts";
import { offerTasks } from "./proactive.ts";
import { timeNote, clockLine, replyLanguage } from "./cli-agent.ts";
import { isLesson, lessonNote, SKILLS_RULE, SAVED_SKILLS_RULE, skillsPrompt } from "./skills.ts";
import { draftNote, linkRelayDrafts } from "./drafts.ts";
import { SOURCES_RULE } from "./xsearch.ts";
import { UNTRUSTED_RULE } from "./untrusted.ts";
import { lateLogin, fillLate } from "./site-login.ts";
import { loadWatches, saveWatches, alive, wakeText, WATCH_MAX_MS } from "./watches.ts";
import { afterTurn, addressed, mentionedBots, handOff, postToGroup, turnContext, maybeSilent, dropSilent, SILENT, withReply, type Enqueue } from "./team.ts";
import { waitNudge, serverPrompt } from "./team.ts";
import { correctionCue } from "./teams.ts";
import { ApprovalBridge, waitOnCard } from "./approval-bridge.ts";
import { startFileMirror } from "./file-mirror.ts";
import { startScreenRelay } from "./screen-relay.ts";
import { ROLE } from "./cloud/standby.ts";
import { pullBrainsNow } from "./cloud/brains.ts";
import { memoryPrompt, elsewhereNote, MEMORY_RULES, reactAsBot, reactionNote, expressiveReaction, remember } from "./memory.ts";

import { DEFAULT_BOT_NAME, NAME_IDEAS, FOCUSES, COPY, focusFor, focusOf, pick, isTemplateIntro, TEMPLATE_INTRO, type OnboardingStep } from "./onboarding.ts";
import { HOST, dataPath } from "./platform.ts";
import { groupAllows, groupWorkspace, limitToGroup, personLabel } from "./shared-groups.ts";
export { DEFAULT_BOT_NAME };
const STREAM_FLUSH_MS = 60;
const APPROVAL_TIMEOUT_MS = 15 * 60_000;

export type AgentOptions = {
  store: DataLayer;
  workspaceRoot: string;
  /** Tests inject a mock model here; null forces scripted mode. */
  modelOverride?: LanguageModel | null;
  /** How long a pending approval waits before expiring (default 15 min). */
  approvalTimeoutMs?: number;
  /** No longer used: Bots react only to enthusiasm now (see expressiveReaction). Kept for old callers. */
  ackDelayMs?: number;
  /** Shared approval bridge for agent CLIs; created on first use if not given. */
  bridge?: ApprovalBridge;
  /** The quick model that picks who answers a group message naming nobody (group-triage.ts).
   *  Default: Claude Code's small model; tests with a mock model get none unless they pass one. */
  triage?: Judge | null;
  /** Routines suggested by use (routine-suggest.ts): where they're kept, and the small model that names a task.
   *  Default: botd's data and Claude Code's small model; tests with a mock model keep them in memory, with word matching. */
  suggestions?: RoutineSuggestions;
  intent?: Judge | null;
  /** The small model that reads how a turn ended (turn-end.ts). Default: Claude Code's; tests with a mock model get
   *  none unless they pass one, so only the code's own rules apply. */
  turnEnd?: Judge | null;
};

/** How long a run may go without any sign of life before it's stopped. */
export const STUCK_MS = Number(process.env.BOTD_STUCK_MIN ?? 12) * 60_000;

/** The model for a call's turns when the Bot is on Claude Code's default: Haiku starts talking in about a
 *  second, the default one in three or four (measured 19/10/2026). A model chosen for the Bot still wins. */
export const CALL_MODEL = "haiku";

/** The waits before trying a dropped connection again (4 s, then 20 s). BOTD_RETRY_WAITS="10,20" for tests,
 *  which otherwise wait the real 24 s and run past the test time limit. */
const NETWORK_RETRY_WAITS = () => (process.env.BOTD_RETRY_WAITS?.split(",").map(Number).filter((n) => n >= 0) ?? [4000, 20_000]);

export class Agent {
  private active = new Map<string, AbortController>(); // bot_id → run in progress
  private suggestions!: RoutineSuggestions;
  private approvals = new Map<string, (d: "approved" | "rejected" | "expired") => void>();
  private ticking = false;
  private opts: AgentOptions;

  constructor(opts: AgentOptions) {
    this.opts = opts;
    this.suggestions = opts.suggestions ?? new RoutineSuggestions(opts.modelOverride !== undefined ? null : dataPath("routine-suggestions.json"));
    onTrail((runId, trail) => this.watchLoop(runId, trail));
    // Decisions and new runs can come from anywhere (local API, the app through Supabase):
    // react to the change stream instead of to direct calls.
    opts.store.subscribe((c) => {
      if (c.table === "approvals" && c.row.status !== "pending") {
        const waiter = this.approvals.get(c.row.id);
        waiter?.(c.row.status as "approved" | "rejected" | "expired");
        this.approvals.delete(c.row.id);
        // A card the Bot stopped waiting on, approved later (a 3 a.m. routine's, say): it wakes to do that.
        if (!waiter && c.row.status === "approved") queueMicrotask(() => this.resumeApproved(String(c.row.id)));
      }
      if (c.table === "runs" && c.row.status === "queued") { this.steer(c.row as unknown as Run); queueMicrotask(() => this.tick()); }
      // A Bot resumed: its queue moves again.
      if (c.table === "bots" && c.row.paused === false) queueMicrotask(() => this.tick());
      // "Parar" in the app: a running run marked cancelled there stops here.
      if (c.table === "runs" && c.row.status === "cancelled" && this.active.has(String(c.row.bot_id))) {
        const ctl = this.active.get(String(c.row.bot_id));
        if (this.runOf.get(String(c.row.bot_id)) === c.row.id) ctl?.abort();
      }
      // A task you stopped: its open cards end with it (approving one later would start it again). Not
      // one set aside to read your new message: its card waits for you.
      if (c.table === "runs" && c.row.status === "cancelled" && !this.setAside.delete(String(c.row.id))) {
        queueMicrotask(() => { for (const a of this.store.all("approvals")) if (a.run_id === c.row.id && a.status === "pending") this.store.update("approvals", a.id, { status: "expired" }); });
      }
      // On a call, what the Bot writes stays in the call; something meant to be read (a path, a
      // link, code) goes to the chat as soon as it's done, so it arrives while you're still talking.
      if (c.table === "messages" && c.op === "upsert") {
        const m = c.row as unknown as Message;
        // You edited a message you'd sent (the app's Editar): the Bots it was for answer it again.
        if (m.author_kind === "user" && typeof m.payload?.edited_at === "string" && m.payload.edited_at !== m.payload.redone_at) queueMicrotask(() => this.redo(m));
        if (m.author_kind === "bot" && m.status === "done" && m.payload?.voice_call && isWritten(m.body ?? "")) {
          const { voice_call: _, ...rest } = m.payload as Record<string, unknown>;
          queueMicrotask(() => this.store.update("messages", m.id, { payload: { ...rest, from_call: m.payload.voice_call } }));
        }
      }
      // Anything the Bot says or asks counts as progress for the stuck-task watchdog.
      if (c.table === "messages" || c.table === "approvals" || c.table === "questions") {
        const conv = String((c.row as Record<string, unknown>).conversation_id ?? "");
        for (const [botId, runId] of this.runOf) if (this.store.get("runs", runId)?.conversation_id === conv) this.lastActivity.set(runId, Date.now());
      }
    });
  }

  /**
   * An edited message (Alex, 20/10: "editar a última mensagem"): what was being done for it stops,
   * and the Bots it was for (the direct chat's Bot when nobody had run yet) take it again, as edited.
   */
  private redo(m: Message) {
    const now = this.store.get("messages", m.id);
    if (!now || now.payload?.redone_at === now.payload?.edited_at) return;
    this.store.update("messages", m.id, { payload: { ...now.payload, redone_at: now.payload?.edited_at } } as never);
    const runs = this.store.all("runs").filter((r) => r.trigger_message_id === m.id);
    for (const r of runs) if (["queued", "running", "waiting_user"].includes(r.status)) this.cancel(r.id);
    let bots = [...new Set(runs.map((r) => r.bot_id))];
    if (!bots.length) {
      const conv = this.store.get("conversations", m.conversation_id);
      if (conv?.kind === "direct") bots = conv.bot_ids.slice(0, 1);
    }
    for (const b of bots) this.enqueue(b, m.conversation_id, now);
  }

  /** Runs stopped to read your message (not by "Parar"): their open cards keep waiting for you. */
  private setAside = new Set<string>();

  /** Conversations (bot:conversation) whose last run stopped for a message you sent mid-task. */
  private steered = new Set<string>();

  /** Work set aside to answer you: the run that interrupted it → what to pick up again after. */
  private resumeAfter = new Map<string, Run>();
  /** Runs that pick up work set aside for you (they're told so). */
  private resumed = new Set<string>();
  /** Turns cut off by botd restarting (an update, a crash): carried on once when it's back. */
  private restartedRuns = new Set<string>();

  /** A turn botd's restart cut in the middle used to end there, the Bot silent after "Vou ver o fórum…"
   *  (Zoe, 23/10, when a new Bots Beta reinstalled botd). Each one from the last 10 minutes goes on once,
   *  the Bot told what happened; marked so a second restart doesn't do it again. */
  private resumeCutOff() {
    const since = Date.now() - 10 * 60_000, seen = new Set<string>();
    const cut = this.store.all("runs").filter((r) => r.status === "error" && r.error === "botd restarted" && !r.routine_id && !r.intro
      && Date.parse(r.finished_at ?? r.created_at) > since).sort((a, b) => b.created_at.localeCompare(a.created_at));
    for (const r of cut) {
      this.store.update("runs", r.id, { error: "botd restarted (carried on)" } as never);
      const key = `${r.bot_id}:${r.conversation_id}`;
      if (seen.has(key) || !this.store.get("bots", r.bot_id)) continue;
      seen.add(key);
      const trigger = r.trigger_message_id ? this.store.get("messages", r.trigger_message_id) ?? null : null;
      this.restartedRuns.add(this.enqueue(r.bot_id, r.conversation_id, trigger).id);
    }
  }

  /**
   * Your message never waits in line. If the Bot is busy:
   * - in the same chat: it stops there and reads you now, together with what you wrote before
   *   (the next run resumes the same session, so nothing done so far is lost);
   * - anywhere else (talking to another Bot, a routine, a task in another chat): it sets that
   *   aside, answers you, then picks it up again where it was.
   * Calls keep going; a call is you too.
   */
  private steer(next: Run) {
    if (next.routine_id || next.intro) return;
    const trigger = next.trigger_message_id ? this.store.get("messages", next.trigger_message_id) : undefined;
    if (trigger?.author_kind !== "user") return;
    const activeId = this.runOf.get(next.bot_id);
    const active = activeId ? this.store.get("runs", activeId) : undefined;
    if (!active || active.id === next.id) return;
    // The same message again (the Bot carrying on by itself, keepGoing): you didn't write anything new.
    // It used to stop the turn that had just ended and redo it as if new: the Bot's "Vou verificar…"
    // and its note to another Bot came twice, and that Bot answered twice (Pessoa1, 20/10).
    if (active.trigger_message_id === next.trigger_message_id) return;
    // Paused: your message waits in its queue with the rest; what it's doing isn't cut short.
    if (this.store.get("bots", next.bot_id)?.paused) return;
    // A call keeps going, except when the Bot is stuck waiting on you (to take over its computer,
    // say): then you talking means you're not doing that, and it should answer instead of going deaf.
    if ((trigger.payload?.call_id || callOf(this.store, active)) && active.status !== "waiting_user") return;
    // In a team, a message to everyone (no @, nobody addressed) is for whoever the quick read picks: only
    // those stop what they're doing. A busy member it isn't for went on being cut off, and its work in this
    // same team was lost (Bento and Alex, 22/10). When the read can't decide, everyone stops, as before.
    const conv = this.store.get("conversations", next.conversation_id);
    if (conv && this.toEveryone(conv, trigger, next.bot_id)) {
      void this.triage(conv, trigger, next.id).then((chosen) => {
        if (chosen && !chosen.has(next.bot_id)) return;
        // Still the same work, and the message still waiting for this Bot: now it may stop.
        if (this.runOf.get(next.bot_id) !== active.id || this.store.get("runs", next.id)?.status !== "queued") return;
        this.interrupt(next, active);
      });
      return;
    }
    this.interrupt(next, active);
  }

  /** Stops what the Bot is doing to read you: resumed after, or carried on in the same chat. In the same
   *  chat, a turn that can take more words (Claude Code) gets yours in the middle of its work instead, like
   *  a message to Claude Code while it works (Alex, 22/10): nothing stops, and the queued run isn't needed. */
  private interrupt(next: Run, active: Run) {
    // Waiting on a card (a permission): it's held inside that step and would read you only once the card is
    // answered, so it seemed to ignore everything you said (Alex 01/11). It stops and reads you now; the card
    // stays open, and approving it later still does it (waitForApproval, resumeApproved).
    if (active.status === "waiting_user") return this.stopFor(next, active);
    if (active.conversation_id === next.conversation_id && this.joinRunning(next, active)) return;
    // A voice note: its words into the same task, like a typed one, instead of stopping it (Alex 01/11, the
    // Grok Bot video: "posso mandar outras mensagens enquanto ele executa, isso não vai interromper").
    if (active.conversation_id === next.conversation_id && onlyAudio(next.trigger_message_id ? this.store.get("messages", next.trigger_message_id) : undefined)) {
      void this.joinHeard(next, active).then((joined) => { if (!joined && this.runOf.get(next.bot_id) === active.id && this.store.get("runs", next.id)?.status === "queued") this.stopFor(next, active); });
      return;
    }
    this.stopFor(next, active);
  }

  /** What interrupt does when the message can't join the work: stops it to read you (resumed after, or carried on here). */
  private stopFor(next: Run, active: Run) {
    // In the middle of a command (a Premiere script, a build): stopping now could leave it half done, so the
    // message waits its turn and comes right after (Pessoa1, 21/10: SIGTERM then SIGKILL mid-script).
    if (runningCommand(active.id)) return;
    this.setAside.add(active.id);
    if (active.conversation_id === next.conversation_id) this.steered.add(`${next.bot_id}:${next.conversation_id}`);
    else if (!active.intro) this.resumeAfter.set(next.id, active);
    this.active.get(next.bot_id)?.abort();
  }

  /** Your message into the turn already working on this chat. False when it can't take it (then it stops, as before). */
  private joinRunning(next: Run, active: Run): boolean {
    const trigger = next.trigger_message_id ? this.store.get("messages", next.trigger_message_id) : undefined;
    // Files and pictures need the full turn that reads them; an answer to a card goes its own way.
    if (!trigger?.body.trim() || (trigger.payload as { attachments?: unknown[] })?.attachments?.length || trigger.payload?.answers_question_id) return false;
    // The steps card follows what you said: a step you called off left in the list looked like the Bot would still
    // do it (Alex 30/10).
    const said = "[New message from the user while you work. Take it into account now, in this same task: " +
      "if it adds something, include it; if it changes course, follow it; if it's a question, answer it briefly and carry on. " +
      "If it changes your steps, update your step list first (your to-do list or update_plan): remove what you won't do anymore, add what's new. " +
      "A short line telling the user you got it may already be in the chat: don't repeat that, just do it.]\n" + trigger.body.trim();
    return this.joined(next, active, trigger, said, trigger.body.trim());
  }

  /** A voice note into the turn already working on this chat: written down first (audio-text.ts), then joined. */
  private async joinHeard(next: Run, active: Run): Promise<boolean> {
    const workspace = groupWorkspace(this.store, next, join(this.opts.workspaceRoot, "workspace"));
    await fetchUploads(this.store, next, workspace).catch(() => []);
    const heard = Object.values(await transcribeAttachments(this.store, next, workspace).catch(() => ({}))).join(" ").trim();
    const trigger = next.trigger_message_id ? this.store.get("messages", next.trigger_message_id) : undefined;
    if (!heard || !trigger || this.runOf.get(next.bot_id) !== active.id || this.store.get("runs", next.id)?.status !== "queued") return false;
    const words = [trigger.body.trim(), heard].filter(Boolean).join("\n");
    return this.joined(next, active, trigger, "[New voice message from the user while you work (its words below). Take it into account now, in this same task: " +
      "if it adds something, include it; if it changes course, follow it; if it's a question, answer it briefly and carry on. " +
      "If it changes your steps, update your step list first (your to-do list or update_plan): remove what you won't do anymore, add what's new. " +
      "A short line telling the user you got it may already be in the chat: don't repeat that, just do it.]\n" + words, words);
  }

  /** Into the live turn: the queued run is done, the message marked, and a line back right away. */
  private joined(next: Run, active: Run, trigger: Message, said: string, words: string): boolean {
    if (!tellRunning(active.id, said)) return false;
    this.store.update("runs", next.id, { status: "done", finished_at: new Date().toISOString() });
    this.store.update("messages", trigger.id, { payload: { ...(trigger.payload ?? {}), joined_run: active.id } } as never);
    void this.ackJoined(active, words);
    return true;
  }

  /** "Anotado, troco para /clube2.": right away, while the work goes on. The Bot itself only reads your message
   *  between two steps, so the chat looked like it hadn't heard you (Alex 01/11, the Grok Bot video). */
  private async ackJoined(active: Run, words: string) {
    const judge = this.triageJudge(active.id);
    const bot = this.store.get("bots", active.bot_id);
    if (!judge || !bot) return;
    const task = active.trigger_message_id ? this.store.get("messages", active.trigger_message_id)?.body.trim().slice(0, 600) : "";
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 20_000);
    try {
      const line = ackLine(await judge(ackPrompt(bot.name, task ?? "", words), ctl.signal));
      if (!line || this.store.get("runs", active.id)?.status !== "running") return;
      this.store.insert("messages", { conversation_id: active.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "text",
        body: line, payload: { ack: true }, status: "done", client_id: null } as never);
    } catch { /* no line: the Bot answers when it reads it */ } finally { clearTimeout(timer); }
  }

  /** A message in a team that names nobody: the quick read (group-triage.ts) picks who answers. */
  private toEveryone(conv: Conversation, trigger: Message | undefined, botId: string): trigger is Message {
    // A thread answers whoever it was for; a topic is a project of the team, read like the group (topics.ts).
    if (conv.kind !== "group" || trigger?.author_kind !== "user" || !this.store.get("bots", botId) || (trigger.thread_parent_id && !topicOf(this.store, trigger))) return false;
    const addressed = Array.isArray(trigger.payload?.to) && trigger.payload.to.length > 0;
    return !addressed && !trigger.payload?.answers_question_id && !mentionedBots(this.store, conv, trigger.body).length;
  }
  /** Who answers it, read once per message (the members' runs and the steer share it); null when it can't tell. */
  private triage(conv: Conversation, trigger: Message, runId?: string): Promise<Set<string> | null> {
    let pick = this.triaged.get(trigger.id);
    if (!pick) {
      pick = whoAnswers(this.store, conv, trigger, this.triageJudge(runId));
      this.triaged.set(trigger.id, pick);
      setTimeout(() => this.triaged.delete(trigger.id), 10 * 60_000).unref();
    }
    return pick;
  }

  /** After answering you: the work that was set aside goes back in line, told where it was. */
  private resumeSetAside(run: Run) {
    const aside = this.resumeAfter.get(run.id);
    if (!aside) return;
    this.resumeAfter.delete(run.id);
    if (!this.store.get("bots", aside.bot_id) || !this.store.get("conversations", aside.conversation_id)) return;
    const trigger = aside.trigger_message_id ? this.store.get("messages", aside.trigger_message_id) ?? null : null;
    const again = this.enqueue(aside.bot_id, aside.conversation_id, trigger, false, aside.routine_id ?? null);
    this.resumed.add(again.id);
  }

  private routines: RoutineScheduler | null = null;
  /** Which run each busy Bot is on, and when it last showed signs of life. */
  private runOf = new Map<string, string>();
  private lastActivity = new Map<string, number>();

  /** Call once at startup to pick up runs queued while botd was off, and start the routines' clock. */
  start() {
    this.resumeCutOff();
    // A sign-in or code typed after its card stopped waiting: filled in anyway, the Bot woken to carry on.
    lateLogin.handle = (id, values) => fillLate(this.store, id, values, (botId, conversationId, text) => {
      const run = this.enqueue(botId, conversationId, null);
      this.woken.set(run.id, text);
    });
    this.tick();
    this.routines ??= new RoutineScheduler(this.store, (botId, conversationId, trigger, routineId) => this.enqueue(botId, conversationId, trigger as Message, false, routineId));
    this.routines.explain = whatWentWrong;
    // Message routines: what arrives mid-run goes into that turn, and a quick read drops what needs nothing.
    Object.assign(this.routines.relayWatch.deps, { tell: tellRunning, judge: () => this.triageJudge() });
    this.routines.start();
    startWhatsApp();   // a Mac already linked connects again on its own
    // Every 15 s: "Pausar todos os Bots" may have changed in the app, and stuck runs get stopped.
    const watch = setInterval(() => {
      void this.store.refreshSettings?.().catch(() => {}).then(() => { if (!this.store.settings().bots_paused) this.tick(); });
      this.stopStuck();
      this.sweepOrphans();
      this.checkWatches();
      // Screens of Bots that stopped, unused for half an hour, over the size, or of deleted Bots: switched off.
      releaseIdleScreens(new Set(this.runOf.keys()), Date.now(), new Set(this.store.all("bots").map((b) => b.id)));
      void refreshOAuthTokens().catch(() => {});
    }, 15_000);
    watch.unref();
    // The main Bot's offers of the day, if you turned them on (proactive.ts): looked at every 5 minutes.
    const offers = setInterval(() => { try { offerTasks(this.store, (botId, conversationId, trigger) => this.enqueue(botId, conversationId, trigger)); } catch { /* next time */ } }, 5 * 60_000);
    offers.unref();
    // You started typing to a Bot that uses the computer: wake it and its browser now, so the turn
    // doesn't wait for them (the computer tasks, faster). At most once a minute.
    let warmedAt = 0;
    this.store.listenBroadcast?.("presence", "typing", (p) => {
      const conv = typeof p.conversation_id === "string" ? this.store.get("conversations", p.conversation_id) : undefined;
      // Only for a Bot that used it in the last 2 hours (it's likely to again): 7 days kept it always on.
      const recent = (id: string) => usesComputer(id, Date.now(), 2 * 3600_000);
      if (!conv || !conv.bot_ids.some(recent) || Date.now() - warmedAt < 60_000) return;
      warmedAt = Date.now();
      const bot = conv.bot_ids.find(recent)!;
      // Its own screen, on if there's room: a warm-up never sends another Bot's screen to sleep.
      void ensureVm().then((ok) => { const n = ok ? claimScreen(bot, Date.now(), { evict: false }) : null; if (n !== null) void ensureBrowser(n, undefined, bot); }).catch(() => {});
    });
    // The app woke a Bot's Computador tab (a click on the sleeping card, or arriving on it with the
    // tab open): its own screen switches on (another Bot's idle one off, if every place is taken) and
    // its browser opens there. Per Bot, at most every 10 s.
    const openedAt = new Map<string, number>();
    this.store.listenBroadcast?.("presence", "screen", (p) => {
      const bot = typeof p.bot_id === "string" ? this.store.get("bots", p.bot_id) : undefined;
      if (!bot || Date.now() - (openedAt.get(bot.id) ?? 0) < 10_000) return;
      openedAt.set(bot.id, Date.now());
      const screen = claimScreen(bot.id);
      if (!screen) return; // every screen on has a Bot working: the card says so after a while
      void ensureVm().then((ok) => { if (ok) void ensureBrowser(screen, undefined, bot.id); }).catch(() => {});
    });
    // You left its chat 30 s ago and it isn't working: back to sleep, its screen switched off (still its own).
    this.store.listenBroadcast?.("presence", "screen_rest", (p) => {
      const bot = typeof p.bot_id === "string" ? this.store.get("bots", p.bot_id) : undefined;
      if (!bot || this.store.all("runs").some((r) => r.bot_id === bot.id && (r.status === "running" || r.status === "waiting_user"))) return;
      const n = restScreen(bot.id);
      if (n) openedAt.delete(bot.id);
    });
    // A call is starting on the phone or the Mac: load the voice now, not at the first sentence.
    // The cloud voice (Fish Audio, supabase/functions/fish-tts): where Phonon can't speak, and its own voices.
    if (this.store.functionFetch) useCloudVoice((body, signal) => this.store.functionFetch!("fish-tts", body, signal));
    this.store.listenBroadcast?.("voice", "warm", (p) => {
      void warmVoice(typeof p.voice === "string" ? p.voice : undefined);
      // The Bot's first turn of the call, started ahead too (apps from 0.9.9 say which chat).
      if (typeof p.conversation_id === "string") void this.prepareCall(p.conversation_id).catch(() => {});
    });
    // The Bots' files, also in Storage, so the iPhone can open them.
    // The Bots' computer on the iPhone (screen and, while you're in control, taps).
    if (this.store.privateChannel) startScreenRelay((fn) => this.store.privateChannel!("screen", fn));
    watchHandBacks();
    reopenTunnels();
    // The team's board: a task given to a Bot wakes it; a task done wakes the leader.
    watchBoard(this.store, this.wake);
    // A draft card you approved (Enviar): it goes from your Gmail or the connected app.
    watchApprovedDrafts(this.store, this.wake);
    // A Gmail organizing card's Testar com 50, Aplicar and Desfazer (gmail-organize.ts).
    watchGmailPlans(this.store);
    // Cards left waiting by a botd that stopped (nobody is waiting on them anymore) end, and the same open question asked twice shows once.
    settleStaleCards(this.store);
    // Message cards still without their WhatsApp chat (botd restarted, or WhatsApp connected later).
    linkRelayDrafts(this.store);
    // Apps connected on the iPhone: their tokens arrive here to be kept on this Mac.
    // and calls ask there for their direct line on the same Wi-Fi (call-link.ts), loading the ear meanwhile.
    // The same channel also carries a page's quick changes (page-assist.ts): one subscription, two listeners.
    let assist: ((event: string, p: Record<string, unknown>) => void) | null = null;
    const secrets = (fn: (event: string, p: Record<string, unknown>) => void) => {
      const ch = this.store.privateChannel!("secrets", (event, p) => { if (isAssistEvent(event)) assist?.(event, p); else fn(event, p); });
      const handle = pageAssist(ch, { store: this.store, open: (v) => this.store.openText?.(v) ?? v, seal: (v) => this.store.sealText?.(v) ?? v });
      assist = (event, p) => void handle(event, p);
      return ch;
    };
    if (this.store.privateChannel) startSecretRelay(secrets, (v) => this.store.openText?.(v) ?? v, undefined,
      { open: (id, key) => { void warmEar(); return callLinks.open(id, key); }, close: (id) => callLinks.close(id) }, engineUpdates, undefined, { store: this.store, wake: this.wake });
    if (this.store.upload) startFileMirror(this.store, (path, bytes, mime, conv) => this.store.upload!(path, bytes, mime, conv));
  }

  get store() { return this.opts.store; }

  /** Queue a run for a Bot in a conversation. */
  enqueue(botId: string, conversationId: string, trigger: Message | null, intro = false, routineId: string | null = null): Run {
    const bot = this.store.get("bots", botId) as Bot;
    const run = this.store.insert("runs", {
      bot_id: botId, conversation_id: conversationId, trigger_message_id: trigger?.id ?? null,
      model: this.modelLabel(bot), status: "queued", intro, error: null, started_at: null, finished_at: null,
      ...(routineId ? { routine_id: routineId } : {}),
    } as never) as Run;
    queueMicrotask(() => this.tick());
    return run;
  }

  decideApproval(id: string, decision: "approved" | "rejected") {
    const a = this.store.get("approvals", id);
    if (!a || a.status !== "pending") return false;
    this.store.update("approvals", id, { status: decision, decided_at: new Date().toISOString() }); // resolves via the stream
    return true;
  }

  /**
   * A run with no sign of life (no message, card or question) for STUCK_MS, and not waiting on
   * you, is stopped and says so, instead of spinning forever.
   */
  private stopStuck(now = Date.now()) {
    for (const [botId, runId] of this.runOf) {
      const run = this.store.get("runs", runId);
      if (!run || run.status !== "running") continue;
      if (this.waitingTurn.has(runId)) { this.lastActivity.set(runId, now); continue; } // waiting for its turn in a group
      // The Mac asking about a folder (folder-access.ts) is waiting on you too, not stuck.
      const waiting = this.store.all("approvals").some((a) => a.run_id === runId && a.status === "pending")
        || this.store.all("questions").some((q) => q.bot_id === botId && q.status === "open")
        || waitingOnFolder(this.store, runId);
      const last = this.lastActivity.get(runId) ?? Date.parse(run.started_at ?? run.created_at);
      if (waiting || now - last < STUCK_MS) continue;
      this.store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: botId, kind: "status",
        body: `Parei: fiquei ${Math.round(STUCK_MS / 60_000)} minutos sem avançar. Me peça de novo, se quiser, talvez de outro jeito.`,
        payload: { stuck: true }, status: "error", client_id: null } as never);
      this.active.get(botId)?.abort();
    }
  }

  /** Tests: run the watchdog as if it were `now`. */
  checkStuck(now: number) { this.stopStuck(now); this.sweepOrphans(now); }

  /** A Bot's bubbles still "streaming" once it isn't working there: done (empty ones go), so "Digitando…" ends. */
  private closeStreaming(botId: string, conversationId?: string) {
    for (const m of this.store.all("messages")) {
      if (m.author_bot_id !== botId || m.status !== "streaming" || (conversationId && m.conversation_id !== conversationId)) continue;
      if (m.body.trim()) this.store.update("messages", m.id, { status: "done" }); else this.store.remove("messages", m.id);
    }
  }

  /**
   * What no turn on this Mac is behind anymore (a turn that ended without saying so, a write that
   * got lost): runs still "running" here end as interrupted, and their "Digitando…" goes. It used to
   * show "trabalhando · 2 h 51 min" with the Bot idle.
   */
  private sweepOrphans(now = Date.now()) {
    const live = new Set(this.runOf.values());
    const here = (this.store as { computerId?: string | null }).computerId;
    for (const r of this.store.all("runs")) {
      if ((r.status !== "running" && r.status !== "waiting_user") || live.has(r.id)) continue;
      // Waiting on cards that were all answered 10 minutes ago, on any computer: nothing will move it
      // anymore (the turn that asked is gone), and it held the Bot's whole queue. A restart didn't help
      // when another computer had claimed it (Pessoa1's Chefe, 22/10).
      if (r.status === "waiting_user" && answeredAndForgotten(this.store, r.id, now)) {
        this.store.update("runs", r.id, { status: "error", error: "interrupted", finished_at: new Date(now).toISOString() });
        continue;
      }
      const claimed = (r as Run & { claimed_by?: string | null }).claimed_by;
      if (here && claimed && claimed !== here) continue; // another computer's
      if (now - Date.parse(r.started_at ?? r.created_at) < 5 * 60_000) continue;
      this.store.update("runs", r.id, { status: "error", error: "interrupted", finished_at: new Date(now).toISOString() });
    }
    const busy = new Set(this.runOf.keys());
    for (const m of this.store.all("messages")) {
      if (m.status === "streaming" && m.author_bot_id && !busy.has(m.author_bot_id) && now - Date.parse(m.created_at) > 2 * 60_000) this.closeStreaming(m.author_bot_id);
    }
  }

  cancel(runId: string) {
    const run = this.store.get("runs", runId);
    if (!run) return;
    this.active.get(run.bot_id)?.abort();
    if (run.status === "queued") this.store.update("runs", runId, { status: "cancelled", finished_at: new Date().toISOString() });
  }

  /** Something a restart would cut short: a Bot working, a run waiting its turn, an approval pending. A
   *  question left unanswered for more than 12 hours doesn't hold an agent update back. */
  get busy(): boolean {
    if (this.active.size || this.approvals.size) return true;
    const day = Date.now() - 12 * 3600_000;
    return this.store.all("runs").some((r) => r.status === "queued" || r.status === "running"
      || (r.status === "waiting_user" && Date.parse(r.started_at ?? r.created_at) > day));
  }

  /** A turn is running in this botd right now (the cloud copy waits for none before handing back). */
  get working(): boolean { return this.active.size > 0; }

  /** Waits until every queued and running run has finished (tests). */
  async idle() {
    while (this.active.size || this.store.all("runs").some((r) => r.status === "queued")) await new Promise((r) => setTimeout(r, 10));
  }

  /** What the run asked for; the concrete engine is resolved (and recorded) when it starts. */
  private modelLabel(bot: Bot) {
    if (this.opts.modelOverride !== undefined) return this.opts.modelOverride ? "mock" : "scripted";
    return bot.model ?? this.store.settings().default_model ?? "auto";
  }

  private async bridge() {
    if (!this.opts.bridge) { this.opts.bridge = new ApprovalBridge(); await this.opts.bridge.start(); }
    // The VM's firewall lets this one port through to the Mac (OpenCode on the Bots' computer uses it).
    allowHostPort(Number(new URL(this.opts.bridge.url).port));
    return this.opts.bridge;
  }

  private tick() {
    if (this.ticking) return;
    if (this.store.settings().bots_paused) return;   // "Pausar todos os Bots": nothing new starts
    this.ticking = true;
    if (this.store.claimNext) {
      // Remote store: the database hands out runs (claim_run respects one active run per Bot).
      // A request that never answers (Supabase down, a 522) must not hold the lock forever: the Bots
      // would look alive but never take another message. After 30 s the lock lets go; a late answer
      // still launches its run (claim_run is atomic, so two loops can't take the same one).
      const claimNext = this.store.claimNext.bind(this.store);
      const release = setTimeout(() => { this.ticking = false; }, 30_000);
      release.unref();
      (async () => {
        try {
          for (let run = await claimNext(); run; run = await claimNext()) this.launch(run);
        } catch (e) { console.error("claim failed:", e); }
        finally { clearTimeout(release); this.ticking = false; }
      })();
      return;
    }
    try {
      // Your messages first, then the rest in order (as claim_run does in the database).
      const mine = (r: Run) => (r.trigger_message_id ? this.store.get("messages", r.trigger_message_id)?.author_kind === "user" : false);
      const queued = this.store.all("runs").filter((r) => r.status === "queued").sort((a, b) => Number(mine(b)) - Number(mine(a)));
      for (const run of queued) {
        if (run.status !== "queued" || this.active.has(run.bot_id) || this.store.get("bots", run.bot_id)?.paused) continue;
        this.store.update("runs", run.id, { status: "running", started_at: new Date().toISOString() });
        this.launch(run);
      }
    } finally { this.ticking = false; }
  }

  private launch(run: Run) {
    const ctl = new AbortController();
    // Asked from inside a thread: everything this Bot writes during the run goes to that thread.
    const parent = run.trigger_message_id ? this.store.get("messages", run.trigger_message_id)?.thread_parent_id : null;
    const route = `${run.conversation_id}:${run.bot_id}`;
    if (parent) threadRoutes.set(route, parent);
    // Answering on a call: its words stay in the call, not in the chat.
    const call = callOf(this.store, run);
    if (call) callRoutes.set(route, call.id);
    this.active.set(run.bot_id, ctl);
    this.runOf.set(run.bot_id, run.id);
    this.lastActivity.set(run.id, Date.now());
    this.takeTurn(run, ctl.signal, () => this.process(run, ctl.signal))
      .then(() => this.finish(run, ctl.signal.aborted ? "cancelled" : "done", null))
      .catch((e) => this.finish(run, ctl.signal.aborted ? "cancelled" : "error", String(e?.message ?? e)))
      .finally(() => { if (parent) threadRoutes.delete(route); if (call) callRoutes.delete(route); this.active.delete(run.bot_id); this.runOf.delete(run.bot_id); this.lastActivity.delete(run.id); this.resumeSetAside(run); this.tick(); });
  }

  /**
   * In a group, a message that names nobody is read once (group-triage.ts): the members it isn't
   * for end their run without a word, and the ones it is for work at the same time, like people
   * in a group chat. When it can't be read, Bots speak one at a time: each starts after the one
   * before has answered, and reads it.
   */
  private groupTurns = new Map<string, Promise<unknown>>();
  private waitingTurn = new Set<string>();
  private triaged = new Map<string, Promise<Set<string> | null>>();
  private triageJudge(runId?: string) { return this.opts.triage !== undefined ? this.opts.triage : this.opts.modelOverride !== undefined ? null : claudeJudge(runId ? { store: this.store, runId } : undefined); }
  private async takeTurn(run: Run, signal: AbortSignal, work: () => Promise<void>): Promise<void> {
    const conv = this.store.get("conversations", run.conversation_id);
    if (conv?.kind !== "group") return work();
    const trigger = run.trigger_message_id ? this.store.get("messages", run.trigger_message_id) : undefined;
    // Addressed already: the app said who it's for (payload.to: a reply, a name without @; the messages
    // are sealed, so it's the app that reads names). Those answer; the quick read is for messages to everyone.
    if (this.toEveryone(conv, trigger, run.bot_id)) {
      this.waitingTurn.add(run.id);
      const chosen = await this.triage(conv, trigger, run.id).finally(() => this.waitingTurn.delete(run.id));
      if (signal.aborted) return;
      if (chosen) {
        if (!chosen.has(run.bot_id)) return;   // not for this one: it stays out of it, no "trabalhando"
        return work();
      }
    }
    const before = this.groupTurns.get(conv.id) ?? Promise.resolve();
    const mine = (async () => {
      this.waitingTurn.add(run.id);
      try { await before.catch(() => {}); } finally { this.waitingTurn.delete(run.id); }
      if (signal.aborted) return;
      this.lastActivity.set(run.id, Date.now());
      await work();
    })();
    const tail = mine.catch(() => {});
    this.groupTurns.set(conv.id, tail);
    void tail.then(() => { if (this.groupTurns.get(conv.id) === tail) this.groupTurns.delete(conv.id); });
    return mine;
  }

  private withSteerNote(ctx: { text: string; rules: string }, run: Run) {
    // Woken by a late approval: that instruction is the turn, also in a group (where the context is the chat's new messages).
    const cue = run.trigger_message_id ? this.store.get("messages", run.trigger_message_id) : undefined;
    if (cue?.payload?.approval_resume) return { ...ctx, text: cue.body };
    const woke = this.woken.get(run.id);
    if (woke) { this.woken.delete(run.id); return { ...ctx, text: woke, rules: ctx.rules }; }
    if (this.checkingBack.delete(run.id)) {
      return { ...ctx, rules: [ctx.rules, "A few minutes ago you left something running (a render, a script, a download). Check once whether it finished: if it did, report the result; " +
        "if it's still running, say so in one line and call wake_when_done with its process id (or, without one, set a reminder with create_routine in_minutes) to look again. Don't start it again and don't wait in a loop."].filter(Boolean).join("\n\n") };
    }
    const sentBack = this.turnNotes.get(run.id);
    if (sentBack) { this.turnNotes.delete(run.id); return { ...ctx, rules: [ctx.rules, sentBack].filter(Boolean).join("\n\n") }; }
    if (this.continuing.delete(run.id)) {
      return { ...ctx, rules: [ctx.rules, "Your last turn ended right after you said what you were going to do, with no result yet. " +
        "Do it now and report what you found or made. Don't announce it again and don't start over; if something is really blocking you, say exactly what."].filter(Boolean).join("\n\n") };
    }
    if (this.restartedRuns.delete(run.id)) {
      return { ...ctx, rules: [ctx.rules, "The agent that runs you restarted in the middle of your last turn and cut it off. Pick it up where you stopped: " +
        "check what is already done (files, what you already said in this chat) and finish it, without starting over or repeating what you said. Don't mention the restart unless it changed something."].filter(Boolean).join("\n\n") };
    }
    if (this.resumed.delete(run.id)) {
      return { ...ctx, rules: [ctx.rules, "You set this work aside for a moment to answer the user in another chat. Pick it up again where you left off, " +
        "without starting over or repeating what you already said here."].filter(Boolean).join("\n\n") };
    }
    if (!this.steered.delete(`${run.bot_id}:${run.conversation_id}`)) return ctx;
    // Like two messages sent in a row: everything you wrote since this Bot last spoke is one turn.
    const msgs = this.store.all("messages").filter((m) => m.conversation_id === run.conversation_id && !m.thread_parent_id);
    const lastBot = msgs.map((m, i) => (m.author_kind === "bot" && m.author_bot_id === run.bot_id && m.kind === "text" ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
    const earlier = msgs.slice(lastBot + 1).filter((m) => m.author_kind === "user" && m.id !== run.trigger_message_id && m.body.trim()).map((m) => `- ${m.body.trim()}`);
    return { ...ctx, rules: [ctx.rules,
      (earlier.length ? `Before this message the user also wrote (unanswered, take it into account in the same reply):\n${earlier.join("\n")}\n\n` : "") +
      "You were stopped in the middle of your previous task because the user just sent a new message. Answer everything they wrote in one reply. " +
      "If the earlier task still makes sense after that, say in one line where you'll pick it up and continue it; if the user changed course, follow them, " +
      "and update your step list first (your to-do list or update_plan): remove what you won't do anymore, add what's new."].filter(Boolean).join("\n\n") };
  }

  /** Starts the Bot's next call turn ahead in this chat (cli-agent prepareCallTurn): Claude Code only. */
  private async prepareCall(conversationId: string) {
    const conv = this.store.get("conversations", conversationId);
    if (!conv || conv.bot_ids.length !== 1 || this.opts.modelOverride !== undefined) return;
    const bot = this.store.get("bots", conv.bot_ids[0]);
    if (!bot) return;
    const choice = splitChoice(bot.model ?? this.store.settings().default_model);
    // A Bot set to Claude Code only needs claude to be here: looking at every brain on this Mac (each one's
    // --version, Ollama, LM Studio) took seconds, and the next turn wasn't waiting yet when you answered quickly.
    const named = choice.engine === "cli:claude" && !!cliPath("claude");
    if (!named && (await resolveEngine(choice.engine))?.id !== "cli:claude") return;
    const run = { id: `spare-${randomUUID()}`, conversation_id: conv.id, bot_id: bot.id, trigger_message_id: null, status: "queued",
      created_at: new Date().toISOString() } as unknown as Run;
    await prepareCallTurn({
      store: this.store, run, bot, workspace: join(this.opts.workspaceRoot, "workspace"), cli: "claude",
      // A call is quick talk: the light setting, also for a Bot that rotates (rotation.ts).
      model: choice.model && choice.model !== ROTATE ? choice.model : CALL_MODEL, account: choice.account ?? undefined, bridge: await this.bridge(), waitForApproval: this.waitForApproval,
      signal: new AbortController().signal, persona: cliPersona(this.store, bot) + withServers(this.store, bot), context: turnContext(this.store, run, bot),
      handOff: () => "", call: true,
    });
  }

  private finish(run: Run, status: Run["status"], error: string | null) {
    const current = this.store.get("runs", run.id);
    endTimings(run.id, { engine: current?.engine ?? null, status });
    if (!current) return; // bot deleted meanwhile
    if (status === "done") void this.maybeSuggest(run).catch(() => {});
    this.store.update("runs", run.id, { status, error, finished_at: new Date().toISOString() });
    finishPlan(this.store, run.id, status === "done");   // its steps card closes, whatever the brain (plan.ts)
    // Three or more of its messages unread here: one line for them in the list (digest.ts).
    // (Not with a stand-in model, as in the tests: no real small model is called then, like the other quick reads.)
    // Links that lead nowhere come out of its answers (link-check.ts). Not in the tests: no network there.
    if (status === "done" && this.opts.modelOverride === undefined) void dropBrokenLinks(this.store, current).catch(() => {});
    if (status === "done" && this.opts.modelOverride === undefined) void digestUnread(this.store, run.conversation_id, claudeJudge({ store: this.store, runId: run.id })).catch(() => {});
    this.closeStreaming(run.bot_id, run.conversation_id);
    // On a call, the Bot's next turn starts now, so it answers your next words without starting up.
    if (status === "done" && callOf(this.store, run)) void this.prepareCall(run.conversation_id).catch(() => {});
    // A routine's own run (not a test) says it through the routine instead, once, not every night (routines.ts fatigue).
    const routineRow = run.routine_id ? this.store.all("routine_runs").find((x) => x.run_id === run.id) : undefined;
    if (status === "error" && !(routineRow && !routineRow.is_test)) {
      this.store.insert("messages", {
        conversation_id: run.conversation_id, author_kind: "system", author_bot_id: null, kind: "status",
        body: whatWentWrong(error, run.engine ?? null), payload: { error }, status: "error", client_id: null,
      } as never);
    }
    // Work another Bot passed along that ended in an error, or stuck: that Bot hears it, instead of waiting forever.
    const stuck = this.store.all("messages").some((m) => m.conversation_id === run.conversation_id && m.author_bot_id === run.bot_id && m.payload?.stuck && m.created_at >= (run.started_at ?? run.created_at));
    if (status === "error" || stuck) {
      const trigger = run.trigger_message_id ? this.store.get("messages", run.trigger_message_id) : undefined;
      const from = trigger?.kind === "handoff" && trigger.payload?.direction === "in" ? this.store.get("bots", String(trigger.payload.from_bot_id ?? "")) : undefined;
      const bot = this.store.get("bots", run.bot_id);
      if (from && bot) handOff(this.store, this.wake, run, bot, from.name, `Parei sem terminar o que você me pediu: ${stuck ? "fiquei muito tempo sem avançar" : whatWentWrong(error, run.engine ?? null)}. Decida se tento de novo, se passa para outro, ou se avisa o usuário.`);
    }
  }

  /** A Bot wakes another Bot (group @mention, handoff, handoff answer). */
  private wake: Enqueue = (botId, conversationId, trigger) => {
    if (this.store.get("bots", botId)) this.enqueue(botId, conversationId, trigger);
  };

  private waitForApproval = (id: string, signal?: AbortSignal) =>
    new Promise<"approved" | "rejected" | "expired">((resolve) => {
      // Nobody answered in time, or the turn was cut short (your new message): the card stays open and the
      // turn ends waiting for you; approving it later wakes the Bot to do it (resumeApproved). Every card,
      // not only the Claude Code steps: an expired one made the request vanish (Pessoa1, 22/10).
      const leaveOpen = () => { this.approvals.delete(id); waitOnCard(this.store, id); resolve("expired"); };
      // Already over before the wait began (the turn stopped, or the engine's deadline passed while the card was
      // being made): an "abort" listener added now would never fire, and it waited the full 15 minutes.
      if (signal?.aborted) return leaveOpen();
      const timer = setTimeout(leaveOpen, this.opts.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS);
      this.approvals.set(id, (d) => { clearTimeout(timer); resolve(d); });
      signal?.addEventListener("abort", () => { clearTimeout(timer); leaveOpen(); });
    });

  /**
   * You approved a card after the Bot had stopped waiting on it: a run in the same chat (the same
   * session, so it knows the task) does exactly that action and nothing else. The bridge lets only that
   * action through without a new card (approval-bridge.ts grantedApproval). Once per card.
   */
  private resumeApproved(id: string) {
    const a = this.store.get("approvals", id);
    if (!a || a.status !== "approved" || !a.payload?.waiting || a.payload?.resumed_run) return;
    const before = a.run_id ? this.store.get("runs", a.run_id) : undefined;
    if (!before || !this.store.get("bots", a.bot_id) || !this.store.get("conversations", before.conversation_id)) return;
    const cue = this.store.insert("messages", {
      conversation_id: before.conversation_id, author_kind: "system", author_bot_id: null, kind: "status", status: "done", client_id: null,
      body: approvedNowPrompt(a.summary, String(a.payload.tool ?? ""), String(a.payload.command ?? "")),
      payload: { hidden: true, approval_resume: a.id },
    } as never) as Message;
    const run = this.enqueue(a.bot_id, before.conversation_id, cue);
    this.store.update("approvals", a.id, { payload: { ...a.payload, resumed_run: run.id } });
  }

  private async process(run: Run, signal: AbortSignal) {
    const bot = this.store.get("bots", run.bot_id) as Bot;
    beginTimings(run.id, run.bot_id);
    // Onboarding (introduction + name) is scripted: instant, and costs nothing on any engine.
    if (this.onboarding(run, bot)) return;
    // The message that opens a topic is its title: nobody answers it (topics.ts).
    if (opensTopic(run.trigger_message_id ? this.store.get("messages", run.trigger_message_id) : undefined)) return;
    // The answer to "Quer que eu faça sozinho…?": scripted too, the routine made (or not) without the model.
    if (this.suggestionAnswer(run, bot)) return;
    // "Criar o time" or "Desfazer" on a team card (team-setup.ts): made or undone here, without the model.
    if (teamAnswer(this.store, this.wake, run, bot, (text) => this.say(run, bot, text))) return;
    this.dropAnsweredQuestions(run, bot);

    // A reaction, rarely: only to a short burst of enthusiasm or thanks (see expressiveReaction),
    // and not if this Bot reacted to your previous message too. In a group, only the Bot you named.
    const trigger = run.trigger_message_id ? this.store.get("messages", run.trigger_message_id) : undefined;
    if (trigger?.author_kind === "user" && addressed(this.store, run, bot)) {
      const emoji = expressiveReaction(trigger.body);
      const previous = this.store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_kind === "user" && m.id !== trigger.id).at(-1);
      const reactedLast = !!previous && this.store.all("reactions").some((r) => r.message_id === previous.id && r.by_bot_id === bot.id);
      if (emoji && !reactedLast) reactAsBot(this.store, trigger, bot, emoji);
    }
    const since = now();
    // "/compactar": the chat so far as a summary (the small model), and a fresh session from it at the next message.
    if (trigger?.author_kind === "user" && COMPACT_COMMAND.test(trigger.body)) {
      const judge = this.opts.modelOverride !== undefined ? null : claudeJudge({ store: this.store, runId: run.id });
      const summary = await compactChat(this.store, run.conversation_id, judge).catch(() => null);
      this.store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status",
        body: summary ? "Compactei a conversa: a próxima mensagem começa leve, a partir de um resumo do que foi dito. O histórico continua aqui."
          : "Comecei do zero: não consegui resumir agora, então a próxima mensagem vai numa conversa nova com as últimas mensagens. O histórico continua aqui.",
        payload: summary ? { compact: summary } : {}, status: "done", client_id: null } as never);
      return;
    }
    // "/clear": no turn, just a fresh session from the next message (sessionWornOut sees it).
    if (trigger?.author_kind === "user" && CLEAR_COMMAND.test(trigger.body)) {
      this.store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status",
        body: "Comecei do zero: a próxima mensagem vai numa conversa nova. O histórico continua aqui.", payload: {}, status: "done", client_id: null } as never);
      return;
    }
    await this.think(run, bot, signal);
    dropQuestionEcho(this.store, run, bot, since);
    dropCueEcho(this.store, run, bot, since);
    if (!signal.aborted) this.textCommands(run, bot, since);
    // Whether this reply is really the end of the turn (turn-end.ts), decided before anyone is woken with it.
    const ending = signal.aborted ? "done" : await this.turnEnding(run, bot, since, signal);
    // Cut short to read your message: the run that picks it up again passes it along; this one woke the
    // other Bot with half an answer, and then again with the whole one (Pessoa1, 22/10).
    if (!signal.aborted) afterTurn(this.store, this.wake, run, bot, since, { carriesOn: this.carriesOn(run, bot, since) || ending !== "done" });
    if (!signal.aborted) this.checkWaiting(run, bot, since);
    if (!signal.aborted) void this.teammatesReact(run, bot, since);
    if (!signal.aborted) this.keepGoing(run, bot, since, ending);
  }

  /** After a Bot speaks in a group, teammates may react with an emoji (a newcomer gets 👋), like people do. */
  private async teammatesReact(run: Run, bot: Bot, since: string) {
    const conv = this.store.get("conversations", run.conversation_id);
    if (conv?.kind !== "group") return;
    const said = this.store.all("messages").filter((m) => m.conversation_id === conv.id && m.author_bot_id === bot.id && m.kind === "text" && m.status === "done" && m.created_at >= since && !m.thread_parent_id).at(-1);
    if (!said) return;
    for (const [id, emoji] of await teammateReactions(this.store, conv, said, this.triageJudge(run.id)).catch(() => [])) {
      const mate = this.store.get("bots", id);
      if (mate) reactAsBot(this.store, said, mate, emoji);
    }
  }

  /**
   * You wrote something else instead of picking an option: this Bot's open questions in that chat
   * are over (they'd keep the chat "Esperando sua resposta" forever).
   */
  private dropAnsweredQuestions(run: Run, bot: Bot) {
    const trigger = run.trigger_message_id ? this.store.get("messages", run.trigger_message_id) : undefined;
    if (trigger?.author_kind !== "user" || trigger.payload?.answers_question_id) return;
    for (const q of this.store.all("questions")) {
      if (q.bot_id !== bot.id || q.status !== "open") continue;
      const m = this.store.get("messages", q.message_id);
      if (m && m.conversation_id === run.conversation_id && m.created_at < trigger.created_at) this.store.update("questions", q.id, { status: "dismissed" } as never);
    }
  }

  /**
   * Engines without the Bots' tools (Antigravity, Grok) act by writing a line in their reply:
   * "/lembrar em 10 min: …" or "/lembrar às 15:00: …" sets a one-time reminder, "/mandar para Nome: …"
   * passes work to another Bot. The line leaves the message; what happened is said instead.
   */
  private textCommands(run: Run, bot: Bot, since: string) {
    const engine = run.engine ?? "";
    if (!/^cli:(antigravity|grok)/.test(engine)) return;
    for (const m of this.store.all("messages").filter((x) => x.conversation_id === run.conversation_id && x.author_bot_id === bot.id && x.kind === "text" && x.created_at >= since)) {
      const notes: string[] = [];
      const shells: string[] = [];
      const kept = m.body.split("\n").filter((line) => {
        const c = parseTextCommand(line, new Date(), this.store.settings().timezone);
        if (!c) return true;
        if (c.kind === "remind") {
          const r = createRoutine(this.store, bot, { name: c.what.slice(0, 60), instructions: c.what, ...(c.minutes !== undefined ? { in_minutes: c.minutes } : { at: c.at }) });
          notes.push(r.startsWith("Refused") ? `Não consegui marcar o lembrete: ${r.replace(/^Refused: /, "")}` : `Lembrete marcado: ${c.when}.`);
        } else if (c.kind === "shell") {
          shells.push(c.command);
          notes.push(`Rodando no computador dos Bots: ${c.command.slice(0, 80)}`);
        } else if (c.kind === "keep") {
          remember(this.store, bot, run, "fact", c.what);
          notes.push("Guardei na memória.");
        } else {
          const r = handOff(this.store, this.wake, run, bot, c.to, c.what);
          notes.push(/^(Sent to|Asked)/.test(r) ? `Mandei para ${c.to}.` : `Não consegui mandar para ${c.to}.`);
        }
        return false;
      });
      if (!notes.length) continue;
      const body = kept.join("\n").trim();
      if (body) this.store.update("messages", m.id, { body }); else this.store.remove("messages", m.id);
      this.store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status",
        body: notes.join(" "), payload: {}, status: "done", client_id: null } as never);
      if (shells.length) void this.runShells(run, bot, shells);
    }
  }

  /** /computador: the commands run on the Bot's screen of the Bots' computer; the output comes back as its next turn. */
  private shellRounds = new Map<string, number>();
  private async runShells(run: Run, bot: Bot, commands: string[]) {
    const key = run.trigger_message_id ?? run.id;
    const n = this.shellRounds.get(key) ?? 0;
    if (n >= 8) return;   // a Bot that keeps asking for commands stops after a few rounds per message
    this.shellRounds.set(key, n + 1);
    const outputs: string[] = [];
    for (const c of commands.slice(0, 5)) {
      const r = await vmShell(c, { timeoutMs: 10 * 60_000, screen: screenOf(bot.id) }).catch((e: Error) => ({ exit_code: -1, output: e.message }));
      outputs.push(`$ ${c}\n(exit ${r.exit_code})\n${String(r.output ?? "").slice(-4000)}`);
    }
    const cue = this.store.insert("messages", {
      conversation_id: run.conversation_id, author_kind: "system", author_bot_id: null, kind: "status",
      body: `[Saída dos comandos no computador dos Bots]\n${outputs.join("\n\n")}\n[Continue o trabalho com isso. Para outro comando, use /computador: de novo.]`,
      payload: { hidden: true, shell_output: true }, status: "done", client_id: null,
    } as never) as Message;
    this.wake(bot.id, run.conversation_id, cue);
  }

  /** How many times a Bot carried on by itself after the same message (at most MAX_KEEP_GOING). */
  private keptGoing = new Map<string, number>();
  private continuing = new Set<string>();
  /**
   * A turn that ended right after announcing work ("Vou buscar…", "Agora vou ler…") with nothing to
   * show for it: the Bot carries on by itself, instead of waiting for the user to say "e aí?".
   */
  /** It left something running: one look a few minutes later, in the same session, never a loop. */
  private checkBack(run: Run, bot: Bot, since: string) {
    const key = run.trigger_message_id;
    if (!key || run.routine_id || run.intro || callOf(this.store, run) || this.checkedBack.has(key)) return;
    const last = this.store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_bot_id === bot.id && m.created_at >= since && m.kind === "text").at(-1);
    if (!last || !leftRunning(last.body)) return;
    this.checkedBack.add(key);
    setTimeout(() => {
      // You wrote meanwhile, or it's already working there: that turn sees how it's going.
      const newer = this.store.all("messages").some((m) => m.conversation_id === run.conversation_id && m.author_kind === "user" && m.created_at > last.created_at);
      const busy = this.store.all("runs").some((r) => r.bot_id === bot.id && r.conversation_id === run.conversation_id && ["queued", "running", "waiting_user"].includes(r.status));
      if (newer || busy || !this.store.get("bots", bot.id)) return;
      const again = this.enqueue(bot.id, run.conversation_id, this.store.get("messages", key) ?? null);
      this.checkingBack.add(again.id);
    }, CHECK_BACK.ms).unref?.();
  }

  /** Wait nudges per Bot and group in the last hour: at most two, never a loop. */
  private waitNudges = new Map<string, number[]>();
  /**
   * It ended waiting for teammates that aren't working anymore (Clara had finished at 17:08, Otto said he'd wait
   * for her at 17:11 and stayed there, Alex 28/10): a few minutes later, if it's still waiting and they're
   * still idle, it's woken once to check whether what it waits for is there, or to ask for it.
   */
  private checkWaiting(run: Run, bot: Bot, since: string) {
    const last = this.store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_bot_id === bot.id && m.created_at >= since && m.kind === "text").at(-1);
    const awaited = Array.isArray(last?.payload?.waiting_for) ? last!.payload.waiting_for as string[] : [];
    if (!last || !awaited.length) return;
    const busy = (id: string) => this.store.all("runs").some((r) => r.bot_id === id && r.conversation_id === run.conversation_id && ["queued", "running", "waiting_user"].includes(r.status));
    const key = `${run.conversation_id}|${bot.id}`;
    const recent = (this.waitNudges.get(key) ?? []).filter((t) => Date.now() - t < 3600_000);
    if (recent.length >= 2) return;
    setTimeout(() => {
      const mine = this.store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_bot_id === bot.id && m.kind === "text").at(-1);
      if (mine?.id !== last.id || busy(bot.id) || awaited.some(busy) || !this.store.get("bots", bot.id)) return;
      this.waitNudges.set(key, [...recent, Date.now()]);
      const names = awaited.map((id) => this.store.get("bots", id)?.name).filter(Boolean) as string[];
      const cue = this.store.insert("messages", {
        conversation_id: run.conversation_id, author_kind: "system", author_bot_id: null, kind: "text", status: "done", client_id: null,
        body: waitNudge(names), payload: { hidden: true, wait_nudge: true },
      } as never) as Message;
      this.enqueue(bot.id, run.conversation_id, cue);
    }, CHECK_BACK.ms).unref?.();
  }

  /** Whether this turn ended announcing work it will now carry on by itself (keepGoing), still within the limit. */
  private carriesOn(run: Run, bot: Bot, since: string) {
    return this.announcedWork(run, bot, since) && (this.keptGoing.get(run.trigger_message_id ?? "") ?? 0) < MAX_KEEP_GOING;
  }
  private announcedWork(run: Run, bot: Bot, since: string) {
    const key = run.trigger_message_id;
    if (!key || run.routine_id || run.intro || callOf(this.store, run)) return false;
    const mine = this.store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_bot_id === bot.id && m.created_at >= since);
    if (mine.some((m) => ["question", "approval", "draft", "file"].includes(m.kind) || (m.kind === "status" && m.status === "error"))) return false;
    const last = mine.filter((m) => m.kind === "text").at(-1);
    return !!last && announcesWork(last.body);
  }
  private checkingBack = new Set<string>();
  private checkedBack = new Set<string>();
  /** Runs woken because something a Bot left running ended (wake_when_done), with what they read. */
  private woken = new Map<string, string>();
  /** wake_when_done: a watched process ended (or ran out of time), so its Bot is woken in that chat. */
  private checkWatches(now = Date.now()) {
    const list = loadWatches();
    if (!list.length) return;
    const keep = list.filter((w) => alive(w.pid) && now - w.started < WATCH_MAX_MS);
    for (const w of list) {
      if (keep.includes(w)) continue;
      // Only this computer's own Bots (a colleague's Bot in a shared group is woken on theirs).
      if (!this.store.all("bots").some((b) => b.id === w.bot_id) || !this.store.get("conversations", w.conversation_id)) continue;
      const run = this.enqueue(w.bot_id, w.conversation_id, null);
      this.woken.set(run.id, wakeText(w, now));
    }
    if (keep.length !== list.length) saveWatches(keep);
  }
  /** Extra turns given per message (turn-end.ts), with how many calls the run had made at the last one. */
  private turnsBack = new Map<string, { n: number; calls: number }>();
  /** The note a run sent back to work reads first. */
  private turnNotes = new Map<string, string>();

  /**
   * How this turn ends: "done", or back to work with a note. Only for a message from you or a routine's cue, never
   * while something waits on you (a question, an approval, a draft) or after an error, and within TURN_END's budget.
   */
  private async turnEnding(run: Run, bot: Bot, since: string, signal: AbortSignal): Promise<TurnVerdict> {
    const key = run.trigger_message_id;
    const trigger = key ? this.store.get("messages", key) : undefined;
    // A call (and the line that closes it) is spoken, never sent back to work.
    if (!trigger || run.intro || callOf(this.store, run) || trigger.payload?.call_end || trigger.payload?.voice_call || this.announcedWork(run, bot, since)) return "done";
    const request = trigger.author_kind === "user" ? trigger.body : run.routine_id ? routinePrompt(trigger.payload, trigger.body) ?? "" : "";
    if (!request.trim()) return "done";
    const mine = this.store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_bot_id === bot.id && m.created_at >= since);
    if (mine.some((m) => ["question", "approval", "draft"].includes(m.kind) || (m.kind === "status" && m.status === "error"))) return "done";
    // It already set up its own return (a one-time routine, a watch): that promise is covered.
    if (comesBack(trailOf(run.id))) return "done";
    const used = this.turnsBack.get(key!) ?? { n: 0, calls: 0 };
    const calls = trailOf(run.id).length;
    if (used.n >= (run.routine_id ? TURN_END.routineMax : TURN_END.maxPerRun)) return "done";
    // A second time back only if the first one moved something (it made calls since).
    if (used.n > 0 && calls <= used.calls) return "done";
    const reply = mine.filter((m) => m.kind === "text" && !m.payload?.ack).map((m) => m.body).join("\n\n");
    const engine = this.store.get("runs", run.id)?.engine ?? "";
    const facts = { request, reply, tried: trailOf(run.id).map(callLine), means: turnMeans(engine) };
    const judge = this.opts.turnEnd !== undefined ? this.opts.turnEnd : this.opts.modelOverride !== undefined ? null : claudeJudge({ store: this.store, runId: run.id });
    const verdict = await decideTurnEnd(judge, facts, { signal });
    if (verdict !== "done") {
      this.turnsBack.set(key!, { n: used.n + 1, calls });
      this.turnNotes.set(key!, turnNote(verdict, facts));
    }
    return verdict;
  }

  /** How far each run's trail was already judged for loops, how many times a message's work was stopped for one. */
  private loopSeen = new Map<string, number>();
  private loopHits = new Map<string, number>();
  private loopChecking = new Set<string>();

  /**
   * A call or result came in: if the trail shows a loop (stuck.ts) and the small model confirms it, the turn stops.
   * The first time it starts again with "try another way"; the second time the chat says it stopped and why.
   */
  private watchLoop(runId: string, trail: TrailCall[]) {
    if (this.loopChecking.has(runId)) return;
    const run = this.store.get("runs", runId);
    if (!run || run.status !== "running") return;
    const signal = stuckSignal(trail, this.loopSeen.get(runId) ?? 0);
    if (!signal) return;
    this.loopSeen.set(runId, trail.length);
    this.loopChecking.add(runId);
    const trigger = run.trigger_message_id ? this.store.get("messages", run.trigger_message_id) : undefined;
    const judge = this.opts.turnEnd !== undefined ? this.opts.turnEnd : this.opts.modelOverride !== undefined ? null : claudeJudge({ store: this.store, runId });
    void confirmStuck(judge, signal, trigger?.body ?? "", trail).then((stuck) => {
      this.loopChecking.delete(runId);
      const live = this.store.get("runs", runId);
      if (!stuck || !live || live.status !== "running" || this.runOf.get(live.bot_id) !== runId) return;
      const key = live.trigger_message_id ?? runId;
      const hits = (this.loopHits.get(key) ?? 0) + 1;
      this.loopHits.set(key, hits);
      const bot = this.store.get("bots", live.bot_id);
      if (hits === 1 && trigger) {
        this.active.get(live.bot_id)?.abort();
        const again = this.enqueue(live.bot_id, live.conversation_id, trigger);
        this.turnNotes.set(again.id, stuckNote(signal, trail));
        return;
      }
      this.store.insert("messages", { conversation_id: live.conversation_id, author_kind: "bot", author_bot_id: live.bot_id, kind: "status",
        body: stuckStop(bot?.name ?? "O Bot", signal), payload: { stuck: true, loop: signal }, status: "error", client_id: null } as never);
      this.active.get(live.bot_id)?.abort();
    }).catch(() => this.loopChecking.delete(runId));
  }

  private keepGoing(run: Run, bot: Bot, since: string, ending: TurnVerdict = "done") {
    if (ending !== "done" && run.trigger_message_id) {
      const again = this.enqueue(bot.id, run.conversation_id, this.store.get("messages", run.trigger_message_id) ?? null);
      const note = this.turnNotes.get(run.trigger_message_id);
      if (note) this.turnNotes.set(again.id, note);
      this.turnNotes.delete(run.trigger_message_id);
      return;
    }
    if (!this.announcedWork(run, bot, since)) return this.checkBack(run, bot, since);
    const key = run.trigger_message_id!;
    const n = this.keptGoing.get(key) ?? 0;
    if (n >= MAX_KEEP_GOING) {
      // It said it'd go on, again, after carrying on by itself this many times: say it stopped, not nothing.
      this.store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status",
        body: `${bot.name} parou aqui, depois de seguir sozinho ${MAX_KEEP_GOING} vezes. Diga "continua" para ele ir em frente.`, payload: {}, status: "done", client_id: null } as never);
      this.keptGoing.set(key, n + 1);
      return;
    }
    this.keptGoing.set(key, n + 1);
    const trigger = this.store.get("messages", key) ?? null;
    const again = this.enqueue(bot.id, run.conversation_id, trigger);
    this.continuing.add(again.id);
  }

  private async think(run: Run, bot: Bot, signal: AbortSignal) {
    // From a call: speak the reply as it's written.
    const call = callOf(this.store, run);
    if (call && this.store.broadcast) void speakRun(this.store, run, call, (ch, ev, p) => this.store.broadcast!(ch, ev, p), undefined, undefined, undefined, () => callLinks.pending(call.id));
    await this.store.refreshSettings?.().catch(() => {});          // a name changed in the app since the last run
    // A group with colleagues works in its own folder: the rest of the workspace is yours alone.
    const workspace = groupWorkspace(this.store, run, join(this.opts.workspaceRoot, "workspace"));
    const lost = await fetchUploads(this.store, run, workspace);
    // Audio you sent: its words, before the Bot reads the message (audio-text.ts).
    await transcribeAttachments(this.store, run, workspace).catch(() => ({}));
    if (lost.length) this.store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id,
      kind: "status", body: `Não consegui baixar ${lost.join(", ")} do iPhone.`, payload: {}, status: "done", client_id: null } as never);

    let model: LanguageModel | null;
    if (this.opts.modelOverride !== undefined) {
      model = this.opts.modelOverride;
    } else {
      const choice = splitChoice(bot.model ?? this.store.settings().default_model);
      const wanted = choice.engine;
      // A Bot set to an engine that isn't set up yet (Codex before its sign-in): say how, don't switch engines.
      // In the cloud, a sign-in missing may be the Mac's still on its way: look for it now, then check again.
      let pending = await engineNeedingSetup(wanted);
      if (pending && ROLE === "cloud" && await pullBrainsNow()) pending = await engineNeedingSetup(wanted, true);
      if (pending) return this.say(run, bot, ROLE === "cloud"
        ? `Este Bot usa o ${pending.label}, e a nuvem ainda não tem o seu login dele. Ele vem do seu Mac: abra o Bots no Mac (com o ${pending.label} conectado em Cérebro) e mande de novo em uns minutos.`
        : `Este Bot usa o ${pending.label}, que ainda não está pronto. ${pending.setup}`);
      const engine = await resolveEngine(wanted);
      if (!engine) return this.noEngine(run, bot);
      this.store.update("runs", run.id, { model: engine.id, engine: engine.id });
      run.engine = engine.id;
      if (engine.kind === "cli") {
        // Brain rotation (rotation.ts): light or strong for this message, in this brain's terms.
        const rotation = (engineId: string, ch: { model: string | null }) => {
          if (ch.model !== ROTATE) return { model: ch.model ?? (call && engineId === "cli:claude" ? CALL_MODEL : undefined), note: "" };
          const trigger = run.trigger_message_id ? this.store.get("messages", run.trigger_message_id) : undefined;
          const said = trigger?.author_kind === "user" ? trigger.body : "";
          const atts = ((trigger?.payload as { attachments?: unknown[] } | undefined)?.attachments ?? []).length;
          const { level, change } = call ? { level: "light" as const, change: null } : levelFor(bot.id, run.conversation_id, said, atts);
          const r = rotated(engineId.slice(4), level, engine.models ?? []);
          const { line, note } = rotationNote(change, r.name);
          if (line && r.name) this.store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status", status: "done", client_id: null,
            body: line, payload: { brain_level: level } } as never);
          return { model: r.model, effort: r.effort, note };
        };
        const cliTurn = async (engineId: string, ch: { model: string | null; account: string | null }, note = "") => {
          const rot = rotation(engineId, ch);
          return runCliTurn({
          store: this.store, run, bot, workspace,
          cli: engineId.slice(4) as CliName, model: rot.model, effort: rot.effort, account: ch.account ?? undefined, bridge: await this.bridge(), waitForApproval: this.waitForApproval,
          signal, persona: cliPersona(this.store, bot) + withServers(this.store, bot), context: withNote(this.withSteerNote(turnContext(this.store, run, bot), run), [note, rot.note].filter(Boolean).join("\n\n")),
          handOff: (to, text) => handOff(this.store, this.wake, run, bot, to, text),
          postToGroup: (group, text) => postToGroup(this.store, this.wake, run, bot, group, text),
          createTeam: (input) => createTeam(this.store, this.wake, bot, input),
          wake: this.wake, narrate: this.triageJudge(run.id),
          });
        };
        // The next try resumes the session without what the failed one did: it's told what was already said and
        // sent, or the Bot answered, and asked the other Bot, all over again: the "2 ou 3 vezes" (Pessoa1, 22/10).
        const turnStart = now();
        const alreadyDone = () => {
          const done = this.store.all("messages").filter((m) => m.author_bot_id === bot.id && m.created_at >= turnStart && !["status", "file"].includes(m.kind) && m.body.trim() !== "");
          return done.length ? "Your previous attempt at this turn was cut off by an error after you had already sent these (the user and the other Bots have them):\n" +
            done.map((m) => `- ${m.kind === "handoff" || m.conversation_id !== run.conversation_id ? "(to another Bot) " : ""}${m.body.replace(/\s+/g, " ").slice(0, 300)}`).join("\n") +
            "\nDon't send them again and don't redo what they say was done; carry on from there, or end the turn if nothing is left." : "";
        };
        try {
          try {
            return await cliTurn(engine.id, choice);
          } catch (e) {
            // The connection to the engine's servers dropped mid-task: once more, a few seconds later,
            // before showing an error (it's usually a blip of the Mac's internet).
            // Twice more, the second after 20 s: the engine's servers busy (503) or a dropped connection
            // kept the whole Antigravity team erroring for minutes (Pessoa7, 21/10).
            let last = e;
            for (const wait of NETWORK_RETRY_WAITS()) {
              if (!isNetworkError(last) || signal.aborted) throw last;
              console.log(`run ${run.id.slice(0, 8)}: connection dropped (${String((last as Error).message).slice(0, 120)}); trying again in ${wait / 1000} s`);
              await new Promise((r) => setTimeout(r, wait));
              if (signal.aborted) throw last;
              try { return await cliTurn(engine.id, choice, alreadyDone()); } catch (again) { last = again; }
            }
            throw last;
          }
        } catch (e) {
          // The account ran out of usage: carry on with the Bot's reserve brain, if it has one.
          const reserve = fallbackOf(bot.model);
          if (!reserve || !isLimitError(e) || signal.aborted) throw e;
          const rc = splitChoice(reserve);
          const other = await resolveEngine(rc.engine);
          if (!other || other.kind !== "cli" || (other.id === engine.id && rc.model === choice.model && rc.account === choice.account)) throw e;
          this.store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "status", status: "done", client_id: null,
            body: `${engine.label} chegou no limite de uso; continuei com ${other.label}${rc.model ? ` (${rc.model === ROTATE ? ROTATE_LABEL : rc.model})` : ""}, a reserva deste Bot.`, payload: { fallback: true } } as never);
          this.store.update("runs", run.id, { model: other.id, engine: other.id });
          run.engine = other.id;
          return await cliTurn(other.id, rc, alreadyDone());
        }
      }
      if (engine.kind === "local") model = localLanguageModel(engine.id);
      // The model the Bot picked for this provider (OpenRouter's list), else the provider's default.
      else { forgetKeys(); model = languageModel(choice.model ? `${engine.id.split("/")[0]}/${choice.model}` : engine.id); }
    }
    if (!model) return this.noEngine(run, bot);

    const tools = makeTools({ store: this.store, run, bot, workspace, waitForApproval: this.waitForApproval,
      handOff: (to, text) => handOff(this.store, this.wake, run, bot, to, text),
      postToGroup: (group, text) => postToGroup(this.store, this.wake, run, bot, group, text),
      createTeam: (input) => createTeam(this.store, this.wake, bot, input) });
    // The notes a run starts with (sent back to work, stopped to read your message, carrying on) reach this engine too:
    // only the agent CLIs got them before.
    const team = this.withSteerNote(turnContext(this.store, run, bot), run).rules;
    // The apps you connected (Notion, Slack…), as for every other brain; in a group with colleagues, only
    // the ones you freed there, and no commands on your Mac unless you freed them.
    Object.assign(tools, await appTools(this.store, run, bot, this.waitForApproval).catch(() => ({})));
    limitToGroup(this.store, run, tools);
    // The Bots' computer: its browser on this Bot's own screen, in four simple steps.
    let web: ReturnType<typeof simpleBrowserTools> | null = null;
    let holding: NodeJS.Timeout | null = null;
    // Kept off by you (Ajustes, vm.ts startsByItself): no browser this turn, rather than one that never starts.
    const vm = groupAllows(this.store, run.conversation_id, "computer") ? await vmState() : "missing";
    if (vm !== "missing" && !(vm === "stopped" && !startsByItself())) {
      const screen = await waitForScreen(bot.id, signal, () => {});
      if (screen !== null) {
        // The computer wakes on the first browser command (cli-agent.ts onUse), not now.
        const cdp = `http://127.0.0.1:${await startCdpRelay({ host: "127.0.0.1", port: cdpPort(screen) }, 0, screen, { wake: () => ensureBrowser(screen, (what, ms) => addSpan(run.id, what, ms), bot.id), used: touch })}`;
        web = simpleBrowserTools(cdp);
        Object.assign(tools, web.tools);
        holding = setInterval(() => holdScreen(bot.id), 60_000);
      }
    }
    try {
    const result = streamText({
      model,
      // Two parts, steadiest first: what rarely changes (who you are, the rules) is one cached block; what changes
      // between turns (a call, the team's board, the memory) comes after it, so it never spoils the cache above.
      system: cachedSystem(
        `${systemPrompt(bot, workspace, this.store.settings())}${serverBlock(this.store, bot)}${withServers(this.store, bot)}\n\n${computerRules(this.store.settings().local_execution).split("\n").filter((l) => !l.includes("browser_")).join("\n")}${web ? "\n" + SIMPLE_BROWSER_RULE : ""}\n\n${SKILLS_RULE}\n${SAVED_SKILLS_RULE}\n${skillsPrompt(this.store, bot)}\n${VOICE_MEMO_RULE}\n${PDF_RULE}\n${VIDEO_RULE}\n${SLIDES_RULE}\n${PAGES_RULE}\n${CONNECTOR_RULE}\n${GENUI_RULE}\n${directRule(this.store.settings())}\n\n${SOURCES_RULE}\n${UNTRUSTED_RULE}\n\n${ROUTINES_RULE}\n${isMain(this.store, bot) ? CREATE_BOT_RULE + "\n" + TEAM_RULE + "\n" + TEAM_SETUP_RULE + "\n" : createRule(this.store, bot) ? createRule(this.store, bot) + "\n" : ""}${frameioConnection(this.store, undefined, bot.id) ? FRAMEIO_RULE + "\n" : ""}${messagingOn() ? RELAY_RULE + "\n" : ""}${keysRule()}\n${paymentsRule()}\n${timeNote(this.store, false)}\n\n${MEMORY_RULES}`,
        `${callOf(this.store, run) ? CALL_RULE + "\n\n" : ""}${team ? team + "\n\n" : ""}${memoryPrompt(this.store, bot.id)}${
          // What was said with the user in its other chats since it last spoke here (a DM's thread in a channel).
          (run.trigger_message_id && this.store.get("messages", run.trigger_message_id)?.author_kind === "user") ? elsewhereNote(this.store, bot, run.conversation_id) : ""}`),
      messages: withClock(history(this.store, run, bot), this.store),
      tools,
      // A backstop only: a loop is caught by stuck.ts long before; 25 used to cut real work short.
      stopWhen: [stepCountIs(200), hasToolCall("ask_question"), hasToolCall("show_preview"), hasToolCall("ask_briefing")],
      abortSignal: signal,
    });

    // Stream text into a chat message. A tool call closes the current bubble, so text
    // before and after tools lands in separate messages (ack → artifacts → summary).
    let current: Message | null = null;
    let buffer = "";
    let lastFlush = 0;
    let tail: ReturnType<typeof setTimeout> | null = null;
    const flush = (final: boolean) => {
      if (final && tail) { clearTimeout(tail); tail = null; }
      if (!current) return;
      this.store.update("messages", current.id, { body: buffer, status: final ? "done" : "streaming" });
      lastFlush = Date.now();
    };
    // The Bot's message appears once its text can't be the group "stay quiet" marker.
    const close = () => {
      if (current) { buffer = dropSilent(buffer); if (buffer && buffer !== SILENT) flush(true); else this.store.remove("messages", current.id); }
      current = null; buffer = "";
    };

    // Modo direto, as on the other engines (cli-agent.ts): what it wrote before a step stays out of the chat,
    // kept aside in case the turn ends on that step (then it was the result). On a call it talks as usual.
    const direct = !!this.store.settings().direct_mode && !callOf(this.store, run);
    let held = "";
    for await (const part of result.fullStream) {
      if (part.type === "text-delta") {
        if (part.text.trim()) held = "";
        buffer += part.text;
        if (!current && maybeSilent(buffer)) continue;
        if (!current) {
          current = this.store.insert("messages", {
            conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "text",
            body: "", payload: {}, status: "streaming", client_id: null,
          } as never) as Message;
        }
        if (Date.now() - lastFlush > STREAM_FLUSH_MS) flush(false);
        // The tail of a burst (the last few letters before the engine goes quiet to think or run a
        // tool) is written shortly after too: it used to wait for the next event, leaving "T▍" on screen.
        else if (!tail) tail = setTimeout(() => { tail = null; if (current?.status !== "done") flush(false); }, STREAM_FLUSH_MS * 2);
      } else if (part.type === "tool-call") {
        noteCall(run.id, part.toolName, part.input, Date.now(), part.toolCallId);
        if (direct) {
          const said = dropSilent(buffer).trim();
          held = said && said !== SILENT ? said : "";
          if (current) this.store.remove("messages", current.id);
          current = null;
        } else close();
        buffer = "";
      } else if (part.type === "tool-result") {
        noteResult(run.id, part.toolCallId, part.output, false);
      } else if (part.type === "tool-error") {
        noteResult(run.id, part.toolCallId, String(part.error), true);
      } else if (part.type === "error") {
        close();
        throw part.error instanceof Error ? part.error : new Error(String(part.error));
      }
    }
    close();
    if (direct && held) this.store.insert("messages", { conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: held, payload: {}, status: "done", client_id: null } as never);
    try {
      const u = await result.totalUsage, input = u.inputTokens ?? 0, output = u.outputTokens ?? 0;
      addUsage(this.store, run.id, { input, output, costUsd: estimateCostUsd(String(this.store.get("runs", run.id)?.model ?? ""), input, output, u.inputTokenDetails?.cacheReadTokens ?? 0) });
    } catch { /* no usage reported */ }
    } finally { await web?.close(); if (holding) { clearInterval(holding); dropScreen(bot.id); } }
  }

  private say(run: Run, bot: Bot, body: string, kind: "text" | "question" = "text", payload: Record<string, unknown> = {}) {
    return this.store.insert("messages", {
      conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind, body, payload,
      status: "done", client_id: null,
    } as never) as Message;
  }

  /** The first conversation (see onboarding.ts). Returns true when it handled the run. */
  private onboarding(run: Run, bot: Bot): boolean {
    if (isTemplateIntro(run, bot)) return false; // the engine introduces it (TEMPLATE_INTRO)
    if (run.intro) {
      this.say(run, bot, COPY.hello);
      this.ask(run, bot, COPY.focus, FOCUSES.map((f) => f.option), "focus");
      return true;
    }
    const trigger = run.trigger_message_id ? this.store.get("messages", run.trigger_message_id) : undefined;
    const answered = trigger?.payload?.answers_question_id as string | undefined;
    if (!trigger || !answered) return false;
    const question = this.store.get("questions", answered);
    const step = question ? this.store.get("messages", question.message_id)?.payload?.onboarding as OnboardingStep | undefined : undefined;
    const answer = trigger.body.trim();

    if (step === "focus") {
      const focus = focusFor(answer);
      const current = this.store.get("bots", bot.id)!;
      this.store.update("bots", bot.id, {
        ...(current.description.trim() ? {} : { description: (focus?.role ?? answer).slice(0, 4000) }),
        ...(focus && !current.label ? { label: focus.label } : {}),
      });
      this.say(run, bot, COPY.focused(focus));
      if (current.name === DEFAULT_BOT_NAME) this.ask(run, bot, COPY.name, focus ? focus.names : pick(NAME_IDEAS, 3), "name");
      else this.offerTasks(run, bot, focus, current.name);
      return true;
    }
    // "name", or the name question of a Bot created before the focus step existed.
    const firstQuestion = this.store.all("questions").find((q) => q.bot_id === bot.id);
    if (step === "name" || (!step && bot.name === DEFAULT_BOT_NAME && answered === firstQuestion?.id)) {
      const name = answer.slice(0, 60) || DEFAULT_BOT_NAME;
      if (bot.name === DEFAULT_BOT_NAME) this.store.update("bots", bot.id, { name });
      this.offerTasks(run, bot, step === "name" ? focusOf(this.store.get("bots", bot.id)!.label) : null, name);
      return true;
    }
    return false; // "start" and everything else: a real task for the engine
  }

  private offerTasks(run: Run, bot: Bot, focus: ReturnType<typeof focusOf>, name: string) {
    if (!focus) { this.say(run, bot, COPY.namedNoTasks(name)); return; }
    this.say(run, bot, COPY.named(name));
    if (focus.connector) suggestConnector(this.store, run, bot, focus.connector.id, focus.connector.why);
    this.ask(run, bot, COPY.start, focus.tasks, "start");
  }

  /**
   * After a task you asked for by hand (your own message, in the Bot's own chat): noted, and the
   * third time near the same hour (or the same weekday) the Bot offers once to do it on its own.
   */
  private async maybeSuggest(run: Run) {
    const trigger = run.trigger_message_id ? this.store.get("messages", run.trigger_message_id) : undefined;
    if (!trigger || trigger.author_kind !== "user" || trigger.kind !== "text" || run.routine_id || trigger.payload?.answers_question_id || trigger.payload?.card_answer) return;
    const conv = this.store.get("conversations", run.conversation_id);
    const bot = this.store.get("bots", run.bot_id) as Bot | undefined;
    if (!bot || conv?.kind !== "direct" || this.suggestions.has(bot.id, trigger.id)) return;
    const tz = this.store.settings().timezone || "America/Sao_Paulo";
    const judge = this.opts.intent !== undefined ? this.opts.intent : this.opts.modelOverride !== undefined ? null : claudeJudge({ store: this.store, runId: run.id });
    const label = await intentOf(judge, trigger.body, this.suggestions.known(bot.id));
    const at = new Date(trigger.created_at);
    const key = this.suggestions.note(bot.id, trigger.id, trigger.body, label, at, tz);
    if (!key) return;
    const p = this.suggestions.suggestion(bot.id, key, new Date(), tz);
    if (!p) return;
    const suggestion = { key, label: p.label, hour: p.hour, minute: p.minute, days: p.days, asks: p.asks.slice(-5).map((a) => ({ text: a.text })) };
    const msg = this.say(run, bot, suggestionPrompt(p), "question", { options: SUGGESTION_OPTIONS, routine_suggestion: suggestion });
    const q = this.store.insert("questions", { message_id: msg.id, bot_id: bot.id, prompt: msg.body, options: SUGGESTION_OPTIONS, allow_custom: true, answer: null, status: "open", answered_at: null } as never);
    this.store.update("messages", msg.id, { payload: { options: SUGGESTION_OPTIONS, routine_suggestion: suggestion, question_id: q.id } });
    this.suggestions.offered(bot.id, key, new Date(), tz);
  }

  /** "Sim" makes the routine, "Não" never asks again, "Outro horário" (or a time typed) asks or takes the time. */
  private suggestionAnswer(run: Run, bot: Bot): boolean {
    const trigger = run.trigger_message_id ? this.store.get("messages", run.trigger_message_id) : undefined;
    const qid = trigger?.payload?.answers_question_id as string | undefined;
    const question = qid ? this.store.get("questions", qid) : undefined;
    const card = question ? this.store.get("messages", question.message_id) : undefined;
    const s = (card?.payload?.routine_suggestion ?? card?.payload?.routine_suggestion_time) as
      { key: string; label: string; hour: number; minute: number; days: "weekdays" | "daily" | number; asks: Array<{ text: string }> } | undefined;
    if (!trigger || !s) return false;
    const answer = trigger.body.trim();
    const tz = this.store.settings().timezone || "America/Sao_Paulo";
    const make = (hour: number, minute: number) => {
      const r = routineFrom({ label: s.label, asks: s.asks as never, hour, minute, days: s.days });
      const said = createRoutine(this.store, bot, { name: r.name, instructions: r.instructions, cron: r.cron, timezone: tz });
      this.say(run, bot, said.startsWith("Refused")
        ? "Não consegui criar a rotina agora. Me peça de novo daqui a pouco."
        : `Pronto: faço isso sozinho ${whenWords({ hour, minute, days: s.days })} e mando o resultado aqui. Dá para mudar ou pausar no meu perfil, em Rotinas.`);
    };
    const time = parseClock(answer);
    if (/^n(ã|a)o\b/i.test(answer)) {
      this.suggestions.decline(bot.id, s.key);
      this.say(run, bot, "Combinado, não sugiro isso de novo. Quando quiser, é só pedir.");
    } else if (/^sim\b/i.test(answer) && card?.payload?.routine_suggestion) {
      make(s.hour, s.minute);
    } else if (time) {
      make(time.hour, time.minute);
    } else {
      // "Outro horário", or an answer that isn't a time: which time, with a few to tap.
      const msg = this.say(run, bot, "Que horas fica bom? Pode tocar numa opção ou escrever, tipo 8h ou 18:30.", "question",
        { options: otherTimes(s.hour, s.minute), routine_suggestion_time: s });
      const q = this.store.insert("questions", { message_id: msg.id, bot_id: bot.id, prompt: msg.body, options: otherTimes(s.hour, s.minute), allow_custom: true, answer: null, status: "open", answered_at: null } as never);
      this.store.update("messages", msg.id, { payload: { options: otherTimes(s.hour, s.minute), routine_suggestion_time: s, question_id: q.id } });
    }
    return true;
  }

  private ask(run: Run, bot: Bot, prompt: string, options: string[], onboarding: OnboardingStep) {
    const msg = this.say(run, bot, prompt, "question", { options, onboarding });
    const q = this.store.insert("questions", {
      message_id: msg.id, bot_id: bot.id, prompt, options, allow_custom: true, answer: null, status: "open", answered_at: null,
    } as never);
    this.store.update("messages", msg.id, { payload: { options, onboarding, question_id: q.id } });
  }

  /** Nothing to think with: say exactly what to do. */
  private noEngine(run: Run, bot: Bot) {
    this.say(run, bot,
      "Ainda não tenho um motor para pensar, então por enquanto só consigo conversar assim. Qualquer um destes serve:\n\n" +
      "- **Claude Code**: instale e faça login uma vez no Terminal (`claude`).\n" +
      "- **Codex**, **OpenCode**, **Antigravity** ou **Grok CLI**: instale e faça login uma vez.\n" +
      "- **LM Studio** ou **Ollama**: abra e deixe um modelo carregado com o servidor local ligado.\n\n" +
      "Assim que um deles estiver pronto, é só me mandar uma mensagem.");
  }
}

export const STYLE_RULE = [
  "How your replies look (this is a chat on a phone, not a document):",
  "- Plain sentences. A short list only for 3+ parallel items, each item one plain line (no bold label before a colon).",
  "- Comparing options (stores, products, flights): the answer in one or two sentences, then one line per option: [site](url), price and the key detail.",
  "- No headings, no tables, no bold except at most one key number or name per reply.",
  "- Lead with the answer in the first sentence. Two short paragraphs at most, unless the user asked for detail.",
  "- When it helps, end with one short offer as a question (e.g. \"Quer que eu fique de olho e te avise se o preço baixar?\"). Not every time.",
  "- The user's own format comes first: if they asked for another one (topics, headings, longer answers, no offers), now or in a preference you remember, follow it over these rules.",
].join("\n");

/** Persona and house rules for agent CLIs (appended to their own system prompt). */
/** The person's name, from their profile, if they gave one. */
export function nameLine(settings: { display_name?: string | null }) {
  const name = settings.display_name?.replace(/[\n\r"]/g, " ").trim().slice(0, 60);
  return name ? `The person you work for is called "${name}"; use their name now and then, naturally.` : "";
}

// The rules both engines follow, written once: the API engine's prompt (systemPrompt) and the agent CLIs' persona
// (cliPersona) used to carry their own copies, and a fix in one never reached the other.
const NEXT_STEP_RULE = "When you finish a piece of work, end with one short line offering the obvious next step (\"Quer que eu já mande para o Montador?\", \"Posso renderizar a versão 2?\"). Only when there is a clear one: not after small talk, not a list of options, and never instead of the result.";

// Look first, then answer (B3 of PLANO-visual-e-agentes.md). Both engines read it right after FINISH_RULE.
export const LOOK_FIRST_RULE = [
  "How you work things out:",
  "- Look before you answer: when the answer is somewhere you can reach (a page, a file, your computer, a connected app), go and read it, and say what you found with the detail that proves it (the number, the line, the date). Reading never needs the user's ok.",
  "- Never end with \"ainda não li\", \"não verifiquei\" or \"não consegui ver\" about something you can open yourself: open it, then answer. If part of a list is missing, get the rest before replying.",
  "- An empty result isn't a dead end: try other words, another source or another tool before saying it isn't there.",
  "- Never end on a promise you won't keep in this turn (\"vou ver\", \"te aviso\"): do it now, or schedule your return (create_routine with in_minutes or at, or wake_when_done for something left running) and say when.",
  "- Come back with what you found and one recommendation, not a menu of options and not \"posso dar uma olhada?\".",
  "- Ask the user only for what is theirs to decide (taste, money, sending something in their name) or before something that can't be undone. A sign-in, a code or a CAPTCHA isn't a reason to stop: hand that one step to them (request_login, request_takeover) and carry on.",
].join("\n");

const FINISH_RULE = "Finish what you're asked, whole, before you end your turn: when you start something that runs (a script in the page, a loop, a download), wait for it inside this turn, check the result yourself and keep going until all of it is done (\"segue todo mundo\" means every one of them, not the first screenful). Only stop early to ask something you really can't decide, or when it's long work (see the routines rule). Never say it's done (✅, \"Pronto\", \"Consegui\") without having checked it: count, reload, look. If part failed, say exactly what's missing and keep at it.";

/** Who the Bot is for the agent CLIs: the steady part of their prompt (Claude Code's --append-system-prompt, the others'
 *  first message), with the server it's in (serverPrompt), so the cache isn't spoiled by it. */
export function cliPersona(store: DataLayer, bot: Bot) {
  const settings = store.settings();
  return [
    `You are "${bot.name}", a personal Bot working for one person on their ${HOST}, inside the folder you were started in.`,
    nameLine(settings),
    bot.description ? `Your job, as the user defined it: ${bot.description}` : "",
    // The language by name, and for every line: Owen (Codex) wrote his notes between steps in English during a
    // long job in a team, with the code and the other Bots' tasks in English around him (Alex, 22/10).
    `Write everything in ${replyLanguage(settings.language)}; time zone ${settings.timezone}. Everything you write in this chat is read by the user: ` +
      "your answers, the short notes between steps of a long job and what you say to other Bots too, even when the code, pages, tools or files are in another language.",
    "Before work that takes more than a few seconds (searching the web, opening pages, running commands, reading files), first write one short sentence saying what you're about to do, in the user's language (e.g. \"Vou procurar na KaBuM! agora.\"), then do the work and answer. For a quick answer, just answer.",
    STYLE_RULE,
    FINISH_RULE,
    LOOK_FIRST_RULE,
    // A long job got only notes between steps, never the list (Owen on the iOS 1.0.0, Alex 23/10).
    "When you start work of several steps (a feature, a release, anything that will take more than a few minutes), first lay the steps out as a list (your own tasks or to-do list, or update_plan) and tick them as you go: the user sees it as a card. Then your notes between steps can stay short.",
    "Files you create or change in this folder are shown to the user automatically as file cards, so mention them by name.",
    // Iago sent each proposal as a PDF, an HTML page and its pictures, all again at every revision (Alex, 22/10).
    "One delivery per piece of work, in one format: a proposal or report as a PDF (or a page, or pictures), never the same thing as PDF, HTML and screenshots together. " +
      "Keep drafts, sources and working pictures in a work folder of yours, and when you revise, deliver only the new version of that one file.",
    "Commands and anything outside this folder need the user's approval; if a request is refused, say so and suggest another way.",
    "Never ask for passwords or secrets in the chat.",
    sendRule(settings.local_execution),
    NEXT_STEP_RULE,
    serverPrompt(store, bot),
  ].filter(Boolean).join("\n");
}

function systemPrompt(bot: Bot, workspace: string, settings: { timezone: string; language: string; display_name?: string | null; local_execution?: string | null; direct_mode?: boolean }) {
  // Only the day: with the minute here the prompt changed every turn and the provider's cache never hit. The
  // minute goes with the latest message (withClock), as for Claude Code (clockLine).
  const date = new Date().toLocaleString("pt-BR", { timeZone: settings.timezone, dateStyle: "full" });
  return [
    `You are "${bot.name}", a personal Bot that works for one person on their ${HOST}.`,
    nameLine(settings),
    bot.description ? `Your job, as the user defined it: ${bot.description}` : "The user hasn't given you a specific job yet; help with whatever they ask.",
    `Today: ${date} (${settings.timezone}); the exact time comes with each message ([Agora: …]). Write everything in ${replyLanguage(settings.language)}, the notes between steps too.`,
    `You have your own workspace at ${workspace}: a terminal (run_shell) and files. Everything else on the ${HOST} is off-limits.`,
    "Every shell command needs the user's approval on a card, so group work into few commands and give a clear reason.",
    STYLE_RULE,
    "How you reply:",
    // Modo direto: no "Vou procurar agora." first; only the result (directRule).
    settings.direct_mode ? "" : "- For work that takes more than a few seconds: first call send_update with one short sentence saying what you're about to do (e.g. \"Vou procurar na KaBuM! agora.\"), then do the work. For a quick answer, just answer.",
    `- ${FINISH_RULE}`,
    LOOK_FIRST_RULE,
    "- Show each file you create with share_file, then finish with a short summary and a suggested next step.",
    "- When you need a decision, use ask_question with short options and end your turn.",
    "- Before publishing, posting or sending pictures or videos you made (a carousel, slides, ads), show them with show_preview and end your turn: publish only after the user approves.",
    "- Plain, warm, brief. Markdown is fine. Never ask for passwords or secrets in the chat.",
    `- ${sendRule(settings.local_execution)}`,
    `- ${NEXT_STEP_RULE}`,
    bot.name === DEFAULT_BOT_NAME
      ? "You don't have a name yet. If the user answers your name question, call set_my_name with it, then thank them in one sentence."
      : "",
  ].filter(Boolean).join("\n");
}

/** The server's context right after who the Bot is, in the steady block (it changes only when the server is edited). */
const serverBlock = (store: DataLayer, bot: Bot) => { const s = serverPrompt(store, bot); return s ? `\n\n${s}` : ""; };

/** The system prompt in two blocks: the steady one marked for Anthropic's prompt cache (other providers cache a
 *  repeated prefix on their own and ignore the mark), then what changes between turns. */
export function cachedSystem(steady: string, changing: string): SystemModelMessage[] {
  const out: SystemModelMessage[] = [{ role: "system", content: steady, providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } }];
  if (changing.trim()) out.push({ role: "system", content: changing });
  return out;
}

/** The time of this turn on the latest message of the person (or the cue), never in the system prompt. */
export function withClock(messages: ModelMessage[], store: DataLayer): ModelMessage[] {
  const last = messages.findLastIndex((m) => m.role === "user" && typeof m.content === "string");
  if (last < 0) return messages;
  return messages.map((m, i) => i === last ? { ...m, content: `${m.content as string}${clockLine(store)}` } as ModelMessage : m);
}

function history(store: DataLayer, run: Run, me: Bot): ModelMessage[] {
  const msgs = store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.status !== "streaming").slice(-40);
  const out: ModelMessage[] = [];
  for (const m of msgs) {
    // A routine's instructions are the one system message the Bot reads (as its cue to work).
    const routine = m.author_kind === "system" ? routinePrompt(m.payload, m.body) : null;
    // A cue for the Bot (its draft was sent): it reads it as the turn's message.
    if (m.author_kind === "system" && !routine && !m.payload?.hidden) continue;
    let text = routine ?? (m.author_kind === "user" ? withReply(store, m) : m.body);
    // A group with colleagues: whose message it is.
    const person = m.author_kind === "user" ? personLabel(store, m) : undefined;
    if (person) text = `[${person}]: ${text}`;
    if (m.id === run.trigger_message_id && m.payload?.call_end) text = callEndPrompt(m);
    else if (m.id === run.trigger_message_id && m.payload?.voice_call) text = `${CALL_PREFIX}\n${text}`;
    const mine = m.author_kind === "bot" && m.author_bot_id === me.id && !(m.kind === "handoff" && m.payload.direction !== "out");
    if (mine) text += reactionNote(store, m);
    if (mine && m.kind === "handoff") text = `[I asked ${store.get("bots", String(m.payload.to_bot_id))?.name ?? "another Bot"}: ${m.body}]`;
    // Other Bots (group members, handoffs) speak as labelled user turns.
    if (m.author_kind === "bot" && !mine) {
      const who = store.get("bots", m.author_bot_id!)?.name ?? "Bot";
      text = m.kind === "handoff" && m.payload.pair_conversation_id
        // The line follows the thread: its latest message may be this Bot's own, or the other's.
        ? `[My thread with ${who}: ${m.payload.count ?? 1} message(s), the latest from ${(m.payload.last_author_bot_id ?? m.author_bot_id) === me.id ? "me" : who}: ${m.body}]`
        : m.kind === "handoff"
        ? `[Message from ${who}, another Bot of the user]\n${m.body}`
        : `[${who}]: ${text}`;
    }
    const atts = (m.payload?.attachments as Array<{ path: string; file_id?: string }> | undefined) ?? [];
    const heard = (m.payload?.transcripts as Record<string, string> | undefined) ?? {};
    // A voice note recorded in the app: its words are already the message text; say what it was, not the words twice.
    const voice = m.payload?.voice != null;
    if (atts.length) text += `\n[anexos (relativos à pasta de trabalho; com / no começo, onde estão no ${HOST}): ${atts.map((a) => a.path + (a.file_id && heard[a.file_id] ? (voice ? " (mensagem de voz: a transcrição é o texto acima)" : ` (o áudio diz: "${heard[a.file_id]}")`) : "")).join(", ")}]`;
    if (m.id === run.trigger_message_id) text += lessonNote((atts as Array<{ name: string; path: string; teach?: string }>).filter(isLesson), true) + correctionCue(store, me, m);
    if (m.kind === "draft") text = draftNote(m);
    if (m.kind === "question") text = `[I asked: "${m.body}" options: ${(m.payload.options as string[] | undefined)?.join(" | ")}]`;
    if (m.kind === "file") text = `[I shared the file ${m.body}]`;
    const page = pageNote(store, m);
    if (page) text = m.author_kind === "user" ? `${text}\n${page}` : mine ? page : `[${store.get("bots", m.author_bot_id!)?.name ?? "Bot"}]: ${page.replace("[I ", "[")}`;
    if (m.kind === "approval") {
      const a = store.all("approvals").find((x) => x.message_id === m.id);
      text = `[I asked approval to run: ${m.payload.command} — ${a?.status ?? "pending"}]`;
    }
    const role = m.author_kind === "user" || m.author_kind === "system" || (m.author_kind === "bot" && !mine) ? "user" : "assistant";
    const last = out.at(-1);
    if (last && last.role === role && typeof last.content === "string") last.content += "\n\n" + text;
    else out.push({ role, content: text } as ModelMessage);
  }
  // Woken by another Bot's answer in your thread with it (it lives in that thread, not here).
  const trigger = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  if (trigger && trigger.conversation_id !== run.conversation_id && trigger.author_kind === "bot") {
    const who = store.get("bots", trigger.author_bot_id!)?.name ?? "Bot";
    const text = `[${who} answered in your thread]\n${trigger.body}`;
    const last = out.at(-1);
    if (last && last.role === "user" && typeof last.content === "string") last.content += "\n\n" + text;
    else out.push({ role: "user", content: text } as ModelMessage);
  }
  if (isTemplateIntro(run, me)) {
    out.push({ role: "user", content: TEMPLATE_INTRO });
  } else if (run.intro || !out.some((m) => m.role === "user")) {
    out.push({
      role: "user",
      content: `[You were just created. Greet the user in one or two sentences, say what you can do (your own computer with a browser, a terminal and files, whose screen the user can watch live), then call ask_question to ask what they want to call you, with 3 short name ideas.]`,
    });
  }
  if (out[0]?.role === "assistant") out.unshift({ role: "user", content: "[conversation start]" });
  return out;
}

/** The error of a task in words the user can act on (the raw message stays in the payload). */
/** The rule for engines that act through text commands (see Agent.textCommands). */
export const TEXT_COMMANDS_RULE = [
  "You can act by writing a line on its own in your reply (it's removed before the user sees it):",
  "- /lembrar em 10 min: <what to do then>  or  /lembrar às 15:00: <what to do then>  (also amanhã às 9:00): you'll wake up at that time with those words and do it. Use it for \"te cobro em 10 minutos\", \"confiro às 15h\". Never say you can't wake yourself up.",
  "- /mandar para <Bot name>: <complete briefing>: passes work to another Bot (it wakes up and answers you). Writing @Name in your own chat reaches no one.",
  "- /guardar: <a fact or preference about the user or the work, in one sentence>: you'll remember it in every future conversation. Use it when the user tells you something lasting (a name, a deadline, how they like things done).",
  "- /computador: <one bash command>: runs it on your Linux computer (the Bots' computer; /workspace there is your folder) and you get the output at the start of your next turn. Use it to download (curl, wget, yt-dlp), convert or move files there. With this brain you can't click or see that computer's screen: for a site that needs clicking or a login, say in one line that this Bot needs the Claude Code brain (profile › Motor) for that.",
].join("\n");

export type TextCommand = { kind: "remind"; what: string; when: string; minutes?: number; at?: string } | { kind: "send"; to: string; what: string } | { kind: "keep"; what: string } | { kind: "shell"; command: string };
/** One line of a reply as a command, or null. Times are in the user's time zone. */
export function parseTextCommand(line: string, now: Date, timezone: string): TextCommand | null {
  const t = line.trim();
  const shell = /^\/computador\s*:\s*(.+)$/i.exec(t);
  if (shell) return { kind: "shell", command: shell[1].trim() };
  const keep = /^\/guardar\s*:\s*(.+)$/i.exec(t);
  if (keep) return { kind: "keep", what: keep[1].trim() };
  const send = /^\/mandar\s+para\s+(.{1,60}?)\s*:\s*(.+)$/i.exec(t);
  if (send) return { kind: "send", to: send[1].replace(/^@/, "").trim(), what: send[2].trim() };
  const rel = /^\/lembrar\s+em\s+(\d{1,4})\s*(min|mins|minutos?|h|hs|horas?)\s*:\s*(.+)$/i.exec(t);
  if (rel) {
    const n = Number(rel[1]) * (/^h/i.test(rel[2]) ? 60 : 1);
    return { kind: "remind", what: rel[3].trim(), minutes: n, when: n < 60 ? `em ${n} min` : `em ${Math.round(n / 6) / 10} h` };
  }
  const abs = /^\/lembrar\s+(amanh[ãa]\s+)?(?:[àa]s?\s+)?(\d{1,2})(?:[:h](\d{2})?)?h?\s*:\s*(.+)$/i.exec(t);
  if (abs) {
    const hour = Number(abs[2]), minute = Number(abs[3] ?? 0);
    if (hour > 23 || minute > 59) return null;
    // That wall-clock time in the user's zone: today, or tomorrow if it has passed (or "amanhã").
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now).map((p) => [p.type, p.value]));
    const offsetMin = (Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute) - Math.floor(now.getTime() / 60_000) * 60_000) / 60_000;
    let at = Date.UTC(+parts.year, +parts.month - 1, +parts.day, hour, minute) - offsetMin * 60_000;
    if (abs[1] || at <= now.getTime()) at += 86400_000;
    const hh = `${hour}:${String(minute).padStart(2, "0")}`;
    return { kind: "remind", what: abs[4].trim(), at: new Date(at).toISOString(), when: `${abs[1] || at - now.getTime() > 20 * 3600_000 ? "amanhã " : ""}às ${hh}` };
  }
  return null;
}

const MAX_KEEP_GOING = 4;

/** Engines that only talk (no tools: they act through text commands) have nothing to go and look with. */
const TALK_ONLY = /^(scripted|cli:antigravity|cli:grok)/;
/** What a turn can use to find things out, for the turn's end (turn-end.ts). */
export function turnMeans(engine: string): string[] {
  return TALK_ONLY.test(engine) ? [] : ["the browser on your own computer", "a terminal", "web search", "the apps the user connected"];
}
/** A reply that only says what's about to happen ("Vou buscar os arquivos.", "Let me check…"). */
export function announcesWork(text: string): boolean {
  // Curly apostrophes as straight ones: Owen's "I’ll check what the iOS knows…" ended his turn, never matched (Alex, 22/10).
  const t = text.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019]/g, "'").toLowerCase();
  if (!t || t.endsWith("?")) return false;
  // It asked you something first ("Me conta a situação… Vou te dar minha opinião"): what it'd do waits on your
  // answer. Carrying on made it ask again in other words, each Bot twice in a team (tester on Windows, 26/10).
  if (asksUser(t)) return false;
  const last = t.split(/(?<=[.!…:])\s+/).filter(Boolean).at(-1) ?? t;
  // How it ends counts whatever the length: a long report that closes with "Vou seguir agora pelas cenas
  // do Joel…" is work it said it'd do (Kirk stopped there for an hour, Alex 22/10).
  if (/^(ja |agora |entao |em seguida,? |depois,? |ok[,.!]? |certo[,.!]? |beleza[,.!]? |e |next,? |now,? |then,? |so,? )?(vou|irei|sigo|continuo|deixa eu|deixe-me|estou indo|ja volto|um momento|let me|i'?ll|i will|i'?m going to|going to)\b/.test(last)) return true;
  if (t.length > 400) return false;
  return /(\.\.\.|…|:)$/.test(t) && !leftRunning(text);
}

/** A reply (already normalized) that asks the user for something: a question, or "me conta / me manda / preciso saber…". */
function asksUser(t: string): boolean {
  if (t.includes("?")) return true;
  return /(^|[.!…:;]\s+|,\s*)(me (conta|conte|diz|diga|fala|fale|passa|passe|manda|mande|envia|envie|explica|explique|mostra|mostre)|conta pra mim|preciso (saber|entender|de mais|desse|dessa|que voce)|tell me|let me know|send me)\b/.test(t);
}

/**
 * Something it started and left running ("Começou! O script está rodando por 30 segundos…", Theo 19/10;
 * a render in the background). Not work to do now: carrying on at once woke the Bot up to 4 times with
 * "faça agora" while the render ran, against its own rule (Pessoa1, 22/10). It checks back once, later.
 */
export function leftRunning(text: string): boolean {
  const t = text.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  // The end of a long report counts too ("…Às 15:46 confiro se passou"), and what's running in the gerund ("agora ele
  // está aplicando a correção"): Owen and Kirk said so and nothing looked back (Alex, 23/10).
  if (!t || t.endsWith("?")) return false;
  const end = t.slice(-500);
  return /\b(comecou|comecei|ja comecei|esta rodando|estao rodando|rodando agora|rodando em segundo plano|em andamento|vai levar|leva uns|levar uns|daqui a pouco|aguarde|te aviso quando|te conto quando|volto quando|ja te (conto|aviso)|is running|started|confiro (se|quando|o|a|de novo)|assim que (terminar|acabar)|quando (terminar|acabar)|agora (ele|ela|o script|o build|o render|a exportacao) (esta|ta) \w+ndo|esta (aplicando|exportando|renderizando|medindo|compilando|processando|gerando|baixando|enviando|subindo))\b/.test(end);
}

/** When a Bot that left something running checks back (once). */
export const CHECK_BACK = { ms: 3 * 60_000 };

export function whatWentWrong(error: string | null, engine: string | null): string {
  const e = (error ?? "").toLowerCase();
  const who = engine?.startsWith("cli:claude") ? "O Claude" : engine?.startsWith("cli:codex") ? "O Codex" : engine?.startsWith("cli:antigravity") ? "O Antigravity"
    : engine?.startsWith("cli:grok") ? "O Grok" : engine?.startsWith("cli:cursor") ? "O Cursor" : engine?.startsWith("cli:opencode") ? "O OpenCode" : "O cérebro deste Bot";
  if (/usage limit|rate limit|quota|429|too many requests|limit reached|resource_exhausted|credit balance|hit your (session|usage|weekly|daily) limit/.test(e))
    return `${who} chegou no limite de uso da sua conta. Espere o limite renovar, ou troque o modelo ou a conta deste Bot no perfil dele.`;
  if (/not logged in|login|unauthori[sz]ed|401|invalid api key|authentication|expired token|oauth/.test(e))
    return `${who} saiu da sua conta neste Mac. Entre de novo (Preparar este Mac → Cérebro) e mande a mensagem outra vez.`;
  if (/no longer installed|enoent|not found: (claude|codex|agy|grok|opencode|cursor-agent)/.test(e))
    return `${who} não está mais instalado neste Mac. Instale de novo em Preparar este Mac, ou escolha outro cérebro no perfil do Bot.`;
  if (/\b137\b|sigkill|killed|out of memory|oom/.test(e))
    return `${who} foi encerrado pelo sistema no meio da tarefa (costuma ser falta de memória numa busca ou arquivo grande). Tente de novo com algo menor, ou divida em partes.`;
  if (/botd restarted|restarted/.test(e)) return "O agente do Mac reiniciou no meio desta tarefa. Mande a mensagem de novo.";
  if (/timed? ?out|timeout|stalled|no activity/.test(e)) return "Esta tarefa ficou parada tempo demais e foi encerrada. Mande de novo; se repetir, divida em partes menores.";
  if (/write tcp|read tcp|dial tcp|broken pipe|connection reset|request failed: post|unexpected eof|tls handshake|network is unreachable|no route to host/.test(e)) {
    const where = engine?.startsWith("cli:antigravity") ? "os servidores do Google" : engine?.startsWith("cli:claude") ? "os servidores da Anthropic" : engine?.startsWith("cli:codex") ? "os servidores da OpenAI" : "o servidor dele";
    return `${who} perdeu a conexão com ${where} no meio da tarefa, e a nova tentativa também falhou. Costuma ser a internet deste Mac oscilando (ou uma VPN). Veja a conexão e mande a mensagem de novo.`;
  }
  if (/enotfound|econnreset|econnrefused|network|fetch failed|socket hang up|eai_again/.test(e)) return "O Mac ficou sem conexão no meio da tarefa. Veja a internet e mande de novo.";
  if (/overloaded|529|503|502|service unavailable|internal server error|500/.test(e)) return `${who} está fora do ar ou sobrecarregado agora. Tente de novo em alguns minutos.`;
  if (/error_during_execution/.test(e)) return `${who} parou no meio da tarefa sem dizer o motivo (error_during_execution), mesmo começando uma conversa nova. Mande a mensagem de novo; se repetir, troque o modelo ou a conta deste Bot no perfil dele.`;
  if (/safeguards flagged|reasoning_extraction|usage polic|legal\/aup/.test(e)) return "O filtro de segurança da Anthropic recusou este pedido. Às vezes acontece com pedidos normais, como \"escreva cada pensamento seu\": reformule com outras palavras. A próxima mensagem já vai numa conversa nova (ou mande /clear).";
  if (/context|too long|prompt is too long|maximum context/.test(e)) return "A conversa ficou longa demais para este cérebro. Comece um assunto novo (ou peça um resumo) e continue.";
  const first = (error ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return first ? `Esta tarefa parou com um erro: ${first.slice(0, 180)}${first.length > 180 ? "…" : ""}` : "Esta tarefa parou sem dizer o motivo. Tente de novo.";
}

/**
 * The question card says it already: a line right after it like "Perguntei qual é o principal
 * problema… e espero sua resposta" or "Fiz a primeira pergunta do /grill-me" only repeats it. Gone.
 */
/**
 * A cue meant only for the Bot ("[O usuário aprovou o rascunho…]", hidden in the app) that its engine
 * repeated at the start of its answer: out of what you read (Pessoa1, 19/10, saw it in the chat).
 */
export function dropCueEcho(store: DataLayer, run: Run, bot: Bot, since: string) {
  const trigger = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  const cue = trigger?.payload?.hidden ? trigger.body.trim() : "";
  const known = /\[O usuário aprovou o rascunho[^\]]*\]/g;
  for (const m of store.all("messages")) {
    if (m.conversation_id !== run.conversation_id || m.author_bot_id !== bot.id || m.created_at < since || m.kind !== "text") continue;
    let body = m.body;
    if (cue && body.includes(cue)) body = body.split(cue).join("");
    body = body.replace(known, "");
    if (body === m.body) continue;
    if (body.trim()) store.update("messages", m.id, { body: body.replace(/^\s+/, "") });
    else store.remove("messages", m.id);
  }
}

export function dropQuestionEcho(store: DataLayer, run: Run, bot: Bot, since: string) {
  const mine = store.all("messages").filter((m) => m.conversation_id === run.conversation_id && m.author_bot_id === bot.id && m.created_at >= since);
  const card = mine.find((m) => m.kind === "question");
  if (!card) return;
  const echo = /\b(perguntei|fiz (a|uma) (primeira |pr[oó]xima |nova |outra )?pergunta|deixei (a|uma) pergunta|mandei (a|uma) pergunta|(espero|aguardo|fico no aguardo d[ae]|aguardando) (a )?(sua )?resposta|i asked|waiting for your answer)\b/i;
  for (const m of mine) {
    if (m.kind !== "text" || m.created_at < card.created_at || m.id === card.id) continue;
    if (m.body.trim().length < 400 && echo.test(m.body)) store.remove("messages", m.id);
  }
}

/**
 * At start: a takeover or sign-in card still "waiting" belongs to a turn that ended with the botd
 * before this one (its waiter is gone), so it says it ended instead of asking forever. And an open
 * question asked twice by the same Bot keeps only the newest.
 */
/** A turn's context with one more rule at the end. */
const withNote = (ctx: { text: string; rules: string }, note: string) => note ? { ...ctx, rules: [ctx.rules, note].filter(Boolean).join("\n\n") } : ctx;

/** The turn after a late approval: only the approved action, exactly as it was asked for. */
export function approvedNowPrompt(summary: string, tool: string, detail: string): string {
  return [
    `[Aprovado: execute agora exatamente isto, e só isto: ${summary}]`,
    `Ferramenta: ${tool}`, `Exatamente: ${detail.slice(0, 2000)}`,
    "Você pediu isso antes e esperou; a pessoa aprovou agora no cartão. Faça só essa ação, com a mesma ferramenta e o mesmo comando ou dados (qualquer diferença pede um cartão novo). " +
      "Depois diga o resultado em uma ou duas linhas. Não faça mais nada desta tarefa sem perguntar.",
  ].join("\n");
}

export function settleStaleCards(store: DataLayer) {
  for (const m of store.all("messages")) {
    const p = m.payload ?? {};
    if (m.kind !== "status") continue;
    if (p.takeover === "waiting") store.update("messages", m.id, { payload: { ...p, takeover: "timeout", thumb: undefined } } as never);
    else if (p.login === "waiting") store.update("messages", m.id, { payload: { ...p, login: "timeout" } } as never);
  }
  const seen = new Set<string>();
  const open = store.all("questions").filter((q) => q.status === "open").sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const q of open) {
    const key = `${q.bot_id}\u0000${q.prompt}`;
    if (seen.has(key)) store.update("questions", q.id, { status: "dismissed" } as never);
    else seen.add(key);
  }
}

/** A run's cards (approvals) were all answered more than 10 minutes ago, and none is still open. */
export function answeredAndForgotten(store: DataLayer, runId: string, now = Date.now()): boolean {
  const cards = store.all("approvals").filter((a) => a.run_id === runId);
  if (!cards.length || cards.some((a) => a.status === "pending")) return false;
  const last = Math.max(...cards.map((a) => Date.parse(a.decided_at ?? a.created_at)));
  return now - last > 10 * 60_000;
}

/** The quick read that answers a message joined into the work: one short line, in the user's language. */
export function ackPrompt(bot: string, task: string, words: string): string {
  return `Você é ${bot}, um assistente trabalhando agora nesta tarefa do usuário: "${task.slice(0, 600)}".\n` +
    `No meio do trabalho, o usuário mandou: "${words.slice(0, 1200)}".\n` +
    "Responda com UMA frase curta (até 14 palavras), em primeira pessoa, confirmando o que vai fazer com isso, no idioma do usuário. " +
    "Se for uma pergunta, diga que já responde. Sem saudação, sem emoji, sem aspas, sem prometer prazo. Exemplos: \"Anotado, troco o link para /clube2.\" / \"Beleza, incluo o seguro viagem também.\"";
}
/** The quick read's answer as the line: one sentence, plain, or nothing when it came back odd. */
export function ackLine(raw: string): string | null {
  const t = raw.replace(/^["'“”\s]+|["'“”\s]+$/g, "").replace(/\s+/g, " ").trim();
  if (!t || t.length > 140 || /\n|^(error|erro)\b/i.test(t)) return null;
  return t;
}

/** The user's servers (servers.ts), after the persona: how to reach each one. */
function withServers(store: DataLayer, bot: Bot): string {
  const rule = serversRule(sshServers(store, bot.id));
  return rule ? `\n\n${rule}` : "";
}
