// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// One reply a Bot drafted, for the card (botd's propose_replies): whose post, the post itself (its
/// screenshot and text) and the draft. `number` is how the answer names it ("Aprovo 2").
public struct ReplyItem: Identifiable {
    public enum Decision: String {
        case approved, discarded, changed
        public var label: String { switch self { case .approved: "Aprovada"; case .changed: "Mudada"; case .discarded: "Descartada" } }
    }
    public let number: Int
    public let who: String
    public let site: String?
    public let postText: String?
    public let postURL: URL?
    public let picture: Image?
    /// The video the post goes with (botd shares it in the chat): the card plays it.
    public var mediaFileId: String? = nil
    public let draft: String
    public let decision: Decision?
    public var id: Int { number }

    public init(number: Int, who: String, site: String? = nil, postText: String? = nil, postURL: URL? = nil, picture: Image? = nil, draft: String, decision: Decision? = nil) {
        self.number = number; self.who = who; self.site = site; self.postText = postText; self.postURL = postURL
        self.picture = picture; self.draft = draft; self.decision = decision
    }

    /// The site's address, for its logo: the name the Bot gave, else the post's link.
    public var domain: String? {
        let known = ["x": "x.com", "twitter": "x.com", "instagram": "instagram.com", "linkedin": "linkedin.com", "threads": "threads.net",
                     "facebook": "facebook.com", "reddit": "reddit.com", "youtube": "youtube.com", "tiktok": "tiktok.com", "bluesky": "bsky.app"]
        if let site = site?.lowercased(), let d = known[site] { return d }
        return postURL?.host()?.lowercased().replacingOccurrences(of: "www.", with: "")
    }

    /// A picture embedded by botd ("data:image/jpeg;base64,…"); nil for anything else. Decoded once:
    /// the chat redraws the card often.
    public static func image(dataURI: String?) -> Image? {
        guard let uri = dataURI, uri.hasPrefix("data:image/"), let comma = uri.firstIndex(of: ",") else { return nil }
        #if os(macOS)
        if let hit = pictures.object(forKey: uri as NSString) { return Image(nsImage: hit) }
        guard let data = Data(base64Encoded: String(uri[uri.index(after: comma)...])), let img = NSImage(data: data) else { return nil }
        pictures.setObject(img, forKey: uri as NSString)
        return Image(nsImage: img)
        #else
        if let hit = pictures.object(forKey: uri as NSString) { return Image(uiImage: hit) }
        guard let data = Data(base64Encoded: String(uri[uri.index(after: comma)...])), let img = UIImage(data: data) else { return nil }
        pictures.setObject(img, forKey: uri as NSString)
        return Image(uiImage: img)
        #endif
    }
    #if os(macOS)
    nonisolated(unsafe) private static let pictures = NSCache<NSString, NSImage>()
    #else
    nonisolated(unsafe) private static let pictures = NSCache<NSString, UIImage>()
    #endif
}

/// Replies to approve one by one, each with the post it answers (Alex, 20/10: Theo listed them as
/// text, and you had to open each post to judge). Each answer goes as your message at once; the card
/// remembers it (Aprovada, Mudada, Descartada) and that reply's buttons go away.
public struct RepliesCard<Logo: View>: View {
    let title: String
    let items: [ReplyItem]
    let onApprove: (ReplyItem) -> Void
    let onChange: (ReplyItem, String) -> Void
    let onDiscard: (ReplyItem) -> Void
    let onApproveAll: () -> Void
    let logo: (String) -> Logo
    /// Opens a reply's video (its file id).
    var onMedia: ((String) -> Void)? = nil
    public func playing(_ f: @escaping (String) -> Void) -> Self { var c = self; c.onMedia = f; return c }

    public init(title: String, items: [ReplyItem], onApprove: @escaping (ReplyItem) -> Void, onChange: @escaping (ReplyItem, String) -> Void,
                onDiscard: @escaping (ReplyItem) -> Void, onApproveAll: @escaping () -> Void, @ViewBuilder logo: @escaping (String) -> Logo) {
        self.title = title; self.items = items; self.onApprove = onApprove; self.onChange = onChange
        self.onDiscard = onDiscard; self.onApproveAll = onApproveAll; self.logo = logo
    }

    private var pending: Int { items.filter { $0.decision == nil }.count }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            HStack(spacing: Space.xs) {
                Image(systemName: "text.bubble").foregroundStyle(Color.textMuted)
                Text(title).textStyle(.callout).fontWeight(.medium).foregroundStyle(Color.text)
                Spacer()
                Text(pending == 0 ? "Tudo respondido" : pending == 1 ? "1 para aprovar" : "\(pending) para aprovar")
                    .textStyle(.caption).foregroundStyle(Color.textSubtle)
            }
            ForEach(items) { item in
                ReplyBlock(item: item, onApprove: onApprove, onChange: onChange, onDiscard: onDiscard, logo: logo, onMedia: onMedia)
            }
            if pending >= 2 {
                Button { onApproveAll() } label: { Label("Aprovar todas", systemImage: "checkmark.circle") }
                    .buttonStyle(BotButtonStyle(.secondary))
                    .help("Aprova as \(pending) respostas que faltam, como estão")
            }
        }
        .padding(Space.md)
        .frame(maxWidth: 560, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.surface2))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg).stroke(Color.border, lineWidth: 1))
    }
}

private struct ReplyBlock<Logo: View>: View {
    let item: ReplyItem
    let onApprove: (ReplyItem) -> Void
    let onChange: (ReplyItem, String) -> Void
    let onDiscard: (ReplyItem) -> Void
    let logo: (String) -> Logo
    var onMedia: ((String) -> Void)? = nil
    @State private var expanded = false
    @State private var editing = false
    @State private var text = ""
    @State private var zoomed = false
    @Environment(\.accentColors) private var accent

