// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

/// A made-up post on X, as botd embeds a screenshot (a small JPEG data URL).
@MainActor func fakePost(name: String, handle: String, text: String, stats: String) -> Image? {
    let post = VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 8) {
            Circle().fill(Color(red: 0.55, green: 0.45, blue: 0.95)).frame(width: 36, height: 36)
                .overlay(Text(String(name.prefix(1))).font(.system(size: 15, weight: .bold)).foregroundStyle(.white))
            VStack(alignment: .leading, spacing: 0) {
                Text(name).font(.system(size: 14, weight: .bold)).foregroundStyle(.white)
                Text(handle + " · 2 h").font(.system(size: 13)).foregroundStyle(Color(white: 0.55))
            }
        }
        Text(text).font(.system(size: 15)).foregroundStyle(.white).fixedSize(horizontal: false, vertical: true)
        Text(stats).font(.system(size: 12)).foregroundStyle(Color(white: 0.55))
    }
    .padding(16).frame(width: 520, alignment: .leading).background(Color.black)
    let r = ImageRenderer(content: post); r.scale = 2
    guard let cg = r.cgImage, let jpg = NSBitmapImageRep(cgImage: cg).representation(using: .jpeg, properties: [.compressionFactor: 0.6]) else { return nil }
    return ReplyItem.image(dataURI: "data:image/jpeg;base64," + jpg.base64EncodedString())
}

/// propose_replies' card with two replies, the first already approved (design/respostas/card.png).
@MainActor func renderReplies(to dir: URL) {
    let items = [
        ReplyItem(number: 1, who: "@perfil_exemplo1", site: "x", postText: "Alguém indica um jeito de não esquecer as tarefas do trabalho? Já tentei três apps de lista e larguei todos.",
                  postURL: URL(string: "https://x.com/perfil_exemplo1/status/1"),
                  picture: fakePost(name: "Dois Quilos", handle: "@perfil_exemplo1", text: "Alguém indica um jeito de não esquecer as tarefas do trabalho? Já tentei três apps de lista e larguei todos.", stats: "12 respostas · 48 curtidas"),
                  draft: "Já testou deixar um assistente cuidar disso? No Bots você fala o que precisa e ele lembra e cobra por você.", decision: .approved),
        ReplyItem(number: 2, who: "@perfil_exemplo2", site: "x", postText: "Meu maior problema como freelancer: responder cliente no WhatsApp, no e-mail e no Instagram ao mesmo tempo. Tem saída?",
                  postURL: URL(string: "https://x.com/perfil_exemplo2/status/2"),
                  picture: fakePost(name: "Marina Cria", handle: "@perfil_exemplo2", text: "Meu maior problema como freelancer: responder cliente no WhatsApp, no e-mail e no Instagram ao mesmo tempo. Tem saída?", stats: "31 respostas · 210 curtidas"),
                  draft: "Tem! Um Bot que lê os três e te mostra só o que precisa de resposta, com o rascunho pronto pra você aprovar."),
    ]
    let card = RepliesCard(title: "Respostas para aprovar", items: items, onApprove: { _ in }, onChange: { _, _ in }, onDiscard: { _ in }, onApproveAll: {}) { _ in
        Text("𝕏").font(.system(size: 12, weight: .bold)).foregroundStyle(.white)
            .frame(width: 20, height: 20).background(RoundedRectangle(cornerRadius: 5).fill(Color.black))
            .overlay(RoundedRectangle(cornerRadius: 5).stroke(Color.white.opacity(0.2), lineWidth: 0.5))
    }
    renderView(card.frame(width: 560).padding(Space.lg).background(Color.bg), name: "card.png", to: dir)
}
