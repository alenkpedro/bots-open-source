# Port of the Mac 0.9.7 "settings" area (Ajustes, Apps, the Bots' computer)

Area = Ajustes, apps/connectors, browser logins, the Bots' computer. What was ported, feature → file,
what was skipped and why, and what other areas must wire up.

## The big redesign: Ajustes as a paged hub (`screens/settings/SettingsView.tsx`)

Full rewrite of SettingsView (commit 7b3939d), matching `BotMac/Sources/SettingsView.swift`.

- A column of pages on the left, grouped like the iPhone: `[Conta] · [O que sabem de você, Habilidades,
  Apps conectados] · [Comandos no PC, Computador dos Bots, Uso] · [Aparência, Avisos, Privacidade, Sistema]`.
  Neutral SF-Symbol icons (`brain.head.profile`, `apple.terminal`, `display` added to `ui/Icon.tsx`).
  Each page has a big title and a one-line intro, same strings as the Mac (Mac→PC via `HOST`).
- A warning badge on **Conta** with the pending-access count (admins).
- Page linking (`pageFromLink`): `"Geral"→aparencia`, `"Computador"→computador`, anything starting with
  `"Comandos"→comandos` (the approval card's "Editar regra" sets `settingsPage = "Comandos no PC"`),
  else by key or label.
- **Conta**: `StatusCard` (laptop icon with a state dot, "Bots trabalhando/prontos/pausados/Agente
  desligado", N tarefas · N rotinas hoje, and **Pausar todos** as the liquid toggle tinted warning) on
  top of `AccountSettings` (unchanged behaviour).
- **O que sabem de você** and **Habilidades**: mount `WhatBotsKnow` / `SkillLibrary` **imported from
  `screens/panel/Knowledge.tsx`** (the panel area built them; per the lead's note, only one copy exists —
  I deleted my own duplicates).
- **Apps conectados** (`AppsSettings`): the connector list with on/off + approval-short detail, a
  "Conectar um app…" button, and the **Relay** settings (see below).
- **Comandos no PC** (`CommandsSettings`): the 4 modes (`always_ask/auto_review/allow_all/off`) as radio
  **options** with the mode detail; **Pastas liberadas** (add via folder picker, remove; writes
  `reviewRules.folders`); **Suas regras para o "Decidir por mim"** with the policy textarea, the two rule
  lists, and the **"Sempre permitido para <Bot>"** per-bot lists (`alwaysLabel`: `tool:`/`exact:`/prefix),
  each entry undoable (writes `reviewRules.per_bot`).
- **Computador dos Bots** (`ComputerSettings`): Estado (Ligar/Pôr para dormir), **Logins do seu navegador**
  (opens `BrowserLoginsSheet`), Ponto de restauração (Salvar/Restaurar with confirms), and **Telas do
  computador** (`ComputerScreens`, see below).
- **Uso** (`UsageSettings`): the 3 stat tiles, **Gasto por Bot** (`usageOf`/`usageByBot`, `usageLabel`,
  `USAGE_NOTE`, `loadUsage(true)`), **Tarefas por Bot, 30 dias**, Preparar este PC, **Motores disponíveis**
  (with the Antigravity "Liberar" button and Codex sign-in), and **Contas dos cérebros**
  (`EngineAccountsSettings`).
- **Aparência**: Tema, Destaque, and **Lista de conversas** (Ordem `LIST_ORDERS`, Logo da IA
  `showModelLogo`, **IA de vários Bots** → opens `showBrainForMany`).
- **Avisos** (`NoticeSettings`): Notificações, **Conversa entre os Bots** (`pref("botTalkAlerts")`), **Na
  área de notificação** (`setTrayPanel` from `onboarding/Services.tsx`, per the lead), and **Bark**
  (`BarkSettings`).
- **Privacidade**: `EncryptionSettings` (unchanged).
- **Sistema**: Versão (`UpdateRow`), Microfone, Abrir com o Windows, Conectar um iPhone, Apresentação.

CSS added to `settings.css`: `.status-card/.status-icon/.status-dot`, `.settings-side-badge`,
`.mode-option`, `.bl-sites/.bl-site`. The liquid toggle itself (`Toggle` in `ui/kit.tsx` + `kit.css`) was
already built by the kit/interactions area — reused via `tint`/`size`.

## Browser logins (`main/features/browserLogins.ts` + `screens/settings/BrowserLoginsSheet.tsx`)

Port of `BrowserLogins.swift` + `BrowserLoginsSheet.swift` (commits c906b20, 59b3890, 0e6cd0a, 7a50c24,
e39554e) for Windows — the item the data spec listed as "not built".

- **Chromium family** (Chrome, Edge, Brave, Opera/GX, Vivaldi, Comet, Yandex, Chromium, Thorium, Sidekick,
  Wavebox, Cốc Cốc, the Chrome/Brave/Edge Beta/Dev/Canary channels): read cookies with `node:sqlite`
  (present in Electron 44 / Node 24, verified), decrypt AES-256-GCM. The key is the DPAPI-protected
  `os_crypt.encrypted_key` from `Local State` — unprotected with a short **PowerShell**
  `ProtectedData.Unprotect(..,'CurrentUser')` call, then `crypto.createDecipheriv("aes-256-gcm")`.
  **App-bound encryption (v20)** is detected (key prefix ≠ "DPAPI", or cookie prefix "v20") and explained,
  steering the user to "À mão".
- **Firefox family** (Firefox, Zen, LibreWolf, Waterfox, Floorp, Mullvad): `cookies.sqlite`, plain.
- The carry into the Bots' computer uses the DevTools protocol (`Storage.setCookies`) over a global
  `WebSocket` to `127.0.0.1:47222`, opening screen-1's browser the way botd does (a transient systemd
  service inside WSL; the `[c]hromium` pgrep pattern avoids matching its own shell — mirrors e39554e).
- **À mão** path: `open` (open a site in the computer's browser to sign in yourself), `keep` (the login is
  already in the profile; closes the browser to flush), `token` (paste a session cookie). Same copy as the
  Mac; the sheet reuses `LiveScreen` + Assumir/Devolver.
- Windows-only; `list` returns `[]` elsewhere. No Safari (Mac-only). Multi-screen "share to all screens"
  is a no-op on Windows (single screen — see below), so `keep` just persists the one profile.

## The Bots' computer: screens, Antigravity, Relay, Bark, agent failure

- **Telas do computador** (`main/features/computer.ts` `multiScreen/slots/hasScreen/screenOf`; UI in
  `ComputerScreens`/`ScreenSheet`): ports `ComputerScreen.swift` slots (commits 4984472, bb59195, b63602a).
  botd hands out screens 2+ only when it finds Lima's SSH config, so on Windows (WSL2) every Bot shares
  screen 1 today and the list stays hidden, as on a Mac without Lima's SSH. WSL2 forwards the screens'
  ports to localhost by itself, so on Windows `multiScreen` is "screens.json has a screen 2+": the day
  botd hands them out there, the list and each Bot's own screen show up with no app change.
- **"Ver a tela" of a Bot** (`screens/setup/Computer.tsx` `ComputerPanel bot`, `useBotScreen`): that Bot's
  screen (`computer:screenOf`), never another Bot's: with screens per Bot and none of its own, "Kirk não
  está usando o computador agora / Quando começar, a tela de Kirk aparece aqui."; with one, "Tela N, de
  Kirk." over it. The viewer is on 47079+N (47080 for screen 1), Assumir controle writes `takeover-N`,
  Ligar starts that screen's units, and quitting the app clears every takeover mark
  (`releaseAllTakeovers`, ComputerModel.releaseAllControl).
- **"Liberar o Antigravity"** (`main/features/antigravity.ts`; UI `AntigravityToolsButton` in Uso ›
  Motores): ports `AntigravityTools.swift` (commit 22a73bf). Adds `mcp(bots/*)` + `mcp(bots_browser/*)` to
  `~/.gemini/antigravity-cli/settings.json` (same path on Windows), keeping a `.bak-bots` copy.
  The button lives in `screens/settings/Antigravity.tsx`. The Bot's screen window shows it too, under the
  Mac's note (`derive.computerNote`: a Bot on Antigravity, tools not allowed yet: "Kirk usa o Antigravity,
  que só usa o computador dos Bots depois que você libera…"), tested in `test/screen.test.ts`.
- **Relay** (`main/features/relay.ts`; UI `RelaySettings` in Apps): ports the Mac's RelaySettings (commit
  55b41ff). Reads `%APPDATA%\Relay\local\state.json`, logs in/out of Relay's local Matrix server
  (`127.0.0.1:29300`), stores the token in `connector-secrets.json` under "relay" (botd reads it). Done in
  main to avoid the renderer CORS wall. iMessage is Mac-only, so it isn't offered.
