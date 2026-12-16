<task id="ses_ebe3a8a10ffeYYKsaF9LbCUSIM" state="completed">
<task_result>
Continuing §13 from where the previous answer stopped. One correction first: §10 said the Windows VM question was covered in "§19", but it's actually in §28.

**Turn-taking (continued)**

**Barge-in** (you talk while the bot is thinking or speaking)
- The live transcript is split into words.
- Words that appear in `botWords` (every word of the bot's current reply, gathered from the audio chunk texts) are ignored. So are 1-letter words.
- If at least 3 of your own words are heard while it's speaking (2 while it's thinking):
  - `silenceBot()` stops the player, clears the queue, marks the reply done and clears `saying`.
  - The phase becomes `listening`.
  - `heard` is set to the transcript from your first own word onward.
  - The words before that are remembered as an offset and skipped in later partial results.
  - The pause timer starts again.

**Bot voice**
- Source: Supabase Realtime channel `call:{callId}`, broadcast event `"audio"`.
- Payload: `{seq, text, mp3 (base64), done, error}`.
- Chunks are ignored unless the phase is `thinking` or `speaking`, so an interrupted reply's remaining chunks are dropped.
- Each chunk's `text` words are added to `botWords`.
- Chunks with mp3 are queued, sorted by `seq`, and played one after another (`AVAudioPlayer`).
  - Phase is `speaking`; `saying` = that sentence.
  - The level is metered every 60 ms: `clamp((avgPower_dB + 45) / 45, 0, 1)`.
  - `levels` keeps the last 120 values for the waveform.
- On `done`:
  - If it carries an error and nothing is playing or queued → failed: **"A voz do Mac não respondeu. Instale a voz local (scripts/voice) e tente de novo."**
  - When the queue drains → `backToListening()`, which clears `saying` and restarts speech recognition with a fresh session.

**Interrupt**
- Tapping the bot's avatar in the call screen → `interrupt()` (only while thinking or speaking): silence the bot, start listening again.

**Mute**
- `muted = true` stops listening.
- Unmuting while in `listening` starts it again.

**End** (`model.endCall()` → `session.end()`, then `call = nil`)
- If at least 1 turn was spoken, sends body **"A ligação terminou."** with payload `{voice_call: callId, call_end: true}`. botd then posts one summary line in the chat.
- Stops recognition, the player and the queue.
- Plays the end chime (D6 → G5) if the call had connected.
- Phase becomes `ended`.

**Failure strings**
- "Para ligar, permita o microfone e o reconhecimento de fala nos ajustes do sistema."
- "Nenhum microfone disponível neste aparelho."
- "Não deu para usar o microfone."
- "A mensagem não foi enviada. Veja a conexão."

**Call transcript**
- Messages of this conversation where `payload.voice_call == callId` or `payload.from_call == callId`, excluding `call_end` and empty bodies.
- These messages are hidden from the main chat (`mainThread` filters out anything with `voice_call`).

**Settings** (persisted in UserDefaults)

| Setting | Key | Options | Default |
|---|---|---|---|
| Voz | `callVoice` | Lia `pf_dora`, Bia `pf_dora,pf_dora,af_heart`, Caio `pm_alex`, Rui `pm_santa` | Lia (unknown stored values also fall back to Lia) |
| Velocidade | `callSpeed` | 0.8, 1, 1.2, 1.4, shown as "0,8x", "1x", "1,2x", "1,4x" | 1 |
| Esperar quando eu paro | `callPause` | Curta / Normal / Longa | normal |
| Idioma | `callLanguage` | Auto / Português (pt-BR) / Inglês (en-US) / Espanhol (es-ES) | auto |

- Changing the voice warms it immediately: Realtime channel `voice:{uid}`, `httpSend` event `"warm"`, payload `{voice}`.
- "Auto" language = the system locale if speech recognition supports it, else pt-BR.

## CallBar (minimised call, on top of its conversation)

- Placement: over the conversation, max width 440, 60 pt from the top.
- Shape: capsule, surface background, shadow (black 18%, radius 12, y 4), border at 60% opacity.
- Left side is one big button:
  - `BotAvatar` 34, blinking, scaled by `1 + level × 0.12`.
  - Next to it, depending on phase:
    - connecting: **"Permita o microfone e a fala na janela do sistema"** (while the system permission prompt is up) or **"Ligando…"**
    - thinking: **"{bot} está pensando…"**
    - failed: **"Não deu certo. Abra a ligação"**
    - otherwise: `CallWaveform` (bot hue while speaking, text colour otherwise)
  - Click → `expanded = true` (spring). Dragging down more than 30 pt also expands.
- Right side, 36 pt `CallButton`s:
  - Gear **"Ajustes da ligação"** → popover with `CallSettings`, 300 wide.
  - Mic **"Silenciar"** / **"Ligar o microfone"**. Muted state: text-colour fill with bg-colour glyph.
  - ✕ **"Encerrar a ligação"**, danger fill → `endCall`.
- Slides in from the top with spring animation.

## CallScreen (expanded call, covers the whole window)

**Top**
- `CallButton` chevron.up, 40 pt, **"Voltar para a conversa"** (Esc) → `expanded = false`.

**Centre**
- `CallOrb` 150×150 with the bot avatar (76 pt) on top of it.
  - The avatar is a button that calls `interrupt()`.
  - Accessibility label: "Interromper {bot}" while speaking.
- Bot name (title text).
- Status line, ticking every second:
  - "Permita o microfone e a fala na janela do sistema" / "Ligando…"
  - "m:ss · pensando…"
  - "m:ss · toque no {bot} para interromper"
  - "m:ss · microfone desligado"
  - "m:ss"
- Optional settings card: surface, max width 460, slides in from the top.

**Transcript**
- Max width 560, scrolls, auto-follows the newest line.
- Your lines: right-aligned, muted.
- Bot lines: left-aligned, normal text colour, markdown and links stripped (`CallChime.plain`).
- The live `heard` text shows at 0.7 opacity.
- Failures show in the danger colour.

**Bottom row** (52 pt buttons, max width 560)
- Mic.
- Gear (accent fill when open).
- Spacer.
- Red hang-up.

## CallSettings

- Four rows, each "Title … menu picker", separated by dividers:
  - **"Voz"**
  - **"Velocidade"**
  - **"Esperar quando eu paro"**
  - **"Idioma"**

## CallOrb (Canvas, 30 fps)

1. Clip to a circle; fill with the hue at 16% opacity.
2. Draw 4 blobs on a layer blurred by `side × 0.09`:

   | Blob | Orbit | Speed | Phase | Size | Tint |
   |---|---|---|---|---|---|
   | 1 | 0.22 | 0.35 | 0 | 0.62 | 1.0 |
   | 2 | 0.28 | −0.27 | 2.1 | 0.52 | 0.75 |
   | 3 | 0.18 | 0.46 | 4.2 | 0.46 | 0.55 |
   | 4 | 0.30 | −0.18 | 1.1 | 0.40 | 0.9 |

   - Position: `x = cos(a) × r × orbit × wobble`, `y = sin(1.3a) × r × orbit`, with `a = t × speed + phase`.
   - Wobble: `1 + 0.12 × sin(0.9t + i)`.
   - Diameter: `side × size × (1 + level × 0.35)`.
   - Colour: hue at opacity `0.35 + 0.45 × tint`.
   - Time runs 1.6× faster while the bot is speaking.
3. Add a white radial highlight (28%) centred at (−0.35r, −0.45r).
4. Stroke a dark rim with a radial gradient, width `side × 0.06`.
5. Whole orb scales by `1 + level × 0.06`.

