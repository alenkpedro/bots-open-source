// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What record_compare says to the Bot, apart from the recording itself: mcp-protocol.ts reads it without
// loading the browser and the approval bridge (they import mcp-protocol.ts back).
export const COMPARE_DESCRIPTION =
  "Record an animation before and after your change (\"Hoje\" and \"Ajuste\") and show it to the user as a short video on an approval card (Recusar, Mudar, Aprovar). " +
  "today and adjusted: each a web address (http/https, localhost works) or an HTML file in your folder. width/height: the screen size in CSS pixels (default 390x844, an iPhone; 1280x800 for a Mac). " +
  "click: a CSS selector to click right after the page loads, when the animation starts on a tap. title: a few words for the card, like \"animação da folha Meus dados\". " +
  "Waits for the user's answer: Aprovar means go ahead; Mudar comes with what to change; Recusar means stop.";
