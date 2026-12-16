// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI
import PDFKit
import QuickLookThumbnailing
#if os(macOS)
import AppKit
typealias PlatformImage = NSImage
#else
import UIKit
typealias PlatformImage = UIImage
#endif

/// An image in the chat (a Bot's screenshot, a photo you sent), shown in the conversation itself
/// like the original does, not as a file card. Click or tap opens it full size. While it loads,
/// a quiet placeholder of the same shape; if it can't be shown, the file card instead.
struct ChatImage: View {
    @Environment(AppModel.self) private var model
    let file: FileRow
    @State private var image: PlatformImage?
    @State private var failed = false
    /// Pictures already loaded once: a chat you reopen shows them at once (and they slide in with
    /// their message) instead of a grey box first. Capped by decoded bytes, so a chat full of photos
    /// lets the oldest go instead of growing without end.
    @MainActor static let cache: NSCache<NSString, PlatformImage> = {
        let c = NSCache<NSString, PlatformImage>()
        #if os(iOS)
        c.totalCostLimit = 64 << 20
        #else
        c.totalCostLimit = 160 << 20
        #endif
        return c
    }()

    /// Keeps a picture from `ChatThumbnail.load` in the cache, costed by its decoded size.
    @MainActor static func remember(_ image: PlatformImage, for id: String, cost: Int) {
        cache.setObject(image, forKey: id as NSString, cost: cost)
    }

    init(file: FileRow) {
        self.file = file
        _image = State(initialValue: MainActor.assumeIsolated { Self.cache.object(forKey: file.id as NSString) })
    }

    static func shows(_ f: FileRow) -> Bool { f.mime.hasPrefix("image/") && !f.mime.contains("svg") }

    #if os(iOS)
    static let box = CGSize(width: 260, height: 340)
    #else
    static let box = CGSize(width: 380, height: 320)
    #endif

    static func fitted(_ size: CGSize, in box: CGSize) -> CGSize {
        guard size.width > 0, size.height > 0 else { return box }
        let k = min(box.width / size.width, box.height / size.height, 1)
        return CGSize(width: max(60, size.width * k), height: max(60, size.height * k))
    }

    var body: some View {
        Group {
            if let image {
                Button(action: open) {
                    // Its own size inside 380 × 320 (a tall screenshot is narrow), so the rounded corners
                    // and the edge hug the picture instead of an empty box beside it.
                    let fit = Self.fitted(image.size, in: Self.box)
                    picture(image)
                        .resizable().aspectRatio(contentMode: .fit)
                        .frame(width: fit.width, height: fit.height)
                        .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .help(file.name)
                .accessibilityLabel("Imagem: \(file.name). Abrir")
                .transition(.opacity)
            } else if failed {
                FileCard(name: file.name, sizeBytes: file.sizeBytes, onOpen: open)
            } else {
                RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface)
                    .frame(width: 320, height: 200)
                    .overlay(ProgressView().controlSize(.small))
            }
        }
        .animation(.easeOut(duration: 0.25), value: image != nil)
        .task(id: file.id) { if image == nil { await load() } }
    }

    private func picture(_ i: PlatformImage) -> Image {
        #if os(macOS)
        Image(nsImage: i)
        #else
        Image(uiImage: i)
        #endif
    }

    private func open() {
        #if os(macOS)
        model.open(file)
        #else
        model.preview(file)
        #endif
    }

    private func load() async {
        #if os(macOS)
        let path: String? = file.localPath
        #else
        let path = await model.localCopy(file)?.path
        #endif
        if let path, let loaded = await ChatThumbnail.load(path) {
            Self.remember(loaded.image, for: file.id, cost: loaded.cost); image = loaded.image
        } else { failed = true }
    }
}

