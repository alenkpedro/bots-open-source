// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import WebKit

// Living pages (Alex, 21/10/2026, after Grok's "pages"): the make_pdf report that stays alive. The
// Bot writes it, you edit it, and a routine can keep it up to date. Spec: Iago, bots-paginas/previa.html.
// The body is the same simple HTML as make_pdf, with the botd's ids on each block (data-b, pages.ts)
// and data-changed on the blocks its last update touched (the app adds it from pages.changed: PageText.marking). The look is the PDF's (Inter, pdf.ts's scale),
// so Exportar PDF comes out like the screen.

/// A page as the chat and the page's screen know it.
public struct PageInfo: Identifiable, Equatable, Sendable {
    public enum State: Equatable, Sendable {
        /// The botd is still writing it: a skeleton, no button.
        case writing
        case ready
        /// The Bot (or its routine) is updating it right now: editing waits.
        case updating
        /// Gone: only the line of text (e.g. "o PDF de 20 out continua salvo").
        case deleted(note: String?)
    }
    public let id: String
    public var title: String
    public var bot: String
    /// The Bot's avatar seed (its colour).
    public var botSeed: String
    public var version: Int
    public var updatedAt: Date
    /// The routine that keeps it up to date, in words ("Toda segunda, 9h"); nil when none.
    public var routine: String?
    public var html: String
    public var state: State
    /// This version is your own edit (so, while editing, it's the new base and not the Bot's update).
    public var byYou: Bool

    public init(id: String, title: String, bot: String, botSeed: String, version: Int, updatedAt: Date,
                routine: String? = nil, html: String, state: State = .ready, byYou: Bool = false) {
        self.id = id; self.title = title; self.bot = bot; self.botSeed = botSeed; self.version = version
        self.updatedAt = updatedAt; self.routine = routine; self.html = html; self.state = state; self.byYou = byYou
    }
}

/// One saved version, for the Versões menu ("Versão 3 · Você · dom 18:40 · editou o texto").
public struct PageVersion: Identifiable, Equatable, Sendable {
    public var id: Int { number }
    public let number: Int
    /// "Rafa", or "Você" for your own edits.
    public let author: String
    public let date: Date
    /// What happened in it: "rotina", "editou o texto", the request ("põe o atrasado em cima"), "criou".
    public let note: String
    public init(number: Int, author: String, date: Date, note: String) {
        self.number = number; self.author = author; self.date = date; self.note = note
    }
}

/// What the page's screen asks the app to do. Every one is optional: the app wires what it has.
public struct PageActions {
    /// Your edit, whole, with the version it was made on (the botd spots a conflict with it).
    public var save: (_ html: String, _ baseVersion: Int) -> Void = { _, _ in }
    /// "Pedir mudança ao Rafa…": the request goes to the page, not to the chat.
    public var ask: (String) -> Void = { _ in }
    public var exportPDF: () -> Void = {}
    public var copyLink: () -> Void = {}
    /// Opens the routine; with none, "Manter atualizada…".
    public var routine: () -> Void = {}
    public var stopUpdating: () -> Void = {}
    public var delete: () -> Void = {}
    /// Shows that version (the app swaps the page's html and version).
    public var pickVersion: (Int) -> Void = { _ in }
    /// Brings that version back as a new one (the current stays in the list).
    public var restore: (Int) -> Void = { _ in }
    /// The conflict notice: see the Bot's version, or merge yours into it.
    public var seeTheirs: () -> Void = {}
    public var merge: () -> Void = {}
    public var openLink: (URL) -> Void = { _ in }
    /// "Abrir" on a line of the team's blocks (data-team): that chat.
    public var openChat: (String) -> Void = { _ in }
    public var close: () -> Void = {}
    /// The bar under a selected passage (SelectionBar.swift): the page's Bot rewrites or explains it, the text
    /// as it's written. nil: no bar.
    public var assist: ((PageAssistRequest) -> AsyncThrowingStream<String, Error>)? = nil
    public init() {}
}

/// The team now, for the blocks the app draws in a page (<section data-team=…>) and the live pieces
/// (window.bots.team): what waits on you, what finished, the next routines, the heat map and who's doing
/// what (Alex, 29/10, after Grok Bot's dashboards). Read from what the app already has, live, no Bot run.
public struct PageTeam: Equatable, Sendable {
    public struct Member: Equatable, Sendable {
        public let id: String, name: String, seed: String
        /// working | waiting | queued | paused | free
        public let state: String
        /// What it's doing, in words ("Resumo da newsletter"); empty when free.
        public let doing: String
        public init(id: String, name: String, seed: String, state: String, doing: String) {
            self.id = id; self.name = name; self.seed = seed; self.state = state; self.doing = doing
        }
    }
    public struct Item: Equatable, Sendable {
        public let bot: String, seed: String, text: String
        /// "há 5 min", "amanhã 9:00".
        public let when: String
        public let chat: String?
        public init(bot: String, seed: String, text: String, when: String, chat: String?) {
            self.bot = bot; self.seed = seed; self.text = text; self.when = when; self.chat = chat
        }
    }
    public struct Heat: Equatable, Sendable {
        public let bot: String, seed: String
        public let counts: [Int]
        public init(bot: String, seed: String, counts: [Int]) { self.bot = bot; self.seed = seed; self.counts = counts }
    }
    public var members: [Member] = []
    public var waiting: [Item] = []
    public var finished: [Item] = []
    public var routines: [Item] = []
    /// The heat map's days, oldest first ("24/10").
    public var days: [String] = []
    public var heat: [Heat] = []
    public init() {}

    /// As the page's script reads it, with each Bot's colour for this scheme.
    func json(dark: Bool) -> String {
        let hue = { (seed: String) in WidgetPage.hex(BotHue.color(for: seed), dark: dark) }
        let item = { (i: Item) -> [String: Any] in ["bot": i.bot, "color": hue(i.seed), "text": i.text, "when": i.when, "chat": i.chat ?? ""] }
        let obj: [String: Any] = [
            "bots": members.map { ["id": $0.id, "name": $0.name, "color": hue($0.seed), "state": $0.state, "doing": $0.doing] },
            "waiting": waiting.map(item), "finished": finished.map(item), "routines": routines.map(item),
            "days": days, "heat": heat.map { ["bot": $0.bot, "color": hue($0.seed), "counts": $0.counts] },
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: obj), let text = String(data: data, encoding: .utf8) else { return "null" }
        return text
    }
}

// MARK: - Words and dates

public enum PageText {
    /// "seg 9:00", "hoje 9:00", "ontem 18:40", "27 out" (older than a week).
    public static func when(_ date: Date, now: Date = Date()) -> String {
        let cal = Calendar.current
        let pt = Locale(identifier: "pt_BR")
        let hour = date.formatted(.dateTime.hour(.defaultDigits(amPM: .omitted)).minute().locale(pt))
        if cal.isDate(date, inSameDayAs: now) { return "hoje \(hour)" }
        if let y = cal.date(byAdding: .day, value: -1, to: now), cal.isDate(date, inSameDayAs: y) { return "ontem \(hour)" }
        if now.timeIntervalSince(date) < 6 * 86_400, date < now {
            let day = date.formatted(.dateTime.weekday(.abbreviated).locale(pt)).replacingOccurrences(of: ".", with: "")
            return "\(day) \(hour)"
        }
        return date.formatted(.dateTime.day().month(.abbreviated).locale(pt)).replacingOccurrences(of: ".", with: "")
    }

    /// The card's line: "agora há pouco" for the first ten minutes, then when().
    public static func ago(_ date: Date, now: Date = Date()) -> String {
        now.timeIntervalSince(date) < 600 ? "agora há pouco" : when(date, now: now)
    }

    /// The iPhone's bar has room for little: "Canal Exemplo: semana 43" → "Semana 43".
    public static func short(_ title: String) -> String {
        guard let r = title.range(of: ": "), title[r.upperBound...].count >= 3 else { return title }
        let rest = String(title[r.upperBound...])
        return rest.prefix(1).uppercased() + rest.dropFirst()
    }

    /// The green marks: `data-changed` on the blocks (data-b) the Bot's last update touched (pages.changed).
    /// The botd keeps only the ids; the app marks them when it shows the page.
    public static func marking(_ html: String, changed: [String]) -> String {
        guard !changed.isEmpty else { return html }
        var s = html
        for id in Set(changed) where !id.isEmpty {
            let quoted = NSRegularExpression.escapedPattern(for: id)
            s = s.replacingOccurrences(of: #"(<[A-Za-z][A-Za-z0-9]*\b[^>]*?\sdata-b\s*=\s*(["'])"# + quoted + #"\2)(?![^>]*\sdata-changed)"#,
                                       with: "$1 data-changed", options: .regularExpression)
        }
        return s
    }

    /// "Atualiza toda segunda, 9h" from the routine's words ("Toda segunda, 9h").
    static func keeps(_ routine: String) -> String {
        "Atualiza " + routine.prefix(1).lowercased() + routine.dropFirst()
    }
}

// MARK: - The document

enum PageDocument {
    enum Mode { case read, edit, thumb, print }

