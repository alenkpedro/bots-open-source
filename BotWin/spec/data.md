<task id="ses_ebe3a69d9ffeVzQc3xghEtuudz" state="completed">
<task_result>
I've finished the research. I didn't edit anything, and the only commands I ran were read-only. The repo root is `/Users/demo/Documents/Vibe code/Bots`, and every path below is relative to it.

**Key facts first:**
- **Which store the app uses:** `AppModel` uses `SupabaseStore` when it finds a `supabase.json`, and falls back to `LocalBotdStore` otherwise (`BotMac/Sources/AppModel.swift:203`).
- **Where `supabase.json` comes from:** first `~/Library/Application Support/BotClone/supabase.json`, then the copy inside the app bundle. Its shape is `{"url": "...", "publishable_key": "..."}` (`SupabaseStore.swift:60-74`).
- **The two backends never run together.** botd in Supabase mode does not serve the local HTTP API (`botd/src/main.ts:38-78`).

---

# 1. `BotMac/Sources/Models.swift`

## 1.1 How Swift decodes rows (this decides the TS shapes)

- **`JSONDecoder.botd`** (`Models.swift:264-277`):
  - It uses `keyDecodingStrategy = .convertFromSnakeCase`. Every Swift camelCase property is the snake_case column, so `avatarSeed` is `avatar_seed`, `botIds` is `bot_ids`, and so on.
  - Dates are ISO-8601 with or without fractional seconds. botd sends `…283Z`; Postgres sends `…283456+00:00`, and drops the fraction entirely when it is zero.
- **Payload keys can come in either spelling.** Swift's snake-case conversion also rewrites the keys of decoded `[String: JSONValue]` dictionaries. That is why `subscript(snake:)` (`:35-42`) looks up a key as snake_case first, then camelCase.
  - In TS with supabase-js, payload keys arrive raw, as snake_case. Read them as snake_case, with a camelCase fallback if you want parity.
- **`JSONValue`** (`:5-33`) is arbitrary JSON. Decoding tries, in order: null, Bool, Double, String, array, object.
  - Accessors: `.string`, `.int` (number truncated), `.bool`, `.strings` (the string elements of an array), `.object`.
- **One bad row kills the whole snapshot.** `Snapshot` decodes each table as a typed array. If any row fails (for example a null in a non-optional field), the entire snapshot throws.
  - Watch-outs: `files.local_path` can be NULL in the DB but is a non-optional `String` in Swift. A sealed `questions.options` that can't be opened becomes `{"locked":true}`, which is not a `[String]`.
  - Make the TS version lenient.

## 1.2 Structs (Swift, then the column it comes from)

| Struct | Line | Fields (Swift type, column) | Defaults / computed |
|---|---|---|---|
| `Bot` | 44-55 | `id String`, `name String`, `label String?`, `description String`, `avatarSeed String` (`avatar_seed`), `avatarUrl String?` (`avatar_url`, a data URL), `model String?`, `pinned Bool`, `hidden Bool`, `createdAt Date` | — |
| `Conversation` | 57-68 | `id`, `kind String` (`direct`/`group`/`pair`), `title String?`, `botIds [String]` (`bot_ids`, **not a column**: the client builds it from `conversation_bots`), `lastMessageAt Date?`, `lastReadAt Date?`, `draft String`, `createdAt Date`, `pinned Bool? = nil` | `GroupEditor.swift:98-101` has `untitled()` |
| `Message` | 70-83 | `id`, `conversationId`, `authorKind` (`user`/`bot`/`system`), `authorBotId String?`, `kind String`, `body String`, `payload [String: JSONValue]`, `status` (`pending`/`streaming`/`done`/`error`), `clientId String?`, `createdAt Date`, `threadParentId String? = nil` | `answersQuestion` = `authorKind=="user" && payload.answers_question_id != nil` (`:282`). `speaker` (`:287-290`) is set only when kind is one of text/voice/file/chart/widget/connector_card: `"user"`, or the bot id for bot messages, else nil. `callId` = `payload.voice_call` (`Call.swift:336-339`). `isRoutineTrigger` = `authorKind=="system" && payload.routine_id != nil` (`RoutineViews.swift:158-160`) |
| `Question` | 85-94 | `id`, `messageId`, `botId`, `prompt`, `options [String]`, `allowCustom Bool`, `answer String?`, `status` (`open`/`answered`/`dismissed`) | — |
| `Approval` | 96-104 | `id`, `messageId`, `botId`, `kind`, `summary`, `payload [String: JSONValue]`, `status` (`pending`/`approved`/`rejected`/`expired`) | — |
| `Run` | 106-116 | `id`, `botId`, `conversationId`, `model String`, `status` (`queued`/`running`/`waiting_user`/`done`/`error`/`cancelled`), `createdAt`, `startedAt Date? = nil`, `intro Bool? = nil` | — |
| `FileRow` | 118-131 | `id`, `botId String?`, `conversationId String?`, `messageId String?`, `origin String? = nil`, `name`, `mime`, `sizeBytes Int`, `localPath String` (**non-optional**), `createdAt`, `storagePath String? = nil` | — |
| `Memory` | 133-139 | `id`, `botId`, `kind` (`preference`/`fact`/`summary`), `text`, `createdAt` | — |
| `Reaction` | 141-147 | `id`, `messageId`, `byKind` (`user`/`bot`), `byBotId String?`, `emoji` | — |
| `Skill` | 152-163 | `id`, `name`, `slug`, `whenToUse`, `instructions`, `status`, `botId String?`, `createdAt`, `connectorId String? = nil` | — |
| `Routine` | 165-182 | `id`, `botId`, `name`, `cron`, `timezone`, `instructions`, `enabled Bool`, `nextRunAt Date?`, `lastRunAt Date?`, `createdAt`, `trigger String? = nil`, `triggerConfig [String:JSONValue]? = nil`, `hookSecret String? = nil` | `isGitHub` = `trigger=="github"`, `isSlack` = `trigger=="slack"` |
| `RoutineRun` | 185-194 | `id`, `routineId`, `runId String?`, `scheduledFor Date`, `isTest Bool`, `status`, `summary String?`, `createdAt` | — |
| `Connector` | 197-212 | `id`, `kind`, `provider`, `displayName`, `url String?`, `status`, `config [String:JSONValue]`, `approval` (`ask`/`auto`/`free`), `catalogId String?`, `createdAt` | `enabled` = `status=="connected"`. `needsSecret` = `config["secret"] != nil`. `isLogin` = `config.secret.as == "oauth"` (`Connectors.swift:37-39`) |
| `Snapshot` | 214-228 | `bots`, `conversations`, `messages`, `questions`, `approvals`, `runs`, `files`, plus optional `memories`, `reactions`, `routines`, `routineRuns`, `connectors`, `skills` | — |
| `EngineInfo` | 230-237 | `id`, `kind` (`cli`/`local`/`api`), `label`, `ready Bool? = nil`, `setup String? = nil` | `isReady` = `ready != false` |
| `Health` | 239-245 | `ok`, `version`, `model` (the resolved engine id, `"scripted"`, or `"offline"`), `providers [String]`, `engines [EngineInfo]?` | `AppModel.scripted` = `model=="scripted"`, `agentOffline` = `model=="offline"` (`AppModel.swift:515-516`) |
| `Change` | 248-262 | `table`, `op` (`upsert`/`delete`), `row` (raw JSON) | — |
| `ScreenFrame` | 294-300 | `jpeg Data?`, `control Bool`, `off Bool` | — |
| `UserProfile` | 303-312 | `name = ""`, `photo String?`, `done = false`, `suggestedName String?`, `suggestedPhoto URL?` | — |

Other types in `DataStore.swift`:
- `BotTemplate` (96-114): `format="bots-template"`, `version=1`, `name`, `label?`, `description`, `avatarSeed`, `avatarUrl?`, `skills: [{name, slug, whenToUse, instructions}]`, `memories?: [String]`.
  - It uses a plain `JSONDecoder()`, so the keys are camelCase. Decoding fails unless `format == "bots-template"` and the name is non-blank.
- `ConnectorDraft` (137-146), `BundledSkill` (149-154), `CallChunk` (157-163).
- `ReviewRules` (165-170): `{allow: [], ask: [], policy?}`.
- `Attachment` (173-187). Its `json` is `{file_id, name, path, mime, storage_path?, teach?: "1"}`; `teach` is added when the name starts with `"Ensino "` and the mime starts with `video/`.

Payload keys the clients read: `attachments`, `reply_to`, `thread_parent_id`, `voice_call`, `voice`, `speed`, `call_end`, `from_call`, `answers_question_id`, `question_id`, `approval_id`, `file_id`, `draft_status`, `to`, `subject`, `name`, `direction`, `to_bot_id`, `pair_conversation_id`, `last_author_bot_id`, `ack`, `member`, `joined`, `routine_id`, `routine_name`, `routine_test`, `takeover`, `command`, `reviewed`, `note`, `html`, `chart`, `channel`, `catalog_id`, `size_bytes`, `locked`.

## 1.3 TypeScript

