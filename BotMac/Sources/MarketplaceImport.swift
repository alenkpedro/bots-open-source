// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation

// A Bot from the public marketplace (x.ai/bot/marketplace/bots/<slug>), turned into a BotTemplate.
// Reads only the public page, as a browser shows it: its name, what it does, the facts it starts
// with (memories), its skills (name and when to use), and, as part of its job, the routines and apps
// it's meant for. Nothing else is taken, and nothing is sent anywhere but that one page.

enum MarketplaceImport {
    struct Failure: LocalizedError {
        let errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }

    /// Accepts "x.ai/bot/marketplace/bots/pg", with or without https, query or trailing slash.
    static func pageURL(from text: String) -> URL? {
        var s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !s.contains("://") { s = "https://" + s }
        guard let url = URL(string: s), let host = url.host?.lowercased(),
              host == "x.ai" || host == "www.x.ai" else { return nil }
        let parts = url.path.split(separator: "/").map(String.init)
        guard parts.count == 4, parts[0] == "bot", parts[1] == "marketplace", parts[2] == "bots",
              parts[3].range(of: #"^[A-Za-z0-9_-]{1,80}$"#, options: .regularExpression) != nil else { return nil }
        return URL(string: "https://x.ai/bot/marketplace/bots/\(parts[3])")
    }

    static func fetch(_ text: String) async throws -> BotTemplate {
        guard let url = pageURL(from: text) else {
            throw Failure("Esse link não é de um Bot compartilhado. Para importar arquivos .bots, use Escolher arquivos.")
        }
        var req = URLRequest(url: url, timeoutInterval: 20)
        req.setValue("text/html", forHTTPHeaderField: "Accept")
        let (data, response) = try await URLSession.shared.data(for: req)
        guard (response as? HTTPURLResponse)?.statusCode == 200, let html = String(data: data, encoding: .utf8) else {
            throw Failure("Não achei esse Bot pelo link.")
        }
        return try template(fromPage: html, slug: url.lastPathComponent)
    }

    // MARK: reading the page

    struct Page: Decodable {
        let name: String
        var description: String?
        var categories: [String]?
        var instructions: String?
        var memories: [Item]?
        var skills: [Item]?
        var routines: [Item]?
        var integrations: [Item]?
        struct Item: Decodable { var name: String?; var description: String?; var content: String?; var summary: String? }
    }

    static func template(fromPage html: String, slug: String) throws -> BotTemplate {
        let flight = flightData(html)
        guard let page = templateObject(in: flight) else {
            // An older or simpler page: at least the name and the summary.
            guard let name = meta(html, property: "og:title")?.components(separatedBy: " · ").first, !name.isEmpty else {
                throw Failure("Não deu para ler esse Bot pelo link.")
            }
            return BotTemplate(name: name, label: nil, description: meta(html, name: "description") ?? "", avatarSeed: "mkt-\(slug)", skills: [])
        }
        let text = { (s: String?) -> String in resolve(s ?? "", in: flight).trimmingCharacters(in: .whitespacesAndNewlines) }

        var job = [text(page.description)]
        if !text(page.instructions).isEmpty { job.append(text(page.instructions)) }
        let routines = (page.routines ?? []).compactMap { r -> String? in
            let n = text(r.name), s = text(r.summary ?? r.description)
            return n.isEmpty ? nil : s.isEmpty ? "- \(n)" : "- \(n): \(s)"
        }
        if !routines.isEmpty { job.append("Rotinas para combinar com a pessoa:\n" + routines.joined(separator: "\n")) }
        let apps = (page.integrations ?? []).compactMap { i -> String? in
            let n = text(i.name), d = text(i.description)
            return n.isEmpty ? nil : d.isEmpty ? "- \(n)" : "- \(n): \(d)"
        }
        if !apps.isEmpty { job.append("Aplicativos que ajudam (se estiverem conectados):\n" + apps.joined(separator: "\n")) }

        var used = Set<String>()
        let skills = (page.skills ?? []).compactMap { s -> BotTemplate.Skill? in
            let name = text(s.name)
            guard !name.isEmpty else { return nil }
            var skillSlug = String(slugify("\(slug)-\(name)").prefix(40))
            while used.contains(skillSlug) { skillSlug += "-2" }
            used.insert(skillSlug)
            let when = text(s.description), body = text(s.content)
            return BotTemplate.Skill(name: name, slug: skillSlug, whenToUse: when, instructions: body.isEmpty ? when : body)
        }
        let memories = (page.memories ?? []).map { text($0.description ?? $0.content) }.filter { !$0.isEmpty }.flatMap { pieces($0) }
        let label = (page.categories ?? []).first { !$0.lowercased().hasPrefix("from ") }

        return BotTemplate(name: page.name, label: label, description: job.filter { !$0.isEmpty }.joined(separator: "\n\n"),
                           avatarSeed: "mkt-\(slug)", skills: skills, memories: memories.isEmpty ? nil : memories)
    }

    /// The page's data stream (Next.js sends it as `self.__next_f.push([1,"…"])` chunks).
    static func flightData(_ html: String) -> String {
        let pattern = #"self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)"#
        guard let re = try? NSRegularExpression(pattern: pattern) else { return "" }
        let ns = html as NSString
        return re.matches(in: html, range: NSRange(location: 0, length: ns.length)).compactMap { m in
            let raw = ns.substring(with: m.range(at: 1))
            return try? JSONDecoder().decode(String.self, from: Data("\"\(raw)\"".utf8))
        }.joined()
    }

    /// The `"template":{…}` object in the stream.
    static func templateObject(in flight: String) -> Page? {
        guard let start = flight.range(of: #""template":{"#) else { return nil }
        let chars = Array(flight.utf8[flight.utf8.index(before: start.upperBound)...])
        var depth = 0, inString = false, escaped = false
        for (i, c) in chars.enumerated() {
            if inString {
                if escaped { escaped = false } else if c == UInt8(ascii: "\\") { escaped = true } else if c == UInt8(ascii: "\"") { inString = false }
                continue
            }
            if c == UInt8(ascii: "\"") { inString = true }
            else if c == UInt8(ascii: "{") { depth += 1 }
            else if c == UInt8(ascii: "}") {
                depth -= 1
                if depth == 0 { return try? JSONDecoder().decode(Page.self, from: Data(chars[...i])) }
            }
        }
        return nil
    }

    /// Long texts come as a reference ("$42") to a text chunk elsewhere in the stream ("42:T49a,…",
    /// the length in UTF-8 bytes, in hex).
    static func resolve(_ value: String, in flight: String) -> String {
        guard value.range(of: #"^\$[0-9a-f]+$"#, options: .regularExpression) != nil else { return value }
        let id = String(value.dropFirst())
        guard let re = try? NSRegularExpression(pattern: "(?<![0-9a-f])\(id):T([0-9a-f]+),"),
              let m = re.firstMatch(in: flight, range: NSRange(flight.startIndex..., in: flight)),
              let lengthRange = Range(m.range(at: 1), in: flight), let end = Range(m.range, in: flight)?.upperBound,
              let length = Int(flight[lengthRange], radix: 16) else { return "" }
        let bytes = Array(flight.utf8[end...])
        return String(decoding: bytes.prefix(length), as: UTF8.self)
    }

    static func meta(_ html: String, property: String? = nil, name: String? = nil) -> String? {
        let key = property.map { #"property=""# + $0 + #"""# } ?? #"name=""# + (name ?? "") + #"""#
        guard let r = html.range(of: #"<meta "# + key + #" content=""#) else { return nil }
        let rest = html[r.upperBound...]
        guard let end = rest.firstIndex(of: "\"") else { return nil }
        return String(rest[..<end])
            .replacingOccurrences(of: "&amp;", with: "&").replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&#x27;", with: "'").replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&gt;", with: ">")
    }

    /// A memory holds at most 500 characters: longer ones are split between sentences.
    static func pieces(_ text: String, max: Int = 500) -> [String] {
        guard text.count > max else { return [text] }
        var out: [String] = [], current = ""
        text.enumerateSubstrings(in: text.startIndex..., options: .bySentences) { sentence, _, _, _ in
            guard var sentence = sentence?.trimmingCharacters(in: .whitespacesAndNewlines), !sentence.isEmpty else { return }
            if sentence.count > max { sentence = String(sentence.prefix(max - 1)) + "…" }
            if current.count + sentence.count + 1 > max { out.append(current); current = sentence }
            else { current = current.isEmpty ? sentence : current + " " + sentence }
        }
        if !current.isEmpty { out.append(current) }
        return out
    }

    static func slugify(_ s: String) -> String {
        let folded = s.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: nil).lowercased()
        let dashed = folded.map { $0.isLetter || $0.isNumber ? $0 : "-" }
        let slug = String(dashed).split(separator: "-").joined(separator: "-")
        return String(slug.prefix(40)).isEmpty ? "skill" : String(slug.prefix(40))
    }
}