    /// What the Bot wrote, without anything that runs or loads by itself (the botd cleans it too:
    /// this is the second lock, the page shows in a web view with our own script).
    static func clean(_ html: String) -> String {
        // The Bot's <style> and live pieces (pages.ts cleanPage) stay: set aside while the rest is cleaned.
        var kept: [String] = []
        var s = html.replacingOccurrences(of: "\u{0}", with: "")
        for pattern in [#"<figure\b[^>]*\bdata-live\b[^>]*>\s*<template\b[^>]*>[\s\S]*?</template\s*>\s*</figure\s*>"#,
                        #"<style\b[^>]*>[\s\S]*?</style\s*>"#] {
            guard let re = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { continue }
            for m in re.matches(in: s, range: NSRange(s.startIndex..., in: s)).reversed() {
                guard let r = Range(m.range, in: s) else { continue }
                var piece = String(s[r])
                if piece.lowercased().hasPrefix("<style") { piece = cleanCSS(piece) }
                kept.append(piece)
                s.replaceSubrange(r, with: "\u{0}\(kept.count - 1)\u{0}")
            }
        }
        let rules: [(String, String)] = [
            (#"<\s*(script|style|iframe|object|embed)\b[\s\S]*?<\s*/\s*\1\s*>"#, ""),
            (#"<\s*/?\s*(script|style|iframe|object|embed|link|meta|base)\b[^>]*>"#, ""),
            (#"\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#, ""),
            (#"(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2"#, "$1=\"#\""),
        ]
        for (pattern, with) in rules {
            s = s.replacingOccurrences(of: pattern, with: with, options: [.regularExpression, .caseInsensitive])
        }
        for (i, piece) in kept.enumerated() { s = s.replacingOccurrences(of: "\u{0}\(i)\u{0}", with: piece) }
        return s
    }

    /// The second lock on the Bot's CSS (pages.ts cleanCss): nothing it names loads from outside.
    static func cleanCSS(_ style: String) -> String {
        var s = style
        for (pattern, with) in [(#"@import\b[^;]*;?"#, ""), (#"url\(\s*(?!["']?\s*data:)[^)]*\)"#, "none"),
                                (#"(["'])\s*(https?:|//|ftp:)[^"']*\1"#, "$1$1"), (#"expression\s*\(|-moz-binding|behavior\s*:"#, "")] {
            s = s.replacingOccurrences(of: pattern, with: with, options: [.regularExpression, .caseInsensitive])
        }
        return s
    }

    /// Inter as a data: URL (the web view runs in another process and doesn't see the font the app registered).
    static let interFace: String = {
        guard let url = Bundle.module.url(forResource: "Inter", withExtension: "ttf", subdirectory: "Fonts"),
              let data = try? Data(contentsOf: url) else { return "" }
        return "@font-face { font-family: Inter; src: url(data:font/ttf;base64,\(data.base64EncodedString())) format(\"truetype\"); font-weight: 100 900; }"
    }()

    static func vars(scheme: ColorScheme, accent: Color) -> String {
        let dark = scheme == .dark
        let pairs: [(String, Color)] = [("--text", .text), ("--muted", .textMuted), ("--subtle", .textSubtle), ("--surface", .surface),
                                        ("--surface2", .surface2), ("--border", .border), ("--success", .success), ("--accent", accent)]
        // The app's scheme, not the system's: a light app on a dark Mac kept a dark canvas under dark text.
        return pairs.map { "\($0.0): \(WidgetPage.hex($0.1, dark: dark));" }.joined(separator: " ") + " color-scheme: \(dark ? "dark" : "light");"
    }

    /// The whole page: the cover (Bot · date, title) over the Bot's body, in pdf.ts's design on screen.
    static func html(_ page: PageInfo, mode: Mode, phone: Bool, vars: String) -> String {
        let pt = Locale(identifier: "pt_BR")
        let date = page.updatedAt.formatted(.dateTime.day().month(.abbreviated).year().locale(pt)).replacingOccurrences(of: ".", with: "")
        let by = [page.bot, date, phone ? "Versão \(page.version)" : nil].compactMap { $0 }.joined(separator: " · ")
        return """
        <!doctype html><html lang="pt-BR"><head><meta charset="utf-8">\(WidgetPage.csp)
        <style>\(interFace)
        :root { \(vars) }
        \(css(phone: phone))
        \(PageCharts.css)
        \(mode == .thumb ? thumbCSS : mode == .print ? printCSS : "")
        </style></head><body class="\(mode == .edit ? "editing" : "")">
        <div class="page"><header class="cover"><div class="by"><span class="dot"></span>\(escape(by))</div>
        <h1>\(escape(page.title))</h1></header>
        <main\(mode == .edit ? " contenteditable=\"true\"" : "")>\(PageCharts.bars(PageCharts.render(clean(page.html), locked: mode == .edit)))</main></div>
        \(mode == .thumb || mode == .print ? "" : script(edit: mode == .edit))
        </body></html>
        """
    }

    static func escape(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
    }

    /// pdf.ts's scale, on screen (Iago): title 30/650, lead 17 muted, section 19/620, text 15/1.6 on
    /// the Mac and 16/1.55 on the iPhone, 720 wide at most. Change marks: success at 10% and a 3 pt bar.
    static func css(phone: Bool) -> String {
        """
        * { box-sizing: border-box; }
        html, body { margin: 0; background: transparent; color: var(--text); -webkit-text-size-adjust: 100%; }
        body { font-family: Inter, -apple-system, system-ui, sans-serif; font-size: \(phone ? 16 : 15)px; line-height: \(phone ? 1.55 : 1.6);
          letter-spacing: -0.005em; font-feature-settings: "cv11", "ss01"; }
        .page { max-width: 720px; margin: 0 auto; padding: \(phone ? "8px 22px 160px" : "28px 32px 120px"); }
        .by { display: flex; align-items: center; gap: 8px; font-size: 11px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
        .dot { width: 9px; height: 9px; border-radius: 3px; background: var(--accent); }
        h1 { font-size: \(phone ? 26 : 30)px; line-height: 1.15; font-weight: 650; letter-spacing: -0.02em; margin: 10px 0 6px; }
        main > p.lead:first-child, p.lead, .subtitle { font-size: 17px; line-height: 1.5; color: var(--muted); margin: 0 0 20px; }
        h2 { font-size: 19px; font-weight: 620; letter-spacing: -0.01em; margin: 28px 0 10px; }
        h3 { font-size: 16px; font-weight: 600; margin: 18px 0 6px; }
        p { margin: 0 0 12px; }
        ul, ol { margin: 0 0 14px; padding-left: 22px; }
        li { margin: 0 0 6px; }
        a { color: var(--accent); text-decoration: none; }
        strong, b { font-weight: 620; }
        blockquote { margin: 0 0 14px; padding: 10px 14px; border-left: 3px solid var(--border); background: var(--surface); border-radius: 0 8px 8px 0; }
        table { width: 100%; border-collapse: collapse; margin: 0 0 16px; font-size: 0.93em; }
        th { text-align: left; font-weight: 600; color: var(--muted); font-size: 0.8em; text-transform: uppercase; letter-spacing: 0.04em; border-bottom: 1.5px solid var(--border); padding: 6px 8px; }
        td { border-bottom: 1px solid var(--border); padding: 7px 8px; vertical-align: top; }
        .card { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px 4px; margin: 0 0 12px; }
        .card h3 { margin-top: 0; }
        .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(\(phone ? 90 : 150)px, 1fr)); gap: 8px; margin: 0 0 16px; }
        .grid .card { margin: 0; }
        .meta { font-size: 0.87em; color: var(--muted); }
        .tag { display: inline-block; font-size: 0.75em; font-weight: 600; padding: 1px 8px; border-radius: 99px; background: var(--surface2); color: var(--muted); margin-right: 4px; }
        hr { border: 0; border-top: 1px solid var(--border); margin: 20px 0; }
        code { font: 0.87em ui-monospace, Menlo, monospace; background: var(--surface); padding: 1px 4px; border-radius: 4px; }
        img { max-width: 100%; }
        [data-changed] { background: color-mix(in srgb, var(--success) 10%, transparent); box-shadow: inset 3px 0 0 var(--success);
          border-radius: 4px; padding: 4px 10px; margin-left: -10px; margin-right: -10px; transition: background .6s, box-shadow .6s; }
        [data-changed].seen { background: transparent; box-shadow: none; }
        /* The selected passage keeps its colour while the bar has the keyboard, and the Bot's words come into a mark. */
        ::selection, ::highlight(bots-pick) { background-color: color-mix(in srgb, var(--accent) 30%, transparent); }
        .bots-rw { background: color-mix(in srgb, var(--accent) 20%, transparent); border-radius: 3px; -webkit-box-decoration-break: clone; box-decoration-break: clone;
          transition: background-color .32s cubic-bezier(.22,1,.36,1); }
        .bots-rw.going { background: color-mix(in srgb, var(--accent) 12%, transparent); }
        main[contenteditable] { outline: none; }
        main[contenteditable] > *:focus-within, main[contenteditable] > .here { box-shadow: 0 0 0 1.5px var(--accent); border-radius: 6px; }
        #bar { position: absolute; display: none; gap: 2px; padding: 3px; border-radius: 8px; background: var(--surface2); border: 1px solid var(--border);
          box-shadow: 0 4px 14px rgba(0,0,0,.18); z-index: 9; }
        #bar button { all: unset; width: 26px; height: 24px; display: grid; place-items: center; border-radius: 5px; font: 600 12px Inter, system-ui; color: var(--text); cursor: default; }
        #bar button:hover { background: var(--surface); }
        \(blocksCSS(phone: phone))
        """
    }

    /// The ready-made blocks (Alex, 22/10, after Grok Bot's pages): numbers that stand out, a grid of cards,
    /// a row of bars per item, tabs and the sources. The Bot writes plain HTML with these classes; the look is here.
    static func blocksCSS(phone: Bool) -> String {
        """
        .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(\(phone ? 128 : 150)px, 1fr)); gap: 18px 24px; margin: 8px 0 26px; }
        .stat b, .stat strong { display: block; font-size: \(phone ? 26 : 30)px; font-weight: 650; letter-spacing: -0.02em; line-height: 1.1; font-variant-numeric: tabular-nums; }
        .stat span { display: block; font-size: 12.5px; color: var(--muted); margin-top: 5px; }
        .stat em { display: block; font-style: normal; font-size: 12px; font-weight: 600; margin-top: 3px; color: var(--muted); }
        .stat em.up { color: var(--success); } .stat em.down { color: #E5484D; } .stat em.warn { color: #D9822B; }
        .grid { grid-template-columns: repeat(auto-fit, minmax(\(phone ? 150 : 210)px, 1fr)); gap: 12px; }
        .card { border: 1px solid var(--border); border-radius: 14px; padding: 14px 16px 6px; background: color-mix(in srgb, var(--surface) 55%, transparent); }
        .card h3 { font-size: 15px; margin: 0 0 6px; }
        .card p { color: var(--muted); font-size: 0.94em; }
        /* The value's column has a fixed width, so every track starts and ends in the same place and the
           lengths compare (an auto column ended each row's track somewhere else). */
        ul.bars { list-style: none; padding: 0; margin: 4px 0 20px; }
        ul.bars li { display: grid; grid-template-columns: minmax(\(phone ? 80 : 110)px, 30%) 1fr 8.5em; align-items: center; gap: 12px; margin: 0; padding: 7px 0; font-size: 14px; }
        ul.bars li::after { content: ""; grid-column: 2; grid-row: 1; height: 7px; border-radius: 4px;
          background: linear-gradient(var(--accent), var(--accent)) left / calc(var(--v, 0) * 100%) 100% no-repeat, var(--surface2); }
        ul.bars li > b, ul.bars li > strong { grid-column: 3; font-weight: 500; font-size: 13px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
        ul.bars li > span { grid-column: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .tabbar { display: flex; gap: 18px; border-bottom: 1px solid var(--border); margin: 4px 0 14px; }
        .tabbar button { all: unset; font: 500 13px Inter, system-ui, sans-serif; color: var(--muted); padding: 7px 0; cursor: default; }
        .tabbar button.on { color: var(--text); box-shadow: inset 0 -2px 0 var(--accent); }
        .tabs.ready > section { display: none; } .tabs.ready > section.on { display: block; }
        .tabs:not(.ready) > section[data-tab]::before { content: attr(data-tab); display: block; font-size: 11px; font-weight: 600; color: var(--muted);
          text-transform: uppercase; letter-spacing: 0.05em; margin: 14px 0 6px; }
        table { border: 1px solid var(--border); border-radius: 12px; border-collapse: separate; border-spacing: 0; overflow: hidden; }
        th { background: color-mix(in srgb, var(--surface) 70%, transparent); border-bottom: 1px solid var(--border); padding: 8px 10px; }
        td { padding: 8px 10px; } tr:last-child td { border-bottom: 0; }
        .sources { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 12px; color: var(--muted); margin: 0 0 18px; }
        .sources a, .sources span { display: inline-block; padding: 2px 10px; border-radius: 99px; background: var(--surface2); color: var(--muted); }
        \(liveCSS)
        """
    }

    /// The live pieces (a frame of their own) and the team's blocks the app fills (data-team). Before the
    /// script runs (the card's picture, the PDF), each shows what it is in a quiet box.
    static let liveCSS = """
        figure[data-live] { margin: 0 0 18px; }
        figure[data-live] > iframe { display: block; width: 100%; border: 0; border-radius: 12px; background: transparent; }
        figure[data-live]:not(.on), section[data-team]:empty { min-height: 72px; border: 1px dashed var(--border); border-radius: 12px; margin: 0 0 18px;
          display: grid; place-items: center; color: var(--muted); font-size: 12px; }
        figure[data-live]:not(.on)::before { content: "Animação ao vivo no app"; }
        section[data-team]:empty::before { content: "Equipe ao vivo no app"; }
        section[data-team] { margin: 0 0 20px; }
        .team-title { font-size: 12px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.05em; margin: 0 0 8px; }
        .team-list { display: flex; flex-direction: column; gap: 2px; }
        .team-item { display: grid; grid-template-columns: 10px 1fr auto; gap: 4px 10px; align-items: baseline; padding: 7px 8px; border-radius: 8px; font-size: 14px; }
        .team-item[data-chat] { cursor: pointer; } .team-item[data-chat]:hover { background: var(--surface); }
        .team-item .dot { width: 8px; height: 8px; border-radius: 3px; align-self: center; }
        .team-item b { font-weight: 600; margin-right: 6px; }
        .team-item .when { font-size: 12px; color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
        .team-item .doing { color: var(--muted); }
        .team-empty { font-size: 13px; color: var(--muted); padding: 6px 8px; }
        .team-heat { display: grid; gap: 3px; align-items: center; font-size: 12px; overflow-x: auto; }
        .team-heat .name { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-right: 8px; }
        .team-heat .cell { height: 16px; border-radius: 4px; background: var(--surface2); }
        .team-heat .day { font-size: 10px; color: var(--muted); text-align: center; }
        """

    /// The card's picture: the top of the page at half size, nothing to touch. The opening paragraph stays out and the
    /// numbers' labels at most two lines, so the numbers fit whole (they were cut mid-line: "episódios na", "meta 90%";
    /// design review, 28/10); the title stays, the card's line under the picture is the page's kind and age.
    static let thumbCSS = """
        html { zoom: 0.5; overflow: hidden; } body { overflow: hidden; } .page { padding: 22px 26px; max-width: none; }
        [data-changed] { background: none; box-shadow: none; }
        main > p.lead:first-child, .subtitle { display: none; }
        .stats { margin-top: 4px; gap: 14px 14px; }
        .stat span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
        .stat em { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        """

    /// Exportar PDF: the page as on screen, without the marks, on white.
    static let printCSS = """
        html, body { background: #FFFFFF; } .page { max-width: none; padding: 36px 44px; }
        [data-changed] { background: none; box-shadow: none; padding: 0; margin-left: 0; margin-right: 0; }
        """

    /// The bridge: links open outside, change marks fade once you've scrolled past them, and in
    /// Editar the little bar (bold, italic, heading, list, link) and saving after 2 s still.
    static func script(edit: Bool) -> String {
        """
        <script>
        (function () {
          var post = function (m) { try { window.webkit.messageHandlers.page.postMessage(m); } catch (e) {} };
          var main = document.querySelector('main'), editing = \(edit ? "true" : "false");
          document.addEventListener('click', function (e) {
            var a = e.target.closest && e.target.closest('a[href]');
            if (!a) return;
            e.preventDefault();
            if (!editing) post({ link: a.href });
          });
          // A mark is seen once it was on screen and scrolled off the top.
          var shown = new Set();
          var io = new IntersectionObserver(function (es) {
            es.forEach(function (e) {
              if (e.isIntersecting) shown.add(e.target);
              else if (shown.has(e.target) && e.boundingClientRect.top < 0) e.target.classList.add('seen');
            });
          });
          document.querySelectorAll('[data-changed]').forEach(function (el) { io.observe(el); });
          function html() {
            var c = main.cloneNode(true), ids = {};
            c.querySelectorAll('[data-changed]').forEach(function (el) { el.removeAttribute('data-changed'); el.classList.remove('seen'); });
            c.querySelectorAll('.here').forEach(function (el) { el.classList.remove('here'); });
            // A chart goes back to its data (the app draws it again): the Bot reads numbers, not drawings.
            c.querySelectorAll('figure[data-chart]').forEach(function (el) { el.innerHTML = ''; el.classList.remove('chart'); el.removeAttribute('contenteditable'); });
            // The bars' lengths are the app's (from data-value), not the page's.
            c.querySelectorAll('ul.bars > li').forEach(function (el) { el.style.removeProperty('--v'); if (!el.getAttribute('style')) el.removeAttribute('style'); });
            c.querySelectorAll('.tabbar').forEach(function (el) { el.remove(); });
            // Live pieces and the team's blocks go back to what the Bot wrote: the app draws them again.
            c.querySelectorAll('figure[data-live]').forEach(function (el) { el.querySelectorAll('iframe').forEach(function (f) { f.remove(); }); el.classList.remove('on'); el.removeAttribute('contenteditable'); });
            c.querySelectorAll('section[data-team]').forEach(function (el) { el.innerHTML = ''; el.removeAttribute('contenteditable'); });
            c.querySelectorAll('.tabs').forEach(function (el) { el.classList.remove('ready'); });
            c.querySelectorAll('section.on').forEach(function (el) { el.classList.remove('on'); });
            // Enter copies the paragraph with its id: the copy gets a new one from the botd.
            c.querySelectorAll('[data-b]').forEach(function (el) {
              var id = el.getAttribute('data-b');
              if (ids[id]) el.removeAttribute('data-b'); else ids[id] = 1;
            });
            c.querySelectorAll('[class=""]').forEach(function (el) { el.removeAttribute('class'); });
            return c.innerHTML;
          }
          function cmd(name) {
            main.focus();
            if (name === 'bold' || name === 'italic') document.execCommand(name);
            else if (name === 'heading') {
              var b = block(); document.execCommand('formatBlock', false, b && b.tagName === 'H2' ? 'p' : 'h2');
            } else if (name === 'list') document.execCommand('insertUnorderedList');
            else if (name === 'link') { var u = prompt('Link'); if (u && !/^\\s*javascript:/i.test(u)) document.execCommand('createLink', false, u); }
            changed();
          }
          function block() {
            var s = window.getSelection(); if (!s.rangeCount) return null;
            var n = s.anchorNode; while (n && n.parentNode !== main) n = n.parentNode;
            return n && n.nodeType === 1 ? n : null;
          }
          var timer = null;
          function changed() { post({ dirty: true }); clearTimeout(timer); timer = setTimeout(save, 2000); }
          function save() { clearTimeout(timer); timer = null; touched.clear(); post({ save: html() }); }
          // Editing together: the blocks you typed in (by their data-b) are yours until you save; the
          // Bot's new version comes into every other block live, marked, without moving your cursor.
          var touched = new Set();
          function plain(el) { var c = el.cloneNode(true); c.removeAttribute('data-changed'); c.classList.remove('seen'); c.classList.remove('here'); if (!c.getAttribute('class')) c.removeAttribute('class'); return c.outerHTML; }
          function apply(incoming) {
            var t = document.createElement('div'); t.innerHTML = incoming;
            var here = {}; Array.prototype.forEach.call(main.children, function (el) { var id = el.getAttribute('data-b'); if (id) here[id] = el; });
            var cur = block(), seen = {}, prev = null;
            Array.prototype.forEach.call(t.children, function (n) {
              var id = n.getAttribute('data-b'); if (!id) return;
              seen[id] = 1;
              var el = here[id];
              if (el) {
                if (!touched.has(id) && el !== cur && plain(el) !== plain(n)) {
                  var c = n.cloneNode(true); c.setAttribute('data-changed', ''); el.replaceWith(c); el = c; io.observe(c);
                }
              } else {
                var c = n.cloneNode(true); c.setAttribute('data-changed', '');
                if (prev && prev.parentNode === main) prev.after(c); else main.insertBefore(c, main.firstChild);
                el = c; io.observe(c);
              }
              prev = el;
            });
            Object.keys(here).forEach(function (id) { if (!seen[id] && !touched.has(id) && here[id] !== cur) here[id].remove(); });
          }
          // Live pieces: each in a frame of its own (no network, nothing of the page or the app), the team passed in.
          var team = null, names = ['--text', '--muted', '--subtle', '--surface', '--surface2', '--border', '--success', '--accent'];
          var csp = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:";
          function liveDoc(code) {
            var cs = getComputedStyle(document.documentElement), vars = names.map(function (n) { return n + ':' + cs.getPropertyValue(n); }).join(';');
            return '<!doctype html><html><head><meta charset="utf-8">' +
              '<meta http-equiv="Content-Security-Policy" content="' + csp + '">' +
              '<style>:root{' + vars + ';color-scheme:' + cs.getPropertyValue('color-scheme') + '}html,body{margin:0;background:transparent;color:var(--text);font:14px/1.4 -apple-system,system-ui,sans-serif}</style>' +
              '<script>window.bots={team:null,_f:[],onTeam:function(f){this._f.push(f);if(this.team)f(this.team);}};' +
              'addEventListener("message",function(e){if(e.source!==parent||!e.data||!e.data.botsTeam)return;bots.team=e.data.botsTeam;bots._f.forEach(function(f){try{f(bots.team)}catch(x){}})});</scr' + 'ipt>' +
              '</head><body>' + code + '</body></html>';
          }
          function mountLive(root) {
            (root || document).querySelectorAll('figure[data-live]').forEach(function (fig) {
              var t = fig.querySelector('template');
              if (!t || fig.querySelector('iframe')) return;
              var f = document.createElement('iframe');
              f.setAttribute('sandbox', 'allow-scripts');
              f.style.height = (parseInt(fig.getAttribute('data-height'), 10) || 360) + 'px';
              f.srcdoc = liveDoc(t.content.children.length ? t.innerHTML : t.content.textContent);  // botd sends it as text; markup too, just in case
              f.addEventListener('load', function () { if (team) f.contentWindow.postMessage({ botsTeam: team.bots }, '*'); });
              fig.setAttribute('contenteditable', 'false');
              fig.appendChild(f); fig.classList.add('on');
            });
          }
          function esc(t) { var d = document.createElement('div'); d.textContent = t == null ? '' : String(t); return d.innerHTML; }
          var titles = { waiting: 'Esperando você', finished: 'Terminadas', routines: 'Próximas rotinas', heatmap: 'Tarefas por dia', now: 'Agora' };
          var states = { working: 'trabalhando', waiting: 'esperando você', queued: 'na fila', paused: 'pausado', free: 'livre' };
          var empty = { waiting: 'Nada esperando você.', finished: 'Nenhuma tarefa terminada ainda.', routines: 'Nenhuma rotina marcada.', heatmap: 'Nenhuma tarefa terminada nesses dias.', now: 'Nenhum Bot.' };
          function row(i) {
            return '<div class="team-item"' + (i.chat ? ' data-chat="' + esc(i.chat) + '"' : '') + '><span class="dot" style="background:' + esc(i.color) + '"></span>' +
              '<span><b>' + esc(i.bot) + '</b>' + esc(i.text) + '</span><span class="when">' + esc(i.when) + '</span></div>';
          }
          function teamBlock(kind) {
            var t = team, inner = '';
            if (kind === 'now') inner = t.bots.map(function (b) { return row({ bot: b.name, color: b.color, text: b.doing ? b.doing : '', when: states[b.state] || b.state }); }).join('');
            else if (kind === 'heatmap') {
              var max = 1; t.heat.forEach(function (h) { h.counts.forEach(function (n) { if (n > max) max = n; }); });
              if (t.heat.length) {
                inner = '<div class="team-heat" style="grid-template-columns:minmax(60px,140px) repeat(' + t.days.length + ',minmax(14px,1fr))"><span></span>' +
                  t.days.map(function (d, i) { return '<span class="day">' + (i % 2 === t.days.length % 2 ? '' : esc(d)) + '</span>'; }).join('') +
                  t.heat.map(function (h) {
                    return '<span class="name">' + esc(h.bot) + '</span>' + h.counts.map(function (n, i) {
                      return '<span class="cell" title="' + esc(h.bot + ' · ' + t.days[i] + ': ' + n) + '"' + (n ? ' style="background:color-mix(in srgb,' + esc(h.color) + ' ' + Math.round(25 + 75 * n / max) + '%,transparent)"' : '') + '></span>';
                    }).join('');
                  }).join('') + '</div>';
              }
            } else inner = (t[kind] || []).map(row).join('');
            return '<div class="team-title">' + titles[kind] + '</div>' + (inner ? (kind === 'heatmap' ? inner : '<div class="team-list">' + inner + '</div>') : '<div class="team-empty">' + empty[kind] + '</div>');
          }
          function paintTeam() {
            if (!team) return;
            document.querySelectorAll('section[data-team]').forEach(function (sec) {
              var kind = sec.getAttribute('data-team');
              if (!titles[kind]) return;
              sec.setAttribute('contenteditable', 'false');
              sec.innerHTML = teamBlock(kind);
            });
            document.querySelectorAll('figure[data-live] > iframe').forEach(function (f) { try { f.contentWindow.postMessage({ botsTeam: team.bots }, '*'); } catch (e) {} });
          }
          document.addEventListener('click', function (e) {
            var it = !editing && e.target.closest && e.target.closest('.team-item[data-chat]');
            if (it) post({ chat: it.getAttribute('data-chat') });
          });
          mountLive();
          window.__page = { cmd: cmd, html: html, save: function () { if (timer) save(); },
            apply: function (incoming) { apply(incoming); mountLive(); paintTeam(); },
            team: function (t) { team = t; paintTeam(); } };
          // Tabs, when reading: a bar over the sections, the first one shown (editing shows them all, labelled).
          if (!editing) document.querySelectorAll('.tabs').forEach(function (t) {
            var parts = Array.prototype.filter.call(t.children, function (c) { return c.tagName === 'SECTION'; });
            if (parts.length < 2) return;
            var bar = document.createElement('div'); bar.className = 'tabbar';
            parts.forEach(function (sec, i) {
              var b = document.createElement('button'); b.textContent = sec.getAttribute('data-tab') || ('Parte ' + (i + 1));
              b.addEventListener('click', function () {
                parts.forEach(function (x, k) { x.classList.toggle('on', k === i); bar.children[k].classList.toggle('on', k === i); });
              });
              bar.appendChild(b);
            });
            t.insertBefore(bar, t.firstChild); t.classList.add('ready');
            parts[0].classList.add('on'); bar.children[0].classList.add('on');
          });
          // The bar under a selected passage (SelectionBar.swift), while reading: where the passage is (so the
          // bar sits under its last line and follows it), and the passage changed in place as the Bot writes,
          // marked, then kept (saved as your edit) or put back. One block at a time: a passage across blocks
          // has no single place to go back into.
          var pick = null, job = null, held = false, picking = null, hl = !!(window.CSS && CSS.highlights && window.Highlight);
          function topOf(n) { while (n && n.parentNode !== main) n = n.parentNode; return n && n.nodeType === 1 ? n : null; }
          function spot() {
            var r = job ? job.mark : pick && pick.range;
            if (!r) return null;
            var rs = Array.prototype.filter.call(r.getClientRects(), function (x) { return x.width > 0 || x.height > 0; });
            if (!rs.length) return null;
            var b = r.getBoundingClientRect(), last = rs[rs.length - 1];
            return { x: b.left, y: b.top, w: b.width, h: b.height, bottom: last.bottom };
          }
          function paint() {
            if (!hl) return;
            if (pick && !job) CSS.highlights.set('bots-pick', new Highlight(pick.range)); else CSS.highlights.delete('bots-pick');
          }
          function choose() {
            picking = null;
            if (job || held) return;
            var s = window.getSelection();
            var r = s.rangeCount && !s.isCollapsed ? s.getRangeAt(0) : null;
            // The bar's field took the keyboard: the page lost focus, not the passage.
            if (!r && !document.hasFocus()) return;
            var b = r && topOf(r.startContainer), text = r ? s.toString() : '';
            if (!r || !b || b !== topOf(r.endContainer) || !text.trim() ||
                (r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentNode).closest('figure, section[data-team], .tabbar')) {
              if (pick) { pick = null; paint(); post({ selection: false }); }
              return;
            }
            pick = { range: r.cloneRange(), block: b, text: text };
            paint();
            post({ selection: picked() });
          }
          function picked() { return pick ? { text: pick.text || pick.range.toString(), paragraph: (pick.block.innerText || '').slice(0, 6000), spot: spot() } : null; }
          var moving = false;
          function follow() {
            if (moving) return; moving = true;
            requestAnimationFrame(function () { moving = false; var s = spot(); if (s) post({ spot: s }); });
          }
          if (!editing) {
            // Only once the mouse lets go (dragging, the bar would chase the pointer); a finger's handles, after a pause.
            // A mouse only: a finger's touches send a mousedown with no mouseup after a long press, and held stuck.
            document.addEventListener('pointerdown', function (e) { if (e.pointerType === 'mouse' && e.button === 0) held = true; });
            document.addEventListener('pointerup', function (e) { if (e.pointerType !== 'mouse') return; held = false; clearTimeout(picking); picking = setTimeout(choose, 10); });
            document.addEventListener('mouseup', function () { if (held) return; clearTimeout(picking); picking = setTimeout(choose, 10); });
            document.addEventListener('selectionchange', function () { clearTimeout(picking); picking = setTimeout(choose, 220); });
            window.addEventListener('scroll', follow, { passive: true });
            window.addEventListener('resize', follow);
          }
          var assist = {
            begin: function () {
              if (job) return true;
              if (!pick) return false;
              var r = pick.range, mark = document.createElement('span'), old = r.extractContents();
              mark.className = 'bots-rw going';
              mark.appendChild(old.cloneNode(true));
              r.insertNode(mark);
              job = { mark: mark, old: old, block: pick.block };
              pick = null; paint();
              window.getSelection().removeAllRanges();
              return true;
            },
            stream: function (t) { if (!job) return; job.mark.textContent = t; follow(); },
            done: function () { if (job) job.mark.classList.remove('going'); follow(); },
            keep: function () {
              if (!job) return;
              job.mark.replaceWith(document.createTextNode(job.mark.textContent));
              job.block.normalize(); job = null;
              post({ save: html() });
            },
            // What was there goes back, selected again (so "Tentar de novo" has its passage).
            discard: function () {
              if (!job) return;
              var first = job.old.firstChild, last = job.old.lastChild, block = job.block;
              job.mark.replaceWith(job.old); job = null;
              if (first) { var r = document.createRange(); r.setStartBefore(first); r.setEndAfter(last); pick = { range: r, block: block }; }
              paint(); follow();
            },
            clear: function () { assist.discard(); pick = null; paint(); window.getSelection().removeAllRanges(); },
            // The iPhone's menu asks before the pause after a selection has passed: read it now.
            now: function () { clearTimeout(picking); held = false; choose(); return picked(); }
          };
          window.__page.assist = assist;
          if (!editing) return;
          var bar = document.createElement('div'); bar.id = 'bar'; bar.setAttribute('contenteditable', 'false');
          [['bold', '<b>B</b>'], ['italic', '<i>I</i>'], ['heading', 'H'], ['list', '•'], ['link', '🔗']].forEach(function (b) {
            var x = document.createElement('button'); x.innerHTML = b[1]; x.title = b[0];
            x.addEventListener('mousedown', function (e) { e.preventDefault(); cmd(b[0]); });
            bar.appendChild(x);
          });
          document.body.appendChild(bar);
          var phone = \(edit ? "'ontouchstart' in window" : "false");
          var last = null;
          document.addEventListener('selectionchange', function () {
            var b = block();
            if (last && last !== b) last.classList.remove('here');
            last = b;
            if (!b) { bar.style.display = 'none'; return; }
            b.classList.add('here');
            if (phone) return;   // on the iPhone the bar rides on the keyboard (SwiftUI's)
            var r = b.getBoundingClientRect();
            bar.style.display = 'flex';
            bar.style.left = (r.left + window.scrollX + Math.max(0, r.width / 2 - 70)) + 'px';
            bar.style.top = (r.top + window.scrollY - 34) + 'px';
          });
          main.addEventListener('input', function () {
            var b = block(); if (b && b.getAttribute('data-b')) touched.add(b.getAttribute('data-b'));
            changed();
          });
          window.addEventListener('blur', function () { if (timer) save(); });
          main.focus();
        })();
        </script>
        """
    }
}

// MARK: - Web view

/// Nothing from outside loads in a page, at the network level (Tati): the botd cleans the html and the
/// CSP says no, but a style="background:url(https://…)" got past the cleaning once. Compiled once.
@MainActor enum PageBlocker {
    static let rules = #"[{"trigger":{"url-filter":"^(https?|wss?|ftp)://"},"action":{"type":"block"}}]"#
    private(set) static var list: WKContentRuleList?
    private static var compiling: Task<WKContentRuleList?, Never>?
    static func ready() async -> WKContentRuleList? {
        if let list { return list }
        if compiling == nil {
            compiling = Task { @MainActor in
                await withCheckedContinuation { (done: CheckedContinuation<WKContentRuleList?, Never>) in
                    WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "bots-page-offline", encodedContentRuleList: rules) { list, _ in done.resume(returning: list) }
                }
            }
        }
        list = await compiling?.value
        return list
    }
}

/// Holds the page's web view so the screen can run the formatting bar and save on the way out.
@MainActor final class PageController: NSObject, ObservableObject, WKScriptMessageHandler, WKNavigationDelegate {
    weak var web: WKWebView?
    var loaded = ""
    var onSave: (String) -> Void = { _ in }
    var onDirty: () -> Void = {}
    var onLink: (URL) -> Void = { _ in }
    var onChat: (String) -> Void = { _ in }
    /// The team's state for the page (PageTeam.json), sent again after each load.
    var team = "null"
    /// A passage selected while reading (nil: none), and where it is now as the page scrolls or reflows.
    var onSelection: (PageSelection?) -> Void = { _ in }
    var onSpot: (PageSpot) -> Void = { _ in }
    #if os(iOS)
    /// What the iPhone's menu over a selection adds ("Editar com o Bot", "Explicar").
    var editMenu: () -> [UIMenuElement] = { [] }
    #endif

    func run(_ command: String) { web?.evaluateJavaScript("window.__page && window.__page.cmd('\(command)')") }
    /// ⌘F on a page (Grok Bot 0.70.2, Alex 26/10): the next (or previous) place the words are, wrapping around.
    func find(_ text: String, backwards: Bool = false) async -> Bool {
        guard let web, !text.trimmingCharacters(in: .whitespaces).isEmpty else { return false }
        let c = WKFindConfiguration(); c.backwards = backwards; c.wraps = true; c.caseSensitive = false
        return await withCheckedContinuation { done in web.find(text, configuration: c) { done.resume(returning: $0.matchFound) } }
    }
    func clearFind() { web?.evaluateJavaScript("window.getSelection() && window.getSelection().removeAllRanges()") }
    #if os(iOS)
    /// The iPhone's own find bar, over the keyboard.
    func presentFind() {
        guard let web else { return }
        web.isFindInteractionEnabled = true
        web.findInteraction?.presentFindNavigator(showingReplace: false)
    }
    #endif
    /// Saves now what wasn't saved yet (leaving Editar, closing the window).
    func flush() { web?.evaluateJavaScript("window.__page && window.__page.save()") }
    /// The Bot's new version into the open editor (every block you aren't typing in).
    func apply(_ body: String) {
        guard let data = try? JSONSerialization.data(withJSONObject: [body]), let json = String(data: data, encoding: .utf8) else { return }
        web?.evaluateJavaScript("window.__page && window.__page.apply(\(json)[0])")
    }

    /// The passage's mark: "begin()", "done()", "keep()", "discard()", "clear()" (the page's script, read mode).
    func assist(_ call: String) { web?.evaluateJavaScript("window.__page && window.__page.assist && window.__page.assist.\(call)") }
    /// The selection right now (the iPhone's menu comes up before the page's pause after a selection).
    func pickNow(_ done: @escaping @MainActor (PageSelection?) -> Void) {
        guard let web else { return done(nil) }
        web.evaluateJavaScript("window.__page && window.__page.assist && window.__page.assist.now()") { result, _ in
            MainActor.assumeIsolated { done(PageSelection(result)) }
        }
    }
    /// The Bot's words so far, into the mark.
    func stream(_ text: String) {
        guard let data = try? JSONSerialization.data(withJSONObject: [text]), let json = String(data: data, encoding: .utf8) else { return }
        assist("stream(\(json)[0])")
    }

    /// The team into the page: its blocks and its live pieces.
    func send(team json: String) {
        team = json
        web?.evaluateJavaScript("window.__page && window.__page.team && window.__page.team(\(json))")
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        // Only the page's own script: a live piece runs in a frame of its own, and WebKit gives the handler to every frame.
        guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any] else { return }
        let save = body["save"] as? String, dirty = body["dirty"] as? Bool, link = (body["link"] as? String).flatMap(URL.init(string:))
        let chat = body["chat"] as? String
        // {selection: false} when it's gone, {selection: {text, paragraph, spot}} when there's one; {spot} as it moves.
        let picked: PageSelection?? = body.keys.contains("selection") ? PageSelection(body["selection"]) : nil
        let spot = PageSpot(body["spot"])
        Task { @MainActor in
            if let picked { self.onSelection(picked) }
            if let spot { self.onSpot(spot) }
            if let save { self.onSave(save) }
            if dirty == true { self.onDirty() }
            if let link, ["http", "https", "mailto"].contains(link.scheme?.lowercased() ?? "") { self.onLink(link) }
            if let chat, !chat.isEmpty { self.onChat(chat) }
        }
    }
    // Only the page itself loads, and its live pieces (about:srcdoc, in their frames): links go out through onLink.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url?.absoluteString
        let live = url == "about:srcdoc" && action.targetFrame.map { !$0.isMainFrame } == true
        decisionHandler(action.navigationType == .other && (url == "about:blank" || url == nil || live) ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if team != "null" { send(team: team) }
    }

    func make(interactive: Bool) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        if interactive { config.userContentController.add(WeakHandler(self), name: "page") }
        #if os(iOS)
        let web = PageWKWebView(frame: .zero, configuration: config)
        web.extraMenu = { [weak self] in self?.editMenu() ?? [] }
        #else
        let web = WKWebView(frame: .zero, configuration: config)
        #endif
        web.navigationDelegate = self
        #if os(macOS)
        web.setValue(false, forKey: "drawsBackground")
        #else
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = interactive
        web.scrollView.keyboardDismissMode = .interactive
        #endif
        self.web = web
        return web
    }

    /// The page in Editar: a new version waits for Ler (frozen) instead of reloading under your cursor.
    private var editLoaded = false
    func load(_ page: String, in web: WKWebView, frozen: Bool = false) {
        guard loaded != page, !(frozen && editLoaded && page.contains("<main contenteditable")) else { return }
        loaded = page
        editLoaded = page.contains("<main contenteditable")
        // The blocker goes in before the first load (it's compiled once, the first time a page shows).
        if blocking { web.loadHTMLString(page, baseURL: URL(string: "about:blank")); return }
        Task { @MainActor in
            if !self.blocking, let list = await PageBlocker.ready() { web.configuration.userContentController.add(list); self.blocking = true }
            guard self.loaded == page else { return }   // a newer one came while it compiled
            web.loadHTMLString(page, baseURL: URL(string: "about:blank"))
        }
    }
    private var blocking = false
}

/// A passage selected in a page, as the page's script tells it.
struct PageSelection: Equatable {
    let text: String
    /// The block it's in (the Bot gets it, so the new words fit back).
    let paragraph: String
    var spot: PageSpot?
    init?(_ v: Any?) {
        guard let o = v as? [String: Any], let text = o["text"] as? String, !text.isEmpty else { return nil }
        self.text = text; paragraph = o["paragraph"] as? String ?? ""; spot = PageSpot(o["spot"])
    }
}

/// Where the passage is in the web view (CSS pixels, which are points here): its box and its last line's bottom.
struct PageSpot: Equatable {
    let rect: CGRect
    let bottom: CGFloat
    init?(_ v: Any?) {
        guard let o = v as? [String: Any], let x = (o["x"] as? NSNumber)?.doubleValue, let y = (o["y"] as? NSNumber)?.doubleValue else { return nil }
        let w = (o["w"] as? NSNumber)?.doubleValue ?? 0, h = (o["h"] as? NSNumber)?.doubleValue ?? 0
        rect = CGRect(x: x, y: y, width: w, height: h); bottom = (o["bottom"] as? NSNumber)?.doubleValue ?? y + h
    }
}

#if os(iOS)
/// The iPhone's menu over a selected passage gets the Bot's actions first (native, beside Copiar).
final class PageWKWebView: WKWebView {
    var extraMenu: () -> [UIMenuElement] = { [] }
    override func buildMenu(with builder: UIMenuBuilder) {
        super.buildMenu(with: builder)
        let items = extraMenu()
        guard !items.isEmpty else { return }
        let menu = UIMenu(identifier: UIMenu.Identifier("bots.page.assist"), options: .displayInline, children: items)
        if builder.menu(for: .standardEdit) != nil { builder.insertSibling(menu, beforeMenu: .standardEdit) }
        else { builder.insertChild(menu, atStartOfMenu: .root) }
    }
}
#endif

/// The content controller keeps its handlers: this keeps it from keeping the screen alive.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: (NSObject & WKScriptMessageHandler)?
    init(_ target: NSObject & WKScriptMessageHandler) { self.target = target }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { target?.userContentController(c, didReceive: m) }
}

// frozen: while you edit, a new version (yours just saved, or the Bot's) doesn't reload the page under
// your cursor; it shows when you go back to Ler.
#if os(macOS)
struct PageWebView: NSViewRepresentable {
    let page: String
    var interactive = true
    var frozen = false
    let controller: PageController
    func makeNSView(context: Context) -> WKWebView { let w = controller.make(interactive: interactive); controller.load(page, in: w); return w }
    func updateNSView(_ web: WKWebView, context: Context) { controller.load(page, in: web, frozen: frozen) }
}
#else
struct PageWebView: UIViewRepresentable {
    let page: String
    var interactive = true
    var frozen = false
    let controller: PageController
    func makeUIView(context: Context) -> WKWebView { let w = controller.make(interactive: interactive); controller.load(page, in: w); return w }
    func updateUIView(_ web: WKWebView, context: Context) { controller.load(page, in: web, frozen: frozen) }
}
#endif

// MARK: - Exportar PDF

/// The page as a PDF, from the same html as the screen (pdf.ts's design), light, without the marks.
public enum PageExport {
    @MainActor public static func pdf(_ page: PageInfo, accent: Color) async -> Data? {
        let html = PageDocument.html(page, mode: .print, phone: false, vars: PageDocument.vars(scheme: .light, accent: accent))
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        if let list = await PageBlocker.ready() { config.userContentController.add(list) }
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 794, height: 1123), configuration: config)
        let loaded = Loaded()
        web.navigationDelegate = loaded
        web.loadHTMLString(html, baseURL: URL(string: "about:blank"))
        guard await loaded.wait() else { return nil }
        return try? await web.pdf(configuration: WKPDFConfiguration())
    }

