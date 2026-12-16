// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The botd MCP tools, as plain JSON-RPC: one place for both ways they're served.
//   approval-mcp.ts: stdio, started by a CLI on this Mac (Claude Code, Codex, OpenCode).
//   approval-bridge.ts /mcp: over HTTP, for OpenCode on the Bots' computer (the VM reaches the Mac).
import { PDF_HOW } from "./pdf-text.ts";
import { WIDGET_HOW } from "./genui-text.ts";
import { PLAN_DESCRIPTION } from "./plan.ts";
import { REVIEW_DAY_DESCRIPTION } from "./memory-text.ts";
import { PROPOSE_RULE_DESCRIPTION } from "./rule-proposal.ts";
import { SLIDES_DESCRIPTION } from "./slides-text.ts";
import { PREVIEW_DESCRIPTION } from "./preview-text.ts";
import { CARD_APPS } from "./onboarding.ts";
import { GOOGLE_TOOLS, GOOGLE_TOOL_NAMES, type GoogleService } from "./google.ts";
import { FRAMEIO_TOOLS, FRAMEIO_TOOL_NAMES } from "./frameio.ts";
import { HOST } from "./platform.ts";
import { WHATSAPP_CONNECT_DESCRIPTION } from "./whatsapp-text.ts";
import { REPLIES_DESCRIPTION } from "./genui.ts";
import { PAGE_DESCRIPTIONS, PAGE_MAX, TEAM_ACTIVITY_DESCRIPTION } from "./pages.ts";
import { ROUTINE_EVENTS_HOW } from "./routine-text.ts";
import { COMPARE_DESCRIPTION } from "./record-compare-text.ts";
import { VIDEO_CHECK_DESCRIPTION } from "./video-check-text.ts";
import { MY_CONTACT_DESCRIPTION, CONTACT_FIELDS } from "./contact-info.ts";

export type Post = (path: string, body: unknown) => Promise<{ ok: boolean; body: Record<string, unknown> }>;
export type RpcContext = { post: Post; limited: boolean; google: string[] };
export type Rpc = { jsonrpc?: string; id?: string | number; method?: string; params?: any };

// Engines that can't ask the user before a tool runs get `limited`: no approval tool, no computer,
// and none of the tools that should ask first (creating an event).
/**
 * The tools Claude Code lists up front instead of behind its ToolSearch: what the Bots reach for in most turns. Each
 * search for a tool is one more call that re-reads the whole conversation; in a day they made 85 of them, about a
 * fifth of what the Bots spent (Alex, 14/11: "tá gastando muito limite"). The rest stay deferred: listed, they would
 * weigh on every call.
 */
export const ALWAYS_LOADED = new Set(["remember", "forget", "ask_question", "message_bot", "post_to_group", "read_group",
  "team_task", "team_note", "team_activity", "computer_shell", "share_screenshot", "request_login"]);

export const HIDDEN = new Set(["approve", "computer_shell", "share_screenshot", "request_takeover", "request_login", "calendar_create_event"]);
/** With the Bots' computer (Codex, OpenCode, Antigravity get it now too): its tools aren't hidden. */
const COMPUTER_TOOLS = new Set(["computer_shell", "share_screenshot", "request_takeover", "request_login"]);
// Creating a calendar event isn't hidden either: botd asks the user on a card first (see /google).
const hiddenHere = (name: string) => HIDDEN.has(name) && name !== "calendar_create_event" && !(process.env.BOTD_COMPUTER === "1" && COMPUTER_TOOLS.has(name));

const MEMORY_TOOLS = [
  {
    name: "remember",
    description: "Save one short, lasting line to your memory: a user preference, an important fact, a lesson from the user's correction, or a one-line summary of finished work. Never secrets.",
    inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["preference", "fact", "lesson", "summary"] }, text: { type: "string", maxLength: 500 } }, required: ["kind", "text"] },
  },
  {
    name: "review_day",
    description: REVIEW_DAY_DESCRIPTION,
    inputSchema: { type: "object", properties: { hours: { type: "number", minimum: 1, maximum: 72 } } },
  },
  {
    name: "forget",
    description: "Remove a memory line that is wrong or outdated, by the id shown in brackets.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
];

const SCREENSHOT_TOOL = {
  name: "share_screenshot",
  description: "Show the user a picture of your computer's screen in the chat. Only when they asked to see something, or the result itself is visual (a chart, a design, a layout). Never for your steps, dialogs or progress. At most one per answer.",
  inputSchema: { type: "object", properties: {} },
};

const COMPARE_TOOL = {
  name: "record_compare",
  description: COMPARE_DESCRIPTION,
  inputSchema: { type: "object", properties: {
    today: { type: "string", maxLength: 2000, description: "Hoje: a web address or an HTML file in your folder." },
    adjusted: { type: "string", maxLength: 2000, description: "Ajuste: a web address or an HTML file in your folder." },
    width: { type: "number", description: "Screen width in CSS pixels (default 390)." }, height: { type: "number", description: "Screen height in CSS pixels (default 844)." },
    seconds: { type: "number", minimum: 2, maximum: 8, description: "How long to record each side (default 4)." },
    click: { type: "string", maxLength: 200 }, title: { type: "string", maxLength: 120 },
  }, required: ["today", "adjusted"] },
};

const COMPUTER_TOOL = {
  name: "computer_shell",
  description: `Run a bash command on your own Linux computer, in /workspace (the same folder as your ${HOST} workspace). No approval needed. Returns exit code and output.`,
  inputSchema: { type: "object", properties: { command: { type: "string", maxLength: 8000 }, timeout_seconds: { type: "number", minimum: 1, maximum: 900 } }, required: ["command"] },
};

const TAKEOVER_TOOL = {
  name: "request_takeover",
  description: "Ask the user to take over your computer's screen for something only they should do: a code, a CAPTCHA, a payment, a personal choice. For a sign-in (e-mail or phone and password, or a QR code) use request_login instead. Say exactly what to do in 'reason'. Waits until they hand it back (up to 15 minutes).",
  inputSchema: { type: "object", properties: { reason: { type: "string", maxLength: 300 } }, required: ["reason"] },
};

