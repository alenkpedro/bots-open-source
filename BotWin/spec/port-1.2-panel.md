# Port of the Mac 1.2 right panel, teams, groups with colleagues, Novo Bot / Nova equipe (since 0.9.7, b985673)

Area: `src/renderer/screens/panel/` and `src/renderer/screens/create/` (not `WaitingCenter.tsx`). Builds on the data layer
(`port-1.2-data.md`) and the kit (`port-1.2-shell.md`: `ui/Bulk.tsx`, `ui/States.tsx`, `ui/Sleeping.tsx`, `ui/SettingsKit.tsx`).
Pure logic: `src/renderer/lib/panelExtra.ts`, tested in `test/port-12-panel.test.ts`. Texts are the Mac's, in Portuguese,
"PC" for "Mac", Ctrl for ⌘. Nothing was added to `store.ts`, `db.ts`, `models.ts` or `derive.ts`.

## Ported

| Feature (Mac source) | Where |
|---|---|
| **Bot profile as simple as Grok Bot's** (DetailsPanel.swift): the face (avatar editor on a click), name and role edited in place (`InlineField`, "Adicionar função"), two pills side by side: the brain (its logo, `derive.modelLogo(…, true)`, or the cpu glyph, and the engine's name) and the state with its dot ("A nuvem não responde", "Agente desligado", "Pausado com todos os Bots", "Pausado · N na fila", "Esperando você", "Trabalhando agora · N tarefas", "Livre"). The three actions and the long Info list are gone. | `panel/RightPanel.tsx` (`DetailsPanel`, `ProfileTop`), `PanelParts.tsx` (`PanelPill`); `botStateLine` |
| Tabs **Detalhes / Biblioteca / Computador**, kept in the store's `profileTab` (stays from Bot to Bot); opening Computador yourself clears `autoWakeBot`. | `RightPanel.tsx`; `setProfileTab` |
| **Detalhes**: the Bot's routines as rows with on/off (each opens its card), or "Rotinas são tarefas que X faz sozinho…"; with more than one, **Selecionar** with **Pausar N** (Desfazer turns back on the ones that were on) and **Apagar N** (deferred, the pile and Desfazer). | `RightPanel.tsx` (`BotRoutines`, reused by Editar Bot) |
| **Biblioteca**: links (not localhost / `.local` pages), files and pictures together, newest first, by "Esta semana" / "Semana passada" / month; a picture's small square, "Imagem · você mandou · há 2 dias". | `PanelParts.tsx` (`PanelFiles kind="library"`); `libraryWeek`, `libraryGroups`, `libraryFileLine`, `isLocalLink` |
| **Computador tab** (ComputerScreen.swift ComputerPanel): the live screen with "Abrir" on hover; while the Bot's own screen is off, the Bot sleeping there (`SleepingMascot`) with "X está descansando · Clique para acordar e ver a tela." or "A tela de X está desligada"; a click wakes it (eyes open, a hop, `openScreen` to botd, the computer woken if it slept), "Abrindo a tela de X…", after 20 s "Nenhuma tela livre agora" + Tentar de novo; arriving with the tab on Computador wakes it by itself (`autoWakeBot`); the states asleep (Ligar) / missing (Preparar este PC) / failed (Tentar de novo) / connecting. | `panel/BotScreen.tsx` (`BotComputerTab`); `screenCardText`, `SCREEN_LATE_MS` |
| **The screen big** (ComputerViewer): one pill, "Ao vivo · Assumir controle" or "Você está no controle · Parar" / "Você e o Bot, juntos · Parar"; "…": **Mexer junto (o Bot continua)** (the `together` / `together-N` mark, botd doesn't wait for it), Pôr para dormir. Closing hands the screen back. "Computador" in Editar Bot opens it when the Bot has its screen, else the old window with the Antigravity note. | `BotScreen.tsx` (`ComputerViewer`), `RightPanel.tsx` (`ScreenSheet`) |
| **Editar Bot…** (DetailsPanel `editor: true`, the list's menu): "Editar X" with the face and Pronto; tabs **Geral** (Perfil: Nome, Cargo typed on the right and saved as you leave; Como trabalha: Instruções, Motor, Modelo, **Raciocínio**, Habilidades, Memória; **Fila**: Pausar X with its switch, each queued task with "Tirar da fila", or "Nada esperando…"), **Rotinas** (the same list with the pile; Importar rotina / Baixar o modelo only in advanced mode), **Uso e acesso** ("Acesso" without advanced mode: Uso today and 7 days only in advanced; Computador "Tudo liberado", Comandos (asks first for Permitir tudo), Apps conectados). As tall as its tab, up to 540. | `panel/BotEditor.tsx` (`BotEditorHost`, `openBotEditor`), wired in `screens/Sidebar.tsx` (two lines) |
| Brain rows: Raciocínio for a model with efforts (Codex, Pessoa4 24/10), Conta and Reserva only in advanced mode, Modelo without the effort part. | `panel/Brain.tsx` |
| Routines woken by e-mail, Agenda, Drive, Notion, a message or a webhook: "Quando" and its icon, the watch note and "Não deu para olhar: …", the webhook's "Copiar endereço" (with the routine's key) or "O endereço aparece quando a rotina terminar de salvar.", and the check before each run ("Antes, confere …; só acorda X se mudou…"). | `panel/Routines.tsx`; `routineWhen`, `routineCheckLine` |
| **Team panel** (Groups.swift GroupPanel): a colleague in front of a Bot in a group with colleagues (`groupFace`, `personFirst`); pills "N pessoas", "Líder X" or "N Bots", the state; actions **Adicionar Bot, Convidar, Quadro/Regras, Editar** (none in someone else's group); **Membros** with people and Bots in one list (photo or initials, Dono/Admin, "Você", "Pessoa"; Bots with Líder, role and "de Ana"), "Convidar pessoas", "Adicionar meus Bots" / "Adicionar ou tirar Bots"; Como trabalham (Regras da equipe, Líder e cargos); Trabalho; Excluir equipe / **Sair da equipe**; the new footer line. Every part in a window with Pronto. | `panel/GroupPanel.tsx`; `groupStateLine`, `groupFooter`, `memberLine` |
| Nome da equipe in a FloatingField, saved as you leave ("Sem nome, fica …" / "Salvo quando você fecha."); Membros: your own Bots only to add, take out only what's yours in someone else's group, "Uma equipe precisa de pelo menos 2 Bots". | `GroupPanel.tsx` (`GroupNameField`, `GroupMembers`); `memberSubtitle`, `groupNameHint` |
| **Pessoas** (GroupPeople.swift): before sharing, the pitch (you and your Bots with two empty seats, three perks, "Gerar link de convite"); the people by role with "Dono · os Bots são seus/dele", "Admin · convida e remove", "Membro" and "…" (Tornar admin / Tirar de admin, Remover da equipe); **the invite** with its QR code, the link `https://updates.example.invalid/grupo.html#código`, Copiar, Enviar, Gerar outro link; **O que seus Bots usam aqui** (the owner's switches: computer, "Comandos no seu PC", WhatsApp/Relay, files, each connected app; "Só para um Bot" with Tirar); Sair da equipe for the others. | `panel/GroupPeople.tsx`; `peopleCount`, `ownLines`, `withoutBot`, `withConnector` |
| **Team views** (TeamViews.swift): Líder e cargos and Regras da equipe saved as you leave (no Salvar beside Pronto), Regras up to 2000; **Quadro** with Selecionar, **Limpar feitas (N)** (starts with the done ones picked), **Mover para…** (A fazer / Fazendo / Feito, Desfazer puts each back) and **Apagar N**; the status circle gives way to the selection circle while picking; "Nova tarefa" FloatingField; "Apagar a tarefa “…”?" / "Ela sai do quadro da equipe para todos os Bots."; notes with EmptyState, "Título" / "O que a equipe precisa saber", "Apagar a nota “…”?". | `panel/TeamViews.tsx`; `BOARD_COLUMNS`, `tasksMovedLabel`, `tasksDeletedLabel` |
| **Memory and skills of a Bot** with the pile (MemoryList.swift, SkillList.swift): Memórias with Todas / Apagar, "Apagar esta memória?" "“…”. X deixa de saber disso."; Habilidades with **Exportar** (a .bots with just those, "X · N habilidades.bots") and Apagar, EmptyState. | `panel/Knowledge.tsx`; `skillsFileName`, `memoriesDeletedLabel`, `skillsDeletedLabel` |
| **Ajustes › Memórias / Habilidades** (TeamViews.swift WhatBotsKnow, SkillLibrary): "Ensinar a todos os Bots" card, "O que cada Bot guardou" with Buscar, one closed block per Bot (the main Bot's open, "vale para todos"), two-line memories with edit/delete on hover, Memórias abertas with the pile; skills as a search, the Biblioteca block (open with 5 or fewer) and a block per Bot, "/atalho" and what it's for on one line, Pôr na biblioteca / Apagar on hover, Exportar / Apagar. | `panel/Knowledge.tsx` (`WhatBotsKnow`, `SkillLibrary`) |
| **Novo Bot, option B** (NewBotViews.swift): "Do zero" / "Bots prontos"; the live preview on the left (face blinking, "Novo Bot" / name, "Sem cargo" / role), the name field, Forma (12 tiles), Cor, one card of rows **Cargo** (typed on the right), **Cérebro** (the brain menu), **Função**. Made by the Bot id create_bot returns, then its look, role, job, brain and folder, its chat opened when it arrives. | `create/NewBot.tsx`; `newBotPreview` |
| **Bots prontos** (NewBotViews.swift ReadyBots, BotRoles.swift): a card per role in two columns, the picked one's blurb, Rotina (asked before creating), "Pede sua aprovação antes de", "Apps que ajudam", Cérebro and "Criar X". | `create/NewBot.tsx`; `readyRoutineLine`, `readyAppsLine`, `lib/roles.ts` |
| **Nova equipe** (Groups.swift NewGroupSheet): the face built from the Bots picked (dashed circle when none) and the name ("Nova equipe" / "Mesa em …") with the status line, "Quem entra" (or "· sem @menção, só o coordenador responde" past 6), a grid of mascots with a check, "Novo Bot" tile (drafts with name, função, cérebro), the two-sided **Todos conversam / Com líder** with the line under it, Líder and cargos, Criar equipe. Only your Bots. | `create/NewGroup.tsx`; `newTeamStatus`, `teamModeLine`, `pickTitle` |
| The panel's top fade under the buttons (RootView, Iago's audit). | `panel/panel.css` (`.panel-top-fade`) |
| Icons for these screens (one additive block). | `ui/Icon.tsx` |

## For other areas

- **Ajustes** (`screens/settings/SettingsView.tsx`): `WhatBotsKnow` and `SkillLibrary` now draw their own cards like the Mac's (a
  SettingsGroup, blocks per Bot): mount them bare, not inside a `SettingsGroup` with padding, or the cards nest.
- `MemoryList` now takes the Bot (`<MemoryList bot={bot} />`) for "X deixa de saber disso."

## Not ported, and why

- **Janela flutuante** (FloatingScreen.swift): an always-on-top NSPanel; on Windows it needs a new BrowserWindow from the main
  process (alwaysOnTop, the viewer page). Not done here to stay out of `main/`.
- **Reiniciar o computador** and the processor/memory/disk line in the screen's "…" menu: `main/features/computer.ts` has no
  restart nor a way to run `STATS_COMMAND` in the computer (the types and `parseStats` are in models).
- **"Sem conexão" still picture** (LiveOrStill / StillWhileConnecting): BotWin's LiveScreen doesn't report frames, and there's no
  still-frame command in main. The viewer says "Ao vivo"; noVNC reconnects by itself.
- **Clipboard on the screen** (⌘C/⌘V, ScreenClipboard): noVNC's iframe here doesn't bridge the clipboard; needs a postMessage
  bridge like the Mac's `paste`/`clipboard` handlers plus xclip through WSL.
- **Plugins in Editar Bot** (ConversationPlugins): plugins aren't ported.
- **Enviar the invite**: Windows has no share sheet; Enviar opens an e-mail with the link (`mailto:`), you send it.
- **BrainMenu cut in the middle** (`BrainMenu.short`): `ChoiceMenu` (kit) shows the option's own title; the closed menu in Novo Bot is
  cut with an ellipsis by CSS instead. `shortTitle` is in panelExtra for when the kit takes a closed label.
- **Locked group / waiting for the group key** (E2EViews.swift): the Mac has no view of its own for it (the send error says it,
  `GROUP_KEY_MISSING`, and the chat re-reads when the key comes: data layer). E2EViews' other changes are Ajustes (encryption rows).
- **Profile.swift** ("Seu perfil" as a ModalSheet): it's the user's profile in Ajustes (`screens/settings/AccountSheets.tsx`).
- **WorkSheet.swift** ("O que está fazendo"): the conversation's (`screens/conversation/Sheets.tsx`).
- **Usage.swift** loading/failure: the panel shows usage only in Editar Bot's advanced tab, as two values; Ajustes › Uso is Settings'.

## Checked

`npm run check` and `npm test` pass in `BotWin/` (86 tests; 10 in `test/port-12-panel.test.ts`); `electron-vite build` bundles.
Not looked at in a running app (the renderer needs Electron's preload and a signed-in account); worth a pass on a Windows PC.