    /// Waits for the page to finish loading (15 s at most).
    @MainActor private final class Loaded: NSObject, WKNavigationDelegate {
        private var done: CheckedContinuation<Bool, Never>?
        private var result: Bool?
        func wait() async -> Bool {
            if let result { return result }
            return await withCheckedContinuation { c in
                done = c
                Task { @MainActor in try? await Task.sleep(for: .seconds(15)); self.finish(false) }
            }
        }
        private func finish(_ ok: Bool) {
            guard result == nil else { return }
            result = ok; done?.resume(returning: ok); done = nil
        }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finish(true) }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(false) }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finish(false) }
    }
}

// MARK: - In the chat

/// The page in the chat (FileCard's sibling): the top of the page as a picture, its name, Abrir and,
/// with a routine on, the green "Atualiza toda segunda, 9h". Writing: a skeleton. Deleted: one line.
public struct PageCard: View {
    let page: PageInfo
    let onOpen: () -> Void
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accentColors) private var accent
    @StateObject private var controller = PageController()
    @State private var hover = false

    public init(page: PageInfo, onOpen: @escaping () -> Void) { self.page = page; self.onOpen = onOpen }

    private var phone: Bool {
        #if os(iOS)
        true
        #else
        false
        #endif
    }

    public var body: some View {
        Group {
            if case .deleted(let note) = page.state { deleted(note) } else { card }
        }
        .frame(maxWidth: phone ? .infinity : 340, alignment: .leading)
        .frame(width: phone ? nil : 340)
    }

    private var card: some View {
        let writing = page.state == .writing
        return VStack(alignment: .leading, spacing: Space.sm) {
            thumb(writing: writing)
            HStack(alignment: .center, spacing: Space.sm) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(page.title).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                    if writing {
                        HStack(spacing: Space.xs) { ProgressView().controlSize(.mini); Text("Escrevendo a página…") }
                            .textStyle(.small).foregroundStyle(Color.textMuted)
                    } else {
                        Text("Página · " + (page.state == .updating ? "atualizando…" : PageText.ago(page.updatedAt)))
                            .textStyle(.small).foregroundStyle(Color.textMuted)
                    }
                }
                Spacer(minLength: Space.sm)
                if !writing {
                    Button(action: onOpen) { Label("Abrir", systemImage: "arrow.up.right") }
                        .buttonStyle(BotButtonStyle(.primary, size: .sm))
                }
            }
            if let routine = page.routine, !writing {
                HStack(spacing: Space.xs) {
                    Circle().fill(Color.success).frame(width: 6, height: 6)
                    Text(PageText.keeps(routine)).textStyle(.caption).foregroundStyle(Color.textMuted)
                }
            }
        }
        .padding(Space.sm)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(hover && !writing ? Color.surfaceHover : Color.surface2))
        .contentShape(Rectangle())
        .onTapGesture { if !writing { onOpen() } }
        .onHover { hover = $0 }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(writing ? "\(page.bot) está escrevendo a página \(page.title)" : "Página: \(page.title)")
        .accessibilityAddTraits(writing ? [] : .isButton)
    }

    @ViewBuilder private func thumb(writing: Bool) -> some View {
        let shape = RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
        Group {
            if writing {
                VStack(alignment: .leading, spacing: 7) {
                    Text("\(page.bot) · escrevendo".uppercased()).textStyle(.caption).fontWeight(.semibold).tracking(0.5).foregroundStyle(Color.textSubtle)
                    ForEach([0.75, 0.95, 0.85, 0.6], id: \.self) { w in
                        GeometryReader { g in Capsule().fill(Color.surfaceHover).frame(width: g.size.width * w) }.frame(height: 7)
                    }
                    Spacer(minLength: 0)
                }
                .padding(Space.md)
            } else {
                let vars = PageDocument.vars(scheme: scheme, accent: WidgetPage.accent(accent, dark: scheme == .dark))
                #if os(macOS)
                // A picture of the page, made once by one hidden web view (PageSnapshots): a live web view per card,
                // made again every time the chat opened, was most of switching to a chat with pages (Alex, 22/10).
                PageSnapshot(key: "\(page.id)|v\(page.version)|\(page.updatedAt.timeIntervalSince1970)|\(scheme)|\(accent.ink.description)",
                             html: { PageDocument.html(page, mode: .thumb, phone: false, vars: vars) },
                             fallback: { AnyView(PageWebView(page: PageDocument.html(page, mode: .thumb, phone: false, vars: vars), interactive: false, controller: controller).allowsHitTesting(false)) })
                #else
                PageWebView(page: PageDocument.html(page, mode: .thumb, phone: false, vars: vars), interactive: false, controller: controller)
                    .allowsHitTesting(false)
                #endif
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .frame(height: 132)
        // What goes past the bottom fades out instead of being cut through a line.
        .overlay(alignment: .bottom) {
            LinearGradient(colors: [Color.bg.opacity(0), Color.bg], startPoint: .top, endPoint: .bottom)
                .frame(height: 22).allowsHitTesting(false)
        }
        .background(shape.fill(Color.bg))
        .clipShape(shape)
        .accessibilityHidden(true)
    }

    private func deleted(_ note: String?) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(page.title).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.textMuted).lineLimit(1)
            Text(["Página apagada", note].compactMap { $0 }.joined(separator: " · ")).textStyle(.small).foregroundStyle(Color.textSubtle)
        }
        .padding(Space.sm)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
        .accessibilityElement(children: .combine)
    }
}

