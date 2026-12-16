// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Routines: a Bot does something on a schedule. You ask in the chat ("Configure uma rotina
// para…"); the Bot turns that into a 5-field cron in your time zone plus instructions for its
// future self, through the routine tools. The scheduler here wakes the Bot at each slot: it
// posts the routine's instructions in the Bot's chat and queues a run, once per slot even if
// botd restarts. A test run ("Testar agora") goes through the same path right away.
//
// Limits like the original: at least 5 minutes between runs, 50 routines per Bot (database
// trigger), the last 20 runs kept as history (database trigger).

import { dataDir } from "./platform.ts";
import { join } from "node:path";
import { Cron } from "croner";
import type { Bot, DataLayer, Routine, RoutineRun, Run } from "./store.ts";
import { now } from "./store.ts"; // the rows' own clock, so "since" compares with their created_at
import { splitChoice } from "./engines.ts";
import { nearLimit } from "./limits.ts";
import { googleConnection, gmailArrivals, googleConnections, googleAccountName } from "./google.ts";
import { vmShell } from "./vm.ts";
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { judgeCommand, startsWithRule, safetyFloor, type Judge, type Review } from "./reviewer.ts";
import { untrusted } from "./untrusted.ts";
import { createWatchRoutine, watchWhen, watchPrompt, checkCalendar, checkDrive, checkNotion, defaultWatchDeps, WATCH_EVERY_MS, type WatchDeps, type CalendarInput, type DriveInput, type NotionInput } from "./routine-watch.ts";
import { whatsapp } from "./whatsapp.ts";
import { createMessageRoutine, messageWhen, messagePrompt, RelayWatch, moveRelayRoutines, perHour, type MessageInput, type MessageConfig } from "./relay-watch.ts";

export const MIN_INTERVAL_MINUTES = 5;
/** Failures in a row after which a routine turns itself off (and says why). */
export const FATIGUE_LIMIT = 10;
export const MAX_PER_BOT = 50;
const TICK_MS = 20_000;

/** Why a cron expression can't be used, or null. */
export function cronProblem(cron: string, timezone: string): string | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return "use a 5-field cron: minute hour day-of-month month day-of-week";
  let job: Cron;
  try { job = new Cron(cron, { timezone, paused: true }); } catch (e) { return `invalid cron (${(e as Error).message})`; }
  const runs = job.nextRuns(6);
  if (!runs.length) return "this schedule never runs";
  for (let i = 1; i < runs.length; i++) {
    if (runs[i].getTime() - runs[i - 1].getTime() < MIN_INTERVAL_MINUTES * 60_000) return `routines run at most every ${MIN_INTERVAL_MINUTES} minutes`;
  }
  return null;
}

export function validTimezone(tz: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

/** The next slot strictly after `after`, as an ISO string. */
export function nextRun(cron: string, timezone: string, after = new Date()): string | null {
  try { return new Cron(cron, { timezone, paused: true }).nextRun(after)?.toISOString() ?? null; } catch { return null; }
}

// ───────── what the routine tools do ─────────

/** Webhooks arrive at the site, which hands them to the Supabase function of the same name (site/functions/hook):
 *  the bare Supabase address showed the project to whoever got it (Pessoa3, 26/10). Same root as the apps. */
export const HOOK_ROOT = "https://updates.example.invalid/hook/";

/** The address GitHub (github-hook) or Slack (slack-hook) posts to for one routine. */
export function hookURL(routineId: string, source: "github" | "slack" = "github"): string {
  return `${HOOK_ROOT}${source}-hook?r=${routineId}`;
}

export const SLACK_EVENTS = ["message", "app_mention", "reaction_added"];

/**
 * A routine woken by Slack: new messages in a channel (optionally only those with certain words),
 * mentions of the user's Slack app, or reactions. The user creates a Slack app once (Event
 * Subscriptions → this routine's address) and pastes its Signing Secret into the routine's card.
 */
function createSlackRoutine(store: DataLayer, bot: Bot, name: string, instructions: string, slack: { channel?: unknown; events?: unknown; keywords?: unknown }): string {
  const channel = String(slack.channel ?? "").trim().replace(/^#/, "");
  const events = (Array.isArray(slack.events) ? slack.events : ["message"]).map(String).filter((e) => SLACK_EVENTS.includes(e));
  if (!events.length) return `Refused: pick events from: ${SLACK_EVENTS.join(", ")}.`;
  const keywords = (Array.isArray(slack.keywords) ? slack.keywords : []).map((k) => String(k).trim().toLowerCase()).filter(Boolean).slice(0, 10);
  const r = store.insert("routines", {
    bot_id: bot.id, name, cron: "", timezone: store.settings().timezone, instructions, enabled: true,
    next_run_at: null, last_run_at: null, trigger: "slack", trigger_config: { channel, events, keywords },
  } as never) as Routine;
  return [
    `Routine created [${r.id.slice(0, 8)}] "${name}": runs on Slack ${events.join(", ")}${channel ? ` in #${channel}` : ""}${keywords.length ? ` containing ${keywords.join(", ")}` : ""}.`,
    "It needs a Slack app the user creates once; the routine's card in the Bot's profile walks them through it (address to copy, where to paste the Signing Secret).",
    "Tell them in 2–3 short lines: api.slack.com/apps → Create New App → Event Subscriptions, paste the address from the routine's card, subscribe to the bot events, install the app in the workspace and add it to the channel; then paste the Signing Secret in the card. Never ask for the secret in the chat.",
  ].join("\n");
}

/**
 * A routine woken by an e-mail (like Grok's routines triggered by incoming mail): a Gmail search
 * (from:, subject:, has:attachment…) botd checks every two minutes on the connected Gmail; each new
 * e-mail that matches runs the routine once, with who sent it, the subject and the first lines.
 */
function createEmailRoutine(store: DataLayer, bot: Bot, name: string, instructions: string, email: { query?: unknown; account?: unknown }): string {
  const query = String(email.query ?? "").trim().slice(0, 300);
  if (!query) return 'Refused: email.query is a Gmail search, like "from:banco@exemplo.com" or "subject:pedido".';
  const g = googleConnection(store, undefined, bot.id, email.account);
  if (!g?.services.includes("gmail")) {
    return "Refused: Gmail isn't connected for you. Ask the user to connect Google (Gmail) in the app (Conectar aplicativos), then try again.";
  }
  if (store.all("routines").filter((r) => r.bot_id === bot.id).length >= MAX_PER_BOT) return `Refused: a Bot can have at most ${MAX_PER_BOT} routines.`;
  const r = store.insert("routines", {
    bot_id: bot.id, name, cron: "", timezone: store.settings().timezone, instructions, enabled: true,
    next_run_at: null, last_run_at: null, trigger: "email", trigger_config: { query, since: new Date().toISOString(), seen: [], ...(googleConnections(store, undefined, bot.id).length > 1 ? { account: googleAccountName(g) } : {}) },
  } as never) as Routine;
  return `Routine created [${r.id.slice(0, 8)}] "${name}": runs on each new e-mail in Gmail that matches "${query}" (checked every 2 minutes, from now on). Tell the user in one line.`;
}

/**
 * A routine woken by any service that sends webhooks (Stripe, HubSpot, Typeform, Zapier, Calendly…):
 * it gets an address with its own key (routine-hook), and each delivery runs it once, with the
 * event's type and its first fields. Optionally only some event types (Stripe's invoice.paid…).
 */
function createWebhookRoutine(store: DataLayer, bot: Bot, name: string, instructions: string, hook: { service?: unknown; events?: unknown }): string {
  const service = String(hook.service ?? "").trim().slice(0, 40) || "webhook";
  const events = (Array.isArray(hook.events) ? hook.events : []).map((e) => String(e).trim()).filter(Boolean).slice(0, 20);
  const r = store.insert("routines", {
    bot_id: bot.id, name, cron: "", timezone: store.settings().timezone, instructions, enabled: true,
    next_run_at: null, last_run_at: null, trigger: "webhook", trigger_config: { service, events },
  } as never) as Routine;
  return [
    `Routine created [${r.id.slice(0, 8)}] "${name}": runs when ${service} sends ${events.length ? events.join(", ") : "any event"} to this routine's address.`,
    `Tell them in 2–3 short lines: in ${service}, add a webhook (or "notification URL") and paste the address from the routine's card (Copiar endereço); it carries its own key, so never paste it in the chat. ${events.length ? "" : "They can pick only the events that matter there, or tell you which to keep. "}At most 30 events an hour wake you.`,
  ].join("\n");
}

export const GITHUB_EVENTS = ["pull_request", "pull_request.opened", "issues", "issues.opened", "issue_comment", "push", "release", "workflow_run", "check_run", "pull_request_review"];

/** "toda segunda às 8h", "todo dia útil às 9h": a schedule in words, for the chat's line (cron "M H * * D"). */
export function cronWords(cron: string): string | null {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-6])$/.exec(cron.trim());
  if (!m) return null;
  const hour = Number(m[2]), minute = Number(m[1]), at = `às ${hour}h${minute ? String(minute).padStart(2, "0") : ""}`;
  if (m[3] === "*") return `todo dia ${at}`;
  if (m[3] === "1-5") return `todo dia útil ${at}`;
  const d = Number(m[3]);
  return `${d === 0 || d === 6 ? "todo" : "toda"} ${["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"][d]} ${at}`;
}