const LOGIN_TOOL = {
  name: "request_login",
  description: "A site in your browser wants a sign-in (e-mail or phone and password), a verification code (code: true), or a QR code scanned (qr: true, like WhatsApp Web): ask the user with a card. They type it in the app, or scan the QR or link by phone number on the card, and it goes straight into the page; you never see it. 'site' is its name (Discord, Reddit, WhatsApp); 'url' the page's address. Waits until it's filled or they're signed in (up to 15 minutes), then check the screen; once you're in, say so in one line.",
  inputSchema: { type: "object", properties: { site: { type: "string", maxLength: 60 }, url: { type: "string", maxLength: 500 }, code: { type: "boolean", description: "true: the page asks for a verification code (SMS, e-mail, authenticator), not the password." },
    qr: { type: "boolean", description: "true: the page shows a QR code to scan with the phone (WhatsApp Web, Telegram Web, Discord). The card shows just the QR, and offers linking by phone number." }, account: { type: "string", maxLength: 200, description: "The e-mail, phone or user name, when you know it (from your memory or the page): the card comes filled with it and the user only types the password." } }, required: ["site"] },
};

const CONTACT_TOOL = {
  name: "my_contact", description: MY_CONTACT_DESCRIPTION,
  inputSchema: { type: "object", properties: { fields: { type: "array", items: { type: "string", enum: [...CONTACT_FIELDS] }, maxItems: 5 } } },
};

const DRAFT_TOOL = {
  name: "propose_draft",
  description: "Write an e-mail or message as a card the user can edit, then send (Enviar) or discard: you never send by yourself, the user's tap on the card does. channel 'email' (with to and subject): Enviar sends it from their Gmail when connected. channel 'message' (Slack, WhatsApp…; 'to' says to whom): with a connected app, also pass tool (its send tool's full name, like mcp__c_slack__send_message) and arguments, so Enviar sends it there; otherwise the card copies the text. files: paths of files to send with it (Relay, Gmail, iMessage). When the user told you, with their own words, to send it to someone they named, botd sends it after 10 s with Desfazer for them (it tells you).",
  inputSchema: { type: "object", properties: {
    channel: { type: "string", enum: ["email", "message"] }, to: { type: "string", maxLength: 300 }, subject: { type: "string", maxLength: 300 },
    body: { type: "string", maxLength: 20000 }, note: { type: "string", maxLength: 300 },
    open: { type: "string", maxLength: 500, description: "A link to where it goes (a Discord or Slack channel link, a WhatsApp chat link): the card copies the text and opens that place for the user to paste and send." },
    tool: { type: "string", maxLength: 200, description: "A connected app's send tool (full name), so Enviar sends it there." },
    relay_chat: { type: "string", description: "A WhatsApp chat's id (from relay_find_chat): Enviar sends it there." },
    via: { type: "string", enum: ["imessage"], description: "imessage: Enviar sends it from this Mac's Messages ('to' is a phone number or Apple ID)." },
    arguments: { type: "object", description: "That tool's arguments (channel, text…), as you'd call it." },
    account: { type: "string", maxLength: 200, description: "E-mail: which connected Google account it goes from (its address), when there are several." }, files: { type: "array", items: { type: "string" }, maxItems: 10, description: "Files to attach (paths in your folder): they go with it through WhatsApp, Gmail or iMessage." },
  }, required: ["channel", "body"] },
};

const MAC_TOOL = {
  name: "run_on_mac",
  description: "Run a shell command on the user's Mac, in your workspace folder, through the Bots' approval: the user's rules let it run, or a card asks them. Use it for anything your own terminal can't do (internet, other folders, installing) and say why in 'reason'. Returns exit code and output.",
  inputSchema: { type: "object", properties: { command: { type: "string", maxLength: 4000 }, reason: { type: "string", maxLength: 300, description: "One sentence the user reads on the approval card." } }, required: ["command", "reason"] },
};

const VIDEO_CHECK_TOOL = {
  name: "video_check",
  description: VIDEO_CHECK_DESCRIPTION,
  inputSchema: { type: "object", properties: {
    file: { type: "string", maxLength: 2000 }, frames: { type: "string", maxLength: 2000 },
    size: { type: "string", maxLength: 20 }, loudness: { type: "number", minimum: -40, maximum: -5 },
  } },
};

const XSEARCH_TOOL = {
  name: "x_search",
  description: "Search X (Twitter) for what people are posting about something. Returns a short summary and the posts as links. Optional from_date/to_date (YYYY-MM-DD) and handles (without @).",
  inputSchema: { type: "object", properties: {
    query: { type: "string", maxLength: 500 }, from_date: { type: "string" }, to_date: { type: "string" },
    handles: { type: "array", items: { type: "string" }, maxItems: 10 },
  }, required: ["query"] },
};

const GENUI_TOOLS = [{
  name: "show_chart",
  description: "Show a native chart in the chat (bar, line or pie) from labels and up to 4 series of numbers.",
  inputSchema: { type: "object", properties: { title: { type: "string" }, type: { type: "string", enum: ["bar", "line", "pie"] }, labels: { type: "array", items: { type: "string" } },
    series: { type: "array", items: { type: "object", properties: { name: { type: "string" }, values: { type: "array", items: { type: "number" } } } } }, unit: { type: "string" } }, required: ["title", "type", "labels", "series"] },
}, {
  name: "show_widget",
  description: "Show a small self-contained interactive page (HTML/CSS/JS, no network) in the chat: a calculator, converter, sliders, checklist, an approval box. Pictures from your folder via <img src=\"file:capturas/x.png\"> are embedded; bots.reply(\"…\") on a click sends that text as the user's message.\n\n" + WIDGET_HOW,
  inputSchema: { type: "object", properties: { title: { type: "string" }, html: { type: "string", maxLength: 60000 } }, required: ["title", "html"] },
}, {
  name: "propose_replies",
  description: REPLIES_DESCRIPTION,
  inputSchema: { type: "object", properties: { title: { type: "string", maxLength: 120 }, items: { type: "array", minItems: 1, maxItems: 10, items: { type: "object", properties: {
    who: { type: "string", maxLength: 80, description: "Whose post, like @perfil_exemplo1." }, site: { type: "string", maxLength: 30, description: "x, instagram, linkedin, threads, reddit…" },
    post_text: { type: "string", maxLength: 2000 }, post_url: { type: "string", maxLength: 500 },
    picture: { type: "string", maxLength: 300, description: "The post's screenshot in your folder, like capturas/post-1.png." }, draft: { type: "string", maxLength: 4000 },
    media: { type: "string", maxLength: 300, description: "A video your reply or post goes with, in your folder (like posts/clip.mp4): it shows in the chat and plays from the card." },
  }, required: ["who", "draft"] } } }, required: ["items"] },
}];