/// When the Bot updates a page, the chat gets this line, not a second card: "Atualizei Semana 43 · v4  Ver o que mudou".
public struct PageUpdateRow: View {
    let title: String
    let version: Int
    let onOpen: () -> Void
    @Environment(\.accentColors) private var accent

    public init(title: String, version: Int, onOpen: @escaping () -> Void) { self.title = title; self.version = version; self.onOpen = onOpen }

    public var body: some View {
        HStack(spacing: Space.xs) {
            Image(systemName: "arrow.triangle.2.circlepath").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.success)
            (Text("Atualizei ") + Text(PageText.short(title)).fontWeight(.semibold) + Text(" · v\(version)"))
                .textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
            Spacer(minLength: Space.md)
            Button("Ver o que mudou", action: onOpen).buttonStyle(.plain).textStyle(.small).fontWeight(.semibold).foregroundStyle(accent.ink)
        }
        .padding(.horizontal, Space.sm).padding(.vertical, 6)
        .frame(maxWidth: 340, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface))
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { onOpen() }
    }
}

// MARK: - The page's screen

/// The page on its own: a window on the Mac, a pushed screen on the iPhone. Ler and Editar, the
/// versions, "Pedir mudança", and the notice when the Bot updated it while you were editing.
public struct PageView<Avatar: View>: View {
    let page: PageInfo
    /// The newest version (the page may be showing an older one picked in Versões).
    let latest: Int
    let versions: [PageVersion]
    /// Set when the Bot updated the page while you edited it (your text stays).
    let conflict: Bool
    let offline: Bool
    /// The team now, for the page's data-team blocks and live pieces (nil: they show their quiet box).
    let team: PageTeam?
    let actions: PageActions
    let avatar: Avatar

