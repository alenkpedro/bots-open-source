// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
#if os(macOS)
import AppKit
#endif

/// Our own mascots: a soft plush body in the Bot's colour with two eyes that look at the pointer.
/// Every shape is drawn as the same ring of radii around the centre; the plush is baked from it (Mascot3D.swift),
/// so changing shape or colour fades from one to the other.
///
/// Seeds: "m:shape:colour" is what you picked, plus what it wears and its eyes ("m:shape:colour:beret,beads",
/// MascotLook); older seeds ("hue:N", random) get a shape from their hash and keep their colour.
public enum MascotShape: Int, CaseIterable, Sendable {
    case round, squircle, pill, drop, bean, ghost, cat, tv, hex, flower, star, gem
    /// Characters: drawn like the mascots (they blink and look at the pointer), each with its own face.
    case bix
    /// For Halloween (Grok Bot 0.75.5, Alex 26/10): in the pickers from mid-October to early November; a Bot
    /// that has it keeps it all year. After Bix so the seeds of every other shape stay the same.
    case pumpkin

    /// The twelve everyday shapes, by their seed number (the random draws pick from these).
    public static let everyday: [MascotShape] = allCases.filter { !$0.isCharacter && $0 != .pumpkin }
    /// The shapes anyone can pick (characters have their own row in the picker), the pumpkin in its season.
    public static var shapes: [MascotShape] { halloween() ? everyday + [.pumpkin] : everyday }
    public static func halloween(_ now: Date = Date()) -> Bool {
        let d = Calendar.current.dateComponents([.month, .day], from: now)
        return (d.month == 10 && (d.day ?? 0) >= 15) || (d.month == 11 && (d.day ?? 0) <= 7)
    }
    public var isCharacter: Bool { self == .bix }
    /// Bix wears the colour on its X, in sky blue unless you pick another.
    public static let bixSeed = "m:12:3"

    public static func index(for seed: String) -> Int {
        let parts = seed.split(separator: ":")
        // A fourth part (what it wears, its eyes: MascotLook) doesn't change the shape.
        if parts.count == 3 || parts.count == 4, parts[0] == "m", let n = Int(parts[1]), allCases.indices.contains(n) { return n }
        // Twelve, not allCases.count: a Bot without a picked shape keeps the one it always had.
        return Int(seed.unicodeScalars.reduce(UInt32(17)) { ($0 &* 131) &+ $1.value } % 12)
    }
    public static func seed(shape: Int, hue: Int) -> String { "m:\(shape):\(hue)" }

    public var label: String {
        switch self {
        case .round: "Bola"; case .squircle: "Quadradinho"; case .pill: "Pílula"; case .drop: "Gota"
        case .bean: "Feijão"; case .ghost: "Fantasma"; case .cat: "Gato"; case .tv: "Antena"
        case .hex: "Hexágono"; case .flower: "Flor"; case .star: "Estrela"; case .gem: "Losango"
        case .bix: "Bix"; case .pumpkin: "Abóbora"
        }
    }

    /// Where the eyes sit, as a fraction of the height.
    var eyeY: Double {
        switch self {
        case .drop: 0.6; case .cat, .tv: 0.56; case .ghost: 0.44; case .bean: 0.54; case .star: 0.5; case .bix: 0.6; case .pumpkin: 0.56
        default: 0.47
        }
    }

    static let samples = 96

    /// The body's outline: the distance from the centre at each angle (0 = right, π/2 = down).
    var radii: MascotRadii {
        MascotRadii((0..<Self.samples).map { i in radius(Double(i) / Double(Self.samples) * 2 * .pi) })
    }

