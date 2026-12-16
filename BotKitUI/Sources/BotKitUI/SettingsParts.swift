// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// The pieces Ajustes shares on the Mac and the iPhone (Alex, 12/11): one kind of group (SettingsGroup), rows that
// are a title and a control, an ⓘ with one line of help instead of a footer under every section, "Salvo" near the
// page's title when something changes, and the switch that pauses every Bot always at the top.

// MARK: tiles

/// The coloured squares in front of the iPhone's rows, one colour per kind of thing (design/DIRECTION.md, 16/10):
/// the Bots in the main Bot's colour, the Mac graphite, how it looks in the app's blue, the microphone orange,
/// notices red, privacy green, your data light blue. The symbol is always white.
public enum SettingsTint {
    case graphite, orange, red, green, sky, accent
    /// The AI's tile: one violet in both modes, 4.2:1 with its white glyph.
    case violet
    case bot(String)
    public var color: Color {
        switch self {
        case .graphite: .tileGraphite
        case .orange: .tileOrange
        case .red: .tileRed
        case .green: .tileGreen
        case .sky: .tileSky
        case .accent: .accent
        case .violet: Color(red: 140 / 255, green: 92 / 255, blue: 245 / 255)
        case .bot(let seed): BotHue.color(for: seed)
        }
    }
}

// MARK: help

/// The ⓘ after a row's title: one line of help on a click (a tap on the iPhone), instead of a sentence under every
/// row. On the Mac the pointer also shows it.
public struct HelpButton: View {
    let text: String
    @State private var open = false
    public init(_ text: String) { self.text = text }
    public var body: some View {
        Button { open.toggle() } label: {
            Image(systemName: "info.circle").font(.system(size: 13, weight: .regular)).foregroundStyle(Color.textSubtle)
                .frame(width: 20, height: 20).contentShape(Rectangle())
                .touchReach(12)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Ajuda")
        .accessibilityHint(loc(text))
        #if os(macOS)
        .help(loc(text))
        #endif
        .popover(isPresented: $open, arrowEdge: .bottom) {
            Text(loc(text)).textStyle(.small).foregroundStyle(Color.text)
                .fixedSize(horizontal: false, vertical: true)
                .frame(width: 260, alignment: .leading)
                .padding(Space.md)
                .presentationCompactAdaptation(.popover)
        }
    }
}

// MARK: saved

/// What a settings page shows for a moment after a change saves itself ("Salvo", next to the title). A page puts
/// one in the environment; controls tell it with `.savesSetting(on:)` or by being a `SettingsSwitch`.
@Observable public final class SavedFlash {
    public private(set) var count = 0
    public init() {}
    public func flash() { count &+= 1 }
}

public extension EnvironmentValues {
    @Entry var savedFlash: SavedFlash? = nil
}

public extension View {
    /// Says "Salvo" on the page when `value` changes (the change saved itself).
    func savesSetting<V: Equatable>(on value: V) -> some View { modifier(SavesSetting(value: value)) }
}

private struct SavesSetting<V: Equatable>: ViewModifier {
    let value: V
    @Environment(\.savedFlash) private var flash
    func body(content: Content) -> some View {
        content.onChange(of: value) { flash?.flash() }
    }
}

/// "✓ Salvo", for a second and a half after each change, then gone. Takes its room always, so the title beside it
/// never moves.
public struct SavedBadge: View {
    @Environment(\.savedFlash) private var flash
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var shown = false
    public init() {}
    public var body: some View {
        Label("Salvo", systemImage: "checkmark").labelStyle(.titleAndIcon)
            .textStyle(.small).fontWeight(.medium).foregroundStyle(Color.success)
            .opacity(shown ? 1 : 0)
            .offset(y: shown || reduce ? 0 : 2)
            .accessibilityHidden(!shown)
            .task(id: flash?.count ?? 0) {
                guard (flash?.count ?? 0) > 0 else { return }
                withAnimation(.easeOut(duration: Motion.fast)) { shown = true }
                #if os(iOS)
                AccessibilityNotification.Announcement("Salvo").post()
                #endif
                try? await Task.sleep(for: .seconds(1.6))
                guard !Task.isCancelled else { return }
                withAnimation(.easeOut(duration: Motion.base)) { shown = false }
            }
    }
}

/// The app's switch in a settings row: no label of its own (the row says it), and "Salvo" on the page when flipped.
public struct SettingsSwitch: View {
    let label: String
    @Binding var isOn: Bool
    var tint: Color? = nil
    @Environment(\.savedFlash) private var flash
    public init(_ label: String, isOn: Binding<Bool>, tint: Color? = nil) { self.label = label; _isOn = isOn; self.tint = tint }
    public var body: some View {
        let on = Binding(get: { isOn }, set: { isOn = $0; flash?.flash() })
        #if os(macOS)
        Toggle(loc(label), isOn: on).toggleStyle(.bots).labelsHidden().controlSize(.small)
        #else
        Toggle(loc(label), isOn: on).toggleStyle(SwitchToggleStyle(tint: tint ?? .green)).labelsHidden()
        #endif
    }
}

// MARK: rows that open a page

/// A row that opens something (an iPhone page, the Avançado list): a coloured tile, the name, what's set now in
/// grey, and a chevron. The label of a NavigationLink or a Button with `.settingsRow`.
public struct SettingsLinkLabel: View {
    let title: String
    let symbol: String?
    let tint: SettingsTint
    var value: String?
    var valueTone: Color = .textMuted
    public init(_ title: String, symbol: String? = nil, tint: SettingsTint = .graphite, value: String? = nil, valueTone: Color = .textMuted) {
        self.title = title; self.symbol = symbol; self.tint = tint; self.value = value; self.valueTone = valueTone
    }
    public var body: some View {
        HStack(spacing: Space.md) {
            if let symbol { SettingsIcon(symbol, tint: tint.color, size: SettingsMetrics.tile) }
            Text(loc(title)).textStyle(.body).foregroundStyle(Color.text).lineLimit(2)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let value {
                Text(loc(value)).textStyle(.body).foregroundStyle(valueTone).lineLimit(1).layoutPriority(-1)
            }
            Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.textSubtle)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, SettingsMetrics.inset)
        .frame(minHeight: SettingsMetrics.row)
        .contentShape(Rectangle())
    }
}

