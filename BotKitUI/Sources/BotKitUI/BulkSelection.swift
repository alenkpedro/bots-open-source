// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
#if os(macOS)
import AppKit
#endif

// Acting on many rows at once, with a pile and a real Desfazer (@perfil_exemplo's idea; Bento's spec, approved by Alex
// 22/10). One piece for every list (memories, skills, routines, pages, the team board, chats, rules): the list says
// which actions it has; the selection, the pile and the undo are the same everywhere.
//
// Deleting is deferred: the rows leave the list at once, but the server is only asked when the notice goes (8 s, or
// its ✕). Desfazer just brings them back: nothing was deleted yet. Leaving the screen or quitting confirms.

/// What happened to a batch, for the notice and for Desfazer.
public struct BulkBatch<ID: Hashable>: Identifiable {
    public let id = UUID()
    public let ids: [ID]
    /// "3 memórias apagadas", "2 Bots ocultos".
    public let label: String
    /// The first lines of the rows, for the cards of the pile.
    public let titles: [String]
    /// Deferred delete: runs when the notice goes; returns the ones that failed (they come back).
    let commit: (([ID]) async -> [ID])?
    /// Already applied (hide, pause, move): Desfazer runs this.
    let revert: (([ID]) -> Void)?
}

@MainActor @Observable
public final class BulkSelection<ID: Hashable> {
    /// The circles are on (Selecionar, ⌘A, or a first ⌘-click / drag).
    public var active = false
    public var selected: Set<ID> = []
    /// Rows waiting for their delete (hidden from the list until the notice goes).
    public private(set) var pending: Set<ID> = []
    /// The notice on screen, if any.
    public private(set) var batch: BulkBatch<ID>?
    /// How long the notice has left, 1 → 0 (the little bar).
    public private(set) var left: Double = 1
    /// Paused while the pointer is on the notice (or VoiceOver is on it).
    public var holding = false { didSet { if !holding { lastTick = .now } } }
    /// Rows put back by Desfazer, one after the other (for their entrance).
    public private(set) var returning: [ID: Int] = [:]
    /// The visible order, set by the list each time it draws (for ⇧-click ranges and drag selection).
    public var order: [ID] = []
    /// Where each row is, in the list's "bulk" space (drag selection).
    public var frames: [ID: CGRect] = [:]
    /// The error line after a failed delete ("Não deu para apagar 1").
    public private(set) var failure: String?

    public static var duration: Double { 8 }
    private var anchor: ID?
    private var clock: Task<Void, Never>?
    private var lastTick = Date()

    public init() {}

    // MARK: selecting

    public func isSelected(_ id: ID) -> Bool { selected.contains(id) }
    public func toggle(_ id: ID) { active = true; if selected.contains(id) { selected.remove(id) } else { selected.insert(id) }; anchor = id }
    /// ⇧-click: everything between the last one picked and this one.
    public func extend(to id: ID) {
        active = true
        guard let a = anchor, let i = order.firstIndex(of: a), let j = order.firstIndex(of: id) else { toggle(id); return }
        for k in min(i, j)...max(i, j) { selected.insert(order[k]) }
    }
    public func selectAll() { active = true; selected = Set(order) }
    public func start(with ids: Set<ID> = []) { active = true; selected = ids }
    public func clear() { selected = []; active = false; anchor = nil }
    /// The rows a drag rectangle touches (added to what was picked before the drag began).
    public func select(in rect: CGRect, keeping base: Set<ID>) {
        active = true
        selected = base.union(frames.filter { $0.value.intersects(rect) }.map(\.key))
    }

    /// What the list shows: without the rows waiting for their delete.
    public func visible<T: Identifiable>(_ items: [T]) -> [T] where T.ID == ID { items.filter { !pending.contains($0.id) } }

    // MARK: acting

    /// Deferred delete of the selected rows (or `ids`): gone from the list now, deleted when the notice goes.
    public func delete(_ ids: [ID]? = nil, label: String, titles: [String], commit: @escaping ([ID]) async -> [ID]) {
        let ids = ids ?? order.filter(selected.contains)
        guard !ids.isEmpty else { return }
        finishBatch()   // a notice already up: its delete happens now
        withAnimation(Motion.spring) { pending.formUnion(ids); clear() }
        show(BulkBatch(ids: ids, label: label, titles: titles, commit: commit, revert: nil))
    }