    private func radius(_ t: Double) -> Double {
        let c = cos(t), s = sin(t), up = -Double.pi / 2
        func superellipse(_ a: Double, _ b: Double, _ n: Double) -> Double { pow(pow(abs(c) / a, n) + pow(abs(s) / b, n), -1 / n) }
        func bump(_ at: Double, _ width: Double) -> Double { let d = atan2(sin(t - at), cos(t - at)); return exp(-(d * d) / (2 * width * width)) }
        func polygon(_ n: Double, _ rotation: Double) -> Double {
            let seg = 2 * .pi / n
            var a = (t - rotation).truncatingRemainder(dividingBy: seg); if a < 0 { a += seg }
            return 0.82 * cos(.pi / n) / cos(a - .pi / n) + 0.18   // a little softer than a real polygon
        }
        switch self {
        case .round: return 1
        case .squircle: return superellipse(1, 1, 4)
        case .pill: return superellipse(1, 0.72, 2.6)
        case .drop: return 0.82 + 0.5 * pow(max(0, -s), 7)
        case .bean: return superellipse(1, 0.8, 2.2) - 0.13 * bump(up, 0.35)
        case .ghost: return s < 0 ? 1 : superellipse(1, 1.12, 3.2) * (1 + 0.05 * cos(8 * t))
        case .cat: return superellipse(1, 0.92, 3) + 0.36 * bump(up - 0.62, 0.14) + 0.36 * bump(up + 0.62, 0.14)
        case .tv: return superellipse(1, 0.78, 5) + 0.42 * bump(up, 0.06)
        case .hex: return polygon(6, 0)
        case .flower: return 1 + 0.12 * cos(6 * t)
        case .star: return 0.82 + 0.18 * cos(5 * (t - up))
        case .gem: return polygon(4, up)
        // Wider than tall, four lobes each side, a dip on top and its stem a little off-centre.
        case .pumpkin:
            let lobes = 1 + 0.05 * pow(abs(cos(4 * (t - up))), 0.6) - 0.025
            return superellipse(1.1, 0.84, 2.2) * lobes - 0.08 * bump(up, 0.3) + 0.26 * bump(up + 0.1, 0.07)
        // Bix's head: an onigiri, narrow and round on top, wide at the bottom.
        case .bix:
            let top = max(0, -s)
            let a = 1 - 0.3 * pow(top, 1.7)                 // narrower towards the top
            let b = s < 0 ? 1.0 : 0.62                      // a tall dome, a short flat-ish base
            let n = s < 0 ? 2.0 : 3.2
            return pow(pow(abs(c) / a, n) + pow(abs(s) / b, n), -1 / n)
        }
    }
}

/// A ring of radii that SwiftUI can animate from one shape to another.
public struct MascotRadii: VectorArithmetic, Sendable {
    var values: [Double]
    init(_ values: [Double]) { self.values = values }
    public static var zero: MascotRadii { MascotRadii([]) }
    private static func combine(_ a: MascotRadii, _ b: MascotRadii, _ f: (Double, Double) -> Double) -> MascotRadii {
        let n = max(a.values.count, b.values.count)
        return MascotRadii((0..<n).map { f($0 < a.values.count ? a.values[$0] : 0, $0 < b.values.count ? b.values[$0] : 0) })
    }
    public static func + (a: MascotRadii, b: MascotRadii) -> MascotRadii { combine(a, b, +) }
    public static func - (a: MascotRadii, b: MascotRadii) -> MascotRadii { combine(a, b, -) }
    public mutating func scale(by rhs: Double) { values = values.map { $0 * rhs } }
    public var magnitudeSquared: Double { values.reduce(0) { $0 + $1 * $1 } }
}

/// The body, fitted into its frame and smoothed through the points.
struct MascotBody: Shape {
    var radii: MascotRadii
    var animatableData: MascotRadii { get { radii } set { radii = newValue } }

    /// Made once per shape and size: every mascot in the list and the chat redrew its curve on each render, a
    /// visible part of switching chats (Alex, 22/10). Morphs (animations) make many shapes: the cache is capped.
    /// The key is numbers, not text: formatting each radius into a string cost more than drawing the curve
    /// (the first version of this cache made switching chats heavier).
    private struct Key: Hashable { let w: Int; let h: Int; let r: [Int32] }
    nonisolated(unsafe) private static var made: [Key: Path] = [:]

    func path(in rect: CGRect) -> Path {
        let key = Key(w: Int(rect.width * 4), h: Int(rect.height * 4), r: radii.values.map { Int32(($0 * 1000).rounded()) })
        if let hit = Self.made[key] { return hit.offsetBy(dx: rect.minX, dy: rect.minY) }
        let shape = curve(in: CGRect(origin: .zero, size: rect.size))
        if Self.made.count > 400 { Self.made.removeAll() }
        Self.made[key] = shape
        return shape.offsetBy(dx: rect.minX, dy: rect.minY)
    }

