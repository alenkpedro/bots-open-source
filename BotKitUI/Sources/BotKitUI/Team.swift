// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// You, in a group: a round tile with your initials (we have no photo of you).
public struct PersonAvatar: View {
    let name: String
    var size: CGFloat
    var photo: String?
    /// `photo` is your profile picture (a data URL); without one, your initials.
    public init(name: String, size: CGFloat = 28, photo: String? = nil) { self.name = name; self.size = size; self.photo = photo }
    public var body: some View {
        if let image = AvatarPhoto.image(photo) {
            image.resizable().scaledToFill().frame(width: size, height: size).clipShape(Circle())
                .overlay(Circle().stroke(Color.border, lineWidth: 0.5))
                .accessibilityHidden(true)
        } else {
            initialsCircle
        }
    }
    private var initialsCircle: some View {
        let initials = name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
        return Circle().fill(Color.surface2)
            .overlay(Circle().stroke(Color.border, lineWidth: 1))
            .overlay {
                // With a real name, its initials; with no name ("Você" on the iPhone), a person,
                // because a lone "V" reads as nothing.
                if initials.isEmpty || name == "Você" {
                    Image(systemName: "person.fill").font(.system(size: size * 0.44, weight: .medium)).foregroundStyle(Color.textMuted)
                } else {
                    Text(initials).font(.system(size: size * 0.38, weight: .semibold)).foregroundStyle(Color.text)
                }
            }
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// A group's avatar: you and up to two Bots, overlapping (S11 sidebar and header).
public struct GroupAvatar: View {
    let members: [(name: String, seed: String)]
    var person: String?
    var personPhoto: String?
    var size: CGFloat
    var working: Bool
    /// The group quiet since then: its Bots doze like each of them does in its own row (Alex, 23/10:
    /// the team's picture stayed awake and still while its members slept).
    var idleSince: Date? = nil
    /// A group with colleagues: the person in front of one Bot whatever the count, so it reads as people and
    /// Bots together (Alex, 23/10).
    var personFirst = false

    public init(members: [(name: String, seed: String)], person: String? = nil, personPhoto: String? = nil, size: CGFloat = 30, working: Bool = false, idleSince: Date? = nil, personFirst: Bool = false) {
        self.members = members; self.person = person; self.personPhoto = personPhoto; self.size = size; self.working = working; self.idleSince = idleSince; self.personFirst = personFirst
    }

    private enum Tile { case person(String), bot(String, String) }

    public var body: some View {
        // Two Bots on a diagonal, the front one cut out of the ground so both read clearly.
        // With a single Bot, you sit behind it. (Your name is already in the group's title.)
        let bots: [Tile] = members.prefix(2).map { Tile.bot($0.name, $0.seed) }
        let tiles: [Tile] = personFirst && person != nil ? [Tile.person(person!)] + bots.prefix(1)
            : bots.count >= 2 ? bots : ((person.map { [Tile.person($0)] } ?? []) + bots)
        let small = size * 0.66
        ZStack(alignment: .topLeading) {
            ForEach(Array(tiles.enumerated()), id: \.offset) { i, tile in
                // The outline for the cut-out: a still copy (twelve dozing ones would each animate).
                let face = Group {
                    switch tile {
                    case .person(let name): PersonAvatar(name: name, size: small, photo: personPhoto)
                    case .bot(let name, let seed): BotAvatar(name: name, seed: seed, size: small, state: working && i == tiles.count - 1 ? .working : .idle)
                    }
                }
                Group {
                    switch tile {
                    case .person(let name): PersonAvatar(name: name, size: small, photo: personPhoto)
                    case .bot(let name, let seed): BotAvatar(name: name, seed: seed, size: small, state: working && i == tiles.count - 1 ? .working : .idle).dozing(since: working ? nil : idleSince)
                    }
                }
                    .background {
                        // The cut-out follows the front one's own outline (ears, a drop, a square…):
                        // its silhouette in the ground's colour, grown evenly all around.
                        if i > 0 {
                            let ring = size * 0.05
                            ZStack {
                                ForEach(0..<12, id: \.self) { k in
                                    let a = Double(k) / 12 * 2 * .pi
                                    Color.bg.mask(face).offset(x: cos(a) * ring, y: sin(a) * ring)
                                }
                            }
                        }
                    }
                    .offset(x: i == 0 ? 0 : size - small, y: i == 0 ? 0 : size - small)
            }
        }
        .frame(width: size, height: size, alignment: .topLeading)
        .accessibilityElement()
        .accessibilityLabel("Grupo com \(((person.map { [$0] } ?? []) + members.map(\.name)).joined(separator: ", "))")
    }
}

/// One Bot passing work to another, or bringing an answer back (S04 / S11).
public struct HandoffRow: View {
    @Environment(\.accentColors) private var accent
    public enum Direction { case asked, received, answered }
    let direction: Direction
    let from: String
    let to: String
    let text: String
    @State private var expanded = false

    public init(_ direction: Direction, from: String, to: String, text: String) {
        self.direction = direction; self.from = from; self.to = to; self.text = text
    }

    private var title: String {
        switch direction {
        case .asked: "\(from) pediu ajuda a \(to)"
        case .received: "\(from) pediu ajuda"
        case .answered: "\(from) respondeu \(to)"
        }
    }
    private var icon: String { direction == .answered ? "arrowshape.turn.up.left" : "arrow.triangle.branch" }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Button { withAnimation(.easeOut(duration: Motion.fast)) { expanded.toggle() } } label: {
                HStack(spacing: Space.xs) {
                    Image(systemName: icon).foregroundStyle(accent.ink)
                    Text(title).foregroundStyle(Color.textMuted)
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold))
                        .foregroundStyle(Color.textSubtle).rotationEffect(.degrees(expanded ? 90 : 0))
                }
                .textStyle(.small)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(expanded ? "aberto" : "fechado")
            if expanded || direction == .received {
                MarkdownView(text)
                    .padding(Space.sm)
                    .frame(maxWidth: 520, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: Radius.md).fill(Color.surface))
                    .overlay(alignment: .leading) { Rectangle().fill(accent.fill.opacity(0.7)).frame(width: 2).padding(.vertical, Space.xs) }
            } else {
                Text(text.replacingOccurrences(of: "\n", with: " ")).textStyle(.small).foregroundStyle(Color.textSubtle).lineLimit(1)
                    .frame(maxWidth: 520, alignment: .leading)
            }
        }
        .padding(.leading, Space.xs)
    }
}