```ts
// ---------- JSON ----------
export type JSONValue = string | number | boolean | null | JSONValue[] | { [k: string]: JSONValue };
export type JSONObject = { [k: string]: JSONValue };
/** Swift's payload[snake:] : snake_case first, then camelCase. */
export const snake = (o: JSONObject | undefined, key: string): JSONValue | undefined =>
  o?.[key] ?? o?.[key.split("_").map((p, i) => (i ? p[0].toUpperCase() + p.slice(1) : p)).join("")];

export type ISODate = string; // timestamptz as returned by PostgREST/Realtime

// ---------- rows (snake_case, as supabase-js returns them) ----------
export interface BotRow {
  id: string; user_id?: string; name: string; label: string | null; description: string;
  avatar_seed: string; avatar_url: string | null; accent_color?: string | null; model: string | null;
  pinned: boolean; hidden: boolean; sort_order?: number; created_at: ISODate; updated_at?: ISODate;
}
export type ConversationKind = "direct" | "group" | "pair";
export interface ConversationRow {
  id: string; user_id?: string; kind: ConversationKind; title: string | null;
  last_message_at: ISODate | null; last_read_at: ISODate | null; draft: string;
  pinned?: boolean; hidden?: boolean; created_at: ISODate; updated_at?: ISODate;
}
/** What the app works with: the row + members from conversation_bots. */
export interface Conversation extends ConversationRow { bot_ids: string[] }
export interface ConversationBotRow { conversation_id: string; bot_id: string; user_id: string }

export type MessageKind = "text" | "file" | "voice" | "question" | "approval" | "draft" | "handoff"
  | "routine_result" | "status" | "connector_card" | "chart" | "widget";
export interface MessageRow {
  id: string; user_id?: string; conversation_id: string;
  author_kind: "user" | "bot" | "system"; author_bot_id: string | null;
  kind: MessageKind; body: string; payload: JSONObject;
  status: "pending" | "streaming" | "done" | "error";
  thread_parent_id: string | null; client_id: string | null;
  created_at: ISODate; updated_at?: ISODate;
}
export const answersQuestion = (m: MessageRow) => m.author_kind === "user" && snake(m.payload, "answers_question_id") != null;
export const speaker = (m: MessageRow): string | null =>
  ["text", "voice", "file", "chart", "widget", "connector_card"].includes(m.kind)
    ? (m.author_kind === "user" ? "user" : m.author_kind === "bot" ? m.author_bot_id : null) : null;
export const callId = (m: MessageRow) => (snake(m.payload, "voice_call") as string | undefined) ?? null;
export const isRoutineTrigger = (m: MessageRow) => m.author_kind === "system" && snake(m.payload, "routine_id") != null;

export interface QuestionRow {
  id: string; user_id?: string; message_id: string; bot_id: string; prompt: string;
  options: string[]; allow_custom: boolean; answer: string | null;
  status: "open" | "answered" | "dismissed"; answered_at?: ISODate | null; created_at?: ISODate;
}
export interface ApprovalRow {
  id: string; user_id?: string; message_id: string; bot_id: string; run_id?: string | null;
  kind: "local_exec" | "shell" | "email_draft" | "slack_draft" | "step" | "login_handoff" | string;
  summary: string; payload: JSONObject;
  status: "pending" | "approved" | "rejected" | "expired" | "edited";
  decided_at?: ISODate | null; expires_at?: ISODate | null; created_at?: ISODate;
}
export type RunStatus = "queued" | "running" | "waiting_user" | "done" | "error" | "cancelled";
export interface RunRow {
  id: string; user_id?: string; bot_id: string; conversation_id: string;
  trigger_message_id?: string | null; routine_id?: string | null; model: string; intro: boolean;
  status: RunStatus; claimed_by?: string | null; claimed_at?: ISODate | null;
  input_tokens?: number; output_tokens?: number; cost_microusd?: number;
  engine?: string | null; engine_session?: string | null; error?: string | null;
  started_at: ISODate | null; finished_at?: ISODate | null; created_at: ISODate;
}
export interface FileRow {
  id: string; user_id?: string; bot_id: string | null; conversation_id: string | null; message_id: string | null;
  origin: "user_upload" | "bot_output"; name: string; mime: string; size_bytes: number;
  storage_path: string | null; local_path: string | null; // Swift assumes non-null
  created_at: ISODate;
}
export interface MemoryRow {
  id: string; user_id?: string; bot_id: string; kind: "preference" | "fact" | "summary"; text: string;
  source_run_id?: string | null; created_at: ISODate; updated_at?: ISODate;
}
export interface ReactionRow {
  id: string; user_id?: string; message_id: string; by_kind: "user" | "bot"; by_bot_id: string | null;
  emoji: string; created_at?: ISODate;
}
export interface SkillRow {
  id: string; user_id?: string; name: string; slug: string; when_to_use: string; instructions: string;
  status: "draft" | "active" | "archived"; bot_id: string | null; connector_id: string | null;
  created_at: ISODate; updated_at?: ISODate;
}
export interface RoutineRow {
  id: string; user_id?: string; bot_id: string; name: string; cron: string; timezone: string;
  instructions: string; enabled: boolean; next_run_at: ISODate | null; last_run_at: ISODate | null;
  created_at: ISODate; updated_at?: ISODate;
  trigger?: "schedule" | "github" | "slack";
  trigger_config?: { repo?: string; events?: string[]; channel?: string; keywords?: string[]; secret_set?: boolean } & JSONObject;
  hook_secret?: string;
}
export const isGitHub = (r: RoutineRow) => r.trigger === "github";
export const isSlack = (r: RoutineRow) => r.trigger === "slack";
export interface RoutineRunRow {
  id: string; user_id?: string; routine_id: string; run_id: string | null; scheduled_for: ISODate;
  is_test: boolean; status: "queued" | "running" | "done" | "error" | "skipped";
  summary: string | null; event?: JSONObject | null; created_at: ISODate;
}
export interface ConnectorConfig {
  transport?: "http" | "stdio"; url?: string; command?: string; args?: string[];
  secret?: { as: "header" | "env" | "query" | "oauth"; name?: string; prefix?: string };
  [k: string]: JSONValue | undefined;
}
export interface ConnectorRow {
  id: string; user_id?: string; kind: "mcp" | "oauth" | "builtin"; provider: string; display_name: string;
  url: string | null; keychain_ref?: string | null;
  status: "connected" | "needs_auth" | "error" | "disabled";
  config: ConnectorConfig; approval: "ask" | "auto" | "free"; catalog_id: string | null;
  created_at: ISODate; updated_at?: ISODate;
}
export const connectorEnabled = (c: ConnectorRow) => c.status === "connected";
export const connectorNeedsSecret = (c: ConnectorRow) => c.config?.secret != null;
export const connectorIsLogin = (c: ConnectorRow) => c.config?.secret?.as === "oauth";

export interface Snapshot {
  bots: BotRow[]; conversations: Conversation[]; messages: MessageRow[]; questions: QuestionRow[];
  approvals: ApprovalRow[]; runs: RunRow[]; files: FileRow[];
  memories?: MemoryRow[]; reactions?: ReactionRow[]; routines?: RoutineRow[];
  routine_runs?: RoutineRunRow[]; connectors?: ConnectorRow[]; skills?: SkillRow[];
  settings?: unknown; // only the local botd snapshot has it; Swift ignores it
}
export interface EngineInfo { id: string; kind: "cli" | "local" | "api" | string; label: string; ready?: boolean; setup?: string }
export const engineReady = (e: EngineInfo) => e.ready !== false;
export interface Health { ok: boolean; version: string; model: string; providers: string[]; engines?: EngineInfo[] }

export type TableName = "bots" | "conversations" | "messages" | "questions" | "approvals" | "runs" | "files"
  | "memories" | "reactions" | "routines" | "routine_runs" | "connectors" | "skills";
export interface Change { table: TableName; op: "upsert" | "delete"; row: { id: string } & Record<string, unknown> }

export interface ScreenFrame { jpeg: Uint8Array | null; control: boolean; off: boolean }
export interface CallChunk { seq: number; text: string; mp3: Uint8Array | null; done: boolean; error: string | null }
export interface UserProfile { name: string; photo: string | null; done: boolean; suggestedName?: string; suggestedPhoto?: string }
export interface AccessRequest { id: string; email: string | null; name: string | null; status: "pending" | "denied" | "approved"; requestedAt: Date }
export interface ReviewRules { allow: string[]; ask: string[]; policy?: string | null }
export interface AttachmentJSON { file_id: string; name: string; path: string; mime: string; storage_path?: string; teach?: "1" }
export interface BotTemplate {
  format: "bots-template"; version: 1; name: string; label?: string | null; description: string;
  avatarSeed: string; avatarUrl?: string | null;
  skills: { name: string; slug: string; whenToUse: string; instructions: string }[];
  memories?: string[];
}
export interface BundledSkill { slug: string; name: string; whenToUse: string; instructions: string }
export interface ConnectorDraft { name: string; provider: string; catalogId: string | null; config: ConnectorConfig; approval: string; kind: string /* "mcp" */; skills: BundledSkill[] }
export interface UserSettingsRow {
  user_id: string; timezone: string; theme: "system" | "light" | "dark"; language: string; default_model: string;
  local_execution: "always_ask" | "auto_review" | "allow_all" | "off"; onboarding_done: boolean;
  auto_review_rules: ReviewRules; display_name: string | null; avatar_url: string | null; avatar_seed: string | null;
  profile_done: boolean; bots_paused: boolean; primary_bot_id: string | null; created_at: ISODate; updated_at: ISODate;
}
export interface ComputerRow {
  id: string; user_id: string; name: string; kind: "host" | "vm" | "cloud";
  status: "asleep" | "waking" | "awake" | "busy" | "offline" | "error";
  last_seen_at: ISODate | null; daemon_version: string | null; snapshot_ref: string | null;
  model: string | null; engines: EngineInfo[]; created_at: ISODate; updated_at: ISODate;
}
```

