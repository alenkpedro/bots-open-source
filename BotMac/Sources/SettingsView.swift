// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

/// S12: Ajustes (⌘,). Redone on 25/10 from the pages Alex approved (design/settings-mac): the column in
/// three groups (Você, Bots, Onde rodam) with a name that says what's inside, one line per setting in the
/// words of whoever uses it, and one kind of control for each job. The simple mode shows seven pages
/// without groups; the switch for the advanced one is at the foot of the column.
struct SettingsView: View {
    enum Page: String, CaseIterable, Identifiable {
        case conta = "Conta", aparencia = "Aparência", avisos = "Avisos"
        case fazer = "O que podem fazer", dados = "Pagamentos e logins", habilidades = "Habilidades", memorias = "Memórias"
        case mac = "Este Mac", computador = "Computador dos Bots", cerebros = "Cérebros"
        case uso = "Uso", atualizacoes = "Atualizações", plugins = "Plugins"
        var id: Self { self }
        var symbol: String {
            switch self {
            case .conta: "person.crop.circle"
            case .aparencia: "paintbrush"
            case .avisos: "bell"
            case .fazer: "checkmark.shield"
            case .dados: "wallet.pass"
            case .habilidades: "sparkles"
            case .memorias: "brain.head.profile"
            case .mac: "laptopcomputer"
            case .computador: "cloud"
            case .cerebros: "cpu"
            case .uso: "chart.bar"
            case .atualizacoes: "arrow.down.circle"
            case .plugins: "puzzlepiece.extension"
            }
        }
        var lede: String {
            switch self {
            case .conta: "Quem você é no Bots e o que fica guardado."
            case .aparencia: "Como o app fica na sua tela."
            case .avisos: "Quando e onde os Bots chamam você."
            case .fazer: "Escolha o que os Bots fazem sem te perguntar."
            case .dados: "O que os Bots usam por você. Fica só neste Mac; eles usam sem ver as senhas."
            case .habilidades: "O que os Bots sabem fazer além de conversar."
            case .memorias: "O que os Bots lembram de você."
            case .mac: "O Mac onde os Bots trabalham e falam com você."
            case .computador: "Um computador só deles, para abrir sites e apps sem mexer no seu."
            case .cerebros: "As IAs que os Bots usam. Cada Bot escolhe a sua no perfil."
            case .uso: "O que os Bots fizeram nos últimos 30 dias."
            case .atualizacoes: "O Bots se atualiza sozinho e avisa quando tiver versão nova."
            case .plugins: "O que foi instalado para estender os Bots."
            }
        }
        /// The few at the top of the column (Alex, 12/11: "poucas entradas e o resto em Avançado").
        static let simple: [Page] = [.conta, .aparencia, .avisos, .fazer, .dados, .memorias]
        /// Under Avançado, which opens and closes and stays as you left it.
        static let advanced: [Page] = [.habilidades, .mac, .computador, .cerebros, .uso, .atualizacoes, .plugins]
        /// Names other screens use to open a page (older ones included).
        init?(link: String) {
            switch link {
            case "Geral", "Privacidade", "Seu perfil": self = .conta
            case "Sistema", "Preparar este Mac": self = .mac
            case "Computador", "Comandos no Mac", "Aprovações", "Decidir por mim": self = .fazer
            case "Bots", "Apps conectados", "Chaves": self = .habilidades
            case "Meus dados", "Pagamentos", "1Password", "Logins": self = .dados
            case "O que sabem de você": self = .memorias
            case "Cérebro", "Motores", "Motores disponíveis", "Contas dos cérebros": self = .cerebros
            default: self.init(rawValue: link)
            }
        }
    }
    @State private var page: Page = Self.firstPage
    /// Debug builds: `-previewSettingsPage Avisos` opens that page (screenshots).
    private static var firstPage: Page {
        #if DEBUG
        if let name = UserDefaults.standard.string(forKey: "previewSettingsPage"), let p = Page(link: name) { return p }
        #endif
        return .conta
    }
    @Environment(AppModel.self) private var settingsModel
    @AppStorage(AppModel.advancedKey) private var advanced = false
    /// Debug screenshots (ImageRenderer can't draw inside a ScrollView): the page without scrolling.
    var snapshot = false
    /// "Salvo" by the page's title after a change (everything saves by itself).
    @State private var saved = SavedFlash()

    var body: some View {
        HStack(spacing: 0) {
            column
            Rectangle().fill(Color.border).frame(width: 1)
            pageScroll {
                VStack(alignment: .leading, spacing: Space.lg) {
                    SettingsPageHeader(page.rawValue, lede: page.lede)
                    pageBody
                }
                .padding(.horizontal, 40).padding(.top, 36).padding(.bottom, Space.xl)
                .frame(maxWidth: 760, alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Color.settingsCanvas)
            // The scroll bar starts below the window's X, instead of running under it.
            .contentMargins(.top, 56, for: .scrollIndicators)
            // A new page starts without the last one's "Salvo".
            .environment(\.savedFlash, saved)
            .id(page)
        }
        .onAppear { if let p = settingsModel.settingsPage.flatMap(Page.init(link:)) { page = p; settingsModel.settingsPage = nil } }
        .onChange(of: settingsModel.settingsPage) { _, link in if let p = link.flatMap(Page.init(link:)) { page = p; settingsModel.settingsPage = nil } }
        .onChange(of: advanced) { _, on in if !on, !Page.simple.contains(page) { page = .conta } }
        .onChange(of: page) { saved = SavedFlash() }
    }

    private func shown(_ p: Page) -> Bool { p != .plugins || settingsModel.features.contains("plugins") }

    private var column: some View {
        VStack(alignment: .leading, spacing: 1) {
            // The one switch that stops every Bot, always at the top (Alex, 12/11: the simple mode had hidden it).
            pauseRow.padding(.bottom, Space.md)
            ForEach(Page.simple) { tab($0) }
            // Avançado: the technical pages, open or closed as you left it. Open, the Bots' profiles and O que podem
            // fazer also show their extra options (it was the "Modo avançado" switch at the foot).
            Button { withAnimation(.easeOut(duration: Motion.fast)) { advanced.toggle() } } label: {
                HStack(spacing: Space.xs) {
                    Text("Avançado").textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.textSubtle)
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Color.textSubtle)
                        .rotationEffect(.degrees(advanced ? 90 : 0))
                    Spacer(minLength: 0)
                }
                .padding(.leading, Space.sm).padding(.top, Space.md).padding(.bottom, 2)
                .frame(minHeight: 28).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("As páginas técnicas e as opções a mais nos perfis dos Bots. Nada é apagado.")
            .accessibilityValue(advanced ? "aberto" : "fechado")
            if advanced {
                ForEach(Page.advanced.filter(shown)) { tab($0) }
            }
            Spacer()
        }
        .padding(Space.sm)
        .padding(.top, Space.sm)
        .frame(width: 200)
        .background(Color.sidebar)
    }

    /// The Bots' state in one line and Pausar todos, for the top of the column.
    private var pauseRow: some View {
        let running = settingsModel.runs.values.filter { $0.status == "running" }.count
        let m = settingsModel
        let title = m.cloudSilent ? "A nuvem não responde" : m.agentOffline ? "Agente desligado" : m.botsPaused ? "Bots pausados"
            : running > 0 ? (running == 1 ? "1 Bot trabalhando" : "\(running) Bots trabalhando") : "Bots prontos"
        let tone: PauseAllRow.Tone = m.health == nil ? .connecting : m.agentOffline || m.cloudSilent ? .offline : m.botsPaused ? .paused : running > 0 ? .working : .ready
        return PauseAllRow(title: title, detail: m.botsPaused ? "Nada novo começa. O que você mandar fica na fila." : "Pausar para tudo o que os Bots estão fazendo.",
                           tone: tone, cloud: m.cloudStandby,
                           paused: Binding(get: { m.botsPaused }, set: { m.setBotsPaused($0) }), compact: true)
    }

    private func tab(_ p: Page) -> some View {
        SideTab(p.rawValue, symbol: p.symbol, selected: page == p) { page = p }
            .overlay(alignment: .trailing) {
                if p == .conta, settingsModel.isAccessAdmin {
                    let n = settingsModel.accessRequests.filter { $0.status == "pending" }.count
                    if n > 0 {
                        Text("\(n)").textStyle(.caption).fontWeight(.bold).foregroundStyle(Color.bg)
                            .padding(.horizontal, 6).background(Capsule().fill(Color.warning)).padding(.trailing, Space.sm)
                            .accessibilityLabel("\(n) pedidos de acesso")
                    }
                }
            }
    }

    @ViewBuilder private var pageBody: some View {
        switch page {
        case .conta: AccountPage()
        case .aparencia: AppearancePage()
        case .avisos: NoticesPage()
        case .fazer: PermissionsPage(advanced: advanced)
        case .dados: DataPage()
        case .habilidades: SkillsPage()
        case .memorias: WhatBotsKnow()
        case .mac: ThisMacPage()
        case .computador: ComputerPage()
        case .cerebros: BrainSettings()
        case .uso: UsageSettings()
        case .atualizacoes: UpdatesPage()
        case .plugins: PluginSettings()
        }
    }

    @ViewBuilder private func pageScroll<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        if snapshot { VStack(spacing: 0) { content(); Spacer(minLength: 0) } } else { ScrollView { content() } }
    }
}

/// A toggle drawn as the app's switch, for a settings row.
private func settingsSwitch(_ label: String, _ on: Binding<Bool>) -> some View {
    SettingsSwitch(label, isOn: on)   // says "Salvo" by the title when flipped
}

// MARK: Conta

