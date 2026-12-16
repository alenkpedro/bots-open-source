// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
#if os(macOS)
import AppKit
#endif

/// Block-level markdown for chat messages: paragraphs, headings, bullet and numbered lists,
/// quotes and fenced code. Inline styling (bold, italic, `code`, links) comes from
/// AttributedString. Tolerates half-written input while a reply is streaming.
public enum MarkdownBlock: Equatable {
    case paragraph(String)
    case heading(level: Int, String)
    case bullets([String])
    case numbered(start: Int, [String])
    case quote(String)
    case code(language: String?, String)
    case table(header: [String], rows: [[String]])

    public static func parse(_ text: String) -> [MarkdownBlock] {
        var blocks: [MarkdownBlock] = []
        var paragraph: [String] = []
        var lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")[...]

        func flushParagraph() {
            if !paragraph.isEmpty { blocks.append(.paragraph(paragraph.joined(separator: "\n"))); paragraph = [] }
        }

        while let line = lines.popFirst() {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") {
                flushParagraph()
                let lang = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                var code: [String] = []
                while let next = lines.first, !next.trimmingCharacters(in: .whitespaces).hasPrefix("```") { code.append(next); lines.removeFirst() }
                if !lines.isEmpty { lines.removeFirst() } // closing fence (absent while streaming)
                blocks.append(.code(language: lang.isEmpty ? nil : lang, code.joined(separator: "\n")))
            } else if trimmed.hasPrefix("|"), let next = lines.first, isDivider(next) {
                // A table: header, |---|---| divider, rows.
                flushParagraph()
                lines.removeFirst()
                var rows: [[String]] = []
                while let row = lines.first, row.trimmingCharacters(in: .whitespaces).hasPrefix("|") { rows.append(cells(row)); lines.removeFirst() }
                blocks.append(.table(header: cells(trimmed), rows: rows))
            } else if trimmed.isEmpty {
                flushParagraph()
            } else if let h = heading(trimmed) {
                flushParagraph(); blocks.append(h)
            } else if bullet(trimmed) != nil {
                flushParagraph()
                var items = [bullet(trimmed)!]
                while let next = lines.first, let item = bullet(next.trimmingCharacters(in: .whitespaces)) { items.append(item); lines.removeFirst() }
                blocks.append(.bullets(items))
            } else if let (n, first) = numbered(trimmed) {
                flushParagraph()
                var items = [first]
                while let next = lines.first, let (_, item) = numbered(next.trimmingCharacters(in: .whitespaces)) { items.append(item); lines.removeFirst() }
                blocks.append(.numbered(start: n, items))
            } else if trimmed.hasPrefix(">") {
                flushParagraph()
                var quoted = [String(trimmed.dropFirst()).trimmingCharacters(in: .whitespaces)]
                while let next = lines.first, next.trimmingCharacters(in: .whitespaces).hasPrefix(">") {
                    quoted.append(String(next.trimmingCharacters(in: .whitespaces).dropFirst()).trimmingCharacters(in: .whitespaces)); lines.removeFirst()
                }
                blocks.append(.quote(quoted.joined(separator: "\n")))
            } else {
                paragraph.append(line)
            }
        }
        flushParagraph()
        return blocks
    }

    private static func cells(_ line: String) -> [String] {
        var t = line.trimmingCharacters(in: .whitespaces)
        if t.hasPrefix("|") { t.removeFirst() }
        if t.hasSuffix("|") { t.removeLast() }
        return t.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
    }
    private static func isDivider(_ line: String) -> Bool {
        let t = line.trimmingCharacters(in: .whitespaces)
        return t.hasPrefix("|") && t.contains("-") && t.allSatisfy { "|-: ".contains($0) }
    }

    private static func heading(_ s: String) -> MarkdownBlock? {
        let hashes = s.prefix(while: { $0 == "#" }).count
        guard (1...3).contains(hashes), s.dropFirst(hashes).first == " " else { return nil }
        return .heading(level: hashes, String(s.dropFirst(hashes + 1)))
    }
    private static func bullet(_ s: String) -> String? {
        for marker in ["- ", "* ", "• "] where s.hasPrefix(marker) { return String(s.dropFirst(marker.count)) }
        return nil
    }
    private static func numbered(_ s: String) -> (Int, String)? {
        let digits = s.prefix(while: \.isNumber)
        guard !digits.isEmpty, digits.count <= 3, let n = Int(digits) else { return nil }
        let rest = s.dropFirst(digits.count)
        guard rest.hasPrefix(". ") || rest.hasPrefix(") ") else { return nil }
        return (n, String(rest.dropFirst(2)))
    }
}

