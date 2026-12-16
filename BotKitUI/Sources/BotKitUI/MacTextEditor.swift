// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if os(macOS)
import SwiftUI
import AppKit

/// The composer's text on the Mac: the system's own text view, so long text scrolls and the cursor
/// stays in sight (SwiftUI's multi-line TextField doesn't follow it past its line limit). It grows
/// with the text up to `maxLines`, then scrolls. Return sends; Shift or Option + Return breaks the
/// line; Tab completes (@names, /skills) when `onTab` takes it.
struct MacTextEditor: NSViewRepresentable {
    @Binding var text: String
    let placeholder: String
    var maxLines = 8
    var onSubmit: () -> Void
    var onTab: (() -> Bool)?
    /// ↑ on the first line (-1) and ↓ on the last (+1): your earlier messages, like a terminal or
    /// Claude Code. Returns false when there's nothing there (the arrow then just moves the cursor).
    var onHistory: ((Int) -> Bool)?
    /// Esc: stops the Bot working here when there's nothing typed (the composer passes it only then).
    var onEscape: (() -> Void)? = nil
    /// The Bots an "@Name" can call: marked in their colour and in bold while you write, like in the
    /// sent message (it looked like plain text until sent; Alex, 22/10).
    var mentions: [MentionTarget] = []
    @Binding var height: CGFloat

    static let font = NSFont.systemFont(ofSize: TypeToken.body.size)
    /// The composer's own line (the chat's 22 pt lines would sit it low in the box).
    static let lineHeight: CGFloat = 19
    /// The line's extra room goes above the letters; this lifts them back to its middle (measured on
    /// screen: the words, the hint and the + then share one centre line).
    static let lift: CGFloat = 2

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSTextView.scrollableTextView()
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay   // a scroller that floats: the text keeps its width when it shows
        scroll.borderType = .noBorder
        let tv = scroll.documentView as! NSTextView
        tv.delegate = context.coordinator
        tv.drawsBackground = false
        tv.isRichText = false
        tv.importsGraphics = false
        tv.allowsUndo = true
        tv.font = Self.font
        tv.textColor = .labelColor
        tv.insertionPointColor = .controlAccentColor
        tv.textContainerInset = NSSize(width: 0, height: 0)
        tv.textContainer?.lineFragmentPadding = 2
        tv.isAutomaticQuoteSubstitutionEnabled = false
        tv.isAutomaticDashSubstitutionEnabled = false
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = Self.lineHeight; style.maximumLineHeight = Self.lineHeight
        tv.defaultParagraphStyle = style
        tv.typingAttributes = [.font: Self.font, .paragraphStyle: style, .foregroundColor: NSColor.labelColor, .baselineOffset: Self.lift]
        context.coordinator.plain = tv.typingAttributes
        tv.string = text
        tv.setAccessibilityLabel(placeholder)
        context.coordinator.setPlaceholder(placeholder)
        context.coordinator.textView = tv
        DispatchQueue.main.async {
            context.coordinator.measure()
            context.coordinator.paint()
            tv.setSelectedRange(NSRange(location: (tv.string as NSString).length, length: 0))
            tv.scrollRangeToVisible(tv.selectedRange())   // a long draft opens at its end, where you type
        }
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        context.coordinator.parent = self
        guard let tv = context.coordinator.textView else { return }
        context.coordinator.repaintIfNeeded()
        context.coordinator.setPlaceholder(placeholder)
        if tv.string != text {
            tv.string = text
            tv.textStorage?.setAttributes(context.coordinator.plain, range: NSRange(location: 0, length: (text as NSString).length))
            tv.setSelectedRange(NSRange(location: (text as NSString).length, length: 0))
            context.coordinator.paint()
            context.coordinator.measure()
            tv.scrollRangeToVisible(tv.selectedRange())
        }
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: MacTextEditor
        weak var textView: NSTextView?
        init(_ parent: MacTextEditor) { self.parent = parent }
        private var shownPlaceholder: String?
        /// The text's own look, without any mention's colour.
        var plain: [NSAttributedString.Key: Any] = [:]
        private var painted: [MentionTarget] = []

        /// "@Name"s in their Bot's colour and bold; the rest plain. Typing right after one stays plain.
        func paint() {
            guard let tv = textView, let storage = tv.textStorage, !plain.isEmpty else { return }
            let all = NSRange(location: 0, length: storage.length)
            let found = Mentions.ranges(in: tv.string, parent.mentions)
            painted = parent.mentions
            storage.beginEditing()
            storage.setAttributes(plain, range: all)
            for (r, t) in found {
                var look = plain
                look[.foregroundColor] = NSColor(t.color)
                look[.font] = NSFont.systemFont(ofSize: TypeToken.body.size, weight: .semibold)
                storage.setAttributes(look, range: NSRange(r, in: tv.string))
            }
            storage.endEditing()
            tv.typingAttributes = plain
        }
        func textViewDidChangeSelection(_ notification: Notification) {
            guard let tv = textView, !plain.isEmpty else { return }
            tv.typingAttributes = plain
        }
        func repaintIfNeeded() { if painted != parent.mentions { paint() } }

