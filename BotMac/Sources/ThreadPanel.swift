// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

extension AppModel {
    /// The avatars of who answered in a thread, in order of first reply.
    func threadFaces(_ replies: [Message]) -> [(name: String, seed: String, photo: String?)] {
        var seen = Set<String>(), out: [(String, String, String?)] = []
        for r in replies {
            let key = r.authorKind == "user" ? "user" : r.authorBotId ?? ""
            guard !key.isEmpty, seen.insert(key).inserted else { continue }
            if key == "user" { out.append((AppModel.myName, "user", AppModel.myPhoto)) }
            else if let b = bots[key] { out.append((b.name, b.avatarSeed, b.avatarUrl)) }
        }
        return out
    }
}

#if os(macOS)
/// A thread beside the conversation: the message it hangs from, the replies, and a composer that
/// writes into the thread. The Bot answers there too.
struct ThreadPanel: View {
    @Environment(AppModel.self) private var model
    let parent: Message
    @State private var draft = ""

    var body: some View {
        let replies = model.replies(to: parent)
        let topic = model.topic(parent)
        VStack(spacing: 0) {
            // Back on the left, not a second ✕ under the panel's: one ✕ closes the panel, this one goes back (10/11).
            HStack(spacing: Space.xs) {
                IconButton("chevron.left", label: "Voltar") { model.openThreadMessageId = nil }
                Text(topic?.title ?? "Tópico").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                Spacer()
            }
            .padding(.horizontal, Space.md).frame(height: Layout.headerHeight)
            Divider().overlay(Color.border)
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: Space.sm) {
                        // A named topic: its approvals on top instead of the message it hangs from (Topics.swift).
                        if let topic { TopicHeader(topic: topic) } else {
                        MessageRow(message: parent, groupBot: parent.authorBotId.flatMap { model.bots[$0] }, showName: true, showAvatar: false, onReply: nil, inThread: true)
                        }
                        HStack(spacing: Space.xs) {
                            Text(replies.count == 1 ? "1 resposta" : "\(replies.count) respostas").textStyle(.caption).foregroundStyle(Color.textSubtle)
                            Rectangle().fill(Color.border).frame(height: 1)
                        }
                        ForEach(Array(replies.enumerated()), id: \.element.id) { i, m in
                            MessageRow(message: m, groupBot: m.authorKind == "bot" ? m.authorBotId.flatMap { model.bots[$0] } : nil,
                                       showName: i == 0 || replies[i - 1].authorBotId != m.authorBotId, showAvatar: false, onReply: nil, inThread: true)
                        }
                        if model.activeRun(in: parent.conversationId) != nil, replies.last?.authorKind == "user" {
                            TypingIndicator("Trabalhando…")
                        }
                        Color.clear.frame(height: Space.sm).id("end")
                    }
                    .padding(Space.md)
                }
                .defaultScrollAnchor(.bottom)
                .onChange(of: replies.count) { withAnimation(Motion.scroll) { proxy.scrollTo("end", anchor: .bottom) } }   // the app's one scroll curve
            }
            Composer(text: $draft, placeholder: topic.map { "Mensagem em \($0.title)" } ?? "Responder no tópico", disabled: model.connection != .live, showsPlus: false) {
                model.sendInThread(draft, parent: parent); draft = ""
            }
            .padding(Space.sm)
        }
    }
}
#endif