/// Renders MarkdownBlock with the design tokens.
public struct MarkdownView: View {
    @Environment(\.accentColors) private var accent
    @Environment(\.mentionTargets) private var mentionTargets
    /// In the conversation's lines: tables with a fine frame and their header on surface-2.
    @Environment(\.chatLines) private var chatLines
    let blocks: [MarkdownBlock]
    /// Parsing is cached by text: a chat redraws often, and its messages rarely change.
    public init(_ text: String) {
        if let hit = MarkdownCache.shared.object(forKey: text as NSString) { blocks = hit.blocks }
        else { blocks = MarkdownBlock.parse(text); MarkdownCache.shared.setObject(MarkdownCache.Box(blocks), forKey: text as NSString) }
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in view(for: block) }
        }
        .bubbleTextSelection()
        .tint(accent.ink)
    }

    @ViewBuilder private func view(for block: MarkdownBlock) -> some View {
        switch block {
        case .paragraph(let s):
            inline(s).textStyle(.body).foregroundStyle(Color.text).fixedSize(horizontal: false, vertical: true).mentionPointer(mentions(s))
        case .heading(let level, let s):
            inline(s).textStyle(level == 1 ? .title : .callout).foregroundStyle(Color.text)
                .accessibilityAddTraits(.isHeader)   // the VoiceOver rotor jumps between a long reply's parts
        case .bullets(let items):
            VStack(alignment: .leading, spacing: Space.xxs) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                        Text("•").foregroundStyle(Color.textMuted)
                        inline(item).fixedSize(horizontal: false, vertical: true).mentionPointer(mentions(item))   // wrap, never "…"
                    }
                }
            }.textStyle(.body).foregroundStyle(Color.text)
        case .numbered(let start, let items):
            VStack(alignment: .leading, spacing: Space.xxs) {
                ForEach(Array(items.enumerated()), id: \.offset) { i, item in
                    HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                        Text("\(start + i).").monospacedDigit().foregroundStyle(Color.textMuted)
                        inline(item).fixedSize(horizontal: false, vertical: true).mentionPointer(mentions(item))
                    }
                }
            }.textStyle(.body).foregroundStyle(Color.text)
        case .quote(let s):
            inline(s).textStyle(.body).foregroundStyle(Color.textMuted)
                .padding(.leading, Space.sm)
                .overlay(alignment: .leading) { Rectangle().fill(Color.border).frame(width: 2) }
        case .code(let language, let code):
            CodeBlock(language: language, code: code)
        case .table(let header, let rows) where chatLines:
            framedTable(header, rows)
        case .table(let header, let rows):
            // Columns share the bubble's width and long cells wrap: nothing hides off the side. A column of numbers
            // goes to the right with its decimals lined up, and a closing "Total" row stands out (Grok Bot 0.75.2).
            let numeric = TableNumbers.columns(header: header, rows: rows)
            let fractions = numeric.reduce(into: [Int: Int]()) { out, c in out[c] = rows.map { TableNumbers.fractionDigits(c < $0.count ? $0[c] : "") }.max() ?? 0 }
            let total = rows.count > 1 && TableNumbers.isTotal(rows.last?.first ?? "")
            Grid(alignment: .topLeading, horizontalSpacing: Space.sm, verticalSpacing: Space.xs) {
                GridRow {
                    ForEach(Array(header.enumerated()), id: \.offset) { c, h in
                        inline(h).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                            .frame(maxWidth: .infinity, alignment: numeric.contains(c) ? .trailing : .leading)
                    }
                }
                Divider().gridCellUnsizedAxes(.horizontal)
                ForEach(Array(rows.enumerated()), id: \.offset) { i, row in
                    let last = total && i == rows.count - 1
                    GridRow {
                        ForEach(0..<header.count, id: \.self) { c in
                            let cell = c < row.count ? row[c] : ""
                            inline(numeric.contains(c) ? TableNumbers.padded(cell, to: fractions[c] ?? 0) : cell).textStyle(.small)
                                .fontWeight(last ? .semibold : .regular)
                                .monospacedDigit()
                                .foregroundStyle(Color.text)
                                .frame(maxWidth: .infinity, alignment: numeric.contains(c) ? .trailing : .leading)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    if i < rows.count - 1 { Divider().opacity(total && i == rows.count - 2 ? 1 : 0.5).gridCellUnsizedAxes(.horizontal) }
                }
            }
            .padding(.vertical, Space.xxs)
        }
    }

    /// A table as wide as the text, in a fine frame, its header on surface-2 (the conversation's lines). Same numbers
    /// rule as the bubbles' table: numbers to the right with the decimals lined up, a closing "Total" in bold.
    private func framedTable(_ header: [String], _ rows: [[String]]) -> some View {
        let numeric = TableNumbers.columns(header: header, rows: rows)
        let fractions = numeric.reduce(into: [Int: Int]()) { out, c in out[c] = rows.map { TableNumbers.fractionDigits(c < $0.count ? $0[c] : "") }.max() ?? 0 }
        let total = rows.count > 1 && TableNumbers.isTotal(rows.last?.first ?? "")
        let shape = RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
        return Grid(alignment: .topLeading, horizontalSpacing: 0, verticalSpacing: 0) {
            GridRow {
                ForEach(Array(header.enumerated()), id: \.offset) { c, h in
                    inline(h).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, Space.sm).padding(.vertical, Space.xs + 2)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: numeric.contains(c) ? .trailing : .leading)
                        .background(Color.surface2)
                }
            }
            ForEach(Array(rows.enumerated()), id: \.offset) { i, row in
                let last = total && i == rows.count - 1
                Rectangle().fill(Color.border).frame(height: 1).gridCellUnsizedAxes(.horizontal)
                GridRow {
                    ForEach(0..<header.count, id: \.self) { c in
                        let cell = c < row.count ? row[c] : ""
                        inline(numeric.contains(c) ? TableNumbers.padded(cell, to: fractions[c] ?? 0) : cell).textStyle(.small)
                            .fontWeight(last ? .semibold : .regular)
                            .monospacedDigit()
                            .foregroundStyle(Color.text)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, Space.sm).padding(.vertical, Space.xs + 2)
                            .frame(maxWidth: .infinity, alignment: numeric.contains(c) ? .trailing : .leading)
                    }
                }
            }
        }
        .clipShape(shape)
        .overlay(shape.strokeBorder(Color.border, lineWidth: 1))
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Inline markdown. Each link gets its site's icon in front (once it's loaded) and an
    /// underline, like the original's links. "@Name" of a Bot is a mention: its colour, in bold.
    /// The inline markdown with its mentions marked, kept by text and who can be mentioned: parsing and marking
    /// every bubble on every redraw was a good part of switching chats (Alex, 22/10).
    private func marked(_ s: String) -> AttributedString {
        let key = (s + "\u{1}" + mentionTargets.map { "\($0.id)=\($0.name)" }.joined(separator: ",")) as NSString
        if let hit = InlineCache.shared.object(forKey: key) { return hit.value }
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        var attributed = (try? AttributedString(markdown: s, options: options)) ?? AttributedString(s)
        Mentions.mark(&attributed, mentionTargets)
        InlineCache.shared.setObject(InlineCache.Box(attributed), forKey: key)
        return attributed
    }
    /// Whether this text has a mention: only then the Text gets the renderer that finds them (a custom renderer
    /// takes every Text off SwiftUI's fast path).
    private func mentions(_ s: String) -> Bool {
        s.contains("@") && marked(s).runs.contains { $0.link.map(Mentions.isMention) ?? false }
    }

    private func inline(_ s: String) -> Text {
        var attributed = marked(s)
        guard attributed.runs.contains(where: { $0.link != nil }) else { return Text(attributed) }
        var out = Text("")
        var lastLink: URL?
        for run in attributed.runs {
            if let link = run.link, Mentions.isMention(link) {
                out = out + Text(AttributedString(attributed[run.range])).customAttribute(MentionRun(url: link, color: run.swiftUI.foregroundColor))
                lastLink = link
                continue
            }
            if let link = run.link, !Mentions.isMention(link) {
                attributed[run.range].underlineStyle = .single
                if link != lastLink, let icon = Favicons.shared.icon(for: link) {
                    out = out + Text(icon).baselineOffset(-2) + Text(" ")
                }
            }
            lastLink = run.link
            out = out + Text(AttributedString(attributed[run.range]))
        }
        return out
    }
}

