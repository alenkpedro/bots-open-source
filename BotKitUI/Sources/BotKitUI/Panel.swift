// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// Segmented tabs (Details / Library / Computer in S05).
public struct SegmentTabs<T: Hashable>: View {
    let items: [(T, String)]
    @Binding var selection: T
    /// Tighter pills, for a narrow column.
    var compact = false
    /// A segmented control: the tabs share the row's width on a track, the chosen one raised on it (a dialog's modes).
    var filled = false
    public init(_ items: [(T, String)], selection: Binding<T>, compact: Bool = false, filled: Bool = false) {
        self.items = items; _selection = selection; self.compact = compact; self.filled = filled
    }
    public var body: some View {
        // One choice isn't a choice: no strip for a single tab (Alex, 12/11).
        if items.count > 1 { strip }
    }
    @ViewBuilder private var strip: some View {
        if filled { track } else { pills }
    }
    private var track: some View {
        HStack(spacing: Space.xxs) {
            ForEach(items, id: \.0) { item in
                let on = selection == item.0
                Button { withAnimation(Motion.spring) { selection = item.0 } } label: {
                    Text(loc(item.1)).textStyle(.body).fontWeight(on ? .semibold : .regular).lineLimit(1)
                        .foregroundStyle(on ? Color.text : Color.textMuted)
                        .frame(maxWidth: .infinity).scaledHeight(26, like: .body)
                        .background {
                            if on {
                                // Raised off the track: white in light, a step lighter in dark (the surface was darker
                                // than the track there and read as pressed in).
                                RoundedRectangle(cornerRadius: Radius.md - 2, style: .continuous)
                                    .fill(Color.adaptive(light: (255, 255, 255), dark: (64, 64, 64)))
                                    .shadow(color: .black.opacity(0.18), radius: 2, y: 1)
                            }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(Space.xxs)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
        .accessibilityElement(children: .contain)
    }
    private var pills: some View {
        HStack(spacing: Space.xxs) {
            ForEach(items, id: \.0) { item in
                Button { withAnimation(Motion.spring) { selection = item.0 } } label: {
                    Text(loc(item.1)).textStyle(.small).lineLimit(1).fixedSize()
                        .foregroundStyle(selection == item.0 ? Color.text : Color.textMuted)
                        .padding(.horizontal, compact ? Space.xs + 1 : Space.sm + 2).scaledHeight(24, like: .small)
                        .background(Capsule().fill(selection == item.0 ? Color.surface2 : .clear))
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(selection == item.0 ? .isSelected : [])
            }
        }
        .accessibilityElement(children: .contain)
    }
}

/// The Bot's screen preview (S05 Computer tab, S06).
public struct ScreenViewer: View {
    @Environment(\.accentColors) private var accent
    public enum State { case asleep, connecting, live, error }
    let state: State
    let onWake: () -> Void
    public init(state: State, onWake: @escaping () -> Void = {}) { self.state = state; self.onWake = onWake }
    public var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: Radius.md).fill(Color.surface)
            switch state {
            case .asleep:
                VStack(spacing: Space.sm) {
                    Image(systemName: "moon.zzz").font(.system(size: 20)).foregroundStyle(Color.textMuted)
                    Text("O computador está descansando").textStyle(.small).foregroundStyle(Color.textMuted)
                    Button("Ligar", action: onWake).buttonStyle(BotButtonStyle(.secondary, size: .sm))
                }
            case .connecting: ProgressView().controlSize(.small)
            case .live:
                LinearGradient(colors: [accent.fill.opacity(0.35), .surface2], startPoint: .topLeading, endPoint: .bottomTrailing)
                    .clipShape(RoundedRectangle(cornerRadius: Radius.md))
                    .overlay(alignment: .topLeading) {
                        Label("Ao vivo", systemImage: "dot.radiowaves.left.and.right").textStyle(.caption)
                            .foregroundStyle(Color.text).padding(Space.xs)
                            .background(Capsule().fill(Color.bg.opacity(0.7))).padding(Space.sm)
                    }
            case .error:
                InlineError("Não deu para ver a tela")
            }
        }
        .aspectRatio(16 / 10, contentMode: .fit)
        .accessibilityLabel(state == .asleep ? "Computador descansando" : "Tela do computador")
    }
}

/// A row in a settings card: the title, an ⓘ with one line of help when it needs it, the control on the right
/// (Alex, 12/11). `detail` is for a state that changes (a version, "Salvo há 2 dias"), shown small under the title;
/// what a setting is for goes in `help`.
public struct SettingsRow<Control: View>: View {
    let title: String
    var detail: String? = nil
    var help: String? = nil
    /// A logo or icon before the title (Ajustes › Cérebro: each engine's).
    var leading: AnyView? = nil
    @ViewBuilder let control: () -> Control
    public init(_ title: String, detail: String? = nil, help: String? = nil, leading: AnyView? = nil, @ViewBuilder control: @escaping () -> Control) {
        self.title = title; self.detail = detail; self.help = help; self.leading = leading; self.control = control
    }
    public var body: some View {
        HStack(alignment: .center, spacing: Space.md) {
            if let leading { leading }
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                    Text(loc(title)).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text).fixedSize(horizontal: false, vertical: true)
                    if let help { HelpButton(help).alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 } }
                }
                if let detail {
                    Text(loc(detail)).textStyle(.small).foregroundStyle(Color.textMuted)
                        .lineLimit(3).fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            control()
        }
        .padding(.horizontal, SettingsMetrics.inset).padding(.vertical, 9).frame(minHeight: SettingsMetrics.row)
    }
}

