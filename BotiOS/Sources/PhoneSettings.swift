// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import UIKit
import BotKitUI

/// Settings on the iPhone, as a hub (Alex, 12/11): who you are, the Bots' state with the switch that pauses them
/// all, the few pages most people open, then Avançado and Ajuda for the rest. One kind of group (BotKitUI's
/// SettingsGroup) with the coloured tiles of design/DIRECTION.md (16/10); everything saves by itself.
struct PhoneSettings: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// Pushed in Você (PhoneYou): its stack is the tab's, and there's no Pronto (nothing to close).
    var embedded = false
    @State private var email: String?
    @State private var confirmSignOut = false
    @State private var editProfile = false
    @State private var micName = "Automático"
    @State private var saved = SavedFlash()
    #if DEBUG
    /// `-previewRoute settings:comandos` (demo, debug builds): opens that page at launch, for screenshots.
    @State private var previewPage = false
    private var previewName: String? { UserDefaults.standard.string(forKey: "previewRoute").flatMap { $0.hasPrefix("settings:") ? String($0.dropFirst(9)) : nil } }
    #endif

    private var myName: String { model.profile.map { $0.name.isEmpty ? AppModel.myName : $0.name } ?? AppModel.myName }
    private var pending: [AccessRequest] { model.accessRequests.filter { $0.status == "pending" } }
    private var userMemories: Int { model.memories.values.filter { $0.kind != "summary" }.count }
    /// The Bots' own pages wear the main Bot's colour (DIRECTION.md, 16/10).
    private var botTint: SettingsTint { model.primaryBot.map { .bot($0.avatarSeed) } ?? .accent }

    var body: some View {
        if embedded { page } else { NavigationStack { page } }
    }

    private var page: some View {
        Group {
            SettingsScroll {
                SettingsGroup("") {
                    Button { editProfile = true } label: {
                        HStack(spacing: Space.md) {
                            PersonAvatar(name: myName, size: 44, photo: model.profile?.photo)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(myName).textStyle(.title).foregroundStyle(Color.text).lineLimit(1)
                                if let email { Text(email).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1) }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            Chevron()
                        }
                        .padding(.horizontal, SettingsMetrics.inset).padding(.vertical, Space.sm)
                        .frame(minHeight: 64).contentShape(Rectangle())
                    }
                    .buttonStyle(.settingsRow)
                    .accessibilityHint("Mudar seu nome e sua foto")
                }
                // The only emergency action, at the top (DIRECTION.md, 16/10).
                SettingsGroup("") { StatusSection() }
                if model.isAccessAdmin && !pending.isEmpty {
                    SettingsGroup("") {
                        NavigationLink { AccessRequestsPage() } label: {
                            HStack(spacing: Space.md) {
                                RowIcon("person.badge.plus", fill: Color.warning, ink: Color.bg)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(pending.count == 1 ? "1 pedido de acesso" : "\(pending.count) pedidos de acesso")
                                        .fontWeight(.semibold).foregroundStyle(Color.text)
                                    Text(waitingNames).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                Chevron()
                            }
                            .padding(.horizontal, SettingsMetrics.inset).frame(minHeight: SettingsMetrics.row + 8)
                            .background(Color.warning.opacity(0.14))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.settingsRow)
                    }
                }
                // What used to be the "Você" page's rows, now that your photo opens these Ajustes (Alex, 14/11).
                SettingsGroup("", inset: SettingsMetrics.textInset) {
                    SettingsLink("Aplicativos conectados", symbol: "square.grid.2x2.fill", tint: .accent) {
                        PhoneConnectorCatalog().navigationTitle("Aplicativos").navigationBarTitleDisplayMode(.inline)
                    }
                    SettingsLink("Rotinas", symbol: "clock.arrow.circlepath", tint: botTint,
                                 value: model.routinesToday > 0 ? "\(model.routinesToday) hoje" : nil) { PhoneRoutines() }
                    // Every Bot's brain at once (Alex, 14/11): it was only in Avançado with the cloud on.
                    SettingsLink("Cérebro dos Bots", symbol: "cpu", tint: botTint, value: CloudBrainPage.label(model)) { CloudBrainPage() }
                }
                SettingsGroup("", inset: SettingsMetrics.textInset) {
                    SettingsLink("Aparência", symbol: "circle.lefthalf.filled", tint: .accent, value: model.appearance.label.capitalized) { AppearancePage() }
                    SettingsLink("Avisos", symbol: "bell.fill", tint: .red, value: noticesLabel) { PhoneNoticesPage() }
                    SettingsLink("O que podem fazer", symbol: "checkmark.shield.fill", tint: botTint, value: modeLabel) { CommandsPage() }
                    SettingsLink("Pagamentos e logins", symbol: "wallet.pass.fill", tint: .sky) { PaymentsLoginsPage() }
                    SettingsLink("Memórias", symbol: "brain.head.profile", tint: botTint, value: "\(userMemories)") { MemoriesPage() }
                }
                SettingsGroup("", inset: SettingsMetrics.textInset) {
                    SettingsLink("Avançado", symbol: "slider.horizontal.3", tint: .graphite) { AdvancedPage(micName: $micName) }
                    SettingsLink("Ajuda", symbol: "questionmark.circle.fill", tint: .graphite, value: WhatsNew.current) { HelpPage() }
                }
                SettingsGroup("") {
                    Button(role: .destructive) { confirmSignOut = true } label: {
                        Text("Sair").textStyle(.body).foregroundStyle(Color.danger)
                            .frame(maxWidth: .infinity).frame(minHeight: SettingsMetrics.row).contentShape(Rectangle())
                    }
                    .buttonStyle(.settingsRow)
                }
                AboutFooter()
            }
            .environment(\.savedFlash, saved)
            .navigationTitle("Ajustes")
            // On the OK's line, centred (Alex, 14/11).
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                // The "Salvo" flash on the trailing side, like the other settings screens: on the leading side its item
                // pushed the close button away from the edge (Alex, 14/11). No glass behind it, or an empty circle shows.
                SavedItem(saved: saved)
                if !embedded { CloseItem { dismiss() } }
            }
            .sheet(isPresented: $editProfile) { ProfileEditSheet().environment(model) }
            #if DEBUG
            .navigationDestination(isPresented: $previewPage) {
                switch previewName {
                case "comandos": CommandsPage()
                case "avisos": PhoneNoticesPage()
                case "pagamentos": PaymentsLoginsPage()
                case "memorias": MemoriesPage()
                case "habilidades": SkillsPage()
                case "apps": PhoneConnectorCatalog()
                case "conectar": PhoneConnectorCatalog()
                case "tatil": HapticsPage()
                case "aparencia": AppearancePage()
                case "privacidade": PrivacyPage()
                case "dados": DataPage()
                case "computador": PhoneComputer()
                case "microfone": MicrophonePage(name: $micName)
                case "acesso": AccessRequestsPage()
                case "regras": RulesPage()
                case "uso": UsagePage()
                case "chaves": KeysPage()
                case "avancado": AdvancedPage(micName: $micName)
                case "ajuda": HelpPage()
                case "cerebro": CloudBrainPage()
                default: EmptyView()
                }
            }
            .task { if DemoData.on, previewName != nil { try? await Task.sleep(for: .milliseconds(500)); previewPage = true } }
            #endif
            .confirmationDialog("Sair da conta neste iPhone?", isPresented: $confirmSignOut, titleVisibility: .visible) {
                Button("Sair", role: .destructive) { dismiss(); model.signOut() }
            } message: { Text("Seus Bots continuam trabalhando no Mac.") }
            .task {
                email = await model.account?.email()
                model.loadLocalExecution()
                if model.isAccessAdmin { await model.refreshAccess() }
                let uid = Microphone.chosenUID
                micName = Microphone.inputs().first { $0.uid == uid }?.name ?? "Automático"
            }
        }
    }

    /// Avisos: "Ligados" only when all three are, else how many ("2 de 3").
    private var noticesLabel: String {
        let n = [Notifier.doneAlerts, Notifier.needAlerts, Notifier.botTalkAlerts].filter { $0 }.count
        return n == 3 ? "Ligados" : n == 0 ? "Desligados" : "\(n) de 3"
    }
    private var modeLabel: String { AppModel.localExecutionModes.first { $0.id == model.localExecution }?.label ?? "Sempre perguntar" }

    private var waitingNames: String {
        let names = pending.prefix(2).map { r in r.name?.isEmpty == false ? r.name! : (r.email ?? "Alguém") }
        let who = names.count == 2 ? "\(names[0]) e \(names[1])" : (names.first ?? "")
        return pending.count > 2 ? "\(who) e mais \(pending.count - 2) esperam você" : "\(who) \(pending.count == 1 ? "espera" : "esperam") você"
    }
}

