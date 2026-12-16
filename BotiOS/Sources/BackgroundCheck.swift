// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import BackgroundTasks

/// Without push (no APNs key yet), the iPhone still hears about new messages now and then: iOS
/// wakes the app in the background (when it decides, often every 15 minutes to a few hours), it
/// asks Supabase for Bot messages since the last one it showed, and notifies them. When push is set
/// up this does nothing (the push already notified).
enum BackgroundCheck {
    static let id = "com.pedroalencar.botclone.ios.refresh"

    /// Asks iOS for the next wake-up (call when the app goes to the background, and after each check).
    static func schedule() {
        let request = BGAppRefreshTaskRequest(identifier: id)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }

    @MainActor static func run() async {
        schedule()
        guard !Notifier.shared.remote, let store = SupabaseStore.fromConfig() else { return }
        guard let news = try? await store.newsForNotifications(since: Notifier.seenUntil), !news.isEmpty else { return }
        for (m, botName) in news.suffix(5) where !(m.authorBotId.map { Notifier.muted.contains($0) } ?? false) {
            Notifier.shared.post(id: m.id, conversationId: m.conversationId, title: Notifier.title(for: m, botName: botName),
                                 body: String(m.body.replacingOccurrences(of: "\n", with: " ").prefix(180)),
                                 // A request: Permitir / Negar when it's a Bots action (from what its card carries; a command
                                 // or what deletes or pays gets Negar and Ver e decidir); the rest, Responder.
                                 quick: m.payload[snake: "approval_id"]?.string.map {
                                     .approval(id: $0, oneTap: AppModel.oneTap(kind: nil, command: m.payload[snake: "command"]?.string,
                                                                              tool: m.payload[snake: "tool"]?.string, title: m.body))
                                 } ?? .reply(botId: m.authorBotId))
        }
        if let last = news.last?.message.createdAt { Notifier.seenUntil = last }
    }
}