/// A settings section, the one grouped list of Ajustes on the Mac and the iPhone (Alex, 12/11: there were four):
/// its name small above, its rows in one card with a hairline between them. `inset` starts the hairline under the
/// text when the rows have tiles; `help` puts an ⓘ by the name instead of a footer under the card.
public struct SettingsGroup<Content: View>: View {
    let title: String
    var help: String? = nil
    var inset: CGFloat = 0
    @ViewBuilder let content: () -> Content
    public init(_ title: String, help: String? = nil, inset: CGFloat = 0, @ViewBuilder content: @escaping () -> Content) {
        self.title = title; self.help = help; self.inset = inset; self.content = content
    }
    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: SettingsMetrics.radius, style: .continuous)
        VStack(alignment: .leading, spacing: Space.xs) {
            if !title.isEmpty {
                HStack(spacing: Space.xs) {
                    Text(loc(title)).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                        .accessibilityAddTraits(.isHeader)
                    if let help { HelpButton(help) }
                }
                #if os(iOS)
                .padding(.leading, Space.lg)
                #else
                .padding(.leading, Space.xxs)
                #endif
            }
            VStack(alignment: .leading, spacing: 0) {
                Group(subviews: content()) { rows in
                    ForEach(Array(rows.enumerated()), id: \.element.id) { i, row in
                        if i > 0 { Rectangle().fill(Color.border.opacity(0.6)).frame(height: 1).padding(.leading, inset) }
                        row
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(shape.fill(Color.settingsCard))
            .clipShape(shape)
            .overlay(shape.stroke(Color.border.opacity(0.8), lineWidth: 1))
        }
    }
}
public struct ConnectorCard: View {
    let name: String
    let detail: String
    let symbol: String
    var connected = false
    public init(name: String, detail: String, symbol: String, connected: Bool = false) {
        self.name = name; self.detail = detail; self.symbol = symbol; self.connected = connected
    }
    public var body: some View {
        HStack(spacing: Space.sm) {
            Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(Color.text)
                .frame(width: 32, height: 32).background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.surfaceHover))
            VStack(alignment: .leading, spacing: 1) {
                Text(name).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text)
                Text(loc(detail)).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
            }
            Spacer()
            Button(connected ? "Conectado" : "Conectar") {}.buttonStyle(BotButtonStyle(connected ? .ghost : .secondary, size: .sm))
        }
        .padding(Space.sm)
    }
}