/** The routine the Bot just created, as a line in the chat ("Rotina criada · Q4 · toda segunda às 8h"),
 *  like Grok Bot's: you see it was made without reading the Bot's whole answer (Alex, 22/10). */
export function createRoutineInChat(store: DataLayer, bot: Bot, conversationId: string, input: Parameters<typeof createRoutine>[2], secrets?: Parameters<typeof createRoutine>[3]): string {
  const before = new Set(store.all("routines").map((r) => r.id));
  const said = createRoutine(store, bot, input, secrets);
  const made = store.all("routines").find((r) => !before.has(r.id));
  if (made) {
    const when = cronWords(made.cron ?? "");
    store.insert("messages", {
      conversation_id: conversationId, author_kind: "bot", author_bot_id: bot.id, kind: "status", client_id: null, status: "done",
      body: ["Rotina criada", made.name, when].filter(Boolean).join(" · "), payload: { routine_id: made.id, routine_created: true },
    } as never);
  }
  return said;
}

/** A routine woken by GitHub instead of a clock. */
function createEventRoutine(store: DataLayer, bot: Bot, name: string, instructions: string, github: { repo?: unknown; events?: unknown }): string {
  const repo = String(github.repo ?? "").trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return 'Refused: github.repo must be "owner/name".';
  const events = (Array.isArray(github.events) ? github.events : ["pull_request.opened"]).map(String).filter((e) => GITHUB_EVENTS.includes(e));
  if (!events.length) return `Refused: pick events from: ${GITHUB_EVENTS.join(", ")}.`;
  const r = store.insert("routines", {
    bot_id: bot.id, name, cron: "", timezone: store.settings().timezone, instructions, enabled: true,
    next_run_at: null, last_run_at: null, trigger: "github", trigger_config: { repo, events },
  } as never) as Routine;
  const url = hookURL(r.id);
  return [
    `Routine created [${r.id.slice(0, 8)}] "${name}": runs when GitHub sends ${events.join(", ")} from ${repo}.`,
    "The user still has to add the webhook in GitHub (the Bots app shows the address and secret with copy buttons, in this routine's card in the Bot's profile).",
    `Tell them in 2–3 short lines: on github.com/${repo} → Settings → Webhooks → Add webhook; paste the address and the secret from the routine's card; content type application/json; choose the events. Don't paste the secret in the chat.`,
    url ? `(Address, for reference: ${url})` : "",
  ].filter(Boolean).join("\n");
}

