// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import CoreGraphics
import simd

/// How a 3D mascot's material looks: the same silhouettes and eyes as the flat ones, lit like a small object on a
/// table, with a light from the top left and a contact shadow. Alex chose Pelúcia (14/11): `Mascot` draws it
/// everywhere; `Mascot3D` keeps all three for the gallery.
public enum MascotFinish: String, CaseIterable, Sendable {
    /// Soft clay: matte, a gentle darker rim, one small highlight.
    case clay
    /// Felt plush: very soft shading, a lighter rim where the fibres catch the light, a fine grain, a fuzzy edge.
    case plush
    /// Designer-toy vinyl: crisp shading, a sharp highlight and a reflection on the side.
    case vinyl

    public var label: String {
        switch self { case .clay: "Massinha"; case .plush: "Pelúcia"; case .vinyl: "Vinil" }
    }
}

/// A mascot drawn as a small 3D object. The body (and any accessories) is baked once per shape, colour, finish,
/// size and screen scale into a bitmap, then reused: in a list it costs what an image costs. The eyes stay
/// vectors on top, so they can still blink and look around.
public struct Mascot3D: View {
    let seed: String
    let size: CGFloat
    let finish: MascotFinish
    let accessories: [MascotAccessory]
    var look: CGSize = .zero
    var fits = true
    @Environment(\.displayScale) private var displayScale
    @Environment(\.colorScheme) private var scheme

    public init(seed: String, size: CGFloat, finish: MascotFinish = .clay, accessories: [MascotAccessory] = []) {
        self.seed = seed; self.size = size; self.finish = finish; self.accessories = accessories
    }

    /// The eyes held one way (-1…1 across, -1…1 down).
    public func looking(_ direction: CGSize) -> Mascot3D { var m = self; m.look = direction; return m }
    /// On (the default), a hat or headphones shrink the body so everything fits the frame (lists); off, the body
    /// keeps the frame and the accessories reach past it (big views with room around them).
    public func fitsAccessories(_ on: Bool) -> Mascot3D { var m = self; m.fits = on; return m }

    public var body: some View {
        let shape = MascotShape(rawValue: MascotShape.index(for: seed)) ?? .round
        let hue = BotHue.index(for: seed)
        let layout = Mascot3DLayout.make(shape: shape, size: size, accessories: accessories, eyes: .big, hue: hue, fits: fits)
        let scale = max(1, displayScale)
        let d = layout.body
        let geo = MascotGeometry.make(shape: shape, size: d)
        ZStack(alignment: .topLeading) {
            contactShadow(geo).offset(x: layout.origin.x, y: layout.origin.y)
            if let img = MascotBake.body(shape: shape, hue: hue, finish: finish, size: d, scale: scale) {
                Image(decorative: img, scale: scale).offset(x: layout.origin.x, y: layout.origin.y)
            }
            MascotFace3D(shape: shape, size: d, finish: finish, look: look)
                .offset(x: layout.origin.x, y: layout.origin.y)
            if !accessories.isEmpty,
               let img = MascotBake.accessories(accessories, shape: shape, eyes: .big, hue: hue, finish: finish, size: d, canvas: layout.canvas, scale: scale) {
                Image(decorative: img, scale: scale)
                    .offset(x: layout.origin.x + layout.canvas.minX, y: layout.origin.y + layout.canvas.minY)
            }
        }
        .frame(width: size, height: size, alignment: .topLeading)
        .accessibilityHidden(true)
    }

    private func contactShadow(_ geo: MascotGeometry) -> some View {
        MascotContactShadow(geo: geo, finish: finish, dark: scheme == .dark)
    }
}

/// A soft oval on the ground under the body: a radial gradient, no blur.
struct MascotContactShadow: View {
    let geo: MascotGeometry
    let finish: MascotFinish
    let dark: Bool
    var body: some View {
        let bottom = geo.bottom
        let (l, r) = geo.span(atY: bottom - geo.size * 0.12)
        let w = max(geo.size * 0.3, (r - l) * 1.05)
        let h = geo.size * (finish == .plush ? 0.16 : 0.13)
        let strength = (dark ? 0.55 : 0.30) * (finish == .plush ? 0.85 : 1)
        return Ellipse()
            .fill(RadialGradient(colors: [.black.opacity(strength), .black.opacity(strength * 0.35), .clear],
                                 center: .center, startRadius: 0, endRadius: w / 2))
            .scaleEffect(x: 1, y: h / w)
            .frame(width: w, height: w)
            .position(x: geo.size / 2, y: bottom - h * 0.12)
            .frame(width: geo.size, height: geo.size, alignment: .topLeading)
    }
}

/// Where the body sits in the frame and how far the accessories reach (in the body's own points).
struct Mascot3DLayout {
    let body: CGFloat
    let origin: CGPoint
    /// The accessories' canvas, relative to the body's frame.
    let canvas: CGRect