---

# 2. `SupabaseStore.swift` and `DataStore.swift`

## 2.1 Client setup and session storage

- **Client** (`SupabaseStore.swift:71-73`): `SupabaseClient(supabaseURL, supabaseKey: publishable_key, options: auth.storage = FileSessionStorage())`.
- **`FileSessionStorage`** (`SessionStorage.swift:9-55`):
  - On the Mac each auth key is a file: `~/Library/Application Support/BotClone/app-session-<key with "/"→"_">.json`, written atomically with mode 0600. supabase-swift's default key is `sb-<ref>-auth-token`.
  - Older sessions are migrated once from the Keychain.
- **botd has its own session**, so the app and botd never share a refresh token (`botd/src/supabase-auth.ts:23-36`).
  - It lives in `BotClone/session.json`: one JSON map of `{storageKey: string}`, mode 0600, with `persistSession`/`autoRefreshToken` on and `detectSessionInUrl: false`.
  - For Electron, use your own storage file. The supabase-swift and supabase-js session formats are not guaranteed to be compatible, and you must not reuse botd's `session.json`.

## 2.2 Auth flows (`AccountStore`, `:12-45`)

| Flow | Code | Detail |
|---|---|---|
| Is signed in | `:82` | `try? auth.session != nil` |
| Email OTP / magic link | `:129` | `signInWithOTP(email, redirectTo: "bots-app://auth-callback")`. The callback constant is at `:128`; `Info.plist` registers the `bots-app` scheme |
| Verify | `:142-152` | If the typed text is a URL whose query has `token` or `token_hash`, it calls `verifyOTP(tokenHash, type)`. `type` comes from the `type` query param and falls back to `email` (`EmailLink`, `:848-858`). Otherwise it calls `verifyOTP(email, token: code minus whitespace, type: .email)` |
| Link opened in the app | `:130-133`, `AppModel.handle` `:542-549` | `auth.session(from: url)`, only for `bots-app://auth-callback` and only while `connection == .signedOut` |
| Password | `:135-141` | Set it with `auth.update(user: {password})` (from the "Definir senha" sheet or the profile step). Sign in with `signIn(email, password)` |
| OAuth | `:175-180`, `:166-174` | Providers come from `GET {base}/auth/v1/settings` with an `apikey` header; the app returns `["google","github"]` filtered to those with `external[p] == true`. It then calls `signInWithOAuth(provider, redirectTo: bots-app://auth-callback, launchFlow: ASWebAuthenticationSession)` (`:882-917`) |
| Sign out | `:154` | `signOut(scope: .local)`. A global sign-out would also log out botd |
| Delete account | `:162-165` | `rpc("delete_my_account")`, then `signOut()` |
| No Apple sign-in | — | Not implemented anywhere |

`AppModel` calls `connect()` again after `verify`, `signIn`, and OAuth (`AppModel.swift:520-524`).

## 2.3 Edge Function calls from the app

- **`callFunction(name, body)`** (`:96-109`):
  - `POST {base}/functions/v1/{name}` with headers `Authorization: Bearer <access_token>`, `apikey: <publishable>`, `Content-Type: application/json`.
  - It accepts HTTP 200 only, or 400 as well when `allowError` is set.
- **`google-oauth`**:
  - `{action:"config"}` returns `{client_id}` (`:85-89`).
  - `{action:"exchange", code, code_verifier, redirect_uri}` returns `TokenAnswer {access_token?, refresh_token?, error?, error_description?}`, with 400 allowed (`:91-93`, `GoogleSignIn.swift:63-68`).
- **`device-session`** (`:112-125`): POST with no body and the same two headers. It reads `token_hash` from the JSON reply.
- **`push`** is never called by the app; botd calls it (`botd/src/supabase-store.ts:96-114`).

## 2.4 Signing in botd (`Setup.swift:116-125`)

1. This step is skipped if `BotClone/session.json` already exists.
2. The app calls `device-session` and gets a `token_hash`.
3. It writes `BotClone/handoff.json` = `{"token_hash":"…"}` with mode 0600.
4. It runs `launchctl kickstart -k gui/<uid>/com.pedroalencar.botclone.botd`.
5. botd starts with no session, calls `signInFromApp` (`botd/src/supabase-auth.ts:45-55`), which does `verifyOtp({token_hash, type:"magiclink"})`, then always deletes `handoff.json`. botd now has its own `session.json` (`main.ts:40-47`).

## 2.5 Registration and botd status

- **Devices:** only the iPhone registers one, by upserting into `devices` `{user_id, platform:"ios", apns_token, last_seen_at}` with `onConflict: "user_id,apns_token"` (`:155-161`). The Mac never writes to `devices`.
- **The Mac is registered by botd** (`botd/src/supabase-store.ts:305-323`):
  - It selects `computers.id` where `kind='host'` (`maybeSingle`).
  - It updates or inserts `{user_id, kind:"host", name: hostname(), status:"awake", last_seen_at, daemon_version, model, engines}`.
  - Every 30 s it updates `{status:"awake", last_seen_at, model, engines}`. On close it sets `status:"offline"` (`:196`).
- **How the app learns botd's status:** `health()` (`SupabaseStore.swift:252-258`):
  - `from("computers").select("model, last_seen_at, engines").eq("kind","host")`, decoded with the snake-case decoder.
  - No row returns `Health(ok:false, version:"supabase", model:"offline", providers:[])`.
  - `fresh = last_seen_at > now - 120 s`. It returns `ok: fresh`, `model: fresh ? (model ?? "auto") : "offline"`, `engines`.
  - `AppModel` polls this every 30 s (`AppModel.swift:232-238`). Realtime events on `computers` are ignored (`:335-336`).

## 2.6 Access approval

| Call | Code | Query |
|---|---|---|
| `accessStatus` | `:181-188` | `from("access").select("status").eq("user_id", uid)`. A read error returns `"approved"`. No row returns `"pending"` |
| `isAccessAdmin` | `:202-205` | `rpc("is_admin")`, returns a boolean |
| `accessRequests` | `:206-215` | `select("user_id,email,name,status,requested_at").neq("status","approved").order("requested_at", desc)` |
| `decideAccess` | `:216-219` | `update({status: "approved"/"denied", decided_at: ISO}).eq("user_id", id)` |

`AppModel.refreshAccess` (`AppModel.swift:363-384`) runs at connect, and every 30 s for the admin. When access flips to approved it calls `connect()` again.

## 2.7 Reads

**Profile and settings** (all from `user_settings`, relying on RLS to return one row):

| Call | Code | Query |
|---|---|---|
| `profile` | `:221-231` | `select("display_name,avatar_url,profile_done")`. Suggestions come from `user.userMetadata`: `full_name`, `name`, or `user_name`; and `avatar_url` or `picture`, https only |
| `saveProfile` | `:232-248` | `upsert({user_id, display_name: trimmed[0..60], avatar_url (explicit null allowed), profile_done}, onConflict:"user_id")` |
| `localExecution` | `:435-439` | `select("local_execution")`, defaults to `"always_ask"` |
| `reviewRules` | `:440-444` | `select("auto_review_rules")` |
| `defaultEngine` | `:460-464` | `select("default_model")`, defaults to `"auto"` |
| `botsPaused` | `:469-473` | `select("bots_paused")` |
| `primaryBotId` | `:474-478` | `select("primary_bot_id")` |
| `e2eCheck` | `:189-197` | `from("e2e_keys").select("check_value")`. Error code `PGRST205` or `42P01` (table missing) returns nil |

**Snapshot** (`:280-301`). Every table goes through `E2E.openRows` before decoding, except `conversation_bots`, `reactions` and `connectors`:

| Table | Query |
|---|---|
| `conversation_bots` | `select("conversation_id, bot_id")`, which resets `ConversationIndex` |
| `conversations` | `select()` (all). Each row gets `bot_ids` from the index |
| `bots` | `select()` |
| `messages` | `select().order("created_at", desc).limit(2000)` |
| `questions`, `approvals` | `select()` |
| `runs` | `select().order("created_at", desc).limit(300)` |
| `files`, `memories`, `reactions`, `routines` | `select()` |
| `routine_runs` | `select().order("created_at", desc).limit(500)` |
| `connectors` | `select()` |
| `skills` | `select()`, wrapped in `try?` (optional) |

- **There is no pagination anywhere in the app.** Tables without an explicit limit fall under PostgREST's server-side max-rows.

**`newsForNotifications`** (`:262-278`) is used by the iPhone's background check:
- `messages.select().eq(author_kind,"bot").eq(status,"done").in(kind,[text,question,approval,draft,voice]).gt(created_at, since).order(created_at asc).limit(20)`.
- Then `bots.select("id,name").in(id,…)` and `conversations.select("id,kind").in(id,…)`.
- It drops messages in `pair` conversations, those with `payload.ack`, and those with an empty body.

## 2.8 Realtime

