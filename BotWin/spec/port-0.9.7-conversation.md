# Port of the Mac 0.9.7 conversation (since 717b81b)

The chat itself: `src/renderer/screens/conversation/` plus `ui/Mascot.tsx`, `ui/Indicators.tsx`,
`ui/Markdown.tsx`, `lib/markdown.ts` and `ui/Avatar.tsx`. It follows the final Mac behaviour. For
example, d5697b3 removed the step-by-step card, so it isn't here.

## Ported

| Feature (Mac commit) | Where |
|---|---|
| Conversation and composer up to 1000 px wide (34e93b9). Message text on 22 px lines; the composer keeps its 19 px line (c331f27). | `conversation.css` (`.messages-col`, `.composer-col`, `.bubble`) |
| "Kirk está trabalhando": a 28 px mascot that stays still, looks around, turns its head and blinks, with a light sweeping across the label (a866502, 6233dac). It says what the Bot is doing, using the 20 phrases (ea599de, via `derive.activity`). When the answer starts writing, the mascot melts into •●• with "Digitando…" (99d1adb, 966af34, 92ad518, 1897983). No Parar on the indicator; stopping is in the composer (d5697b3). | `ui/Indicators.tsx` `BotThinking`; `ConversationView.tsx` (working line); `Message.tsx` `BotMessage` (streaming) |
| Group: the working mascots stack, with "Nara e Tom estão trabalhando" (f0eaa96) and no Parar (9a832d3). A pair of Bots: dots with `groupActivity` and Parar (c5e809a). | `ConversationView.tsx`, `Indicators.tsx` `crewNames` |
| Making a picture: the grain while it sketches, "Esboçando…" (69d1adb) | `Cards.tsx` `GeneratingImage` |
| Mascot head turn while working, plus the new glance sequence with holds (6233dac). Bix turns too (e099426). `looking` prop (`Mascot.looking`). `AppIconMark` ("Espiando", 148e062/08d2d24) is exported for the auth screens. | `ui/Mascot.tsx` |
| `BotAvatar` `badge` prop (0414dcb) | `ui/Avatar.tsx` |
| Time inside the bubble, like WhatsApp, on yours and the Bots' (8336605). An invisible tail keeps it from covering words. Cards (voice, draft, question, file) still get the time line under the last one of a run (416811d). | `Message.tsx` `BubbleTime`, `MessageTime`, `showsTime` |
| Group bubbles: the name in the Bot's colour above the first of a run (it opens that Bot's chat), the mascot beside the last (e1ecf90, Mac layout) | `ConversationView.tsx` |
| Reactions as on the Mac: your pills under a Bot's message (click to remove), the Bots' reactions as a row of pills with counts and who reacted in the tooltip (9200865), and a Bot's reaction on your bubble's corner. The picker marks the ones you already used. | `Message.tsx` |
| "@Name" of any Bot shown in bold in its colour, in Bot messages and in yours (in the bubble's ink). A click opens that Bot's chat (c5d346a). | `lib/markdown.ts` `splitMentions`, `inline(src, targets)`; `ui/Markdown.tsx` `MentionProvider`, `MentionText` |
| Board notices ("@Nara Quadro: …") and other system texts as a notice line aligned with the bubbles (c5d346a) | `Message.tsx` `SystemNote` |
| Citar: select a passage, right-click, Citar. It goes to the composer as a quote, and `send` passes it as `reply_excerpt` (42e96a7). `quoteRequest` from elsewhere is honoured too. | `Message.tsx` `messageMenu`, `ConversationView.tsx` |
| Approval card in the Grok Bot style (be9b45e, 2660804, 360f6ef, 9c5ddd5, 34f02b0, 5c49088, 4340c4f, 42e96a7). It has "O Bot precisa da sua aprovação", the plain-words brief, the rule that paused it (kind small, rule big) with Editar regra, Permitir uma vez and Negar side by side, "Sempre permitir para X", "Sempre permitir este comando" and "Liberar a pasta X" (`alwaysRuleFor`), and "Permitir sempre nesta rotina" (`routineOffer`). A click opens the sheet (Motivo, Detalhes, Permitir/Negar). Once answered or expired it becomes one line ("Terminal · Aprovado · …") that opens into the card with Aprovado/Negado/Expirou across its foot. Ctrl+Enter allows. | `Cards.tsx` `ApprovalCard`, `ApprovalSheet` |
| Draft card as the approval box (0850b05, b6b3676, 9c18f79, 4b2ba97). Enviar goes through `send_label` (Enviando…, Não enviado with the reason and Tentar de novo), with the files it carries and "Copiar e abrir no Discord/Slack…". Once sent it becomes one line ("E-mail enviado · para quem") that opens again. | `Cards.tsx` `DraftCard` |
| Computer card (4d0e990, 0b0955a, 8d28b1c): the screen picture with "Ao vivo", Assumir, Terminei, Pular (sent to botd as the login answer `{takeover}`), the sign-in note, and the state chip | `Cards.tsx` `TakeoverRequest` |
| Secure login card and form (a5a8cc0, 4d0e990): e-mail and password or a verification code, "digitar na tela" (`on_screen`), Dispensar/Continuar, and the Enviado / Na tela / Dispensado / Não deu para preencher / Expirou outcomes | `Cards.tsx` `LoginCard`, `LoginSheet` |
| Connector card with Conectar across its foot (4d0e990) | `Cards.tsx` `ConnectorCardView` |
| Video inline: first frame and a play button, plays in place (c7726bb) | `Cards.tsx` `ChatVideo` |
| Pictures at their own size inside 380 × 320 (e1ecf90) | `Cards.tsx` `ChatImage` |
| File card with "Versão N", and a "Versões" submenu in its menu | `Cards.tsx` `FileCard`, `fileMenu`, `versionsOf` |
| Widget taller than 640 px: it scrolls inside, with "Tela cheia" and "Role dentro do cartão para ver o resto." (350bddc) | `Cards.tsx` `WidgetCard` |
| Long question options show in full on hover (42e96a7); answers are trimmed | `Cards.tsx` `QuestionCard`, `AnsweredQuestion` |
| While a Bot works, Enter interrupts and sends, and Ctrl+Enter is "Mandar quando terminar" (it never sends right away). The queue shows above the composer, each item with ✕ (e4af08b, d4a9c7f). | `ConversationView.tsx` (outbox), `Composer.tsx` `onLater` |
| Composer hint "Mensagem para Claudio" or "Mensagem para <grupo>" (d4a9c7f, `composerPlaceholder`). It grows to 8 lines. Shift/Alt+Enter break the line, Tab completes @names, /shortcuts and /skills, ↑ on the first line and ↓ on the last go through what you sent here (7cddb96). | `Composer.tsx`, `composerText.ts` |
| The app's "/" shortcuts: /ensinar, /rotina, /parar, /login (7cbe59e, already at 717b81b but never ported). Skills now match a "/word" anywhere in the text, as on the Mac. | `composerText.ts`, `ConversationView.tsx` |
| Ctrl+F: find in the conversation. Enter and the arrows go through the hits, newest first; older messages are drawn on the way (b6dea99). | `ConversationView.tsx` |
| Header state beside the name: "· trabalhando · 3 min" in green, "· na fila", "· esperando você" in amber (ccffd96) | `ConversationView.tsx` `Header` |
| "Ligar o agente" says "Ligando o agente…", waits up to a minute, and then explains why from the agent's log (9fecfae) | `agent.ts`, `ConversationView.tsx` `AgentBanner` |
| Dropping files: the Bot comes up to take them ("Solte para X", 96 px mascot looking at them). Attachments pop in (69d1adb). Pictures pasted or dropped without a file (screenshots, a browser's image) are saved as PNG and attached. | `ConversationView.tsx`, `Composer.tsx` `savePicture` |
| A PDF shows its first page (`ChatPDF`, ChatImage.swift): white 240 × 300 over the name and "PDF · N páginas · size" (Versão N when revised); it opens on click, has the file menu, and becomes the file card when it can't be read. pdf.js 6.4 (`pdfjs-dist`) loads on the first PDF, its worker off the page. | `Cards.tsx` `ChatPDF`, `lib/pdf.ts`, `conversation.css` |
| The scroll glides to new messages (be9b45e) | `ConversationView.tsx` |
| Backstage stays out (`isBackstage`): steps, hidden cues, auto-approvals (d5697b3) | `ConversationView.tsx`, `Message.tsx` |

Tests: `test/conversation.test.ts` covers the mentions, the / and @ helpers, ↑/↓ history and Ctrl+F.

## Skipped, and why

- **iPhone-only behaviour.** Swipe to reply, slide to confirm dangerous approvals, hold the mic to talk, the reactions pill on the bubble's edge (on the Mac, reactions stay under the message), haptics, and the Live Activity.
- **"(tela N)" in group activity and the takeover's screen number.** BotWin's computer has one screen. The takeover event still carries `screen`, for when that changes.
- **A "SourcesRow" of cited links.** This is not part of these commits, so it was not added.
- **The global body line height.** On the Mac, `TypeToken.body` became 22 everywhere (c331f27). Here only message text uses 22 px, because `--type-body` in `ui/tokens.css` is shared by every screen. Whoever owns the tokens can change it there.

## Windows substitutions

- ⌘ → Ctrl in labels and shortcuts: "Mandar quando terminar · Ctrl+Enter", Ctrl+F, Ctrl+1…9 on question options.
- "Enviar pelo Mail" stays "Enviar pelo e-mail", and "Aberto no Mail" stays "Aberto no e-mail" (it opens `mailto:`).
- Pasting files copied in Explorer depends on Chromium exposing them in `clipboardData.files`. Pictures always work.
- The agent-failure messages say "Reinicie o PC". The Mac's Login Items hint becomes "Veja se o antivírus não bloqueou o Node.js". The log path comes from `native.botd.logPath()`.

## For other areas to wire up

- **Settings:** "Editar regra" opens Settings with `settingsPage = "Comandos no PC"` (`Comandos no ${HOST}`). `SettingsView` should open that page when it gets that value.
- **Takeover / TeachStage:** `/login` now sends `bots:takeover` with the Mac's reason ("Entre na conta que os Bots vão usar…"), as on the Mac. Before, it sent `bots:signInClaude`. `Services.tsx` still listens for `bots:signInClaude`, but nothing in the chat sends it now. Signing in to Claude belongs on the engines screen.
- **Auth screens:** `AppIconMark` is in `ui/Mascot.tsx`.
- **Thread panel (`screens/panel/RightPanel.tsx`):** it can render `MessageContent` as before. `RowActions` hasn't changed, and with `inThread: true`, Citar and Responder em tópico are hidden. To show "@Name" mentions there, wrap it in `<MentionProvider value={…}>` from `ui/Markdown.tsx`. `TypingIndicator` now also takes `since`.
- **Icons:** `text.quote`, `checklist`, `graduationcap` and `person.badge.key` were added to `ui/Icon.tsx`.
