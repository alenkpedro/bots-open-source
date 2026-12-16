// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// A message. Bot = bubble on surface; user = bubble on surface-2, right aligned.
public struct MessageBubble: View {
    /// `person`: a colleague's message in a group with colleagues (on the left, without your colour).
    public enum Author { case bot, user, person }
    #if os(iOS)
    /// Rounder and roomier on the phone, where the bubbles are most of the screen.
    /// 20 corners, 14 × 9 inside; up to about 85% of the width, like WhatsApp (it was 72 pt of margin, about 73%).
    static let radius: CGFloat = 20, hPad: CGFloat = 14, vPad: CGFloat = 9, side: CGFloat = 40
    #else
    static let radius: CGFloat = Radius.lg, hPad: CGFloat = Space.md, vPad: CGFloat = Space.sm + 2, side: CGFloat = Space.xxxl
    #endif
    let author: Author
    let text: String
    var streaming = false
    /// A reaction from the other side (emoji, who), drawn on the bubble's outer top corner.
    var reaction: (emoji: String, by: String)? = nil
    /// Something pinned to the bubble's top-trailing corner (e.g. the reaction picker on hover).
    var corner: AnyView? = nil
    /// The message this one replies to (yours only): quoted at the top of the bubble.
    var quote: (author: String, text: String)? = nil
    /// Beside the bubble, just past its end (the hover actions: react, reply, more).
    var side: AnyView? = nil
    /// In a group: who wrote it, in their colour, at the top inside the bubble (like WhatsApp).
    var header: (name: String, color: Color)? = nil
    /// The time, small, in the bubble's bottom corner (like WhatsApp); nil shows none.
    var time: Date? = nil
    /// Everyone's reactions (yours as "Você"), in a pill on the bubble's bottom edge, like WhatsApp.
    var reactions: [(emoji: String, names: [String])] = []
    var onReactions: (() -> Void)? = nil
    var onToggleReaction: ((String) -> Void)? = nil
    /// A tap on the quote: go to the message it replies to.
    var onQuote: (() -> Void)? = nil
    @Environment(\.accentColors) private var accent
    @Environment(\.mentionTargets) private var mentionTargets
    @Environment(\.dynamicTypeSize) private var typeSize

    /// The time's size, following the phone's text size: the visible time and its invisible room
    /// (`timeRoom`) must match, or the time covers the last words.
    private var timeScale: CGFloat { ScaledFont.scale(.caption2, typeSize) }

    /// Your text with its "@Name" mentions marked (in bold; the bubble is already in your colour).
    private func mentioned(_ s: String) -> AttributedString {
        var a = AttributedString(s)
        Mentions.mark(&a, mentionTargets, ink: accent.onBubble)
        return a
    }

    public init(_ author: Author, _ text: String, streaming: Bool = false, reaction: (emoji: String, by: String)? = nil, corner: AnyView? = nil,
                quote: (author: String, text: String)? = nil, side: AnyView? = nil, header: (name: String, color: Color)? = nil, time: Date? = nil,
                reactions: [(emoji: String, names: [String])] = [], onReactions: (() -> Void)? = nil, onQuote: (() -> Void)? = nil) {
        self.author = author; self.text = text; self.streaming = streaming; self.reaction = reaction; self.corner = corner; self.quote = quote
        self.side = side; self.header = header; self.time = time; self.reactions = reactions; self.onReactions = onReactions
        self.onQuote = onQuote
    }
    /// A click on an emoji in the reactions pill reacts with it too, or takes yours back (the Mac).
    public func reactionToggle(_ toggle: @escaping (String) -> Void) -> Self {
        var copy = self; copy.onToggleReaction = toggle; return copy
    }

    /// "14:32" as an invisible tail on the last line, so the visible time below never covers words.
    private var timeRoom: Text {
        guard let time else { return Text("") }
        return Text("\u{2003}" + time.formatted(.dateTime.hour().minute())).font(.system(size: 11 * timeScale)).foregroundColor(.clear)
    }

    public var body: some View {
        HStack {
            if author == .user { Spacer(minLength: Self.side) }
            Group {
                // The cited links show as chips under the reply (SourcesRow), so a "Fontes:" list
                // at the end of the text would say them twice.
                if author == .bot {
                    VStack(alignment: .leading, spacing: 2) {
                        if let header { Text(header.name).textStyle(.small).fontWeight(.semibold).foregroundStyle(header.color) }
                        MarkdownView((streaming ? withoutSourcesBlock(text) : inliningSources(text).body) + (streaming ? " ▍" : ""))
                    }
                    // Markdown can end in a list or a table: the time takes a short line of its own.
                    .padding(.bottom, time == nil ? 0 : 12 * max(1, timeScale))
                }
                else {
                    VStack(alignment: .leading, spacing: Space.xs) {
                        if let quote {
                            if let onQuote {
                                Button(action: onQuote) { ReplyQuote(author: quote.author, text: quote.text, onBubble: true).contentShape(Rectangle()) }
                                    .buttonStyle(.plain).accessibilityHint("Vai para a mensagem respondida")
                            } else { ReplyQuote(author: quote.author, text: quote.text, onBubble: true) }
                        }
                        (Mentions.text(mentioned(text)) + timeRoom).textStyle(.body).foregroundStyle(author == .person ? Color.text : accent.onBubble).bubbleTextSelection()
                            .tint(author == .person ? accent.ink : accent.onBubble).mentionPointer(text.contains("@"))
                    }
                }
            }
                .padding(.horizontal, Self.hPad)
                .padding(.vertical, Self.vPad)
                // Yours in the app's colour, the Bot's on a quiet surface: who said what, at a glance.
                .overlay(alignment: .bottomTrailing) {
                    if let time {
                        Text(time, format: .dateTime.hour().minute())
                            .font(.system(size: 11 * timeScale)).monospacedDigit()
                            .foregroundStyle(author == .user ? accent.onBubble.opacity(0.85) : Color.textSubtle)
                            .padding(.trailing, Self.hPad - 4).padding(.bottom, 5)
                            .accessibilityLabel(Text("Enviada às \(time.formatted(date: .omitted, time: .shortened))"))
                    }
                }
                .background(RoundedRectangle(cornerRadius: Self.radius, style: .continuous)
                    .fill(author == .user ? accent.bubble : author == .person ? Color.surface2 : Color.surface))
                // On the bubble itself (not the row): your messages sit on the right, so the
                // Bot's reaction goes on the bubble's top-left corner.
                .overlay(alignment: author == .user ? .topLeading : .topTrailing) {
                    if let reaction { ReactionBadge(reaction.emoji, by: reaction.by).offset(x: author == .user ? -10 : 10, y: -10) }
                }
                .overlay(alignment: .topTrailing) {
                    if let corner { corner.offset(x: 16, y: -18) }
                }
                // Reactions straddle the bottom edge, near the bubble's inner corner (WhatsApp's place).
                .overlay(alignment: author == .user ? .bottomTrailing : .bottomLeading) {
                    if !reactions.isEmpty { ReactionPill(reactions, onTap: onReactions, onToggle: onToggleReaction).padding(.horizontal, 10).offset(y: 18) }
                }
                .padding(.bottom, reactions.isEmpty ? 0 : 16)
                // Outside the bubble: after its end for the Bot's, before its start for yours.
                .overlay(alignment: author == .user ? .topLeading : .topTrailing) {
                    // A zero-width frame on the bubble's edge, the actions spilling outward from it.
                    if let side {
                        side.fixedSize()
                            .frame(width: 0, alignment: author == .user ? .trailing : .leading)
                            .offset(x: author == .user ? -Space.xs : Space.xs, y: Space.xs)
                    }
                }
                .frame(maxWidth: Layout.messageMaxWidth, alignment: author == .user ? .trailing : .leading)
            if author != .user { Spacer(minLength: Self.side) }
        }
    }
}

/// Typing state: "Trabalhando…" with three pulsing dots.
public struct TypingIndicator: View {
    let label: String
    var since: Date?
    var onStop: (() -> Void)?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// `since`: when the work started (shows "· 3 min" after a minute). `onStop`: a "Parar" button.
    public init(_ label: String = "Trabalhando…", since: Date? = nil, onStop: (() -> Void)? = nil) {
        self.label = label; self.since = since; self.onStop = onStop
    }
    public var body: some View {
        HStack(spacing: Space.sm) {
            indicator
            if let onStop {
                Button("Parar", action: onStop)
                    .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                    .accessibilityHint("Interrompe o que o Bot está fazendo")
            }
        }
    }

    private var indicator: some View {
        HStack(spacing: Space.sm) {
            // A wave through the three dots, from the clock (an animated value fed into sin()
            // only ever showed its end, so the dots never moved).
            TimelineView(.animation(minimumInterval: 1 / 24, paused: reduceMotion)) { ctx in
                let t = ctx.date.timeIntervalSinceReferenceDate
                HStack(spacing: 3) {
                    ForEach(0..<3) { i in
                        let wave = reduceMotion ? 0.5 : (sin(t * 5 - Double(i) * 0.9) + 1) / 2
                        Circle().fill(Color.textMuted).frame(width: 5, height: 5)
                            .opacity(0.3 + 0.7 * wave)
                            .offset(y: reduceMotion ? 0 : -2.5 * wave)
                    }
                }
            }
            if let since {
                // Minutes so far, once it has been going for one: long tasks show they're alive.
                TimelineView(.periodic(from: .timelineAnchor, by: 30)) { ctx in
                    Text(label + Self.elapsed(since, ctx.date)).textStyle(.small).foregroundStyle(Color.textMuted)
                }
            } else {
                Text(label).textStyle(.small).foregroundStyle(Color.textMuted)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
    }
}

extension TypingIndicator {
    /// " · 3 min" once it has been going for a minute, for other views that show the same time.
    public static func elapsedText(_ since: Date, _ now: Date) -> String { elapsed(since, now) }
    static func elapsed(_ since: Date, _ now: Date) -> String {
        let min = Int(now.timeIntervalSince(since) / 60)
        return min < 1 ? "" : min < 60 ? " · \(min) min" : " · \(min / 60) h \(min % 60) min"
    }
}

public struct DateSeparator: View {
    let label: String
    public init(_ label: String) { self.label = label }
    public var body: some View {
        Text(label).textStyle(.caption).foregroundStyle(Color.textSubtle)
            .frame(maxWidth: .infinity).padding(.vertical, Space.sm)
    }
}

/// A question you already answered: its title and your choice, checked (S04).
public struct AnsweredQuestion: View {
    let prompt: String
    let answer: String?
    /// A briefing's answers show whole (one line each); a plain answer, two lines.
    var lines: Int? = 2
    public init(prompt: String, answer: String?, lines: Int? = 2) { self.prompt = prompt; self.answer = answer; self.lines = lines }
    public var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Text(prompt).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text)
            if let answer {
                HStack(alignment: .center, spacing: Space.sm) {
                    // Answers can arrive with a trailing newline; it showed as an empty second line.
                    Text(answer.trimmingCharacters(in: .whitespacesAndNewlines)).textStyle(.body).foregroundStyle(Color.text).lineLimit(lines)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "checkmark").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.success)
                }
                .padding(.horizontal, Space.sm).padding(.vertical, Space.xs + 2)
                .background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.surface))
            } else {
                Text("Sem resposta").textStyle(.small).foregroundStyle(Color.textSubtle)
            }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm + 2)   // same inset as the bubbles
        .frame(maxWidth: 520, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.surface2))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(prompt). Respondido: \(answer ?? "sem resposta")")
    }
}