/// Fenced code: monospaced, scrolls sideways, copy button.
public struct CodeBlock: View {
    let language: String?
    let code: String
    @State private var copied = false
    public init(language: String?, code: String) { self.language = language; self.code = code }

    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language ?? "código").textStyle(.caption).foregroundStyle(Color.textSubtle)
                Spacer()
                Button(copied ? "Copiado" : "Copiar") {
                    #if os(macOS)
                    NSPasteboard.general.clearContents(); NSPasteboard.general.setString(code, forType: .string)
                    #else
                    UIPasteboard.general.string = code
                    #endif
                    copied = true
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { copied = false }
                }
                .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                .accessibilityLabel(copied ? "Código copiado" : "Copiar código")
            }
            .padding(.horizontal, Space.sm).padding(.top, Space.xxs)
            ScrollView(.horizontal) {
                Text(code)
                    .scaledFont(size: TypeToken.small.size, design: .monospaced, relativeTo: .footnote)
                    .foregroundStyle(Color.text)
                    .padding(Space.sm)
            }
        }
        .background(RoundedRectangle(cornerRadius: Radius.md).fill(Color.bg))
        .overlay(RoundedRectangle(cornerRadius: Radius.md).stroke(Color.border, lineWidth: 1))
    }
}

/// Links in a message ([title](https://…) or bare URLs), in order, without repeats: the sources a Bot cited.
public func sourceLinks(in text: String) -> [(title: String, url: URL)] {
    var out: [(String, URL)] = [], seen = Set<String>()
    let md = SourceRegex.mdLink, bare = SourceRegex.bareURL
    let ns = text as NSString
    for m in md.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
        let url = ns.substring(with: m.range(at: 2))
        if let u = URL(string: url), seen.insert(url).inserted { out.append((ns.substring(with: m.range(at: 1)), u)) }
    }
    for m in bare.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
        let url = ns.substring(with: m.range).trimmingCharacters(in: CharacterSet(charactersIn: ".,;:"))
        if let u = URL(string: url), seen.insert(url).inserted { out.append((u.host() ?? url, u)) }
    }
    return out
}