- **Bark** (`main/features/bark.ts`; UI `BarkSettings` in Avisos): ports `BarkSettings` (commit 8b6e7c5).
  Saves key/server/encrypt-key under "bark" and sends the test push from main (no CORS).
- **Agent failure** (`main/features/setup.ts` `agentFailure`; UI in `screens/setup/SetupView.tsx`): ports
  `MacSetup.agentFailure` (commit 9fecfae). "Ligar o agente" now shows "Ligando o agente…", waits up to a
  minute, and on no answer reads the end of `botd.log` to explain why (not signed in, bad CPU, port in use,
  the last error line, or where to look). The launchd self-heal is `main/agentPolicy.ts` (port-0.9.7-shell.md).
- **TeachStage "Terminei"** (`screens/setup/TeachStage.tsx`): ports the TaskRecorder change (commit
  4d0e990/0.9.7): the help-mode button is "Terminei" (with the "devolve o computador" hint) and the pill's
  secondary button only shows in teach mode.

## Contas dos cérebros (`EngineAccounts.swift`)

- `main/features/accounts.ts`: `engines` (the ones installed on this PC), `add(engine, label)` makes
  `accounts/<id>/account.json` (plus Codex's `config.toml`) and opens the sign-in in a console window
  (`setup.ts` `openConsole`, Terminal on the Mac) with the account's folder: Claude Code `auth login` with
  `CLAUDE_CONFIG_DIR`, Codex `login` with `CODEX_HOME`, OpenCode `auth login` with `XDG_DATA_HOME`. When it
  ends well the script leaves `signed-in`, which botd reads (`ready`). `signIn` reopens it; `remove` deletes
  the folder.
- UI (`SettingsView.tsx` `EngineAccountsSettings`, Uso): always shown, like the Mac. Each account with
  "Entrar" while it says "· falta entrar", and "Remover"; "Adicionar uma conta" opens a menu of the
  installed engines, then "Nome da conta" (Ex.: Claude do trabalho) and Entrar. Errors show under the group.
- **Antigravity and Grok aren't offered on Windows**: botd keeps their sign-ins apart by pointing `HOME`
  at the account's folder, and Windows programs read `USERPROFILE` (and linking the home needs symlinks).
  That would need a botd change.

## Connectors (`screens/connectors/*`)

- `catalog.ts`: **RevenueCat** switched from MCP login to an **API key** (`token: ["Chave secreta da API v2
  do RevenueCat (de preferência só leitura)", ...]`), since its login only accepts apps it already lists
  (commit, ConnectorCatalog.swift).
- `oauth.ts`: the MCP-OAuth **"not registered"** registration error now gets the friendly sentence ("Esse
  app só aceita o login de programas que ele já conhece… Conecte com uma chave de API", McpOAuth.swift).
- `ConnectorsSheet.tsx`: header subtitle ("Os apps que os Bots podem usar por você. O acesso fica só neste
  PC."), a **"Seus apps (N)"** section first on Todos, every catalog action labelled **"Conectar"**, and the
  updated footer ("Os tokens ficam num arquivo deste PC…"). The approval picker was already a `ChoiceMenu`.

## New prefs / cross-area

- `lib/prefs.ts`: added `botTalkAlerts` (Avisos). `trayPanel` was added by another area.
- **Other areas must note**: the **"Conversa entre os Bots"** notifier gate is consumed in
  `onboarding/Services.tsx` (`consider` already reads `pref("botTalkAlerts")`). The settings toggle only
  persists the pref. The **tray/area-de-notificação** panel (MenuBarPanel equivalent) itself is the
  onboarding/main area's work; here it's just the toggle via `setTrayPanel`.
- `ui/Icon.tsx`: added `brain.head.profile → Brain`, `apple.terminal → SquareTerminal`, `display → Monitor`
  (additive).

## Not ported, and why

- **Safari browser logins**, **iMessage via Relay** — macOS-only. The launchd self-heal has its Windows
  policy in `main/agentPolicy.ts` (see port-0.9.7-shell.md).
- **Multi-screen on Windows** — WSL2 has no Lima SSH tunnel, so there's one screen for all (matches botd).
- **App-bound (v20) Chromium cookies** — can't be read with a user-DPAPI key; detected and explained, with
  the "À mão" fallback kept.