/// Avançado (Alex, 12/11): what the hub no longer shows, all here, nothing removed. The switch on top is the old
/// "Modo avançado": the extra options in O que podem fazer and in the Bots' profiles.
private struct AdvancedPage: View {
    @Environment(AppModel.self) private var model
    @Binding var micName: String
    @AppStorage(AppModel.advancedKey) private var advanced = false
    @AppStorage(Haptics.key) private var hapticsOn = true
    @AppStorage(ShakeReport.key) private var shakeToReport = true
    @State private var saved = SavedFlash()
    private var pending: [AccessRequest] { model.accessRequests.filter { $0.status == "pending" } }
    private var userSkills: Int { model.skills.values.filter { $0.connectorId == nil }.count }
    private var botTint: SettingsTint { model.primaryBot.map { .bot($0.avatarSeed) } ?? .accent }
    /// As on the Mac: only for the accounts the admin turned it on for, and the admin's own; whoever has it on keeps the switch.
    private var cloudAllowed: Bool { model.features.contains("nuvem") || model.cloudStandby || model.isAccessAdmin }

    var body: some View {
        SettingsScroll {
            SettingsGroup("") {
                SettingsRow("Opções técnicas", help: "Mostra regras e Permitir tudo em O que podem fazer, e as opções a mais nos perfis dos Bots. Nada é apagado.") {
                    SettingsSwitch("Opções técnicas", isOn: $advanced)
                }
            }
            SettingsGroup("Bots", inset: SettingsMetrics.textInset) {
                SettingsLink("Habilidades", symbol: "sparkles", tint: botTint, value: "\(userSkills)") { SkillsPage() }
                SettingsLink("Chaves de serviços", symbol: "key.fill", tint: botTint) { KeysPage() }
            }
            SettingsGroup("Este iPhone", inset: SettingsMetrics.textInset) {
                SettingsLink("Microfone", symbol: "mic.fill", tint: .orange, value: micName) { MicrophonePage(name: $micName) }
                SettingsLink("Retorno tátil", symbol: "hand.tap.fill", tint: .accent, value: hapticsOn ? "Ligado" : "Desligado") { HapticsPage() }
                SettingsLink("Perguntar sobre a tela", symbol: "text.viewfinder", tint: .accent) { ScreenQuestionPage() }
                HStack(spacing: Space.md) {
                    SettingsIcon("iphone.radiowaves.left.and.right", tint: SettingsTint.graphite.color, size: SettingsMetrics.tile)
                    Text("Agitar para relatar um problema").textStyle(.body).foregroundStyle(Color.text)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    SettingsSwitch("Agitar para relatar um problema", isOn: $shakeToReport)
                }
                .padding(.horizontal, SettingsMetrics.inset).frame(minHeight: SettingsMetrics.row)
            }
            SettingsGroup(model.cloudStandby ? "Onde rodam · na nuvem" : "Onde rodam", inset: SettingsMetrics.textInset) {
                if cloudAllowed {
                    HStack(spacing: Space.md) {
                        SettingsIcon("cloud.fill", tint: SettingsTint.graphite.color, size: SettingsMetrics.tile)
                        HStack(spacing: Space.xs) {
                            Text("Bots na nuvem").textStyle(.body).foregroundStyle(Color.text)
                            HelpButton("Seguem trabalhando com o Mac desligado.")
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        SettingsSwitch("Bots na nuvem", isOn: Binding(get: { model.cloudStandby }, set: { model.setCloudStandby($0) }))
                    }
                    .padding(.horizontal, SettingsMetrics.inset).frame(minHeight: SettingsMetrics.row)
                }
                // A newer version of an engine on the Mac: botd updates it from here too.
                ForEach(model.engineUpdates) { e in
                    HStack(spacing: Space.md) {
                        SettingsIcon("arrow.down.circle.fill", tint: SettingsTint.graphite.color, size: SettingsMetrics.tile)
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Atualizar o \(e.label)").textStyle(.body).foregroundStyle(Color.text)
                            Text("\(e.update?.current ?? "") → \(e.update?.latest ?? "")").textStyle(.small).foregroundStyle(Color.textMuted).monospacedDigit()
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Button("Agora não") { model.hideEngineUpdate(e) }.buttonStyle(.settingsLink)
                        Button(model.updatingEngines.contains(e.id) ? "Atualizando…" : "Atualizar") { model.updateEngine(e) }
                            .buttonStyle(.settingsLink).disabled(model.updatingEngines.contains(e.id))
                    }
                    .padding(.horizontal, SettingsMetrics.inset).frame(minHeight: SettingsMetrics.row)
                }
                SettingsLink("Uso", symbol: "chart.bar.fill", tint: .graphite, value: UsageTotals.money(model.usage(of: nil, since: AppModel.usageWeek).costMicro)) { UsagePage() }
            }
            SettingsGroup("Conta", inset: SettingsMetrics.textInset) {
                SettingsLink("Privacidade", symbol: "lock.fill", tint: .green, value: DirectServer.current?.localWrites == true ? "No Mac" : model.encryption == .on ? "Criptografada" : "Sem criptografia") { PrivacyPage() }
                SettingsLink("Seus dados", symbol: "archivebox.fill", tint: .sky) { DataPage() }
                if let d = DirectServer.current {
                    Label(d.url.host ?? "Servidor próprio", systemImage: "server.rack").padding()
                } else { SettingsLink("Seu Mac", symbol: "desktopcomputer", tint: .graphite, value: MacLink.config != nil ? "Pareado" : "Não pareado") { PhonePairMacPage() } }
                if model.isAccessAdmin && pending.isEmpty {
                    SettingsLink("Pedidos de acesso", symbol: "person.badge.plus", tint: .graphite, value: "Nenhum") { AccessRequestsPage() }
                }
            }
        }
        .environment(\.savedFlash, saved)
        .navigationTitle("Avançado")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { SavedItem(saved: saved) }
    }

}

/// Ajuda: what's new, feedback and ideas (they were a group of the hub).
private struct HelpPage: View {
    var body: some View {
        SettingsScroll {
            SettingsGroup("", inset: SettingsMetrics.textInset) {
                SettingsLink("Histórico de versões", symbol: "clock.arrow.circlepath", tint: .graphite, value: WhatsNew.current) { ReleaseHistoryPage() }
                SettingsLink("Enviar feedback", symbol: "bubble.left.fill", tint: .graphite) { SuggestIdeaPage(kind: .feedback) }
                SettingsLink("Sugerir uma ideia", symbol: "lightbulb.fill", tint: .graphite) { SuggestIdeaPage() }
            }
        }
        .navigationTitle("Ajuda")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// The page under the kit's groups: the grey of design/settings, 24 between groups, 16 at the sides.
struct SettingsScroll<Content: View>: View {
    @ViewBuilder let content: () -> Content
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Space.xxl) { content() }
                .padding(.horizontal, Space.lg).padding(.top, Space.sm).padding(.bottom, Space.xxl)
        }
        .scrollContentBackground(.hidden)
        .background(Color.settingsPage)
    }
}

// MARK: Hub pieces

