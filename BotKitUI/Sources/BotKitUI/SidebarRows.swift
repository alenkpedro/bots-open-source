// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

// The list of Bots on the Mac's sidebar and the iPhone's first screen, in two layers (12/11): the name
// and under it one quiet line, what it's doing now, what it wants from you, or its role. One state badge
// on the mascot (working) and one icon on the right (waiting for you, unread or pinned), where the row used to pile up
// a tag, the brain's logo, a crown, a star, a pin and a hand.

/// How big a row is where it's drawn: 40 on the Mac's sidebar, 52 on the iPhone (a finger needs the room).
public enum RowDensity: Sendable {
    case compact, roomy
    /// The platform's own: compact on the Mac, roomy on the iPhone.
    public static var standard: RowDensity {
        #if os(iOS)
        .roomy
        #else
        .compact
        #endif
    }
    public var height: CGFloat { self == .compact ? Layout.listRow : Layout.listRowPhone }
    /// The mascot: 32 on the Mac, 36 on the iPhone (8 from the row's edges either way).
    public var face: CGFloat { self == .compact ? Layout.listFace : Layout.listFacePhone }
    var pill: CGFloat { self == .compact ? Layout.listPill : Layout.listPillPhone }
}

/// One conversation in the list: a Bot, a group or a team.
public struct BotRow: View {
    /// Who is in the picture: one Bot (its mascot or photo), or a group's stacked faces.
    public enum Face {
        case bot(seed: String, photo: String? = nil)
        case group(members: [(name: String, seed: String)], person: String? = nil, photo: String? = nil, personFirst: Bool = false)
    }

    /// What it's up to now, one thing at a time: waiting for you comes before working.
    public enum Status: Equatable {
        case idle
        /// A new Bot on its first turn: its avatar is being born (BotBirth).
        case arriving
        /// What it's doing ("Lendo o roteiro…"); nil says only that it works.
        case working(String?)
        /// What it wants from you ("Pede sua aprovação").
        case waiting(String)
    }

    let name: String
    let face: Face
    var status: Status = .idle
    /// Its job ("Pesquisa", "Edição de vídeo"): the quiet line when nothing else is going on.
    var role: String?
    /// The last thing said: the line when there's no role, or when something new came in.
    var preview: String = ""
    var selected = false
    var unread = false
    var pinned = false
    /// When the last message came. No longer drawn (Alex, 13/11: the list has no dates); kept so callers compile.
    var time: Date?
    /// Left alone since then: its mascot dozes after a while (set with .dozing(since:)); opening it wakes it.
    var idleSince: Date?
    /// The preview is botd's one-line summary of several unread messages (set with .summarized()).
    var summarized = false
    /// It leads a team: says so where a role would go, when it has none (set with .leads()).
    var leads = false
    var density: RowDensity = .standard
    /// Room on the right for a button laid over the row (a team's ⌄).
    var trailingRoom: CGFloat = 0
    @State private var hover = false

    public init(_ name: String, face: Face, status: Status = .idle, role: String? = nil, preview: String = "",
                selected: Bool = false, unread: Bool = false, pinned: Bool = false, time: Date? = nil) {
        self.name = name; self.face = face; self.status = status
        self.role = role.flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
        self.preview = preview; self.selected = selected; self.unread = unread; self.pinned = pinned; self.time = time
    }

    private var seed: String {
        switch face {
        case .bot(let seed, _): return seed
        case .group(let members, _, _, _): return members.last?.seed ?? members.first?.seed ?? name
        }
    }
    private var working: Bool { if case .working = status { return true }; return false }

    public var body: some View {
        HStack(spacing: Space.md) {
            avatar
            VStack(alignment: .leading, spacing: density == .compact ? 1 : 3) {
                Text(name).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                line.frame(maxWidth: .infinity, alignment: .leading)
            }
            // The one icon (or the unread count), alone on the right: the date left the row (Alex, 13/11).
            trailing
            if trailingRoom > 0 { Color.clear.frame(width: trailingRoom) }
        }
        .padding(.horizontal, Space.sm)
        .frame(minHeight: density.height)
        .background { background }
        .contentShape(Rectangle())
        .onHover { hover = $0 }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }

