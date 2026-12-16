// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// "Copiar resposta": one click (Mac) or tap (iPhone) copies a Bot's whole answer, as written
/// (markdown included), instead of selecting it or digging in the long-press menu. The icon turns
/// into a check for a moment, so you know it went.
public struct CopyReplyButton: View {
    let text: String
    let size: CGFloat
    let box: CGFloat
    let color: Color
    /// Extra feedback from the app (the iPhone's haptics, which follow its own setting).
    let onCopy: () -> Void
    @State private var copied = false

    public init(_ text: String, size: CGFloat = 15, box: CGFloat = 28, color: Color = .textMuted, onCopy: @escaping () -> Void = {}) {
        self.text = text; self.size = size; self.box = box; self.color = color; self.onCopy = onCopy
    }

    public var body: some View {
        Button {
            Self.copy(text)
            onCopy()
            withAnimation(.easeOut(duration: Motion.fast)) { copied = true }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { withAnimation(.easeOut(duration: Motion.fast)) { copied = false } }
        } label: {
            Image(systemName: copied ? "checkmark" : "doc.on.doc")
                .font(.system(size: size, weight: .medium))
                .foregroundStyle(copied ? Color.success : color)
                .contentTransition(.symbolEffect(.replace))
                .frame(width: box, height: box).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        #if os(macOS)
        .help(copied ? "Copiado" : "Copiar resposta")
        #endif
        .accessibilityLabel(copied ? "Resposta copiada" : "Copiar resposta")
    }

    @MainActor public static func copy(_ text: String) {
        #if os(macOS)
        NSPasteboard.general.clearContents(); NSPasteboard.general.setString(text, forType: .string)
        #else
        UIPasteboard.general.string = text
        #endif
    }
}
