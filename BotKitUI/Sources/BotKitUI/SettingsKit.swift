// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// The pieces of Ajustes (Alex, 25/10: "as configurações completas não me agradam, texto feio, UI/UX feio";
// the new look he approved in design/settings-mac): white cards on a lighter page, one line that says what
// happens, one kind of control for each job (a switch to turn on, a value to pick, blue text to open),
// and every window that opens built the same way.

public extension Color {
    /// The page behind the cards: a touch darker than them, so a card reads as one block (the `canvas` token).
    static var settingsCanvas: Color { .canvas }
    /// A card of rows.
    static let settingsCard = Color.adaptive(light: (255, 255, 255), dark: (36, 36, 36))
}

/// The page's name and one sentence on what it's for.
public struct SettingsPageHeader: View {
    let title: String
    let lede: String
    public init(_ title: String, lede: String) { self.title = title; self.lede = lede }
    public var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            // "Salvo" by the title for a moment after a change: everything saves by itself (Alex, 12/11).
            HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                // The screen titles' face (SF Pro Expanded bold), as the iPhone's Ajustes and Atividade (14/11).
                Text(loc(title)).screenTitleFont(22).foregroundStyle(Color.text)
                SavedBadge()
            }
            Text(lede).textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.bottom, Space.xs)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// A coloured tile with a white glyph, before a row's title (Avisos, Cérebros, the modals).
public struct SettingsIcon: View {
    let symbol: String
    let tint: Color
    var size: CGFloat = 28
    /// The tint comes from the apps (accent, success, teal…): on the bright ones of dark mode a white glyph was under 3:1.
    @Environment(\.self) private var environment
    public init(_ symbol: String, tint: Color, size: CGFloat = 28) { self.symbol = symbol; self.tint = tint; self.size = size }
    public var body: some View {
        Image(systemName: symbol).font(.system(size: size * 0.5, weight: .semibold)).foregroundStyle(tint.glyph(in: environment))
            .frame(width: size, height: size)
            .background(RoundedRectangle(cornerRadius: size * 0.25, style: .continuous).fill(tint))
            .accessibilityHidden(true)
    }
}

/// Blue text that opens something (Definir, Abrir, Trocar…); red when it deletes. The one button of a row.
public struct SettingsLinkStyle: ButtonStyle {
    var destructive = false
    @Environment(\.isEnabled) private var enabled
    public init(destructive: Bool = false) { self.destructive = destructive }
    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .textStyle(.body).fontWeight(.medium).lineLimit(1).fixedSize()
            .foregroundStyle(!enabled ? Color.textSubtle : destructive ? Color.danger : Color.link)
            .opacity(configuration.isPressed ? 0.6 : 1)
            .padding(.vertical, 4).contentShape(Rectangle())
    }
}

public extension ButtonStyle where Self == SettingsLinkStyle {
    static var settingsLink: SettingsLinkStyle { SettingsLinkStyle() }
    static var settingsDanger: SettingsLinkStyle { SettingsLinkStyle(destructive: true) }
}

/// A grey value with ⌃⌄ that opens a menu: the picked option's name.
public struct SettingsValueLabel: View {
    let text: String
    var chevron = "chevron.up.chevron.down"
    public init(_ text: String, chevron: String = "chevron.up.chevron.down") { self.text = text; self.chevron = chevron }
    public var body: some View {
        HStack(spacing: 4) {
            Text(loc(text)).textStyle(.body).foregroundStyle(Color.textMuted).lineLimit(1)
            Image(systemName: chevron).font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.textSubtle)
        }
        .fixedSize()
    }
}