## CallWaveform

- A bar every 4 px, each 2 px wide.
- Height = `max(2, level × height)`, vertically centred.
- Opacity = `0.35 + 0.65 × level`.
- Newest value on the right.

## CallChime

- Two 0.16 s notes with a 0.02 s gap, then 0.25 s of silence to let the last note ring.
- Each note: sine plus 0.25 of its octave, 6 ms attack, decay `exp(−14t)`.
- 44.1 kHz, 16-bit mono WAV, volume 0.55.
- Connect: 784 → 1174.66 Hz. End: the reverse.

---

# 14. Rich message cards (GenUI), markdown, avatars

**Files:**
- `BotKitUI/GenUI.swift` (`ChartCard`, `WidgetCard`, `WidgetPage`, `WidgetBridge`)
- `BotKitUI/VoiceMemo.swift`
- `BotKitUI/Chat.swift` (`DraftCard`)
- `BotKitUI/Markdown.swift`
- `BotKitUI/Favicons.swift`
- `BotKitUI/Avatar.swift`, `Team.swift`, `Mascot.swift`
- `BotMac/Sources/Extras.swift` (`AppModel.chart`, `chartTable`)

## ChartCard (message kind `chart`)

**Data**
- `payload.chart = {type: "bar" | "line" | "pie", labels: [String], series: [{name, values: [Number]}], unit: String}`.
- Title = message body.

**Card**
- Surface background, radius 14, padding 12, max width 460.
- Optional title (body semibold).
- Chart height 180; 200 for pie.

**Colours**
- Series palette: accent.fill, textMuted, hue[2] (green), hue[1] (orange).
- Legend shows only when there are several series, or for pie.

**Chart types**
- **bar** (default): grouped by series, corner radius 4. With a single series, each bar has its value above it (10 pt medium muted).
- **line**: line plus point marks per series.
- **pie**: first series only; donut with inner radius 55%, angular inset 1.5, corner 3. Slice colours: accent.fill at 100% / 70% / 45%, then textMuted, textSubtle at 60%, border.

**Number format** (`short`)
- pt-BR decimal.
- Two decimals only when the value isn't whole and |v| < 100 000; otherwise none.

**Accessibility**
- Label: "Gráfico. {title}. {label}: {value} {unit}, …".

**Export**
- In Markdown exports a chart becomes a table: `| | series… |` header, then one row per label (`AppModel.chartTable`).

## WidgetCard (message kind `widget`)

- Data: `payload.html`; title = message body.
- Card: surface background, radius 14, padding 12, max width 520.
- Web view: radius 10, transparent background.
  - Height = the value reported by the page, clamped to 60…640; starts at 120.

**Document building** (`WidgetPage.document`)
- If the HTML already contains `<html` or `<head`: inject the CSP + bridge right after `<head>` (or prepend them).
- Otherwise wrap it in a template:
  - CSS variables: `--text`, `--muted`, `--surface` (= surface2), `--border`, `--accent` (current accent fill), as hex for the active theme; `color-scheme: light dark`.
  - `body`: transparent background, `font: 15px/1.4 system-ui`.
  - Inputs, selects, textareas: surface background, border colour, radius 8, padding 6×8.
  - Range sliders: `accent-color` = accent.

**CSP meta tag**
```
default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:
```
- Plus a viewport meta tag.

**Bridge script**
- `window.bots.reply(t)` → posts `{reply: String(t).slice(0, 2000)}`.
- On load, and on every `ResizeObserver(body)` change, posts `{height: document.documentElement.scrollHeight}`.

**Host side**
- A reply sets `model.composerFill[conversationId] = text`. The text lands in the composer; the user still has to send it.
- All navigation is cancelled except the initial `about:blank` load.
- Non-persistent storage.

**Windows**
- `<iframe sandbox="allow-scripts" srcdoc=…>` with `window.parent.postMessage` in place of `webkit.messageHandlers`. No `allow-same-origin`, no network.

## VoiceMemoBubble (message kind `voice`)

- Card: surface background, radius 14, padding 12×8, max width 360.
- **Play/pause**: 36 pt circle in accent.fill; `play.fill` / `pause.fill` in onFill; spinner while loading.
- **Waveform**: 28 capsules, each 3 pt wide, height `26 × p`.
  - Deterministic from the transcript: `h = 5381`; for each `i` in 0..<28, `h = h × 33 + scalar[(i % count)]` (unicode scalar; 7 if none); `p = 0.25 + (h % 75) / 100`.
  - Played portion in accent.ink, the rest in textSubtle. Progress is updated every 80 ms.
- **Time**: "m:ss", monospaced digits.
  - Before the audio loads, the duration is estimated as words / 2.6 seconds.
  - While playing it shows elapsed time.
- **"Ver texto"** / **"Esconder texto"** (accent ink) toggles the selectable transcript (= message body).
- Error: **"Não deu para tocar este áudio."**
- Audio source: the local file of `files[payload.file_id].localPath`, only if it exists.
- Playback stops when the view disappears.
- Context: reply via the message menu.

## DraftCard (message kind `draft`)

**Payload**
- `channel`: "email" or anything else (treated as message).
- `to`, `subject`, `note`.
- `draft_status`: pending | sent | copied | discarded (default pending).
- Body = the draft text.

**Card**
- surface2 background, radius 14, padding 12, max width 560.
- Border: accent.fill at 70% while pending, otherwise border colour.
- Opacity 0.6 when discarded.

**Header**
- Icon `envelope` or `bubble.left.and.text.bubble.right`.
- **"Rascunho de e-mail"** / **"Rascunho de mensagem"** (callout medium).
- Status badge on the right:
  - sent: "Aberto no Mail" (paperplane, success colour)
  - copied: "Copiado" (success colour)
  - discarded: "Descartado" (trash, subtle)

**Fields**
- "Para" and "Assunto": label column 56 pt, subtle; values selectable.

**Body**
- Read mode: selectable text on a bg box.
- Edit mode: text editor (min height 120, borderInput border).
- Note in muted small text.

**Buttons** (pending only)
- Email:
  - **"Enviar pelo Mail"** (primary) → `sendDraft`: opens `mailto:{to}?subject=…&body=…` in the default mail app, then `decideDraft("sent")`.
  - **"Copiar"** (secondary) → `copyDraft`: clipboard, then "copied".
- Message:
  - **"Copiar para enviar"** (primary) → same as `copyDraft`.
- **"Editar"** / **"Pronto"** (ghost).
- Spacer, then **"Descartar"** (ghost, destructive) → "discarded".

**`decideDraft`**
- Optimistic local update (body + `draft_status`), then reindex.
- Supabase: `messages.update({body: sealed(body), payload: sealed(payload with draft_status)})`.
- Local botd: `PATCH /v1/messages/:id/draft {draft_status, body}`.
- The view is keyed by `id + status`, so it rebuilds after a change.

## Markdown rendering (`MarkdownView`, bot bubbles and handoffs)

**Block parser**
- Normalises `\r\n` to `\n`.
- Fenced code: ```` ```lang ````. Tolerates a missing closing fence while streaming.
- Tables: a line starting with `|` followed by a divider line (`|`, `-`, `:`, spaces only).
- Blank lines end paragraphs.
- Headings: `#`, `##`, `###` followed by a space.
- Bullets: `- `, `* `, `• `.
- Numbered lists: 1–3 digits followed by `. ` or `) `; the list keeps its starting number.
- Quotes: lines starting with `>`.
- Anything else is a paragraph (lines joined with `\n`).
- Parsed results are cached by text (up to 800 entries).