/// A document in the chat (a PDF, a page, a sheet, slides, text…): its first page, like a picture, with
/// the name, type and size under it. PDFs say their page count. Click or tap opens it. If no picture of
/// it can be made, the file card instead. Every file in the chat should show what it is, not a grey
/// icon (Alex, 22/10: "tudo que fosse enviado no chat tivesse preview").
struct ChatDocument: View {
    @Environment(AppModel.self) private var model
    let file: FileRow
    @State private var thumb: PlatformImage?
    @State private var pages = 0
    @State private var failed = false
    @MainActor static let cache = NSCache<NSString, PlatformImage>()
    @MainActor static var pageCounts: [String: Int] = [:]

    static func shows(_ f: FileRow) -> Bool { isPDF(f) || (previewable.contains(ext(f)) && f.sizeBytes <= 20_000_000) }
    private static func isPDF(_ f: FileRow) -> Bool { f.mime == "application/pdf" || ext(f) == "pdf" }
    private static func ext(_ f: FileRow) -> String { (f.name as NSString).pathExtension.lowercased() }
    /// What Quick Look draws a first page of.
    private static let previewable: Set<String> = ["html", "htm", "svg", "txt", "md", "markdown", "csv", "json", "rtf",
        "doc", "docx", "xls", "xlsx", "ppt", "pptx", "pages", "numbers", "key", "odt", "ods", "odp"]

    var body: some View {
        let version = model.version(of: file)
        Group {
            if failed {
                FileCard(name: file.name, sizeBytes: file.sizeBytes, version: version, onOpen: open)
            } else {
                Button(action: open) {
                    VStack(alignment: .leading, spacing: 0) {
                        ZStack {
                            Color.white
                            if let thumb {
                                // A tall page (a long HTML, a one-page PDF of a whole site) filled the card as a thin strip
                                // between white bands: its top, the card's width, instead (Alex, 22/10).
                                if thumb.size.height / max(thumb.size.width, 1) > 1.35 {
                                    picture(thumb).resizable().aspectRatio(contentMode: .fill).frame(width: 240, height: 300, alignment: .top).clipped().transition(.opacity)
                                } else {
                                    picture(thumb).resizable().aspectRatio(contentMode: .fit).transition(.opacity)
                                }
                            } else {
                                ProgressView().controlSize(.small)
                            }
                        }
                        .frame(width: 240, height: 300)
                        .clipped()
                        Divider()
                        VStack(alignment: .leading, spacing: 1) {
                            Text((file.name as NSString).deletingPathExtension).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                            Text([version > 1 ? "Versão \(version)" : nil, Self.ext(file).uppercased(), pages > 0 ? (pages == 1 ? "1 página" : "\(pages) páginas") : nil,
                                  ByteCountFormatter.string(fromByteCount: Int64(file.sizeBytes), countStyle: .file)].compactMap { $0 }.joined(separator: " · "))
                                .textStyle(.small).foregroundStyle(Color.textMuted)
                        }
                        .padding(Space.sm)
                        .frame(width: 240, alignment: .leading)
                        .background(Color.surface2)
                    }
                    // The card is the picture's width: on the iPhone the row stretched its border across the
                    // screen, a black band beside the page (Alex, 22/10).
                    .frame(width: 240)
                    .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .fixedSize()
                .help(file.name)
                .accessibilityLabel("\(Self.ext(file).uppercased()): \(file.name)\(pages > 0 ? ", \(pages) páginas" : ""). Abrir")
            }
        }
        .animation(.easeOut(duration: 0.25), value: thumb != nil)
        .task(id: file.id) { if thumb == nil { await load() } }
    }

    private func picture(_ i: PlatformImage) -> Image {
        #if os(macOS)
        Image(nsImage: i)
        #else
        Image(uiImage: i)
        #endif
    }

    private func open() {
        #if os(macOS)
        model.open(file)
        #else
        model.preview(file)
        #endif
    }

    private func load() async {
        // Already made: stop here (it went on and made the picture again, every time the chat opened).
        if let hit = Self.cache.object(forKey: file.id as NSString) { thumb = hit; pages = Self.pageCounts[file.id] ?? pages; return }
        #if os(macOS)
        let url: URL? = URL(fileURLWithPath: file.localPath)
        #else
        let url = await model.localCopy(file)
        #endif
        guard let url else { failed = true; return }
        let result: (PlatformImage?, Int)
        if Self.isPDF(file) {
            result = await Task.detached { () -> (PlatformImage?, Int) in
                guard let doc = PDFDocument(url: url), let page = doc.page(at: 0) else { return (nil, 0) }
                // As tall as the page is, so a long page keeps its width (the card shows its top).
                let b = page.bounds(for: .cropBox), ratio = b.width > 0 ? b.height / b.width : 1.25
                return (page.thumbnail(of: CGSize(width: 480, height: min(480 * max(ratio, 1.25), 4800)), for: .cropBox), doc.pageCount)
            }.value
        } else {
            // Only a real picture of the first page: the file's icon would be the grey card again.
            let request = QLThumbnailGenerator.Request(fileAt: url, size: CGSize(width: 240, height: 1200), scale: 2, representationTypes: .thumbnail)
            let rep = try? await QLThumbnailGenerator.shared.generateBestRepresentation(for: request)
            #if os(macOS)
            result = (rep?.nsImage, 0)
            #else
            result = (rep?.uiImage, 0)
            #endif
        }
        pages = result.1
        Self.pageCounts[file.id] = result.1
        if let image = result.0 { Self.cache.setObject(image, forKey: file.id as NSString); thumb = image } else { failed = true }
    }
}

import AVKit

/// A video in the chat (a Bot's preview.mp4, a clip you sent): its first frame with a play button,
/// and it plays right there, like the original. If it can't load, the file card instead.
struct ChatVideo: View {
    @Environment(AppModel.self) private var model
    let file: FileRow
    /// Each video's first frame, kept: opening a chat decoded every video in it again, each time (Alex, 22/10:
    /// switching chats went to 70–80% of the CPU).
    @MainActor static let frames = NSCache<NSString, PlatformImage>()
    @State private var player: AVPlayer?
    @State private var thumb: PlatformImage?
    @State private var playing = false
    @State private var failed = false

