// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// The conversation in lines (Alex, 12/11: "gostei muito do look da conversa"; "pode ter a opção de bolhas"): no
// bubble, each message a line with the face on the left, the name in bold (a Bot's in its own colour), the time in
// grey and, on yours, whether it was read; the text uses the whole column. Messages in a row from the same author
// group under one face. Cards sit in the text's column, not under the face. "Bolhas" stays exactly as it was.

/// How the conversation looks (Ajustes › Aparência › Conversa): lines (the default) or bubbles.
public enum ConversationLook: String, CaseIterable, Identifiable, Sendable {
    case lines, bubbles
    public var id: String { rawValue }
    public var label: String { switch self { case .lines: "Linhas"; case .bubbles: "Bolhas" } }
    nonisolated(unsafe) public static var current: ConversationLook = ConversationLook(rawValue: UserDefaults.standard.string(forKey: "conversationLook") ?? "") ?? .lines
}

public extension EnvironmentValues {
    /// The look you picked (set at the root): the conversation redraws as soon as it changes.
    @Entry var conversationLook: ConversationLook = ConversationLook.current
    /// Inside a line's text: mentions as pills and tables with a frame (MarkdownView, MentionPointer).
    @Entry var chatLines: Bool = false
}

/// The line's measures: the face (the list's, 32 on the Mac, 36 on the iPhone) 12 from the text.
public enum LineMetrics {
    #if os(iOS)
    public static let face: CGFloat = Layout.listFacePhone
    #else
    public static let face: CGFloat = Layout.listFace
    #endif
    public static let gap: CGFloat = Space.md
    /// Where the text starts: cards and notes line up here, not under the face.
    public static let column: CGFloat = face + gap
    /// Inside the hover's soft ground, around the line (its corners are Radius.lg, 14).
    public static let inset = Space.sm
    /// Above and below each line inside that ground: two lines in a row sit 4 apart.
    public static let pad = Space.xxs
}

/// The space above a line: ChatRhythm's, less what the lines carry above and below themselves (LineMetrics.pad).
public enum LineRhythm {
    public static func gap(_ step: ChatRhythm.Step?) -> CGFloat {
        step == nil ? 0 : max(0, ChatRhythm.gap(step) - LineMetrics.pad * 2)
    }
}

/// One message as a line: the face, then the name, the time and the read marks, then the content.
/// `header` false: a message in a row from the same author, without face or name (the time shows on hover).
public struct MessageLine<Content: View>: View {
    public enum Face { case bot(name: String, seed: String, photo: String?), person(name: String, photo: String?), none }
    let face: Face
    let name: String?
    let nameColor: Color
    let time: Date?
    /// Yours: read by the Bot (true), sent (false); nil for anyone else's.
    let read: Bool?
    let header: Bool
    var actions: AnyView? = nil
    /// The actions stay while something they opened is up (the reactions' popover).
    var keepActions = false
    var onName: (() -> Void)? = nil
    let content: Content
    @State private var hover = false

    public init(face: Face, name: String?, nameColor: Color = .text, time: Date?, read: Bool? = nil, header: Bool = true,
                actions: AnyView? = nil, keepActions: Bool = false, onName: (() -> Void)? = nil, @ViewBuilder content: () -> Content) {
        self.face = face; self.name = name; self.nameColor = nameColor; self.time = time; self.read = read; self.header = header
        self.actions = actions; self.keepActions = keepActions; self.onName = onName; self.content = content()
    }

    public var body: some View {
        HStack(alignment: .top, spacing: LineMetrics.gap) {
            faceColumn.frame(width: LineMetrics.face, alignment: .trailing)
            VStack(alignment: .leading, spacing: Space.xxs) {
                if header, let name { nameRow(name) }
                content.frame(maxWidth: .infinity, alignment: .leading)
            }
            .environment(\.chatLines, true)
        }
        .padding(.horizontal, LineMetrics.inset).padding(.vertical, LineMetrics.pad)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill((hover || keepActions) && actions != nil ? Color.surface : .clear))
        .overlay(alignment: .topTrailing) {
            if let actions, hover || keepActions {
                actions
                    .padding(.horizontal, Space.xxs).padding(.vertical, Space.xxs)
                    .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.bg))
                    .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
                    .elevation((y: 2, blur: 8, opacity: 0.3))
                    .offset(x: -Space.sm, y: -Space.lg)
                    .transition(.opacity)
            }
        }
        // The ground reaches past the column, so the face itself stays on the column's edge.
        .padding(.horizontal, -LineMetrics.inset)
        .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
        .accessibilityElement(children: .contain)
    }

    /// The face; in a group's later lines, the time on hover where the face would be.
    @ViewBuilder private var faceColumn: some View {
        if header {
            Group {
                switch face {
                case .bot(let name, let seed, let photo): BotAvatar(name: name, seed: seed, size: LineMetrics.face, photo: photo, badge: false)
                case .person(let name, let photo): PersonAvatar(name: name, size: LineMetrics.face, photo: photo)
                case .none: Color.clear.frame(width: LineMetrics.face, height: 1)
                }
            }
            // The name's capitals start at the face's top.
            .padding(.top, Space.xxs)
            .accessibilityHidden(true)
        } else if hover, let time {
            Text(time, format: .dateTime.hour().minute()).textStyle(.caption).fontWeight(.regular).monospacedDigit()
                .foregroundStyle(Color.textSubtle).lineLimit(1).fixedSize()
                .padding(.top, Space.xs)
                .accessibilityHidden(true)
        } else {
            Color.clear.frame(height: 1)
        }
    }

    private func nameRow(_ name: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
            Group {
                if let onName {
                    Button(action: onName) { nameText(name) }.buttonStyle(.plain)
                        .help("Abrir a conversa com \(name)")
                } else { nameText(name) }
            }
            .layoutPriority(0)
            if let time {
                Text(time, format: .dateTime.hour().minute()).textStyle(.caption).fontWeight(.regular).monospacedDigit()
                    .foregroundStyle(Color.textSubtle).lineLimit(1).fixedSize()
                    .accessibilityLabel(Text("às \(time.formatted(date: .omitted, time: .shortened))"))
            }
            if let read { ReadMarks(read: read) }
        }
    }

    private func nameText(_ name: String) -> some View {
        Text(name).textStyle(.body).fontWeight(.semibold).foregroundStyle(nameColor).lineLimit(1).truncationMode(.tail)
    }
}