**Rendering**
- Blocks are 8 pt apart.
- Paragraph: body text, wraps.
- Heading 1: title style. Headings 2 and 3: callout style.
- Bullets: "•" in muted colour, items 2 pt apart.
- Numbered: "n." monospaced digits, muted.
- Quote: muted text with a 2 pt border-colour bar on the left and 8 pt indent.
- Code (`CodeBlock`):
  - Header: language or **"código"** (caption, subtle) and a ghost sm **"Copiar"** button that shows **"Copiado"** for 1.5 s.
  - Code: monospace small, scrolls horizontally, padding 8.
  - Background bg, radius 10, 1 px border.
- Table:
  - Grid with columns sharing the width.
  - Header cells: small semibold muted. Body cells: small, wrapping.
  - Divider under the header; dividers at 50% between rows.

**Inline**
- Markdown inline-only (bold, italic, `code`, links), preserving whitespace.
- Links are underlined in accent.ink.
- Before the first run of each link, the site's favicon (`Favicons`):
  - 14 pt, rounded 3 pt, baseline offset −2.
  - Fetched from `https://{host}/favicon.ico`, then `https://icons.duckduckgo.com/ip3/{host}.ico`.
  - Must be HTTP 200 and larger than 64 bytes; 6 s timeout; cached in memory.
- All text is selectable (⌘C copies).

**Sources** (bot bubbles)
- While streaming: `withoutSourcesBlock(text)`.
- When done: `inliningSources(text).body`.
- `withoutSourcesBlock` removes:
  - A trailing "Fontes:" / "Fonte" / "Sources" / "Referências" / "Links" header (optionally prefixed by "outras" / "mais" / "other", optionally bold or `#`) followed only by link lines.
  - A "Fontes: [a](u), [b](u)" line that contains nothing but links.
  - Trailing lines made only of links, if there is no header.
- `inliningSources` moves each removed link onto the first plain mention of the site in the body:
  - Candidate names: the title's head before any of `–—-|:(` (3–40 characters), then the host's first label (≥3 characters).
  - Special cases: magazineluiza → also "Magalu" and "Magazine Luiza"; mercadolivre → "Mercado Livre".
  - Matching: case-insensitive, whole words, not inside an existing link.
- Links that can't be placed are returned as `leftover`. **The Mac bubble does not render them.** `SourcesRow` (chips with favicon or index number plus host or title, at most 8) exists in BotKitUI but the Mac code never uses it.

## Avatars

**`BotAvatar(name, seed, size, state, photo, follow, blinks)`**
- If `photo` is a `data:image/…` URL: the image in a rounded rect, radius `size × 0.32`. Decoded images are cached.
- Otherwise: `Mascot`.
- `state == .working` adds `WorkingBadge`:
  - Warning-colour dot of size `size × 0.3` at the bottom-right (offset 2, 2), with a 2 pt sidebar-colour ring.
  - A 1.5 pt ring spreads out from it every 1.4 s: scale 1 → 2.1, opacity 0.8 → 0.
  - Static when Reduce Motion is on.

**`PersonAvatar(name, size, photo)`**
- Photo in a circle with a 0.5 px border.
- Otherwise a surface2 circle with a 1 px border showing initials (first letters of the first 2 words, uppercase, `size × 0.38` semibold).
- If the name is "Você" or there are no initials: a `person.fill` glyph.

**`GroupAvatar(members, person, personPhoto, size, working)`**
- Tiles:
  - At least 2 bots: the first two bots.
  - Otherwise: you (`PersonAvatar`) followed by the one bot.
- Tile size = `size × 0.66`. First tile at the top-left, second at the bottom-right (offset `size − small`).
- The front tile is cut out of the back one: its own silhouette filled with bg, drawn 12 times offset in a circle of radius `size × 0.05`.
- `working` shows the working badge on the last tile.

**`PrimaryBadge`**
- Warning-colour circle with a white `star.fill` (55% of size), ringed by 1.5 pt of sidebar colour.

**`RoleTag`**
- See §1.

## Mascot (`Mascot.swift`): port to SVG or Canvas

**Seeds**
- `"m:{shape}:{hue}"` picks shape and colour explicitly.
- Otherwise the shape is hashed: `h = 17; h = h × 131 + scalar` (UInt32 wrapping), then `% 12`. The colour comes from `BotHue`.

**Shapes** (index: label)
- 0 Bola, 1 Quadradinho, 2 Pílula, 3 Gota, 4 Feijão, 5 Fantasma, 6 Gato, 7 Antena, 8 Hexágono, 9 Flor, 10 Estrela, 11 Losango.
- 12 Bix: a character with its own face. Default seed `m:12:3`.

**Outline**
- 96 radial samples `r(θ)` (formulas in `radius(_:)`; θ = 0 points right, π/2 points down).
- Normalised into the frame (padding 4%), drawn as a closed Catmull-Rom curve.
- Changing shape morphs between radius arrays (spring 0.55 / 0.62); changing colour cross-fades (0.35 s).

**Fill**
- Body in the hue (Bix: white 0.97).
- Overlay gradient: white 22% → clear → black 12%, top-left to bottom-right.
- Hairline stroke: black 10%, width `max(0.5, size × 0.012)`.

**Eyes** (non-Bix)
- Radius `size × 0.1`, positioned at x = `size/2 ± size × 0.165`, y = `size × eyeY`.
- eyeY per shape: drop 0.6, cat and tv 0.56, ghost 0.44, bean 0.54, star 0.5, others 0.47.
- Each eye: white circle with a black 18% stroke, dark pupil at 1.1r, and a white glint when size ≥ 24.
- Pupil travel: `look × r × (0.6 if size < 40, else 0.45)`.
- Smile below the eyes (y + 0.17) when size ≥ 44; it becomes an open "o" when the pointer is close.

**Pointer follow** (global mouse tracking)
- `.near(R)`: active while the pointer is within R pt. `.when(bool)`: active while the flag is true.
- `look = direction × min(1, distance / (1.5 × size))`.
- "close" when distance < `0.75 × size`: eyes grow ×1.15.
- The whole body rotates `look.x × (10° if size < 40, else 7°)` around its bottom and shifts by `look × size × 0.03 / 0.02`.
- Returns to rest with a spring.

**Blink** (when `blinks` is on)
- Every 2.5–6 s: eyes squash to y-scale 0.1 for about 110 ms.

**Busy** (working)
- Eyes glance around (−0.8,−0.3), (0.8,−0.3), (0.2,0.4), (−0.4,−0.6), changing every 0.7–1.1 s.

**Bix**
- Glossy X in the hue on top of the head, a dark brow, tall dark eyes, a small "o" mouth.
- Brow lifts and mouth opens when the pointer is close.

**Reduce Motion**
- Disables the animations.

---

# 15. End-to-end encryption

**Files:** `BotMac/Sources/E2E.swift`, `E2EViews.swift`; also `AppModel.loadEncryption`, `turnOnEncryption`, `useKey`, and the sealing calls in `SupabaseStore`.

## Crypto format (must match botd `e2e.ts`)

**Strings**
- AES-256-GCM, one key per account.
- Sealed string = `"e1:" + base64(nonce(12) ‖ ciphertext ‖ tag(16))`. This is CryptoKit's "combined" layout.
- Empty strings and already-sealed strings pass through unchanged.

