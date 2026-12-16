# Mac app inventory, part 3 (§20 end – §28)

Continues spec/screens-2.md. Strings are verbatim from the Swift.

## §20 UpdateDialog (rest)
- Card 420, surface, radius 18, border, shadow black 40% radius 30 y 12; opens scale 0.96→1 + fade.

| State | Content | Buttons |
|---|---|---|
| ready(v) | **"Nova versão pronta"** — "Reinicie para terminar de instalar o Bots {v}. Suas conversas, seus Bots e as tarefas em andamento continuam onde estão." | "Agora não" (secondary, Esc) / "Atualizar" (primary, Return) → installAndRelaunch |
| checking/idle | spinner + "Procurando atualizações…" | ghost "Fechar" |
| downloading | spinner + "Baixando a versão nova… N%" + linear bar | "Fechar" |
| upToDate | **"Você está na versão mais nova"** — "O Bots {v} é a versão mais recente. Ele procura sozinho de tempos em tempos e avisa quando sair outra." | "Ok" |
| failed(why) | **"Não deu para procurar"** + reason | "Fechar" / "Tentar de novo" → check() |

Two-button layouts stretch to equal width. Menu "Procurar atualizações…" opens the dialog and starts check(). Keep the same feed JSON + Ed25519 signature check (Node crypto.verify with ed25519).

## §21 About / iPhone QR / Import (shared shell: backdrop black 45% click closes, surface card radius 18, border, shadow, scale-in, ✕ 28pt top-right, Esc)

**AboutDialog (360)**: app icon 84, "Bots" 24 semibold, "Versão {short}", "Compilado em {d MMM yyyy}" (exe mtime), "© 2026 Pedro Alencar", outlined capsule "Copiar informações da versão" → "Copiado"; copies `Bots {v} ({build}) · compilado em {date time} · Windows {ver}`.

**PhoneQRDialog (400)**: "Bots no iPhone" (20 semibold); segmented "Fonte da loja" | "Página de instalação" (300 wide); QR 200×200 on white card.
- Fonte: QR `https://updates.example.invalid/bots/fonte.html`; text "Aponte a câmera do iPhone para o código: abre uma página com o botão Copiar link da fonte. Na FlareStore, AltStore ou outra loja, adicione a fonte e instale o Bots. As atualizações chegam por lá."; copy link `https://updates.example.invalid/bots/updates/altstore.json`.
- Página: QR and copy `https://updates.example.invalid/bots/#instalar`; text "Aponte a câmera do iPhone para o código: abre a página que explica como instalar o Bots num iPhone sem loja nenhuma."
- "Copiar link" → "Copiado" 1.5 s; "Abrir a página" opens the site URL. QR error correction M.

**ImportBotDialog (440)**: "Importar Bot"; "Cole o link de um Bot do marketplace. Ele chega com o nome, o trabalho, o que já sabe e as habilidades dele."; field (h38, surface2, radius 10, accent border on focus) placeholder `x.ai/bot/marketplace/bots/…`, prefilled from clipboard if it holds a marketplace link; error in danger; left plain button "Arquivo .bots…" → file picker → importTemplate; "Cancelar" / "Importar" (spinner, all disabled while working).
- Marketplace URL `x.ai/bot/marketplace/bots/<slug>` (slug `[A-Za-z0-9_-]{1,80}`, protocol and www optional), else "Cole o link de um Bot do marketplace, como x.ai/bot/marketplace/bots/pg."
- GET page (20 s). Non-200 → "Esse Bot não foi encontrado no marketplace."
- Parse: join `self.__next_f.push([1,"…"])` chunks; find `"template":{…}` by brace matching; resolve `$hex` refs to `id:T<len>,` text chunks; fallback name from og:title (before " · "), description from meta description; else "Não deu para ler esse Bot. O marketplace pode ter mudado a página."
- Map: description = description + instructions + "Rotinas para combinar com a pessoa:\n- name: summary…" + "Aplicativos que ajudam (se estiverem conectados):\n- …"; skills slug = slugify("{slug}-{name}") max 40 unique "-2"; whenToUse = description; instructions = content||description; memories = description/content split ≤500 chars at sentence ends; label = first category not starting "from "; avatarSeed "mkt-{slug}".
- `.bots` file: `{"format":"bots-template","version":1,name,label,description,avatarSeed,avatarUrl,skills:[{name,slug,whenToUse,instructions}],memories?}`; reject unless format matches and name non-empty. Export pretty, sorted keys, `{safeName}.bots` (safeName replaces `/\:?%*|"<>` and newline/CR/tab with "-", max 80, default "Conversa").
- importBot = direct inserts (not create_bot): bot (name≤60,label≤40,description≤4000 sealed, avatar_url only if <400000 chars), conversation direct, conversation_bots, skills ≤50 (unique slugs base≤36+"-2"…, name≤60, when_to_use≤300, instructions≤8000 sealed; upsert onConflict user_id,slug ignoreDuplicates), memories kind fact ≤40 each ≤500 sealed, runs insert {intro:true}; select chat.
- duplicateBot: "{name} (cópia)" ≤60, same label/description/avatar/model, new direct conversation + link, copies memories, no intro run, select.