private struct AccountPage: View {
    @Environment(AppModel.self) private var model
    @State private var email: String?
    @State private var sheet: Sheet?
    enum Sheet: String, Identifiable { case profile, requests, export, signOut, delete; var id: String { rawValue } }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            if model.account == nil {
                SettingsGroup("") { SettingsNote("Este Mac usa os Bots sem conta na nuvem.") }
            } else {
                SettingsGroup("") {
                    HStack(spacing: Space.md) {
                        PersonAvatar(name: model.profile?.name ?? AppModel.myName, size: 44, photo: model.profile?.photo)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(model.profile.map { $0.name.isEmpty ? AppModel.myName : $0.name } ?? AppModel.myName)
                                .textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text)
                            Text(DirectServer.current.map { $0.local ? "Neste Mac" : $0.url.host ?? "Servidor próprio" } ?? email ?? "…").textStyle(.small).foregroundStyle(Color.textMuted)
                        }
                        Spacer()
                        Button("Editar") { sheet = .profile }.buttonStyle(.settingsLink)
                    }
                    .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                }
                SettingsGroup("Entrar") {
                    SettingsRow("Parear o iPhone", help: "Mostra um código para o app do iPhone ler. O iPhone passa a falar com este Mac.") {
                        Button("Mostrar código") { model.showSettings = false; model.phoneQRPair = true; model.showPhoneQR = true }.buttonStyle(.settingsLink)
                    }
                    if model.isAccessAdmin {
                        let n = model.accessRequests.filter { $0.status == "pending" }.count
                        SettingsRow("Pedidos de acesso", help: "Pessoas pedindo para usar o Bots.") {
                            Button { sheet = .requests } label: { SettingsValueLabel(n == 0 ? "Nenhum" : "\(n)", chevron: "chevron.right") }.buttonStyle(.plain)
                        }
                    }
                }
                SettingsGroup("Privacidade") {
                    EncryptionSettings(compact: true)
                    if DirectServer.current == nil {
                        CrashReportsToggle(compact: true)
                        ShareCityToggle(compact: true)
                    }
                }
                SettingsGroup("Seus dados") {
                    if DirectServer.current == nil { LocalBackupRow() }
                    SettingsRow("Exportar tudo", help: "Conversas, Bots e arquivos, numa pasta.") {
                        Button("Exportar…") { sheet = .export }.buttonStyle(.settingsLink)
                    }
                    SettingsRow("Sair desta conta", help: "Vale só para este Mac.") {
                        Button("Sair") { sheet = .signOut }.buttonStyle(.settingsLink)
                    }
                    if DirectServer.current == nil { SettingsRow("Excluir minha conta", help: "Apaga Bots, conversas e arquivos deste Mac, e a sua conta.") {
                        Button("Excluir…") { sheet = .delete }.buttonStyle(.settingsDanger)
                    } }
                }
            }
        }
        .task { email = await model.account?.email() }
        .sheet(item: $sheet) { s in
            Group {
                switch s {
                case .profile: ProfileEditSheet()
                case .requests: AccessRequestsSheet { sheet = nil }
                case .export: ExportSheet { sheet = nil }
                case .signOut:
                    ConfirmSheet(symbol: "rectangle.portrait.and.arrow.right", tint: .tileGraphite, title: "Sair deste Mac?",
                                 message: "Os Bots param aqui até você entrar de novo. O iPhone continua conectado. Nada é apagado.",
                                 action: "Sair", destructive: false, onCancel: { sheet = nil }) { sheet = nil; model.signOut() }
                case .delete:
                    ConfirmSheet(symbol: "trash", title: "Excluir sua conta?",
                                 message: "Apaga Bots, conversas e arquivos deste Mac e a sua conta, e não dá para desfazer. Os backups no iCloud Drive e os arquivos em ~/BotComputer continuam.",
                                 action: "Excluir conta", typing: "EXCLUIR", onCancel: { sheet = nil }) { sheet = nil; model.deleteAccount() }
                }
            }
            .environment(model)
        }
    }
}

/// Pedidos de acesso, in its window (it was a block on top of Geral).
private struct AccessRequestsSheet: View {
    let close: () -> Void
    var body: some View {
        ModalSheet(symbol: "person.badge.plus", tint: .success, title: "Pedidos de acesso", subtitle: "Quem pediu para usar o Bots com uma conta nova.") {
            ScrollView { AccessRequestsList() }.frame(maxHeight: 360)
        } footer: {
            ModalButtons(cancel: "Fechar", onCancel: close)
        }
    }
}

/// Exportar tudo: what goes, then where.
private struct ExportSheet: View {
    @Environment(AppModel.self) private var model
    let close: () -> Void
    @State private var exporting = false
    @State private var note: String?

    var body: some View {
        ModalSheet(symbol: "square.and.arrow.up", title: "Exportar tudo", subtitle: "Uma pasta com tudo o que é seu no Bots.") {
            ModalList {
                Label("Conversas e mensagens", systemImage: "bubble.left.and.bubble.right").textStyle(.body)
                Label("Bots, rotinas e memórias", systemImage: "person.2").textStyle(.body)
                Label("Arquivos das conversas", systemImage: "doc").textStyle(.body)
            }
            if let note { Text(note).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true) }
        } footer: {
            ModalButtons(cancel: note == nil ? "Cancelar" : "Fechar", action: note == nil ? "Escolher pasta…" : nil, busy: exporting, onCancel: close) { export() }
        }
    }

    private func export() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true; panel.canChooseFiles = false; panel.canCreateDirectories = true
        panel.prompt = "Exportar aqui"
        panel.message = "Escolha onde criar a pasta com tudo"
        panel.directoryURL = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
        guard panel.runModal() == .OK, let parent = panel.url else { return }
        exporting = true
        Task {
            do {
                let folder = try await model.exportAll(into: parent)
                note = "Pronto: \(folder.lastPathComponent), em \(parent.lastPathComponent)."
                NSWorkspace.shared.activateFileViewerSelecting([folder])
            } catch { note = "Não deu para exportar: \(error.localizedDescription)" }
            exporting = false
        }
    }
}

// MARK: Aparência

private struct AppearancePage: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        @Bindable var model = model
        VStack(alignment: .leading, spacing: Space.lg) {
            SettingsGroup("") {
                SettingsRow("Claro ou escuro") {
                    SegmentTabs([(AppModel.Appearance.light, "Claro"), (.dark, "Escuro"), (.system, "Automático")], selection: $model.appearance, compact: true)
                        .fixedSize()
                }
                SettingsRow("Tema") {
                    HStack(spacing: Space.xs) {
                        ForEach(BotTheme.allCases) { t in ThemeSwatch(theme: t, selected: model.theme == t) { model.theme = t } }
                    }
                }
                SettingsRow("Fonte") {
                    SelectMenu(model.font.label, selection: $model.font) {
                        ForEach(BotFont.allCases) { Text($0.label).font($0.font(size: 13, weight: .regular)).tag($0) }
                    }
                }
                SettingsRow("Canais", help: "Linhas, com o rosto e o nome de quem fala, ou bolhas. A conversa com um Bot é sempre em bolhas.") {
                    SegmentTabs(ConversationLook.allCases.map { ($0, $0.label) }, selection: $model.conversationLook, compact: true).fixedSize()
                }
                SettingsRow("Cor de destaque", help: "A cor dos botões e das suas mensagens.") {
                    ChoiceMenu([(true, "Cor do Bot"), (false, "Azul")], selection: $model.accentFromBot)
                }
                SettingsRow("Idioma", help: "Automático segue o idioma do Mac.") { LanguagePicker() }
            }
            .savesSetting(on: [model.appearance.rawValue, model.theme.rawValue, model.font.rawValue, model.conversationLook.rawValue, "\(model.accentFromBot)"])
            SettingsGroup("Conversas") {
                SettingsRow("Respostas diretas", help: "Só o resultado, sem contar cada passo. Gasta menos.") {
                    settingsSwitch("Respostas diretas", Binding(get: { model.directMode }, set: { model.setDirectMode($0) }))
                }
                SettingsRow("Ordem da lista") {
                    SelectMenu(model.listOrder.label, selection: $model.listOrder) {
                        ForEach(AppModel.ListOrder.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    .savesSetting(on: model.listOrder)
                }
                SettingsRow("Mostrar a IA de cada Bot", help: "Um selo pequeno ao lado do nome. Clique nele para trocar.") {
                    settingsSwitch("Mostrar a IA de cada Bot", $model.showModelLogo)
                }
                SettingsRow("IA de vários Bots", help: "Troca a IA de vários Bots de uma vez.") {
                    Button("Trocar…") { model.showBrainForMany = true }.buttonStyle(.settingsLink)
                }
            }
        }
    }
}

// MARK: Avisos