**Open**
- Unsealed text passes through.
- Wrong or missing key → the text is shown as **"🔒 Mensagem protegida"**.

**Sealed columns per table**

| Table | Text columns | JSON columns |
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

**JSON sealing**
- Whole value becomes `{"e1": seal(JSON.stringify(value))}`.
- Kept readable outside the sealed blob, because `send_message` reads them:
  - `attachments` as `[{file_id}]`
  - `thread_parent_id`
- Empty objects are not sealed.
- If a JSON value can't be opened: `{"locked": true}`.

**Files**
- `"BOTSE1"` magic bytes followed by the combined (nonce ‖ ciphertext ‖ tag).

**Key proof**
- `seal(key, "bots-e2e-ok")` stored in `e2e_keys.check_value`, upsert on `user_id`.
- If the table is missing (Postgres errors PGRST205 / 42P01), encryption counts as off.

**Recovery code**
- Bytes: 32 key bytes + the first 3 bytes of SHA-256(key) = 280 bits.
- Encoding: 5-bit chunks over the alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ`, 56 characters.
- Display: groups of 4 joined by "-", so 14 groups.
- Decoding:
  - Uppercase; strip whitespace and dashes.
  - Replace O→0, I→1, L→1.
  - Must be exactly 56 characters and the checksum must match.

**QR text**
- `"bots-key:" + recoveryCode`.

**Key file**
- `~/Library/Application Support/BotClone/e2e.key`, base64 of the 32 raw bytes, mode 0600.
- botd reads the same file.
- Windows: `%APPDATA%\BotClone\e2e.key` restricted to the user's ACL. It has to stay readable by botd, so DPAPI only works if botd uses DPAPI as well.

## State logic (`AppModel.loadEncryption`)

- Runs first in every `connect()` attempt.
- No account → `.off`.
- No check value → `.off`.
- Local key exists and opens the check → `E2E.current = key`, `.on`.
- Otherwise → `.needsKey`. In this state `connect` marks the connection live but loads no data, and RootView shows the key screen.

## Sealing applied by SupabaseStore when `E2E.current != nil`

- `create_group.p_title`.
- `messages` body + payload, in both `send_message` and `updateDraft`.
- `send_message` also passes `p_mentions` when sealed:
  - The bot IDs in the conversation whose `@name` appears in the body.
  - Matching: case-insensitive, and the next character must not be a letter, digit or `_`.
  - When not sealed, `p_mentions` is omitted and the database finds mentions itself.
- `conversations.draft`.
- `bots.description`, both in `updateBot` and when duplicating or importing.
- `memories.text`.
- `skills.when_to_use` and `skills.instructions`.
- `files.name`.
- `rename_group.p_title`.
- `answer_question.p_answer`.

**Uploads** (the iOS path)
- With E2E on, the storage object name is `uuid.ext`, content type `application/octet-stream`, and the bytes are sealed.

**Reads**
- Snapshot rows and Realtime rows are opened via `E2E.openRows` / `openRow`.

**Downloads**
- `openBytes`. If that fails: error "Este arquivo está protegido e este aparelho não tem a chave."

## EncryptionSettings (Ajustes → Geral → "Privacidade")

**Header**
- Icon `lock.fill` (accent) when on, `lock.open` (muted) when off.
- **"Criptografia de ponta a ponta"** (body medium).

**Description**
- On: **"Ativada. O que você e os seus Bots escrevem sai deste aparelho já cifrado: nem o servidor nem quem cuida dele consegue ler."**
- Off: **"Cifra as conversas, os arquivos e as memórias no seu Mac antes de irem para o servidor. Só os seus aparelhos conseguem ler."**

**Buttons**
- On:
  - **"Mostrar QR para o iPhone"** (secondary sm) → E2EQRSheet.
  - **"Ver código de recuperação"** (ghost) → code sheet.
- Off:
  - **"Ativar criptografia"** (primary) → generate a new key → EncryptionSetupSheet.

**Code sheet** (min width 420)
- **"Código de recuperação"**.
- **"Com ele você abre as suas conversas num aparelho novo. Guarde fora do Bots."**
- `RecoveryCodeView`: 4-column grid of the 14 groups, monospace 15 semibold, each cell on surface with radius 6, selectable.
- **"Copiar"** (secondary), **"Fechar"** (primary, Return).

## EncryptionSetupSheet (480)

**Before activating**
- Title **"Ativar criptografia de ponta a ponta"**.
- **"Este é o código de recuperação. Ele é a única forma de abrir as suas conversas se você perder este Mac e o iPhone: ninguém, nem quem cuida do Bots, consegue recuperar sem ele."**
- Code grid.
- **"Copiar código"** (ghost sm).
- Toggle **"Guardei este código num lugar seguro (um gerenciador de senhas, papel)"**.
- Error: **"Não deu para ativar: {error}"**.
- **"Agora não"** (ghost), **"Ativar"** / **"Ativando…"** (primary). Enabled only when the toggle is on.

**On "Ativar"** → `turnOnEncryption(key)`
1. Write the key file.
2. Upsert `e2e_keys`.
3. Set `E2E.current`; state `.on`.
4. `MacSetup.load(restart: true)`: launchctl bootout + bootstrap, so botd restarts with the key.

**After activating**
- Title **"Criptografia ativada"**.
- **"O seu Mac está cifrando as conversas antigas agora, em segundo plano. No iPhone, abra o Bots e escaneie o QR em Ajustes › Privacidade › Mostrar QR para o iPhone."**
- **"Pronto"**.

## E2EQRSheet (440)

- **"Trazer a chave para o iPhone"**.
- **"No iPhone, abra o Bots e toque em “Escanear o QR do Mac”. Não mostre este QR para ninguém: ele abre as suas conversas."**
- QR code 220×220, error correction M, nearest-neighbour scaling, on a white card with 12 pt padding.
- **"Fechar"**.

## EncryptionKeyScreen (full window)

- `lock.shield` icon, 44 pt, accent.
- **"Suas conversas estão protegidas"**.
- Mac text: **"Para abrir neste Mac, digite o código de recuperação que você guardou ao ativar a criptografia."**
- Text field "Código de recuperação": monospace 15, 2–3 lines, surface background, max width 400, no autocorrect.
- Wrong code: **"Esse código não abre esta conta. Confira as letras."**
- **"Usar este código"** / **"Conferindo…"** (secondary). Enabled at 50 or more characters.
- **"Sair desta conta"** (ghost).

**`useKey`**
1. Verify the key against the account's check value.
2. Save the key file. Failure → `lastError = "Não deu para guardar a chave neste aparelho."`
3. Restart botd.
4. `connect()`.

---

# 16. "Preparar este Mac" (Setup checklist): Mac-specific, needs a full Windows redesign

**Files:** `BotMac/Sources/Setup.swift` (`MacSetup`, `SetupView`, `JobStatus`), `SetupInstaller.swift`

**When it opens**
- Automatically, 6 s after the connection goes live, if UserDefaults `setupSeen` is false and something is missing (§0).
- From Ajustes → Uso → **"Abrir"**.
- In an OverlaySheet 720×640.

## Paths and constants (`MacSetup`)

| Name | Path / value |
|---|---|
| support | `~/Library/Application Support/BotClone` |
| runtime | `support/runtime` |
| bundled runtime | `Bots.app/Contents/Resources/runtime` (node + botd + VERSION) |
| setup files | `Resources/setup` (`bots-computer.yaml`, `desktop.sh`, voice installer `Instalar voz local.command`) |
| LaunchAgent label | `com.pedroalencar.botclone.botd` |
| LaunchAgent plist | `~/Library/LaunchAgents/com.pedroalencar.botclone.botd.plist` |
| logs | `~/Library/Logs/BotClone/botd.log` |

## Agent state (`MacSetup.agent()`)

Read the plist's `ProgramArguments[0]`:
- No plist → `missing`.
- Starts with the runtime path → `installed`.
- Anything else → `developer(path)`: a developer's own botd. The app never replaces it.

## `installAgent()`

1. Skip if `developer`.
2. Require `bundled/botd/src/main.ts`. If absent: **"Este app não traz o agente (é uma versão de desenvolvimento)."**
3. Create `support` (mode 0700) and `logs`.
4. If `bundled/VERSION` differs from `runtime/VERSION`:
   - Copy bundled → `runtime-new`.
   - Remove `runtime`.
   - Move `runtime-new` → `runtime`.
5. If `support/supabase.json` is missing: copy the app's bundled `supabase.json` there (mode 0600).
6. Write the plist:
   - `Label`
   - `ProgramArguments: [runtime/node, "src/main.ts"]`
   - `WorkingDirectory: runtime/botd`
   - `RunAtLoad: true`, `KeepAlive: true`, `ThrottleInterval: 10`, `ProcessType: "Interactive"`
   - `StandardOutPath` and `StandardErrorPath`: `botd.log`
7. `load(restart: true)`.

## `load(restart:)`

- If `restart` and the service is loaded (`launchctl print gui/{uid}/{label}` returns 0):
  - `launchctl bootout gui/{uid}/{label}`.
  - Wait up to 10 s (40 × 0.25 s) until it's no longer loaded.
- `launchctl enable gui/{uid}/{label}`.
- Up to 4 attempts of `launchctl bootstrap gui/{uid} {plist}`, with back-off 0.5 s × attempt number.
- On failure: **"O macOS não ligou o agente (código {n}). Veja em Ajustes do Sistema → Geral → Itens de Início se \"node\" está permitido em segundo plano, e tente de novo."**

## Other agent operations

**`turnOnAgent(store)`** (banner "Ligar o agente")
- Developer agent: `launchctl kickstart -k`.
- Otherwise: `installAgent()` (off the main thread), then `signInAgent`, then `kickstart -k`.

**`ensureAgentLoaded()`**
- If the agent is installed but not loaded → `load(restart: false)`.

**`refreshAgentIfNeeded()`** (every launch)
- If installed and the bundled VERSION differs from the installed one → `installAgent()`.
- Otherwise → `ensureAgentLoaded()`.

**`signInAgent(store)`**
- Only if `support/session.json` doesn't exist and the store is Supabase.
- POST `{supabase}/functions/v1/device-session` with `Authorization: Bearer {access token}` and `apikey: {publishable key}`.
- Response → `token_hash`.
- Write `support/handoff.json = {"token_hash": …}` (mode 0600).
- `kickstart -k`. botd exchanges the token for its own session.
- Failure: **"Não deu para entrar o agente na sua conta."**

## Engine account markers

**Claude**
- Own account: the marker file `support/claude/bots-own-account` exists.
  - Content: "Os Bots usam a conta do Claude desta pasta.\n"
  - botd then sets `CLAUDE_CONFIG_DIR = support/claude`.
- `claudeInstalled`: `~/.local/bin/claude` is executable.
- `signInClaude()`:
  - Writes `Entrar no Claude.command` to the temp folder (mode 0700) and opens it in Terminal.
  - Script: `clear`, an explanation line, then `[CLAUDE_CONFIG_DIR='…'] "~/.local/bin/claude" auth login`.
  - Also triggered by typing `/login` in the composer.

**Codex**
- Use the Mac's own login: marker `support/codex/use-mac-account` exists. botd then uses `~/.codex`.
- `codexMacSignedIn`: `~/.codex/auth.json` exists.

## Installer scripts (`MacSetup.script(for:)`)

All run by `SetupInstaller` through `/bin/zsh -c`. Lines starting with `▸ ` are the step shown in the UI; lines starting with `✗ ` are the error message.

**`brain`** (Claude Code)
1. `curl -fsSL https://claude.ai/install.sh | bash`.
2. Check that `~/.local/bin/claude` is executable.
- Steps / errors: "▸ Baixando o Claude Code (instalador oficial da Anthropic)…", "✗ Não deu para baixar o Claude Code. Veja sua internet e tente de novo.", "✗ O instalador terminou, mas o Claude Code não apareceu em ~/.local/bin."