**Postgres changes** (`changes()`, `:305-330`):
- One channel named `"app-<UUID>"` with one `postgresChange(AnyAction, schema:"public", table:t)` per table. There are no row filters; RLS does the filtering.
- Tables (`:57`): `bots`, `conversations`, `conversation_bots`, `messages`, `questions`, `approvals`, `runs`, `files`, `computers`, `memories`, `reactions`, `routines`, `routine_runs`, `connectors`, `skills`.
- Translation (`:332-357`):
  - `computers`: dropped.
  - `conversation_bots` INSERT: `index.link(record)`. If the conversation row is already cached, it emits `conversations upsert` with the updated `bot_ids`.
  - `conversation_bots` DELETE: `index.unlink(oldRecord)`. This depends on `replica identity full` (migration 0008). Emits the same upsert.
  - `conversations` INSERT/UPDATE: `index.withBotIds(record)` (also caches the row), then `openRow`, then `upsert`.
  - Any other INSERT/UPDATE: `openRow(record)`, then `upsert`.
  - Any DELETE: `{table, op:"delete", row: oldRecord}`. Only `id` is used.
- **Ordering in `AppModel.connect`** (`AppModel.swift:213-252`):
  1. Load encryption. If the state is `needsKey`, stop and show the key screen.
  2. Open the change stream before the snapshot, so nothing falls in the gap.
  3. `health()`, `snapshot()`, settings (`loadLocalExecution`), profile, access.
  4. Consume the stream.
  - Reconnects back off 1 s → 2 s → … capped at 10 s.
- **`ConversationIndex`** (`:816-845`) is an actor holding `bots: [convId: [botId]]` and the last seen raw row per conversation. A conversation's members are always derived on the client.

**Broadcast channels:**

| Channel | Private? | Direction / event | Payload | Code |
|---|---|---|---|---|
| `screen:<uid>` (uid lowercased) | **yes**: `isPrivate = true`; RLS on `realtime.messages` (migration 0016) | botd → app `frame` | `{jpg: base64 JPEG (960 px wide), w:1280, h:800, control: bool, at: ms}` or `{off:true, control, at}` | app `:582-604`; botd `screen-relay.ts:49-58`, `supabase-store.ts:59-64` (`private:true, broadcast.self:false`) |
| same | | app → botd `watch` | `{}`. Sent once on subscribe and every 5 s by the phone; botd streams about 1 fps for 15 s after each watch | `:591`, `PhoneComputer.swift:46-51` |
| same | | app → botd `input` | `{type:"tap", x:0..1, y:0..1}` / `{type:"text", text}` (max 500) / `{type:"key", key: Return|BackSpace|Tab|Escape|Up|Down|Left|Right|Home|End|Page_Up|Page_Down|Delete}` / `{type:"scroll", dy:±n}` / `{type:"control", on: bool}` | `:605-608`, `PhoneComputer.swift`, `screen-relay.ts:17-47` |
| `call:<callId>` (callId = lowercase UUID per call, `Call.swift:50`) | no | botd → app `audio` (sent with REST `httpSend`) | `{seq, text, mp3?: base64 MP3}`, `{seq, text, error}`, or the final `{seq, text:"", done:true, error?:"voice"}` | app `:697-718`; botd `voice.ts:103-149` |
| `voice:<uid>` | no | app → botd `warm` (sent with REST `httpSend`; the channel is removed right after) | `{voice: string}` | app `:721-726`; botd `agent.ts:150`, `supabase-store.ts:53-57` |

- The screen channel is used only by the iPhone (`PhoneComputer.swift`). The Mac shows the VM screen over VNC directly.
- In supabase-js:
  - Private channel: `supabase.channel(\`screen:${uid}\`, { config: { private: true } })`.
  - Listening: `.on('broadcast', { event: 'frame' }, m => m.payload)`.
  - Sending over the socket: `channel.send({ type: 'broadcast', event, payload })`.
  - REST sends: `channel.httpSend(event, payload)` in newer supabase-js; older versions fall back to REST when you `send` on an unsubscribed channel.

## 2.9 Writes

`sealed(...)` means E2E sealing when this device holds the key (see §3). The UUIDs the app generates for `duplicateBot`/`importBot` are lowercase; `client_id` is `UUID().uuidString`, which is **uppercase**.

| Op | Code | Supabase call |
|---|---|---|
| createBot | `:398-400` | `rpc("create_bot", {p_name: name ?? "Novo Bot"})` |
| deleteConversation | `:401-403` | `conversations.delete().eq(id).eq(kind,"group")` |
| createGroup | `:404-413` | `rpc("create_group", {p_title: sealed(title) or explicit null, p_bot_ids})`, returns the uuid string. **`p_title` must always be sent**: PostgREST picks the function overload by the parameter names present |
| setEngine | `:414-417` | `bots.update({model: engine or explicit null}).eq(id)` |
| setAvatar | `:418-429` | `bots.update({avatar_seed?}, {avatar_url?: "" → null})` |
| updateDraft | `:430-434` | `messages.update({body: sealed(body), payload: sealed({...payload, draft_status})}).eq(id)` |
| setReviewRules | `:445-449` | `user_settings.update({auto_review_rules}).eq(user_id)` |
| setLocalExecution | `:450-453` | `user_settings.update({local_execution})` |
| setPinned | `:454-456` | `conversations.update({pinned}).eq(id)` |
| cancelRun | `:457-459` | `runs.update({status:"cancelled"}).eq(id).in(status,[queued,running,waiting_user])`. botd watches for this and aborts the run (`agent.ts:69-72`) |
| setDefaultEngine | `:465-468` | `user_settings.update({default_model}).eq(user_id)` |
| setPrimaryBot | `:479-482` | `user_settings.update({primary_bot_id})` |
| setBotsPaused | `:483-486` | `user_settings.update({bots_paused})` |
| duplicateBot | `:488-506` | Read `bots.select("name,label,description,avatar_seed,avatar_url,model").eq(id)`, then insert a bot `{id, user_id, name: "X (cópia)"[0..60], label, description: sealed, avatar_seed, avatar_url, model}`, a conversation `{id, user_id, kind:"direct"}`, and `conversation_bots {conversation_id, bot_id, user_id}`. Then copy `memories.select("kind,text").eq(bot_id)` as `{user_id, bot_id, kind, text: sealed}`. No intro run |
| importBot | `:507-544` | Bot (name[0..60], label[0..40], description sealed[0..4000], avatar_url only if under 400 000 chars), conversation, link. Skills: read existing slugs, de-duplicate as `base[0..36]-2`, `-3`…, max 50, then `upsert(onConflict:"user_id,slug", ignoreDuplicates:true)` with `when_to_use`/`instructions` sealed and `status:"active"`. Memories: up to 40, `kind:"fact"`, text sealed[0..500]. Then `runs.insert({user_id, bot_id, conversation_id, intro:true})` |
| setHidden / renameBot / deleteBot | `:545-553` | `bots.update({hidden})` / `bots.update({name})` (not sealed) / `bots.delete()` |
| send | `:556-576` | `rpc("send_message", {p_conversation, p_body: sealed(body), p_client_id, p_payload: sealed(payload), p_mentions?})`. The payload is `{attachments?: [Attachment.json], reply_to?}`. `p_mentions` is included **only when E2E is on** (see below) |
| sendInThread | `:577-579` | Same RPC, payload `{thread_parent_id}`. That key stays readable even when sealed |
| sendCallMessage | `:690-694` | Same RPC with a new `client_id`. The payload is `{voice_call, voice, speed}`, or `{voice_call, call_end:true}` for the hang-up, whose body is "A ligação terminou." |
| downloadFile | `:620-624` | `storage.from("uploads").download(path)`, then `openBytes`. Returns nil (a 403 error) when the file is sealed and the key is missing |
| upload (iPhone) | `:625-646` | See below |
| renameGroup | `:647-650` | `rpc("rename_group", {p_conversation, p_title: sealed})` |
| add/removeGroupMember | `:651-658` | `rpc("add_group_member" / "remove_group_member", {p_conversation, p_bot})` |
| addConnector | `:659-669` | `connectors.insert({user_id, kind, provider, display_name, url: config.url, config, approval, catalog_id}).select("id").single()`, then `addSkills` |
| addSkills | `:670-677` | `skills.upsert([{user_id, name, slug, when_to_use: sealed, instructions: sealed, status:"active", connector_id}], onConflict:"user_id,slug", ignoreDuplicates:true)` |
| updateConnector | `:678-684` | `connectors.update({status?, approval?}).eq(id)` |
| deleteConnector / updateConnectorConfig | `:685-689` | `delete().eq(id)` / `update({config})` |
| setRoutineEnabled | `:729-740` | `routines.update({enabled, next_run_at: null only when enabling})` |
| deleteSkill / deleteRoutine | `:741-742` | `delete().eq(id)` |
| testRoutine | `:744-749` | `routine_runs.insert({user_id, routine_id, scheduled_for: now ISO, is_test:true, status:"queued"})` |
| registerFile (Mac) | `:750-758` | `files.insert({user_id, bot_id, conversation_id, origin:"user_upload", name: sealed, mime, size_bytes, local_path}).select("id").single()` |
| toggleReaction | `:759-767` | `reactions.delete().eq(message_id).eq(by_kind,"user").eq(emoji).select("id")`. If nothing was deleted, insert `{user_id, message_id, by_kind:"user", emoji}` |
| addMemory / deleteMemory | `:768-772` | `memories.insert({user_id, bot_id, kind, text: sealed})` / `delete` |
| saveDraft | `:773-775` | `conversations.update({draft: sealed})` |
| updateBot | `:776-787` | `bots.update({label?: "" → null, description?: sealed})` |
| markRead | `:788-790` | `conversations.update({last_read_at: Date().ISO8601Format()})`. Note: **whole seconds, no fraction** |
| setRoutineHookSecret | `:791-794` | `routines.update({hook_secret, trigger_config})`. For Slack the app sets `trigger_config.secret_set = true` (`AppModel.swift:819-824`) |
| markUnread | `:795-798` | `last_read_at = before - 1 s` (with fraction). `before` is the newest bot message's `created_at` |
| answer | `:799-801` | `rpc("answer_question", {p_question, p_answer: sealed})` |
| dismiss | `:802-804` | `questions.update({status:"dismissed"}).eq(id).eq(status,"open")` |
| decide | `:805-809` | `approvals.update({status, decided_at}).eq(id).eq(status,"pending")`. botd reacts through Realtime |
| setE2ECheck | `:198-201` | `e2e_keys.upsert({user_id, check_value}, onConflict:"user_id")` |