    @ViewBuilder private var avatar: some View {
        let size = density.face
        Group {
            switch face {
            case .bot(let seed, let photo):
                BotAvatar(name: name, seed: seed, size: size, state: status == .arriving ? .arriving : working ? .working : .idle,
                          photo: photo, follow: .when(hover), badge: false)
                    // A click wakes it, not the pointer passing by (Alex, 22/10).
                    .dozing(since: selected || working ? nil : idleSince)
            case .group(let members, let person, let photo, let personFirst):
                GroupAvatar(members: members, person: person, personPhoto: photo, size: size, working: false,
                            idleSince: selected || working ? nil : idleSince, personFirst: personFirst)
            }
        }
        .frame(width: size, height: size)
        .overlay(alignment: .bottomTrailing) {
            // The one state badge: working. Waiting for you is the amber line and the hand on the right.
            if working { RowWorkingBadge(size: density == .compact ? 10 : 12, ring: ring).offset(x: 2, y: 2) }
        }
    }

    /// The colour around the badge: whatever is behind the row.
    private var ring: Color { selected && density == .compact ? Color.bg : density == .compact ? Color.sidebar : Color.bg }

    /// The second layer: what it's doing, what it wants, or who it is; the last message when there's news or no role.
    @ViewBuilder private var line: some View {
        switch status {
        case .waiting(let what):
            RowPill(what, icon: "hand.raised.fill", tone: .waiting, height: density.pill)
        case .working(let doing):
            RowPill(doing.flatMap { $0.isEmpty ? nil : $0 } ?? "Trabalhando", tone: .working, height: density.pill)
        case .idle, .arriving:
            if let shownRole = role ?? (leads ? "Líder da equipe" : nil), !(unread && !preview.isEmpty) {
                RowPill(shownRole, tone: .quiet, height: density.pill)
            } else if !preview.isEmpty {
                // A summary of several unread messages: its icon in front and in italics, like the iPhone's.
                (summarized ? Text(Image(systemName: "text.line.first.and.arrowtriangle.forward")) + Text(" ") + Text(preview).italic() : Text(preview))
                    .textStyle(.small).foregroundStyle(unread ? Color.text : Color.textMuted).lineLimit(1)
                    .frame(minHeight: density.pill)
            } else {
                Color.clear.frame(height: density.pill)
            }
        }
    }

    /// One icon at most: waiting for you, else something new, else pinned.
    @ViewBuilder private var trailing: some View {
        if case .waiting = status {
            Image(systemName: "hand.raised.fill").font(.system(size: density == .compact ? 11 : 13)).foregroundStyle(Color.warning)
        } else if unread {
            Circle().fill(Color.unread).frame(width: density == .compact ? 7 : 10, height: density == .compact ? 7 : 10)
        } else if pinned {
            Image(systemName: "pin.fill").font(.system(size: density == .compact ? 10 : 12)).foregroundStyle(Color.textSubtle)
        }
    }

    @ViewBuilder private var background: some View {
        let shape = RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
        ZStack {
            // The open chat is a sheet lifted off the sidebar, with a fine edge; hover is a step of grey.
            if selected {
                shape.fill(Color.bg).overlay(shape.strokeBorder(Color.border, lineWidth: 1))
            } else if hover {
                shape.fill(Color.surface2)
            }
            if working { RowGlow(color: BotHue.color(for: seed)).clipShape(shape) }
        }
    }

    private var accessibilityText: String {
        var parts = [name]
        switch status {
        case .waiting(let what): parts.append(what)
        case .working(let doing): parts.append(doing ?? "Trabalhando")
        case .idle, .arriving:
            if let role { parts.append(role) }
            if !preview.isEmpty { parts.append(preview) }
        }
        if unread { parts.append("não lida") }
        if pinned { parts.append("fixada") }
        return parts.joined(separator: ", ")
    }
}

