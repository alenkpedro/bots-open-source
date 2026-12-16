// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

// Ajustes and the first use (Alex, 12/11): the one group, rows with ⓘ, "Salvo", Pausar todos, the coloured tiles,
// the step rail and the Preparar este Mac card. `swift run DesignGallery <dir> --ajustes`

/// A page of Ajustes on the Mac: the column with Pausar todos and Avançado, a page with "Salvo" by its title.
private struct MacSettingsMock: View {
    @State var paused = false
    @State var a = true
    @State var b = false
    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 1) {
                PauseAllRow(title: paused ? "Bots pausados" : "2 Bots trabalhando", detail: "", tone: paused ? .paused : .working,
                            paused: $paused, compact: true)
                    .padding(.bottom, Space.md)
                SideTab("Conta", symbol: "person.crop.circle", selected: false) {}
                SideTab("Aparência", symbol: "paintbrush", selected: true) {}
                SideTab("Avisos", symbol: "bell", selected: false) {}
                SideTab("O que podem fazer", symbol: "checkmark.shield", selected: false) {}
                SideTab("Pagamentos e logins", symbol: "wallet.pass", selected: false) {}
                SideTab("Memórias", symbol: "brain.head.profile", selected: false) {}
                HStack(spacing: Space.xs) {
                    Text("Avançado").textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.textSubtle)
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Color.textSubtle).rotationEffect(.degrees(90))
                }
                .padding(.leading, Space.sm).padding(.top, Space.md).padding(.bottom, 2)
                SideTab("Habilidades", symbol: "sparkles", selected: false) {}
                SideTab("Este Mac", symbol: "laptopcomputer", selected: false) {}
                SideTab("Computador dos Bots", symbol: "cloud", selected: false) {}
                Spacer()
            }
            .padding(Space.sm).padding(.top, Space.sm)
            .frame(width: 200).frame(maxHeight: .infinity)
            .background(Color.sidebar)
            Rectangle().fill(Color.border).frame(width: 1)
            VStack(alignment: .leading, spacing: Space.lg) {
                SettingsPageHeader("Aparência", lede: "Como o app fica na sua tela.")
                SettingsGroup("") {
                    SettingsRow("Claro ou escuro") { SegmentTabs([(0, "Claro"), (1, "Escuro"), (2, "Automático")], selection: .constant(2), compact: true).fixedSize() }
                    SettingsRow("Conversa", help: "Linhas, com o rosto e o nome de quem fala, ou bolhas.") {
                        SegmentTabs([(0, "Linhas"), (1, "Bolhas")], selection: .constant(0), compact: true).fixedSize()
                    }
                    SettingsRow("Uma aba sozinha", help: "Uma escolha só não vira faixa de abas.") {
                        SegmentTabs([(0, "Única")], selection: .constant(0), compact: true).fixedSize()
                    }
                    SettingsRow("Cor de destaque", help: "A cor dos botões e das suas mensagens.") { SettingsValueLabel("Cor do Bot") }
                }
                SettingsGroup("Conversas", help: "Valem para todas as conversas deste Mac.") {
                    SettingsRow("Respostas diretas", help: "Só o resultado, sem contar cada passo. Gasta menos.") { SettingsSwitch("Respostas diretas", isOn: $a) }
                    SettingsRow("Pedir ok para o que o Bot decidir sozinho em rotinas, respostas que ninguém pediu e mensagens para quem você não citou",
                                help: "Rotinas e respostas que ninguém pediu.") { SettingsSwitch("x", isOn: $b) }
                    SettingsRow("Ponto de restauração", detail: "Salvo há 2 dias") { Button("Salvar") {}.buttonStyle(.settingsLink) }
                    SettingsNote("E-mail, pagamentos e apagar coisas sempre pedem ok.", symbol: "lock")
                }
            }
            .padding(.horizontal, 40).padding(.top, 36).padding(.bottom, Space.xl)
            .frame(width: 640, alignment: .topLeading)
            .frame(maxHeight: .infinity, alignment: .top)
            .background(Color.settingsCanvas)
        }
        .frame(height: 620)
    }
}

