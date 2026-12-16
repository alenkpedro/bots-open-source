// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

// The conversation's new pieces (design pass of 12/11): the work pill, Parar in the composer, the steps line, the
// stopped line and the team card, with long names and texts, in light and dark. `swift run DesignGallery <dir> --conversa`.

private let longSteps = ["Leu roteiro.md", "Buscou na web: preço da Sony FX3 usada em São Paulo com nota fiscal",
                         "Abriu kabum.com.br no navegador", "notion: search pages", "Rodou: ffmpeg -i bruto.mov -c:v libx264 -crf 18 final.mp4",
                         "Criou relatorio-precos.md"]

private let team: [TeamProposalCard.Member] = [
    .init(name: "Bento", role: "Coordenador", job: "Você recebe os pedidos do Alex, divide entre o time e cobra os prazos de cada um.",
          routines: ["Dias úteis às 9:00 · Resumo do dia"], firstTask: "Montar a lista de pendências desta semana", seed: "m:0:3"),
    .init(name: "Fulano Beltrano de Albuquerque Sicrano", role: "Pesquisador de mercado e concorrência",
          job: "Você acompanha os preços dos concorrentes, lê as avaliações dos clientes e avisa quando algo muda de verdade, com o link de onde tirou.",
          routines: ["Toda segunda às 8:00 · Preços da concorrência", "Todo dia às 18:00 · Avaliações novas"],
          firstTask: "Comparar os preços das cinco lojas que o Alex mais olha e mandar uma tabela com o que mudou desde o mês passado", seed: "m:5:5"),
    .init(name: "Nara", role: "", job: "Você responde os e-mails de clientes com rascunhos para aprovar.", routines: [], firstTask: "", seed: "m:3:4"),
]

struct ConversationSheet: View {
    let now = Date()
    var body: some View {
        VStack(alignment: .leading, spacing: Space.xxl) {
            section("Pílula de trabalho") {
                WorkPill(workers: [.init(seed: "m:0:3", name: "Bento")], since: now.addingTimeInterval(-40), delay: 0, now: now) {}
                WorkPill(workers: [.init(seed: "m:0:3", name: "Bento"), .init(seed: "m:5:5", name: "Nara")], since: now.addingTimeInterval(-130), delay: 0, now: now, onShow: {}) {}
                WorkPill(workers: team.map { .init(seed: $0.seed, name: $0.name) }.reversed(), since: now.addingTimeInterval(-3900), delay: 0, now: now, onShow: {}) {}
                WorkPill(workers: [.init(seed: "m:9:2", name: "Otto")], since: now, queued: true, delay: 0, now: now) {}
            }
            section("Compositor com um Bot trabalhando") {
                Composer(text: .constant(""), placeholder: "Mensagem para Bento", onStop: {})
                Composer(text: .constant("Usa a loja de São Paulo também"), placeholder: "Mensagem", onStop: {})
            }
            section("Passos") {
                StepsLine(steps: longSteps, seconds: 72, done: false)
                StepsLine(steps: longSteps, seconds: 104, done: true, ms: [800, 4200, 9100, 1300, 61000, 900])
                StepsLine(steps: longSteps, seconds: 104, done: true, ms: [800, 4200, 9100, 1300, 61000, 900], opened: true)
                StepsLine(steps: ["Leu roteiro.md"], seconds: 1, done: true, ms: [600])
                StepsLine(steps: ["Buscou na web: previsão do tempo"], seconds: 3, done: false)
            }
            section("Depois de parar") {
                StepsLine(steps: Array(longSteps.prefix(3)), seconds: 31, done: true)
                StoppedLine(StoppedLine.byYou) {}
                StoppedLine(StoppedLine.loop("sameError")) {}
                StoppedLine(StoppedLine.byYou)
            }
            section("Cartão do time") {
                TeamProposalCard(name: "Loja de câmeras do Alex", about: "Para cuidar dos preços, dos clientes e da rotina da loja sem você precisar lembrar de tudo.",
                                 leader: "Bento", members: team, asksFirst: "mandar e-mails, mudar preços no site", status: .pending, onAnswer: { _ in })
                TeamProposalCard(name: "Loja de câmeras do Alex", leader: "Bento", members: team, status: .pending, answered: "Ajustar", server: ServerEntry(serverId: "loja", name: "Loja de câmeras", glyph: "📷", hue: 3))
                TeamProposalCard(name: "Loja de câmeras do Alex", leader: "Bento", members: team, status: .created)
                TeamProposalCard(name: "Um nome de time muito comprido que não cabe numa linha só de jeito nenhum", leader: "Bento", members: team, status: .declined)
                TeamProposalCard(name: "Pesquisa", leader: "Nara", members: [team[2]], status: .undone)
                TeamProposalCard(name: "Pesquisa", leader: "Nara", members: [team[2]], status: .created, unfolded: true)
            }
        }
        .padding(Space.xl)
        .frame(width: 640, alignment: .leading)
        .background(Color.bg)
    }

    private func section<C: View>(_ title: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: Space.md) {
            Text(title).textStyle(.caption).foregroundStyle(Color.textMuted)
            content()
        }
    }
}

@MainActor func renderConversation(to dir: URL) {
    for dark in [false, true] {
        let host = NSHostingView(rootView: ConversationSheet().environment(\.colorScheme, dark ? .dark : .light))
        host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let size = host.fittingSize
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = host
        host.frame = NSRect(origin: .zero, size: size)
        host.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.8))
        window.setContentSize(host.fittingSize); host.frame = NSRect(origin: .zero, size: host.fittingSize); host.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.4))
        guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { continue }
        host.cacheDisplay(in: host.bounds, to: rep)
        let name = dark ? "conversa-dark.png" : "conversa-light.png"
        try! rep.representation(using: .png, properties: [:])!.write(to: dir.appendingPathComponent(name))
        print("wrote", name)
    }
}
