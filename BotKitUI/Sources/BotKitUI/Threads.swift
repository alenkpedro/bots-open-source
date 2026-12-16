// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// Under a message with a thread: who answered (small avatars), how many replies, and when.
public struct ThreadSummary: View {
    let count: Int
    let last: Date?
    let faces: [(name: String, seed: String, photo: String?)]
    let open: () -> Void
    @State private var hover = false

    public init(count: Int, last: Date?, faces: [(name: String, seed: String, photo: String?)], open: @escaping () -> Void) {
        self.count = count; self.last = last; self.faces = faces; self.open = open
    }

    public var body: some View {
        Button(action: open) {
            HStack(spacing: Space.xs) {
                HStack(spacing: -4) {
                    ForEach(Array(faces.prefix(3).enumerated()), id: \.offset) { _, f in
                        if f.seed == "user" { PersonAvatar(name: f.name, size: 16, photo: f.photo) }
                        else { BotAvatar(name: f.name, seed: f.seed, size: 16, photo: f.photo) }
                    }
                }
                Text(count == 1 ? "1 resposta" : "\(count) respostas").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.link)
                if let last {
                    Text(last, format: .relative(presentation: .named)).textStyle(.caption).foregroundStyle(Color.textSubtle)
                        .environment(\.locale, Locale(identifier: "pt_BR"))
                }
                Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.textSubtle)
            }
            .padding(.horizontal, Space.xs).padding(.vertical, 3)
            .background(RoundedRectangle(cornerRadius: Radius.sm).fill(hover ? Color.surface : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        #if os(macOS)
        .onHover { hover = $0 }
        #endif
        .accessibilityLabel(count == 1 ? "Abrir tópico, 1 resposta" : "Abrir tópico, \(count) respostas")
    }
}
