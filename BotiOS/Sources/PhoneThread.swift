// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// A thread on the iPhone: the message it hangs from, the replies, and a composer into the thread.
struct PhoneThread: View {
    @Environment(AppModel.self) private var model
    let parentId: String
    @State private var draft = ""

    var body: some View {
        let replies = model.messages[parentId].map { model.replies(to: $0) } ?? []
        let topic = model.messages[parentId].flatMap { model.topic($0) }
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: Space.sm) {
                    // A named topic: its approvals on top instead of the message it hangs from (Topics.swift).
                    if let topic { TopicHeader(topic: topic) }
                    else if let parent = model.messages[parentId] {
                        PhoneMessage(message: parent, group: true)
                        HStack(spacing: Space.xs) {
                            Text(replies.count == 1 ? "1 resposta" : "\(replies.count) respostas").textStyle(.caption).foregroundStyle(Color.textSubtle)
                            Rectangle().fill(Color.border).frame(height: 1)
                        }
                    }
                    ForEach(replies) { m in PhoneMessage(message: m, group: true) }
                    if let parent = model.messages[parentId], model.activeRun(in: parent.conversationId) != nil, replies.last?.authorKind == "user" {
                        TypingIndicator("Trabalhando…")
                    }
                    Color.clear.frame(height: Space.md).id("end")
                }
                .padding(Space.md)
            }
            .softBottomEdge()
            .scrollIndicators(.hidden)
            .defaultScrollAnchor(.bottom)
            .onChange(of: replies.count) { withAnimation(Motion.scroll) { proxy.scrollTo("end", anchor: .bottom) } }
        }
        .bottomBar {
            VStack(spacing: Space.xs) {
                // The field goes grey without a connection: said here too, as in the chat (it gave no reason; review, 09/11).
                switch model.connection {
                case .live: EmptyView()
                case .offline(let why): Banner("Sem conexão", detail: why).padding(.horizontal, Space.md).transition(.opacity)
                default: Banner("Conectando…").padding(.horizontal, Space.md).transition(.opacity)
                }
                Composer(text: $draft, placeholder: topic.map { "Mensagem em \($0.title)" } ?? "Responder no tópico", disabled: model.connection != .live, showsPlus: false, glass: true) {
                    Haptics.light()   // sending taps the same as in the chat
                    if let parent = model.messages[parentId] { model.sendInThread(draft, parent: parent) }
                    draft = ""
                }
                // The chat's side margin (it was 12 here and 16 there).
                .padding(.horizontal, Space.lg).padding(.bottom, Space.xs)
            }
            .motion(Motion.snappy, value: model.connection == .live)
        }
        .background(Color.bg)
        .navigationTitle(topic?.title ?? "Tópico")
        .navigationBarTitleDisplayMode(.inline)
    }
}