/// The reply without a trailing "Fontes:" list made only of links (the chips show those).
public func withoutSourcesBlock(_ text: String) -> String {
    var lines = text.components(separatedBy: "\n")
    // A "Fontes: [a](u), [b](u)" line in the middle (a question after it): out, links and all.
    let inlineSources = SourceRegex.inlineSources
    if let last = lines.lastIndex(where: { !$0.trimmingCharacters(in: .whitespaces).isEmpty }) {
        lines = lines.enumerated().filter { i, line in
            guard i != last, inlineSources.firstMatch(in: line, range: NSRange(line.startIndex..., in: line)) != nil else { return true }
            let rest = line.replacingOccurrences(of: #"\[[^\]]*\]\([^)]*\)|https?://\S+|[,;·|.]|^[^:]*:"#, with: "", options: .regularExpression)
            return !rest.trimmingCharacters(in: .whitespaces).isEmpty   // only drop it when it's nothing but links
        }.map(\.element)
    }
    let cleaned = lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    // "Fontes: [A](u), [B](u)" on one line: split the header off so the rules below see it.
    if let i = lines.lastIndex(where: { !$0.trimmingCharacters(in: .whitespaces).isEmpty }),
       let r = lines[i].range(of: #"^\s*(\*\*)?((outras|mais|other)\s+)?(fontes?|sources?|refer[eê]ncias?)(\*\*)?\s*:(\*\*)?\s*"#, options: [.regularExpression, .caseInsensitive]),
       !lines[i][r.upperBound...].isEmpty {
        let rest = String(lines[i][r.upperBound...])
        lines[i] = "Fontes:"
        lines.insert(rest, at: i + 1)
    }
    let header = SourceRegex.header
    guard let start = lines.lastIndex(where: { header.firstMatch(in: $0, range: NSRange($0.startIndex..., in: $0)) != nil }) else {
        // No "Fontes:" header: trailing lines that are nothing but links count as the sources too.
        var cut = lines.count
        while cut > 0 {
            let line = lines[cut - 1].trimmingCharacters(in: .whitespaces)
            if line.isEmpty { cut -= 1; continue }
            let stripped = line.replacingOccurrences(of: #"\[[^\]]*\]\([^)]*\)|https?://\S+|^[-*•]\s*|[,;·|]"#, with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)
            guard stripped.isEmpty, !sourceLinks(in: line).isEmpty else { break }
            cut -= 1
        }
        let body = lines[..<cut].joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        return cut < lines.count && !body.isEmpty ? body : cleaned
    }
    let rest = lines[(start + 1)...].filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    guard !rest.isEmpty, rest.allSatisfy({ !sourceLinks(in: $0).isEmpty }) else { return cleaned }
    return lines[..<start].joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
}

/// Only the links of a trailing "Fontes:" list (what the chips show). Links written in the
/// sentences themselves stay there, with their site's icon, like the original.
public func trailingSourceLinks(in text: String) -> [(title: String, url: URL)] {
    inliningSources(text).leftover
}

/// A reply as the original shows it: the links of a trailing "Fontes:" list move onto the words in
/// the text that name their site ("Amazon", "KaBuM!", "Zoom"), so they read inline with the
/// site's icon. Links that match nothing are returned to be shown as chips.
public func inliningSources(_ text: String) -> (body: String, leftover: [(title: String, url: URL)]) {
    // Bubbles draw again on every change in the chat; a finished reply's text doesn't change, so its
    // sources are worked out once (several regexes per line, one per site name).
    if let hit = InliningCache.shared.object(forKey: text as NSString) { return (hit.body, hit.leftover) }
    let result = inliningSourcesUncached(text)
    InliningCache.shared.setObject(.init(result.body, result.leftover), forKey: text as NSString)
    return result
}

private enum InliningCache {
    final class Box {
        let body: String; let leftover: [(title: String, url: URL)]
        init(_ body: String, _ leftover: [(title: String, url: URL)]) { self.body = body; self.leftover = leftover }
    }
    nonisolated(unsafe) static let shared: NSCache<NSString, Box> = { let c = NSCache<NSString, Box>(); c.countLimit = 400; return c }()
}

private func inliningSourcesUncached(_ text: String) -> (body: String, leftover: [(title: String, url: URL)]) {
    let body = withoutSourcesBlock(text)
    guard body != text else { return (text, []) }
    var out = body
    var leftover: [(String, URL)] = []
    let already = Set(sourceLinks(in: body).map(\.url.absoluteString))
    // The links that were in the removed lines (wherever they were).
    for link in sourceLinks(in: text) where !already.contains(link.url.absoluteString) {
        var placed = false
        for name in candidateNames(link) {
            if let range = plainOccurrence(of: name, in: out) {
                out.replaceSubrange(range, with: "[\(out[range])](\(link.url.absoluteString))")
                placed = true
                break
            }
        }
        if !placed { leftover.append(link) }
    }
    return (out, leftover)
}

/// Words that may name a link's site in the text: the start of its title ("KaBuM! – AirPods" →
/// "KaBuM!"), then the site's name from its address ("magazineluiza.com.br" → "magazineluiza").
private func candidateNames(_ link: (title: String, url: URL)) -> [String] {
    var names: [String] = []
    let head = link.title.components(separatedBy: CharacterSet(charactersIn: "–—-|:(")).first?.trimmingCharacters(in: .whitespaces) ?? ""
    if head.count >= 3, head.count <= 40 { names.append(head) }
    if let host = link.url.host()?.lowercased() {
        let label = host.replacingOccurrences(of: "www.", with: "").components(separatedBy: ".").first ?? ""
        if label.count >= 3 { names.append(label) }
        if label == "magazineluiza" { names.append("Magalu"); names.append("Magazine Luiza") }
        if label == "mercadolivre" { names.append("Mercado Livre") }
    }
    return names
}

/// The first place `name` appears as whole words, outside any link already in the text.
private func plainOccurrence(of name: String, in text: String) -> Range<String.Index>? {
    let escaped = NSRegularExpression.escapedPattern(for: name)
    guard let re = try? NSRegularExpression(pattern: "(?<![\\p{L}\\p{N}\\[/.])" + escaped + "(?![\\p{L}\\p{N}\\]])", options: .caseInsensitive) else { return nil }
    let ns = text as NSString
    let links = SourceRegex.anyLink.matches(in: text, range: NSRange(location: 0, length: ns.length)).map(\.range)
    for m in re.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
        if links.contains(where: { NSIntersectionRange($0, m.range).length > 0 }) { continue }
        return Range(m.range, in: text)
    }
    return nil
}

/// "Fontes": the cited links as chips under a Bot's reply.
public struct SourcesRow: View {
    let links: [(title: String, url: URL)]
    public init(_ links: [(title: String, url: URL)]) { self.links = links }
    private static func host(_ u: URL) -> String { (u.host() ?? "").replacingOccurrences(of: "www.", with: "") }
    /// The site's name; when several links are on the same site, each one's own title.
    private func label(_ link: (title: String, url: URL)) -> String {
        let h = Self.host(link.url)
        guard links.filter({ Self.host($0.url) == h }).count > 1, link.title != link.url.absoluteString else { return h }
        return String(link.title.prefix(32)) + (link.title.count > 32 ? "…" : "")
    }
    public var body: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            FlowRow(spacing: Space.xxs) {
                ForEach(Array(links.prefix(8).enumerated()), id: \.offset) { i, link in
                    Link(destination: link.url) {
                        HStack(spacing: Space.xxs) {
                            if let icon = Favicons.shared.icon(for: link.url) { icon } else {
                                Text("\(i + 1)").textStyle(.caption).foregroundStyle(Color.textSubtle)
                            }
                            Text(label(link)).textStyle(.caption).foregroundStyle(Color.text).lineLimit(1)
                        }
                        .padding(.horizontal, Space.xs).scaledHeight(22, like: .caption)
                        .background(Capsule().fill(Color.surface2))
                    }
                    .help(link.title)
                    .accessibilityLabel("Fonte \(i + 1): \(link.title)")
                }
            }
        }
    }
}

