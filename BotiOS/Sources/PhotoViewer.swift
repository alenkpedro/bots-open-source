// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AVKit
import PencilKit
import UniformTypeIdentifiers
import BotKitUI

/// A photo full screen, like Photos and WhatsApp: drag it down and it closes (the chat shows through
/// as it goes), pinch or double-tap to zoom, ✕ and share on top. Quick Look's own never closed by
/// dragging here (Alex, 20/10), so photos and videos open in this one (a video plays, and closes
/// by dragging down too, like WhatsApp's); other files stay in Quick Look.
struct PhotoViewer: View {
    let url: URL
    /// Sends a marked-up copy back to the chat (the ✏️ button); nil hides the button.
    var send: ((URL) -> Void)? = nil
    /// In the gallery, only the page on screen plays its video (the ones beside it are drawn too).
    var active = true
    /// In the gallery, the gallery's own drag pages and closes (one drag, by its direction): a drag of the
    /// photo's here took every swipe, and the next photo never came (Alex, 23/10). Zoomed in, it says so.
    var inGallery = false
    var zoomed: (Bool) -> Void = { _ in }
    let close: () -> Void
    @State private var drawing = false
    @Environment(\.verticalSizeClass) private var verticalSize
    /// Photos and videos open here; the rest in Quick Look.
    static func opens(_ url: URL) -> Bool {
        guard let t = UTType(filenameExtension: url.pathExtension) else { return false }
        return t.conforms(to: .image) || t.conforms(to: .movie) || t.conforms(to: .video)
    }
    private var isVideo: Bool { UTType(filenameExtension: url.pathExtension).map { $0.conforms(to: .movie) || $0.conforms(to: .video) } ?? false }
    @State private var player: AVPlayer?
    @State private var image: UIImage?
    @State private var drag: CGSize = .zero
    @State private var scale: CGFloat = 1
    @State private var lastScale: CGFloat = 1
    @State private var pan: CGSize = .zero
    @State private var lastPan: CGSize = .zero
    @State private var chrome = true
    /// The room the photo is fitted in (the viewer's own size), to keep a zoomed photo from being dragged out of it.
    @State private var box: CGSize = .zero
    /// The ✕ was tapped: the viewer fades out, then closes (it cut; review, 09/11).
    @State private var leaving = false

    /// 0…1 as the photo is dragged away: the black behind it fades with it.
    private var away: CGFloat { min(1, abs(drag.height) / 300) }

