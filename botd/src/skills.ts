// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Ensinar uma tarefa": the user does a task on the Bot's own computer (the VM) while its screen
// is recorded into ensinos/, and sends the video. The Bot
// watches it (frames pulled with ffmpeg) and writes itself a step-by-step guide in habilidades/,
// plus a memory line pointing at it, so next time it follows the guide.

export const SKILLS_DIR = "habilidades";

type Attachment = { name: string; path: string; teach?: string };

export const isLesson = (a: Attachment) => a.teach === "1";

/** Instructions for a message that carries a lesson recording. */
export function lessonNote(lessons: Attachment[], hasComputer: boolean): string {
  if (!lessons.length) return "";
  const where = hasComputer
    ? "Use computer_shell (ffmpeg is installed there; the file is under /workspace)"
    : "Use the terminal (ffmpeg, if installed)";
  return [
    "",
    "",
    `[Lesson: the user did a task themselves on YOUR computer's screen (1280x800) while it was recorded, to teach you how they do it: ${lessons.map((l) => l.path).join(", ")}. The apps and browser in it are the ones you use.]`,
    `1. ${where} to pull frames into a temporary folder, about one every 2 seconds and scaled to 1280 wide, e.g. ffmpeg -i "<video>" -vf fps=0.5,scale=1280:-2 <folder>/f%03d.png. More frames where the screen changes fast.`,
    "2. Look at the frames in order (read the images) and work out the steps: which app, what was clicked or typed, in what order, and why, using the user's message as the goal.",
    `3. Write the guide in ${SKILLS_DIR}/<short-name>.md: goal, when to use it, numbered steps, things to check, and what to ask the user when something differs. Never copy passwords or personal data you see in the frames.`,
    `4. Save one memory line (remember, kind fact): "Skill <name>: ${SKILLS_DIR}/<short-name>.md".`,
    "5. Delete the temporary frames. Then tell the user, briefly, what you learned in a few steps and ask about anything unclear.",
  ].join("\n");
}

export const SKILLS_RULE = `Skills the user taught you live in ${SKILLS_DIR}/ (see your memory). Before doing a task, check whether there's a guide for it there and follow it.`;

// ── Skills saved from a task ("/slug") ──────────────────────────────────────

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, isAbsolute, relative, resolve } from "node:path";
import type { DataLayer, Bot, Skill } from "./store.ts";
import { usableBy } from "./connectors.ts";
import { isMain } from "./bot-factory.ts";

export const SAVED_SKILLS_RULE = [
  "Skills (\"/name\" shortcuts the user can type to run a saved routine of yours):",
  "- After you finish a task that took several steps and worked, and could come up again, offer once with ask_question: " +
    "\"Quer que eu salve isso como habilidade? Aí é só digitar /<nome>.\" (options Sim / Não). If yes, call save_skill.",
  "- save_skill: a short name, when to use it, and the instructions as numbered steps you'd follow next time " +
    "(what to open, what to check, what to ask the user). Never put passwords or personal data in it.",
  "- When the user's message starts with /name, follow that skill's steps.",
  // Skills that get better with use (Alex, 31/10): the fix goes into the steps, with the user's yes.
  "- If, following a skill, a step didn't work or the user corrected how to do it, at the end ask once with ask_question: " +
    "\"Atualizo a habilidade /<nome> com isso?\" (Sim / Não). If yes, call save_skill with the same name and the whole improved steps.",
].join("\n");

/** "Preço na KaBuM!" → "preco-na-kabum". */
export function slugify(name: string): string {
  return name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "habilidade";
}

/** How long a skill's steps can be (the prompt carries only the start; read_skill gives all of it). */
export const MAX_SKILL_CHARS = 30_000;
export const tooLong = (n: number) => `Not saved: the instructions have ${n} characters and a skill takes at most ${MAX_SKILL_CHARS}. ` +
  "Shorten them, or split them into two skills (and say in the first when to use the second).";

/**
 * This Bot's own "/slug". A /name is unique in the account, so a .bots imported again gave this Bot "/x-2"
 * for its "/x": editing "x" again goes to its own copy, instead of a new "/x-3" every time (Pessoa1, 22/10).
 */
export function ownSkill(store: DataLayer, botId: string, slug: string): Skill | undefined {
  const mine = store.all("skills").filter((s) => s.bot_id === botId && !s.connector_id);
  return mine.find((s) => s.slug === slug)
    ?? mine.filter((s) => new RegExp(`^${slug}-\\d+$`).test(s.slug)).sort((a, b) => b.slug.localeCompare(a.slug, undefined, { numeric: true }))[0];
}

