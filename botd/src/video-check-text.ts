// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What video_check says to the Bot: mcp-protocol.ts reads it without loading the measuring code.

export const VIDEO_CHECK_DESCRIPTION =
  "Measure a finished video before you call it ready: format (Full HD, H.264/HEVC), loudness (-14 LUFS ±1), true peak (up to -1 dBTP), " +
  "text over a face and text touching the edge (frame by frame, Apple Vision on the Mac), and speech still going on the last frame. " +
  "file: the exported video (a path on this Mac, in your folder, or /workspace/…). frames: instead of file, a folder of still frames " +
  "(names with the time, like quadro_12.5s.png) to check text over faces and edges before rendering. size: \"WxH\" only when the user asked " +
  "for another size (4K, square); loudness: another LUFS target only when asked (TV is -23). Answers each check as passou, barrou or não medido, with the number and the target.";

export const VIDEO_RULE = [
  "Video edit: when the user's choices shape it (style, sound, music, what to keep) and they didn't give them, ask once with ask_briefing (all the questions in one card) before you start; when the request already says enough, start.",
  "Video: before you tell the user a video you edited or exported is ready, run video_check on the final file.",
  "- If anything barrou, fix it (levels or limiter, move the text, trim the end) and check the new file again. Deliver only when nothing barrou, and say in one line what you fixed.",
  "- Não medido is not a pass: say what couldn't be measured.",
  "- When the video has text on screen, check still frames first (video_check with frames), so it renders once.",
].join("\n");