/// Where the messages you haven't read yet begin (S04).
public struct NewMessagesDivider: View {
    @Environment(\.accentColors) private var accent
    public init() {}
    public var body: some View {
        HStack(spacing: Space.sm) {
            Rectangle().fill(accent.ink).frame(height: 1)
            Text("NOVAS").scaledFont(size: TypeToken.caption.size, weight: .semibold, relativeTo: .caption).tracking(1).foregroundStyle(accent.ink)
            Rectangle().fill(accent.ink).frame(height: 1)
        }
        .padding(.vertical, Space.xs)
        .accessibilityElement().accessibilityLabel("Mensagens novas")
    }
}

/// The question a Bot asks: lettered options plus a free answer (S04, onboarding).
/// ⌘1…⌘9 for a question's first nine options; the rest have none.
private struct OptionKey: ViewModifier {
    let index: Int
    func body(content: Content) -> some View {
        if index < 9 { content.keyboardShortcut(KeyEquivalent(Character(String(index + 1))), modifiers: .command) } else { content }
    }
}

public struct QuestionCard: View {
    /// A, B… Z, then AA, AB… (past 26 options the letter used to become "[").
    static func letter(_ i: Int) -> String {
        let a = 65
        return i < 26 ? String(UnicodeScalar(UInt8(a + i))) : letter(i / 26 - 1) + String(UnicodeScalar(UInt8(a + i % 26)))
    }
    let prompt: String
    let options: [String]
    var allowCustom = true
    /// Several can be picked (Grok's new cards): checked letters and "Concluído", which sends them joined.
    var multiple = false
    let onAnswer: (String) -> Void
    let onDismiss: () -> Void
    @State private var custom = ""
    @State private var picked: Set<Int> = []
    @Environment(\.accentColors) private var accent
    @State private var hovered: Int?
    @Environment(\.dynamicTypeSize) private var dynamicType
    /// The letter's disc grows with the text (a fixed 24 clipped it at the largest sizes).
    @ScaledMetric(relativeTo: .caption) private var badge: CGFloat = 24
    /// Long options shown whole (iPhone: the chevron beside them).
    @State private var whole: Set<Int> = []
    /// Long enough that two lines may cut it.
    private static func isLong(_ option: String) -> Bool { option.count > 60 }
    /// An option that says no to all the others ("Hoje não", "Nenhuma", "Agora não").
    static func declines(_ option: String) -> Bool {
        option.lowercased().range(of: #"^(hoje |agora |por enquanto |ainda )?(não|nenhum|nenhuma|nada)\b"#, options: .regularExpression) != nil
    }

    public init(prompt: String, options: [String], allowCustom: Bool = true, multiple: Bool = false,
                onAnswer: @escaping (String) -> Void = { _ in }, onDismiss: @escaping () -> Void = {}) {
        self.prompt = prompt; self.options = options; self.allowCustom = allowCustom; self.multiple = multiple
        self.onAnswer = onAnswer; self.onDismiss = onDismiss
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            // The question, and how to answer it, then the options as buttons (Pessoa5 and Pessoa6, 24/10: they read
            // as plain lines of text; Grok Bot's look like something you tap).
            HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(prompt).textStyle(.callout).fontWeight(.semibold).foregroundStyle(Color.text).fixedSize(horizontal: false, vertical: true)
                    if multiple { Text("Escolha quantas quiser").textStyle(.small).foregroundStyle(Color.textMuted) }
                }
                Spacer(minLength: Space.xs)
                IconButton("xmark", label: "Fechar pergunta", action: onDismiss).scaleEffect(0.8)
            }
            VStack(spacing: Space.xs) {
                ForEach(Array(options.enumerated()), id: \.offset) { i, option in optionRow(i, option) }
            }
            if multiple {
                HStack(spacing: Space.sm) {
                    Text(picked.isEmpty ? "Nenhuma escolhida" : picked.count == 1 ? "1 escolhida" : "\(picked.count) escolhidas")
                        .textStyle(.small).foregroundStyle(Color.textMuted)
                    Spacer()
                    Button("Enviar") { onAnswer(picked.sorted().map { options[$0] }.joined(separator: "; ")) }
                        .buttonStyle(BotButtonStyle(.primary, size: .sm))
                        .disabled(picked.isEmpty)
                        .keyboardShortcut(.return, modifiers: .command)
                }
            }
            if allowCustom {
                // A free answer goes through the composer below (it answers the open question).
                Label("Ou responda com as suas palavras no chat", systemImage: "text.bubble")
                    .textStyle(.small).foregroundStyle(Color.textSubtle)
            }
        }
        .padding(Space.md)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
        .frame(maxWidth: Layout.messageMaxWidth, alignment: .leading)
        .accessibilityElement(children: .contain)
    }

    /// One option: a button with its letter in the Bot's colour, the text, and an arrow (one answer) or a
    /// box to check (several). Hover and picked rows take the Bot's colour at the edge.
    private func optionRow(_ i: Int, _ option: String) -> some View {
        let on = picked.contains(i), hover = hovered == i
        return Button {
            if multiple {
                withAnimation(.easeOut(duration: Motion.fast)) {
                    // "Hoje não" goes alone: picking it clears the others, and picking another clears it.
                    if on { picked.remove(i) }
                    else if Self.declines(option) { picked = [i] }
                    else { picked = picked.filter { !Self.declines(options[$0]) }; picked.insert(i) }
                }
            }
            else { onAnswer(option) }
        } label: {
            Group {
                if dynamicType.isAccessibilitySize {
                    // The largest text sizes: the letter and the box on a row of their own, the words the whole
                    // width (beside them, "Lançamentos" broke in the middle of the word).
                    VStack(alignment: .leading, spacing: Space.xs) {
                        HStack(spacing: Space.sm) { letterBadge(i, on); Spacer(minLength: 0); optionTrailing(i, option, on, hover) }
                        optionText(i, option)
                    }
                } else {
                    HStack(spacing: Space.sm) {
                        letterBadge(i, on)
                        optionText(i, option)
                        Spacer(minLength: 0)
                        optionTrailing(i, option, on, hover)
                    }
                }
            }
            .padding(.horizontal, Space.sm).padding(.vertical, Space.xs + 2).frame(minHeight: 40)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(on ? accent.ink.opacity(0.08) : hover ? accent.ink.opacity(0.04) : Color.bg))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
                .stroke(on ? accent.ink : hover ? accent.ink.opacity(0.45) : Color.border, lineWidth: on ? 1.5 : 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 ? i : nil }
        // The Mac: the whole option in a tooltip on hover, like Antigravity's.
        .help(Self.isLong(option) ? option : "")
        // ⌘1…⌘9: a tenth option has no key (its "10" isn't one character, and it crashed).
        .modifier(OptionKey(index: i))
        .accessibilityLabel("Opção \(Self.letter(i)): \(option)")
        .accessibilityAddTraits(multiple && on ? .isSelected : [])
    }

    private func letterBadge(_ i: Int, _ on: Bool) -> some View {
        Text(Self.letter(i))
            .textStyle(.caption).fontWeight(.bold).foregroundStyle(on ? Color.bg : accent.ink)
            .frame(width: badge, height: badge)
            .background(Circle().fill(on ? accent.ink : accent.ink.opacity(0.12)))
    }

    private func optionText(_ i: Int, _ option: String) -> some View {
        Text(option).textStyle(.body).foregroundStyle(Color.text)
            .lineLimit(whole.contains(i) ? nil : 2).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private func optionTrailing(_ i: Int, _ option: String, _ on: Bool, _ hover: Bool) -> some View {
        #if os(iOS)
        // No hover on the phone: the chevron opens the whole text (a tap on the row answers).
        if Self.isLong(option) {
            Image(systemName: whole.contains(i) ? "chevron.up" : "chevron.down")
                .font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.textMuted)
                .frame(width: 32, height: 32).contentShape(Rectangle())
                .onTapGesture { withAnimation(.easeOut(duration: 0.15)) { if whole.contains(i) { whole.remove(i) } else { whole.insert(i) } } }
                .accessibilityAddTraits(.isButton)
                .accessibilityLabel(whole.contains(i) ? "Mostrar menos" : "Mostrar a opção inteira")
        }
        #endif
        if multiple {
            Image(systemName: on ? "checkmark.square.fill" : "square")
                .font(.system(size: 16, weight: .regular)).foregroundStyle(on ? accent.ink : Color.textSubtle)
        } else {
            Image(systemName: "arrow.right").font(.system(size: 12, weight: .semibold))
                .foregroundStyle(hover ? accent.ink : Color.textSubtle)
        }
    }
}

/// Approval / draft card (S13). The Bot waits until you decide.
public struct ApprovalCard: View {
    @Environment(\.accentColors) private var accent
    public enum Kind { case command, emailDraft, step }
    let kind: Kind
    let title: String
    let detail: String
    /// "Sempre permitir para Kirk": what it covers, said on the card; nil hides the button.
    let always: (label: String, explains: String)?
    let onApprove: () -> Void
    let onReject: () -> Void
    let onAlways: () -> Void
    /// "Permitir sempre nesta rotina": the run is a routine's; the approval covers what's part of it.
    var routine: (label: String, explains: String)?
    var onRoutine: () -> Void = {}
    /// The rule (or mode) that made it wait: "Em pausa pela sua regra …", with Editar regra.
    var pausedBy: String?
    var onEditRule: (() -> Void)?
    /// Once you've answered, the card stays with how it ended, instead of the buttons.
    public enum Decided { case approved, rejected, expired }
    var decided: Decided?
    /// Something that deletes, spends or can't be undone: on the iPhone you slide to allow it, so a
    /// stray tap never approves it (ApprovalRisk decides).
    var dangerous = false
    /// "Isso vai publicar o post…": what allowing it does, in plain Portuguese (Pessoa2).
    var brief: String?
    /// Who asks, in their own ink: "Atlas precisa da sua aprovação" (it said "O Bot"; Iago's audit, 22/10).
    var asker: (name: String, ink: Color)?
    /// When it was decided ("Você recusou · 09:13").
    public var decidedAt: Date?
    /// Hoje/Ajuste (Iago, tela 4): the video on the card, and Recusar, Mudar, Aprovar (comparing(_:)).
    var compare: CompareVideo?
    var onChange: ((String) -> Void)?
    /// Mudar was answered: the foot says so instead of "Você recusou".
    var changeAsked = false
    @State private var changing = false
    @State private var changeText = ""
    @State private var showDetail = false
    /// The whole command was opened (a long one is cut on the card): a dangerous one can be allowed only after.
    @State private var sawWhole = false
    /// The Mac's "Permitir mesmo assim…" asks once more, with the command in the question.
    @State private var confirmDangerous = false
    /// More than the card shows (8 lines): the card says so and offers the whole.
    private var commandIsLong: Bool { detail.split(separator: "\n", omittingEmptySubsequences: false).count > 8 || detail.count > 480 }
    /// Answered or expired: one quiet line ("Terminal · Expirou · Abrir o Discord…"); a click opens the card.
    @State private var expanded = false

    public init(kind: Kind, title: String, detail: String, always: (label: String, explains: String)? = nil,
                pausedBy: String? = nil, onEditRule: (() -> Void)? = nil, decided: Decided? = nil, dangerous: Bool = false,
                routine: (label: String, explains: String)? = nil, brief: String? = nil, onRoutine: @escaping () -> Void = {},
                onApprove: @escaping () -> Void = {}, onReject: @escaping () -> Void = {}, onAlways: @escaping () -> Void = {}) {
        self.routine = routine; self.onRoutine = onRoutine; self.brief = brief
        self.kind = kind; self.title = title; self.detail = detail; self.always = always
        self.pausedBy = pausedBy; self.onEditRule = onEditRule; self.decided = decided; self.dangerous = dangerous
        self.onApprove = onApprove; self.onReject = onReject; self.onAlways = onAlways
    }

