// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// The Bot's page (Alex, 12/11): its colour on top with Conversar, four fixed tabs and a "Mais", the overview in
// one column, and one bar to save what you changed. The pieces here know nothing of the app's model, so the Mac,
// the iPhone and the gallery draw the same thing from plain data.

// MARK: - State chip

/// A state as a chip: an icon and a word on a sunken capsule, never a coloured dot alone. 22 tall, 12 semibold.
public struct StateChip: View {
    public enum Tone: Equatable { case waiting, working, done, failed, quiet }
    let text: String
    let symbol: String
    let tone: Tone
    public init(_ text: String, symbol: String, tone: Tone = .quiet) { self.text = text; self.symbol = symbol; self.tone = tone }

    private var ink: Color {
        switch tone {
        case .waiting: .warning
        case .working, .done: .success
        case .failed: .danger
        case .quiet: .textMuted
        }
    }
    public var body: some View {
        HStack(spacing: Space.xs) {
            Image(systemName: symbol).font(.system(size: 9, weight: .bold)).foregroundStyle(ink).accessibilityHidden(true)
            Text(loc(text)).scaledFont(size: 12, weight: .semibold).foregroundStyle(tone == .quiet ? Color.textMuted : Color.text)
                .lineLimit(1)
        }
        .padding(.horizontal, Space.sm).scaledHeight(22, relativeTo: .body)
        .background(Capsule().fill(Color.surface2))
        .accessibilityElement(children: .combine)
    }
}

/// How a piece of work stands, in the words and icon its chip shows.
public enum WorkState: Equatable {
    case working, waiting, queued, done, failed, stopped, paused
    /// A routine: on (with when it runs next, if known) or off.
    case scheduled(String?), off

    public var chip: StateChip {
        switch self {
        case .working: StateChip("Trabalhando", symbol: "circle.dotted", tone: .working)
        case .waiting: StateChip("Esperando você", symbol: "hand.raised.fill", tone: .waiting)
        case .queued: StateChip("Na fila", symbol: "clock", tone: .quiet)
        case .done: StateChip("Feito", symbol: "checkmark", tone: .done)
        case .failed: StateChip("Falhou", symbol: "exclamationmark.triangle.fill", tone: .failed)
        case .stopped: StateChip("Parado", symbol: "stop.fill", tone: .quiet)
        case .paused: StateChip("Pausado", symbol: "pause.fill", tone: .waiting)
        case .scheduled(let next): StateChip(next ?? "Ligada", symbol: "clock", tone: .quiet)
        case .off: StateChip("Pausada", symbol: "pause.fill", tone: .quiet)
        }
    }
}

// MARK: - Groups and rows

/// A section of the page: its name small above (and a count or a link on the right), its rows in one card with a
/// hairline between them. The same look as the panel's groups.
public struct PageGroup<Content: View>: View {
    let title: String
    var count: Int?
    var link: String?
    var onLink: (() -> Void)?
    var fill: Color
    @ViewBuilder let content: () -> Content
    public init(_ title: String, count: Int? = nil, link: String? = nil, fill: Color = .surface, onLink: (() -> Void)? = nil,
                @ViewBuilder content: @escaping () -> Content) {
        self.title = title; self.count = count; self.link = link; self.fill = fill; self.onLink = onLink; self.content = content
    }
    public var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.xs) {
                Text(loc(title)).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                    .accessibilityAddTraits(.isHeader)
                if let count, count > 0 {
                    // The one "esperando você" look: warning with the page's ink.
                    Text("\(count)").scaledFont(size: 11, weight: .bold).monospacedDigit().foregroundStyle(Color.bg)
                        .padding(.horizontal, 5).frame(minWidth: 18, minHeight: 18).background(Capsule().fill(Color.warning))
                }
                Spacer(minLength: Space.sm)
                if let link, let onLink {
                    Button(action: onLink) { Text(loc(link)).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.link) }
                        .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, Space.xxs)
            VStack(alignment: .leading, spacing: 0) {
                Group(subviews: content()) { rows in
                    ForEach(Array(rows.enumerated()), id: \.element.id) { i, row in
                        if i > 0 { Rectangle().fill(Color.border).frame(height: 1).padding(.leading, Space.md) }
                        row
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(fill))
            .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
        }
    }
}

