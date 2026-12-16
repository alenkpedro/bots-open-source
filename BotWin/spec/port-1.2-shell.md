# Port of the Mac 1.2 shell, sidebar and shared UI kit (since 0.9.7, b985673)

Builds on the data layer (`spec/port-1.2-data.md`). Pure logic of this area: `src/renderer/lib/shellExtra.ts`
(tested in `test/port-12-shell.test.ts`). Strings are the Mac's, in Portuguese, Ctrl for ⌘ and "PC" for "Mac".

## Shared kit (`src/renderer/ui/`): the API for the other screens

### `ui/Bulk.tsx` (BotKitUI BulkSelection.swift, on top of `lib/bulk.ts`)

```tsx
const bulk = useBulk<string>();          // one per list; Ctrl+A (while picking), Esc, Ctrl+Z (Desfazer); leaving the screen confirms the pending delete
useBulkState(bulk);                      // in a child component that reads the selection and isn't redrawn by the list's owner
<BulkList bulk={bulk} order={ids}>       // sets bulk.order; a drag from the left 34 px draws a rectangle and picks what it touches
  <BulkRow id={id} bulk={bulk} label="Título da linha" hoverCircle={true}>…your row…</BulkRow>
</BulkList>
<BulkHeader bulk={bulk} title="Memórias" count={n} destroy={{ title: "Apagar", run }} />   // "3 selecionadas" · Apagar · Esc, or title, count, Selecionar
<BulkActionBar bulk={bulk} actions={[{ title: "Mover para…", menu: [{ label, run }] }, { title: `Apagar ${n}`, role: "destroy", run }]} />
<UndoStackToast bulk={bulk} />           // "3 memórias apagadas · Desfazer ✕" over the pile, the 8 s bar; paused under the pointer; the failure line
<BulkCircle on={picked} />               // the circle alone
```

- `BulkRow`: circle on hover (`hoverCircle={false}`: only while picking, for busy lists), Ctrl-click toggles,
  Shift-click a range, while picking a click anywhere on the row picks it and the row's own click doesn't run
  (capture phase). Rows put back by Desfazer come in one after the other (40 ms apart).
- Acting: `bulk.delete({ label, titles, commit })` (deferred: rows hidden with `bulk.visible(items)` until the
  notice goes) or `bulk.applied({ label, titles, revert })` (hide, move…). Labels: `selectedLabel`, `hiddenLabel`,
  `movedLabel` in `lib/shellExtra.ts`. The store's bulk commits (`deleteMemories`, `deleteSkills`, `deleteRoutines`,
  `deleteTeamItems`, `removeConnectors`) fit `commit` as they are.
