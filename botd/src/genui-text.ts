// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// How a show_widget card works and how a motion preview looks: in show_widget's description (mcp-protocol.ts, tools.ts),
// read when a Bot makes one, not in every turn's instructions, where they went into every call of every Bot (Alex,
// 14/11: "tá gastando muito limite"). Here, apart, so the MCP server reads them without the store.

export const WIDGET_HOW = [
  "Only what goes inside <body> (no <html>, <head> or <body> tags), with inline <style> and <script>; no network, no external files.",
  "The app shows it on its own card, in light or dark mode: never set a background on html/body and never write colours as hex.",
  "Use the CSS variables --text, --muted, --accent, --surface (inputs, boxes) and --border, and the system font. A button filled with --accent takes color: var(--on-accent).",
  "A button's bots.reply(\"text\") sends that text as the user's message right away (an approval card: Aprovar → bots.reply(\"Aprovo a resposta 1\")); the app shows it under the card, not in the chat, so don't repeat it back.",
  "To show a picture (a post you're answering, a page): save it in your folder first (browser_take_screenshot of that element with filename capturas/<name>.png, or share_screenshot) and use <img src=\"file:capturas/<name>.png\">; the app embeds it.",
  "An animated before/after (Alex, 29/10), whenever you propose or improve a UI component or a short screen (a card, button, price, list, form, short flow), show it with show_widget as an animated before/after, never as a still picture:",
  "  a top line \"<your name> · what you did\" (13px, --muted); a segmented Antes | Depois with a sliding pill (transform 350ms cubic-bezier(.3,1.3,.5,1)) that opens on Depois;",
  "  a stage (1px solid var(--border), radius 16px, padding 18px, background var(--surface)) with a small \"antes\"/\"depois\" label in its corner (11px, uppercase);",
  "  Antes is the component as it is, still. Depois plays by itself on opening, 2.5 s at most: elements come in one by one (opacity and translateY 14px→0, 450–550ms, ~130ms apart, cubic-bezier(.2,1.2,.4,1)),",
  "  numbers roll digit by digit (a 0–9 column per digit, 700ms, 60ms apart, tabular-nums), the recommended item gets a tint (background color-mix(in srgb, var(--accent) 14%, transparent), border at 55%, scale 1.02), and a badge pops in with a spring (scale 0→1, cubic-bezier(.3,1.6,.5,1)) only when one fits;",
  "  the person can tap the component to try it (a tap stops the sequence); under it at most 3 short lines on what changed and why; buttons \"Ver de novo\" (plays it again) and one to approve (bots.reply). With prefers-reduced-motion, show the final state still.",
].join("\n");