    private var playBadge: some View {
        Image(systemName: "play.fill").font(.system(size: 20, weight: .bold)).foregroundStyle(.white)
            .frame(width: 52, height: 52).background(Circle().fill(.black.opacity(0.5)))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            header
            // A video without a picture of it: a button that plays it.
            if item.picture == nil, let v = item.mediaFileId, let onMedia {
                Button { onMedia(v) } label: { Label("Ver o vídeo", systemImage: "play.rectangle.fill") }
                    .buttonStyle(BotButtonStyle(.secondary, size: .sm))
            }
            if let picture = item.picture {
                // The post as it looks on the site; a tap shows it big. With a video, a tap plays it
                // (Alex, 23/10: "isso é um vídeo, mas eu não consigo ver").
                Button { if let v = item.mediaFileId, let onMedia { onMedia(v) } else { zoomed = true } } label: {
                    picture.resizable().interpolation(.high).aspectRatio(contentMode: .fit)
                        .frame(maxHeight: 300)
                        .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
                        .overlay { if item.mediaFileId != nil { playBadge } }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Ver o post maior")
                .accessibilityLabel("Post de \(item.who). Ver maior")
            }
            // With the screenshot the text is a second look (2 lines); alone it's the post (3).
            if let post = item.postText, !post.isEmpty { quote(post, lines: item.picture == nil ? 3 : 2) }
            draftBox
            actions
        }
        .padding(Space.sm + Space.xxs)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.bg))
        .opacity(item.decision == .discarded ? 0.6 : 1)
        .sheet(isPresented: $zoomed) { zoom }
    }

    private var header: some View {
        HStack(spacing: Space.xs) {
            if let domain = item.domain { logo(domain) }
            if let url = item.postURL {
                Link(destination: url) { Text(item.who).textStyle(.callout).foregroundStyle(accent.ink) }
                    .help("Abrir o post")
            } else {
                Text(item.who).textStyle(.callout).foregroundStyle(Color.text)
            }
            Spacer(minLength: Space.xs)
            Text("\(item.number)").textStyle(.caption).foregroundStyle(Color.textSubtle)
                .frame(minWidth: 20, minHeight: 20).background(Circle().fill(Color.surface2))
                .accessibilityLabel("Resposta \(item.number)")
        }
    }

    private func quote(_ post: String, lines: Int) -> some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            Text(post).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(expanded ? nil : lines)
                .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                .padding(.leading, Space.sm)
                .overlay(alignment: .leading) { RoundedRectangle(cornerRadius: 1.5).fill(Color.border).frame(width: 3) }
            if post.count > lines * 60 {
                Button(expanded ? "Mostrar menos" : "Mostrar tudo") { withAnimation(.easeOut(duration: Motion.fast)) { expanded.toggle() } }
                    .buttonStyle(.plain).textStyle(.caption).foregroundStyle(accent.ink).padding(.leading, Space.sm)
            }
        }
    }

    @ViewBuilder private var draftBox: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            Text(editing ? "Sua versão" : "Resposta").textStyle(.caption).foregroundStyle(Color.textSubtle)
            if editing {
                TextBox("Sua versão da resposta", text: $text, minHeight: 90, accessibilityLabel: "Nova versão da resposta \(item.number)")
            } else {
                Text(item.draft).textStyle(.body).foregroundStyle(Color.text).textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(Space.sm).frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: Radius.sm).fill(accent.fill.opacity(0.10)))
                    .overlay(RoundedRectangle(cornerRadius: Radius.sm).stroke(accent.fill.opacity(0.35), lineWidth: 1))
            }
        }
    }

    @ViewBuilder private var actions: some View {
        if let decision = item.decision {
            switch decision {
            case .approved: Label(decision.label, systemImage: "checkmark.circle.fill").textStyle(.small).foregroundStyle(Color.success)
            case .changed: Label(decision.label, systemImage: "pencil.circle.fill").textStyle(.small).foregroundStyle(Color.success)
            case .discarded: Label(decision.label, systemImage: "xmark.circle").textStyle(.small).foregroundStyle(Color.textSubtle)
            }
        } else if editing {
            HStack(spacing: Space.xs) {
                Button("Enviar") { editing = false; onChange(item, text.trimmingCharacters(in: .whitespacesAndNewlines)) }
                    .buttonStyle(BotButtonStyle(.primary))
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                Button("Cancelar") { editing = false }.buttonStyle(BotButtonStyle(.ghost))
            }
        } else {
            HStack(spacing: Space.xs) {
                Button("Aprovar") { onApprove(item) }.buttonStyle(BotButtonStyle(.primary))
                Button("Mudar") { text = item.draft; editing = true }.buttonStyle(BotButtonStyle(.secondary))
                Button("Descartar") { onDiscard(item) }.buttonStyle(BotButtonStyle(.ghost))
            }
        }
    }

    private var zoom: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack {
                Text("Post de \(item.who)").textStyle(.title).foregroundStyle(Color.text)
                Spacer()
                if let url = item.postURL { Link("Abrir no site", destination: url).textStyle(.callout) }
                Button("Fechar") { zoomed = false }.buttonStyle(BotButtonStyle(.ghost, size: .sm)).keyboardShortcut(.cancelAction)
            }
            ScrollView {
                item.picture?.resizable().interpolation(.high).aspectRatio(contentMode: .fit)
                    .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
            }
        }
        .padding(Space.lg)
        #if os(macOS)
        .frame(width: 640, height: 760)
        #endif
        .background(Color.bg)
    }
}
