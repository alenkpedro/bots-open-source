// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// An app's own logo, from its website (the big touch icon when it has one, otherwise its
/// favicon), kept on disk after the first time. Until it arrives, or if there's none, a tile
/// with the app's symbol.
struct AppLogo: View {
    let domain: String?
    let symbol: String
    var size: CGFloat = 36
    @State private var image: Image?

    init(domain: String?, symbol: String, size: CGFloat = 36) {
        self.domain = domain; self.symbol = symbol; self.size = size
        // One already on disk shows at once (no placeholder first, and in drawn screenshots too).
        _image = State(initialValue: domain.flatMap(LogoCache.onDisk))
    }

    var body: some View {
        ZStack {
            if let image {
                image.resizable().interpolation(.high).aspectRatio(contentMode: .fit)
                    .frame(width: size, height: size)
                    .clipShape(RoundedRectangle(cornerRadius: size * 0.24, style: .continuous))
            } else {
                Image(systemName: symbol).font(.system(size: size * 0.42, weight: .semibold)).foregroundStyle(Color.textMuted)
                    .frame(width: size, height: size)
                    .background(RoundedRectangle(cornerRadius: size * 0.24, style: .continuous).fill(Color.surface2))
            }
        }
        .overlay(RoundedRectangle(cornerRadius: size * 0.24, style: .continuous).stroke(Color.border.opacity(0.5), lineWidth: 0.5))
        .task(id: domain) { if let domain { image = await LogoCache.shared.logo(domain) } }
        .accessibilityHidden(true)
    }
}

actor LogoCache {
    static let shared = LogoCache()
    private var memory: [String: Image] = [:]
    /// Logos that weren't there, and when: tried again after a few minutes (the Wi-Fi may have been down).
    private var failed: [String: Date] = [:]
    private let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("BotsLogos")

    /// Google's products share google.com's favicon (the "G"); these are each product's own icon.
    nonisolated static let productIcons: [String: String] = [
        "drive.google.com": "https://ssl.gstatic.com/images/branding/product/2x/drive_2020q4_48dp.png",
        "calendar.google.com": "https://ssl.gstatic.com/images/branding/product/2x/calendar_2020q4_48dp.png",
        "mail.google.com": "https://ssl.gstatic.com/images/branding/product/2x/gmail_2020q4_48dp.png",
    ]

    /// A logo downloaded before, read from disk now (small PNGs), or nil.
    nonisolated static func onDisk(_ domain: String) -> Image? {
        let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("BotsLogos")
        let file = dir.appendingPathComponent(domain + (productIcons[domain] == nil ? ".png" : "-product.png"))
        return (try? Data(contentsOf: file)).flatMap(image)
    }

    func logo(_ domain: String) async -> Image? {
        if let hit = memory[domain] { return hit }
        if let when = failed[domain], Date().timeIntervalSince(when) < 300 { return nil }
        let product = Self.productIcons[domain]
        let file = dir.appendingPathComponent(domain + (product == nil ? ".png" : "-product.png"))
        if let data = try? Data(contentsOf: file), let img = Self.image(data) { memory[domain] = img; return img }
        // The touch icon is big and drawn for a home screen; the favicon service is the fallback.
        var best: (Data, CGFloat)?
        for source in (product.map { [$0] } ?? ["https://\(domain)/apple-touch-icon.png", "https://www.google.com/s2/favicons?domain=\(domain)&sz=128"]) {
            guard let url = URL(string: source), let (data, resp) = try? await URLSession.shared.data(from: url),
                  (resp as? HTTPURLResponse)?.statusCode == 200, let w = Self.width(data), w >= 16 else { continue }
            if best == nil || w > best!.1 { best = (data, w) }
            if w >= 96 { break }
        }
        // A view that went away mid-download cancels it: that isn't "no logo", so try again next time.
        guard let (data, _) = best, let img = Self.image(data) else { if !Task.isCancelled { failed[domain] = Date() }; return nil }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try? data.write(to: file)
        memory[domain] = img
        return img
    }

    private static func width(_ data: Data) -> CGFloat? {
        #if os(macOS)
        NSBitmapImageRep(data: data).map { CGFloat($0.pixelsWide) } ?? NSImage(data: data)?.size.width
        #else
        UIImage(data: data).map { $0.size.width * $0.scale }
        #endif
    }
    nonisolated private static func image(_ data: Data) -> Image? {
        #if os(macOS)
        NSImage(data: data).map { Image(nsImage: $0) }
        #else
        UIImage(data: data).map { Image(uiImage: $0) }
        #endif
    }
}

extension CatalogConnector {
    /// The site each logo comes from.
    static let domains: [String: String] = [
        "google": "google.com", "composio": "composio.dev", "context7": "context7.com", "github": "github.com", "notion": "notion.so",
        "brave-search": "search.brave.com", "linear": "linear.app", "trello": "trello.com", "posthog": "posthog.com", "beehiiv": "beehiiv.com", "robinhood": "robinhood.com", "sentry": "sentry.io", "stripe": "stripe.com", "revenuecat": "revenuecat.com", "supabase": "supabase.com",
        "cloudflare": "cloudflare.com", "cloudflare-docs": "developers.cloudflare.com", "huggingface": "huggingface.co", "zapier": "zapier.com",
        "exa": "exa.ai", "deepwiki": "deepwiki.com", "microsoft-learn": "learn.microsoft.com", "aws-knowledge": "aws.amazon.com",
        "airtable": "airtable.com", "figma": "figma.com", "playwright": "chromium.org", "shopify-dev": "shopify.dev", "firecrawl": "firecrawl.dev",
        "perplexity": "perplexity.ai", "tavily": "tavily.com", "google-maps": "maps.google.com", "mercado-pago": "mercadopago.com.br", "n8n": "n8n.io", "asaas": "asaas.com",
        "intercom": "intercom.com", "monday": "monday.com", "apify": "apify.com", "frameio": "frame.io",
        "canva": "canva.com", "atlassian": "atlassian.com", "todoist": "todoist.com", "clickup": "clickup.com", "miro": "miro.com",
        "calendly": "calendly.com", "gitlab": "gitlab.com", "netlify": "netlify.com", "webflow": "webflow.com", "wix": "wix.com", "paypal": "paypal.com", "mercado-livre": "mercadolivre.com.br",
    ]
    var domain: String? { RemoteCatalog.shared.domains[id] ?? Self.domains[id] }
}