/// In a Bot's own chat: another Bot handed it something. Centered, like a divider; tap to read the request.
public struct IncomingHandoff: View {
    let from: String
    let seed: String
    let text: String
    @State private var expanded = false
    public init(from: String, seed: String, text: String) { self.from = from; self.seed = seed; self.text = text }
    public var body: some View {
        VStack(spacing: Space.xs) {
            Button { withAnimation(.easeOut(duration: Motion.fast)) { expanded.toggle() } } label: {
                HStack(spacing: Space.xxs) {
                    Text("Mensagem de").foregroundStyle(Color.textMuted)
                    BotAvatar(name: from, seed: seed, size: 16)
                    Text(from).fontWeight(.semibold).foregroundStyle(Color.text)
                }
                .textStyle(.small)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Mensagem de \(from)")
            .accessibilityHint(expanded ? "Esconde o pedido" : "Mostra o pedido")
            if expanded {
                MarkdownView(text)
                    .padding(Space.sm)
                    .frame(maxWidth: 520, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: Radius.md).fill(Color.surface))
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Space.xs)
    }
}

/// In a Bot's chat, the line that opens its thread with another Bot: "Enviou mensagem para
/// (avatar) Vega" or "2 mensagens com (avatar) Orion". Centered, like a divider.
public struct ThreadLink: View {
    let lead: String
    let name: String
    let seed: String
    var photo: String?
    let open: () -> Void
    public init(_ lead: String, name: String, seed: String, photo: String? = nil, open: @escaping () -> Void) {
        self.lead = lead; self.name = name; self.seed = seed; self.photo = photo; self.open = open
    }
    public var body: some View {
        Button(action: open) {
            HStack(spacing: Space.xxs) {
                Text(lead).foregroundStyle(Color.textMuted)
                BotAvatar(name: name, seed: seed, size: 16, photo: photo)
                Text(name).fontWeight(.semibold).foregroundStyle(Color.text)
                Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.textSubtle)
            }
            .textStyle(.small)
            .padding(.horizontal, Space.sm).padding(.vertical, Space.xxs)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
        .padding(.vertical, Space.xs)
        .accessibilityLabel("\(lead) \(name)")
        .accessibilityHint("Abre a conversa entre os Bots")
    }
}

/// Instead of the composer in a thread between two Bots: you read, they talk.
public struct ReadOnlyPill: View {
    public init() {}
    public var body: some View {
        Label("Somente leitura", systemImage: "lock")
            .textStyle(.small).foregroundStyle(Color.textMuted)
            .padding(.horizontal, Space.md).frame(minHeight: 32)
            .background(Capsule().fill(Color.surface2))
            .frame(maxWidth: .infinity)
            .accessibilityLabel("Conversa entre Bots, somente leitura")
    }
}

/// Someone the "@" list offers: a Bot (its mascot) or a person in a group with colleagues (their photo or initials).
public struct MentionOption: Hashable {
    public let name: String
    public let seed: String
    public let tag: String?
    public let person: Bool
    public let photo: String?
    /// A tool or connected app ("@Gmail", "@Navegador"): its symbol instead of a face.
    public let symbol: String?
    public init(name: String, seed: String, tag: String?, person: Bool = false, photo: String? = nil, symbol: String? = nil) {
        self.name = name; self.seed = seed; self.tag = tag; self.person = person; self.photo = photo; self.symbol = symbol
    }
}

/// "@" suggestions above the composer in a group: one per line, face, name and what they do on the
/// right, the first lit (Tab picks it). The row of small pills was easy to miss (Alex liked this
/// list, 23/10); people come too, so a colleague can be called (Alex, 23/10).
public struct MentionSuggestions: View {
    let options: [MentionOption]
    let onPick: (String) -> Void

