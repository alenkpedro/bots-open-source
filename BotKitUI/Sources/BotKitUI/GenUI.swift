// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import Charts
import WebKit

// Answers that are more than text: a native chart drawn from the Bot's numbers, and a small
// interactive page (a calculator, a converter, sliders) that runs sandboxed, with no network.

/// A chart a Bot sent (botd's show_chart): bars, a line or a pie.
public struct ChartCard: View {
    public struct Series: Identifiable, Sendable {
        public var id: String { name }
        public let name: String
        public let values: [Double]
        public init(name: String, values: [Double]) { self.name = name; self.values = values }
    }
    let title: String
    let type: String
    let labels: [String]
    let series: [Series]
    let unit: String
    @Environment(\.accentColors) private var accent

    public init(title: String, type: String, labels: [String], series: [Series], unit: String) {
        self.title = title; self.type = type; self.labels = labels; self.series = series; self.unit = unit
    }

    private struct Point: Identifiable { let id: String; let series: String; let label: String; let index: Int; let value: Double }
    private var points: [Point] {
        series.flatMap { s in
            s.values.enumerated().compactMap { i, v in i < labels.count ? Point(id: "\(s.name)-\(i)", series: s.name, label: labels[i], index: i, value: v) : nil }
        }
    }
    private var multi: Bool { series.count > 1 }
    private var palette: [Color] { [accent.fill, Color.textMuted, BotHue.all[2], BotHue.all[1]] }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            if !title.isEmpty { Text(title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text) }
            chart
                .chartForegroundStyleScale(domain: series.map(\.name), range: Array(palette.prefix(max(1, series.count))))
                .chartLegend(multi || type == "pie" ? .visible : .hidden)
                .frame(height: type == "pie" ? 200 : 180)
        }
        .padding(Space.md)
        .frame(maxWidth: 460, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.surface))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
    }

    @ViewBuilder private var chart: some View {
        switch type {
        case "line":
            Chart(points) { p in
                LineMark(x: .value("", p.label), y: .value(unit, p.value)).foregroundStyle(by: .value("Série", p.series))
                PointMark(x: .value("", p.label), y: .value(unit, p.value)).foregroundStyle(by: .value("Série", p.series))
            }
        case "pie":
            // One series: each label is a slice.
            Chart(points.filter { $0.series == series.first?.name }) { p in
                SectorMark(angle: .value(unit, p.value), innerRadius: .ratio(0.55), angularInset: 1.5)
                    .foregroundStyle(by: .value("Item", p.label))
                    .cornerRadius(3)
            }
            .chartForegroundStyleScale(range: [accent.fill, accent.fill.opacity(0.7), accent.fill.opacity(0.45), Color.textMuted, Color.textSubtle.opacity(0.6), Color.border])
        default:
            Chart(points) { p in
                BarMark(x: .value("", p.label), y: .value(unit, p.value))
                    .foregroundStyle(by: .value("Série", p.series))
                    .position(by: .value("Série", p.series))
                    .cornerRadius(4)
                    .annotation(position: .top, spacing: 2) {
                        if !multi { Text(Self.short(p.value)).textStyle(.caption).foregroundStyle(Color.textMuted) }
                    }
            }
        }
    }

    /// 1349.1 → "1.349", 0.75 → "0,75": short, in Portuguese.
    static func short(_ v: Double) -> String {
        let f = NumberFormatter(); f.locale = Locale(identifier: "pt_BR"); f.numberStyle = .decimal
        // Cents when there are cents (R$ 1.996,99 is not 1.997); big numbers stay whole.
        let cents = v.rounded() != v && abs(v) < 100_000
        f.minimumFractionDigits = cents ? 2 : 0; f.maximumFractionDigits = cents ? 2 : 0
        return f.string(from: NSNumber(value: v)) ?? "\(v)"
    }

    private var spoken: String {
        let items = series.map { s in
            zip(labels, s.values).map { "\($0): \(Self.short($1)) \(unit)" }.joined(separator: ", ")
        }
        return "Gráfico. \(title). " + items.joined(separator: ". ")
    }
}