/// A whole row pressed: the row darkens a step, nothing else moves.
public struct SettingsRowButtonStyle: ButtonStyle {
    public init() {}
    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(configuration.isPressed ? Color.surface2 : .clear)
    }
}

public extension ButtonStyle where Self == SettingsRowButtonStyle {
    static var settingsRow: SettingsRowButtonStyle { SettingsRowButtonStyle() }
}

/// The sizes of a settings row: 50 on the Mac, 52 on the iPhone, tiles of 28 and 30 (DIRECTION.md, 16/10).
public enum SettingsMetrics {
    #if os(iOS)
    public static let row: CGFloat = Layout.listRowPhone
    public static let tile: CGFloat = 30
    public static let inset: CGFloat = Space.lg
    public static let radius: CGFloat = Radius.phoneGroup
    #else
    public static let row: CGFloat = 50
    public static let tile: CGFloat = 28
    public static let inset: CGFloat = Space.md
    public static let radius: CGFloat = Radius.lg
    #endif
    /// Where the hairline between rows starts when the rows have a tile: under the text.
    public static var textInset: CGFloat { inset + tile + Space.md }
}

// MARK: pause

/// How the Bots are now, and the one switch that stops them all. At the top of Ajustes on both (Alex, 12/11: the
/// Mac's simple mode had hidden it in Este Mac).
public struct PauseAllRow: View {
    public enum Tone { case connecting, ready, working, paused, offline }
    let title: String
    let detail: String
    let tone: Tone
    let cloud: Bool
    @Binding var paused: Bool
    /// The narrow column of the Mac's Ajustes: the state on one line, the switch on the next.
    var compact = false
    @Environment(\.savedFlash) private var flash
    public init(title: String, detail: String, tone: Tone, cloud: Bool = false, paused: Binding<Bool>, compact: Bool = false) {
        self.title = title; self.detail = detail; self.tone = tone; self.cloud = cloud; _paused = paused; self.compact = compact
    }

    private var dot: Color {
        switch tone {
        case .connecting: .textSubtle
        case .offline: .danger
        case .paused: .warning
        case .ready, .working: .success
        }
    }

    public var body: some View {
        if compact { small } else { wide }
    }

    private var toggle: some View {
        SettingsSwitch("Pausar todos os Bots", isOn: $paused, tint: .warning)
    }

