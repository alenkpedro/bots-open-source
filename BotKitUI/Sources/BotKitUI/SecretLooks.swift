// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation

/// Whether a draft has what looks like an API key or token pasted in (sk-…, ghp_…, AIza…, a long
/// run of letters and digits), so the composer can say so before it goes into the chat (Grok idea 3).
public enum SecretLooks {
    static let known = try! NSRegularExpression(pattern:
        #"(?<![A-Za-z0-9])(sk-[A-Za-z0-9_-]{20,}|sk_[A-Za-z0-9]{20,}|(ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16}|ntn_[A-Za-z0-9]{20,}|secret_[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})"#)
    /// A long word of only letters, digits, _ and -, with both letters and digits: tokens, not words or links.
    static let long = try! NSRegularExpression(pattern: #"(?<![\w/.@:-])[A-Za-z0-9_-]{32,}(?![\w/.@])"#)

    public static func key(in text: String) -> Bool {
        let r = NSRange(text.startIndex..., in: text)
        if known.firstMatch(in: text, range: r) != nil { return true }
        return long.matches(in: text, range: r).contains { m in
            let w = (text as NSString).substring(with: m.range)
            return w.rangeOfCharacter(from: .decimalDigits) != nil && w.rangeOfCharacter(from: .letters) != nil
                && w.rangeOfCharacter(from: .uppercaseLetters) != nil && w.rangeOfCharacter(from: .lowercaseLetters) != nil
        }
    }
}