    private func curve(in rect: CGRect) -> Path {
        let n = radii.values.count
        guard n > 2 else { return Path(ellipseIn: rect) }
        var pts = (0..<n).map { i -> CGPoint in
            let t = Double(i) / Double(n) * 2 * .pi, r = max(0.05, radii.values[i])
            return CGPoint(x: r * cos(t), y: r * sin(t))
        }
        let xs = pts.map(\.x), ys = pts.map(\.y)
        let (minX, maxX, minY, maxY) = (xs.min()!, xs.max()!, ys.min()!, ys.max()!)
        let scale = min(rect.width / (maxX - minX), rect.height / (maxY - minY))
        let dx = rect.midX - (minX + maxX) / 2 * scale, dy = rect.midY - (minY + maxY) / 2 * scale
        pts = pts.map { CGPoint(x: $0.x * scale + dx, y: $0.y * scale + dy) }
        // Closed Catmull-Rom curve through every point.
        var path = Path()
        path.move(to: pts[0])
        for i in 0..<n {
            let p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n]
            path.addCurve(to: p2,
                          control1: CGPoint(x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6),
                          control2: CGPoint(x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6))
        }
        path.closeSubpath()
        return path
    }
}

/// When a mascot looks at the pointer.
public enum MascotFollow: Equatable, Sendable {
    /// Never: eyes rest.
    case none
    /// When the pointer comes within this many points of it.
    case near(CGFloat)
    /// While something is true (the pointer is over its row in a list).
    case when(Bool)
}

public struct Mascot: View {
    let seed: String
    let size: CGFloat
    var follow: MascotFollow
    var blinks: Bool
    /// Working: the eyes look around, side to side, now and then (unless it follows the pointer).
    var busy: Bool