    @Environment(\.colorScheme) private var scheme
    @Environment(\.accentColors) private var accent
    @StateObject private var controller = PageController()
    @State private var editing = false
    @State private var request = ""
    @State private var saving = false
    @State private var unsaved = false
    @State private var confirmRestore = false
    @State private var confirmDelete = false
    @State private var confirmDiscard = false
    /// The version your edit is made on: it moves with your own saves, not with the Bot's update
    /// that came in meanwhile (that one is the conflict the botd spots).
    @State private var base = 0
    @State private var finding = false
    // The bar under a selected passage (SelectionBar.swift).
    @State private var picked: PageSelection?
    @State private var spot: PageSpot?
    @State private var barPhase: SelectionBar.Phase = .idle
    /// The iPhone opens it from the menu over the selection; the Mac shows it as soon as there's one.
    @State private var barOpen = false
    @State private var barDraft = ""
    @State private var barAnswer = ""
    @State private var barAction: SelectionAction?
    @State private var barJob: Task<Void, Never>?
    @State private var barSize: CGSize = .zero
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public init(page: PageInfo, latest: Int? = nil, versions: [PageVersion] = [], conflict: Bool = false, offline: Bool = false,
                team: PageTeam? = nil, actions: PageActions, @ViewBuilder avatar: () -> Avatar) {
        self.page = page; self.latest = latest ?? page.version; self.versions = versions; self.conflict = conflict
        self.offline = offline; self.team = team; self.actions = actions; self.avatar = avatar()
    }