/// One row of a page group: an icon on a tile, the title and a line under it, then a value, a chip or a chevron.
/// 40 tall at least; a row with an action lights under the pointer.
public struct PageRow: View {
    let symbol: String
    let title: String
    var detail: String?
    var value: String?
    var chip: StateChip?
    var tint: Color?
    var lines: Int
    var action: (() -> Void)?
    @State private var hover = false

    public init(_ symbol: String, _ title: String, detail: String? = nil, value: String? = nil, chip: StateChip? = nil,
                tint: Color? = nil, lines: Int = 1, action: (() -> Void)? = nil) {
        self.symbol = symbol; self.title = title; self.detail = detail; self.value = value; self.chip = chip
        self.tint = tint; self.lines = lines; self.action = action
    }

    public var body: some View {
        if let action {
            Button(action: action) { label.contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .background(hover ? Color.surfaceHover : Color.clear)
                #if os(macOS)
                .onHover { hover = $0 }
                #endif
        } else {
            label
        }
    }

    /// Side by side when the value or chip fits next to a readable title; else under the title, so neither is cut
    /// to a letter (a narrow panel, a long brain name).
    private var label: some View {
        Group {
            if value == nil && chip == nil {
                row(trailing: false)
            } else {
                ViewThatFits(in: .horizontal) { row(trailing: true); row(trailing: false) }
            }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.xs + 2)
        .frame(minHeight: 40)
        .accessibilityElement(children: .combine)
    }

    private func row(trailing: Bool) -> some View {
        HStack(spacing: Space.sm) {
            Image(systemName: symbol).font(.system(size: 12, weight: .semibold)).foregroundStyle(tint ?? Color.text)
                .frame(width: 26, height: 26)
                .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(tint.map { $0.opacity(0.16) } ?? Color.surface2))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(loc(title)).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(trailing ? lines : 2)
                    .fixedSize(horizontal: false, vertical: true)
                if let detail, !detail.isEmpty {
                    Text(loc(detail)).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                }
                if !trailing {
                    if let value { Text(loc(value)).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(2).monospacedDigit() }
                    if let chip { chip.padding(.top, Space.xxs) }
                }
            }
            // Asks for 140 so the side-by-side row is picked only when the title keeps that much.
            .frame(minWidth: trailing ? 140 : nil, idealWidth: trailing ? 140 : nil, maxWidth: .infinity, alignment: .leading)
            .layoutPriority(1)
            if trailing {
                if let value { Text(loc(value)).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1).monospacedDigit().fixedSize() }
                if let chip { chip.fixedSize() }
            }
            if action != nil { Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.textSubtle).accessibilityHidden(true) }
        }
    }
}

// MARK: - Tabs