    /// An action already done (hide, pause, move): the notice offers to put it back.
    public func applied(_ ids: [ID]? = nil, label: String, titles: [String], revert: @escaping ([ID]) -> Void) {
        let ids = ids ?? order.filter(selected.contains)
        guard !ids.isEmpty else { return }
        finishBatch()
        withAnimation(Motion.spring) { clear() }
        show(BulkBatch(ids: ids, label: label, titles: titles, commit: nil, revert: revert))
    }

    /// Desfazer: the rows come back to their places, one after the other (40 ms apart).
    public func undo() {
        guard let b = batch else { return }
        clock?.cancel(); batch = nil
        if let revert = b.revert { revert(b.ids); return }
        for (i, id) in b.ids.enumerated() { returning[id] = i }
        Task { @MainActor in
            for id in b.ids {
                withAnimation(Motion.spring) { _ = self.pending.remove(id) }
                try? await Task.sleep(for: .milliseconds(40))
            }
            try? await Task.sleep(for: .milliseconds(400))
            self.returning = [:]
        }
    }

    /// The ✕, the end of the 8 s, leaving the screen: the delete happens now.
    public func finishBatch() {
        guard let b = batch else { return }
        clock?.cancel(); batch = nil
        guard let commit = b.commit else { return }
        Task { @MainActor in
            let failed = await commit(b.ids)
            withAnimation(Motion.spring) { self.pending.subtract(b.ids) }
            if !failed.isEmpty {
                self.failure = "Não deu para apagar \(failed.count)"
                try? await Task.sleep(for: .seconds(4))
                self.failure = nil
            }
        }
    }

    private func show(_ b: BulkBatch<ID>) {
        batch = b; left = 1; lastTick = .now; failure = nil
        clock?.cancel()
        clock = Task { @MainActor [weak self] in
            while let self, !Task.isCancelled, self.batch?.id == b.id {
                try? await Task.sleep(for: .milliseconds(100))
                if !self.holding {
                    let now = Date()
                    self.left -= now.timeIntervalSince(self.lastTick) / Self.duration
                    self.lastTick = now
                }
                if self.left <= 0 { self.finishBatch(); return }
            }
        }
    }
}

// MARK: - The row

public extension View {
    /// A row that can be picked: its circle on hover (Mac) or in selection mode, ⌘-click toggles, ⇧-click a range.
    /// `onHover: false`: the circle only in selection mode (a busy list like the sidebar, where a circle on every
    /// hover would push the rows sideways).
    func bulkRow<ID: Hashable>(_ id: ID, in selection: BulkSelection<ID>, label: String, onHover: Bool = true) -> some View {
        modifier(BulkRow(id: id, selection: selection, label: label, hoverCircle: onHover))
    }

    /// The list around the rows: drag a rectangle from the margin to pick several (Mac), slide over the circles (iPhone).
    func bulkList<ID: Hashable>(_ selection: BulkSelection<ID>) -> some View { modifier(BulkList(selection: selection)) }
}

