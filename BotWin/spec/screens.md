<task id="ses_ebe3a8a10ffeYYKsaF9LbCUSIM" state="completed">
<task_result>
I've read every Swift file in `BotMac/Sources` and `BotKitUI/Sources/BotKitUI` (I skipped only the debug-only `DesignGallery/main.swift`) and made no edits. The inventory below is grouped by screen, then a section on data and backend, then a list of every macOS-only API with a suggested Windows replacement. The UI strings are copied exactly from the Swift. Paths are relative to `/Users/demo/Documents/Vibe code/Bots/`, so `BotMac/Sources/X.swift` means `/Users/demo/Documents/Vibe code/Bots/BotMac/Sources/X.swift`.

---

# 0. Global: design tokens, window, app shell

**Files:** `BotKitUI/Sources/BotKitUI/Tokens.generated.swift`, `Foundation.swift`, `Accent.swift`, `Buttons.swift`, `Overlay.swift`, `Panel.swift`, `BotMac/Sources/App.swift`, `RootView.swift`, `SideResize.swift`

## Colours (light / dark, RGB)

| Token | Light | Dark |
|---|---|---|
| bg | 255,255,255 | 22,22,22 |
| sidebar | 245,245,245 | 16,16,16 |
| surface | 242,242,242 | 34,34,34 |
| surface2 | 235,235,235 | 42,42,42 |
| surfaceHover | 227,227,227 | 48,48,48 |
| border | 226,226,226 | 46,46,46 |
| borderInput | 118,118,118 | 128,128,128 |
| text | 23,23,23 | 236,236,236 |
| textMuted | 85,85,85 | 163,163,163 |
| textSubtle | 102,102,102 | 150,150,150 |
| accent / unread / focus | 47,91,211 | 122,162,255 |
| onAccent | 255,255,255 | 11,15,26 |
| danger | 198,40,40 | 255,107,107 |
| onDanger | 255,255,255 | 26,11,11 |
| success | 24,121,78 | 74,222,128 |
| warning | 138,90,0 | 251,191,36 |
| bubbleUser | 47,91,211 | 53,88,192 |
| onBubbleUser | white | white |
| link | 36,80,196 | 143,176,255 |

**Bot hues (`BotHue`)**
- 12 colours: `#FF5A5F`, `#FF8A3D`, `#22C55E`, `#38BDF8`, `#A78BFA`, `#F472B6`, `#EAB308`, `#E5E5E5`, `#14B8A6`, `#6366F1`, `#84CC16`, `#C08457`.
- Each has an adaptive "ink" variant for text; the 12 values are in the token file.
- Seed rules:
  - `"hue:N"` or `"m:shape:N"` picks colour N.
  - Any other seed: hash `h=7; h = h*31 + scalar` (UInt32 wrapping), then `% 8`.

**Accent per conversation (`AccentColors`)**
- Fields: `fill`, `onFill`, `ink`, `bubble`, `onBubble`.
- Standard: accent / onAccent / link / bubbleUser / white.
- `.bot(seed)`:
  - `fill` = bright hue.
  - `onFill` = white for hues {0, 4, 5, 9, 11}, else near-black (white 0.06).
  - `bubble` = the "deep" table: (207,73,77), (181,98,43), (24,138,66), (38,129,169), (130,108,195), (185,87,138), (152,116,5), (229,229,229), (15,136,123), (99,102,241), (87,135,15), (161,111,73).
  - Hue 7 (grey) uses `fill = text`, `onFill = bg`.
- Used only when `accentFromBot` is on **and** the conversation is `direct`.

**Type scale (macOS, pt, size / line height / weight)**
- caption 11/14 medium
- small 12/16 regular
- body 13/19 regular
- callout 14/20 semibold
- title 17/22 semibold
- display 24/30 medium
- Font: system (SF; use Segoe UI Variable on Windows).

**Spacing:** xxs 2, xs 4, sm 8, md 12, lg 16, xl 20, xxl 24, xxxl 32, huge 48.

**Radius:** xs 4, sm 6, md 10, lg 14, xl 18, pill 999.

**Layout constants**
- sidebarWidth 280, panelWidth 280, headerHeight 48, messageMaxWidth 560.
- composerMinHeight 44, modalWidth 640, paletteWidth 440.
- windowMin 760×560.

**Motion**
- fast 0.12 s, base 0.2 s.
- spring(response 0.32, damping 0.86).

**Elevation**
- pop: y 12, blur 32, opacity 0.45.
- modal: y 24, blur 64, opacity 0.55.
- In light theme the shadow opacity is divided by 3.

## Shared components

**`BotButtonStyle`**
- Capsule shape. Height: sm 24 / md 32. Horizontal padding: sm 8 / md 12.
- Text: small for sm, callout for md.
- Variants:
  - primary: accent.fill / onFill
  - secondary: surface2 / text
  - ghost: clear / textMuted (pressed shows surfaceHover)
  - danger: danger / onDanger
- Disabled = opacity 0.45. A `loading` flag shows a spinner.

**`IconButton`**
- Circle, default 28 pt; glyph is 46% of the size.
- Background surface2, surfaceHover on hover. `filled` uses the accent fill.
- Tooltip = label.

**`OverlaySheet`** ("a window inside the window")
- Backdrop black 50%; clicking it closes.
- Card: bg, radius 14, 1 px border, modal elevation.
- X `IconButton` in the top-right with 12 px padding; Esc (cancelAction) closes.
- Clamped to window size minus 20 px margins.
- `fitsContent` option hugs the content height.

**`ChoiceMenu`**
- Shows "Value ⌄" (9 pt chevron) and opens a menu with a checkmark on the current option.

**`SideTab`**
- Settings left column row: 18 pt icon + small text, height 30, radius 6.
- Selected = surface2, hover = surfaceHover.

**`SettingsGroup` / `SettingsRow`**
- Group: muted small title above a surface card (radius 14, border at 60% opacity).
- Row: bold small title + muted detail on the left, control on the right, padding 12×8.

**`SegmentTabs`**: capsule pills, height 24; `compact` variant for narrow columns.

**`Chip`**: height 24; selected = text-coloured background with bg-coloured text.

**`Banner`**: full width, surface background, radius 10, title + detail + optional secondary sm button.

**`InlineError`**: message + "Tentar novamente" button.

## Window and app

- Single window `WindowGroup("Bots")`.
- Hidden title bar with the traffic lights in a 52 pt tall row aligned with the sidebar buttons.
- Default size 1240×820, minimum 760×560.
- Deep links reuse the window.
- On first appear:
  - `model.connect()`
  - `Notifier.shared.attach()`
  - if the tour is done: `Notifier.requestPermission()`
- App activate / resign sets `Notifier.appActive`.
- When `Notifier.openConversation` is set: select that conversation and `NSApp.activate()`.
- On quit: `ComputerModel.markControl(false)` (deletes the takeover mark file).
- **Windows:** frameless or `titleBarOverlay` window, custom caption buttons, and keep the 52 px top row as a drag region.

## RootView gating (in order)

1. `connection == .signedOut` → **SignInScreen** (full window).
2. `encryption == .needsKey` → **EncryptionKeyScreen**.
3. `waitingForAccess` (access ≠ "approved") → **WaitingForAccessScreen**.
4. `needsProfile` (profile loaded and `!profile.done`) → **ProfileSetupScreen**.
5. Otherwise → **Main layout**.

## Main layout (HStack)

**Sidebar**
- Width = `model.sidebarWidth`, background `sidebar`, extends under the title bar.
- Followed by a 1 px border with a `ResizeHandle` over it:
  - Invisible 7 px strip with the column-resize cursor; hover highlight = text at 12% opacity.
  - Drag changes the width. Below 170 it snaps to rail width 92; otherwise it's clamped to 220…420.
  - Double-click toggles rail ↔ 280, with spring animation.
  - Width persists in UserDefaults `sidebarWidth`.

**Centre**
- Content by state:
  - connecting with no bots → spinner
  - offline with no bots → **OfflineView**
  - selected conversation exists → **ConversationView** (re-created per id)
  - selected id but the conversation hasn't arrived yet (a group just created) → spinner
  - otherwise → **EmptyStateView**
- Background bg; accent = `model.accent(for: selected)`.

**Right panel**
- Shown when `showPanel` is on, a conversation is selected, it isn't `kind == "pair"`, and it has a first bot.
- 1 px border with a `ResizeHandle` on its left edge:
  - Range 260…1400, also capped at window width − sidebar − 360 (the conversation keeps at least 360).
  - Double-click resets to 280.
  - Persists in `panelWidth`.
- When the window shrinks, the panel width is reduced to fit.
- Content:
  - `ThreadPanel` if `openThreadMessageId` belongs to this conversation
  - else `GroupPanel` for groups
  - else `DetailsPanel(bot)`
- Top padding 40.
- Top-right overlay (trailing 12, top 10), two 32 pt circular surface2 buttons:
  - Share (`square.and.arrow.up`, tooltip "Compartilhar a conversa"): system share sheet with `markdownFile(id)`, a `.md` file in the temp dir.
  - Close (`xmark`, "Fechar", Esc, accessibility label "Fechar o perfil") → `showPanel = false`.
- Slides in from the trailing edge with spring animation.

