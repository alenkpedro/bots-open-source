// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import WidgetKit
import SwiftUI
import AppIntents
import BotKitUI

// The Home and Lock Screen widgets (design/widgets/widgets.png). They draw what the app last
// wrote into the App Group (WidgetSnapshot) and never wait on the network; a tap opens the chat.
// The views are in WidgetViews.swift, which the app also builds (its demo shows them).

@main
struct BotWidgets: WidgetBundle {
    var body: some Widget {
        MainBotWidget()
        WaitingWidget()
        CastWidget()
        ApprovalWidget()
        QuestionWidget()
        TeamWidget()
        PlansWidget()
        BotActivityWidget()
        TalkToBotControl()
    }
}

struct PlansWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "plans", provider: SnapshotProvider()) { entry in PlansView(entry: entry) }
            .configurationDisplayName("Uso dos planos")
            .description("Quanto dos planos dos cérebros (5 horas e semana) já foi usado.")
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular])
    }
}

struct MainBotWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "main-bot", provider: SnapshotProvider()) { entry in MainBotView(entry: entry) }
            .configurationDisplayName("Bot principal")
            .description("O que o seu Bot principal está fazendo agora.")
            .supportedFamilies([.systemSmall, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}
struct WaitingWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "waiting", provider: SnapshotProvider()) { entry in WaitingView(entry: entry) }
            .configurationDisplayName("Esperando você")
            .description("Quantos pedidos e perguntas dos Bots esperam por você.")
            .supportedFamilies([.systemSmall, .accessoryCircular])
    }
}
struct CastWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "cast", provider: SnapshotProvider()) { entry in CastView(entry: entry) }
            .configurationDisplayName("Seus Bots")
            .description("Seus Bots e o que cada um está fazendo.")
            .supportedFamilies([.systemMedium])
    }
}
struct ApprovalWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "approval", provider: SnapshotProvider()) { entry in ApprovalView(entry: entry) }
            .configurationDisplayName("Aprovação")
            .description("O pedido mais recente de um Bot, com Permitir e Negar.")
            .supportedFamilies([.systemMedium])
    }
}
struct QuestionWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "question", provider: SnapshotProvider()) { entry in QuestionView(entry: entry) }
            .configurationDisplayName("Pergunta")
            .description("A pergunta mais recente de um Bot, com as opções para responder com um toque.")
            .supportedFamilies([.systemMedium, .systemLarge])
    }
}
struct TeamWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "team", provider: SnapshotProvider()) { entry in TeamView(entry: entry) }
            .configurationDisplayName("Equipe")
            .description("O quadro da sua equipe e a última fala.")
            .supportedFamilies([.systemLarge])
    }
}