**`codex`**
1. If `~/.local/bin/codex` is missing: download `https://github.com/openai/codex/releases/latest/download/codex-{aarch64|x86_64}-apple-darwin.tar.gz` and extract it to `~/.local/bin/codex`.
2. Create `support/codex` and `config.toml` ("# Codex for Bots").
3. Unless `use-mac-account` or `auth.json` exists: `CODEX_HOME=support/codex codex login`. The browser opens.
- Steps / errors: "▸ Baixando o Codex (da OpenAI, versão oficial)…", "▸ Entre com a sua conta do ChatGPT no navegador que abriu…", "✗ O login do ChatGPT não terminou. Tente de novo."

**`computer`** (Lima VM)
1. Find `limactl` on PATH or at `support/lima/bin/limactl`.
2. If not found: get the latest tag from `api.github.com/repos/lima-vm/lima/releases/latest` and download `lima-{TAG}-Darwin-{arm64|x86_64}.tar.gz` into `support/lima`.
3. `mkdir ~/BotComputer/workspace ~/BotComputer/vm-shared`.
4. Generate `vm-shared/vnc-password` (16 alphanumeric characters, umask 077) if it's missing or empty.
5. If the VM doesn't exist: `limactl create --tty=false --name bots-computer {setup}/bots-computer.yaml`. Downloads about 330 MB.
6. `limactl start --tty=false bots-computer`.
7. `limactl shell bots-computer -- bash -s < {setup}/desktop.sh`.
- Steps:
  - "▸ Baixando o Lima, o programa que roda o computador…"
  - "▸ Baixando o Linux dos Bots (uns 330 MB)…"
  - "▸ Ligando o computador pela primeira vez…"
  - "▸ Arrumando a tela e o navegador dele (alguns minutos)…"
- Each step has a matching "✗ …" error.

**`free`** (free brain)
1. Runs the `computer` script.
2. Then inside the VM: `test -x ~/.opencode/bin/opencode || curl -fsSL https://opencode.ai/install | bash`.
- Step: "▸ Instalando o cérebro grátis no computador…"; error: "✗ Não deu para instalar o cérebro grátis. Tente de novo."

**`voice`** (local voice)
- `exec /bin/zsh "{setup}/Instalar voz local.command"`.
- Installs Kokoro TTS. `voiceRunning()` = `GET http://127.0.0.1:8881/v1/audio/voices` returns 200 within 1.5 s.

## SetupInstaller (queue)

**Jobs**
- Kinds: brain, codex, free, computer, voice.
- Job state: waiting / running / done / failed(msg), plus `step`, `progress` (0…1 or nil), `startedAt`.
- Only one job runs at a time, in order. Jobs keep running after the sheet is closed.
- `start(kind)` does nothing if the job is already waiting or running.

**Process**
- `/bin/zsh -c script`.
- Environment:
  - `BOTS_IN_APP=1`
  - `PATH=~/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`
  - `TERM=dumb`
- stdout and stderr are piped together; stdin is null.

