// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import simd

/// Things a mascot can wear. Each one hangs from the body's own outline (the top of the head, the eyes, the sides,
/// the "neck"), so it fits every shape, and is drawn in the same plush as the body. One on the head and one on the
/// face or neck at a time; the main Bot's crown takes the head.
public enum MascotAccessory: String, CaseIterable, Sendable, Hashable {
    // The raw values go into the avatar seed: never rename one (a Bot wearing it would lose it).
    case glasses, ovalGlasses, sunglasses, bowTie, beret, cap, headphones, scarf, partyHat, flower

    public enum Slot: Sendable { case head, face }

    public var label: String {
        switch self {
        case .glasses: "Óculos redondos"; case .ovalGlasses: "Óculos ovais"; case .sunglasses: "Óculos escuros"
        case .bowTie: "Gravata-borboleta"; case .beret: "Boina"; case .cap: "Boné"
        case .headphones: "Fone de ouvido"; case .scarf: "Cachecol"; case .partyHat: "Chapéu de festa"; case .flower: "Flor"
        }
    }

    public var slot: Slot {
        switch self {
        case .beret, .cap, .headphones, .partyHat, .flower: .head
        case .glasses, .ovalGlasses, .sunglasses, .bowTie, .scarf: .face
        }
    }

    /// Glasses sit on the eyes: while it works the face holds still under them (it slid out from under the frames).
    var onEyes: Bool { self == .glasses || self == .ovalGlasses || self == .sunglasses }

    /// Back to front: what goes round the neck first, then the face, the hats, and the flower last.
    var layer: Int {
        switch self {
        case .scarf: 0; case .bowTie: 1; case .glasses, .ovalGlasses, .sunglasses: 2; case .beret, .cap, .partyHat: 3; case .headphones: 4; case .flower: 5
        }
    }
}

/// A Bot's eyes. "Grandes" is what every Bot had before; the others are picked in the avatar editor.
public enum MascotEyes: String, CaseIterable, Sendable, Hashable {
    // Raw values go into the seed (`big` never does: it's the default).
    case big, beads, sleepy, frog

    public var label: String {
        switch self { case .big: "Grandes"; case .beads: "Pontinhos"; case .sleepy: "Sonolentos"; case .frog: "Saltados" }
    }

    /// Eyes on top of the head leave no room for a hat.
    var takesHead: Bool { self == .frog }
}

/// Everything a Bot's mascot is, read from and written to its avatar seed, so no new column is needed:
/// "m:<shape>:<hue>" and, when it wears something or has other eyes, a fourth part of words, "m:6:2:beret,glasses,beads".
/// Unknown words are skipped (a newer app's accessory on an older one), and a seed without the fourth part reads as before.
public struct MascotLook: Hashable, Sendable {
    public var shape: Int
    public var hue: Int
    /// At most one per slot, head first.
    public private(set) var accessories: [MascotAccessory]
    public var eyes: MascotEyes

    public init(shape: Int, hue: Int, accessories: [MascotAccessory] = [], eyes: MascotEyes = .big) {
        self.shape = shape; self.hue = hue; self.eyes = eyes; self.accessories = []
        for a in accessories { wear(a) }
    }

    public init(seed: String) {
        self.init(shape: MascotShape.index(for: seed), hue: BotHue.index(for: seed))
        let parts = seed.split(separator: ":")
        guard parts.count == 4, parts[0] == "m" else { return }
        for word in parts[3].split(separator: ",") {
            if let a = MascotAccessory(rawValue: String(word)) { wear(a) }
            else if let e = MascotEyes(rawValue: String(word)) { eyes = e }
        }
    }

    public var seed: String {
        let words = accessories.map(\.rawValue) + (eyes == .big ? [] : [eyes.rawValue])
        return MascotShape.seed(shape: shape, hue: hue) + (words.isEmpty ? "" : ":" + words.joined(separator: ","))
    }

    public var kind: MascotShape { MascotShape(rawValue: shape) ?? .round }

    public func accessory(_ slot: MascotAccessory.Slot) -> MascotAccessory? { accessories.first { $0.slot == slot } }

    /// Puts it on, taking the place of what was in its slot. A hat with eyes on top of the head brings the eyes back down.
    public mutating func wear(_ a: MascotAccessory) {
        accessories.removeAll { $0.slot == a.slot }
        accessories.append(a)
        accessories.sort { $0.slot == .head && $1.slot == .face }
        if a.slot == .head && eyes.takesHead { eyes = .big }
    }