    /// Kept per look and size: building the accessories' outlines (path unions) on every render of every row in a
    /// list cost more than drawing them.
    private struct Key: Hashable { let shape: Int; let size: Int; let acc: [MascotAccessory]; let eyes: MascotEyes; let hue: Int; let fits: Bool }
    nonisolated(unsafe) private static var made: [Key: Mascot3DLayout] = [:]

    static func make(shape: MascotShape, size: CGFloat, accessories: [MascotAccessory], eyes: MascotEyes, hue: Int, fits: Bool) -> Mascot3DLayout {
        guard !accessories.isEmpty || eyes == .frog else { return Mascot3DLayout(body: size) }
        let key = Key(shape: shape.rawValue, size: Int((size * 4).rounded()), acc: accessories, eyes: eyes, hue: hue, fits: fits)
        if let hit = made[key] { return hit }
        let l = Mascot3DLayout(shape: shape, size: size, accessories: accessories, eyes: eyes, hue: hue, fits: fits)
        if made.count > 300 { made.removeAll() }
        made[key] = l
        return l
    }

    private init(body: CGFloat) { self.body = body; origin = .zero; canvas = .zero }

    init(shape: MascotShape, size: CGFloat, accessories: [MascotAccessory], eyes: MascotEyes = .big, hue: Int, fits: Bool) {
        guard !accessories.isEmpty || eyes == .frog else { body = size; origin = .zero; canvas = .zero; return }
        let ref: CGFloat = 100
        let g = MascotGeometry(shape: shape, size: ref, eyes: eyes)
        let parts = MascotAccessoryParts.build(accessories, geometry: g, hue: hue)
        var box = CGRect(x: 0, y: 0, width: ref, height: ref)
        for p in parts { box = box.union(p.path.boundingRect) }
        // Eyes on top of the head stand out of the outline.
        if eyes == .frog {
            let r = g.eyeRadius * 1.05
            box = box.union(CGRect(x: ref / 2 - g.eyeGap - r, y: g.eyeY - r, width: 2 * (g.eyeGap + r), height: 2 * r))
        }
        box = box.insetBy(dx: -ref * 0.03, dy: -ref * 0.03)
        let f = fits ? min(1, ref / max(box.width, box.height)) : 1
        body = size * f
        let k = body / ref
        origin = fits
            ? CGPoint(x: ((size - box.width * k) / 2 - box.minX * k).rounded(), y: ((size - box.height * k) / 2 - box.minY * k).rounded())
            : .zero
        canvas = CGRect(x: (box.minX * k).rounded(.down), y: (box.minY * k).rounded(.down),
                        width: (box.width * k).rounded(.up) + 1, height: (box.height * k).rounded(.up) + 1)
    }

    /// Where the figure (body and face, `body` points square) sits in the frame.
    var figure: CGRect { CGRect(origin: origin, size: CGSize(width: body, height: body)) }
}

/// The body's outline in a frame of `size` points: the same fit as `MascotBody` inside `Mascot`'s inset, plus
/// the anchors the accessories hang from.
struct MascotGeometry {
    let shape: MascotShape
    let size: CGFloat
    let eyes: MascotEyes
    let radii: [Double]
    /// Points per unit of radius.
    let unit: Double
    /// The centre the radii are measured from, in the frame's points.
    let origin: CGPoint
    let outline: [CGPoint]

    private struct Key: Hashable { let shape: Int; let size: Int; let eyes: MascotEyes }
    nonisolated(unsafe) private static var made: [Key: MascotGeometry] = [:]
    /// Kept per shape and size: every mascot in a list reads it on each render (its contact shadow, its eyes).
    static func make(shape: MascotShape, size: CGFloat, eyes: MascotEyes = .big) -> MascotGeometry {
        let key = Key(shape: shape.rawValue, size: Int((size * 4).rounded()), eyes: eyes)
        if let hit = made[key] { return hit }
        let g = MascotGeometry(shape: shape, size: size, eyes: eyes)
        if made.count > 400 { made.removeAll() }
        made[key] = g
        return g
    }

    init(shape: MascotShape, size: CGFloat, eyes: MascotEyes = .big) {
        self.shape = shape; self.size = size; self.eyes = eyes
        let values = shape.radii.values.map { max(0.05, $0) }
        radii = values
        let n = values.count
        let raw = (0..<n).map { i -> CGPoint in
            let t = Double(i) / Double(n) * 2 * .pi
            return CGPoint(x: values[i] * cos(t), y: values[i] * sin(t))
        }
        let inset = Double(size) * 0.04, side = Double(size) - 2 * inset
        let xs = raw.map(\.x), ys = raw.map(\.y)
        let (minX, maxX, minY, maxY) = (xs.min()!, xs.max()!, ys.min()!, ys.max()!)
        let s = min(side / (maxX - minX), side / (maxY - minY))
        unit = s
        let o = CGPoint(x: inset + side / 2 - (minX + maxX) / 2 * s, y: inset + side / 2 - (minY + maxY) / 2 * s)
        origin = o
        outline = raw.map { CGPoint(x: $0.x * s + o.x, y: $0.y * s + o.y) }
    }

