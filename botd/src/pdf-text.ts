// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// How to write a report for make_pdf: in its description (mcp-protocol.ts, tools.ts), read when a Bot makes one, not in
// every turn's instructions, where it went into every call of every Bot (Alex, 14/11: "tá gastando muito limite").

export const PDF_HOW = [
  "- html is the body only, in simple HTML: <h2> per section, <p>, <ul>/<ol>, <table>, <blockquote>, <a href> for every source. For items to compare or approve, <div class=\"card\"><h3>…</h3><p>…</p><p class=\"meta\"><span class=\"tag\">Esforço pequeno</span> <a href=…>fonte</a></p></div>. <p class=\"lead\"> for the opening summary. Tags take a color with a second class: baixa (green: small effort, low risk), media (amber), alta (red). No <style>, no scripts, no images from the web.",
  "- Numbers that matter go as tiles: <div class=\"stats\"><div class=\"stat\"><b>R$ 12,4 mil</b><span>receita em outubro</span></div>…</div>. Sections that are dates or steps (\"10/11\", \"Semana 2\", \"Etapa 3\") as <h2> make a timeline.",
  "- design: pick the look that fits the report, not the same one every time: editorial (news, radar, research, long reading with sources), dashboard (numbers and metrics first), memo (short: a decision, a status, a recommendation), timeline (a schedule, a plan, what happened when) or comparison (options side by side, wide tables; landscape). Leave it out and it's picked by the content and the project, never the same as this report's last one; if the user asks for a look (\"igual ao da semana passada\", \"em formato de memorando\") use it.",
  "- theme: leave it out and it follows the app's light or dark look; light when it's going to be printed or sent to someone outside (a client, the accountant), dark when the user asks for it.",
  "- Write it in the user's language, plainly, like a person: the conclusion first, then the details.",
].join("\n");
