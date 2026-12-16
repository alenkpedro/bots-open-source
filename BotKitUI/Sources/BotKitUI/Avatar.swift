// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import ImageIO
import UniformTypeIdentifiers
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// A Bot's avatar: its photo if it has one, otherwise its mascot (see Mascot.swift).
public struct BotAvatar: View {
    /// `arriving`: a new Bot on its first turn, being born (BotBirth), like Grok Bot.
    public enum State { case idle, working, unread, arriving }
    let name: String
    let seed: String
    var size: CGFloat = 28
    var state: State = .idle
    var photo: String?
    var follow: MascotFollow = .none
    var blinks = false
    /// Off where the row draws its own state dot (the iPhone list): two badges sat askew.
    var badge = true
    /// Left alone since then: after 20 minutes it dozes (eyes shut, a few z's), and hops awake when
    /// that ends, like the site's list (Alex, 22/10). Set with .dozing(since:).
    var idleSince: Date?
    static let dozeAfter: TimeInterval = 20 * 60
    /// Your main Bot wears a king's crown on its head (it had a star badge in the corner; Alex, 22/10).
    var crowned = false
    @State private var hop = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// `photo` is a data URL (data:image/...;base64,...). `follow` makes the mascot look at the
    /// pointer (near it, or while its row is hovered); `blinks` for the big one in the details.
    public init(name: String, seed: String, size: CGFloat = 28, state: State = .idle, photo: String? = nil,
                follow: MascotFollow = .none, blinks: Bool = false, badge: Bool = true) {
        self.name = name; self.seed = seed; self.size = size; self.state = state; self.photo = photo
        self.follow = follow; self.blinks = blinks; self.badge = badge
    }

    public var body: some View {
        // Looked at again each minute while it's alone, so it falls asleep as time passes, not only when the
        // list changes. Always the same view (awake or not), so waking up plays its hop.
        TimelineView(.periodic(from: .timelineAnchor, by: idleSince == nil ? 86_400 : 60)) { ctx in
            face(dozing: idleSince.map { ctx.date.timeIntervalSince($0) > Self.dozeAfter } ?? false)
        }
    }

    private func face(dozing: Bool) -> some View {
        Group {
            if let image = AvatarPhoto.image(photo) {
                image.resizable().scaledToFill().frame(width: size, height: size)
                    .clipShape(RoundedRectangle(cornerRadius: size * 0.32, style: .continuous))
            } else if state == .arriving {
                BotBirth(seed: seed, size: size)
            } else if dozing && state == .idle {
                // The rest screen's sleeper, at this size: leaning, breathing, its z's rising (SleepingMascot.swift).
                SleepyMascot(seed: seed, size: size, crowned: crowned)
            } else {
                Mascot(seed: seed, size: size, follow: follow, blinks: blinks, busy: state == .working).crowned(crowned)
                    .offset(y: hop ? -size * 0.16 : 0)
                    .scaleEffect(x: hop ? 0.94 : 1, y: hop ? 1.06 : 1, anchor: .bottom)
            }
        }
        .frame(width: size, height: size)
        .onChange(of: dozing) { was, now in
            // Woken: one hop, as on the site.
            guard was, !now, !reduceMotion else { return }
            withAnimation(Motion.hop) { hop = true }
            Task { try? await Task.sleep(for: .milliseconds(220)); withAnimation(Motion.land) { hop = false } }
        }
        .overlay(alignment: .bottomTrailing) {
            if state == .working && badge { WorkingBadge(size: size * 0.3).offset(x: 2, y: 2) }
        }
        .accessibilityHidden(true)
    }
}

public extension BotAvatar {
    func dozing(since: Date?) -> Self { var copy = self; copy.idleSince = since; return copy }
    func crowned(_ on: Bool) -> Self { var copy = self; copy.crowned = on; return copy }
}

/// A Bot's face as a tile, the same wherever it's listed (the iPhone's DMs, Buscar and Atividade; the Mac's Esperando
/// você and ⌘K): its photo, else its mascot on the ServerTile's soft fill of its own colour.
public struct BotTile: View {
    let seed: String
    var photo: String? = nil
    let size: CGFloat
    var busy = false
    public init(seed: String, photo: String? = nil, size: CGFloat, busy: Bool = false) {
        self.seed = seed; self.photo = photo; self.size = size; self.busy = busy
    }
    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: (size * 0.28).rounded(), style: .continuous)
        Group {
            if let image = AvatarPhoto.image(photo) { image.resizable().scaledToFill() }
            else {
                Mascot(seed: seed, size: size * 0.64, busy: busy)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(BotHue.color(for: seed).opacity(0.2))
            }
        }
        .frame(width: size, height: size)
        .clipShape(shape)
        .overlay(shape.strokeBorder(Color.text.opacity(0.08), lineWidth: 0.5))
        .accessibilityHidden(true)
    }
}

/// Decodes avatar photos (data URLs) once and keeps them.
public enum AvatarPhoto {
    @MainActor private static var cache: [Int: Image] = [:]
    @MainActor public static func image(_ dataURL: String?) -> Image? {
        guard let dataURL, let comma = dataURL.firstIndex(of: ","), dataURL.hasPrefix("data:image/") else { return nil }
        let key = dataURL.hashValue
        if let hit = cache[key] { return hit }
        guard let data = Data(base64Encoded: String(dataURL[dataURL.index(after: comma)...])) else { return nil }
        #if os(macOS)
        guard let ns = NSImage(data: data) else { return nil }
        let image = Image(nsImage: ns)
        #else
        guard let ui = UIImage(data: data) else { return nil }
        let image = Image(uiImage: ui)
        #endif
        cache[key] = image
        return image
    }

    /// Any picture (a file's or a download's bytes) as a square JPEG data URL, `side` pixels wide,
    /// cropped from the centre and upright. Small enough to keep in a database row.
    public static func dataURL(from data: Data, side: Int = 256) -> String? {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
                                     kCGImageSourceThumbnailMaxPixelSize: side * 3]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return nil }
        let w = CGFloat(cg.width), h = CGFloat(cg.height), s = min(w, h)
        guard let square = cg.cropping(to: CGRect(x: (w - s) / 2, y: (h - s) / 2, width: s, height: s)),
              let ctx = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        ctx.interpolationQuality = .high
        ctx.draw(square, in: CGRect(x: 0, y: 0, width: side, height: side))
        guard let out = ctx.makeImage() else { return nil }
        let buffer = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(buffer, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, out, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return nil }
        return "data:image/jpeg;base64," + (buffer as Data).base64EncodedString()
    }
}

/// The dot on a working Bot's avatar: a ring keeps spreading out from it, so "working" reads
/// as alive, not as a stuck light. Still with Reduzir movimento.
struct WorkingBadge: View {
    let size: CGFloat
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        ZStack {
            // The spreading ring as a layer the system plays (LayerAnimations.swift), not a SwiftUI animation.
            if !reduceMotion { SpreadingRing(size: size, color: .warning) }
            Circle().fill(Color.warning)
                .overlay(Circle().stroke(Color.sidebar, lineWidth: 2))
        }
        .frame(width: size, height: size)
    }
}