**`upload(fileAt:)` in full:**
1. Reject files over 150 MB.
2. Stored name:
   - E2E off: `<first 6 chars of UUID, lowercased>-<name with [^A-Za-z0-9._-] replaced by _>`.
   - E2E on: `<lowercase uuid>.<lowercased extension>`.
3. Storage path is `<uid>/<stored>` in bucket `uploads`.
4. Body is `sealBytes` when E2E is on. Content type is the mime from the file extension, or `application/octet-stream` when E2E is on.
5. `files.insert({…, origin:"user_upload", name: sealed(name), local_path: "~/BotComputer/workspace/anexos/<stored>", storage_path}).select("id").single()`.
6. Returns `Attachment(path: "anexos/<stored>", storagePath)`.

**`p_mentions` logic** (`:381-394`, `:556-570`):

```ts
async function mentionsParam(body: string, convId: string): Promise<string[] | undefined> {
  if (!E2E.current) return undefined;          // omit the key entirely
  const ids = index.botIds(convId);
  if (ids.length <= 1) return [];               // [] = nobody named → all members get runs
  const { data } = await sb.from("bots").select("id,name").in("id", ids);
  return (data ?? []).filter(b => mentions(body, b.name)).map(b => b.id);
}
// Same rule as SQL mentions(): first occurrence of "@name" (case-insensitive),
// not followed by a letter, digit or "_".
function mentions(body: string, name: string): boolean {
  if (!name) return false;
  const lb = body.toLowerCase(), i = lb.indexOf("@" + name.toLowerCase());
  if (i < 0) return false;
  const next = lb[i + 1 + name.length];
  return next === undefined || !/[\p{L}\p{N}_]/u.test(next);
}
```

Pass `body` here unsealed.

## 2.10 Optimistic updates and `client_id`

- **No optimistic messages.** `AppModel.send` (`AppModel.swift:704-725`):
  - It generates `clientId = UUID().uuidString` once.
  - On the Mac, it copies attachments into `~/BotComputer/workspace/anexos/<6hex>-<name>` and calls `registerFile` for each.
  - It then calls `send`.
  - The message only appears through the Realtime echo. `send_message` returns the existing row when the `(user_id, client_id)` pair already exists (unique index `messages_client_id`). There is no automatic retry.
- **Optimistic local mutations happen before the store call** in AppModel:
  - `decideDraft` (`:149-155`), `renameGroup` (`:620-624`), `add/removeGroupMember` (`:626-635`; 2–6 members checked on the client), `setHidden` (`:638-644`), `setAvatarSeed` (`:651-656`: sets the photo to nil and sends `photo:""` if one existed).
  - `setAvatarPhoto` (`:658-667`: a 256 px square PNG data URL), `setConnectorEnabled/Config/Approval`, `removeConnector` (`:786-810`), `setSlackSecret` (`:819-824`), `setRoutineEnabled` (`:832-836`).
  - `deleteSkill`, `deleteRoutine` (`:864-872`), `saveDraft` (`:877-881`, skipped if unchanged), `markUnread` (`:909-914`), `setPrimary`, `setLocalExecution`, `setReviewRules` (`:126-136`: trim, collapse double spaces, de-dupe, 120 chars max per rule, policy 2000 chars max).
- **Errors** go to the `lastError` banner through `perform` (`:605-610`).

## 2.11 Settings rows

- `user_settings` updates use `.update().eq("user_id")`, so they assume the row exists.
- botd inserts the row if it's missing (`botd/src/supabase-store.ts:212-214`). `saveProfile` upserts it.

---

# 3. E2E: algorithm, call sites, key handling

## 3.1 Format (`E2E.swift:8-39`, `botd/src/e2e.ts:13-49`)

- **Algorithm:** AES-256-GCM with one 32-byte key per account. Nonce is 12 random bytes; tag is 16 bytes.
- **Text:**
  - Sealed form: `"e1:" + base64(nonce ‖ ciphertext ‖ tag)`, using standard padded base64. This is the same layout as CryptoKit's `SealedBox.combined`.
  - The plaintext is the string's UTF-8.
  - `seal("")` and `seal(alreadySealed)` return the input unchanged.
  - `open`:
    - A value without the `e1:` prefix passes through unchanged (plaintext from before encryption).
    - If the key is missing or wrong, or decryption fails, it returns null.
    - Readers then show `LOCKED = "🔒 Mensagem protegida"`.
- **JSON columns:** the whole value is sealed into an object, `{"e1": seal(JSON.stringify(value))}`.
  - Two things stay readable alongside it: `attachments: [{file_id}]` when `value.attachments` is an array (missing `file_id` becomes null), and `thread_parent_id` when it is a string.
  - Skipped: null/undefined, an empty object `{}`, and values that are already sealed. An empty array `[]` **is** sealed, on both sides.
  - `openJSON` returns `{locked:true}` when it can't open the value or parse the JSON.
- **Files:** `"BOTSE1"` (6 ASCII bytes) ‖ nonce(12) ‖ ciphertext ‖ tag(16).
  - Bytes without the magic prefix pass through. If the key is missing or wrong, the result is null.
- **Key check:** `CHECK_TEXT = "bots-e2e-ok"`. `keyMatches(key, check)` is `open(key, check) === "bots-e2e-ok"`.

## 3.2 Sealed fields (Swift `E2E.fields` `:44-56` is identical to botd `FIELDS` `e2e.ts:54-66`)

| table | text columns | json columns |
|---|---|---|
| messages | body | payload |
| approvals | summary | payload |
| questions | prompt, answer | options |
| memories | text | — |
| conversations | title, draft | — |
| bots | description | — |
| routines | name, instructions | — |
| routine_runs | summary | — |
| skills | when_to_use, instructions | — |
| runs | error | — |
| files | name | — |

Never sealed: ids, kinds, timestamps, `bots.name`/`label`, `skills.name`/`slug`, connectors, user_settings, reactions, `files.mime`/`storage_path`/`local_path`.

- **`sealRow`** seals string text columns, and any JSON column present in the row.
- **`openRow`** only touches text values that are sealed and JSON values that are sealed objects.
  - The Swift version short-circuits when the raw bytes don't contain `"e1:"` anywhere (`:96`, `:105`).
- **Where the app opens rows:** snapshot reads (`decode(table,…)`, `:363-365`) and Realtime upserts (`:339-352`).
- **Where the app seals:** it never calls `sealRow` on writes. It calls the individual helpers `sealed(text)`, `sealed(text?)` and `sealed(payload)` (`:369-379`) on exactly these values:
  - `create_group.p_title`, `rename_group.p_title`
  - `messages.body` + `payload` (send, updateDraft, call messages)
  - `answer_question.p_answer`
  - `bots.description` (updateBot, duplicateBot, importBot)
  - `memories.text`
  - `skills.when_to_use`/`instructions`
  - `files.name` (registerFile, upload)
  - `conversations.draft`
- **Payload sealing** (`:371-379`) skips empty payloads. Because `draft_status` is added before sealing, it ends up **inside** the `e1` blob.
- **botd** seals everything it writes through `sealRow` (`supabase-store.ts:393-407`) and opens everything it reads (`:206`, `:345`).

## 3.3 Byte-compatible TS (WebCrypto, works in the renderer)

