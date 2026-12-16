// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import SwiftUI
@testable import BotKitUI

final class Mascot3DTests: XCTestCase {
    /// Every shape bakes in every finish, at the size and scale it is asked for.
    func testBodiesBake() throws {
        for shape in MascotShape.allCases {
            for finish in MascotFinish.allCases {
                let img = try XCTUnwrap(MascotBake.body(shape: shape, hue: 3, finish: finish, size: 24, scale: 2))
                XCTAssertEqual(img.width, 48); XCTAssertEqual(img.height, 48)
            }
        }
    }

    /// Hats stay above the eyes and the glasses on them, on every shape.
    func testAccessoriesHangFromTheShape() {
        for shape in MascotShape.everyday {
            let g = MascotGeometry(shape: shape, size: 100)
            let eyeTop = g.eyeY - g.eyeRadius
            for hat in [MascotAccessory.beret, .cap, .partyHat] {
                let parts = MascotAccessoryParts.build([hat], geometry: g, hue: 3)
                let lowest = parts.map { $0.path.boundingRect.maxY }.max() ?? 0
                XCTAssertLessThanOrEqual(lowest, eyeTop + 0.5, "\(hat) covers the eyes of \(shape)")
            }
            let glasses = MascotAccessoryParts.build([.glasses], geometry: g, hue: 3).last!.path.boundingRect
            XCTAssertTrue(glasses.contains(CGPoint(x: 50 - g.eyeGap, y: g.eyeY)))
        }
    }

    /// With a hat the whole Bot still fits its frame (lists), and without one the body keeps the frame.
    func testLayoutFits() {
        let plain = Mascot3DLayout(shape: .round, size: 32, accessories: [], hue: 0, fits: true)
        XCTAssertEqual(plain.body, 32)
        let hatted = Mascot3DLayout(shape: .round, size: 32, accessories: [.partyHat], hue: 0, fits: true)
        XCTAssertLessThan(hatted.body, 32)
        XCTAssertGreaterThanOrEqual(hatted.origin.y + hatted.canvas.minY, -1)
    }

    /// The seed keeps what it wears and its eyes; shape and colour read the same as before, with or without them.
    func testSeedCarriesTheLook() {
        let look = MascotLook(shape: 6, hue: 2, accessories: [.glasses, .beret], eyes: .beads)
        XCTAssertEqual(look.seed, "m:6:2:beret,glasses,beads")
        XCTAssertEqual(MascotLook(seed: look.seed), look)
        XCTAssertEqual(MascotShape.index(for: look.seed), 6)
        XCTAssertEqual(BotHue.index(for: look.seed), 2)
        // No fourth part: the seed of before, untouched.
        XCTAssertEqual(MascotLook(shape: 6, hue: 2).seed, "m:6:2")
        XCTAssertEqual(MascotLook(seed: "m:6:2"), MascotLook(shape: 6, hue: 2))
        // Words a newer app might write are skipped.
        XCTAssertEqual(MascotLook(seed: "m:6:2:tophat,scarf,laser"), MascotLook(shape: 6, hue: 2, accessories: [.scarf]))
        // Old seeds still hash to the same Bot.
        XCTAssertEqual(MascotLook(seed: "a1b2c3").shape, MascotShape.index(for: "a1b2c3"))
    }

    /// One on the head and one on the face; eyes on top of the head take the hat off (and a hat brings them down).
    func testSlots() {
        var look = MascotLook(shape: 0, hue: 3)
        look.wear(.glasses); look.wear(.cap); look.wear(.sunglasses)
        XCTAssertEqual(look.accessories, [.cap, .sunglasses])
        look.setEyes(.frog)
        XCTAssertEqual(look.accessories, [.sunglasses])
        look.wear(.beret)
        XCTAssertEqual(look.eyes, .big)
        // The crown takes the head when drawn, Bix keeps its own eyes.
        XCTAssertEqual(look.drawn(crowned: true).accessories, [.sunglasses])
        XCTAssertEqual(MascotLook(shape: 12, hue: 3, eyes: .beads).drawn(crowned: false).eyes, .big)
        // Changing shape or colour keeps the rest.
        XCTAssertEqual(look.with(shape: 4).seed, "m:4:3:beret,sunglasses")
    }

    /// botd takes seeds of up to 40 characters: the longest look fits.
    func testLongestSeedFits() {
        let heads = MascotAccessory.allCases.filter { $0.slot == .head }, faces = MascotAccessory.allCases.filter { $0.slot == .face }
        var longest = 0
        for h in heads { for f in faces { for e in MascotEyes.allCases {
            longest = max(longest, MascotLook(shape: 13, hue: 11, accessories: [h, f], eyes: e).seed.count)
        } } }
        XCTAssertLessThanOrEqual(longest, 40)
    }

    /// Glasses sit on the eyes whatever their style, and frog eyes stand above the body inside the frame.
    func testGlassesFollowTheEyes() {
        for eyes in MascotEyes.allCases {
            let g = MascotGeometry(shape: .round, size: 100, eyes: eyes)
            for kind in [MascotAccessory.glasses, .ovalGlasses, .sunglasses] {
                let frame = MascotAccessoryParts.build([kind], geometry: g, hue: 3).last!.path.boundingRect
                XCTAssertTrue(frame.insetBy(dx: -1, dy: -1).contains(CGPoint(x: 50 - g.eyeGap, y: g.eyeY)), "\(kind) misses \(eyes) eyes")
            }
        }
        let frog = Mascot3DLayout(shape: .round, size: 32, accessories: [], eyes: .frog, hue: 0, fits: true)
        XCTAssertLessThan(frog.body, 32)
    }

    /// Small mascots get a clean edge and little grain; big ones the full felt.
    func testFinenessBySize() {
        XCTAssertEqual(MascotBake.fineness(20), 0)
        XCTAssertEqual(MascotBake.fineness(48), 1)
        XCTAssertLessThan(MascotBake.fineness(30), 0.5)
    }
}
