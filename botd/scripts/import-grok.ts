// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Brings Bots from a Grok Bot backup (the folder with one subfolder per Bot, each with data.json)
// into your Bots account: the Bot (name, job, a mascot in its colour), its chat with you, and
// the messages Bots sent each other. Writes straight to the tables, so nothing wakes up and
// no Bot answers anything. Bots whose name you already have are skipped, so it can run twice.
//
//   npm run import:grok -- ~/Documents/Grok_Bot_Backup [--dry-run]

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { loadConfig, makeClient } from "../src/supabase-auth.ts";

type Entry = Record<string, any> & { kind: string; timestampMs?: number };
type Backup = { id: string; info: Record<string, any>; entries: Entry[] };

// Their colours → our 12 hues (BotHue order); their shapes → our own mascot shapes (MascotShape order).
const HUES: Record<string, number> = { red: 0, orange: 1, green: 2, blue: 3, sky: 3, purple: 4, violet: 4, pink: 5, yellow: 6,
  black: 7, white: 7, gray: 7, grey: 7, teal: 8, indigo: 9, lime: 10, brown: 11 };
const SHAPES: Record<string, number> = { round: 0, circle: 0, square: 1, squircle: 1, pill: 2, drop: 3, blob: 4, bean: 4,
  ghost: 5, cat: 6, tv: 7, hex: 8, flower: 9, star: 10, wedge: 11, gem: 11, diamond: 11 };
const hash = (s: string, n: number) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % n;

export function seedFor(info: Record<string, any>, id: string) {
  const shape = SHAPES[String(info.avatarShape ?? "").toLowerCase()] ?? hash(id, 12);
  const hue = HUES[String(info.avatarColor ?? "").toLowerCase()] ?? hash(id + "c", 8);
  return `m:${shape}:${hue}`;
}

const iso = (ms?: number) => new Date(ms ?? Date.now()).toISOString();