/// Whether the Bots are working on the Mac, and the one switch that stops them all (BotKitUI's PauseAllRow).
private struct StatusSection: View {
    @Environment(AppModel.self) private var model

    private var running: Int { model.runs.values.filter { $0.status == "running" }.count }
    private var queued: Int { model.runs.values.filter { $0.status == "queued" }.count }
    private var routinesToday: Int {
        model.routines.values.filter { r in r.enabled && r.nextRunAt.map { Calendar.current.isDateInToday($0) } == true }.count
    }

    private var title: String {
        // Bots na nuvem: they work there, not on a Mac (her iPhone said "no seu Mac" with the Mac off).
        let place = model.cloudStandby ? "na nuvem" : "no seu Mac"
        if model.health == nil { return model.cloudStandby ? "Conectando à nuvem…" : "Conectando ao seu Mac…" }
        if model.agentOffline { return "Agente desligado" }
        if model.botsPaused { return "Bots pausados" }
        return running > 0 ? "Bots trabalhando \(place)" : "Bots prontos \(place)"
    }
    private var detail: String {
        if model.agentOffline { return model.cloudStandby ? "A nuvem está acordando; os pedidos esperam na fila." : "Abra o Bots no Mac para ligar." }
        if model.botsPaused { return queued > 0 ? "\(count(queued, "mensagem", "mensagens")) \(queued == 1 ? "espera" : "esperam") você voltar" : "Nada novo começa até você voltar." }
        let parts = [running > 0 ? "\(count(running, "tarefa", "tarefas")) agora" : "Nenhuma tarefa agora",
                     routinesToday > 0 ? "\(count(routinesToday, "rotina", "rotinas")) hoje" : nil]
        return parts.compactMap { $0 }.joined(separator: " · ")
    }
    private var tone: PauseAllRow.Tone {
        if model.health == nil { return .connecting }
        if model.agentOffline { return .offline }
        return model.botsPaused ? .paused : running > 0 ? .working : .ready
    }

    var body: some View {
        PauseAllRow(title: title, detail: detail, tone: tone, cloud: model.cloudStandby,
                    paused: Binding(get: { model.botsPaused }, set: { model.setBotsPaused($0) }))
    }

    private func count(_ n: Int, _ one: String, _ many: String) -> String { "\(n) \(n == 1 ? one : many)" }
}

/// The "Salvo" flash in a settings page's bar, on the trailing side. No glass behind it on iOS 26: it's invisible until
/// something is saved, and the bar drew an empty capsule there (Alex, 14/11: "um botão bugado no lado direito").
struct SavedItem: ToolbarContent {
    let saved: SavedFlash
    var body: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarItem(placement: .topBarTrailing) { SavedBadge().environment(\.savedFlash, saved) }
                .sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: .topBarTrailing) { SavedBadge().environment(\.savedFlash, saved) }
        }
    }
}

/// A row that opens a page: the tile, the name, and what's set now. With a tint, the kit's coloured tile and row
/// (Ajustes, DIRECTION.md 16/10); without, the neutral tile the Bots' pages use inside their lists.
struct SettingsLink<Destination: View>: View {
    let title: String
    let symbol: String
    var tint: SettingsTint?
    var value: String?
    @ViewBuilder let destination: () -> Destination

    init(_ title: String, symbol: String, tint: SettingsTint? = nil, value: String? = nil, @ViewBuilder destination: @escaping () -> Destination) {
        self.title = title; self.symbol = symbol; self.tint = tint; self.value = value; self.destination = destination
    }

    var body: some View {
        if let tint {
            NavigationLink(destination: destination) { SettingsLinkLabel(title, symbol: symbol, tint: tint, value: value) }
                .buttonStyle(.settingsRow)
        } else {
            NavigationLink(destination: destination) {
                HStack(spacing: Space.md) {
                    RowIcon(symbol)
                    Text(title).foregroundStyle(Color.text).lineLimit(1)
                    Spacer(minLength: Space.sm)
                    if let value { Text(value).foregroundStyle(Color.textMuted).lineLimit(1) }
                }
            }
        }
    }
}

/// The 30pt tile in front of a settings row. Neutral on purpose: colour is kept for state.
struct RowIcon: View {
    let symbol: String
    var fill: Color = Color.surface2
    var ink: Color = Color.text
    init(_ symbol: String, fill: Color = Color.surface2, ink: Color = Color.text) { self.symbol = symbol; self.fill = fill; self.ink = ink }
    /// Grows with the row's text (30 and 15 at the default size): beside large text it was a speck.
    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 30
    @ScaledMetric(relativeTo: .body) private var glyph: CGFloat = 15
    var body: some View {
        Image(systemName: symbol).font(.system(size: glyph, weight: .semibold)).foregroundStyle(ink)
            .frame(width: side, height: side)
            .background(fill, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            .accessibilityHidden(true)
    }
}

struct Chevron: View {
    var body: some View {
        Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.textSubtle)
    }
}

extension Color {
    /// The card behind each group: white on the light grey page, raised grey on the dark one.
    static let rowBackground = Color.settingsCard   // the same card as BotKitUI's SettingsGroup
    /// The page under the groups.
    static let settingsPage = Color.adaptive(light: (242, 242, 242), dark: (16, 16, 16))
}

extension View {
    /// Grouped cards on a page colour that shows them in both themes.
    func settingsPage() -> some View {
        listStyle(.insetGrouped)
            // The font you picked, in every row too (the rows' plain Text used the system's: Alex, 20/10).
            .textStyle(.body)
            .scrollContentBackground(.hidden)
            .background(Color.settingsPage)
            .listRowBackground(Color.rowBackground)
            .environment(\.defaultMinListRowHeight, 52)
    }
}

// MARK: Pages

/// Comandos no Mac: the four modes as choices, each saying what it does.
struct CommandsPage: View {
    @Environment(AppModel.self) private var model
    @AppStorage(AppModel.advancedKey) private var advanced = false
    /// The choice's circle grows with its label (22 at the default size).
    @ScaledMetric(relativeTo: .body) private var radio: CGFloat = 22
    @State private var saved = SavedFlash()
    var body: some View {
        SettingsScroll {
            // Fewer cards for what you said with your own words (Iago, tela 3); the rest still asks. Each row's ⓘ
            // says what turning it on does (Alex, 12/11: help in place of the footers).
            SettingsGroup("Mensagens e posts") {
                SettingsRow("O que você mandar sai na hora", help: "Mensagem, e-mail e post para quem você disse, com 10 segundos para desfazer.") {
                    SettingsSwitch("O que você mandar sai na hora", isOn: Binding(get: { model.directOrders }, set: { model.setDirectOrders($0) }))
                }
                SettingsRow("Os Bots agem sozinhos", help: "Rotinas e respostas que ninguém pediu, sem pedir seu ok antes.") {
                    SettingsSwitch("Os Bots agem sozinhos", isOn: Binding(get: { !model.askOwn }, set: { model.setAskOwn(!$0) }))
                }
                SettingsNote("E-mail, pagamentos e apagar coisas sempre pedem seu ok.", symbol: "lock")
            }
            SettingsGroup("Ofertas do dia") {
                SettingsRow("O Bot principal oferece tarefas", help: AppModel.proactiveDetail) {
                    SettingsSwitch("O Bot principal oferece tarefas", isOn: Binding(get: { model.proactive }, set: { model.setProactive($0) }))
                }
            }
            SettingsGroup("Comandos no Mac", help: advanced ? "As pastas liberadas aparecem em Suas regras. Para liberar uma nova, use o app do Mac."
                                                           : "Regras, pastas e Permitir tudo ficam no app do Mac.") {
                ForEach(AppModel.localExecutionModes.filter { advanced || $0.id == "always_ask" || $0.id == "auto_review" || $0.id == model.localExecution }, id: \.id) { m in
                    Button {
                        // Everything without asking is asked once, here (a stray tap used to turn it on).
                        model.requestLocalExecution(m.id)
                    } label: {
                        HStack(alignment: .top, spacing: Space.md) {
                            Image(systemName: model.localExecution == m.id ? "checkmark.circle.fill" : "circle")
                                .font(.system(size: radio)).foregroundStyle(model.localExecution == m.id ? Color.accent : Color.textSubtle)
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: Space.xs) {
                                    Text(m.label).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                                    if m.id == "always_ask" {
                                        Text("Padrão").textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.accent)
                                            .padding(.horizontal, 6).padding(.vertical, 1)
                                            .background(Color.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: Radius.sm))
                                    }
                                }
                                Text(Self.detail(m.id)).textStyle(.small).foregroundStyle(Color.textMuted)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .padding(.horizontal, SettingsMetrics.inset).padding(.vertical, Space.md)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.settingsRow)
                    .accessibilityAddTraits(model.localExecution == m.id ? .isSelected : [])
                }
            }
            .savesSetting(on: model.localExecution)
            if advanced {
                SettingsGroup("") {
                    NavigationLink { RulesPage() } label: { SettingsLinkLabel("Suas regras", value: "\(RulesPage.count(model.reviewRules))") }
                        .buttonStyle(.settingsRow)
                }
            }
        }
        .environment(\.savedFlash, saved)
        .toolbar { SavedItem(saved: saved) }
        .confirmationDialog("Permitir tudo no Mac?", isPresented: Binding(get: { model.confirmAllowAll }, set: { model.confirmAllowAll = $0 }), titleVisibility: .visible) {
            Button("Permitir tudo", role: .destructive) { model.setLocalExecution("allow_all") }
        } message: { Text(AppModel.localExecutionDetail("allow_all")) }
        .barTitle("O que podem fazer")
        .task { model.loadLocalExecution() }
    }

    /// Shorter than the Mac's line: one or two lines on the phone.
    static func detail(_ mode: String) -> String {
        switch mode {
        case "auto_review": "Ele só olha sem perguntar. Para mudar algo, pede seu ok."
        case "allow_all": "Roda sem perguntar nada. Só bloqueia o que pode estragar o Mac."
        case "off": "Nada roda no seu Mac. Os Bots usam só o computador deles."
        default: "Cada comando espera seu ok."
        }
    }
}