        /// The hint is drawn by the text view itself, with the typed text's font and line: it sits
        /// exactly where your words and the cursor will be (a SwiftUI label on top sat 2 pt higher).
        func setPlaceholder(_ s: String) {
            guard s != shownPlaceholder, let tv = textView else { return }
            shownPlaceholder = s
            let style = NSMutableParagraphStyle()
            style.minimumLineHeight = MacTextEditor.lineHeight; style.maximumLineHeight = MacTextEditor.lineHeight
            style.lineBreakMode = .byTruncatingTail
            tv.setValue(NSAttributedString(string: s, attributes: [.font: MacTextEditor.font, .paragraphStyle: style,
                                                                  .foregroundColor: NSColor.placeholderTextColor, .baselineOffset: MacTextEditor.lift]),
                        forKey: "placeholderAttributedString")
            tv.setAccessibilityLabel(s)
            tv.needsDisplay = true
        }

        func textDidChange(_ notification: Notification) {
            guard let tv = textView else { return }
            parent.text = tv.string
            paint()
            measure()
            tv.scrollRangeToVisible(tv.selectedRange())
        }

        /// The text's height (at least one line, at most maxLines): the view takes it, the rest scrolls.
        func measure() {
            guard let tv = textView, let lm = tv.layoutManager, let tc = tv.textContainer else { return }
            lm.ensureLayout(for: tc)
            let used = lm.usedRect(for: tc).height
            let h = min(max(used, MacTextEditor.lineHeight), MacTextEditor.lineHeight * CGFloat(parent.maxLines))
            if abs(parent.height - h) > 0.5 { DispatchQueue.main.async { self.parent.height = h } }
        }

        func textView(_ tv: NSTextView, doCommandBy selector: Selector) -> Bool {
            if selector == #selector(NSResponder.insertNewline(_:)) {
                let flags = NSApp.currentEvent?.modifierFlags ?? []
                if flags.contains(.shift) || flags.contains(.option) {
                    // In a list, the next item ("• ", "2. "), or the list's end on an empty one (ListTyping).
                    if tv.selectedRange().length == 0, let e = ListTyping.newline(in: tv.string, at: tv.selectedRange().location) { apply(e, tv); return true }
                    tv.insertNewlineIgnoringFieldEditor(nil); return true
                }
                // ⌘ Enter belongs to the window ("Mandar quando terminar"), never to sending now.
                if flags.contains(.command) { return true }
                parent.onSubmit(); return true
            }
            if selector == #selector(NSResponder.insertTab(_:)), let onTab = parent.onTab, onTab() { return true }
            if selector == #selector(NSResponder.cancelOperation(_:)) || selector == #selector(NSTextView.complete(_:)), let onEscape = parent.onEscape { onEscape(); return true }
            if let onHistory = parent.onHistory, tv.selectedRange().length == 0 {
                if selector == #selector(NSResponder.moveUp(_:)), onLine(tv, first: true) { return onHistory(-1) }
                if selector == #selector(NSResponder.moveDown(_:)), onLine(tv, first: false) { return onHistory(1) }
            }
            return false
        }

        /// "- " at the start of a line becomes "• " (ListTyping).
        func textView(_ tv: NSTextView, shouldChangeTextIn range: NSRange, replacementString text: String?) -> Bool {
            guard text == " ", range.length == 0, let e = ListTyping.space(in: tv.string, at: range.location) else { return true }
            apply(e, tv); return false
        }
        /// A list edit, as typing (it undoes with ⌘Z).
        private func apply(_ e: ListTyping.Edit, _ tv: NSTextView) {
            guard tv.shouldChangeText(in: e.range, replacementString: e.text) else { return }
            tv.textStorage?.replaceCharacters(in: e.range, with: NSAttributedString(string: e.text, attributes: tv.typingAttributes))
            tv.didChangeText()
            tv.setSelectedRange(NSRange(location: e.range.location + (e.text as NSString).length, length: 0))
        }

        /// Whether the cursor is on the text's first (or last) line as drawn, wrapped lines included.
        private func onLine(_ tv: NSTextView, first: Bool) -> Bool {
            guard let lm = tv.layoutManager, let tc = tv.textContainer, lm.numberOfGlyphs > 0 else { return true }
            let at = tv.selectedRange().location
            let glyph = lm.glyphIndexForCharacter(at: min(at, max(0, (tv.string as NSString).length - 1)))
            let line = lm.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil)
            // The cursor after a final newline sits on a line of its own, below the last fragment.
            if !first, at == (tv.string as NSString).length, tv.string.hasSuffix("\n") { return true }
            if first, at == (tv.string as NSString).length, tv.string.hasSuffix("\n") { return false }
            let used = lm.usedRect(for: tc)
            return first ? line.minY <= used.minY + 0.5 : line.maxY >= used.maxY - 0.5
        }
    }
}
#endif