/// Numbers in a table: which columns are numbers, how many decimals each cell has, and the padding that lines
/// the decimals up (figure spaces, as wide as a digit).
public enum TableNumbers {
    private static let number = try! NSRegularExpression(pattern: #"^[+\-−]?\s?(R\$|US\$|\$|€|£)?\s?[+\-−]?\d[\d.,\s]*(%|x|k|mil|mi|bi|tri|GB|MB|KB|TB|h|min|s|ms|kg|g|km|m)?\*{0,2}$"#, options: .caseInsensitive)
    static func isNumber(_ cell: String) -> Bool {
        let t = cell.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "**", with: "")
        return !t.isEmpty && number.firstMatch(in: t, range: NSRange(t.startIndex..., in: t)) != nil
    }
    /// Columns where every cell that says something is a number (at least two of them).
    public static func columns(header: [String], rows: [[String]]) -> Set<Int> {
        Set((0..<header.count).filter { c in
            let cells = rows.map { c < $0.count ? $0[c].trimmingCharacters(in: .whitespaces) : "" }.filter { !$0.isEmpty && $0 != "—" && $0 != "-" }
            return cells.count >= 2 && cells.allSatisfy(isNumber)
        })
    }
    /// Digits after the decimal mark: a comma (1.234,5) or a point that isn't thousands (1.5, not 1.500).
    public static func fractionDigits(_ cell: String) -> Int {
        let digits = cell.filter { $0.isNumber || $0 == "," || $0 == "." }
        if let comma = digits.lastIndex(of: ",") { let f = digits[digits.index(after: comma)...]; return f.contains(".") ? 0 : f.count }
        if let dot = digits.lastIndex(of: "."), digits.filter({ $0 == "." }).count == 1 { let n = digits[digits.index(after: dot)...].count; return n == 3 ? 0 : n }
        return 0
    }
    /// The cell with figure spaces where it has fewer decimals than the column (after its last digit, before a unit).
    public static func padded(_ cell: String, to fraction: Int) -> String {
        let missing = fraction - fractionDigits(cell)
        guard missing > 0, isNumber(cell), let last = cell.lastIndex(where: \.isNumber) else { return cell }
        let pad = (fractionDigits(cell) == 0 ? "\u{2008}" : "") + String(repeating: "\u{2007}", count: missing)
        var out = cell; out.insert(contentsOf: pad, at: out.index(after: last)); return out
    }
    public static func isTotal(_ cell: String) -> Bool {
        let t = cell.replacingOccurrences(of: "*", with: "").trimmingCharacters(in: .whitespaces).lowercased()
        return ["total", "soma", "totais", "total geral", "subtotal"].contains(t)
    }
}