    public init(options: [MentionOption], onPick: @escaping (String) -> Void) {
        self.options = options; self.onPick = onPick
    }

    public var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(options.prefix(6).enumerated()), id: \.element.name) { i, m in
                Button { onPick(m.name) } label: {
                    HStack(spacing: Space.sm) {
                        if let symbol = m.symbol {
                            Image(systemName: symbol).font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.textMuted)
                                .frame(width: 24, height: 24).background(Circle().fill(Color.surface2))
                        } else if m.person { PersonAvatar(name: m.name, size: 24, photo: m.photo) } else { BotAvatar(name: m.name, seed: m.seed, size: 24) }
                        Text(m.name).textStyle(.body).foregroundStyle(Color.text).lineLimit(1)
                        Spacer(minLength: Space.sm)
                        if let tag = m.tag, !tag.isEmpty {
                            Text(tag.uppercased()).scaledFont(size: 11, weight: .medium).tracking(0.8)
                                .foregroundStyle(Color.textMuted).lineLimit(1)
                        }
                    }
                    .padding(.horizontal, Space.sm).frame(minHeight: 40)
                    .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(i == 0 ? Color.surface2 : .clear))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Mencionar \(m.name)")
            }
        }
        .padding(Space.xxs)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
    }
}

/// The partial "@name" being typed at the end of `text`, if any.
public func mentionQuery(_ text: String) -> String? {
    guard let at = text.lastIndex(of: "@") else { return nil }
    if at > text.startIndex, !text[text.index(before: at)].isWhitespace { return nil }
    let typed = text[text.index(after: at)...]
    return typed.contains(where: \.isNewline) || typed.count > 30 ? nil : String(typed)
}

/// "/pla" being typed anywhere in the text (at the start or after a space): "pla". Lets you say
/// "faz isso com /planilha" mid-sentence, not only start with it.
public func slashQuery(_ text: String) -> String? {
    guard let slash = text.lastIndex(of: "/") else { return nil }
    if slash > text.startIndex, !text[text.index(before: slash)].isWhitespace { return nil }
    let typed = text[text.index(after: slash)...]
    return typed.contains(where: \.isWhitespace) || typed.count > 40 ? nil : String(typed)
}

/// The word being typed (after its "@" or "/") replaced by a finished one, with a space after.
public func completing(_ text: String, marker: Character, with word: String) -> String {
    guard let at = text.lastIndex(of: marker) else { return text + word + " " }
    return String(text[...at]) + word + " "
}

/// "/" in the composer: the app's own shortcuts (always there, they act right away) and the Bot's
/// saved skills, one tap (or Tab) to pick.
public struct SkillSuggestions: View {
    let shortcuts: [(slug: String, name: String, icon: String)]
    let skills: [(slug: String, name: String)]
    let onShortcut: (String) -> Void
    let onPick: (String) -> Void
    public init(shortcuts: [(slug: String, name: String, icon: String)] = [], skills: [(slug: String, name: String)],
                onShortcut: @escaping (String) -> Void = { _ in }, onPick: @escaping (String) -> Void) {
        self.shortcuts = shortcuts; self.skills = skills; self.onShortcut = onShortcut; self.onPick = onPick
    }
    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(shortcuts, id: \.slug) { s in
                Button { onShortcut(s.slug) } label: {
                    HStack(spacing: Space.sm) {
                        Image(systemName: s.icon).font(.system(size: 13)).foregroundStyle(Color.accent).frame(width: 18)
                        Text("/\(s.slug)").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                        Text(s.name).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, Space.sm).frame(minHeight: 34).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(s.name)
            }
            if !shortcuts.isEmpty && !skills.isEmpty { Divider().padding(.vertical, Space.xxs) }
            ForEach(skills.prefix(6), id: \.slug) { s in
                Button { onPick(s.slug) } label: {
                    HStack(spacing: Space.sm) {
                        Image(systemName: "sparkles").font(.system(size: 13)).foregroundStyle(Color.textMuted).frame(width: 18)
                        Text("/\(s.slug)").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                        Text(s.name).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, Space.sm).frame(minHeight: 34).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Usar a habilidade \(s.name)")
            }
        }
        .padding(.vertical, Space.xxs)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
    }
}