**Output parsing**
- Split on `\n` or `\r` (curl and limactl redraw progress bars with `\r`).
- `▸ X` → step = X, progress reset.
- A percentage matching `(\d{1,3}([.,]\d+)?)\s?%` → progress.
- The last 20 lines are kept.

**Result**
- Exit 0 → done, progress 1.
- Otherwise → failed with the last `✗ ` line, or **"Não deu certo ({step}). Veja sua internet e tente de novo."**
- Spawn failure → **"Não deu para começar: …"**.
- Missing script → **"Este app não traz o instalador."**

## SetupView UI (padding 20)

**Header**
- **"Preparar este Mac"** (title semibold).
- **"O que os seus Bots precisam para trabalhar aqui. Um botão para cada coisa; o resto é com a gente."**

**Row anatomy** (surface background, radius 14, padding 12)
- 26 pt status icon:
  - Spinner while the job is running.
  - `checkmark.circle.fill` (success) when done.
  - `exclamationmark.circle.fill` (danger) when failed.
  - `circle.dashed` (subtle) otherwise.
- Title (body semibold) + detail, or `JobStatus`:
  - running: step + " · {elapsed}" (seconds or "N min S s"), progress bar (max 260) when known
  - waiting: "Esperando a instalação anterior terminar…"
  - done: "Pronto."
  - failed: the error in danger colour
- Action button on the right.
- A row counts as done when its check passes, or when its job just finished (except brain, which still needs sign-in).

**Rows**

1. **"Agente do Bots"**
   - Done = not offline, `health` loaded.
   - Detail:
     - "Ligado (a sua versão de desenvolvimento)." / "Ligado. Ele começa sozinho quando você entra no Mac."
     - "Instalando e entrando na sua conta…"
     - "O programa que faz os Bots trabalharem neste Mac. Fica ligado em segundo plano."
   - Button (not developer, not done): **"Instalar e ligar"** / **"Ligar de novo"** (if installed) / **"Ligando…"** → `installAgent` + `signInAgent`.

2. **"Cérebro"** (brain section)
   - Done = some engine `isReady`.
   - Detail: "Usando {engine label}." or "O que faz os Bots pensarem. Escolha um:".
   - When ready: **"Trocar"** / **"Fechar"** (ghost) toggles the chooser. When not ready the chooser is always open.
   - Chooser: adaptive grid of tiles (92–140 wide):
     - `AppLogo` 30 + name + status: "Em uso" (green dot) / "Pronto" / "Entrar" (Claude installed but not signed in) / "Instalar".
     - Selected tile has a 1.5 pt accent border.
   - Tiles:

     | Tile | Logo domain | Blurb | Engine |
     |---|---|---|---|
     | Claude | claude.ai | "O melhor para tarefas longas. Precisa de uma conta Claude Pro ou Max (não precisa do app)." | cli:claude |
     | ChatGPT | chatgpt.com | "Pelo Codex, da OpenAI, com a sua conta do ChatGPT Plus ou Pro." | cli:codex |
     | Grok / Antigravity / OpenCode (only if already ready) | x.ai / antigravity.google / opencode.ai | "Já está no seu Mac e usa o login que você fez nele." | cli:grok / cli:antigravity / cli:opencode |
     | Grátis | deepseek.com | "DeepSeek, no computador dos Bots. Sem conta e sem custo; mais lento e mais simples." | cli:opencode-vm |
     | No seu Mac | lmstudio.ai | "Um modelo que roda aqui, sem internet, pelo LM Studio ou Ollama. Pede um Mac com bastante memória." | local |

   - Detail panel for the focused tile (surface2):
     - `JobStatus` while installing, otherwise the blurb.
     - Claude and ChatGPT: "Conta" segmented control **"Login deste Mac"** | **"Conta só dos Bots"**.
       - Claude "Conta só dos Bots" → create the marker and run `signInClaude()`.
       - Codex "Conta só dos Bots" → remove the mac-account marker and start the codex installer.
     - Action:
       - in use: "Em uso" ✓
       - ready: **"Usar {name}"** → `use(engine)`, i.e. `user_settings.default_model = id`. "local" uses the first ready `local:*` engine.
       - Claude: **"Instalar o Claude Code"** (job brain), or when installed **"Entrar no Claude"** / **"Entrar com a conta dos Bots"**.
       - Codex: **"Instalar o Codex"** / **"Instalar e entrar"**.
       - Free: **"Instalar o grátis"**.
       - Local: **"Baixar o LM Studio"** → opens lmstudio.ai.
       - Installer buttons become **"Tentar de novo"** after a failure. Clicking them also sets the default engine.
   - "In use" engine: the chosen default if it's ready; otherwise the first ready engine in the order cli:claude, cli:codex, cli:opencode, cli:antigravity, cli:grok, local:*, api, cli:opencode-vm.

3. **"Computador dos Bots"**
   - Done = VM phase asleep, waking or awake.
   - Detail: "Pronto. Os Bots usam navegador e terminal nele." / "Opcional. Um Linux só deles, para navegar e rodar programas sem mexer no seu Mac."
   - Button **"Criar computador"** (job computer).

4. **"Voz local"**
   - Detail: "Ligada: os Bots falam nas ligações e nos áudios." / "Opcional. Para ligar para os Bots e ouvir as respostas."
   - Button **"Instalar voz"**.

5. **"Notificações"**
   - Done = notification permission authorized.
   - Detail: "Ligadas." / "Para saber quando um Bot termina ou precisa de você."
   - Button **"Permitir"** → request permission, re-check after 2 s.

**Footer**
- Error text, if any.
- **"Dá para voltar aqui em Ajustes → Preparar este Mac."**
- **"Pronto"** (primary, when the agent is on and a brain is ready) or **"Depois"** (ghost) → `setupSeen = true`, close.

**Refresh**
- On appear and every 4 s:
  - agent state, `claudeInstalled`
  - `store.defaultEngine()` (skipped while a save is in flight)
  - `voiceRunning`
  - notification settings
  - `computer.refresh()`

---

# 17. Sign-in, profile, waiting for access, onboarding tour

## SignInScreen (`BotMac/Sources/SignInScreen.swift`)

**Layout**
- Full window, column max width 360, horizontal padding 16, vertically centred with spacers.
- Mascot `m:7:3`, 84 pt, follows the pointer within 320 pt, blinks.
- Title in display semibold, subtitle in body muted (both centred).
- Footer caption at the bottom.

**Steps**

| Step | Title | Subtitle | Footer |
|---|---|---|---|
| email | **"Entrar no Bots"** | **"Seus Bots trabalham no seu Mac. Entre para acompanhar e conversar com eles de qualquer lugar."** | **"Primeira vez? Entre com o código por e-mail e crie seu perfil. Uma senha é opcional."** |
| password | **"Sua senha"** | the e-mail | **"Esqueceu a senha? Entre com o código por e-mail e crie outra no Bots do Mac, em Ajustes → Conta."** |
| code | **"Confira seu e-mail"** | **"Mandamos um e-mail para {email}. Abra o link nele aqui mesmo, ou cole o código ou o link."** | **"Não chegou? Veja a caixa de spam. O envio é limitado a poucos e-mails por hora."** |

**Email step**
- Provider buttons (height 46, surface, radius 14, outline): **"Continuar com Google"**, **"Continuar com GitHub"**.
  - Shown only for providers enabled in Supabase: GET `{supabase}/auth/v1/settings` with header `apikey`, read `external.google` / `external.github`; 8 s timeout.
  - Flow: Supabase `signInWithOAuth(provider, redirectTo: bots-app://auth-callback)` in a system web-auth session. Cancelling is silent.
  - Then an "ou" divider.
