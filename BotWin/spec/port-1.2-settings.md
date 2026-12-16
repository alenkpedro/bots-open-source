# Port of the Mac 1.2 Ajustes, sign-in, Novidades, connectors and call (since 0.9.7, b985673)

Builds on `spec/port-1.2-data.md` (store actions, `mydata.ts`) and `spec/port-1.2-shell.md` (`ui/SettingsKit.tsx`,
`ui/Bulk.tsx`, `ui/States.tsx`, `ui/Celebration.tsx`). Pure logic of this area: `src/renderer/lib/settingsExtra.ts` and
`screens/connectors/catalog.ts` (merge of the site's catalog), tested in `test/port-12-settings.test.ts` (15 tests).
Strings are the Mac's, in Portuguese, with "PC" where the Mac says "Mac" about this computer.

## Ported

| Feature (Mac source) | Where |
|---|---|
| **Ajustes redone** (SettingsView.swift, 25/10): the column in three groups (Você · Bots · Onde rodam, then Uso and Atualizações), the simple mode's seven pages, "Modo avançado" switch at the foot (`advancedMode()` / `setAdvancedMode`), the access-request badge on Conta, page header + lede (`SettingsPageHeader`), canvas and white cards. Old page names still open the right page (`pageFromLink`). | `screens/settings/SettingsView.tsx`, `settings.css`; `PAGE_*`, `pageFromLink` in `settingsExtra.ts` |
| **Conta**: you (Editar), Entrar (Senha › Definir, Conectar um iPhone › Mostrar código, Pedidos de acesso as a window), Privacidade (encryption as one row), Seus dados (Exportar… window, Sair with ConfirmSheet, Excluir… with `typing="EXCLUIR"`). | `SettingsView.tsx` `AccountPage`, `ExportSheet` |
| PasswordSheet.swift, ProfileEditSheet in the Ajustes window style (icon tile, title, line, Cancelar + action). | `screens/settings/AccountSheets.tsx` |
| **Aparência**: Claro/Escuro/Automático, theme swatches (BotKitUI ThemeSwatch), Fonte, Cor de destaque; Conversas: Respostas diretas (`setDirectMode`), Ordem da lista, Mostrar a IA de cada Bot, IA de vários Bots › Trocar…. Theme/font call `applyAppearance()`. | `SettingsView.tsx` `AppearancePage` |
| **Avisos**: Me avise quando (Um Bot terminar / precisar de você via `shellPref`, Bots conversarem entre si), Onde (Notificações do Windows › Abrir, Na área de notificação, No iPhone › Ajustar = PhoneNoticesSheet with Bark). Bark key 16/24/32 → AES-128/192/256 (`barkKeyBits`). | `SettingsView.tsx` `NoticesPage`, `BarkSettings` |
| **O que podem fazer**: Mensagens e posts (Fazer na hora o que eu mandar, Pedir ok para o que o Bot decidir sozinho, the lock line), commands as ChoiceCards (Permitir tudo only in advanced, asked first via `requestLocalExecution`), "Não rodar nada no meu PC"; advanced: **Suas regras** with tabs Pode fazer · Sempre pergunta · Pastas · Por Bot, hover Remover, Nova regra window (in words / a command / always asks), Liberar uma pasta; **Sempre permitido** one block per Bot (mascot, N regras, folded over 3, rule without its `cd …`, Bots apagados with Limpar). | `screens/settings/Rules.tsx` |
| **Pagamentos e logins** (PaymentsSettings.swift, OnePasswordSettings.swift, ContactSection.swift, SavedLogins section): Logins (each with … › Quem pode usar / Trocar a senha / Apagar login), 1Password (switch, CLI status, Quem pode usar chips), Contatos (Nome, E-mail, Telefone, Endereço, CPF only as "Termina em NN", Quais Bots podem usar menu + window), Pagamentos (switch, Por compra / Por mês money fields saved 600 ms later, the month bar, Quem pode pagar, Últimos pagamentos), Cartões "Em breve". | `screens/settings/DataPage.tsx`, `parts.tsx` |
| **Habilidades**: SkillLibrary (the panel's, drawing its own cards) + Chaves de serviços (KeysList: name + ····last4, Trocar, Apagar with confirm, Nova chave, empty/loading/error states). | `SettingsView.tsx` `SkillsPage`, `screens/settings/Keys.tsx` |
| **Memórias**: WhatBotsKnow (the panel's, its own cards). | `SettingsView.tsx` |
| **Este PC**: status row (`statusTitle`/`statusDetail`, cloud states) + Pausar todos; Microfone, **Bots na nuvem** (shown with feature "nuvem", when on, or for the admin), Preparar este PC, Abrir com o Windows; Apresentação. | `SettingsView.tsx` `ThisPCPage` |
| **Computador dos Bots**: state row with Ligar / Pôr para dormir, Logins do seu navegador, Ponto de restauração (Salvar/Restaurar ConfirmSheets), screens per Bot when botd hands them out. | `SettingsView.tsx` `ComputerPage` |
| **Cérebros** (BrainSettings, EngineAccounts.swift, EngineUpdateViews.swift): Prontos with logos, "Pronto" + **Sair** (ConfirmSheet → `signOutEngine`, own-account markers read first), the update row whose Atualizar becomes its progress bar (real % or an estimate up to 90%), Antigravity's Liberar; Para conectar (Codex › Entrar, others › Como fazer window); **Outras contas** (Entrar, Remover in red, Adicionar menu → name window). | `screens/settings/Brains.tsx` |
| **Uso** (Usage.swift): three tiles, Tarefas por Bot as bars in each Bot's colour, Gasto with Ver cada Bot, loading/error states, the subscriptions line. | `SettingsView.tsx` `UsageSettings` |
| **Atualizações**: the update row, Novidades desta versão (items + fixes), Versões anteriores, Ver todas as versões (ReleaseHistory window, newest open, "Esta versão"). | `SettingsView.tsx` `UpdatesPage`; `onboarding/WhatsNew.tsx` `ReleaseHistory` |
| **Encryption** (E2EViews.swift): one row in Conta (Guardar o código when pending, QR para o iPhone, Código, Ligar…), windows with the 1.2 head, "Guarde o código de recuperação" for a new account (Depois / Pronto), and the SetupLayers part: after the tour and Novidades, the pending code or the invitation (`offerEncryption`). | `screens/settings/E2ESheets.tsx` (`EncryptionLayer`, mounted by `WhatsNewSheet`) |
| **Novidades up to 1.2** (WhatsNew.swift): 0.9.8 → 1.2 items and each version's fixes, every version since the last one seen (no cap of 2), "Desde a versão que você usava até a X", milestone → `CelebrationHeader` with your Bots and the tally, "Vamos lá", 720 high. | `onboarding/releases12.ts`, `onboarding/WhatsNew.tsx` |
| **Login com uma porta só** (SignInScreen.swift): Continuar sends the code (signs in or creates the account) unless someone already signed in on this device, who gets the password; the link under it swaps (Entrar com senha / Usar código por e-mail); the "Primeira vez?" line is gone. `signedInHere` is set after a sign-in and whenever the app is open signed in. | `onboarding/Gates.tsx`; `signedInHere`, `markSignedInHere`, `continueStep` |
| **Bots no iPhone** (PhoneQRDialog.swift): tabs Pela loja · Sem loja · **Entrar** (one-time QR from `makePhoneLogin`, with the encryption key, countdown, Gerar outro), same size on every tab, updates.example.invalid addresses. | `onboarding/Dialogs.tsx` `PhoneQRDialog` |
| **Conectar apps** (Connectors.swift, ConnectorCatalog.swift, AppKeys.swift): Seus apps / Conectados with bulk Remover N and Desfazer (disconnects when the notice goes); **Mensagens** as a row (WhatsApp, Telegram e Signal with the Relay switch); **Apps conectados** (keys for other apps: shown once, Copiar, address, Revogar, last use); **+ Conta** on added apps (named account) and another Gmail ("Google · e-mail"); Trello, PostHog, beehiiv, Robinhood; Composio key-only; the site's `updates/catalog.json` merged (replace / hide / add, cached on the device, checked every 6 h). | `screens/connectors/ConnectorsSheet.tsx`, `catalog.ts`, `connectors.css` |
| McpOAuth.swift: an app that refuses 127.0.0.1 is registered with `https://updates.example.invalid/oauth.html` (state `p<port>.<state>`), and only https/local login addresses are used. GoogleSignIn.swift: Gmail with `gmail.modify` ("organizar … Nunca apaga"). | `screens/connectors/oauth.ts` |
| **Ouvir a voz** (Call.swift VoiceList): each voice with a play (botd `voice_preview`, "Oi, Alex, eu sou o Kirk…"), a few words, the wave while it plays, the chosen one checked; Velocidade as the app menu (0,8x). | `screens/call/CallScreen.tsx`, `call.css` |
| BrowserLoginsSheet head like the other Ajustes windows; Preparar este PC says the Bots are in the cloud and offers "Voltar para o PC" when it doesn't answer (Setup.swift). | `settings/BrowserLoginsSheet.tsx`, `setup/SetupView.tsx` |
| EngineAccounts.swift: an account's name reaches the console with only letters, digits, spaces and `. _ -`. | `main/features/accounts.ts` |
| Icons Ajustes needed (`wallet.pass`, `paintbrush`, `house.fill`…). | `ui/Icon.tsx` (one line added) |

## Not ported, and why

- **Plugins** page (Plugins.swift): plugins aren't ported to Windows (web-view host of its own); the page is left out of the column.
- **Mac-only**: notch island settings (Avisos "No topo da tela", Lado da tela, monitor sem câmera; Windows keeps the tray switch), crash reports switch (MetricKit), Touch ID wording (1Password says Windows Hello), Keychain (logins/contact live with botd; botd on Windows answers that they're on the Mac, shown as the Mac's "only on the Mac" line), iMessage row, Apps do Mac (Cua Driver), Pastas do Mac (TCC folder permissions), DevChannel/BETA in About.
- **Ajustar tamanho** of the Bots' computer (ComputerSizeSheet): Lima VM sizes; WSL2 has its own `.wslconfig` and no app-side resize yet.
- **Frame.io** sign-in (FrameioSignIn.swift, already absent in 0.9.7's port): needs the `bots-app://frameio-callback` hand-off.
- **Direct call line over Wi-Fi** (CallLine.swift): a LAN socket with Network.framework; calls keep going through the cloud. Phonon voices (Apple-chip model) aren't offered.
- **QrLogin card** (BotKitUI QrLogin.swift): a chat card (WhatsApp QR), the conversation area's (`conversation/LoginCards.tsx`).
- **IA de vários Bots** window header: `screens/create/BrainForMany.tsx` belongs to the create area.
- **Diagnostics.swift** app diary: already in the store (`noteLog`, `appLogText`); crash reports are MetricKit.
- New WhatsNew releases only show once BotWin's version reaches them (it's still 0.9.7; not bumped here).

## Checked

`npm run check` and `npm test` pass in `BotWin/` (101 tests; 15 in `test/port-12-settings.test.ts`); `electron-vite build`
bundles. Not looked at in a running app (the renderer needs Electron's preload); worth a pass on a Windows PC.