/// Filter chip (connector categories).
public struct Chip: View {
    let title: String
    var selected = false
    public init(_ title: String, selected: Bool = false) { self.title = title; self.selected = selected }
    public var body: some View {
        Text(loc(title)).textStyle(.small)
            .foregroundStyle(selected ? Color.bg : Color.textMuted)
            .padding(.horizontal, Space.sm + 2).scaledHeight(24, like: .small)
            .background(Capsule().fill(selected ? Color.text : Color.surface2))
            .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }
}

/// Command palette row (S10).
public struct PaletteRow: View {
    let symbol: String
    let title: String
    let subtitle: String
    var highlighted = false
    var checked = false
    public init(symbol: String, title: String, subtitle: String, highlighted: Bool = false, checked: Bool = false) {
        self.symbol = symbol; self.title = title; self.subtitle = subtitle; self.highlighted = highlighted; self.checked = checked
    }
    public var body: some View {
        HStack(spacing: Space.sm) {
            Image(systemName: symbol).foregroundStyle(Color.textMuted).frame(width: 20)
            VStack(alignment: .leading, spacing: 0) {
                Text(loc(title)).textStyle(.body).foregroundStyle(Color.text)
                Text(loc(subtitle)).textStyle(.caption).foregroundStyle(Color.textMuted)
            }
            Spacer()
            if checked { Image(systemName: "checkmark").foregroundStyle(Color.textMuted) }
        }
        .padding(.horizontal, Space.sm).scaledHeight(40, like: .body)
        .background(RoundedRectangle(cornerRadius: Radius.sm).fill(highlighted ? Color.surfaceHover : .clear))
    }
}

/// Modal shell: dimmed overlay + centred card (Settings, Connect apps, palette).
public struct ModalCard<Content: View>: View {
    var width: CGFloat = Layout.modalWidth
    @ViewBuilder let content: () -> Content
    public init(width: CGFloat = Layout.modalWidth, @ViewBuilder content: @escaping () -> Content) { self.width = width; self.content = content }
    public var body: some View {
        content()
            .frame(width: width)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.bg))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
            .elevation(Elevation.modal)
    }
}

/// The filters over the conversation list (Todos · Não lidas · Equipes · Bots): one line, always.
/// When the column is too narrow for all of them, the line slides sideways instead of breaking in
/// two (Alex, 22/10: "em 2 linhas não fica legal").
public struct ListFilterChips<T: Hashable>: View {
    let items: [(T, String)]
    @Binding var selection: T
    public init(_ items: [(T, String)], selection: Binding<T>) { self.items = items; _selection = selection }
    public var body: some View {
        // Centered under the pinned Bots when it fits (Alex, 22/10).
        ViewThatFits(in: .horizontal) {
            row.frame(maxWidth: .infinity)
            ScrollView(.horizontal, showsIndicators: false) { row }.wheelScrollsSideways()
        }
    }
    private var row: some View {
        HStack(spacing: Self.spacing) {
            ForEach(items, id: \.0) { item in
                let on = selection == item.0
                Button { withAnimation(Motion.spring) { selection = item.0 } } label: {
                    Text(item.1).scaledFont(size: Self.size, weight: on ? .semibold : .regular).lineLimit(1).fixedSize()
                        .foregroundStyle(on ? Color.bg : Color.text)
                        .padding(.horizontal, Self.inset).frame(minHeight: Self.height)
                        .background(Capsule().fill(on ? Color.text : Color.surface2))
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .accessibilityElement(children: .contain)
    }
    #if os(macOS)
    static var size: CGFloat { 12 }
    static var height: CGFloat { 26 }
    static var inset: CGFloat { 10 }
    static var spacing: CGFloat { 6 }
    #else
    static var size: CGFloat { 15 }
    static var height: CGFloat { 32 }
    static var inset: CGFloat { 14 }
    static var spacing: CGFloat { Space.sm }
    #endif
}
