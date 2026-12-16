// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

// The conversation's two looks side by side (Ajustes › Aparência › Conversa): lines and bubbles, with you, two Bots
// (one with a long name), a group of messages in a row, a mention, a table, an answered question and a steps card, in
// light and dark. `swift run DesignGallery <dir> --linhas`.

private let bento = (name: "Bento", seed: "m:0:3")
private let maxi = (name: "Fulano Beltrano de Albuquerque Sicrano", seed: "m:5:5")
private let me = "Fulano Beltrano Figueiredo"
private let targets = [MentionTarget(id: "b1", name: bento.name, color: BotHue.inkColor(for: bento.seed)),
                       MentionTarget(id: "b2", name: maxi.name, color: BotHue.inkColor(for: maxi.seed))]
private func at(_ h: Int, _ m: Int) -> Date { Calendar.current.date(bySettingHour: h, minute: m, second: 0, of: Date())! }

private let table = """
Os preços desta semana, das cinco lojas:

| Loja | Sony FX3 usada | Variação |
|---|---|---|
| KaBuM! | R$ 18.490,00 | -3,2% |
| Fast Shop | R$ 19.100 | 0% |
| Mercado Livre (vendedor com nota fiscal e garantia de 90 dias) | R$ 17.850,50 | -6,1% |
| Total | R$ 55.440,50 | |
"""
private let steps = ["Leu roteiro.md", "Buscou na web: preço da Sony FX3 usada", "Abriu kabum.com.br no navegador", "Criou relatorio-precos.md"]

struct LinesSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ChannelHeaderTitle("Pauta da semana", topic: "Ideias, roteiros e prazos dos vídeos do canal, com tudo o que falta gravar", members: [
                (bento.name, bento.seed, nil), (maxi.name, maxi.seed, nil)])
                .padding(.bottom, Space.lg)
            line(.person(name: me, photo: nil), me, .text, at(9, 2), read: true) {
                LineText(.person, "@Bento, separa os vídeos da semana e pede para o @Fulano Beltrano de Albuquerque Sicrano conferir os preços.")
            }
            line(.person(name: me, photo: nil), me, .text, at(9, 2), read: true, header: false, turn: .grouped) {
                LineText(.person, "Sem pressa.")
            }
            line(.bot(name: bento.name, seed: bento.seed, photo: nil), bento.name, BotHue.inkColor(for: bento.seed), at(9, 3), turn: .newTurn) {
                LineText(.bot, "Combinado. Escolhi os dois que estão mais adiantados e preciso de você só para uma coisa.")
            }
            line(.bot(name: bento.name, seed: bento.seed, photo: nil), bento.name, BotHue.inkColor(for: bento.seed), at(9, 3), header: false, turn: .block) {
                AnsweredLine(who: "Alex", prompt: "Qual vídeo sai primeiro?", options: ["Vídeo 01", "Vídeo 02 (o da viagem para a serra, que ainda falta narrar)"], answer: "Vídeo 01")
            }
            line(.bot(name: maxi.name, seed: maxi.seed, photo: nil), maxi.name, BotHue.inkColor(for: maxi.seed), at(9, 14), turn: .newTurn, hovered: true) {
                StepsLine(steps: steps, seconds: 72, done: true, ms: [800, 4200, 9100, 900])
            }
            line(.bot(name: maxi.name, seed: maxi.seed, photo: nil), maxi.name, BotHue.inkColor(for: maxi.seed), at(9, 15), header: false, turn: .block) {
                LineText(.bot, table, reactions: [("👍", ["Você"])])
            }
            line(.person(name: me, photo: nil), me, .text, at(9, 20), read: false, turn: .newTurn) {
                LineText(.person, "Ótimo. Manda o relatório para o @Bento também.", quote: (maxi.name, "Os preços desta semana, das cinco lojas"))
            }
            Composer(text: .constant(""), placeholder: ConversationLook.placeholder(channel: "pauta-da-semana")).padding(.top, Space.xl)
        }
        .padding(Space.xl)
        .frame(width: 720, alignment: .leading)
        .background(Color.bg)
        .environment(\.mentionTargets, targets)
    }

    private func line<C: View>(_ face: MessageLine<C>.Face, _ name: String, _ color: Color, _ time: Date, read: Bool? = nil, header: Bool = true,
                               turn: ChatRhythm.Step? = nil, hovered: Bool = false, @ViewBuilder _ content: () -> C) -> some View {
        MessageLine(face: face, name: name, nameColor: color, time: time, read: read, header: header,
                    actions: AnyView(HStack(spacing: 0) {
                        ForEach(["face.smiling", "arrowshape.turn.up.left", "doc.on.doc", "ellipsis"], id: \.self) {
                            Image(systemName: $0).font(.system(size: 15, weight: .medium)).foregroundStyle(Color.textMuted).frame(width: 28, height: 28)
                        }
                    }), keepActions: hovered, content: content)
            .padding(.top, LineRhythm.gap(turn))
    }
}

/// The same conversation in bubbles: exactly today's look.
struct BubblesSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            MessageBubble(.user, "@Bento, separa os vídeos da semana e pede para o @Fulano Beltrano de Albuquerque Sicrano conferir os preços.", time: at(9, 2))
            MessageBubble(.user, "Sem pressa.", time: at(9, 2)).padding(.top, ChatRhythm.sameAuthor)
            MessageBubble(.bot, "Combinado. Escolhi os dois que estão mais adiantados e preciso de você só para uma coisa.", header: (bento.name, BotHue.inkColor(for: bento.seed)), time: at(9, 3))
                .padding(.top, ChatRhythm.newTurn)
            AnsweredQuestion(prompt: "Qual vídeo sai primeiro?", answer: "Vídeo 01").padding(.top, ChatRhythm.block)
            StepsLine(steps: steps, seconds: 72, done: true, ms: [800, 4200, 9100, 900]).padding(.top, ChatRhythm.block)
            MessageBubble(.bot, table, header: (maxi.name, BotHue.inkColor(for: maxi.seed)), time: at(9, 15), reactions: [("👍", ["Você"])]).padding(.top, ChatRhythm.newTurn)
            MessageBubble(.user, "Ótimo. Manda o relatório para o @Bento também.", quote: (maxi.name, "Os preços desta semana, das cinco lojas"), time: at(9, 20))
                .padding(.top, ChatRhythm.newTurn)
        }
        .padding(Space.xl)
        .frame(width: 720, alignment: .leading)
        .background(Color.bg)
        .environment(\.mentionTargets, targets)
    }
}

@MainActor func renderLines(to dir: URL) {
    for dark in [false, true] {
        for (name, view) in [("linhas", AnyView(LinesSheet())), ("bolhas", AnyView(BubblesSheet()))] {
            let host = NSHostingView(rootView: view.environment(\.colorScheme, dark ? .dark : .light))
            host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
            let window = NSWindow(contentRect: NSRect(origin: .zero, size: host.fittingSize), styleMask: .borderless, backing: .buffered, defer: false)
            window.contentView = host
            host.frame = NSRect(origin: .zero, size: host.fittingSize)
            host.layoutSubtreeIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.8))
            window.setContentSize(host.fittingSize); host.frame = NSRect(origin: .zero, size: host.fittingSize); host.layoutSubtreeIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.4))
            guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { continue }
            host.cacheDisplay(in: host.bounds, to: rep)
            let file = "\(name)-\(dark ? "dark" : "light").png"
            try! rep.representation(using: .png, properties: [:])!.write(to: dir.appendingPathComponent(file))
            print("wrote", file)
        }
    }
}