/// A small page a Bot made (botd's show_widget). No network, no files, no navigation: only the
/// page itself. A button inside it may call bots.reply("…"), which sends the text as your message.
public struct WidgetCard: View {
    let title: String
    let html: String
    let onReply: (String) -> Void
    /// Already answered (what you tapped): its buttons switch off, so it doesn't still ask (Alex, 23/10).
    var answered: String? = nil
    @State private var height: CGFloat = 120
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accentColors) private var accent

    public init(title: String, html: String, answered: String? = nil, onReply: @escaping (String) -> Void) {
        self.title = title; self.html = html; self.answered = answered; self.onReply = onReply
    }
    static let answeredStyle = "<style>button,[onclick],input[type=button],input[type=submit]{pointer-events:none!important;opacity:.38!important;filter:grayscale(1)}</style>"

    /// Taller than this, the card scrolls inside and offers the whole thing in a window of its own.
    static let tallest: CGFloat = 640
    @State private var fullScreen = false
    @State private var fullHeight: CGFloat = 400

    public var body: some View {
        let page = WidgetPage.document(html + (answered != nil ? Self.answeredStyle : ""), vars: WidgetPage.vars(scheme: scheme, accent: WidgetPage.accent(accent, dark: scheme == .dark)))
        let tall = height > Self.tallest + 1
        VStack(alignment: .leading, spacing: Space.sm) {
            if !title.isEmpty || tall {
                HStack {
                    Text(title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                    Spacer()
                    if tall {
                        Button { fullScreen = true } label: { Label("Tela cheia", systemImage: "arrow.up.left.and.arrow.down.right") }
                            .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                    }
                }
            }
            WidgetWebView(page: page, height: $height, scrolls: tall, onReply: onReply)
                .frame(height: min(max(height, 60), Self.tallest))
                .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            if tall { Text("Role dentro do cartão para ver o resto.").textStyle(.caption).foregroundStyle(Color.textSubtle) }
        }
        .sheet(isPresented: $fullScreen) {
            VStack(alignment: .leading, spacing: Space.sm) {
                HStack {
                    Text(title).textStyle(.title).foregroundStyle(Color.text)
                    Spacer()
                    Button("Fechar") { fullScreen = false }.buttonStyle(BotButtonStyle(.ghost, size: .sm)).keyboardShortcut(.cancelAction)
                }
                WidgetWebView(page: page, height: $fullHeight, scrolls: true, onReply: { fullScreen = false; onReply($0) })
            }
            .padding(Space.lg)
            #if os(macOS)
            .frame(width: 760, height: 820)
            #endif
            .background(Color.bg)
        }
        .padding(Space.md)
        .frame(maxWidth: 520, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.surface))
    }
}

enum WidgetPage {
    /// Locked down by a Content Security Policy: inline style and script only, images as data: URLs.
    static func document(_ body: String, vars: String) -> String {
        // A whole page (it happens): keep its own look, add only the lock and the bridge.
        if body.range(of: "<html", options: .caseInsensitive) != nil || body.range(of: "<head", options: .caseInsensitive) != nil {
            let inject = csp + bridge
            if let head = body.range(of: "<head>", options: .caseInsensitive) {
                return body.replacingCharacters(in: head, with: "<head>" + inject)
            }
            return inject + body
        }
        return """
        <!doctype html><html><head><meta charset="utf-8">\(csp)
        <style>
        :root { \(vars) color-scheme: light dark; }
        html, body { margin: 0; padding: 0; background: transparent; color: var(--text);
          font: 15px/1.4 -apple-system, system-ui, sans-serif; -webkit-text-size-adjust: 100%; }
        button, input, select, textarea { font: inherit; color: var(--text); }
        input, select, textarea { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 6px 8px; }
        input[type=range] { padding: 0; border: 0; background: transparent; accent-color: var(--accent); width: 100%; }
        </style>\(bridge)</head><body>\(body)</body></html>
        """
    }

    static let csp = """
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:">
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
        """
    static let bridge = """
        <script>
        window.bots = { reply: function (t) { window.webkit.messageHandlers.bots.postMessage({ reply: String(t).slice(0, 2000) }); } };
        function __h() { window.webkit.messageHandlers.bots.postMessage({ height: document.documentElement.scrollHeight }); }
        window.addEventListener('load', function () { __h(); new ResizeObserver(__h).observe(document.body); });
        </script>
        """

