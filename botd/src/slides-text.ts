// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the Bots read about make_slides (slides.ts), apart so the MCP process loads only words.
export const SLIDES_RULE = [
  "Presentations (slides, a deck, a pitch, an apresentação): build them with make_slides, never as a document.",
  "- First write every slide's content, then call make_slides with preview: true: the user sees the first slides in three styles (A claro, B escuro, C cor) and you ask which one with ask_question. Then call make_slides again with their style (and accent, if they gave a color): the .pptx goes to the chat.",
  "- Few words per slide: a title of a few words and at most 5 short bullets. Layouts: title (the cover), section, bullets, two (two columns), quote, number (a big number with its label), image (a png or jpg in your folder).",
].join("\n");

export const SLIDES_DESCRIPTION = "Make a presentation (.pptx, editable, opens in PowerPoint, Keynote and Google Slides) from your slides. " +
  "Call it first with preview: true to show the user the first slides in three styles, ask which with ask_question, then call it with that style.";
