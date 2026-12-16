// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

// The app's language (Alex, 26/10: a friend wrote in English and the app was all Portuguese). Automático follows
// the computer's; a choice here goes to this app's AppleLanguages, Apple's own way, and counts when the app opens
// again. It's saved on the account too (user_settings.language), so botd writes in it when it can't tell which
// language the person wrote in (a routine).

extension AppModel {
    /// The languages the app has, as the picker shows them.
    static let languages: [(code: String, name: String)] = [("system", "Automático"), ("pt-BR", "Português"), ("en", "English")]

    /// What's chosen: "system" (the computer's) or a code.
    var appLanguage: String {
        (UserDefaults.standard.persistentDomain(forName: Bundle.main.bundleIdentifier ?? "")?["AppleLanguages"] as? [String])?.first
            .flatMap { code in Self.languages.first { $0.code == code || code.hasPrefix($0.code + "-") }?.code } ?? "system"
    }

    func setAppLanguage(_ code: String) {
        if code == "system" { UserDefaults.standard.removeObject(forKey: "AppleLanguages") }
        else { UserDefaults.standard.set([code], forKey: "AppleLanguages") }
        perform { try await self.store.setLanguage(code) }
    }
}

/// "Idioma" in Ajustes: Automático, Português, English; it counts when the app opens again.
struct LanguagePicker: View {
    @Environment(AppModel.self) private var model
    @State private var chosen = ""
    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            ChoiceMenu(AppModel.languages.map { ($0.code, $0.name) }, selection: Binding(get: { chosen.isEmpty ? model.appLanguage : chosen },
                                                                                        set: { chosen = $0; model.setAppLanguage($0) }))
            if !chosen.isEmpty {
                #if os(macOS)
                Button("Reabrir agora") { Self.relaunch() }.buttonStyle(.settingsLink)
                #else
                Text("Vale quando você abrir o app de novo.").textStyle(.caption).foregroundStyle(Color.textMuted)
                #endif
            }
        }
    }

    #if os(macOS)
    /// Opens a new copy of the app and quits this one.
    static func relaunch() {
        let config = NSWorkspace.OpenConfiguration()
        config.createsNewApplicationInstance = true
        NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: config) { _, _ in
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }
    #endif
}
