// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import AppIntents

/// Siri ("Falar com o Bot no Bots", "Quem está trabalhando no Bots"…), with no Shortcut to set up; the
/// rest of the actions (BotIntents.swift) are in the Atalhos app.
struct BotsShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: TalkToBotIntent(), phrases: ["Falar com o Bot no \(.applicationName)", "Falar no \(.applicationName)"],
                    shortTitle: "Falar com o Bot", systemImageName: "waveform")
        AppShortcut(intent: SendMessageIntent(), phrases: ["Mandar mensagem para um Bot no \(.applicationName)", "Mandar recado no \(.applicationName)"],
                    shortTitle: "Mandar mensagem", systemImageName: "paperplane")
        AppShortcut(intent: CallBotIntent(), phrases: ["Ligar para o Bot no \(.applicationName)", "Ligar no \(.applicationName)"], shortTitle: "Ligar para o Bot", systemImageName: "phone")
        AppShortcut(intent: AskBotIntent(), phrases: ["Perguntar a um Bot no \(.applicationName)"], shortTitle: "Perguntar a um Bot", systemImageName: "bubble.left")
        AppShortcut(intent: ListBotsIntent(), phrases: ["Meus Bots no \(.applicationName)", "Quais Bots eu tenho no \(.applicationName)"], shortTitle: "Seus Bots", systemImageName: "list.bullet")
        AppShortcut(intent: WhoIsWorkingIntent(), phrases: ["Quem está trabalhando no \(.applicationName)"], shortTitle: "Quem está trabalhando", systemImageName: "person.2")
        AppShortcut(intent: PendingIntent(), phrases: ["O que está esperando por mim no \(.applicationName)"], shortTitle: "Ver pendências", systemImageName: "tray")
    }
}