```ts
const PREFIX = "e1:", LOCKED = "🔒 Mensagem protegida", CHECK_TEXT = "bots-e2e-ok";
const MAGIC = new TextEncoder().encode("BOTSE1");
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford base32, no I L O U

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));                // padded std base64
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

export type E2EKey = { raw: Uint8Array; key: CryptoKey };
export async function importKey(raw: Uint8Array): Promise<E2EKey> {
  if (raw.length !== 32) throw new Error("key must be 32 bytes");
  return { raw, key: await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]) };
}
export const newKey = () => importKey(crypto.getRandomValues(new Uint8Array(32)));

async function gcmSeal(k: E2EKey, plain: Uint8Array) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, k.key, plain)); // ct ‖ tag
  return cat(iv, ct);
}
async function gcmOpen(k: E2EKey, combined: Uint8Array) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: combined.subarray(0, 12), tagLength: 128 }, k.key, combined.subarray(12)));
}

export const isSealed = (v: unknown): v is string => typeof v === "string" && v.startsWith(PREFIX);
export async function seal(k: E2EKey, text: string) {
  if (text === "" || isSealed(text)) return text;
  return PREFIX + b64(await gcmSeal(k, new TextEncoder().encode(text)));
}
export async function open(k: E2EKey | null, v: string): Promise<string | null> {
  if (!isSealed(v)) return v;
  if (!k) return null;
  try { return new TextDecoder().decode(await gcmOpen(k, unb64(v.slice(PREFIX.length)))); } catch { return null; }
}

export const FIELDS: Record<string, { text?: string[]; json?: string[] }> = {
  messages: { text: ["body"], json: ["payload"] }, approvals: { text: ["summary"], json: ["payload"] },
  questions: { text: ["prompt", "answer"], json: ["options"] }, memories: { text: ["text"] },
  conversations: { text: ["title", "draft"] }, bots: { text: ["description"] },
  routines: { text: ["name", "instructions"] }, routine_runs: { text: ["summary"] },
  skills: { text: ["when_to_use", "instructions"] }, runs: { text: ["error"] }, files: { text: ["name"] },
};
export const isSealedJSON = (v: unknown): v is { e1: string } =>
  typeof v === "object" && v !== null && !Array.isArray(v) && isSealed((v as any).e1);
export async function sealJSON(k: E2EKey, v: unknown): Promise<unknown> {
  if (v == null || isSealedJSON(v)) return v;
  if (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0) return v;
  const out: Record<string, unknown> = { e1: await seal(k, JSON.stringify(v)) };
  const o = v as any;
  if (Array.isArray(o.attachments)) out.attachments = o.attachments.map((a: any) => ({ file_id: a?.file_id ?? null }));
  if (typeof o.thread_parent_id === "string") out.thread_parent_id = o.thread_parent_id;
  return out;
}
export async function openJSON(k: E2EKey | null, v: unknown) {
  if (!isSealedJSON(v)) return v;
  const t = await open(k, v.e1);
  if (t === null) return { locked: true };
  try { return JSON.parse(t); } catch { return { locked: true }; }
}
export async function sealRow<T extends Record<string, unknown>>(k: E2EKey | null, table: string, row: T): Promise<T> {
  const f = FIELDS[table]; if (!k || !f) return row;
  const out: any = { ...row };
  for (const c of f.text ?? []) if (typeof out[c] === "string") out[c] = await seal(k, out[c]);
  for (const c of f.json ?? []) if (c in out) out[c] = await sealJSON(k, out[c]);
  return out;
}
export async function openRow<T extends Record<string, unknown>>(k: E2EKey | null, table: string, row: T): Promise<T> {
  const f = FIELDS[table]; if (!f) return row;
  let out: any = null;
  for (const c of f.text ?? []) if (isSealed(row[c])) { out ??= { ...row }; out[c] = (await open(k, row[c] as string)) ?? LOCKED; }
  for (const c of f.json ?? []) if (isSealedJSON(row[c])) { out ??= { ...row }; out[c] = await openJSON(k, row[c]); }
  return out ?? row;
}
export async function sealBytes(k: E2EKey, bytes: Uint8Array) { return cat(MAGIC, await gcmSeal(k, bytes)); }
export async function openBytes(k: E2EKey | null, b: Uint8Array): Promise<Uint8Array | null> {
  if (b.length < 6 || !MAGIC.every((x, i) => b[i] === x)) return b;
  if (!k) return null;
  try { return await gcmOpen(k, b.subarray(6)); } catch { return null; }
}

// Recovery code: 32-byte key + first 3 bytes of SHA-256(key) = 35 bytes = 280 bits
// = 56 base32 chars, in 14 groups of 4 joined by "-".
const sha256 = async (u: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", u));
export async function recoveryCode(raw: Uint8Array): Promise<string> {
  const bytes = cat(raw, (await sha256(raw)).subarray(0, 3));
  let bits = ""; for (const x of bytes) bits += x.toString(2).padStart(8, "0");
  let s = ""; for (let i = 0; i + 5 <= bits.length && s.length < 56; i += 5) s += ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
  return s.match(/.{4}/g)!.join("-");
}
export async function keyFromRecoveryCode(code: string): Promise<Uint8Array | null> {
  const clean = code.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (clean.length !== 56) return null;
  let bits = "";
  for (const ch of clean) { const v = ALPHABET.indexOf(ch); if (v < 0) return null; bits += v.toString(2).padStart(5, "0"); }
  const bytes = Uint8Array.from(bits.slice(0, 280).match(/.{8}/g)!.map(b => parseInt(b, 2)));
  const key = bytes.subarray(0, 32), sum = bytes.subarray(32, 35), h = await sha256(key);
  return h[0] === sum[0] && h[1] === sum[1] && h[2] === sum[2] ? key.slice() : null;
}
export const QR_SCHEME = "bots-key:";
export const qrText = async (raw: Uint8Array) => QR_SCHEME + await recoveryCode(raw);
export const keyFromQR = (s: string) => s.startsWith(QR_SCHEME) ? keyFromRecoveryCode(s.slice(QR_SCHEME.length)) : Promise.resolve(null);
export const keyMatches = async (k: E2EKey, check: string) => (await open(k, check)) === CHECK_TEXT;
```

**Test vectors** (`BotMac/Tests/BotMacTests.swift:12-28`, `botd/test/e2e.test.ts:65-73`):
- Key (base64): `AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=` (bytes 0x00…0x1f).
- `open(key, "e1:2k2nkNxRrwnVnHPlduGa6TgoXtdNNKGFSCTerUP8M09u3rm3RMeomrCqEo4=")` must return `"Olá, Bots! 🔒"`.
- `recoveryCode(key)` must return `000G-40R4-0M30-E209-185G-R38E-1W81-24GK-2GAH-C5RR-34D1-P70X-3RFP-63ED`.
- Changing the first character to `1` must make decoding fail (checksum).

**Recovery-code details** (Swift `:131-163`):
- 56 characters in 14 groups of 4.
- Decoding is forgiving: case-insensitive, whitespace and `-` stripped, `O`→`0`, `I`/`L`→`1`. `U` is rejected.
- The key screen enables its button once the input has 50 or more characters (`E2EViews.swift:202`).
- **QR:** the text is `"bots-key:" + recoveryCode` (`E2E.swift:200-207`). It is rendered with `PhoneQRDialog.qr` and scanned only on iOS (`E2EViews.swift:236-257`).

## 3.4 Key storage

- **Mac:** `~/Library/Application Support/BotClone/e2e.key`. The content is base64 of the 32 raw bytes with no newline, written atomically, then chmod 0600 (`E2E.swift:172-181`).
  - `load` trims the text, decodes the base64, and requires exactly 32 bytes.
  - botd reads the same file: `loadKey(dataDir)` trims, base64-decodes, and requires 32 bytes (`e2e.ts:22-27`).
- **iOS:** Keychain generic password, `service "bots.e2e"`, `account "key"`, `AfterFirstUnlockThisDeviceOnly`.
- **In memory:** `E2E.current` (`:16-21`) is the key in use. It is cleared on sign-out (`AppModel.swift:560`).

## 3.5 Flows (`AppModel.swift:565-601`)

**State on connect** (`loadEncryption`, `:572-577`):

| `e2eCheck()` result | Local key | State |
|---|---|---|
| nil | any | `.off`, `current = nil` |
| a value | loaded and `matches(check)` | `.on`, `current = key` |
| a value | missing, or doesn't match | `.needsKey`, `current = nil`. `connect()` stops and shows `EncryptionKeyScreen` |

**Turning it on** (Mac only). The Settings button is iOS-hidden (`E2EViews.swift:59-64`).
1. `E2E.newKey()` generates a key.
2. `EncryptionSetupSheet` shows the recovery code. The "Ativar" button stays disabled until the "I saved it" toggle is on.
3. `turnOnEncryption(key)` (`:581-589`):
   - `E2EKeyStore.save(key)`
   - `setE2ECheck(seal(key, "bots-e2e-ok"))`, an upsert into `e2e_keys`
   - `current = key`, state `.on`
   - `MacSetup.load(restart: true)`, which does `launchctl bootout gui/<uid>/com.pedroalencar.botclone.botd`, waits, then `bootstrap gui/<uid> ~/Library/LaunchAgents/<label>.plist` (`Setup.swift:76-90`).
4. botd at start (`main.ts:57-58`, `supabase-store.ts:256-262`, `:272-292`):
   - `loadKey` reads the key.
   - `checkKey` reads `e2e_keys.check_value` (`maybeSingle`). On an error, no row, or a mismatch, botd sets the key to null and stays unencrypted.
   - If the key is valid, `sealHistory()` rewrites every row that still has readable content:
     - per table in `FIELDS`, in pages of 500 ordered by `id`
     - only rows where `needsSealing` is true
     - each one with `update(sealRow(...)).eq(id)`

**Adding a device** (`useKey`, `:592-601`):
1. The key comes from a QR scan (iPhone) or a typed recovery code (Mac or iPhone).
2. The app re-reads `e2eCheck()` and requires `matches`.
3. It saves the key locally and sets `current = key`, state `.on`.
4. On the Mac it restarts botd, then calls `connect()`.

**Turning it off:** there is no flow for this. Nothing ever deletes `e2e_keys` or `e2e.key`.

---

# 4. `supabase/migrations`