    public var body: some View {
        // Recusou (Iago, tela 1): the card stays where it was, faded, with "Você recusou" at its foot; the
        // other outcomes fold into one line as before.
        if decided == .rejected { card.opacity(0.55) }
        else if let decided, !expanded { decidedLine(decided) } else { card }
    }

    private var slides: Bool {
        #if os(iOS)
        return dangerous && kind != .emailDraft
        #else
        return false
        #endif
    }

    private func decidedLine(_ decided: Decided) -> some View {
        let (word, color): (String, Color) = switch decided {
        case .approved: ("Aprovado", Color.success)
        case .rejected: ("Negado", Color.danger)
        case .expired: ("Expirou", Color.textMuted)
        }
        return Button { withAnimation(.easeOut(duration: 0.15)) { expanded = true } } label: {
            HStack(spacing: Space.xs) {
                Image(systemName: kind == .command ? "terminal" : "checkmark.shield").font(.system(size: 12)).foregroundStyle(Color.textMuted)
                    .frame(width: 24, height: 24).background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.surface2))
                Text(kind == .command ? "Terminal" : "Aprovação").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text)
                Text(word).textStyle(.small).foregroundStyle(color)
                Text("· " + title).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1).truncationMode(.tail)
                Spacer(minLength: Space.xs)
                Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.textSubtle)
            }
            .padding(.horizontal, Space.sm).padding(.vertical, Space.xs + 2)
            .frame(maxWidth: Layout.messageMaxWidth, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(kind == .command ? "Comando no terminal" : "Pedido de aprovação"): \(word). \(title). Mostrar o cartão")
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            if decided != nil {
                Button { withAnimation(.easeOut(duration: 0.15)) { expanded = false } } label: {
                    Label("Recolher", systemImage: "chevron.up").textStyle(.caption).foregroundStyle(Color.textSubtle)
                }
                .buttonStyle(.plain).frame(maxWidth: .infinity, alignment: .trailing)
            }
            // Who asks, then what, like the original; a tap opens the whole request (Motivo, Detalhes).
            Button { showDetail = true } label: {
                HStack(alignment: .top, spacing: Space.sm) {
                    VStack(alignment: .leading, spacing: Space.xs) {
                        Group {
                            if kind == .emailDraft { Text("Rascunho para enviar") }
                            else if decided == nil { approvalTitle(asker) }
                            else { Text("Pedido de aprovação") }
                        }
                        .textStyle(.callout).foregroundStyle(Color.text)
                        // What allowing it does, in plain words (botd writes it a moment after the card shows).
                        if let brief, !brief.isEmpty {
                            Text(brief).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(4).multilineTextAlignment(.leading)
                            Text(title).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(2).multilineTextAlignment(.leading)
                        } else {
                            Text(title).textStyle(.small).foregroundStyle(Color.text).lineLimit(4).multilineTextAlignment(.leading)
                        }
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.textSubtle).padding(.top, 3)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Mostra o motivo e os detalhes")
            .sheet(isPresented: $showDetail) {
                ApprovalSheet(title: title, reason: pausedBy, detail: detail, monospaced: kind == .command, decided: decided, asker: asker,
                              onApprove: { showDetail = false; onApprove() }, onReject: { showDetail = false; onReject() }, onClose: { showDetail = false })
            }
            if let compare { CompareVideoPlayer(video: compare) }
            // The command itself, on the card's face: the Bot's words above can say anything,
            // and what you allow is this (a long one opens whole in the details).
            if kind == .command, decided == nil, !detail.isEmpty {
                VStack(alignment: .leading, spacing: Space.xxs) {
                    // Labelled and outlined, so it doesn't read as one more grey box like the rule's below.
                    Text("Comando").textStyle(.caption).foregroundStyle(Color.textSubtle)
                    // SF Mono 12 on surface-2: what runs, apart from the words around it (Iago's audit, 22/10).
                    Text(detail).scaledFont(size: 12, design: .monospaced).foregroundStyle(Color.text)
                        .lineLimit(8).truncationMode(.tail).multilineTextAlignment(.leading).textSelection(.enabled)
                        .padding(Space.sm).frame(maxWidth: .infinity, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
                        .accessibilityLabel("Comando: \(detail)")
                    // Cut at the end, never in silence: what's past the cut may be the part that matters.
                    if commandIsLong {
                        Button { sawWhole = true; showDetail = true } label: {
                            Text("Ver o comando inteiro (\(detail.split(separator: "\n", omittingEmptySubsequences: false).count) linhas)")
                                .textStyle(.small).foregroundStyle(Color.link)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            if let pausedBy {
                // Which of your rules stopped it, and the way to change it.
                // "Sempre perguntar: “rm”" → the kind of rule small above, the rule itself big, like the original.
                let parts = pausedBy.components(separatedBy: ": ")
                let kindOfRule = parts.count > 1 ? parts[0] : nil
                let rule = (parts.count > 1 ? parts.dropFirst().joined(separator: ": ") : pausedBy).trimmingCharacters(in: CharacterSet(charactersIn: "“”\""))
                VStack(alignment: .leading, spacing: Space.xs) {
                    Label(kindOfRule.map { "Em pausa pela sua regra “\($0)”" } ?? "Em pausa pela sua regra", systemImage: "checkmark.shield")
                        .textStyle(.caption).foregroundStyle(Color.textMuted)
                    Text("“\(rule)”").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).fixedSize(horizontal: false, vertical: true)
                    // "Sempre com você" (money, passwords, sharing, deleting an account) isn't a setting, on
                    // purpose (botd reviewer.ts): no rule to edit, so it says so instead (Pessoa1, 21/10:
                    // Editar regra opened nothing).
                    if kindOfRule == "Sempre com você" {
                        Text("Esta não dá para mudar: dinheiro, senhas, compartilhamento e apagar contas sempre passam por você.")
                            .textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                    } else if let onEditRule {
                        Button(action: onEditRule) {
                            Text("Editar regra").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                                .padding(.horizontal, Space.md).scaledHeight(32, like: .small)
                                .background(Capsule().fill(Color.surfaceHover))
                        }
                        .buttonStyle(.plain).padding(.top, Space.xxs)
                    }
                }
                .padding(Space.md)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
            }
            if decided == .rejected {
                HStack(spacing: Space.xs) {
                    Image(systemName: "xmark.circle").font(.system(size: 12))
                    Text((changeAsked ? "Você pediu para mudar" : "Você recusou") + (decidedAt.map { " · " + $0.formatted(date: .omitted, time: .shortened) } ?? "")).textStyle(.small)
                }
                .foregroundStyle(Color.textSubtle)
                .padding(.horizontal, Space.sm).frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface))
                .accessibilityLabel(changeAsked ? "Você pediu para mudar" : "Você recusou")
            } else if let decided {
                // How it ended, across the card's foot.
                let (icon, text, color): (String, String, Color) = switch decided {
                case .approved: ("checkmark.circle.fill", "Aprovado", Color.success)
                case .rejected: ("xmark.circle.fill", "Negado", Color.danger)
                case .expired: ("clock", "Expirou", Color.textMuted)
                }
                Label(text, systemImage: icon).textStyle(.small).fontWeight(.semibold).foregroundStyle(color)
                    .frame(maxWidth: .infinity, minHeight: 40)
                    .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(color.opacity(0.16)))
            } else if let onChange {
                // Hoje/Ajuste: Recusar, Mudar, Aprovar; Mudar asks what, in one line, and that goes to the Bot.
                HStack(spacing: Space.sm) {
                    Button("Recusar", action: onReject).buttonStyle(CardButtonStyle(.outline))
                    Button("Mudar") { withAnimation(.easeOut(duration: 0.15)) { changing.toggle() } }.buttonStyle(CardButtonStyle(.outline))
                    Button("Aprovar", action: onApprove).buttonStyle(CardButtonStyle(.primary))
                        .keyboardShortcut(.return, modifiers: .command)
                }
                if changing {
                    HStack(spacing: Space.xs) {
                        TextField("O que mudar? · ex.: \"mola mais suave\"", text: $changeText)
                            .textFieldStyle(.plain).textStyle(.small)
                            .padding(.horizontal, Space.sm).scaledHeight(36, like: .small)
                            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
                            .onSubmit(sendChange)
                            .accessibilityLabel("O que mudar no ajuste")
                        Button("Enviar", action: sendChange).buttonStyle(CardButtonStyle(.primary)).fixedSize()
                            .disabled(changeText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
            } else if slides {
                // Dangerous, on the phone: slide all the way to allow; Negar is a plain tap. A long command
                // is opened whole first (its end isn't on the card).
                if commandIsLong && !sawWhole {
                    Button { sawWhole = true; showDetail = true } label: {
                        Label("Veja o comando inteiro para poder permitir", systemImage: "doc.text.magnifyingglass")
                            .textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                            .frame(maxWidth: .infinity, minHeight: 52)
                            .background(Capsule().fill(Color.surface2))
                    }
                    .buttonStyle(.plain)
                } else {
                    SlideToConfirm(label: "Deslize para permitir", onConfirm: onApprove)
                }
                // 44 pt and a gap from the slider, so a tap meant for Negar doesn't start the slide.
                Button(action: onReject) {
                    Text("Negar").textStyle(.body).foregroundStyle(Color.textMuted).frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.top, Space.xs)
            } else if dangerous && kind != .emailDraft {
                // Dangerous, on the Mac (no sliding there): Negar is the main answer and the one ⌘↩ gives;
                // allowing is the quieter button, and it asks once more with the command in the question.
                HStack(spacing: Space.sm) {
                    Button("Negar", action: onReject)
                        .buttonStyle(CardButtonStyle(.neutral))
                        .keyboardShortcut(.return, modifiers: .command)
                    Button("Permitir mesmo assim…") { confirmDangerous = true }
                        .buttonStyle(CardButtonStyle(.outline))
                }
                .confirmationDialog("Permitir este comando?", isPresented: $confirmDangerous, titleVisibility: .visible) {
                    Button("Permitir", role: .destructive, action: onApprove)
                } message: { Text(detail.isEmpty ? title : detail) }
            } else {
                // The two answers side by side, the full width of the card.
                HStack(spacing: Space.sm) {
                    Button(kind == .emailDraft ? "Enviar" : "Permitir uma vez", action: onApprove)
                        .buttonStyle(CardButtonStyle(.primary))
                        .keyboardShortcut(.return, modifiers: .command)
                    Button(kind == .emailDraft ? "Descartar" : "Negar", action: onReject)
                        .buttonStyle(CardButtonStyle(.outline))
                }
                if let routine {
                    VStack(alignment: .leading, spacing: 2) {
                        Button(routine.label, action: onRoutine).buttonStyle(.plain).textStyle(.small).foregroundStyle(Color.link)
                        Text(routine.explains).textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                    }
                }
                if let always {
                    VStack(alignment: .leading, spacing: 2) {
                        Button(always.label, action: onAlways).buttonStyle(.plain).textStyle(.small).foregroundStyle(Color.link)
                        Text(always.explains).textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
        .padding(Space.lg)
        // Two radii in the chat (10/11): the big action cards at xl (approval, sign-in, key), every other card at lg.
        .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface))
        .frame(maxWidth: Layout.messageMaxWidth)
        .accessibilityElement(children: .contain)
    }

    private func sendChange() {
        let t = changeText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, let onChange else { return }
        changing = false; changeText = ""
        onChange(t)
    }
}

/// Which requests are dangerous enough to slide for: deleting, overwriting history, running as
/// the administrator, wiping a disk, paying. Read from the command and from what the Bot said.
public enum ApprovalRisk {
    public static func isDangerous(command: String, title: String) -> Bool {
        // Tabs and new lines count as spaces ("rm\t-rf" is still rm).
        let c = " " + command.lowercased().components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ") + " "
        let commands = [" rm ", " rm -", " rmdir ", " sudo ", " mkfs", " dd if=", " shred ", " git push --force", " git push -f",
                        " git reset --hard", " git clean -f", " drop table", " drop database", " delete from", " truncate ",
                        " kill -9", " killall ", " shutdown", " reboot", " diskutil erase", " launchctl unload", " chmod -r", " chown -r",
                        "|rm ", ";rm ", "&&rm ", "> /dev/", " trash ", " srm ", " -delete", " -exec rm", "rmtree", "os.remove", "unlink(",
                        "fs.rm", "| sh", "| bash", "| zsh", "|sh ", "|bash "]
        if commands.contains(where: c.contains) { return true }
        // Each program in the command by its own name, wherever it lives ("/bin/rm", "command rm").
        let programs: Set<String> = ["rm", "rmdir", "sudo", "shred", "srm", "dd", "killall", "shutdown", "reboot", "trash", "unlink", "eval"]
        let tokens = c.components(separatedBy: CharacterSet(charactersIn: " ;&|()`$\"'")).filter { !$0.isEmpty }
        if tokens.contains(where: { programs.contains(($0 as NSString).lastPathComponent) || $0.hasPrefix("mkfs") }) { return true }
        // Code written into the command (python -c, node -e, bash -c): what it does isn't in sight.
        if c.range(of: #"\b(python3?|node|ruby|perl|php|bash|sh|zsh|osascript|deno|bun)\s+(-[a-z]*[ce]\b)"#, options: .regularExpression) != nil { return true }
        let t = title.lowercased()
        let words = ["apagar", "excluir", "deletar", "remover", "comprar", "pagar", "pagamento", "transferir", "transferência",
                     "cancelar a assinatura", "formatar", "delete", "remove", "purchase", "pay "]
        return words.contains(where: t.contains)
    }
}

/// Slide to confirm: drag the knob to the end. Short of the end it springs back; VoiceOver users
/// confirm with the default action.
public struct SlideToConfirm: View {
    let label: String
    var tint: Color = .danger
    /// The arrow on the knob: the tint's own ink (white on the light red of dark mode was 2.78:1).
    var onTint: Color = .onDanger
    let onConfirm: () -> Void
    @State private var x: CGFloat = 0
    @State private var done = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize

    public init(label: String, tint: Color = .danger, onTint: Color = .onDanger, onConfirm: @escaping () -> Void) {
        self.label = label; self.tint = tint; self.onTint = onTint; self.onConfirm = onConfirm
    }

    public var body: some View {
        GeometryReader { g in
            let knob: CGFloat = 44, pad: CGFloat = 4
            let end = max(1, g.size.width - knob - pad * 2)
            ZStack(alignment: .leading) {
                Capsule().fill(done ? Color.success.opacity(0.2) : tint.opacity(0.14))
                Capsule().fill(done ? Color.success.opacity(0.3) : tint.opacity(0.3))
                    .frame(width: x + knob + pad * 2)
                // The words in the text colour: red on its own light red was under 4.5:1 (WCAG AA);
                // the track and the knob keep the warning's colour.
                Text(done ? "Permitido" : label).textStyle(.body).fontWeight(.semibold)
                    .foregroundStyle(Color.text)
                    .frame(maxWidth: .infinity)
                    .opacity(done ? 1 : max(0, 1 - x / end * 1.4))
                    .allowsHitTesting(false)
                Circle().fill(done ? Color.success : tint)
                    .frame(width: knob, height: knob)
                    .overlay(Image(systemName: done ? "checkmark" : "arrow.right").font(.system(size: 17, weight: .bold)).foregroundStyle(done ? Color.onSuccess : onTint))
                    .shadow(color: .black.opacity(0.25), radius: 3, y: 2)
                    .offset(x: pad + x)
                    .gesture(DragGesture(minimumDistance: 2)
                        .onChanged { v in if !done { x = min(end, max(0, v.translation.width)) } }
                        .onEnded { _ in
                            if x > end * 0.88 { confirm(end) }
                            else { withAnimation(Motion.bouncy) { x = 0 } }
                        })
            }
            .haptic(.success, trigger: done)
        }
        // Grows with the words, never below 52; exact, since the track is a GeometryReader that fills any room it's given.
        .frame(height: 52 * max(1, ScaledFont.scale(.body, typeSize)))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(done ? "Permitido" : label)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { if !done { confirm(0) } }
    }

    private func confirm(_ end: CGFloat) {
        withAnimation(Motion.spring) { if end > 0 { x = end }; done = true }
        onConfirm()
    }
}

/// The whole request, like the original's: what for (Motivo), exactly what (Detalhes), and the answer.
struct ApprovalSheet: View {
    let title: String
    let reason: String?
    let detail: String
    let monospaced: Bool
    let decided: ApprovalCard.Decided?
    var asker: (name: String, ink: Color)? = nil
    let onApprove: () -> Void
    let onReject: () -> Void
    let onClose: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            Button(action: onClose) {
                Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.text)
                    .frame(width: 40, height: 40).background(Circle().fill(Color.surface2))
            }
            .buttonStyle(.plain).accessibilityLabel("Fechar")
            approvalTitle(asker).textStyle(.display).fontWeight(.bold).foregroundStyle(Color.text)
            ScrollView {
                VStack(alignment: .leading, spacing: Space.lg) {
                    box("Motivo") {
                        Text(title + (reason.map { "\n\nEm pausa pela sua regra: \($0)" } ?? ""))
                            .textStyle(.body).foregroundStyle(Color.textMuted)
                    }
                    if !detail.isEmpty {
                        VStack(alignment: .leading, spacing: Space.xs) {
                            Text("Detalhes").textStyle(.small).foregroundStyle(Color.textSubtle).padding(.leading, Space.md)
                            Text(detail).scaledFont(size: TypeToken.small.size, design: monospaced ? .monospaced : .default)
                                .foregroundStyle(Color.textMuted).textSelection(.enabled)
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading).padding(Space.md)
                                .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface))
                        }
                    }
                }
            }
            if decided == nil {
                HStack(spacing: Space.md) {
                    Button("Permitir", action: onApprove).buttonStyle(CardButtonStyle(.primary))
                    Button("Negar", action: onReject).buttonStyle(CardButtonStyle(.danger))
                }
            }
        }
        .padding(Space.xl)
        #if os(macOS)
        .frame(width: 480, height: 520)
        #else
        // Long details open tall (at half height they read as cut off: Pessoa1, 21/10); they scroll in it.
        .presentationDetents([.medium, .large], selection: $detent)
        .presentationDragIndicator(.visible)
        #endif
        .background(Color.bg)
    }
    #if os(iOS)
    @State private var detent: PresentationDetent = .medium
    init(title: String, reason: String?, detail: String, monospaced: Bool, decided: ApprovalCard.Decided?, asker: (name: String, ink: Color)? = nil,
         onApprove: @escaping () -> Void, onReject: @escaping () -> Void, onClose: @escaping () -> Void) {
        self.title = title; self.reason = reason; self.detail = detail; self.monospaced = monospaced; self.decided = decided; self.asker = asker
        self.onApprove = onApprove; self.onReject = onReject; self.onClose = onClose
        _detent = State(initialValue: detail.count > 280 || detail.split(separator: "\n").count > 6 ? .large : .medium)
    }
    #endif

    private func box<C: View>(_ title: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            Text(title).textStyle(.callout).foregroundStyle(Color.text)
            content().fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading).padding(Space.md)
        .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface))
    }
}

