// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

// The Bot's page (BotPage.swift) with sample data: a Bot with nothing, one with everything, one with long texts,
// at the panel's width and at its narrowest, light and dark.
//   swift run DesignGallery <dir> --pagina

private enum Sample {
    static let empty = BotOverview(name: "Lupa", howItWorks: [
        .init(id: "computer", symbol: "display", title: "Computador", value: "Livre"),
        .init(id: "brain", symbol: "cpu", title: "Cérebro", value: "Automático"),
        .init(id: "commands", symbol: "apple.terminal.fill", title: "Comandos no Mac", value: "Sempre perguntar"),
        .init(id: "apps", symbol: "square.grid.2x2.fill", title: "Apps conectados", value: "Nenhum"),
        .init(id: "files", symbol: "folder.fill", title: "Onde trabalha", value: "Pasta BotComputer", opens: false),
    ])

    static let full = BotOverview(
        name: "Bento",
        waiting: [
            .init(id: "w1", symbol: "checkmark.shield", title: "Rodar ffmpeg -i bruto.mov final.mp4", detail: "Pede sua aprovação · há 3 min"),
            .init(id: "w2", symbol: "questionmark.bubble", title: "Qual das duas capas você prefere?", detail: "Pergunta em Edição · há 12 min"),
        ],
        does: "Edita os vídeos do canal: corta as pausas, põe legenda e música e manda a versão para revisão no Frame.io. Pergunta antes de publicar.",
        howItWorks: [
            .init(id: "computer", symbol: "display", title: "Computador", value: "Trabalhando"),
            .init(id: "brain", symbol: "cpu", title: "Cérebro", value: "Claude Code · Opus · Alto"),
            .init(id: "account", symbol: "person.crop.circle", title: "Conta", value: "voce@exemplo.com"),
            .init(id: "browser", symbol: "safari", title: "Navegador", value: "4 logins salvos"),
            .init(id: "commands", symbol: "apple.terminal.fill", title: "Comandos no Mac", value: "Decidir por mim"),
            .init(id: "apps", symbol: "square.grid.2x2.fill", title: "Apps conectados", value: "5 de 6"),
            .init(id: "files", symbol: "folder.fill", title: "Onde trabalha", value: "Pasta BotComputer", opens: false),
        ],
        withWhom: [
            .init(id: "g1", symbol: "person.3.fill", title: "Edição de Vídeo", value: "Coordena"),
            .init(id: "g2", symbol: "person.3.fill", title: "Lançamento do curso", value: "Montador"),
        ],
        recent: [
            .init(id: "r1", symbol: "person.fill", title: "Corta o vídeo do canal de hoje", detail: "Sua mensagem · agora", state: .working),
            .init(id: "r2", symbol: "clock", title: "Revisão das legendas", detail: "Rotina · há 1 h", state: .done),
            .init(id: "r3", symbol: "bubble.left.and.bubble.right.fill", title: "Pedido da Nina", detail: "De Nina · ontem", state: .failed),
            .init(id: "r4", symbol: "clock", title: "Backup dos brutos", detail: "Toda sexta às 18:00", state: .scheduled("Sexta 18:00")),
            .init(id: "r5", symbol: "tray.full", title: "Tarefa", detail: "Parada por você · ontem", state: .stopped),
        ])

