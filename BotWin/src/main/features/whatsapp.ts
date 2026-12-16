// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// WhatsApp, linked straight to this PC by botd (botd/src/whatsapp.ts): the Mensagens row in Conectar
// apps (MessagingSettings on the Mac) only needs to know whether it's linked: botd writes whatsapp/linked
// when the link is open and removes it with the session (the session itself holds keys and isn't touched).

import { existsSync } from "node:fs";
import { dataPath } from "../paths.ts";
import { handle } from "../ipc.ts";

handle("whatsapp", {
  linked: () => existsSync(dataPath("whatsapp", "linked")),
});
