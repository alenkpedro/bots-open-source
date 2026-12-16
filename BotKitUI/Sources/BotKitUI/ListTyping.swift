// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation

/// Lists while you type in the message field, like in Notes and the Claude app (Alex, 23/10): "- " or "* " at
/// the start of a line becomes "• ", a new line after an item starts the next one ("• " or "2. "), and a new
/// line on an empty item ends the list. The Mac and the iPhone fields ask here before they type.
public enum ListTyping {
    public struct Edit: Equatable {
        /// What to replace (in the text's UTF-16, like NSRange) and with what; the cursor goes after it.
        public let range: NSRange
        public let text: String
    }

    /// A space typed at `at`: "- " or "* " opening the line turns into a bullet.
    public static func space(in text: String, at: Int) -> Edit? {
        let s = text as NSString
        let start = s.lineRange(for: NSRange(location: at, length: 0)).location
        let before = s.substring(with: NSRange(location: start, length: at - start))
        guard before == "-" || before == "*" else { return nil }
        return Edit(range: NSRange(location: start, length: at - start), text: "• ")
    }

    /// A new line typed at `at`: the next item, or the end of the list on an empty one; nil outside a list.
    public static func newline(in text: String, at: Int) -> Edit? {
        let s = text as NSString
        let start = s.lineRange(for: NSRange(location: at, length: 0)).location
        let line = s.substring(with: NSRange(location: start, length: at - start))
        let marker: String, next: String
        if line.hasPrefix("• ") {
            marker = "• "; next = "• "
        } else if let dot = line.firstIndex(of: "."), let n = Int(line[..<dot]), line[dot...].hasPrefix(". "), n < 1000 {
            marker = "\(n). "; next = "\(n + 1). "
        } else { return nil }
        if line == marker { return Edit(range: NSRange(location: start, length: at - start), text: "") }
        return Edit(range: NSRange(location: at, length: 0), text: "\n" + next)
    }
}
