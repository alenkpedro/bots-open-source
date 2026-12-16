// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// Shared rules for a conversation's scroll view (Mac and iPhone).
public enum ChatScroll {
    /// Older messages come in pages of this many, as you scroll up near the top. It used to grow to 120 half a
    /// second after a chat opened: measuring them all took the Mac to 92% of the CPU on every switch (Alex, 22/10).
    public static let page = 40
    /// Drawn while a chat opens (the slide in): the rest of the first page comes right after. Measuring
    /// 120 markdown bubbles inside the push held the iPhone 1.4 to 2.5 s (Pessoa1's hang report, 19/10).
    public static let firstPage = 24
    /// Within this distance of the top, the next page of older messages comes in.
    public static let nearTopSlack: CGFloat = 400

    public static func isNearTop(_ g: ScrollGeometry) -> Bool { g.contentOffset.y + g.contentInsets.top < nearTopSlack }
    /// Within this distance of the end counts as "at the end".
    public static let slack: CGFloat = 80

    public static func isAtBottom(_ g: ScrollGeometry) -> Bool {
        // The offset counts from above the top inset (under the header), and the container is only
        // the part between the insets: so the visible end is offset + top inset + container.
        g.contentOffset.y + g.contentInsets.top + g.containerSize.height >= g.contentSize.height - slack
    }
}

/// The conversation's rhythm (Alex, 11/2026: the blocks of one reply sat 6 to 8 apart, "apertado demais"):
/// lines from the same author in a row sit close; a different kind of block (a card, the steps, a question,
/// a page, a note) gets room above it; another author (a new turn) more; a new day the most. The same in
/// bubbles and lines, on the Mac and the iPhone.
public enum ChatRhythm {
    /// Lines of text from one author in a row.
    public static let sameAuthor: CGFloat = 4
    /// A block that isn't a line of text, or a line after one.
    public static let block: CGFloat = 14
    /// Another author, or the same one after a while.
    public static let newTurn: CGFloat = 22
    /// Above a day's label; the label then sits close to what it dates.
    public static let day: CGFloat = 32
    public static let afterDay: CGFloat = 8
    /// A message after the same author's within this many seconds continues their turn (no face or name again).
    public static let turnWindow: TimeInterval = 5 * 60

    /// One message as the rhythm sees it.
    public struct Beat: Sendable {
        /// "bot:<id>" or "user:<id>"; nil for notes that belong to nobody (routines, calls, the board's).
        public var author: String?
        /// A card, the steps, a question, a page, a notice: anything that isn't a line of text.
        public var block: Bool
        public var at: Date
        public init(author: String?, block: Bool, at: Date) { self.author = author; self.block = block; self.at = at }
    }
    public enum Step: Sendable { case grouped, block, newTurn, newDay }

    /// The same author a moment ago, the same day.
    public static func continues(_ prev: Beat?, _ m: Beat) -> Bool {
        guard let prev, let a = m.author, a == prev.author else { return false }
        return Calendar.current.isDate(prev.at, inSameDayAs: m.at) && m.at.timeIntervalSince(prev.at) < turnWindow
    }
    public static func step(_ prev: Beat?, _ m: Beat) -> Step? {
        guard let prev else { return nil }
        if !Calendar.current.isDate(prev.at, inSameDayAs: m.at) { return .newDay }
        if m.author == nil { return .block }                     // a note sits under what it's about
        if !continues(prev, m) { return .newTurn }
        return prev.block || m.block ? .block : .grouped
    }
    public static func gap(_ step: Step?) -> CGFloat {
        switch step {
        case nil: 0
        case .grouped?: sameAuthor
        case .block?: block
        case .newTurn?: newTurn
        case .newDay?: afterDay
        }
    }
    public static func gap(_ prev: Beat?, _ m: Beat) -> CGFloat { gap(step(prev, m)) }

    /// Kinds of message drawn as a line of text; every other kind is a block.
    public static let textKinds: Set<String> = ["text", "voice"]
}

/// Where the view is in the whole conversation, for the scroll bar. Only the latest messages are
/// drawn, so the older ones are counted at the average height of those on screen: the bar's size
/// and place match the conversation, not just the loaded part.
public struct ChatScrollMetrics: Equatable, Sendable {
    public var offset: CGFloat = 0
    public var visible: CGFloat = 0
    public var content: CGFloat = 0
    /// The bars over the scroll view (navigation, composer): the track stays between them.
    public var insetTop: CGFloat = 0
    public var insetBottom: CGFloat = 0
    public init() {}
    public init(_ g: ScrollGeometry) {
        offset = g.contentOffset.y + g.contentInsets.top; visible = g.containerSize.height - g.contentInsets.top - g.contentInsets.bottom
        content = g.contentSize.height
        insetTop = g.contentInsets.top; insetBottom = g.contentInsets.bottom
    }

    /// (start, length) of the thumb as fractions of the track, with `loaded` of `total` messages drawn.
    public func thumb(loaded: Int, total: Int) -> (start: CGFloat, length: CGFloat)? {
        guard content > visible, visible > 0, loaded > 0 else { return nil }
        let hidden = CGFloat(max(0, total - loaded)) * (content / CGFloat(loaded))
        let whole = content + hidden
        let length = max(0.06, min(1, visible / whole))
        let start = min(1 - length, max(0, (hidden + offset) / whole * (1 - length) / max(0.0001, 1 - visible / whole)))
        return (start, length)
    }
}

/// The scroll position, kept outside the conversation's own state: it changes every frame, and
/// only the bar should redraw (redrawing the conversation each frame fights the scrolling).
@MainActor @Observable public final class ChatScrollTracker {
    public var metrics = ChatScrollMetrics()
    public var scrolling = false
    /// The scroll view's height (from its geometry), for the bar's track.
    public var containerHeight: CGFloat = 0
    public init() {}
}

/// A thin scroll bar that shows while you scroll and fades after, sized to the whole conversation.
public struct ChatScrollBar: View {
    let tracker: ChatScrollTracker
    let loaded: Int
    let total: Int
    @State private var shown = false
    @State private var hide: Task<Void, Never>?
    @State private var height: CGFloat = 0

    public init(tracker: ChatScrollTracker, loaded: Int, total: Int) {
        self.tracker = tracker; self.loaded = loaded; self.total = total
    }
    private var metrics: ChatScrollMetrics { tracker.metrics }
    private var scrolling: Bool { tracker.scrolling }

    public var body: some View {
        // Sits over the visible conversation (between the bars), so its own height is the track.
        // Measured with onGeometryChange: a GeometryReader here took the touches meant for the
        // conversation underneath.
        let t = metrics.thumb(loaded: loaded, total: total)
        let track = max(0, height - 8)
        Color.clear
            .overlay(alignment: .topTrailing) {
                Capsule().fill(Color.textMuted.opacity(0.55))
                    .frame(width: 3, height: track * (t?.length ?? 0))
                    .padding(.top, 4 + track * (t?.start ?? 0))
                    .padding(.trailing, 3)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            .opacity(shown && t != nil ? 1 : 0)
            .animation(.easeOut(duration: 0.25), value: shown)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .onChange(of: metrics.offset) { flash() }
            .onChange(of: scrolling) { if scrolling { flash() } }
    }

    private func flash() {
        guard scrolling else { return }
        shown = true
        hide?.cancel()
        hide = Task { try? await Task.sleep(for: .milliseconds(1200)); if !Task.isCancelled { shown = false } }
    }
}