export function createRoutine(store: DataLayer, bot: Bot, input: { name?: unknown; cron?: unknown; timezone?: unknown; instructions?: unknown; at?: unknown; in_minutes?: unknown; github?: { repo?: unknown; events?: unknown }; slack?: { channel?: unknown; events?: unknown; keywords?: unknown }; email?: { query?: unknown }; webhook?: { service?: unknown; events?: unknown }; calendar?: CalendarInput; drive?: DriveInput; notion?: NotionInput; message?: MessageInput; check?: unknown }, secrets?: Record<string, string>): string {
  const name = String(input.name ?? "").trim().slice(0, 80);
  const cron = String(input.cron ?? "").trim();
  const instructions = String(input.instructions ?? "").trim().slice(0, 4000);
  const timezone = String(input.timezone ?? "").trim() || store.settings().timezone;
  if (!name || !instructions) return "Refused: a routine needs a short name and instructions.";
  if (input.github) {
    if (store.all("routines").filter((r) => r.bot_id === bot.id).length >= MAX_PER_BOT) return `Refused: a Bot can have at most ${MAX_PER_BOT} routines.`;
    return createEventRoutine(store, bot, name, instructions, input.github);
  }
  if (input.email) return createEmailRoutine(store, bot, name, instructions, input.email as { query?: unknown });
  // Before each meeting, a new file in a Drive folder, a Notion page that changed (routine-watch.ts).
  if (input.calendar || input.drive || input.notion) {
    if (store.all("routines").filter((r) => r.bot_id === bot.id).length >= MAX_PER_BOT) return `Refused: a Bot can have at most ${MAX_PER_BOT} routines.`;
    return createWatchRoutine(store, bot, name, instructions, { calendar: input.calendar, drive: input.drive, notion: input.notion }, secrets);
  }
  // A WhatsApp message, the moment it arrives (relay-watch.ts).
  if (input.message) {
    if (store.all("routines").filter((r) => r.bot_id === bot.id).length >= MAX_PER_BOT) return `Refused: a Bot can have at most ${MAX_PER_BOT} routines.`;
    return createMessageRoutine(store, bot, name, instructions, input.message);
  }
  if (input.webhook) {
    if (store.all("routines").filter((r) => r.bot_id === bot.id).length >= MAX_PER_BOT) return `Refused: a Bot can have at most ${MAX_PER_BOT} routines.`;
    return createWebhookRoutine(store, bot, name, instructions, input.webhook);
  }
  if (input.slack) {
    if (store.all("routines").filter((r) => r.bot_id === bot.id).length >= MAX_PER_BOT) return `Refused: a Bot can have at most ${MAX_PER_BOT} routines.`;
    return createSlackRoutine(store, bot, name, instructions, input.slack);
  }
  if (!validTimezone(timezone)) return `Refused: unknown time zone "${timezone}".`;
  // Once, at a time ("te cobro em 10 minutos", "confere às 15h"): no cron, it fires and turns itself off.
  if (input.at !== undefined || input.in_minutes !== undefined) {
    const when = input.in_minutes !== undefined ? new Date(Date.now() + Number(input.in_minutes) * 60_000) : new Date(String(input.at));
    if (Number.isNaN(when.getTime())) return "Refused: 'at' must be a date and time like 2026-10-16T15:00:00-03:00 (or use in_minutes).";
    if (when.getTime() < Date.now() + 30_000) return "Refused: that time has passed (or is less than a minute away).";
    if (when.getTime() > Date.now() + 366 * 86400_000) return "Refused: at most a year ahead.";
    if (store.all("routines").filter((r) => r.bot_id === bot.id).length >= MAX_PER_BOT) return `Refused: a Bot can have at most ${MAX_PER_BOT} routines.`;
    const r = store.insert("routines", {
      bot_id: bot.id, name, cron: "", timezone, instructions, enabled: true,
      next_run_at: when.toISOString(), last_run_at: null, trigger: "schedule", trigger_config: { once: true },
    } as never) as Routine;
    return `Reminder set [${r.id.slice(0, 8)}] "${name}": once, ${fmt(r.next_run_at, timezone)}. You'll wake up then with these instructions. Confirm to the user in one line, with the time in plain words.`;
  }
  const problem = cronProblem(cron, timezone);
  if (problem) return `Refused: ${problem}.`;
  const check = parseCheck(input.check);
  if (typeof check === "string") return check;
  if (store.all("routines").filter((r) => r.bot_id === bot.id).length >= MAX_PER_BOT) return `Refused: a Bot can have at most ${MAX_PER_BOT} routines.`;
  const r = store.insert("routines", {
    bot_id: bot.id, name, cron, timezone, instructions, enabled: true,
    next_run_at: nextRun(cron, timezone), last_run_at: null, ...(check ? { trigger_config: { check } } : {}),
  } as never) as Routine;
  const checkNote = check ? ` Before each run a check (${check.url ? "the page" : "the command"}) decides: you wake only when ${check.when === "ok" ? "it succeeds" : "it changed"}.` : "";
  return `Routine created [${r.id.slice(0, 8)}] "${name}": ${cron} (${timezone}). Next run: ${fmt(r.next_run_at, timezone)}.${checkNote}`;
}

export function listRoutines(store: DataLayer, bot: Bot): string {
  const mine = store.all("routines").filter((r) => r.bot_id === bot.id);
  if (!mine.length) return "You have no routines.";
  return mine.map((r) => {
    const when = r.trigger === "github" ? `on GitHub ${(r.trigger_config?.events ?? []).join(", ")} from ${r.trigger_config?.repo}`
      : r.trigger === "webhook" ? `on ${r.trigger_config?.service ?? "webhook"} events${r.trigger_config?.events?.length ? ` (${r.trigger_config.events.join(", ")})` : ""}`
      : r.trigger === "slack" ? `on Slack ${(r.trigger_config?.events ?? []).join(", ")}${r.trigger_config?.channel ? ` in #${r.trigger_config.channel}` : ""}`
      : r.trigger === "email" ? `on each new e-mail matching "${r.trigger_config?.query}"`
      : r.trigger === "message" ? messageWhen((r.trigger_config ?? {}) as MessageConfig)
      : watchWhen(r) ?? (r.trigger_config?.once ? (r.enabled ? `once, ${fmt(r.next_run_at, r.timezone)}` : "once, done")
      : `${r.cron} (${r.timezone}); next ${fmt(r.next_run_at, r.timezone)}`);
    return `[${r.id.slice(0, 8)}] "${r.name}" ${r.enabled ? "" : "(paused) "}${when}\n  ${r.instructions.slice(0, 300)}`;
  }).join("\n");
}