/// The iPhone hub, at a given width (375 is the SE): profile, Pausar todos, the coloured tiles, Avançado.
private struct PhoneHubMock: View {
    let width: CGFloat
    var paused = false
    @State private var p = false
    var body: some View {
        VStack(alignment: .leading, spacing: Space.xxl) {
            HStack {
                Text("Ajustes").scaledFont(size: 34, weight: .bold).foregroundStyle(Color.text)
                SavedBadge()
                Spacer()
            }
            SettingsGroup("") {
                HStack(spacing: Space.md) {
                    Circle().fill(Color.surface2).frame(width: 44, height: 44).overlay(Text("PA").textStyle(.small).foregroundStyle(Color.textMuted))
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Alex de Alencar Albuquerque Cavalcanti").textStyle(.title).foregroundStyle(Color.text).lineLimit(1)
                        Text("voce@exemplo.com").textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.textSubtle)
                }
                .padding(.horizontal, SettingsMetrics.inset).padding(.vertical, Space.sm).frame(minHeight: 64)
            }
            SettingsGroup("") {
                PauseAllRow(title: paused ? "Bots pausados" : "Bots trabalhando no seu Mac",
                            detail: paused ? "3 mensagens esperam você voltar" : "2 tarefas agora · 4 rotinas hoje",
                            tone: paused ? .paused : .working, paused: .constant(paused))
            }
            SettingsGroup("", inset: SettingsMetrics.textInset) {
                SettingsLinkLabel("Aparência", symbol: "circle.lefthalf.filled", tint: .accent, value: "Sistema")
                SettingsLinkLabel("Avisos", symbol: "bell.fill", tint: .red, value: "2 de 3")
                SettingsLinkLabel("O que podem fazer", symbol: "checkmark.shield.fill", tint: .bot("m:0:3"), value: "Decidir por mim")
                SettingsLinkLabel("Pagamentos e logins", symbol: "wallet.pass.fill", tint: .sky)
                SettingsLinkLabel("Memórias", symbol: "brain.head.profile", tint: .bot("m:0:3"), value: "14")
            }
            SettingsGroup("", inset: SettingsMetrics.textInset) {
                SettingsLinkLabel("Avançado", symbol: "slider.horizontal.3", tint: .graphite)
                SettingsLinkLabel("Ajuda", symbol: "questionmark.circle.fill", tint: .graphite, value: "1.4.7")
            }
            SettingsGroup("Este iPhone", inset: SettingsMetrics.textInset) {
                SettingsLinkLabel("Microfone", symbol: "mic.fill", tint: .orange, value: "Microfone do AirPods Pro de Alex")
                SettingsLinkLabel("Privacidade", symbol: "lock.fill", tint: .green, value: "Criptografada")
                SettingsRow("Bots na nuvem", help: "Seguem trabalhando com o Mac desligado.",
                            leading: AnyView(SettingsIcon("cloud.fill", tint: SettingsTint.graphite.color, size: SettingsMetrics.tile))) {
                    SettingsSwitch("Bots na nuvem", isOn: $p)
                }
            }
        }
        .padding(.horizontal, Space.lg).padding(.vertical, Space.lg)
        .frame(width: width)
        .background(Color(nsColor: .clear))
    }
}

/// The first use: the rail beside a question, and across the top on the iPhone.
private struct FirstRunMock: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Space.xxl) {
            FirstRunFrame(steps: [
                StepRail.Step("welcome", title: "Conheça os Bots", answer: "Visto", state: .done),
                StepRail.Step("brain", title: "Sua IA", answer: "Claude Code com o plano Max de 20x", state: .done),
                StepRail.Step("notices", title: "Avisos", state: .now),
            ]) {
                VStack(spacing: 0) {
                    ZStack {
                        Color.accent.opacity(0.8)
                        HStack(spacing: Space.md) { Mascot(seed: "m:0:3", size: 80); Mascot(seed: "m:5:5", size: 60) }
                    }
                    .frame(height: 200)
                    VStack(spacing: Space.md) {
                        Text("Saiba quando um Bot precisar de você").scaledFont(size: 20, weight: .bold).foregroundStyle(Color.text).multilineTextAlignment(.center)
                        Text("Avisamos quando um Bot terminar, tiver uma pergunta ou pedir sua aprovação.").textStyle(.small).foregroundStyle(Color.textMuted)
                            .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                        Button { } label: { Text("Permitir avisos").frame(minWidth: 180) }.buttonStyle(BotButtonStyle(.primary, size: .md))
                        Text("Agora não").textStyle(.small).foregroundStyle(Color.textMuted)
                    }
                    .padding(Space.xl)
                }
                .frame(width: 500)
            }
            HStack(alignment: .top, spacing: Space.xxl) {
                StepRail([
                    StepRail.Step("welcome", title: "Conheça os Bots", answer: "Visto", state: .done),
                    StepRail.Step("notices", title: "Avisos", state: .now),
                ], horizontal: true).frame(width: 343)
                StepRail([
                    StepRail.Step("welcome", title: "Conheça os Bots", state: .now),
                    StepRail.Step("brain", title: "Sua IA", state: .next),
                    StepRail.Step("notices", title: "Avisos", state: .next),
                ]).frame(width: 200)
                StepRail([
                    StepRail.Step("welcome", title: "Conheça os Bots", answer: "Visto", state: .done),
                    StepRail.Step("brain", title: "Sua IA", answer: "Agora não", state: .done),
                    StepRail.Step("notices", title: "Avisos", answer: "Ligados", state: .done),
                ]).frame(width: 200)
            }
        }
    }
}