/// O que sabem de você: teach every Bot at once, then each Bot's memories, swipe to edit or delete.
private struct MemoriesPage: View {
    @Environment(AppModel.self) private var model
    @State private var newFact = ""
    @State private var editing: Memory?
    @State private var editText = ""
    @State private var deleting: Memory?
    /// Picking several (Selecionar): Todas and Apagar, with the pile and Desfazer (Bento's spec, 22/10).
    @State private var bulk = BulkSelection<String>()

    private var byBot: [(Bot, [Memory])] {
        Dictionary(grouping: model.memories.values.filter { $0.kind != "summary" && !bulk.pending.contains($0.id) }, by: \.botId)
            .compactMap { id, list in model.bots[id].map { ($0, list.sorted { $0.createdAt < $1.createdAt }) } }
            .sorted { ($0.0.id == model.primaryBot?.id ? 0 : 1, $0.0.name) < ($1.0.id == model.primaryBot?.id ? 0 : 1, $1.0.name) }
    }

    var body: some View {
        List {
            Section {
                HStack(spacing: Space.sm) {
                    TextField("Ex.: respostas curtas", text: $newFact).onSubmit(teach).submitLabel(.done)
                    Button("Ensinar", action: teach)
                        .buttonStyle(BotButtonStyle(.primary, size: .sm))
                        .disabled(newFact.trimmingCharacters(in: .whitespaces).isEmpty || model.primaryBot == nil)
                }
            }
            if byBot.isEmpty {
                Section { EmptyState("Nenhuma memória ainda", line: "Os Bots ainda não guardaram nada sobre você.").listRowBackground(Color.clear) }
            }
            ForEach(byBot, id: \.0.id) { bot, list in
                Section {
                    ForEach(list) { m in
                        Text(m.text).foregroundStyle(Color.text)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .bulkRow(m.id, in: bulk, label: m.text)
                            .swipeActions(allowsFullSwipe: false) {
                                Button("Apagar", role: .destructive) { deleting = m }
                                Button("Editar") { editing = m; editText = m.text }.tint(Color.textSubtle)
                            }
                            .contextMenu {
                                Button("Editar", systemImage: "pencil") { editing = m; editText = m.text }
                                Button("Apagar", systemImage: "trash", role: .destructive) { deleting = m }
                            }
                    }
                } header: {
                    BotHeader(bot: bot, note: bot.id == model.primaryBot?.id ? "vale para todos os Bots" : bot.label)
                }
            }
        }
        .settingsPage()
        .barTitle("Memórias")
        .bulkPage(bulk, count: byBot.reduce(0) { $0 + $1.1.count }, actions: [
            BulkAction("Todas") { bulk.selectAll() },
            BulkAction("Apagar \(bulk.selected.count)", role: .destroy) { deleteSelected() },
        ])
        .onChange(of: byBot.flatMap { $0.1.map(\.id) }, initial: true) { _, ids in bulk.order = ids }
        .alert("Editar", isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } })) {
            TextField("", text: $editText)
            Button("Salvar") {
                if let m = editing { model.editMemory(m, text: editText) }
                editing = nil
            }
            Button("Cancelar", role: .cancel) { editing = nil }
        }
        .confirmationDialog("Apagar esta memória?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { m in
            Button("Apagar", role: .destructive) { model.deleteMemory(m.id) }
        } message: { m in Text("“\(m.text)”. \(model.bots[m.botId]?.name ?? "O Bot") deixa de saber disso.") }
    }

    private func deleteSelected() {
        let picked = byBot.flatMap(\.1).filter { bulk.isSelected($0.id) }
        bulk.delete(picked.map(\.id), label: picked.count == 1 ? "1 memória apagada" : "\(picked.count) memórias apagadas",
                    titles: picked.map(\.text)) { ids in await model.deleteMemories(ids) }
    }

    private func teach() {
        guard let main = model.primaryBot, !newFact.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        model.addMemory(main.id, kind: "preference", text: newFact)
        newFact = ""
    }
}

/// A section header with the Bot's mascot, its name and a note.
private struct BotHeader: View {
    let bot: Bot
    var note: String?
    var body: some View {
        HStack(spacing: Space.sm) {
            BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 26, photo: bot.avatarUrl)
            Text(bot.name).fontWeight(.semibold).foregroundStyle(Color.text)
            if let note, !note.isEmpty { Text("· \(note)").foregroundStyle(Color.textMuted).lineLimit(1) }
        }
        .textStyle(.small)
        .textCase(nil)
    }
}

/// Habilidades: the library every Bot uses, and each Bot's own (swipe to move into the library).
/// The API keys the Bots use, kept on the Mac (KeysSettings asks botd there).
private struct KeysPage: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Space.sm) {
                KeysSettings()
                    .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
                Text("Ficam só no seu Mac. Os Bots usam pelo nome, sem nunca ver o valor.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).padding(.horizontal, Space.xs)
            }
            .padding(Space.md)
        }
        .background(Color.bg)
        .barTitle("Chaves")
    }
}

