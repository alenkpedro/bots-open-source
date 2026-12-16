// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if os(iOS)
import SwiftUI
import UIKit

/// The composer's text on the iPhone: the system's text view, so an "@Name" of a Bot is marked in its
/// colour and in bold while you write, like on the Mac and in the sent message (Alex, 23/10: on the
/// iPhone it stayed plain until sent; SwiftUI's TextField can't colour part of its text). It grows with
/// the text up to `maxLines`, then scrolls; Return breaks the line, as the old field did.
struct PhoneTextEditor: UIViewRepresentable {
    @Binding var text: String
    let placeholder: String
    var maxLines = 8
    var mentions: [MentionTarget] = []
    @Binding var height: CGFloat

    // Scaled like the bubbles' body text: with a larger text size the words you type grow with them
    // (at the default size it's the same 16 pt).
    static var font: UIFont { UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: TypeToken.body.size)) }
    static var bold: UIFont { UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: TypeToken.body.size, weight: .semibold)) }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextView {
        let tv = UITextView()
        tv.delegate = context.coordinator
        tv.backgroundColor = .clear
        tv.font = Self.font
        tv.adjustsFontForContentSizeCategory = true
        tv.textColor = .label
        tv.textContainerInset = .zero
        tv.textContainer.lineFragmentPadding = 0
        tv.isScrollEnabled = false
        tv.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        tv.accessibilityLabel = placeholder
        let hint = UILabel()
        hint.font = Self.font; hint.textColor = .placeholderText; hint.text = placeholder
        hint.translatesAutoresizingMaskIntoConstraints = false
        tv.addSubview(hint)
        // One line, cut with "…" at the field's edge: a long name ran under the microphone (Alex, 23/10).
        hint.numberOfLines = 1; hint.lineBreakMode = .byTruncatingTail
        NSLayoutConstraint.activate([hint.leadingAnchor.constraint(equalTo: tv.frameLayoutGuide.leadingAnchor), hint.topAnchor.constraint(equalTo: tv.frameLayoutGuide.topAnchor),
                                     hint.trailingAnchor.constraint(lessThanOrEqualTo: tv.frameLayoutGuide.trailingAnchor)])
        context.coordinator.hint = hint
        context.coordinator.textView = tv
        tv.text = text
        context.coordinator.paint()
        DispatchQueue.main.async { context.coordinator.measure() }
        return tv
    }

    /// All the width it's offered, its measured height (a text view that doesn't scroll would ask for zero width).
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        let w = proposal.width ?? 260
        if w > 0, abs(context.coordinator.measuredWidth - w) > 0.5 {
            context.coordinator.measuredWidth = w
            DispatchQueue.main.async { context.coordinator.measure() }
        }
        return CGSize(width: w, height: height)
    }

    func updateUIView(_ tv: UITextView, context: Context) {
        context.coordinator.parent = self
        context.coordinator.hint?.text = placeholder
        if tv.text != text {
            tv.text = text
            context.coordinator.paint()
            DispatchQueue.main.async { context.coordinator.measure() }
        } else if context.coordinator.painted != mentions {
            context.coordinator.paint()
        }
        context.coordinator.hint?.isHidden = !text.isEmpty
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: PhoneTextEditor
        weak var textView: UITextView?
        weak var hint: UILabel?
        var painted: [MentionTarget] = []
        var measuredWidth: CGFloat = 0
        init(_ parent: PhoneTextEditor) { self.parent = parent }

        private var plain: [NSAttributedString.Key: Any] { [.font: PhoneTextEditor.font, .foregroundColor: UIColor.label] }

        /// "@Name"s in their Bot's colour and bold; the rest plain. Typing right after one stays plain.
        func paint() {
            guard let tv = textView else { return }
            let selected = tv.selectedRange
            let storage = tv.textStorage
            let found = Mentions.ranges(in: tv.text, parent.mentions)
            painted = parent.mentions
            storage.beginEditing()
            storage.setAttributes(plain, range: NSRange(location: 0, length: storage.length))
            for (r, t) in found {
                storage.setAttributes([.font: PhoneTextEditor.bold, .foregroundColor: UIColor(t.color)], range: NSRange(r, in: tv.text))
            }
            storage.endEditing()
            tv.selectedRange = selected
            tv.typingAttributes = plain
        }

        func measure() {
            guard let tv = textView else { return }
            let width = tv.bounds.width > 0 ? tv.bounds.width : measuredWidth > 0 ? measuredWidth : 260
            let line = PhoneTextEditor.font.lineHeight
            let fits = tv.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
            let h = min(max(line, ceil(fits)), line * CGFloat(parent.maxLines))
            let scrolls = fits > h + 1
            tv.isScrollEnabled = scrolls
            if abs(parent.height - h) > 0.5 { parent.height = h }
            // Past the last line the view scrolls, but it didn't follow the cursor: what was typed after
            // the 8th line went on out of sight (Alex, 26/10). Once the new height is laid out, show it.
            if scrolls, tv.isFirstResponder { DispatchQueue.main.async { Self.showCursor(tv) } }
        }

        static func showCursor(_ tv: UITextView) {
            guard let end = tv.selectedTextRange?.end else { return }
            let caret = tv.caretRect(for: end).insetBy(dx: 0, dy: -2)
            tv.scrollRectToVisible(caret, animated: false)
        }

        func textViewDidChange(_ tv: UITextView) {
            parent.text = tv.text
            hint?.isHidden = !tv.text.isEmpty
            paint()
            measure()
        }
        func textViewDidChangeSelection(_ tv: UITextView) { tv.typingAttributes = plain }
        /// Lists as you type (ListTyping): "- " becomes "• ", a new line continues the list or ends it.
        func textView(_ tv: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            guard range.length == 0 else { return true }
            let edit = text == " " ? ListTyping.space(in: tv.text, at: range.location) : text == "\n" ? ListTyping.newline(in: tv.text, at: range.location) : nil
            guard let e = edit, let from = tv.position(from: tv.beginningOfDocument, offset: e.range.location),
                  let to = tv.position(from: from, offset: e.range.length), let r = tv.textRange(from: from, to: to) else { return true }
            tv.replace(r, withText: e.text)   // through the text view: undo and the delegate as if typed
            return false
        }
    }
}
#endif
