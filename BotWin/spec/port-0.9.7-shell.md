# Port of the Mac 0.9.7 shell (since 717b81b)

The app shell: sign-in, onboarding, notifications, tray, calls, updater, icon and the agent.

## Ported

| Feature (Mac commit) | Where |
|---|---|
| Entrar redesign (148e062, 08d2d24, 2a94a77): title, the blue Bot peeking over a card and looking at the field, eyes up and away on the password (back on an error), two friends on the code. Everything sits in the card: 44 px pills, real Google/GitHub logos, the e-mail chip with "Trocar e‑mail", 8 code boxes in two groups (the digit hops in, a wave while checking, a shake when wrong), Colar, "Reenviar em 0:42". The Bots follow the pointer and blink, then look back 1.2 s after it leaves. Same strings as SignInScreen.swift ("neste PC" for "neste Mac"). | `screens/onboarding/Gates.tsx`, `gates.css` |
| Crie seu perfil redesign: five Bots looking at your photo, graphite disc with initials and a camera badge, "Como os Bots vão te chamar?", the password switch between hairlines, "Salvar perfil" and "Agora não". `ProfileFields` keeps its props, so Ajustes › Editar perfil gets the new look too. | same |
| Onboarding tour reduced to the Mac's two steps (7b3939d): the cast arriving one by one, then two notifications; "Começar", "Ativar avisos" / "Agora não". | `OnboardingTour.tsx`, `onboarding.css` |
| What's new: all the 0.6.1–0.9.7 lines that apply to Windows (⌘ → Ctrl+, Mac → PC, Finder → Explorer); the new view (the five-Bot cast, "Novidades" at 30, the items in one card with tiles in the cast's colours, "Entendi" as a large button). | `WhatsNew.tsx` |
| Stacked in-app notices (2a94a77): up to 4, one per chat, newest on top with "+n", pointing at the pile spreads it, click opens, drag up dismisses, it leaves after 4 s (6 s for a pile) unless pointed at. A store `inApp` set by anyone joins the pile. | `Services.tsx` (`showBanner`), `ui/base.css` |
| Notifier: approvals only while they wait on you (`derive.notifiable`, f8da862); Bot↔Bot replies silent unless `botTalkAlerts`, then "Kirk → Montador" without sound or chime (d5420db). | `Services.tsx` |
| Tray (48c213c, MenuBarPanel.swift): the icon's tooltip and a red badge with the waiting count (`waitingForYou`); the taskbar overlay badge with `waitingChats` (`setOverlayIcon`). Clicking the icon opens a small window next to it: Esperando você (Não permitir / Permitir uma vez with the command, question options or "Responder…", "Abrir a conversa"), and Últimas respostas (the newest Bot reply of up to 4 chats in the last day, each with "Responder…"). It hides on blur or Esc. The window is a child of the main page (`window.open("about:blank", "bots-tray")`, placed by main) rendered with a portal, so it shares the store and connection. | `screens/onboarding/TrayPanel.tsx`, `main/index.ts` (`shell:*` handlers) |
| Shared components (Interactions.swift, Buttons.swift, Overlay.swift): the liquid switch (green when on, the knob stretches on the way; `Toggle size="sm"|"md"`), `Button size="lg"`, `CardButton` + `.card-buttons`, `ChoiceLabel`, `FloatingField` (rising label, "8/24" counter), `AnimatedCheck`, `Strike`, `GeneratingImage`. | `ui/kit.tsx`, `ui/kit.css` |
| Updater checks every hour (f2667a8). | `main/features/updater.ts` |
| Voice call (876476a): the microphone keeps the last second before you speak (no cut first syllables), a reset drops late transcriptions (no repeated message), the turn ends by quiet in the voice AND in the words (never more than 3 s past the last words), the new turn-detector pauses (0.5 s floor for a finished sentence, up to 3 s when trailing off), "uhum"/"tá" don't barge in. | `screens/call/session.ts`, `lib/stt.ts` (small edit: the pre-roll) |
| Window widths (34e93b9): list 320 by default (double-click resets to 320), panel 500 (min 300, double-click 500; the `panelWidthV2` pref was already there), window minimum 820. Rows 56 and avatars 36 are Sidebar.tsx's. | `prefs.ts`, `App.tsx`, `ui/tokens.css`, `main/index.ts` |
| New icon "Espiando" (720a14e), from BotMac's 1024 px AppIcon: cropped to the squircle, 4% margin, `build/icon.ico` (16–256), `build/resources/icon.png` (512, window and About), `build/resources/tray.png` + `tray@2x.png`. | `build/` |
| Agent self-heal (29abfd7, 568d092): `botd:hasSession` counts a session file of 20 bytes or less as none; "Ligar o agente" (`store.turnOnAgent`) always signs the agent in again (`signInAgent(force)`); every 30 s, if the agent is offline and the end of its log says it isn't signed in, the app signs it in again. botd already prefers the app's hand-off. The supervisor in main restarts a botd that exits (launchd's job), with the policy in `main/agentPolicy.ts` (below). | `main/botd.ts` (`needsSignIn`), `screens/onboarding/agent.ts`, `lib/store.ts` (2 lines) |
| Menu: "Novo Bot…". | `main/index.ts` |

## Restarting botd (launchd's KeepAlive and `ensureAgentLoaded`)

The rules live in `main/agentPolicy.ts` (tested in `test/agentPolicy.test.ts`); `main/botd.ts` applies them.

- **It exits** (botd quits on purpose when Realtime can't recover): a run that lasted a minute or more is
  started again at once; a shorter one 10 s later, launchd's `ThrottleInterval`. After 5 short runs in a
  row the wait doubles (20 s, 40 s… up to 5 min), so a broken install doesn't spin all day; one long run
  resets it. The log gets an "[app …]" line when the wait grows.
- **It is up but the server doesn't see it** (the 30 s tick in `screens/onboarding/agent.ts`, connected,
  health "offline", the log not asking for a sign-in): `botd:heal(offlineMs)` restarts it once it has
  been offline for a minute here (3 min since its last heartbeat), at most once every 10 minutes.
- **The pid on file is another program's** (Windows reuses pids; checked with `tasklist` at launch and on
  the tick): the pid file goes and botd starts fresh.
