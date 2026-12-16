# Port of the Mac 1.2 conversation (since 0.9.7, b985673)

The chat itself: `src/renderer/screens/conversation/`. It builds on the 1.2 data layer (`port-1.2-data.md`) and
mounts the live pages (`screens/pages/`). Strings are the Mac's, in Portuguese, with `HOST` ("PC") where the Mac
says "Mac" and Ctrl for ⌘. Pure rules are in `lib/conversationExtra.ts`, tested in `test/port-12-conversation.test.ts`.

New files: `Lines.tsx` (quiet lines and small cards), `WorkCards.tsx` (plan, Gmail, key and reply cards),
`LoginCards.tsx` (sign-in cards, moved out of `Cards.tsx`), `Media.tsx` (viewer, albums, "Fotos e arquivos"),
`Sheets.tsx` (work sheet, schedule, edit, brain updates, the working mascot), `Glyph.tsx` (SF Symbols that
`ui/Icon.tsx` doesn't map yet), `conversation-12.css`.

## Ported

| Feature | Mac source | Where |
|---|---|---|
| Opens on the last 24 messages, then 40 more as you scroll near the top (400 px), the reading place kept; "Mostrar mensagens anteriores" also asks the server (`loadEarlier`) while `mayHaveEarlier`. A batch arriving (history after the chat opened) jumps to the end and settles there. | ChatScroll.swift, ConversationView.swift | `ConversationView.tsx`, `conversationExtra.ts` `FIRST_PAGE`/`PAGE`/`NEAR_TOP` |
| A Bot still writing isn't a row: "Digitando…" only on the bottom line (the mascot melts into dots via `isTyping`). Steps hidden from the line text (`activity(…, false)`). | ConversationView.swift MessageList | `ConversationView.tsx` |
| The bottom status line "Kirk lendo o arquivo" with what the mascot holds (magnifier, page, pencil… by `activityProp`); a click opens "O que está fazendo" (each Bot working with live steps and Parar, finished turns with their steps). No working line on a call. | BotThinking.swift MascotProp, WorkSheet.swift | `Sheets.tsx` `WorkingMascot`, `WorkSheet` |
| Message while working: no "O Bot está trabalhando / Enter interrompe" bar; Enter sends and joins the work (botd); Ctrl+Enter still queues, the queue shows with ✕. | ConversationView.swift | `ConversationView.tsx` |
| Send failed: "Não enviou · por quê" with Editar (text, attachments and quote back in the field) and Tentar de novo; "Enviando 2 arquivos…" while files go up. A shared group whose key hasn't arrived lands here with `GROUP_KEY_MISSING` (nothing goes until the key arrives). | Chat.swift SendStateRow | `Lines.tsx` `SendStateRow` |
| "Parei por aqui" stopped card with Continuar under the words; info lines get Continuar when `canContinue`. | EmptyState.swift StoppedCard | `Lines.tsx` `StoppedCard`, `InfoLine` |
| Approval card: "Atlas precisa da sua aprovação" (name in the Bot's ink, also in the sheet), the command on the card's face ("Comando", 8 lines, "Ver o comando inteiro (N linhas)"), "Sempre com você" can't be edited, a group's tool rule opens the group panel, dangerous commands have Negar as the main answer (Ctrl+Enter) and "Permitir mesmo assim…" asks "Permitir este comando?". Refused: the card stays, faded, "Você recusou · 09:13" (or "Você pediu para mudar"), then "Kirk parou e não vai tentar de outro jeito." and "Por quê? (opcional)" for 5 s. In someone else's group, the owner's card is one line ("Esperando Ana aprovar…"). Hoje/Ajuste mounted from `screens/pages/CompareVideo.tsx`. | Chat.swift ApprovalCard, RefusedLine, RefusalReason; GroupPeople.swift OwnerDecidesLine | `Cards.tsx` `ApprovalCard`, `ApprovalMessage`; `Lines.tsx` |
| Question card: options as buttons with the letter in the chat's colour, A…Z then AA; several choices ("Escolha quantas quiser", "2 escolhidas", Enviar joins them with "; "); Ctrl+1…9 only; "Ou responda com as suas palavras no chat". | Chat.swift QuestionCard | `Cards.tsx` `QuestionCard` |
| Card buttons don't echo a message: a widget's `bots.reply` goes at once as `sendAnswer` (not into the composer), what you tapped shows under the card and its buttons switch off; old taps right after a card hidden (`hidingCardTaps`); question answers and `card_answer` out of the list. | GenUI.swift WidgetCard, ConversationView.swift | `Cards.tsx` `WidgetCard`, `ConversationView.tsx` |
| Draft card: "Você pediu para escrever, então é só rascunho: o X nunca envia isto sozinho." (+ "Sai pelo Gmail…"), the TextBox look. | Chat.swift DraftCard | `Cards.tsx` `DraftCard` |
| Sign-in card: "Salvar para a próxima" (on by default, "Fica em Meus dados, só neste PC."), account prefilled (the Bot's, else the last one used on that site on this PC; never the password), the code in boxes with Colar; "Entrar no site ou conectar o app" (the app on top, "Mais rápido"; connected is one line); the 1Password button (`onepassword: "1"`); QR sign-in (WhatsApp Web): QR, number and pairing code with Copiar, "Prefiro assumir a tela", Tentar de novo. | ConnectorCardView.swift LoginCard/LoginSheet, QrLogin.swift | `LoginCards.tsx` |
| Connector card from a Composio link: "Conectar GitHub", "Abrir de novo", "Depois de autorizar, volte aqui…". | ConnectorCardView.swift | `Cards.tsx` `ConnectorCardView` |
| Plan card (Etapas, ticked, bar; folds into "5 etapas · 12 min" / "Parou em 2 de 5 etapas"), Gmail clean-up card (Testar com 50, Aplicar no resto, Desfazer, never deletes), key card (hidden field, the key goes to botd over `secrets:` via `answerKey`, never to the DB; "guardada no PC ····1234"), reply cards (post picture, video, Aprovar/Mudar/Descartar, Aprovar todas). | PlanCard.swift, GmailPlanCard.swift, KeyRequestCard.swift, RepliesCard.swift | `WorkCards.tsx` |
| Steps under an answer: "Kirk fez 4 passos · 1 min 20 s", open with each step's time. Sent for you: "Mandei …" with Desfazer and the 10 s bar. "Usei seu login do KaBuM! · Meus dados". A call: "Ligação · 0:38" opening its transcript. | Chat.swift StepsLine, SentLine, UsedLoginLine; Call.swift CallSummaryRow | `Lines.tsx` |
| Living pages: a page widget renders `<PageCard m>` (card or update line). | ConversationView.swift | `Message.tsx` |
| Files open inside the window, darkened: pictures, videos (they play), PDFs (pages via pdf.js, up to 60) and plain text; ‹ › and the arrow keys go through the chat's other files, Esc or a click outside closes; "Abrir no app padrão" and "Mostrar no Explorer". Other files offer their app. File menu: Ver, Abrir no app padrão, Versões, Abrir com…, Mostrar no Explorer. | FileViewer.swift, ConversationView.swift FileActions | `Media.tsx` `FileViewer`, `viewFile`; `Cards.tsx` `fileMenu`, `openOutside` |
| Photos and videos in a row: one album (four squares, "+N"), like WhatsApp; "Fotos e arquivos" in the header (grid, then files). | ChatImage.swift MediaAlbum, ConversationMedia.swift | `Media.tsx` |
| Reactions: everyone's in one pill on the bubble's edge; a click on an emoji joins or leaves it, the mouse over it shows who. "Copiar resposta" beside a Bot's answer. | Chat.swift, Reactions.swift ReactionPill, CopyReply.swift | `Message.tsx`, `Lines.tsx` |
| Message menu: Fixar/Desafixar, Editar (your last message; "Editar mensagem" sheet), Gerar PDF. Pinned messages under the header ("Fixada 2 de 3"; right click Desafixar). A reply's quote clicks to the message it answers, which flashes. | ConversationView.swift | `Message.tsx`, `ConversationView.tsx`, `Sheets.tsx` `EditSheet` |
| Header: "Mandar depois" (a Bot's own chat, with text; date and time), "Fotos e arquivos", the call ("Ligar para Kirk") moved from the composer. Group header with a colleague's face first. | ConversationView.swift | `ConversationView.tsx` `Header`, `Sheets.tsx` `ScheduleSheet` |
| Groups with colleagues: a colleague's messages on the left (surface-2, no accent), their name above the first of a run and their face beside the last; their time not "mine". `@` offers the group's people and the tools (Navegador, Computador, connected apps), the whole name still offered. | ConversationView.swift MessageRow, Chat.swift `.person`, GroupPeople.swift | `ConversationView.tsx`, `Message.tsx` |
| "@Name" coloured while you write (the text drawn under a field whose letters are clear); mention rule: any case but accents count, not after a letter/digit/_/./@/-, nor before a letter/digit/_ (test updated: "@julia" no longer marks Júlia). People and tools marked in the link colour. | MacTextEditor.swift, Markdown.swift Mentions.ranges | `Composer.tsx` `MentionBackdrop`, `lib/markdown.ts` |
| Composer: "- " or "* " becomes "• "; Shift/Alt+Enter continues a list ("• ", "2. ") or ends it on an empty item; a key pasted in gets the warning; attachment chips show their size; any size attaches (big files are used where they are); Enviar while dictating waits for the last words; "Escolha arquivos para mandar à equipe". | ListTyping.swift, SecretLooks.swift, Chat.swift | `Composer.tsx`, `conversationExtra.ts` |
| A widget's text added to what you were writing, never in its place; typing wakes the Bots' computer ahead (`noteTyping`). | ConversationView.swift | `ConversationView.tsx` |
| Banners: "Kirk está pausado · Retomar"; "A nuvem não está respondendo · Voltar para o PC"; "Nenhum motor disponível" names Cursor. | ConversationView.swift | `ConversationView.tsx` |
| Brain updates: one card per engine, two or more stacked ("2 atualizações de cérebro · Claude Code e Grok CLI", Atualizar todos, a click opens them, Recolher); Atualizar becomes the progress bar ("Atualizando 42%"); the check for a moment. Shown at the top of the conversation. | EngineUpdateViews.swift | `Sheets.tsx` `EngineUpdateCards` |
| "Enviado pela folha de compartilhar" under a message sent from the iPhone's share sheet. Transcripts under audio you sent. | Chat.swift ShareSheetCaption | `Lines.tsx`, `Message.tsx` |

## Not ported

- **Touch ID for 1Password.** The button is there and botd fills the page; the note says "O 1Password preenche a página no navegador do Bot. A senha não passa por aqui." instead of the Mac's Touch ID sentence.
- **"Usar meu login do Chrome"** (carrying a browser's cookies to the Bots' computer, BrowserLogins): it reads the Mac browsers' cookie stores; not this area.
- **Quick Look for Office/Pages files and previews of non-PDF documents** (ChatDocument: HTML, DOCX, XLSX… first pages). Windows has no Quick Look; PDFs keep their first page, the rest show the file card and open in their app ("Abrir no app padrão").
- **Share in the viewer** (ShareLink). "Mostrar no Explorer" instead.
- **The mascot's face per step** (eyes sweeping while it searches, shut while it writes) and **"Pensando bem"** for a Bot being born: both live inside `ui/Indicators.tsx` `BotThinking` (the UI kit's). The held prop is drawn here over it.
- **"Ver a tela"** in "O que está fazendo" (ScreenSheet): BotWin's computer screen lives in the profile's Computador tab.
- **"Baixando o reconhecimento de voz…"** in the composer: BotWin's dictation (`screens/call/dictation.ts`) has no downloading state to show.
- **TaskRecorder / TeachStage** (the session guard and Assumir full-window stage): `screens/setup/TeachStage.tsx`, outside this area.
- **Bold mentions while typing**: the composer marks them in colour (a hair heavier via text shadow); real bold would move the letters away from the caret.
- **iPhone-only**: double tap, hold-to-talk changes, number-first QR, presentation detents.

## For other areas

- **Shell:** `FileViewer` and `EngineUpdateCards` are mounted inside the conversation. `openFile` (used by `panel/PanelParts.tsx` and `onboarding/SearchPalette.tsx`) now opens the viewer, which only shows while a conversation is on screen; mounting `<FileViewer />` (from `screens/conversation/Media.tsx`) once in the shell would cover the rest. Outside code can also send `window` event `bots:viewFile` with a `FileRow`.
- **UI kit (`ui/Icon.tsx`):** names mapped only in `conversation/Glyph.tsx` for now: key.fill, key.slash, paperplane.fill, arrow.uturn.backward, tray.full.fill, checkmark.seal.fill, photo.on.rectangle.angled, phone, phone.fill, arrow.right, play.rectangle.fill, key.viewfinder, doc.text.magnifyingglass, wrench.and.screwdriver, doc.richtext, cursorarrow, paintbrush.pointed. The menu items "Gerar PDF" (doc.richtext) go through `Icon` and draw a circle until it's mapped there.
- **Indicators:** see "mascot's face" and "Pensando bem" above.