    @State private var lookState = CGSize.zero      // -1…1 each way
    /// Tests: draw it looking this way (and as if busy), instead of animating.
    var previewLook: CGSize? = nil
    /// Screenshots and the gallery: the eyes held one way (-1…1 across, -1…1 down).
    public func looking(_ direction: CGSize) -> Mascot { var m = self; m.previewLook = direction; return m }
    /// Asleep: eyes shut in two small arcs, no mouth, no glances (SleepingMascot adds the breathing and the z's).
    var sleeping = false
    public func asleep(_ on: Bool = true) -> Mascot { var m = self; m.sleeping = on; return m }
    /// Your main Bot: a king's crown sitting straight on its head, part of the mascot, so it tilts, turns and
    /// hops with it (a badge in the corner, then a crown stuck crooked above it; Alex, 22/10).
    var crowned = false
    public func crowned(_ on: Bool) -> Mascot { var m = self; m.crowned = on; return m }
    /// The flat drawing of before the plush (the app's icon mark keeps it, to match the real icon).
    var flat = false
    public func flat(_ on: Bool) -> Mascot { var m = self; m.flat = on; return m }
    private var look: CGSize {
        get { previewLook ?? lookState }
        nonmutating set { lookState = newValue }
    }
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.displayScale) private var displayScale
    @Environment(\.colorScheme) private var scheme
    @State private var close = false           // the pointer is right next to it
    @State private var blinking = false

    public init(seed: String, size: CGFloat, follow: MascotFollow = .none, blinks: Bool = false, busy: Bool = false) {
        self.seed = seed; self.size = size; self.follow = follow; self.blinks = blinks; self.busy = busy
    }

    public var body: some View {
        let style = MascotLook(seed: seed)
        let shape = style.kind
        // Too small for a hat or glasses to read: the plain Bot.
        let worn = style.drawn(crowned: crowned)
        let accessories = flat || size < 16 ? [] : worn.accessories
        let eyes = flat ? MascotEyes.big : worn.eyes
        // Pelúcia (Alex, 14/11): the body baked once per shape, colour and size (MascotBake), the face live on top.
        let layout = Mascot3DLayout.make(shape: shape, size: size, accessories: accessories, eyes: eyes, hue: style.hue, fits: true)
        let d = layout.body
        let geo = MascotGeometry.make(shape: shape, size: d, eyes: eyes)
        let scale = max(1, displayScale)
        ZStack(alignment: .topLeading) {
            figure(shape: shape, hue: style.hue, eyes: eyes, geo: geo, scale: scale,
                   steady: accessories.contains(where: \.onEyes), capped: accessories.contains { $0.slot == .head })
                .frame(width: d, height: d)
                .offset(x: layout.origin.x, y: layout.origin.y)
            if !accessories.isEmpty,
               let img = MascotBake.accessories(accessories, shape: shape, eyes: eyes, hue: style.hue, finish: .plush, size: d, canvas: layout.canvas, scale: scale) {
                Image(decorative: img, scale: scale)
                    .offset(x: layout.origin.x + layout.canvas.minX, y: layout.origin.y + layout.canvas.minY)
                    .id(style.seed)
                    .transition(.opacity)
            }
            if crowned { crown(shape: shape, eyes: eyes, geo: geo).offset(x: layout.origin.x, y: layout.origin.y) }
        }
        .frame(width: size, height: size, alignment: .topLeading)
        .motion(.easeInOut(duration: 0.3), value: style)
        .rotationEffect(.degrees(look.width * (size < 40 ? 10 : 7)), anchor: .bottom)
        .offset(x: look.width * size * 0.03, y: look.height * size * 0.02)
        #if os(macOS)
        .background { if follow != .none { PointerTracker { update($0) } } }
        #endif
        .onChange(of: follow) { if case .when(false) = follow { rest() } }
        .task(id: busy && !reduceMotion) {
            guard busy, !reduceMotion else { if busy == false { withAnimation(.easeOut(duration: 0.3)) { look = .zero } }; return }
            // Holds each look a while, like someone thinking: ahead, aside, ahead, the other side, up.
            let glances: [(CGSize, ClosedRange<Int>)] = [
                (.zero, 1400...2200), (CGSize(width: 0.9, height: -0.2), 1200...1800), (.zero, 900...1400),
                (CGSize(width: -0.8, height: -0.1), 1000...1500), (CGSize(width: 0.3, height: -0.7), 700...1000),
            ]
            var i = 0
            while !Task.isCancelled {
                let (to, hold) = glances[i % glances.count]
                withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { look = to }
                i += 1
                try? await Task.sleep(for: .milliseconds(Int.random(in: hold)))
            }
        }
        .task(id: blinks) {
            guard blinks else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(Double.random(in: 2.5...6)))
                withAnimation(.easeIn(duration: 0.07)) { blinking = true }
                try? await Task.sleep(for: .milliseconds(110))
                withAnimation(.easeOut(duration: 0.1)) { blinking = false }
            }
        }
        .accessibilityHidden(true)
    }

    /// The body and its face, `geo.size` square. A new shape or colour fades in (the baked body can't morph).
    private func figure(shape: MascotShape, hue: Int, eyes: MascotEyes, geo: MascotGeometry, scale: CGFloat, steady: Bool, capped: Bool) -> some View {
        let s = geo.size
        return ZStack(alignment: .topLeading) {
            if flat {
                let color = BotHue.all.indices.contains(hue) ? BotHue.all[hue] : BotHue.all[0]
                Group {
                    MascotBody(radii: shape.radii).fill(shape == .bix ? Color(white: 0.97) : color)
                    MascotBody(radii: shape.radii)
                        .fill(LinearGradient(colors: [.white.opacity(0.22), .clear, .black.opacity(0.12)], startPoint: .topLeading, endPoint: .bottomTrailing))
                    // A hairline edge, so a light Bot (white, grey) still has a shape on a light ground.
                    MascotBody(radii: shape.radii)
                        .stroke(.black.opacity(0.10), lineWidth: max(0.5, s * 0.012))
                }
                .padding(s * 0.04)
                .frame(width: s, height: s)
            } else {
                // The ground under it: only where there's room for it to read as a shadow, not a smudge.
                if s >= 28 { MascotContactShadow(geo: geo, finish: .plush, dark: scheme == .dark) }
                if let img = MascotBake.body(shape: shape, hue: hue, finish: .plush, size: s, scale: scale) {
                    Image(decorative: img, scale: scale)
                        .id(BodyID(shape: shape, hue: hue))
                        .transition(.scale(scale: 0.94, anchor: .bottom).combined(with: .opacity))
                }
            }
            Group {
                if shape == .bix {
                    if sleeping { sleepFace(s, eyeY: 0.6, dark: true) } else { bixFace(s, BotHue.all[min(hue, BotHue.all.count - 1)], capped: capped) }
                } else if eyes == .frog {
                    frogFace(s, geo: geo, steady: steady)
                } else if sleeping {
                    sleepFace(s, eyeY: shape.eyeY, dark: false)
                } else {
                    face(s, shape: shape, eyes: eyes, steady: steady)
                }
            }
        }
        .motion(.spring(response: 0.45, dampingFraction: 0.7), value: BodyID(shape: shape, hue: hue))
    }

    private struct BodyID: Hashable { let shape: MascotShape; let hue: Int }

    /// Its band a little into the top of the head; it follows where the face turns. Eyes on top: it sits on them.
    private func crown(shape: MascotShape, eyes: MascotEyes, geo: MascotGeometry) -> some View {
        let s = geo.size, h = s * 0.3
        let y: CGFloat = shape == .bix ? s * 0.16 : eyes == .frog ? geo.eyeY - geo.eyeRadius - h * 0.3 : s * 0.04 + h * 0.12
        return Image(systemName: "crown.fill").resizable().scaledToFit()
            .foregroundStyle(LinearGradient(colors: [Color(red: 1, green: 0.85, blue: 0.32), Color(red: 0.95, green: 0.63, blue: 0.08)], startPoint: .top, endPoint: .bottom))
            .shadow(color: .black.opacity(0.25), radius: s * 0.01, y: s * 0.012)
            .frame(width: s * 0.42, height: h)
            .position(x: s / 2 + look.width * s * 0.05, y: y)
            .frame(width: s, height: s)
            .accessibilityHidden(true)
    }

    /// "Grandes", "Pontinhos" and "Sonolentos". Under glasses (`steady`) the face holds still while it works, only the
    /// pupils move: turned, it slid out from under the frames.
    private func face(_ size: CGFloat, shape: MascotShape, eyes: MascotEyes, steady: Bool) -> some View {
        let eyeY = shape.eyeY
        let turn = busy && !steady ? look.width : 0
        let rise = busy && !steady ? look.height * size * 0.03 : 0
        return ZStack {
            ForEach([-1.0, 1.0], id: \.self) { side in
                // Working, it turns its head (like the original's): the face slides toward where it
                // looks and the far eye shrinks, as if seen from the side.
                let x = size / 2 + side * (eyes == .beads ? size * 0.11 : size * 0.165) * (1 - 0.25 * abs(turn)) + turn * size * 0.1
                switch eyes {
                case .beads:
                    bead(size, grow: 1 + 0.22 * side * turn).position(x: x, y: size * eyeY + rise)
                case .sleepy:
                    // Closed and calm: lids at rest, a touch higher and longer than asleep's.
                    Smile().stroke(Color(white: 0.08).opacity(0.78), style: StrokeStyle(lineWidth: max(1.2, size * 0.034), lineCap: .round))
                        .frame(width: size * 0.15 * (1 + 0.15 * side * turn), height: size * 0.045)
                        .position(x: x, y: size * (eyeY - 0.01) + rise)
                default:
                    eye(size, size * 0.1 * (1 + 0.22 * side * turn), socket: size >= 30)
                        .position(x: x, y: size * eyeY + rise)
                }
            }
            if size >= 44 {
                let mouthY = eyeY + (eyes == .beads ? 0.13 : 0.17)
                Group {
                    if close && eyes != .sleepy { Ellipse().fill(Color.black.opacity(0.75)).frame(width: size * 0.07, height: size * 0.09) }
                    else { Smile().stroke(Color.black.opacity(0.7), style: StrokeStyle(lineWidth: size * 0.028, lineCap: .round)).frame(width: size * (eyes == .beads ? 0.09 : 0.12), height: size * 0.05) }
                }
                .position(x: size / 2 + look.width * size * 0.03 + (busy && !steady ? look.width * size * 0.1 : 0), y: size * mouthY + look.height * size * 0.02)
            }
        }
        .frame(width: size, height: size)
    }

    /// "Saltados": two eyeballs on top of the head, half out of it, like a frog's. Asleep, the lids close over them.
    private func frogFace(_ size: CGFloat, geo: MascotGeometry, steady: Bool) -> some View {
        let r = geo.eyeRadius, turn = busy && !steady ? look.width : 0
        let travel: CGFloat = size < 40 ? 0.5 : 0.4
        let tone = BotHue.all[min(MascotLook(seed: seed).hue, BotHue.all.count - 1)]
        return ZStack {
            ForEach([-1.0, 1.0], id: \.self) { side in
                let grow = (close && !sleeping ? 1.1 : 1) * (1 + 0.15 * side * turn)
                ZStack {
                    // Its shadow on the head, so the balls sit on it rather than float.
                    if size >= 24 { Circle().fill(.black.opacity(0.16)).frame(width: r * 2, height: r * 2).offset(y: r * 0.18).blur(radius: r * 0.08) }
                    if sleeping {
                        Circle().fill(tone)
                        Circle().fill(LinearGradient(colors: [.white.opacity(0.25), .clear, .black.opacity(0.2)], startPoint: .topLeading, endPoint: .bottomTrailing))
                        Smile().stroke(Color(white: 0.08).opacity(0.75), style: StrokeStyle(lineWidth: max(1, size * 0.03), lineCap: .round))
                            .frame(width: r * 1.3, height: r * 0.4).offset(y: r * 0.1)
                    } else {
                        Circle().fill(RadialGradient(colors: [Color(white: 1), Color(white: 0.86)], center: UnitPoint(x: 0.35, y: 0.3), startRadius: 0, endRadius: r * 1.6))
                        Circle().fill(Color(white: 0.07)).frame(width: r * 0.9, height: r * 0.9)
                            .overlay(alignment: .topTrailing) {
                                if size >= 24 { Circle().fill(.white.opacity(0.9)).frame(width: r * 0.28, height: r * 0.28).offset(x: -r * 0.08, y: r * 0.1) }
                            }
                            .offset(x: look.width * r * travel, y: (look == .zero ? 0.1 : look.height) * r * travel)
                        Circle().stroke(.black.opacity(0.22), lineWidth: max(0.5, size * 0.012))
                    }
                }
                .frame(width: r * 2, height: r * 2)
                .scaleEffect(grow)
                .scaleEffect(x: 1, y: blinking && !sleeping ? 0.12 : 1)
                .position(x: size / 2 + side * geo.eyeGap + turn * size * 0.06, y: geo.eyeY)
            }
            if size >= 30 {
                // A wide, low smile in the middle of the face (the eyes left it).
                Smile().stroke(Color.black.opacity(0.7), style: StrokeStyle(lineWidth: max(1, size * 0.026), lineCap: .round))
                    .frame(width: size * 0.2, height: size * 0.06)
                    .position(x: size / 2 + look.width * size * 0.03 + turn * size * 0.06, y: geo.faceY + size * 0.04)
            }
        }
        .frame(width: size, height: size)
    }

    /// Shut eyes: two arcs where the eyes are, a little lower, like lids at rest.
    private func sleepFace(_ size: CGFloat, eyeY: Double, dark: Bool) -> some View {
        let gap = size * (dark ? 0.105 : 0.165)
        return ZStack {
            ForEach([-1.0, 1.0], id: \.self) { side in
                Smile().stroke(Color.black.opacity(dark ? 0.85 : 0.72), style: StrokeStyle(lineWidth: max(1, size * 0.032), lineCap: .round))
                    .frame(width: size * (dark ? 0.11 : 0.15), height: size * 0.04)
                    .position(x: size / 2 + side * gap, y: size * (eyeY + 0.01))
            }
        }
        .frame(width: size, height: size)
    }

    /// Bix: a brow over two tall black eyes, a small "o", and the X on top in the Bot's colour.
    /// The eyes follow the pointer, the brow lifts and the mouth opens when it's close, the X sways.
    /// `capped`: a hat takes the X's place, as the crown does.
    private func bixFace(_ size: CGFloat, _ hue: Color, capped: Bool) -> some View {
        let s = size
        let travel = s * (s < 40 ? 0.035 : 0.028)
        let gaze = CGSize(width: look.width * travel, height: look.height * travel)
        // Working, it turns its head like the others: the whole face slides toward where it looks,
        // the eyes close up and the far one shrinks, the X leans with it.
        let turn = busy ? look.width : 0
        let shift = turn * s * 0.09
        return ZStack {
            // The X, sitting on the top of the head; crowned, the crown takes its place (both looked odd; Alex, 22/10).
            if !crowned && !capped {
            BixX(color: hue)
                .frame(width: s * 0.36, height: s * 0.36)
                .rotationEffect(.degrees(-3 + look.width * 14 + (close ? 10 : 0)))
                .scaleEffect(close ? 1.08 : 1)
                .position(x: s * 0.5 + look.width * s * 0.02 + shift * 0.5, y: s * 0.16)
            }
            // Brow: tilted up to the right; it lifts when the pointer comes close.
            Capsule().fill(Color(white: 0.16))
                .frame(width: s * 0.36, height: max(1.2, s * 0.052))
                .rotationEffect(.degrees(close ? -9 : -5))
                .scaleEffect(x: 1 - 0.18 * abs(turn), y: 1)
                .position(x: s * 0.52 + gaze.width * 0.6 + shift, y: s * (close ? 0.425 : 0.45) + gaze.height * 0.5)
            ForEach([-1.0, 1.0], id: \.self) { side in
                Ellipse().fill(Color(white: 0.14))
                    .overlay(alignment: .topTrailing) {
                        if s >= 44 { Ellipse().fill(.white.opacity(0.18)).frame(width: s * 0.03, height: s * 0.045).offset(x: -s * 0.02, y: s * 0.02) }
                    }
                    .frame(width: s * 0.115 * (close ? 1.1 : 1), height: s * 0.175 * (close ? 1.08 : 1))
                    .scaleEffect(1 + 0.22 * side * turn)
                    .scaleEffect(x: 1, y: blinking ? 0.1 : 1)
                    .position(x: s * (0.5 + side * 0.105 * (1 - 0.25 * abs(turn))) + gaze.width + shift, y: s * (side < 0 ? 0.61 : 0.595) + gaze.height)
            }
            if s >= 24 {
                Ellipse().fill(Color(white: 0.16))
                    .frame(width: s * (close ? 0.06 : 0.035), height: s * (close ? 0.07 : 0.045))
                    .position(x: s * 0.535 + gaze.width * 0.8 + shift, y: s * 0.775 + gaze.height * 0.6)
            }
        }
        .frame(width: s, height: s)
    }

    /// "Grandes": white, a dark pupil that looks around. Plush and big enough, set into a little socket in the felt.
    private func eye(_ size: CGFloat, _ r: CGFloat, socket: Bool) -> some View {
        let grow: CGFloat = close ? 1.15 : 1
        let travel: CGFloat = size < 40 ? 0.6 : 0.45   // small eyes move further, or you'd never see it
        return ZStack {
            if socket && !flat {
                // The surface dips in around the eye: shaded at the top, lit at the bottom.
                Circle()
                    .fill(LinearGradient(colors: [.black.opacity(0.22), .black.opacity(0.04), .white.opacity(0.16)], startPoint: .top, endPoint: .bottom))
                    .frame(width: r * 2.36, height: r * 2.36)
            }
            Circle().fill(.white)
            if socket && !flat {
                // The lid's shadow on the white.
                Circle().fill(LinearGradient(colors: [.black.opacity(0.16), .clear], startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.5)))
            }
            Circle().stroke(.black.opacity(0.18), lineWidth: max(0.5, size * 0.012))
            Circle().fill(Color(white: 0.08)).frame(width: r * 1.1, height: r * 1.1)
                .overlay(alignment: .topTrailing) {
                    if size >= 24 { Circle().fill(.white.opacity(0.9)).frame(width: r * 0.32, height: r * 0.32).offset(x: -r * 0.1, y: r * 0.12) }
                }
                .offset(x: look.width * r * travel, y: (look.height == 0 && look.width == 0 ? -0.15 : look.height) * r * travel)
        }
        .frame(width: r * 2 * grow, height: r * 2 * grow)
        .scaleEffect(x: 1, y: blinking ? 0.1 : 1)
    }

    /// "Pontinhos": two small dark beads, close together, with a soft highlight. They blink by squashing and
    /// glance a little; never smaller than a readable dot.
    private func bead(_ size: CGFloat, grow: CGFloat) -> some View {
        let r = max(1.6, size * 0.055) * grow * (close ? 1.12 : 1)
        return Ellipse().fill(Color(white: 0.07))
            .overlay(alignment: .topTrailing) {
                if size >= 20 {
                    Circle().fill(.white.opacity(0.7)).frame(width: r * 0.6, height: r * 0.6).offset(x: -r * 0.25, y: r * 0.25)
                }
            }
            .frame(width: r * 2, height: r * 2.2)
            .offset(x: look.width * size * 0.022, y: look.height * size * 0.018)
            .scaleEffect(x: 1, y: blinking ? 0.15 : 1)
    }

    /// `v` goes from the mascot's centre to the pointer, in points (y down).
    private func update(_ v: CGVector) {
        let d = hypot(v.dx, v.dy)
        let active: Bool = switch follow {
        case .none: false
        case .near(let radius): d < radius
        case .when(let on): on
        }
        guard active, d > 0.5 else { if look != .zero || close { rest() }; return }
        let reach = min(1, d / (size * 1.5))
        let next = CGSize(width: v.dx / d * reach, height: v.dy / d * reach)
        withAnimation(.interactiveSpring(response: 0.25, dampingFraction: 0.7)) {
            look = next
            close = d < size * 0.75
        }
    }

    private func rest() {
        withAnimation(.spring(response: 0.6, dampingFraction: 0.7)) { look = .zero; close = false }
    }
}

