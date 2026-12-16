// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import ImageIO
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// A picture decoded only as big as the chat shows it. A phone photo decoded whole for a 380-point
/// bubble held about 48 MB in memory; at this size it's 2 to 3 MB. The full picture still opens
/// when you click it.
enum ChatThumbnail {
    #if os(macOS)
    typealias Image = NSImage
    #else
    typealias Image = UIImage
    #endif

    /// The longest side, in pixels: the chat box's longest side at the screen's sharpest scale. The
    /// Biblioteca squares are smaller, so the same picture serves them too.
    #if os(iOS)
    static let maxPixels = 340 * 3
    #else
    static let maxPixels = 380 * 2
    #endif

    /// The picture at `path`, off the main thread, with its decoded size in bytes for the cache. It keeps
    /// the size in points the whole picture had, so the bubble keeps its shape and size.
    static func load(_ path: String) async -> (image: ChatThumbnail.Image, cost: Int)? {
        await Task.detached(priority: .userInitiated) { () -> (image: ChatThumbnail.Image, cost: Int)? in
            let options = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                           kCGImageSourceCreateThumbnailWithTransform: true,
                           kCGImageSourceShouldCacheImmediately: true,
                           kCGImageSourceThumbnailMaxPixelSize: maxPixels] as CFDictionary
            guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
                  let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                  let w = (props[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue,
                  let h = (props[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue, w > 0, h > 0,
                  let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, options)
            else { return nil }
            // How much smaller than the whole picture it came out (1 when it was already small).
            let k = Double(max(thumb.width, thumb.height)) / max(w, h)
            let cost = thumb.bytesPerRow * thumb.height
            #if os(macOS)
            // Like NSImage(contentsOfFile:): a 144-dpi Retina screenshot is half its pixels in points.
            let dpi = (props[kCGImagePropertyDPIWidth] as? NSNumber)?.doubleValue ?? 72
            let points = 72 / (dpi > 0 ? dpi : 72) / k
            return (NSImage(cgImage: thumb, size: NSSize(width: Double(thumb.width) * points, height: Double(thumb.height) * points)), cost)
            #else
            return (UIImage(cgImage: thumb, scale: k, orientation: .up), cost)
            #endif
        }.value
    }
}