/** One backup entry as a message in our tables (or null when there's nothing to show). */
export function toMessage(e: Entry): { author: "user" | "bot"; kind: string; body: string; payload: Record<string, unknown> } | null {
  if (e.kind === "message" && e.role === "user") return { author: "user", kind: "text", body: String(e.content ?? ""), payload: {} };
  if (e.kind === "user-attachment") return { author: "user", kind: "text", body: `📎 ${e.file_name ?? "anexo"}`, payload: { imported_attachment: true } };
  if (e.kind === "notice") return { author: "bot", kind: "status", body: String(e.text ?? ""), payload: {} };
  if (e.kind === "event") {
    const ev = e.event ?? {};
    if (ev.type === "name-changed") return { author: "bot", kind: "status", body: `Nome alterado de ${ev.from} para ${ev.to}`, payload: {} };
    if (ev.type === "automation-changed") return { author: "bot", kind: "status", body: `Rotina ${ev.action === "created" ? "criada" : "alterada"}: ${ev.automationName ?? ""}`, payload: {} };
    return null;
  }
  if (e.kind !== "send-message") return null;
  const m = e.message ?? {};
  switch (m.type) {
    case "text": return { author: "bot", kind: "text", body: String(m.content ?? ""), payload: {} };
    case "widget": {
      const w = m.widget ?? {};
      const options = (w.options ?? []).map((o: any) => `- ${o.label ?? o.value}`).join("\n");
      return { author: "bot", kind: "text", body: [w.prompt, w.helpText, options].filter(Boolean).join("\n\n"), payload: {} };
    }
    case "attachment": return { author: "bot", kind: "status", body: `Compartilhou ${m.file_name ?? "um arquivo"} (o arquivo não veio no backup)`, payload: {} };
    case "connector": return { author: "bot", kind: "status", body: `Sugeriu conectar ${m.connector ?? "um app"}`, payload: {} };
    case "local-tool-permission": return { author: "bot", kind: "status", body: "Pediu permissão para rodar um comando no Mac", payload: {} };
    default: return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes("--dry-run");
  const dir = args.find((a) => !a.startsWith("--"));
  if (!dir || !existsSync(dir)) { console.error("usage: npm run import:grok -- <backup folder> [--dry-run]"); process.exit(2); }

  const backups: Array<{ name: string; data: Backup; readme: string }> = [];
  for (const sub of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, sub.name, "data.json");
    if (!sub.isDirectory() || !existsSync(p)) continue;
    const data = JSON.parse(readFileSync(p, "utf8")) as Backup;
    backups.push({ name: String(data.info?.name || sub.name).slice(0, 60), data, readme: sub.name });
  }
  // Descriptions the backup's README gives for conversations without their own info.
  const readme = existsSync(join(dir, "README.md")) ? readFileSync(join(dir, "README.md"), "utf8") : "";
  const describe = (b: { name: string; data: Backup }) => b.data.info?.description
    || readme.split("\n").find((l) => l.includes(`**${b.name}**`))?.split("|")[2]?.trim() || "";

  console.log(`${backups.length} Bots in ${basename(dir)}:`);
  for (const b of backups) console.log(`  ${b.name}: ${b.data.entries.length} entries`);
  if (dry) return;

  // botd and this script share one session: both refreshing it at once makes Supabase revoke it.
  const { execFileSync } = await import("node:child_process");
  const running = (() => { try { return /state = running/.test(execFileSync("launchctl", ["print", `gui/${process.getuid!()}/com.pedroalencar.botclone.botd`], { encoding: "utf8" })); } catch { return false; } })();
  if (running) throw new Error("Stop botd first (launchctl bootout gui/$(id -u)/com.pedroalencar.botclone.botd), then run this, then `npm run agent:install`.");
  const dataDir = process.env.BOTD_DATA_DIR ?? join(homedir(), "Library", "Application Support", "BotClone");
  const config = loadConfig(dataDir);
  if (!config) throw new Error("No Supabase config: run `npm run login` first.");
  const db = makeClient(dataDir, config);
  await db.auth.getSession(); // refreshes an expired token from the saved session
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) throw new Error("botd isn't signed in: run `npm run login` first.");
  const uid = auth.user.id;
  const must = <T>(r: { data: T; error: any }, what: string): T => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return r.data; };

  const existing = new Set((must(await db.from("bots").select("name"), "read bots") as Array<{ name: string }>).map((b) => b.name));
  const ids = new Map<string, { bot: string; chat: string }>(); // their agent id → ours
  const lastOf = new Map<string, string>();                     // our chat → its real last message time
  const theirIds = new Map<string, string>();                  // their agent id → name (for Bot-to-Bot)

  for (const b of backups) {
    if (b.data.info?.id) theirIds.set(b.data.info.id, b.name);
    if (existing.has(b.name)) { console.log(`skip ${b.name}: you already have a Bot with this name`); continue; }
    const entries = [...b.data.entries].sort((x, y) => (x.timestampMs ?? 0) - (y.timestampMs ?? 0));
    const first = b.data.info?.createdAt ?? entries[0]?.timestampMs, last = entries.at(-1)?.timestampMs ?? first;
    const bot = randomUUID(), chat = randomUUID();
    must(await db.from("bots").insert({ id: bot, user_id: uid, name: b.name, description: describe(b).slice(0, 4000),
      avatar_seed: seedFor(b.data.info ?? {}, b.data.id ?? b.name), created_at: iso(first) }), `bot ${b.name}`);
    must(await db.from("conversations").insert({ id: chat, user_id: uid, kind: "direct", created_at: iso(first),
      last_message_at: iso(last), last_read_at: iso(last) }), `chat ${b.name}`);
    must(await db.from("conversation_bots").insert({ conversation_id: chat, bot_id: bot, user_id: uid }), `member ${b.name}`);
    if (b.data.info?.id) ids.set(b.data.info.id, { bot, chat });

    const rows: Record<string, unknown>[] = [];
    const reactions: Record<string, unknown>[] = [];
    for (const e of entries) {
      if (e.kind === "message" && e.role === "assistant") continue; // Bot-to-Bot, below
      const m = toMessage(e);
      if (!m || !m.body.trim()) continue;
      const id = randomUUID();
      rows.push({ id, user_id: uid, conversation_id: chat, author_kind: m.author, author_bot_id: m.author === "bot" ? bot : null,
        kind: m.kind, body: m.body.slice(0, 20000), payload: { ...m.payload, imported_from: "grok-bot" }, status: "done", created_at: iso(e.timestampMs) });
      for (const r of e.reactions ?? []) if (r?.emoji) reactions.push({ user_id: uid, message_id: id, by_kind: "bot", by_bot_id: bot, emoji: r.emoji });
    }
    for (let i = 0; i < rows.length; i += 200) must(await db.from("messages").insert(rows.slice(i, i + 200)), `messages ${b.name}`);
    if (reactions.length) must(await db.from("reactions").insert(reactions), `reactions ${b.name}`);
    // The last message bumped the chat; put the read mark back so nothing shows as unread.
    must(await db.from("conversations").update({ last_message_at: iso(last), last_read_at: iso(last) }).eq("id", chat), `read ${b.name}`);
    lastOf.set(chat, iso(last));
    console.log(`imported ${b.name}: ${rows.length} messages${reactions.length ? `, ${reactions.length} reactions` : ""}`);
  }

  // Bot-to-Bot messages: into the pair thread, with the "Enviou mensagem para" line in the sender's chat.
  for (const b of backups) {
    const from = b.data.info?.id && ids.get(b.data.info.id);
    if (!from) continue;
    for (const e of b.data.entries.filter((x) => x.kind === "message" && x.role === "assistant" && x.toAgent?.id)) {
      const to = ids.get(e.toAgent.id);
      if (!to) { console.log(`  (a message from ${b.name} to ${e.toAgent.name} stays out: that Bot wasn't imported)`); continue; }
      const pairs = must(await db.from("conversation_bots").select("conversation_id, conversations!inner(kind)").eq("bot_id", from.bot).eq("conversations.kind", "pair"), "pairs") as any[];
      let pair: string | undefined;
      for (const p of pairs) {
        const m = must(await db.from("conversation_bots").select("bot_id").eq("conversation_id", p.conversation_id), "pair members") as any[];
        if (m.some((x) => x.bot_id === to.bot)) pair = p.conversation_id;
      }
      if (!pair) {
        pair = randomUUID();
        must(await db.from("conversations").insert({ id: pair, user_id: uid, kind: "pair", created_at: iso(e.timestampMs) }), "pair");
        must(await db.from("conversation_bots").insert([{ conversation_id: pair, bot_id: from.bot, user_id: uid }, { conversation_id: pair, bot_id: to.bot, user_id: uid }]), "pair members");
      }
      must(await db.from("messages").insert({ user_id: uid, conversation_id: pair, author_kind: "bot", author_bot_id: from.bot, kind: "text",
        body: String(e.content ?? ""), payload: { imported_from: "grok-bot", to_bot_id: to.bot }, created_at: iso(e.timestampMs) }), "pair message");
      must(await db.from("messages").insert({ user_id: uid, conversation_id: from.chat, author_kind: "bot", author_bot_id: from.bot, kind: "handoff",
        body: String(e.content ?? ""), payload: { imported_from: "grok-bot", direction: "out", to_bot_id: to.bot, pair_conversation_id: pair }, created_at: iso(e.timestampMs) }), "handoff line");
      console.log(`  ${b.name} → ${e.toAgent.name}: in their thread`);
    }
  }
  // Inserting old Bot-to-Bot lines moved the chats' "last message" back in time: restore it.
  for (const [chat, last] of lastOf) must(await db.from("conversations").update({ last_message_at: last, last_read_at: last }).eq("id", chat), "restore order");
  process.exit(0);
}

if (import.meta.filename === process.argv[1]) main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