## §22 Notifications and in-app banners
- consider(message) on every realtime messages upsert: advance `notifiedUntil`; notify when author_kind bot, status done, kind ∈ text/question/approval/draft/voice, body non-empty; once per id; all snapshot messages pre-marked seen.
- Title: question "{bot} tem uma pergunta"; approval "{bot} precisa da sua aprovação"; draft "{bot} deixou um rascunho"; voice "{bot} mandou um áudio"; else "{bot}". Body: newlines→spaces, first 180 chars.
- App focused: nothing if that conversation is selected; else in-app banner + chime ("Pop"; bundle a short sound). App not focused: system notification (tag conversation id), click → focus window + select conversation.
- Access requests (admin): each new pending request notified once: title "Pedido de acesso ao Bots", body "{name|email|Alguém} quer usar o Bots. Aprove em Ajustes → Conta." (ids remembered in `accessAnnounced`).
- Permission asked at tour's last step, at launch once tour done, and Setup "Permitir".
- InAppBannerLayer: top-right, 48 from top, 12 margin, enters from top + fade spring(0.38,0.82). Card button max 380, surface, radius 18, border 80%, shadow black 35% r18 y8; BotAvatar 36, title 14 semibold 1 line, body 13 muted 2 lines. Click → open conversation + dismiss; drag up >20 dismisses; auto-dismiss 4 s, timer restarts while hovered.

## §23 Deep links (`bots-app://`) and `.bots` files
| Input | Behaviour |
|---|---|
| file `*.bots` | importTemplate → open its chat |
| `bots-app://conversa/{id}[?texto=…]` | select conversation; texto saved as draft + composerFill (not sent) |
| `bots-app://bot/{name-or-id}[?texto=…]` | find by id or case-insensitive name, unhide, open direct chat; same texto |
| either before data loaded | stored in pendingLink, replayed after snapshot |
| `bots-app://auth-callback?...` | only while signed out: session from URL, connect(); failure → linkError |
| `bots-app://` | bring app to front |
Windows: setAsDefaultProtocolClient('bots-app'), requestSingleInstanceLock, argv in second-instance; .bots association in installer.

## §24 AppMenu (custom context menu, React not native)
- Items: item(icon,title,destructive?,action) | divider | custom(view) | detail(icon,title,value,action: muted value + chevron) | submenu(icon,title,items).
- Right-click on a registered target opens at pointer; right-click elsewhere / left-click outside / Esc closes. "…" and account button open at pointer.
- Clamped in window, flips above if overflowing; fade + scale 0.97 from top-left, 0.12 s.
- Card min width 240, padding 2, surface, radius 14, border 80%, shadow black 35% r18 y8. Rows h38 radius 10, icon 15 in 22 column, body text, hover surface2; destructive = danger. Divider 1px border, 8 inset.
- Submenu opens beside the row (right, bottom-aligned) on hover; closes 180 ms after leaving both.
- Reactions row: 6 emoji chips 38pt (emoji 22), hover scale 1.12, then divider.

## §25 Local data (Windows mapping)
- Same files as botd's data dir (botd/src/platform.ts dataDir: `%LOCALAPPDATA%\BotClone`): supabase.json, app session (own file), botd.json, token, session.json (botd's, never reuse), handoff.json, connector-secrets.json ({connectorId: secret}), e2e.key (base64 32 bytes), takeover, runtime/, claude/, codex/.
- Workspace `%USERPROFILE%\BotComputer\workspace` (anexos/, ensinos/).
- UserDefaults keys → persisted prefs: appearance, accentFromBot, sidebarWidth, panelWidth, tourDone, whatsNewSeen, setupSeen, lastEmail, accessAnnounced, bundledSkillsInstalled, notifiedUntil, callVoice, callSpeed, callLanguage, callPause, microphoneUID.
- Sending files: copy into workspace/anexos/{6 lowercase hex}-{name} (in-workspace files used in place; limit 150 MB) → files insert origin user_upload, absolute local_path, size_bytes, mime by extension, bot_id, conversation_id → send with attachment path relative to workspace.
- LocalBotdStore (no cloud): base `http://127.0.0.1:{botd.json port}`, `Authorization: Bearer {token}`, 30 s timeout. Endpoints: GET /v1/health, /v1/snapshot, /v1/events (SSE `event: change`, data {table,op,row}); POST /v1/bots {name?}; PATCH /v1/bots/:id; DELETE /v1/bots/:id; DELETE /v1/conversations/:id; POST /v1/groups {bot_ids,title?}; POST /v1/conversations/:id/messages {body,client_id,attachments,reply_to?}; POST /v1/files; PATCH /v1/conversations/:id {draft}|{read:true}; POST /v1/messages/:id/reactions {emoji}; POST /v1/bots/:id/memories; DELETE /v1/memories/:id; PATCH /v1/messages/:id/draft; GET/PATCH /v1/settings; POST /v1/questions/:id/answer|dismiss; POST /v1/approvals/:id {decision}. Unsupported locally → "… precisam da conta na nuvem.". Errors: "O botd não está rodando neste PC." / "botd respondeu {code}: {msg}".