/// Bix's X: one chunky, glossy piece in the Bot's colour, lit from the top left like a soft toy.
private struct BixX: View {
    let color: Color
    var body: some View {
        GeometryReader { g in
            let w = g.size.width
            ZStack {
                XShape().fill(color)
                // Light from the top left, shade underneath: it reads as a solid, rounded piece.
                XShape().fill(RadialGradient(colors: [.white.opacity(0.5), .white.opacity(0)], center: UnitPoint(x: 0.32, y: 0.22), startRadius: 0, endRadius: w * 0.55))
                XShape().fill(LinearGradient(colors: [.clear, .black.opacity(0.22)], startPoint: UnitPoint(x: 0.5, y: 0.45), endPoint: .bottom))
                // A soft rim, darker than the colour (no black outline).
                XShape().stroke(Color.black.opacity(0.1), lineWidth: max(0.5, w * 0.02))
                // The glints: one on the upper-left arm, a smaller one on the upper-right.
                if w >= 14 {
                    Capsule().fill(.white.opacity(0.75))
                        .frame(width: w * 0.2, height: w * 0.075)
                        .rotationEffect(.degrees(45))
                        .position(x: w * 0.27, y: w * 0.24)
                    Circle().fill(.white.opacity(0.6))
                        .frame(width: w * 0.06, height: w * 0.06)
                        .position(x: w * 0.73, y: w * 0.2)
                }
            }
            .frame(width: w, height: w)
            .compositingGroup()
            .shadow(color: .black.opacity(0.18), radius: w * 0.04, y: w * 0.04)
        }
    }
}