    private var old: Bool { page.version < latest }
    /// Editing doesn't wait for the Bot anymore: you write together (his update comes in live).
    private var canEdit: Bool { !offline && (page.state == .ready || page.state == .updating) && !old }
    private var phone: Bool {
        #if os(iOS)
        true
        #else
        false
        #endif
    }
    private var document: String {
        PageDocument.html(page, mode: editing && canEdit ? .edit : .read, phone: phone,
                          vars: PageDocument.vars(scheme: scheme, accent: WidgetPage.accent(accent, dark: scheme == .dark)))
    }

    public var body: some View {
        content
            .background(Color.bg)
            .onAppear { base = page.version; wire(); sendTeam() }
            .onChange(of: team) { sendTeam() }
            .onChange(of: scheme) { sendTeam() }
            .onChange(of: page.version) {
                saving = false
                // The Bot's version while you edit: it comes into the editor (your blocks stay yours),
                // and your next save goes on top of it.
                if editing && !page.byYou { controller.apply(PageCharts.render(PageDocument.clean(page.html), locked: true)) }
                base = page.version
                // A new version reloads the page: the passage and its mark go with the old one.
                closeBar(reset: false)
            }
            .onChange(of: editing) { if !editing { base = page.version }; closeBar(reset: false) }
            // Deleted while you edited: back to reading (there's nothing to save into).
            .onChange(of: page.state) { if case .deleted = page.state, editing { editing = false } }
            .onDisappear { controller.flush() }
            #if DEBUG
            .task { await previewSelection() }
            #endif
            .confirmationDialog("Voltar à versão \(page.version)?", isPresented: $confirmRestore) {
                Button("Voltar a esta versão") { actions.restore(page.version) }
            } message: { Text("Ela vira a versão \(latest + 1). A versão \(latest) continua na lista.") }
            .confirmationDialog("Apagar a página?", isPresented: $confirmDelete) {
                Button("Apagar página", role: .destructive) { actions.delete() }
            } message: { Text(page.routine == nil ? "O \(page.bot) não vai mais mexer nela." : "A rotina que atualiza a página também para.") }
    }

    private func wire() {
        controller.onSave = { html in saving = true; unsaved = false; actions.save(html, base) }
        controller.onDirty = { unsaved = true }
        controller.onLink = actions.openLink
        controller.onChat = actions.openChat
        guard actions.assist != nil else { return }
        controller.onSelection = { sel in
            // While the Bot writes into the passage, or its words wait for Manter, the selection isn't asked.
            if case .running = barPhase { return }
            if case .result(let a) = barPhase, a.rewrites { return }
            picked = sel; spot = sel?.spot
            if sel == nil { closeBar(reset: false) } else if !phone { open(bar: true) }
        }
        controller.onSpot = { spot = $0 }
        #if os(iOS)
        controller.editMenu = {
            guard canAssist else { return [] }
            let take = { (then: @escaping @MainActor () -> Void) in
                controller.pickNow { sel in
                    guard let sel else { return }
                    picked = sel; spot = sel.spot; open(bar: true); then()
                }
            }
            return [UIAction(title: "Editar com o \(page.bot)", image: UIImage(systemName: "sparkles")) { _ in take {} },
                    UIAction(title: "Explicar", image: UIImage(systemName: "text.bubble")) { _ in take { run(.explain) } }]
        }
        #endif
    }