private struct NoticesPage: View {
    @State private var done = Notifier.doneAlerts
    @State private var need = Notifier.needAlerts
    @State private var botTalk = Notifier.botTalkAlerts
    @State private var showPhone = false
    @AppStorage(NotchIsland.modeKey) private var island = NotchIsland.Mode.island.rawValue
    @AppStorage(NotchIsland.externalKey) private var islandExternal = false
    @AppStorage(NotchIsland.imaginaryKey) private var islandImaginary = true
    @AppStorage(NotchIsland.edgeKey) private var islandEdge = "right"

    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            SettingsGroup("Me avise quando") {
                SettingsRow("Um Bot terminar", leading: AnyView(SettingsIcon("checkmark", tint: .success))) {
                    settingsSwitch("Um Bot terminar", Binding(get: { done }, set: { done = $0; Notifier.doneAlerts = $0 }))
                }
                SettingsRow("Um Bot precisar de você", help: "Uma pergunta ou um pedido de ok.", leading: AnyView(SettingsIcon("questionmark", tint: .tileRed))) {
                    settingsSwitch("Um Bot precisar de você", Binding(get: { need }, set: { need = $0; Notifier.needAlerts = $0 }))
                }
                SettingsRow("Bots conversarem entre si", help: "Chega sem som.", leading: AnyView(SettingsIcon("bubble.left.and.bubble.right.fill", tint: TileColor.ai))) {
                    settingsSwitch("Bots conversarem entre si", Binding(get: { botTalk }, set: { botTalk = $0; Notifier.botTalkAlerts = $0 }))
                }
            }
            SettingsGroup("Onde") {
                SettingsRow("Notificações do Mac", leading: AnyView(SettingsIcon("bell.badge.fill", tint: .tileGraphite))) {
                    Button("Abrir") {
                        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension")!)
                    }
                    .buttonStyle(.settingsLink)
                }
                SettingsRow("No topo da tela", help: islandDetail, leading: AnyView(SettingsIcon("macbook", tint: .tileGraphite))) {
                    SelectMenu(Self.label(island), selection: $island) {
                        ForEach(NotchIsland.Mode.allCases, id: \.self) { m in Text(Self.label(m.rawValue)).tag(m.rawValue) }
                    }
                    .fixedSize()
                }
                if island == NotchIsland.Mode.side.rawValue {
                    SettingsRow("Lado da tela", help: "Segure ⌥ e arraste os mascotes para subir ou descer.") {
                        HStack(spacing: Space.sm) {
                            Button("Voltar ao meio") { NotchIsland.recenter() }.buttonStyle(.settingsLink)
                            SegmentTabs([("left", "Esquerda"), ("right", "Direita")], selection: $islandEdge, compact: true).fixedSize()
                        }
                    }
                }
                if island == NotchIsland.Mode.island.rawValue || island == NotchIsland.Mode.mascots.rawValue {
                    SettingsRow("Em monitor sem câmera", help: "Desenha o recorte no meio da barra de menus.") {
                        settingsSwitch("Em monitor sem câmera", $islandImaginary)
                    }
                }
                if island != NotchIsland.Mode.off.rawValue {
                    SettingsRow("Em todas as telas", help: "Não só na tela principal.") {
                        settingsSwitch("Em todas as telas", $islandExternal)
                    }
                }
                SettingsRow("No iPhone", help: "Pelo app Bots, ou pelo Bark.", leading: AnyView(SettingsIcon("iphone", tint: .accent))) {
                    Button("Ajustar") { showPhone = true }.buttonStyle(.settingsLink)
                }
            }
        }
        .savesSetting(on: [island, islandEdge])
        .sheet(isPresented: $showPhone) { PhoneNoticesSheet { showPhone = false } }
    }

    private var islandDetail: String {
        switch NotchIsland.Mode(rawValue: island) ?? .island {
        case .off: "Desligado"
        case .island: "O Bot aparece trabalhando perto da câmera; passe o mouse para responder"
        case .mascots: "Só os mascotes de quem está ativo, perto da câmera"
        case .side: "Os mascotes numa coluna na borda da tela"
        }
    }

    static func label(_ raw: String) -> String {
        switch NotchIsland.Mode(rawValue: raw) ?? .island {
        case .off: "Desligado"
        case .island: "Perto da câmera"
        case .mascots: "Só os mascotes"
        case .side: "Na lateral"
        }
    }
}

/// Avisos › No iPhone: the app gets them by itself; without a paid account, the free Bark app does.
private struct PhoneNoticesSheet: View {
    let close: () -> Void
    var body: some View {
        ModalSheet(symbol: "iphone", tint: .accent, title: "Avisos no iPhone",
                   subtitle: "O app Bots do iPhone recebe os avisos sozinho. Se ele não mostrar nenhum, use o Bark, um app de avisos grátis.") {
            BarkSettings()
        } footer: {
            ModalButtons(cancel: "Fechar", onCancel: close)
        }
    }
}

// MARK: O que podem fazer

private struct PermissionsPage: View {
    @Environment(AppModel.self) private var model
    let advanced: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            SettingsGroup("Mensagens e posts") {
                SettingsRow("Fazer na hora o que eu mandar", help: "Mensagem, e-mail e post para quem você disse, com Desfazer por 10 segundos.") {
                    settingsSwitch("Fazer na hora o que eu mandar", Binding(get: { model.directOrders }, set: { model.setDirectOrders($0) }))
                }
                SettingsRow("Pedir ok para o que o Bot decidir sozinho", help: "Rotinas e respostas que ninguém pediu.") {
                    settingsSwitch("Pedir ok para o que o Bot decidir sozinho", Binding(get: { model.askOwn }, set: { model.setAskOwn($0) }))
                }
                SettingsNote("E-mail, pagamentos e apagar coisas sempre pedem ok.", symbol: "lock")
            }
            SettingsGroup("Ofertas do dia") {
                SettingsRow("O Bot principal oferece tarefas", help: AppModel.proactiveDetail) {
                    settingsSwitch("O Bot principal oferece tarefas", Binding(get: { model.proactive }, set: { model.setProactive($0) }))
                }
            }
            SettingsGroup(advanced ? "Comandos no Mac" : "No seu Mac") {
                ChoiceCards(modes, selection: model.localExecution == "off" ? "" : model.localExecution) { model.requestLocalExecution($0) }
                if advanced {
                    SettingsRow("Não rodar nada no meu Mac", help: "Os Bots trabalham só no computador deles.") {
                        settingsSwitch("Não rodar nada no meu Mac", Binding(get: { model.localExecution == "off" },
                                                                          set: { model.setLocalExecution($0 ? "off" : "always_ask") }))
                    }
                }
            }
            if advanced {
                RulesCard()
            } else {
                Text("Regras, pastas liberadas e “Permitir tudo” aparecem com Avançado aberto, na coluna.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).padding(.horizontal, Space.xxs)
            }
        }
        .task { model.loadLocalExecution() }
        .sheet(isPresented: Binding(get: { model.confirmAllowAll }, set: { model.confirmAllowAll = $0 })) {
            ConfirmSheet(symbol: "bolt.fill", tint: .warning, title: "Permitir tudo no Mac?",
                         message: "Os Bots rodam qualquer comando sem perguntar, até apagar arquivos. Só o perigoso de verdade (apagar o disco, sudo) fica bloqueado.",
                         action: "Permitir tudo", onCancel: { model.confirmAllowAll = false }) {
                model.confirmAllowAll = false; model.setLocalExecution("allow_all")
            }
        }
    }

    private var modes: [ChoiceCards<String>.Option] {
        var list: [ChoiceCards<String>.Option] = [
            .init("always_ask", symbol: "hand.raised", title: advanced ? "Sempre perguntar" : "Perguntar antes", detail: "Cada comando pede seu ok."),
            .init("auto_review", symbol: "wand.and.stars", title: "Decidir por mim", detail: "Só olhar, roda sozinho. Mudar algo, pede ok."),
        ]
        if advanced { list.append(.init("allow_all", symbol: "bolt", title: "Permitir tudo", detail: "Roda sem perguntar nada.")) }
        return list
    }
}

/// Suas regras: one list with tabs (Pode fazer, Sempre pergunta, Pastas, Por Bot) and Nova regra at its end.
private struct RulesCard: View {
    @Environment(AppModel.self) private var model
    enum Tab: Hashable { case allow, ask, folders, perBot }
    @State private var tab = Tab.allow
    @State private var adding = false

    private var words: [String] { Self.lines(model.reviewRules.policy) }
    private var perBotCount: Int { (model.reviewRules.perBot ?? [:]).values.reduce(0) { $0 + $1.count } }

    static func lines(_ policy: String?) -> [String] {
        (policy ?? "").split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
            .map { $0.hasPrefix("- ") ? String($0.dropFirst(2)) : $0 }.filter { !$0.isEmpty }
    }

    var body: some View {
        SettingsGroup("Suas regras") {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 6) {
                    chip(.allow, "Pode fazer", words.count + model.reviewRules.allow.count)
                    chip(.ask, "Sempre pergunta", model.reviewRules.ask.count)
                    chip(.folders, "Pastas", model.reviewRules.folders?.count ?? 0)
                    if perBotCount > 0 { chip(.perBot, "Por Bot", perBotCount) }
                    Spacer()
                }
                .padding(.horizontal, Space.md).padding(.top, Space.sm).padding(.bottom, Space.xs)
                list
            }
            if model.localExecution != "auto_review" {
                SettingsNote("As regras valem quando os comandos estão em Decidir por mim.", symbol: "info.circle")
            }
            if tab != .perBot {
                Button { if tab == .folders { pickFolders() } else { adding = true } } label: {
                    Label(tab == .folders ? "Liberar uma pasta" : "Nova regra", systemImage: "plus")
                }
                .buttonStyle(.settingsLink).padding(.horizontal, Space.md).padding(.vertical, Space.sm)
            }
        }
        .sheet(isPresented: $adding) { NewRuleSheet(ask: tab == .ask) { adding = false } }
    }

    @ViewBuilder private var list: some View {
        switch tab {
        case .allow:
            if words.isEmpty && model.reviewRules.allow.isEmpty { empty("Nada liberado ainda.") }
            ForEach(words, id: \.self) { w in RuleRow(text: w, kind: "frase", monospaced: false) { removeWord(w) } }
            ForEach(model.reviewRules.allow, id: \.self) { r in RuleRow(text: r, kind: "comando") { var x = model.reviewRules; x.allow.removeAll { $0 == r }; model.setReviewRules(x) } }
        case .ask:
            if model.reviewRules.ask.isEmpty { empty("Nenhum comando que sempre pergunta.") }
            ForEach(model.reviewRules.ask, id: \.self) { r in RuleRow(text: r, kind: "comando") { var x = model.reviewRules; x.ask.removeAll { $0 == r }; model.setReviewRules(x) } }
        case .folders:
            if (model.reviewRules.folders ?? []).isEmpty { empty("Os Bots leem e editam nas pastas liberadas sem pedir. O resto do Mac continua pedindo.") }
            ForEach(model.reviewRules.folders ?? [], id: \.self) { f in
                RuleRow(text: (f as NSString).lastPathComponent, kind: (f as NSString).deletingLastPathComponent.replacingOccurrences(of: NSHomeDirectory(), with: "~"), monospaced: false) {
                    var x = model.reviewRules; x.folders = (x.folders ?? []).filter { $0 != f }; model.setReviewRules(x)
                }
            }
        case .perBot:
            PerBotRules()
        }
    }

    private func chip(_ t: Tab, _ title: String, _ n: Int) -> some View {
        let on = tab == t
        return Button { withAnimation(.easeOut(duration: Motion.fast)) { tab = t } } label: {
            HStack(spacing: 3) {
                Text(title).textStyle(.small)
                if n > 0 { Text("\(n)").textStyle(.small).foregroundStyle(on ? Color.bg.opacity(0.7) : Color.textSubtle) }
            }
            .foregroundStyle(on ? Color.bg : Color.text)
            .padding(.horizontal, 10).frame(height: 26)
            .background(Capsule().fill(on ? Color.text : Color.surface))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func empty(_ text: String) -> some View {
        Text(text).textStyle(.small).foregroundStyle(Color.textSubtle).padding(.horizontal, Space.md).padding(.vertical, Space.sm)
    }

    private func removeWord(_ w: String) {
        var r = model.reviewRules
        r.policy = words.filter { $0 != w }.map { "- \($0)" }.joined(separator: "\n")
        model.setReviewRules(r)
    }

    private func pickFolders() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true; panel.canChooseFiles = false; panel.allowsMultipleSelection = true
        panel.prompt = "Liberar"
        guard panel.runModal() == .OK else { return }
        var r = model.reviewRules
        r.folders = (r.folders ?? []) + panel.urls.map(\.path).filter { !(r.folders ?? []).contains($0) }
        model.setReviewRules(r)
    }
}