- E-mail field: placeholder "voce@exemplo.com". The value persists in UserDefaults `lastEmail`.
  - Valid = contains "@" and the domain part contains ".".
- **"Continuar"** (`AuthPrimaryButton`) → password step.
- Link **"Receber um código por e-mail"** → `sendCode`:
  - `signInWithOTP(email, redirectTo: bots-app://auth-callback)`.
  - Goes to the code step; resend is locked for 60 s.

**Password step**
- Secure field (with an eye toggle to show it), placeholder "Senha". Return submits.
- **"Entrar"** → `auth.signIn(email, password)` → `connect()`.
- Links **"Trocar e-mail"** and **"Usar código por e-mail"**.

**Code step**
- Monospace field, placeholder "Código ou link do e-mail".
- **"Colar"** (secondary sm) reads the clipboard.
  - Empty clipboard → **"Não há nada copiado. Copie o código ou o link do e-mail e toque em Colar."**
- Accepted input: at least 6 digits, or a link containing `token` / `token_hash` (+ `type`).
- A pasted link verifies automatically.
- **"Entrar"** → verify:
  - Link → `verifyOTP(tokenHash, type)`.
  - Otherwise → `verifyOTP(email, token with whitespace stripped, type: email)`.
- Links **"Trocar e-mail"** and **"Reenviar em {N} s"** / **"Reenviar o e-mail"**.

**Deep-link sign-in**
- `bots-app://auth-callback` → `auth.session(from: url)`.
- Failure → `linkError` shown on this screen: **"Esse link não funcionou aqui. Abra-o no mesmo aparelho em que você pediu o código, ou peça outro."**

**Error mapping** (`SignInScreen.say`)
- invalid login / credentials → "E-mail ou senha não conferem."
- rate limit → "Já mandamos e-mails demais nesta hora. Espere um pouco ou entre com a senha."
- expired, or invalid + otp → "Esse código ou link expirou. Peça outro."
- network → "Sem conexão com a internet."
- `SignInError` in the store has longer variants. The credentials message there mentions "menu Bots › Definir senha", which doesn't exist; the real path is Ajustes → Conta.

**Controls**
- `AuthPrimaryButton`: height 46, radius 14, accent fill / onAccent text; surface2 / textSubtle when disabled; spinner while busy; Return triggers it.
- Fields (`authField`): height 46, surface background, radius 14, 1 px border (focus colour when focused, else borderInput at 50%).

## ProfileSetupScreen / ProfileFields (`BotMac/Sources/Profile.swift`)

**Screen**
- Shown when the profile has loaded and `profile_done` is false.
- Scrollable centred column, max width 360.
- **"Crie seu perfil"** (display), **"Seus Bots vão te chamar pelo nome, e sua foto aparece nos grupos."**

**ProfileFields**
- `PersonAvatar` 112 with a 34 pt accent camera badge.
  - Clicking it opens a file picker (images).
  - Dropping an image onto the avatar shows a 3 pt focus ring while dragging and accepts the file.
- Links **"Escolher foto"** / **"Trocar foto"** and **"Remover"**.
- The image is centre-cropped square, 256 px JPEG at quality 0.85, upright, stored as a data URL.
  - Error: **"Não consegui abrir essa imagem. Tente outra."**
- **"Como seus Bots devem te chamar?"** + name field, placeholder "Seu nome", max 60 characters.

**Password block**
- Switch **"Criar uma senha"** — "Para entrar em outro aparelho sem esperar o e-mail."
- When on: password field, placeholder "Pelo menos 8 caracteres", with an eye toggle.

**Buttons**
- **"Continuar"**: enabled when the name is non-empty and the password is either off or at least 8 characters.
  - Sets the password if wanted, then saves the profile with `done = true`.
- **"Agora não"**: saves with `done = true` and keeps the old values.

**Prefill**
1. Saved name, else the OAuth metadata (`full_name`, `name`, `user_name`), else the OS full user name.
2. Saved photo, else the https OAuth avatar (`avatar_url` / `picture`), downloaded and converted.

**Save**
- `user_settings` upsert on `user_id`: `display_name` (trimmed, max 60), `avatar_url` (null removes it), `profile_done`.

## WaitingForAccessScreen (`BotMac/Sources/AccessViews.swift`)

**Content**
- Mascot `m:0:4`, 72 pt, blinking.
- Pending:
  - **"Seu acesso está em análise"**
  - **"O Bots é só para convidados. Seu pedido já chegou; assim que for aprovado, o app abre sozinho aqui."**
- Denied:
  - **"Acesso não liberado"**
  - **"O Bots é só para convidados, e esta conta não foi aprovada. Se acha que é engano, fale com quem te mandou o app."**
- The account e-mail in small subtle text.

**Buttons**
- **"Verificar agora"** / **"Verificando…"** (pending only) → `refreshAccess`.
- **"Sair desta conta"** (ghost).

**Polling**
- `refreshAccess` every 15 s while waiting.

**Access status**
- `access.select("status").eq(user_id)`.
- No row → "pending".
- Query error, or the table doesn't exist → "approved".
- When the status changes to approved → `connect()` reloads everything.

## OnboardingTour (`BotMac/Sources/OnboardingTour.swift`)

**When**
- Shown over everything when UserDefaults `tourDone` is false.
- Can be re-run from Ajustes → Geral → "Ver de novo".

**Layout**
- Max width 520, padding 20.
- Illustration area 220 pt tall; it enters from the trailing edge with a fade.
- Title (title semibold) and text (body muted, max width 380).
- Page dots: the current one is an 18×7 capsule in text colour, the others 7×7 in subtle at 40%.
- Spring animation between steps (0.45 / 0.85).

**Steps**

| # | Title | Text | Drawing |
|---|---|---|---|
| 1 | **"Peça e um Bot faz"** | "Diga o que precisa, do seu jeito. O Bot trabalha sozinho e te conta quando terminar." | Mascot `m:0:3` (84 pt) and a fake composer pill (44 tall, max 380) typing "Separe as melhores fotos da viagem" at 38 ms per character; the send arrow turns accent when finished. |
| 2 | **"Cada Bot tem um computador"** | "Um Linux só dele, com navegador e terminal. Você acompanha a tela ao vivo e assume quando quiser." | 300×190 gradient desktop (hue 9 → hue 3) with a dark window, a dock of 4 coloured squares, a cursor moving back and forth (1.6 s, repeating), and mascot `m:7:4` (58 pt) at the bottom-right. |
| 3 | **"Uma função para cada Bot"** | "Um cuida do e-mail, outro pesquisa, outro roda suas rotinas. Quando precisam, eles conversam entre si." | Three mascots (`m:6:2` "E-mail", `m:3:3` "Pesquisa" larger at 82 pt, `m:9:5` "Rotinas") with capsule labels, popping in 160 ms apart. |
| 4 | **"Fique sabendo na hora"** | "Avisamos quando um Bot terminar, tiver uma pergunta ou precisar da sua aprovação." | A fake notification card ("Orion" · "agora" · "Terminei o resumo de hoje. Uma coisa precisa da sua aprovação.") sliding down from −60. |

**Buttons**
- **"Voltar"** (ghost) on steps 2–4.
- **"Continuar"** (primary, Return) on steps 1–3.
- On the last step:
  - **"Agora não"** (ghost) → `tourDone = true`.
  - **"Ativar"** (primary) → `tourDone = true` and request notification permission (alert, sound, badge).