    static func shows(_ f: FileRow) -> Bool {
        f.mime.hasPrefix("video/") || ["mp4", "mov", "m4v"].contains((f.name as NSString).pathExtension.lowercased())
    }

    var body: some View {
        Group {
            if failed {
                FileCard(name: file.name, sizeBytes: file.sizeBytes, onOpen: open)
            } else {
                ZStack {
                    Color.black
                    if playing, let player {
                        VideoPlayer(player: player)
                    } else {
                        if let thumb { picture(thumb).resizable().aspectRatio(contentMode: .fill) }
                        else { ProgressView().controlSize(.small).tint(.white) }
                        Button { play() } label: {
                            Image(systemName: "play.fill").font(.system(size: 22, weight: .bold)).foregroundStyle(.white)
                                .frame(width: 56, height: 56).background(Circle().fill(.black.opacity(0.45)))
                        }
                        .buttonStyle(.plain)
                        .disabled(thumb == nil)
                        .accessibilityLabel("Reproduzir \(file.name)")
                    }
                }
                .frame(width: 300, height: 190)
                .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
            }
        }
        .task(id: file.id) { if thumb == nil { await load() } }
        .onDisappear { player?.pause() }
    }

    private func picture(_ i: PlatformImage) -> Image {
        #if os(macOS)
        Image(nsImage: i)
        #else
        Image(uiImage: i)
        #endif
    }

    private func open() {
        #if os(macOS)
        model.open(file)
        #else
        model.preview(file)
        #endif
    }

    /// The player only when you press play: it used to be made for every video as soon as the chat opened.
    private func play() {
        Task {
            if player == nil, let url = await videoURL() { player = AVPlayer(url: url) }
            await player?.seek(to: .zero); player?.play(); playing = true
        }
    }