    var path: Path {
        let inset = size * 0.04
        return MascotBody(radii: shape.radii).path(in: CGRect(x: inset, y: inset, width: size - 2 * inset, height: size - 2 * inset))
    }

    /// The radius at an angle, through the samples on a smooth (Catmull-Rom) curve.
    func radius(at t: Double) -> Double { radius(at: t, in: radii) }

    func radius(at t: Double, in radii: [Double]) -> Double {
        let n = radii.count
        var u = t / (2 * .pi) * Double(n)
        u = u.truncatingRemainder(dividingBy: Double(n)); if u < 0 { u += Double(n) }
        let i = Int(u), f = u - Double(i)
        let p0 = radii[(i - 1 + n) % n], p1 = radii[i % n], p2 = radii[(i + 1) % n], p3 = radii[(i + 2) % n]
        return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)))
    }

    /// The radii the light reads: corners and seams (hexagon, diamond, the ghost's hem) rounded off, so the
    /// shading has no creases running to them. The outline itself stays exact.
    var shadingRadii: [Double] {
        let sigma: Double = switch shape {
        case .hex, .gem: 3.2; case .ghost, .flower: 2; case .star, .pumpkin: 1.2; default: 0
        }
        guard sigma > 0 else { return radii }
        let n = radii.count, reach = Int(sigma * 3)
        let weights = (-reach...reach).map { exp(-Double($0 * $0) / (2 * sigma * sigma)) }
        let total = weights.reduce(0, +)
        return (0..<n).map { i in
            (-reach...reach).enumerated().reduce(0) { $0 + radii[(i + $1.element + n * 4) % n] * weights[$1.offset] } / total
        }
    }

    func point(at t: Double, scale k: Double = 1) -> CGPoint {
        let r = radius(at: t) * k * unit
        return CGPoint(x: origin.x + r * cos(t), y: origin.y + r * sin(t))
    }

    /// The top of the head without its antenna, ears or stem: the median radius around straight up.
    var crown: CGPoint {
        let up = -Double.pi / 2
        let rs = (0..<17).map { radius(at: up + (Double($0) / 16 - 0.5) * 0.7) }.sorted()
        return CGPoint(x: size / 2, y: origin.y - rs[8] * unit)
    }

    var top: CGFloat { outline.map(\.y).min() ?? 0 }
    var bottom: CGFloat { outline.map(\.y).max() ?? size }
    /// Where the face is (the mouth, and what hangs from the neck), whatever the eyes.
    var faceY: CGFloat { size * (shape == .bix ? 0.6 : shape.eyeY) }
    /// The eyes' centre line, gap from the middle and radius, by style. "Saltados" sit on top of the head, half out of it.
    var eyeY: CGFloat { eyes == .frog ? frogY : faceY }
    var eyeGap: CGFloat {
        switch eyes { case .beads: size * 0.11; case .frog: size * 0.2; default: size * 0.165 }
    }
    var eyeRadius: CGFloat {
        switch eyes { case .beads: max(1.6, size * 0.055); case .frog: size * 0.13; default: size * 0.1 }
    }
    /// The top of the body where the eyes would sit, sunk a little into it.
    private var frogY: CGFloat {
        let l = topAt(x: size / 2 - size * 0.2), r = topAt(x: size / 2 + size * 0.2)
        return (l + r) / 2 + size * 0.13 * 0.35
    }
    /// Glasses: on the eyes, wide enough to frame them.
    var glassY: CGFloat { shape == .bix ? size * 0.6 : eyeY }
    var glassGap: CGFloat {
        if shape == .bix { return size * 0.15 }
        switch eyes { case .beads: return size * 0.15; case .frog: return size * 0.2; default: return size * 0.165 }
    }
    var glassR: CGFloat {
        if shape == .bix { return size * 0.125 }
        switch eyes { case .beads: return size * 0.125; case .frog: return size * 0.165; default: return size * 0.148 }
    }

    /// The highest point of the outline straight above (or below) `x`.
    func topAt(x: CGFloat) -> CGFloat {
        var top = CGFloat.infinity
        let n = outline.count
        for i in 0..<n {
            let a = outline[i], b = outline[(i + 1) % n]
            guard (a.x - x) * (b.x - x) <= 0, a.x != b.x else { continue }
            top = min(top, a.y + (x - a.x) / (b.x - a.x) * (b.y - a.y))
        }
        return top.isFinite ? top : self.top
    }

    /// Where a horizontal line at `y` enters and leaves the body.
    func span(atY y: CGFloat) -> (CGFloat, CGFloat) {
        var lo = CGFloat.infinity, hi = -CGFloat.infinity
        let n = outline.count
        for i in 0..<n {
            let a = outline[i], b = outline[(i + 1) % n]
            guard (a.y - y) * (b.y - y) <= 0, a.y != b.y else { continue }
            let x = a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x)
            lo = min(lo, x); hi = max(hi, x)
        }
        return lo.isFinite ? (lo, hi) : (size / 2, size / 2)
    }
}