/// One rule: its text (a command in monospace), what kind it is on the right, remove on hover.
private struct RuleRow: View {
    let text: String
    let kind: String
    var monospaced = true
    let remove: () -> Void
    @State private var hover = false
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver   // hover-only actions stay reachable
    var body: some View {
        HStack(spacing: Space.sm) {
            if monospaced {
                Text(text).font(.system(size: TypeToken.small.size, design: .monospaced)).foregroundStyle(Color.text)
                    .padding(.horizontal, 6).padding(.vertical, 2).background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.surface))
                    .lineLimit(1).truncationMode(.middle)
            } else {
                Text(text).textStyle(.body).foregroundStyle(Color.text).lineLimit(2)
            }
            Spacer(minLength: Space.sm)
            if hover || voiceOver {
                Button(action: remove) { Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.textMuted).frame(width: 20, height: 20) }
                    .buttonStyle(.plain).help("Remover").accessibilityLabel("Remover \(text)")
            } else {
                Text(kind).textStyle(.small).foregroundStyle(Color.textSubtle).lineLimit(1)
            }
        }
        .padding(.horizontal, Space.md).frame(minHeight: 36)
        .overlay(alignment: .top) { Rectangle().fill(Color.border.opacity(0.6)).frame(height: 1) }
        .contentShape(Rectangle())
        .onHover { hover = $0 }
        .accessibilityElement(children: .combine)
        .accessibilityAction(named: "Remover", remove)
    }
}

/// Nova regra: what may run (or always asks), in words or as a command.
private struct NewRuleSheet: View {
    @Environment(AppModel.self) private var model
    @State var ask: Bool
    let close: () -> Void
    @State private var asCommand = false
    @State private var text = ""
    @FocusState private var focused: Bool
    /// How long a rule can be. The field stops here, in view: it used to be cut on saving without a word, and
    /// the cut could take the "mas nunca…" off the end of a permission (review 31/10 B4).
    static let limit = 120

    init(ask: Bool, close: @escaping () -> Void) { _ask = State(initialValue: ask); self.close = close }

    var body: some View {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        ModalSheet(symbol: "plus", tint: .accent, title: "Nova regra", subtitle: "Diga o que os Bots podem fazer sem te perguntar, ou o que sempre pergunta.") {
            SegmentTabs([(false, "Pode fazer"), (true, "Sempre pergunta")], selection: $ask)
            if !ask { SegmentTabs([(false, "Em palavras"), (true, "Um comando")], selection: $asCommand) }
            // The app's field, not the system's rounded box (10/11); the example stays as the hint.
            TextField(ask || asCommand ? "ex.: git push" : "ex.: Pode rodar os testes do projeto", text: $text)
                .modifier(QuietField()).focused($focused)
                .font(ask || asCommand ? .system(size: 13, design: .monospaced) : .system(size: 13))
                .onSubmit(save)
                .onChange(of: text) { if text.count > Self.limit { text = String(text.prefix(Self.limit)) } }
            if text.count >= Self.limit - 20 {
                Text(text.count >= Self.limit ? "Chegou ao limite de \(Self.limit) letras: o que passar disso não entra na regra." : "\(text.count)/\(Self.limit)")
                    .textStyle(.caption).monospacedDigit().foregroundStyle(text.count >= Self.limit ? Color.warning : Color.textSubtle)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Label(ask ? "Vence as outras regras: esse comando sempre pede seu ok."
                  : asCommand ? "O começo do comando. Vale só para um comando simples, sem ; | && nem redirecionar."
                  : "Vale quando nenhum comando da lista decide.", systemImage: "info.circle")
                .textStyle(.small).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
        } footer: {
            ModalButtons(action: "Adicionar", enabled: !clean.isEmpty, onCancel: close, onAction: save)
        }
        .onAppear { focused = true }
    }

    private func save() {
        let clean = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.limit))
        guard !clean.isEmpty else { return }
        var r = model.reviewRules
        if ask { r.ask.append(clean) }
        else if asCommand { r.allow.append(clean) }
        else { r.policy = (RulesCard.lines(r.policy) + [clean]).map { "- \($0)" }.joined(separator: "\n") }
        model.setReviewRules(r)
        close()
    }
}

// MARK: Pagamentos e logins

private struct DataPage: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            SettingsGroup("Logins") { SavedLoginsSection() }
            SettingsGroup("Contatos") { ContactSection() }
            SettingsGroup("Pagamentos") { PaymentsSettings() }
            VStack(alignment: .leading, spacing: Space.xs) {
                HStack(spacing: Space.xs) {
                    Text("Cartões").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                    Text("Em breve").textStyle(.caption).foregroundStyle(Color.textMuted)
                        .padding(.horizontal, 7).padding(.vertical, 2).background(Capsule().fill(Color.surface))
                }
                .padding(.leading, Space.xxs)
                SettingsGroup("") {
                    SettingsNote("Em breve os Bots vão poder usar seus cartões, sempre pedindo seu ok antes de pagar.").opacity(0.6)
                }
            }
        }
    }
}

// MARK: Habilidades

private struct SkillsPage: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            SkillLibrary()
            SettingsGroup("Chaves de serviços") { KeysSettings() }
        }
    }
}

// MARK: Este Mac

private struct ThisMacPage: View {
    @Environment(AppModel.self) private var model
    @AppStorage(OnboardingTour.doneKey) private var tourDone = false
    @State private var mics: [Microphone.Input] = []
    @State private var micChoice = Microphone.chosenUID ?? ""

    var body: some View {
        let running = model.runs.values.filter { $0.status == "running" }.count
        VStack(alignment: .leading, spacing: Space.lg) {
            SettingsGroup("") {
                SettingsRow(statusTitle(running), detail: statusDetail(running),
                            leading: AnyView(SettingsIcon("laptopcomputer", tint: model.agentOffline ? .tileRed : model.botsPaused ? .tileOrange : .tileGraphite))) {
                    HStack(spacing: Space.xs) {
                        Text("Pausar todos").textStyle(.small).foregroundStyle(Color.textMuted)
                        settingsSwitch("Pausar todos", Binding(get: { model.botsPaused }, set: { model.setBotsPaused($0) })).tint(Color.warning)
                    }
                }
            }
            SettingsGroup("Som e conexões") {
                SettingsRow("Microfone", help: "Para ditar e para as chamadas.") {
                    ChoiceMenu([("", "Padrão do sistema")] + mics.map { ($0.uid, $0.name) },
                               selection: Binding(get: { Microphone.chosenUID ?? "" }, set: { Microphone.chosenUID = $0.isEmpty ? nil : $0; micChoice = $0 }))
                        .id(micChoice)
                        .savesSetting(on: micChoice)
                }
                // Only for the accounts the admin turned it on for, and the admin's own; whoever has it on keeps the switch.
                if model.features.contains("nuvem") || model.cloudStandby || model.isAccessAdmin {
                    SettingsRow("Bots na nuvem", help: "Seguem trabalhando com o Mac desligado. Experimental: o dono do servidor vê o que roda lá.") {
                        settingsSwitch("Bots na nuvem", Binding(get: { model.cloudStandby }, set: { model.setCloudStandby($0) }))
                    }
                }
                SettingsRow("Preparar este Mac", help: "Instala o que falta, com um botão para cada coisa.") {
                    Button("Abrir") { model.showSettings = false; model.showSetup = true }.buttonStyle(.settingsLink)
                }
            }
            SettingsGroup("Ajuda") {
                SettingsRow("Apresentação", help: "As telas da primeira abertura.") {
                    Button("Ver de novo") { tourDone = false }.buttonStyle(.settingsLink)
                }
            }
        }
        // Listing the microphones takes a moment: off the main thread, so opening the Ajustes doesn't stall.
        .task { mics = await Task.detached { Microphone.inputs() }.value }
    }

    private func statusTitle(_ running: Int) -> String {
        model.cloudSilent ? "A nuvem não responde" : model.agentOffline ? "Agente desligado"
            : model.cloudStandby ? (running > 0 ? "Bots trabalhando na nuvem" : "Bots prontos na nuvem")
            : model.botsPaused ? "Bots pausados" : running > 0 ? "Bots trabalhando agora" : "Bots prontos"
    }
    private func statusDetail(_ running: Int) -> String {
        if model.botsPaused { return "Nada novo começa. O que você mandar fica na fila" }
        let today = model.routines.values.filter { r in r.enabled && r.nextRunAt.map { Calendar.current.isDateInToday($0) } == true }.count
        return [running > 0 ? "\(running) \(running == 1 ? "tarefa" : "tarefas")" : "Nenhuma tarefa agora",
                today > 0 ? "\(today) \(today == 1 ? "rotina" : "rotinas") hoje" : nil].compactMap { $0 }.joined(separator: " · ")
    }
}