    // MARK: The bar under a passage

    #if DEBUG
    /// Screens and videos of the bar without a mouse: `-previewSelect "texto"` selects it once the page is up, and
    /// `-previewAssist open|more|type|improve|explain|keep` walks the bar through its states.
    private func previewSelection() async {
        guard let words = UserDefaults.standard.string(forKey: "previewSelect"), !words.isEmpty,
              let data = try? JSONSerialization.data(withJSONObject: [words]), let json = String(data: data, encoding: .utf8) else { return }
        try? await Task.sleep(for: .seconds(2))
        let js = """
        (function () { var w = \(json)[0], it = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT), n;
          while ((n = it.nextNode())) { var i = n.data.indexOf(w); if (i < 0) continue;
            var r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + w.length);
            var s = getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new MouseEvent('mouseup')); return true; }
          return false; })()
        """
        _ = try? await controller.web?.evaluateJavaScript(js)
        let steps = (UserDefaults.standard.string(forKey: "previewAssist") ?? "").split(separator: ",").map(String.init)
        for step in steps {
            try? await Task.sleep(for: .seconds(1.6))
            switch step {
            case "open": open(bar: true)
            case "more": barDraft = ""; NotificationCenter.default.post(name: .selectionBarMore, object: nil)
            case "type": barDraft = "deixa mais curto e animado"
            case "clear": barDraft = ""
            case "improve": run(.improve)
            case "shorten": run(.shorten)
            case "explain": run(.explain)
            case "keep": keepBar()
            case "discard": closeBar()
            case "wait": try? await Task.sleep(for: .seconds(2))
            default: break
            }
        }
    }
    #endif

    private var canAssist: Bool { actions.assist != nil && !editing && !offline && !old && page.state != .writing }

    private func open(bar: Bool) {
        withAnimation(SelectionBar.curve(reduce: reduceMotion)) { barOpen = bar }
    }

    /// Asks the page's Bot; a rewrite streams into the passage's mark, an explanation under the bar.
    private func run(_ action: SelectionAction) {
        guard let assist = actions.assist, let picked, canAssist else { return }
        barJob?.cancel()
        barAction = action; barAnswer = ""; barDraft = ""
        if action.rewrites { controller.assist("begin()") }
        barPhase = .running(action)
        let request = PageAssistRequest(action: action, selection: picked.text, paragraph: picked.paragraph)
        barJob = Task { @MainActor in
            do {
                for try await text in assist(request) {
                    barAnswer = text
                    if action.rewrites { controller.stream(text) }
                }
                if Task.isCancelled { return }
                if action.rewrites { controller.assist("done()") }
                barPhase = .result(action)
            } catch {
                if Task.isCancelled { return }
                if action.rewrites { controller.assist("discard()") }
                barPhase = .failed((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)
            }
        }
    }

    private func stopBar() {
        barJob?.cancel(); barJob = nil
        if barAction?.rewrites == true { controller.assist("discard()") }
        barPhase = .idle; barAnswer = ""
    }

    /// Manter: the passage as the Bot wrote it, saved as your edit (the page's script posts the whole page).
    private func keepBar() {
        controller.assist("keep()")
        closeBar(reset: false)
    }

    private func retryBar() {
        guard let a = barAction else { return }
        // A failed rewrite put the passage back; a done one keeps its mark and writes into it again.
        run(a)
    }

    /// `reset`: also takes the passage's mark and selection off the page (Descartar, Fechar, Esc).
    private func closeBar(reset: Bool = true) {
        barJob?.cancel(); barJob = nil
        if reset { controller.assist("clear()") }
        barPhase = .idle; barAnswer = ""; barDraft = ""; barAction = nil
        picked = nil; spot = nil
        open(bar: false)
    }

    private var assistBar: some View {
        SelectionBar(kind: .page, phase: barPhase, draft: $barDraft, onAction: run, onKeep: keepBar,
                     onDiscard: { closeBar() }, onRetry: retryBar, onStop: stopBar, onClose: { closeBar() })
    }

    /// The explanation, as it comes (Explicar).
    @ViewBuilder private var assistAnswer: some View {
        if barAction == .explain, !barAnswer.isEmpty || barPhase == .result(.explain) {
            SelectionAnswer(text: barAnswer, working: barPhase == .running(.explain))
                .transition(.pop(scale: 0.97, anchor: .top, reduce: reduceMotion))
        }
    }

    private func sendTeam() {
        if let team { controller.send(team: team.json(dark: scheme == .dark)) }
    }

    private func send() {
        let text = request.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        actions.ask(text); request = ""
    }

    private var askPlaceholder: String { offline ? "Sem conexão" : "Pedir mudança ao \(page.bot)… (ex.: \"põe um gráfico das últimas 4 semanas\")" }

    private var conflictNotice: some View {
        HStack(spacing: Space.sm) {
            Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Color.warning)
            Text("\(page.bot) atualizou enquanto você editava. O seu texto ficou.").textStyle(.small).foregroundStyle(Color.text)
            Spacer(minLength: Space.sm)
            Button("Ver as dele", action: actions.seeTheirs).buttonStyle(BotButtonStyle(.ghost, size: .sm))
            Button("Juntar", action: actions.merge).buttonStyle(BotButtonStyle(.primary, size: .sm))
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.warning.opacity(0.12)))
        .padding(.horizontal, Space.lg).padding(.top, Space.sm)
    }

    private var oldNotice: some View {
        HStack(spacing: Space.sm) {
            Image(systemName: "clock.arrow.circlepath").foregroundStyle(Color.textMuted)
            Text("Você está vendo a versão \(page.version).").textStyle(.small).foregroundStyle(Color.text)
            Spacer(minLength: Space.sm)
            Button("Ver a atual") { actions.pickVersion(latest) }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
            Button("Voltar a esta versão…") { confirmRestore = true }.buttonStyle(BotButtonStyle(.secondary, size: .sm)).disabled(offline)
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface))
        .padding(.horizontal, Space.lg).padding(.top, Space.sm)
    }

    @ViewBuilder private var versionItems: some View {
        ForEach(versions.sorted { $0.number > $1.number }) { v in
            Button { actions.pickVersion(v.number) } label: {
                Text("Versão \(v.number)" + (v.number == latest ? " · atual" : ""))
                Text("\(v.author) · \(PageText.when(v.date)) · \(v.note)")
                if v.number == page.version { Image(systemName: "checkmark") }
            }
        }
    }

    @ViewBuilder private var routineItem: some View {
        Button(action: actions.routine) {
            Label(page.routine.map(PageText.keeps) ?? "Manter atualizada…", systemImage: "arrow.triangle.2.circlepath")
        }
    }

    // MARK: Mac

    #if os(macOS)
    private var content: some View {
        VStack(spacing: 0) {
            header
            Divider().overlay(Color.border)
            if conflict { conflictNotice }
            if old { oldNotice }
            ZStack(alignment: .bottom) {
                PageWebView(page: document, frozen: editing, controller: controller)
                    .overlay(alignment: .topLeading) { GeometryReader { g in floatingBar(in: g.size) } }
                    .overlay(alignment: .topTrailing) {
                        if finding { PageFindBar(controller: controller) { finding = false; controller.clearFind() }.padding(Space.sm) }
                    }
                if !editing {
                    Composer(text: $request, placeholder: askPlaceholder, disabled: offline || page.state != .ready, showsPlus: false, onSend: send)
                        .frame(maxWidth: Layout.modalWidth)
                        .padding(.horizontal, Space.lg).padding(.bottom, Space.xl)
                }
            }
        }
        .frame(minWidth: 640, minHeight: 520)
        .background {
            Button("Buscar na página") { finding = true }.keyboardShortcut("f", modifiers: .command).hidden()
        }
    }

    private var header: some View {
        HStack(spacing: Space.sm) {
            avatar.frame(width: 20, height: 20)
            Text(page.title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
            Text(editing ? (saving ? "· salvando…" : "· editando") : "· atualizada \(PageText.when(page.updatedAt))")
                .textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
            Spacer(minLength: Space.md)
            if page.state == .updating {
                chip { ProgressView().controlSize(.mini); Text("\(page.bot) mexendo junto") }
            } else if let routine = page.routine {
                chip { Circle().fill(Color.success).frame(width: 6, height: 6); Text(routine) }
            }
            Menu {
                versionItems
            } label: { Text("Versão \(page.version)").textStyle(.small) }
            .menuStyle(.borderlessButton).fixedSize()
            .disabled(versions.isEmpty)
            Picker("", selection: Binding(get: { editing && canEdit }, set: { on in
                if !on { controller.flush() }
                editing = on
            })) {
                Text("Ler").tag(false)
                Text("Editar").tag(true)
            }
            .pickerStyle(.segmented).labelsHidden().fixedSize()
            .disabled(!canEdit && !editing)
            .help(offline ? "Sem conexão" : page.state == .updating ? "O \(page.bot) está atualizando a página" : "")
            Button(action: actions.exportPDF) { Label("Exportar PDF", systemImage: "doc.richtext") }
                .buttonStyle(BotButtonStyle(.secondary, size: .sm))
            Menu {
                Button(action: actions.copyLink) { Label("Copiar link", systemImage: "link") }
                routineItem
                if page.routine != nil { Button(action: actions.stopUpdating) { Label("Parar de atualizar", systemImage: "pause.circle") } }
                Divider()
                Button(role: .destructive) { confirmDelete = true } label: { Label("Apagar página", systemImage: "trash") }
            } label: { Image(systemName: "ellipsis") }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            .accessibilityLabel("Mais")
        }
        .padding(.horizontal, Space.lg)
        .frame(height: Layout.headerHeight)
    }

    /// Under the passage's last line, centred on it, kept inside the page; above it when there's no room below
    /// (the composer's band). Follows the passage as the page scrolls or reflows; gone while it's off screen.
    @ViewBuilder private func floatingBar(in size: CGSize) -> some View {
        if barOpen, let spot, canAssist {
            let gap: CGFloat = 8, edge: CGFloat = 12, bottomRoom: CGFloat = editing ? 12 : 104
            let below = spot.bottom + gap
            let fits = below + barSize.height <= size.height - bottomRoom
            let y = fits ? below : spot.rect.minY - gap - barSize.height
            let x = min(max(spot.rect.midX - barSize.width / 2, edge), max(edge, size.width - barSize.width - edge))
            let shown = spot.bottom > 0 && spot.rect.minY < size.height
            VStack(alignment: .leading, spacing: gap) {
                if fits { assistBar; assistAnswer } else { assistAnswer; assistBar }
            }
            .fixedSize()
            .onGeometryChange(for: CGSize.self) { $0.size } action: { barSize = $0 }
            .offset(x: x, y: max(edge, y))
            .opacity(shown && barSize != .zero ? 1 : 0)
            .allowsHitTesting(shown)
            .transition(.pop(scale: 0.96, anchor: .top, reduce: reduceMotion))
            .animation(SelectionBar.curve(reduce: reduceMotion), value: barAction == .explain && !barAnswer.isEmpty)
        }
    }

    private func chip<C: View>(@ViewBuilder _ c: () -> C) -> some View {
        HStack(spacing: Space.xs) { c() }
            .textStyle(.caption).foregroundStyle(Color.textMuted)
            .padding(.horizontal, Space.sm).padding(.vertical, 3)
            .background(Capsule().fill(Color.surface))
    }
    #endif

    // MARK: iPhone

    #if os(iOS)
    private var content: some View {
        ZStack(alignment: .bottom) {
            PageWebView(page: document, frozen: editing, controller: controller).ignoresSafeArea(edges: .bottom)
            if !editing && barOpen && canAssist {
                // The bar sits where the composer was (above the keyboard when you type): under the selection it
                // would fight the system's menu and handles.
                VStack(spacing: Space.sm) { assistAnswer; assistBar }
                    .padding(.horizontal, Space.lg).padding(.bottom, Space.sm)
                    .transition(.pop(scale: 0.96, anchor: .bottom, reduce: reduceMotion))
            } else if !editing {
                // A fade so the text doesn't sit behind the field.
                LinearGradient(colors: [Color.bg.opacity(0), Color.bg], startPoint: .top, endPoint: .bottom)
                    .frame(height: 140).allowsHitTesting(false).ignoresSafeArea(edges: .bottom)
                HStack(spacing: Space.sm) {
                    Button { editing = true } label: { Image(systemName: "pencil").font(.system(size: 17, weight: .medium)).frame(width: 48, height: 48) }
                        .buttonStyle(.plain).foregroundStyle(Color.text)
                        .glassSurface(Circle())
                        .disabled(!canEdit)
                        .accessibilityLabel("Editar")
                    Composer(text: $request, placeholder: offline ? "Sem conexão" : "Pedir mudança ao \(page.bot)", disabled: offline || page.state != .ready,
                             showsPlus: false, glass: true, onSend: send)
                }
                .padding(.horizontal, Space.lg).padding(.bottom, Space.sm)
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            VStack(spacing: 0) {
                if conflict { conflictNotice }
                if old { oldNotice }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(editing)
        .toolbar {
            ToolbarItem(placement: .principal) {
                VStack(spacing: 0) {
                    Text(PageText.short(page.title)).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                    Text(editing ? (saving ? "Salvando…" : unsaved ? "Editando" : "Salvo") : "\(page.bot) · \(PageText.when(page.updatedAt))")
                        .textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                }
            }
            if editing {
                ToolbarItem(placement: .topBarLeading) {
                    Button { if unsaved && offline { confirmDiscard = true } else { controller.flush(); editing = false } } label: { Image(systemName: "xmark") }
                        .accessibilityLabel("Fechar")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Pronto") { controller.flush(); editing = false }.fontWeight(.semibold)
                }
                ToolbarItemGroup(placement: .keyboard) {
                    Button { controller.run("bold") } label: { Image(systemName: "bold") }.accessibilityLabel("Negrito")
                    Button { controller.run("italic") } label: { Image(systemName: "italic") }.accessibilityLabel("Itálico")
                    Button { controller.run("heading") } label: { Image(systemName: "textformat.size") }.accessibilityLabel("Título")
                    Button { controller.run("list") } label: { Image(systemName: "list.bullet") }.accessibilityLabel("Lista")
                    Button { controller.run("link") } label: { Image(systemName: "link") }.accessibilityLabel("Link")
                    Spacer()
                }
            } else {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button(action: actions.exportPDF) { Label("Exportar PDF", systemImage: "doc.richtext") }
                        Button { controller.presentFind() } label: { Label("Buscar na página", systemImage: "magnifyingglass") }
                        Menu { versionItems } label: { Label("Versões", systemImage: "clock.arrow.circlepath"); Text("\(versions.count)") }
                            .disabled(versions.isEmpty)
                        routineItem
                        Button(action: actions.copyLink) { Label("Copiar link", systemImage: "link") }
                        if page.routine != nil { Button(action: actions.stopUpdating) { Label("Parar de atualizar", systemImage: "pause.circle") } }
                        Button(role: .destructive) { confirmDelete = true } label: { Label("Apagar página", systemImage: "trash") }
                    } label: { Image(systemName: "ellipsis") }
                    .accessibilityLabel("Mais")
                }
            }
        }
        .confirmationDialog("Descartar o que não foi salvo?", isPresented: $confirmDiscard) {
            Button("Descartar", role: .destructive) { unsaved = false; editing = false }
        } message: { Text("Sem conexão, a sua última mudança não foi salva.") }
    }
    #endif
}

#if os(macOS)
/// ⌘F on an open page: Enter goes to the next place, ⇧Enter to the one before, Esc closes.
struct PageFindBar: View {
    let controller: PageController
    let close: () -> Void
    @State private var text = ""
    @State private var missing = false
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: Space.xs) {
            Image(systemName: "magnifyingglass").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.textSubtle)
            TextField("Buscar na página", text: $text)
                .textFieldStyle(.plain).frame(width: 200).focused($focused)
                .onSubmit { go(back: NSEvent.modifierFlags.contains(.shift)) }
                .onChange(of: text) { missing = false; go(back: false) }
            if missing { Text("Não achei").textStyle(.caption).foregroundStyle(Color.textMuted) }
            Button { go(back: true) } label: { Image(systemName: "chevron.up") }.buttonStyle(.plain).foregroundStyle(Color.textMuted).accessibilityLabel("Anterior")
            Button { go(back: false) } label: { Image(systemName: "chevron.down") }.buttonStyle(.plain).foregroundStyle(Color.textMuted).accessibilityLabel("Próximo")
            Button(action: close) { Image(systemName: "xmark") }.buttonStyle(.plain).foregroundStyle(Color.textMuted)
                .keyboardShortcut(.cancelAction).accessibilityLabel("Fechar busca")
        }
        .font(.system(size: 13))
        .padding(.horizontal, Space.sm).scaledHeight(32, relativeTo: .body)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
        .compositingGroup().elevation(Elevation.pop)
        .onAppear { focused = true }
    }

    private func go(back: Bool) {
        let words = text
        Task { let found = await controller.find(words, backwards: back); if words == text { missing = !found && !words.isEmpty } }
    }
}