- `BulkAction.role`: `"destroy"` (red), `"primary"` (the Bot's colour), `"plain"` (grey, stays on with nothing picked).

### `ui/SettingsKit.tsx` (BotKitUI SettingsKit.swift + Panel.swift SettingsGroup / SettingsRow)

| Piece | Use |
|---|---|
| `<SettingsPageHeader title lede />` | The page's name (22 bold) and one sentence. |
| `<SettingsGroup title footer?>…rows…</SettingsGroup>` | Name small above, rows in one white card (`--settings-card`) with hairlines. |
| `<SettingsRow title detail? leading? onClick?>control</SettingsRow>` | Title medium, detail small (≤ 3 lines), control on the right, min 50 high. |
| `<SettingsToggleRow title detail? leading? checked onChange />` | A row with the app's switch. |
| `<SettingsPickRow title options value onChange />` | A row with a value picked from a menu (kit `ChoiceMenu`). |
| `<SettingsValue text onClick={(rect) => …} />` | Grey value with ⌃⌄ that opens your own menu/popover. |
| `<SettingsLink destructive? onClick>Definir</SettingsLink>` | Blue (red) text button: the one button of a row. |
| `<SettingsIcon symbol tint size? />` | A coloured tile with a white glyph, before a row's title. |
| `<SettingsNote text symbol? />` | A plain line at the bottom of a card. |
| `<ChoiceCards options={[{ id, symbol, title, detail }]} value onChange />` | Choices side by side, each with a sentence. |
| `<ModalSheet symbol? tint? title subtitle? width? footer={<ModalButtons … />} onClose>fields</ModalSheet>` | Every window that opens from Ajustes. |
| `<ModalButtons cancel? action? destructive? enabled? busy? note? onCancel onAction />` | Its footer: note, Cancelar, the action. |
| `<ConfirmSheet symbol title message action typing? onCancel onConfirm />` | "Apagar …?" with two equal buttons; `typing="EXCLUIR"` waits for the word. |
| `<ModalList>rows</ModalList>`, `<ModalLabel>Nome</ModalLabel>` | A list in a modal; a field's name above it. |

CSS tokens `--settings-canvas` (the page) and `--settings-card` (the cards), light and dark. `kit.tsx`'s older
`SettingsGroup` / `SettingsRow` are untouched for the screens not moved yet.

### `ui/States.tsx` (EmptyState.swift)

`<EmptyState title line action?={{ label, run }} compact? />` (a sleeping mascot, centred, no box),
`<LoadingRows count? avatar? />` (still rows in the list's shape, no spinner), `<ErrorState title line retry? />`
(Tentar de novo), `<StoppedCard text onContinue? />` ("Parei por aqui" + Continuar, `derive.stoppedParts`).

### `ui/Sleeping.tsx` (SleepingMascot.swift, LayerAnimations.swift, BotBirth.swift, LoadingFace.swift)

`<SleepyMascot seed size crowned? />` (a Bot dozing at avatar size: shut eyes, breathing, z's, all CSS
animations), `<SleepingMascot seed size? awake? />` (the rest screen's sleeper; `awake` opens its eyes and hops),
`<BotBirth seed size? />` (ball, sparks, "•●•", the mascot springs out; `BIRTH_FORMED_AT` = 3.7 s in
`lib/shellExtra.ts` is when "Pensando bem" turns into "Digitando…"), `<LoadingFace size? />` (the app icon's Bot
glancing around and hopping: the loading screen).

### `ui/Mascot.tsx`, `ui/Avatar.tsx` (Mascot.swift, Avatar.swift, Team.swift, Sidebar.swift)

- `Mascot` gains `asleep` (two shut arcs, no mouth, no glances) and `crowned` (a gold crown on its head that
  tilts and hops with it; on Bix it replaces the X).
- `BotAvatar` gains `crowned` (`primary` now means the crown, not the star badge; a photo gets a crown dot),
  `idleSince` (ms: after 20 min it dozes as `SleepyMascot`, re-checked every minute; waking plays one hop) and
  `arriving` (a new Bot being born, `BotBirth`). Use `derive.idleSince(s, item, lastSeenAt())` and
  `derive.isArriving(s, botId)`.
- `GroupAvatar` gains `personFirst` (a group with colleagues: the person in front of one Bot, use
  `derive.groupFace`) and `idleSince` (its Bots doze).
- New `LeaderBadge` (a yellow star: leads a team) and `PrimaryBadge` (a crown dot). `RoleTag` has the text-tinted box.

### `ui/Celebration.tsx` (Celebration.swift)

`<Confetti start height count? />` (canvas; a new `start` throws another handful), `<MilestoneNumber version />`,
`<CelebrationHeader version cast tally />`. Helpers `isMilestone`, `shortVersion`, `celebrationTally` in `lib/shellExtra.ts`.

### Buttons, fields, theme and font (Buttons.swift, Interactions.swift, Overlay.swift, Foundation.swift)

- `kit.css`: buttons are rounded rectangles (8, 6 for `sm`), primary in `--accent-bubble` with white semibold
  text, and off they're all grey with greyed text (no faded accent). `CardButton` primary the same; `IconButton filled` too.
- `FloatingField` gains `secure` and `mono`; its edge is the input border at rest and a 2 px focus ring.
- `SideTab`: the icon in the accent when open, the name in the body size.
- `ui/appearance.ts`: `applyAppearance()` puts Ajustes › Aparência's theme (tinting the neutral tokens with
  `theme.ts`) and font (`--font-sans`; Inter is the default, with −0.008 em tracking) on the page. App.tsx calls it at
  launch and on light/dark; Ajustes calls it (or `window.dispatchEvent(new Event("bots:appearance"))`) after
  `setPref("theme" | "font", …)`. `themeTokens(theme, dark)` is the pure part. Inter ships in `assets/fonts` (OFL).
- New icons in `Icon.tsx`: `chevron.up.chevron.down`, `wifi.exclamationmark`, `megaphone.fill`, `lightbulb`,
  `ellipsis.circle`, `square.and.pencil`, `text.line.first.and.arrowtriangle.forward`.

## Ported

| Feature (Mac source) | Where |
|---|---|
| **Sidebar** (SidebarView.swift, BotKitUI Sidebar.swift, Team.swift): pinned conversations on top, big, side by side (64 alone, else 48, up to 3 a row); the filter chips Todos · Não lidas *n* · Equipes · Bots (kept on the device); only Bots has sections (Líderes, one per folder, Sem pasta) that fold with ⌄ (kept); "Tudo lido." / "Nenhuma equipe ainda. Crie uma no +." / "Nenhuma conversa."; an empty folder's hint. | `screens/Sidebar.tsx`, `sidebar.css`; `derive.listSections/listRows/unreadCount` |
| Rows: what a Bot does in green with a light sweeping over it (`.shimmer`), what it wants in amber with the hand, several unread as botd's one italic line with its icon; the main Bot's crown; a team leader's yellow star; a new Bot being born; quiet Bots dozing (20 min, the open one never), a team's picture dozing when all its Bots do; a group with colleagues shows the person in front (`groupFace`). Team members show the last thing said in their own chat, doze, and a hidden one gets "Mostrar na barra lateral" / "Abrir a conversa". | same |
| "⌃ N não lidas" / "⌄ N" pills over and under the list, "Precisa de atenção" in amber first; a click scrolls to the nearest. | same; `unreadPill` in `shellExtra.ts` |
| Picking several Bots: right click › Selecionar, Ctrl-click, Shift-click, a rectangle from the left margin; "Mover para…" (every folder, Sem pasta) and "Ocultar *n*", the notice with the pile and Desfazer (puts each Bot back where it was). Never delete from here. | same + `ui/Bulk.tsx` |
| + opens Novo Bot / Nova equipe (also on the rail); a right click on the list's empty space: Novo Bot, Nova equipe, Nova pasta, Importar Bots…, Conversar com um Bot… (AppMenu.swift `appMenuBackground`). | same |
| The row menu reshaped as 1.2's: Fixar, Selecionar, Mover para › (folders, Tirar da pasta, Nova pasta…, Nova equipe liderada por X…), Marcar como não lido, Editar Bot… / Renomear chat, Copiar ID, Mais › (link, export, diagnosis, Duplicar, modelo, Versões, cérebro de vários, Tornar principal / Substituir), Ocultar, Excluir. "Excluir a equipe" (a guest: "Sair da equipe") and "Apagar a pasta" with 1.2's texts. | same |
| The rail: + menu, and a card beside an icon 250 ms after the pointer stops (name, role or members, what's going on in its colour) that never takes a click. | same (`RailTip`) |
| Account menu: Uso only in advanced mode, Suporte › Central de ajuda (updates.example.invalid), Enviar feedback, Sugerir uma ideia, Sobre o Bots. | same; `screens/shell/SuggestIdeaSheet.tsx` (SuggestIdeaSheet.swift: logs scrubbed and shown before sending) |
| "Atualizar" keeps its 32 px place and opens over its neighbour, closing a beat late (Updater.swift UpdateButton). | `sidebar.css` (`.update-slot`) |
| **Esperando você** (WaitingCenter.swift): ✓ / X on hover (Permitir, Não permitir, Dispensar a pergunta; passwords/money/sharing get only X), "Permitir todos" and "Limpar tudo", each asked first. | `screens/create/WaitingCenter.tsx` |
| **RootView**: the loading face alone in the window while connecting with no Bots, and in place of the spinners; the confirmations asked from anywhere: "Permitir tudo no PC?", "Importar o Bot “…”?", "Entrar na equipe?" (App.swift); the admin panel's notice card at the top (InAppBanner.swift AnnouncementCard); `<PageHost />` mounted for the live pages. | `App.tsx` |
| Theme and font applied at launch and on light/dark (Foundation.swift). | `App.tsx`, `ui/appearance.ts` |
| Menu "Nova equipe…" (App.swift). Search: "Equipes", "Nova equipe", hidden messages skipped, "Permitir tudo" asks first (SearchPalette.swift). | `main/index.ts`, `screens/onboarding/SearchPalette.tsx` |
| Notifier: Ajustes › Avisos "Um Bot terminar" / "Um Bot precisar de você" and a Bot's own muted notices (`derive.notifies`) are respected; the in-app banner uses the text styles. | `screens/onboarding/Services.tsx`; prefs `doneAlerts` / `needAlerts` via `shellPref` / `setShellPref` |
| Updater: a quiet check when the window comes back to the front, at most every 10 min; the milestone update window (big number, confetti, "O Bots 1.0 chegou"). | `main/features/updater.ts`, `screens/onboarding/Dialogs.tsx` |
| Celebration (Confetti, the party header) for Novidades to use. | `ui/Celebration.tsx` |

## For other areas to wire up

- **Ajustes › Avisos**: "Um Bot terminar" `shellPref("doneAlerts")` / `setShellPref("doneAlerts", v)`, "Um Bot precisar de você" `needAlerts`, "Bots conversarem entre si" stays `pref("botTalkAlerts")`. The tray row from the 0.9.7 notes still applies (it's the Windows stand-in for the Mac's island, below).
- **Ajustes › Aparência**: after `setPref("theme" | "font", …)` call `applyAppearance()` from `ui/appearance.ts`.
- **Novidades** (WhatsNew.swift, onboarding): for a milestone use `<CelebrationHeader version cast tally />`; `cast` is your Bots' seeds with the main one in the middle (`myBots`, up to 7), `tally` from `celebrationTally(bots, teams, routines)`; the sheet is 720 high then.
- **The chat**: `BotBirth` / `BIRTH_FORMED_AT` for "Pensando bem" → "Digitando…" on a new Bot's first turn; `StoppedCard` and `.shimmer` are in the kit.
- **"Editar Bot…"** in the list's menu opens the Bot's chat with its panel; the Mac's editor sheet (DetailsPanel `editor: true`) is the right panel's.

## Not ported, and why

- **Mac-only**: the notch island (NotchIsland.swift, which replaced the menu bar panel MenuBarPanel.swift on the Mac): on Windows the tray icon with its small window (`TrayPanel.tsx`) stays as the equivalent. CursorBuddy (cua-driver), AppIntents (BotIntents.swift), Quick Look / InAppLook, `Scrollers.swift` (BotWin's scroll bars are already thin overlays in `base.css`), MetricKit.
- **BETA badge** (Platform.swift DevBadge): Windows has no dev channel (`scripts/release-dev.sh` is Mac/iPhone).
- **Notification quick actions** (Responder, Permitir / Negar, a question's options): Electron's toast actions are macOS-only; on Windows it needs custom `toastXml` with activation handling in main. Notices still open the chat.
- **Phone in use silences the PC** (`phoneInUseAt`): needs presence from botd/iPhone that Windows doesn't get yet (data layer note).
- **Plugin buttons** in the bottom row (Plugins.swift): plugins aren't ported.
- **Private update downloads** (`Updater.link`, the download Edge Function): BotWin's feed is public GitHub releases; nothing to resolve.
- **Debug routes** (`-previewRoute`, DebugShots, cycle-*): performance tooling of the Mac.
- **Panel top fade** (RootView): belongs with the right panel's layout (the later agent), not added here to avoid fighting its header.

## Checked

`npm run check` and `npm test` pass in `BotWin/` (66 tests; 15 in `test/port-12-shell.test.ts`); `electron-vite build`
bundles Inter. Not looked at in a running app (the renderer needs Electron's preload); worth a pass on a Windows PC.