/** Saves (or updates, same name) a skill this Bot learned. Returns what to tell the Bot. */
export function saveSkill(store: DataLayer, bot: Bot, input: { name?: unknown; when_to_use?: unknown; instructions?: unknown }): string {
  const name = String(input.name ?? "").trim().slice(0, 60);
  const instructions = String(input.instructions ?? "").trim();
  if (!name || !instructions) return "A skill needs a name and instructions.";
  // Never cut without saying: a long skill lost its end at 8000 characters and nobody knew (Pessoa1, 22/10).
  if (instructions.length > MAX_SKILL_CHARS) return tooLong(instructions.length);
  const slug = slugify(name);
  const when = String(input.when_to_use ?? "").trim().slice(0, 300);
  const same = ownSkill(store, bot.id, slug) ?? store.all("skills").find((s) => s.slug === slug);
  if (same) {
    // Your own skills change; another Bot's only through your main Bot, which looks after the Bots (it
    // edits them too). The library (every Bot's) and an app's stay the user's.
    const mainEditing = !!same.bot_id && same.bot_id !== bot.id && isMain(store, bot);
    if ((same.bot_id !== bot.id && !mainEditing) || same.connector_id) {
      return `/${slug} already exists (${same.connector_id ? "it came with an app" : same.bot_id ? `${store.get("bots", same.bot_id)?.name ?? "another Bot"}'s` : "in the user's skill library, shared by every Bot"}) and only ${same.bot_id && !same.connector_id ? "that Bot, the main Bot or the user" : "the user"} can change it. Save yours under another name.`;
    }
    store.update("skills", same.id, { name, when_to_use: when, instructions, status: "active" } as never);
    return `Updated the skill /${same.slug}${mainEditing ? ` (${store.get("bots", same.bot_id!)?.name ?? "another Bot"}'s)` : ""}. Tell the user in one line.`;
  }
  store.insert("skills", { name, slug, when_to_use: when, instructions, status: "active", bot_id: bot.id } as never);
  return `Saved as /${slug}. Tell the user in one line that they can type /${slug} next time.`;
}

/** A skill this Bot saved, removed (by its /name). The ones that came with an app go with the app. */
export function deleteSkill(store: DataLayer, bot: Bot, input: { name?: unknown }): string {
  const slug = slugify(String(input.name ?? "").replace(/^\//, ""));
  const s = store.all("skills").find((x) => x.slug === slug);
  if (!s) return `There's no skill /${slug}.`;
  if (s.connector_id) return `/${slug} came with a connected app: it goes away if the user disconnects that app (Ajustes).`;
  if (!s.bot_id) return `/${slug} is in the user's skill library (shared by every Bot); only the user can remove it, in Ajustes.`;
  if (s.bot_id !== bot.id) return `/${slug} is another Bot's skill; only that Bot or the user can remove it.`;
  store.remove("skills", s.id);
  return `Removed /${slug}. Tell the user in one line.`;
}

/** The skills this Bot can use, for its prompt. */
export function skillsPrompt(store: DataLayer, bot: Bot): string {
  const mine = store.all("skills").filter((s) => s.status === "active" && (!s.bot_id || s.bot_id === bot.id) && connectorOn(store, s, bot.id));
  if (!mine.length) return "";
  const app = (s: Skill) => s.connector_id ? store.get("connectors", s.connector_id)?.display_name : undefined;
  return "Your saved skills (follow one when the user's request matches it, even without the /name):\n" +
    mine.map((s) => `- /${s.slug}: ${s.name}${s.when_to_use ? ` (${s.when_to_use})` : ""}${app(s) ? ` [with ${app(s)}]` : ""}\n  ${s.instructions.slice(0, PREVIEW).replace(/\n/g, "\n  ")}` +
      (s.instructions.length > PREVIEW ? `\n  … (it goes on: call read_skill "${s.slug}" for all of it before following this skill)` : "")).join("\n");
}

/** How much of each skill the prompt carries; the rest comes with read_skill (Pessoa1, 21/10: "ele só vê
 *  os primeiros 700 caracteres de cada habilidade"). Every skill whole in every turn would crowd the context. */
const PREVIEW = 700;

/** read_skill: a skill whole, this Bot's own first, then the library. */
export function readSkill(store: DataLayer, bot: Bot, slug: string): string {
  const want = String(slug ?? "").trim().replace(/^\//, "").toLowerCase();
  const usable = store.all("skills").filter((s) => s.status === "active" && (!s.bot_id || s.bot_id === bot.id) && connectorOn(store, s, bot.id));
  const skill = usable.find((s) => s.slug === want && s.bot_id === bot.id) ?? usable.find((s) => s.slug === want);
  if (!skill) return `No skill "${want}". Yours: ${usable.map((s) => s.slug).join(", ") || "none"}.`;
  return `/${skill.slug}: ${skill.name}${skill.when_to_use ? ` (${skill.when_to_use})` : ""}\n\n${skill.instructions}`;
}

/** A skill that came with an app counts only while the app is connected (and on for this Bot). */
const connectorOn = (store: DataLayer, s: Skill, botId?: string) => {
  if (!s.connector_id) return true;
  const c = store.get("connectors", s.connector_id);
  return c?.status === "connected" && usableBy(c, botId);
};

/** A message that starts with "/slug" gets that skill's steps in front of it. */
export function expandSkill(store: DataLayer, text: string, botId?: string, chatBots: string[] = botId ? [botId] : []): string {
  const m = /^\/([a-z0-9-]{1,40})\b\s*/i.exec(text.trim());
  if (!m) return text;
  const slug = m[1].toLowerCase();
  const usable = store.all("skills").filter((s) => s.status === "active" && connectorOn(store, s, botId));
  // The chat's own Bot first, then the library: a .bots imported again gets "/x-2" for its version of
  // "/x", and "/x" in its chat used to run the old Bot's (Pessoa1: "as habilidades voltaram às antigas").
  const own = (s: Skill) => !!s.bot_id && chatBots.includes(s.bot_id);
  const skill: Skill | undefined = usable.find((s) => s.slug === slug && (own(s) || !s.bot_id))
    ?? usable.filter((s) => own(s) && new RegExp(`^${slug}-\\d+$`).test(s.slug)).sort((a, b) => b.slug.localeCompare(a.slug, undefined, { numeric: true }))[0]
    ?? usable.find((s) => s.slug === slug);
  if (!skill) return text;
  const rest = text.trim().slice(m[0].length);
  return `[Run your skill "${skill.name}". Steps:\n${skill.instructions}]\n${rest || "(no extra details)"}`;
}

// ── skills from files (the SKILL.md format: frontmatter name + description, then the steps) ──

/** "name: x" / "description: 'y'" from a SKILL.md's frontmatter, and the body after it. */
export function parseSkillFile(text: string): { name?: string; description?: string; body: string } {
  const m = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/.exec(text);
  if (!m) return { body: text };
  const field = (k: string) => {
    const f = new RegExp(`^${k}:\\s*(.*)$`, "m").exec(m[1])?.[1]?.trim();
    return f ? f.replace(/^(['"])([\s\S]*)\1$/, "$2") : undefined;
  };
  return { name: field("name"), description: field("description"), body: m[2] };
}

/**
 * Every SKILL.md under a folder of the workspace becomes one of this Bot's skills (/name), pointing
 * at the full file so the Bot reads it, and the scripts and references beside it, when it uses it.
 */
export function importSkills(store: DataLayer, bot: Bot, workspace: string, input: { path?: unknown }): string {
  const rel = String(input.path ?? "").trim().replace(/^\/+/, "") || ".";
  const root = resolve(workspace, rel);
  const inside = relative(resolve(workspace), root);
  if (inside.startsWith("..") || isAbsolute(inside)) return "That folder is outside your workspace.";
  if (!existsSync(root)) return `There's no folder ${rel} in your workspace.`;
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const p = join(dir, e.name);
      if (e.isDirectory() && depth < 3) walk(p, depth + 1);
      else if (e.isFile() && e.name.toLowerCase() === "skill.md") found.push(p);
    }
  };
  statSync(root).isDirectory() ? walk(root, 0) : found.push(root);
  if (!found.length) return `No SKILL.md in ${rel}. A skill file starts with name and description, then the steps.`;
  const done: string[] = [];
  for (const file of found.slice(0, 50)) {
    const { name, description, body } = parseSkillFile(readFileSync(file, "utf8"));
    const folder = relative(workspace, dirname(file)).replaceAll("\\", "/") || "."; // the Bots' VM sees / paths
    const title = (name ?? basename(dirname(file))).replace(/[-_]+/g, " ").trim();
    // Whole, up to the limit; past it, the cut says so (it stopped near 7000 characters without a word, Pessoa1 22/10).
    const head = `Full instructions: ${folder}/SKILL.md in your workspace. Read it first, and the scripts and references next to it.\n\n`;
    const room = MAX_SKILL_CHARS - head.length - 120;
    const instructions = head + (body.trim().length > room ? body.trim().slice(0, room) + `\n\n[… cut here: the rest is in ${folder}/SKILL.md]` : body.trim());
    const r = saveSkill(store, bot, { name: name ?? basename(dirname(file)), when_to_use: (description ?? title).slice(0, 300), instructions });
    const slug = /\/([a-z0-9-]+)/.exec(r)?.[1];
    if (slug) done.push(`/${slug}`);
  }
  return done.length ? `Imported ${done.length}: ${done.join(", ")}. Tell the user in one line that they can call them with those names.` : "Couldn't import any.";
}