/** The tool's check ({url} or {command}, when changed|ok) as stored, or a refusal. */
export function parseCheck(c: unknown): RoutineCheck | string | null {
  if (c === undefined || c === null) return null;
  const x = c as { url?: unknown; command?: unknown; when?: unknown };
  const url = typeof x.url === "string" ? x.url.trim() : "", command = typeof x.command === "string" ? x.command.trim() : "";
  if (!url && !command) return null;
  if (url && !/^https?:\/\//.test(url)) return "Refused: check.url must start with http:// or https://.";
  return { ...(url ? { url: url.slice(0, 500) } : { command: command.slice(0, 1000) }), when: x.when === "ok" ? "ok" : "changed" };
}

export function updateRoutine(store: DataLayer, bot: Bot, input: { id?: unknown; name?: unknown; cron?: unknown; timezone?: unknown; instructions?: unknown; enabled?: unknown; check?: unknown; per_hour?: unknown }): string {
  const r = find(store, bot, input.id);
  if (!r) return "No routine with that id.";
  const patch: Partial<Routine> = {};
  if (typeof input.name === "string" && input.name.trim()) patch.name = input.name.trim().slice(0, 80);
  if (typeof input.instructions === "string" && input.instructions.trim()) patch.instructions = input.instructions.trim().slice(0, 4000);
  const timezone = typeof input.timezone === "string" && input.timezone.trim() ? input.timezone.trim() : r.timezone;
  if (!validTimezone(timezone)) return `Refused: unknown time zone "${timezone}".`;
  const newCron = typeof input.cron === "string" && input.cron.trim() ? input.cron.trim() : null;
  // A one-time reminder and a routine woken by an event (e-mail, Agenda, GitHub, webhook) have no cron: they
  // change and pause like the others. The empty cron was refused, so not even pausing them worked (Pessoa1, 22/10).
  const once = !!r.trigger_config?.once;
  const clock = (r.trigger ?? "schedule") === "schedule" && (!once || newCron !== null);
  const cron = newCron ?? r.cron;
  const problem = clock ? cronProblem(cron, timezone) : null;
  if (problem) return `Refused: ${problem}.`;
  if (typeof input.enabled === "boolean") patch.enabled = input.enabled;
  if (input.per_hour !== undefined && r.trigger === "message") patch.trigger_config = { ...(patch.trigger_config ?? r.trigger_config ?? {}), per_hour: perHour({ per_hour: Number(input.per_hour) }) } as Routine["trigger_config"];
  if (input.check !== undefined) {
    const check = parseCheck(input.check);
    if (typeof check === "string") return check;
    const { check: _old, ...rest } = (r.trigger_config ?? {}) as Record<string, unknown>;
    patch.trigger_config = (check ? { ...rest, check } : rest) as Routine["trigger_config"];
  }
  if (clock) {
    Object.assign(patch, { cron, timezone, next_run_at: nextRun(cron, timezone) });
    // A reminder given a repeating schedule becomes a routine like the others.
    if (once) { const { once: _o, ...rest } = (patch.trigger_config ?? r.trigger_config ?? {}) as Record<string, unknown>; patch.trigger_config = rest as Routine["trigger_config"]; }
  } else patch.timezone = timezone;
  const u = store.update("routines", r.id, patch) as Routine;
  const when = clock ? `${u.cron} (${u.timezone}); next ${fmt(u.next_run_at, u.timezone)}`
    : once ? `once, ${fmt(u.next_run_at, u.timezone)}` : `woken by ${u.trigger}`;
  return `Routine "${u.name}" updated: ${u.enabled ? "" : "paused, "}${when}.`;
}

export function deleteRoutine(store: DataLayer, bot: Bot, id: unknown): string {
  const r = find(store, bot, id);
  if (!r) return "No routine with that id.";
  store.remove("routines", r.id);
  return `Routine "${r.name}" deleted.`;
}

function find(store: DataLayer, bot: Bot, id: unknown): Routine | undefined {
  const key = String(id ?? "").trim();
  if (!key) return undefined;
  return store.all("routines").find((r) => r.bot_id === bot.id && (r.id === key || r.id.startsWith(key)));
}

function fmt(iso: string | null, tz: string) {
  if (!iso) return "never";
  return new Date(iso).toLocaleString("pt-BR", { timeZone: tz, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export const ROUTINES_RULE = [
  "Routines: when the user asks for something on a schedule (\"todo dia às 9\", \"toda segunda\", \"a cada hora\"), create a routine with create_routine instead of promising to remember.",
  "- Once, at a time (\"me cobra em 10 minutos\", \"confere o download às 15h\", \"me lembra amanhã cedo\"): create_routine with in_minutes or at (ISO with the user's offset) and no cron. Never say you can't wake yourself up later.",
  "- Something long you start in the background (a build, a render, an export, a script): start it writing to a log and print its process id (e.g. `nohup cmd > /tmp/job.log 2>&1 & echo $!`), then call wake_when_done with the pid, the log and a short note, and end your turn saying what's running. You're woken here when it ends, with the log's last lines. Never end a turn saying you'll check later without wake_when_done or a create_routine reminder.",
  "- cron has 5 fields (minute hour day-of-month month day-of-week) in the user's time zone; at least 5 minutes apart.",
  "- instructions are for your future self: what to do, where to look, what to send back. Write them so they work without this conversation.",
  "- If the schedule or the task is unclear, ask first (one short question). After creating it, confirm in one line with the schedule in plain words and the next run.",
  "- When a message starts with [Rotina …], that is your routine running: do it and report the result briefly; don't ask questions unless you really can't continue.",
  "- list_routines, update_routine (also to pause: enabled false) and delete_routine manage existing ones.",
  "- Long work (a render or export, a big download or install, anything over a minute or two): never wait for it inside your turn (a command is cut off at 10 minutes, and meanwhile you can't answer anyone). Start it in the background with its output in a log (nohup … > render.log 2>&1 &), say in one line that it's running, then create_routine with cron */5 * * * * and check {command} with when \"ok\", a command that succeeds only once it's finished (the output file exists and the process is gone, say): it costs nothing until then. When it wakes you, tell the user it's done, with the file, and delete_routine it.",
  "- Woken by an event instead of the clock (GitHub, a webhook, e-mail, WhatsApp, a meeting, Drive, Notion) or by a check that costs nothing until something changes: create_routine's description says how.",
].join("\n");

// ───────── the scheduler ─────────

type Enqueue = (botId: string, conversationId: string, trigger: { id: string } | null, routineId: string) => Run;

/** Why a routine's slot waits for the plan, in a line for its history; null when the plan has room. */
export function planHeld(store: DataLayer, botId: string, now = Date.now()): string | null {
  const bot = store.get("bots", botId);
  const choice = splitChoice(bot?.model ?? store.settings().default_model);
  if (!choice.engine?.startsWith("cli:")) return null;
  const w = nearLimit(choice.engine, choice.account, now);
  if (!w) return null;
  const window = w.kind === "5h" ? "das 5 horas" : "da semana";
  const back = w.resets_at ? `, que volta às ${new Date(w.resets_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: store.settings().timezone || undefined })}` : "";
  return `Pulei este horário: o plano está em ${Math.round(w.used ?? 0)}% do limite ${window}${back}. O que sobra fica para as suas conversas; a rotina segue no próximo horário.`;
}

/**
 * Why a routine run failed, as part of a sentence: the explanation's first sentence, without its full stop
 * or the advice meant for a message ("Mande a mensagem de novo"), which made "…tarefa. Mande a mensagem de
 * novo.. Ela continua" in the chat (Alex, 28/10).
 */
export function routineReason(why: string): string {
  const first = why.trim().split(/(?<=[.!?])\s+/)[0].replace(/[.!?]+$/, "");
  return first.charAt(0).toLowerCase() + first.slice(1);
}

export class RoutineScheduler {
  private timer: NodeJS.Timeout | null = null;
  private firing = new Set<string>();
  /** Routine slots whose computer was already woken ahead. */
  private store: DataLayer;
  private enqueue: Enqueue;
  /** How checks reach a page (GET) and the Bots' computer (tests swap it). */
  checkRunner: CheckRunner = {
    fetch: async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { "user-agent": "Bots routine check" } }); return { ok: r.ok, text: (await r.text()).slice(0, 200_000) }; },
    shell: (command) => vmShell(command, { timeoutMs: 60_000 }),
  };

  /** A run's error in words the user can act on (agent.ts whatWentWrong). */
  explain: (error: string | null, engine: string | null) => string = (e) => e ?? "deu erro";

  constructor(store: DataLayer, enqueue: Enqueue) {
    this.store = store; this.enqueue = enqueue;
    this.relayWatch = new RelayWatch(store);
    store.subscribe((c) => {
      // "Testar agora": the app adds a queued test row without a run.
      if (c.table === "routine_runs" && c.op === "upsert" && c.row.status === "queued" && !c.row.run_id && c.row.is_test) {
        queueMicrotask(() => this.fireTest(c.row as unknown as RoutineRun));
      }
      // A routine's run finished: its history row follows.
      if (c.table === "runs" && c.op === "upsert" && c.row.routine_id) this.follow(c.row as unknown as Run);
      if (c.table === "routines" && c.op === "upsert" && c.row.enabled && !c.row.next_run_at) queueMicrotask(() => this.tick());
      // A GitHub delivery (the Edge Function added a queued row with the event).
      if (c.table === "routine_runs" && c.op === "upsert" && c.row.status === "queued" && !c.row.run_id && c.row.event) {
        queueMicrotask(() => this.fireEvent(c.row as unknown as RoutineRun));
      }
    });
  }

  /**
   * Routines woken by e-mail: each one's Gmail search, for what arrived since it last looked. A new
   * e-mail becomes a queued history row with the e-mail in it, and fires like a GitHub or Slack event.
   */
  async checkEmail(arrivals: typeof gmailArrivals = gmailArrivals, connect = (botId: string, account?: string) => googleConnection(this.store, undefined, botId, account)) {
    for (const r of this.store.all("routines")) {
      if (r.trigger !== "email" || !r.enabled) continue;
      const cfg = (r.trigger_config ?? {}) as { query?: string; since?: string; seen?: string[]; account?: string };
      const g = connect(r.bot_id, cfg.account);
      if (!cfg.query || !g?.services.includes("gmail")) continue;
      let found: Awaited<ReturnType<typeof gmailArrivals>>;
      // Gmail's after: counts in seconds and by day on some accounts: a few minutes back, the ids weed out repeats.
      try { found = await arrivals(g.creds, cfg.query, new Date(Date.parse(cfg.since ?? new Date().toISOString()) - 10 * 60_000)); } catch { continue; }
      const seen = new Set(cfg.seen ?? []);
      const fresh = found.filter((e) => !seen.has(e.id)).reverse().slice(-5);
      if (!fresh.length) continue;
      for (const e of fresh) {
        seen.add(e.id);
        this.store.insert("routine_runs", { routine_id: r.id, run_id: null, scheduled_for: new Date().toISOString(), is_test: false, status: "queued", summary: null,
          event: { source: "email", from: e.from, subject: e.subject, snippet: e.snippet.slice(0, 400), id: e.id } } as never);
      }
      this.store.update("routines", r.id, { trigger_config: { ...cfg, since: new Date().toISOString(), seen: [...seen].slice(-50) } } as never);
    }
  }

  /** Routines woken by a WhatsApp message (whatsapp.ts hands them over). */
  relayWatch: RelayWatch;
  private offWhatsApp: (() => void) | null = null;

  /** How the calendar, Drive and Notion routines look (tests swap it). */
  watchDeps: WatchDeps | null = null;
  private watching = new Set<string>();
  /** One look at a kind at a time: a slow Notion doesn't pile looks up. */
  async checkWatch(kind: "calendar" | "drive" | "notion", now = new Date()) {
    if (this.watching.has(kind) || !this.store.all("routines").some((r) => r.trigger === kind && r.enabled)) return;
    this.watching.add(kind);
    const deps = this.watchDeps ?? defaultWatchDeps(this.store);
    try { await (kind === "calendar" ? checkCalendar(this.store, deps, now) : kind === "drive" ? checkDrive(this.store, deps) : checkNotion(this.store, deps)); }
    finally { this.watching.delete(kind); }
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref();
    const mail = setInterval(() => { void this.checkEmail().catch(() => {}); }, 2 * 60_000);
    mail.unref();
    this.relayWatch.start();
    // Routines of Relay chats: moved once WhatsApp has those chats (it learns them as messages come).
    const move = setInterval(() => { try { moveRelayRoutines(this.store); } catch { /* next time */ } }, 10 * 60_000);
    move.unref();
    // WhatsApp linked straight to this Mac: its messages wake the same routines, the moment they arrive.
    this.offWhatsApp ??= whatsapp.onMessage((m) => this.relayWatch.deliver(m));
    for (const kind of ["calendar", "drive", "notion"] as const) {
      const t = setInterval(() => { void this.checkWatch(kind).catch(() => {}); }, WATCH_EVERY_MS[kind]);
      t.unref();
    }
    this.tick();
    // Tests asked for while botd was off.
    for (const rr of this.store.all("routine_runs")) if (rr.is_test && rr.status === "queued" && !rr.run_id) this.fireTest(rr);
    // Events that arrived while botd was off.
    for (const rr of this.store.all("routine_runs")) if (rr.event && rr.status === "queued" && !rr.run_id) this.fireEvent(rr);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; this.relayWatch.stop(); }

  /** Fires every enabled routine whose slot has come. A slot missed while the Mac slept runs once, then the schedule moves on. */
  tick(now = new Date()) {
    for (const r of this.store.all("routines")) {
      // Turned back on in the app (next_run_at cleared): start from the next slot, not an old one.
      if ((r.trigger ?? "schedule") !== "schedule") continue;   // woken by events, not the clock
      const once = !!r.trigger_config?.once;
      if (r.enabled && !r.next_run_at) {
        // One imported from a file (the app writes it as is): a schedule botd wouldn't accept turns off, and says why.
        const problem = once ? null : cronProblem(r.cron, r.timezone);
        if (problem) {
          this.store.update("routines", r.id, { enabled: false });
          const conv = this.store.all("conversations").find((c) => c.kind === "direct" && c.bot_ids.includes(r.bot_id));
          if (conv) this.store.insert("messages", { conversation_id: conv.id, author_kind: "system", author_bot_id: null, kind: "status", status: "done", client_id: null,
            body: `A rotina “${r.name}” ficou desligada: o horário “${r.cron}” não serve (${problem}). Corrija o cron e ligue de novo.`, payload: {} } as never);
          continue;
        }
        if (!once) this.store.update("routines", r.id, { next_run_at: nextRun(r.cron, r.timezone, now) });
        continue;
      }
      // The computer isn't woken ahead of a routine: nobody is waiting, and one every 30 minutes kept it
      // on all day (a tester, 20/10). If the routine needs it, it wakes on its first command.
      if (!r.enabled || !r.next_run_at || new Date(r.next_run_at) > now || this.firing.has(r.id)) continue;
      const slot = r.next_run_at;
      this.store.update("routines", r.id, once ? { last_run_at: slot, next_run_at: null, enabled: false } : { last_run_at: slot, next_run_at: nextRun(r.cron, r.timezone, now) });
      const already = this.store.all("routine_runs").some((x) => x.routine_id === r.id && Date.parse(x.scheduled_for) === Date.parse(slot) && !x.is_test);
      if (already) continue;
      // A check first (OpenClaw's idea, asked by a tester): a page or a command, no model; the Bot
      // wakes only when it says there's something new. Most runs of a watch cost nothing then.
      const check = r.trigger_config?.check;
      if (check && (check.url || check.command)) {
        this.firing.add(r.id);
        void runCheck(check, this.checkRunner).then((res) => {
          const fresh = this.store.get("routines", r.id);
          if (!fresh) return;
          const wake = check.when === "ok" ? res.ok : res.ok && res.digest !== check.last;
          if (res.ok && check.when !== "ok") this.store.update("routines", r.id, { trigger_config: { ...fresh.trigger_config, check: { ...check, last: res.digest } } } as never);
          if (wake) this.launch(fresh, { slot, isTest: false, checked: res.output });
          else {
            this.store.insert("routine_runs", { routine_id: r.id, run_id: null, scheduled_for: slot, is_test: false, status: "skipped",
              summary: res.ok ? "Nada novo na checagem: o Bot não precisou acordar." : `${CHECK_FAILED} ${res.output.slice(0, 200)}` } as never);
            // A check that keeps failing (a page gone, a command broken) tires the routine like a failed run.
            this.fatigue(fresh, null, res.ok ? null : `a checagem falhou (${res.output.slice(0, 120).trim() || "sem resposta"})`);
          }
        }).finally(() => this.firing.delete(r.id));
        continue;
      }
      this.firing.add(r.id);
      try { this.launch(r, { slot, isTest: false }); } finally { this.firing.delete(r.id); }
    }
  }

  private fireEvent(row: RoutineRun) {
    if (this.firing.has(row.id)) return;
    const r = this.store.get("routines", row.routine_id);
    if (!r || !r.enabled) { this.store.update("routine_runs", row.id, { status: "skipped", summary: r ? "Rotina pausada." : "Rotina não existe mais." }); return; }
    this.firing.add(row.id);
    try {
      this.launch(r, { slot: row.scheduled_for, isTest: false, row, event: row.event ?? undefined });
      this.store.update("routines", r.id, { last_run_at: row.scheduled_for });
    } finally { this.firing.delete(row.id); }
  }

  private fireTest(row: RoutineRun) {
    if (this.firing.has(row.id)) return;
    const r = this.store.get("routines", row.routine_id);
    if (!r) { this.store.update("routine_runs", row.id, { status: "skipped", summary: "Rotina não existe mais." }); return; }
    this.firing.add(row.id);
    try { this.launch(r, { slot: row.scheduled_for, isTest: true, row }); } finally { this.firing.delete(row.id); }
  }

  /** Posts the instructions in the Bot's own chat, queues the run, then records the history row.
   *  The row is written after the run so the database never sees it point at a run it doesn't have yet. */
  private launch(r: Routine, at: { slot: string; isTest: boolean; row?: RoutineRun; event?: Record<string, unknown>; checked?: string }) {
    const conv = this.store.all("conversations").find((c) => c.kind === "direct" && c.bot_ids.includes(r.bot_id));
    if (!conv) {
      const skipped = { status: "skipped" as const, summary: "O Bot não tem conversa." };
      if (at.row) this.store.update("routine_runs", at.row.id, skipped);
      else this.store.insert("routine_runs", { routine_id: r.id, run_id: null, scheduled_for: at.slot, is_test: false, ...skipped } as never);
      return;
    }
    // The Bot's plan near its limit (95% of the 5 hours or the week): a clock slot waits for the next one, so what's left
    // of the plan goes to your conversations. A test you asked for and an event (an e-mail, a message) still run.
    const held = at.isTest || at.event ? null : planHeld(this.store, r.bot_id);
    if (held) {
      const skipped = { status: "skipped" as const, summary: held };
      if (at.row) this.store.update("routine_runs", at.row.id, skipped);
      else this.store.insert("routine_runs", { routine_id: r.id, run_id: null, scheduled_for: at.slot, is_test: false, ...skipped } as never);
      return;
    }
    // Earlier runs of it today (in its time zone): the first reads everything, the rest a short version.
    const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: r.timezone || undefined });
    const today = dayOf(new Date().toISOString());
    const earlier = this.store.all("routine_runs").filter((x) => x.routine_id === r.id && !x.is_test && x.status === "done" && dayOf(x.created_at) === today)
      .sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1);
    const routine_day = at.event ? undefined : { first: !earlier, brief: routineBrief(r.name),
      ...(earlier ? { last: new Date(earlier.created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: r.timezone || undefined }) } : {}) };
    // With the Mac's apps (Cua Driver): a run that goes well is recorded, and the next replays it and only checks.
    const steps = macAppsOn(this.store, r.bot_id) ? { routine_record: join(dataDir(), "trajectories", r.id, String(Date.now())),
      ...(r.trigger_config?.replay && existsSync(r.trigger_config.replay) ? { routine_replay: r.trigger_config.replay } : {}) } : {};
    const trigger = this.store.insert("messages", {
      conversation_id: conv.id, author_kind: "system", author_bot_id: null, kind: "text",
      body: r.instructions, status: "done", client_id: null,
      payload: { routine_id: r.id, routine_name: r.name, routine_test: at.isTest, ...(at.event ? { routine_event: at.event } : {}), ...(routine_day ? { routine_day } : {}), ...(at.checked !== undefined ? { routine_check: at.checked.slice(0, 1500) } : {}), ...steps },
    } as never);
    const run = this.enqueue(r.bot_id, conv.id, trigger, r.id);
    if (at.row) this.store.update("routine_runs", at.row.id, { run_id: run.id, status: "running" });
    else this.store.insert("routine_runs", { routine_id: r.id, run_id: run.id, scheduled_for: at.slot, is_test: false, status: "running", summary: null } as never);
  }

  /** After each real outcome: `why` is null when it went well. The chat hears about the first failure
   *  and the one that turns it off; the ones in between stay in the routine's history only. */
  private fatigue(r: Routine, run: Run | null, why: string | null) {
    if (why === null) return;
    const streak = failureStreak(this.store, r);
    const conv = run ? this.store.get("conversations", run.conversation_id) : this.store.all("conversations").find((c) => c.kind === "direct" && c.bot_ids.includes(r.bot_id));
    // The apps show a card from the name and the reason; the body is for the ones that only read text.
    const reason = routineReason(why);
    const say = (body: string, extra: Record<string, unknown>) => conv && this.store.insert("messages", { conversation_id: conv.id, author_kind: "system", author_bot_id: null,
      kind: "status", status: "error", client_id: null, body, payload: { routine_id: r.id, routine_name: r.name, routine_reason: reason, ...extra } } as never);
    if (streak >= FATIGUE_LIMIT) {
      this.store.update("routines", r.id, { enabled: false, next_run_at: null, trigger_config: { ...(r.trigger_config ?? {}), failures_since: now() } } as never);
      say(`Desliguei a rotina “${r.name}”: ela falhou ${streak} vezes seguidas (a última: ${reason}). Para ligar de novo, ative em Rotinas, no perfil do Bot.`, { routine_fatigue: "off" });
    } else if (streak === 1) {
      say(`A rotina “${r.name}” não rodou desta vez: ${reason}. A rotina continua ligada e tenta de novo no próximo horário.`, { routine_fatigue: "first" });
    }
  }

  private follow(run: Run) {
    const row = this.store.all("routine_runs").find((x) => x.run_id === run.id);
    if (!row) return;
    const status = run.status === "done" ? "done" : run.status === "error" || run.status === "cancelled" ? "error" : null;
    if (!status || row.status === status) return;
    const answer = this.store.all("messages")
      .filter((m) => m.conversation_id === run.conversation_id && m.author_kind === "bot" && m.kind === "text" && Date.parse(m.created_at) >= Date.parse(run.created_at))
      .at(-1)?.body ?? null;
    this.store.update("routine_runs", row.id, { status, summary: status === "error" ? run.error : answer?.slice(0, 280) ?? null });
    // A message routine's run ended: what arrived while it worked goes now, in one run (relay-watch.ts).
    queueMicrotask(() => this.relayWatch.release(row.routine_id));
    // Stopped with Parar isn't a failure of the routine; a test run doesn't count either.
    const r0 = this.store.get("routines", row.routine_id);
    if (r0 && !row.is_test && run.status !== "cancelled") this.fatigue(r0, run, status === "error" ? this.explain(run.error, run.engine ?? null) : null);
    // Went well and recorded steps on the Mac's apps: those are what the next run replays.
    const trigger = run.trigger_message_id ? this.store.get("messages", run.trigger_message_id) : undefined;
    const recorded = typeof trigger?.payload?.routine_record === "string" ? trigger.payload.routine_record : null;
    const r = this.store.get("routines", row.routine_id);
    if (status === "done" && recorded && r && hasSteps(recorded)) this.store.update("routines", r.id, { trigger_config: { ...(r.trigger_config ?? {}), replay: recorded } });
  }
}

