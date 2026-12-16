// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// A pinned Bot's role under its name, in a soft pill, like Grok's Bots ("life stabilizer", Alex 29/10).
/// Mac's sidebar and the iPhone's list.
struct PinnedTag: View {
    let text: String

    /// The role of a pinned Bot (a team or group has none).
    static func text(_ item: AppModel.SidebarItem) -> String? {
        guard !item.isGroup, let label = item.bot.label?.trimmingCharacters(in: .whitespacesAndNewlines), !label.isEmpty else { return nil }
        return label
    }

    var body: some View {
        Text(text).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
            .padding(.horizontal, 7).padding(.vertical, 2)
            .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.textSubtle.opacity(0.16)))
    }
}
