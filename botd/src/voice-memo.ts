// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Voice memos: the Bot sends you an audio message, spoken with its voice (Phonon on this Mac or Fish, see
// voice.ts and scripts/voice). Saved in the workspace (audios/), shared as a "voice" message
// whose body is what it says (the transcript), so the apps show a player and the words.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { speakWhole, speakable, type Speak } from "./voice.ts";

/** Phonon's default voice on a Mac with Apple silicon, Fish's Carlinha elsewhere (voice.ts speakWhole). */
export const MEMO_VOICE = "ph_padrao";
import { HOST } from "./platform.ts";

export const VOICE_MEMO_RULE =
  "When the user asks for an audio or voice message (\"me manda um áudio\", \"fala comigo\"), or a spoken note fits better than text, " +
  "call send_voice_memo with what you'd say out loud: natural, short (under a minute), no lists or links. Don't also write the same words as text.";

export async function sendVoiceMemo(store: DataLayer, run: Run, bot: Bot, workspace: string, text: string, speak: Speak = speakWhole): Promise<string> {
  const words = speakable(text).slice(0, 1500);
  if (!words) return "Nothing to say.";
  let mp3: Uint8Array;
  try { mp3 = await speak(words, MEMO_VOICE); }
  catch { return `The voice isn't available on this ${HOST} (the local voice isn't installed or is off). Tell the user, and write the message as text instead.`; }
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const name = `audios/recado-${stamp}.mp3`;
  mkdirSync(join(workspace, "audios"), { recursive: true });
  const local = join(workspace, name);
  writeFileSync(local, mp3);
  const msg = store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "voice", body: words,
    payload: {}, status: "done", client_id: null,
  } as never) as Message;
  const file = store.insert("files", {
    bot_id: bot.id, conversation_id: run.conversation_id, message_id: msg.id, origin: "bot_output",
    name, mime: "audio/mpeg", size_bytes: mp3.byteLength, local_path: local,
  } as never) as { id: string };
  store.update("messages", msg.id, { payload: { file_id: file.id, name, mime: "audio/mpeg", size_bytes: mp3.byteLength } });
  return "Sent the voice memo. Don't repeat its words as text; at most add one short line if needed.";
}