struct BulkRow<ID: Hashable>: ViewModifier {
    let id: ID
    let selection: BulkSelection<ID>
    let label: String
    var hoverCircle = true
    @State private var hover = false
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.accentColors) private var accent

    func body(content: Content) -> some View {
        let picked = selection.isSelected(id)
        let showCircle = selection.active || (hover && hoverCircle)
        HStack(spacing: Space.xs) {
            if showCircle {
                BulkCircle(on: picked)
                    .onTapGesture { selection.toggle(id) }
                    .transition(.opacity.combined(with: .scale(scale: 0.6)))
            }
            content
        }
        .background(
            RoundedRectangle(cornerRadius: Radius.sm, style: .continuous)
                .fill(accent.fill.opacity(picked ? 0.12 : 0))
        )
        .overlay(
            RoundedRectangle(cornerRadius: Radius.sm, style: .continuous)
                .strokeBorder(accent.fill.opacity(picked ? 0.35 : 0), lineWidth: 1)
        )
        .contentShape(Rectangle())
        // While picking, a click anywhere on the row picks it: a layer on top takes the click, so the row's own
        // button (open the chat, the routine) doesn't run too.
        .overlay {
            if selection.active {
                Color.clear.contentShape(Rectangle()).onTapGesture {
                    #if os(macOS)
                    if NSEvent.modifierFlags.contains(.shift) { selection.extend(to: id); return }
                    #endif
                    selection.toggle(id)
                }
            }
        }
        #if os(macOS)
        .onHover { hover = $0 }
        // ⌘-click picks without the circles being on; ⇧-click a range.
        .simultaneousGesture(TapGesture().modifiers(.command).onEnded { selection.toggle(id) })
        .simultaneousGesture(TapGesture().modifiers(.shift).onEnded { selection.extend(to: id) })
        #endif
        .background(GeometryReader { g in Color.clear.preference(key: BulkFrames.self, value: [AnyHashable(id): g.frame(in: .named("bulk"))]) })
        .transition(reduce ? .opacity : .asymmetric(insertion: .scale(scale: 0.96, anchor: .top).combined(with: .opacity),
                                                   removal: .scale(scale: 0.85, anchor: .top).combined(with: .opacity).combined(with: .offset(y: -12))))
        .motion(Motion.spring, value: showCircle)
        .animation(.easeOut(duration: Motion.fast), value: picked)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(label)
        .accessibilityValue(selection.active ? (picked ? "Selecionada" : "Não selecionada") : "")
        .accessibilityAction(named: picked ? "Desmarcar" : "Selecionar") { selection.toggle(id) }
    }
}

/// The selection circle: empty, or filled with the accent and a check.
public struct BulkCircle: View {
    let on: Bool
    #if os(iOS)
    static let size: CGFloat = 22
    #else
    static let size: CGFloat = 16
    #endif
    @Environment(\.accentColors) private var accent
    public init(on: Bool) { self.on = on }
    public var body: some View {
        ZStack {
            Circle().strokeBorder(on ? Color.clear : Color.textSubtle, lineWidth: 1.5)
            if on {
                Circle().fill(accent.fill)
                // The accent's own ink: white on the light blue of dark mode was 2.49:1.
                Image(systemName: "checkmark").font(.system(size: Self.size * 0.5, weight: .bold)).foregroundStyle(accent.onFill)
            }
        }
        .frame(width: Self.size, height: Self.size)
        .contentShape(Circle().inset(by: -6))
        .accessibilityHidden(true)
    }
}

struct BulkFrames: PreferenceKey {
    static let defaultValue: [AnyHashable: CGRect] = [:]
    static func reduce(value: inout [AnyHashable: CGRect], nextValue: () -> [AnyHashable: CGRect]) { value.merge(nextValue()) { $1 } }
}

struct BulkList<ID: Hashable>: ViewModifier {
    let selection: BulkSelection<ID>
    @State private var drag: CGRect?
    @State private var base: Set<ID> = []
    @Environment(\.accentColors) private var accent