// MARK: Computador dos Bots

private struct ComputerPage: View {
    @Environment(AppModel.self) private var model
    @State private var sheet: Sheet?
    @State private var result: String?
    @State private var confirmRestart = false
    enum Sheet: String, Identifiable { case logins, size, save, restore; var id: String { rawValue } }

    var body: some View {
        let computer = model.computer
        VStack(alignment: .leading, spacing: Space.lg) {
            SettingsGroup("") {
                SettingsRow(stateTitle(computer.phase), detail: "Linux · \(ComputerModel.currentSize.text)",
                            leading: AnyView(SettingsIcon("power", tint: computer.phase == .awake ? .tileGreen : .tileGraphite))) {
                    HStack(spacing: Space.md) {
                        switch computer.phase {
                        case .awake:
                            // Also here, not only on the screen (Alex, 28/10): a frozen computer is fixed from Ajustes.
                            Button("Reiniciar") { confirmRestart = true }.buttonStyle(.settingsLink)
                                .disabled(computer.restoreWork != nil)
                            Button("Pôr para dormir") { computer.sleep() }.buttonStyle(.settingsLink)
                        case .failed:
                            Button("Reiniciar") { confirmRestart = true }.buttonStyle(.settingsLink)
                        case .asleep: Button("Ligar") { computer.wake() }.buttonStyle(.settingsLink)
                        default: EmptyView()
                        }
                        Button("Ajustar tamanho") { sheet = .size }.buttonStyle(.settingsLink)
                            .disabled(computer.restoreWork != nil || computer.phase == .missing || busyBots)
                    }
                }
                // Off: it stays off until you click Ligar (Pessoa2, 28/10: the next Bot kept turning it on).
                SettingsRow("Ligar sozinho quando um Bot precisar",
                            detail: computer.startsByItself ? "Ao digitar para um Bot ou quando ele abre o navegador" : "Desligado, ele só liga quando você clicar em Ligar") {
                    settingsSwitch("Ligar sozinho quando um Bot precisar", Binding(get: { computer.startsByItself }, set: { computer.startsByItself = $0 }))
                }
                .disabled(computer.phase == .missing)
            }
            SettingsGroup("Logins") {
                SettingsRow("Logins do seu navegador", help: "Leve os sites que você escolher (Chrome, Safari, Arc).") {
                    Button("Escolher sites") { sheet = .logins }.buttonStyle(.settingsLink).disabled(computer.phase == .missing)
                }
            }
            SettingsGroup("Segurança") {
                SettingsRow("Ponto de restauração", detail: restoreDetail(computer)) {
                    HStack(spacing: Space.md) {
                        Button("Salvar") { sheet = .save }.buttonStyle(.settingsLink)
                        Button("Restaurar") { sheet = .restore }.buttonStyle(.settingsLink).disabled(computer.restorePoint == nil)
                    }
                    .disabled(computer.restoreWork != nil || computer.phase == .missing || busyBots)
                }
                if let work = computer.restoreWork {
                    HStack(spacing: Space.xs) { ProgressView().controlSize(.small); Text(work).textStyle(.small).foregroundStyle(Color.textMuted) }
                        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                } else if busyBots {
                    SettingsNote("Um Bot está trabalhando agora. Espere ele terminar para salvar ou restaurar.", symbol: "clock")
                } else if let result {
                    SettingsNote(result, symbol: "checkmark.circle")
                }
            }
        }
        .onAppear { computer.startPolling() }
        .confirmSheet("Reiniciar o computador dos Bots?", isPresented: $confirmRestart, symbol: "arrow.clockwise", tint: .warning,
                      message: "O que um Bot estiver fazendo nele para. Os arquivos continuam onde estão.", action: "Reiniciar", destructive: false) { computer.restart() }
        .sheet(item: $sheet) { s in
            switch s {
            case .logins: BrowserLoginsSheet()
            case .size: ComputerSizeSheet(computer: computer) { result = $0 }
            case .save:
                ConfirmSheet(symbol: "externaldrive.badge.checkmark", tint: .accent, title: "Salvar o estado do computador?",
                             message: "Ele para por alguns segundos. Se já houver um ponto salvo, este fica no lugar.", action: "Salvar", destructive: false,
                             onCancel: { sheet = nil }) {
                    sheet = nil; Task { result = await computer.saveRestorePoint() ? "Estado salvo." : "Não deu para salvar." }
                }
            case .restore:
                ConfirmSheet(symbol: "clock.arrow.circlepath", tint: .warning, title: "Restaurar o computador?",
                             message: "Volta ao estado salvo. O que mudou depois, inclusive logins, some dele. Seus arquivos na pasta de trabalho continuam.",
                             action: "Restaurar", onCancel: { sheet = nil }) {
                    sheet = nil; Task { result = await computer.restore() ? "Computador restaurado." : "Não deu para restaurar." }
                }
            }
        }
    }

    private var busyBots: Bool { model.runs.values.contains { $0.status == "running" || $0.status == "waiting_user" } }
    private func restoreDetail(_ c: ComputerModel) -> String {
        c.restorePoint.map { "Salvo \($0.formatted(.relative(presentation: .named).locale(Locale(identifier: "pt_BR"))))" } ?? "Nenhum ainda"
    }
    private func stateTitle(_ p: ComputerModel.Phase) -> String {
        switch p {
        case .unknown: "…"
        case .missing: "Não instalado"
        case .asleep: "Dormindo"
        case .waking: "Ligando…"
        case .awake: "Ligado"
        case .failed(let why): why
        }
    }
}

// MARK: Cérebros

/// The brains this Mac has: the ready ones, the ones to connect (with what to do), and other accounts.
struct BrainSettings: View {
    @Environment(AppModel.self) private var model
    @State private var signingOut: EngineInfo?
    @State private var howTo: EngineInfo?
    var body: some View {
        let ready = model.engines.filter(\.isReady), missing = model.engines.filter { !$0.isReady }
        VStack(alignment: .leading, spacing: Space.lg) {
            SettingsGroup("Prontos") {
                ForEach(ready, id: \.id) { e in readyRow(e) }
                if model.engines.isEmpty {
                    SettingsRow("O agente deste Mac está desligado", detail: "Ligue em Este Mac › Preparar este Mac") { EmptyView() }
                } else if ready.isEmpty {
                    SettingsRow("Nenhum ainda", detail: "Conecte um dos de baixo") { EmptyView() }
                }
            }
            if !missing.isEmpty {
                SettingsGroup("Para conectar") {
                    ForEach(missing, id: \.id) { e in
                        let name = Self.split(e.label)
                        if e.id == "cli:codex" {
                            SettingsRow(name.title, detail: "Com a sua conta do ChatGPT (Plus ou Pro)", leading: Self.logo(e)) {
                                Button("Entrar") { EngineSetup.signInCodex() }.buttonStyle(.settingsLink)
                            }
                        } else {
                            SettingsRow(name.title, detail: name.detail ?? "Precisa de um passo no Mac", leading: Self.logo(e)) {
                                if e.setup != nil { Button("Como fazer") { howTo = e }.buttonStyle(.settingsLink) }
                            }
                        }
                    }
                }
            }
            EngineAccountsSettings()
            // A brain by API key: hundreds of models with OpenRouter's (Pessoa3, 26/10). Nothing said it was possible.
            SettingsGroup("Pela internet, com a sua chave") {
                SettingsRow("OpenRouter, xAI, Anthropic ou OpenAI", detail: "Guarde a chave em Habilidades › Chaves de serviços com o nome OPENROUTER_API_KEY, XAI_API_KEY, ANTHROPIC_API_KEY ou OPENAI_API_KEY. Ela aparece aqui em Prontos e cada Bot escolhe o modelo no perfil.") { EmptyView() }
            }
            Text("O custo de cada IA fica na conta dela (Claude, xAI…). As que rodam no seu Mac não custam nada.")
                .textStyle(.small).foregroundStyle(Color.textSubtle).padding(.horizontal, Space.xxs)
        }
        .sheet(item: $signingOut) { e in
            ConfirmSheet(symbol: "rectangle.portrait.and.arrow.right", tint: .tileGraphite, title: "Sair da conta do \(Self.split(e.label).title)?",
                         message: "O Terminal abre e sai da conta que os Bots usam nessa IA. Para usar outra, entre de novo em Para conectar.",
                         action: "Sair da conta", onCancel: { signingOut = nil }) { EngineSetup.signOut(e.id); signingOut = nil }
        }
        .sheet(item: $howTo) { e in
            ModalSheet(symbol: "info.circle", tint: TileColor.ai, title: "Usar o \(Self.split(e.label).title)", subtitle: Self.split(e.label).detail) {
                Text(e.setup ?? "").textStyle(.body).foregroundStyle(Color.text).fixedSize(horizontal: false, vertical: true)
                Label("O Bots acha sozinho quando estiver pronto.", systemImage: "magnifyingglass").textStyle(.small).foregroundStyle(Color.textSubtle)
            } footer: {
                ModalButtons(cancel: "Fechar", onCancel: { howTo = nil })
            }
        }
    }

    @ViewBuilder private func readyRow(_ e: EngineInfo) -> some View {
        let name = Self.split(e.label)
        if e.id.hasPrefix("cli:antigravity") {
            SettingsRow(name.title, detail: AppModel.antigravityAllowsBots ? name.detail : "Libere as ferramentas do Bots nele", leading: Self.logo(e)) {
                AntigravityToolsButton(compact: true)
            }
        } else if let u = e.update {
            // A newer version (engine-updates.ts in botd): its own update command, from here.
            SettingsRow(name.title, detail: "Atualização: \(u.current) → \(u.latest)", leading: Self.logo(e)) { EngineUpdateButton(engine: e) }
        } else {
            SettingsRow(name.title, detail: name.detail, leading: Self.logo(e)) {
                HStack(spacing: Space.md) {
                    Label("Pronto", systemImage: "checkmark").textStyle(.body).foregroundStyle(Color.success).labelStyle(.titleAndIcon)
                    // Leaving a brain's account (Pessoa2, 22/10: "como desloga uma conta do brain?").
                    if EngineSetup.canSignOut(e.id) { Button("Sair") { signingOut = e }.buttonStyle(.settingsLink) }
                }
            }
        }
    }