/// The page's fixed tabs and, after them, "Mais" with the rest (a menu). When a page of "Mais" is open, the pill
/// says its name, so you always see where you are.
public struct BotPageTabs<T: Hashable>: View {
    let items: [(T, String)]
    let more: [(T, String, String)]
    @Binding var selection: T
    public init(_ items: [(T, String)], more: [(T, String, String)] = [], selection: Binding<T>) {
        self.items = items; self.more = more; _selection = selection
    }
    public var body: some View {
        // Narrower and narrower: the tabs at ease; sharing the width, tighter; the last tab moved into "Mais" (at the
        // panel's narrowest "Atividade" showed as "Ati", Alex 14/11); only then sliding sideways.
        let folded: [(T, String, String)] = items.last.map { [($0.0, $0.1, "list.bullet.rectangle")] } ?? []
        ViewThatFits(in: .horizontal) {
            bar(items, more, shared: false)
            bar(items, more, shared: true)
            bar(Array(items.dropLast()), folded + more, shared: true)
            ScrollView(.horizontal, showsIndicators: false) { bar(items, more, shared: false) }
        }
    }
    private func bar(_ items: [(T, String)], _ more: [(T, String, String)], shared: Bool) -> some View {
        HStack(spacing: Space.xxs) {
            ForEach(items, id: \.0) { item in
                let on = selection == item.0
                Button { withAnimation(Motion.spring) { selection = item.0 } } label: {
                    Text(loc(item.1)).textStyle(.small).fontWeight(on ? .semibold : .regular).lineLimit(1)
                        .fixedSize(horizontal: !shared, vertical: false).minimumScaleFactor(shared ? 0.85 : 1)
                        .foregroundStyle(on ? Color.text : Color.textMuted)
                        .padding(.horizontal, shared ? Space.xs : Space.sm + 2).frame(maxWidth: shared ? .infinity : nil)
                        .scaledHeight(28, like: .small)
                        .background(Capsule().fill(on ? Color.surface2 : .clear))
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
            if !more.isEmpty {
                let picked = more.first { $0.0 == selection }
                Menu {
                    ForEach(more, id: \.0) { m in
                        Button { selection = m.0 } label: { Label(loc(m.1), systemImage: m.2) }
                    }
                } label: {
                    HStack(spacing: Space.xs) {
                        Text(loc(picked?.1 ?? "Mais")).textStyle(.small).fontWeight(picked != nil ? .semibold : .regular).lineLimit(1).fixedSize()
                        Image(systemName: "chevron.down").font(.system(size: 8, weight: .bold))
                    }
                    .foregroundStyle(picked != nil ? Color.text : Color.textMuted)
                    .padding(.horizontal, Space.sm + 2).scaledHeight(28, like: .small)
                    .background(Capsule().fill(picked != nil ? Color.surface2 : .clear))
                    .contentShape(Capsule())
                }
                .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
                .accessibilityLabel(picked.map { "Mais: \($0.1)" } ?? "Mais")
            }
        }
        .accessibilityElement(children: .contain)
    }
}

// MARK: - Hero

/// The top of the page on a band of the Bot's colour: the mascot, the name and role, its state, and Conversar.
/// Narrow, Conversar goes under the name instead of squeezing it.
public struct BotPageHero<Avatar: View, Titles: View>: View {
    let hue: Color
    let chip: StateChip?
    let onChat: (() -> Void)?
    @ViewBuilder let avatar: () -> Avatar
    @ViewBuilder let titles: () -> Titles
    public init(hue: Color, chip: StateChip? = nil, onChat: (() -> Void)? = nil,
                @ViewBuilder avatar: @escaping () -> Avatar, @ViewBuilder titles: @escaping () -> Titles) {
        self.hue = hue; self.chip = chip; self.onChat = onChat; self.avatar = avatar; self.titles = titles
    }
    public var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .center, spacing: Space.md) {
                avatar()
                text
                Spacer(minLength: Space.sm)
                chat
            }
            HStack(alignment: .top, spacing: Space.md) {
                avatar()
                VStack(alignment: .leading, spacing: Space.sm) { text; chat }
                Spacer(minLength: 0)
            }
        }
        .padding(.horizontal, Space.lg).padding(.vertical, Space.lg)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous)
            .fill(LinearGradient(colors: [hue.opacity(0.26), hue.opacity(0.06)], startPoint: .top, endPoint: .bottom)))
    }
    private var text: some View {
        VStack(alignment: .leading, spacing: 2) {
            titles()
            if let chip { chip.padding(.top, Space.xs) }
        }
        .frame(minWidth: 120, alignment: .leading)
    }
    @ViewBuilder private var chat: some View {
        if let onChat {
            Button(action: onChat) { Label("Conversar", systemImage: "bubble.left.fill").fixedSize() }
                .buttonStyle(BotButtonStyle(.primary, size: .md))
        }
    }
}

// MARK: - Save bar