/// Avisos (as on the Mac): when a Bot finishes, needs you, or Bots talk among themselves; then the iPhone's own switch.
private struct PhoneNoticesPage: View {
    @State private var done = Notifier.doneAlerts
    @State private var need = Notifier.needAlerts
    @State private var botTalk = Notifier.botTalkAlerts
    @State private var saved = SavedFlash()
    var body: some View {
        SettingsScroll {
            SettingsGroup("Me avise quando", inset: SettingsMetrics.textInset) {
                SettingsRow("Um Bot terminar", leading: tile("flag.checkered")) {
                    SettingsSwitch("Um Bot terminar", isOn: Binding(get: { done }, set: { done = $0; Notifier.doneAlerts = $0 }))
                }
                SettingsRow("Um Bot precisar de você", help: "Uma pergunta ou um pedido de ok.", leading: tile("questionmark.circle.fill")) {
                    SettingsSwitch("Um Bot precisar de você", isOn: Binding(get: { need }, set: { need = $0; Notifier.needAlerts = $0 }))
                }
                SettingsRow("Conversas entre Bots", help: "Avisa sem som.", leading: tile("bubble.left.and.bubble.right.fill")) {
                    SettingsSwitch("Conversas entre Bots", isOn: Binding(get: { botTalk }, set: { botTalk = $0; Notifier.botTalkAlerts = $0 }))
                }
            }
            SettingsGroup("Onde", inset: SettingsMetrics.textInset) {
                Button {
                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
                } label: {
                    HStack(spacing: Space.md) {
                        tile("bell.badge.fill")
                        Text("Notificações do iPhone").textStyle(.body).foregroundStyle(Color.text).frame(maxWidth: .infinity, alignment: .leading)
                        Image(systemName: "arrow.up.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.textSubtle)
                    }
                    .padding(.horizontal, SettingsMetrics.inset).frame(minHeight: SettingsMetrics.row).contentShape(Rectangle())
                }
                .buttonStyle(.settingsRow)
                .accessibilityHint("Abre os Ajustes do iPhone")
            }
        }
        .environment(\.savedFlash, saved)
        .toolbar { SavedItem(saved: saved) }
        .barTitle("Avisos")
    }

    /// Notices are red (DIRECTION.md, 16/10).
    private func tile(_ symbol: String) -> AnyView {
        AnyView(SettingsIcon(symbol, tint: SettingsTint.red.color, size: SettingsMetrics.tile))
    }
}

private struct SkillsPage: View {
    @Environment(AppModel.self) private var model
    @State private var deleting: Skill?
    /// Picking several (Selecionar): Exportar and Apagar, with the pile and Desfazer (Bento's spec, 22/10).
    @State private var bulk = BulkSelection<String>()
    var body: some View {
        let all = model.skills.values.filter { $0.connectorId == nil && !bulk.pending.contains($0.id) }.sorted { $0.slug < $1.slug }
        let library = all.filter { $0.botId == nil }
        let own = all.filter { $0.botId != nil }
        List {
            Section {
                if library.isEmpty { EmptyState("Biblioteca vazia", line: "Ponha aqui as habilidades que valem para todos os Bots.").listRowBackground(Color.clear) }
                ForEach(library) { sk in
                    row(sk, owner: nil).bulkRow(sk.id, in: bulk, label: "/\(model.slug(sk))")
                        .swipeActions(allowsFullSwipe: false) { Button("Apagar", role: .destructive) { deleting = sk } }
                }
            } header: { Text("Biblioteca") } footer: {
                Text("Todos os Bots usam. Nenhum Bot muda ou apaga.")
            }
            if !own.isEmpty {
                Section("De cada Bot") {
                    ForEach(own) { sk in
                        row(sk, owner: sk.botId.flatMap { model.bots[$0]?.name })
                            .bulkRow(sk.id, in: bulk, label: "/\(model.slug(sk))")
                            .swipeActions(allowsFullSwipe: false) {
                                Button("Apagar", role: .destructive) { deleting = sk }
                                Button("Pôr na biblioteca") { model.setSkillOwner(sk, nil) }.tint(Color.accent)
                            }
                    }
                }
            }
        }
        .settingsPage()
        .barTitle("Habilidades")
        .bulkPage(bulk, count: all.count, actions: [
            BulkAction("Exportar") { export(library + own) },
            BulkAction("Apagar \(bulk.selected.count)", role: .destroy) { deleteSelected(library + own) },
        ])
        .onChange(of: (library + own).map(\.id), initial: true) { _, ids in bulk.order = ids }
        .confirmationDialog("Apagar a habilidade /\(deleting.map { model.slug($0) } ?? "")?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { sk in
            Button("Apagar", role: .destructive) { model.deleteSkill(sk) }
        } message: { sk in Text("\(sk.name). Nenhum Bot vai saber mais fazer isso pelo /\(model.slug(sk)).") }
    }

    private func deleteSelected(_ all: [Skill]) {
        let picked = all.filter { bulk.isSelected($0.id) }
        bulk.delete(picked.map(\.id), label: picked.count == 1 ? "1 habilidade apagada" : "\(picked.count) habilidades apagadas",
                    titles: picked.map { "/\(model.slug($0))" }) { ids in await model.deleteSkills(ids) }
    }

    /// The picked ones in one .bots file, in the share sheet.
    private func export(_ all: [Skill]) {
        let picked = all.filter { bulk.isSelected($0.id) }
        guard let owner = picked.first?.botId ?? model.primaryBot?.id, let url = model.skillsFile(of: owner, picked) else { return }
        Platform.share(url)
        withAnimation(Motion.spring) { bulk.clear() }
    }

    private func row(_ sk: Skill, owner: String?) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("/\(model.slug(sk))").fontWeight(.semibold).foregroundStyle(Color.text)
            Text(owner.map { "\(sk.name) · \($0)" } ?? sk.name).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
        }
        .padding(.vertical, Space.xxs)
        .contextMenu {
            if owner != nil { Button("Pôr na biblioteca", systemImage: "books.vertical") { model.setSkillOwner(sk, nil) } }
            Button("Apagar", systemImage: "trash", role: .destructive) { deleting = sk }
        }
    }
}

/// Aparência: the theme as three pictures, the conversations' colour, and the list's options.
private struct AppearancePage: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        @Bindable var model = model
        List {
            Section {
                HStack(spacing: Space.md) {
                    ForEach(AppModel.Appearance.allCases, id: \.self) { a in
                        ThemeChoice(appearance: a, selected: model.appearance == a) { model.appearance = a }
                    }
                }
                .padding(.vertical, Space.sm)
            }
            Section {
                ForEach(ConversationLook.allCases) { look in
                    Button { model.conversationLook = look } label: {
                        HStack {
                            Text(look.label).foregroundStyle(Color.text)
                            Spacer()
                            Check(on: model.conversationLook == look)
                        }
                    }
                }
            } header: { Text("Canais") } footer: {
                Text("Em linhas, cada mensagem traz o rosto e o nome de quem fala. Em bolhas, as suas ficam à direita. A conversa com um Bot é sempre em bolhas.")
            }
            Section {
                Button { model.accentFromBot = true } label: {
                    HStack {
                        Text("Cor do Bot").foregroundStyle(Color.text)
                        Spacer()
                        BotHueStack()
                        Check(on: model.accentFromBot)
                    }
                }
                .accessibilityAddTraits(model.accentFromBot ? .isSelected : [])
                Button { model.accentFromBot = false } label: {
                    HStack {
                        Text("Azul").foregroundStyle(Color.text)
                        Spacer()
                        Circle().fill(Color.accent).frame(width: 26, height: 26)
                        Check(on: !model.accentFromBot)
                    }
                }
                .accessibilityAddTraits(model.accentFromBot ? [] : .isSelected)
            } header: { Text("Cor das conversas") } footer: {
                Text("Na conversa com um Bot, seus balões e os botões ficam na cor dele.")
            }
            Section {
                HStack(spacing: Space.sm) {
                    ForEach(BotTheme.allCases) { t in ThemeSwatch(theme: t, selected: model.theme == t) { model.theme = t }.frame(maxWidth: .infinity) }
                }
                .padding(.vertical, Space.xs)
            } header: { Text("Tema") } footer: { Text("O tom dos fundos e dos textos, no claro e no escuro.") }
            Section("Fonte") {
                ForEach(BotFont.allCases) { f in
                    Button { model.font = f } label: {
                        HStack {
                            Text(f.label).font(f.font(size: 17, weight: .regular)).foregroundStyle(Color.text)
                            Spacer()
                            Check(on: model.font == f)
                        }
                    }
                    .accessibilityAddTraits(model.font == f ? .isSelected : [])
                }
            }
            Section("Idioma") {
                HStack {
                    Text("Idioma do app").foregroundStyle(Color.text)
                    Spacer()
                    LanguagePicker()
                }
            }
            Section("Respostas") {
                Toggle(isOn: Binding(get: { model.directMode }, set: { model.setDirectMode($0) })) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Modo direto").foregroundStyle(Color.text)
                        Text("Só o resultado, sem contar cada passo. Gasta menos.").textStyle(.small).foregroundStyle(Color.textMuted)
                    }
                }
            }
            Section("Lista de conversas") {
                HStack {
                    Text("Ordem").foregroundStyle(Color.text)
                    Spacer()
                    SelectMenu(model.listOrder.label, selection: $model.listOrder) {
                        ForEach(AppModel.ListOrder.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                }
                Toggle(isOn: $model.showModelLogo) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Logo da IA").foregroundStyle(Color.text)
                        Text("Mostra qual IA cada Bot usa").textStyle(.small).foregroundStyle(Color.textMuted)
                    }
                }
            }
        }
        .settingsPage()
        .barTitle("Aparência")
    }

    private struct Check: View {
        let on: Bool
        var body: some View {
            Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.accent)
                .opacity(on ? 1 : 0).frame(width: 24)
                .accessibilityHidden(!on)
        }
    }
}