    private func videoURL() async -> URL? {
        #if os(macOS)
        return FileManager.default.fileExists(atPath: file.localPath) ? URL(fileURLWithPath: file.localPath) : nil
        #else
        return await model.localCopy(file)
        #endif
    }

    private func load() async {
        if let hit = Self.frames.object(forKey: file.id as NSString) { thumb = hit; return }
        guard let url = await videoURL() else { failed = true; return }
        let asset = AVURLAsset(url: url)
        let gen = AVAssetImageGenerator(asset: asset)
        gen.appliesPreferredTrackTransform = true
        gen.maximumSize = CGSize(width: 900, height: 900)
        if let (cg, _) = try? await gen.image(at: .zero) {
            #if os(macOS)
            thumb = NSImage(cgImage: cg, size: .zero)
            #else
            thumb = UIImage(cgImage: cg)
            #endif
            if let thumb { Self.frames.setObject(thumb, forKey: file.id as NSString) }
        }
    }
}

/// Photos and videos sent one after another by the same author: one album, like WhatsApp (Alex, 22/10:
/// a Bot's five screenshots were five messages down the chat). Up to four squares, "+N" on the last; a
/// tap opens that one (on the iPhone, in the gallery with all the others beside it).
struct MediaAlbum: View {
    @Environment(AppModel.self) private var model
    let files: [FileRow]
    #if os(iOS)
    private let side: CGFloat = 128
    #else
    private let side: CGFloat = 150
    #endif

    var body: some View {
        let shown = Array(files.prefix(4))
        LazyVGrid(columns: [GridItem(.fixed(side), spacing: 3), GridItem(.fixed(side), spacing: 3)], spacing: 3) {
            ForEach(Array(shown.enumerated()), id: \.element.id) { i, f in
                Button { open(f) } label: {
                    AlbumCell(file: f, side: side)
                        .overlay {
                            if i == 3, files.count > 4 {
                                ZStack { Color.black.opacity(0.5); Text("+\(files.count - 4)").scaledFont(size: 30, weight: .semibold).foregroundStyle(.white) }
                            }
                        }
                }
                .buttonStyle(.plain)
                .accessibilityLabel(i == 3 && files.count > 4 ? "Mais \(files.count - 3) fotos e vídeos. Abrir" : "\(f.name). Abrir")
            }
        }
        .frame(width: side * 2 + 3)
        .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
    }

    private func open(_ f: FileRow) {
        #if os(macOS)
        model.open(f)
        #else
        model.preview(f)
        #endif
    }
}

/// One square of an album: the picture (or the video's first frame, with ▶) filling it.
struct AlbumCell: View {
    @Environment(AppModel.self) private var model
    let file: FileRow
    let side: CGFloat
    @State private var image: PlatformImage?

    var body: some View {
        Color.surface2
            .frame(width: side, height: side)
            .overlay {
                if let image { picture(image).resizable().scaledToFill().frame(width: side, height: side).clipped() }
                else { ProgressView().controlSize(.small) }
            }
            .overlay {
                if ChatVideo.shows(file) {
                    Image(systemName: "play.fill").font(.system(size: 16, weight: .bold)).foregroundStyle(.white)
                        .frame(width: 38, height: 38).background(Circle().fill(.black.opacity(0.45)))
                }
            }
            .clipped()
            .task(id: file.id) { if image == nil { await load() } }
    }

    private func picture(_ i: PlatformImage) -> Image {
        #if os(macOS)
        Image(nsImage: i)
        #else
        Image(uiImage: i)
        #endif
    }

