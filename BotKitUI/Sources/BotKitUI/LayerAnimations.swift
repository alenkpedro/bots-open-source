// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import QuartzCore
#if os(macOS)
import AppKit
#else
import UIKit
#endif

// Animations that never stop (a Bot asleep in the list, the ring on a working Bot) as Core Animation
// layers: the system's render server plays them, the app does nothing per frame. Done in SwiftUI they
// made the whole window recompute 60 times a second, and the app sat at 50–70% of the CPU (Alex, 22/10).

/// A view whose layers are built once and animate on their own; rebuilt when `key` changes.
struct LayerView: View {
    let key: String
    let build: (CALayer) -> Void
    var body: some View { Host(key: key, build: build) }

    #if os(macOS)
    private struct Host: NSViewRepresentable {
        let key: String
        let build: (CALayer) -> Void
        func makeNSView(context: Context) -> Plain { let v = Plain(); v.apply(key, build); return v }
        func updateNSView(_ v: Plain, context: Context) { v.apply(key, build) }
    }
    final class Plain: NSView {
        private var built: String?
        override init(frame: NSRect) {
            super.init(frame: frame)
            wantsLayer = true
            layer?.masksToBounds = false
        }
        required init?(coder: NSCoder) { fatalError() }
        // Top-left origin, like SwiftUI and UIKit: AppKit flips the backing layer to match.
        override var isFlipped: Bool { true }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
        override func layout() { super.layout(); LayerArt.fill(layer, bounds) }
        func apply(_ key: String, _ build: (CALayer) -> Void) {
            guard key != built, let root = layer else { return }
            built = key
            root.sublayers?.forEach { $0.removeFromSuperlayer() }
            build(root)
        }
    }
    #else
    private struct Host: UIViewRepresentable {
        let key: String
        let build: (CALayer) -> Void
        func makeUIView(context: Context) -> Plain { let v = Plain(); v.apply(key, build); return v }
        func updateUIView(_ v: Plain, context: Context) { v.apply(key, build) }
    }
    final class Plain: UIView {
        private var built: String?
        override init(frame: CGRect) { super.init(frame: frame); isUserInteractionEnabled = false; clipsToBounds = false; backgroundColor = .clear }
        required init?(coder: NSCoder) { fatalError() }
        override func layoutSubviews() { super.layoutSubviews(); LayerArt.fill(layer, bounds) }
        func apply(_ key: String, _ build: (CALayer) -> Void) {
            guard key != built else { return }
            built = key
            layer.sublayers?.forEach { $0.removeFromSuperlayer() }
            build(layer)
        }
    }
    #endif
}

@MainActor enum LayerArt {
    static let screenScale: CGFloat = {
        #if os(macOS)
        NSScreen.main?.backingScaleFactor ?? 2
        #else
        UIScreen.main.scale
        #endif
    }()

    /// A SwiftUI view drawn once into a bitmap, kept by key (a mascot doesn't change while it sleeps).
    private static var images: [String: CGImage] = [:]
    static func image<V: View>(_ key: String, _ view: V) -> CGImage? {
        if let hit = images[key] { return hit }
        let r = ImageRenderer(content: view)
        r.scale = screenScale
        let img = r.cgImage
        if images.count > 200 { images.removeAll() }
        images[key] = img
        return img
    }

    /// Sublayers named "fill" take the whole view, whatever its size.
    static func fill(_ root: CALayer?, _ bounds: CGRect) {
        CATransaction.begin(); CATransaction.setDisableActions(true)
        root?.sublayers?.filter { $0.name == "fill" }.forEach { $0.frame = bounds }
        CATransaction.commit()
    }

    static func forever(_ a: CAAnimation) -> CAAnimation {
        a.repeatCount = .infinity
        a.isRemovedOnCompletion = false
        return a
    }
}