## §26 AppModel
State groups: connection (connecting/live/offline(msg)/signedOut), health, lastError, linkError, pendingLink; data maps (bots, conversations, messages + per-conversation log, questions, approvals, runs, files, memories, reactions, routines, routineRuns, connectors, skills); selection (selectedConversationId — changing it closes panel and thread —, threadOpenedFrom, openThreadMessageId, showPanel); overlay flags (showNewGroup, showSearch, showNewChat, showConnectors, connectorToAdd, showSettings, settingsPage, showUpdate, showAbout, showImport, showPhoneQR, showSetup); layout (sidebarWidth, sidebarIsRail, panelWidth); call; appMenu; settings (localExecution, reviewRules, primaryBotId, botsPaused, appearance, accentFromBot); composerFill[convId]; speakingMessageId; account (profile, needsProfile, access, isAccessAdmin, accessRequests, waitingForAccess, encryption unknown/off/on/needsKey).

connect(): check sign-in → loadEncryption (needsKey: mark live, stop) → subscribe changes BEFORE loading → health → snapshot → apply → settings, profile, access → live; every 30 s poll health (+access if admin); on error offline(msg), retry backoff 1→2→…10 s; cancelled request retries after 0.3 s silently. After every snapshot: installMissingSkills (once per connector id), replay pendingLink, mark loaded messages seen, auto-select first sidebar item if nothing valid selected.

Methods: see spec/screens.md and screens-2.md per feature; plus perform(op) → errors to lastError banner.

## §27 Menu commands and shortcuts (⌘→Ctrl, ⌥→Alt)
| Item | Shortcut | Action |
|---|---|---|
| Sobre o Bots | — | showAbout |
| Bots no iPhone… | — | showPhoneQR |
| Procurar atualizações… | — | showUpdate + check |
| Ajustes… | Ctrl+, | showConnectors=false; showSettings=true |
| Novo Bot | Ctrl+N | createBot |
| Novo grupo… | Ctrl+Shift+N | showNewGroup (needs ≥2 bots) |
| Buscar… | Ctrl+K | toggle showSearch |
| Mostrar/Esconder detalhes | Ctrl+Alt+I | toggle showPanel |
Other keys: Enter send / Shift(Alt)+Enter newline; Ctrl+1…9 question option; Ctrl+Enter approval Permitir, Função Salvar, TeachStage stop; Return default dialog button; Esc closes sheets/panel/call/dialogs/menu/picker/palette/edits; palette ↑↓ Return Tab; double-click bot name rename; double-click resize handle toggles rail/reset.

## §28 macOS → Windows
- Window: frameless/titleBarStyle hidden + titleBarOverlay, 52 px drag row (caption buttons on the right).
- Menus: Menu.setApplicationMenu accelerators (or hidden menu + shortcuts).
- Files: dialog.showOpenDialog/showSaveDialog; shell.openPath/openExternal (mailto); shell.showItemInFolder ("Mostrar no Explorer"); "Abrir com…" → `rundll32 shell32.dll,OpenAs_RunDLL <path>`.
- Clipboard: electron clipboard. Share: save .md / copy.
- Sounds: WebAudio (chime synthesized), HTMLAudio for mp3.
- Notifications: Electron Notification + AppUserModelID; settings → `ms-settings:notifications`.
- Speech-to-text: Web Speech API is unreliable in Electron → local Whisper or cloud STT; needs partial results and silence detection (dictation 4 s; call pause 1.0/1.5/2.8 s).
- Mic: getUserMedia + AnalyserNode; enumerateDevices for "Microfone".
- TTS read aloud: speechSynthesis pt-BR voice.
- Charts: SVG. Widgets: sandboxed iframe srcdoc + postMessage. noVNC: iframe/webview to 127.0.0.1:47080.
- OAuth: system browser + bots-app://auth-callback, or loopback http server for Google/MCP.
- Background botd: bundled node.exe + botd, supervised (login item / tray app / scheduled task), same VERSION refresh logic.
- Installers: PowerShell scripts printing ▸ / ✗ / % lines; Claude `irm https://claude.ai/install.ps1 | iex`; Codex Windows release; logins in a console window (`claude auth login` with CLAUDE_CONFIG_DIR, `codex login` with CODEX_HOME).
- VM: WSL2 distro "BotsComputer" (botd/src/vm.ts). Restore point = `wsl --export/--import`.
- Updater: zip/NSIS per arch + helper that waits for PID then swaps; app.quit.
- QR: qrcode npm. Images: canvas crop/resize (bot photo 256 PNG, profile 256 JPEG 0.85).
- Name: os.userInfo(); OS version: process.getSystemVersion().
- Copy that says Mac → "PC"/"Windows": "Comandos no seu PC", "Preparar este PC", "Enviar pelo e-mail" (default mail app), "Mostrar no Explorer", "O agente deste PC está desligado".
