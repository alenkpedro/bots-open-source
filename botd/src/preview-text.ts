// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the preview card tool says to the model (tools.ts and the CLIs' MCP server, which stays light).

export const PREVIEW_DESCRIPTION = "Before publishing, posting or sending something made of pictures or videos (a carousel, slides, ad creatives, thumbnails), " +
  "show it to the user as one preview card: the pieces in order, numbered, with the caption or post text, and buttons to approve or ask for changes. " +
  "files: paths in your workspace, in order (2 to 20; one is fine too). caption: the text that goes with it (the post's legenda). " +
  "Default buttons are \"Pode publicar\" and \"Quero ajustar\"; give options for others. After calling this, end your turn: the answer arrives as the user's next message.";