public extension BotRow {
    func dozing(since: Date?) -> Self { var copy = self; copy.idleSince = since; return copy }
    func summarized(_ on: Bool) -> Self { var copy = self; copy.summarized = on; return copy }
    func leads(_ on: Bool) -> Self { var copy = self; copy.leads = on; return copy }
    func density(_ d: RowDensity) -> Self { var copy = self; copy.density = d; return copy }
    func trailingRoom(_ room: CGFloat) -> Self { var copy = self; copy.trailingRoom = room; return copy }

    /// The row's old shape, with every badge as its own parameter. It still builds the new row: the crown, the brain's
    /// logo (`badge`, `accessory`) and `team` are no longer drawn in the list (the crown stays in the profile).
    init(name: String, seed: String, preview: String, selected: Bool = false, unread: Bool = false, working: Bool = false,
         members: [(name: String, seed: String)] = [], person: String? = nil, photo: String? = nil, pinned: Bool = false, primary: Bool = false, tag: String? = nil,
         waiting: String? = nil, team: Bool = false, trailingRoom: CGFloat = 0, badge: String? = nil, arriving: Bool = false, accessory: AnyView? = nil, personFirst: Bool = false) {
        let face: Face = members.count > 1 || personFirst
            ? .group(members: members, person: person, photo: personFirst ? photo : nil, personFirst: personFirst)
            : .bot(seed: seed, photo: photo)
        let status: Status = waiting.map { .waiting($0) } ?? (working ? .working(preview) : arriving ? .arriving : .idle)
        self.init(name, face: face, status: status, role: tag, preview: preview, selected: selected, unread: unread, pinned: pinned)
        self.trailingRoom = trailingRoom
    }
}

/// The quiet line under a Bot's name: a small capsule with a word or a short phrase. Green dot while it works,
/// a hand in amber while it waits for you, plain for its role.
public struct RowPill: View {
    public enum Tone { case quiet, working, waiting }
    let text: String
    var icon: String?
    var tone: Tone
    var height: CGFloat
    public init(_ text: String, icon: String? = nil, tone: Tone = .quiet, height: CGFloat = Layout.listPill) {
        self.text = text; self.icon = icon; self.tone = tone; self.height = height
    }
    public var body: some View {
        HStack(spacing: Space.xs) {
            if tone == .working { Circle().fill(Color.success).frame(width: 5, height: 5) }
            if let icon, tone != .waiting { Image(systemName: icon).font(.system(size: height * 0.5, weight: .semibold)) }
            Text(text).textStyle(.caption).lineLimit(1)
                .shimmer(active: tone == .working, period: 2.4)
        }
        .foregroundStyle(tone == .waiting ? Color.warning : Color.textMuted)
        .padding(.horizontal, Space.sm - 2)
        .scaledHeight(height, like: .caption)
        .background(Capsule().fill(tone == .waiting ? Color.warning.opacity(0.14) : Color.textMuted.opacity(0.12)))
    }
}

/// The green dot on a working Bot's mascot, with a ring that keeps spreading from it (still with Reduzir movimento).
public struct RowWorkingBadge: View {
    let size: CGFloat
    let ring: Color
    public init(size: CGFloat, ring: Color) { self.size = size; self.ring = ring }
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    public var body: some View {
        ZStack {
            if !reduceMotion { SpreadingRing(size: size, color: .success) }
            Circle().fill(Color.success).overlay(Circle().stroke(ring, lineWidth: 2))
        }
        .frame(width: size, height: size)
    }
}