    func body(content: Content) -> some View {
        content
            .coordinateSpace(.named("bulk"))
            .onPreferenceChange(BulkFrames.self) { all in
                var f: [ID: CGRect] = [:]
                for (k, v) in all { if let id = k.base as? ID { f[id] = v } }
                MainActor.assumeIsolated { selection.frames = f }
            }
            .overlay(alignment: .topLeading) {
                if let drag {
                    RoundedRectangle(cornerRadius: Radius.sm, style: .continuous)
                        .fill(accent.fill.opacity(0.08))
                        .overlay(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).strokeBorder(accent.fill.opacity(0.7), lineWidth: 1))
                        .frame(width: drag.width, height: drag.height)
                        .offset(x: drag.minX, y: drag.minY)
                        .allowsHitTesting(false)
                }
            }
            // Mac: a drag that starts in the left margin (where the circles are) draws the rectangle. iPhone: in
            // selection mode, sliding a finger down the circles picks every row it passes, as in Fotos.
            .simultaneousGesture(
                DragGesture(minimumDistance: 6, coordinateSpace: .named("bulk"))
                    .onChanged { v in
                        #if os(macOS)
                        guard v.startLocation.x < 34 || drag != nil else { return }
                        if drag == nil { base = selection.selected }
                        let r = CGRect(x: min(v.startLocation.x, v.location.x), y: min(v.startLocation.y, v.location.y),
                                       width: abs(v.location.x - v.startLocation.x), height: abs(v.location.y - v.startLocation.y))
                        drag = r
                        selection.select(in: r, keeping: base)
                        #else
                        guard selection.active, v.startLocation.x < 52 else { return }
                        if drag == nil { base = selection.selected; drag = .zero }
                        let r = CGRect(x: 0, y: min(v.startLocation.y, v.location.y), width: 10_000, height: abs(v.location.y - v.startLocation.y))
                        selection.select(in: r, keeping: base)
                        #endif
                    }
                    .onEnded { _ in drag = nil },
                // iPhone: only while picking. Always on, it held every vertical drag and the list under it didn't
                // scroll (Alex, 25/10: the task board stuck on the first screen).
                including: gestureMask
            )
    }

    private var gestureMask: GestureMask {
        #if os(iOS)
        selection.active ? .all : .subviews
        #else
        .all
        #endif
    }
}

// MARK: - Header and actions

/// One action of a list ("Apagar 3", "Ocultar 3", "Exportar").
public struct BulkAction: Identifiable {
    public enum Role { case destroy, primary, plain }
    public let id = UUID()
    let title: String
    let role: Role
    let run: () -> Void
    /// A menu instead of one action ("Mover para…": A fazer, Fazendo, Feito).
    var menu: [(label: String, run: () -> Void)] = []
    public init(_ title: String, role: Role = .plain, run: @escaping () -> Void) { self.title = title; self.role = role; self.run = run }
    public init(_ title: String, menu: [(label: String, run: () -> Void)]) { self.title = title; self.role = .plain; self.run = {}; self.menu = menu }
}

/// The list's header while picking: "3 selecionadas" and Esc (Mac), or OK (iPhone).
public struct BulkHeader<ID: Hashable>: View {
    let selection: BulkSelection<ID>
    let title: String
    let count: Int
    let destroy: BulkAction?
    public init(_ selection: BulkSelection<ID>, title: String, count: Int, destroy: BulkAction? = nil) {
        self.selection = selection; self.title = title; self.count = count; self.destroy = destroy
    }
    public var body: some View {
        HStack(spacing: Space.sm) {
            if selection.active {
                Text(selection.selected.count == 1 ? "1 selecionada" : "\(selection.selected.count) selecionadas")
                    .textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).contentTransition(.numericText())
                    .lineLimit(1).fixedSize()
                Spacer(minLength: Space.xs)
                #if os(macOS)
                if let destroy, !selection.selected.isEmpty {
                    Button(action: destroy.run) {
                        Label(destroy.title, systemImage: "trash").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.danger)
                            .lineLimit(1).fixedSize()
                            .padding(.horizontal, Space.sm).scaledHeight(26, like: .small)
                            .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.danger.opacity(0.14)))
                    }
                    .buttonStyle(.plain)
                }
                // ⌘A picks every row (the bar's "Todas" does the same); no room for a third button in a narrow list.
                Button("") { selection.selectAll() }.keyboardShortcut("a", modifiers: .command).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
                Button("Esc") { withAnimation(Motion.spring) { selection.clear() } }.buttonStyle(BotButtonStyle(.ghost, size: .sm)).keyboardShortcut(.cancelAction).fixedSize()
                #else
                Button("OK") { withAnimation(Motion.spring) { selection.clear() } }.font(.body.weight(.semibold)).foregroundStyle(Color.link)
                #endif
            } else {
                Text(loc(title)).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                Text("\(count)").textStyle(.small).foregroundStyle(Color.textSubtle)
                Spacer(minLength: Space.sm)
                if count > 1 {
                    Button("Selecionar") { withAnimation(Motion.spring) { selection.start() } }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
                }
            }
        }
        .animation(.easeOut(duration: Motion.fast), value: selection.active)
    }
}

