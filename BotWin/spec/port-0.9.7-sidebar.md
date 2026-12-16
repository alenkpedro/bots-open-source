# Port of the Mac 0.9.7 sidebar and create windows (since 717b81b)

The conversation list and the windows that make things, brought to the Mac 0.9.7. Built on the data
layer in `port-0.9.7-data.md`. Strings are the Mac's, with Ctrl instead of ⌘ and "PC" / "Explorer"
instead of "Mac" / "Finder".

## Ported

| Feature (Mac commit) | Mac source | BotWin file |
|---|---|---|
| Teams in the list with ⌄: their work tables, then their Bots (leader first, with a flag in a blue dot and "Líder · cargo"), each member's unread dot and hand; a closed team shows its members' unread and "Nara: pede sua aprovação" (2f1da69, e9b08f8, a4953cc) | SidebarView.swift `conversationRow`, Sidebar.swift `TeamMemberRow`, `TeamGroupRow`, `LeaderBadge` | `screens/Sidebar.tsx` `ConversationRow`, `TeamMemberRow`, `LeaderBadge` |
| A member's chat opened from elsewhere (notification, Ctrl+K) opens its team in the list | SidebarView.swift `onChange(selectedConversationId)` | `Sidebar.tsx` (effect on the selection) |
| Right-click on the Bots and groups inside a team: the same menu as anywhere in the list (7a84447) | SidebarView.swift `.appMenu(id: "member-…")` | `Sidebar.tsx` |
| Folders as a world apart: a click opens them in place, "Pasta · N Bots", their menu (Nova mesa de trabalho…, Novo Bot nesta pasta…, Focar nesta pasta / Mostrar todas as pastas, Renomear pasta, Apagar pasta (os Bots ficam)), the "Só a pasta X · Mostrar todas" line when focused, no folders in the rail (7fb233e) | SidebarView.swift `folderMenu`, `full` | `Sidebar.tsx` `folderMenu` |
| Bot menu: Exportar com diagnóstico (c0b9c63), Versões salvas… (7ee1531), Mudar o cérebro de vários Bots… (9ffcf21), Liderar uma equipe… (c2b7bb1), Mover para / Tirar da pasta / Nova pasta com X… (7fb233e); "Copiar ID" uses doc.on.doc | SidebarView.swift `menu(for:)` | `Sidebar.tsx` `menuFor` |
| Rows as in the Grok Bot layout: 56 px tall, 36 px avatar (34e93b9); the waiting text in orange with a hand instead of the preview (452e84d); the main Bot's star from `primaryBot` (oldest when none was chosen) | Sidebar.swift `BotRow` | `Sidebar.tsx` `BotRowView`, `sidebar.css` |
| The brain's logo beside the name (when "logo do cérebro" is on); a click opens that Bot's brain menu (7a84447, 9ffcf21) | SidebarView.swift `accessory`, NewBotViews.swift `brainMenuItems` | `Sidebar.tsx`, `screens/create/parts.tsx` `brainMenuItems` |
| List order (recentes / A–Z / hierarquia) and the top level without nested chats | AppModel `sidebar`, `sidebarTop` | `derive.ts` (data layer); the list uses `sidebarTop` |
| "Conectar aplicativos": text then the logos (as the Mac has it now), counted from the 320 px default; the "N conectados" label | SidebarView.swift `ConnectAppsButton` | `Sidebar.tsx` |
| Esperando você: the hand with its count at the top of the list; pending (question, approval, computer) and "Resolvidos nas últimas 24 h" (452e84d) | WaitingCenter.swift | `screens/create/WaitingCenter.tsx` |
| Criar novo Bot like the Grok Bot: mascot 84, "Nome do Bot" floating label with counter (60), 12 shapes, 12 colours, Mais opções (Cargo with counter (40), Função, Cérebro), Cancelar / Criar; it introduces itself (`create_bot` with the name), then gets its look, job, role, brain and folder (34f02b0, 027472d, 69d1adb) | NewBotViews.swift `NewBotSheet` | `screens/create/NewBot.tsx` (uses `kit.tsx` `FloatingField`) |
| Novo grupo: up to 50 Bots (">6 Bots · sem @menção, só o coordenador responde"), "+ Novo Bot" rows (name, função, cérebro), Nome (opcional), "Equipe com líder" with Líder and cargos, "Nova mesa em X" in a folder, opened as a team by "Liderar uma equipe…" (5f93218, c2b7bb1, 7fb233e, 148e062) | Groups.swift `NewGroupSheet` | `screens/create/NewGroup.tsx` |
| Nova pasta (7fb233e) | NewBotViews.swift `NewFolderSheet` | `screens/create/NewFolder.tsx` |
| Mudar o cérebro de vários Bots: Todos / Nenhum / each team or folder, each Bot's badge, one brain, every Bot keeps its reserve (9ffcf21) | NewBotViews.swift `BrainForManySheet` | `screens/create/BrainForMany.tsx` |
| BrainMenu ("Automático", "Codex · padrão", "Codex · GPT-5") | NewBotViews.swift `BrainMenu` | `screens/create/parts.tsx` |
| Versões de X: list, details, Mostrar no Explorer, Abrir como novo Bot, Voltar a esta versão (7ee1531) | BotBackups.swift `BotVersionsSheet` | `screens/create/BotVersions.tsx` |
| The "+" picker: Criar novo Bot opens the window, Criar pasta, "Importar Bots…" | Pickers.swift `NewChatPicker` | `screens/create/NewChat.tsx` |
| Importar Bots: one or many .bots, chosen or dropped; the brain they think with ("Automático usa o primeiro cérebro pronto deste PC…"); or a shared Bot's link (a56c06a, 9ffcf21) | ImportBotDialog.swift | `screens/onboarding/Dialogs.tsx` `ImportBotDialog` |
| Link import's new error sentences, and the brain passed through | MarketplaceImport.swift | `screens/onboarding/marketplace.ts` (`importMarketplace(link, brain)`) |
| Ctrl+K finds a Bot by name first, accents, hyphens and spaces don't matter; "Novo Bot" opens the window (20ef2bb) | SearchPalette.swift | `screens/onboarding/SearchPalette.tsx` |
| Menu "Novo Bot…" (Ctrl+N) opens the window; "Novo grupo…" opens even with fewer than 2 Bots (you can write new ones there) | App.swift | `App.tsx` `runMenu`, `main/index.ts` label |