/// A soft light in the Bot's colour passing behind its row while it works, as a layer the system slides (a SwiftUI
/// animation per row redrew the list every frame). With Reduzir movimento nothing passes.
public struct RowGlow: View {
    let color: Color
    public init(color: Color) { self.color = color }
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme
    @Environment(\.self) private var env
    /// The gallery's pictures can't catch a moving layer: there it stands still, mid-way.
    nonisolated(unsafe) static var still = false
    public var body: some View {
        if !reduceMotion {
            let strength = scheme == .dark ? 0.2 : 0.24   // 0.16 hardly showed on a white page (Alex, 13/11)
            if Self.still {
                LinearGradient(stops: [.init(color: color.opacity(0), location: 0.2), .init(color: color.opacity(strength), location: 0.45),
                                       .init(color: color.opacity(0), location: 0.7)], startPoint: .leading, endPoint: .trailing)
            } else {
                let ink = color.resolve(in: env).cgColor
                LayerView(key: "rowglow|\(ink)|\(strength)") { root in
                    let g = CAGradientLayer()
                    g.name = "fill"
                    g.frame = root.bounds
                    g.startPoint = CGPoint(x: 0, y: 0.5); g.endPoint = CGPoint(x: 1, y: 0.5)
                    g.colors = [ink.copy(alpha: 0)!, ink.copy(alpha: strength)!, ink.copy(alpha: 0)!]
                    g.locations = [-0.6, -0.3, 0]
                    let slide = CABasicAnimation(keyPath: "locations")
                    slide.fromValue = [-0.6, -0.3, 0]; slide.toValue = [1, 1.3, 1.6]
                    slide.duration = 3.2
                    slide.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
                    g.add(LayerArt.forever(slide), forKey: "glow")
                    root.addSublayer(g)
                }
            }
        }
    }
}

public extension BotRow {
    /// Pictures of the list (DesignGallery): the working light held still so the snapshot catches it.
    @MainActor static func holdGlowStill(_ on: Bool) { RowGlow.still = on }
}

