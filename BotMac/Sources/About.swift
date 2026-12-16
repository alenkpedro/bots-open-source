// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

/// "Sobre o Bots" in the app's own style (not the system's About panel): the icon, the version,
/// when it was built, and a button that copies all that for a bug report.
struct AboutDialog: View {
    let close: () -> Void
    @State private var copied = false
    @Environment(\.accessibilityReduceMotion) private var reduce

    private var version: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?" }
    private var build: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?" }
    private var built: Date? {
        Bundle.main.executableURL.flatMap { try? FileManager.default.attributesOfItem(atPath: $0.path)[.modificationDate] as? Date }
    }
    private var info: String {
        "Bots \(version) (\(build)) · compilado em \(built?.formatted(date: .abbreviated, time: .shortened) ?? "?") · macOS \(ProcessInfo.processInfo.operatingSystemVersionString)"
    }

    var body: some View {
        ZStack {
            Color.overlay.opacity(0.5).ignoresSafeArea().onTapGesture(perform: close).accessibilityHidden(true)
            VStack(spacing: Space.xs) {
                Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 84, height: 84)
                Text("Bots").textStyle(.display).fontWeight(.semibold).foregroundStyle(Color.text)
                VStack(spacing: 2) {
                    Text("Versão \(DevChannel.label(version))").textStyle(.body).foregroundStyle(Color.textMuted)
                    if let built { Text("Compilado em \(built.formatted(.dateTime.day().month(.abbreviated).year()))").textStyle(.small).foregroundStyle(Color.textMuted) }
                }
                Text("© 2026 Pedro Alencar").textStyle(.caption).foregroundStyle(Color.textSubtle).padding(.top, Space.xs)
                Button { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(info, forType: .string); copied = true } label: {
                    Text(copied ? "Copiado" : "Copiar informações da versão").textStyle(.callout).fontWeight(.regular).foregroundStyle(Color.text)
                        .padding(.horizontal, Space.md).frame(height: 32)
                        .overlay(Capsule().stroke(Color.border, lineWidth: 1))
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .padding(.top, Space.sm)
            }
            .padding(.horizontal, Space.xl).padding(.vertical, Space.xl)
            .frame(width: 360)
            .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).stroke(Color.border.opacity(0.8), lineWidth: 1))
            .overlay(alignment: .topTrailing) {
                // The app's own ✕, with its hover and press (it was a bare glyph; review, 09/11).
                IconButton("xmark", label: "Fechar", size: 28, action: close).keyboardShortcut(.cancelAction).padding(Space.sm)
            }
            .compositingGroup().elevation(Elevation.modal)
            .transition(.pop(scale: 0.96, reduce: reduce))
        }
        .dialogModal()
    }
}