/// A page card's picture: the cached snapshot, or a quiet placeholder while it's made.
struct PageSnapshot: View {
    /// The page's id, version and look: cheap to compare. Hashing the whole HTML on every redraw, and a new picture
    /// for every width the card passed through, took the app to 100% (Alex, 22/10).
    let key: String
    /// Made only when the picture is: building the page's HTML on every redraw cost too.
    let html: () -> String
    /// When there's no picture (it couldn't be made): the page itself, live, as before.
    let fallback: () -> AnyView
    @State private var image: NSImage?
    @State private var failed = false
    /// The card's width in steps of 40 pt: the page lays out for about the card's size, and a new picture isn't
    /// made for every point the card passes through while the window resizes.
    @State private var width: CGFloat = 0
    var body: some View {
        // The picture sits over a fixed area and never sizes it: when it did, a wider picture widened the card, which
        // asked for a wider picture, and the app went round that loop at 70–100% (Alex, 22/10).
        Color.clear
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .overlay(alignment: .topLeading) {
                if let image { Image(nsImage: image).resizable().interpolation(.high).frame(width: image.size.width, height: image.size.height) }
                else if failed { fallback() }
            }
            .clipped()
            .onGeometryChange(for: CGFloat.self) { max(240, ($0.size.width / 40).rounded(.down) * 40) } action: { width = $0 }
        .task(id: "\(key)|\(Int(width))") {
            guard width > 0 else { return }
            image = await PageSnapshots.shared.image(key: "\(key)|\(Int(width))", html: html, size: CGSize(width: width, height: 132))
            failed = image == nil
        }
        .allowsHitTesting(false)
    }
}

/// Pictures of pages, made one at a time by a single web view in a hidden window, and kept.
@MainActor final class PageSnapshots: NSObject, WKNavigationDelegate {
    static let shared = PageSnapshots()
    private let cache = NSCache<NSString, NSImage>()
    /// The last job in line: each waits for the one before (a loop waiting its turn spun on the main thread and
    /// never let the running one finish: 70–100% CPU, Alex 22/10).
    private var tail: Task<Void, Never>?
    /// Pictures that couldn't be made: not tried again.
    private var failed: Set<String> = []
    private var finished: CheckedContinuation<Void, Never>?
    private lazy var web: WKWebView = {
        let w = WKWebView(frame: CGRect(x: 0, y: 0, width: 400, height: 132))
        w.navigationDelegate = self
        w.setValue(false, forKey: "drawsBackground")
        // In a window off screen: a web view outside any window doesn't draw, so it can't be photographed.
        let host = NSWindow(contentRect: CGRect(x: -20_000, y: -20_000, width: 400, height: 132), styleMask: .borderless, backing: .buffered, defer: false)
        host.isReleasedWhenClosed = false
        host.isExcludedFromWindowsMenu = true
        host.collectionBehavior = [.ignoresCycle, .transient, .stationary]
        host.ignoresMouseEvents = true
        host.contentView = w
        host.orderBack(nil)
        host.alphaValue = 0
        hostWindow = host
        return w
    }()
    private var hostWindow: NSWindow?

    func image(key: String, html: @escaping () -> String, size: CGSize) async -> NSImage? {
        let key = key as NSString
        let width = size.width, height = size.height
        if let hit = cache.object(forKey: key) { return hit }
        if failed.contains(key as String) { return nil }
        let before = tail
        let job = Task { @MainActor in
            await before?.value
            guard cache.object(forKey: key) == nil, !failed.contains(key as String) else { return }
            _ = web
            hostWindow?.setContentSize(CGSize(width: width, height: height))
            web.frame = CGRect(x: 0, y: 0, width: width, height: height)
            let page = html()
            // Loaded, or 4 s at most (a page that never says it finished doesn't hold the line).
            await withCheckedContinuation { c in
                finished = c
                web.loadHTMLString(page, baseURL: URL(string: "about:blank"))
                Task { @MainActor in try? await Task.sleep(for: .seconds(4)); self.finished?.resume(); self.finished = nil }
            }
            try? await Task.sleep(for: .milliseconds(250))   // fonts and charts settle
            let config = WKSnapshotConfiguration(); config.rect = CGRect(x: 0, y: 0, width: width, height: height)
            if let shot = try? await web.takeSnapshot(configuration: config) { cache.setObject(shot, forKey: key) }
            else { failed.insert(key as String) }
        }
        tail = job
        await job.value
        return cache.object(forKey: key)
    }

    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { finished?.resume(); finished = nil }
    func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { finished?.resume(); finished = nil }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { finished?.resume(); finished = nil }
}
#endif