- **Not signed in**: unchanged, the tick signs it in again (30 s, 1 min, 2 min… 6 tries).
- Like the Mac, nothing restarts botd while the app is closed; the app opens at login and starts it.
- The app's notes in `botd.log` start with "[app " and are skipped when reading what botd said last.

## Skipped

- **Demo mode, debug preview flags**: not needed.
- **AppIconMark on sign-in**: 148e062 put it there, but 08d2d24 replaced it with the peeking Bot. The Mac no longer uses it.
- **iPhone-only behaviour**: the keyboard-compact card, haptics, swipe up on the phone.
- **"Ligando o agente…" banner and the one-minute wait (9fecfae)**: the conversation area already built this in `screens/conversation/agent.ts`. It now gets the forced sign-in through `store.turnOnAgent`.

## For other areas to wire up

- **Settings (Ajustes › Avisos)**: add the tray row next to "Conversa entre os Bots": title "Na área de notificação", detail "Um ícone perto do relógio para permitir, responder às perguntas e às últimas respostas sem abrir o Bots.", `<Toggle checked={pref("trayPanel")} onChange={setTrayPanel} />`, with `setTrayPanel` from `screens/onboarding/Services.tsx`. Off, clicking the tray icon opens the app. The tray icon itself stays either way, because closing the window keeps Bots in the tray.
- **Release**: `package.json` is still at 0.5.7. What's new only shows releases up to the app's version, so bump it, for example to 0.9.7, when this ships.
- **Others**: `showBanner(note)` from Services.tsx shows an in-app notice. The kit components above are ready for Criar novo Bot (`FloatingField`), the team board (`AnimatedCheck`, `Strike`), pictures being made (`GeneratingImage`) and the cards (`CardButton`).