/// The eyes and mouth, placed like `Mascot`'s, set into the surface.
struct MascotFace3D: View {
    let shape: MascotShape
    let size: CGFloat
    let finish: MascotFinish
    let look: CGSize

    var body: some View {
        let r = size * 0.1, gap = size * 0.165, eyeY = shape.eyeY
        ZStack {
            ForEach([-1.0, 1.0], id: \.self) { side in
                eye(r).position(x: size / 2 + side * gap, y: size * eyeY)
            }
            if size >= 44 {
                SmileCurve()
                    .stroke(Color(white: 0.06).opacity(0.78), style: StrokeStyle(lineWidth: size * 0.028, lineCap: .round))
                    .frame(width: size * 0.12, height: size * 0.05)
                    .position(x: size / 2 + look.width * size * 0.03, y: size * (eyeY + 0.17))
            }
        }
        .frame(width: size, height: size)
    }

    private func eye(_ r: CGFloat) -> some View {
        let travel: CGFloat = size < 40 ? 0.6 : 0.45
        let detailed = size >= 30
        return ZStack {
            // The socket: the surface dips in around the eye, shaded at the top, lit at the bottom.
            if detailed && finish != .vinyl {
                Circle()
                    .fill(LinearGradient(colors: [.black.opacity(finish == .plush ? 0.22 : 0.3), .black.opacity(0.04), .white.opacity(finish == .plush ? 0.16 : 0.24)],
                                         startPoint: .top, endPoint: .bottom))
                    .frame(width: r * 2.36, height: r * 2.36)
            }
            Circle().fill(Color(white: 0.985))
            if detailed {
                // The lid's shadow on the white (inset), or a glassy dome for vinyl.
                Circle().fill(LinearGradient(colors: [.black.opacity(finish == .vinyl ? 0.06 : 0.2), .clear], startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.5)))
            }
            Circle().stroke(.black.opacity(detailed ? 0.22 : 0.3), lineWidth: max(0.5, size * 0.012))
            Circle().fill(Color(white: 0.07)).frame(width: r * 1.1, height: r * 1.1)
                .overlay(alignment: .topTrailing) {
                    if size >= 24 { Circle().fill(.white.opacity(0.92)).frame(width: r * 0.34, height: r * 0.34).offset(x: -r * 0.1, y: r * 0.12) }
                }
                .offset(x: look.width * r * travel, y: (look == .zero ? -0.15 : look.height) * r * travel)
            if finish == .vinyl && detailed {
                Ellipse().fill(.white.opacity(0.75)).frame(width: r * 0.55, height: r * 0.32)
                    .rotationEffect(.degrees(-30)).offset(x: -r * 0.42, y: -r * 0.5)
            }
        }
        .frame(width: r * 2, height: r * 2)
    }
}

private struct SmileCurve: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.minY))
        p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY), control: CGPoint(x: r.midX, y: r.maxY * 1.6))
        return p
    }
}

// MARK: - Baking

/// Renders bodies and accessories pixel by pixel (height from the outline, normals, a light, the material) and
/// keeps the bitmaps. The per-pixel maths would port 1:1 to a Metal `layerEffect`; baked, it costs nothing per frame.
enum MascotBake {
    private struct BodyKey: Hashable { let shape: Int; let hue: Int; let finish: MascotFinish; let px: Int }
    private struct AccKey: Hashable { let acc: [MascotAccessory]; let shape: Int; let eyes: MascotEyes; let hue: Int; let finish: MascotFinish; let px: Int; let w: Int; let h: Int }
    nonisolated(unsafe) private static var bodies: [BodyKey: CGImage] = [:]
    nonisolated(unsafe) private static var extras: [AccKey: CGImage] = [:]

    static func body(shape: MascotShape, hue: Int, finish: MascotFinish, size: CGFloat, scale: CGFloat) -> CGImage? {
        let key = BodyKey(shape: shape.rawValue, hue: hue, finish: finish, px: Int((size * scale).rounded(.up)))
        if let hit = bodies[key] { return hit }
        let albedo = shape == .bix ? SIMD3<Float>(repeating: 0.93) : MascotLight.linear(BotHue.all[hue])
        let img = bakeBody(MascotGeometry(shape: shape, size: size), albedo: albedo, finish: finish, scale: scale)
        if bodies.count > 300 { bodies.removeAll() }
        bodies[key] = img
        return img
    }