/// A file waiting to be sent with the next message.
public struct PendingAttachment: Identifiable, Hashable {
    public let id: UUID
    public let url: URL
    public init(url: URL) { self.id = UUID(); self.url = url }
    public var name: String { url.lastPathComponent }
    public var isImage: Bool { ["png", "jpg", "jpeg", "gif", "heic", "webp", "tiff"].contains(url.pathExtension.lowercased()) }
    /// "2 MB", for the chip (nil when the file can't be read).
    public var size: String? {
        (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize).map { ByteCountFormatter.string(fromByteCount: Int64($0), countStyle: .file) }
    }
}

/// Over the field while what you sent goes up ("Enviando 2 arquivos…"), or when it didn't go: what happened,
/// Tentar de novo and Editar (it comes back to the field) instead of a banner at the top and, on the Mac,
/// the text lost (Alex, 23/10, HextaUI's send states).
public struct SendStateRow: View {
    /// `voice`: a voice message, its words being written down (`transcribing`) and then going up.
    public enum State: Equatable { case sending(files: Int), voice(transcribing: Bool), failed(String) }
    let state: State
    var retry: () -> Void = {}
    var edit: () -> Void = {}
    public init(_ state: State, retry: @escaping () -> Void = {}, edit: @escaping () -> Void = {}) { self.state = state; self.retry = retry; self.edit = edit }
    public var body: some View {
        HStack(spacing: Space.sm) {
            switch state {
            case .sending(let n):
                ProgressView().controlSize(.small)
                Text(n == 0 ? "Enviando…" : n == 1 ? "Enviando 1 arquivo…" : "Enviando \(n) arquivos…").textStyle(.small).foregroundStyle(Color.textMuted)
                Spacer(minLength: 0)
            case .voice(let transcribing):
                ProgressView().controlSize(.small)
                Text(transcribing ? "Transcrevendo o áudio…" : "Enviando o áudio…").textStyle(.small).foregroundStyle(Color.textMuted)
                Spacer(minLength: 0)
            case .failed(let why):
                Image(systemName: "exclamationmark.circle.fill").font(.system(size: 13)).foregroundStyle(Color.danger)
                Text("Não enviou").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.danger)
                Text(why).textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                Spacer(minLength: 0)
                Button("Editar", action: edit).buttonStyle(BotButtonStyle(.ghost, size: .sm))
                Button("Tentar de novo", action: retry).buttonStyle(BotButtonStyle(.secondary, size: .sm))
            }
        }
        .padding(.horizontal, Space.sm).padding(.vertical, Space.xxs)
        .transition(.opacity)
    }
}

/// Chip for a pending attachment: thumbnail (images) or icon, name, remove.
public struct AttachmentChip: View {
    let attachment: PendingAttachment
    let onRemove: () -> Void
    public init(_ attachment: PendingAttachment, onRemove: @escaping () -> Void) { self.attachment = attachment; self.onRemove = onRemove }
    public var body: some View {
        #if os(iOS)
        if attachment.isImage, let img = UIImage(contentsOfFile: attachment.url.path) {
            // A photo shows as the photo, like WhatsApp: a square preview with the ✕ on its corner.
            Image(uiImage: img).resizable().scaledToFill()
                .frame(width: 76, height: 76)
                .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                .overlay(alignment: .topTrailing) {
                    Button(action: onRemove) {
                        Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).foregroundStyle(.white)
                            .frame(width: 22, height: 22).background(Circle().fill(.black.opacity(0.6)))
                            .touchReach(11)
                    }
                    .buttonStyle(.plain).padding(4)
                    .accessibilityLabel("Remover \(attachment.name)")
                }
                .accessibilityLabel("Foto anexada")
        } else { chip }
        #else
        chip
        #endif
    }

    private var chip: some View {
        HStack(spacing: Space.xs) {
            thumbnail.frame(width: 28, height: 28).clipShape(RoundedRectangle(cornerRadius: Radius.xs))
            VStack(alignment: .leading, spacing: 0) {
                Text(attachment.name).textStyle(.small).foregroundStyle(Color.text).lineLimit(1).truncationMode(.middle)
                if let size = attachment.size { Text(size).textStyle(.caption).foregroundStyle(Color.textMuted) }
            }
            Button(action: onRemove) { Image(systemName: "xmark.circle.fill").foregroundStyle(Color.textSubtle).touchReach(12) }
                .buttonStyle(.plain)
                .accessibilityLabel("Remover \(attachment.name)")
        }
        .padding(.leading, Space.xxs).padding(.trailing, Space.xs).padding(.vertical, Space.xxs)
        .frame(maxWidth: 220)
        .background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.surfaceHover))
    }
    @ViewBuilder private var thumbnail: some View {
        #if os(macOS)
        if attachment.isImage, let img = NSImage(contentsOf: attachment.url) {
            Image(nsImage: img).resizable().scaledToFill()
        } else { Image(systemName: "doc").foregroundStyle(Color.textMuted).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.surface) }
        #else
        Image(systemName: attachment.isImage ? "photo" : "doc").foregroundStyle(Color.textMuted)
        #endif
    }
}

