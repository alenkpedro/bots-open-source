// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
#if os(iOS)
import UIKit
#endif

/// The message you're replying to, quoted: a bar in the accent, who said it, two lines of it.
/// Above the composer while you write, and at the top of your bubble once sent.
public struct ReplyQuote: View {
    let author: String
    let text: String
    var onBubble = false
    @Environment(\.accentColors) private var accent
    public init(author: String, text: String, onBubble: Bool = false) { self.author = author; self.text = text; self.onBubble = onBubble }
    public var body: some View {
        HStack(alignment: .top, spacing: Space.xs) {
            RoundedRectangle(cornerRadius: 1.5).fill(onBubble ? accent.onBubble.opacity(0.7) : accent.fill).frame(width: 3)
            VStack(alignment: .leading, spacing: 1) {
                Text(author).textStyle(.small).fontWeight(.semibold)
                    .foregroundStyle(onBubble ? accent.onBubble : accent.ink)
                Text(Self.oneLine(text)).textStyle(.small).lineLimit(2)
                    .foregroundStyle(onBubble ? accent.onBubble.opacity(0.85) : Color.textMuted)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Em resposta a \(author): \(Self.oneLine(text))")
    }
    /// Markdown marks and line breaks out, for a short quote.
    static func oneLine(_ s: String) -> String {
        s.replacingOccurrences(of: #"(\*\*|__|`|^#+\s*)"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }
}

extension View {
    /// Reply to this message: swipe it to the right on the iPhone (like a messaging app). On the
    /// Mac the message's hover actions and menu carry "Responder".
    public func replyable(_ enabled: Bool = true, leading: Bool = true, onReply: @escaping () -> Void) -> some View {
        modifier(Replyable(enabled: enabled, leading: leading, onReply: onReply))
    }
}

#if os(iOS)
/// A pan that begins only when the finger moves mostly to the right: scrolling never waits for it.
struct SideSwipe: UIGestureRecognizerRepresentable {
    let onChange: (CGFloat) -> Void
    let onEnd: () -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }
    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        return pan
    }
    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
        switch pan.state {
        case .changed: onChange(pan.translation(in: pan.view).x)
        case .ended, .cancelled, .failed: onEnd()
        default: break
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool {
            guard let pan = g as? UIPanGestureRecognizer else { return false }
            let v = pan.velocity(in: pan.view)
            return v.x > 0 && abs(v.x) > abs(v.y) * 1.6
        }
    }
}

/// Touch and hold, the UIKit way: it lets the scroll start as soon as the finger moves (SwiftUI's
/// onLongPressGesture inside a ScrollView held the touch and the list didn't scroll from there).
public struct HoldPress: UIGestureRecognizerRepresentable {
    let action: () -> Void
    public init(_ action: @escaping () -> Void) { self.action = action }
    public func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
        let g = UILongPressGestureRecognizer()
        g.minimumPressDuration = 0.35
        g.allowableMovement = 8
        g.cancelsTouchesInView = false
        return g
    }
    public func handleUIGestureRecognizerAction(_ g: UILongPressGestureRecognizer, context: Context) {
        if g.state == .began { action() }
    }
}

/// Double tap, the UIKit way (a SwiftUI onTapGesture(count: 2) delays every single tap inside the
/// bubble and holds the scroll); links and the hold still work.
public struct DoubleTap: UIGestureRecognizerRepresentable {
    let action: () -> Void
    public init(_ action: @escaping () -> Void) { self.action = action }
    public func makeUIGestureRecognizer(context: Context) -> UITapGestureRecognizer {
        let g = UITapGestureRecognizer()
        g.numberOfTapsRequired = 2
        g.cancelsTouchesInView = false
        g.delaysTouchesEnded = false
        return g
    }
    public func handleUIGestureRecognizerAction(_ g: UITapGestureRecognizer, context: Context) {
        if g.state == .ended { action() }
    }
}
#endif

struct Replyable: ViewModifier {
    let enabled: Bool
    /// The message sits on the left (a Bot's): the hover arrow goes on its right, and vice versa.
    let leading: Bool
    let onReply: () -> Void
    @State private var dx: CGFloat = 0
    @State private var hover = false
    private let trigger: CGFloat = 56

    func body(content: Content) -> some View {
        if !enabled { content } else {
            #if os(iOS)
            content
                .offset(x: dx)
                .background(alignment: .leading) {
                    Image(systemName: "arrowshape.turn.up.left.fill")
                        .font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.textMuted)
                        .frame(width: 30, height: 30).background(Circle().fill(Color.surface2))
                        .opacity(Double(min(dx / trigger, 1)))
                        .scaleEffect(0.6 + 0.4 * min(dx / trigger, 1))
                        .padding(.leading, Space.xs)
                }
                // A UIKit pan that only starts on a sideways swipe to the right: a SwiftUI DragGesture on
                // every message took the touch from the scroll (it stuttered, or didn't start on a bubble).
                .gesture(SideSwipe(onChange: { x in
                    let was = dx >= trigger
                    dx = min(max(0, x), trigger * 1.4)
                    if !was && dx >= trigger { Haptics.light() }
                }, onEnd: {
                    if dx >= trigger { onReply() }
                    withAnimation(Motion.bouncy) { dx = 0 }
                }))
                // Touch and hold is the app's own sheet (reactions, Responder…), not a system menu too.
                .accessibilityAction(named: "Responder") { onReply() }
            #else
            // On the Mac, reply is in the message's own hover actions and menu (the app's MessageActions).
            content.accessibilityAction(named: "Responder") { onReply() }
            #endif
        }
    }

    #if os(macOS)
    private var arrow: some View {
        Button(action: onReply) {
            Image(systemName: "arrowshape.turn.up.left").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.textMuted)
                .frame(width: 24, height: 24).background(Circle().fill(Color.surface2))
        }
        .buttonStyle(.plain)
        .help("Responder")
        .opacity(hover ? 1 : 0)
        .accessibilityHidden(true)   // VoiceOver has the "Responder" action on the message
    }
    #endif
}