    static func accessories(_ acc: [MascotAccessory], shape: MascotShape, eyes: MascotEyes = .big, hue: Int, finish: MascotFinish, size: CGFloat, canvas: CGRect, scale: CGFloat) -> CGImage? {
        let w = Int((canvas.width * scale).rounded(.up)), h = Int((canvas.height * scale).rounded(.up))
        let key = AccKey(acc: acc, shape: shape.rawValue, eyes: eyes, hue: hue, finish: finish, px: Int((size * scale).rounded(.up)), w: w, h: h)
        if let hit = extras[key] { return hit }
        let geo = MascotGeometry(shape: shape, size: size, eyes: eyes)
        let parts = MascotAccessoryParts.build(acc, geometry: geo, hue: hue)
        let img = bakeParts(parts, body: geo, finish: finish, canvas: canvas, w: w, h: h, scale: scale)
        if extras.count > 300 { extras.removeAll() }
        extras[key] = img
        return img
    }

    /// 0 at list sizes (22 pt and below), 1 from 44 pt: how much fuzz and grain the felt gets. Below 32 pt the full
    /// grain read as noise on a small face (the exploration's note), so it fades in with the size.
    static func fineness(_ size: CGFloat) -> Float {
        let t = MascotLight.clamp01(Float((size - 22) / 22))
        return t * t * (3 - 2 * t)
    }
    /// The grain's strength at that fineness: a little always (it's still felt), all of it from 44 pt.
    static func grain(_ fine: Float) -> Float { 0.3 + 0.7 * fine }

    // MARK: Body

    private static func bakeBody(_ g: MascotGeometry, albedo: SIMD3<Float>, finish: MascotFinish, scale: CGFloat) -> CGImage? {
        let w = Int((g.size * scale).rounded(.up)), h = w
        let sc = Double(scale)
        // ρ: how far each pixel is from the centre, as a share of the outline's radius at that angle (1 = the edge).
        // The edge comes from the exact radii; the light from `shadingRadii` (`lit`), which have no corners.
        var rho = [Float](repeating: 2, count: w * h)
        let soft = g.shadingRadii, smoothed = soft != g.radii
        var lit = rho
        for j in 0..<h {
            let y = (Double(j) + 0.5) / sc - g.origin.y
            for i in 0..<w {
                let x = (Double(i) + 0.5) / sc - g.origin.x
                let d = (x * x + y * y).squareRoot() / g.unit, t = atan2(y, x)
                rho[j * w + i] = Float(d / g.radius(at: t))
                if smoothed { lit[j * w + i] = Float(d / g.radius(at: t, in: soft)) }
            }
        }
        if !smoothed { lit = rho }
        let look = MascotLight(finish)
        let unitPx = Float(g.unit * sc)
        let top = Float(g.top * scale), bottom = Float(g.bottom * scale)
        let fuzz = Float(max(0.8, g.size * scale * 0.008))
        let cell = Float(max(2, g.size * scale * 0.035))
        let fine = MascotBake.fineness(g.size)
        var out = [UInt8](repeating: 0, count: w * h * 4)
        for j in 0..<h {
            for i in 0..<w {
                let k = j * w + i
                let r = rho[k]
                if r > 1.25 { continue }
                let gx = (rho[j * w + min(w - 1, i + 1)] - rho[j * w + max(0, i - 1)]) * 0.5
                let gy = (rho[min(h - 1, j + 1) * w + i] - rho[max(0, j - 1) * w + i]) * 0.5
                let gl = max(1e-6, (gx * gx + gy * gy).squareRoot())
                let edge = (1 - r) / gl    // pixels to the outline, inside positive
                var alpha: Float
                if finish == .plush {
                    // A fuzzy edge: fibres poke out a pixel or two, more of them close in. Small, a clean edge: at list
                    // sizes the fibres read as a ragged outline.
                    let n = MascotLight.hash(Int32(i), Int32(j), 11) * 2 - 1
                    let fuzzy = MascotLight.clamp01((edge + fuzz * 0.5 * n + 0.15 * fuzz) / fuzz + 0.5)
                    alpha = fuzzy * fine + MascotLight.clamp01(edge + 0.5) * (1 - fine)
                } else {
                    alpha = MascotLight.clamp01(edge + 0.5)
                }
                if alpha <= 0.002 { continue }
                // The height: a puffed dome over ρ, a little flatter than a ball.
                let p: Float = look.puff
                let ls = lit[k]
                let lx = (lit[j * w + min(w - 1, i + 1)] - lit[j * w + max(0, i - 1)]) * 0.5
                let ly = (lit[min(h - 1, j + 1) * w + i] - lit[max(0, j - 1) * w + i]) * 0.5
                let rc = min(ls, 0.985)
                let rp = pow(rc, p)
                let hp = -pow(rc, p - 1) * pow(max(1e-4, 1 - rp), 1 / p - 1)
                let z = look.depth * unitPx * hp
                var n = SIMD3<Float>(-z * lx, -z * ly, 1)
                n /= (n * n).sum().squareRoot()
                let yy = (Float(j) - top) / max(1, bottom - top)
                let grain = (MascotLight.hash(Int32(i), Int32(j), 3) * 2 - 1) * MascotBake.grain(fine)
                let mottle = (MascotLight.valueNoise(Float(i) / cell, Float(j) / cell, 7) * 2 - 1) * MascotBake.grain(fine)
                let c = look.shade(n, albedo, ground: yy, grain: grain, mottle: mottle)
                MascotLight.write(c, alpha: alpha, into: &out, at: k)
            }
        }
        return MascotLight.image(out, w: w, h: h)
    }