    var body: some View {
        ZStack {
            // In the gallery the black is the gallery's (it fades as you pull the photo down).
            Color.black.opacity(inGallery ? 0 : 1 - away * 0.85).ignoresSafeArea()
            if isVideo {
                // The player's own controls stay; a drag down anywhere outside them closes it.
                VideoPlayer(player: player)
                    .scaleEffect(1 - away * 0.25)
                    .offset(x: drag.width * 0.4, y: drag.height)
                    .simultaneousGesture(inGallery ? nil : dismissGesture)
                    .onAppear { player = AVPlayer(url: url); if active { player?.play() } }
                    .onChange(of: active) { _, on in if on { player?.play() } else { player?.pause() } }
                    .onDisappear { player?.pause() }
            } else if let image {
                Image(uiImage: image)
                    .resizable().scaledToFit()
                    .scaleEffect(scale * (1 - away * 0.25))
                    .offset(x: pan.width + drag.width * 0.4, y: pan.height + drag.height)
                    .gesture(scale > 1 ? panGesture : nil)
                    .simultaneousGesture(zoomGesture)
                    .simultaneousGesture(scale == 1 && !inGallery ? dismissGesture : nil)
                    .onChange(of: scale > 1) { _, z in zoomed(z) }
                    .onTapGesture(count: 2) { withAnimation(Motion.snappy) { if scale > 1 { reset() } else { scale = 2.5; lastScale = 2.5 } } }
                    .onTapGesture { withAnimation(.easeOut(duration: Motion.base)) { chrome.toggle() } }
                    .accessibilityLabel(url.lastPathComponent)
            } else {
                ProgressView().tint(.white)
            }
            if (chrome || isVideo) && away < 0.05 {
                VStack {
                    HStack {
                        // In the gallery, the gallery fades (its black is behind every page).
                        Button { if inGallery { close() } else { fadeOut() } } label: {
                            Image(systemName: "xmark").font(.system(size: 17, weight: .semibold)).foregroundStyle(.white)
                                .frame(width: 44, height: 44).background(Circle().fill(.white.opacity(0.15)))
                        }
                        .accessibilityLabel("Fechar")
                        Spacer()
                        // Draw, write or circle something on it and send it back, like Quick Look's markup.
                        if send != nil, image != nil, !isVideo {
                            Button { drawing = true } label: {
                                Image(systemName: "pencil").font(.system(size: 17, weight: .semibold)).foregroundStyle(.white)
                                    .frame(width: 44, height: 44).background(Circle().fill(.white.opacity(0.15)))
                            }
                            .accessibilityLabel("Desenhar na foto")
                        }
                        ShareLink(item: url) {
                            Image(systemName: "square.and.arrow.up").font(.system(size: 17, weight: .semibold)).foregroundStyle(.white)
                                .frame(width: 44, height: 44).background(Circle().fill(.white.opacity(0.15)))
                        }
                        .accessibilityLabel("Compartilhar")
                    }
                    .padding(.horizontal, Space.lg)
                    // Sideways the status bar goes and the top inset is 0: the buttons sat on the edge.
                    .padding(.top, verticalSize == .compact ? Space.sm : 0)
                    Spacer()
                }
                .transition(.opacity)
            }
        }
        .onGeometryChange(for: CGSize.self) { $0.size } action: { box = $0 }
        // Turned sideways while zoomed: the new box may leave the photo past an edge.
        .onChange(of: box) { if scale > 1 { settlePan() } }
        .opacity(leaving ? 0 : 1)
        .statusBarHidden(!chrome)
        // Sideways a landscape photo or video fills the screen (the gallery turns for its pages).
        .turnsWithPhone(inGallery ? nil : "viewer")
        // Its own window, outside the app's root: Reduzir movimento is asked here too.
        .calmMotion()
        .fullScreenCover(isPresented: $drawing) {
            if let image {
                MarkupView(image: image, name: url.deletingPathExtension().lastPathComponent) { drawn in
                    drawing = false
                    if let drawn { send?(drawn); close() }
                }
            }
        }
        .task { if !isVideo { image = await Task.detached { UIImage(contentsOfFile: url.path) }.value } }
    }

    private var dismissGesture: some Gesture {
        DragGesture(minimumDistance: 8)
            // Only up and down: sideways is the gallery's, to the next photo.
            .onChanged { v in if drag != .zero || abs(v.translation.height) > abs(v.translation.width) { drag = CGSize(width: 0, height: v.translation.height) } }
            .onEnded { v in
                let fast = abs(v.predictedEndTranslation.height) > 500
                if drag != .zero && (abs(v.translation.height) > 140 || fast) {
                    // One movement from the finger's speed to off the screen, and it closes when that ends
                    // (it stopped, started again from zero and closed on a timer; review, 09/11).
                    let out = Self.flingOut(v)
                    withAnimation(out.animation, completionCriteria: .logicallyComplete) { drag.height = out.to } completion: { close() }
                    Self.closeAnyway(after: 0.8, close)
                } else {
                    withAnimation(Motion.bouncy) { drag = .zero }
                }
            }
    }
    private var zoomGesture: some Gesture {
        MagnifyGesture()
            .onChanged { scale = max(1, min(6, lastScale * $0.magnification)) }
            .onEnded { _ in
                lastScale = scale
                if scale <= 1.01 { withAnimation(Motion.bouncy) { reset() } }
                else { settlePan() }   // zoomed out a little: what was in reach may not be any more
            }
    }
    private var panGesture: some Gesture {
        DragGesture()
            .onChanged { pan = CGSize(width: lastPan.width + $0.translation.width, height: lastPan.height + $0.translation.height) }
            .onEnded { _ in settlePan() }
    }
    private func reset() { scale = 1; lastScale = 1; pan = .zero; lastPan = .zero }

    private func fadeOut() {
        guard !leaving else { return }
        withAnimation(.easeOut(duration: Motion.base), completionCriteria: .logicallyComplete) { leaving = true } completion: { close() }
        Self.closeAnyway(after: Motion.base + 0.5, close)
    }