**Overlays on top of the main layout (z-order low → high)**
1. **TeachStage** when `recorder.showStage` (fade).
2. **SearchPalette** when `showSearch`.
3. **NewChatPicker** when `showNewChat`:
   - Transparent catch-all click closes it.
   - Card: surface, radius 14, border, shadow black 35% radius 20 y 8.
   - Positioned at x = sidebarWidth + 12, y = 8. Esc closes.
4. Overlay sheets (only one at a time, fade 0.12 s):
   - `showSetup` → **SetupView** 720×640
   - else `showSettings` → **SettingsView** 860×600
   - else `showConnectors` → **ConnectorsSheet** 780×820
5. **InAppBannerLayer**.
6. **AppMenuLayer** (custom context menu).
7. **UpdateDialog** when `showUpdate`.
8. **AboutDialog** when `showAbout`.
9. **ImportBotDialog** when `showImport`.
10. **PhoneQRDialog** when `showPhoneQR`.
11. **CallScreen** when `call.expanded` (full window, fade).
12. **OnboardingTour** when `!tourDone` (bg fills the window).
13. **WhatsNew** sheet (520×640, `fitsContent`) when the tour is done and `news` isn't empty. Closing it calls `WhatsNew.markSeen()`.

**Launch tasks**
- Detached: `MacSetup.refreshAgentIfNeeded()`.
- `Updater.shared.start()`.
- When the connection becomes `.live` and UserDefaults `setupSeen` is false:
  - Wait 6 s.
  - If the agent is offline, or `health` is nil, or no engine is ready → `showSetup = true`.
  - Otherwise set `setupSeen = true`.

## EmptyStateView (no Bots)

- `BotAvatar(name "+", seed "empty", 56)`.
- Display title: **"Seu primeiro Bot"**.
- Body: **"Um Bot tem o próprio espaço de trabalho neste Mac e faz tarefas por você.\nVocê aprova cada comando antes de ele rodar."**
- Primary button **"Criar Bot"** (Return) → `createBot()`.

## OfflineView (agent unreachable, no bots yet)

- Max width 420, padding 32.
- Title **"Não consegui falar com o agente"**, then the error reason.
- **"Inicie o botd no Terminal e eu reconecto sozinho:"**
- Monospace selectable box: `cd botd && npm start`.
- Secondary button **"Tentar agora"** → `connect()`.

---

# 1. Sidebar

**File:** `BotMac/Sources/SidebarView.swift`
**Main types:** `SidebarView`, `ConnectAppsButton`, `RailItem`, `AccountButton`, `LogoFan`. The row itself is `BotRow` in `BotKitUI/Sidebar.swift`.

## Full mode (width > 92)

**Top row (height 52, horizontal padding 8, bottom margin 12)**
- Right-aligned, only when not signed out:
  - `IconButton("magnifyingglass", "Buscar (⌘K)", 36)` → `showSearch = true`
  - `IconButton("plus", "Nova conversa", 36)` → toggles `showNewChat`

**Offline note**
- If offline and bots exist: `InlineError("Sem conexão com o agente. Tentando de novo…")`, retry → `connect()`.

**List**
- `model.sidebar`: lazy vertical list, spacing 2, horizontal padding 8.
- Each row is a real button → `selectedConversationId = item.id`.
- **`BotRow`** (height 46, radius 10; background surface2 when selected, surface on hover):
  - Avatar 30:
    - Group: `GroupAvatar(members, person: myName)`.
    - Bot: `BotAvatar` with photo; mascot follows the pointer while the row is hovered; working badge.
    - Primary bot: `PrimaryBadge` star (13 pt) at the bottom-right, unless working.
  - Name: body semibold, one line.
  - Optional `RoleTag(bot.label)`: caption, surface2, radius 5.
  - Preview: small muted, one line.
  - Right side: `pin.fill` (10 pt, subtle) if pinned and not unread; 7 pt unread dot.

**Sidebar item logic (`AppModel.sidebar`)**
- Excludes `kind == "pair"` conversations and direct conversations whose bot is hidden.
- Messages with a `callId` are ignored.
- Preview text, first match wins:
  1. Any member has an active run → **"Trabalhando…"**
  2. Non-empty draft and not the selected conversation → **"Rascunho: {draft}"**
  3. `previewText(last message)`
  4. No messages → **"Grupo criado"** (group) / **"Sem mensagens"**
- `previewText` by kind:
  - file: "Enviou {body}"
  - connector_card: "Sugeriu conectar {payload.name ?? "um app"}"
  - voice: "🎤 Áudio: {first line}"
  - approval: "Pediu sua permissão"
  - question: first line
  - handoff with `pair_conversation_id`: "{other}: …" or "Enviou mensagem para {other}: …", depending on `last_author_bot_id`
  - other handoff: "{Você: }respondeu" / "{Você: }pediu ajuda"
  - default: "Você: " prefix for user messages, then the first line as plain text; "Anexo" if the body is empty and there are attachments.
  - Plain text strips markdown links/headers/bullets/quotes/bold/code and collapses whitespace.
- Unread = the last bot message's `createdAt` > `conversation.lastReadAt`, and not the selected conversation.
- Sort: pinned first (`conversation.pinned`, or `bot.pinned` for non-groups), then `lastMessageAt ?? createdAt` descending.
- Group title: `conv.title`, or "{myName}, {bot names…}". `myName` = profile name ?? OS full name ?? "Você".

**Bottom row (horizontal padding 14, vertical 12)**
- `AccountButton`
- `ConnectAppsButton`
- `UpdateButton` (only when an update is ready)
- Spring animation when the updater state changes.

**`AccountButton`**
- `PersonAvatar(36, profile photo or initials)`.
- Hover: scale 1.06 and a 2 px ring. Press: scale 0.9 bounce.
- Tooltip / accessibility label: "Sua conta".
- Click → `showMenu(...)`, the custom menu at the pointer:
  - **"Uso"**, detail "{N} tarefa(s) no mês" (runs in the last 30 days) → `settingsPage = "Uso"; showSettings = true`
  - **"Bots no iPhone"** → `showPhoneQR`
  - **"Suporte ›"** submenu:
    - **"Central de ajuda"** → opens `https://updates.example.invalid/bots/ajuda.html`
    - **"Enviar feedback"** → `mailto:feedback@exemplo.com`, subject "Bots {version}: feedback", body "\n\n—\nBots {v} · macOS {os}"
    - **"Sobre o Bots"** → `showAbout`
  - **"Configurações"** → `showSettings`
  - divider
  - **"Sair"** → `signOut()`

**`ConnectAppsButton`**
- Capsule, height 35, full width. Surface background, surface2 on hover, border at 70% opacity.
- Text **"Conectar aplicativos"** (15 pt regular).
- `LogoFan` of showcase domains: drive.google.com, calendar.google.com, mail.google.com, github.com, notion.so, slack.com, linear.app.
  - Logo count = clamp(2 + floor((sidebarWidth − 280) / 22), 1, 7).
  - 15 pt logos overlapping by −4. On hover they fan out: rotation ±10°, spacing +1, y −1, spring animation.
- Tooltip: "Conecte seus apps aos Bots", or the comma-joined names of enabled connectors.
- Click → `showConnectors = true`.

**Context menu** (right-click on a row; custom `.appMenu`)
- **"Fixar no topo"** / **"Desafixar"** → `togglePin`
- **"Marcar como não lido"** → `markUnread`
- divider
- **"Renomear chat"** (group) / **"Renomear Bot"** → rename alert
- **"Copiar ID da conversa"**
- **"Copiar link da conversa"** → copies `bots-app://conversa/{id}`
- **"Exportar conversa"** → save dialog, writes `.md`, reveals in Finder
- Non-group only:
  - **"Duplicar Bot"** → `duplicateBot`
  - **"Compartilhar como modelo"** → save dialog with message "O modelo leva o nome, a função, a aparência e as habilidades. Memórias e conversas ficam com você.", copies the temp `.bots` file there, reveals in Finder
- divider
- Group: **"Excluir grupo"** (destructive) → confirm
- Bot:
  - **"Ocultar da barra lateral"** → `setHidden(true)`
  - Primary bot: **"Substituir por outro Bot"** → a second custom menu listing other non-hidden bots, A–Z: "{name} vira o principal" → `setPrimary`
  - Other bots: **"Tornar Bot principal"** → `setPrimary`, and **"Excluir Bot"** (destructive) → confirm

**Dialogs**
- Delete bot: title "Excluir {name}?", destructive "Excluir", message **"A conversa e o histórico deste Bot somem. Os arquivos na Biblioteca ficam."** → `deleteBot`.
- Delete group: title "Excluir o grupo {title}?", destructive "Excluir grupo", message **"As mensagens do grupo somem. Os Bots e as conversas deles continuam."** → `deleteGroup`.
- Rename alert: title "Renomear chat" / "Renomear Bot", text field "Nome", buttons "Salvar" / "Cancelar". The name is collapsed to one line via `oneLine`; it calls `renameGroup` or `rename`.
- `NewGroupSheet` is presented as a native sheet from here (`showNewGroup`).

## Rail mode (width ≤ 92)

- 52 pt top spacer.
- Scrolling list of `RailItem`s:
  - 48×48 tile, radius 14; selected = surface2, hover = surfaceHover at 60%.
  - 34 pt avatar (group or bot, plus primary badge).
  - 8 pt unread dot at the top-right.
  - Tooltip = title.
  - Same context menu as full mode.
