// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation

/// Editing a page together (Alex, 22/10): you and the Bot change the same page at the same time. Every
/// top-level block carries the botd's id (data-b), so the two versions are put together block by block
/// against the one you both started from: what only one of you changed is kept, a block only the Bot
/// added goes in where it put it, and only a block you both changed differently is a conflict (yours stays).
public enum PageMerge {
    public struct Result: Equatable {
        public let html: String
        /// Blocks you both changed: your text stayed, his is in Versões.
        public let conflicts: [String]
    }

    public static func merge(base: String, mine: String, theirs: String) -> Result {
        let b = blocks(base), m = blocks(mine), t = blocks(theirs)
        let bById = byId(b), mById = byId(m), tById = byId(t)
        var conflicts: [String] = []
        var out: [Block] = []
        var placed = Set<String>()
        // Your order, each block as it should end up.
        for block in m {
            guard let id = block.id else { out.append(block); continue }
            placed.insert(id)
            let base = bById[id]?.html, theirs = tById[id]?.html
            switch (base, theirs) {
            case (_, nil) where base == block.html: continue           // the Bot removed it, you didn't touch it
            case (_, nil): out.append(block)                            // he removed it, you changed it: yours stays
            case let (base?, theirs?) where block.html == base: out.append(Block(id: id, html: theirs))
            case let (base?, theirs?) where theirs == base || theirs == block.html: out.append(block)
            case (nil, _?) where tById[id]?.html == block.html: out.append(block)
            default: out.append(block); conflicts.append(id)            // both changed it
            }
        }
        // Blocks only the Bot has: new ones go in after the block he put them after; ones you
        // deleted stay deleted unless he changed them meanwhile.
        for (i, block) in t.enumerated() {
            guard let id = block.id, !placed.contains(id) else { continue }
            if let base = bById[id]?.html, mById[id] == nil, base == block.html { continue }
            placed.insert(id)
            let after = t[..<i].reversed().compactMap(\.id).first { id in out.contains { $0.id == id } }
            let at = after.flatMap { a in out.firstIndex { $0.id == a } }.map { $0 + 1 } ?? 0
            out.insert(block, at: at)
        }
        return Result(html: out.map(\.html).joined(), conflicts: conflicts)
    }

    struct Block: Equatable { let id: String?; let html: String }

    private static func byId(_ list: [Block]) -> [String: Block] {
        var d: [String: Block] = [:]
        for b in list { if let id = b.id, d[id] == nil { d[id] = b } }
        return d
    }

    private static let void: Set<String> = ["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]

    /// The top-level elements, in order (loose text between them as its own block), as botd's topBlocks.
    static func blocks(_ html: String) -> [Block] {
        let tag = try! NSRegularExpression(pattern: #"<!--[\s\S]*?-->|<(/?)([a-zA-Z][\w-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*?(/?)>"#)
        let ns = html as NSString
        var out: [Block] = []
        var depth = 0, start = 0, open: String?
        func push(_ s: String) {
            let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !t.isEmpty else { return }
            out.append(Block(id: id(of: t), html: t))
        }
        for m in tag.matches(in: html, range: NSRange(location: 0, length: ns.length)) {
            let closing = m.range(at: 1).length > 0
            guard m.range(at: 2).location != NSNotFound else { continue }   // a comment
            let name = ns.substring(with: m.range(at: 2)).lowercased()
            let selfClosing = m.range(at: 3).length > 0 || void.contains(name)
            if depth == 0 {
                if closing { continue }
                push(ns.substring(with: NSRange(location: start, length: m.range.location - start)))
                start = m.range.location
                if selfClosing { push(ns.substring(with: m.range)); start = m.range.location + m.range.length; continue }
                open = name; depth = 1
            } else if !selfClosing, name == open {
                // Only the opener's own name counts: a </b> inside a <p> doesn't end the <p>.
                depth += closing ? -1 : 1
                if depth == 0 {
                    push(ns.substring(with: NSRange(location: start, length: m.range.location + m.range.length - start)))
                    start = m.range.location + m.range.length; open = nil
                }
            }
        }
        push(ns.substring(from: start))
        return out
    }

    /// The block's own id (data-b on its opening tag).
    static func id(of block: String) -> String? {
        guard block.hasPrefix("<"), let end = block.firstIndex(of: ">") else { return nil }
        let head = String(block[..<end])
        guard let r = head.range(of: #"\sdata-b\s*=\s*(["'])([^"']*)\1"#, options: .regularExpression) else { return nil }
        let attr = String(head[r])
        return attr.split(whereSeparator: { $0 == "\"" || $0 == "'" }).dropFirst().first.map(String.init)
    }
}
