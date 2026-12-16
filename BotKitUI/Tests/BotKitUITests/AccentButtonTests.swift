// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if os(macOS)
import XCTest
import SwiftUI
import AppKit
@testable import BotKitUI

/// A Bot's primary button (`AccentColors.button`): its label reads at 4.5:1 or more on every hue, in light and dark, and
/// no hue's button is the amber of "esperando você" (Alex, 14/11: yellow's deep shade read as the waiting badge).
final class AccentButtonTests: XCTestCase {
    private func rgb(_ c: Color, dark: Bool) -> (Double, Double, Double) {
        var out = (0.0, 0.0, 0.0)
        NSAppearance(named: dark ? .darkAqua : .aqua)!.performAsCurrentDrawingAppearance {
            let n = NSColor(c).usingColorSpace(.sRGB)!
            out = (Double(n.redComponent), Double(n.greenComponent), Double(n.blueComponent))
        }
        return out
    }

    private func luminance(_ c: (Double, Double, Double)) -> Double {
        func lin(_ v: Double) -> Double { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
        return 0.2126 * lin(c.0) + 0.7152 * lin(c.1) + 0.0722 * lin(c.2)
    }

    private func contrast(_ a: (Double, Double, Double), _ b: (Double, Double, Double)) -> Double {
        let (x, y) = (luminance(a), luminance(b))
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    /// Distance in OKLab, where 0.1 is a clearly different colour.
    private func distance(_ a: (Double, Double, Double), _ b: (Double, Double, Double)) -> Double {
        func lab(_ c: (Double, Double, Double)) -> (Double, Double, Double) {
            func lin(_ v: Double) -> Double { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
            let (r, g, b) = (lin(c.0), lin(c.1), lin(c.2))
            let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
            let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
            let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
            return (0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
                    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
                    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s)
        }
        let (p, q) = (lab(a), lab(b))
        return ((p.0 - q.0) * (p.0 - q.0) + (p.1 - q.1) * (p.1 - q.1) + (p.2 - q.2) * (p.2 - q.2)).squareRoot()
    }

    func testEveryHuesButtonLabelReads() {
        for i in BotHue.all.indices {
            let a = AccentColors.bot("hue:\(i)")
            for dark in [false, true] {
                let ratio = contrast(rgb(a.button, dark: dark), rgb(a.onButton, dark: dark))
                XCTAssertGreaterThanOrEqual(ratio, 4.5, "hue \(i) \(dark ? "dark" : "light"): \(ratio)")
            }
        }
    }

    func testNoButtonIsTheWaitingAmber() {
        for i in BotHue.all.indices {
            let a = AccentColors.bot("hue:\(i)")
            for dark in [false, true] {
                let d = distance(rgb(a.button, dark: dark), rgb(.warning, dark: dark))
                XCTAssertGreaterThan(d, 0.1, "hue \(i) \(dark ? "dark" : "light"): ΔE \(d)")
            }
        }
    }
}
#endif