/// The composer: attachments, text, the microphone (a voice message, or dictation where there's no
/// `onVoiceMessage`), voice chat / send.
public struct Composer: View {
    @Environment(\.accentColors) private var accent
    @Environment(\.mentionTargets) private var mentionTargets
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Binding var text: String
    let placeholder: String
    var disabled = false
    var attachments: [PendingAttachment] = []
    let onAttach: () -> Void
    /// "Ensinar uma tarefa" in the + menu (nil hides it, and + attaches directly).
    var onTeach: (() -> Void)?
    let onRemove: (PendingAttachment) -> Void
    let onSend: () -> Void
    /// false when the screen puts its own + next to the field (iPhone).
    var showsPlus = true
    /// Calls the Bot (the waveform button); nil hides it (groups).
    var onCall: (() -> Void)?
    /// The message you're replying to (shown above the field, with an ✕ to drop it).
    var replying: (author: String, text: String)?
    var onCancelReply: () -> Void = {}
    /// Floating over the conversation in Liquid Glass (iPhone), instead of a solid field.
    var glass = false
    /// While a Bot works: the action button becomes a stop square (like ChatGPT's), until you type.
    /// Esc stops it too on the Mac, with nothing typed.
    var onStop: (() -> Void)?
    /// Tab: completes what's being typed (an @name, a /skill). Returns false when there's nothing to complete.
    var onTab: (() -> Bool)?
    /// ↑ / ↓ at the first / last line: your earlier messages here (Mac). False: nothing there.
    var onHistory: ((Int) -> Bool)?
    /// Esc with nothing typed and nothing to stop (Mac): the conversation's own way out (it closes).
    var onClose: (() -> Void)?
    @State private var menu = false
    @State private var dictation = Dictation()
    /// Sends a recorded voice message; set with `onVoiceMessage`. nil: the mic dictates into the field instead.
    var onVoice: ((VoiceRecording) -> Void)?
    @State private var recorder = VoiceRecorder()
    /// The field has grown past one line: the buttons then stay at the bottom, next to the last line.
    @State private var tall = false
    @State private var editorHeight: CGFloat = 19
    /// Holding the mic (iPhone): talk, and letting go sends what you said. Slide left to cancel.
    @State private var holding = false
    @State private var holdStart = Date()
    @State private var holdLevels: [Double] = []
    @State private var holdSlide: CGFloat = 0
    @State private var textBeforeHold = ""
    #if os(iOS)
    /// Held right now, by the gesture itself: it goes back to false when the system cancels the hold
    /// (a call coming in), which never reaches onEnded.
    @GestureState private var pressing = false
    #endif
    /// Just let go after holding: the tap that comes with it doesn't toggle dictation again.
    @State private var justHeld = false

    public init(text: Binding<String>, placeholder: String, disabled: Bool = false,
                attachments: [PendingAttachment] = [], onAttach: @escaping () -> Void = {}, onTeach: (() -> Void)? = nil,
                onRemove: @escaping (PendingAttachment) -> Void = { _ in }, showsPlus: Bool = true, onCall: (() -> Void)? = nil,
                replying: (author: String, text: String)? = nil, onCancelReply: @escaping () -> Void = {},
                glass: Bool = false, onStop: (() -> Void)? = nil, onTab: (() -> Bool)? = nil, onHistory: ((Int) -> Bool)? = nil,
                onClose: (() -> Void)? = nil, onSend: @escaping () -> Void = {}) {
        self.glass = glass; self.onStop = onStop; self.onTab = onTab; self.onHistory = onHistory; self.onClose = onClose
        _text = text; self.placeholder = placeholder; self.disabled = disabled; self.showsPlus = showsPlus; self.onCall = onCall
        self.replying = replying; self.onCancelReply = onCancelReply
        self.attachments = attachments; self.onAttach = onAttach; self.onTeach = onTeach; self.onRemove = onRemove; self.onSend = onSend
    }

    private var canSend: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attachments.isEmpty }
    /// The mic records voice messages here (the chats), instead of dictating.
    private var records: Bool { onVoice != nil }
    /// Recording with the buttons out (a tap on the mic), not held down.
    private var recordingOpen: Bool { records && recorder.isActive && !holding }

    /// The mic records a voice message (sent with its words, written down on the device) instead of dictating.
    public func onVoiceMessage(_ send: @escaping (VoiceRecording) -> Void) -> Composer {
        var copy = self; copy.onVoice = send; return copy
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            switch dictation.state {
            case .denied(let why), .failed(let why):
                HStack(spacing: Space.xs) {
                    Image(systemName: "mic.slash").foregroundStyle(Color.textMuted)
                    Text(why).textStyle(.small).foregroundStyle(Color.textMuted)
                    Spacer(minLength: 0)
                    Button("Ok") { dictation.dismiss() }.buttonStyle(.plain).textStyle(.small).foregroundStyle(accent.ink)
                }
                .padding(.top, Space.xxs)
            case .downloading:
                // Only once per device: the speech model, before the first dictation.
                Text("Baixando o reconhecimento de voz…")
                    .textStyle(.small).foregroundStyle(Color.textMuted).padding(.top, Space.xxs)
            case .listening:
                Text("Ouvindo… fale à vontade. Para parar, toque no botão vermelho.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).padding(.top, Space.xxs)
                    .accessibilityHidden(true)
            default: EmptyView()
            }
            switch recorder.state {
            case .denied(let why), .failed(let why):
                HStack(spacing: Space.xs) {
                    Image(systemName: "mic.slash").foregroundStyle(Color.textMuted)
                    Text(why).textStyle(.small).foregroundStyle(Color.textMuted)
                    Spacer(minLength: 0)
                    Button("Ok") { recorder.dismiss() }.buttonStyle(.plain).textStyle(.small).foregroundStyle(accent.ink)
                }
                .padding(.top, Space.xxs)
            default: EmptyView()
            }
            if let replying {
                HStack(alignment: .top, spacing: Space.sm) {
                    ReplyQuote(author: "Respondendo a \(replying.author)", text: replying.text)
                    Spacer(minLength: 0)
                    Button(action: onCancelReply) {
                        Image(systemName: "xmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textMuted)
                            .frame(width: 22, height: 22).background(Circle().fill(Color.surface2))
                            .touchReach(11)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Cancelar a resposta")
                }
                .padding(.top, Space.xxs)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            if SecretLooks.key(in: text) {
                // A key pasted in the chat would stay in the conversation: the Bot asks for it on a safe card instead.
                Label("Isso parece uma chave. Chaves no chat ficam na conversa; guarde em Ajustes › Chaves ou peça ao Bot o campo seguro.", systemImage: "key.fill")
                    .textStyle(.small).foregroundStyle(Color.warning).fixedSize(horizontal: false, vertical: true)
                    .padding(.top, Space.xxs)
                    .transition(.opacity)
            }
            if !attachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: Space.xs) {
                        ForEach(attachments) { a in
                            AttachmentChip(a) { onRemove(a) }
                                .transition(.asymmetric(insertion: .pop(scale: 0.4, anchor: .bottomLeading, reduce: reduceMotion), removal: .opacity))
                        }
                    }
                    // Showing something settles without a bounce (Interactions.swift, Motion): this one bounced at 0.62.
                    .motion(Motion.snappy, value: attachments.map(\.id))
                }
                .padding(.top, Space.xxs)
            }
            HStack(alignment: glass && tall ? .bottom : .center, spacing: Space.sm) {
                if !showsPlus {
                    EmptyView()
                } else if let onTeach {
                    IconButton("plus", label: "Mais opções") { menu.toggle() }
                        .popover(isPresented: $menu, arrowEdge: .top) {
                            VStack(alignment: .leading, spacing: 0) {
                                ComposerMenuRow("Anexar arquivos", icon: "paperclip", tint: .textMuted) { menu = false; onAttach() }
                                ComposerMenuRow("Ensinar uma tarefa", icon: "record.circle", tint: .danger) { menu = false; onTeach() }
                            }
                            .padding(Space.xs)
                            .frame(width: 240)
                        }
                } else {
                    IconButton("plus", label: "Anexar", action: onAttach)
                }
                #if os(macOS)
                if recordingOpen {
                    VoiceRecordingStrip(recorder: recorder)
                } else {
                // The system's text view: long text scrolls and the cursor stays in sight.
                MacTextEditor(text: $text, placeholder: placeholder, onSubmit: { if canSend { sendDictated() } }, onTab: onTab, onHistory: onHistory, onEscape: canSend ? nil : (onStop ?? onClose), mentions: mentionTargets, height: $editorHeight)
                    .frame(height: editorHeight)
                }
                #else
                if holding {
                    HoldToTalkStrip(start: records ? recorder.startedAt : holdStart, levels: records ? recorder.levels : holdLevels, slide: holdSlide)
                } else if recordingOpen {
                    VoiceRecordingStrip(recorder: recorder)
                } else {
                // The system's text view: an "@Name" is marked in its Bot's colour while you write, as on the Mac.
                PhoneTextEditor(text: $text, placeholder: placeholder, mentions: mentionTargets, height: $editorHeight)
                    .frame(maxWidth: .infinity, alignment: .leading).frame(height: editorHeight)
                    // Measured on the screen: the letters (caps and x-height, not the line box) in the middle
                    // of the pill. The system text view sits higher than the old field, so the extra space is above now.
                    .padding(.top, glass ? 6 : 0).padding(.bottom, glass ? 6 : 0)
                    .onGeometryChange(for: Bool.self, of: { $0.size.height > 48 }) { tall = $0 }
                }
                #endif
                if recordingOpen {
                    // Recording: throw it away, or send it (Esc and Return on the Mac).
                    IconButton("trash", label: "Cancelar") { recorder.cancel(); Haptics.soft() }
                        .keyboardShortcut(.cancelAction)
                        .padding(.bottom, glass && tall ? 2 : 0)
                    Group {
                        if glass { PillButton("arrow.up", label: "Enviar") { sendRecording() } }
                        else { IconButton("arrow.up", label: "Enviar", filled: true) { sendRecording() } }
                    }
                    .keyboardShortcut(.defaultAction)
                    .disabled(recorder.state != .recording)
                } else {
                // On the iPhone the mic gives way to the send pill while you type, like the original.
                if records && !(glass && canSend) {
                    let alone = glass && !canSend && onStop == nil && onCall == nil
                    RecordButton(holding: holding, level: recorder.levels.last ?? 0) {
                        guard !holding && !justHeld else { return }
                        startRecording()
                    }
                    #if os(iOS)
                    .simultaneousGesture(holdGesture)
                    #endif
                    .frame(width: alone ? 36 : nil, height: alone ? 36 : nil)
                    .background(Circle().fill(alone ? Color.surface2 : .clear))
                    .padding(.bottom, glass && tall ? 2 : 0)
                } else if !records && !(glass && canSend && !dictation.isListening) {
                    // Alone at the end of the iPhone's pill (nothing typed, no call button), in a circle.
                    let alone = glass && !canSend && onStop == nil && onCall == nil
                    DictationButton(dictation, holding: holding) {
                        guard !holding && !justHeld else { return }
                        dictation.toggle(current: text) { text = $0 }
                    }
                    #if os(iOS)
                    .simultaneousGesture(holdGesture)
                    #endif
                    .frame(width: alone ? 36 : nil, height: alone ? 36 : nil)
                    .background(Circle().fill(alone ? Color.surface2 : .clear))
                    .padding(.bottom, glass && tall ? 2 : 0)
                }
                if canSend {
                    if glass { PillButton("arrow.up", label: "Enviar") { sendDictated() }.padding(.bottom, tall ? 2 : 0) }
                    else { IconButton("arrow.up", label: "Enviar", filled: true) { sendDictated() } }
                } else if let onStop {
                    if glass { PillButton("stop.fill", label: "Parar o Bot", action: onStop).padding(.bottom, tall ? 2 : 0) }
                    else { IconButton("stop.fill", label: "Parar o Bot", filled: true, action: onStop) }
                } else {
                    if let onCall {
                        if glass { PillButton("waveform", label: "Ligar", action: onCall).padding(.bottom, tall ? 2 : 0) }
                        else { IconButton("waveform", label: "Ligar", filled: true, action: onCall) }
                    }
                }
                }
            }
        }
        .padding(.leading, glass ? Space.md : Space.sm).padding(.trailing, Space.xs + 2).padding(.vertical, glass ? Space.xxs + 1 : Space.xs + 2)
        .frame(minHeight: glass ? 46 : Layout.composerMinHeight)
        .modifier(ComposerSurface(glass: glass))
        .disabled(disabled)
        .onChange(of: dictation.level) { if holding { holdLevels.append(dictation.level); if holdLevels.count > 120 { holdLevels.removeFirst(30) } } }
        .haptic(.impact(weight: .medium), trigger: holding)
        // Leaving the conversation stops listening (the microphone used to stay on behind it); a recording
        // left that way is thrown away, not sent.
        .onDisappear { if dictation.isListening { dictation.stop(cancel: holding) }; recorder.cancel(); holding = false }
        #if os(iOS)
        .onChange(of: pressing) { _, now in
            guard !now, holding else { return }
            // Let onEnded speak first; if it didn't (the hold was cancelled), it's a cancel.
            Task {
                try? await Task.sleep(for: .milliseconds(150))
                guard holding else { return }
                withAnimation(Motion.spring) { holding = false }
                if records { recorder.cancel(); return }
                dictation.stop(cancel: true); text = textBeforeHold
            }
        }
        #endif
    }

    /// Enviar while dictating: the last words arrive a moment after the mic closes, so they go too; then
    /// nothing more lands in the field you just sent (Pessoa8, 23/10: the text stayed there after sending).
    private func sendDictated() {
        guard dictation.isListening else { onSend(); return }
        dictation.stop()
        Task {
            try? await Task.sleep(for: .milliseconds(450))
            dictation.detach()
            if canSend { onSend() }
        }
    }

    /// A tap on the mic: records with Cancelar and Enviar out; the 5 minutes running out sends what's there.
    private func startRecording() {
        guard let onVoice else { return }
        recorder.start { rec in Haptics.light(); onVoice(rec) }
    }
    private func sendRecording() {
        guard let rec = recorder.finish() else { Haptics.warning(); return }
        Haptics.light()
        onVoice?(rec)
    }

    #if os(iOS)
    /// Press and hold the mic: it listens (or records) while you hold; let go to send, slide left to cancel.
    private var holdGesture: some Gesture {
        LongPressGesture(minimumDuration: 0.35)
            .sequenced(before: DragGesture(minimumDistance: 0))
            .updating($pressing) { value, state, _ in if case .second(true, _) = value { state = true } }
            .onChanged { value in
                switch value {
                case .second(true, let drag):
                    if !holding {
                        justHeld = true
                        textBeforeHold = text
                        holdLevels = []; holdStart = .now; holdSlide = 0
                        withAnimation(Motion.bouncy) { holding = true }
                        if records { startRecording() } else { dictation.start(current: text) { text = $0 } }
                    }
                    holdSlide = min(0, drag?.translation.width ?? 0)
                default: break
                }
            }
            .onEnded { _ in
                guard holding else { return }
                Task { try? await Task.sleep(for: .milliseconds(600)); justHeld = false }
                let cancel = holdSlide < -90
                withAnimation(Motion.spring) { holding = false }
                if records {
                    if cancel { recorder.cancel(); Haptics.soft() } else { sendRecording() }
                    return
                }
                // Slid away: the words still on their way are dropped too (they used to land over the text you went back to).
                dictation.stop(cancel: cancel)
                if cancel { text = textBeforeHold; return }
                // The last words arrive a moment after the mic closes.
                Task {
                    try? await Task.sleep(for: .milliseconds(450))
                    dictation.detach()
                    if text.trimmingCharacters(in: .whitespacesAndNewlines) != textBeforeHold.trimmingCharacters(in: .whitespacesAndNewlines), canSend { onSend() }
                }
            }
    }
    #endif
}