/// Three of your Bots, overlapping, so "Cor do Bot" reads as each Bot's own colour.
private struct BotHueStack: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        let bots = Array(model.myBots.filter { !$0.hidden }.sorted { $0.createdAt < $1.createdAt }.prefix(3))
        HStack(spacing: -7) {
            ForEach(bots) { b in
                BotAvatar(name: b.name, seed: b.avatarSeed, size: 24)
                    .padding(2).background(Circle().fill(Color.rowBackground))
            }
        }
        .accessibilityHidden(true)
    }
}

/// One theme as a little picture of the app in it.
private struct ThemeChoice: View {
    let appearance: AppModel.Appearance
    let selected: Bool
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            VStack(spacing: Space.sm) {
                picture
                    .aspectRatio(0.62, contentMode: .fit)
                    .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(selected ? Color.accent : Color.border, lineWidth: selected ? 3 : 1))
                Text(appearance == .system ? "Sistema" : appearance.label.capitalized)
                    .textStyle(.small).fontWeight(selected ? .semibold : .regular)
                    .foregroundStyle(selected ? Color.accent : Color.text)
            }
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    @ViewBuilder private var picture: some View {
        switch appearance {
        case .light: mini(dark: false)
        case .dark: mini(dark: true)
        case .system: HStack(spacing: 0) { mini(dark: false); mini(dark: true) }
        }
    }

    private func mini(dark: Bool) -> some View {
        let ground = dark ? Color(white: 0.086) : Color.white
        let bubble = dark ? Color(white: 0.165) : Color(white: 0.92)
        return GeometryReader { g in
            VStack(alignment: .leading, spacing: g.size.height * 0.07) {
                Capsule().fill(bubble).frame(width: g.size.width * 0.6, height: g.size.height * 0.09)
                Capsule().fill(Color.bubbleUser).frame(width: g.size.width * 0.55, height: g.size.height * 0.09)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                Capsule().fill(bubble).frame(width: g.size.width * 0.45, height: g.size.height * 0.09)
            }
            .padding(g.size.width * 0.12)
            .padding(.top, g.size.height * 0.04)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(ground)
        }
    }
}

/// Microfone: automatic, or one of the inputs connected now.
private struct MicrophonePage: View {
    @Binding var name: String
    @State private var mics: [Microphone.Input] = []
    @State private var choice = Microphone.chosenUID ?? ""
    var body: some View {
        List {
            Section {
                Picker("Microfone", selection: Binding(get: { choice }, set: { uid in
                    choice = uid
                    Microphone.chosenUID = uid.isEmpty ? nil : uid
                    name = mics.first { $0.uid == uid }?.name ?? "Automático"
                })) {
                    Text("Automático").tag("")
                    ForEach(mics, id: \.uid) { Text($0.name).tag($0.uid) }
                }
                .pickerStyle(.inline)
                .labelsHidden()
            } footer: {
                Text("Para ditar mensagens e para as chamadas com os Bots. Fones conectados aparecem aqui.")
            }
        }
        .settingsPage()
        .barTitle("Microfone")
        .task { mics = Microphone.inputs() }
    }
}

/// Privacidade: end-to-end encryption.
private struct PrivacyPage: View {
    var body: some View {
        List {
            Section { EncryptionSettings().padding(.vertical, Space.xs) }
            Section("Diagnóstico") {
                CrashReportsToggle().padding(.vertical, Space.xs)
                ShareCityToggle().padding(.vertical, Space.xs)
            }
        }
            .settingsPage()
            .barTitle("Privacidade")
    }
}

/// Pedidos de acesso: approve or refuse who asked for an account.
private struct AccessRequestsPage: View {
    var body: some View {
        List {
            Section {
                AccessRequestsList().padding(.vertical, Space.xs)
            } footer: { Text("Quem cria uma conta só usa o Bots depois que você aprovar.") }
        }
        .settingsPage()
        .barTitle("Pedidos de acesso")
    }
}

/// Seus dados: everything in one .zip.
private struct DataPage: View {
    @Environment(AppModel.self) private var model
    @State private var exporting = false
    @State private var exported: URL?

    var body: some View {
        List {
            Section {
                if let exported {
                    ShareLink(item: exported) { Label("Compartilhar \(exported.lastPathComponent)", systemImage: "square.and.arrow.up") }
                } else {
                    Button { exportAll() } label: {
                        HStack {
                            Text(exporting ? "Exportando…" : "Exportar tudo")
                            if exporting { Spacer(); ProgressView() }
                        }
                    }
                    .disabled(exporting)
                }
            } footer: {
                Text("Todas as conversas em Markdown, seus Bots (função, memórias, habilidades, rotinas) e os arquivos da nuvem, num .zip.")
            }
        }
        .settingsPage()
        .barTitle("Seus dados")
    }

    /// Builds the folder, then zips it (the system zips a folder when it's read "for uploading").
    private func exportAll() {
        exporting = true
        Task {
            defer { exporting = false }
            let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("export-\(UUID().uuidString)")
            do {
                try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
                let folder = try await model.exportAll(into: tmp)
                var zip: URL?, failure: NSError?
                NSFileCoordinator().coordinate(readingItemAt: folder, options: .forUploading, error: &failure) { url in
                    let dest = FileManager.default.temporaryDirectory.appendingPathComponent(folder.lastPathComponent + ".zip")
                    try? FileManager.default.removeItem(at: dest)
                    if (try? FileManager.default.copyItem(at: url, to: dest)) != nil { zip = dest }
                }
                try? FileManager.default.removeItem(at: tmp)
                if let zip { exported = zip } else { model.lastError = failure?.localizedDescription ?? "Não deu para criar o arquivo." }
            } catch { model.lastError = error.localizedDescription }
        }
    }
}

/// The bottom of Ajustes, like "Sobre o Bots" on the Mac: the icon, the name, the version.
private struct AboutFooter: View {
    private var version: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?" }
    var body: some View {
        VStack(spacing: Space.xs) {
            Image("AboutLogo").resizable().frame(width: 64, height: 64)
                .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                .accessibilityHidden(true)
            Text("Bots").textStyle(.callout).foregroundStyle(Color.text)
            Text("Versão \(DevChannel.label(version))").textStyle(.body).foregroundStyle(Color.textMuted)
            Text("© 2026 Pedro Alencar").textStyle(.caption).foregroundStyle(Color.textSubtle).padding(.top, Space.xs)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Space.lg)
        .accessibilityElement(children: .combine)
    }
}

// MARK: Rules

