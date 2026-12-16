// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Makes the beta (dev channel) builds' icon (AppIconDev): the normal icon with an amber "BETA" pill in the empty
// space above the face, so "Bots Dev" stands apart from Bots on the Home Screen and in the Dock.
// Run again when the normal icon changes:
//   swift scripts/dev-icon.swift
import AppKit

let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
// (asset catalog, top of the pill as a share of the icon: the Mac icon has a margin around its shape)
let sets: [(String, CGFloat)] = [
    ("BotMac/Resources/Assets.xcassets", 0.17),
    ("BotiOS/Resources/Assets.xcassets", 0.10),
]
let fm = FileManager.default

for (catalog, top) in sets {
    let src = root.appending(path: "\(catalog)/AppIcon.appiconset")
    let dst = root.appending(path: "\(catalog)/AppIconDev.appiconset")
    try? fm.removeItem(at: dst)
    try fm.createDirectory(at: dst, withIntermediateDirectories: true)
    try fm.copyItem(at: src.appending(path: "Contents.json"), to: dst.appending(path: "Contents.json"))
    for name in try fm.contentsOfDirectory(atPath: src.path) where name.hasSuffix(".png") {
        guard let data = try? Data(contentsOf: src.appending(path: name)),
              let rep = NSBitmapImageRep(data: data), let image = rep.cgImage else { continue }
        let w = rep.pixelsWide, h = rep.pixelsHigh, s = CGFloat(w)
        let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        // The pill (CoreGraphics counts y from the bottom).
        let pw = s * 0.52, ph = s * 0.16
        let pill = CGRect(x: (s - pw) / 2, y: s - s * top - ph, width: pw, height: ph)
        ctx.addPath(CGPath(roundedRect: pill, cornerWidth: ph / 2, cornerHeight: ph / 2, transform: nil))
        ctx.setFillColor(CGColor(srgbRed: 1.0, green: 0.71, blue: 0.13, alpha: 1))   // amber, readable on the dark icon
        ctx.fillPath()
        let font = NSFont.systemFont(ofSize: ph * 0.62, weight: .heavy)
        let text = NSAttributedString(string: "BETA", attributes: [
            .font: font, .kern: ph * 0.04,
            .foregroundColor: NSColor(srgbRed: 0.09, green: 0.09, blue: 0.11, alpha: 1),
        ])
        let line = CTLineCreateWithAttributedString(text)
        let bounds = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
        ctx.textPosition = CGPoint(x: pill.midX - bounds.width / 2 - bounds.minX, y: pill.midY - bounds.height / 2 - bounds.minY)
        CTLineDraw(line, ctx)
        let out = NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!
        try out.write(to: dst.appending(path: name))
    }
    print("✓ \(catalog)/AppIconDev.appiconset")
}