- Bottom stack (spacing 8, bottom padding 12):
  - `UpdateButton`
  - `IconButton("plus", "Nova conversa", 36)`
  - `IconButton("square.grid.2x2", "Conectar aplicativos", 36)`
  - `AccountButton`
- **Note:** in rail mode there is no search button; only ⌘K opens search.

---

# 2. New chat picker ("Para:")

**File:** `BotMac/Sources/Pickers.swift`, type `NewChatPicker` (width 300).

- Header row (height 32):
  - "Para:" in small subtle text.
  - Plain text field, placeholder **"Comece uma conversa com…"**, auto-focused. Return opens the first match.
- Divider.
- When the query is empty, three `PickerRow`s (height 30, hover surfaceHover):
  - `plus` **"Criar novo Bot"** → close, `createBot()`
  - `person.2` **"Criar chat em grupo"** → close, `showNewGroup = true` (disabled if fewer than 2 bots)
  - `square.and.arrow.down` **"Importar Bot de um modelo…"** → close, `showImport = true`
- All bots, including hidden ones (oldest first), filtered by name/label substring:
  - Row: avatar 20 + name + "oculto" caption if hidden.
  - Click → `openBot(id)`: un-hides if needed and selects the bot's direct conversation.
- Empty search result: **"Nenhum Bot com esse nome"**.

---

# 3. New group sheet

**File:** `BotMac/Sources/Groups.swift`, type `NewGroupSheet` (native sheet, width 420).

- Title **"Novo grupo"**.
- Text: **"Os Bots do grupo conversam com você e entre si. Escreva @Nome para chamar um deles. O que é dito no grupo fica no grupo."**
- Caption "Bots ({n} de 2 a 6)".
- Scroll list (max height 280) of non-hidden bots:
  - Row height 40: avatar 24, name, description (one line).
  - Check icon: `checkmark.circle.fill` in accent, or `circle`.
  - Rows that aren't picked are disabled once 6 are picked.
- Buttons: **"Cancelar"** (Esc), **"Criar grupo"** (primary, Return).
  - Enabled only with 2–6 picked.
  - Action: `createGroup(botIds)` (RPC `create_group`), which selects the returned id.

---

# 4. Conversation (chat)

**File:** `BotMac/Sources/ConversationView.swift`
**Types:** `ConversationView`, `MessageList`, `MessageRow`, `BotMessage`, `UserMessage`, `MessageActions`, `DecidedApproval`, `TakeoverRequest`, `HeaderPill`, `FileActions`. It also uses many BotKitUI pieces.

## Layout

- Content column max width 760, centred, horizontal padding 20.
- Messages scroll, top padding 16. Content is at least the viewport height and top-aligned, so short chats start at the top.
- Clicking empty space clears the text selection.
- Scroll is anchored at the bottom:
  - Initially scrolls to the end.
  - Re-settles at the end at 80 / 170 / 350 / 600 ms while rows measure, unless you have scrolled.
  - "Following" turns off only when you scroll up yourself (within 80 pt of the end counts as "at bottom"); it resumes when you scroll back down.
  - New message count, last body change (streaming), or content growth → scroll to "bottom" if following, or if the last message is yours.
- **Header** floats over the messages (height 52, on the traffic-light line); messages fade under it. On older macOS it's a gradient bg → transparent.
  - Direct chat: `HeaderPill` = capsule, height 30, surface2 (surface on hover), avatar 20 + bot name.
    - A chevron appears on hover / when open and rotates 180° when the panel is open.
    - Tooltip "Ver o perfil" / "Fechar o perfil". Click toggles `showPanel`.
  - Group: same pill with `GroupAvatar` + group title.
  - Pair (two bots talking, read-only): non-interactive capsule with overlapping avatars + "A e B".
    - A left `IconButton("chevron.left", "Voltar")` returns to `threadOpenedFrom`, else the first member's direct conversation.
- **Scroll-to-bottom button**: appears when not near the bottom. 36 pt circle, surface2, border, shadow, `arrow.down`. Accessibility label "Ir para a mensagem mais recente".
- **Call bar** overlay at the top (max width 440, top 60) when a call is active in this conversation; see §13.
- **Drag & drop**: dropping file URLs anywhere attaches them. While dragging: dashed 2 px accent border inset 8 with the text **"Solte para anexar"**.

## Above the composer (spacing 8, bottom padding 16)

**Banners, in order:**
- `lastError` → **"Não deu certo"**, detail = error, button **"Ok"** clears it.
- `botsPaused` → **"Seus Bots estão pausados"**, detail **"Nada novo começa até você retomar. Suas mensagens ficam na fila."**, button **"Retomar"** → `setBotsPaused(false)`.
- `agentOffline` → **"O agente deste Mac está desligado"**, detail **"Suas mensagens ficam na fila e ele responde assim que ligar."**, button **"Ligar o agente"** → `MacSetup.turnOnAgent(store)` (install + launchctl, §16).
- `scripted` (no engine) → **"Nenhum motor disponível"**, detail **"Faça login no Claude Code, Codex, OpenCode, Antigravity ou Grok, ou abra o LM Studio/Ollama com um modelo carregado."**

**Skill suggestions**
- Shown when the draft starts with "/" and has no space: `skillMatches` (active skills for these bots, or global ones, whose connector is enabled, with a slug prefix match).
- Up to 6 rows (height 34): sparkles icon, "/slug" bold, name. Click sets the draft to "/slug ".

**Mention suggestions** (groups only)
- Active when there is a trailing "@xxx" (≤30 chars, no newline, preceded by whitespace or at the start).
- Members whose name starts with the query: capsules "@Name" with a 16 pt avatar. Click replaces the query with "Name ".

**Pair conversations** show `ReadOnlyPill` (lock icon, **"Somente leitura"**) instead of the composer.

## Composer

**File:** `BotKitUI/Chat.swift`, type `Composer`.

**Shell**
- surface2, radius 18, 1 px border, min height 44.
- Padding: leading 8, trailing 6, vertical 6.
- Disabled when `connection != .live`.
- Placeholder: **"Mensagem para {bot name}"** / **"Mensagem para {group title}"**.

**Stacked above the field**
- Dictation errors: `mic.slash` + reason + **"Ok"**.
- Listening hint: **"Ouvindo… fale à vontade. Para parar, toque no botão vermelho."**
- Reply quote: "Respondendo a {author}" with an accent bar + 2-line text, and a 22 pt ✕ (accessibility "Cancelar a resposta").
- Pending attachments: horizontal scroll of `AttachmentChip`s.
  - Max width 220; 28 pt thumbnail for images (png/jpg/jpeg/gif/heic/webp/tiff), otherwise a doc icon.
  - Name truncated in the middle; ✕ removes ("Remover {name}").

**Row**
- **"+" button** (`IconButton "Mais opções"`) opens a popover (240 wide):
  - **"Anexar arquivos"** (paperclip) → native open panel:
    - Multiple selection, files only.
    - Message "Escolha arquivos para mandar ao {bot}" or "Escolha arquivos para mandar ao grupo".
    - Prompt "Anexar".
    - Files > 150 MB → `lastError = "{name} tem mais de 150 MB"`.
  - **"Ensinar uma tarefa"** (red `record.circle`) → `recorder.open(for: conversationId, computer)` (§11).
- **Text field**:
  - Multi-line, 1–8 lines, grows with the text.
  - **Enter** sends.
  - **Shift+Enter** or **Option+Enter** inserts a newline (Windows: Shift/Alt+Enter).
- **Dictation button** (`DictationButton`, 28 pt):
  - Idle: `mic` glyph, textMuted. Tooltip "Ditar" / "Parar de ditar".
  - Listening: red circle with `stop.fill` and a halo that pulses with the level.
- **Action button**, depending on state:
  - Text or attachments present → filled `arrow.up` "Enviar".
  - Else, if something is working (`stopAction`) → filled `stop.fill` "Parar o Bot" → cancel all stoppable runs (status running/queued, not intro).
  - Else, in a direct chat → filled `waveform` "Ligar" → `startCall`.
  - Groups have no call button.

**Send logic**
1. Draft is exactly `/login` with no attachments → `MacSetup.signInClaude()` (opens a Terminal script).
2. An open question with `allowCustom` and a non-empty draft → `answer(q, text)`.
3. Otherwise → `model.send(draft, attachments, to:, replyTo:)`.
4. Then clear the draft, attachments and reply.

**Draft persistence**
- Loaded from `conversation.draft` on appear.
- Debounced 800 ms → `saveDraft` (`conversations.draft` update).
- Also saved on disappear.
- `composerFill[conversationId]` (from widgets or deep links) replaces the draft.
- A finished teach recording is attached; if the draft is empty it becomes **"Gravei como faço esta tarefa: "**.

**Mark read**
- On appear, and whenever the last message id changes: if the last message is newer than `lastReadAt` → `markRead` (`last_read_at = now`).
- On appear, if there are unread bot messages, remember `unreadSince` to place the **NOVAS** divider.

## Message list (`MessageList`)