/// "Novo Bot" as the list's last row: a square with a plus, the mascot's size, and the words.
public struct NewBotRow: View {
    let title: String
    var density: RowDensity
    let action: () -> Void
    @State private var hover = false
    public init(_ title: String = "Novo Bot", density: RowDensity = .standard, action: @escaping () -> Void) {
        self.title = title; self.density = density; self.action = action
    }
    public var body: some View {
        Button(action: action) {
            HStack(spacing: Space.md) {
                let size = density.face
                RoundedRectangle(cornerRadius: size * 0.32, style: .continuous)
                    .strokeBorder(Color.borderInput.opacity(hover ? 0.9 : 0.55), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                    .frame(width: size, height: size)
                    .overlay(Image(systemName: "plus").font(.system(size: size * 0.4, weight: .semibold)).foregroundStyle(Color.textMuted))
                Text(title).textStyle(.body).fontWeight(.medium).foregroundStyle(hover ? Color.text : Color.textMuted).lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Space.sm)
            .frame(minHeight: density.height)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(hover ? Color.surface2 : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .accessibilityLabel(title)
    }
}

/// A section's name over its rows (Equipes, a folder, Sem pasta): a ⌄ that folds it, the count on the right.
public struct ListSectionLabel: View {
    let title: String
    let folded: Bool
    var count: Int?
    var density: RowDensity
    /// Room on the right for the section's "+" laid over the header (SectionAddButton), so the count stops before it.
    var addRoom: Bool
    public init(_ title: String, folded: Bool, count: Int? = nil, density: RowDensity = .standard, addRoom: Bool = false) {
        self.title = title; self.folded = folded; self.count = count; self.density = density; self.addRoom = addRoom
    }
    public var body: some View {
        HStack(spacing: Space.xs) {
            Text(title).textStyle(density == .compact ? .caption : .small).fontWeight(.semibold).foregroundStyle(Color.textSubtle).lineLimit(1)
            Image(systemName: "chevron.down").font(.system(size: density == .compact ? 9 : 11, weight: .bold)).foregroundStyle(Color.textSubtle)
                .rotationEffect(.degrees(folded ? -90 : 0))
                .motion(.easeOut(duration: Motion.base), value: folded)
            Spacer(minLength: Space.sm)
            // Folded, how many are inside, so a closed section doesn't read as empty.
            if folded, let count, count > 0 {
                Text("\(count)").textStyle(.caption).monospacedDigit().foregroundStyle(Color.textSubtle)
            }
            if addRoom { Color.clear.frame(width: SectionAddButton.side(density), height: 1) }
        }
        .padding(.horizontal, Space.sm)
        .padding(.top, Space.md).padding(.bottom, Space.sm)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(folded ? "Mostrar \(title)" : "Esconder \(title)")
        .accessibilityAddTraits(.isButton)
    }
}

/// The "+" on a section's header line (Alex, 13/11: Novo canal and Novo Bot left the end of the list): a square icon
/// button on the right of "Canais" or "Bots", there also when the section is folded or empty. The header is a button
/// itself (it folds), so the app lays this over it: `.overlay(alignment: .bottomTrailing) { SectionAddButton(…) }`.
public struct SectionAddButton: View {
    let label: String
    var density: RowDensity
    let action: () -> Void
    @State private var hover = false
    public init(_ label: String, density: RowDensity = .standard, action: @escaping () -> Void) {
        self.label = label; self.density = density; self.action = action
    }
    static func side(_ density: RowDensity) -> CGFloat { density == .compact ? 28 : 32 }
    public var body: some View {
        let side = Self.side(density)
        Button(action: action) {
            Image(systemName: "plus").font(.system(size: density == .compact ? 12 : 15, weight: .semibold))
                .foregroundStyle(hover ? Color.text : Color.textSubtle)
                .frame(width: side, height: side)
                .background(RoundedRectangle(cornerRadius: (side * 0.3).rounded(), style: .continuous).fill(hover ? Color.surface2 : .clear))
                .contentShape(Rectangle())
                .touchReach((44 - side) / 2)   // iPhone: 44 pt for the finger
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        #if os(macOS)
        .help(label)
        #endif
        .accessibilityLabel(label)
        // On the header's text line (it has 12 above its text and 8 under it); the glyph ends where the rows' icons do.
        .padding(.bottom, density == .compact ? 1 : 0)
    }
}

/// An empty section says so in its own place, with what to do as a link in the middle of the sentence.
public struct InlineEmpty: View {
    let before: String
    let link: String?
    let after: String
    let action: () -> Void
    var density: RowDensity
    public init(_ before: String, link: String? = nil, after: String = "", density: RowDensity = .standard, action: @escaping () -> Void = {}) {
        self.before = before; self.link = link; self.after = after; self.density = density; self.action = action
    }
    public var body: some View {
        var text = AttributedString(before)
        if let link {
            var l = AttributedString(link)
            l.link = URL(string: "bots-inline://action")
            l.foregroundColor = Color.link
            text += l
        }
        text += AttributedString(after)
        return Text(text)
            .textStyle(density == .compact ? .caption : .small).foregroundStyle(Color.textSubtle)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, Space.sm).padding(.vertical, Space.xs)
            .frame(maxWidth: .infinity, alignment: .leading)
            .environment(\.openURL, OpenURLAction { url in
                guard url.scheme == "bots-inline" else { return .systemAction }
                action(); return .handled
            })
    }
}

/// The top of the list: you, and "8 Bots · 2 esperando você" (amber only on the count of what waits).
public struct ListSummary: View {
    let name: String?
    let photo: String?
    let bots: Int
    let waiting: Int
    /// `name` nil: only the line (the iPhone shows you in its top bar already).
    public init(name: String?, photo: String? = nil, bots: Int, waiting: Int) {
        self.name = name; self.photo = photo; self.bots = bots; self.waiting = waiting
    }
    public var body: some View {
        HStack(spacing: Space.md) {
            if let name { PersonAvatar(name: name, size: Layout.listFace, photo: photo) }
            VStack(alignment: .leading, spacing: 1) {
                if let name { Text(name).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1) }
                summary.textStyle(name == nil ? .small : .caption).monospacedDigit().lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }
    private var summary: Text {
        let parts = Self.parts(bots: bots, waiting: waiting)
        let first = Text(parts.bots).foregroundStyle(Color.textMuted)
        guard let w = parts.waiting else { return first }
        return first + Text(" · ").foregroundStyle(Color.textMuted) + Text(w).foregroundStyle(Color.warning).fontWeight(.semibold)
    }
    /// "1 Bot" / "8 Bots", and "2 esperando você" only when something waits.
    public static func parts(bots: Int, waiting: Int) -> (bots: String, waiting: String?) {
        (bots == 1 ? "1 Bot" : "\(bots) Bots", waiting > 0 ? "\(waiting) esperando você" : nil)
    }
    public static func line(bots: Int, waiting: Int) -> String {
        let p = parts(bots: bots, waiting: waiting)
        return p.waiting.map { "\(p.bots) · \($0)" } ?? p.bots
    }
}

/// When a conversation last moved, short: 14:32 today, "Ontem", the weekday this week, else the date.
public enum ListTime {
    /// `compact`: the weekday abbreviated (the Mac's narrow sidebar), else written out (the iPhone).
    public static func short(_ d: Date, now: Date = .now, compact: Bool = false) -> String {
        let cal = Calendar.current
        let pt = Locale(identifier: "pt_BR")
        if cal.isDateInToday(d) { return d.formatted(.dateTime.hour(.twoDigits(amPM: .omitted)).minute(.twoDigits).locale(pt)) }
        if cal.isDateInYesterday(d) { return "Ontem" }
        if let days = cal.dateComponents([.day], from: d, to: now).day, days < 7 {
            return d.formatted(.dateTime.weekday(compact ? .abbreviated : .wide).locale(pt))
        }
        return d.formatted(.dateTime.day(.twoDigits).month(.twoDigits).locale(pt))
    }
}

/// You at the foot of the sidebar (Alex, 13/11): your face and name open your menu (Ajustes, suporte, sair); the bell
/// on the right opens what waits on you, with the count in the "esperando você" amber.
public struct AccountCard: View {
    let name: String
    let photo: String?
    let waiting: Int
    let onAccount: () -> Void
    let onBell: () -> Void
    @State private var hover = false
    @State private var bellHover = false
    public init(name: String, photo: String? = nil, waiting: Int = 0, onAccount: @escaping () -> Void, onBell: @escaping () -> Void) {
        self.name = name; self.photo = photo; self.waiting = waiting; self.onAccount = onAccount; self.onBell = onBell
    }
    public var body: some View {
        HStack(spacing: Space.xs) {
            Button(action: onAccount) {
                HStack(spacing: Space.md) {
                    PersonAvatar(name: name, size: Layout.listFace, photo: photo)
                    Text(name).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Sua conta: \(name)")
            .accessibilityHint("Abre Configurações, suporte e Sair")
            Button(action: onBell) {
                Image(systemName: waiting > 0 ? "bell.badge" : "bell")
                    .symbolRenderingMode(.monochrome)
                    .font(.system(size: 15)).foregroundStyle(waiting > 0 ? Color.text : Color.textMuted)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(bellHover ? Color.surfaceHover : .clear))
                    .overlay(alignment: .topTrailing) {
                        if waiting > 0 {
                            Text(waiting > 99 ? "99+" : "\(waiting)").textStyle(.caption).fontWeight(.bold).monospacedDigit().foregroundStyle(Color.bg)
                                .padding(.horizontal, 4).frame(minWidth: 16, minHeight: 16)
                                .background(Capsule().fill(Color.warning)).offset(x: 4, y: -2)
                        }
                    }
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .onHover { bellHover = $0 }
            .accessibilityLabel(waiting > 0 ? "\(waiting) esperando você" : "Esperando você: nada agora")
        }
        .padding(.leading, Space.sm).padding(.trailing, Space.sm).padding(.vertical, Space.sm)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(hover ? Color.surface2 : Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
        .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
    }
}