/// Wraps its children onto new lines when they don't fit.
public struct FlowRow: SwiftUI.Layout {
    var spacing: CGFloat
    public init(spacing: CGFloat) { self.spacing = spacing }
    public func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0, maxX: CGFloat = 0
        for s in subviews {
            let size = s.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > width { x = 0; y += row + spacing; row = 0 }
            x += size.width + spacing; row = max(row, size.height); maxX = max(maxX, x)
        }
        return CGSize(width: min(maxX, width), height: y + row)
    }
    public func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for s in subviews {
            let size = s.sizeThatFits(.unspecified)
            if x > bounds.minX && x + size.width > bounds.maxX { x = bounds.minX; y += row + spacing; row = 0 }
            s.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing; row = max(row, size.height)
        }
    }
}

enum MarkdownCache {
    final class Box { let blocks: [MarkdownBlock]; init(_ b: [MarkdownBlock]) { blocks = b } }
    nonisolated(unsafe) static let shared: NSCache<NSString, Box> = { let c = NSCache<NSString, Box>(); c.countLimit = 800; return c }()
}


/// Someone a message can mention with "@Name": tapping it opens their chat (the app handles the
/// `bots-mention://<id>` link through the openURL environment).
public struct MentionTarget: Hashable {
    public let id: String
    public let name: String
    public let color: Color
    public init(id: String, name: String, color: Color) { self.id = id; self.name = name; self.color = color }
}

