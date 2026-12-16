// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation

/// Charts in a living page (Alex, 22/10: "dashboards com gráficos de verdade"), with no script from the
/// Bot: it writes the data, `<figure data-chart='{"type":"bar","labels":[…],"series":[{"name":…,"values":[…]}]}'>`,
/// and the app draws it as SVG before the page shows (screen, card and PDF alike). On save the figure
/// goes back to its data (the page's script empties it), so the Bot reads and rewrites numbers, not drawings.
///
/// Types: bar (columns, one group per label), hbar (horizontal, for rankings), line, donut (one series).
public enum PageCharts {
    struct Spec: Decodable {
        struct Series: Decodable { var name: String?; var values: [Double] }
        var type: String?
        var title: String?
        var labels: [String]?
        var series: [Series]?
        var unit: String?
    }

    /// The colors, in order: the page's accent and success, then fixed ones that read on light and dark.
    static let colors = ["var(--accent)", "var(--success)", "#F59E0B", "#A78BFA", "#F472B6", "#38BDF8"]

    /// Every chart figure in `html` with its drawing; anything that isn't valid data is left as it was.
    /// `locked`: in Editar the drawing can't be typed into.
    public static func render(_ html: String, locked: Bool = false) -> String {
        let pattern = #"<figure\b([^>]*?)\sdata-chart\s*=\s*(?:'([^']*)'|"([^"]*)")([^>]*)>[\s\S]*?</figure>"#
        guard let re = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return html }
        let ns = html as NSString
        var out = "", last = 0
        for m in re.matches(in: html, range: NSRange(location: 0, length: ns.length)) {
            out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            let whole = ns.substring(with: m.range)
            let raw = [2, 3].compactMap { i -> String? in m.range(at: i).location == NSNotFound ? nil : ns.substring(with: m.range(at: i)) }.first ?? ""
            let before = ns.substring(with: m.range(at: 1)), after = ns.substring(with: m.range(at: 4))
            if let data = decodeEntities(raw).data(using: .utf8), let spec = try? JSONDecoder().decode(Spec.self, from: data), let svg = draw(spec) {
                let attr = ns.substring(with: NSRange(location: m.range(at: 1).location + m.range(at: 1).length,
                                                      length: m.range(at: 4).location - m.range(at: 1).location - m.range(at: 1).length))
                let caption = spec.title.map { "<figcaption>\(esc($0))</figcaption>" } ?? ""
                out += "<figure\(before)\(attr)\(after) class=\"chart\"\(locked ? " contenteditable=\"false\"" : "")>\(caption)\(svg)</figure>"
            } else {
                out += whole
            }
            last = m.range.location + m.range.length
        }
        out += ns.substring(from: last)
        return out
    }

    /// The chart's look on the page (in PageDocument's css).
    static let css = """
        figure.chart { margin: 4px 0 18px; padding: 12px 14px 8px; border: 1px solid var(--border); border-radius: 10px; }
        figure.chart figcaption { font-size: 13px; font-weight: 600; margin: 0 0 6px; }
        figure.chart svg { display: block; width: 100%; height: auto; overflow: visible; }
        figure.chart text { font: 500 13px Inter, system-ui, sans-serif; fill: var(--muted); }
        @media (max-width: 520px) { figure.chart text { font-size: 19px; } figure.chart .legend text { font-size: 19px; } }
        figure.chart .legend text { fill: var(--text); }
        figure[data-chart]:not(.chart):empty::before { content: "Gráfico"; color: var(--muted); font-size: 12px; }
        """

    /// A row of bars (`<ul class="bars"><li data-value="5.4"><span>EMEA</span><b>$5,4M · 52</b></li>…`): each
    /// row's length as --v, from its data-value over the list's highest.
    public static func bars(_ html: String) -> String {
        guard let list = try? NSRegularExpression(pattern: #"<ul\b[^>]*\bclass\s*=\s*["'][^"']*\bbars\b[^"']*["'][^>]*>[\s\S]*?</ul>"#, options: .caseInsensitive),
              let item = try? NSRegularExpression(pattern: #"<li\b([^>]*?)\sdata-value\s*=\s*["']\s*(-?[\d.,]+)\s*["']([^>]*)>"#, options: .caseInsensitive) else { return html }
        let ns = html as NSString
        var out = "", last = 0
        for m in list.matches(in: html, range: NSRange(location: 0, length: ns.length)) {
            out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            let block = ns.substring(with: m.range), bns = block as NSString
            let rows = item.matches(in: block, range: NSRange(location: 0, length: bns.length))
            let value = { (r: NSTextCheckingResult) in Double(bns.substring(with: r.range(at: 2)).replacingOccurrences(of: ",", with: ".")) ?? 0 }
            let top = rows.map(value).max() ?? 0
            var b = "", at = 0
            for r in rows {
                b += bns.substring(with: NSRange(location: at, length: r.range.location - at))
                let v = top > 0 ? max(0, min(1, value(r) / top)) : 0
                b += "<li\(bns.substring(with: r.range(at: 1))) data-value=\"\(bns.substring(with: r.range(at: 2)))\"\(bns.substring(with: r.range(at: 3))) style=\"--v:\(String(format: "%.3f", v))\">"
                at = r.range.location + r.range.length
            }
            b += bns.substring(from: at)
            out += b
            last = m.range.location + m.range.length
        }
        return out + ns.substring(from: last)
    }

    // MARK: drawing

    static func draw(_ s: Spec) -> String? {
        let series = (s.series ?? []).filter { !$0.values.isEmpty }
        guard !series.isEmpty, series.allSatisfy({ $0.values.allSatisfy(\.isFinite) }) else { return nil }
        let labels = s.labels ?? series[0].values.indices.map { "\($0 + 1)" }
        switch (s.type ?? "bar").lowercased() {
        case "line": return line(series, labels, unit: s.unit ?? "", title: s.title)
        case "donut", "pie": return donut(series[0], labels, unit: s.unit ?? "", title: s.title)
        case "hbar": return hbar(series, labels, unit: s.unit ?? "", title: s.title)
        default: return bars(series, labels, unit: s.unit ?? "", title: s.title)
        }
    }

    static let width: Double = 640, height: Double = 240
    private static let left: Double = 44, right: Double = 8, top: Double = 14, bottom: Double = 34

    /// A round step for the axis (1, 2, 2.5, 5 × 10ⁿ) giving at most 5 lines above zero.
    static func niceStep(_ v: Double) -> Double {
        guard v > 0 else { return 1 }
        let raw = v / 5, p = pow(10, floor(log10(raw))), f = raw / p
        return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p
    }
    /// The axis' top: the highest value rounded up to a step (4 → 4, 37 → 40), so the lines read as numbers.
    static func niceMax(_ v: Double) -> Double {
        guard v > 0 else { return 1 }
        let step = niceStep(v)
        return (v / step).rounded(.up) * step
    }
    static func number(_ v: Double, _ unit: String) -> String {
        let s = v.rounded() == v ? String(Int(v)) : String(format: "%.1f", v).replacingOccurrences(of: ".", with: ",")
        return unit.isEmpty ? s : unit == "%" ? s + "%" : unit.hasSuffix(" ") || unit.count <= 3 && unit.first?.isLetter == false ? unit + s : s + " " + unit
    }

    /// The legend's own strip below the chart (it used to touch the axis' labels).
    static let legendRoom: Double = 30
    private static func open(_ title: String?, legend: Bool = false) -> String {
        "<svg viewBox=\"0 0 \(Int(width)) \(Int(height + (legend ? legendRoom : 0)))\" role=\"img\" aria-label=\"\(esc(title ?? "Gráfico"))\" xmlns=\"http://www.w3.org/2000/svg\">"
    }
    private static func grid(max: Double, unit: String) -> String {
        let h = height - top - bottom, step = niceStep(max), lines = Int((max / step).rounded())
        return (0...lines).map { i -> String in
            let v = step * Double(i), y = top + h - h * v / max
            return "<line x1=\"\(left)\" x2=\"\(width - right)\" y1=\"\(y)\" y2=\"\(y)\" style=\"stroke:var(--border);stroke-width:1\"/>"
                + "<text x=\"\(left - 6)\" y=\"\(y + 4)\" text-anchor=\"end\">\(esc(number(v, unit)))</text>"
        }.joined()
    }
    private static func legend(_ series: [Spec.Series]) -> String {
        guard series.count > 1 else { return "" }
        var x = left, out = "<g class=\"legend\">"
        for (i, s) in series.enumerated() {
            let name = esc(s.name ?? "Série \(i + 1)")
            out += "<rect x=\"\(x)\" y=\"\(height + legendRoom - 18)\" width=\"10\" height=\"10\" rx=\"2\" style=\"fill:\(colors[i % colors.count])\"/><text x=\"\(x + 15)\" y=\"\(height + legendRoom - 8)\">\(name)</text>"
            x += 30 + Double((s.name ?? "Série 0").count) * 11   // room for the iPhone's larger letters
        }
        return out + "</g>"
    }
    private static func xLabels(_ labels: [String], centers: [Double], y: Double) -> String {
        let step = max(1, Int(ceil(Double(labels.count) / 12)))   // at most 12 labels under the axis
        return labels.enumerated().compactMap { i, l in
            i % step == 0 && i < centers.count ? "<text x=\"\(centers[i])\" y=\"\(y)\" text-anchor=\"middle\">\(esc(String(l.prefix(14))))</text>" : nil
        }.joined()
    }

    static func bars(_ series: [Spec.Series], _ labels: [String], unit: String, title: String?) -> String {
        let n = max(labels.count, series.map(\.values.count).max() ?? 0)
        let top = niceMax(series.flatMap(\.values).max() ?? 1), h = height - self.top - bottom
        let slot = (width - left - right) / Double(n), group = slot * 0.72, bar = group / Double(series.count)
        var out = open(title, legend: series.count > 1) + grid(max: top, unit: unit)
        var centers: [Double] = []
        for i in 0..<n {
            let x0 = left + slot * Double(i) + (slot - group) / 2
            centers.append(x0 + group / 2)
            for (k, s) in series.enumerated() where i < s.values.count {
                let v = max(0, s.values[i]), bh = h * v / top
                out += "<rect x=\"\(x0 + bar * Double(k) + 1)\" y=\"\(self.top + h - bh)\" width=\"\(max(1, bar - 2))\" height=\"\(bh)\" rx=\"3\" style=\"fill:\(colors[k % colors.count])\"><title>\(esc(labels[safe: i] ?? "")): \(esc(number(s.values[i], unit)))</title></rect>"
                if n * series.count <= 12 { out += "<text x=\"\(x0 + bar * Double(k) + bar / 2)\" y=\"\(self.top + h - bh - 4)\" text-anchor=\"middle\">\(esc(number(s.values[i], unit)))</text>" }
            }
        }
        out += xLabels(labels, centers: centers, y: self.top + h + 16) + legend(series)
        return out + "</svg>"
    }

    static func hbar(_ series: [Spec.Series], _ labels: [String], unit: String, title: String?) -> String {
        let values = series[0].values, n = values.count
        let top = niceMax(values.max() ?? 1), labelW: Double = 140, row = min(28, (height - 8) / Double(n))
        var out = "<svg viewBox=\"0 0 \(Int(width)) \(Int(row * Double(n) + 8))\" role=\"img\" aria-label=\"\(esc(title ?? "Gráfico"))\" xmlns=\"http://www.w3.org/2000/svg\">"
        for (i, v) in values.enumerated() {
            let y = 4 + row * Double(i), w = (width - labelW - 70) * max(0, v) / top
            out += "<text x=\"\(labelW - 8)\" y=\"\(y + row * 0.62)\" text-anchor=\"end\">\(esc(String((labels[safe: i] ?? "").prefix(22))))</text>"
            out += "<rect x=\"\(labelW)\" y=\"\(y + row * 0.18)\" width=\"\(max(1, w))\" height=\"\(row * 0.64)\" rx=\"3\" style=\"fill:\(colors[0])\"/>"
            out += "<text x=\"\(labelW + w + 6)\" y=\"\(y + row * 0.62)\">\(esc(number(v, unit)))</text>"
        }
        return out + "</svg>"
    }

    static func line(_ series: [Spec.Series], _ labels: [String], unit: String, title: String?) -> String {
        let n = max(labels.count, series.map(\.values.count).max() ?? 0)
        let all = series.flatMap(\.values), top = niceMax(all.max() ?? 1), h = height - self.top - bottom
        let step = n > 1 ? (width - left - right - 20) / Double(n - 1) : 0
        let xs = (0..<n).map { left + 10 + step * Double($0) }
        var out = open(title, legend: series.count > 1) + grid(max: top, unit: unit)
        for (k, s) in series.enumerated() {
            let pts = s.values.prefix(n).enumerated().map { i, v in (xs[i], self.top + h - h * max(0, v) / top) }
            let color = colors[k % colors.count]
            out += "<polyline points=\"\(pts.map { "\($0.0),\($0.1)" }.joined(separator: " "))\" style=\"fill:none;stroke:\(color);stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round\"/>"
            for (i, p) in pts.enumerated() {
                out += "<circle cx=\"\(p.0)\" cy=\"\(p.1)\" r=\"3.5\" style=\"fill:\(color)\"><title>\(esc(labels[safe: i] ?? "")): \(esc(number(s.values[i], unit)))</title></circle>"
            }
        }
        out += xLabels(labels, centers: xs, y: self.top + h + 16) + legend(series)
        return out + "</svg>"
    }

    static func donut(_ s: Spec.Series, _ labels: [String], unit: String, title: String?) -> String {
        let values = s.values.map { max(0, $0) }, total = values.reduce(0, +)
        guard total > 0 else { return open(title) + "</svg>" }
        let cx = 120.0, cy = height / 2, r = 92.0, r2 = 58.0
        var out = open(title), angle = -Double.pi / 2
        for (i, v) in values.enumerated() where v > 0 {
            let sweep = 2 * Double.pi * v / total, end = angle + min(sweep, 2 * Double.pi - 0.0001)
            let large = sweep > Double.pi ? 1 : 0
            let p = { (rad: Double, a: Double) in (cx + rad * cos(a), cy + rad * sin(a)) }
            let (x1, y1) = p(r, angle), (x2, y2) = p(r, end), (x3, y3) = p(r2, end), (x4, y4) = p(r2, angle)
            out += "<path d=\"M\(x1),\(y1) A\(r),\(r) 0 \(large) 1 \(x2),\(y2) L\(x3),\(y3) A\(r2),\(r2) 0 \(large) 0 \(x4),\(y4) Z\" style=\"fill:\(colors[i % colors.count])\"><title>\(esc(labels[safe: i] ?? "")): \(esc(number(v, unit)))</title></path>"
            angle = end
        }
        out += "<text x=\"\(cx)\" y=\"\(cy + 5)\" text-anchor=\"middle\" style=\"font-size:26px;font-weight:650;fill:var(--text)\">\(esc(number(total, unit)))</text><g class=\"legend\">"
        for (i, v) in values.enumerated() {
            let y = 30 + Double(i) * 24
            guard y < height - 8 else { break }
            let pct = Int((v / total * 100).rounded())
            out += "<rect x=\"250\" y=\"\(y - 9)\" width=\"10\" height=\"10\" rx=\"2\" style=\"fill:\(colors[i % colors.count])\"/><text x=\"266\" y=\"\(y)\">\(esc(String((labels[safe: i] ?? "").prefix(30)))) · \(esc(number(v, unit))) (\(pct)%)</text>"
        }
        return out + "</g></svg>"
    }

    // MARK: text

    static func esc(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
    }
    static func decodeEntities(_ s: String) -> String {
        s.replacingOccurrences(of: "&quot;", with: "\"").replacingOccurrences(of: "&#39;", with: "'").replacingOccurrences(of: "&#x27;", with: "'")
            .replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&gt;", with: ">").replacingOccurrences(of: "&amp;", with: "&")
    }
}

private extension Array {
    subscript(safe i: Int) -> Element? { indices.contains(i) ? self[i] : nil }
}