    /// Let go with the photo past an edge: it comes back until its edge meets the viewer's. It could be left
    /// off the screen, with nothing to pull it back by (review, 09/11).
    private func settlePan() {
        var inside = pan
        if let image, image.size.width > 0, image.size.height > 0, box.width > 0, box.height > 0 {
            let fit = min(box.width / image.size.width, box.height / image.size.height) * scale
            let mx = max(0, (image.size.width * fit - box.width) / 2), my = max(0, (image.size.height * fit - box.height) / 2)
            inside = CGSize(width: min(mx, max(-mx, pan.width)), height: min(my, max(-my, pan.height)))
        }
        if inside != pan { withAnimation(Motion.bouncy) { pan = inside } }
        lastPan = inside
    }

    /// SwiftUI's completion can be lost (an animation merged into another, the app put away half-way): the viewer had
    /// left the screen but stayed presented, invisible over the app, and no sheet or cover could open after it (Alex,
    /// 14/11: the name pill and "Continuar" did nothing until the app was closed). It closes anyway a moment after the
    /// animation should have ended; closing twice does nothing (QuickLookPresenter).
    static func closeAnyway(after seconds: Double, _ close: @escaping () -> Void) {
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { close() }
    }

    /// A photo let go far or fast enough to close: where it flies to, and the spring that takes it there starting
    /// at the finger's speed. A flick goes the way the finger was moving; a slow pull, the way it was pulled.
    static func flingOut(_ v: DragGesture.Value) -> (to: CGFloat, animation: Animation) {
        let flick = abs(v.predictedEndTranslation.height) > 500
        let down = flick ? v.velocity.height > 0 : v.translation.height > 0
        let to: CGFloat = down ? 1000 : -1000
        let distance = to - v.translation.height
        // The spring takes its speed as a share of the whole trip per second.
        let speed = abs(distance) > 1 ? v.velocity.height / distance : 0
        return (to, .interpolatingSpring(duration: 0.25, bounce: 0, initialVelocity: min(20, max(0, speed))))
    }
}

/// Drawing on a photo (PencilKit, with Apple's pen, marker and eraser): Enviar puts the photo with the
/// drawing back in the chat; Cancelar leaves it as it was.
struct MarkupView: View {
    let image: UIImage
    let name: String
    let done: (URL?) -> Void
    @State private var canvas = PKCanvasView()
    var body: some View {
        NavigationStack {
            GeometryReader { g in
                let fit = Self.fitted(image.size, in: g.size)
                ZStack {
                    Color.black.ignoresSafeArea()
                    Image(uiImage: image).resizable().scaledToFit().frame(width: fit.width, height: fit.height)
                    CanvasHost(canvas: canvas).frame(width: fit.width, height: fit.height)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .navigationTitle("Desenhar").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { done(nil) } }
                ToolbarItem(placement: .confirmationAction) { Button("Enviar") { done(render()) }.fontWeight(.semibold) }
            }
        }
    }
    /// The photo with the drawing on top, at the photo's own size.
    private func render() -> URL? {
        let size = image.size
        let shown = canvas.bounds.size
        guard shown.width > 0 else { return nil }
        let out = UIGraphicsImageRenderer(size: size).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
            canvas.drawing.image(from: CGRect(origin: .zero, size: shown), scale: size.width / shown.width).draw(in: CGRect(origin: .zero, size: size))
        }
        let url = FileManager.default.temporaryDirectory.appending(path: "Desenhos/\(name)-desenho.jpg")
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        return (try? out.jpegData(compressionQuality: 0.9)?.write(to: url)) != nil ? url : nil
    }
    static func fitted(_ s: CGSize, in box: CGSize) -> CGSize {
        guard s.width > 0, s.height > 0 else { return box }
        let k = min(box.width / s.width, box.height / s.height)
        return CGSize(width: s.width * k, height: s.height * k)
    }
}

/// PencilKit's canvas with the tool picker, red pen ready (to circle what matters).
private struct CanvasHost: UIViewRepresentable {
    let canvas: PKCanvasView
    let picker = PKToolPicker()
    func makeUIView(context: Context) -> PKCanvasView {
        canvas.backgroundColor = .clear
        canvas.isOpaque = false
        canvas.drawingPolicy = .anyInput
        canvas.tool = PKInkingTool(.pen, color: .systemRed, width: 6)
        picker.setVisible(true, forFirstResponder: canvas)
        picker.addObserver(canvas)
        DispatchQueue.main.async { canvas.becomeFirstResponder() }
        return canvas
    }
    func updateUIView(_ v: PKCanvasView, context: Context) {}
}