private struct MentionTargetsKey: EnvironmentKey { static let defaultValue: [MentionTarget] = [] }
extension EnvironmentValues {
    /// The Bots a chat's messages can mention; set once on the conversation.
    public var mentionTargets: [MentionTarget] {
        get { self[MentionTargetsKey.self] }
        set { self[MentionTargetsKey.self] = newValue }
    }
}

/// "@Name" marked like WhatsApp's mentions: in bold, in the person's colour, and tappable.
public enum Mentions {
    public static let scheme = "bots-mention"
    public static func isMention(_ url: URL) -> Bool { url.scheme == scheme }
    /// The id of the one mentioned, for a mention link.
    public static func target(of url: URL) -> String? { isMention(url) ? url.host() : nil }

    /// Where each "@Name" of a target is in `plain`; longer names first, so "@Ana Luz" beats "@Ana".
    public static func ranges(in plain: String, _ targets: [MentionTarget]) -> [(range: Range<String.Index>, target: MentionTarget)] {
        guard !targets.isEmpty, plain.contains("@") else { return [] }
        var found: [(range: Range<String.Index>, target: MentionTarget)] = []
        for t in targets.sorted(by: { $0.name.count > $1.name.count }) where !t.name.isEmpty {
            var from = plain.startIndex
            // Case only, accents count: the same rule that decides who's woken (a "@Joao" marked for
            // João woke nobody), so what's marked is who gets the message.
            while let r = plain.range(of: "@" + t.name, options: [.caseInsensitive], range: from..<plain.endIndex) {
                from = r.upperBound
                if r.upperBound < plain.endIndex, plain[r.upperBound].isLetter || plain[r.upperBound].isNumber || plain[r.upperBound] == "_" { continue }   // "@Anabel" isn't "@Ana"
                // Inside a word or an address: "joao@ana.com" isn't "@Ana".
                if r.lowerBound > plain.startIndex {
                    let before = plain[plain.index(before: r.lowerBound)]
                    if before.isLetter || before.isNumber || "_.@-".contains(before) { continue }
                }
                guard !found.contains(where: { $0.range.overlaps(r) }) else { continue }
                found.append((r, t))
            }
        }
        return found
    }

    /// Marks every "@Name" of a target in `text`.
    /// `ink` replaces each target's colour (on your own bubble, which is already coloured).
    public static func mark(_ text: inout AttributedString, _ targets: [MentionTarget], ink: Color? = nil) {
        let plain = String(text.characters)
        for (r, t) in ranges(in: plain, targets) {
            guard let link = URL(string: "\(scheme)://\(t.id)"), let range = Range(NSRange(r, in: plain), in: text) else { continue }
            text[range].link = link
            text[range].foregroundColor = ink ?? t.color
            text[range].inlinePresentationIntent = .stronglyEmphasized
        }
    }
}


/// Inline markdown already parsed and marked (MarkdownView.marked).
enum InlineCache {
    final class Box { let value: AttributedString; init(_ v: AttributedString) { value = v } }
    nonisolated(unsafe) static let shared: NSCache<NSString, Box> = { let c = NSCache<NSString, Box>(); c.countLimit = 2000; return c }()
}

/// Marks a mention's run inside a Text, so the renderer below knows where it was drawn (and, in lines, its pill's colour).
struct MentionRun: TextAttribute { let url: URL; var color: Color? = nil }

