// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import CoreText
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The app's themes (like Grok's new ones): a tint over the neutral colours (backgrounds, surfaces,
/// borders, text), in light and dark; the accent and the Bots' colours stay. Set at launch and when
/// you pick one (the app redraws then).
public enum BotTheme: String, CaseIterable, Identifiable {
    case standard, midnight, paper, forest
    public var id: String { rawValue }
    public var label: String { switch self { case .standard: "Padrão"; case .midnight: "Meia-noite"; case .paper: "Papel"; case .forest: "Floresta" } }
    nonisolated(unsafe) public static var current: BotTheme = BotTheme(rawValue: UserDefaults.standard.string(forKey: "theme") ?? "") ?? .standard
    /// The tint for light and dark, and how much of it a neutral takes.
    var tint: (light: (Double, Double, Double), dark: (Double, Double, Double), amount: Double)? {
        switch self {
        case .standard: nil
        case .midnight: ((228, 234, 248), (16, 24, 48), 0.55)
        case .paper: ((250, 242, 226), (44, 36, 28), 0.6)
        case .forest: ((230, 240, 232), (16, 32, 24), 0.55)
        }
    }
    /// A neutral (a grey) leans toward the theme; anything with colour is left as it is. Darker greys
    /// lean more in dark mode and lighter ones in light, so text keeps its contrast.
    func apply(_ c: (Int, Int, Int), dark: Bool) -> (Double, Double, Double) {
        let rgb = (Double(c.0), Double(c.1), Double(c.2))
        guard let t = tint, max(c.0, c.1, c.2) - min(c.0, c.1, c.2) <= 12 else { return rgb }
        let target = dark ? t.dark : t.light
        let lum = (rgb.0 + rgb.1 + rgb.2) / 765
        let w = t.amount * (dark ? max(0, 1 - lum * 1.6) : max(0, (lum - 0.55) / 0.45))
        if w <= 0 { return rgb }
        // Keep the grey's own lightness, take the tint's hue.
        let tl = (target.0 + target.1 + target.2) / 3, gl = (rgb.0 + rgb.1 + rgb.2) / 3
        let hued = (target.0 - tl + gl, target.1 - tl + gl, target.2 - tl + gl)
        return (rgb.0 + (hued.0 - rgb.0) * w, rgb.1 + (hued.1 - rgb.1) * w, rgb.2 + (hued.2 - rgb.2) * w)
    }
}

/// A theme to pick: its light and dark halves (background and a surface), with its name under it.
public struct ThemeSwatch: View {
    let theme: BotTheme
    let selected: Bool
    let action: () -> Void
    public init(theme: BotTheme, selected: Bool, action: @escaping () -> Void) { self.theme = theme; self.selected = selected; self.action = action }
    private func color(_ c: (Int, Int, Int), dark: Bool) -> Color {
        let v = theme.apply(c, dark: dark)
        return Color(red: v.0 / 255, green: v.1 / 255, blue: v.2 / 255)
    }
    public var body: some View {
        Button(action: action) {
            VStack(spacing: 4) {
                HStack(spacing: 0) {
                    ZStack { color((255, 255, 255), dark: false); RoundedRectangle(cornerRadius: 3).fill(color((235, 235, 235), dark: false)).padding(6) }
                    ZStack { color((22, 22, 22), dark: true); RoundedRectangle(cornerRadius: 3).fill(color((42, 42, 42), dark: true)).padding(6) }
                }
                .frame(width: 52, height: 34)
                .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(selected ? Color.accent : Color.border, lineWidth: selected ? 2 : 1))
                Text(theme.label).scaledSystemFont(size: 11, weight: selected ? .semibold : .regular, relativeTo: .caption2).foregroundStyle(selected ? Color.accent : Color.textMuted)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Tema \(theme.label)")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// The type the app reads in (Grok's new font): the system's, rounded, or serif (New York).
public enum BotFont: String, CaseIterable, Identifiable {
    /// Inter, measured the closest free typeface to the Grok app's Universal Sans (same line width and stroke,
    /// 19/10/2026), with its slightly tight tracking; still in Ajustes for whoever prefers it.
    /// `standard` is the system's (SF Pro), the default on both (Alex, 11/2026): the iPhone's follows Dynamic Type,
    /// the Mac's matches its menus, sheets and the screen titles' SF Pro Expanded.
    case standard, inter, rounded, serif
    public var id: String { rawValue }
    public var label: String { switch self { case .inter: "Inter"; case .standard: "Sistema"; case .rounded: "Arredondada"; case .serif: "Serifada" } }
    public var design: Font.Design { switch self { case .inter, .standard: .default; case .rounded: .rounded; case .serif: .serif } }
    public static let platformDefault: BotFont = .standard
    /// The one-time move from Inter, per platform: the iPhone moved first, the Mac after (its own flag, so a Mac
    /// that shares nothing with the phone still moves once).
    #if os(iOS)
    static let movedKey = "fontMovedToSF"
    #else
    static let movedKey = "fontMovedToSFMac"
    #endif
    nonisolated(unsafe) public static var current: BotFont = {
        let d = UserDefaults.standard
        // Inter was the default until SF Pro took its place: a saved "inter" moves to SF Pro once, and whoever
        // picks Inter again in Ajustes afterwards keeps it.
        if !d.bool(forKey: movedKey) {
            d.set(true, forKey: movedKey)
            if d.string(forKey: "font") == BotFont.inter.rawValue { d.set(BotFont.standard.rawValue, forKey: "font") }
        }
        return BotFont(rawValue: d.string(forKey: "font") ?? "") ?? platformDefault
    }()

    /// Inter, registered once from the package (the app, the widgets and the share extension all draw with it).
    public static let registered: Bool = {
        guard let url = Bundle.module.url(forResource: "Inter", withExtension: "ttf", subdirectory: "Fonts") else { return false }
        return CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil) || CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) != nil
    }()

    /// The font for a size and weight in this typeface (a monospaced or rounded design asked for keeps the system's).
    public func font(size: CGFloat, weight: Font.Weight, design: Font.Design = .default) -> Font {
        // fixedSize: `size` comes already scaled for the text size (ScaledFont); `.custom(_:size:)` scaled it again,
        // so Inter grew about twice as much as the system face at the larger sizes.
        if self == .inter, design == .default, Self.registered { return .custom("Inter", fixedSize: size).weight(weight) }
        return .system(size: size, weight: weight, design: design == .default ? self.design : design)
    }
    /// Inter's tracking, a touch tight like the Grok app's (-0.008 em); none for the others.
    public func tracking(_ size: CGFloat) -> CGFloat { self == .inter ? -0.008 * size : 0 }
}

#if os(iOS)
public extension BotFont {
    /// The navigation bars' titles (UIKit's, out of SwiftUI's reach) in this typeface: the inline
    /// title at 17 semibold, the large one at 34 bold. Bars made after this call pick it up.
    @MainActor func applyToNavigationBars() {
        func ui(_ size: CGFloat, _ weight: UIFont.Weight) -> UIFont {
            if self == .inter, Self.registered, let inter = UIFont(name: "Inter", size: size) {
                return UIFont(descriptor: inter.fontDescriptor.addingAttributes([.traits: [UIFontDescriptor.TraitKey.weight: weight]]), size: size)
            }
            let base = UIFont.systemFont(ofSize: size, weight: weight)
            let design: UIFontDescriptor.SystemDesign? = self == .rounded ? .rounded : self == .serif ? .serif : nil
            return design.flatMap { base.fontDescriptor.withDesign($0) }.map { UIFont(descriptor: $0, size: size) } ?? base
        }
        let bar = UINavigationBar.appearance()
        bar.titleTextAttributes = [.font: UIFontMetrics(forTextStyle: .headline).scaledFont(for: ui(17, .semibold))]
        bar.largeTitleTextAttributes = [.font: UIFontMetrics(forTextStyle: .largeTitle).scaledFont(for: ui(34, .bold))]
    }
}
#endif

public extension EnvironmentValues {
    /// The font you picked (set at the root): every text style follows it as soon as it changes.
    @Entry var botFont: BotFont = BotFont.current
}

#if os(iOS)
/// The theme as a trait of the window: changing it makes UIKit (and SwiftUI) redraw every colour in
/// place, without closing the screen you're on.
public struct BotThemeTrait: UITraitDefinition { public static let defaultValue = "" }
public extension BotTheme {
    @MainActor static func applyToWindows() {
        for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
            for w in scene.windows { w.traitOverrides[BotThemeTrait.self] = current.rawValue }
        }
    }
}
#endif

public extension Color {
    /// Resolves per appearance (light/dark) at draw time, through the theme.
    static func adaptive(light: (Int, Int, Int), dark: (Int, Int, Int)) -> Color {
        #if os(macOS)
        Color(nsColor: NSColor(name: nil) { appearance in
            let isDark = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            let c = BotTheme.current.apply(isDark ? dark : light, dark: isDark)
            return NSColor(srgbRed: CGFloat(c.0) / 255, green: CGFloat(c.1) / 255, blue: CGFloat(c.2) / 255, alpha: 1)
        })
        #else
        Color(uiColor: UIColor { traits in
            let isDark = traits.userInterfaceStyle == .dark
            let theme = BotTheme(rawValue: traits[BotThemeTrait.self]) ?? BotTheme.current
            let c = theme.apply(isDark ? dark : light, dark: isDark)
            return UIColor(red: CGFloat(c.0) / 255, green: CGFloat(c.1) / 255, blue: CGFloat(c.2) / 255, alpha: 1)
        })
        #endif
    }
}

public extension View {
    /// Applies a type token: size, weight and line height. On the iPhone it follows the text size
    /// set in the phone's settings (Dynamic Type), like the system's own apps.
    func textStyle(_ t: TypeToken) -> some View {
        modifier(ScaledFont(size: t.size, weight: t.weight, lineHeight: t.lineHeight, relativeTo: t.relative, tracking: t.tracking))
    }

    /// A screen's own title (Atividade, Conversas, Buscar): SF Pro Expanded bold, growing like the large title.
    func screenTitleFont(_ size: CGFloat = 28) -> some View { modifier(ScreenTitleFont(size: size)) }

    /// A fixed point size that still grows and shrinks with the phone's text size.
    func scaledFont(size: CGFloat, weight: Font.Weight = .regular, design: Font.Design = .default, relativeTo: Font.TextStyle = .body) -> some View {
        modifier(ScaledFont(size: size, weight: weight, design: design, lineHeight: nil, relativeTo: relativeTo))
    }

    /// `scaledFont` in the system face (SF), for figures set in it on purpose, like a bubble's time.
    func scaledSystemFont(size: CGFloat, weight: Font.Weight = .regular, design: Font.Design = .default, relativeTo: Font.TextStyle = .body) -> some View {
        modifier(ScaledSystemFont(size: size, weight: weight, design: design, relativeTo: relativeTo))
    }

    /// A fixed height around text: exactly `height` at the default text size and below (and on the
    /// Mac); at larger sizes at least `height` grown like the text, so the words never clip.
    func scaledHeight(_ height: CGFloat, relativeTo style: Font.TextStyle = .body, alignment: Alignment = .center) -> some View {
        modifier(ScaledHeight(height: height, style: style, alignment: alignment))
    }
    /// `scaledHeight` for a box around text set in `token`.
    func scaledHeight(_ height: CGFloat, like token: TypeToken, alignment: Alignment = .center) -> some View {
        scaledHeight(height, relativeTo: token.relative, alignment: alignment)
    }

    /// Token opacity is for dark; light theme uses a third of it (a dark-strength shadow smears on white).
    func elevation(_ e: (y: CGFloat, blur: CGFloat, opacity: Double)) -> some View {
        modifier(ElevationModifier(e: e))
    }

    /// 2pt focus ring in the `focus` role, drawn outside the shape.
    func focusRing(_ visible: Bool, radius: CGFloat) -> some View {
        overlay(RoundedRectangle(cornerRadius: radius + 2).stroke(Color.focus, lineWidth: 2).padding(-3).opacity(visible ? 1 : 0))
    }
}

struct ElevationModifier: ViewModifier {
    let e: (y: CGFloat, blur: CGFloat, opacity: Double)
    @Environment(\.colorScheme) private var scheme
    func body(content: Content) -> some View {
        content.shadow(color: .black.opacity(scheme == .dark ? e.opacity : e.opacity / 3), radius: e.blur / 2, y: e.y)
    }
}


extension TypeToken {
    /// The system style each token grows with: the one of the same size on the iPhone's scale.
    var relative: Font.TextStyle {
        switch self {
        case .caption: .caption
        case .small: .subheadline
        case .body: .body
        case .callout: .headline
        case .title: .title2
        case .display: .largeTitle
        }
    }
}

public extension Font {
    /// The screen title's face: SF Pro Expanded bold at `size` (28 by default), grown like the large title at
    /// `dynamicType`. In a view, `.screenTitleFont()` reads the text size for you.
    static func screenTitle(_ size: CGFloat = 28, dynamicType: DynamicTypeSize = .large) -> Font {
        .system(size: size * ScaledFont.scale(.largeTitle, dynamicType), weight: .bold, design: .default).width(.expanded)
    }
}

struct ScreenTitleFont: ViewModifier {
    let size: CGFloat
    @Environment(\.dynamicTypeSize) private var dynamicType
    func body(content: Content) -> some View { content.font(.screenTitle(size, dynamicType: dynamicType)) }
}

struct ScaledFont: ViewModifier {
    let size: CGFloat
    var weight: Font.Weight = .regular
    var design: Font.Design = .default
    let lineHeight: CGFloat?
    let relativeTo: Font.TextStyle
    /// The token's own tracking (negative on the display), on top of the face's.
    var tracking: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var dynamicType
    @Environment(\.botFont) private var botFont

    func body(content: Content) -> some View {
        let scale = Self.scale(relativeTo, dynamicType)
        let s = size * scale
        // The font you picked applies wherever no design was asked for (a monospaced code keeps its own).
        return content
            .font(botFont.font(size: s, weight: weight, design: design))
            .tracking((design == .default ? botFont.tracking(s) : 0) + tracking)
            .lineSpacing(lineHeight.map { max(0, $0 * scale - s * 1.2) } ?? 0)
    }

    static func scale(_ style: Font.TextStyle, _ size: DynamicTypeSize) -> CGFloat {
        #if os(iOS)
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
        return UIFontMetrics(forTextStyle: style.uiKit).scaledValue(for: 100, compatibleWith: traits) / 100
        #else
        return 1
        #endif
    }
}

struct ScaledSystemFont: ViewModifier {
    let size: CGFloat
    let weight: Font.Weight
    let design: Font.Design
    let relativeTo: Font.TextStyle
    @Environment(\.dynamicTypeSize) private var dynamicType
    func body(content: Content) -> some View {
        content.font(.system(size: size * ScaledFont.scale(relativeTo, dynamicType), weight: weight, design: design))
    }
}

struct ScaledHeight: ViewModifier {
    let height: CGFloat
    let style: Font.TextStyle
    let alignment: Alignment
    @Environment(\.dynamicTypeSize) private var dynamicType
    @ViewBuilder func body(content: Content) -> some View {
        let s = ScaledFont.scale(style, dynamicType)
        // A minimum only once the text is bigger than the default: up to it, the exact box it always had.
        if s > 1 { content.frame(minHeight: height * s, alignment: alignment) }
        else { content.frame(height: height, alignment: alignment) }
    }
}

public extension Color {
    /// The glyph colour on a fill whose colour isn't known here: white, or near-black where white
    /// would read under 3:1 (WCAG's floor for icons), as on the bright fills of dark mode.
    func glyph(in environment: EnvironmentValues) -> Color {
        let r = resolve(in: environment)
        let l = 0.2126 * Double(r.linearRed) + 0.7152 * Double(r.linearGreen) + 0.0722 * Double(r.linearBlue)
        return 1.05 / (l + 0.05) >= 3 ? .white : Color(white: 0.06)
    }
}

#if os(iOS)
private extension Font.TextStyle {
    var uiKit: UIFont.TextStyle {
        switch self {
        case .largeTitle: .largeTitle
        case .title: .title1
        case .title2: .title2
        case .title3: .title3
        case .headline: .headline
        case .subheadline: .subheadline
        case .callout: .callout
        case .footnote: .footnote
        case .caption: .caption1
        case .caption2: .caption2
        default: .body
        }
    }
}
#endif

/// The app's words in the language you chose (the app's Localizable.xcstrings). Text translates its own literals,
/// not a String handed to a component (a row's title, a sheet's subtitle): those go through here. Unknown text
/// (a Bot's name, what someone wrote) comes back as it is.
public func loc(_ s: String) -> String {
    guard !s.isEmpty, !Localized.shared.isName(s) else { return s }
    let found = Bundle.main.localizedString(forKey: s, value: s, table: nil)
    return found != s ? found : Localized.shared.filled(s) ?? s
}

/// Text the code put together ("3 pessoas", "Abrir a conversa com Atlas") isn't a key: it's matched against the
/// keys with %@ / %lld ("%lld pessoas") and the translation is filled with the same values. Read once, kept.
public final class Localized: @unchecked Sendable {
    static let shared = Localized()
    private let lock = NSLock()
    /// The Bots' names: a Bot called "Lupa" or "Ajustes" keeps its name (it showed "Magnifier").
    private var names: Set<String> = []
    public static func keepNames<S: Sequence>(_ list: S) where S.Element == String {
        shared.lock.lock(); shared.names = Set(list); shared.lock.unlock()
    }
    func isName(_ s: String) -> Bool { lock.lock(); defer { lock.unlock() }; return names.contains(s) }
    private var cache: [String: String] = [:]
    private lazy var formats: [(NSRegularExpression, String)] = {
        // The source language needs nothing; another one: its compiled table, with the keys that take values.
        guard let lang = Bundle.main.preferredLocalizations.first, !lang.hasPrefix("pt"),
              let path = Bundle.main.path(forResource: "Localizable", ofType: "strings", inDirectory: nil, forLocalization: lang),
              let table = NSDictionary(contentsOfFile: path) as? [String: String] else { return [] }
        let spec = #"%(?:\d+\$)?(?:@|lld|ld|d|li|i|u|lu|llu|f|\.\d+f)"#
        return table.compactMap { key, value -> (NSRegularExpression, String)? in
            guard key.range(of: spec, options: .regularExpression) != nil, key.count > 4 else { return nil }
            // Few fixed words ("%@ de %@") would translate pieces of what people wrote ("notas of corte"): a template
            // needs 5 fixed letters (12 with two values or more), unless its values are all numbers.
            let specs = key.matches(of: try! Regex(spec)).map { String(key[$0.range]) }
            let numeric = specs.allSatisfy { !$0.hasSuffix("@") }
            let letters = key.replacing(try! Regex(spec), with: "").filter(\.isLetter).count
            guard numeric || letters >= (specs.count > 1 ? 12 : 5) else { return nil }
            var pattern = "", rest = Substring(key)
            while let r = rest.range(of: spec, options: .regularExpression) {
                // A number's place takes a number only.
                let value = rest[r].hasSuffix("@") ? "(.+?)" : "([0-9][0-9.,]*)"
                pattern += NSRegularExpression.escapedPattern(for: String(rest[..<r.lowerBound])).replacingOccurrences(of: "%%", with: "%") + value
                rest = rest[r.upperBound...]
            }
            pattern += NSRegularExpression.escapedPattern(for: String(rest)).replacingOccurrences(of: "%%", with: "%")
            return (try? NSRegularExpression(pattern: "^" + pattern + "$", options: [.dotMatchesLineSeparators])).map { ($0, value) }
        }
        // The most specific first: more fixed words before fewer ("%@ conectado" before "%@").
        .sorted { $0.0.pattern.count > $1.0.pattern.count }
    }()

    func filled(_ s: String) -> String? {
        lock.lock(); defer { lock.unlock() }
        // Portuguese (the source) has no table to look in: nothing kept, every chat line passes straight.
        guard !formats.isEmpty, s.count < 600 else { return nil }
        if let hit = cache[s] { return hit == s ? nil : hit }
        if cache.count > 5000 { cache.removeAll() }
        let range = NSRange(s.startIndex..., in: s)
        for (re, value) in formats {
            guard let m = re.firstMatch(in: s, range: range) else { continue }
            let args = (1..<m.numberOfRanges).compactMap { Range(m.range(at: $0), in: s).map { String(s[$0]) } }
            // Each value back in its place; "%2$@" says which one, a plain specifier takes the next.
            var out = "", next = 0, rest = Substring(value)
            let spec = #"%(?:(\d+)\$)?(?:@|lld|ld|d|li|i|u|lu|llu|f|\.\d+f)"#
            while let r = rest.range(of: spec, options: .regularExpression) {
                out += rest[..<r.lowerBound]
                let token = String(rest[r])
                let digits = token.dropFirst().prefix { $0.isNumber }
                let index = token.dropFirst().dropFirst(digits.count).first == "$" ? (Int(digits) ?? 1) - 1 : next
                next += 1
                out += index < args.count ? args[index] : ""
                rest = rest[r.upperBound...]
            }
            out += rest
            let done = out.replacingOccurrences(of: "%%", with: "%")
            cache[s] = done
            return done
        }
        cache[s] = s
        return nil
    }
}

// Text, Button, Label and Toggle given a String (not a literal: a variable, a ternary, something put together)
// showed it as it was, in Portuguese. These take it through loc. Disfavored like SwiftUI's own String versions,
// so a literal still goes the usual way (its key in the catalog, markdown and all).
public extension Text {
    @_disfavoredOverload init(_ content: String) { self.init(verbatim: loc(content)) }
}
public extension Button where Label == Text {
    @_disfavoredOverload init(_ title: String, action: @escaping () -> Void) { self.init(action: action) { Text(verbatim: loc(title)) } }
    @_disfavoredOverload init(_ title: String, role: ButtonRole?, action: @escaping () -> Void) { self.init(role: role, action: action) { Text(verbatim: loc(title)) } }
}
public extension Label where Title == Text, Icon == Image {
    @_disfavoredOverload init(_ title: String, systemImage: String) { self.init { Text(verbatim: loc(title)) } icon: { Image(systemName: systemImage) } }
}
public extension Toggle where Label == Text {
    @_disfavoredOverload init(_ title: String, isOn: Binding<Bool>) { self.init(isOn: isOn) { Text(verbatim: loc(title)) } }
}

public extension BotHue {
    /// What VoiceOver says for each colour of `all`, in its order ("Cor 7" told nothing).
    static let names = ["Vermelho", "Laranja", "Verde", "Azul-claro", "Lilás", "Rosa",
                        "Amarelo", "Cinza", "Verde-água", "Anil", "Verde-limão", "Marrom"]
    static func name(_ i: Int) -> String { names.indices.contains(i) ? names[i] : "Cor \(i + 1)" }
}
