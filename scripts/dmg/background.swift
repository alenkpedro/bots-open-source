// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Draws the .dmg window's background (660×400 pt, at 1x and 2x): the app's dark ground with a
// soft glow, an arrow from the app (left) to Aplicativos (right), and one line saying what to do.
//   swift background.swift <out-dir>     → background.png, background@2x.png
import AppKit

let out = CommandLine.arguments.dropFirst().first ?? "."
let size = CGSize(width: 660, height: 400)
let appX: CGFloat = 175, appsX: CGFloat = 485, iconY: CGFloat = 200   // Finder icon centres (top-left origin)

func render(scale: CGFloat) -> Data {
    let w = Int(size.width * scale), h = Int(size.height * scale)
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8, samplesPerPixel: 4,
                               hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = size
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let ctx = NSGraphicsContext.current!.cgContext
    // Ground: the app's dark background, a little lighter at the top.
    NSGradient(colors: [NSColor(srgbRed: 0.13, green: 0.13, blue: 0.14, alpha: 1), NSColor(srgbRed: 0.075, green: 0.075, blue: 0.08, alpha: 1)])!
        .draw(in: CGRect(origin: .zero, size: size), angle: -90)
    // A soft blue glow behind each icon (the app's accent), so they sit on light, not on black.
    let glow = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB),
                          colors: [CGColor(srgbRed: 0.18, green: 0.44, blue: 0.89, alpha: 0.20), CGColor(srgbRed: 0.18, green: 0.44, blue: 0.89, alpha: 0)] as CFArray,
                          locations: [0, 1])!
    for x in [appX, appsX] {
        let center = CGPoint(x: x, y: size.height - iconY)
        ctx.drawRadialGradient(glow, startCenter: center, startRadius: 0, endCenter: center, endRadius: 130, options: [])
    }
    // The arrow: a short dashed line with a rounded head, between the two icons.
    let y = size.height - iconY
    ctx.setStrokeColor(NSColor(white: 1, alpha: 0.55).cgColor)
    ctx.setLineWidth(3); ctx.setLineCap(.round)
    ctx.setLineDash(phase: 0, lengths: [2, 9])
    ctx.move(to: CGPoint(x: appX + 78, y: y)); ctx.addLine(to: CGPoint(x: appsX - 92, y: y)); ctx.strokePath()
    ctx.setLineDash(phase: 0, lengths: [])
    ctx.setLineWidth(3.5); ctx.setLineJoin(.round)
    ctx.move(to: CGPoint(x: appsX - 100, y: y + 12)); ctx.addLine(to: CGPoint(x: appsX - 86, y: y)); ctx.addLine(to: CGPoint(x: appsX - 100, y: y - 12))
    ctx.strokePath()
    // A light tag under each icon name, cut to the name: Finder draws the names in black on a
    // picture background (even in dark mode), so they need something light to sit on.
    let labelFont = NSFont.systemFont(ofSize: 13), labelY: CGFloat = 273   // as Finder draws the names (measured)
    for (x, name) in [(appX, "Bots"), (appsX, "Aplicativos")] {
        let width = (name as NSString).size(withAttributes: [.font: labelFont]).width + 22
        let tag = CGRect(x: x - width / 2, y: size.height - labelY - 10, width: width, height: 20)
        let path = CGPath(roundedRect: tag, cornerWidth: 10, cornerHeight: 10, transform: nil)
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: -1), blur: 6, color: NSColor(white: 0, alpha: 0.45).cgColor)
        ctx.setFillColor(NSColor(srgbRed: 0.90, green: 0.91, blue: 0.93, alpha: 1).cgColor)
        ctx.addPath(path); ctx.fillPath()
        ctx.restoreGState()
        ctx.setStrokeColor(NSColor(white: 1, alpha: 0.6).cgColor); ctx.setLineWidth(0.5)
        ctx.addPath(CGPath(roundedRect: tag.insetBy(dx: 0.25, dy: 0.25), cornerWidth: 10, cornerHeight: 10, transform: nil)); ctx.strokePath()
    }
    // The one line, right under the icon names: Finder draws its path and status bars over the
    // bottom ~60 pt when the person has them on (a global setting the .dmg can't turn off).
    let style = NSMutableParagraphStyle(); style.alignment = .center
    let text = NSAttributedString(string: "Arraste o Bots para Aplicativos", attributes: [
        .font: NSFont.systemFont(ofSize: 15, weight: .medium), .foregroundColor: NSColor(white: 1, alpha: 0.72), .paragraphStyle: style])
    text.draw(in: CGRect(x: 0, y: 88, width: size.width, height: 22))
    let small = NSAttributedString(string: "Na primeira vez: Ajustes do Sistema → Privacidade e Segurança → Abrir Mesmo Assim", attributes: [
        .font: NSFont.systemFont(ofSize: 11), .foregroundColor: NSColor(white: 1, alpha: 0.38), .paragraphStyle: style])
    small.draw(in: CGRect(x: 0, y: 68, width: size.width, height: 18))
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

try render(scale: 1).write(to: URL(fileURLWithPath: "\(out)/background.png"))
try render(scale: 2).write(to: URL(fileURLWithPath: "\(out)/background@2x.png"))
print("ok")