/// What the field shows while you hold the mic: a red dot and the time, your voice as a wave,
/// and "deslize para cancelar" (it turns red as you slide far enough).
struct HoldToTalkStrip: View {
    let start: Date
    let levels: [Double]
    let slide: CGFloat

    var body: some View {
        HStack(spacing: Space.sm) {
            Circle().fill(Color.danger).frame(width: 8, height: 8)
            TimelineView(.periodic(from: start, by: 1)) { ctx in
                let s = max(0, Int(ctx.date.timeIntervalSince(start)))
                Text(String(format: "%d:%02d", s / 60, s % 60)).textStyle(.small).monospacedDigit().foregroundStyle(Color.danger)
            }
            CallWaveform(levels: levels, tint: Color.danger).frame(height: 22)
            Text(slide < -90 ? "Solte para cancelar" : "‹ deslize para cancelar").textStyle(.caption)
                .foregroundStyle(slide < -90 ? Color.danger : Color.textSubtle).lineLimit(1).fixedSize()
                .offset(x: max(-40, slide * 0.4))
        }
        .frame(maxWidth: .infinity, minHeight: 30, alignment: .leading)
        .transition(.opacity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Gravando. Solte para enviar.")
    }
}

/// The mic when it records voice messages: the same 28 pt glyph as dictation's; held down (iPhone), bigger
/// and red, pulsing with your voice.
struct RecordButton: View {
    let holding: Bool
    let level: Double
    let action: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button(action: action) {
            Image(systemName: "mic")
                .font(.system(size: 16, weight: holding ? .semibold : .regular))
                .frame(width: 28, height: 28)
                .foregroundStyle(holding ? Color.onDanger : Color.textMuted)
                .background(Circle().fill(holding ? Color.danger : Color.clear))
                .background(Circle().fill(Color.danger.opacity(holding ? 0.25 : 0)).scaleEffect(holding && !reduceMotion ? 1 + level * 0.6 : 1))
                .animation(.easeOut(duration: Motion.fast), value: level)
                .scaleEffect(holding ? 1.35 : 1)
                .motion(Motion.bouncy, value: holding)
                .touchReach(8)   // 44 pt for the finger; the glyph's 28 pt box stays
        }
        .buttonStyle(.plain)
        .help("Gravar mensagem de voz")
        .accessibilityLabel("Gravar mensagem de voz")
        #if os(iOS)
        .accessibilityHint("Toque para gravar. Ou segure, fale e solte para enviar.")
        #endif
    }
}

/// Where the text goes while a voice message records (after a tap on the mic): a red dot, the time, and your
/// voice as a wave. Cancelar and Enviar sit beside it; the last 15 seconds before the 5 minutes show the limit.
struct VoiceRecordingStrip: View {
    let recorder: VoiceRecorder
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var blink = false

    var body: some View {
        HStack(spacing: Space.sm) {
            Circle().fill(Color.danger).frame(width: 8, height: 8)
                .opacity(blink ? 0.35 : 1)
                .onAppear {
                    guard !reduceMotion else { return }
                    withAnimation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true)) { blink = true }
                }
            TimelineView(.periodic(from: recorder.startedAt, by: 0.5)) { ctx in
                let s = recorder.state == .recording ? max(0, ctx.date.timeIntervalSince(recorder.startedAt)) : 0
                let left = VoiceRecorder.maxDuration - s
                HStack(spacing: Space.xs) {
                    Text(VoiceNote.clock(s)).textStyle(.small).monospacedDigit().foregroundStyle(Color.danger)
                    if left <= 15 {
                        Text("máx. \(VoiceNote.clock(VoiceRecorder.maxDuration))").textStyle(.caption).foregroundStyle(Color.warning).lineLimit(1).fixedSize()
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Gravando mensagem de voz, \(VoiceNote.spoken(s))")
            }
            CallWaveform(levels: recorder.levels, tint: Color.danger).frame(height: 22)
        }
        .frame(maxWidth: .infinity, minHeight: 30, alignment: .leading)
        .transition(.opacity)
    }
}

struct ComposerMenuRow: View {
    let title: String
    let icon: String
    let tint: Color
    let action: () -> Void
    @State private var hover = false
    init(_ title: String, icon: String, tint: Color, action: @escaping () -> Void) {
        self.title = title; self.icon = icon; self.tint = tint; self.action = action
    }
    var body: some View {
        Button(action: action) {
            HStack(spacing: Space.sm) {
                Image(systemName: icon).foregroundStyle(tint).frame(width: 18)
                Text(title).textStyle(.body).foregroundStyle(Color.text)
                Spacer()
            }
            .padding(.horizontal, Space.sm).scaledHeight(34, like: .body)
            .background(RoundedRectangle(cornerRadius: Radius.sm).fill(hover ? Color.surfaceHover : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
    }
}

/// Full-width notice above the composer (trial, update error, computer offline).
public struct Banner: View {
    let title: String
    var detail: String? = nil
    var actionTitle: String? = nil
    var action: () -> Void = {}
    public init(_ title: String, detail: String? = nil, actionTitle: String? = nil, action: @escaping () -> Void = {}) {
        self.title = title; self.detail = detail; self.actionTitle = actionTitle; self.action = action
    }
    public var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 1) {
                Text(title).textStyle(.small).foregroundStyle(Color.text)
                if let detail { Text(detail).textStyle(.caption).foregroundStyle(Color.textMuted) }
            }
            Spacer()
            // The way out of what the banner says (Retomar, Ligar): the main button here, not a grey one as quiet as the text.
            if let actionTitle { Button(actionTitle, action: action).buttonStyle(BotButtonStyle(.primary, size: .sm)) }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        .background(RoundedRectangle(cornerRadius: Radius.md).fill(Color.surface))
        .accessibilityElement(children: .combine)
    }
}

/// A draft the Bot wrote for you (e-mail or message): edit it, send it, or discard it (S13).
/// The app decides what "send" means (open it in Mail, copy it); the card only collects your choice.
public struct DraftCard: View {
    @Environment(\.accentColors) private var accent
    public enum Channel { case email, message }
    public enum Status: String { case pending, sending = "send_requested", sent, failed, copied, discarded }
    let channel: Channel
    let to: String
    let subject: String
    let note: String
    let status: Status
    @State private var text: String
    @State private var editing = false
    /// The text as the Bot (or another device) last saved it: when it changes, the card follows,
    /// unless you're editing (Enviar used to send the old text).
    private let saved: String
    /// Sent for real: one quiet line ("E-mail enviado · para quem"); a click shows the text again.
    @State private var expanded = false
    /// Where it gets pasted ("Discord", "Slack"…): the copy button also opens it.
    let opens: String?
    /// What Enviar sends it through for real ("Gmail", "Slack"), after your tap; nil: Mail or copy.
    let sendsVia: String?
    /// Why the send didn't go (shown under the text, Enviar tries again).
    let error: String?
    /// Files that go with it (names).
    let files: [String]
    /// The Bot that wrote it, for "o Pixel nunca envia isto sozinho" (Iago, tela 3).
    let bot: String?
    let onSend: (String) -> Void
    let onCopy: (String) -> Void
    let onDiscard: () -> Void