const PAY_TOOL = {
  name: "request_payment", description: "Right before the click that pays for something (only when the user asked for it), say how much in reais, what it is and the site. botd checks the user's payment limits and tells you whether to finish the checkout by yourself or let the user approve the click on a card. Never type card numbers or passwords.",
  inputSchema: { type: "object", properties: { amount: { type: "number", description: "Total in reais" }, what: { type: "string", maxLength: 140 }, site: { type: "string", maxLength: 80 } }, required: ["amount", "what"] },
};

const KEY_TOOL = {
  name: "request_key", description: "Ask the user for an API key or token on a safe card (it stays on the Mac, never in the chat). name in capitals like ELEVENLABS_KEY; hint: where they find it. Then use {{NAME}} in run_on_mac or computer_shell: botd fills it in and hides it from the output.",
  inputSchema: { type: "object", properties: { name: { type: "string", maxLength: 42 }, why: { type: "string", maxLength: 300 }, hint: { type: "string", maxLength: 300 } }, required: ["name"] },
};

const RULE_TOOL = {
  name: "propose_rule", description: PROPOSE_RULE_DESCRIPTION,
  inputSchema: { type: "object", properties: { action: { type: "string", enum: ["add", "remove"] }, kind: { type: "string", enum: ["allow", "ask", "policy"] },
    rule: { type: "string", maxLength: 300 }, replaces: { type: "string", maxLength: 300 }, why: { type: "string", maxLength: 300 } }, required: ["action", "kind", "rule", "why"] },
};

const PLAN_TOOL = {
  name: "update_plan", description: PLAN_DESCRIPTION,
  inputSchema: { type: "object", properties: { steps: { type: "array", minItems: 1, maxItems: 12, items: { type: "object", properties: {
    text: { type: "string", maxLength: 140 }, status: { type: "string", enum: ["pending", "in_progress", "completed"] } }, required: ["text", "status"] } } }, required: ["steps"] },
};

const PAGE_TOOLS = [{
  name: "create_page", description: PAGE_DESCRIPTIONS.create_page,
  inputSchema: { type: "object", properties: { title: { type: "string", maxLength: 140 }, html: { type: "string", maxLength: PAGE_MAX } }, required: ["title", "html"] },
}, {
  name: "update_page", description: PAGE_DESCRIPTIONS.update_page,
  inputSchema: { type: "object", properties: { page_id: { type: "string" }, version: { type: "integer" }, html: { type: "string", maxLength: PAGE_MAX }, title: { type: "string", maxLength: 140 }, note: { type: "string", maxLength: 300 } }, required: ["page_id", "version"] },
}, {
  name: "read_page", description: PAGE_DESCRIPTIONS.read_page,
  inputSchema: { type: "object", properties: { page_id: { type: "string" } } },
}, {
  name: "team_activity", description: TEAM_ACTIVITY_DESCRIPTION,
  inputSchema: { type: "object", properties: { days: { type: "integer", minimum: 1, maximum: 30 } } },
}];

const CONNECTOR_TOOL = {
  name: "suggest_connector",
  description: `Show the user a card to connect an app this task needs, or reconnect: true when a connected one refuses access. Pick the app itself when it's listed (${Object.keys(CARD_APPS).join(", ")}); composio or zapier only for apps not listed.`,
  inputSchema: { type: "object", properties: { app: { type: "string" }, why: { type: "string", maxLength: 300 }, reconnect: { type: "boolean" } }, required: ["app", "why"] },
};

const CONNECT_APP_TOOL = {
  name: "connect_app",
  description: "Show the user a card to connect an app with the link Composio's COMPOSIO_MANAGE_CONNECTIONS gave you. They tap it and authorize; then wait with COMPOSIO_WAIT_FOR_CONNECTIONS.",
  inputSchema: { type: "object", properties: { app: { type: "string", maxLength: 40 }, link: { type: "string", maxLength: 2000 }, why: { type: "string", maxLength: 300 } }, required: ["app", "link"] },
};

const BRIEFING_TOOL = {
  name: "ask_briefing",
  description: "Only for a video edit (Premiere, Reels, cuts, colour, sound, music, subtitles): before you start one, ask the 2 to 5 things you need in one card instead of one question at a time. Each question has 2 to 5 short options (the user can also type, or leave it to you), or no options for a free answer (a reference, something that can't be missing). For anything that isn't a video edit, use ask_question. After calling this, end your turn: the answers arrive together as the user's next message.",
  inputSchema: { type: "object", properties: { title: { type: "string", maxLength: 80, description: "Like \"Antes de editar\"." },
    questions: { type: "array", minItems: 2, maxItems: 5, items: { type: "object", properties: { prompt: { type: "string", maxLength: 200 },
      options: { type: "array", items: { type: "string", maxLength: 80 }, maxItems: 5 }, multiple: { type: "boolean" } }, required: ["prompt"] } } }, required: ["questions"] },
};

const QUESTION_TOOL = {
  name: "ask_question",
  description: "Ask the user a question with 2 to 6 short options (lettered A, B, C… in the chat); they can also type their own answer. multiple: true when they may pick several (they check them and tap Concluído). After calling this, end your turn: the answer arrives as the user's next message.",
  inputSchema: { type: "object", properties: { prompt: { type: "string", maxLength: 300 }, options: { type: "array", items: { type: "string", maxLength: 80 }, minItems: 2, maxItems: 6 }, multiple: { type: "boolean", description: "The user may choose several options." } }, required: ["prompt", "options"] },
};

const PREVIEW_TOOL = {
  name: "show_preview", description: PREVIEW_DESCRIPTION,
  inputSchema: { type: "object", properties: { title: { type: "string", maxLength: 80 }, files: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 20, description: "Paths in your workspace, in order." },
    caption: { type: "string", maxLength: 4000 }, prompt: { type: "string", maxLength: 300 }, options: { type: "array", items: { type: "string", maxLength: 80 }, minItems: 2, maxItems: 4 } }, required: ["files"] },
};

const VOICE_MEMO_TOOL = {
  name: "send_voice_memo",
  description: "Send the user a voice message (audio) with what you'd say out loud. Short and natural, no lists or links.",
  inputSchema: { type: "object", properties: { text: { type: "string", maxLength: 1500 } }, required: ["text"] },
};

