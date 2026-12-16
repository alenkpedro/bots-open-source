// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import AppIntents
import WidgetKit
import SwiftUI
import Foundation

// "Falar com o Bot": the Action Button (Ajustes › Botão de Ação › Controle), the Control Center and
// the Lock Screen open the app on that Bot already listening; you speak and it goes as a message.
// No Shortcuts to install: the control and the Siri phrase come with the app (iOS 18).

/// A Bot to talk to, from the list the app keeps for the widgets (App Group).
struct BotEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Bot"
    static let defaultQuery = BotQuery()
    let id: String
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct BotQuery: EntityQuery {
    private func all() -> [BotEntity] {
        guard let s = WidgetSnapshot.load() else { return [] }
        var seen = Set<String>()
        return ([s.main].compactMap { $0 } + s.bots).compactMap { b in seen.insert(b.id).inserted ? BotEntity(id: b.id, name: b.name) : nil }
    }
    func entities(for identifiers: [String]) async throws -> [BotEntity] { all().filter { identifiers.contains($0.id) } }
    func suggestedEntities() async throws -> [BotEntity] { all() }
    func defaultResult() async -> BotEntity? { all().first }
}

/// Opens the app talking to the Bot (bots-app://falar). Pressed again while listening: it sends.
struct TalkToBotIntent: AppIntent {
    static let title: LocalizedStringResource = "Falar com o Bot"
    static let description = IntentDescription("Abre o Bots já ouvindo: você fala e a mensagem vai para o Bot.")
    static let openAppWhenRun = true

    @Parameter(title: "Bot") var bot: BotEntity?

    init() {}
    init(bot: BotEntity?) { self.bot = bot }

    func perform() async throws -> some IntentResult & OpensIntent {
        var link = URLComponents(string: "bots-app://falar")!
        if let bot { link.queryItems = [URLQueryItem(name: "bot", value: bot.id)] }
        return .result(opensIntent: OpenURLIntent(link.url!))
    }
}

/// The control's setting: which Bot it talks to (none: the main Bot).
struct TalkControlConfig: ControlConfigurationIntent {
    static let title: LocalizedStringResource = "Falar com o Bot"
    @Parameter(title: "Bot") var bot: BotEntity?
}

struct TalkToBotControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        AppIntentControlConfiguration(kind: "com.pedroalencar.botclone.talk", intent: TalkControlConfig.self) { config in
            ControlWidgetButton(action: TalkToBotIntent(bot: config.bot)) {
                Label(config.bot.map { "Falar com \($0.name)" } ?? "Falar com o Bot", systemImage: "waveform")
            }
        }
        .displayName("Falar com o Bot")
        .description("Abre o Bot já ouvindo. Bom no Botão de Ação.")
    }
}
