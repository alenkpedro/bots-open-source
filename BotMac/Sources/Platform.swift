// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import SwiftUI
import BotKitUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The few things that differ between the Mac and the iPhone app.
enum Platform {
    @MainActor static func open(_ url: URL) {
        #if os(macOS)
        NSWorkspace.shared.open(url)
        #else
        UIApplication.shared.open(url)
        #endif
    }
    #if os(iOS)
    /// The share sheet with a file (the iPhone's Exportar), over whatever is on screen.
    @MainActor static func share(_ url: URL) {
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        var top = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.rootViewController
        while let next = top?.presentedViewController { top = next }
        sheet.popoverPresentationController?.sourceView = top?.view
        top?.present(sheet, animated: true)
    }
    #endif
    @MainActor static func copy(_ text: String) {
        #if os(macOS)
        NSPasteboard.general.clearContents(); NSPasteboard.general.setString(text, forType: .string)
        #else
        UIPasteboard.general.string = text
        #endif
    }
    /// You, as shown in group titles.
    static var userName: String {
        #if os(macOS)
        let n = NSFullUserName(); return n.isEmpty ? "Você" : n
        #else
        return "Você"
        #endif
    }
    static var isMac: Bool {
        #if os(macOS)
        true
        #else
        false
        #endif
    }
}

/// Builds from scripts/release-dev.sh: only Alex gets them (a secret feed), to try things before
/// they go out. On the Mac it replaces the normal app; on the iPhone it's "Bots Dev", next to it.
enum DevChannel {
    static var isOn: Bool { (Bundle.main.object(forInfoDictionaryKey: "BotsChannel") as? String) == "dev" }
    /// Its own feed: mac.json on the Mac, the AltStore source on the iPhone.
    static var feed: URL? {
        guard isOn, let s = Bundle.main.object(forInfoDictionaryKey: "BotsDevFeed") as? String, !s.isEmpty else { return nil }
        return URL(string: s)
    }
    /// The version as people read it: "0.9.9 · beta 51" on a beta (dev channel) build. The iPhone's dev build is
    /// 0.9.51 for AltStore (it only sees a new version when that string changes), so it also
    /// carries the version it's based on (BotsBaseVersion).
    static func label(_ version: String) -> String {
        guard isOn else { return version }
        let base = (Bundle.main.object(forInfoDictionaryKey: "BotsBaseVersion") as? String).flatMap { $0.isEmpty ? nil : $0 } ?? version
        return "\(base) · beta \(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?")"
    }
}

/// A small "BETA" badge at the top of the app (like the one on its icon, scripts/dev-icon.swift), so
/// the build Alex tests before a release is never mistaken for the normal one. It runs on the real
/// account. (It was a "DEV" pill plus a yellow strip across the window: too much, 20/10.)
struct DevBadge: View {
    var body: some View {
        if DevChannel.isOn {
            Text("BETA")
                .font(.system(size: 9.5, weight: .bold)).kerning(0.5)
                .foregroundStyle(Color.warning)
                .padding(.horizontal, 6).frame(height: 16)
                .overlay(Capsule().stroke(Color.warning.opacity(0.7), lineWidth: 1))
                .fixedSize()
                .help("Versão beta \(DevChannel.label(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")): os Bots e as conversas são os de verdade.")
                .accessibilityLabel("Versão beta")
        }
    }
}


/// Tile colours the kit's SettingsTint has no case for, kept in one spot. Each holds a white glyph or label at
/// 4.2:1 or more and is the same in both themes, since the tile is its own ground.
enum TileColor {
    /// The Bots among themselves and the AI they run on: "Bots conversarem entre si", "Trocar a IA de vários Bots",
    /// "Usar o …" (an engine).
    static let ai = SettingsTint.violet.color

    /// A file's extension tile in Documentos: the colours these documents have everywhere. Slides were a step
    /// darker than before so their small bold label reaches 4.5:1.
    static func file(_ ext: String) -> Color {
        switch ext {
        case "PDF": Color.adaptive(light: (191, 56, 43), dark: (191, 56, 43))
        case "CSV", "XLSX", "XLS", "NUMBERS": Color.adaptive(light: (31, 122, 77), dark: (31, 122, 77))
        case "DOC", "DOCX", "PAGES": Color.adaptive(light: (41, 92, 191), dark: (41, 92, 191))
        case "KEY", "PPT", "PPTX": Color.adaptive(light: (184, 90, 16), dark: (184, 90, 16))
        default: .tileGraphite
        }
    }
}