    public init(channel: Channel, to: String, subject: String, body: String, note: String, status: Status, opens: String? = nil,
                sendsVia: String? = nil, error: String? = nil, files: [String] = [], bot: String? = nil,
                onSend: @escaping (String) -> Void, onCopy: @escaping (String) -> Void, onDiscard: @escaping () -> Void) {
        self.channel = channel; self.to = to; self.subject = subject; self.note = note; self.status = status; self.opens = opens
        self.sendsVia = sendsVia; self.error = error; self.files = files; self.bot = bot
        _text = State(initialValue: body); saved = body; self.onSend = onSend; self.onCopy = onCopy; self.onDiscard = onDiscard
    }

    public var body: some View {
        Group {
            if status == .sent && sendsVia != nil && !expanded { sentLine } else { card }
        }
        .onChange(of: saved) { _, new in if !editing { text = new } }
    }

    private var sentLine: some View {
        Button { withAnimation(.easeOut(duration: 0.15)) { expanded = true } } label: {
            HStack(spacing: Space.xs) {
                Image(systemName: channel == .email ? "envelope" : "bubble.left.and.text.bubble.right").font(.system(size: 12)).foregroundStyle(Color.textMuted)
                    .frame(width: 24, height: 24).background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.surface2))
                Text(channel == .email ? "E-mail" : "Mensagem").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text)
                Text((channel == .email ? "E-mail enviado" : "Enviada pelo \(sendsVia ?? "app")") + (to.isEmpty ? "" : " · \(to)"))
                    .textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                Spacer(minLength: Space.xs)
                Image(systemName: "chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.textSubtle)
            }
            .padding(.horizontal, Space.sm).padding(.vertical, Space.xs + 2)
            .frame(maxWidth: 560, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.surface2))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(channel == .email ? "E-mail enviado" : "Mensagem enviada") para \(to). Mostrar o texto")
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.xs) {
                Image(systemName: channel == .email ? "envelope" : "bubble.left.and.text.bubble.right").foregroundStyle(Color.textMuted)
                Text(sendsVia != nil ? (channel == .email ? "E-mail" : "Mensagem") : (channel == .email ? "Rascunho de e-mail" : "Rascunho de mensagem")).textStyle(.callout).fontWeight(.medium).foregroundStyle(Color.text)
                Spacer()
                statusBadge
                if expanded {
                    Button { withAnimation(.easeOut(duration: 0.15)) { expanded = false } } label: { Image(systemName: "chevron.up").font(.system(size: 10, weight: .semibold)) }
                        .buttonStyle(.plain).foregroundStyle(Color.textSubtle).accessibilityLabel("Recolher")
                }
            }
            if !to.isEmpty { field("Para", to) }
            if !subject.isEmpty { field("Assunto", subject) }
            if editing {
                TextBox("O texto do rascunho", text: $text, minHeight: 120, accessibilityLabel: "Texto do rascunho")
            } else {
                Text(text).textStyle(.body).foregroundStyle(Color.text).textSelection(.enabled)
                    .padding(Space.sm).frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.bg))
            }
            if !files.isEmpty {
                VStack(alignment: .leading, spacing: Space.xxs) {
                    ForEach(files, id: \.self) { name in
                        Label(name, systemImage: "paperclip").textStyle(.small).foregroundStyle(Color.text).lineLimit(1)
                            .padding(.horizontal, Space.xs).padding(.vertical, Space.xxs + 1)
                            .background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.bg))
                    }
                }
                .accessibilityElement(children: .combine).accessibilityLabel("Anexos: \(files.joined(separator: ", "))")
            }
            if !note.isEmpty { Text(note).textStyle(.small).foregroundStyle(Color.textMuted) }
            if status == .failed, let error {
                Label("Não foi enviado: \(error)", systemImage: "exclamationmark.triangle").textStyle(.small).foregroundStyle(Color.danger)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if status == .sending {
                HStack(spacing: Space.xs) { ProgressView().controlSize(.small); Text("Enviando pelo \(sendsVia ?? "app")…").textStyle(.small).foregroundStyle(Color.textMuted) }
            }
            if status == .pending || status == .failed {
                if let bot {
                    // You asked for a draft: it's only that, whatever Aprovações says.
                    Text("Você pediu para escrever, então é só rascunho: o \(bot) nunca envia isto sozinho." + (sendsVia.map { " Sai pelo \($0) quando você clicar em Enviar." } ?? "")).textStyle(.caption).foregroundStyle(Color.textSubtle)
                        .fixedSize(horizontal: false, vertical: true)
                } else if let sendsVia {
                    // The card is the approval: the Bot never sends; this button does.
                    Text("Precisa da sua aprovação: só sai pelo \(sendsVia) quando você clicar em Enviar.").textStyle(.caption).foregroundStyle(Color.textSubtle)
                }
                HStack(spacing: Space.xs) {
                    if let sendsVia {
                        Button(status == .failed ? "Tentar de novo" : "Enviar") { onSend(text) }.buttonStyle(CardButtonStyle(.primary))
                            .help("Envia pelo \(sendsVia), com o texto como está agora")
                    } else if channel == .email {
                        Button("Enviar pelo Mail") { onSend(text) }.buttonStyle(CardButtonStyle(.primary))
                    }
                    Button(opens.map { "Copiar e abrir no \($0)" } ?? (channel == .email ? "Copiar" : "Copiar para enviar")) { onCopy(text) }
                        .buttonStyle(CardButtonStyle(channel == .email || sendsVia != nil ? .outline : .primary))
                    Button(editing ? "Pronto" : "Editar") { editing.toggle() }.buttonStyle(CardButtonStyle(.outline))
                    Button("Descartar", role: .destructive) { onDiscard() }.buttonStyle(CardButtonStyle(.text))
                }
            }
        }
        .padding(Space.md)
        .frame(maxWidth: 560, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.surface2))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg).stroke(status == .pending || status == .failed ? accent.fill.opacity(0.7) : Color.border, lineWidth: 1))
        .opacity(status == .discarded ? 0.6 : 1)
    }

    private func field(_ label: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
            Text(label).textStyle(.small).foregroundStyle(Color.textSubtle).frame(width: 56, alignment: .leading)
            Text(value).textStyle(.small).foregroundStyle(Color.text).textSelection(.enabled)
        }
    }

    @ViewBuilder private var statusBadge: some View {
        switch status {
        case .pending, .sending: EmptyView()
        case .failed: Label("Não enviado", systemImage: "exclamationmark.triangle").textStyle(.caption).foregroundStyle(Color.danger)
        case .sent: Label(sendsVia.map { "Enviado pelo \($0)" } ?? "Aberto no Mail", systemImage: "paperplane").textStyle(.caption).foregroundStyle(Color.success)
        case .copied: Label("Copiado", systemImage: "doc.on.doc").textStyle(.caption).foregroundStyle(Color.success)
        case .discarded: Label("Descartado", systemImage: "trash").textStyle(.caption).foregroundStyle(Color.textSubtle)
        }
    }
}

/// The composer's ground: solid on the Mac, Liquid Glass floating over the chat on the iPhone.
struct ComposerSurface: ViewModifier {
    let glass: Bool
    func body(content: Content) -> some View {
        if glass {
            #if os(iOS)
            content.glassSurface(RoundedRectangle(cornerRadius: 23, style: .continuous))
            #else
            content.background(.regularMaterial, in: RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
            #endif
        } else {
            content
                .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface2))
                .overlay(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).stroke(Color.border, lineWidth: 1))
        }
    }
}

extension View {
    /// Liquid Glass where the system has it (iOS 26), frosted material before that.
    @ViewBuilder public func glassSurface<S: Shape>(_ shape: S) -> some View {
        #if os(iOS)
        if #available(iOS 26.0, *) { self.glassEffect(.regular.interactive(), in: shape) }
        else { self.background(.ultraThinMaterial, in: shape).overlay(shape.stroke(Color.border.opacity(0.5), lineWidth: 0.5)) }
        #else
        self.background(.regularMaterial, in: shape)
        #endif
    }
}

/// The iPhone composer's action (call, send): a small pill in the accent, like the original's.
struct PillButton: View {
    let symbol: String
    let label: String
    let action: () -> Void
    @Environment(\.accentColors) private var accent
    init(_ symbol: String, label: String, action: @escaping () -> Void) { self.symbol = symbol; self.label = label; self.action = action }
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 15, weight: .semibold)).foregroundStyle(accent.onBubble)
                // A circle, like the mic in the same spot: the pill's curve goes around it at the same distance
                // (a rounded square looked boxed in at the end of the round field).
                .frame(width: 36, height: 36).background(Circle().fill(accent.bubble))
                .touchReach(4)   // 44 pt for the finger; the circle stays 36
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

extension View {
    /// Chat bubbles: drag to select any part and copy (⌘C) on the Mac. Not on the iPhone: there,
    /// selectable text swallows the tap on a link (links didn't open); "Copiar" is in the long-press menu.
    @ViewBuilder public func bubbleTextSelection() -> some View {
        #if os(macOS)
        self.textSelection(.enabled)
        #else
        self
        #endif
    }
}

/// The time a message was sent ("14:32"), small under the last bubble of a run, on that bubble's side.
public struct MessageTime: View {
    let date: Date
    let mine: Bool
    var leading: CGFloat = 0
    public init(_ date: Date, mine: Bool, leading: CGFloat = 0) { self.date = date; self.mine = mine; self.leading = leading }
    public var body: some View {
        Text(date, format: .dateTime.hour().minute())
            .textStyle(.caption).foregroundStyle(Color.textSubtle).monospacedDigit()
            .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
            .padding(.leading, mine ? 0 : leading)
            .padding(.horizontal, Space.xs).padding(.top, 2)
            .accessibilityLabel(Text("Enviada às \(date.formatted(date: .omitted, time: .shortened))"))
    }
    /// Under this message: the last of its speaker's run, or the next one comes 5+ minutes later.
    public static func shows(kind: String, author: String, authorBot: String?, next: (author: String, authorBot: String?, at: Date)?, at: Date) -> Bool {
        guard ["text", "voice", "draft", "question", "file"].contains(kind), author != "system" else { return false }
        guard let next else { return true }
        return next.author != author || next.authorBot != authorBot || next.at.timeIntervalSince(at) > 300
    }
}

/// Under a message you sent from another app's share sheet (a Bot tapped in its top row): where it
/// came from, small, so a screenshot that shows up alone in the chat isn't a mystery.
public struct ShareSheetCaption: View {
    let mine: Bool
    public init(mine: Bool = true) { self.mine = mine }
    public var body: some View {
        Label("Enviado pela folha de compartilhar", systemImage: "square.and.arrow.up")
            .labelStyle(.titleAndIcon)
            .textStyle(.caption).foregroundStyle(Color.textSubtle)
            .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
            .padding(.horizontal, Space.xs).padding(.top, 2)
    }
}