/// The actions under a list while picking, full width.
public struct BulkActionBar<ID: Hashable>: View {
    let selection: BulkSelection<ID>
    let actions: [BulkAction]
    @Environment(\.accentColors) private var accent
    public init(_ selection: BulkSelection<ID>, actions: [BulkAction]) { self.selection = selection; self.actions = actions }
    public var body: some View {
        if selection.active {
            HStack(spacing: Space.xs) {
                ForEach(actions) { a in
                    if !a.menu.isEmpty {
                        Menu {
                            ForEach(Array(a.menu.enumerated()), id: \.offset) { _, item in Button(item.label, action: item.run) }
                        } label: { label(a) }
                        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden)
                        .disabled(selection.selected.isEmpty)
                        .opacity(selection.selected.isEmpty ? 0.45 : 1)
                    } else {
                    Button(action: a.run) {
                        Text(a.title)
                            #if os(iOS)
                            .scaledSystemFont(size: 17, weight: .semibold)
                            #else
                            .textStyle(.small).fontWeight(.semibold)
                            #endif
                            .foregroundStyle(a.role == .destroy ? Color.onDanger : a.role == .primary ? accent.onButton : Color.text)
                            .frame(maxWidth: .infinity, minHeight: Self.height)
                            .background(RoundedRectangle(cornerRadius: Self.radius, style: .continuous)
                                .fill(a.role == .destroy ? Color.danger : a.role == .primary ? accent.button : Color.surface2))
                            .contentShape(RoundedRectangle(cornerRadius: Self.radius, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .disabled(selection.selected.isEmpty && a.role != .plain)
                    .opacity(selection.selected.isEmpty && a.role != .plain ? 0.45 : 1)
                    }
                }
            }
            .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }
    private func label(_ a: BulkAction) -> some View {
        Text(a.title)
            #if os(iOS)
            .scaledSystemFont(size: 17, weight: .semibold)
            #else
            .textStyle(.small).fontWeight(.semibold)
            #endif
            .foregroundStyle(Color.text)
            .frame(maxWidth: .infinity, minHeight: Self.height)
            .background(RoundedRectangle(cornerRadius: Self.radius, style: .continuous).fill(Color.surface2))
            .contentShape(RoundedRectangle(cornerRadius: Self.radius, style: .continuous))
    }

    #if os(iOS)
    static var height: CGFloat { 48 }
    static var radius: CGFloat { Radius.lg }
    #else
    static var height: CGFloat { 32 }
    static var radius: CGFloat { Radius.sm }
    #endif
}

// MARK: - The notice with the pile

/// "3 memórias apagadas · Desfazer ✕" over a pile of three cards, with the time left as a thin bar. Desfazer (or ⌘Z,
/// or a tap on iPhone) puts them back; ✕ or the end of 8 s deletes. Paused under the pointer.
public struct UndoStackToast<ID: Hashable>: View {
    let selection: BulkSelection<ID>
    @Environment(\.accessibilityReduceMotion) private var reduce
    /// With VoiceOver on, the notice waits for you (it doesn't run out while it's being read).
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @State private var dragDown: CGFloat = 0
    public init(_ selection: BulkSelection<ID>) { self.selection = selection }

    public var body: some View {
        ZStack(alignment: .top) {
            if let b = selection.batch {
                notice(b)
                    .transition(reduce ? .opacity : .scale(scale: 0.9, anchor: .top).combined(with: .opacity))
                    .id(b.id)
            } else if let f = selection.failure {
                Text(f).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.onDanger)
                    .padding(.horizontal, Space.md).scaledHeight(36, like: .small)
                    .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.danger))
                    .transition(.opacity)
            }
        }
        .motion(Motion.spring, value: selection.batch?.id)
        .animation(.easeOut(duration: Motion.base), value: selection.failure)
        #if os(iOS)
        .haptic(.impact(weight: .light), trigger: selection.batch?.id)
        #endif
    }