    public mutating func takeOff(_ slot: MascotAccessory.Slot) { accessories.removeAll { $0.slot == slot } }
    public mutating func takeOffAll() { accessories = [] }

    /// Eyes on top of the head take the hat off.
    public mutating func setEyes(_ e: MascotEyes) {
        eyes = e
        if e.takesHead { takeOff(.head) }
    }

    /// What's drawn: the crown takes the head; Bix keeps its own face.
    func drawn(crowned: Bool) -> (accessories: [MascotAccessory], eyes: MascotEyes) {
        let eyes = kind.isCharacter ? MascotEyes.big : self.eyes
        return (accessories.filter { !(crowned && $0.slot == .head) }, eyes)
    }

    /// Copies for the pickers: with it on (or off, if it already had it), with these eyes, with nothing on.
    public func toggling(_ a: MascotAccessory) -> MascotLook {
        var copy = self
        if accessories.contains(a) { copy.takeOff(a.slot) } else { copy.wear(a) }
        return copy
    }
    public func with(eyes e: MascotEyes) -> MascotLook { var copy = self; copy.setEyes(e); return copy }
    public var bare: MascotLook { var copy = self; copy.takeOffAll(); return copy }

    /// The same Bot in another shape or colour: what it wears and its eyes stay.
    public func with(shape: Int? = nil, hue: Int? = nil) -> MascotLook {
        var copy = self; copy.shape = shape ?? self.shape; copy.hue = hue ?? self.hue; return copy
    }
}

/// The accessories as shapes, in the body frame's points, each with its colour (linear sRGB + opacity).
enum MascotAccessoryParts {
    struct Part {
        var path: Path
        var paint: (CGPoint) -> SIMD4<Float>
        /// How far in from its edge the part is rounded off (points): small for wire and seams, big for puffy things.
        var bevel: CGFloat
        /// A multiplier on the slopes (below 1 flattens it).
        var lift: Float = 1
        var shadow = true
        /// Clear glass: painted as is, no shading or shadow.
        var glass = false
    }

    static func build(_ accessories: [MascotAccessory], geometry g: MascotGeometry, hue: Int) -> [Part] {
        let body = BotHue.all.indices.contains(hue) ? srgb(BotHue.all[hue]) : SIMD3<Float>(0.5, 0.5, 0.5)
        return accessories.sorted { $0.layer < $1.layer }.flatMap { parts($0, g, body) }
    }

    // MARK: Palette

    private static func srgb(_ c: Color) -> SIMD3<Float> { let r = c.resolve(in: EnvironmentValues()); return SIMD3(r.red, r.green, r.blue) }
    private static func rgb(_ r: Int, _ g: Int, _ b: Int) -> SIMD3<Float> { SIMD3(Float(r), Float(g), Float(b)) / 255 }
    /// The first colour that stands apart from the body's.
    private static func pick(_ options: [SIMD3<Float>], against body: SIMD3<Float>) -> SIMD3<Float> {
        options.first { length($0 - body) > 0.42 } ?? options.last!
    }
    private static func solid(_ c: SIMD3<Float>, _ a: Float = 1) -> (CGPoint) -> SIMD4<Float> {
        let l = MascotLight.linear(Int(c.x * 255), Int(c.y * 255), Int(c.z * 255))
        return { _ in SIMD4(l, a) }
    }
    private static func lin(_ c: SIMD3<Float>) -> SIMD3<Float> { MascotLight.linear(Int(c.x * 255), Int(c.y * 255), Int(c.z * 255)) }

    // MARK: Shapes

