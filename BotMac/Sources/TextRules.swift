// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation

extension String {
    /// For a zsh/bash script: in single quotes, with each ' inside written as '\'' (a folder named
    /// O'Brien, or a label with $(…) in it, used to break the script or run as a command).
    var shellQuoted: String { "'" + replacingOccurrences(of: "'", with: "'\\''") + "'" }
}

/// Names and labels are one line: newlines become spaces, ends trimmed, runs of spaces collapsed.
func oneLine(_ s: String) -> String {
    s.components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ")
}

/// What "Enviar feedback" may attach from the agent's log: anything that looks like a secret is replaced
/// before it leaves the Mac (keys, tokens, passwords, long random strings), since nothing secret goes
/// to the database in plain text. E-mails and the rest of the line stay, so the log still reads.
enum LogScrubber {
    static let removed = "[removido]"
    private static let patterns: [(String, String)] = [
        // key = value / "key": "value", for names that hold secrets: keep the name, drop the value
        (#"(?i)("?(?:password|passwd|senha|secret|client_secret|token|access_token|refresh_token|id_token|api[_-]?key|apikey|authorization|cookie|session)"?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}&]+)"#, "$1\(removed)"),
        (#"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]+"#, "Bearer \(removed)"),
        (#"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}"#, removed),                  // JWT
        (#"\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}"#, removed),                                              // OpenAI, Anthropic
        (#"\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{8,}"#, removed),                                  // Supabase
        (#"\b(?:xai|gsk|AIza)[A-Za-z0-9_-]{20,}"#, removed),                                           // xAI, Groq, Google
        (#"\bgh[pousr]_[A-Za-z0-9]{20,}"#, removed),                                                   // GitHub
        (#"\bxox[abprs]-[A-Za-z0-9-]{10,}"#, removed),                                                 // Slack
        (#"\bAKIA[0-9A-Z]{16}\b"#, removed),                                                           // AWS
        (#"(?<![A-Za-z0-9/_.-])[A-Za-z0-9+/_-]{40,}={0,2}(?![A-Za-z0-9/_.-])"#, removed),             // long random strings
    ]
    static func scrub(_ text: String) -> String {
        patterns.reduce(text) { out, p in out.replacingOccurrences(of: p.0, with: p.1, options: .regularExpression) }
    }
    /// The last `limit` characters, scrubbed, starting at a whole line.
    static func tail(_ text: String, limit: Int = 120_000) -> String {
        var t = text.count > limit ? String(text.suffix(limit)) : text
        if text.count > limit, let nl = t.firstIndex(of: "\n") { t = String(t[t.index(after: nl)...]) }
        return scrub(t)
    }
}
