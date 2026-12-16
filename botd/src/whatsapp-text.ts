// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the Bots read about whatsapp_connect: apart from whatsapp.ts, so the tools' list (mcp-protocol.ts) doesn't load WhatsApp itself.

export const WHATSAPP_CONNECT_DESCRIPTION =
  "Connect the user's WhatsApp straight to the Bots on this Mac (\"conecta meu WhatsApp\"): a card shows a QR to scan on the phone (Aparelhos conectados), or a code to type there. " +
  "Once linked, their chats work with relay_find_chat, relay_read, relay_download and propose_draft (relay_chat), and message routines wake the moment a message arrives. " +
  "Tell them once, in one line, that it isn't an official WhatsApp API: the Bots never send by themselves, but WhatsApp can disconnect a number that acts like a robot.";
