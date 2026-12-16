# Port of the Mac 1.2 data layer (since 0.9.7, b985673)

What the data layer of BotWin now offers, for the screens to build on. Everything is in `src/renderer/lib/`
unless it says otherwise. Store actions are imported from `store.ts`; derived lookups from `derive.ts` are pure
functions of the state (`fn(useApp.getState(), …)` or inside `useDerived(s => fn(s, …))`). Pure modules with
no state: `groups.ts`, `pages.ts`, `bulk.ts`, `mydata.ts`, `roles.ts`, `theme.ts`, `rules.ts`, `text.ts`.
Tests: `test/port-12.test.ts` (same vectors as `BotMac/Tests` and `BotKitUI/Tests` where they exist).

Migrations this reads (none was applied by this port): 39 folders, 40 features + bot pause, 41 webhook routines,
42/45 Bots na nuvem, 42 watch routines, 43 feedback picture, 47 pages, 49 groups with colleagues, 52 group photos,
53 guest Bots, 56 message routines, 57 direct mode. 54 (moderators) and 55 (auto approval) are server and admin
panel only: nothing app-side.

Strings shown to the user are the Mac's, in Portuguese, with `HOST` ("PC") where the Mac says "Mac".

## Encryption (`e2e.ts`; Mac: E2E.swift, botd e2e.ts)

