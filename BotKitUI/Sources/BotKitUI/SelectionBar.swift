// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// The bar under a selected passage (Alex, 14/11, after a web editor's): in a page, ask the page's Bot to
// change the passage in place (or explain it); in a Bot's message, ask about it in the chat. One small pill
// that changes width with what it holds: idle, typing, working, the result. Written here, drawn by the
// page's screen and by the conversation, on the Mac and the iPhone.

/// What the bar asks for.
public enum SelectionAction: Hashable, Sendable {
    case explain, improve, shorten, tone(SelectionTone), fix
    /// "Descreva a mudança" in your own words (a page), or your question (a message).
    case custom(String)
    /// A message: the passage goes to the composer as a quote, for your question.
    case ask

    /// The botd's name for it (page-assist.ts) and the instruction that goes with it.
    public var wire: (action: String, instruction: String) {
        switch self {
        case .explain: ("explain", "")
        case .improve: ("improve", "")
        case .shorten: ("shorten", "")
        case .tone(let t): ("tone", t.rawValue)
        case .fix: ("fix", "")
        case .custom(let s): ("custom", s)
        case .ask: ("ask", "")
        }
    }

    /// While it works: "Melhorando…".
    public var gerund: String {
        switch self {
        case .explain: "Explicando…"
        case .improve: "Melhorando…"
        case .shorten: "Encurtando…"
        case .tone: "Mudando o tom…"
        case .fix: "Corrigindo…"
        case .custom, .ask: "Reescrevendo…"
        }
    }

    public var rewrites: Bool {
        switch self {
        case .explain, .ask: false
        default: true
        }
    }
}

public enum SelectionTone: String, CaseIterable, Sendable {
    case formal, casual, direct
    public var title: String {
        switch self {
        case .formal: "Mais formal"
        case .casual: "Mais leve"
        case .direct: "Mais direto"
        }
    }
}

/// A page's request to its Bot: the action, the passage and the block it's in.
public struct PageAssistRequest: Sendable {
    public let action: SelectionAction
    public let selection: String
    public let paragraph: String
    public init(action: SelectionAction, selection: String, paragraph: String) {
        self.action = action; self.selection = selection; self.paragraph = paragraph
    }
}

public struct SelectionBar: View {
    public enum Kind: Sendable { case page, message }
    public enum Phase: Equatable, Sendable {
        case idle
        case running(SelectionAction)
        /// The rewrite is in the page, marked (Manter / Descartar), or the explanation is under the bar.
        case result(SelectionAction)
        case failed(String)
    }

    let kind: Kind
    let phase: Phase
    @Binding var draft: String
    let onAction: (SelectionAction) -> Void
    var onKeep: () -> Void = {}
    var onDiscard: () -> Void = {}
    var onRetry: () -> Void = {}
    var onStop: () -> Void = {}
    var onClose: () -> Void = {}

    @Environment(\.accentColors) private var accent
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var more = false
    @FocusState private var typing: Bool

    public init(kind: Kind, phase: Phase, draft: Binding<String>, onAction: @escaping (SelectionAction) -> Void,
                onKeep: @escaping () -> Void = {}, onDiscard: @escaping () -> Void = {}, onRetry: @escaping () -> Void = {},
                onStop: @escaping () -> Void = {}, onClose: @escaping () -> Void = {}) {
        self.kind = kind; self.phase = phase; self._draft = draft; self.onAction = onAction
        self.onKeep = onKeep; self.onDiscard = onDiscard; self.onRetry = onRetry; self.onStop = onStop; self.onClose = onClose
    }