    private var small: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(spacing: Space.xs) {
                Circle().fill(dot).frame(width: 8, height: 8).accessibilityHidden(true)
                Text(loc(title)).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
            }
            .accessibilityElement(children: .combine)
            .help(loc(detail))
            HStack(spacing: Space.xs) {
                Text("Pausar todos").textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                Spacer(minLength: 0)
                toggle
            }
        }
        .padding(.horizontal, Space.sm).padding(.vertical, Space.sm)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(paused ? Color.warning.opacity(0.12) : Color.surface))
    }

    private var wide: some View {
        VStack(spacing: 0) {
            HStack(spacing: Space.md) {
                ZStack(alignment: .bottomTrailing) {
                    Image(systemName: cloud ? "cloud.fill" : "laptopcomputer").font(.system(size: 18)).foregroundStyle(Color.text)
                        .frame(width: 40, height: 40)
                        .background(Color.surface2, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                    Circle().fill(dot).frame(width: 12, height: 12)
                        .overlay(Circle().stroke(Color.settingsCard, lineWidth: 2.5))
                        .offset(x: 2, y: 2)
                }
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text(loc(title)).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                    Text(loc(detail)).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, SettingsMetrics.inset).padding(.vertical, Space.sm)
            .frame(minHeight: SettingsMetrics.row + 8)
            .accessibilityElement(children: .combine)
            Rectangle().fill(Color.border.opacity(0.6)).frame(height: 1).padding(.leading, SettingsMetrics.inset + 40 + Space.md)
            HStack(spacing: Space.md) {
                Text("Pausar todos os Bots").textStyle(.body).foregroundStyle(Color.text)
                    .frame(maxWidth: .infinity, alignment: .leading)
                toggle
            }
            .padding(.leading, SettingsMetrics.inset + 40 + Space.md).padding(.trailing, SettingsMetrics.inset)
            .frame(minHeight: SettingsMetrics.row)
        }
    }
}

// MARK: first use

/// Where you are in the first use, one question at a time (Alex, 12/11): the steps down a rail, the ones done
/// with a check and what you answered under them, the one now in the app's colour. Across the top on the iPhone.
public struct StepRail: View {
    public enum State: Equatable { case done, now, next }
    public struct Step: Identifiable, Equatable {
        public let id: String
        public let title: String
        public let answer: String?
        public let state: State
        public init(_ id: String, title: String, answer: String? = nil, state: State) {
            self.id = id; self.title = title; self.answer = answer; self.state = state
        }
    }
    let steps: [Step]
    var horizontal = false
    @Environment(\.accentColors) private var accent
    public init(_ steps: [Step], horizontal: Bool = false) { self.steps = steps; self.horizontal = horizontal }

    public var body: some View {
        Group {
            if horizontal { across } else { down }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
    }

    private var spoken: String {
        let now = steps.firstIndex { $0.state == .now }.map { $0 + 1 } ?? steps.count
        return "Passo \(now) de \(steps.count). " + steps.filter { $0.state == .done }.map { "\($0.title): \($0.answer ?? "feito")" }.joined(separator: ". ")
    }

    private func mark(_ s: Step, _ n: Int) -> some View {
        ZStack {
            switch s.state {
            case .done:
                Circle().fill(Color.success)
                Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.bg)
            case .now:
                Circle().fill(accent.fill)
                Text("\(n)").scaledFont(size: 11, weight: .bold).monospacedDigit().foregroundStyle(Color.onAccent)
            case .next:
                Circle().strokeBorder(Color.borderInput.opacity(0.6), lineWidth: 1.5)
                Text("\(n)").scaledFont(size: 11, weight: .semibold).monospacedDigit().foregroundStyle(Color.textSubtle)
            }
        }
        .frame(width: 22, height: 22)
    }

