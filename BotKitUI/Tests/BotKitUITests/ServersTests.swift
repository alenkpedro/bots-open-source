// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest
import ImageIO
import CoreGraphics
@testable import BotKitUI

/// Servers (Alex, 12/11): what a server's tile shows and says, worked out without drawing.
final class ServersTests: XCTestCase {
    func testGlyphIsTheIconElseTheNamesFirstLetter() {
        XCTAssertEqual(ServerLook.glyph(icon: "y", title: "Canal"), "Y", "a letter, in capitals")
        XCTAssertEqual(ServerLook.glyph(icon: "🎬", title: "Canal"), "🎬", "an emoji as it is")
        XCTAssertEqual(ServerLook.glyph(icon: nil, title: "édição"), "É", "no icon: the name's first letter")
        XCTAssertEqual(ServerLook.glyph(icon: "  ", title: "  #loja"), "L", "spaces and a # before it are skipped")
        XCTAssertEqual(ServerLook.glyph(icon: nil, title: nil), "#", "nothing at all: a #")
        XCTAssertEqual(ServerLook.glyph(icon: "", title: "2026"), "2", "a digit is fine")
    }

    func testCleanIconKeepsOneCharacter() {
        XCTAssertEqual(ServerLook.cleanIcon("abc"), "A")
        XCTAssertEqual(ServerLook.cleanIcon("👩‍💻 dev"), "👩‍💻", "a joined emoji stays one")
        XCTAssertEqual(ServerLook.cleanIcon(""), "")
        XCTAssertEqual(ServerLook.cleanIcon("!?"), "")
    }

    func testHueIsPickedElseFromTheId() {
        XCTAssertEqual(ServerLook.hue(3, id: "x"), 3)
        XCTAssertEqual(ServerLook.hue(99, id: "abc"), BotHue.index(for: "abc"), "out of range: from the id")
        XCTAssertEqual(ServerLook.hue(nil, id: "abc"), ServerLook.hue(nil, id: "abc"), "the same id, the same colour")
    }

    func testCountAndWhatItSays() {
        XCTAssertEqual(ServerLook.count(3), "3")
        XCTAssertEqual(ServerLook.count(12), "9+")
        XCTAssertEqual(ServerLook.accessibility(name: "YouTube", selected: true, unread: true, waiting: 2), "YouTube, aberto, 2 esperando você")
        XCTAssertEqual(ServerLook.accessibility(name: "Loja", selected: false, unread: true, waiting: 0), "Loja, mensagens novas")
        XCTAssertEqual(ServerEntry.all().id, "all")
        XCTAssertEqual(ServerEntry(serverId: "s1", name: "Loja").id, "s1")
    }

    /// The photo (13/11): only a small picture as a data URL is one; the emojis offered are ones the icon keeps whole.
    func testPhotoIsASmallDataURL() {
        XCTAssertEqual(ServerLook.photo("data:image/jpeg;base64,AAAA"), "data:image/jpeg;base64,AAAA")
        XCTAssertNil(ServerLook.photo(nil))
        XCTAssertNil(ServerLook.photo("https://exemplo.com/foto.png"), "only what the form made")
        XCTAssertNil(ServerLook.photo("data:image/png;base64," + String(repeating: "A", count: ServerLook.photoLimit)), "too big for a row")
        XCTAssertEqual(ServerEntry(serverId: "s1", name: "Loja", photo: "data:image/png;base64,AA").photo, "data:image/png;base64,AA")
        XCTAssertNil(ServerEntry.all().photo)
    }

    func testOfferedEmojisAreKeptWhole() {
        XCTAssertEqual(ServerLook.emojis.count, 40)
        XCTAssertEqual(Set(ServerLook.emojis).count, 40, "none twice")
        for e in ServerLook.emojis { XCTAssertEqual(ServerLook.cleanIcon(e), e, "\(e) stays as it is") }
    }

    func testAPhotoGivesTheColourItShowsMost() {
        XCTAssertEqual(ServerLook.hue(ofPhoto: Self.png(r: 230, g: 40, b: 50)), 0, "red")
        XCTAssertEqual(ServerLook.hue(ofPhoto: Self.png(r: 40, g: 170, b: 240)), 3, "sky blue")
        XCTAssertEqual(ServerLook.hue(ofPhoto: Self.png(r: 128, g: 128, b: 128)), 7, "a grey photo gets the grey")
        XCTAssertNil(ServerLook.hue(ofPhoto: Data("não é imagem".utf8)))
    }

    /// An 8×8 PNG of one colour.
    private static func png(r: UInt8, g: UInt8, b: UInt8) -> Data {
        var pixels = [UInt8](repeating: 255, count: 8 * 8 * 4)
        for i in stride(from: 0, to: pixels.count, by: 4) { pixels[i] = r; pixels[i + 1] = g; pixels[i + 2] = b }
        let ctx = CGContext(data: &pixels, width: 8, height: 8, bitsPerComponent: 8, bytesPerRow: 32, space: CGColorSpaceCreateDeviceRGB(),
                            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        let out = NSMutableData()
        let dest = CGImageDestinationCreateWithData(out, "public.png" as CFString, 1, nil)!
        CGImageDestinationAddImage(dest, ctx.makeImage()!, nil)
        CGImageDestinationFinalize(dest)
        return out as Data
    }

    func testAPictureShrinksToAPhotoTheTileKeeps() throws {
        // A 2×1 red PNG: cropped square and shrunk, it's a JPEG data URL well under the limit.
        let png = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8DwH4QZYAwAR8oH+Rq28akAAAAASUVORK5CYII=")!
        let url = try XCTUnwrap(AvatarPhoto.dataURL(from: png, side: ServerLook.photoSide))
        XCTAssertTrue(url.hasPrefix("data:image/jpeg;base64,"))
        XCTAssertEqual(ServerLook.photo(url), url)
        XCTAssertNil(AvatarPhoto.dataURL(from: Data("não é imagem".utf8), side: ServerLook.photoSide))
    }
}