/// Mention runs from Texts made outside this file (your bubble, the board's notes).
public extension Mentions {
    static func text(_ a: AttributedString) -> Text {
        guard a.runs.contains(where: { $0.link.map(isMention) ?? false }) else { return Text(a) }
        var out = Text("")
        for run in a.runs {
            let piece = Text(AttributedString(a[run.range]))
            out = out + (run.link.map(isMention) == true ? piece.customAttribute(MentionRun(url: run.link!, color: run.swiftUI.foregroundColor)) : piece)
        }
        return out
    }
}

/// Where each mention sits in a Text, as it was last drawn.
final class MentionSpots { var spots: [(rect: CGRect, url: URL)] = [] }

/// Draws the Text as usual and notes the mentions' rectangles.
/// `pills`: only the mentions' pills, in their Bot's colour, no text (drawn under the text itself, which may be
/// selectable: the Mac doesn't run a renderer on selectable text).
struct MentionSpotsRenderer: TextRenderer {
    var box = MentionSpots()
    var pills = false
    func draw(layout: Text.Layout, in ctx: inout GraphicsContext) {
        var found: [(CGRect, URL)] = []
        for line in layout {
            for run in line {
                if let m = run[MentionRun.self] {
                    let rect = run.typographicBounds.rect
                    found.append((rect, m.url))
                    if pills, let color = m.color {
                        let pill = rect.insetBy(dx: -2, dy: 0)
                        ctx.fill(Path(roundedRect: pill, cornerRadius: min(Radius.sm, pill.height / 2), style: .continuous), with: .color(color.opacity(0.16)))
                    }
                }
                if !pills { ctx.draw(run) }
            }
        }
        if !pills { box.spots = found }
    }
}

/// On the Mac: the pointing hand over a mention, and a click on it opens that Bot's chat, even
/// in selectable text (which keeps the I-beam and swallows link clicks).
private struct MentionPointer: ViewModifier {
    @State private var box = MentionSpots()
    @State private var hand = false
    @Environment(\.openURL) private var openURL
    @Environment(\.chatLines) private var pills
    @ViewBuilder func body(content: Content) -> some View {
        #if os(macOS)
        content
            .textRenderer(MentionSpotsRenderer(box: box))
            .background(alignment: .topLeading) { if pills { pillsUnder(content) } }
            .onContinuousHover { phase in
                var over = false
                if case .active(let p) = phase { over = box.spots.contains { $0.rect.insetBy(dx: -1, dy: -1).contains(p) } }
                guard over != hand else { return }
                hand = over
                if over { NSCursor.pointingHand.push() } else { NSCursor.pop() }
            }
            .simultaneousGesture(SpatialTapGesture().onEnded { tap in
                if let hit = box.spots.first(where: { $0.rect.insetBy(dx: -1, dy: -1).contains(tap.location) }) { openURL(hit.url) }
            })
            .onDisappear { if hand { NSCursor.pop(); hand = false } }
        #else
        if pills { content.background(alignment: .topLeading) { pillsUnder(content) } } else { content }
        #endif
    }
    /// The same text laid out again under it, drawing only the pills (in the conversation's lines).
    private func pillsUnder(_ content: Content) -> some View {
        content.textRenderer(MentionSpotsRenderer(pills: true)).textSelection(.disabled)
            .allowsHitTesting(false).accessibilityHidden(true)
    }
}

extension View {
    /// Mentions in this Text: the hand on hover and a click that opens the chat (Mac).
    @ViewBuilder func mentionPointer(_ active: Bool = true) -> some View { if active { modifier(MentionPointer()) } else { self } }
}

/// Compiled once: these ran for every message on each redraw (Pessoa1's hang report, 19/10).
private enum SourceRegex {
    static let mdLink = try! NSRegularExpression(pattern: #"\[([^\]]{1,200})\]\((https?://[^)\s]+)\)"#)
    static let bareURL = try! NSRegularExpression(pattern: #"(?<![(\[])https?://[^\s)\]>]+"#)
    static let inlineSources = try! NSRegularExpression(pattern: #"^\s*(\*\*)?((outras|mais|other)\s+)?(fontes?|sources?|refer[eê]ncias?)(\*\*)?\s*:(\*\*)?\s*\S"#, options: .caseInsensitive)
    static let header = try! NSRegularExpression(pattern: #"^\s*(#{1,3}\s*)?(\*\*)?\s*((outras|mais|other)\s+)?(fontes?|sources?|refer[eê]ncias?|links?)\s*:?\s*(\*\*)?\s*:?\s*$"#, options: .caseInsensitive)
    static let anyLink = try! NSRegularExpression(pattern: #"\[[^\]]*\]\([^)]*\)"#)
}
