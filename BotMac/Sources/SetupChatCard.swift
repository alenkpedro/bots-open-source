// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// Preparar este Mac as a card in the main Bot's chat, after the first use's questions (Alex, 12/11): it used to be
/// a 720×640 window over the app. "Agora não" is remembered; Ajustes › Este Mac › Preparar este Mac opens the whole
/// list whenever you want it.
struct SetupChatCard: View {
    @Environment(AppModel.self) private var model
    let conversationId: String
    @AppStorage(FirstRun.cardKey) private var dismissed = false
    @AppStorage("setupSeen") private var setupSeen = false
    @AppStorage(OnboardingTour.doneKey) private var tourDone = false

    var body: some View {
        if !dismissed, setupSeen, tourDone, !model.showSetup, isMainChat {
            SetupView(style: .card) { dismissed = true }
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var isMainChat: Bool {
        guard let main = model.primaryBotId, let c = model.conversations[conversationId] else { return false }
        return c.kind == "direct" && c.botIds == [main]
    }
}