    private static func parts(_ a: MascotAccessory, _ g: MascotGeometry, _ body: SIMD3<Float>) -> [Part] {
        let d = g.size, cx = d / 2
        let crown = g.crown
        // Hats stop above the face's eyes (where "Grandes" are), whatever eyes it has.
        let eyeTop = g.faceY - d * 0.1
        switch a {
        case .glasses, .ovalGlasses, .sunglasses:
            return glasses(a, g, body)

        case .bowTie:
            let main = pick([rgb(212, 46, 70), rgb(44, 78, 170), rgb(30, 30, 36)], against: body)
            let dot = lin(rgb(252, 240, 222)), mainL = lin(main)
            let ny = min(g.faceY + d * 0.31, g.bottom - d * 0.14)
            var lobes = Path()
            for side in [-1.0, 1.0] {
                var p = Path()
                p.move(to: CGPoint(x: cx + side * d * 0.02, y: ny - d * 0.032))
                p.addQuadCurve(to: CGPoint(x: cx + side * d * 0.15, y: ny - d * 0.072), control: CGPoint(x: cx + side * d * 0.08, y: ny - d * 0.075))
                p.addQuadCurve(to: CGPoint(x: cx + side * d * 0.15, y: ny + d * 0.072), control: CGPoint(x: cx + side * d * 0.19, y: ny))
                p.addQuadCurve(to: CGPoint(x: cx + side * d * 0.02, y: ny + d * 0.032), control: CGPoint(x: cx + side * d * 0.08, y: ny + d * 0.075))
                p.closeSubpath()
                lobes = lobes.union(p.union(p.strokedPath(StrokeStyle(lineWidth: d * 0.03, lineJoin: .round))))
            }
            let step = d * 0.062, rd = d * 0.016
            let dots: (CGPoint) -> SIMD4<Float> = { p in
                let row = ((p.y - ny) / step).rounded()
                let off: CGFloat = Int(row) % 2 == 0 ? 0 : step / 2
                let col = ((p.x - cx - off) / step).rounded()
                let dx = p.x - (cx + off + col * step), dy = p.y - (ny + row * step)
                return dx * dx + dy * dy < rd * rd ? SIMD4(dot, 1) : SIMD4(mainL, 1)
            }
            let knot = Path(roundedRect: CGRect(x: cx - d * 0.036, y: ny - d * 0.044, width: d * 0.072, height: d * 0.088), cornerRadius: d * 0.026)
            return [Part(path: lobes, paint: dots, bevel: d * 0.045),
                    Part(path: knot, paint: solid(main * 0.86), bevel: d * 0.03)]

        case .beret:
            let main = pick([rgb(204, 54, 50), rgb(38, 46, 74), rgb(226, 168, 40)], against: body)
            let base = min(crown.y + d * 0.15, eyeTop - d * 0.05)
            let band = Path(ellipseIn: CGRect(x: cx - d * 0.24, y: base - d * 0.045, width: d * 0.48, height: d * 0.09))
            let disc = rotated(Path(ellipseIn: CGRect(x: cx - d * 0.29, y: base - d * 0.23, width: d * 0.66, height: d * 0.23)), by: -8, around: CGPoint(x: cx + d * 0.04, y: base - d * 0.12))
            let stalk = rotated(Path(roundedRect: CGRect(x: cx - d * 0.012, y: base - d * 0.3, width: d * 0.03, height: d * 0.08), cornerRadius: d * 0.015), by: 14, around: CGPoint(x: cx, y: base - d * 0.22))
            return [Part(path: band, paint: solid(main * 0.78), bevel: d * 0.03),
                    Part(path: stalk, paint: solid(main * 0.9), bevel: d * 0.014),
                    Part(path: disc, paint: solid(main), bevel: d * 0.1)]

        case .cap:
            let main = pick([rgb(46, 112, 224), rgb(240, 128, 40), rgb(40, 40, 46)], against: body)
            let front = rgb(250, 246, 238)
            // The brim may not reach the eyes: the cap rides higher on a short head.
            let base = min(crown.y + d * 0.13, eyeTop - d * 0.12)
            let rx = d * 0.3, ry = d * 0.25
            let dome = Path(ellipseIn: CGRect(x: cx - rx, y: base - ry, width: rx * 2, height: ry * 2))
                .intersection(Path(CGRect(x: cx - rx - 1, y: base - ry - 1, width: rx * 2 + 2, height: ry + 1)))
            // A cream front panel, so it reads as a cap from the front.
            let panel = Path(ellipseIn: CGRect(x: cx - rx * 0.5, y: base - ry * 0.92, width: rx, height: ry * 1.84))
                .intersection(dome)
            let button = circle(CGPoint(x: cx, y: base - ry + d * 0.012), d * 0.028)
            let brim = Path(ellipseIn: CGRect(x: cx - d * 0.33, y: base - d * 0.045, width: d * 0.66, height: d * 0.15))
                .subtracting(Path(CGRect(x: 0, y: base - d * 0.2, width: d, height: d * 0.2 + d * 0.005)))
            return [Part(path: dome, paint: solid(main), bevel: d * 0.11),
                    Part(path: panel, paint: solid(front), bevel: d * 0.05, lift: 0.5, shadow: false),
                    Part(path: button, paint: solid(main * 0.85), bevel: d * 0.02),
                    Part(path: brim, paint: solid(main * 0.92), bevel: d * 0.035)]

        case .headphones:
            let shell = pick([rgb(244, 240, 232), rgb(46, 46, 52)], against: body)
            let cushion = rgb(58, 58, 66)
            let yc = g.faceY - d * 0.04
            let (l, r) = g.span(atY: yc)
            let cupW = d * 0.13, cupH = d * 0.25
            var band = Path()
            let top = min(crown.y, g.top + d * 0.08) - d * 0.06
            band.move(to: CGPoint(x: l - d * 0.012, y: yc - cupH * 0.3))
            band.addCurve(to: CGPoint(x: r + d * 0.012, y: yc - cupH * 0.3),
                          control1: CGPoint(x: l - d * 0.05, y: top - d * 0.1), control2: CGPoint(x: r + d * 0.05, y: top - d * 0.1))
            var parts = [Part(path: band.strokedPath(StrokeStyle(lineWidth: d * 0.05, lineCap: .round)), paint: solid(shell * 0.94), bevel: d * 0.022)]
            for (edge, side) in [(l, -1.0), (r, 1.0)] {
                let pad = Path(roundedRect: CGRect(x: edge - side * d * 0.01 - d * 0.03, y: yc - cupH * 0.42, width: d * 0.06, height: cupH * 0.84), cornerRadius: d * 0.03)
                let cup = Path(roundedRect: CGRect(x: edge + side * d * 0.025 - cupW / 2, y: yc - cupH / 2, width: cupW, height: cupH), cornerRadius: cupW * 0.48)
                parts.append(Part(path: pad, paint: solid(cushion), bevel: d * 0.025))
                parts.append(Part(path: cup, paint: solid(shell), bevel: d * 0.05))
            }
            return parts

        case .scarf:
            let main = pick([rgb(230, 166, 34), rgb(32, 142, 138), rgb(206, 58, 72)], against: body)
            let stripeC = lin(rgb(250, 244, 230)), mainL = lin(main)
            let sy = min(g.faceY + d * 0.3, g.bottom - d * 0.16)
            let th = d * 0.13, sag = d * 0.07
            let (l, r) = g.span(atY: sy)
            var band = Path()
            band.move(to: CGPoint(x: l - d * 0.05, y: sy - th / 2))
            band.addQuadCurve(to: CGPoint(x: r + d * 0.05, y: sy - th / 2), control: CGPoint(x: cx, y: sy - th / 2 + sag))
            band.addLine(to: CGPoint(x: r + d * 0.05, y: sy + th / 2))
            band.addQuadCurve(to: CGPoint(x: l - d * 0.05, y: sy + th / 2), control: CGPoint(x: cx, y: sy + th / 2 + sag))
            band.closeSubpath()
            // Wrapped: cut to the body, a little wider than it (the scarf's own thickness).
            let outline = g.path
            band = band.intersection(outline.union(outline.strokedPath(StrokeStyle(lineWidth: d * 0.05, lineJoin: .round))))
            let tailX = cx + d * 0.1, tailTop = sy + d * 0.01
            let tail = rotated(Path(roundedRect: CGRect(x: tailX, y: tailTop, width: d * 0.12, height: d * 0.27), cornerRadius: d * 0.03), by: -7, around: CGPoint(x: tailX, y: tailTop))
            var fringe = Path()
            for i in 0..<4 {
                fringe.addPath(Path(roundedRect: CGRect(x: tailX + d * (0.012 + Double(i) * 0.028), y: tailTop + d * 0.255, width: d * 0.016, height: d * 0.05), cornerRadius: d * 0.008))
            }
            fringe = rotated(fringe, by: -7, around: CGPoint(x: tailX, y: tailTop))
            let across: (CGPoint) -> SIMD4<Float> = { p in Int(((p.x - cx) / (d * 0.075)).rounded(.down)) % 2 == 0 ? SIMD4(mainL, 1) : SIMD4(stripeC, 1) }
            let along: (CGPoint) -> SIMD4<Float> = { p in Int(((p.y - sy) / (d * 0.07)).rounded(.down)) % 2 == 0 ? SIMD4(mainL, 1) : SIMD4(stripeC, 1) }
            let knot = Path(ellipseIn: CGRect(x: tailX - d * 0.01, y: sy - d * 0.02, width: d * 0.15, height: d * 0.11))
            return [Part(path: band, paint: across, bevel: d * 0.05),
                    Part(path: fringe, paint: solid(main * 0.9), bevel: d * 0.008),
                    Part(path: tail, paint: along, bevel: d * 0.04),
                    Part(path: knot, paint: solid(main), bevel: d * 0.045)]

        case .partyHat:
            let main = pick([rgb(122, 92, 250), rgb(255, 96, 122), rgb(30, 166, 156)], against: body)
            let stripe = lin(rgb(255, 222, 120)), mainL = lin(main)
            let by = min(crown.y + d * 0.09, eyeTop - d * 0.04)
            let bx = cx + d * 0.02, w = d * 0.32, h = d * 0.44
            var cone = Path()
            cone.move(to: CGPoint(x: bx - w / 2, y: by))
            cone.addLine(to: CGPoint(x: bx, y: by - h))
            cone.addLine(to: CGPoint(x: bx + w / 2, y: by))
            cone.addQuadCurve(to: CGPoint(x: bx - w / 2, y: by), control: CGPoint(x: bx, y: by + d * 0.06))
            cone.closeSubpath()
            cone = cone.union(cone.strokedPath(StrokeStyle(lineWidth: d * 0.03, lineJoin: .round)))
            let pivot = CGPoint(x: bx, y: by)
            let tilt = 11.0
            let stripes: (CGPoint) -> SIMD4<Float> = { p in
                // Diagonal bands in the hat's own frame.
                let a = -tilt * .pi / 180, dx = p.x - pivot.x, dy = p.y - pivot.y
                let u = dx * cos(a) - dy * sin(a), v = dx * sin(a) + dy * cos(a)
                return Int(((v - u * 0.55) / (d * 0.075)).rounded(.down)) % 2 == 0 ? SIMD4(mainL, 1) : SIMD4(stripe, 1)
            }
            let pom = circle(CGPoint(x: bx, y: by - h - d * 0.01), d * 0.058)
            return [Part(path: rotated(cone, by: tilt, around: pivot), paint: stripes, bevel: d * 0.09),
                    Part(path: rotated(pom, by: tilt, around: pivot), paint: solid(rgb(255, 250, 242)), bevel: d * 0.05)]

        case .flower:
            let petal = pick([rgb(255, 248, 236), rgb(255, 138, 174)], against: body)
            let leaf = pick([rgb(70, 172, 92), rgb(26, 104, 56)], against: body)
            let at = -Double.pi / 2 + 0.78
            let edge = g.point(at: at)
            let c = CGPoint(x: edge.x + (g.origin.x - edge.x) * 0.16, y: edge.y + (g.origin.y - edge.y) * 0.16)
            var petals = Path()
            for i in 0..<5 {
                let t = -Double.pi / 2 + Double(i) * 2 * .pi / 5 + 0.2
                petals = petals.union(circle(CGPoint(x: c.x + cos(t) * d * 0.085, y: c.y + sin(t) * d * 0.085), d * 0.072))
            }
            var leafPath = Path()
            let tip = CGPoint(x: c.x + d * 0.24, y: c.y + d * 0.09)
            leafPath.move(to: c)
            leafPath.addQuadCurve(to: tip, control: CGPoint(x: c.x + d * 0.15, y: c.y - d * 0.05))
            leafPath.addQuadCurve(to: c, control: CGPoint(x: c.x + d * 0.08, y: c.y + d * 0.16))
            leafPath.closeSubpath()
            return [Part(path: leafPath, paint: solid(leaf), bevel: d * 0.035),
                    Part(path: petals, paint: solid(petal), bevel: d * 0.045),
                    Part(path: circle(c, d * 0.052), paint: solid(rgb(246, 182, 34)), bevel: d * 0.035)]
        }
    }