/// A line from the app itself in the chat (the task board telling a Bot "Quadro: …"): small and
/// muted with its icon, like the other notices, not a bubble with nobody behind it. Its "@Name"
/// mentions are marked and open that Bot's chat.
public struct SystemNote: View {
    let text: String
    var symbol = "info.circle"
    @Environment(\.mentionTargets) private var mentionTargets
    public init(_ text: String, symbol: String = "info.circle") { self.text = text; self.symbol = symbol }
    public var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
            Image(systemName: symbol).font(.system(size: 11, weight: .medium)).foregroundStyle(Color.textSubtle).accessibilityHidden(true)
            Mentions.text(marked).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true).mentionPointer()
        }
        .tint(Color.textMuted)
    }
    private var marked: AttributedString {
        var a = AttributedString(text)
        Mentions.mark(&a, mentionTargets)
        return a
    }
    /// The board's notes get the board's icon.
    public static func symbol(board: Bool) -> String { board ? "checklist" : "info.circle" }
}

/// The Bot asked you to take over its computer (a code, a CAPTCHA, a payment): the card, the same on
/// the Mac and the iPhone. A live picture of the screen while it waits; Assumir controle opens it,
/// Terminei says you did it (from any device), Pular lets the Bot go on without it.
/// state: "waiting", "done", "skipped" or "timeout". auth: it's a sign-in (the note on where it stays).
public struct TakeoverCard: View {
    @Environment(\.accentColors) private var accent
    let name: String
    let reason: String
    let state: String
    let auth: Bool
    let thumb: String?
    let onTakeOver: () -> Void
    let onDone: () -> Void
    let onSkip: () -> Void

    public init(name: String, reason: String, state: String, auth: Bool = false, thumb: String? = nil,
                onTakeOver: @escaping () -> Void, onDone: @escaping () -> Void = {}, onSkip: @escaping () -> Void = {}) {
        self.name = name; self.reason = reason; self.state = state; self.auth = auth; self.thumb = thumb
        self.onTakeOver = onTakeOver; self.onDone = onDone; self.onSkip = onSkip
    }

    private var waiting: Bool { state == "waiting" }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.xs) {
                Image(systemName: "desktopcomputer").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.text)
                    .frame(width: 26, height: 26).background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.bg))
                Text("Computador").textStyle(.callout).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                Spacer(minLength: Space.xs)
                chip
            }
            Text(reason).textStyle(.body).foregroundStyle(waiting ? Color.text : Color.textMuted).fixedSize(horizontal: false, vertical: true)
            if waiting, let picture = Self.picture(thumb) {
                Button(action: onTakeOver) {
                    picture.resizable().aspectRatio(16 / 10, contentMode: .fit)
                        .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                        .overlay(alignment: .topLeading) {
                            Label("Ao vivo", systemImage: "circle.fill").labelStyle(LiveLabel()).padding(Space.xs)
                        }
                        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
                }
                .buttonStyle(.plain).accessibilityLabel("Tela do computador dos Bots. Assumir controle")
            }
            if auth && waiting {
                Label("O login acontece no navegador do computador dos Bots e fica salvo lá. O site pode te mandar um e-mail de novo dispositivo.", systemImage: "lock")
                    .textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
            }
            if waiting {
                HStack(spacing: Space.xs) {
                    Button("Assumir", action: onTakeOver).buttonStyle(CardButtonStyle(.primary))
                        .help("Abre a tela do computador para você usar")
                    Button("Terminei", action: onDone).buttonStyle(CardButtonStyle(.outline))
                        .help("Já fiz: \(name) continua daqui")
                    Button("Pular", action: onSkip).buttonStyle(CardButtonStyle(.text))
                        .help("\(name) segue sem essa etapa")
                }
            }
        }
        .padding(Space.md)
        .frame(maxWidth: 520, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.surface2))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg).stroke(waiting ? accent.fill : Color.border, lineWidth: 1))
    }

    private var chip: some View {
        let (text, color): (String, Color) = switch state {
        case "waiting": ("Ação necessária", Color.warning)
        case "done": ("Concluído", Color.success)
        case "skipped": ("Pulado", Color.textMuted)
        default: ("Ninguém assumiu", Color.textSubtle)
        }
        return Text(text).textStyle(.caption).fontWeight(.semibold).foregroundStyle(color)
            .padding(.horizontal, Space.xs).padding(.vertical, 3)
            .background(Capsule().fill(color.opacity(0.14)))
    }

    /// The screen's picture (a JPEG data URL from botd).
    public static func picture(_ dataURL: String?) -> Image? {
        guard let dataURL, let comma = dataURL.firstIndex(of: ","), dataURL.hasPrefix("data:image/"),
              let data = Data(base64Encoded: String(dataURL[dataURL.index(after: comma)...])) else { return nil }
        #if os(macOS)
        return NSImage(data: data).map { Image(nsImage: $0) }
        #else
        return UIImage(data: data).map { Image(uiImage: $0) }
        #endif
    }
}

/// "● Ao vivo" over the screen's picture.
private struct LiveLabel: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 4) {
            configuration.icon.font(.system(size: 6)).foregroundStyle(Color.danger)
            configuration.title.font(.system(size: 11, weight: .semibold)).foregroundStyle(.white)
        }
        .padding(.horizontal, 7).padding(.vertical, 3)
        .background(Capsule().fill(.black.opacity(0.55)))
    }
}

public extension ApprovalCard {
    /// The Bot asking, named in the title in its own ink.
    func asking(_ name: String, ink: Color) -> Self { var copy = self; copy.asker = (name, ink); return copy }
    /// When it was decided, for "Você recusou · 09:13".
    func decided(at date: Date?) -> Self { var copy = self; copy.decidedAt = date; return copy }
    /// Hoje/Ajuste (record_compare): the video on the card, Recusar / Mudar / Aprovar, and whether Mudar was the
    /// answer. No video (any other card): the card as it was.
    func comparing(_ video: CompareVideo?, changeAsked: Bool = false, onChange: @escaping (String) -> Void) -> Self {
        guard let video else { return self }
        var copy = self; copy.compare = video; copy.changeAsked = changeAsked; copy.onChange = onChange; return copy
    }
}

/// Under a card you refused: the Bot stopped and won't try another way (Iago, tela 1). A system line in the
/// chat's flow, not a status: the "trabalhando" indicator stays as it is.
public struct RefusedLine: View {
    let bot: String
    public init(bot: String) { self.bot = bot }
    public var body: some View {
        Label("\(bot) parou e não vai tentar de outro jeito.", systemImage: "hand.raised")
            .textStyle(.caption).foregroundStyle(Color.textSubtle)
            .padding(.leading, 38 - Space.md).padding(.top, 2)
    }
}

/// A login saved in Meus dados that botd typed in by itself, with no card ("Usei seu login do KaBuM!"). A system
/// line in the chat's flow like RefusedLine, not a status: the "trabalhando" indicator stays as it is. Meus dados
/// is a link where the logins can be opened (the Mac; on the iPhone they're the Mac's, so no link there).
public struct UsedLoginLine: View {
    let site: String
    let onOpen: (() -> Void)?
    public init(site: String, onOpen: (() -> Void)? = nil) { self.site = site; self.onOpen = onOpen }
    public var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
            Image(systemName: "key").font(.system(size: 10, weight: .semibold))
            Text("Usei seu login do \(site)").fixedSize(horizontal: false, vertical: true)
            if let onOpen {
                Text("·")
                Button("Meus dados", action: onOpen).buttonStyle(.plain).foregroundStyle(Color.link)
            }
        }
        .textStyle(.caption).foregroundStyle(Color.textSubtle)
        .padding(.leading, 38 - Space.md).padding(.top, 2)
        .accessibilityElement(children: .combine)
    }
}

/// A message the Bot sent because you told it to (Iago, tela 3): where it went and what, with Desfazer
/// while it waits (10 s, the bar under it emptying). No card: the line is the record.
public struct SentLine: View {
    let text: String
    let undone: Bool
    let until: Date?
    let onUndo: () -> Void
    @State private var asked = false
    public init(_ text: String, undone: Bool = false, until: Date? = nil, onUndo: @escaping () -> Void) {
        self.text = text; self.undone = undone; self.until = until; self.onUndo = onUndo
    }
    public var body: some View {
        TimelineView(TicksUntil(end: until)) { context in
            let left = until.map { $0.timeIntervalSince(context.date) } ?? 0
            let open = left > 0 && !undone && !asked
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                    Image(systemName: undone ? "arrow.uturn.backward" : "paperplane.fill")
                        .font(.system(size: 11, weight: .semibold)).foregroundStyle(undone ? Color.textSubtle : Color.accent)
                    Text(text).textStyle(.small).foregroundStyle(undone ? Color.textSubtle : Color.textMuted)
                        .fixedSize(horizontal: false, vertical: true)
                    if open {
                        Button("Desfazer") { asked = true; onUndo() }
                            .buttonStyle(.plain).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.link)
                    }
                }
                if open {
                    // 3 pt, emptying until it goes.
                    GeometryReader { g in
                        Capsule().fill(Color.accent).frame(width: g.size.width * min(1, left / 10), height: 3)
                    }
                    .frame(height: 3).frame(maxWidth: 220, alignment: .leading)
                }
            }
        }
        .frame(maxWidth: Layout.messageMaxWidth, alignment: .leading)
    }
}

/// Ticks every 0.1 s until `end`, then stops: a sent line in the history doesn't redraw forever.
struct TicksUntil: TimelineSchedule {
    let end: Date?
    func entries(from start: Date, mode: TimelineScheduleMode) -> [Date] {
        guard let end, end > start else { return [start] }
        return stride(from: 0, through: end.timeIntervalSince(start) + 0.1, by: 0.1).map { start.addingTimeInterval($0) }
    }
}

/// Right after Recusar: "Por quê? (opcional)", with the keyboard up. Left empty for 5 s, it goes away;
/// written, it goes as your message, and the Bot reads it before anything else.
public struct RefusalReason: View {
    let onSend: (String) -> Void
    let onGone: () -> Void
    @State private var text = ""
    @FocusState private var focused: Bool
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    public init(onSend: @escaping (String) -> Void, onGone: @escaping () -> Void) { self.onSend = onSend; self.onGone = onGone }
    public var body: some View {
        TextField("Por quê? (opcional) · ex.: \"eu mesmo respondo\"", text: $text)
            .textFieldStyle(.plain).textStyle(.small).focused($focused)
            .padding(.horizontal, Space.sm).scaledHeight(36, like: .small)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
            .frame(maxWidth: Layout.messageMaxWidth)
            .onSubmit { let t = text.trimmingCharacters(in: .whitespacesAndNewlines); if !t.isEmpty { onSend(t) }; onGone() }
            .task {
                focused = true
                // With VoiceOver, 5 s is barely time to hear the field read out: it waits 30.
                try? await Task.sleep(for: .seconds(voiceOver ? 30 : 5))
                if text.trimmingCharacters(in: .whitespaces).isEmpty { onGone() }
            }
            .accessibilityLabel("Por que você recusou (opcional)")
    }
}

/// "Atlas precisa da sua aprovação", the name in the Bot's ink; "O Bot …" when it isn't known.
func approvalTitle(_ asker: (name: String, ink: Color)?) -> Text {
    guard let asker else { return Text("O Bot precisa da sua aprovação") }
    return Text(asker.name).foregroundColor(asker.ink) + Text(" precisa da sua aprovação")
}