const SLIDES_TOOL = {
  name: "make_slides", description: SLIDES_DESCRIPTION,
  inputSchema: { type: "object", properties: {
    title: { type: "string", maxLength: 140 }, style: { type: "string", enum: ["claro", "escuro", "cor"] }, accent: { type: "string", maxLength: 7, description: "A color like #E4572E: the accent (or the background, in cor)." },
    preview: { type: "boolean", description: "true first: the first slides in the three styles, to ask which one." }, file_name: { type: "string", maxLength: 80 },
    slides: { type: "array", minItems: 1, maxItems: 40, items: { type: "object", properties: {
      layout: { type: "string", enum: ["title", "section", "bullets", "two", "quote", "number", "image"] }, title: { type: "string" }, subtitle: { type: "string" },
      bullets: { type: "array", items: { type: "string" } }, left_title: { type: "string" }, left: { type: "array", items: { type: "string" } },
      right_title: { type: "string" }, right: { type: "array", items: { type: "string" } }, quote: { type: "string" }, by: { type: "string" },
      number: { type: "string" }, label: { type: "string" }, text: { type: "string" }, image: { type: "string", description: "A png or jpg in your folder." }, caption: { type: "string" } }, required: ["layout"] } },
  }, required: ["title", "slides"] },
};

const PDF_TOOL = {
  name: "make_pdf",
  description: "Deliver a report as a well-designed PDF in the chat: title, optional subtitle, and the body in simple HTML (h2, p, ul, table, blockquote, a; div.card with h3, p.meta and span.tag for items; div.stats with div.stat (b, span) for key numbers; p.lead for the summary). Optional design (editorial, dashboard, memo, timeline, comparison) and theme (light, dark; default: the app's). It prints and sends it.\n\n" + PDF_HOW,
  inputSchema: { type: "object", properties: { title: { type: "string", maxLength: 140 }, subtitle: { type: "string", maxLength: 200 }, html: { type: "string", maxLength: 200000 }, file_name: { type: "string", maxLength: 60, description: "Short name for the file, without extension." }, design: { type: "string", enum: ["editorial", "dashboard", "memo", "timeline", "comparison"], description: "The look; leave it out to have it picked by the content." }, theme: { type: "string", enum: ["light", "dark"], description: "Leave it out to follow the app's look." } }, required: ["title", "html"] },
};

const IMAGE_TOOL = {
  name: "make_image",
  description: "Make a picture with Nano Banana (Google's image model) and send it to the chat: a photo, an illustration, a thumbnail, a poster, a mockup. prompt: the picture in detail (subject, style, light, framing, any text written exactly). quality: fast (default) or pro (legible text, logos, complex briefs). aspect_ratio like 16:9 or 9:16; size 1K, 2K or 4K. references: up to 6 image paths (attachments or files in your workspace) to edit a photo or keep a person, product or character the same. Uses the user's GEMINI_API_KEY (botd asks for it on a card if missing).",
  inputSchema: { type: "object", properties: { prompt: { type: "string", maxLength: 4000 }, quality: { type: "string", enum: ["fast", "pro"] },
    aspect_ratio: { type: "string", enum: ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] }, size: { type: "string", enum: ["1K", "2K", "4K"] },
    references: { type: "array", items: { type: "string", maxLength: 500 }, maxItems: 6 }, file_name: { type: "string", maxLength: 60, description: "Short name for the file, without extension." } }, required: ["prompt"] },
};

const SKILL_TOOL = {
  name: "save_skill",
  description: "Save what you just did as a skill the user can run again by typing /<name>. Only after they said yes.",
  inputSchema: { type: "object", properties: { name: { type: "string", maxLength: 60 }, when_to_use: { type: "string", maxLength: 300 }, instructions: { type: "string", maxLength: 30000, description: "Numbered steps for next time (up to 30 000 characters)." } }, required: ["name", "instructions"] },
};

const CREATE_BOT_TOOL = {
  name: "create_bot",
  description: "Create a new Bot for the user (their main Bot can; a team's leader can for its own team, and the new Bot joins it). Only when they asked or agreed. It gets its own chat and introduces itself.",
  inputSchema: { type: "object", properties: { name: { type: "string", maxLength: 60 }, role: { type: "string", maxLength: 40, description: "A short label, like \"Financeiro\"." }, job: { type: "string", maxLength: 20000, description: "Its job in the second person: what it does, how, and what it asks before doing." } }, required: ["name", "job"] },
};
/** The main Bot only (botd sets this): it can create Bots. */
const MAIN = process.env.BOTD_MAIN === "1";
/** A team's leader: it creates its own team's Bots (bot-factory.ts), the rest stays the main Bot's. */
const CREATES = process.env.BOTD_CREATES === "1";
/** Frame.io connected for this Bot (botd sets this). */
const FRAMEIO = process.env.BOTD_FRAMEIO === "1";
const RELAY = process.env.BOTD_RELAY === "1";
const WHATSAPP_TOOL = { name: "whatsapp_connect", description: WHATSAPP_CONNECT_DESCRIPTION, inputSchema: { type: "object", properties: {} } };
const RELAY_TOOLS = [
  { name: "relay_find_chat", description: "Find the user's WhatsApp chats by name; with no words, the most recent. Returns ids, names, networks and last activity.",
    inputSchema: { type: "object", properties: { query: { type: "string", maxLength: 80 }, network: { type: "string", description: "Only this network, like WhatsApp" } } } },
  { name: "relay_read", description: "Read a WhatsApp chat's messages (by its id from relay_find_chat), oldest first, with who sent each. With no range, the last ones; with since/until, every message in that period (up to 500 a call; it says how to get older ones). Attachments show their name, size and id for relay_download.",
    inputSchema: { type: "object", properties: { chat: { type: "string" }, limit: { type: "number", description: "How many, up to 500 (default 20, or 500 with a range)." },
      since: { type: "string", description: "From this date or time, like 2026-10-19 or 2026-10-19T14:00 (the user's time)." }, until: { type: "string", description: "Up to this date (the whole day) or time." },
      before: { type: "string", description: "Only messages older than this one (its id, $…): to go on after a long read." } }, required: ["chat"] } },
  { name: "relay_send", description: "Send what the user ordered with their own words (or their routine's instructions say) straight to a WhatsApp chat they named (its id from relay_find_chat): a text, photos and files (files: paths in your folder), or both. It goes after 10 s, with Desfazer for them. botd refuses otherwise (then use propose_draft); money, passwords and codes always go through propose_draft.",
    inputSchema: { type: "object", properties: { chat: { type: "string" }, body: { type: "string", maxLength: 4000, description: "The text, or the caption of the files (may be empty with files)." }, files: { type: "array", items: { type: "string" }, maxItems: 10 } }, required: ["chat"] } },
  { name: "relay_download", description: "Save attachments of a WhatsApp chat (files, images, audio, video; the ids relay_read shows) in your folder, WhatsApp/<chat>/ by default. transcribe: true also gives the words of voice notes, heard on this Mac. Big downloads (over 50 MB) go on in the background.",
    inputSchema: { type: "object", properties: { chat: { type: "string" }, ids: { type: "array", items: { type: "string" }, maxItems: 30 }, transcribe: { type: "boolean" }, into: { type: "string", description: "A folder in your workspace instead of WhatsApp/<chat>." } }, required: ["chat", "ids"] } },
];
/** Tools botd answers on its bridge at /<name>; a name listed in tools/list but missing here answers "Method not found". */
const BRIDGED = new Set(["remember", "forget", "review_day", "ask_question", "show_preview", "ask_briefing", "computer_shell", "share_screenshot", "record_compare", "video_check", "save_skill", "import_skills", "delete_skill", "read_skill", "send_voice_memo", "make_pdf", "make_image", "make_slides", "suggest_connector", "connect_app", "show_chart", "show_widget", "propose_replies", "update_plan", "request_key", "propose_rule", "request_payment", "create_page", "update_page", "read_page", "team_activity", "message_bot", "post_to_group", "read_group", "create_bot", "create_team", "propose_team", "team_task", "team_note", "team_remove", "update_team", "retire_bot", "delete_bot", "delete_team", "edit_bots", "request_takeover", "request_login", "my_contact", "propose_draft", "run_on_mac", "x_search", "create_routine", "list_routines", "update_routine", "delete_routine", "wake_when_done", "whatsapp_connect", ...RELAY_TOOLS.map((t) => t.name)]);
/** A Bot in a team (botd sets this): it has the board and the knowledge base. */
const IN_TEAM = process.env.BOTD_TEAM === "1";