- Excludes messages with `answersQuestion` (the user's reply to a question card).
- Excludes thread replies (`threadParentId`) and call messages (`payload.voice_call`).
- Pagination: renders the last 120 messages; a ghost button **"Mostrar mensagens anteriores"** adds 120.
- **`NewMessagesDivider`**: accent ink lines on both sides of **"NOVAS"** (caption semibold, tracking 1), before the first bot message after `unreadSince`.
- **`DateSeparator`**: **"Hoje"**, **"Ontem"**, or "d 'de' MMMM" (`day().month(.wide)`, pt-BR). Caption, subtle, centred.
- Groups and pairs:
  - Bot name (small medium, in the bot's ink colour) above the first message of a run. Clicking it opens that bot's direct chat; tooltip "Abrir a conversa com {name}".
  - 26 pt avatar beside the last message of a run.
- Rhythm: 4 pt gap between messages from the same speaker, 16 pt between turns or around cards. "Speaker" applies to text/voice/file/chart/widget/connector_card.
- Entrance: messages less than 4 s old that arrive more than 0.5 s after opening fade in over 0.2 s.
- **Working indicator** (when the last message isn't streaming and there are active runs):
  - Direct chat: **`BotThinking`**:
    - Mascot pops in, squashes, then splits into 3 rippling dots in the bot's colour.
    - Label "Na fila" (queued) / "Pensando" / "Chegando" (intro run: dots fold into an orbiting spark).
    - Elapsed time after 1 minute: " · 3 min" or " · 1 h 5 min".
    - **"Parar"** ghost button, except on intro runs.
  - Group or pair: **`TypingIndicator`** (3 wave dots) with:
    - single bot: "Na fila…" / "Trabalhando…"
    - group: "{Name} está trabalhando…" / "{A, B} estão trabalhando…"
    - "Parar" stops all of them.
- **Thread summary** under any message with replies (`ThreadSummary`):
  - Up to 3 face avatars (16 pt).
  - **"1 resposta"** / **"{n} respostas"** in link colour, then relative time (pt-BR), then a chevron.
  - Click → `openThreadMessageId = id; showPanel = true`.

## Message kinds (`MessageRow.content`)

| Kind / condition | View | Details |
|---|---|---|
| `authorKind == "system"` and `payload.routine_id` | **RoutineTrigger** | Centred button: clock icon + "Rotina · {routine_name}" (+ " (teste)" if `routine_test`). Click toggles the instructions (body) in a surface2 box. |
| `handoff` with `pair_conversation_id` | **ThreadLink** | Centred: "Enviou mensagem para" (direction "out") or "1 mensagem com" / "{count} mensagens com", then avatar 16 + name + chevron. Click → `openThread(pairId)`. |
| `handoff`, direction "out" | **HandoffRow(.asked)** | "{from} pediu ajuda a {to}", expandable (shows markdown in surface with an accent left bar); collapsed shows a one-line subtle preview. |
| `handoff`, direction "in" | **IncomingHandoff** | Centred "Mensagem de (avatar) {from}", tap to show the request. |
| `handoff`, other | **HandoffRow(.answered)** | "{from} respondeu {to}". |
| `question`, status open | **QuestionCard** | Surface2, radius 14, max width 560. Prompt + ✕ ("Fechar pergunta" → `dismiss(q)`, i.e. questions.status = dismissed). Lettered options A, B, C… (18 pt key tile, ⌘1…⌘n shortcuts) → `answer(q, option)` (RPC `answer_question`). If `allowCustom`: **"Ou responda no chat abaixo"**. |
| `question`, answered | **AnsweredQuestion** | Prompt + answer row with a green checkmark, or "Sem resposta". |
| `question`, other | Plain bot bubble | |
| `approval`, pending | **ApprovalCard(.command)** | Label with terminal icon + title (body). Monospace command (`approval.payload.command`) in a bg box. **"Agora não"** (ghost) → decide(false); **"Permitir"** (primary, ⌘Return) → decide(true). 1 px border = accent fill at 60%. Updates approvals.status + `decided_at`. |
| `approval`, decided | **DecidedApproval** | One line: icon + verb ("Permitido: não muda nada" when `payload.reviewed == "auto"`, "Permitido", "Não permitido", "Expirou") + monospace command/summary. |
| `connector_card` | **ConnectorCardView** | See §8. |
| `chart` | **ChartCard** | See §14. |
| `widget` | **WidgetCard** | See §14. |
| `voice` | **VoiceMemoBubble** | See §14. Audio file = `file(for: m).localPath`. |
| `file` | **ChatImage** if mime is `image/*` (not svg) and the file exists; else **FileCard** | FileCard has a context menu (FileActions). |
| `draft` | **DraftCard** | See §14. |
| `status` with `payload.takeover` | **TakeoverRequest** | See below. |
| `status` | Label | `exclamationmark.triangle` (danger) when `status == "error"`, else `info.circle` (muted); small text. |
| default (text) | User → **UserMessage**; bot → **BotMessage** | Plus attachments (ChatImage or FileCard for each `payload.attachments[]`). |

**MessageBubble**
- Padding 12 horizontal × 10 vertical, radius 14, max width 560.
- Bot: surface background, rendered as markdown. While streaming: a trailing " ▍" and a trailing "Fontes" block is stripped. When done: sources are inlined.
- User: `accent.bubble` background, `onBubble` text, selectable. Optional `ReplyQuote` on top (`payload.reply_to`).
- At least 32 pt spacer on the opposite side.
- Bot reaction badge: 24 pt circle on the user bubble's top-left (offset −10, −10).

**BotMessage**
- On hover (not while streaming), `MessageActions` appear just past the bubble's trailing edge:
  - `face.smiling` "Reagir" → popover `ReactionPicker`: 👍 ❤️ 😂 🎉 👀 🙏 → `toggleReaction` (delete if it exists, else insert into `reactions`, `by_kind = "user"`).
  - `arrowshape.turn.up.left` "Responder" (only text, non-empty, not streaming) → sets `replyTo`.
  - `ellipsis` "Mais ações" → custom menu = `messageMenu`.
- Your reactions appear as `ReactionPills` under the bubble (accent 18% fill + 50% stroke); clicking one removes it.
- Accessibility actions: read aloud / react.

**UserMessage**
- Hover actions on the bubble's left: reply and more (no react).

**`messageMenu`** (right-click or "…")
- Bot messages only: a row of 6 reaction chips (38 pt, emoji 22 pt, hover scale 1.12) + divider.
- **"Responder"** (if allowed).
- **"Responder em tópico"** (if not in a thread and not a reply) → opens the thread panel.
- Bot messages: **"Ler em voz alta"** / **"Parar leitura"** → `speak(m)`: TTS, pt-BR, best-quality voice, rate ×1.02; strips URLs and markdown; toggles.
- **"Copiar"** (body).
- **"Copiar ID da mensagem"**.

**TakeoverRequest card**
- Max width 520, surface2, border = accent when waiting.
- Label `hand.point.up.left` **"{name} precisa que você assuma o computador"**, then the body (muted).
- State (`payload.takeover`):
  - "waiting" → primary **"Assumir controle"** → `recorder.openHelp(reason: body, computer)`.
  - "done" → green **"Você assumiu e devolveu"**.
  - other → subtle **"Ninguém assumiu a tempo"**.

**FileCard**
- 280 wide, surface2 (surfaceHover on hover), radius 14.
- 34×40 doc icon, file stem (body medium), then "EXT · size" (byte-count formatting) or **"Não está mais no disco"** in danger colour if missing.
- An open-arrow icon shows on hover.
- Click → `model.open(f)` (opens the local path with the default app).

**ChatImage**
- Max 380×320, aspect fit, radius 14, 1 px border.
- Placeholder: 320×200 surface with a spinner. If loading fails, falls back to a FileCard.
- Click opens the file. Images are cached in memory per file id.

**FileActions context menu** (FileCard and Library rows)
- **"Abrir"**
- **"Abrir com ›"**: up to 10 apps that open this type. The default is first, labelled "{App} (padrão)" with a star; the rest A–Z. Empty list → "Nenhum app abre este arquivo".
- **"Mostrar no Finder"** (Windows: "Mostrar no Explorer", `shell.showItemInFolder`).
- divider
- **"Copiar caminho"**.

---

# 5. Right panel: Bot details (profile)

**File:** `BotMac/Sources/DetailsPanel.swift`
**Types:** `DetailsPanel`, `EnginePicker`. Uses `AvatarEditor` (Pickers.swift), `TrustSummary` (Extras.swift), `MemoryList`, `SkillList`, `RoutineList`, `ComputerPanel`.

**Header (horizontal padding 16)**
- **AvatarEditor**: 64 pt avatar; mascot follows the pointer within 260 pt and blinks. A pencil badge shows on hover. Tooltip "Editar avatar". Click opens a popover (300 wide).
- **Name**: title text. Double-click switches to a rounded text field (180 wide); Return saves (one line, max 60 chars) → `rename` (bots.name); Esc cancels. Tooltip "Clique duas vezes para renomear".
- **Label**: plain small button showing the label or **"Adicionar rótulo"**. Click → text field placeholder **"Ex.: edição de vídeo"**; Return saves (max 40) → `updateBot(label:)` (empty string = null). Tooltip "Um rótulo curto que aparece embaixo do nome".
- **Tabs**: `SegmentTabs` **"Detalhes" | "Biblioteca" | "Computador"**.
  - Default tab = **Biblioteca** (index 1).
  - Switches to compact pills if they don't fit.
  - The pill animates; the content swaps without a cross-fade.

**Sections**: each is a muted small title above a surface card (radius 14, padding 12).

## Tab "Detalhes"

**"Função"**
- View mode: description text, or the placeholder **"Ainda sem função. Diga o objetivo, as ferramentas e o que precisa da sua aprovação."** (muted).
- Button **"Definir função"** / **"Editar"** (secondary sm).
- Edit mode: text editor (min height 110, surface2, borderInput) + **"Cancelar"** (Esc) / **"Salvar"** (primary, ⌘Return) → `updateBot(description:)` (max 4000).

**"Motor"** (`EnginePicker`)
- Menu picker:
  - **"Automático ({engineLabel(health.model)})"**
  - divider
  - Each engine: label, or "{label} (configurar)" if not ready. Icon terminal (cli) / desktopcomputer (local) / cloud (api).
  - If the current engine is unknown: "{id} (indisponível)".
- Writes `setEngine` (bots.model, null = auto).
- Hint text under it:
  - Engine not ready → its `setup` text.
  - claude: "Comandos e acesso fora da pasta pedem sua aprovação aqui no chat."
  - codex: "Trabalha num sandbox: só mexe na pasta do Bot, e os comandos rodam sem internet."
  - opencode: "Edita arquivos na pasta do Bot. Comandos de terminal ficam bloqueados."
  - antigravity: "Edita arquivos e roda comandos num sandbox, na pasta do Bot."
  - grok: same as opencode.
  - local: "Roda no seu Mac; nada sai daqui."
  - default: "Usa o primeiro pronto: Claude Code, Codex, OpenCode, Antigravity, Grok, LM Studio, Ollama."
- `engineLabel`: nil / scripted → "Nenhum"; offline → "Agente desligado".

**"O que pode acessar"** (`TrustSummary`)
- Rows (18 pt icon, bold title, caption detail):
  - `desktopcomputer` "Computador dos Bots" — "Livre: um Linux só deles, separado do seu Mac."
  - `laptopcomputer` "Comandos no seu Mac" (expandable):
    - Detail: "Desligado: não roda nada no seu Mac." / "Permitir tudo: roda sem perguntar." / "{mode}: cada comando passa por você."
    - Expanded: menu picker of `localExecutionModes` + the mode's detail text.
  - `folder` "Arquivos" — "Só a pasta de trabalho dos Bots (~/BotComputer) e o que você anexar."
  - `square.grid.2x2` "Apps conectados":
    - None: "Nenhum. Os Bots não alcançam seus apps."
    - Otherwise expandable: "{name} ({approval short})…" and a per-app approval picker (Sempre pergunta / Pergunta só o que muda / Livre).
    - Explanation: **"Pergunta só o que muda: o Bot lê sozinho (abrir, listar, buscar) e pede antes de criar, mudar ou apagar. Livre: não pede nada. Sempre pergunta: cada ação vira um card."**
- "Pediu sua permissão" list: the bot's last 5 approvals with a status icon, summary, and narrow relative time.
- Switch **"Pausar todos os Bots"**, subtitle "Pausados. Nada novo começa até você retomar." / "Para tudo de uma vez, rotinas também." → `setBotsPaused` (`user_settings.bots_paused`).

**"Memória"** (`MemoryList`)
- Empty: **"Nada ainda. O Bot guarda aqui o que vale lembrar, e você pode adicionar também."**
- Items, ordered preference → fact → summary, then by date:
  - Kind label "Preferência" / "Fato" / "Trabalho feito" (caption), text.
  - Trash button (tooltip "Esquecer") → `deleteMemory`.
- **"Adicionar memória"** (secondary) shows:
  - Segmented "Fato" | "Preferência".
  - Field placeholder **"Ex.: prefere respostas curtas"** (1–4 lines).
  - **"Cancelar"** / **"Guardar"** → `addMemory` (one line, max 500).

**"Habilidades"** (`SkillList`)
- Empty: **"Nenhuma ainda. Depois de uma tarefa de vários passos, o Bot oferece salvar como habilidade; aí é só digitar /nome."**
- Each skill: sparkles icon, "/slug" bold, "{name} · {whenToUse}" (2 lines), optional "Veio com {connector}", trash button.
- Delete confirm: title "Apagar /{slug}?", button "Apagar" (destructive) → `deleteSkill`.
- Shows active skills for this bot plus global ones whose connector is enabled.

**"Rotinas"**: see §9.

## Tab "Biblioteca"

- Files where `botId == bot.id` and `origin != "user_upload"`, newest first.
- Grouped by day: section title "Hoje", or "d de MMMM".
- Rows (height 32, separated by dividers): doc icon, name (truncated in the middle), relative time. Click opens; context menu = FileActions.
- Empty: section "Arquivos" with **"Os arquivos que este Bot criar aparecem aqui."**

## Tab "Computador"

- Section **"Computador dos Bots"**: `ComputerPanel` (§10) + caption **"Um Linux só dos Bots. Lá eles trabalham livres; o que sai dele passa por você."**
- Section **"Comandos no seu Mac"**: menu picker of modes + detail. Calls `loadLocalExecution()` on appear.

## AvatarEditor popover

- Tabs (sm buttons; the selected one is secondary): **"Mascote" | "Sortear" | "Foto"**.
- **"Padrão"** (ghost; tooltip "Volta ao mascote com que o Bot nasceu") → seed `m:{hashShape(bot.id)}:{hashHue(bot.id)}`.
- **Mascote** tab:
  - "Personagens" row: Bix (40 pt + label).
  - 6-column grid of 12 shapes (30 pt): Bola, Quadradinho, Pílula, Gota, Feijão, Fantasma, Gato, Antena, Hexágono, Flor, Estrela, Losango. Click → `setAvatarSeed("m:{shape}:{hue}")`, which also clears the photo.
  - 6-column grid of 12 colour circles (22 pt). The selected shape/colour gets a ring.
- **Sortear** tab: 8 random mascots (44 pt, blinking) in a 4-column grid; click to pick; **"Sortear de novo"** (dice) re-rolls with spring animation.
- **Foto** tab:
  - **"Escolher foto…"** → open panel (images; message "Escolha uma foto para {name}", prompt "Usar foto"). The image is centre-cropped square, resized to 256 px PNG, stored as a data URL in `bots.avatar_url`.
  - **"Remover foto"** when a photo exists.

---

# 6. Right panel: Group panel

**Files:** `BotMac/Sources/Groups.swift` (`GroupPanel`), `GroupEditor.swift` (`GroupNameField`, `GroupMembers`)

- `GroupAvatar` (56), group title (title text, centred), **"Você e {n} Bots"**.
- **"Nome"**: text field, placeholder = the default name (members' names). Height 36, surface, radius 10, focus border. A **"Salvar"** button appears when the text differs; Return also saves → `renameGroup` (RPC `rename_group`; empty = default name; max 80).
- **"Membros"**, "{n} de 6":
  - Rows (min height 48, surface, radius 10): avatar 28 (working state), name, description or **"Sem função definida"**.
  - Click → open that bot's direct chat.
  - `minus.circle` removes (disabled at 2; tooltip "Um grupo precisa de pelo menos 2 Bots" / "Tirar {name} do grupo") → RPC `remove_group_member`.
  - **"Adicionar Bot"** menu (secondary sm) of non-member, non-hidden bots; disabled at 6 → RPC `add_group_member`.
- Footer caption: **"Sem @menção, todos recebem a mensagem. Os Bots se chamam por @Nome quando precisam um do outro, e o que é dito aqui fica no grupo."**

---

# 7. Right panel: Thread (Tópico)

**File:** `BotMac/Sources/ThreadPanel.swift`, type `ThreadPanel`

- Header (height 48): **"Tópico"** + `IconButton xmark "Fechar tópico"` → `openThreadMessageId = nil`. Divider below.
- Parent message (with bot name, no avatar).
- "{1 resposta | n respostas}" + a rule.
- Replies, where `threadParentId == parent.id`.
- `TypingIndicator("Trabalhando…")` if a run is active and the last reply is from the user.
- Auto-scrolls to the end.
- Composer without "+", placeholder **"Responder no tópico"** → `sendInThread`: `send_message` with payload `{thread_parent_id}`.

---

# 8. Connectors: "Conectar apps"

**Files:** `BotMac/Sources/Connectors.swift`, `ConnectorCatalog.swift`, `ConnectorCardView.swift`, `AppLogo.swift`, `McpOAuth.swift`, `GoogleSignIn.swift`

## ConnectorsSheet (OverlaySheet 780×820, padding 20 horizontal / 16 top)

- Title **"Conectar apps"** (right padding 44 for the X).
- Search field (height 34, surface, radius 10), placeholder **"Buscar apps"**; filters name/blurb.
- Horizontal category capsules (height 28; selected = text background / bg text):
  - "Todos"
  - "Conectados {count}" (only when you have connectors)
  - "Código", "Produtividade", "Pesquisa", "Comunicação", "Design", "Dados", "Finanças", "Vendas"
- Catalog: for each category with matches, a section title + a 2-column grid of **AppTile**s:
  - Height 68, surface (surface2 on hover), radius 14.
  - `AppLogo` 36 + name (small semibold) + blurb (caption, 2 lines).
  - Right side: green check if already added, else a secondary button **"Adicionar"**, or **"Conectar"** for OAuth/login items.
- No matches: **"Nenhum app com esse nome."**
- Section **"Outro app"**: tile "Servidor MCP próprio" — "Qualquer app com um servidor MCP: o endereço ou o comando." → CustomConnectorSheet.
- Footer caption: **"Os tokens ficam só neste Mac, num arquivo que só a sua conta lê. Conectores funcionam com o motor Claude Code."**
- If opened via `connectorToAdd`, it jumps straight to that app's add sheet (or the Google sheet).
- When the last connector is removed while on Conectados, it switches back to "Todos".

**Catalog data** (port verbatim from `ConnectorCatalog.swift`)
- ~50 entries. Each has: id, name, category, blurb, SF symbol, config, approval, tokenLabel/tokenHelp, urlLabel, kind ("mcp" / "oauth"), bundled skills (slug, name, whenToUse, numbered instructions).
- IDs: google (oauth), composio, context7, github, notion (login), brave-search (stdio npx), linear, sentry, stripe, revenuecat, supabase, cloudflare, cloudflare-docs, huggingface, zapier, exa, deepwiki, microsoft-learn, aws-knowledge, airtable, figma, playwright (stdio), shopify-dev (stdio), firecrawl, perplexity, tavily, google-maps, mercado-pago, mercado-livre, intercom, monday, apify, canva, atlassian, todoist, clickup, miro, calendly, gitlab, netlify, webflow, wix, paypal.
- Config shapes:
  - HTTP: `{transport:"http", url, secret?:{as:"header", name, prefix} | {as:"query", name} | {as:"oauth", scopes?}}`
  - stdio: `{transport:"stdio", command:"npx", args:[…], secret?:{as:"env", name}}`
- Logo domains are listed in `CatalogConnector.domains` (AppLogo.swift).

**AppLogo**
- Fetches `https://{domain}/apple-touch-icon.png`, then `https://www.google.com/s2/favicons?domain={d}&sz=128`, keeping the larger (stops at ≥96 px).
- Google products use fixed gstatic URLs.
- Cached on disk in `Caches/BotsLogos/{domain}.png`; failures are retried after 5 minutes.
- Fallback: SF symbol on a surface2 tile. Corner radius = 24% of size.

## Conectados tab (`ConnectedRow`, inside a surface card with dividers)

- `AppLogo` 32, name, status line:
  - "Desligado"
  - "Ligado" / "Falta entrar com a conta" (oauth)
  - "Falta entrar na conta" (login without a token)
  - "Falta o token" (warning colour)
  - "Ligado · pede aprovação" / "Ligado · pergunta só o que muda" / "Ligado · usa sem perguntar"
- Chevron toggles details. Switch "Ligado" → `connectors.status` connected / disabled.
- Details auto-open when a token is missing:
  - OAuth (Google): "Conta: {email ?? conectada}" / "Falta entrar com a conta", button "Entrar de novo" / "Entrar com Google" → GoogleConnectSheet. Caption "Ler e salvar rascunhos não pede aprovação; criar eventos na Agenda pede."
  - Others: "Aprovação" picker (ask / auto / free) → `connectors.approval`.
  - Login (MCP OAuth): "Conta conectada neste Mac" / "Falta entrar na conta", button "Entrar de novo" / "Entrar" / "Esperando…" → `McpOAuth.signIn`, save tokens JSON to secrets.
  - Token: secure field "Trocar o token" / "Cole o token aqui" + "Trocar" / "Salvar" → `ConnectorSecrets.save`.
  - **"Remover"** (ghost destructive) → confirm "Remover {name}?" with message "Os Bots deixam de usar esse app, e o token sai deste Mac." → `removeConnector` (deletes the secret + DB row).

## AddConnectorSheet (native sheet, 440)

- "Adicionar {name}", blurb.
- "Vem com a habilidade" / "as habilidades": list of "/slug name".
- If `urlLabel` (Composio): label + field placeholder "https://backend.composio.dev/v3/mcp/…" + "No painel do Composio: crie um servidor MCP com os apps que quiser e copie o endereço dele."
- If `tokenLabel`: label + secure field "Cole aqui" + link "Criar o token no site" (tokenHelp) + "Fica só neste Mac. Dá para colar depois, em Conectados."
- If login: "O navegador abre para você entrar na sua conta do {name} e autorizar. O acesso fica só neste Mac; dá para desligar ou remover quando quiser."
- Error text in danger colour.
- Checkbox **"Pedir minha aprovação antes de cada uso"** (default = catalog approval == "ask").
- Buttons:
  - "Cancelar"
  - Login: "Entrar no {name}" / "Esperando o login…" → MCP OAuth, then `addConnector(draft, secret: tokensJSON)`.
  - Otherwise: "Adicionar" (disabled if a URL is required and doesn't start with https://) → `addConnector(draft, secret: token)`.
- `addConnector` inserts into `connectors` and upserts bundled skills (onConflict `user_id,slug`, ignore duplicates). The secret is written locally to `connector-secrets.json` (0600) keyed by connector id.

## GoogleConnectSheet (520)

- **Simple mode** (used when the Edge Function `google-oauth` `{action:"config"}` returns a `client_id`):
  - "Conectar Google"
  - "Entre com a sua conta do Google e escolha o que os Bots podem usar. Dá para mudar ou desconectar depois."
  - Grouped form with toggles Gmail / Agenda / Drive:
    - Gmail: "Ler e buscar e-mails, salvar rascunhos (nunca envia)"
    - Agenda: "Ver eventos e criar eventos com a sua aprovação"
    - Drive: "Buscar e ler arquivos"
  - Link button "Usar meu próprio cliente do Google Cloud".
  - "Cancelar" / "Entrar com Google".
  - While working: spinner + "Termine o login no navegador…".
- **Advanced mode**:
  - Steps 1–3:
    1. "Crie um projeto e ative as APIs do Gmail, do Google Calendar e do Google Drive."
    2. "Na tela de consentimento, escolha Externo e publique o app (Em produção). Em teste, o login expira a cada 7 dias."
    3. "Em Credenciais, crie um ID do cliente OAuth do tipo App para computador e copie o ID e a chave secreta."
  - Link "Abrir o Google Cloud".
  - Fields "ID do cliente" (placeholder "…apps.googleusercontent.com"), "Chave secreta do cliente".
  - Service toggles; caption "O ID, a chave e o login ficam só neste Mac."
- **Flow** (`GoogleSignIn`): PKCE; loopback HTTP server on 127.0.0.1 with a random port; opens `accounts.google.com/o/oauth2/v2/auth`:
  - Scopes: openid, email + per service: gmail.readonly, gmail.compose, calendar.events, drive.readonly.
  - `access_type=offline`, `prompt=consent`.
  - Exchanges the code at `oauth2.googleapis.com/token`, or via the `google-oauth` function `{action:"exchange", code, code_verifier, redirect_uri}` in shared mode.
  - Gets the email from the OpenID userinfo endpoint.
  - The browser lands on a styled HTML page "Google conectado" / "Não deu certo" with a "Voltar ao Bots" link (`bots-app://`).
  - Credentials JSON `{client_id, client_secret, refresh_token, email, shared}` is stored as the connector secret.
  - Existing Google connector: update config `{services:[…]}` and enable it. New: `addConnector(name "Google", provider "google", catalogId "google", kind "oauth", approval "ask")`.
  - 300 s timeout → "O login demorou demais e foi cancelado. Tente de novo."

## CustomConnectorSheet (480)

- "Servidor MCP próprio".
- Grouped form:
  - "Nome" (placeholder "ex.: Linear")
  - Segmented "Endereço (HTTP)" | "Comando neste Mac"
  - HTTP: "Endereço" ("https://…/mcp"), "Cabeçalho do token" ("Authorization (opcional)")
  - Command: "Comando" ("npx -y pacote-do-servidor"), "Variável do token" ("ex.: API_KEY (opcional)")
  - "Token" secure field when a header/variable name is given
  - Toggle "Pedir minha aprovação antes de cada uso"
- Saves config:
  - HTTP: `{transport:"http", url, secret:{as:"header", name, prefix:"Bearer " when the name is "authorization"}}`
  - stdio: `{transport:"stdio", command, args, secret:{as:"env", name}}`
  - provider "custom".

## McpOAuth (login items)

- Discovery: `/.well-known/oauth-protected-resource[path]`, then authorization-server metadata (`oauth-authorization-server` / `openid-configuration`, several path variants).
- Dynamic client registration: POST `{client_name:"Bots", redirect_uris, grant_types, response_types:["code"], token_endpoint_auth_method:"none"}`.
- PKCE S256 with `state` and `resource` parameters; loopback `/callback`; 300 s wait.
- Tokens JSON: `{access_token, refresh_token, expires_at, token_endpoint, client_id, client_secret, resource}`.
- Error strings are in `McpOAuth.Failure`.

## ConnectorCardView (in chat, kind `connector_card`)

- Max width 380, surface, border.
- `AppLogo` 32 + name + "Conectado" / "App para conectar".
- Right side: check (accent ink) if connected; else primary **"Conectar"** → `connectorToAdd = catalog_id; showConnectors = true`.
- Body text (why the bot wants it).

---

# 9. Routines

**Files:** `BotMac/Sources/RoutineViews.swift`, `RoutineText.swift`

## RoutineList (Details → "Rotinas")

- Empty: **"Peça no chat o que fazer e quando. Por exemplo: “todo dia às 9h, resuma meus e-mails”."**
- One `RoutineCard` per routine.
- **"Adicionar rotina"** (`clock.arrow.circlepath`, secondary) → `saveDraft(directConv, "Configure uma rotina para ")` and select that chat.

## RoutineCard (surface2, radius 10, padding 8; opacity 0.75 when paused)

- Name (body semibold) + schedule line:
  - Cron → `RoutineText.describe`. Examples: "A cada N min", "Toda hora", "Toda hora, aos M min", "A cada N horas", "Todo dia às 9:00", "Dias úteis às 9:00", "Fins de semana às …", "Toda segunda às …", "Seg, qua e sex às …", "Todo dia 5 do mês às …". Anything else shows the raw cron.
  - GitHub: "Quando houver {PR aberto, …} em {repo}".
  - Slack: "No Slack: {mensagens novas, …}{ em #channel}{ com “kw”}".
- Switch (enabled) → `routines.enabled`; turning it on also sets `next_run_at = null`.
- Instructions (2 lines; tap to expand).
- Schedule routines: "Próxima: {hoje 9:00 | amanhã 9:00 | qua 15/10 9:00}" in the routine's timezone, or "Pausada".
- GitHub routines → **GitHubHookSetup**:
  - Text "No GitHub: Settings → Webhooks → Add webhook. Cole o endereço e o segredo, tipo application/json, e escolha os eventos."
  - Buttons "Copiar endereço" (`{supabaseURL}/functions/v1/github-hook?r={id}`), "Copiar segredo" (`hookSecret`), link "Abrir no GitHub" (`https://github.com/{repo}/settings/hooks/new`).
  - Event labels: pull_request.opened → "PR aberto", pull_request → "PRs", pull_request_review → "revisão de PR", issues.opened → "issue nova", issues → "issues", issue_comment → "comentário", push, release, workflow_run / check_run → "fim de um CI".
- Slack routines → **SlackHookSetup**:
  - Long instructions text (in the source).
  - "Copiar endereço" (`…/slack-hook?r={id}`), link "Abrir o Slack" (api.slack.com/apps).
  - Secure field "Signing Secret do app" / "Signing Secret salvo · cole outro para trocar" + "Salvar" (enabled at ≥16 chars) → routines `hook_secret` + `trigger_config.secret_set = true`; shows "Salvo".
  - Event labels: message → "mensagens novas", app_mention → "menções ao app", reaction_added → "reações".
- Buttons:
  - "Testar" / "Rodando…" (disabled while the latest run is queued or running) → inserts into `routine_runs` `{is_test: true, status: "queued", scheduled_for: now}`.
  - "Histórico" (disabled if empty) toggles up to 20 `RoutineRunRow`s: icon by status (done ✓ success, error ⚠ danger, skipped forward, else clock), time, "teste" tag, summary (2 lines).
  - Trash → confirm "Apagar a rotina “{name}”?" with message "Ela para de rodar. O que ela já fez continua no chat." → delete.

---

# 10. Computer (Bots' Linux VM) panel

**File:** `BotMac/Sources/ComputerScreen.swift`
**Types:** `ComputerModel`, `ComputerPanel`, `LiveScreen`. `ScreenViewer` is in BotKitUI/Panel.swift.

**ComputerModel**
- Phases: unknown, missing, asleep, waking, awake, failed(String).
- Status: `limactl list --json bots-computer` → "Running".
  - Not Running → asleep.
  - Running → awake if `GET http://127.0.0.1:47080/` returns 200, else waking.
- Polls every 4 s while the panel is visible.
- `wake()` → `limactl start bots-computer`; `sleep()` → `limactl stop` (then `stop -f`).
- `awake()`: wakes and waits up to 3 minutes.
- limactl location: `~/Library/Application Support/BotClone/lima/bin/limactl`, `/opt/homebrew/bin`, `/usr/local/bin`.
- VNC password: `~/BotComputer/vm-shared/vnc-password`. If missing, it generates 16 chars, writes the file (0600), and runs `sudo systemctl restart bots-vnc` in the VM.
- `takenOver` writes or removes the mark file `~/Library/Application Support/BotClone/takeover`; botd makes the bot wait while it exists.
- Restore point:
  - Save: stop the VM, copy `~/.lima/bots-computer/disk` (or `diffdisk`) → `disk.restore` (APFS clone), restart if it was on.
  - Restore: copy `disk.restore` → `disk.incoming`, then replace `disk`.
  - The restore date = file modification time.
  - `restoreWork` label while running.

**ComputerPanel**
- Screen by phase:
  - awake → `LiveScreen` (16:10, radius 10; border = accent 2 px when taken over) with a badge "Ao vivo" (`dot.radiowaves`) or "Você está no controle".
  - waking / unknown → `ScreenViewer` spinner.
  - asleep → moon icon + **"O computador está descansando"** + "Ligar".
  - missing → `desktopcomputer.trianglebadge.exclamationmark` + "O computador dos Bots ainda não foi criado neste Mac." + monospace `limactl create --name bots-computer vm/bots-computer.yaml`.
  - failed → error viewer ("Não deu para ver a tela") + reason.
- Controls (awake only):
  - "Assumir controle" / "Devolver ao Bot" (primary when taken over). Tooltips "Use mouse e teclado na tela do computador, por exemplo para entrar numa conta." / "Seu mouse e teclado param de ir para a tela."
  - Expand button (`arrow.up.left.and.arrow.down.right`, "Ampliar") → native sheet with the screen at min 960×600 + controls + "Fechar".
  - "Pôr para dormir".

**LiveScreen**
- WKWebView with a non-persistent store.
- Loads inline HTML with base URL `http://127.0.0.1:47080/`.
- Imports noVNC `./core/rfb.js` and connects `ws://127.0.0.1:47080/websockify` with the password injected as a JS string.
- `scaleViewport`; `viewOnly` = not interactive; reconnects after 1.5 s on disconnect.
- Overlay text "Conectando…" / "Reconectando…".
- `window.setViewOnly(v)` toggles interactivity; focuses the web view when interactive.
- **Windows:** Electron `<webview>` or iframe with the same page. The VM backend (Lima) has no Windows equivalent; you'd need WSL2/Hyper-V or a remote VM (see §19).

---

# 11. "Ensinar uma tarefa" (TeachStage) and takeover help

**File:** `BotMac/Sources/TaskRecorder.swift`, types `TaskRecorder`, `TeachStage`, `RecordButtonStyle`

**States**
- Phases: idle, preparing, ready, recording(since), saving, failed.
- Modes: teach, or help(reason) (from TakeoverRequest).
- Opening: wakes the VM (`computer.awake()`), sets `takenOver = true`, then ready.
- Wake failure messages: "O computador do Bot não ligou. Veja a aba Computador nos detalhes." (teach) / "O computador do Bot não ligou." (help).

**Recording**
- Inside the VM via `limactl shell`:
  - `systemd-run --unit=bots-lesson … ffmpeg -f x11grab -framerate 10 -video_size 1280x800 -i :1 -t 600 -c:v libx264 -preset ultrafast -crf 28 -pix_fmt yuv420p "/workspace/ensinos/Ensino yyyy-MM-dd HHhmm.mp4"`.
  - Maximum 10 minutes.
- Stop: `systemctl kill -s INT bots-lesson`, then wait until it exits.
- The file appears at `~/BotComputer/workspace/ensinos/…`.
- `finished = (conversationId, url)` makes the conversation attach it (attachment json `teach: "1"`).
- Start failure: "Não deu para começar a gravação no computador do Bot."
- Missing file: "A gravação não foi salva. Tente de novo."

**TeachStage overlay**
- Black 72% backdrop over the whole window.
- Top bar text:
  - failed: warning icon + reason
  - saving: "Salvando a gravação…"
  - recording: "Gravando m:ss. Faça a tarefa do seu jeito e pare quando terminar."
  - help mode: "O Bot pediu: {reason} Quando terminar, devolva o computador."
  - teach mode: "Faça a tarefa você mesmo enquanto grava. O Bot aprende os passos e consegue repeti-los sozinho depois."
- Top bar buttons:
  - help: "Devolver ao Bot" (primary, enabled when ready)
  - recording: red **"Parar gravação"** (⌘Return)
  - ready: red **"Iniciar gravação"** (`record.circle`)
  - ✕ "Fechar" / "Parar e fechar" (disabled while saving)
- Centre: interactive LiveScreen at 16:10. Border red 2 px while recording.
- Bottom pill (when ready or recording): "Você está no controle" + "Parar" / "Fechar" / "Devolver".

---

# 12. Settings (Ajustes)

**File:** `BotMac/Sources/SettingsView.swift`. Also `E2EViews.swift` (EncryptionSettings), `AccessViews.swift`, `PasswordSheet.swift`, `Profile.swift`.

**Shell**
- OverlaySheet 860×600.
- Left column 190 wide, sidebar background: `SideTab`s **Geral** (gearshape), **Computador** (desktopcomputer), **Uso** (chart.bar), **Conta** (person.crop.circle).
- 1 px divider.
- Scrolling content: page title (title semibold), padding 20 / 16. Scroll indicator starts 56 pt below the top.
- Opens on `settingsPage` if it's set.

## Geral

- **"Versão"** → `UpdateRow`:
  - Title "Bots {version}".
  - Detail:
    - "Procurando…"
    - "Você está na versão mais nova."
    - "Baixando a versão nova… N%"
    - "A versão {v} está pronta: o Bots reinicia para instalar."
    - the error
    - default: "O Bots procura versões novas sozinho e avisa quando uma estiver pronta."
  - Button "Procurar atualizações" / "Procurando…" / "Baixando… N%" / "Atualizar agora".
- **"Privacidade"** → EncryptionSettings (§15).
- **"Aparência"**:
  - "Tema": Seguir o sistema / Claro / Escuro (UserDefaults `appearance` = system | light | dark).
  - "Destaque", detail "Na conversa com um Bot, os botões e as suas mensagens ficam na cor dele.": Cor do Bot / Azul (`accentFromBot`).
- **"Bots"**: "Pausar todos os Bots", detail toggles between "Pausados: nada novo começa, nem rotinas. O que você mandar fica na fila." and "Para tudo de uma vez: nenhuma tarefa nova, nenhuma rotina, até você retomar."; switch → `setBotsPaused`.
- **"Sistema"**:
  - "Microfone", detail "Para ditar mensagens e para as chamadas com os Bots.": "Padrão do sistema" + input devices (UserDefaults `microphoneUID`).
  - "Notificações", detail "Avisos quando um Bot termina, pergunta algo ou precisa da sua aprovação.": button "Abrir ajustes do Mac" → `x-apple.systempreferences:com.apple.Notifications-Settings.extension` (Windows: `ms-settings:notifications`).
  - "Apresentação", detail "Os 4 passos da primeira abertura.": "Ver de novo" → `tourDone = false`.

## Computador

- **"Seu Mac"**: "Comandos no seu Mac" `ChoiceMenu` of modes; detail = `localExecutionDetail`:
  - always_ask → "Sempre perguntar": "Cada comando no seu Mac pede sua aprovação num card."
  - auto_review → "Decidir por mim": "O Bot decide: o que não muda nada (ler, listar, buscar, ver dados dos seus apps) ele faz sozinho; o que cria, muda, apaga ou envia pede sua aprovação."
  - allow_all → "Permitir tudo": "Tudo roda sem perguntar, comandos e ações nos seus apps. Só o que é perigoso de verdade (apagar o disco, sudo) continua bloqueado."
  - off → "Desligado": "Os Bots não rodam nada no seu Mac; trabalham só no computador deles."
  - Saved to `user_settings.local_execution`.
- **"Suas regras para o “Decidir por mim”"**:
  - "Em palavras": text editor (min height 70) with placeholder "ex.: Pode rodar os testes e instalar pacotes do projeto. Nunca apagar arquivos nem mexer fora da pasta do projeto."
  - Caption "Quando nenhuma regra abaixo decide, um modelo rápido lê o que você escreveu: roda só o que estiver claramente permitido; o resto pergunta."
  - "Salvar" (enabled when changed).
  - Rule lists "Rodam sem perguntar" (placeholder "ex.: npm test") and "Sempre perguntam" (placeholder "ex.: git push"):
    - Monospace rows (height 28, surface2) with a minus button.
    - Add field + "Adicionar".
  - Footnote: "Nas listas, cada regra é o começo de um comando. “Sempre perguntam” vence tudo. Uma regra para rodar vale só para um comando simples: nada encadeado com ; | && nem redirecionado." or, when the mode isn't auto_review, "As regras valem quando “Comandos no seu Mac” está em Decidir por mim."
  - Saved as `user_settings.auto_review_rules` `{allow[], ask[], policy}`. Cleaning: trim, dedupe, max 120 chars per rule, policy max 2000.
- **"Computador dos Bots"**:
  - "Estado": "…" / "Não instalado" / "Dormindo" / "Ligando…" / "Ligado" / error. Button "Pôr para dormir" or "Ligar".
  - "Ponto de restauração": "Salvo {relative}. Restaurar volta o computador a esse estado." or "Nenhum ainda. Salve um quando o computador estiver do jeito que você quer."
    - Buttons "Salvar" (secondary) and "Restaurar" (danger; disabled without a point).
    - Both disabled while working, when missing, or when any run is running / waiting_user ("Um Bot está trabalhando agora. Espere ele terminar para salvar ou restaurar.").
    - Progress text or result: "Estado salvo." / "Não deu para salvar." / "Computador restaurado." / "Não deu para restaurar."
  - Confirm save: "Salvar o estado atual do computador?" — "O computador para por alguns segundos. Se já houver um ponto salvo, ele é substituído."
  - Confirm restore: "Restaurar o computador?" — "Volta ao estado salvo: o que foi instalado, os logins e as mudanças desde então somem do computador dos Bots. Seus arquivos na pasta de trabalho continuam."

## Uso

- Three stat cards (26 pt number):
  - "{n} tarefas nos últimos 30 dias"
  - "{n} com erro"
  - "{enabled} rotinas ligadas, de {total}"
- **"Por Bot"**: rows "Name — N tarefa(s)" (deleted bots show "Bot apagado"); empty → "Nenhuma tarefa ainda".
- **"Este Mac"**: "Preparar este Mac" — "Agente, cérebro, computador dos Bots, voz e notificações: o que falta, com um botão para cada." Button "Abrir" → close settings, `showSetup = true`.
- **"Motores disponíveis"**:
  - Each ready engine: label → "No seu Mac" (cli) / "Local, grátis" (local) / "API".
  - Codex not ready: "Entre com sua conta do ChatGPT. Abre o Terminal; o login termina no navegador." + "Entrar no Codex" → writes `Entrar no Codex.command` to temp (`CODEX_HOME=~/Library/Application Support/BotClone/codex codex login`) and opens it.
  - Other not-ready engines: setup text + "Falta configurar".
  - No engines: "O agente deste Mac está desligado".
  - Footer "O custo de cada motor fica na conta dele (Claude, xAI…). Os modelos locais não custam nada."

## Conta

- Without a cloud account: "Este Mac usa os Bots sem conta na nuvem."
- **Admins** get **"Pedidos de acesso ({n})"** → `AccessRequestsList`:
  - Empty: "Ninguém esperando. Quando alguém criar uma conta, aparece aqui para você aprovar."
  - Rows: name or email; "email · pediu {relative}" or "recusado".
  - "Recusar" (ghost, hidden if already denied) / "Aprovar" (primary) → `access` table update `status`, `decided_at`.
- **"Conta"**:
  - `PersonAvatar` 40, name, email.
  - "Editar perfil" → `ProfileEditSheet`; "Sair" → confirm "Sair deste Mac?" → `signOut` (local scope).
  - Row "Senha" — "Para entrar em outros aparelhos sem esperar o e-mail." + "Definir senha" → `PasswordSheet`.
- Note: "Sair vale só para este Mac: o iPhone e o agente continuam conectados."
- **"Seus dados"**: "Exportar tudo", detail = "Todas as conversas em Markdown, seus Bots (função, memórias, habilidades, rotinas) e os arquivos, numa pasta." (or the result note). Button "Exportar…" / "Exportando…":
  - Folder picker (prompt "Exportar aqui", message "Escolha onde criar a pasta com tudo", default ~/Documents).
  - `exportAll` creates "Bots YYYY-MM-DD[ n]/" containing:
    - `Conversas/*.md` (prefix "Grupo - " / "Entre Bots - ")
    - `Bots.md`
    - `Arquivos/{bot name or "Enviados por você"}/…` (copied locally, or downloaded from Storage)
    - `LEIA-ME.txt`
  - Then reveals the folder. Result note: "Pronto: {folder}, em {parent}." or "Não deu para exportar: …".
- **"Excluir"**: "Excluir minha conta" — "Seus Bots, conversas e arquivos na nuvem são apagados e não voltam." Button "Excluir" (danger) → confirm "Excluir sua conta?" → "Excluir conta e todos os dados" → RPC `delete_my_account` + sign-out. Confirm message mentions "Os arquivos em ~/BotComputer continuam neste Mac."

**PasswordSheet (380)**
- "Senha para outros aparelhos", "Com ela você entra no iPhone sem esperar e-mail. Use pelo menos 8 caracteres."
- Fields "Nova senha" / "Repita a senha"; mismatch → "As senhas não são iguais."
- "Cancelar" / "Definir senha" (≥8 characters and matching) → `auth.update(password)`.
- Success: "Senha definida. No iPhone, toque em \"Entrar com senha\"." + "Fechar".

**ProfileEditSheet (380)**
- "Seu perfil", `ProfileFields`, "Cancelar" / "Salvar" (name non-empty and changed) → `saveProfile`.

---

# 13. Voice call

**File:** `BotMac/Sources/Call.swift`, types `CallSession`, `CallBar`, `CallScreen`, `CallSettings`, `CallButton`, `CallChime`. `CallOrb` and `CallWaveform` are in BotKitUI.

**Start**
- `startCall(convId)` (composer waveform button, direct chats only).
- Warms the voice (Realtime `voice:{uid}` httpSend "warm" `{voice}`).
- Asks for speech recognition + microphone permission.
- Then plays the connect chime (two notes G5 → D6, synthesized WAV) and starts listening.

**Turn-taking**
- Live speech-to-text (pt-BR / auto, on-device when possible) with partial results.
- End of turn after a pause:
  - Short 1.0 s / Normal 1.5 s / Long 2.8 s.
  - ×1.7 if the text ends with "," or "…", or with an "unfinished" word (e, mas, então, tipo, que, pra, de, …, and, but, so, the…).
- On end of turn: `sendCallMessage` → `send_message` with payload `{voice_call: callId, voice, speed}`; phase thinking.
- Keeps listening while the bot thinks or talks.
</task_result>
</task>