    static func vars(scheme: ColorScheme, accent: Color) -> String {
        let dark = scheme == .dark
        let pairs: [(String, Color)] = [("--text", .text), ("--muted", .textMuted), ("--surface", .surface2), ("--border", .border), ("--accent", accent)]
        // --on-accent: what goes on a button filled with --accent (always white now, see accent(_:)).
        return pairs.map { "\($0.0): \(hex($0.1, dark: dark));" }.joined(separator: " ") + " --on-accent: #FFFFFF;"
    }

    /// A card's --accent: the Bot's deep shade, the one its buttons use, which takes white text. The
    /// bright colour made "Aprovar" white on near-white for a grey Bot (Alex, 20/10); a Bot whose
    /// deep shade is light (the grey one) gets the bubbles' blue instead.
    static func accent(_ a: AccentColors, dark: Bool) -> Color {
        hex(a.onBubble, dark: dark) == "#FFFFFF" ? a.bubble : .bubbleUser
    }

    static func hex(_ color: Color, dark: Bool) -> String {
        #if os(macOS)
        var out = "#888888"
        NSAppearance(named: dark ? .darkAqua : .aqua)?.performAsCurrentDrawingAppearance {
            if let c = NSColor(color).usingColorSpace(.sRGB) {
                out = String(format: "#%02X%02X%02X", Int(c.redComponent * 255), Int(c.greenComponent * 255), Int(c.blueComponent * 255))
            }
        }
        return out
        #else
        let c = UIColor(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: dark ? .dark : .light))
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        c.getRed(&r, green: &g, blue: &b, alpha: &a)
        return String(format: "#%02X%02X%02X", Int(r * 255), Int(g * 255), Int(b * 255))
        #endif
    }
}

final class WidgetBridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    var height: Binding<CGFloat>
    var loaded = ""
    var onReply: (String) -> Void
    init(height: Binding<CGFloat>, onReply: @escaping (String) -> Void) { self.height = height; self.onReply = onReply }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        if let h = body["height"] as? Double { DispatchQueue.main.async { self.height.wrappedValue = CGFloat(h) } }
        if let r = body["reply"] as? String, !r.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            DispatchQueue.main.async { self.onReply(r) }
        }
    }
    // Only the page itself loads: no links, no redirects, no frames from elsewhere.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.navigationType == .other && (action.request.url?.absoluteString == "about:blank" || action.request.url == nil) ? .allow : .cancel)
    }
}

extension WidgetWebView {
    static func make(_ bridge: WidgetBridge) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(bridge, name: "bots")
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = bridge
        #if os(macOS)
        web.setValue(false, forKey: "drawsBackground")
        #else
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        #endif
        return web
    }
}

#if os(macOS)
struct WidgetWebView: NSViewRepresentable {
    let page: String
    @Binding var height: CGFloat
    var scrolls = false   // the Mac's web view scrolls on its own when the content is taller
    let onReply: (String) -> Void
    func makeCoordinator() -> WidgetBridge { WidgetBridge(height: $height, onReply: onReply) }
    func makeNSView(context: Context) -> WKWebView {
        let web = Self.make(context.coordinator)
        web.loadHTMLString(page, baseURL: URL(string: "about:blank"))
        context.coordinator.loaded = page
        return web
    }
    func updateNSView(_ web: WKWebView, context: Context) {
        context.coordinator.onReply = onReply
        if context.coordinator.loaded != page { context.coordinator.loaded = page; web.loadHTMLString(page, baseURL: URL(string: "about:blank")) }
    }
}
#else
struct WidgetWebView: UIViewRepresentable {
    let page: String
    @Binding var height: CGFloat
    var scrolls = false
    let onReply: (String) -> Void
    func makeCoordinator() -> WidgetBridge { WidgetBridge(height: $height, onReply: onReply) }
    func makeUIView(context: Context) -> WKWebView {
        let web = Self.make(context.coordinator)
        web.loadHTMLString(page, baseURL: URL(string: "about:blank"))
        context.coordinator.loaded = page
        return web
    }
    func updateUIView(_ web: WKWebView, context: Context) {
        context.coordinator.onReply = onReply
        web.scrollView.isScrollEnabled = scrolls
        if context.coordinator.loaded != page { context.coordinator.loaded = page; web.loadHTMLString(page, baseURL: URL(string: "about:blank")) }
    }
}
#endif