    /// The pill and what's inside it share one curve: the width follows the content (ease-out-quint, 320 ms).
    public static func curve(reduce: Bool) -> Animation { reduce ? .easeOut(duration: Motion.fast) : .timingCurve(0.22, 1, 0.36, 1, duration: 0.32) }
    private var swap: AnyTransition { reduce ? .opacity : .opacity.combined(with: .scale(scale: 0.94)) }
    private var hasDraft: Bool { !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// 36 pt tall, 4 pt in: the controls are 28 with half that radius, so the curves run parallel.
    static let height: CGFloat = 36
    static let inset: CGFloat = 4
    static let inner: CGFloat = height - inset * 2

    public var body: some View {
        HStack(spacing: 2) {
            switch phase {
            case .idle: idle
            case .running(let a): running(a)
            case .result(let a): result(a)
            case .failed(let why): failed(why)
            }
        }
        .padding(Self.inset)
        .frame(height: Self.height)
        #if os(iOS)
        // Docked on the phone: as wide as the screen while you can type, hugging its content otherwise.
        .frame(maxWidth: phase == .idle ? .infinity : nil)
        .fixedSize(horizontal: phase != .idle, vertical: true)
        #else
        .fixedSize()
        #endif
        .background(Capsule(style: .continuous).fill(Color.surface))
        .overlay(Capsule(style: .continuous).stroke(Color.border.opacity(0.8), lineWidth: 1))
        .compositingGroup().elevation(Elevation.pop)
        .animation(Self.curve(reduce: reduce), value: phase)
        .animation(Self.curve(reduce: reduce), value: hasDraft)
        .animation(Self.curve(reduce: reduce), value: more)
        .onChange(of: phase) { if phase != .idle { typing = false; more = false } }
        #if os(macOS)
        .onExitCommand { if case .running = phase { onStop() } else { onClose() } }
        #endif
        #if DEBUG
        .onReceive(NotificationCenter.default.publisher(for: .selectionBarMore)) { _ in more.toggle() }
        #endif
        .accessibilityElement(children: .contain)
        .accessibilityLabel(kind == .page ? "Mudar o trecho" : "Perguntar sobre o trecho")
    }

    // MARK: idle and typing

    @ViewBuilder private var idle: some View {
        TextField(kind == .page ? "Descreva a mudança" : "Pergunte sobre o trecho", text: $draft)
            .textFieldStyle(.plain).textStyle(.small).foregroundStyle(Color.text)
            .focused($typing)
            .modifier(FieldWidth(width: kind == .page ? 176 : 196))
            .padding(.leading, Space.sm + 2)
            .onSubmit(send)
            .submitLabel(.send)
        if hasDraft {
            Button(action: send) {
                Image(systemName: "arrow.up").font(.system(size: 13, weight: .bold)).foregroundStyle(accent.onButton)
                    .frame(width: Self.inner, height: Self.inner).background(Circle().fill(accent.button))
            }
            .buttonStyle(PillPress()).touchReach(8)
            .accessibilityLabel("Enviar")
            .transition(swap)
        } else {
            divider.transition(.opacity)
            Group {
                if kind == .page {
                    chip("Explicar") { onAction(.explain) }
                    chip("Melhorar") { onAction(.improve) }
                    #if os(iOS)
                    // The phone has no room sideways: the other actions in a menu.
                    Menu {
                        Button("Encurtar") { onAction(.shorten) }
                        Menu("Mudar o tom") { ForEach(SelectionTone.allCases, id: \.self) { t in Button(t.title) { onAction(.tone(t)) } } }
                        Button("Corrigir") { onAction(.fix) }
                    } label: {
                        Image(systemName: "ellipsis").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.textMuted)
                            .frame(width: Self.inner, height: Self.inner).contentShape(Circle())
                    }
                    .menuStyle(.button).buttonStyle(PillPress()).menuIndicator(.hidden)
                    .accessibilityLabel("Mais ações")
                    #else
                    if more {
                        HStack(spacing: 2) {
                            chip("Encurtar") { onAction(.shorten) }
                            Menu {
                                ForEach(SelectionTone.allCases, id: \.self) { t in Button(t.title) { onAction(.tone(t)) } }
                            } label: { ChipLabel(title: "Mudar o tom") }
                                .menuStyle(.button).buttonStyle(PillPress()).menuIndicator(.hidden)
                            chip("Corrigir") { onAction(.fix) }
                        }
                        .transition(reduce ? .opacity : .move(edge: .leading).combined(with: .opacity))
                    }
                    Button { more.toggle() } label: {
                        Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textMuted)
                            .rotationEffect(.degrees(more ? 180 : 0))
                            .frame(width: Self.inner, height: Self.inner).contentShape(Circle())
                    }
                    .buttonStyle(PillPress(hover: true)).touchReach(8)
                    .accessibilityLabel(more ? "Menos ações" : "Mais ações")
                    #endif
                } else {
                    chip("Explicar") { onAction(.explain) }
                    chip("Perguntar sobre isso") { onAction(.ask) }
                }
            }
            .transition(swap)
        }
    }

    private func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        onAction(.custom(text))
    }

    // MARK: working, done, failed

    private func running(_ a: SelectionAction) -> some View {
        HStack(spacing: Space.sm) {
            ProgressView().controlSize(.small).scaleEffect(0.8).frame(width: 16, height: 16)
            Text(a.gerund).textStyle(.small).foregroundStyle(Color.text).shimmer(active: true, period: 1.4).lineLimit(1)
            Button(action: onStop) {
                Image(systemName: "stop.fill").font(.system(size: 9, weight: .bold)).foregroundStyle(Color.textMuted)
                    .frame(width: Self.inner, height: Self.inner).contentShape(Circle())
            }
            .buttonStyle(PillPress(hover: true)).touchReach(8)
            .keyboardShortcut(.cancelAction)
            .accessibilityLabel("Parar")
        }
        .padding(.leading, Space.sm)
        .transition(swap)
    }

    @ViewBuilder private func result(_ a: SelectionAction) -> some View {
        Group {
            if a.rewrites {
                Button("Manter", action: onKeep).buttonStyle(SolidChip()).keyboardShortcut(.defaultAction)
                chip("Descartar", action: onDiscard).keyboardShortcut(.cancelAction)
            } else {
                Button("Fechar", action: onClose).buttonStyle(SolidChip()).keyboardShortcut(.defaultAction)
            }
            divider
            Button(action: onRetry) {
                Image(systemName: "arrow.clockwise").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.textMuted)
                    .frame(width: Self.inner, height: Self.inner).contentShape(Circle())
            }
            .buttonStyle(PillPress(hover: true)).touchReach(8)
            .accessibilityLabel("Tentar de novo")
        }
        .transition(swap)
    }

    private func failed(_ why: String) -> some View {
        HStack(spacing: Space.xs) {
            Image(systemName: "exclamationmark.circle.fill").font(.system(size: 13)).foregroundStyle(Color.warning)
            Text(why).textStyle(.small).foregroundStyle(Color.text).lineLimit(1).truncationMode(.tail).frame(maxWidth: 300, alignment: .leading)
                .help(why)
            chip("Tentar de novo", action: onRetry)
            Button(action: onClose) {
                Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textMuted)
                    .frame(width: Self.inner, height: Self.inner).contentShape(Circle())
            }
            .buttonStyle(PillPress(hover: true)).touchReach(8)
            .keyboardShortcut(.cancelAction)
            .accessibilityLabel("Fechar")
        }
        .padding(.leading, Space.sm)
        .transition(swap)
    }

    // MARK: pieces

    private var divider: some View {
        Rectangle().fill(Color.border).frame(width: 1, height: 16).padding(.horizontal, 2).accessibilityHidden(true)
    }

    private func chip(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { ChipLabel(title: title) }.buttonStyle(PillPress(hover: true))
    }
}

