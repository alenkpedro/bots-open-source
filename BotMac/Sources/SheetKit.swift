// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

// The pieces of the group's sheets and pickers, on the Mac and the iPhone (Iago's redesign, approved by
// Alex 26/10): a sheet with its title, one line beside it and ✕; what's in it in rounded groups; and one
// picker with search, mascot and groups instead of a system menu of bare names that ran past the window.

/// A group's part (Membros, Pessoas, Regras…) in a window of its own.
struct PartSheet<Content: View>: View {
    @Environment(\.dismiss) private var dismiss
    let title: String
    var subtitle: String? = nil
    var width: CGFloat = 480
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                Text(loc(title)).textStyle(.title).foregroundStyle(Color.text)
                if let subtitle { Text(loc(subtitle)).textStyle(.small).foregroundStyle(Color.textMuted) }
                Spacer(minLength: Space.sm)
                // The app's own ✕, with its hover and press (it was a bare glyph; review, 09/11).
                IconButton("xmark", label: "Fechar", size: 26) { dismiss() }.keyboardShortcut(.cancelAction)
            }
            .padding(.horizontal, 20).padding(.top, 16)
            ScrollView {
                VStack(alignment: .leading, spacing: Space.lg) { content() }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20).padding(.top, Space.md).padding(.bottom, Space.xs)
            }
            .frame(maxHeight: 560)
            .fixedSize(horizontal: false, vertical: true)
            HStack {
                Spacer()
                Button("Pronto") { dismiss() }.buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction)
            }
            .padding(.horizontal, 20).padding(.top, Space.sm).padding(.bottom, 18)
        }
        #if os(macOS)
        .frame(width: width)
        #endif
        .background(Color.settingsCard)
    }
}

/// A short one-line field inside a card (a role, a new task's title): the app's field look, smaller.
/// The compact field for rows of short inputs (a cargo, a name next to a role), bordered like FloatingField.
/// It lives with the sheets' pieces so every target that builds a sheet has it (10/11).
struct QuietField: ViewModifier {
    func body(content: Content) -> some View {
        content.textFieldStyle(.plain)
            .padding(.horizontal, Space.sm).frame(minHeight: 34)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).strokeBorder(Color.borderInput, lineWidth: 1))
    }
}

/// One name to type (Renomear, Outra conta, Nome da conta) in the app's sheet, like BotEditSheet: the floating
/// field with the cursor in it, Return or the button does it, Esc or Cancelar closes. It replaced the system's
/// alert with a text field (10/11). Optional names (`required: false`) keep the alert's fallback in `onAction`.
struct NameSheet: View {
    let title: String
    var subtitle: String? = nil
    let field: String
    let action: String
    @Binding var text: String
    var required = false
    let onCancel: () -> Void
    let onAction: () -> Void
    /// Return in the field and the default button can both arrive: do it once.
    @State private var done = false

    var body: some View {
        ModalSheet(title: title, subtitle: subtitle, width: 400) {
            FloatingField(field, text: $text, autofocus: true, onSubmit: submit)
        } footer: {
            ModalButtons(action: action, enabled: ready, onCancel: onCancel, onAction: submit)
        }
    }

    private var ready: Bool { !required || !oneLine(text).isEmpty }
    private func submit() {
        guard ready, !done else { return }
        done = true
        onAction()
    }
}

/// A section of a sheet: its name small above, then its rows in one rounded group with a hairline between them.
struct SheetSection<Content: View>: View {
    var title: String? = nil
    var note: String? = nil
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            if let title {
                Text(loc(title)).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted).accessibilityAddTraits(.isHeader)
            }
            if let note { Text(loc(note)).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true) }
            VStack(alignment: .leading, spacing: 0) {
                Group(subviews: content()) { rows in
                    ForEach(Array(rows.enumerated()), id: \.element.id) { i, row in
                        if i > 0 { Rectangle().fill(Color.border).frame(height: 1) }
                        row.padding(.horizontal, Space.sm + 4).padding(.vertical, Space.sm)
                            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                    }
                }
            }
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2.opacity(0.55)))
            .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
        }
    }
}