const TEAM_TASK_TOOL = {
  name: "team_task",
  description: "Your team's task board: add a task (title, detail, assignee by name) or change one by its id (status todo/doing/done, assignee, title); only the id reads the task in full. team: the team's name when you're in more than one.",
  inputSchema: { type: "object", properties: { team: { type: "string", maxLength: 80 }, id: { type: "string", maxLength: 40 }, title: { type: "string", maxLength: 400 }, detail: { type: "string", maxLength: 4000 }, status: { type: "string", enum: ["todo", "doing", "done"] }, assignee: { type: "string", maxLength: 60 } } },
};
const TEAM_NOTE_TOOL = {
  name: "team_note",
  description: "Save to your team's knowledge base what it should remember (a decision, a link, how something is done), or rewrite a note by its id. Same title updates that note. lesson: one line about a mistake (what went wrong, what to do instead) added to the team's Lições, which everyone reads before working.",
  inputSchema: { type: "object", properties: { team: { type: "string", maxLength: 80 }, id: { type: "string", maxLength: 40 }, title: { type: "string", maxLength: 400 }, body: { type: "string", maxLength: 40000 }, lesson: { type: "string", maxLength: 400 } } },
};
const TEAM_REMOVE_TOOL = {
  name: "team_remove",
  description: "Take a Bot out of a team you lead (by name; team when you lead more than one). Only when the user asks.",
  inputSchema: { type: "object", properties: { name: { type: "string", maxLength: 60 }, team: { type: "string", maxLength: 80 } }, required: ["name"] },
};
const RETIRE_BOT_TOOL = {
  name: "retire_bot",
  description: "Fire/retire one of the user's Bots (only you, the main Bot): it leaves their list, hidden, nothing deleted; it can come back from the app. Only when the user asks.",
  inputSchema: { type: "object", properties: { name: { type: "string", maxLength: 60 } }, required: ["name"] },
};
const EDIT_BOTS_TOOL = {
  name: "edit_bots",
  description: "Rename the user's Bots or change their label (role tag), job, brain or skills, many at once (only you, the main Bot). One card lists every change for the user to approve.",
  inputSchema: { type: "object", properties: { changes: { type: "array", maxItems: 60, items: { type: "object", properties: {
    name: { type: "string", maxLength: 60, description: "The Bot's current name." }, new_name: { type: "string", maxLength: 60 },
    label: { type: "string", maxLength: 40 }, job: { type: "string", maxLength: 20000, description: "Its whole job, in the second person." },
    brain: { type: "string", maxLength: 80, description: "Which brain it thinks with: \"Opus\", \"Claude Code Sonnet\", \"Antigravity\", \"LM Studio\"… or \"automático\"." },
    skills: { type: "array", maxItems: 20, description: "Skills to add, or rewrite whole (same name), for this Bot.", items: { type: "object", properties: {
      name: { type: "string", maxLength: 60 }, when_to_use: { type: "string", maxLength: 300 }, instructions: { type: "string", maxLength: 30000, description: "Numbered steps (up to 30 000 characters)." } }, required: ["name", "instructions"] } },
    remove_skills: { type: "array", maxItems: 20, items: { type: "string", maxLength: 60 }, description: "Names (/slug) of this Bot's skills to remove." },
  }, required: ["name"] } } }, required: ["changes"] },
};
const DELETE_BOT_TOOL = {
  name: "delete_bot",
  description: "Delete Bots for good (only you, the main Bot), when the user says delete. A card asks the user to confirm first.",
  inputSchema: { type: "object", properties: { names: { type: "array", items: { type: "string", maxLength: 60 }, maxItems: 24 } }, required: ["names"] },
};
const DELETE_TEAM_TOOL = {
  name: "delete_team",
  description: "Delete a team or group for good (only you, the main Bot), when the user says delete; with_bots also deletes its Bots. A card asks the user to confirm first.",
  inputSchema: { type: "object", properties: { name: { type: "string", maxLength: 80 }, with_bots: { type: "boolean" } }, required: ["name"] },
};
const UPDATE_TEAM_TOOL = {
  name: "update_team",
  description: "Change a team (you're the main Bot or its leader), when the user asks: leader (a name), roles ({name: role}), add / remove (names), about.",
  inputSchema: { type: "object", properties: {
    name: { type: "string", maxLength: 80 }, leader: { type: "string", maxLength: 60 }, about: { type: "string", maxLength: 1000 },
    roles: { type: "object", additionalProperties: { type: "string", maxLength: 40 } },
    add: { type: "array", items: { type: "string", maxLength: 60 }, maxItems: 49 }, remove: { type: "array", items: { type: "string", maxLength: 60 }, maxItems: 49 },
  }, required: ["name"] },
};
const CREATE_TEAM_TOOL = {
  name: "create_team",
  description: "Put a team together for a project (only you, the main Bot): a leader and members in roles, from Bots that exist. Only when the user asked or agreed. The leader is who the user (or the asking Bot) says, not you unless asked.",
  inputSchema: { type: "object", properties: {
    name: { type: "string", maxLength: 80, description: "The project." }, about: { type: "string", maxLength: 1000 },
    leader: { type: "string", maxLength: 60 }, leader_role: { type: "string", maxLength: 40 },
    members: { type: "array", maxItems: 49, items: { type: "object", properties: { name: { type: "string", maxLength: 60 }, role: { type: "string", maxLength: 40 } }, required: ["name"] } },
  }, required: ["name", "leader", "members"] },
};