/// The sleeper in the lists (SleepyMascot): the mascot, breathing and leaning, with the z's rising off its
/// corner (Snore), all as layers.
struct SleeperLayers: View {
    let seed: String
    let size: CGFloat
    let crowned: Bool
    let still: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.self) private var env

    var body: some View {
        let ink = Color.textMuted.resolve(in: env).cgColor
        let key = "\(seed)|\(size)|\(crowned)|\(still)|\(scheme)"
        let art = LayerArt.image("sleep|\(key)", Mascot(seed: seed, size: size).asleep().crowned(crowned)
            .frame(width: size, height: size).environment(\.colorScheme, scheme))
        return LayerView(key: key) { root in build(root, art: art, ink: ink) }
            .frame(width: size, height: size)
    }

    private func build(_ root: CALayer, art: CGImage?, ink: CGColor) {
        let body = CALayer()
        body.contents = art
        body.contentsScale = LayerArt.screenScale
        body.contentsGravity = .resize
        body.anchorPoint = CGPoint(x: 0.5, y: 1)
        body.bounds = CGRect(x: 0, y: 0, width: size, height: size)
        body.position = CGPoint(x: size / 2, y: size)
        // Out (b = 0) and in (b = 1), as SleepyMascot drew it: a little taller and narrower, the head nodding.
        let pose = { (b: CGFloat) -> CATransform3D in
            var t = CATransform3DMakeRotation((-4 + 1.5 * b) * .pi / 180, 0, 0, 1)
            t = CATransform3DScale(t, 1 - 0.02 * b, 1 + 0.035 * b, 1)
            return t
        }
        body.transform = pose(still ? 0.5 : 0)
        if !still {
            let breathe = CABasicAnimation(keyPath: "transform")
            breathe.fromValue = pose(0); breathe.toValue = pose(1)
            breathe.duration = 2; breathe.autoreverses = true
            breathe.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            body.add(LayerArt.forever(breathe), forKey: "breathe")
        }
        root.addSublayer(body)

        let biggest = CGFloat(max(7, Double(size) * 0.23))
        for i in 0..<3 {
            let z = CATextLayer()
            z.string = "z"
            z.font = Self.rounded(biggest)
            z.fontSize = biggest
            z.foregroundColor = ink
            z.alignmentMode = .center
            z.contentsScale = LayerArt.screenScale
            z.bounds = CGRect(x: 0, y: 0, width: biggest * 1.2, height: biggest * 1.3)
            if still {
                let s = Snore.z(i, 0, size: size, still: true)
                z.position = CGPoint(x: s.x, y: s.y); z.opacity = Float(s.fade); z.transform = CATransform3DMakeScale(s.font / biggest, s.font / biggest, 1)
            } else {
                // One rise, sampled from the same math the rest screen uses, played forever; each z a third behind.
                let steps = (0...24).map { Double($0) / 24 }
                let pos = CAKeyframeAnimation(keyPath: "position")
                let fade = CAKeyframeAnimation(keyPath: "opacity")
                let grow = CAKeyframeAnimation(keyPath: "transform.scale")
                var points: [NSValue] = [], fades: [NSNumber] = [], scales: [NSNumber] = []
                for p in steps {
                    // Snore's own phase for this z at that moment of its life.
                    let s = Snore.z(0, p * 4.2, size: size, still: false)
                    #if os(macOS)
                    points.append(NSValue(point: CGPoint(x: s.x, y: s.y)))
                    #else
                    points.append(NSValue(cgPoint: CGPoint(x: s.x, y: s.y)))
                    #endif
                    fades.append(NSNumber(value: s.fade)); scales.append(NSNumber(value: Double(s.font / biggest)))
                }
                pos.values = points; fade.values = fades; grow.values = scales
                let all = CAAnimationGroup()
                all.animations = [pos, fade, grow]
                all.duration = 4.2
                all.timeOffset = Double(i) * 1.4
                z.opacity = 0
                z.add(LayerArt.forever(all), forKey: "rise")
            }
            root.addSublayer(z)
        }
    }

    /// The z's face: the system's rounded, bold.
    private static func rounded(_ size: CGFloat) -> CTFont {
        #if os(macOS)
        let base = NSFont.boldSystemFont(ofSize: size)
        return (base.fontDescriptor.withDesign(.rounded).flatMap { NSFont(descriptor: $0, size: size) } ?? base) as CTFont
        #else
        let base = UIFont.boldSystemFont(ofSize: size)
        return (base.fontDescriptor.withDesign(.rounded).map { UIFont(descriptor: $0, size: size) } ?? base) as CTFont
        #endif
    }
}

/// The ring that keeps spreading from a working Bot's dot (WorkingBadge), as a layer.
public struct SpreadingRing: View {
    let size: CGFloat
    let color: Color
    public init(size: CGFloat, color: Color) { self.size = size; self.color = color }
    @Environment(\.self) private var env
    public var body: some View {
        let ink = color.resolve(in: env).cgColor
        LayerView(key: "\(size)|\(ink)") { root in
            let ring = CAShapeLayer()
            ring.path = CGPath(ellipseIn: CGRect(x: 0, y: 0, width: size, height: size), transform: nil)
            ring.fillColor = nil; ring.strokeColor = ink; ring.lineWidth = 1.5
            ring.bounds = CGRect(x: 0, y: 0, width: size, height: size)
            ring.position = CGPoint(x: size / 2, y: size / 2)
            ring.opacity = 0
            let grow = CABasicAnimation(keyPath: "transform.scale"); grow.fromValue = 1; grow.toValue = 2.1
            let fade = CABasicAnimation(keyPath: "opacity"); fade.fromValue = 0.8; fade.toValue = 0
            let both = CAAnimationGroup(); both.animations = [grow, fade]; both.duration = 1.4
            both.timingFunction = CAMediaTimingFunction(name: .easeOut)
            ring.add(LayerArt.forever(both), forKey: "spread")
            root.addSublayer(ring)
        }
        .frame(width: size, height: size)
    }
}