---

# 18. Search palette (⌘K)

**File:** `BotMac/Sources/SearchPalette.swift`

**Shell**
- Backdrop black 72%; clicking it closes.
- Card 560 wide, surface background, radius 14, border, shadow (black 40%, radius 30, y 10), centred.
- Search field row (height 44): magnifier icon + field placeholder **"Buscar"**, auto-focused.

**Filter pills** (sm buttons; the selected one is secondary)
- **"Tudo" | "Mensagens" | "Bots" | "Grupos" | "Arquivos" | "Rotinas"**.
- Tab cycles to the next filter.

**Keys**
- ↓ / ↑ move the selection.
- Return runs the selected item.
- Esc closes.
- Hovering a row selects it.
- The list scrolls to the selection; max height 380.

**Rows** (height 46)
- Icon: bot avatar 26, group avatar, or a symbol.
- Title + subtitle (one line each).
- Checkmark when the item is the current setting.
- The selected row has a surface2 background.
- Empty: **"Nada encontrado"**.
- Running an item closes the palette first.

**Item sources**, in order; matching is case-insensitive substring:

1. **Bots** (Tudo / Bots): match name, description or label.
   - Subtitle: description, or "Bot oculto" / "Bot".
   - Action: `openBot`.
2. **Groups** (Tudo / Grupos): title.
   - Subtitle "Grupo". Action: select the conversation.
3. **Files** (Tudo with a query / Arquivos): name, newest first, stops after about 60.
   - Subtitle "Arquivo · {owner or Você} · {relative}". Action: open the file.
4. **Routines** (Tudo with a query / Rotinas): name or instructions.
   - Subtitle "Rotina · {bot} · ligada|pausada". Action: select the bot's chat and open the panel.
5. **Actions** (Tudo only; match title or subtitle):
   - "Novo Bot" (Ações) → `createBot`
   - "Novo grupo" (Ações) → `showNewGroup`
   - "Conectar apps" (Ações) → `showConnectors`
   - "Computador: pôr para dormir" / "Computador: ligar" (Computador dos Bots)
   - "Comandos no Mac: {mode}" × 4 (Computador), checkmark on the current mode
   - "Tema: sistema" / "Tema: claro" / "Tema: escuro" (Aparência), checkmark on the current theme
6. **Messages** (query of at least 2 characters; Tudo / Mensagens): kind `text` or `handoff` whose body contains the query; newest 12.
   - Title = snippet: up to 30 characters before the match, 90 total, "…" prefix when cut.
   - Subtitle "{Você | bot} em {place} · {relative}".
   - Action: select the conversation.
   - The Mensagens filter shows only messages; the other filters return before this step.

---

# 19. What's new ("Novidades")

**File:** `BotMac/Sources/WhatsNew.swift`

**When it shows** (`WhatsNew.pending()`)
- Current version = `CFBundleShortVersionString` (0.5.7). Seen version = UserDefaults `whatsNewSeen`.
- Tour not done → mark seen and show nothing (new users see the tour instead).
- Seen version equals current → nothing.
- Otherwise:
  - Releases with version ≤ current and > seen (numeric compare).
  - If nothing was ever seen: only the current version's release.
  - If the result is empty, mark seen.
- Shown in an OverlaySheet 520×640 with `fitsContent`, only after the tour is done.

**View**
- Mascot `m:0:4` (56 pt), **"Novidades"**.
- Subtitle: **"Versão {v}"**, or with several releases: **"Desde a versão que você usava até a {current}"**.
- Item list (scrolls only if it doesn't fit; max width 480):
  - 38 pt accent-tinted tile (accent at 12%) with an SF symbol in accent.
  - Title (body semibold) + text (small muted).
- Item filter `only`: `mac` = shown, `phone` = hidden, `admin` = only when `isAccessAdmin`.
- **"Entendi"** (primary md, Return) → mark seen, close.

**Release data** (port verbatim)
- **0.5.7**
  - "Criptografia de ponta a ponta"
  - "Chave no iPhone por QR" (phone only)
  - "Avatares de grupo mais nítidos"
- **0.5.6**
  - "A mensagem fica na tela"
  - "Campo de texto inteiro" (Mac)
  - "Abre na última mensagem"
- **0.5.5**
  - "Parar um Bot"
  - "Na ligação, ele te escuta"
  - "Fila que não trava"
  - "Lista de conversas mais limpa"
  - "Atualizações mais leves" (Mac)
  - "Acesso por aprovação" (admin)
- The full texts are in the file.

---

# 20. Updater

**File:** `BotMac/Sources/Updater.swift`, types `Updater`, `UpdateFeed`, `UpdateButton`, `UpdateDialog`. The settings row `UpdateRow` is in SettingsView.

## Feed and engine

**Configuration** (Info.plist)
- `BotsUpdateFeed = https://updates.example.invalid/bots/updates/mac.json`
- `BotsUpdatePublicKey` = Ed25519 raw public key, base64: `DbSHDGaQESI9v84WxG1HObQU86uTfACidvJuMmaVngQ=`

**Feed JSON**
- `{version, build, url, signature, notes?, url_arm64?, signature_arm64?, url_x86_64?, signature_x86_64?}`
- The architecture-specific URL is preferred when present.

**State**
- idle / checking / downloading / ready(version) / upToDate / failed(msg).
- `progress` 0…1 while downloading.

**Schedule**
- `start()`: first check 20 s after launch (quiet), then every 6 hours.

**`check(quiet:)`**
- Does nothing if already ready, downloading or checking.
- Steps:
  1. Fetch the feed, ignoring cache, 20 s timeout.
  2. If `build <= CFBundleVersion` (13) → `upToDate`.
  3. Download the zip with progress.
  4. Verify the Ed25519 signature over the **entire zip bytes**.
     - Bad signature → failed **"A versão baixada não tem a assinatura do Bots; foi descartada."**
  5. Unzip with `ditto -x -k` into a temp directory.
  6. Require `Bots.app` with the same bundle identifier. Otherwise: "O pacote baixado não é o Bots."
  7. Stage it → `ready(version)`.
- Errors:
  - Quiet checks go back to `idle`.
  - Manual checks → failed **"Não deu para procurar atualizações agora."**
- No feed or key → **"Este app não tem atualizações configuradas."** (manual checks only).

**`installAndRelaunch()`**
- Writes a zsh script that:
  1. Waits for the app's PID to exit.
  2. Moves the old app to `.old`, moves the staged app into place, removes `.old`, and rolls back on failure.
  3. Removes the quarantine attribute.
  4. Opens the new app.
- Runs the script, then quits the app.
- Failure: **"Não deu para instalar a atualização."**
- After relaunch, the new app reinstalls botd if the bundled VERSION changed (§16).

**`dismissed` flag**
- Exists ("Depois hides the card until next launch") but is only reset, never set, in the code shown.

## UpdateButton (sidebar bottom row, or rail; only in `ready` state)

- Capsule, at least 32×32, `Color.accentColor`, white `icloud.and.arrow.down` icon.
- On hover it expands to also show **"Atualizar"** (callout semibold) with 12 pt horizontal padding.
- Appear animation: scale 0.4 → 1 and fade, spring (0.45 / 0.6) after a 0.2 s delay.
- Tooltip "Nova versão pronta", accessibility label "Atualizar o Bots".
- Click → `showUpdate = true`.

## UpdateDialog

**Shell**
- Backdrop black 45%; clicking it closes.
- Card 420 wide, surface background, radius 18, border, shad
</task_result>
</task>