    /// Each engine's logo (Alex, 20/10: with them the list reads at a glance). The model it runs
    /// when the name says it (OpenCode · DeepSeek shows DeepSeek), else the engine's own.
    static func logo(_ e: EngineInfo) -> AnyView { AnyView(AppLogo(domain: e.logoDomain, symbol: "cpu", size: 26)) }

    /// "OpenCode · DeepSeek grátis (computador dos Bots)" → the name, and what's in parentheses below it.
    static func split(_ label: String) -> (title: String, detail: String?) {
        guard label.hasSuffix(")"), let open = label.range(of: " (", options: .backwards) else { return (label, nil) }
        let inside = label[open.upperBound..<label.index(before: label.endIndex)]
        return (String(label[..<open.lowerBound]), inside.prefix(1).uppercased() + inside.dropFirst())
    }
}

// MARK: Uso

private struct UsageSettings: View {
    @Environment(AppModel.self) private var model
    @State private var spendOpen = false

    var body: some View {
        let since = Calendar.current.date(byAdding: .day, value: -30, to: .now)!
        let recent = model.runs.values.filter { $0.createdAt >= since }
        let byBot = Dictionary(grouping: recent, by: \.botId).map { (id: $0.key, runs: $0.value.count) }.sorted { $0.runs > $1.runs }
        VStack(alignment: .leading, spacing: Space.lg) {
            HStack(spacing: Space.sm) {
                stat("\(recent.count)", "tarefas")
                stat("\(recent.filter { $0.status == "error" }.count)", "com erro")
                stat("\(model.routines.values.filter(\.enabled).count)", "rotinas ligadas")
            }
            // How much of each brain's plan is used, as the engine says it (botd limits.ts, Alex 01/11).
            let plans = model.engines.flatMap { e in (e.limits ?? []).filter { !$0.windows.isEmpty }.map { (label: e.label + ($0.account.flatMap { a in e.accounts?.first { $0.id == a }?.label }.map { " · \($0)" } ?? ""), limits: $0) } }
            if !plans.isEmpty {
                SettingsGroup("Plano dos cérebros") {
                    ForEach(plans, id: \.label) { p in
                        SettingsRow(p.label, detail: p.limits.nearLimit ? "Perto do limite" : nil) {
                            Text(p.limits.windows.map { "\($0.name): \($0.line)" }.joined(separator: "  ·  "))
                                .textStyle(.small).foregroundStyle(p.limits.nearLimit ? Color.warning : Color.textSubtle).multilineTextAlignment(.trailing)
                        }
                    }
                }
            }
            SettingsGroup("Tarefas por Bot") {
                if byBot.isEmpty { SettingsNote("Nenhuma tarefa nos últimos 30 dias.") }
                else {
                    VStack(spacing: Space.sm) {
                        ForEach(byBot, id: \.id) { b in bar(b.id, b.runs, max: byBot.first?.runs ?? 1) }
                    }
                    .padding(Space.md)
                }
            }
            SettingsGroup("Gasto") {
                let usage = model.usageByBot
                let week = model.usage(of: nil, since: AppModel.usageWeek), today = model.usage(of: nil, since: AppModel.usageToday)
                SettingsRow("Todos os Bots", detail: "Hoje: \(today.label)") {
                    Text("7 dias: \(week.label)").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                }
                if let why = model.usageFailure { ErrorState("Não deu para carregar o uso", line: why) { model.loadUsage(force: true) } }
                else if model.usageLoading { LoadingRows(2, avatar: false) }
                else if !usage.isEmpty {
                    Button { withAnimation(.easeOut(duration: Motion.fast)) { spendOpen.toggle() } } label: {
                        // One arrow that turns, as in the other sections (it swapped chevron.down for chevron.up).
                        Label { Text(spendOpen ? "Esconder cada Bot" : "Ver cada Bot (\(usage.count))") } icon: { Image(systemName: "chevron.down").rotationEffect(.degrees(spendOpen ? 180 : 0)) }
                    }
                    .buttonStyle(.settingsLink).padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                    if spendOpen {
                        ForEach(usage, id: \.botId) { u in
                            SettingsRow(model.bots[u.botId]?.name ?? "Bot apagado", detail: "Hoje: \(u.today.label)") {
                                Text("7 dias: \(u.week.label)").textStyle(.body).foregroundStyle(Color.textMuted)
                            }
                        }
                    }
                }
            }
            .task { model.loadUsage(force: true) }
            Label("Nas assinaturas (Claude, ChatGPT) você não paga por tarefa; isto mostra quem gasta mais da sua cota.", systemImage: "info.circle")
                .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true).padding(.horizontal, Space.xxs)
        }
    }

    private func bar(_ botId: String, _ n: Int, max: Int) -> some View {
        let bot = model.bots[botId]
        return HStack(spacing: Space.sm) {
            Text(bot?.name ?? "Bot apagado").textStyle(.body).foregroundStyle(Color.text).frame(width: 90, alignment: .leading).lineLimit(1)
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.surface)
                    Capsule().fill(BotHue.color(for: bot?.avatarSeed ?? botId)).frame(width: max > 0 ? g.size.width * CGFloat(n) / CGFloat(max) : 0)
                }
            }
            .frame(height: 8)
            Text("\(n)").textStyle(.body).foregroundStyle(Color.textMuted).monospacedDigit().frame(width: 36, alignment: .trailing)
        }
        .accessibilityElement(children: .combine)
    }

    private func stat(_ value: String, _ label: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value).scaledFont(size: 24, weight: .bold).foregroundStyle(Color.text).monospacedDigit()
            Text(label).textStyle(.small).foregroundStyle(Color.textMuted)
        }
        .padding(Space.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.settingsCard))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border.opacity(0.8), lineWidth: 1))
    }
}

// MARK: Atualizações

private struct UpdatesPage: View {
    @Environment(AppModel.self) private var model
    @State private var showAll = false

    var body: some View {
        let releases = WhatsNew.releases.filter { r in !r.fixes.isEmpty || r.items.contains { WhatsNew.shows($0, isAdmin: model.isAccessAdmin) } }
        VStack(alignment: .leading, spacing: Space.lg) {
            SettingsGroup("") { UpdateRow() }
            if let now = releases.first {
                SettingsGroup("Novidades desta versão") {
                    VStack(alignment: .leading, spacing: Space.sm) {
                        ForEach(now.items.filter { WhatsNew.shows($0, isAdmin: model.isAccessAdmin) }) { item in
                            HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                                Image(systemName: item.symbol).font(.system(size: 12)).foregroundStyle(Color.textMuted).frame(width: 18)
                                (Text(item.title + ". ").fontWeight(.medium).foregroundColor(Color.text) + Text(item.text).foregroundColor(Color.textMuted))
                                    .textStyle(.body).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        ForEach(now.fixes, id: \.self) { fix in
                            HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                                Image(systemName: "wrench.and.screwdriver").font(.system(size: 12)).foregroundStyle(Color.textMuted).frame(width: 18)
                                Text(fix).textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                    .padding(Space.md)
                }
            }
            if releases.count > 1 {
                SettingsGroup("Versões anteriores") {
                    ForEach(releases.dropFirst().prefix(2), id: \.version) { r in
                        SettingsRow("Versão \(r.version)", detail: ReleaseHistory.count(r.items.filter { WhatsNew.shows($0, isAdmin: model.isAccessAdmin) }.count, r.fixes.count)) { EmptyView() }
                    }
                    Button("Ver todas as versões") { showAll = true }.buttonStyle(.settingsLink)
                        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                }
            }
        }
        .sheet(isPresented: $showAll) {
            ModalSheet(symbol: "clock.arrow.circlepath", tint: .accent, title: "Todas as versões", subtitle: "O que entrou em cada uma.", width: 560) {
                ScrollView { ReleaseHistory(isAdmin: model.isAccessAdmin) }.frame(height: 440)
            } footer: {
                ModalButtons(cancel: "Fechar", onCancel: { showAll = false })
            }
        }
    }
}

/// Pagamentos e logins › Logins: the logins saved on this Mac ("Salvar para a próxima" on a sign-in card, Meus
/// dados), each with its menu (Quem pode usar, Trocar a senha, Apagar), then the 1Password switch.
private struct SavedLoginsSection: View {
    @Environment(AppModel.self) private var model
    @State private var store = SavedLogins()
    @State private var sheet: LoginSheet?
    enum LoginSheet: Identifiable {
        case who(SavedLogins.Login), password(SavedLogins.Login), delete(SavedLogins.Login)
        var id: String { switch self { case .who(let l): "w" + l.id; case .password(let l): "p" + l.id; case .delete(let l): "d" + l.id } }
    }

    var body: some View {
        Group {
            if store.logins.isEmpty {
                SettingsNote(store.failure ?? "Nenhum login salvo ainda. Quando um Bot pedir para você entrar num site, dá para salvar ali mesmo.", symbol: "key")
            }
            ForEach(store.logins) { l in
                SettingsRow(l.site, detail: usedLine(l), leading: AnyView(AppLogo(domain: l.host, symbol: "globe", size: 24))) {
                    Menu {
                        Button("Quem pode usar") { sheet = .who(l) }
                        Button("Trocar a senha") { sheet = .password(l) }
                        Divider()
                        Button("Apagar login", role: .destructive) { sheet = .delete(l) }
                    } label: { Image(systemName: "ellipsis").foregroundStyle(Color.textMuted).frame(width: 28, height: 24) }
                    .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                    .accessibilityLabel("Opções do login do \(l.site)")
                }
            }
            OnePasswordSettings()
        }
        .task { await store.reload() }
        .sheet(item: $sheet) { s in
            switch s {
            case .who(let l): LoginWhoSheet(store: store, login: l) { sheet = nil }.environment(model)
            case .password(let l): LoginPasswordSheet(store: store, login: l) { sheet = nil }
            case .delete(let l):
                ConfirmSheet(symbol: "trash", title: "Apagar o login do \(l.site)?",
                             message: "Sai do Keychain na hora. Na próxima vez, o Bot pede para você entrar.", action: "Apagar",
                             onCancel: { sheet = nil }) { sheet = nil; Task { try? await store.delete(l) } }
            }
        }
    }

    private func usedLine(_ l: SavedLogins.Login) -> String {
        var parts = [l.user]
        if let at = l.usedAt {
            parts.append("usado \(at.formatted(.relative(presentation: .named).locale(Locale(identifier: "pt_BR"))))" + (l.usedBy.map { " pelo \($0)" } ?? ""))
        }
        return parts.joined(separator: " · ")
    }
}

/// Quem pode usar um login salvo: todos os Bots, ou só os marcados.
private struct LoginWhoSheet: View {
    @Environment(AppModel.self) private var model
    let store: SavedLogins
    let login: SavedLogins.Login
    let close: () -> Void
    @State private var all = true
    @State private var picked: Set<String> = []
    @State private var error: String?

    var body: some View {
        ModalSheet(symbol: "person.2.fill", title: "Quem pode usar o login do \(login.site)", subtitle: "Só esses Bots entram com ele.") {
            SegmentTabs([(true, "Todos os Bots"), (false, "Só estes")], selection: $all)
            if !all {
                ModalList {
                    ForEach(model.myBots, id: \.id) { b in
                        Toggle(isOn: Binding(get: { picked.contains(b.id) }, set: { if $0 { picked.insert(b.id) } else { picked.remove(b.id) } })) {
                            HStack(spacing: Space.xs) { BotAvatar(name: b.name, seed: b.avatarSeed, size: 20, photo: b.avatarUrl); Text(b.name).textStyle(.body) }
                        }
                        .toggleStyle(.checkbox)
                    }
                }
            }
            if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger) }
        } footer: {
            ModalButtons(action: "Salvar", enabled: all || !picked.isEmpty, onCancel: close) {
                Task {
                    do { try await store.setAllowed(login, all ? .all : .only(picked.sorted())); close() }
                    catch { self.error = error.localizedDescription }
                }
            }
        }
        .onAppear {
            if case .only(let ids) = login.allowed { all = false; picked = Set(ids) }
        }
    }
}

/// Trocar a senha de um login salvo: vai para o Keychain deste Mac, os Bots usam sem ver.
private struct LoginPasswordSheet: View {
    let store: SavedLogins
    let login: SavedLogins.Login
    let close: () -> Void
    @State private var password = ""
    @State private var error: String?