    private func notice(_ b: BulkBatch<ID>) -> some View {
        VStack(spacing: 0) {
            ZStack(alignment: .top) {
                // The pile: up to three cards of what went, behind the notice.
                if !reduce {
                    ForEach(Array(b.titles.prefix(3).enumerated().reversed()), id: \.offset) { i, t in
                        Text(t).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                            .padding(.horizontal, Space.md).frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
                            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
                            .scaleEffect(pow(0.97, Double(i + 1)), anchor: .top)
                            .offset(y: CGFloat(i + 1) * 6)
                    }
                }
                bar(b)
            }
            .padding(.bottom, reduce ? 0 : CGFloat(min(3, b.titles.count)) * 6)
        }
        .offset(y: max(0, dragDown))
        #if os(iOS)
        .gesture(DragGesture().onChanged { dragDown = $0.translation.height }
            .onEnded { v in if v.translation.height > 40 { selection.finishBatch() }; dragDown = 0 })
        #endif
    }

    private func bar(_ b: BulkBatch<ID>) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: Space.sm) {
                Text(b.label).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.bg).lineLimit(1)
                Spacer(minLength: Space.sm)
                Button("Desfazer") { selection.undo() }
                    .textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                    .padding(.horizontal, Space.sm).scaledHeight(26, like: .small)
                    .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.bg))
                    .buttonStyle(.plain)
                    .keyboardShortcut("z", modifiers: .command)
                Button { selection.finishBatch() } label: {
                    Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.danger).frame(width: 22, height: 22)
                }
                .buttonStyle(.plain).accessibilityLabel(b.commit == nil ? "Fechar" : "Apagar agora")
            }
            .padding(.horizontal, Space.md).scaledHeight(44, like: .small)
            GeometryReader { g in
                Capsule().fill(Color.bg.opacity(0.5)).frame(width: g.size.width * max(0, selection.left), height: 2)
            }
            .frame(height: 2).padding(.horizontal, Space.md).padding(.bottom, 4)
        }
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.text))
        .compositingGroup().elevation(Elevation.pop)
        .contentShape(Rectangle())
        #if os(macOS)
        .onHover { selection.holding = $0 }
        #else
        .onTapGesture { selection.undo() }
        #endif
        .accessibilityElement(children: .contain)
        .accessibilityLabel("\(b.label). Desfazer disponível")
        .onAppear {
            AccessibilityNotification.Announcement("\(b.label). Desfazer disponível").post()
            if voiceOver { selection.holding = true }
        }
    }
}

#if os(iOS)
public extension View {
    /// An iPhone list page with picking: Selecionar / OK in the navigation bar, the actions at the bottom, the notice
    /// with its pile on top. Leaving the page confirms what's waiting.
    /// `selectButton: false`: no Selecionar in the bar (a busy bar; picking starts from a row's menu), OK at the bottom.
    func bulkPage<ID: Hashable>(_ selection: BulkSelection<ID>, count: Int, actions: [BulkAction], selectButton: Bool = true) -> some View {
        modifier(BulkPage(selection: selection, count: count, actions: actions, selectButton: selectButton))
    }
}

struct BulkPage<ID: Hashable>: ViewModifier {
    let selection: BulkSelection<ID>
    let count: Int
    let actions: [BulkAction]
    var selectButton = true
    func body(content: Content) -> some View {
        content
            .bulkList(selection)
            .toolbar {
                if selectButton && (count > 1 || selection.active) {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(selection.active ? "OK" : "Selecionar") {
                            withAnimation(Motion.spring) { if selection.active { selection.clear() } else { selection.start() } }
                        }
                        .fontWeight(selection.active ? .semibold : .regular)
                    }
                }
            }
            .safeAreaInset(edge: .top, spacing: 0) {
                UndoStackToast(selection).padding(.horizontal, Space.md).padding(.top, Space.xs)
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if selection.active {
                    VStack(spacing: Space.xs) {
                        if !selectButton { BulkHeader(selection, title: "", count: count) }
                        BulkActionBar(selection, actions: actions)
                    }
                    .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                    .background(.bar)
                }
            }
            .motion(Motion.spring, value: selection.active)
            .onDisappear { selection.finishBatch() }
    }
}
#endif