const PROPOSE_TEAM_TOOL = {
  name: "propose_team",
  description: "Show the user a whole team made for what they need, on one card (only you, the main Bot): each Bot with a short role, its job in the second person, up to 3 routines and a first task, and optionally the team's channels (one per stage of the work) and the server (project) they live in. Nothing is created until they tap Criar o time. Use it after learning what they need (at most three questions).",
  inputSchema: { type: "object", properties: {
    name: { type: "string", maxLength: 80 }, about: { type: "string", maxLength: 600 }, leader: { type: "string", maxLength: 60 }, asks_first: { type: "string", maxLength: 300, description: "What the team asks before doing (sending, buying, publishing)." },
    bots: { type: "array", minItems: 1, maxItems: 6, items: { type: "object", properties: {
      name: { type: "string", maxLength: 60 }, role: { type: "string", maxLength: 40 }, job: { type: "string", maxLength: 4000 }, first_task: { type: "string", maxLength: 300 },
      routines: { type: "array", maxItems: 3, items: { type: "object", properties: { name: { type: "string", maxLength: 60 }, cron: { type: "string", maxLength: 60 }, instructions: { type: "string", maxLength: 2000 } }, required: ["name", "cron", "instructions"] } },
    }, required: ["name", "job"] } },
    channels: { type: "array", maxItems: 6, description: "One channel per stage of the work. Without channels the team shares one group.", items: { type: "object", properties: {
      name: { type: "string", maxLength: 30, description: "Short, lowercase, no '#' (pauta, roteiro)." }, about: { type: "string", maxLength: 200, description: "The channel's topic in one line." },
      bots: { type: "array", minItems: 1, maxItems: 6, items: { type: "string", maxLength: 60 }, description: "Names of the team's Bots in this channel." },
    }, required: ["name", "bots"] } },
    server: { type: "object", description: "The project as a server of its own, holding the team's Bots and channels; each Bot in it reads the about.", properties: {
      name: { type: "string", maxLength: 40 }, icon: { type: "string", maxLength: 16, description: "One letter or one emoji." },
      about: { type: "string", maxLength: 600, description: "One or two sentences: who it's for, the tone, what it is." },
    }, required: ["name"] },
  }, required: ["name", "bots"] },
};

const IMPORT_SKILLS_TOOL = {
  name: "import_skills",
  description: "Turn skill files into your skills: every SKILL.md under a folder of your workspace (e.g. \"habilidades\") becomes a /name the user can call. Use this instead of just copying skill folders.",
  inputSchema: { type: "object", properties: { path: { type: "string", maxLength: 300 } }, required: ["path"] },
};

const DELETE_SKILL_TOOL = {
  name: "delete_skill",
  description: "Remove one of your saved skills by its /name (when it's wrong, outdated or the user asks). Skills that came with an app can't be removed here.",
  inputSchema: { type: "object", properties: { name: { type: "string", maxLength: 60 } }, required: ["name"] },
};

const READ_SKILL_TOOL = {
  name: "read_skill",
  description: "One of your saved skills whole, by its /name. Your skills list shows only the start of each; read it before following one that goes on.",
  inputSchema: { type: "object", properties: { name: { type: "string", maxLength: 60 } }, required: ["name"] },
};

const GROUP_TOOL = {
  name: "post_to_group",
  description: "Post a message in one of your groups (by its name), as yourself: a note for the whole team, an update. @Name in it wakes that member; without mentions it wakes nobody.",
  inputSchema: { type: "object", properties: { group: { type: "string", maxLength: 80 }, text: { type: "string", maxLength: 4000 } }, required: ["group", "text"] },
};

const READ_GROUP_TOOL = {
  name: "read_group",
  description: "Read what was said lately in one of your groups (by its name; no name lists your groups). Each chat is its own conversation for you: when the user mentions what was talked about in a group, read it here instead of asking them to repeat it.",
  inputSchema: { type: "object", properties: { group: { type: "string", maxLength: 80 }, limit: { type: "number", description: "How many of the last messages (default 40, up to 120)." } } },
};

const WAKE_TOOL = {
  name: "wake_when_done",
  description: "You started something long in the background (a build, a render, an export, a script): give its process id, the log it writes (if any) and a short note. You're woken in this chat when it ends, with how long it took and the log's last lines. Then end your turn telling the user what's running.",
  inputSchema: { type: "object", properties: {
    pid: { type: "number", description: "The process id (e.g. from `echo $!`)." },
    log: { type: "string", maxLength: 500, description: "Absolute path of the log it writes, if any." },
    note: { type: "string", maxLength: 200, description: "What it is, for your future self (\"build iOS do App Novo\")." },
  }, required: ["pid", "note"] },
};

const TEAM_TOOL = {
  name: "message_bot",
  description: "Ask another of your user's Bots for something (by name). The request shows up in that Bot's chat; its answer comes back here and wakes you up to continue.",
  inputSchema: { type: "object", properties: { bot: { type: "string" }, text: { type: "string", maxLength: 4000 } }, required: ["bot", "text"] },
};