public extension Date {
    /// Where every periodic TimelineView starts counting. Not `.now`: a schedule from `.now` is a new schedule at
    /// each redraw, fires at once and redraws again, so every avatar in the list (its doze check) kept the whole
    /// window updating hundreds of times a second and the app at 50–70% of the CPU (Alex, 22/10).
    static let timelineAnchor = Date(timeIntervalSinceReferenceDate: 0)
}

/// The light that sweeps across a working Bot's line (shimmer), as a gradient layer the system slides.
struct SweepingLight: View {
    let period: Double
    var body: some View {
        LayerView(key: "sweep|\(period)") { root in
            let g = CAGradientLayer()
            g.name = "fill"
            g.frame = root.bounds
            g.startPoint = CGPoint(x: 0, y: 0.5); g.endPoint = CGPoint(x: 1, y: 0.5)
            let white = CGColor(red: 1, green: 1, blue: 1, alpha: 0.85), clear = CGColor(red: 1, green: 1, blue: 1, alpha: 0)
            g.colors = [clear, white, clear]
            g.locations = [-0.5, -0.25, 0]
            let slide = CABasicAnimation(keyPath: "locations")
            slide.fromValue = [-0.5, -0.25, 0]; slide.toValue = [1, 1.25, 1.5]
            slide.duration = period
            g.add(LayerArt.forever(slide), forKey: "sweep")
            root.addSublayer(g)
        }
    }
}

/// An arc going round (a step in progress, a loading ring), turned by the system, not redrawn by the app.
public struct TurningArc: View {
    let size: CGFloat
    let color: Color
    var turning = true
    var lineWidth: CGFloat = 2
    var length: CGFloat = 0.28
    var period: Double = 1
    @Environment(\.self) private var env
    public init(size: CGFloat, color: Color, turning: Bool = true, lineWidth: CGFloat = 2, length: CGFloat = 0.28, period: Double = 1) {
        self.size = size; self.color = color; self.turning = turning; self.lineWidth = lineWidth; self.length = length; self.period = period
    }
    public var body: some View {
        let ink = color.resolve(in: env).cgColor
        LayerView(key: "arc|\(size)|\(ink)|\(turning)|\(lineWidth)|\(length)") { root in
            let arc = CAShapeLayer()
            let r = (size - lineWidth) / 2
            arc.path = CGPath(ellipseIn: CGRect(x: lineWidth / 2, y: lineWidth / 2, width: r * 2, height: r * 2), transform: nil)
            arc.fillColor = nil; arc.strokeColor = ink; arc.lineWidth = lineWidth; arc.lineCap = .round
            arc.strokeStart = 0; arc.strokeEnd = length
            arc.bounds = CGRect(x: 0, y: 0, width: size, height: size)
            arc.position = CGPoint(x: size / 2, y: size / 2)
            arc.transform = CATransform3DMakeRotation(-.pi / 2, 0, 0, 1)
            if turning {
                let spin = CABasicAnimation(keyPath: "transform.rotation.z")
                spin.fromValue = -Double.pi / 2; spin.toValue = Double.pi * 1.5; spin.duration = period
                arc.add(LayerArt.forever(spin), forKey: "spin")
            }
            root.addSublayer(arc)
        }
        .frame(width: size, height: size)
    }
}

/// "•●•", the dots of a Bot writing (BotThinking's typing), pulsing: the middle one breathes, the sides take turns.
struct PulsingDots: View {
    let color: Color
    @Environment(\.self) private var env
    var body: some View {
        let ink = color.resolve(in: env).cgColor
        LayerView(key: "dots|\(ink)") { root in
            let w: CGFloat = 30, h: CGFloat = 26
            func dot(_ d: CGFloat, _ x: CGFloat) -> CAShapeLayer {
                let l = CAShapeLayer()
                l.path = CGPath(ellipseIn: CGRect(x: 0, y: 0, width: d, height: d), transform: nil)
                l.fillColor = ink
                l.bounds = CGRect(x: 0, y: 0, width: d, height: d)
                l.position = CGPoint(x: w / 2 + x, y: h / 2)
                return l
            }
            let mid = dot(11, 0)
            let pulse = CABasicAnimation(keyPath: "transform.scale"); pulse.fromValue = 0.92; pulse.toValue = 1.08
            pulse.duration = 0.63; pulse.autoreverses = true; pulse.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
            mid.add(LayerArt.forever(pulse), forKey: "pulse")
            root.addSublayer(mid)
            for (i, x) in [CGFloat(-9), 9].enumerated() {
                let side = dot(6, x)
                let fade = CABasicAnimation(keyPath: "opacity"); fade.fromValue = 0.65; fade.toValue = 1
                fade.duration = 0.63; fade.autoreverses = true; fade.timeOffset = i == 0 ? 0 : 0.63
                fade.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
                side.add(LayerArt.forever(fade), forKey: "fade")
                root.addSublayer(side)
            }
        }
    }
}