`all-migrations.sql` is the same SQL concatenated, wrapped in `begin;`, plus `_migrations` bookkeeping.

## 4.1 Tables (final shape)

- **`user_settings`** (0001:15-26, plus 0011, 0014, 0018, 0023, 0024)
  - `user_id uuid PK → auth.users` (cascade)
  - `timezone text default 'America/Sao_Paulo'`
  - `theme text default 'system'`, check system/light/dark
  - `language text default 'system'`
  - `default_model text default 'auto'`
  - `local_execution text default 'always_ask'`, check always_ask/auto_review/allow_all/off
  - `onboarding_done bool default false`
  - `auto_review_rules jsonb default '{"allow":[],"ask":[]}'`, must be an object
  - `display_name text` (max 60), `avatar_url text` (max 400 000), `avatar_seed text` (max 40)
  - `profile_done bool default false`, `bots_paused bool default false`
  - `primary_bot_id uuid → bots` (on delete set null)
  - `created_at`, `updated_at`
- **`computers`** (0001:30-43, plus 0003, 0005)
  - `id`, `user_id`, `name text`
  - `kind` host/vm/cloud, default host
  - `status` asleep/waking/awake/busy/offline/error, default asleep
  - `last_seen_at`, `daemon_version`, `snapshot_ref`, `model text`
  - `engines jsonb default '[]'`
  - `created_at`, `updated_at`
  - Unique index: one per user where `kind <> 'cloud'`
- **`bots`** (0001:46-62)
  - `id`, `user_id`
  - `name text` (1–60 chars)
  - `label`, `description text default ''`
  - `avatar_seed text default hex(6 random bytes)`
  - `avatar_url`, `accent_color`, `model` (null means use the default)
  - `pinned`, `hidden`, `sort_order int`
  - `created_at`, `updated_at`
- **`conversations`** (0001:65-78, plus 0015, 0018)
  - `id`, `user_id`
  - `kind` direct/group/pair
  - `title`, `last_message_at`, `last_read_at`
  - `draft text default ''`
  - `pinned`, `hidden`, `created_at`, `updated_at`
- **`conversation_bots`**: `conversation_id → conversations` (cascade), `bot_id → bots` (cascade), `user_id`. PK `(conversation_id, bot_id)`. Replica identity full (0008:56).
- **`messages`** (0001:91-113, plus 0004, 0018)
  - `id`, `user_id`
  - `conversation_id` (cascade)
  - `author_kind` user/bot/system
  - `author_bot_id → bots` (set null)
  - `kind` text/file/voice/question/approval/draft/handoff/routine_result/status/connector_card/chart/widget
  - `body text default ''`, `payload jsonb default '{}'`
  - `status` pending/streaming/done/error, default done
  - `thread_parent_id → messages` (cascade)
  - `client_id text`, `created_at`, `updated_at`
  - Check: `author_kind='bot' or author_bot_id is null`
  - Unique `(user_id, client_id)` where `client_id` is not null
  - Trigram index on `body`
- **`questions`**
  - `id`, `user_id`
  - `message_id` unique (cascade)
  - `bot_id` (cascade), `prompt text`
  - `options jsonb default '[]'`
  - `allow_custom bool default true`
  - `answer`, `status` open/answered/dismissed
  - `answered_at`, `created_at`
- **`approvals`**
  - `id`, `user_id`, `message_id` unique, `bot_id`
  - `run_id → runs` (set null)
  - `kind` local_exec/shell/email_draft/slack_draft/step/login_handoff
  - `summary`, `payload jsonb`
  - `status` pending/approved/rejected/expired/edited
  - `decided_at`, `expires_at`, `created_at`
- **`runs`** (0001:152-178, plus 0005)
  - `id`, `user_id`, `bot_id`, `conversation_id`
  - `trigger_message_id` (set null), `routine_id` (set null)
  - `model default 'auto'`, `intro bool`
  - `status` queued/running/waiting_user/done/error/cancelled
  - `claimed_by → computers`, `claimed_at`
  - `input_tokens`, `output_tokens`, `cost_microusd bigint`
  - `error`, `started_at`, `finished_at`, `created_at`
  - `engine`, `engine_session`
  - Unique index `one_active_run_per_bot (bot_id) where status in (running, waiting_user)`
- **`run_steps`**: `id`, `user_id`, `run_id`, `seq`, `kind` model/tool_call/tool_result/screenshot/note, `tool`, `data jsonb`. Unique `(run_id, seq)`. The app doesn't use it.
- **`files`**
  - `id`, `user_id`
  - `bot_id`, `conversation_id`, `message_id` (all set null)
  - `origin` user_upload/bot_output
  - `name`, `mime`
  - `size_bytes bigint` (0–157286400)
  - `storage_path`, `local_path` (both nullable), `created_at`
- **`memories`**
  - `id`, `user_id`, `bot_id`
  - `kind` preference/fact/summary, `text`
  - `source_run_id`, `created_at`, `updated_at`
  - Check: length 1–500, or `like 'e1:%'` and length ≤ 1200 (0028:19-21)
- **`skills`** (plus 0017, 0019)
  - `id`, `user_id`, `name`, `slug`
  - `when_to_use default ''`, `instructions`
  - `status` draft/active/archived, default draft
  - `bot_id → bots` (cascade), `connector_id → connectors` (cascade)
  - `created_at`, `updated_at`
  - Unique `(user_id, slug)`
- **`bot_skills`**: `(bot_id, skill_id)` PK, `user_id`. Unused.
- **`routines`** (plus 0020, 0022)
  - `id`, `user_id`, `bot_id` (cascade)
  - `name`, `cron`, `timezone`, `instructions`
  - `enabled default true`, `next_run_at`, `last_run_at`
  - `trigger` schedule/github/slack, default schedule
  - `trigger_config jsonb default '{}'`
  - `hook_secret text default hex(24 random bytes)`
  - `created_at`, `updated_at`
- **`routine_runs`**
  - `id`, `user_id`, `routine_id` (cascade), `run_id` (set null)
  - `scheduled_for`, `is_test`
  - `status` queued/running/done/error/skipped
  - `summary`, `event jsonb`, `created_at`
  - Unique `(routine_id, scheduled_for, is_test)`
- **`connectors`** (plus 0013, 0025)
  - `id`, `user_id`
  - `kind` mcp/oauth/builtin, default mcp
  - `provider`, `display_name`, `url`, `keychain_ref`
  - `status` connected/needs_auth/error/disabled
  - `config jsonb default '{}'` (must be an object)
  - `approval` ask/auto/free, default ask
  - `catalog_id`, `created_at`, `updated_at`
- **`devices`**
  - `id`, `user_id`
  - `platform` macos/ios
  - `apns_token`
  - `notify_results`, `notify_questions`, `notify_approvals` (all default true)
  - `last_seen_at`, `created_at`
  - Unique `(user_id, apns_token)`
- **`reactions`** (0007)
  - `id`, `user_id`, `message_id` (cascade)
  - `by_kind` user/bot, `by_bot_id` (cascade)
  - `emoji` (1–16 chars), `created_at`
  - Check: `(by_kind='bot') = (by_bot_id not null)`
  - Unique `(message_id, by_kind, coalesce(by_bot_id, zero-uuid), emoji)`
- **`access`** (0026): `user_id PK`, `email`, `name`, `status` pending/approved/denied (default pending), `requested_at`, `decided_at`.
- **`access_admins`** (0026): `email PK`, not seeded: whoever hosts adds their own e-mail.
- **`e2e_keys`** (0028): `user_id PK default auth.uid()`, `check_value text not null`, `created_at`.

## 4.2 RLS

- **0001:** policy `owner_all` (`user_id = auth.uid()`) on all base tables.
- **0002:** for the child tables (`conversation_bots`, `messages`, `questions`, `approvals`, `runs`, `run_steps`, `files`, `memories`, `bot_skills`, `routines`, `routine_runs`), it is split into `owner_read`, `owner_delete`, `owner_insert` and `owner_update`.
  - Insert and update also require every foreign key to point at a row the caller can see, via `mine(regclass, uuid)`.
- **`reactions`** (0007:19-22): read, delete and insert policies only. **No update.**
- **0026:** a restrictive `approved_only` policy, `is_approved()`, on every public table that has a `user_id`, except `access`.
  - `access` itself: select for your own row or the admin; update for the admin only.
- **`e2e_keys`:** `e2e_keys_own` for all operations, plus `approved_only` (0028:12-16).
- **Storage bucket `uploads`** (0009): private, 150 MB limit. Select, insert and delete are allowed only when the first folder segment is `auth.uid()::text`. **No update policy**, yet botd uploads with `upsert:true`.
- **`realtime.messages`** (0016): select and insert only when `realtime.topic() = 'screen:' || auth.uid()`.

## 4.3 Functions and RPCs