/// Two short, thick bars with round ends, crossed, as one outline.
private struct XShape: Shape {
    func path(in r: CGRect) -> Path {
        let w = r.width * 1.0, h = r.width * 0.36
        let bar = Path(roundedRect: CGRect(x: r.midX - w / 2, y: r.midY - h / 2, width: w, height: h), cornerRadius: h / 2)
        let c = CGPoint(x: r.midX, y: r.midY)
        func turned(_ deg: Double) -> Path {
            bar.applying(CGAffineTransform(translationX: -c.x, y: -c.y).concatenating(CGAffineTransform(rotationAngle: deg * .pi / 180)).concatenating(CGAffineTransform(translationX: c.x, y: c.y)))
        }
        return turned(45).union(turned(-45))
    }
}

private struct Smile: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.minY))
        p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY), control: CGPoint(x: r.midX, y: r.maxY * 1.6))
        return p
    }
}

#if os(macOS)
/// Reports where the pointer is relative to this view's centre, wherever it is on screen.
struct PointerTracker: NSViewRepresentable {
    let onMove: (CGVector) -> Void
    func makeNSView(context: Context) -> TrackingView { TrackingView(onMove: onMove) }
    func updateNSView(_ view: TrackingView, context: Context) { view.onMove = onMove }

    final class TrackingView: NSView {
        var onMove: (CGVector) -> Void
        private var monitors: [Any] = []
        init(onMove: @escaping (CGVector) -> Void) { self.onMove = onMove; super.init(frame: .zero) }
        required init?(coder: NSCoder) { fatalError() }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }

