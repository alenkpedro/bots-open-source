// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

// The app's own right-click menu: a dark card like the rest of Bots (not the system's), drawn
// over the whole window at the pointer, so a menu from the sidebar isn't clipped by it.
//
//   someView.appMenu(id: "conv-\(id)") { [.item("pin", "Fixar") { … }, .divider, …] }
//
// Right click on a view with .appMenu opens its card; a click elsewhere or Esc closes it.
// "…" buttons open the same card with model.showMenu(_:).

enum AppMenuItem: Identifiable {
    case item(_ symbol: String, _ title: String, destructive: Bool = false, _ action: () -> Void)
    case divider
    /// A row of anything (the message's reactions).
    case custom(AnyView)
    /// A row with a quiet value on the right ("Uso · 23 tarefas este mês").
    case detail(_ symbol: String, _ title: String, _ value: String, _ action: () -> Void)
    /// A row that opens more rows beside it on hover ("Suporte ›").
    case submenu(_ symbol: String, _ title: String, _ items: [AppMenuItem])

    var id: String {
        switch self {
        case .item(_, let title, _, _), .detail(_, let title, _, _), .submenu(_, let title, _): "i-\(title)"
        case .divider: UUID().uuidString
        case .custom: UUID().uuidString
        }
    }
}

struct AppMenuState {
    let items: [AppMenuItem]
    /// Where it opens, in the window's coordinates (top left origin).
    let at: CGPoint
}

extension AppModel {
    /// Opens a menu at the pointer (for "…" buttons).
    func showMenu(_ items: [AppMenuItem]) {
        guard let window = NSApp.keyWindow ?? NSApp.mainWindow else { return }
        let p = window.mouseLocationOutsideOfEventStream
        withAnimation(.easeOut(duration: Motion.fast)) {
            appMenu = AppMenuState(items: items, at: CGPoint(x: p.x, y: (window.contentView?.bounds.height ?? 0) - p.y))
        }
    }
    func closeMenu() {
        withAnimation(.easeOut(duration: Motion.fast)) { appMenu = nil }
        appMenuHovered = false
    }

    /// Right click on a view with .appMenu opens its card; a click elsewhere or Esc closes it.
    func installAppMenuMonitor() -> Any? {
        NSEvent.addLocalMonitorForEvents(matching: [.rightMouseDown, .leftMouseDown, .keyDown]) { [weak self] e in
            guard let self else { return e }
            // Control-click is the right click of a trackpad or mouse without one: it opens the same card.
            let secondary = e.type == .rightMouseDown || (e.type == .leftMouseDown && e.modifierFlags.contains(.control))
            switch e.type {
            case _ where secondary:
                if let target = self.menuTarget ?? self.menuFallback, let window = e.window {
                    let p = e.locationInWindow
                    withAnimation(.easeOut(duration: Motion.fast)) {
                        self.appMenu = AppMenuState(items: target.items(), at: CGPoint(x: p.x, y: (window.contentView?.bounds.height ?? 0) - p.y))
                    }
                    return nil
                }
                if self.appMenu != nil { self.closeMenu() }
            case .leftMouseDown:
                if self.appMenu != nil && !self.appMenuHovered { self.closeMenu() }
            case .keyDown where e.keyCode == 53:
                if self.appMenu != nil { self.closeMenu(); return nil }
            default: break
            }
            return e
        }
    }
}

/// What's under the pointer that has a menu.
struct MenuTarget {
    let id: String
    let items: () -> [AppMenuItem]
}

extension View {
    func appMenu(id: String, _ items: @escaping () -> [AppMenuItem]) -> some View {
        modifier(AppMenuSource(id: id, items: items))
    }
}

extension View {
    /// The menu of this area's empty space: a right click where no row has its own menu.
    func appMenuBackground(id: String, _ items: @escaping () -> [AppMenuItem]) -> some View {
        modifier(AppMenuBackground(id: id, items: items))
    }
}

private struct AppMenuBackground: ViewModifier {
    @Environment(AppModel.self) private var model
    let id: String
    let items: () -> [AppMenuItem]
    func body(content: Content) -> some View {
        content.onHover { inside in
            if inside { model.menuFallback = MenuTarget(id: id, items: items) }
            else if model.menuFallback?.id == id { model.menuFallback = nil }
        }
    }
}

private struct AppMenuSource: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    let id: String
    let items: () -> [AppMenuItem]
    func body(content: Content) -> some View {
        content.onHover { inside in
            if inside { model.menuTarget = MenuTarget(id: id, items: items) }
            else if model.menuTarget?.id == id { model.menuTarget = nil }
        }
        // The card opens only on a right click: VoiceOver gets the same rows as actions
        // (VO-Command-Space), so Editar, Fixar or Mover para aren't mouse-only.
        .accessibilityActions {
            if voiceOver {
                ForEach(Array(AppMenuItem.actions(items()).enumerated()), id: \.offset) { _, a in
                    Button(a.title, action: a.run)
                }
            }
        }
    }
}

extension AppMenuItem {
    /// The menu's rows as plain actions, a submenu's rows named after it ("Suporte: Relatar um problema").
    static func actions(_ items: [AppMenuItem], prefix: String = "") -> [(title: String, run: () -> Void)] {
        items.flatMap { item -> [(title: String, run: () -> Void)] in
            switch item {
            case .item(_, let title, _, let action), .detail(_, let title, _, let action): [(prefix + title, action)]
            case .submenu(_, let title, let sub): actions(sub, prefix: prefix + title + ": ")
            case .divider, .custom: []
            }
        }
    }
}

