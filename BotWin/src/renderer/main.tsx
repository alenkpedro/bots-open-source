// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { createRoot } from "react-dom/client";
import "./ui/base.css";
import { App } from "./App.tsx";
import * as store from "./lib/store.ts";
import { pref } from "./lib/prefs.ts";
import { activeLanguage, englishCatalog, keepNames, useCatalog } from "./lib/i18n.ts";
import { startScreenTranslation } from "./lib/screenTranslation.ts";

// The app in English (Ajustes › Aparência › Idioma, or Automático on an English Windows): the catalog, the Bots'
// names kept as they are, and the screen translated as it's drawn. In Portuguese none of it starts.
if (activeLanguage(pref("language"), navigator.language) === "en") {
  useCatalog(englishCatalog);
  document.documentElement.lang = "en";
  const names = (s: ReturnType<typeof store.useApp.getState>) => Object.values(s.bots).map((b) => b.name);
  keepNames(names(store.useApp.getState()));
  store.useApp.subscribe((s, before) => { if (s.bots !== before.bots) keepNames(names(s)); });
  startScreenTranslation();
}

createRoot(document.getElementById("root")!).render(<App />);
// For diagnosing from DevTools (Ver → Ferramentas de desenvolvedor).
(window as unknown as { __bots: typeof store }).__bots = store;
void store.boot();
