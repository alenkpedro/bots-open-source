// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// A box for a few lines of your own text (an idea, a Bot's job, a note, a draft): the app's field look,
/// a faint example while it's empty, a focus ring while you write, no scroll bar track standing in it,
/// and how many characters are left near a limit. The plain TextEditor in a grey block, with its
/// scroller's track always showing, looked unfinished (Alex, 22/10: "essa UI é muito feia").
public struct TextBox: View {
    @Binding var text: String
    let placeholder: String
    var minHeight: CGFloat
    var limit: Int?
    var size: CGFloat
    var label: String
    @FocusState private var focused: Bool

    public init(_ placeholder: String = "", text: Binding<String>, minHeight: CGFloat = 110, limit: Int? = nil,
                size: CGFloat = TypeToken.body.size, accessibilityLabel: String? = nil) {
        _text = text; self.placeholder = placeholder; self.minHeight = minHeight; self.limit = limit; self.size = size
        self.label = accessibilityLabel ?? placeholder
    }

    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
        ZStack(alignment: .topLeading) {
            TextEditor(text: $text)
                .scaledFont(size: size)
                .scrollContentBackground(.hidden)
                .scrollIndicators(.never)
                .focused($focused)
                .padding(.horizontal, Self.inset.width).padding(.vertical, Self.inset.height)
                .accessibilityLabel(label)
            if text.isEmpty, !placeholder.isEmpty {
                // Where the editor's first line starts (its own text inset added to ours).
                Text(loc(placeholder)).scaledFont(size: size).foregroundStyle(Color.textSubtle)
                    .padding(.horizontal, Self.inset.width + Self.editorInset.width).padding(.vertical, Self.inset.height + Self.editorInset.height)
                    .allowsHitTesting(false).accessibilityHidden(true)
            }
        }
        .frame(minHeight: minHeight, alignment: .topLeading)
        .background(shape.fill(Color.surface2))
        .overlay(shape.strokeBorder(focused ? Color.focus : Color.borderInput, lineWidth: focused ? 2 : 1))
        .overlay(alignment: .bottomTrailing) {
            if let limit, text.count > limit * 8 / 10 {
                Text("\(max(0, limit - text.count))").textStyle(.caption).monospacedDigit()
                    .foregroundStyle(text.count > limit ? Color.danger : Color.textSubtle)
                    .padding(.horizontal, Space.sm).padding(.vertical, Space.xs)
                    .accessibilityLabel(text.count > limit ? "Passou do limite" : "Faltam \(limit - text.count) caracteres")
            }
        }
        .contentShape(shape)
        .onTapGesture { focused = true }
        .animation(.easeOut(duration: Motion.fast), value: focused)
    }

    #if os(macOS)
    static let inset = CGSize(width: 8, height: 8), editorInset = CGSize(width: 5, height: 0)
    #else
    static let inset = CGSize(width: 8, height: 6), editorInset = CGSize(width: 5, height: 8)
    #endif
}