extension View {
    /// A popover's content on a solid background instead of the system's glass, where the text fought the
    /// blurred mascots behind it (Iago, approved by Alex 26/10).
    func solidPopover() -> some View { background(Color.surface).presentationBackground(Color.surface) }
}

/// A small label after a name: Líder (accent), Dono or Admin (neutral), a request's kind.
struct RowTag: View {
    let text: String
    var tint: Color? = nil
    var symbol: String? = nil
    var body: some View {
        HStack(spacing: 3) {
            if let symbol { Image(systemName: symbol).font(.system(size: 9, weight: .bold)) }
            Text(loc(text)).scaledFont(size: 11, weight: .semibold)
        }
        .foregroundStyle(tint ?? Color.textMuted)
        .padding(.horizontal, 6).frame(height: 18)
        .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill((tint ?? Color.textMuted).opacity(tint == nil ? 0.14 : 0.16)))
    }
}

/// The square behind a row's symbol (a permission, an app, "Convidar pessoas").
struct TileIcon: View {
    let symbol: String
    var size: CGFloat = 30
    var tint: Color = Color.text
    var body: some View {
        Image(systemName: symbol).font(.system(size: size * 0.45, weight: .medium)).foregroundStyle(tint)
            .frame(width: size, height: size)
            .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.surfaceHover))
    }
}

/// The ⋯ at the end of a row, with its actions.
struct RowMore<Items: View>: View {
    let label: String
    @ViewBuilder let items: () -> Items
    var body: some View {
        Menu { items() } label: {
            Image(systemName: "ellipsis").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.textMuted)
                .frame(width: 28, height: 28).contentShape(Rectangle())
        }
        #if os(macOS)
        .menuStyle(.borderlessButton)
        #endif
        .menuIndicator(.hidden).fixedSize()
        .accessibilityLabel(label)
    }
}

// MARK: the picker

/// One choice in a SearchPicker.
struct PickItem: Identifiable {
    let id: String
    let title: String
    var subtitle: String = ""
    /// The group it shows under; groups keep the order they first appear in.
    var section: String = ""
    var leading: AnyView? = nil
}

/// A list to pick from, with search, in a popover: "Buscar entre 21 Bots", "4 de 21" as you type, groups,
/// ↑ ↓ and Return. Fixed height with scrolling, so it never runs past the window.
struct SearchPicker: View {
    let items: [PickItem]
    /// "Bots", "motores": what the search counts.
    var noun = "Bots"
    var selected: String? = nil
    var footer: String? = nil
    let onPick: (String) -> Void
    @State private var query = ""
    @State private var highlighted: String?
    @FocusState private var focused: Bool

