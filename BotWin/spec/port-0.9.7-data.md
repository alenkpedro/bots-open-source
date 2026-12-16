# Port of the Mac 0.9.7 data layer (since 717b81b)

What the data layer of BotWin now offers, for the screens to build on. Everything is in
`src/renderer/lib/` unless it says otherwise. Store actions are imported from `store.ts`, derived
lookups from `derive.ts` (pure functions of the state: `fn(useApp.getState(), …)` or inside
`useApp(useShallow(s => fn(s, …)))`).

No Supabase migration was added since 717b81b. Teams (migration 0031) already existed then, but
BotWin had never ported them, so they are included here.

## Models (`models.ts`)

| New | Mac source |
|---|---|
| `ConversationRow.leader_bot_id`, `ConversationRow.team: TeamInfo` (`roles`, `about`, `rules`, `folder`) | Models.swift `Conversation`, `TeamInfo` (teams 0031, rules ec688f5, folders 7fb233e) |
| `isTeam(c)`, `isFolder(c)`, `isContainer(c)` | `Conversation.isTeam/isFolder/isContainer` |
| `TeamItemRow` (notes and tasks), `Snapshot.team_items`, `TableName` gets `"team_items"` | `TeamItem` |
| `isOnce(r)`, `isTrusted(r)` on routines (`trigger_config.once/trusted`) | `Routine.isOnce/isTrusted` (0867754, `setRoutineTrusted`) |
| `ReviewRules.per_bot`, `ReviewRules.folders` | `ReviewRules.perBot/folders` (5c49088, c90a8d1) |
| `EngineInfo.models`, `EngineInfo.accounts` | `EngineInfo` |
| `ScreenFrame.none`, `ScreenFrame.clipboard` (type only, see "Not ported") | `ScreenFrame` |
| `UsageRow` | Usage.swift (21c967e) |
| `BrainChoice`, `parseBrain(raw)`, `brainRaw(choice)`: `engine#model~account\|reserve` | `BrainChoice` with `reserve` (e2c9edf) |
| `pausedBy(m)`, `isLoginCard(m)`, `draftOpens(m) → "Discord" \| "Slack" \| "WhatsApp" \| "Teams" \| "navegador" \| null` | be9b45e, a5a8cc0, 4b2ba97 |

`e2e.ts` also seals `conversations.team` (JSON) and `team_items.title/body`, as E2E.swift and botd do.

## Database (`db.ts`)