/// A plain line at the bottom of a card (a lock and what always asks, a note).
public struct SettingsNote: View {
    let text: String
    var symbol: String? = nil
    public init(_ text: String, symbol: String? = nil) { self.text = text; self.symbol = symbol }
    public var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
            if let symbol { Image(systemName: symbol).font(.system(size: 11)).foregroundStyle(Color.textSubtle) }
            Text(loc(text)).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Choices that change a lot side by side, each with one sentence (Comandos no Mac), instead of a menu.
public struct ChoiceCards<T: Hashable>: View {
    public struct Option {
        let id: T; let symbol: String; let title: String; let detail: String
        public init(_ id: T, symbol: String, title: String, detail: String) { self.id = id; self.symbol = symbol; self.title = title; self.detail = detail }
    }
    let options: [Option]
    let selection: T
    let pick: (T) -> Void
    @Environment(\.accentColors) private var accent
    public init(_ options: [Option], selection: T, pick: @escaping (T) -> Void) { self.options = options; self.selection = selection; self.pick = pick }
    public var body: some View {
        HStack(alignment: .top, spacing: Space.sm) {
            ForEach(options, id: \.id) { o in
                let on = o.id == selection
                Button { pick(o.id) } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Image(systemName: on ? "checkmark.circle.fill" : o.symbol).font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(on ? Color.accent : Color.textSubtle)
                            Text(o.title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                        }
                        Text(o.detail).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(maxWidth: .infinity, minHeight: 58, alignment: .topLeading)
                    .padding(Space.sm + 2)
                    .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(on ? Color.accent.opacity(0.08) : .clear))
                    .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(on ? Color.accent : Color.border, lineWidth: on ? 1.5 : 1))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(Space.md)
    }
}

// MARK: Modals

/// Every window that opens from Ajustes: an icon tile, the title, one line under it, what to fill in,
/// and at the bottom Cancelar with the main action on the right (red when it deletes).
public struct ModalSheet<Content: View>: View {
    let symbol: String?
    let tint: Color
    let title: String
    let subtitle: String?
    var width: CGFloat
    let content: Content
    let footer: AnyView
    public init(symbol: String? = nil, tint: Color = .tileGraphite, title: String, subtitle: String? = nil, width: CGFloat = 460,
                @ViewBuilder content: () -> Content, @ViewBuilder footer: () -> some View) {
        self.symbol = symbol; self.tint = tint; self.title = title; self.subtitle = subtitle; self.width = width
        self.content = content(); self.footer = AnyView(footer())
    }
    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: Space.sm + 4) {
                if let symbol { SettingsIcon(symbol, tint: tint, size: 36) }
                VStack(alignment: .leading, spacing: 3) {
                    // The title token, like every sheet's title (10/11; was 15.5).
                    Text(loc(title)).textStyle(.title).foregroundStyle(Color.text).fixedSize(horizontal: false, vertical: true)
                    if let subtitle { Text(loc(subtitle)).textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true) }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 24).padding(.top, 22)
            VStack(alignment: .leading, spacing: Space.sm + 4) { content }
                .padding(.horizontal, 24).padding(.top, 18)
            HStack(spacing: Space.xs) { footer }
                .padding(.horizontal, 24).padding(.top, 18).padding(.bottom, 20)
        }
        #if os(macOS)
        .frame(width: width)
        .background(Color.settingsCard)
        #else
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.settingsCard)
        .presentationDetents([.medium, .large])
        #endif
    }
}

/// The footer of a ModalSheet: something quiet on the left (optional), then Cancelar and the action.
public struct ModalButtons: View {
    let cancel: String
    let action: String?
    var destructive = false
    var enabled = true
    var busy = false
    let note: String?
    let onCancel: () -> Void
    let onAction: () -> Void
    public init(cancel: String = "Cancelar", action: String? = nil, destructive: Bool = false, enabled: Bool = true, busy: Bool = false,
                note: String? = nil, onCancel: @escaping () -> Void, onAction: @escaping () -> Void = {}) {
        self.cancel = cancel; self.action = action; self.destructive = destructive; self.enabled = enabled; self.busy = busy
        self.note = note; self.onCancel = onCancel; self.onAction = onAction
    }
    public var body: some View {
        if let note { Text(loc(note)).textStyle(.small).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true) }
        Spacer(minLength: Space.sm)
        Button(loc(cancel), action: onCancel).buttonStyle(BotButtonStyle(.secondary, size: .md)).keyboardShortcut(.cancelAction)
        if let action {
            Button(loc(action), action: onAction).buttonStyle(BotButtonStyle(destructive ? .danger : .primary, size: .md, loading: busy))
                .keyboardShortcut(.defaultAction).disabled(!enabled || busy)
        }
    }
}