    // MARK: Accessories

    private static func bakeParts(_ parts: [MascotAccessoryParts.Part], body g: MascotGeometry, finish: MascotFinish, canvas: CGRect, w: Int, h: Int, scale: CGFloat) -> CGImage? {
        guard w > 0, h > 0 else { return nil }
        let look = MascotLight(finish)
        let sc = Float(scale)
        var acc = [SIMD4<Float>](repeating: .zero, count: w * h)    // premultiplied, linear
        let bodyMask = MascotLight.mask(g.path, w: w, h: h, origin: canvas.origin, scale: scale)
        let cell = Float(max(2, g.size * scale * 0.035))
        let fine = fineness(g.size)
        for part in parts {
            let mask = MascotLight.mask(part.path, w: w, h: h, origin: canvas.origin, scale: scale)
            // Its shadow on the body and on what is already drawn: the mask blurred, nudged down and right.
            if part.shadow {
                let blur = max(1, Int(g.size * scale * 0.022))
                var soft = mask
                MascotLight.boxBlur(&soft, w: w, h: h, radius: blur); MascotLight.boxBlur(&soft, w: w, h: h, radius: blur)
                let ox = Int((g.size * scale * 0.012).rounded()), oy = Int((g.size * scale * 0.026).rounded())
                let strength: Float = finish == .plush ? 0.26 : 0.32
                for j in 0..<h {
                    for i in 0..<w {
                        let si = i - ox, sj = j - oy
                        guard si >= 0, sj >= 0 else { continue }
                        let k = j * w + i
                        let under = max(bodyMask[k], acc[k].w)
                        let a = soft[sj * w + si] * strength * under * (1 - mask[k])
                        if a > 0.001 { acc[k] = acc[k] * (1 - a) + SIMD4(0, 0, 0, a) }
                    }
                }
            }
            if part.glass {
                for j in 0..<h {
                    for i in 0..<w {
                        let k = j * w + i
                        guard mask[k] > 0 else { continue }
                        let pt = CGPoint(x: canvas.minX + (CGFloat(i) + 0.5) / scale, y: canvas.minY + (CGFloat(j) + 0.5) / scale)
                        let c = part.paint(pt)
                        let a = c.w * mask[k]
                        acc[k] = acc[k] * (1 - a) + SIMD4(c.x * a, c.y * a, c.z * a, a)
                    }
                }
                continue
            }
            // Height from the distance to the part's edge, rounded off over `bevel`, then softened.
            var dist = MascotLight.distance(mask, w: w, h: h)
            let bevel = max(1, Float(part.bevel) * sc)
            for k in 0..<(w * h) where dist[k] > 0 {
                let t = min(1, max(0, dist[k] - 0.5) / bevel)
                dist[k] = bevel * (1 - (1 - t) * (1 - t)).squareRoot()
            }
            let soften = Int(bevel * 0.3)
            if soften >= 1 { MascotLight.boxBlur(&dist, w: w, h: h, radius: soften) }
            for j in 0..<h {
                for i in 0..<w {
                    let k = j * w + i
                    let m = mask[k]
                    guard m > 0.002 else { continue }
                    let gx = (dist[j * w + min(w - 1, i + 1)] - dist[j * w + max(0, i - 1)]) * 0.5
                    let gy = (dist[min(h - 1, j + 1) * w + i] - dist[max(0, j - 1) * w + i]) * 0.5
                    var n = SIMD3<Float>(-gx * part.lift, -gy * part.lift, 1)
                    n /= (n * n).sum().squareRoot()
                    let pt = CGPoint(x: canvas.minX + (CGFloat(i) + 0.5) / scale, y: canvas.minY + (CGFloat(j) + 0.5) / scale)
                    let paint = part.paint(pt)
                    let grain = (MascotLight.hash(Int32(i), Int32(j), 5) * 2 - 1) * MascotBake.grain(fine)
                    let mottle = (MascotLight.valueNoise(Float(i) / cell, Float(j) / cell, 9) * 2 - 1) * MascotBake.grain(fine)
                    let c = look.shade(n, SIMD3(paint.x, paint.y, paint.z), ground: 0.3, grain: grain, mottle: mottle)
                    let a = m * paint.w
                    acc[k] = acc[k] * (1 - a) + SIMD4(c.x * a, c.y * a, c.z * a, a)
                }
            }
        }
        var out = [UInt8](repeating: 0, count: w * h * 4)
        for k in 0..<(w * h) where acc[k].w > 0.001 {
            let a = acc[k].w
            MascotLight.write(SIMD3(acc[k].x, acc[k].y, acc[k].z) / a, alpha: a, into: &out, at: k)
        }
        return MascotLight.image(out, w: w, h: h)
    }
}