| Function | Signature | What it does |
|---|---|---|
| `set_updated_at()` | trigger | `new.updated_at = now()`. Applied on update to user_settings, computers, bots, conversations, messages, memories, skills, routines, connectors (0001:341-344) |
| `create_bot` | `(p_name text default 'Novo Bot', p_description text default '') → uuid`, invoker | Inserts the bot, a direct conversation, the `conversation_bots` link, and an intro run (`model` = user default or 'auto', `intro = true`) |
| `claim_run` | `(p_computer uuid) → runs`, invoker | Picks the oldest queued run whose bot has no running/waiting run with `finished_at` null. Runs triggered by a user message go first. Sets it running (`claimed_by/at`, `started_at`). Final version is 0027:9-18 |
| `send_message` | `(p_conversation uuid, p_body text, p_client_id text default null, p_payload jsonb default '{}', p_mentions uuid[] default null) → messages` | See below. Final version is 0028:26-61 |
| `answer_question` | `(p_question uuid, p_answer text) → messages` | Sets the question answered. The answer is kept whole if sealed, else trimmed to 2000 chars. Raises P0002 if the question isn't open. Inserts a user text message with payload `{answers_question_id}` and a run for `q.bot_id` (0028:65-78) |
| `delete_my_account` | `() → void`, security definer | Deletes the `auth.users` row; everything cascades. Execute is granted to `authenticated` only |
| `mine` | `(regclass, uuid) → bool` | Ownership check used by the RLS policies |
| `delete_direct_conversations` | trigger, before delete on bots | Deletes the bot's `direct` and `pair` conversations (0015:8-15) |
| `mentions` | `(p_body, p_name) → bool`, immutable | `@name`, case-insensitive, first occurrence, the next char not `[[:alnum:]_]` (0008:4-10) |
| `create_group` | `(p_title text, p_bot_ids uuid[]) → uuid` | 2–6 distinct bots, all yours. The title goes through `e2e_clip(…, 80)`. Inserts the conversation with `last_message_at = now()`, plus the links (0028:86-100) |
| `rename_group` | `(p_conversation uuid, p_title text) → void` | Only `kind='group'` conversations you own. Title through `e2e_clip`. Otherwise raises 'not your group' |
| `add_group_member` | `(p_conversation uuid, p_bot uuid) → void` | Idempotent; max 6. Inserts the link and a system `status` message "`<name> entrou no grupo`" with payload `{member, joined:true}` (0012:12-26) |
| `remove_group_member` | `(p_conversation uuid, p_bot uuid) → void` | Min 2. Deletes the link and inserts "`<name> saiu do grupo`" with `{member, joined:false}` |
| `e2e_clip` | `(p text, n int) → text` | A sealed value is returned unchanged. Otherwise `nullif(left(trim(p), n), '')` |
| `is_admin()` | `→ bool`, definer | The caller's email is in `access_admins` (case-insensitive) |
| `is_approved()` | `→ bool`, definer | Admin, or an `access` row with status 'approved' |
| `request_access()` | trigger after insert on `auth.users` | Inserts an `access` row with `name` from metadata `full_name`, `name` or `user_name` |
| `check_routine_limit()` | trigger, before insert on routines | Max 50 routines per bot |
| `trim_routine_runs()` | trigger, after insert on routine_runs | Keeps the newest 20 runs per routine |
| `bump_conversation()` | trigger, after insert on messages | Sets `conversations.last_message_at = new.created_at` |
| `refuse_user_in_pair()` | trigger, before insert on messages | Raises if `author_kind='user'` and the conversation is a pair |
| `bots_set_primary()` | trigger, after insert on bots | Sets `user_settings.primary_bot_id` if it is null |

**`send_message`** (final, 0028:26-61) step by step:
1. Raise 'message is empty' when the body is blank **and** there are no attachments.
2. If `p_client_id` matches an existing message for this user, return that message (idempotency).
3. Insert a user text message. The body is kept whole if it is sealed; otherwise it is cut to 20 000 chars. `thread_parent_id` comes from `p_payload->>'thread_parent_id'`.
4. Update `files.message_id` for each `p_payload.attachments[].file_id`.
5. Update the conversation: `draft = ''`, `last_read_at = m.created_at`.
6. Queue runs:
   - If `p_mentions` is not null, queue a run for the listed bots that are members. An empty array means "nobody named", so every member gets a run.
   - Otherwise use the SQL `mentions()` rule on the body: if anyone is @named, only they get runs; if nobody is, everyone does.

## 4.4 Realtime publication

- `supabase_realtime` contains: `messages`, `questions`, `approvals`, `runs`, `conversations`, `conversation_bots`, `bots`, `computers`, `files` (0001:432); `reactions`, `memories` (0007); `routines`, `routine_runs` (0010); `connectors` (0013); `skills` (0017).
- **Not published:** `user_settings`, `e2e_keys`, `access`, `devices`. The app reads these on demand.
- **Replica identity full:** `messages`, `runs`, `approvals`, `questions`, `reactions`, `memories`, `conversation_bots`.

---

# 5. `supabase/functions`

All five are deployed with "Verify JWT" off; each checks the caller itself.

**`device-session`** (`device-session/index.ts`):
- Request: `POST`, `Authorization: Bearer <user JWT>`, no body needed.
- Non-POST returns 405 `"POST only"`. A missing or invalid JWT, or a user without an email, returns 401 `"sign in first"`.
- It calls `admin.auth.admin.generateLink({type:"magiclink", email})`.
- Response: 200 `{token_hash, email}`, or 500 with the error text.

**`google-oauth`** (`google-oauth/index.ts:7-9`):
- Request: `POST` with a JWT, JSON body.
- Errors: 405 for non-POST; 404 `{error:"not configured"}` when there's no Google client; 401 `{error:"sign in first"}`; 400 `{error:"send JSON"}`.
- `{action:"config"}` returns `{client_id}`.
- `{action:"exchange", code, code_verifier, redirect_uri}`:
  - `redirect_uri` must match `^http://127\.0\.0\.1:\d+$`, else 400 `{error:"bad request"}`.
  - It forwards to Google's token endpoint and returns `{access_token, refresh_token, expires_in, scope, token_type, error, error_description}` with 200 if Google returned OK, else 400.
- `{action:"refresh", refresh_token}` returns the same shape. botd calls it through `functions.invoke` (`main.ts:60-63`).
- Any other action returns 400 `{error:"unknown action"}`.

**`push`** (`push/index.ts`, `push/apns.ts`). Called by botd only:
- `{ping:true}` returns `{ok:true, configured: bool}`. botd uses this to detect whether the function is deployed.
- `{message_id}`:
  - If APNs isn't set up: `{sent:0, why:"APNs isn't set up yet"}`. If the message isn't found: 404 `{sent:0, why:"no such message"}`.
  - Otherwise it reads the message, bot and devices as the caller (anon key + the caller's auth header).
  - It sends APNs to iOS devices whose preference flag allows it: `notify_questions` for questions, `notify_approvals` for approvals, `notify_results` for everything else.
  - Alert title: "`X tem uma pergunta`", "`… precisa da sua aprovação`", "`… deixou um rascunho`", "`… mandou um áudio`", or just the bot name.
  - Alert body: `"Toque para ler."` if the message body starts with `e1:`; otherwise markdown stripped and cut to 180 chars.
  - Thread id is the `conversation_id`. Tokens answered with 410/400 are set to null.
  - Response: `{sent: n}`.

**`github-hook`** (`github-hook/index.ts`):
- Request: `POST ?r=<routine uuid>`.
- It checks `X-Hub-Signature-256 = sha256=HMAC(hook_secret, body)`. Errors: 404 for an unknown routine, 401 for a bad signature.
- Event `ping` returns `"pong"`. A disabled routine returns 202 `"paused"`.
- It filters by `trigger_config.events`, matching either `event` or `event.action`; a non-match returns 202 `"ignored"`.
- It inserts `routine_runs {status:"queued", is_test:false, scheduled_for: now, event: summarize(...)}` and returns 202 `"queued"`.
- The event summary is `{event, action, repo, by, number, title, url, body ≤1500, comment ≤1500, ref, commits[≤10], conclusion}`.

**`slack-hook`** (`slack-hook/index.ts`):
- Request: `POST ?r=<routine uuid>`.
- It checks `X-Slack-Signature = v0=HMAC(hook_secret, "v0:{ts}:{body}")` with `|now − ts| ≤ 300 s`.
- `url_verification` returns the challenge as text/plain. Retries (`x-slack-retry-num`) return `"retry ignored"`. A disabled routine returns `"paused"`.
- The `wanted()` filter checks event types (default `["message"]`), drops bot messages and edits, then applies the channel and keyword filters.
- It inserts a queued `routine_runs` row with `event: {source:"slack", event, team, channel, by, text ≤1500, reaction, thread, ts}`.
- The app builds the hook URLs as `{base}/functions/v1/{github|slack}-hook?r=<routine id>` (`AppModel.swift:815-817`).

---

# 6. `LocalBotdStore` and the botd local HTTP API

**Discovery** (`DataStore.swift:200-247`):
- Port: `~/Library/Application Support/BotClone/botd.json` → `{port, version, pid}`. botd writes this only in local mode (`main.ts:73-76`); the default port is 4517.
- Token: `BotClone/token`, trimmed (64 hex chars, mode 0600).
- Both files are re-read on every call.
- Base URL `http://127.0.0.1:<port>`, header `Authorization: Bearer <token>`, JSON bodies. Request timeout is 30 s.
- A connection refused or timeout becomes `StoreError.notRunning`. A non-2xx response becomes `.http(code, body.error)`.
- botd compares the full `Authorization` header in constant time; a mismatch returns 401 (`server.ts:238-242`).
- Route ids must match `[0-9a-f-]{36}` (lowercase) (`server.ts:22`).
- Errors come back as `{error:
</task_result>
</task>