    private var down: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(steps.enumerated()), id: \.element.id) { i, s in
                HStack(alignment: .top, spacing: Space.md) {
                    VStack(spacing: 0) {
                        mark(s, i + 1)
                        if i < steps.count - 1 {
                            Rectangle().fill(s.state == .done ? Color.success.opacity(0.5) : Color.border)
                                .frame(width: 2).frame(minHeight: Space.sm, maxHeight: .infinity)
                                .padding(.vertical, Space.xs)
                        }
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(loc(s.title)).textStyle(.small).fontWeight(s.state == .now ? .semibold : .medium)
                            .foregroundStyle(s.state == .next ? Color.textSubtle : Color.text)
                            .fixedSize(horizontal: false, vertical: true)
                        if s.state == .done, let a = s.answer {
                            Text(loc(a)).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(2)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .padding(.top, 2)
                    .padding(.bottom, i < steps.count - 1 ? Space.lg : 0)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                // As tall as its words: the line between two marks runs that long and no longer.
                .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var across: some View {
        HStack(alignment: .top, spacing: Space.xs) {
            ForEach(Array(steps.enumerated()), id: \.element.id) { i, s in
                VStack(alignment: .leading, spacing: Space.xs) {
                    HStack(spacing: Space.xs) {
                        mark(s, i + 1)
                        Capsule().fill(s.state == .done ? Color.success.opacity(0.5) : Color.border).frame(height: 2)
                            .opacity(i < steps.count - 1 ? 1 : 0)
                    }
                    Text(loc(s.title)).textStyle(.caption).fontWeight(s.state == .now ? .semibold : .regular)
                        .foregroundStyle(s.state == .next ? Color.textSubtle : Color.text).lineLimit(1)
                    Text(s.state == .done ? loc(s.answer ?? "Feito") : " ").textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

/// The first-use cards with their rail: the rail on a quieter band at the left, the question on the right.
public struct FirstRunFrame<Content: View>: View {
    let steps: [StepRail.Step]
    @ViewBuilder let content: () -> Content
    public init(steps: [StepRail.Step], @ViewBuilder content: @escaping () -> Content) { self.steps = steps; self.content = content }
    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: 28, style: .continuous)
        HStack(alignment: .top, spacing: 0) {
            VStack(alignment: .leading, spacing: Space.lg) {
                Text("Primeiro uso").textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.textSubtle)
                StepRail(steps)
                Spacer(minLength: 0)
            }
            .padding(Space.xl)
            .frame(width: 210, alignment: .topLeading)
            .frame(maxHeight: .infinity, alignment: .top)
            .background(Color.surface2.opacity(0.6))
            Rectangle().fill(Color.border).frame(width: 1)
            content()
        }
        .fixedSize(horizontal: false, vertical: true)
        .background(shape.fill(Color.surface))
        .clipShape(shape)
        .overlay(shape.strokeBorder(Color.white.opacity(0.08), lineWidth: 1))
        .compositingGroup().elevation(Elevation.modal)
    }
}

// MARK: checklist card

/// A short to-do inside a conversation (Preparar este Mac in the main Bot's chat, Alex 12/11): what's missing, a
/// button each, how far along, and "Agora não" that's remembered. Same width as the chat's other cards.
public struct ChecklistCard<Rows: View>: View {
    let title: String
    let line: String
    let done: Int
    let total: Int
    let onLater: () -> Void
    let onAll: (() -> Void)?
    @ViewBuilder let rows: () -> Rows
    @Environment(\.accentColors) private var accent
    public init(title: String, line: String, done: Int, total: Int, onLater: @escaping () -> Void, onAll: (() -> Void)? = nil,
                @ViewBuilder rows: @escaping () -> Rows) {
        self.title = title; self.line = line; self.done = done; self.total = total; self.onLater = onLater; self.onAll = onAll; self.rows = rows
    }
    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: Space.md) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(loc(title)).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                    Text(loc(line)).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Text("\(done) de \(total)").textStyle(.caption).fontWeight(.semibold).monospacedDigit().foregroundStyle(Color.textMuted)
                    .padding(.horizontal, Space.sm).scaledHeight(22, like: .caption)
                    .background(Capsule().fill(Color.surface2))
            }
            .padding(Space.md)
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Rectangle().fill(Color.surface2)
                    Rectangle().fill(done == total ? Color.success : accent.fill)
                        .frame(width: total == 0 ? 0 : g.size.width * CGFloat(done) / CGFloat(total))
                }
            }
            .frame(height: 3)
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                Group(subviews: rows()) { list in
                    ForEach(Array(list.enumerated()), id: \.element.id) { i, row in
                        if i > 0 { Rectangle().fill(Color.border.opacity(0.6)).frame(height: 1).padding(.leading, Space.md + 28 + Space.md) }
                        row
                    }
                }
            }
            Rectangle().fill(Color.border.opacity(0.6)).frame(height: 1)
            HStack(spacing: Space.sm) {
                if let onAll { Button("Ver tudo", action: onAll).buttonStyle(.settingsLink) }
                Spacer(minLength: 0)
                Button("Agora não", action: onLater).buttonStyle(BotButtonStyle(.ghost, size: .sm))
            }
            .padding(.horizontal, Space.md).padding(.vertical, Space.xs)
        }
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.settingsCard))
        .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
        .frame(maxWidth: Layout.messageMaxWidth, alignment: .leading)
    }
}

/// One thing in a ChecklistCard: a tile, the name, one line, and its button (or a check once it's done).
public struct ChecklistRow<Action: View>: View {
    let symbol: String
    let title: String
    let detail: String?
    let done: Bool
    @ViewBuilder let action: () -> Action
    public init(symbol: String, title: String, detail: String? = nil, done: Bool, @ViewBuilder action: @escaping () -> Action) {
        self.symbol = symbol; self.title = title; self.detail = detail; self.done = done; self.action = action
    }
    public var body: some View {
        HStack(spacing: Space.md) {
            SettingsIcon(done ? "checkmark" : symbol, tint: done ? .success : .tileGraphite, size: 28)
            VStack(alignment: .leading, spacing: 1) {
                Text(loc(title)).textStyle(.small).fontWeight(.medium).foregroundStyle(done ? Color.textMuted : Color.text)
                if let detail {
                    Text(loc(detail)).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !done { action() }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        .frame(minHeight: 48)
    }
}