/// Preparar este Mac in the main Bot's chat.
private struct ChecklistMock: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            ChecklistCard(title: "Preparar este Mac", line: "Faltam 3 coisas para os Bots trabalharem bem aqui.", done: 2, total: 5,
                          onLater: {}, onAll: {}) {
                ChecklistRow(symbol: "power", title: "Agente", detail: "O programa que faz os Bots trabalharem neste Mac. Fica ligado em segundo plano.", done: false) {
                    Button("Instalar e ligar") {}.buttonStyle(BotButtonStyle(.primary, size: .sm))
                }
                ChecklistRow(symbol: "desktopcomputer", title: "Computador dos Bots", detail: "Baixando a imagem do Linux · 2 min", done: false) { ProgressView().controlSize(.small) }
                ChecklistRow(symbol: "waveform", title: "Voz", detail: "Para ligar para os Bots e ouvir as respostas.", done: false) {
                    Button("Instalar voz") {}.buttonStyle(BotButtonStyle(.secondary, size: .sm))
                }
            }
            ChecklistCard(title: "Preparar este Mac", line: "Falta 1 coisa para os Bots trabalharem bem aqui.", done: 4, total: 5, onLater: {}) {
                ChecklistRow(symbol: "bell.badge", title: "Notificações", detail: "Ligue em Ajustes do Sistema › Notificações › Bots.", done: false) {
                    Button("Conferir") {}.buttonStyle(BotButtonStyle(.primary, size: .sm))
                }
            }
        }
        .frame(width: 560)
    }
}

private struct SettingsSheet: View {
    let flash: SavedFlash
    var body: some View {
        VStack(alignment: .leading, spacing: 40) {
            MacSettingsMock()
                .clipShape(RoundedRectangle(cornerRadius: Radius.lg))
                .overlay(RoundedRectangle(cornerRadius: Radius.lg).stroke(Color.border))
            HStack(alignment: .top, spacing: 40) {
                PhoneHubMock(width: 393).background(Color.adaptive(light: (242, 242, 242), dark: (16, 16, 16)))
                PhoneHubMock(width: 320, paused: true).background(Color.adaptive(light: (242, 242, 242), dark: (16, 16, 16)))
                ChecklistMock()
            }
            FirstRunMock()
        }
        .padding(40)
        .background(Color.bg)
        .environment(\.savedFlash, flash)
    }
}

@MainActor func renderSettings(to dir: URL) {
    for dark in [true, false] {
        let flash = SavedFlash()
        flash.flash()
        let host = NSHostingView(rootView: SettingsSheet(flash: flash).environment(\.colorScheme, dark ? .dark : .light))
        host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let size = host.fittingSize
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = host
        host.frame = NSRect(origin: .zero, size: size)
        host.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.6))
        host.layoutSubtreeIfNeeded()
        guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { continue }
        host.cacheDisplay(in: host.bounds, to: rep)
        let name = dark ? "ajustes-dark.png" : "ajustes-light.png"
        try! rep.representation(using: .png, properties: [:])!.write(to: dir.appendingPathComponent(name))
        print("wrote", name)
    }
}
