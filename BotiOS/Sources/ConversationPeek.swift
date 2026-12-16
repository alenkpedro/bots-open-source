// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// A chat's last messages, small, for the preview over a held row in the list (Alex, 20/10): you read
/// what came in without opening it, so it stays unread.
struct ConversationPeek: View {
    @Environment(AppModel.self) private var model
    let conversationId: String
    var body: some View {
        let c = model.conversations[conversationId]
        let group = c?.kind == "group"
        let msgs = model.thread(conversationId).filter { ["text", "voice", "file", "question", "draft"].contains($0.kind) && !$0.body.isEmpty && !model.isBackstage($0) }.suffix(8)
        // Your bubbles as in the chat itself: the bubble fill with its own text colour (white on the
        // bright accent was 2.4–3.6:1).
        let accent = model.accent(for: conversationId)
        VStack(spacing: 0) {
            Text(c.map { model.title(of: $0) } ?? "Conversa").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                .frame(maxWidth: .infinity).padding(.vertical, Space.sm)
                .background(Color.surface)
            VStack(alignment: .leading, spacing: Space.xs) {
                if msgs.isEmpty { Text("Sem mensagens ainda.").textStyle(.small).foregroundStyle(Color.textMuted).frame(maxWidth: .infinity) }
                ForEach(Array(msgs)) { m in
                    let mine = m.authorKind == "user"
                    VStack(alignment: mine ? .trailing : .leading, spacing: 2) {
                        if group, !mine, let b = m.authorBotId.flatMap({ model.bots[$0] }) {
                            Text(b.name).textStyle(.caption).fontWeight(.semibold).foregroundStyle(BotHue.inkColor(for: b.avatarSeed))
                        }
                        HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                            if let icon = Self.symbol(m.kind) {
                                Image(systemName: icon).accessibilityHidden(true)
                            }
                            Text(m.body).lineLimit(5)
                        }
                        .textStyle(.small).foregroundStyle(mine ? accent.onBubble : Color.text)
                        .padding(.horizontal, Space.sm).padding(.vertical, 6)
                        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(mine ? accent.bubble : Color.surface2))
                    }
                    .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
                }
            }
            .padding(Space.sm)
            .frame(maxHeight: .infinity, alignment: .bottom)
        }
        .frame(width: 340, height: 420)
        .background(Color.bg)
    }

    /// Voice and file messages carry a symbol before their text (an emoji drew in its own colours).
    private static func symbol(_ kind: String) -> String? {
        switch kind {
        case "voice": "mic.fill"
        case "file": "paperclip"
        default: nil
        }
    }
}