Icons added to `ui/Icon.tsx`: flag.fill, folder.badge.plus/minus, scope, stethoscope, person.3,
wand.and.stars, square.stack.3d.up, square.and.arrow.down.on.square, checkmark.square.fill, square
(hand.raised and questionmark.bubble were added by another area), with hand.raised.fill and flag.fill
drawn filled.

## Changed in shared files

- `App.tsx`: `NewChatPicker` and `NewGroupSheet` now come from `screens/create/` (not
  `screens/panel/Pickers.tsx`); `runMenu("newBot")` sets `showNewBot`; `newGroup` no longer needs 2 Bots.
- `main/index.ts`: the menu item reads "Novo Bot…".
- `ui/Icon.tsx`: the icons above (additive).

## For other areas

- **Duplicates to resolve.** `screens/panel/Brain.tsx` also has `BrainMenu`, `brainMenuItems` and
  `BrainForManySheet`, and `screens/panel/Pickers.tsx` has its own `NewGroupSheet` and `NewChatPicker`.
  App.tsx mounts the `screens/create/` ones, and the Sidebar mounts `BrainForManySheet`
  (`showBrainForMany`), `NewBotSheet` (`showNewBot`) and `NewFolderSheet` (`showNewFolder`). Don't mount
  the panel versions too, or two windows open. The panel can import `BrainMenu` from
  `screens/create/parts.tsx`.
- **Default list width.** The Mac's list is 320 px wide by default (34e93b9). `prefs.ts` still says
  `sidebarWidth: 280`, and App.tsx resets to 280 on a double click. "Conectar aplicativos" counts its logos
  from 320, so at 280 it shows 1 logo instead of 2. Whoever owns the layout should move the default to 320.
- **Taskbar badge.** The Dock count (`waitingChats`) should become `BrowserWindow.setOverlayIcon` in
  main. That isn't built.

## Not ported, and why

- **Demo routes** (`-previewRoute new-bot`, `brain-many`…, 4fcc8c4). These are debug-only screenshots on the Mac.
- **SharedGroup.swift.** It only covers the iPhone's App Group and Keychain, with nothing about the list.
- **GroupEditor / GroupPanel** (the leader subtitle, the group panel). These belong to the panel area.
- **Bix in Criar novo Bot.** As on the Mac, the 12 shapes leave out the character. It stays in the profile's avatar editor.