    /// Round wire frames, tall thin ovals, or small dark sunglasses that hide the eyes. All three sit on the eyes,
    /// wherever the eye style puts them (on top of the head for "Saltados").
    private static func glasses(_ a: MascotAccessory, _ g: MascotGeometry, _ body: SIMD3<Float>) -> [Part] {
        let d = g.size, cx = d / 2, cy = g.glassY, gap = g.glassGap
        let dark = a == .sunglasses
        let ink = dark ? rgb(28, 27, 32) : pick([rgb(36, 34, 40), rgb(196, 150, 70)], against: body)
        // Outer and inner rims, by kind: the round ones thick, the ovals a thin wire, the sunglasses small.
        let (rx, ry, th): (CGFloat, CGFloat, CGFloat) = switch a {
        case .ovalGlasses: (g.glassR * 0.72, g.glassR * 1.0, max(d * 0.017, 0.6))
        case .sunglasses: (g.glassR * 0.86, g.glassR * 0.86, d * 0.02)
        default: (g.glassR, g.glassR, d * 0.03)
        }
        func lens(_ c: CGPoint, _ inset: CGFloat) -> Path {
            Path(ellipseIn: CGRect(x: c.x - rx + inset, y: c.y - ry + inset, width: (rx - inset) * 2, height: (ry - inset) * 2))
        }
        var frame = Path(), lenses = Path()
        for side in [-1.0, 1.0] {
            let c = CGPoint(x: cx + side * gap, y: cy)
            frame = frame.union(lens(c, 0).subtracting(lens(c, th)))
            lenses.addPath(lens(c, th - d * 0.004))
            // The arm, from the rim back to the side of the head, if the head is wider than the glasses.
            let (l, r) = g.span(atY: cy - d * 0.03)
            let rim = c.x + side * rx
            let edge = side < 0 ? l : r
            if (edge - rim) * side > d * 0.01 {
                let x0 = min(rim, edge) - d * 0.005, x1 = max(rim, edge) + d * 0.005
                let h = a == .glasses ? d * 0.024 : d * 0.016
                frame = frame.union(Path(roundedRect: CGRect(x: x0, y: cy - ry * 0.3 - h / 2, width: x1 - x0, height: h), cornerRadius: h / 2))
            }
        }
        var bridge = Path()
        let inner = gap - rx
        bridge.move(to: CGPoint(x: cx - inner - d * 0.01, y: cy - ry * 0.2))
        bridge.addQuadCurve(to: CGPoint(x: cx + inner + d * 0.01, y: cy - ry * 0.2), control: CGPoint(x: cx, y: cy - ry * 0.2 - d * 0.045))
        frame = frame.union(bridge.strokedPath(StrokeStyle(lineWidth: a == .glasses ? d * 0.026 : max(d * 0.016, 0.6), lineCap: .round)))
        let glass: (CGPoint) -> SIMD4<Float> = { p in
            // Two diagonal glints; a pale tint, or near-black for the sunglasses (the eyes don't show through).
            let side: CGFloat = p.x < cx ? -1 : 1
            let u = ((p.x - (cx + side * gap)) + (p.y - cy)) / max(rx, ry)
            let glint: Float = (u > -1.05 && u < -0.55) ? 0.5 : ((u > -0.35 && u < -0.2) ? 0.32 : 0)
            if dark {
                // Darker at the top, a cool sheen at the bottom, the glints on top.
                let v = Float((p.y - (cy - ry)) / (2 * ry))
                let base = SIMD3<Float>(0.012, 0.012, 0.016) + SIMD3<Float>(0.02, 0.03, 0.05) * v * v
                return glint > 0 ? SIMD4(base + SIMD3(repeating: glint * 0.55), 1) : SIMD4(base, 1)
            }
            return glint > 0 ? SIMD4(1, 1, 1, glint) : SIMD4(0.8, 0.9, 1, 0.1)
        }
        return [Part(path: lenses, paint: glass, bevel: 1, shadow: dark, glass: true),
                Part(path: frame, paint: solid(ink), bevel: a == .glasses ? d * 0.013 : d * 0.008)]
    }

    private static func circle(_ c: CGPoint, _ r: CGFloat) -> Path { Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2)) }
    private static func rotated(_ p: Path, by degrees: Double, around c: CGPoint) -> Path {
        p.applying(CGAffineTransform(translationX: -c.x, y: -c.y).concatenating(CGAffineTransform(rotationAngle: degrees * .pi / 180)).concatenating(CGAffineTransform(translationX: c.x, y: c.y)))
    }
}