    private var shown: [PickItem] {
        let q = query.trimmingCharacters(in: .whitespaces).folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil)
        guard !q.isEmpty else { return items }
        return items.filter { ($0.title + " " + $0.subtitle).folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil).contains(q) }
    }

    var body: some View {
        let list = shown
        let sections = list.reduce(into: [String]()) { if !$0.contains($1.section) { $0.append($1.section) } }
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: Space.xs) {
                Image(systemName: "magnifyingglass").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.textSubtle)
                TextField("Buscar entre \(items.count) \(loc(noun))", text: $query)
                    .textFieldStyle(.plain).textStyle(.body).focused($focused)
                    .onSubmit { if let id = highlighted ?? list.first?.id { onPick(id) } }
                    #if os(macOS)
                    .onKeyPress(.downArrow) { move(1, in: list); return .handled }
                    .onKeyPress(.upArrow) { move(-1, in: list); return .handled }
                    #endif
                if !query.isEmpty { Text("\(list.count) de \(items.count)").textStyle(.small).foregroundStyle(Color.textSubtle).monospacedDigit() }
            }
            .padding(.horizontal, Space.sm).frame(height: 32)
            .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.bg))
            .overlay(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).stroke(focused ? Color.accent : Color.border, lineWidth: focused ? 1.5 : 1))
            .padding(Space.sm)
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(sections, id: \.self) { section in
                            if !section.isEmpty {
                                Text(loc(section)).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                                    .padding(.horizontal, Space.sm + 4).padding(.top, Space.sm).padding(.bottom, 4)
                            }
                            ForEach(list.filter { $0.section == section }) { item in row(item).id(item.id) }
                        }
                        if list.isEmpty {
                            Text("Nada com “\(query)”").textStyle(.small).foregroundStyle(Color.textMuted).padding(Space.md)
                        }
                    }
                    .padding(.bottom, Space.xs)
                }
                .frame(maxHeight: 360)
                .fixedSize(horizontal: false, vertical: true)
                .onChange(of: highlighted) { _, id in if let id { proxy.scrollTo(id) } }
            }
            if let footer {
                Rectangle().fill(Color.border).frame(height: 1)
                Text(footer).textStyle(.small).foregroundStyle(Color.textMuted).padding(.horizontal, Space.sm + 4).padding(.vertical, Space.sm)
            }
        }
        .frame(width: 320)
        .solidPopover()
        .onAppear { focused = true; highlighted = selected }
        .onChange(of: query) { _, _ in highlighted = shown.first?.id }
    }

    private func row(_ item: PickItem) -> some View {
        let on = highlighted == item.id
        return Button { onPick(item.id) } label: {
            HStack(spacing: Space.sm) {
                if let leading = item.leading { leading.frame(width: 24, height: 24) }
                VStack(alignment: .leading, spacing: 1) {
                    Text(loc(item.title)).scaledFont(size: 13, weight: .medium).foregroundStyle(Color.text).lineLimit(1)
                    if !item.subtitle.isEmpty { Text(loc(item.subtitle)).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1) }
                }
                Spacer(minLength: Space.xs)
                if item.id == selected { Image(systemName: "checkmark").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.accent) }
                else if on { Image(systemName: "plus.circle").font(.system(size: 14)).foregroundStyle(Color.accent) }
            }
            .padding(.horizontal, Space.sm).padding(.vertical, 6)
            .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(on ? Color.surfaceHover : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, Space.xs)
        .onHover { if $0 { highlighted = item.id } }
        .accessibilityLabel(item.subtitle.isEmpty ? item.title : "\(item.title), \(item.subtitle)")
    }

    private func move(_ step: Int, in list: [PickItem]) {
        guard !list.isEmpty else { return }
        let i = list.firstIndex { $0.id == highlighted } ?? (step > 0 ? -1 : list.count)
        highlighted = list[min(max(i + step, 0), list.count - 1)].id
    }
}

/// A row's choice that opens the SearchPicker (Líder, Motor, Modelo, Reserva): the chosen name, then the list.
struct PickerMenu: View {
    let title: String
    let items: [PickItem]
    var noun = "Bots"
    var selected: String? = nil
    let onPick: (String) -> Void
    @State private var open = false
    var body: some View {
        Button { open = true } label: { ChoiceLabel(title) }
            .buttonStyle(.plain)
            .accessibilityValue(title)
            .popover(isPresented: $open, arrowEdge: .bottom) {
                SearchPicker(items: items, noun: noun, selected: selected) { id in open = false; onPick(id) }
            }
    }
}

extension AppModel {
    /// Bots to pick, grouped by the team they're already in ("Sem equipe" first), as the picker shows them.
    func botPickItems(_ bots: [Bot]) -> [PickItem] {
        let teams = conversations.values.filter { $0.kind == "group" && $0.isTeam }.sorted { $0.createdAt < $1.createdAt }
        let items = bots.map { b -> PickItem in
            let team = teams.first { $0.botIds.contains(b.id) }
            return PickItem(id: b.id, title: b.name, subtitle: b.description.isEmpty ? (b.label ?? "") : b.description,
                            section: team.map { $0.title ?? AppModel.groupTitle($0, members($0)) } ?? "Sem equipe",
                            leading: AnyView(BotAvatar(name: b.name, seed: b.avatarSeed, size: 24, photo: b.avatarUrl)))
        }
        // "Sem equipe" first, then the teams in their order; inside each, as given.
        return items.filter { $0.section == "Sem equipe" } + items.filter { $0.section != "Sem equipe" }
    }
}
