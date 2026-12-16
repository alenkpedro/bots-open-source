// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The little icon of a site, put before its links in a Bot's reply (like the original). Fetched
/// once per site: first the site's own /favicon.ico, then DuckDuckGo's icon service (which
/// doesn't track) for sites without one. Kept in memory, drawn at text size with round corners.
@MainActor @Observable
public final class Favicons {
    public static let shared = Favicons()
    private(set) var icons: [String: Image] = [:]
    @ObservationIgnored private var asked: Set<String> = []

    /// The icon for a link's site, or nil while it loads (or if the site has none).
    public func icon(for url: URL) -> Image? {
        guard let host = url.host()?.lowercased(), url.scheme?.hasPrefix("http") == true else { return nil }
        if let icon = icons[host] { return icon }
        if !asked.contains(host) { asked.insert(host); Task { await load(host) } }
        return nil
    }

    private func load(_ host: String) async {
        let sources = ["https://\(host)/favicon.ico", "https://icons.duckduckgo.com/ip3/\(host).ico"]
        for source in sources {
            guard let url = URL(string: source),
                  let (data, response) = try? await URLSession.shared.data(for: URLRequest(url: url, timeoutInterval: 6)),
                  (response as? HTTPURLResponse)?.statusCode == 200, data.count > 64,
                  let image = Self.small(data) else { continue }
            icons[host] = image
            return
        }
    }

    /// A 14 pt square with round corners, sharp on Retina.
    static func small(_ data: Data, side: CGFloat = 14) -> Image? {
        #if os(macOS)
        guard let src = NSImage(data: data), src.isValid else { return nil }
        let out = NSImage(size: NSSize(width: side, height: side), flipped: false) { rect in
            NSBezierPath(roundedRect: rect, xRadius: 3, yRadius: 3).addClip()
            src.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1)
            return true
        }
        return Image(nsImage: out)
        #else
        guard let src = UIImage(data: data) else { return nil }
        let out = UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in
            UIBezierPath(roundedRect: CGRect(x: 0, y: 0, width: side, height: side), cornerRadius: 3).addClip()
            src.draw(in: CGRect(x: 0, y: 0, width: side, height: side))
        }
        return Image(uiImage: out)
        #endif
    }
}