// ───────── routine fatigue ─────────
// A routine that keeps failing (a site gone, an app disconnected) used to post an error every time,
// all night. Now: one message on the first failure after it went well, then quiet; after FATIGUE_LIMIT
// in a row it turns itself off and says why and how to turn it back on.

const CHECK_FAILED = "A checagem falhou:";

/** Failures in a row, newest first, since it last went well (or was turned back on after tiring). */
export function failureStreak(store: DataLayer, r: Routine): number {
  const since = (r.trigger_config as { failures_since?: string } | undefined)?.failures_since ?? "";
  const rows = store.all("routine_runs").filter((x) => x.routine_id === r.id && !x.is_test && x.created_at > since)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.scheduled_for.localeCompare(a.scheduled_for));
  let n = 0;
  for (const x of rows) {
    const run = x.run_id ? store.get("runs", x.run_id) : undefined;
    const failed = (x.status === "error" && run?.status !== "cancelled") || (x.status === "skipped" && (x.summary ?? "").startsWith(CHECK_FAILED));
    const ok = x.status === "done" || (x.status === "skipped" && (x.summary ?? "").startsWith("Nada novo"));
    if (failed) n++;
    else if (ok) break;
    // queued, running, or skipped for another reason (paused, no chat): neither
  }
  return n;
}