Byte-compatible with the Mac, the iPhone and botd (tested with BotMacTests' vectors).

| New | Notes |
|---|---|
| `GROUP_PREFIX = "g1:"`, `type GroupKey = { id; key: E2EKey }` | A shared group's text is `g1:<key id>:` + the same AES-GCM box. |
| `groupKeyId(raw) → Promise<string>` | First 16 hex of SHA-256(key). |
| `addGroupKey(raw) → Promise<GroupKey>` · `groupKey(id)` · `forgetGroupKeys()` | The ring of group keys this device holds. `open`/`openRow`/`openBytes` use it by themselves. |
| `seal(k, text, group?)` · `sealJSON(k, v, group?)` · `sealRow(k, table, row, group?)` · `sealBytes(k, bytes, group?)` | With `group`, its key and prefix. A text already sealed with that key stays; a text that only *starts* with `e1:` is now sealed (it used to go out in the clear). |
| `openBytes` | Also reads `BOTSG1` + 16-letter id files. |
| `accountKeyPair(accountRaw) → { priv, publicKey (base64), publicRaw }` | X25519 from HKDF-SHA256(account, info "bots-x25519-v1"). |
| `sealGroupKey(groupRaw, recipientPublicB64) → string \| null` · `openGroupKey(accountRaw, sealed) → Uint8Array \| null` | ephemeral‖nonce‖ciphertext‖tag; HKDF salt eph‖recipient, info "bots-group-key-v1". The app only opens keys (the owner's botd seals them to members); `sealGroupKey` is there for completeness and tests. |
| `FIELDS.pages`, `FIELDS.page_versions` | `title`, `html`, `note` sealed. |

## Models (`models.ts`; Mac: Models.swift, DataStore.swift)

| New | Mac source |
|---|---|
| `BotRow.paused` | `Bot.paused` (migration 40) |
| `isTeam(c)` now **every group that isn't a folder** (groups and teams are one thing, "Equipe"); `isLed(c)` a team with a leader; `isContainer(c)` = `isLed \|\| isFolder`; `isFolder` no longer needs "no leader" | `Conversation.isTeam/isLed/isContainer` |
| `MessageRow.author_user_id` | who wrote it in a group with colleagues (49) |
| `answersQuestion(m)` also true for `payload.card_answer` | a tap on a card's button isn't shown as your message |
| `ApprovalRow.owner_only` | only the group's owner decides it |
| `RoutineRow.trigger` gains `email`, `calendar`, `drive`, `notion`, `message`, `webhook`; `isEmail`, `isCalendar`, `isDrive`, `isNotion`, `isMessageTrigger`, `isWebhook`, `emailWhen(r)`, `messageWhen(r)`, `watchWhen(r) → string \| null`, `watchNote(r)`, `watchSymbol(r)` (SF Symbol name), `watchProblem(r)`, `webhookWhen(r)` | `Routine.watchWhen/watchNote/messageWhen/webhookWhen…` |
| `Snapshot.groups`, `Snapshot.me` | |
| `EngineInfo.update: { current, latest }`, `type EngineModel` (`efforts?`), `splitEffort("model:level")`, `effortLabel(level)`, `engineLogoDomain(e)` | `EngineInfo.update/logoDomain`, `EngineModel.split/effortLabel` |
| `TableName` gains `"pages"` and `"groups"` (not a table: a group changed) | |
| `ScreenFrame.together/stats/asleep/full/error`, `ComputerStats`, `statsLine(s)`, `parseStats(out)`, `STATS_COMMAND` | `ScreenFrame`, `ComputerStats` (types and pure parsing; see Not ported) |
| `CallChunk.turn`; `CallMessage` | `CallChunk`, `CallMessage` |
| `ReviewRules.muted_bots`, `direct_orders`, `ask_own` | `ReviewRules.muted/directOrders/askOwn` |
| `BotTemplate.model` | `BotTemplate.model` (portable brain) |
| `UserSettingsRow.cloud_standby`, `direct_mode` | |
| `PageRow`, `PageVersionRow` | `Page`, `PageVersionRow` |
| `CardRows`, `NewBotIds`, `KeyEntry`, `PaymentInfo` (+ `DEFAULT_PAYMENTS`), `OnePasswordInfo`, `Announcement` | DataStore.swift, KeysList.Key, SupabaseStore.Announcement |

## Database (`db.ts`; Mac: SupabaseStore.swift)

Reading and the change stream:

| Method | Notes |
|---|---|
| `snapshot()` | Loads the groups first (their keys open what follows), then every table at once: the newest **250** messages (`Db.openingMessages`) plus the newest of others' groups you're in, and the newest **1000** questions, approvals and files (`Db.cardRowsLimit`). Returns `groups` and `me`. |
| `recentMessages(start = 0, max = 2000)` | Pages of 250 by `user_id`, retried smaller on statement timeout; no duplicates. |
| `messages(conversationId, before: ISO \| null, limit)` | One chat's messages before a moment, newest first. |
| `botMessages(conversationId, afterISO)` | The Bots' messages after a moment, oldest first (≤ 20). |
| `cardRows(approvalIds, questionIds, fileIds) → CardRows` | By id, in chunks of 100. |
| `conversations(ids)` · `bots(ids)` | Only these rows again. |
| `health()` | The fresh host's row; with Bots na nuvem on, the awake cloud's; else the newest host. |
| `changes()` | Also follows `pages`, and `conversation_members`, `group_keys`, `group_settings` once they exist (emitted as `{ table: "groups" }`). |

Writes and calls:

| Method | Notes |
|---|---|
| `createBot(name?) → botId` | create_bot returns the **Bot**, not its chat (the store waits for its chat). |
| `createGroup(botIds, title?) → id` | Throws `Said` when the id didn't come back. |
| `createFolder(title, botIds) → id` · `removeFolderMember(convId, botId)` | `create_folder` / `remove_folder_member` (39), old way without it. |
| `setPaused(botId, paused)` | |
| `updateMessage(id, body \| null, payload, conversationId?)` | Pinning, editing, a card's state; sealed with the group's key in a shared group. |
| `send(conv, body, clientId, payload?, to?)` | Waits for a shared group's key (throws `Said(GROUP_KEY_MISSING)`), seals with it, `group_send` when you're a guest, puts `to` in `payload.to`, and computes `p_mentions` with the new `@` rule. |
| `sendAnswer(conv, body, clientId, card, replyTo?, to?)` | `payload.card_answer`. |
| `sendCall(m: CallMessage)` | A call turn (client_id = turn id) or the hang-up note (`call-end-<id>`, with `late`). The old `sendCallMessage` stays. |
| `callAudio(callId, onChunk, onUp?)` | Chunks may carry `opus` (base64) and `turn`; `onUp(bool)` follows the channel. |
| `warmVoice(voice, conversationId?)` · `previewVoice(voice, speed, text) → MP3 bytes` | |
| `addGroupMember` / `removeGroupMember` | Guest: `add_group_bots` / `remove_group_bot` (53); your shared group also removes a visiting Bot. |
| `upload(bytes \| { size, read(start, len) }, name, mime, conversationId?) → { stored, path, size }` | 250 MB / 1 GB video limits; files over 32 MB go in pieces (`<path>.parts-N/i`, each sealed, 3 tries); a shared group's files go to `groups/<conv>/<uid>/…` sealed with its key. |
| `download(storagePath)` | Puts pieces back together; `partsOf(path)` exported. |
| `addGroupFile(conv, name, mime, size, storagePath) → fileId` | `group_add_file` (a guest's attachment). |
| `markRead(conv)` | Guest: `group_mark_read`. |
| `answer(questionId, text, conversationId?)` · `decide(approvalId, approve, conversationId?)` | In a shared group: its key, `group_answer` / `group_decide`. |
| `duplicateBot` / `importBot` | Undo what was made when a step fails; `importBot` writes `model`, instructions up to 30 000, intro run last. Returns `NewBotIds`. |
| settings | `setSetting` is an **upsert** now. New: `cloudStandby()` / `setCloudStandby(on)`, `directMode()` / `setDirectMode(on)`. |
| `myFeatures()` · `suggestIdea(text, appVersion)` · `sendFeedback(text, logs, {appVersion, osVersion}, screenshot?) → pictureWent` · `reportInstall(appVersion, osVersion)` · `announcements()` · `downloadLink(file)` · `signInWithToken(tokenHash)` | Feedback goes with `device: null` and app_installs is refused (see Not ported). |

Private channel `secrets:<id>` (botd secret-relay.ts). `sendPrivate` now returns botd's answer, waits longer when
asked and reports `engine_progress`. All throw `Said` with the Mac's sentences ("O PC não respondeu…").

| Method | Event |
|---|---|
| `sendKey(messageId, value \| null)` | `key_put` (a key card's Guardar / Agora não) |
| `manageKeys("keys_list" \| "key_put" \| "key_delete", name?, value?) → KeyEntry[]` | Ajustes › Chaves |
| `manageLogins(event, host?, allowed?, password?) → raw list` | `logins_list/allow/password/delete` |
| `manageContact(changeJSON \| null) → raw contact` | `contact_get/set` |
| `checkFolders() → { folder: "ok" \| "pending" \| "denied" }` | `folders_check` |
| `managePayments(PaymentInfo \| null) → PaymentInfo` | `payments_get/set` |
| `manageOnePassword({ enabled, bots } \| null) → OnePasswordInfo` | `onepassword_get/set` |
| `updateEngine(engineId, progress?)` | `engine_update` (up to 330 s) |
| `previewVoice` | `voice_preview` |

Groups with colleagues: `me`, `hasGroups`, `groupOf(conv)`, `groupKey(conv)`, `isGuest(conv)`, `groups()`,
`loadGroups()` (publishes your public key to `user_keys`, opens your copies in `group_keys`, reads
`group_photos`), `forgetGroups()`, `shareGroup(conv, name)`, `createInvite(conv, hours) → code`,
`joinGroup(code, name) → conversationId`, `setMemberRole(conv, user, admin)`, `removeMember(conv, user)`,
`setGroupPermissions(conv, permissions)`.

Pages: `pages()` (no text, newest 300), `page(id)`, `pageVersions(pageId)` (≤ 50), `savePage(id, title | null,
html, baseVersion) → saved?` (false: the page moved on), `deletePage(id)`, `sendAboutPage(conv, body, clientId, pageId)`.

Presence (`presence:<id>`): `sayInUse(active?)`, `sayOpenScreen(botId)`, `sayRestScreen(botId)`,
`sayTyping(conv)`, `inUseElsewhere(cb) → unsubscribe`. `THIS_DEVICE = "windows"`. `class Said extends Error`.
`mentions` is re-exported from `rules.ts`.

## Store state (`useApp`)

| Field | Serves |
|---|---|
| `groups: Record<convId, GroupInfo>`, `me` | groups with colleagues |
| `joinOffer: code \| null` | "Entrar na equipe?" after an invite link |
| `pages`, `pageVersions`, `openPageId`, `pagesGone`, `pageConflicts` | living pages |
| `historyComplete: Record<convId, true>` | the chat's start is here (no "Carregar mais") |
| `outbox: Record<convId, Later[]>` (`Later = { id, text, tries }`) | **changed from string[]**: "Mandar quando terminar" (Ctrl+Enter) |
| `sendingFiles: Record<convId, n>`, `failedSends: Record<convId, FailedSend>` | "Enviando 2 arquivos…", "Não enviou" with Tentar de novo / Editar |
| `jumpRequest`, `editingMessageId`, `reasonFor`, `confirmAllowAll`, `importOffer`, `profileTab`, `autoWakeBot` | the conversation's and dialogs' requests |
| `cloudStandby`, `directMode`, `rulesUnread`, `features`, `announcement`, `usageLoading`, `usageFailure` | Ajustes |
| `hiddenEngineUpdates`, `updatedEngines`, `updatingEngines`, `engineDone`, `engineProgress`, `engineUpdateStarted` | engine update cards |
| `sectionOrder` | the list's sections, your order |
| `recoveryCodePending`, `offerEncryption` | encryption on by default |

Prefs (`prefs.ts`) gained `hiddenEngineUpdates`, `seenAnnouncements`, `sectionOrder`, `advancedMode`
(`"on" \| "off" \| null`), `e2eOffered`, `e2eCodePending`, `theme`, `font`.

## Store actions (`store.ts`)

**Connection and history** (AppModel.connect / backfill / loadEarlier)
- `connect()` loads groups before the stream, asks health and snapshot together, keeps the messages already loaded on a reconnect, then `loadPages()`, `backfill()`, `encryptByDefault()`, presence every 30 s, the install report and notices. The 30 s poll re-reads locked groups and unknown group Bots (every 30 s for 2 min, then every 10). Backoff up to 30 s with jitter.
- `backfill()`, `fillCards(messages)`, `loadHistory(conv)` (≥ 150), `loadEarlier(conv, count = 100) → boolean`, `mayHaveEarlier(conv)`.
- `select(id)` keeps the profile open from Bot to Bot, sets `autoWakeBot` on the Computador tab, `restLater` the Bot you left, `loadHistory` the one you opened.
- `noteLog(area, text)`, `appLogText()` (scrubbed): the app's own error diary for "Anexar os registros".

**Bots**
- `createBot() → chatId | null` (waits up to 8 s for the Bot's chat, then selects it). **Was selecting the Bot id as a chat.**
- `hire(role: BotRole, brain?) → NewBotIds` (Bots prontos), `setPaused(id, paused)`.
- `rename`, `updateBot`, `setHidden`, `setAvatarSeed`, `setPrimary`, connector and routine setters now put back what the screen showed when the save fails (`perform(op, undo)`).
- `createBots` says when the brain wasn't saved.

**Groups, teams, folders**
- `createGroup(...) → id | undefined` (throws nothing; the banner says why). `addGroupMember` (12 in a shared group), `removeGroupMember` (a guest can take its own Bot out), `deleteGroup` (a guest leaves).
- `createFolder(name, botIds)` uses `create_folder` (one Bot is enough); `moveToFolder` adds first, then leaves the old folder; `removeFromFolder` uses `remove_folder_member`.
- Groups with colleagues: `reloadGroups()`, `fetchUnknownGroupBots()`, `inviteLink(conv) → url`, `joinGroup(code)`, `offerJoin(textOrLink) → boolean`, `acceptJoinOffer()`, `declineJoinOffer()`, `leaveGroup(conv)`, `setMemberRole(conv, user, admin) → ok`, `removeMember(conv, user) → ok`, `setGroupPermissions(conv, p) → ok`. Errors in words: `groups.groupError`.

**Sending**
- `send(conv, text, attachments?, replyTo?: MessageRow | null, excerpt?) → Promise<boolean>`: recipients from `derive.recipients` (a reply's Bot, a Bot called by name), guest attachments uploaded to Storage (`native.files.readRange`) and registered with `group_add_file`, failures kept in `failedSends`. With a Bot working the message joins its work (botd): screens no longer need the "Enter interrompe" bar.
- `retrySend(conv)`, `dismissFailedSend(conv)`, `plainError(e)`.
- `sendAnswer(conv, text, cardMessageId, replyTo?)`.
- `sendLater(text, conv)`, `cancelLater(conv, laterId)` (**by id now**); a failed one goes back to the front, 3 tries.
- `jumpToQuoted(m)`, `saveDraft` puts the saved text back on failure.

**Cards**
- `decide(a, approve)` (refusing sets `reasonFor`), `answer(q, text)` pass the conversation (group rules).
- `alwaysAllow(a)` handles `group:<use>` ("Sempre neste grupo": frees it in `permissions.bots[botId]`).
- `undoSend(m)` (Desfazer of a message sent for you), `answerKey(m, value | null) → error | null`.
- `togglePinMessage(m)`, `editMessage(m, text)`, `continueWork(m)`, `askPDF(m)`, `askGmailPlan(m, status)`, `answerReplies(m, numbers, decision, say)`, `scheduleMessage(conv, text, at: Date)`.

**Pages** (PagesModel.swift)
- `loadPages()`, `loadPage(id)`, `loadPageVersions(id)`, `savePage(id, html, base, title?)` (merges with a newer version block by block; a block you both changed sets `pageConflicts[id]`), `mergePageEdit(id)` ("Juntar"), `dropPageEdit(id)` ("Ver as dele"), `restorePage(id, version)`, `deletePage(id)`, `askAboutPage(id, text)`, `stopUpdatingPage(id)`, `keepPageUpdated(id)`, `openPageLink(url) → boolean`.

**Bulk** (the pile's commit functions; each returns the ids that failed): `deleteMemories(ids)`, `deleteSkills(ids)`, `deleteRoutines(ids)`, `deleteTeamItems(ids)`, `removeConnectors(ids)`.

**Settings**
- `setReviewRules(r) → ok` refuses while `rulesUnread` and keeps `muted_bots`, `direct_orders`, `ask_own`.
- `setNotifies(botId, on)`, `directOrders()`, `askOwn()`, `setDirectOrders(on)`, `setAskOwn(on)`, `ALWAYS_ASK`, `DIRECT_ORDERS_DETAIL`, `ASK_OWN_DETAIL`.
- `requestLocalExecution(mode)` (asks first for "Permitir tudo": `confirmAllowAll`), `setLocalExecution` undoes on failure.
- `setCloudStandby(on)`, `setDirectMode(on)`.
- `loadUsage(force?)` sets `usageLoading` / `usageFailure`.
- `importRoutines(text, botId)` skips routines already there (same name and cron) and says how many came in.
- `moveSection(id, -1 | 1)`, `canMoveSection(id, step)`, `setProfileTab(tab)`, `advancedMode()`, `setAdvancedMode(on)`.
- `MAX_UPLOAD_BYTES`, `MAX_VIDEO_BYTES`, `MAX_ATTACHMENTS`.

**Engines**: `hideEngineUpdate(e)`, `updateEngine(e)` (progress in `engineProgress`, then `engineDone` for 2 s), `signOutEngine(engineId, { ownAccount?, pcAccount? }) → ok` (main: `accounts:signOut`).

**Meus dados, keys, payments** (over botd's private channel): `manageKeys(event, name?, value?)`, `listLogins()`, `setLoginAllowed(host, allowed)`, `changeLoginPassword(host, password)`, `deleteLogin(host)` (all → `SavedLogin[]`), `loadContact() → { contact, cpfEnd }`, `saveContact(before, after)` (only what changed; null when nothing did), `managePayments(change | null)`, `manageOnePassword(change | null)`, `checkFolders()`, `previewVoice(voice, speed, text)`. These throw the sentence to show.

**Apps that read your Bots** (main `appKeys`): `appKeys.list()`, `.lastUsed()`, `.address()`, `.create(name) → key (shown once)`, `.revoke(id)`.

**Presence**: `restLater(botId)`, `openScreen(botId)`, `noteTyping(conv)`, `lastSeenAt()`, `inUseElsewhere` (device → last time).

**Account and notices**: `checkAnnouncements()`, `dismissAnnouncement()`, `suggestIdea(text)`, `sendFeedback(text, logs, screenshot?) → pictureWent`, `encryptByDefault()`, `setRecoveryCodePending(v)`, `makePhoneLogin() → { link, expires }` ("Entrar no iPhone" QR: one-time sign-in plus the recovery code when encryption is on).

**Links**: `handleOfferLink(url) → boolean` (a group invite, a page, or a `.bots` file: they ask first), `acceptImportOffer()`, `declineImportOffer()`. `screens/onboarding/Services.tsx` still handles conversa/bot links and doesn't call this yet.

## Derived (`derive.ts`)

**Groups with colleagues**: `group(s, conv)`, `isGuest`, `myRole`, `personName(s, m)`, `personPhoto(s, m)`, `isColleague(s, m)`, `samePerson(a, b)`, `ownerDecides(s, approval, conv)`, `people(s, conv)`, `groupFace(s, conv)`, `botOwnerTag(s, bot, conv)` ("de Ana"), `canBringBots`, `canTakeOut(s, bot, conv)`, `mentionApps(s)`, `mentionOptions(s, conv, bots, typed) → MentionOption[]`, `mentionTargets(s, conv, bots)`, `hasLockedGroup(s)`, `unknownGroupBots(s)`, `myBots(s)` (your Bots only; `primaryBot` and `searchBots` use it). `groupTitle` puts the other people first in a shared group; `previewText` says "Ana: …".

**Who a message goes to**: `replyRecipients(s, conv, body, replyTo)`, `calledRecipients(s, conv, body)`, `recipients(...)`. `teamAddressee`, `teamRecipients` and `teamComposerHint` are **gone** (as on the Mac).

**List**: `SidebarItem.summarized` (botd's digest of unread messages); "Equipe criada" (was "Grupo criado"), blank while a chat's messages are on their way. `listSections(s) → { pinned, sections }`, `LIST_FILTERS`, `type ListFilter` ("Todos", "Não lidas", "Equipes", "Bots", "Rotinas"), `listRows(s, filter) → ListSection[]`, `flatList(s)`, `inTeamBotIds(s)`, `isUnread(s, item)`, `unreadCount(s)`, `leadsTeam(s, botId)`, `memberRole(c, bot)`, `shownSections(s)`, `idleSince(s, item, lastSeenAt())`, `cloudSilent(s)`. Teams with a leader (`isLed`) rank and nest as teams did.

**Work**: `activeRun` skips a run waiting for the team's quick read (`waitingForTeamRead(s, run)`); `waitingForYou` comes from the open cards (and takeovers of active runs); `isArriving`, `soloBot`, `isTyping`, `queue(s, botId)`, `waitingFor(sinceISO)`, `queueTitle(s, run)`, `planStep(s, run, conv)`, `activity(s, run, conv, withSteps = true)` ("na etapa 2 de 5 · …"), `activityProp(s, run, conv)`, `doneTurns(s, conv)` ("O que está fazendo").

**Chat**: `mainThread` shows a call's closing note; `replies` skip hidden cues; `canReply` (files, voice, attachments); `attachments(s, m)`, `quoteText(s, m)` ("📷 Foto"); `isBackstage` (steps under the answer, plan cards); `rendersNothing(s, m)`; `albums(s, msgs)`, `isMedia(f)`, `media(s, conv)`, `searchIn(s, conv, q)`, `pinnedMessages(s, conv)`, `canEdit(s, m)`, `canContinue(s, m)`, `canMakePDF(m)`, `canSchedule(s, conv)`, `callLines(s, callId, conv)`, `transcript(f, m)`, `sentUndo(m) → ms | null`, `keyRequest(m)`, `plan(m)`, `replyItems(m)`, `replySiteDomain(item)`, `REPLY_DECISION_LABEL`, `gmailPlan(m)`, `widgetReplies(html)`, `cardAnswers(s, cardId, conv)`, `hidingCardTaps(msgs)`, `stoppedParts(text)` ("Parei por aqui"), `approvalOneTap(a, title)`, `notifies(s, botId)`.

**Engines, routines, pages**: `engineUpdates(s)`, `modelLogo(s, bot, always?)`, `hookURL(base, routine)` (webhook routines carry their key), `watchWhen`/`watchNote`/`webhookWhen` re-exported, `pageInfo(s, id, title, version?) → PageInfo`, `pageVersionList(s, id)`.

## Pure modules

- `groups.ts`: `GroupPerson`, `GroupInfo`, `GroupPermissions`, `GroupBotOwn`, `personId`, `isOwner`, `canInvite`, `roleTag`, `ownWords`, `freeFor`, `groupPerson`, `roleOf`, `personLabel`, `sortedPeople`, `peopleByRole`, `personRoleLine`, `canManage`, `GROUP_LINK_PAGE`, `groupLink(code)`, `groupCode(text)`, `INVITE_HOURS`, `groupError(e)`, `GROUP_KEY_MISSING`, `SHARED_GROUP_MAX_BOTS`.
- `pages.ts`: `pageRef(m)`, `pageLink(id)`, `pageIdFromLink(url)`, `changedForYou(page)`, `PageInfo`, `PageState`, `PageVersionItem`, `pageWhen`, `pageAgo`, `pageShortTitle`, `pageKeeps`, `markChanged(html, ids)`, `blockId`, `pageBlocks(html)`, `mergePage(base, mine, theirs) → { html, conflicts }`. `pageInfo.routine` is the cron; describe it with `routineText.ts`.
- `bulk.ts`: `class BulkSelection<ID>(now?, tickMs?)`: `active`, `selected`, `pending`, `batch`, `left`, `returning`, `order`, `failure`, `holding`; `subscribe(fn)`, `toggle`, `extend`, `selectAll`, `start`, `clear`, `visible(items)`, `delete({ ids?, label, titles, commit })`, `applied({ ids?, label, titles, revert })`, `undo()`, `finishBatch()` (call it when leaving the screen), `tick()`. `BulkSelection.duration` = 8 000 ms. Drag selection by rectangles is left to the screen.
- `rules.ts`: `forEveryone` (new rule: only the group called at the start or end), `mentions`, `calls(body, name, anywhere)`, `alwaysRule` (`like:` for chains and programs that run anything, `exact:` with `` ` `` or `$(`, `group:`), `RUNS_ANYTHING`, `likeExplains`, `cleanFolder`, `canRelease(folder, home)` (Mac and Windows paths), `ruleParts(rule)`, `isDangerous(command, title)`, `oneTap(kind, command, tool, title)`.
- `mydata.ts`: `Allowed`, `Contact`, `Address`, `contactFrom`, `contactChange`, `contactIsEmpty`, `addressLine`, `SavedLogin`, `loginsFrom`, `KEY_NAME`, `paymentsFrom`, `paymentsMessage`, `onePasswordFrom`, `reais(n)`.
- `roles.ts`: `BOT_ROLES` (8), `roleJob(role)`, `roleTemplate(role)`, `roleAppName(id)`.
- `text.ts`: `shellQuoted`, `scrubLog`, `logTail`, `SCRUB_REMOVED`.
- `theme.ts`: `THEMES`, `themeColor(theme, rgb, dark)`, `FONTS`.
- `export.ts`: `template()` carries `model`; `portableBrain`, `skillsTemplate(botId, skillIds)`, `TEMPLATE_MAX_BYTES`; `checkTemplate` validates skills (≤ 50, `/atalho`), cleans the avatar and throws `TemplateInvalid` with the Mac's sentences.
- `routineImport.ts`: each cron field is checked.

## Main process

- `files:readRange(path, start, length)` (`native.files.readRange`): a big upload is read one piece at a time.
- `files:importIntoWorkspace`: a file over 150 MB or on another drive is used where it is (full path), not copied.
- `accounts:signOut(engineId, { ownAccount?, pcAccount? }) → why | null`: the brain's own logout in a console window.
- `appKeys:list | lastUsed | address | create(name) | revoke(id)` (`features/appKeys.ts`): app-keys.json with sha256 only, read by botd's app-api.

## Small changes to screens

- `screens/conversation/ConversationView.tsx`: the outbox rows use `item.text` and `cancelLater(conv, item.id)` (two lines).
- `test/port-097.test.ts`: two 0.9.7 expectations updated to 1.2's rules (`like:` for chained commands; "vocês" alone no longer means everyone).

## Not ported, and why

- **Keychain on Windows.** Nothing app-side needed one: the account key, tokens and app keys are files botd reads (as on the Mac), and supabase-js keeps the session. Electron `safeStorage` wasn't needed.
- **Contact details and saved logins on Windows' botd.** The app asks botd over `secrets:` (as the iPhone does), but botd's vaults are Keychain-only (`defaultVault`/`defaultContactVault` return null off the Mac), so botd answers "Os logins ficam no Keychain de um Mac." until botd gets a Windows vault (botd work, Davi).
- **app_installs and feedback's device.** Their CHECK allows only `macos` and `ios`. Feedback goes with `device: null` (the OS is in `os_version`); the install report is refused quietly. Needs a migration adding `windows` (not applied).
- **Presence.** botd only reacts to `device: "mac"` / `"ios"`; Windows says `"windows"`, so being at the PC doesn't silence the iPhone's push yet (botd change).
- **Direct call line** (CallLine.swift, `call_line`/`call_unlink`): a LAN socket with Network.framework; calls keep going through the cloud.
- **Plugins** (Plugins.swift, feature "plugins"): a web-view host with its own API; a feature of its own, not data.
- **Mac-only**: NotchIsland, CursorBuddy (cua-driver), AppIntents (BotIntents.swift), Quick Look, Apps do Mac (cua-driver), MetricKit crash reports (`sendCrashReport`), share-sheet suggestions, `healAgent`/launchd, the screen.json watcher (BotWin's computer screen is local), Touch ID for 1Password (the 1Password settings themselves go through botd and are ported).
- **Receiving "Entrar no iPhone"** (`bots-app://entrar`): the iPhone's side. Windows only makes the QR (`makePhoneLogin`).
- **Theme and font application** (`BotTheme`/`BotFont` drawing): the pure colour rule is in `theme.ts` and the choices in prefs; applying them to the CSS tokens is design work (Iago).
- **ComputerStats on the screen relay**: BotWin's computer is local, not the `screen:` channel; only the types and parsing are here.
- **Notification quick actions** (reply, approve from the notification): `approvalOneTap` is ready; wiring Windows toasts is UI.
- **DebugShots, design gallery, every view change** (Novo Bot, island, panels, galleries): UI only. Demo data is ported now (Demo mode, below).
- **Moderators (54) and automatic approval (55)**: admin panel and database only.

## Demo mode (development only)

The Mac's `-previewDemo YES` (DemoData.swift) on Windows: a made-up account, so every screen can be seen and screenshotted
without signing in. It runs with `npm run dev` only, never in a packaged build (`app.isPackaged` and `import.meta.env.DEV`).

    cd BotWin
    BOTS_DEMO=1 npm run dev                               # opens on Pixel's chat
    BOTS_DEMO=1 BOTS_DEMO_ROUTE=channel:team npm run dev  # opens on one screen

Routes: `chat:<bot>` (pixel, kirk, atlas, lupa, tom, lena…), `channel:<id>` (`team`, `team-shorts`, `g-colegas`),
`server:<folder>` (`folder-yt`, `folder-fin`), `dms`, `botpage:<bot>`, `settings[:<page>]` (`uso`, `cerebros`, `conta`…),
`waiting` (Esperando você), `search` (Ctrl+K), `page` (Pixel's living page), `side` (Mascotes na lateral).
The screens before the app (local by default, 14/11): `signin`, `signin:code`, `signin:error`, `start:<stage>` (`starting`,
`bringing`, `serverDown`, `serverClosed`, `offerBackup`, `restoring`, `otherAccount`, `failed`). The central point is never asked.

- `src/main/features/demo.ts`: with `BOTS_DEMO=1`, the data folder, the workspace and Electron's profile go to a new
  temporary folder (the real app's data and lock are untouched); the main process has no network and the page reaches only
  the dev server; botd, the local voice, the tray and the updater stay off, and the channels that would start a program, open
  a browser or console, or show a notification answer "nothing done" (`overrideInvoke` in `ipc.ts`). `demo:info` tells the page.
- `src/renderer/lib/demo.ts`: the snapshot (DemoData.swift's Bots, chats, the team channel with a thread and reactions, the
  group with colleagues, servers with icon and hue, runs working and waiting, Pixel's question, Atlas's approval, the voice
  message, the living page, routines, memories, files, a week of usage, engines with plan limits), and a stand-in for `Db`
  that `store.connect()` takes instead of Supabase's. Writes change only that window's copy (a message you send gets a
  canned answer; answering a card, pinning, reacting work); creating Bots, groups or uploads says it can't.