/// The rules the "Decidir por mim" mode follows: yours in words (one per line, "Perguntar antes: …"
/// or "Pode sem perguntar: …"), and the command prefixes that always ask or always run. Swipe to
/// remove; Nova regra adds one. Opened from Comandos no Mac and from an approval card.
struct RulesPage: View {
    @Environment(AppModel.self) private var model
    @State private var adding = false
    /// A rule about to go, asked first (one that always asked, gone, lets things through).
    @State private var removing: Removal?
    struct Removal: Identifiable { let id = UUID(); let rule: String; let detail: String; let apply: () -> Void }
    /// Picking several rules of any group (Selecionar): Todas and Remover, with the pile and Desfazer (Bento's spec,
    /// 22/10). Ids say the group: "w|" in words, "a|" always ask, "l|" run without asking.
    @State private var bulk = BulkSelection<String>()

    static func lines(_ policy: String?) -> [String] {
        (policy ?? "").split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
            .map { $0.hasPrefix("- ") ? String($0.dropFirst(2)) : $0 }.filter { !$0.isEmpty }
    }
    static func count(_ r: ReviewRules) -> Int { lines(r.policy).count + r.ask.count + r.allow.count }

    var body: some View {
        let words = Self.lines(model.reviewRules.policy).filter { !bulk.pending.contains("w|" + $0) }
        let ask = model.reviewRules.ask.filter { !bulk.pending.contains("a|" + $0) }
        let allow = model.reviewRules.allow.filter { !bulk.pending.contains("l|" + $0) }
        let ids = words.map { "w|" + $0 } + ask.map { "a|" + $0 } + allow.map { "l|" + $0 }
        List {
            Section {
                if words.isEmpty { EmptyState("Nenhuma regra ainda", line: "Diga em palavras o que os Bots podem fazer sem te perguntar.").listRowBackground(Color.clear) }
                ForEach(Array(words.enumerated()), id: \.offset) { i, line in
                    Text(line).foregroundStyle(Color.text).frame(maxWidth: .infinity, alignment: .leading)
                        .bulkRow("w|" + line, in: bulk, label: line)
                        .swipeActions(allowsFullSwipe: false) { Button("Apagar", role: .destructive) { removing = Removal(rule: line, detail: "Os Bots deixam de seguir esta regra.") { remove(line) } } }
                }
                Button { adding = true } label: { Label("Nova regra", systemImage: "plus").foregroundStyle(Color.link) }
            } header: { Text("Em palavras") } footer: {
                Text(model.localExecution == "auto_review" ? "Quando nenhuma regra de comando decide, os Bots seguem estas." : "Valem quando Comandos no Mac está em Decidir por mim.")
            }
            if !ask.isEmpty {
                Section("Sempre perguntam") {
                    ForEach(ask, id: \.self) { r in
                        Text(r).font(.system(.body, design: .monospaced)).foregroundStyle(Color.text).frame(maxWidth: .infinity, alignment: .leading)
                            .bulkRow("a|" + r, in: bulk, label: r)
                            .swipeActions(allowsFullSwipe: false) {
                                Button("Apagar", role: .destructive) {
                                    removing = Removal(rule: r, detail: "Comandos que começam assim não vão mais parar para perguntar, a não ser que outra regra peça.") {
                                        var x = model.reviewRules; x.ask.removeAll { $0 == r }; model.setReviewRules(x)
                                    }
                                }
                            }
                    }
                }
            }
            if !allow.isEmpty {
                Section("Rodam sem perguntar") {
                    ForEach(allow, id: \.self) { r in
                        Text(r).font(.system(.body, design: .monospaced)).foregroundStyle(Color.text).frame(maxWidth: .infinity, alignment: .leading)
                            .bulkRow("l|" + r, in: bulk, label: r)
                            .swipeActions(allowsFullSwipe: false) {
                                // Taking a permission away makes things safer: no question.
                                Button("Tirar", role: .destructive) { var x = model.reviewRules; x.allow.removeAll { $0 == r }; model.setReviewRules(x) }
                            }
                    }
                }
            }
            // "Sempre permitir" on a card: per Bot, and the released folders.
            let perBot = (model.reviewRules.perBot ?? [:]).filter { !$0.value.isEmpty }
                .sorted { (model.bots[$0.key]?.name ?? "") < (model.bots[$1.key]?.name ?? "") }
            // One block per Bot, its mascot and how many, each rule on a line without the "cd" in front: as on the Mac (Alex, 23/10).
            ForEach(perBot, id: \.key) { botId, rules in
                Section {
                    ForEach(rules, id: \.self) { r in
                        let p = AppModel.ruleParts(r)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(p.command).font(.system(.callout, design: .monospaced)).foregroundStyle(Color.text).lineLimit(2).truncationMode(.middle)
                            Text([p.tag, p.folder.map { "em \($0)" }].compactMap { $0 }.joined(separator: " · ")).textStyle(.caption).foregroundStyle(Color.textMuted)
                        }
                            .swipeActions(allowsFullSwipe: false) {
                                Button("Tirar", role: .destructive) {
                                    var x = model.reviewRules
                                    x.perBot?[botId]?.removeAll { $0 == r }
                                    if x.perBot?[botId]?.isEmpty == true { x.perBot?[botId] = nil }
                                    model.setReviewRules(x)
                                }
                            }
                    }
                } header: {
                    HStack(spacing: Space.sm) {
                        if let b = model.bots[botId] { BotAvatar(name: b.name, seed: b.avatarSeed, size: 22, photo: b.avatarUrl, badge: false) }
                        Text(model.bots[botId]?.name ?? "Bot apagado").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text).textCase(nil)
                        Text(rules.count == 1 ? "1 regra" : "\(rules.count) regras").textStyle(.caption).foregroundStyle(Color.textMuted).textCase(nil)
                    }
                }
            }
            if let folders = model.reviewRules.folders, !folders.isEmpty {
                Section {
                    ForEach(folders, id: \.self) { f in
                        Text(f).font(.system(.callout, design: .monospaced)).foregroundStyle(Color.text).lineLimit(2).truncationMode(.middle)
                            .swipeActions(allowsFullSwipe: false) {
                                Button("Tirar", role: .destructive) { var x = model.reviewRules; x.folders?.removeAll { $0 == f }; model.setReviewRules(x) }
                            }
                    }
                } header: { Text("Pastas liberadas") } footer: {
                    Text("Todos os Bots leem e editam arquivos nelas sem perguntar.")
                }
            }
            if model.localExecution != "auto_review" {
                Section {
                    Button("Usar Decidir por mim") { model.setLocalExecution("auto_review") }
                }
            }
        }
        .settingsPage()
        .barTitle("Regras")
        .bulkPage(bulk, count: ids.count, actions: [
            BulkAction("Todas") { bulk.selectAll() },
            BulkAction("Remover \(bulk.selected.count)", role: .destroy) { removeSelected() },
        ])
        .onChange(of: ids, initial: true) { _, list in bulk.order = list }
        .task { model.loadLocalExecution() }
        .sheet(isPresented: $adding) { NewRuleSheet() }
        .confirmationDialog("Apagar esta regra?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { r in
            Button("Apagar", role: .destructive) { r.apply() }
        } message: { r in Text("“\(r.rule)”. \(r.detail)") }
    }

    /// A rule as it reads: "exact:git push" → the command; "tool:mcp__x__send" → the action.
    static func shown(_ rule: String) -> String {
        if rule.hasPrefix("exact:") { return String(rule.dropFirst(6)) }
        if rule.hasPrefix("like:") { return "como: " + String(rule.dropFirst(5)) }
        if rule.hasPrefix("tool:") { return String(rule.dropFirst(5)) }
        return "começa com: " + rule
    }

    /// By its text, as it is now (the list may have changed since the swipe: an edit from the Mac).
    /// Out of the page now; the rules are saved without them when the notice goes (as they are then).
    private func removeSelected() {
        let picked = bulk.order.filter(bulk.isSelected)
        bulk.delete(picked, label: picked.count == 1 ? "1 regra removida" : "\(picked.count) regras removidas",
                    titles: picked.map { String($0.dropFirst(2)) }) { ids in
            let gone = Set(ids)
            var r = model.reviewRules
            r.policy = Self.lines(r.policy).filter { !gone.contains("w|" + $0) }.map { "- \($0)" }.joined(separator: "\n")
            r.ask.removeAll { gone.contains("a|" + $0) }
            r.allow.removeAll { gone.contains("l|" + $0) }
            model.setReviewRules(r)
            return []
        }
    }

    private func remove(_ line: String) {
        var l = Self.lines(model.reviewRules.policy)
        guard let index = l.firstIndex(of: line) else { return }
        l.remove(at: index)
        var r = model.reviewRules
        r.policy = l.map { "- \($0)" }.joined(separator: "\n")
        model.setReviewRules(r)
    }
}

