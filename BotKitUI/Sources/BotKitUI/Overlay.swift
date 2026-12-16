// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// A window inside the window (Ajustes, Conectar aplicativos): the app dims behind it, and the
/// X, Esc or a click outside closes it. Fits the window when the window is small.
public struct OverlaySheet<Content: View>: View {
    let width: CGFloat
    let height: CGFloat
    /// As tall as what's inside (up to `height` and the window), instead of always `height`.
    let fitsContent: Bool
    let onClose: () -> Void
    @ViewBuilder let content: () -> Content

    public init(width: CGFloat = 860, height: CGFloat = 600, fitsContent: Bool = false, onClose: @escaping () -> Void, @ViewBuilder content: @escaping () -> Content) {
        self.width = width; self.height = height; self.fitsContent = fitsContent; self.onClose = onClose; self.content = content
    }

    @Environment(\.accessibilityReduceMotion) private var reduce
    /// The card grows in a little as the dim fades in (it only faded, with no sense of arriving; review, 28/10).
    @State private var shown = false

    public var body: some View {
        // A big surface takes the big radius: the sheet had the same 14 as the cards inside it.
        let shape = RoundedRectangle(cornerRadius: Radius.xl, style: .continuous)
        GeometryReader { window in
            ZStack {
                Color.black.opacity(0.5).ignoresSafeArea()
                    .contentShape(Rectangle())
                    .onTapGesture(perform: onClose)
                    .accessibilityHidden(true)
                content()
                    .modifier(SheetSize(width: min(width, window.size.width - Space.xl * 2),
                                        height: min(height, window.size.height - Space.xl * 2), fitsContent: fitsContent))
                    .background(shape.fill(Color.bg))
                    .clipShape(shape)
                    .overlay(shape.stroke(Color.border, lineWidth: 1))
                    .overlay(alignment: .topTrailing) {
                        IconButton("xmark", label: "Fechar", action: onClose)
                            .keyboardShortcut(.cancelAction)
                            .padding(Space.md)
                    }
                    .elevation(Elevation.modal)
                    .scaleEffect(shown || reduce ? 1 : 0.97)
                    // VoiceOver stays inside the sheet instead of walking into the dimmed window behind it.
                    .accessibilityAddTraits(.isModal)
                    .accessibilityAction(.escape, onClose)
            }
            .onAppear { withAnimation(Motion.snappy) { shown = true } }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

/// The sheet's size: fixed, or as tall as its content up to `height`.
private struct SheetSize: ViewModifier {
    let width: CGFloat, height: CGFloat, fitsContent: Bool
    func body(content: Content) -> some View {
        if fitsContent { HugHeight(maxHeight: height) { content.frame(width: width) } }
        else { content.frame(width: width, height: height) }
    }
}

/// Offers its content up to `maxHeight` and takes the height the content uses (a plain
/// `frame(maxHeight:)` would take all of it, leaving the sheet's background mostly empty).
private struct HugHeight: SwiftUI.Layout {
    let maxHeight: CGFloat
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let cap = min(proposal.height ?? maxHeight, maxHeight)
        let size = subviews.first?.sizeThatFits(ProposedViewSize(width: proposal.width, height: cap)) ?? .zero
        return CGSize(width: size.width, height: min(size.height, cap))
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
    }
}

/// A choice shown as its current value and a small chevron ("Seguir o sistema ⌄"), the way the
/// settings rows put their control on the right. Opens a menu with the options.
public struct ChoiceMenu<T: Hashable>: View {
    let options: [(T, String)]
    @Binding var selection: T
    public init(_ options: [(T, String)], selection: Binding<T>) { self.options = options; _selection = selection }
    public var body: some View {
        Menu {
            ForEach(options, id: \.0) { value, title in
                Button { selection = value } label: {
                    if value == selection { Label(loc(title), systemImage: "checkmark") } else { Text(loc(title)) }
                }
            }
        } label: {
            ChoiceLabel(options.first { $0.0 == selection }?.1 ?? "")
        }
        #if os(macOS)
        .menuStyle(.borderlessButton)
        #endif
        .menuIndicator(.hidden)
        .fixedSize()
    }
}

/// What a choice shows when closed: its value and a small chevron, no box (every selector in the
/// app looks like this, on the Mac and the iPhone).
public struct ChoiceLabel: View {
    let text: String
    public init(_ text: String) { self.text = text }
    public var body: some View {
        // One Text: a menu label on the Mac puts a separate image first, before the words.
        (Text(loc(text) + "  ").foregroundStyle(Color.text)
         + Text(Image(systemName: "chevron.down")).font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.textMuted))
            .textStyle(.small)
            .lineLimit(1)
    }
}

/// A choice with the app's look (ChoiceLabel) and the system menu's options: the same tagged
/// rows, sections and dividers a Picker takes, the chosen one checked.
public struct SelectMenu<T: Hashable, Content: View>: View {
    let title: String
    @Binding var selection: T
    let content: Content
    /// `title` is what the closed menu shows: the chosen option's name.
    public init(_ title: String, selection: Binding<T>, @ViewBuilder content: () -> Content) {
        self.title = title; _selection = selection; self.content = content()
    }
    public var body: some View {
        Menu {
            Picker(title, selection: $selection) { content }.pickerStyle(.inline).labelsHidden()
        } label: {
            // iPhone: 44 pt for the finger inside the label (a reach added outside a Menu doesn't count).
            ChoiceLabel(title).touchReach(y: 12)
        }
        #if os(macOS)
        .menuStyle(.borderlessButton)
        #endif
        .menuIndicator(.hidden)
        .fixedSize()
        .accessibilityValue(title)
    }
}

/// The left column of a settings window: an icon and a name per page, the open one highlighted.
public struct SideTab: View {
    let title: String
    let symbol: String
    let selected: Bool
    let action: () -> Void
    @State private var hover = false
    public init(_ title: String, symbol: String, selected: Bool, action: @escaping () -> Void) {
        self.title = title; self.symbol = symbol; self.selected = selected; self.action = action
    }
    public var body: some View {
        Button(action: action) {
            HStack(spacing: Space.sm) {
                Image(systemName: symbol).font(.system(size: 14)).frame(width: 18)
                    .foregroundStyle(selected ? Color.accent : Color.textMuted)
                Text(loc(title)).textStyle(.body).fontWeight(selected ? .medium : .regular).foregroundStyle(Color.text)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Space.sm).scaledHeight(30, like: .body)
            .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous)
                .fill(selected ? Color.surface2 : (hover ? Color.surfaceHover : .clear)))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        #if os(macOS)
        .onHover { hover = $0 }
        #endif
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