/// The field's width: fixed on the Mac (the pill hugs it), the room that's left on the phone.
private struct FieldWidth: ViewModifier {
    let width: CGFloat
    func body(content: Content) -> some View {
        #if os(iOS)
        content.frame(minWidth: 90, maxWidth: .infinity)
        #else
        content.frame(width: width)
        #endif
    }
}

/// A quiet control inside the pill: its text, 28 tall, a capsule that shows on hover and press.
private struct ChipLabel: View {
    let title: String
    var body: some View {
        Text(title).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
            .padding(.horizontal, 10).frame(height: SelectionBar.inner).contentShape(Capsule())
    }
}

/// Hover and press for the pill's controls: surface-2 under it, and a small give when pressed.
private struct PillPress: ButtonStyle {
    var hover = true
    func makeBody(configuration: Configuration) -> some View { Pressed(configuration: configuration, hover: hover) }
    private struct Pressed: View {
        let configuration: ButtonStyleConfiguration
        let hover: Bool
        @State private var over = false
        var body: some View {
            configuration.label
                .background(Capsule(style: .continuous).fill(configuration.isPressed ? Color.surfaceHover : over && hover ? Color.surface2 : .clear))
                .scaleEffect(configuration.isPressed ? 0.97 : 1)
                .animation(.easeOut(duration: Motion.fast), value: configuration.isPressed)
                .onHover { over = $0 }
                .touchReach(y: 8)
        }
    }
}

/// Manter: the pill's one solid control, in the Bot's colour.
private struct SolidChip: ButtonStyle {
    @Environment(\.accentColors) private var accent
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .textStyle(.small).fontWeight(.semibold).foregroundStyle(accent.onButton)
            .padding(.horizontal, 12).frame(height: SelectionBar.inner)
            .background(Capsule(style: .continuous).fill(accent.button.opacity(configuration.isPressed ? 0.85 : 1)))
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.easeOut(duration: Motion.fast), value: configuration.isPressed)
            .contentShape(Capsule())
            .touchReach(y: 8)
    }
}

/// "Explicar" in a page: the Bot's words under the bar, as they come; selectable to copy.
public struct SelectionAnswer: View {
    let text: String
    let working: Bool
    public init(text: String, working: Bool) { self.text = text; self.working = working }
    public var body: some View {
        ScrollView {
            Text(text.isEmpty ? " " : text).textStyle(.small).foregroundStyle(Color.text)
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
                .padding(Space.md)
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(width: 340).frame(maxHeight: 220).fixedSize(horizontal: false, vertical: true)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border.opacity(0.8), lineWidth: 1))
        .compositingGroup().elevation(Elevation.pop)
        .accessibilityLabel(working ? "Explicação, chegando" : "Explicação")
    }
}

#if DEBUG
public extension Notification.Name {
    /// The preview's walk through the bar (Pages.swift previewSelection): opens the other actions.
    static let selectionBarMore = Notification.Name("bots.selectionBar.more")
}
#endif