/// The open menu, over the window (RootView puts it there).
struct AppMenuLayer: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        GeometryReader { geo in
            if let menu = model.appMenu {
                AppMenuCard(items: menu.items)
                    .fixedSize()
                    .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
                    .offset(x: min(menu.at.x, geo.size.width - size.width - 8),
                            y: menu.at.y + size.height + 12 > geo.size.height ? max(8, menu.at.y - size.height - 4) : menu.at.y + 4)
                    .transition(.pop(scale: 0.97, anchor: .topLeading, reduce: reduceMotion))   // only fades with Reduzir movimento
            }
        }
        .ignoresSafeArea()
    }
    @State private var size: CGSize = .zero
}

struct AppMenuCard: View {
    @Environment(AppModel.self) private var model
    let items: [AppMenuItem]
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                switch item {
                case .item(let symbol, let title, let destructive, let action):
                    AppMenuRow(symbol: symbol, title: title, destructive: destructive) { model.closeMenu(); action() }
                case .divider:
                    Rectangle().fill(Color.border).frame(height: 1).padding(.horizontal, Space.sm).padding(.vertical, Space.xxs)
                case .custom(let view):
                    view
                case .detail(let symbol, let title, let value, let action):
                    AppMenuRow(symbol: symbol, title: title, destructive: false, value: value, chevron: true) { model.closeMenu(); action() }
                case .submenu(let symbol, let title, let items):
                    AppSubmenuRow(symbol: symbol, title: title, items: items)
                }
            }
        }
        .padding(Space.xxs)
        .frame(minWidth: 240, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border.opacity(0.8), lineWidth: 1))
        .compositingGroup().elevation(Elevation.pop)
        .onHover { model.appMenuHovered = $0 }
    }
}

private struct AppMenuRow: View {
    let symbol: String
    let title: String
    let destructive: Bool
    var value: String? = nil
    var chevron = false
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            HStack(spacing: Space.sm) {
                Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(destructive ? Color.danger : Color.textMuted).frame(width: 22)
                Text(title).textStyle(.body).foregroundStyle(destructive ? Color.danger : Color.text).lineLimit(1)
                Spacer(minLength: Space.md)
                if let value { Text(value).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1) }
                if chevron { Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textMuted) }
            }
            .padding(.horizontal, Space.sm).frame(height: 38)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(hover ? Color.surface2 : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
    }
}

/// "Suporte ›": its rows open beside it while the pointer is on the row or on them.
private struct AppSubmenuRow: View {
    let symbol: String
    let title: String
    let items: [AppMenuItem]
    @State private var onRow = false
    @State private var onSub = false
    @State private var open = false
    var body: some View {
        HStack(spacing: Space.sm) {
            Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(Color.textMuted).frame(width: 22)
            Text(title).textStyle(.body).foregroundStyle(Color.text).lineLimit(1)
            Spacer(minLength: Space.md)
            Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textMuted)
        }
        .padding(.horizontal, Space.sm).frame(height: 38)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(open ? Color.surface2 : .clear))
        .contentShape(Rectangle())
        .onHover { onRow = $0; update() }
        // Beside the menu, not over it: a zero-width frame on the row's right edge, the rows spilling
        // out to the right. Anchored at the bottom, since this menu opens at the window's bottom.
        .overlay(alignment: .bottomTrailing) {
            if open {
                AppMenuCard(items: items)
                    .fixedSize()
                    .onHover { onSub = $0; update() }
                    .frame(width: 0, alignment: .leading)
                    .offset(x: Space.sm + Space.xxs, y: Space.xxs)
                    .transition(.opacity)
            }
        }
        .zIndex(open ? 1 : 0)
    }
    /// A short grace period, so moving the pointer from the row to the rows beside it doesn't close them.
    private func update() {
        if onRow || onSub { withAnimation(.easeOut(duration: Motion.fast)) { open = true }; return }
        Task { try? await Task.sleep(for: .milliseconds(180)); if !onRow && !onSub { withAnimation(.easeOut(duration: Motion.fast)) { open = false } } }
    }
}

/// The reactions row at the top of a message's menu.
struct AppMenuReactions: View {
    @Environment(AppModel.self) private var model
    let message: Message
    var body: some View {
        let mine = model.myReactions(on: message)
        VStack(spacing: Space.xxs) {
            HStack(spacing: Space.xxs) {
                ForEach(reactionChoices, id: \.self) { e in
                    ReactionChip(emoji: e, on: mine.contains(e)) { model.toggleReaction(message, e); model.closeMenu() }
                }
            }
            .padding(.horizontal, Space.xxs).padding(.top, Space.xxs)
            Rectangle().fill(Color.border).frame(height: 1).padding(.horizontal, Space.sm).padding(.vertical, Space.xxs)
        }
    }
}

private struct ReactionChip: View {
    let emoji: String
    let on: Bool
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            Text(emoji).textStyle(.display).fontWeight(.regular).frame(width: 38, height: 38)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(on || hover ? Color.surface2 : .clear))
                // A nudge, not a jump: 1.12 crowded the next chip (10/11).
                .scaleEffect(hover ? 1.06 : 1)
                .motion(.easeOut(duration: Motion.fast), value: hover)
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .accessibilityLabel(on ? "Remover reação \(emoji)" : "Reagir com \(emoji)")
    }
}

extension View {
    /// A dialog drawn over the window (a dimmed layer and a card): VoiceOver stays inside it instead of
    /// walking into the sidebar and chat behind the dim.
    func dialogModal() -> some View {
        accessibilityElement(children: .contain).accessibilityAddTraits(.isModal)
    }
}