// MARK: - Light and material

/// One light from the top left, a little toward the viewer; each finish answers it differently. Linear sRGB.
struct MascotLight {
    let finish: MascotFinish
    /// How tall the dome is, as a share of the body's radius.
    let depth: Float
    /// The dome's profile: 2 is a ball, higher is flatter on top and rounder at the edge.
    let puff: Float

    init(_ finish: MascotFinish) {
        self.finish = finish
        switch finish {
        case .clay: depth = 0.8; puff = 2.4
        case .plush: depth = 0.75; puff = 2.6
        case .vinyl: depth = 0.95; puff = 2.2
        }
    }

    static let light = normalize(SIMD3<Float>(-0.5, -0.72, 0.78))
    static let half = normalize(light + SIMD3<Float>(0, 0, 1))

    func shade(_ n: SIMD3<Float>, _ c: SIMD3<Float>, ground: Float, grain: Float, mottle: Float) -> SIMD3<Float> {
        let ndl = dot(n, Self.light)
        let rim = 1 - max(0, n.z)
        // Light bouncing off the table into the underside, in the body's own colour.
        let bounce = c * 0.12 * max(0, n.y) * (0.4 + 0.6 * ground)
        switch finish {
        case .clay:
            let wrap = max(0, (ndl + 0.45) / 1.45)
            // Shadows richer, not greyer: the shaded colour is the albedo squared-ish (more saturated).
            let shadowTone = c * Self.mix(SIMD3(repeating: 1), Self.saturate(c), 0.5)
            var col = Self.mix(shadowTone * 0.42, c * 1.06, wrap)
            col *= 1 - 0.26 * pow(rim, 2.6)
            col += bounce
            let spec = pow(max(0, dot(n, Self.half)), 30) * 0.26 + pow(max(0, dot(n, Self.half)), 6) * 0.05
            col += SIMD3(repeating: spec)
            return col * (1 + 0.014 * grain)
        case .plush:
            let wrap = max(0, (ndl + 0.6) / 1.6)
            let shadowTone = c * Self.mix(SIMD3(repeating: 1), Self.saturate(c), 0.45)
            var col = Self.mix(shadowTone * 0.4, c * 1.04, wrap)
            // Velvet: fibres at a grazing angle catch the light, so the rim gets lighter, not darker.
            let sheen = pow(rim, 2.4) * 0.34 * (0.45 + 0.55 * wrap)
            col += Self.mix(c, SIMD3(repeating: 1), 0.45) * sheen
            col += bounce
            return col * (1 + 0.085 * grain + 0.05 * mottle)
        case .vinyl:
            let wrap = max(0, (ndl + 0.12) / 1.12)
            let shadowTone = c * Self.mix(SIMD3(repeating: 1), Self.saturate(c), 0.6)
            var col = Self.mix(shadowTone * 0.26, c * 1.04, wrap)
            col += bounce * 1.3
            // The reflected view ray: a softbox up-left (a crisp highlight) and a strip light on the right (the band).
            let r = 2 * n.z * n - SIMD3<Float>(0, 0, 1)
            let box = Self.smooth(0.93, 0.95, dot(r, normalize(SIMD3<Float>(-0.52, -0.72, 0.46))))
            let strip = Self.smooth(0.9, 0.93, dot(r, normalize(SIMD3<Float>(0.9, 0.1, 0.42)))) * 0.16
            let fresnel = 0.03 + 0.4 * pow(rim, 4)
            let env = Self.mix(SIMD3(repeating: 0.02), SIMD3(repeating: 0.5), Self.smooth(0.35, -0.6, r.y))
            col = col * (1 - fresnel) + env * fresnel
            col += SIMD3(repeating: box * 0.9 + strip)
            col += SIMD3(repeating: pow(max(0, dot(n, Self.half)), 120) * 0.5)
            return col
        }
    }

    // MARK: Helpers

    static func linear(_ color: Color) -> SIMD3<Float> {
        let r = color.resolve(in: EnvironmentValues())
        return SIMD3(r.linearRed, r.linearGreen, r.linearBlue)
    }
    static func linear(_ r: Int, _ g: Int, _ b: Int) -> SIMD3<Float> {
        SIMD3(toLinear(Float(r) / 255), toLinear(Float(g) / 255), toLinear(Float(b) / 255))
    }
    static func toLinear(_ v: Float) -> Float { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
    static func toSRGB(_ v: Float) -> Float { let x = clamp01(v); return x <= 0.0031308 ? x * 12.92 : 1.055 * pow(x, 1 / 2.4) - 0.055 }
    static func clamp01(_ v: Float) -> Float { min(1, max(0, v)) }
    static func mix(_ a: SIMD3<Float>, _ b: SIMD3<Float>, _ t: Float) -> SIMD3<Float> { a + (b - a) * t }
    static func smooth(_ e0: Float, _ e1: Float, _ x: Float) -> Float { let t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t) }
    /// The colour pushed away from grey, for shadows that stay colourful.
    static func saturate(_ c: SIMD3<Float>) -> SIMD3<Float> {
        let m = max(1e-4, max(c.x, max(c.y, c.z)))
        return c / m
    }