export type RoutineCheck = { url?: string; command?: string; when?: "changed" | "ok"; last?: string };
export type CheckRunner = { fetch: (url: string) => Promise<{ ok: boolean; text: string }>; shell: (command: string) => Promise<{ exit_code: number; output: string }> };

/** What the check sees now: a page (GET, from this Mac) or a command (in the Bots' computer), and its fingerprint. */
export async function runCheck(check: RoutineCheck, run: CheckRunner): Promise<{ ok: boolean; output: string; digest: string }> {
  try {
    let output = "", ok = false;
    if (check.url) { const r = await run.fetch(check.url); ok = r.ok; output = r.text; }
    else if (check.command) { const r = await run.shell(check.command); ok = r.exit_code === 0; output = r.output; }
    // Spaces and times of day don't count as news (a page's clock, a "gerado às" line).
    const norm = output.replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, "").replace(/\s+/g, " ").trim();
    return { ok, output: output.slice(0, 4000), digest: createHash("sha256").update(norm).digest("hex").slice(0, 32) };
  } catch (e) { return { ok: false, output: (e as Error).message, digest: "" }; }
}

/** The prompt line a routine's trigger message turns into. */
export function routinePrompt(payload: Record<string, unknown> | undefined, body: string): string | null {
  if (!payload?.routine_id) return null;
  const name = String(payload.routine_name ?? "rotina");
  const ev = payload.routine_event as Record<string, unknown> | undefined;
  if (ev) {
    // Who sent it, its subject, an invite's title: written by other people, so data in the envelope (untrusted.ts).
    const raw = Object.entries(ev).filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(" | ") : typeof v === "object" ? JSON.stringify(v) : v}`).join("\n");
    const facts = untrusted(`routine event: ${String(ev.source ?? "github")}`, raw);
    if (ev.source === "email") {
      return `[Rotina "${name}": chegou um e-mail no Gmail (gmail_read com o id lê inteiro)]\n${facts}\n\n${body}`;
    }
    if (ev.source === "webhook") {
      return `[Rotina "${name}": ${ev.service ?? "um serviço"} avisou um evento (o tipo e os primeiros campos abaixo)]\n${facts}\n\n${body}`;
    }
    const said = messagePrompt(name, ev, facts, body);
    if (said) return said;
    const watched = watchPrompt(name, ev, facts, body);
    if (watched) return watched;
    const source = ev.source === "slack" ? "o Slack" : "o GitHub";
    return `[Rotina "${name}": ${source} avisou um evento]\n${facts}\n\n${body}`;
  }
  // Woken by its check: what changed, so the Bot doesn't fetch it again.
  const checked = typeof payload.routine_check === "string" ? `\n\n[A checagem da rotina viu algo novo. O que ela leu agora:]\n${untrusted("routine check", payload.routine_check)}` : "";
  return `[Rotina "${name}"${payload.routine_test ? " — teste pedido pelo usuário" : ""}: hora de rodar]\n${body}${checked}${dayNote(payload)}${replayNote(payload)}`;
}

/**
 * Rotinas nos apps do Mac (Cua Driver): a run that went well leaves its steps recorded; the next one
 * replays them (no thinking through every click) and only checks the result. If the replay fails,
 * it does the job itself and records again. Like Cua's trajectories, in our routines.
 */
function replayNote(payload: Record<string, unknown>): string {
  const record = typeof payload.routine_record === "string" ? payload.routine_record : null;
  if (!record) return "";
  const rec = `chame start_recording com output_dir="${record}" antes da primeira ação nos apps do Mac e stop_recording no fim. Prefira teclado, atalhos e cliques por posição (x, y): eles se repetem; elementos da tela não.`;
  const replay = typeof payload.routine_replay === "string" ? payload.routine_replay : null;
  if (replay) {
    return `\n\n[Da última vez esta rotina usou os apps do Mac e os passos ficaram gravados. Primeiro chame replay_trajectory com dir="${replay}" e stop_on_error true. Se der certo, só confira o resultado (um get_window_state ou screenshot) e diga em uma linha. Se falhar ou o resultado não estiver certo, faça a tarefa você mesmo: ${rec}]`;
  }
  return `\n\n[Se esta rotina usar os apps do Mac: ${rec} Assim as próximas vezes só repetem.]`;
}

/** A recording with at least one step in it. */
function hasSteps(dir: string): boolean {
  try { return readdirSync(dir).some((f) => f.startsWith("turn-")); } catch { return false; }
}

/** The Bot can use the Mac's apps (a connected Cua Driver, not turned off for it). */
function macAppsOn(store: DataLayer, botId: string): boolean {
  return store.all("connectors").some((c) => c.status === "connected" && /(^|\/)cua-driver$/.test(String(c.config?.command ?? ""))
    && !(c.config?.off_for ?? []).includes(botId));
}

/** Where a routine keeps today's short version of what it reads (its plan, its references). */
export const routineBrief = (name: string) => `.rotinas/${name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "rotina"}-hoje.md`;

/**
 * Pessoa2: routines read their whole plan every run and spend a lot. The first run of the day reads
 * everything and writes a short version; the later ones read that, and open the full plan only for
 * a detail it doesn't have.
 */
function dayNote(payload: Record<string, unknown>): string {
  const day = payload.routine_day as { first?: boolean; last?: string; brief?: string } | undefined;
  if (!day) return "";
  if (day.first) {
    return `\n\n[Primeira vez hoje. Se esta rotina pede para ler um plano, documento ou referências longas, leia por inteiro agora e, ao terminar, salve em ${day.brief} um resumo curto (até 20 linhas) com o que as próximas execuções de hoje precisam saber. Hoje elas leem esse resumo, não o plano inteiro.]`;
  }
  return `\n\n[Esta rotina já rodou hoje (última às ${day.last}). Leia ${day.brief} em vez do plano ou dos documentos longos; abra o original só se precisar de um detalhe que não está lá, ou se o resumo não existir. Atualize o resumo se algo mudou.]`;
}

/** The routine a run is doing (its trigger message says so), if any. */
export function routineOfRun(store: DataLayer, run: Run): Routine | undefined {
  const trigger = run.trigger_message_id ? store.get("messages", run.trigger_message_id) : undefined;
  const id = trigger?.payload?.routine_id;
  return typeof id === "string" ? store.get("routines", id) : undefined;
}

/** What an approval card says about its routine, so the app can offer "Permitir sempre nesta rotina". */
export function routineCardInfo(store: DataLayer, run: Run): Record<string, string> {
  const r = routineOfRun(store, run);
  return r ? { routine_id: r.id, routine_name: r.name } : {};
}

/**
 * "Permitir sempre nesta rotina": you trusted a routine (trigger_config.trusted). In its runs, an
 * action that's part of what the routine is for goes on its own (a quick read compares it with the
 * routine's instructions); anything else asks, as always. Null: not a trusted routine's run.
 */
export async function routineAllows(store: DataLayer, run: Run, action: string, purpose: string, judge: Judge | null): Promise<Review | null> {
  const r = routineOfRun(store, run);
  if (!r?.trigger_config?.trusted || !judge) return null;
  if ((store.settings().auto_review_rules?.ask ?? []).some((rule) => startsWithRule(action, rule))) return null; // "Sempre perguntar" wins
  if (safetyFloor("", null, action, purpose)) return null; // passwords, money, sharing, deleting an account: always the person's
  const policy = [
    `The user trusted the routine "${r.name}" to act on its own for what it is for. Its instructions:`,
    r.instructions.slice(0, 3000),
    "ALLOW only actions that are a normal part of doing exactly that (the steps the instructions describe or clearly need).",
    "Anything outside it asks: other accounts or people than the routine's, deleting, paying or spending, changing settings or permissions, installing, or anything the instructions don't call for.",
  ].join("\n");
  // The person's own words for this run are the routine they set up.
  const verdict = await judgeCommand(judge, policy, action, purpose, undefined, `(A routine the owner set up, "${r.name}") ${r.instructions.slice(0, 3000)}`);
  return verdict.decision === "approve" ? { decision: "approve", why: `rotina aprovada: ${r.name}` } : null;
}