    var body: some View {
        ModalSheet(symbol: "key.fill", tint: .warning, title: "Nova senha do \(login.site)", subtitle: login.user) {
            // The app's floating field, like the other sheets', not the system's rounded box (10/11).
            FloatingField("A senha nova", text: $password, autofocus: true, secure: true)
            Label("Fica no Keychain deste Mac. Os Bots usam sem ver.", systemImage: "lock").textStyle(.small).foregroundStyle(Color.textSubtle)
            if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger) }
        } footer: {
            ModalButtons(action: "Salvar", enabled: !password.isEmpty, onCancel: close) {
                Task {
                    do { try await store.changePassword(login, to: password); close() }
                    catch { self.error = error.localizedDescription }
                }
            }
        }
    }
}

/// Sign-ins for engines that need one in their own window (the CLI's login opens the browser).
enum EngineSetup {
    /// Codex for Bots keeps its own home (botd's codexHome), apart from your ~/.codex.
    /// The brains whose CLI has a sign-out of its own.
    static func canSignOut(_ id: String) -> Bool { ["cli:claude", "cli:codex", "cli:opencode", "cli:grok"].contains(id) }

    /// Signs the Bots' account of that brain out, in Terminal (some ask which one): the same folder
    /// its sign-in used (the Bots' own Claude or Codex, when they have one).
    static func signOut(_ id: String) {
        let engine = String(id.dropFirst(4))
        guard let bin = EngineAccounts.bin(engine) else { NSSound.beep(); return }
        let command: String
        switch engine {
        case "claude":
            command = (MacSetup.claudeOwnAccount ? "CLAUDE_CONFIG_DIR=\(MacSetup.claudeDir.path.shellQuoted) " : "") + "\(bin.shellQuoted) auth logout"
        case "codex":
            command = (MacSetup.codexMacAccount ? "" : "CODEX_HOME=\(MacSetup.codexDir.path.shellQuoted) ") + "\(bin.shellQuoted) logout"
        case "opencode": command = "\(bin.shellQuoted) auth logout"
        default: command = "\(bin.shellQuoted) logout"
        }
        let script = "#!/bin/zsh\nclear\necho \"Saindo da conta do \(engine)...\"\necho\n\(command) && echo \"\\nPronto: saiu da conta. Pode fechar esta janela.\"\n"
        let url = FileManager.default.temporaryDirectory.appending(path: "Sair da conta.command")
        do {
            try script.write(to: url, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: url.path)
            NSWorkspace.shared.open(url)
        } catch { NSSound.beep() }
    }

    static func signInCodex() {
        let home = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Application Support/BotClone/codex").path
        let bins = ["~/.local/bin/codex", "/opt/homebrew/bin/codex", "/usr/local/bin/codex", "~/.npm-global/bin/codex"].map { NSString(string: $0).expandingTildeInPath }
        let codex = bins.first { FileManager.default.isExecutableFile(atPath: $0) } ?? "codex"
        let script = """
        #!/bin/zsh
        mkdir -p \(home.shellQuoted)
        echo "Entrando no Codex para o Bots (o navegador vai abrir)..."
        CODEX_HOME=\(home.shellQuoted) \(codex.shellQuoted) login && echo "\nPronto. Pode fechar esta janela."
        """
        let url = FileManager.default.temporaryDirectory.appending(path: "Entrar no Codex.command")
        do {
            try script.write(to: url, atomically: true, encoding: .utf8)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: url.path)
            NSWorkspace.shared.open(url)
        } catch { NSSound.beep() }
    }
}


/// "Bots 0.2.0 · Procurar atualizações", with what happened.
private struct UpdateRow: View {
    @Bindable var updater = Updater.shared
    var body: some View {
        SettingsRow("Bots \(DevChannel.label(updater.currentVersion))", detail: detail, leading: AnyView(SettingsIcon("arrow.down.circle.fill", tint: .accent))) {
            Button(updater.state == .checking ? "Procurando…" : updater.state == .downloading ? "Baixando… \(Int(updater.progress * 100))%" : isReady ? "Atualizar agora" : "Procurar agora") {
                updater.dismissed = false
                if isReady { updater.installAndRelaunch() } else { Task { await updater.check() } }
            }
            .buttonStyle(.settingsLink)
            .disabled(updater.state == .checking || updater.state == .downloading)
        }
    }
    private var isReady: Bool { if case .ready = updater.state { true } else { false } }
    private var detail: String {
        switch updater.state {
        case .checking: "Procurando…"
        case .upToDate: "Você está na versão mais nova."
        case .downloading: "Baixando a versão nova… \(Int(updater.progress * 100))%"
        case .ready(let v): "A versão \(v) está pronta: o Bots reinicia para instalar."
        case .failed(let why): why
        default: "O Bots procura versões novas sozinho e avisa quando uma estiver pronta."
        }
    }
}

/// Bark (free on the App Store) gets the iPhone notices while the Bots app there has no push of its
/// own: the key stays on this Mac (botd sends), and without an encryption key the notice carries
/// only who and what ("Léo tem uma pergunta"), never the text.
private struct BarkSettings: View {
    @State private var key = ""
    @State private var server = ""
    @State private var secret = ""
    @State private var result: String?
    @State private var testing = false