    static let long = BotOverview(
        name: "Coordenador de Lançamentos Internacionais",
        waiting: [.init(id: "w1", symbol: "hand.point.up.left", title: "Entrar na conta do YouTube Studio da empresa para publicar o episódio 42 com a descrição revisada e os capítulos", detail: "Quer que você assuma a tela · há 2 h")],
        does: String(repeating: "Cuida de todo o lançamento: escreve os e-mails, agenda os posts, confere os links, avisa a equipe e manda um resumo diário com o que falta. ", count: 4),
        howItWorks: [
            .init(id: "computer", symbol: "display", title: "Computador", value: "Esperando você"),
            .init(id: "brain", symbol: "cpu", title: "Cérebro", value: "OpenCode · DeepSeek grátis · Raciocínio máximo"),
            .init(id: "files", symbol: "folder.fill", title: "Onde trabalha", value: "Pasta BotComputer", opens: false),
        ],
        withWhom: [.init(id: "g1", symbol: "person.3.fill", title: "Equipe de lançamento internacional do curso de edição avançada", value: "Coordena")],
        recent: [.init(id: "r1", symbol: "bubble.left.and.bubble.right.fill", title: "Mensagem muito longa de outro Bot pedindo para revisar a planilha inteira de custos e mandar a versão final", detail: "De Organizador de Planilhas Financeiras · há 5 min", state: .waiting)])
}

private struct PageMock: View {
    let data: BotOverview
    let role: String
    let seed: String
    let chip: StateChip
    var changes: [SaveBar.Change] = []
    var width: CGFloat = 500
    @State private var tab = 0

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: Space.lg) {
                BotPageHero(hue: BotHue.color(for: seed), chip: chip, onChat: {}) {
                    BotAvatar(name: data.name, seed: seed, size: 64)
                } titles: {
                    Text(data.name).scaledFont(size: 22, weight: .bold).foregroundStyle(Color.text).lineLimit(2)
                    Text(role.isEmpty ? "Adicionar cargo" : role).textStyle(.body).foregroundStyle(role.isEmpty ? Color.textSubtle : Color.textMuted).lineLimit(1)
                }
                BotPageTabs([(0, "Visão geral"), (1, "Instruções"), (2, "Memória"), (3, "Atividade")],
                            more: [(4, "Biblioteca", "books.vertical"), (5, "Computador", "display"), (6, "Acesso", "lock.shield")], selection: $tab)
                BotOverviewView(data)
            }
            .padding(Space.lg)
            if !changes.isEmpty { SaveBar(changes: changes, onDiscard: {}, onSave: {}) }
        }
        .frame(width: width)
        .background(Color.bg)
    }
}

struct BotPageSheet: View {
    var body: some View {
        HStack(alignment: .top, spacing: Space.xxl) {
            PageMock(data: Sample.empty, role: "", seed: "m:3:7", chip: StateChip("Livre", symbol: "moon.zzz"))
            PageMock(data: Sample.full, role: "Edição de vídeo", seed: "m:0:4", chip: StateChip("Esperando você", symbol: "hand.raised.fill", tone: .waiting),
                     changes: [.init("Nome", SaveBar.describe(from: "Bento", to: "Bento Silva")),
                               .init("Instruções", SaveBar.describe(from: Sample.full.does, to: Sample.full.does + " Sempre em português."))])
            PageMock(data: Sample.long, role: "Lançamentos, e-mails, agenda de posts e relatórios diários", seed: "m:11:3",
                     chip: StateChip("Trabalhando agora · 2 tarefas", symbol: "circle.dotted", tone: .working),
                     changes: [.init("Cargo", SaveBar.describe(from: "", to: "Lançamentos"))], width: 320)
        }
        .padding(Space.xxl)
        .background(Color.canvas)
    }
}

@MainActor func renderBotPage(to dir: URL) {
    for dark in [true, false] {
        let host = NSHostingView(rootView: BotPageSheet().environment(\.colorScheme, dark ? .dark : .light))
        host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: host.fittingSize), styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = host
        host.frame = NSRect(origin: .zero, size: host.fittingSize)
        host.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.6))
        host.frame = NSRect(origin: .zero, size: host.fittingSize); host.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.4))
        guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { continue }
        host.cacheDisplay(in: host.bounds, to: rep)
        let name = dark ? "pagina-bot-escuro.png" : "pagina-bot-claro.png"
        try! rep.representation(using: .png, properties: [:])!.write(to: dir.appendingPathComponent(name))
        print("wrote", name)
    }
}