/// Nova regra: "Quando o Bot quiser…", and whether it may do it alone or asks you first.
struct NewRuleSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var what = ""
    @State private var ask = true
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            List {
                Section {
                    TextField("Ex.: responder e-mails por mim", text: $what, axis: .vertical).lineLimit(1...4).focused($focused)
                } header: { Text("Quando o Bot quiser") }
                Section("Ele deve") {
                    choice("Fazer sozinho", on: !ask) { ask = false }
                    choice("Perguntar antes", on: ask) { ask = true }
                }
                Section {
                    Button { add() } label: { Text("Adicionar regra").frame(maxWidth: .infinity) }
                        .buttonStyle(BotButtonStyle(.primary, size: .lg))
                        .disabled(what.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                }
            }
            .settingsPage()
            .navigationTitle("Nova regra").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } } }
            .onAppear { focused = true }
        }
        .presentationDetents([.medium, .large])
    }

    private func choice(_ title: String, on: Bool, _ pick: @escaping () -> Void) -> some View {
        Button(action: pick) {
            HStack {
                Text(title).foregroundStyle(Color.text)
                Spacer()
                if on { Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Color.accent) }
            }
        }
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func add() {
        let text = what.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: " ")
        guard !text.isEmpty else { return }
        var r = model.reviewRules
        let lines = RulesPage.lines(r.policy) + ["\(ask ? "Perguntar antes" : "Pode sem perguntar"): \(text)"]
        r.policy = lines.map { "- \($0)" }.joined(separator: "\n")
        model.setReviewRules(r)
        dismiss()
    }
}

/// Retorno tátil: a light tap when you press a button, swipe a row or get an answer.
/// What each Bot spent today and in the last 7 days (Usage.swift), most first.
private struct UsagePage: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        List {
            Section {
                LabeledContent("Hoje", value: model.usage(of: nil, since: AppModel.usageToday).label)
                LabeledContent("Últimos 7 dias", value: model.usage(of: nil, since: AppModel.usageWeek).label)
            } header: { Text("Todos os Bots") }
            Section {
                if let why = model.usageFailure { ErrorState("Não deu para carregar o uso", line: why) { model.loadUsage(force: true) } }
                else if model.usageLoading { LoadingRows(2, avatar: false) }
                else if model.usageByBot.isEmpty { EmptyState("Nada medido ainda", line: "O que cada Bot gastar aparece aqui.", compact: true) }
                ForEach(model.usageByBot, id: \.botId) { u in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(model.bots[u.botId]?.name ?? "Bot apagado").foregroundStyle(Color.text)
                        Text("7 dias: \(u.week.label)").textStyle(.small).foregroundStyle(Color.textMuted)
                        Text("Hoje: \(u.today.label)").textStyle(.small).foregroundStyle(Color.textSubtle)
                    }
                }
            } header: { Text("Por Bot") } footer: { Text(usageNote) }
        }
        .settingsPage()
        .barTitle("Uso")
        .task { model.loadUsage(force: true) }
        // loadUsage returns at once: the spinner snapped back before it could be seen (review, 09/11). Half a second
        // at least, and while the first load is out, up to about 8 s.
        .refreshable {
            model.loadUsage(force: true)
            try? await Task.sleep(for: .milliseconds(500))
            let deadline = Date().addingTimeInterval(7.5)
            while model.usageLoading, Date() < deadline, !Task.isCancelled { try? await Task.sleep(for: .milliseconds(100)) }
        }
    }
}

private struct HapticsPage: View {
    @AppStorage(Haptics.key) private var on = true
    var body: some View {
        List {
            Section {
                Toggle("Retorno tátil", isOn: Binding(get: { on }, set: { on = $0; if $0 { Haptics.light() } }))
            } footer: { Text("Sinta um toque leve ao enviar, quando um Bot responde, ao permitir ou negar e ao segurar uma mensagem.") }
        }
        .settingsPage()
        .barTitle("Retorno tátil")
    }
}

/// "Perguntar sobre a tela" (BotIntents.swift AskAboutScreenIntent), like Grok Bot's: only Atalhos can take a print of
/// another app, so the atalho is made once in Atalhos and put on the Action Button. A ready link wouldn't do: AltStore
/// and the other stores change the app's id on each iPhone, and the link's action would point to no app.
private struct ScreenQuestionPage: View {
    private let steps = [
        "No Atalhos, toque em + para criar um atalho novo.",
        "Adicione Capturar Tela.",
        "Adicione Ditar Texto.",
        "Adicione Perguntar sobre a tela, do Bots. O Print e a Pergunta já vêm dos dois de cima.",
        "Em Ajustes › Botão de Ação, escolha Atalho e esse atalho.",
    ]
    var body: some View {
        List {
            Section {
                ForEach(Array(steps.enumerated()), id: \.offset) { i, step in
                    HStack(alignment: .firstTextBaseline, spacing: Space.md) {
                        Text("\(i + 1)").font(.body.weight(.semibold)).monospacedDigit().foregroundStyle(Color.textMuted)
                        Text(step).foregroundStyle(Color.text)
                    }
                }
            } header: { Text("Montar uma vez") } footer: {
                Text("Em qualquer app, aperte o Botão de Ação e pergunte, como \"o que é isso?\". O seu Bot principal vê a tela e responde em uma ou duas frases, por cima do app. A conversa fica no chat dele.")
            }
            Section {
                Button("Abrir o Atalhos") { if let url = URL(string: "shortcuts://create-shortcut") { UIApplication.shared.open(url) } }
            }
        }
        .settingsPage()
        .barTitle("Perguntar sobre a tela")
    }
}

/// Every version with what it brought and fixed (Pessoa1, 20/10), the same as the Mac's Ajustes › Atualizações.
struct ReleaseHistoryPage: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        ScrollView {
            ReleaseHistory(isAdmin: model.isAccessAdmin).padding(Space.md)
        }
        .background(Color.bg)
        .navigationTitle("Histórico de versões")
        .navigationBarTitleDisplayMode(.inline)
    }
}


extension View {
    /// A page's title on the bar's own line, centred, beside OK or the back button, not a large title under the bar with an
    /// empty line above it (Alex, 14/11: "o nome poderia ficar alinhado com o OK").
    func barTitle(_ title: String) -> some View { modifier(BarTitle(title: title)) }
}

private struct BarTitle: ViewModifier {
    let title: String
    func body(content: Content) -> some View {
        // Centred in the bar, the system's own (Alex, 14/11: "ou deixa centralizado assim", Slack's Preferências).
        content.navigationTitle(title).navigationBarTitleDisplayMode(.inline)
    }
}


/// Closing a sheet: an ✕ on the left, the system's close button on iOS 26 (Alex, 14/11: "o OK vira um X", like Slack's
/// Preferências), where OK, Fechar or Pronto only dismissed.
struct CloseItem: ToolbarContent {
    let action: () -> Void
    init(_ action: @escaping () -> Void) { self.action = action }
    var body: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            if #available(iOS 26.0, *) {
                Button(role: .close, action: action)
            } else {
                Button(action: action) { Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)) }
                    .accessibilityLabel("Fechar")
            }
        }
    }
}