/// "Apagar …?": a small centred window with the question, what happens, and two equal buttons. With
/// `typing`, the action waits until that word is written (Excluir conta).
public struct ConfirmSheet: View {
    let symbol: String
    let tint: Color
    let title: String
    let message: String
    let action: String
    var destructive = true
    var typing: String? = nil
    let onCancel: () -> Void
    let onConfirm: () -> Void
    @State private var typed = ""
    public init(symbol: String, tint: Color = .tileRed, title: String, message: String, action: String, destructive: Bool = true,
                typing: String? = nil, onCancel: @escaping () -> Void, onConfirm: @escaping () -> Void) {
        self.symbol = symbol; self.tint = tint; self.title = title; self.message = message; self.action = action
        self.destructive = destructive; self.typing = typing; self.onCancel = onCancel; self.onConfirm = onConfirm
    }
    public var body: some View {
        let ready = typing.map { typed.trimmingCharacters(in: .whitespaces).uppercased() == $0 } ?? true
        VStack(spacing: Space.sm) {
            SettingsIcon(symbol, tint: tint, size: 36).padding(.bottom, 4)
            Text(loc(title)).textStyle(.title).foregroundStyle(Color.text).multilineTextAlignment(.center)
            Text(message).textStyle(.body).foregroundStyle(Color.textMuted).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            if let typing {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Para confirmar, escreva \(typing)").textStyle(.small).foregroundStyle(Color.textMuted)
                    // The app's floating field, not the system's rounded box (10/11).
                    FloatingField(typing, text: $typed, autofocus: true)
                }
                .padding(.top, Space.xs)
            }
            HStack(spacing: Space.xs) {
                // The label fills the button, so the two are the same width (the frame outside only spaced them).
                Button(action: onCancel) { Text("Cancelar").frame(maxWidth: .infinity) }.buttonStyle(BotButtonStyle(.secondary, size: .md))
                    .keyboardShortcut(.cancelAction)
                Button(action: onConfirm) { Text(loc(action)).frame(maxWidth: .infinity) }.buttonStyle(BotButtonStyle(destructive ? .danger : .primary, size: .md))
                    .keyboardShortcut(.defaultAction)
                    .disabled(!ready)
            }
            .padding(.top, Space.sm)
        }
        .padding(24)
        .frame(width: 360)
        .background(Color.settingsCard)
    }
}

public extension View {
    /// A question before something that can't be undone, in the app's own small window (ConfirmSheet): the system's
    /// glass dialog had red words on a red button, and its title and button didn't always agree (Alex, 28/10).
    func confirmSheet(_ title: String, isPresented: Binding<Bool>, symbol: String = "trash", tint: Color = .tileRed,
                      message: String, action: String, destructive: Bool = true, onConfirm: @escaping () -> Void) -> some View {
        sheet(isPresented: isPresented) {
            ConfirmSheet(symbol: symbol, tint: tint, title: title, message: message, action: action, destructive: destructive,
                         onCancel: { isPresented.wrappedValue = false }, onConfirm: { isPresented.wrappedValue = false; onConfirm() })
        }
    }
    /// The same, about one thing (a Bot, a memory, a skill): shown while `item` has it.
    func confirmSheet<T>(item: Binding<T?>, symbol: String = "trash", tint: Color = .tileRed, title: @escaping (T) -> String,
                         message: @escaping (T) -> String, action: @escaping (T) -> String, destructive: Bool = true,
                         onConfirm: @escaping (T) -> Void) -> some View {
        sheet(isPresented: Binding(get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } })) {
            if let v = item.wrappedValue {
                ConfirmSheet(symbol: symbol, tint: tint, title: title(v), message: message(v), action: action(v), destructive: destructive,
                             onCancel: { item.wrappedValue = nil }, onConfirm: { item.wrappedValue = nil; onConfirm(v) })
            }
        }
    }
}

/// A list inside a modal: rows with a hairline between them, in a thin rounded frame.
public struct ModalList<Content: View>: View {
    let content: Content
    public init(@ViewBuilder content: () -> Content) { self.content = content() }
    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Group(subviews: content) { rows in
                ForEach(Array(rows.enumerated()), id: \.element.id) { i, row in
                    if i > 0 { Rectangle().fill(Color.border.opacity(0.6)).frame(height: 1) }
                    row.padding(.horizontal, Space.sm + 2).padding(.vertical, Space.xs + 2)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
    }
}

/// A field's name above it, in a modal.
public struct ModalLabel: View {
    let text: String
    public init(_ text: String) { self.text = text }
    public var body: some View { Text(loc(text)).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textMuted).padding(.bottom, -6) }
}