        override func viewDidMoveToWindow() {
            monitors.forEach(NSEvent.removeMonitor)
            monitors = []
            guard let window else { return }
            window.acceptsMouseMovedEvents = true
            let events: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDragged]
            if let m = NSEvent.addLocalMonitorForEvents(matching: events, handler: { [weak self] e in self?.report(); return e }) { monitors.append(m) }
            if let m = NSEvent.addGlobalMonitorForEvents(matching: events, handler: { [weak self] _ in self?.report() }) { monitors.append(m) }
        }

        private func report() {
            guard let window else { return }
            let p = convert(window.convertPoint(fromScreen: NSEvent.mouseLocation), from: nil)
            onMove(CGVector(dx: p.x - bounds.midX, dy: isFlipped ? p.y - bounds.midY : bounds.midY - p.y))
        }
    }
}
#endif

/// The app's icon, "Espiando", drawn live: the welcome screen's blue mascot peeking up from the
/// bottom of a dark tile (the same art as AppIcon). For the sign-in and the first screens.
public struct AppIconMark: View {
    let size: CGFloat
    public init(size: CGFloat = 80) { self.size = size }
    public var body: some View {
        ZStack {
            LinearGradient(colors: [Color(red: 0.16, green: 0.17, blue: 0.20), Color(red: 0.07, green: 0.07, blue: 0.09)], startPoint: .top, endPoint: .bottom)
            Mascot(seed: "m:0:3", size: size * 0.86, blinks: true).flat(true).offset(y: size * 0.27)
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.225, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: size * 0.225, style: .continuous).stroke(.white.opacity(0.08), lineWidth: 1))
        .shadow(color: .black.opacity(0.25), radius: size * 0.12, y: size * 0.05)
        .accessibilityHidden(true)
    }
}