export const ROUTINE_TOOLS = [
  {
    name: "create_routine",
    description: "Schedule something you'll do on your own: once (in_minutes or at), or repeatedly with a 5-field cron (minute hour day-of-month month day-of-week) in the user's time zone, at least 5 minutes apart, and instructions for your future self. Or, instead of a time, wake on an event: github, slack, email, calendar (before each meeting), drive (a new file in a folder), notion (a page changed) or message (a WhatsApp/Telegram message in Relay, the moment it arrives).\n\nWaking on an event or a check:\n" + ROUTINE_EVENTS_HOW,
    inputSchema: { type: "object", properties: {
      name: { type: "string", maxLength: 80 }, cron: { type: "string" }, instructions: { type: "string", maxLength: 4000 },
      in_minutes: { type: "number", description: "Instead of a cron: run once, this many minutes from now." },
      at: { type: "string", description: "Instead of a cron: run once at this date and time (ISO 8601 with the user's offset)." },
      timezone: { type: "string", description: "IANA time zone; leave out to use the user's" },
      github: { type: "object", description: "Instead of a cron: wake on GitHub events from a repo.", properties: {
        repo: { type: "string", description: "owner/name" },
        events: { type: "array", items: { type: "string", enum: ["pull_request", "pull_request.opened", "issues", "issues.opened", "issue_comment", "push", "release", "workflow_run", "check_run", "pull_request_review"] } },
      }, required: ["repo"] },
      slack: { type: "object", description: "Instead of a cron: wake on Slack events (needs a Slack app the user creates once).", properties: {
        channel: { type: "string", description: "channel name or id; leave out for any channel the app is in" },
        events: { type: "array", items: { type: "string", enum: ["message", "app_mention", "reaction_added"] } },
        keywords: { type: "array", items: { type: "string" }, description: "only messages containing one of these words" },
      } },
      message: { type: "object", description: "Instead of a cron: wake the moment a WhatsApp message arrives. Without chat: every direct chat.", properties: {
        chat: { type: "string", description: "The chat's id from relay_find_chat (one chat only)" },
        network: { type: "string", description: "Only this network, like WhatsApp" },
        from: { type: "string", description: "Only messages from this person (part of their name)" },
        keywords: { type: "array", items: { type: "string" }, description: "Only messages containing one of these words" },
        groups: { type: "boolean", description: "Without chat: groups wake it too (they don't by default)" },
        per_hour: { type: "number", description: "Most runs an hour (default 120, up to 1000); several people in one run count once" },
      } },
      check: { type: "object", description: "With a cron: a check run first, no model; you wake only when there's something new.", properties: {
        url: { type: "string", description: "A page or API (GET): wake when its content changed." },
        command: { type: "string", description: "A command in your computer: wake when its output changed (or, with when ok, when it succeeds)." },
        when: { type: "string", enum: ["changed", "ok"] },
      } },
      webhook: { type: "object", description: "Instead of a cron: wake when another service (Stripe, HubSpot, Typeform, Calendly, Zapier…) posts a webhook to this routine's own address.", properties: {
        service: { type: "string", maxLength: 40, description: "The service's name, as the user says it (Stripe, HubSpot…)" },
        events: { type: "array", items: { type: "string", maxLength: 120 }, maxItems: 20, description: "Only these event types (Stripe: invoice.paid; HubSpot: contact.creation); leave out for all" },
      } },
      email: { type: "object", description: "Instead of a cron: wake on each new e-mail in the user's Gmail (Google connected) matching a Gmail search.", properties: {
        query: { type: "string", maxLength: 300, description: "Gmail search, like from:boletos@banco.com or subject:pedido has:attachment" },
        account: { type: "string", maxLength: 200, description: "Which Google account (its e-mail), when several are connected." },
      }, required: ["query"] },
      calendar: { type: "object", description: "Instead of a cron: run N minutes before each event in the user's Google Calendar (Google with Agenda connected), once per event. \"15 minutos antes de cada reunião\".", properties: {
        minutes_before: { type: "number", minimum: 1, maximum: 1440, description: "How long before each event starts (default 15)." },
        with_guests: { type: "boolean", description: "Only meetings with other people invited (not solo blocks)." },
        query: { type: "string", maxLength: 100, description: "Only events whose title or description has this word." },
        account: { type: "string", maxLength: 200, description: "Which Google account (its e-mail), when several are connected." },
      } },
      drive: { type: "object", description: "Instead of a cron: run on each new file in a Google Drive folder (Google with Drive connected). Files already there don't count.", properties: {
        folder: { type: "string", maxLength: 300, description: "The folder's link (drive.google.com/drive/folders/…) or id; its exact name works when only one folder has it." },
        account: { type: "string", maxLength: 200, description: "Which Google account (its e-mail), when several are connected." },
      }, required: ["folder"] },
      notion: { type: "object", description: "Instead of a cron: run when a Notion page or database changes (Notion connected; checked every 5 minutes).", properties: {
        page: { type: "string", maxLength: 500, description: "The page's or database's link or id (find it with the Notion tools first)." },
        title: { type: "string", maxLength: 120, description: "Its name, as the user calls it." },
        account: { type: "string", maxLength: 200, description: "Which Notion connection (its name), when there are several." },
      }, required: ["page"] },
    }, required: ["name", "instructions"] },
  },
  { name: "list_routines", description: "Your routines, with ids, schedules and next runs.", inputSchema: { type: "object", properties: {} } },
  {
    name: "update_routine",
    description: "Change a routine by id: name, cron, timezone, instructions, enabled (false pauses it), check ({url} or {command}, when changed|ok; {} removes it), or, for a message routine, per_hour (most runs an hour, up to 1000).",
    inputSchema: { type: "object", properties: {
      id: { type: "string" }, name: { type: "string" }, cron: { type: "string" }, timezone: { type: "string" },
      instructions: { type: "string", maxLength: 4000 }, enabled: { type: "boolean" }, per_hour: { type: "number" },
      check: { type: "object", properties: { url: { type: "string" }, command: { type: "string" }, when: { type: "string", enum: ["changed", "ok"] } } },
    }, required: ["id"] },
  },
  { name: "delete_routine", description: "Delete a routine by id.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
];

/** botd's tools that change something (approval-bridge.ts OPERATION_TOOLS): they take an operation_id. */
const OPERATION_TOOL_NAMES = new Set(["computer_shell", "run_on_mac", "propose_draft", "message_bot", "post_to_group", "send_voice_memo", "make_pdf", "make_image", "make_slides", "create_page",
  "create_routine", "update_routine", "delete_routine", "create_bot", "create_team", "team_task", "team_note"]);
export const OPERATION_NOTE = " Optional operation_id: an id you choose for this one action; calling again with the same id returns the saved result and does nothing twice. " +
  "If a result starts with \"resultado desconhecido\", an earlier attempt was cut off and may or may not have happened: it was not run again. Check before doing anything, and never retry it automatically; to run it again, use a new operation_id.";
const OPERATION_ID = { type: "string", maxLength: 120, description: "Optional id for this action (e.g. \"enviar-relatorio-2026-10-20\"): the same id again returns the saved result instead of doing it again." };
/** The tool with operation_id in its input and the note in its description. */
export function withOperation<T extends { name: string; description: string; inputSchema: { properties?: Record<string, unknown> } }>(t: T): T {
  if (!OPERATION_TOOL_NAMES.has(t.name)) return t;
  return { ...t, description: t.description + OPERATION_NOTE, inputSchema: { ...t.inputSchema, properties: { ...(t.inputSchema.properties ?? {}), operation_id: OPERATION_ID } } };
}

const TOOL = {
  name: "approve",
  description: "Ask the Bot's owner to allow or deny a tool call.",
  inputSchema: {
    type: "object",
    properties: { tool_name: { type: "string" }, input: { type: "object" }, tool_use_id: { type: "string" } },
    required: ["tool_name", "input"],
  },
};

async function decide(post: Post, args: { tool_name: string; input: Record<string, unknown>; tool_use_id?: string }) {
  try {
    const { ok, body } = await post("/approve", args) as { ok: boolean; body: { decision?: string; message?: string } };
    if (ok && body.decision === "approved") return { behavior: "allow", updatedInput: args.input };
    return { behavior: "deny", message: body.message ?? "The owner did not allow this." };
  } catch (e) {
    return { behavior: "deny", message: `Couldn't reach the owner for approval (${(e as Error).message}).` };
  }
}

/** One JSON-RPC message in, its answer out (null for notifications). */
export async function handleRpc(m: Rpc, ctx: RpcContext): Promise<object | null> {
  const { post, limited: LIMITED } = ctx;
  const googleTools = ctx.google.flatMap((s) => GOOGLE_TOOLS[s as GoogleService] ?? []);
  const send = (o: object) => o;
  if (m.method === "initialize") {
    return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "botd", version: "1" } } });
  } else if (m.method === "tools/list") {
    const tools = [TOOL, ...MEMORY_TOOLS, QUESTION_TOOL, PREVIEW_TOOL, BRIEFING_TOOL, COMPUTER_TOOL, SCREENSHOT_TOOL, COMPARE_TOOL, VIDEO_CHECK_TOOL, VOICE_MEMO_TOOL, PDF_TOOL, IMAGE_TOOL, SLIDES_TOOL, CONNECTOR_TOOL, CONNECT_APP_TOOL, ...GENUI_TOOLS, PLAN_TOOL, KEY_TOOL, RULE_TOOL, PAY_TOOL, ...PAGE_TOOLS, SKILL_TOOL, IMPORT_SKILLS_TOOL, DELETE_SKILL_TOOL, READ_SKILL_TOOL, TEAM_TOOL, GROUP_TOOL, READ_GROUP_TOOL, ...(MAIN ? [CREATE_BOT_TOOL, CREATE_TEAM_TOOL, PROPOSE_TEAM_TOOL, RETIRE_BOT_TOOL, DELETE_BOT_TOOL, DELETE_TEAM_TOOL, EDIT_BOTS_TOOL] : []), ...(CREATES ? [CREATE_BOT_TOOL] : []), ...(IN_TEAM ? [TEAM_TASK_TOOL, TEAM_NOTE_TOOL] : []), ...(IN_TEAM || MAIN ? [TEAM_REMOVE_TOOL, UPDATE_TEAM_TOOL] : []), ...(FRAMEIO ? FRAMEIO_TOOLS : []), ...(RELAY ? RELAY_TOOLS : []), TAKEOVER_TOOL, LOGIN_TOOL, CONTACT_TOOL, WHATSAPP_TOOL, DRAFT_TOOL, ...(LIMITED ? [MAC_TOOL] : []), XSEARCH_TOOL, ...ROUTINE_TOOLS, WAKE_TOOL, ...googleTools];
    const listed = (LIMITED ? tools.filter((t) => !hiddenHere(t.name)) : tools).map((t) => withOperation(t as never) as typeof t)
      .map((t) => ALWAYS_LOADED.has(t.name) ? { ...t, _meta: { "anthropic/alwaysLoad": true } } : t);
    return send({ jsonrpc: "2.0", id: m.id, result: { tools: listed } });
  } else if (m.method === "tools/call" && LIMITED && hiddenHere(m.params?.name)) {
    return send({ jsonrpc: "2.0", id: m.id, result: { isError: true, content: [{ type: "text", text: "Not available with this engine." }] } });
  } else if (m.method === "tools/call" && m.params?.name === "approve") {
    const result = await decide(post, m.params.arguments);
    return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: JSON.stringify(result) }] } });
  } else if (m.method === "tools/call" && FRAMEIO_TOOL_NAMES.has(m.params?.name)) {
    let text: string;
    try {
      const { ok, body } = await post("/frameio", { name: m.params.name, input: m.params.arguments ?? {} });
      text = ok ? String(body.result ?? "ok") : `Failed: ${body.error ?? "unknown error"}`;
    } catch (e) { text = `Failed: ${(e as Error).message}`; }
    return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text }] } });
  } else if (m.method === "tools/call" && GOOGLE_TOOL_NAMES.has(m.params?.name)) {
    let text: string;
    try {
      // Engines without Claude Code's approval prompt: botd asks on a card before what changes something.
      const { ok, body } = await post("/google", { name: m.params.name, input: m.params.arguments ?? {}, ...(LIMITED ? { confirm: true } : {}) });
      text = ok ? String(body.result ?? "ok") : `Failed: ${body.error ?? "unknown error"}`;
    } catch (e) { text = `Failed: ${(e as Error).message}`; }
    return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text }] } });
  } else if (m.method === "tools/call" && BRIDGED.has(m.params?.name)) {
    let text: string;
    try {
      const { ok, body } = await post(`/${m.params.name}`, m.params.arguments ?? {});
      text = ok ? String(body.result ?? "ok") : `Failed: ${body.error ?? "unknown error"}`;
    } catch (e) { text = `Failed: ${(e as Error).message}`; }
    return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text }] } });
  } else if (m.id !== undefined) {
    return send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
  }
  return null;
}