/// Yours: one check once sent, two in the app's blue once the Bot read it.
public struct ReadMarks: View {
    let read: Bool
    public init(read: Bool) { self.read = read }
    public var body: some View {
        HStack(spacing: -5) {
            Image(systemName: "checkmark")
            if read { Image(systemName: "checkmark") }
        }
        .font(.system(size: 10, weight: .bold))
        .foregroundStyle(read ? Color.accent : Color.textSubtle)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(read ? "Lida" : "Enviada")
    }
}

/// A line's words: a Bot's in markdown (tables framed, mentions as pills), yours or a colleague's as written, with
/// what it replies to on top and the reactions under it.
public struct LineText: View {
    public enum Author { case bot, person }
    let author: Author
    let text: String
    var quote: (author: String, text: String)? = nil
    var onQuote: (() -> Void)? = nil
    var reactions: [(emoji: String, names: [String])] = []
    var onReactions: (() -> Void)? = nil
    var onToggleReaction: ((String) -> Void)? = nil
    @Environment(\.mentionTargets) private var mentionTargets

    public init(_ author: Author, _ text: String, quote: (author: String, text: String)? = nil, onQuote: (() -> Void)? = nil,
                reactions: [(emoji: String, names: [String])] = [], onReactions: (() -> Void)? = nil, onToggleReaction: ((String) -> Void)? = nil) {
        self.author = author; self.text = text; self.quote = quote; self.onQuote = onQuote
        self.reactions = reactions; self.onReactions = onReactions; self.onToggleReaction = onToggleReaction
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            if let quote {
                if let onQuote {
                    Button(action: onQuote) { ReplyQuote(author: quote.author, text: quote.text).contentShape(Rectangle()) }
                        .buttonStyle(.plain).accessibilityHint("Vai para a mensagem respondida")
                } else { ReplyQuote(author: quote.author, text: quote.text) }
            }
            switch author {
            case .bot:
                // The cited links move onto the words that name their site, as in the bubbles.
                MarkdownView(inliningSources(text).body)
            case .person:
                Mentions.text(marked).textStyle(.body).foregroundStyle(Color.text)
                    .fixedSize(horizontal: false, vertical: true)
                    .mentionPointer(text.contains("@"))
                    .bubbleTextSelection()
            }
            if !reactions.isEmpty {
                ReactionPill(reactions, onTap: onReactions, onToggle: onToggleReaction).padding(.top, Space.xxs)
            }
        }
        .environment(\.chatLines, true)
    }

    /// "@Name" in the mentioned Bot's colour (its pill is drawn under it by MentionPointer).
    private var marked: AttributedString {
        var a = AttributedString(text)
        Mentions.mark(&a, mentionTargets)
        return a
    }
}

/// A question you answered, folded to one line: "Alex escolheu · A · Vídeo 01". A click shows the question.
public struct AnsweredLine: View {
    let who: String
    let prompt: String
    let letter: String?
    let answer: String?
    @State private var open = false
    public init(who: String, prompt: String, options: [String], answer: String?) {
        self.who = who; self.prompt = prompt
        let a = answer?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.answer = a
        self.letter = a.flatMap { options.firstIndex(of: $0) }.map(QuestionCard.letter)
    }
    public var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            if open {
                Text(prompt).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                    .transition(.opacity)
            }
            Button { withAnimation(Motion.snappy) { open.toggle() } } label: {
                HStack(spacing: Space.xs) {
                    Image(systemName: answer == nil ? "minus.circle" : "checkmark.circle.fill").font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(answer == nil ? Color.textSubtle : Color.success)
                    Text(answer == nil ? "Sem resposta" : "\(who) escolheu").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                        .lineLimit(1).layoutPriority(1)
                    if let letter {
                        Text("·").textStyle(.small).foregroundStyle(Color.textSubtle)
                        Text(letter).textStyle(.small).fontWeight(.semibold).monospacedDigit().foregroundStyle(Color.textMuted)
                    }
                    if let answer {
                        Text("·").textStyle(.small).foregroundStyle(Color.textSubtle)
                        Text(answer).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1).truncationMode(.tail)
                    }
                }
                .padding(.horizontal, Space.md)
                .frame(minHeight: 32)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface))
                .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(prompt)
        }
        .frame(maxWidth: Layout.messageMaxWidth, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(prompt). \(answer.map { "\(who) escolheu \($0)" } ?? "Sem resposta")")
    }
}

public extension ConversationLook {
    /// The composer's words: "Mensagem para #pauta" in a channel, "Mensagem para Bento" in a direct chat. The "· use @ para
    /// chamar um Bot" that followed was always cut short (Alex, 14/11); @ still shows its list as you type.
    static func placeholder(channel: String) -> String { "Mensagem para #\(channel)" }
}