    private func load() async {
        let video = ChatVideo.shows(file)
        if let hit = (video ? ChatVideo.frames : ChatImage.cache).object(forKey: file.id as NSString) { image = hit; return }
        #if os(macOS)
        let url: URL? = FileManager.default.fileExists(atPath: file.localPath) ? URL(fileURLWithPath: file.localPath) : nil
        #else
        let url = await model.localCopy(file)
        #endif
        guard let url else { return }
        if video {
            let gen = AVAssetImageGenerator(asset: AVURLAsset(url: url))
            gen.appliesPreferredTrackTransform = true
            gen.maximumSize = CGSize(width: 600, height: 600)
            guard let (cg, _) = try? await gen.image(at: .zero) else { return }
            #if os(macOS)
            let frame = NSImage(cgImage: cg, size: .zero)
            #else
            let frame = UIImage(cgImage: cg)
            #endif
            ChatVideo.frames.setObject(frame, forKey: file.id as NSString)
            image = frame
        } else if let loaded = await ChatThumbnail.load(url.path) {
            ChatImage.remember(loaded.image, for: file.id, cost: loaded.cost)
            image = loaded.image
        }
    }
}

/// A preview to approve (botd show_preview, Alex 01/11): the pieces numbered in a grid, like Grok Bot's carousel,
/// the caption under it and, on the Mac, Baixar to keep them all. The question's buttons come right after it.
struct PreviewGallery: View {
    @Environment(AppModel.self) private var model
    let title: String
    let files: [FileRow]
    let caption: String?
    @State private var expanded = false
    #if os(iOS)
    private let side: CGFloat = 100
    #else
    private let side: CGFloat = 116
    #endif

    var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack {
                Text(title).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textSubtle)
                Spacer(minLength: Space.sm)
                #if os(macOS)
                Button("Baixar") { save() }
                    .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                    .accessibilityHint("Salva as \(files.count) peças numa pasta em Downloads")
                #endif
            }
            LazyVGrid(columns: Array(repeating: GridItem(.fixed(side), spacing: 3), count: min(3, max(files.count, 1))), spacing: 3) {
                ForEach(Array(files.enumerated()), id: \.element.id) { i, f in
                    Button { open(f) } label: {
                        AlbumCell(file: f, side: side)
                            .overlay(alignment: .topLeading) {
                                Text("\(i + 1)").scaledFont(size: 11, weight: .semibold).monospacedDigit().foregroundStyle(.white)
                                    .padding(.horizontal, 6).padding(.vertical, 2)
                                    .background(Capsule().fill(.black.opacity(0.55))).padding(5)
                            }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Peça \(i + 1) de \(files.count): \(f.name). Abrir")
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
            if let caption, !caption.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    Text(caption).textStyle(.small).foregroundStyle(Color.text).lineLimit(expanded ? nil : 4).textSelection(.enabled)
                    if caption.count > 180 {
                        Button(expanded ? "Ver menos" : "Ver mais") { withAnimation(.easeOut(duration: Motion.fast)) { expanded.toggle() } }
                            .buttonStyle(.plain).textStyle(.small).foregroundStyle(Color.textSubtle)
                    }
                }
                .frame(maxWidth: side * 3 + 6, alignment: .leading)
            }
        }
    }

    private func open(_ f: FileRow) {
        #if os(macOS)
        model.open(f)
        #else
        model.preview(f)
        #endif
    }

    #if os(macOS)
    /// Into Downloads, in a folder named after the preview, numbered in order ("01 slide.png"), then shown in the Finder.
    private func save() {
        let fm = FileManager.default
        guard let downloads = fm.urls(for: .downloadsDirectory, in: .userDomainMask).first else { return }
        let name = title.replacingOccurrences(of: "/", with: "-")
        var folder = downloads.appendingPathComponent(name), n = 2
        while fm.fileExists(atPath: folder.path) { folder = downloads.appendingPathComponent("\(name) \(n)"); n += 1 }
        try? fm.createDirectory(at: folder, withIntermediateDirectories: true)
        for (i, f) in files.enumerated() where fm.fileExists(atPath: f.localPath) {
            try? fm.copyItem(at: URL(fileURLWithPath: f.localPath), to: folder.appendingPathComponent(String(format: "%02d %@", i + 1, f.name)))
        }
        NSWorkspace.shared.activateFileViewerSelecting([folder])
    }
    #endif
}