| Method | Notes |
|---|---|
| `detectTeams()`, `hasTeams` | Checks for `team_items` once before the change stream opens; the snapshot and Realtime include the table only if it exists. |
| `health()` | Newest host row first (`order last_seen_at desc nulls last limit 1`), so an old computer's row doesn't hide the live one. |
| `setEngine(botId, engine)` | Reads the saved value back. Throws `BrainNotSaved` with the Mac's sentences when no row changed or the server kept a different value. |
| `send(conv, body, clientId, payload, to?)` | `to` replaces the @-mention list (a team's recipients). |
| `importBot` | The description limit is now 20 000 (7a84447). |
| `setTeam(convId, leader, team)` · `saveTeamItem(item, isNew)` · `deleteTeamItem(id)` | Same columns as SupabaseStore. |
| `usage(since)` | `runs` rows with tokens and cost, up to 10 000. |
| `createRoutine(botId, item)` · `setRoutineConfig(id, cfg)` | Imported routines, and "Permitir sempre nesta rotina". |
| `setSkillOwner(id, botId \| null)` | Skill library (df4e077). |
| `sendLogin(messageId, values \| null)` | Sign-in card answer over the private `secrets:<uid>` broadcast channel ("login" event, nonce, waits for "saved"/"failed", 15 s). Values are sealed when encryption is on. |

## Store state (`useApp`)

| Field | Serves |
|---|---|
| `teamItems: Record<id, TeamItemRow>` | teams: the board and the notes |
| `usageRows: UsageRow[]` | Uso por Bot (21c967e), filled by `loadUsage()` |
| `outbox: Record<convId, string[]>` | "Mandar quando terminar" (e4af08b) |
| `listOrder: "recent" \| "alphabetical" \| "hierarchy"`, `LIST_ORDERS` labels | Ordem da lista (0e784bb), saved as a pref |
| `showModelLogo: boolean` | the brain logo in the list (7a84447), pref |
| `focusFolder: string \| null` | "Focar nesta pasta", pref |
| `quoteRequest: QuoteRequest \| null` | "Citar" from a message's menu |
| `newGroupLeader`, `newGroupFolder`, `showNewFolder`, `newFolderWith`, `showBrainForMany`, `showNewBot`, `newBotFolder` | the windows AppModel opens (Liderar uma equipe…, Nova mesa, Nova pasta, Mudar o cérebro de vários Bots, Novo Bot). `closeOverlays()` clears them. |

Prefs (`prefs.ts`) gained `listOrder`, `showModelLogo`, `focusFolder` and `lastConversation`.

## Store actions (`store.ts`)

**Connection and landing**
- `connect(quiet = false)`: shows "Conectando…" again, except a quiet reconnect (`app:resume`) with data already on screen.
- `select(id)` remembers the chat. At launch, `autoSelect` lands on the chat you had open last (a56c06a).

**Brains** (9ffcf21, e2c9edf)
- `setEngine(botId, engine)`: optimistic. If the save fails, it goes back to the old value and sets `lastError`.
- `brainWith(bot, engine, change)`: changes one part of the brain and keeps the reserve.
- `setReserve(bot, reserve | null)`
- `setEngineForMany(botIds, brain | null)`: each Bot keeps its own reserve.
- `defaultBrain(s?)`
- `botOf(chat)`
- `setBrainOfChat(chat, brain)`

**Making and importing Bots** (c2b7bb1, a56c06a)
- `createBots(drafts: NewBotDraft[]) → (string | null)[]`. Use `newBotDraft()` to make a draft.
- `importTemplate(t, brain?)`
- `importTemplates(files: {name, text}[], brain?) → {ok, failed, lastChat}`

**Groups, teams, folders**
- `GROUP_LIMITS.max` is now 50 (5f93218).
- `createGroup(botIds, {title?, leader?, roles?})`: with a leader, it's a team from the start.
- `deleteGroup(id)`: also deletes teams and folders.
- `setTeam(c, leader | null, roles, about)`: rules and the folder mark stay.
- `setGroupRules(c, text)`
- `addTeamItem(convId, kind, title, body?, assignee?)` · `updateTeamItem(item)` · `deleteTeamItem(item)`
- `createFolder(name, botIds)` · `moveToFolder(botId, folderId)` · `removeFromFolder(botId, folderId)`: a Bot lives in one folder.
- `setFocusFolder(id | null)`

**Sending**
- `send(conv, text, attachments?, replyTo?, excerpt?)`:
  - In a team it uses `teamRecipients` (cb8efbf, 69dc457).
  - `replyTo` is now sent as the message id in `payload.reply_to`, as the Mac and botd expect, with `payload.reply_excerpt` for "Citar". BotWin used to send `{id, author, text}`, which botd's triage and the Mac could not read.
  - `derive.replyQuoteOf` reads both formats. `screens/conversation/Message.tsx` uses it (a one-line change).
- `sendLater(text, conv)` · `cancelLater(conv, index)`: flushed whenever a run changes, once no Bot there is running or queued.
- `requestQuote(m, excerpt?)` · `clearQuoteRequest()`

**Cards**
- `decideDraft(m, DraftStatus)` now also accepts `"send_requested"`.
- `sendDraft(m, body)` (0850b05, 9c18f79): with `payload.send_via`, botd sends it; otherwise a mailto link opens.
- `copyDraft(m, body)`: copies the text, and opens `payload.open` if there is one (4b2ba97).
- `alwaysRuleFor(a) → {rule, label, explains} | null` · `alwaysAllow(a)`: adds `per_bot[botId]` (prefix, `exact:<cmd>`, `tool:<name>`) or `folders`, then allows the card (5c49088, 4340c4f, c90a8d1). Windows paths are handled, and the home folder and drive roots are never offered.
- `answerLogin(m, values | null)` (a5a8cc0)
- `routineOffer(m) → {routine, label, explains} | null` · `setRoutineTrusted(r, on)`

**Routines, skills, memories, connectors**
- `importRoutines(text, botId) → count`: throws `RoutineImportError` with the Mac's sentences. The template is `ROUTINE_TEMPLATE` / `ROUTINE_TEMPLATE_NAME` in `routineImport.ts`; save it with `native.files.saveAs` (753cb5e).
- `setSkillOwner(skill, botId | null)` (df4e077)
- `editMemory(m, text)` · `teachAllBots(text)` (aee7458): written to the main Bot's memory.
- `offFor(c)` · `botUses(c, botId)` · `setBotUses(c, botId, on)`: per-Bot connector use (`config.off_for`). This was already on the Mac at 717b81b but missing on Windows.

**Settings and usage**
- `setListOrder(o)` · `setShowModelLogo(v)`
- `setReviewRules` now keeps `per_bot` and `folders`.
- `loadUsage(force?)`: last 7 days, at most once a minute.

**Saved versions** (7ee1531; main: `src/main/features/backups.ts`, files in `<data folder>/Versões/<bot>/`)
- `saveBotVersions()`: called every 30 s with the health poll. It saves only when a Bot's template changed, and keeps the last 30.
- `botVersions(botId) → BotVersion[]`, newest first.
- `botVersionsFolder(botId)`
- `restoreBotVersion(botId, v)`: restores the name, label and função. To get a version's skills, open it as a new Bot with `importTemplate(v.template)`.
- `BOT_VERSIONS_KEEP`

## Derived (`derive.ts`)

**List** (eeebb07, 0e784bb)
- `sidebar(s)` items gained `waiting` (Pede sua aprovação / Quer que você assuma o computador / Esperando sua resposta) and `conversation`.
- The preview shows "Pasta · N Bots" for folders, and what the Bot is doing while it works.
- Step and hidden messages are skipped.
- The list is sorted by `listOrder` (hierarchy: main Bot, teams, leaders, groups, others). Ties go by the
  Bot's `sort_order` (0 for all until something sets it; in hierarchy it comes before the name), then the
  older chat, so rows never swap places between renders.
- `members(s, c)` returns the Bots oldest first, like `AppModel.members`, whatever order `bot_ids` has
  (group titles, stacked avatars and `teamMembers` follow it). Tested in `test/order.test.ts`.

**Esperando você** (452e84d)
- `waitingForYou(s) → {message, kind, title}[]`
- `waitingChats(s)`: for a taskbar badge.
- `resolvedRecently(s)`: "Resolvidos nas últimas 24 h", up to 30.

**Teams and folders** (a4953cc, 7fb233e, cb8efbf)
- `primaryBot(s)`, `nestedBotIds(s)`, `folders(s)`, `folderOf(s, botId)`, `teamHolding(s, c)`
- `sidebarTop(s)`: the top level of the list, honouring "Focar nesta pasta".
- `teamGroups(s, team)`, `memberItem(s, botId)`, `teamUnread(s, c)`, `teamWaiting(s, c)`
- `teamAddressee(s, conv)`, `teamRecipients(s, conv, body)`
- `composerPlaceholder(s, conv)`, `teamComposerHint(s, conv)`
- `teamMembers(s, c)`, `teamAvatar(s, c)`, `role(c, botId)`
- `teamItemsOf(s, conv, kind)`, `openTasks(s, conv)`
- `groupActivity(s, conv)` (c5e809a)
- `searchBots(s, q)` (20ef2bb)

**Brains**
- `engineOf(s, bot)`
- `modelBadge(s, bot)`
- `modelLogo(s, bot) → {domain, name} | null`

**Reactions and quotes** (74471a8)
- `botReactionGroups(s, m, except?)`, `reactionGroups(s, m)`
- `quoteOf(s, m)`, `replyQuoteOf(s, m)`

**Backstage** (ea599de, d5697b3)
- `isAutoApproval(s, m)`, `isBackstage(s, m)`, `isLiveSteps(s, m)`, `liveSteps(s, run, conv)`
- `activity(s, run, conv)`, `isMakingPicture(s, run)`
- `answering(s, m)`
- `notifiable(s, m)`: approvals are announced only while they are pending (f8da862). This is for `screens/onboarding/Services.tsx`, which doesn't use it yet.

**Memories and usage**
- `memoriesByBot(s)`
- `usageOf(s, botId | null, since)`, `usageByBot(s)`
- `usage.ts`: `usageLabel`, `formatTokens`, `formatMoney`, `usageToday`, `usageWeek`, `USAGE_NOTE`

**Approval cards**
- `pausedRule(m) → {kind, rule}`

**Pure rules** (`rules.ts`, tested): `searchKey`, `forEveryone`, `alwaysRule`, `ACTIVITY`, `activityPhrase`, `pickFor`, `lowerFirst`.

**Export** (`export.ts`, c0b9c63): `markdown(conv, diagnosis?)`, `markdownFile(conv, diagnosis?)` (the file name ends in " (diagnóstico)"), `diagnosisOf(conv)`.

## Not ported, and why

- **Menu bar panel (MenuBarPanel.swift), Dock badge.** These are macOS-only. On Windows the equivalent is the tray icon and an overlay badge on the taskbar (`BrowserWindow.setOverlayIcon`), fed by `waitingForYou` / `waitingChats`. This is UI and main-process work, still to do.
- **Browser logins (BrowserLogins.swift).** These read the cookies of Chrome, Arc, Brave, Edge, Firefox and Safari on the Mac (with a Keychain key) and copy them into the Bots' computer browser over CDP. On Windows, Chromium cookies are protected with DPAPI plus the `Local State` key, and Firefox's are plain SQLite. This would need a native piece in main (DPAPI, SQLite) and a CDP bridge to the computer. Not built.
- **Discord app links.** The Mac opens `discord://` only after checking that the app is installed (`NSWorkspace`). `copyDraft` on Windows opens the https link instead, and the browser hands it to the Discord app if it is installed.
- **Screen relay changes** (`ScreenFrame.none` / `clipboard`, no "watch" broadcast). BotWin's computer screen is local (`main/features/computer.ts`), not the Supabase `screen:` channel, so only the types were added.
- **`groupActivity` screen names.** The Mac adds "(tela N)" from ComputerModel. That part was left out on Windows.
- **SessionStorage.swift.** It only affects iOS/macOS file protection and the Keychain. supabase-js on Electron keeps its session in localStorage, so nothing was needed.
- **Demo data, Notifier sound rules, ↑ history in the composer, message time inside the bubble, and the other view changes.** These are UI only and need no new data.
- **`update_team`, `retire_bot`, `delete_team`, `edit_bots`.** These are botd tools that the Bots call. The app only sees their effects through Realtime, so no client code was needed.