    static func hash(_ x: Int32, _ y: Int32, _ s: UInt32) -> Float {
        var h = UInt32(bitPattern: x) &* 0x8da6_b343 ^ UInt32(bitPattern: y) &* 0xd816_3841 ^ s &* 0xcb1a_b31f
        h ^= h >> 13; h = h &* 0x5bd1_e995; h ^= h >> 15
        return Float(h & 0xff_ffff) / Float(0x100_0000)
    }
    static func valueNoise(_ x: Float, _ y: Float, _ s: UInt32) -> Float {
        let xi = Int32(x.rounded(.down)), yi = Int32(y.rounded(.down))
        var fx = x - Float(xi), fy = y - Float(yi)
        fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
        let a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s)
        return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy
    }

    static func write(_ c: SIMD3<Float>, alpha: Float, into out: inout [UInt8], at k: Int) {
        let a = clamp01(alpha)
        out[k * 4] = UInt8((toSRGB(c.x) * a * 255).rounded())
        out[k * 4 + 1] = UInt8((toSRGB(c.y) * a * 255).rounded())
        out[k * 4 + 2] = UInt8((toSRGB(c.z) * a * 255).rounded())
        out[k * 4 + 3] = UInt8((a * 255).rounded())
    }

    static func image(_ px: [UInt8], w: Int, h: Int) -> CGImage? {
        guard let provider = CGDataProvider(data: Data(px) as CFData), let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
        return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4, space: space,
                       bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }

    /// The path's coverage on a `w`×`h` pixel grid whose top-left corner is `origin` (points), anti-aliased.
    static func mask(_ path: Path, w: Int, h: Int, origin: CGPoint, scale: CGFloat) -> [Float] {
        var buf = [UInt8](repeating: 0, count: w * h)
        buf.withUnsafeMutableBytes { raw in
            guard let ctx = CGContext(data: raw.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return }
            ctx.translateBy(x: 0, y: CGFloat(h)); ctx.scaleBy(x: scale, y: -scale); ctx.translateBy(x: -origin.x, y: -origin.y)
            ctx.addPath(path.cgPath); ctx.setFillColor(gray: 1, alpha: 1); ctx.fillPath()
        }
        return buf.map { Float($0) / 255 }
    }

    /// Distance (pixels) from each covered pixel to the nearest uncovered one; 0 outside. Felzenszwalb's transform.
    static func distance(_ mask: [Float], w: Int, h: Int) -> [Float] {
        let inf: Float = 1e12
        var f = mask.map { $0 > 0.5 ? inf : 0 }
        var line = [Float](repeating: 0, count: max(w, h)), outLine = line
        func pass(_ n: Int) {
            var v = [Int](repeating: 0, count: n), z = [Float](repeating: 0, count: n + 1)
            var k = 0; v[0] = 0; z[0] = -inf; z[1] = inf
            if n > 1 {
                for q in 1..<n {
                    var s: Float
                    repeat {
                        let p = v[k]
                        s = ((line[q] + Float(q * q)) - (line[p] + Float(p * p))) / Float(2 * q - 2 * p)
                        if s <= z[k] { k -= 1 } else { break }
                    } while k >= 0
                    k += 1; v[k] = q; z[k] = s; z[k + 1] = inf
                }
            }
            k = 0
            for q in 0..<n {
                while z[k + 1] < Float(q) { k += 1 }
                let d = Float(q - v[k]); outLine[q] = d * d + line[v[k]]
            }
        }
        for i in 0..<w {
            for j in 0..<h { line[j] = f[j * w + i] }
            pass(h)
            for j in 0..<h { f[j * w + i] = outLine[j] }
        }
        for j in 0..<h {
            for i in 0..<w { line[i] = f[j * w + i] }
            pass(w)
            for i in 0..<w { f[j * w + i] = outLine[i].squareRoot() }
        }
        return f
    }

    static func boxBlur(_ a: inout [Float], w: Int, h: Int, radius r: Int) {
        guard r > 0 else { return }
        var tmp = a
        let span = Float(2 * r + 1)
        for j in 0..<h {
            var sum: Float = 0
            for i in -r...r { sum += a[j * w + min(w - 1, max(0, i))] }
            for i in 0..<w {
                tmp[j * w + i] = sum / span
                sum += a[j * w + min(w - 1, i + r + 1)] - a[j * w + max(0, i - r)]
            }
        }
        for i in 0..<w {
            var sum: Float = 0
            for j in -r...r { sum += tmp[min(h - 1, max(0, j)) * w + i] }
            for j in 0..<h {
                a[j * w + i] = sum / span
                sum += tmp[min(h - 1, j + r + 1) * w + i] - tmp[max(0, j - r) * w + i]
            }
        }
    }
}