/// One bar to save what you changed on the page, fixed at its foot while there are changes:
/// "2 alterações · Ver · Descartar · Salvar" (⌘S on the Mac). Ver lists what changed.
public struct SaveBar: View {
    public struct Change: Identifiable, Equatable {
        public var id: String { title }
        public let title: String
        public let detail: String
        public init(_ title: String, _ detail: String) { self.title = title; self.detail = detail }
    }
    let changes: [Change]
    var problem: String?
    let onDiscard: () -> Void
    let onSave: () -> Void
    @State private var showing = false

    public init(changes: [Change], problem: String? = nil, onDiscard: @escaping () -> Void, onSave: @escaping () -> Void) {
        self.changes = changes; self.problem = problem; self.onDiscard = onDiscard; self.onSave = onSave
    }

    public var body: some View {
        HStack(spacing: Space.sm) {
            Text(changes.count == 1 ? "1 alteração" : "\(changes.count) alterações")
                .textStyle(.small).fontWeight(.semibold).monospacedDigit().foregroundStyle(Color.text).lineLimit(1).fixedSize()
            Button("Ver") { showing.toggle() }
                .buttonStyle(.plain).foregroundStyle(Color.link).textStyle(.small).fontWeight(.medium)
                .popover(isPresented: $showing, arrowEdge: .top) { list }
            if let problem {
                Text(loc(problem)).textStyle(.caption).foregroundStyle(Color.danger).lineLimit(1)
            }
            Spacer(minLength: Space.sm)
            Button("Descartar", action: onDiscard).buttonStyle(BotButtonStyle(.secondary, size: .md))
            Button("Salvar", action: onSave).buttonStyle(BotButtonStyle(.primary, size: .md))
                .keyboardShortcut("s", modifiers: .command)
                .disabled(problem != nil)
                .help("Salvar (⌘S)")
        }
        .padding(.horizontal, Space.lg).padding(.vertical, Space.md)
        .frame(maxWidth: .infinity)
        .background(Color.bg)
        .overlay(alignment: .top) { Rectangle().fill(Color.border).frame(height: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(changes.count == 1 ? "1 alteração sem salvar" : "\(changes.count) alterações sem salvar")
    }

    private var list: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            Text("O que mudou").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
            ForEach(changes) { c in
                VStack(alignment: .leading, spacing: 1) {
                    Text(loc(c.title)).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text)
                    Text(c.detail).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(3).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(Space.md).frame(width: 280, alignment: .leading)
        #if os(iOS)
        .presentationCompactAdaptation(.popover)
        #endif
    }

    /// "de “Bento” para “Bento Silva”", or for long text how many words it has now.
    public static func describe(from old: String, to new: String) -> String {
        let short = { (s: String) in s.isEmpty ? "vazio" : "“\(s)”" }
        if old.count <= 40 && new.count <= 40 && !old.contains("\n") && !new.contains("\n") { return "de \(short(old)) para \(short(new))" }
        let words = new.split { $0.isWhitespace }.count
        return new.isEmpty ? "Apagadas" : "Editadas, agora com \(words) \(words == 1 ? "palavra" : "palavras")"
    }
}

// MARK: - Overview

/// What the overview shows, as plain data: what waits for you, what it does, its card (how it works, with whom)
/// and its recent work.
public struct BotOverview: Equatable {
    public struct Waiting: Identifiable, Equatable {
        public let id: String, symbol: String, title: String, detail: String?
        public init(id: String, symbol: String, title: String, detail: String? = nil) { self.id = id; self.symbol = symbol; self.title = title; self.detail = detail }
    }
    public struct Fact: Identifiable, Equatable {
        public let id: String, symbol: String, title: String, value: String?, detail: String?
        /// Opens something (its page, a tab, a chat).
        public var opens: Bool
        public init(id: String, symbol: String, title: String, value: String? = nil, detail: String? = nil, opens: Bool = true) {
            self.id = id; self.symbol = symbol; self.title = title; self.value = value; self.detail = detail; self.opens = opens
        }
    }
    public struct Work: Identifiable, Equatable {
        public let id: String, symbol: String, title: String, detail: String?, state: WorkState
        public init(id: String, symbol: String, title: String, detail: String? = nil, state: WorkState) {
            self.id = id; self.symbol = symbol; self.title = title; self.detail = detail; self.state = state
        }
    }
    public var name: String
    public var waiting: [Waiting]
    public var does: String
    public var howItWorks: [Fact]
    public var withWhom: [Fact]
    public var recent: [Work]
    public init(name: String, waiting: [Waiting] = [], does: String = "", howItWorks: [Fact] = [], withWhom: [Fact] = [], recent: [Work] = []) {
        self.name = name; self.waiting = waiting; self.does = does; self.howItWorks = howItWorks; self.withWhom = withWhom; self.recent = recent
    }
}

/// Visão geral in one column: what waits for you (only when something does), what it does in three lines, its card
/// in two lists, then the recent work. Empty parts say so in a line, inside their card.
public struct BotOverviewView: View {
    let data: BotOverview
    var fill: Color
    let onWaiting: (String) -> Void
    let onEditJob: () -> Void
    let onFact: (String) -> Void
    let onWork: (String) -> Void
    let onAllWork: () -> Void
    public init(_ data: BotOverview, fill: Color = .surface, onWaiting: @escaping (String) -> Void = { _ in }, onEditJob: @escaping () -> Void = {},
                onFact: @escaping (String) -> Void = { _ in }, onWork: @escaping (String) -> Void = { _ in }, onAllWork: @escaping () -> Void = {}) {
        self.data = data; self.fill = fill; self.onWaiting = onWaiting; self.onEditJob = onEditJob; self.onFact = onFact
        self.onWork = onWork; self.onAllWork = onAllWork
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.xxl) {
            if !data.waiting.isEmpty {
                PageGroup("Esperando você", count: data.waiting.count, fill: fill) {
                    ForEach(data.waiting) { w in
                        PageRow(w.symbol, w.title, detail: w.detail, tint: .warning) { onWaiting(w.id) }
                    }
                }
            }
            PageGroup("O que faz", link: "Editar", fill: fill, onLink: onEditJob) {
                Button(action: onEditJob) {
                    Text(data.does.isEmpty ? "Escreva o que \(data.name) faz por você: o objetivo, como trabalhar e o que precisa da sua aprovação." : data.does)
                        .textStyle(.body).foregroundStyle(data.does.isEmpty ? Color.textSubtle : Color.text)
                        .lineLimit(3).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, Space.md).padding(.vertical, Space.sm + 2)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint("Abre as instruções")
            }
            PageGroup("Como trabalha", fill: fill) { facts(data.howItWorks) }
            PageGroup("Com quem", fill: fill) {
                if data.withWhom.isEmpty {
                    note("\(data.name) ainda não está em nenhuma equipe. Equipes juntam Bots numa conversa só.")
                } else {
                    facts(data.withWhom)
                }
            }
            PageGroup("Trabalho recente", link: data.recent.isEmpty ? nil : "Ver tudo", fill: fill, onLink: onAllWork) {
                if data.recent.isEmpty {
                    note("Nada ainda. As tarefas e rotinas de \(data.name) aparecem aqui, com o estado de cada uma.")
                } else {
                    ForEach(data.recent) { w in
                        PageRow(w.symbol, w.title, detail: w.detail, chip: w.state.chip) { onWork(w.id) }
                    }
                }
            }
        }
    }

    @ViewBuilder private func facts(_ list: [BotOverview.Fact]) -> some View {
        ForEach(list) { f in
            PageRow(f.symbol, f.title, detail: f.detail, value: f.value, action: f.opens ? { onFact(f.id) } : nil)
        }
    }

    private func note(_ text: String) -> some View {
        Text(loc(text)).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Space.md).padding(.vertical, Space.sm + 2)
    }
}