    var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            Text("Se o app do iPhone não mostra avisos (sem assinatura, ele não recebe push da Apple), instale o Bark no iPhone e cole aqui a chave que ele mostra. O Bots avisa quando um Bot termina, pergunta ou pede aprovação; tocar no aviso abre a conversa.")
                .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            // The app's fields, not the system's rounded boxes (10/11).
            TextField("Chave do dispositivo (do app Bark)", text: $key).modifier(QuietField())
            TextField("Servidor (vazio: api.day.app)", text: $server).modifier(QuietField())
            SecureField("Chave de criptografia, 16, 24 ou 32 letras (opcional)", text: $secret).modifier(QuietField())
            Text(secret.isEmpty ? "Sem criptografia, o aviso diz só quem e o quê, sem o texto, porque passa pelo servidor do Bark."
                 : Self.keyBits(secret).map { "Com criptografia: o texto vai junto, cifrado. No Bark, em Criptografia, use AES-\($0)-CBC com a mesma chave." }
                 ?? "A chave precisa ter 16, 24 ou 32 letras e números, sem acentos nem espaços.")
                .textStyle(.caption).foregroundStyle(secret.isEmpty || Self.keyBits(secret) != nil ? Color.textSubtle : Color.danger).fixedSize(horizontal: false, vertical: true)
            HStack {
                if let result { Text(result).textStyle(.caption).foregroundStyle(Color.textMuted) }
                Spacer()
                if ConnectorSecrets.has("bark") {
                    Button("Desligar") {
                        do { try ConnectorSecrets.save(nil, for: "bark"); key = ""; server = ""; secret = ""; result = "Desligado." }
                        catch { result = "Não deu para desligar: \(error.localizedDescription)" }
                    }
                        .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                }
                Button(testing ? "Testando…" : "Salvar e testar") { Task { await saveAndTest() } }
                    .buttonStyle(BotButtonStyle(.primary, size: .sm))
                    .disabled(key.trimmingCharacters(in: .whitespaces).isEmpty || (!secret.isEmpty && Self.keyBits(secret) == nil) || testing)
            }
        }
        .onAppear {
            guard let json = ConnectorSecrets.all()["bark"]?.data(using: .utf8),
                  let c = try? JSONSerialization.jsonObject(with: json) as? [String: String] else { return }
            key = c["key"] ?? ""; server = c["server"] ?? ""; secret = c["encrypt_key"] ?? ""
        }
    }

    /// AES-128, -192 or -256: the key's length in bytes, plain characters only (an accented letter is
    /// two bytes, and the cipher refused a key that looked like 16 letters).
    static func keyBits(_ key: String) -> Int? {
        guard key.unicodeScalars.allSatisfy({ $0.value >= 0x20 && $0.value < 0x7f }) else { return nil }
        return [16: 128, 24: 192, 32: 256][key.utf8.count]
    }

    private func saveAndTest() async {
        testing = true; defer { testing = false }
        var c: [String: String] = ["key": key.trimmingCharacters(in: .whitespaces)]
        if !server.trimmingCharacters(in: .whitespaces).isEmpty { c["server"] = server.trimmingCharacters(in: .whitespaces) }
        if Self.keyBits(secret) != nil { c["encrypt_key"] = secret }
        // The address first: nothing is saved with one that can't work. https only (the device key goes in it).
        let base = (c["server"] ?? "https://api.day.app").replacingOccurrences(of: #"/+$"#, with: "", options: .regularExpression)
        guard let url = URL(string: base + "/push"), url.scheme == "https", url.host() != nil else {
            result = "Endereço do servidor inválido: use https://…"; return
        }
        guard let data = try? JSONSerialization.data(withJSONObject: c), let json = String(data: data, encoding: .utf8) else { return }
        do { try ConnectorSecrets.save(json, for: "bark") } catch { result = error.localizedDescription; return }
        // A plain test notice, straight from here (no text of yours in it).
        var req = URLRequest(url: url); req.httpMethod = "POST"
        req.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["device_key": c["key"] ?? "", "title": "Bots", "body": "Os avisos dos Bots vão chegar assim.", "group": "Bots"])
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            result = (resp as? HTTPURLResponse)?.statusCode == 200 ? "Salvo. Chegou o aviso no iPhone?" : "Salvo, mas o Bark recusou o teste: confira a chave."
        } catch { result = "Salvo, mas o teste falhou: \(error.localizedDescription)" }
    }
}
/// Ajustes › Computador dos Bots › Tamanho: how much of the Mac the Bots' computer uses, with the
/// recommendation for this Mac one tap away. Each person decides (Alex, 20/10).
struct ComputerSizeSheet: View {
    let computer: ComputerModel
    let done: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var size = ComputerModel.currentSize
    @State private var applying = false
    private let limits = ComputerModel.limits
    private let recommended = ComputerModel.recommended

    var body: some View {
        let restarts = size.memory != ComputerModel.currentSize.memory || size.cpus != ComputerModel.currentSize.cpus
        ModalSheet(symbol: "cloud.fill", tint: .success, title: "Tamanho do computador dos Bots",
                   subtitle: "Quanto do seu Mac ele usa. Mais memória deixa o navegador dos Bots firme; menos deixa o Mac mais livre.") {
            row("Memória", "\(size.memory) GB", value: $size.memory, range: 2...limits.memory)
            row("Processadores", "\(size.cpus)", value: $size.cpus, range: 1...limits.cpus)
            row("Telas ao mesmo tempo", size.screens == 1 ? "1, todos dividem" : "\(size.botScreens)", value: $size.screens, range: 1...limits.screens)
            HStack(spacing: Space.xs) {
                Image(systemName: "sparkles")
                Text("Recomendado para este Mac: \(recommended.text)").fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: Space.xs)
                Button("Usar") { size = recommended }.buttonStyle(.settingsLink).disabled(size == recommended)
            }
            .textStyle(.small).foregroundStyle(Color.accent)
            .padding(.horizontal, Space.sm).padding(.vertical, Space.xs)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.accent.opacity(0.08)))
        } footer: {
            ModalButtons(action: "Aplicar", enabled: size != ComputerModel.currentSize, busy: applying,
                         note: restarts ? "Desliga por alguns segundos e volta" : nil, onCancel: { dismiss() }) {
                applying = true
                Task {
                    let ok = await computer.resize(size)
                    applying = false
                    done(ok ? "Tamanho ajustado: \(size.text)." : "Não deu para ajustar o tamanho agora.")
                    dismiss()
                }
            }
        }
    }

    private func row(_ title: String, _ shown: String, value: Binding<Int>, range: ClosedRange<Int>) -> some View {
        HStack {
            Text(title).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text)
            Spacer()
            Text(shown).textStyle(.body).foregroundStyle(Color.textMuted).monospacedDigit()
            Stepper("", value: value, in: range).labelsHidden()
        }
    }
}

/// "Sempre permitido": what you allowed per Bot on approval cards. One block per Bot (its mascot, how many, folded
/// when long), each rule on one line without its "cd …" prefix; the whole command on hover; Remover as an icon.
/// Rules of Bots that no longer exist are together, with Limpar.
private struct PerBotRules: View {
    @Environment(AppModel.self) private var model
    @State private var open: Set<String> = []

    var body: some View {
        let all = (model.reviewRules.perBot ?? [:]).filter { !$0.value.isEmpty }
        let alive = all.filter { model.bots[$0.key] != nil }.sorted { (model.bots[$0.key]?.name ?? "") < (model.bots[$1.key]?.name ?? "") }
        let gone = all.filter { model.bots[$0.key] == nil }
        if !all.isEmpty {
            VStack(alignment: .leading, spacing: Space.xs) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Sempre permitido, por Bot").textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text)
                    Text("O que você liberou num cartão com “Sempre permitir”.").textStyle(.small).foregroundStyle(Color.textMuted)
                }
                ForEach(alive, id: \.key) { botId, rules in
                    if let bot = model.bots[botId] {
                        block(id: botId, title: bot.name, avatar: AnyView(BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 20, photo: bot.avatarUrl)),
                              rules: rules.map { (botId, $0) })
                    }
                }
                if !gone.isEmpty {
                    let rules = gone.flatMap { id, list in list.map { (id, $0) } }
                    block(id: "gone", title: gone.count == 1 ? "Bot apagado" : "Bots apagados",
                          avatar: AnyView(Image(systemName: "person.crop.circle.badge.xmark").font(.system(size: 15)).foregroundStyle(Color.textSubtle).frame(width: 20)),
                          rules: rules, clear: {
                              var r = model.reviewRules
                              for id in gone.keys { r.perBot?[id] = nil }
                              model.setReviewRules(r)
                          })
                }
            }
            .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        }
    }

    private func block(id: String, title: String, avatar: AnyView, rules: [(String, String)], clear: (() -> Void)? = nil) -> some View {
        let isOpen = open.contains(id) || rules.count <= 3
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: Space.sm) {
                Button {
                    withAnimation(.easeOut(duration: Motion.fast)) { if open.contains(id) { open.remove(id) } else { open.insert(id) } }
                } label: {
                    HStack(spacing: Space.sm) {
                        avatar
                        Text(title).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text)
                        Text(rules.count == 1 ? "1 regra" : "\(rules.count) regras").textStyle(.caption).foregroundStyle(Color.textSubtle)
                        Spacer(minLength: Space.xs)
                        if rules.count > 3 {
                            Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.textSubtle)
                                .rotationEffect(.degrees(isOpen ? 90 : 0))
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if let clear { Button("Limpar", action: clear).buttonStyle(BotButtonStyle(.ghost, size: .sm)) }
            }
            .padding(.horizontal, Space.sm).frame(minHeight: 34)
            if isOpen {
                ForEach(Array(rules.enumerated()), id: \.offset) { _, pair in
                    RuleLine(rule: pair.1) {
                        var r = model.reviewRules
                        let left = (r.perBot?[pair.0] ?? []).filter { $0 != pair.1 }
                        r.perBot?[pair.0] = left.isEmpty ? nil : left
                        model.setReviewRules(r)
                    }
                }
            }
        }
        .padding(.vertical, Space.xxs)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2.opacity(0.6)))
    }
}

/// One allowed rule: a small tag (igual, começa com, app), the command without its "cd …" (the folder as a quiet
/// word), the whole of it on hover, and a remove icon that shows on hover.
private struct RuleLine: View {
    let rule: String
    let remove: () -> Void
    @State private var hover = false
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver   // hover-only actions stay reachable

    var body: some View {
        let parts = Self.parts(rule)
        HStack(spacing: Space.xs) {
            Text(parts.tag).textStyle(.caption).foregroundStyle(Color.textMuted)
                .padding(.horizontal, 5).frame(height: 18)
                .background(Capsule().fill(Color.surfaceHover))
            Text(parts.command).font(.system(size: TypeToken.small.size, design: .monospaced)).foregroundStyle(Color.text)
                .lineLimit(1).truncationMode(.tail)
            if let folder = parts.folder {
                Text("em \(folder)").textStyle(.caption).foregroundStyle(Color.textSubtle).lineLimit(1).fixedSize()
            }
            Spacer(minLength: Space.xs)
            Button(action: remove) {
                Image(systemName: "minus.circle").font(.system(size: 13)).foregroundStyle(Color.textMuted).frame(width: 22, height: 22)
            }
            .buttonStyle(.plain).opacity(hover || voiceOver ? 1 : 0).help("Remover").accessibilityLabel("Remover \(parts.command)")
        }
        .padding(.horizontal, Space.sm).frame(height: 28)
        .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(hover ? Color.surfaceHover.opacity(0.6) : .clear))
        .help(parts.whole)
        .onHover { hover = $0 }
    }

    static func parts(_ rule: String) -> (tag: String, command: String, folder: String?, whole: String) { AppModel.ruleParts(rule) }
}
