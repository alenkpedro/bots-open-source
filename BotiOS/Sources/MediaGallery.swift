// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// The photos and videos of a conversation, side by side: the one you tapped opens, and you swipe to the
/// others like in WhatsApp (Alex, 22/10: "não consigo passar as fotos pro lado"). Each page is the usual
/// viewer (zoom, draw on it, share), its file fetched when you reach it. One drag does both: sideways it
/// goes to the next or previous one, down (or up) it closes; a TabView's paging lost every swipe to the
/// viewer's own drag (23/10).
struct MediaGallery: View {
    @Environment(AppModel.self) private var model
    let files: [FileRow]
    @State var index: Int
    var send: ((URL) -> Void)? = nil
    let close: () -> Void
    @State private var drag: CGSize = .zero
    @State private var axis: Axis?
    @State private var zoomed = false
    /// A page's ✕ was tapped: the gallery fades out, then closes (it cut; review, 09/11).
    @State private var leaving = false

    var body: some View {
        GeometryReader { g in
            let w = g.size.width
            ZStack {
                ForEach(Array(files.enumerated()), id: \.element.id) { i, f in
                    if abs(i - index) <= 1 {
                        GalleryPage(file: f, active: i == index, send: send, close: fadeOut, zoomed: { if i == index { zoomed = $0 } })
                            .frame(width: w, height: g.size.height)
                            .scaleEffect(i == index ? 1 - min(1, abs(drag.height) / 300) * 0.25 : 1)
                            // The drag holds one direction only (set when it starts), so letting go doesn't snap it back.
                            .offset(x: CGFloat(i - index) * w + drag.width, y: i == index ? drag.height : 0)
                    }
                }
            }
            .contentShape(Rectangle())
            .gesture(zoomed ? nil : swipe(width: w))
        }
        // Inside the safe area: the close and share buttons sat under the clock and the island (Alex, 23/10);
        // each page's black still covers the whole screen.
        .background(Color.black.opacity(1 - min(1, abs(drag.height) / 300) * 0.85).ignoresSafeArea())
        .overlay(alignment: .bottom) {
            if files.count > 1, drag == .zero {
                Text("\(index + 1) de \(files.count)").textStyle(.small).foregroundStyle(.white.opacity(0.85))
                    .padding(.horizontal, Space.md).padding(.vertical, Space.xs)
                    .background(Capsule().fill(.black.opacity(0.45)))
                    .padding(.bottom, Space.lg)
                    .allowsHitTesting(false)
            }
        }
        .opacity(leaving ? 0 : 1)
        // Its own window, outside the app's root: Reduzir movimento is asked here too.
        .calmMotion()
        .turnsWithPhone("gallery")
    }

    private func fadeOut() {
        guard !leaving else { return }
        withAnimation(.easeOut(duration: Motion.base), completionCriteria: .logicallyComplete) { leaving = true } completion: { close() }
        PhotoViewer.closeAnyway(after: Motion.base + 0.5, close)
    }

    private func swipe(width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 10)
            .onChanged { v in
                if axis == nil { axis = abs(v.translation.width) > abs(v.translation.height) ? .horizontal : .vertical }
                var t = axis == .horizontal ? CGSize(width: v.translation.width, height: 0) : CGSize(width: 0, height: v.translation.height)
                // At the ends, the edge gives a little instead of an empty page.
                if axis == .horizontal, (index == 0 && t.width > 0) || (index == files.count - 1 && t.width < 0) { t.width /= 3 }
                drag = t
            }
            .onEnded { v in
                defer { axis = nil }
                if axis == .vertical {
                    if abs(v.translation.height) > 140 || abs(v.predictedEndTranslation.height) > 500 {
                        // As in the viewer: it leaves at the finger's speed and closes when it is out (PhotoViewer.flingOut).
                        let out = PhotoViewer.flingOut(v)
                        withAnimation(out.animation, completionCriteria: .logicallyComplete) { drag.height = out.to } completion: { close() }
                        PhotoViewer.closeAnyway(after: 0.8, close)
                    } else { withAnimation(Motion.bouncy) { drag = .zero } }
                    return
                }
                let go = v.predictedEndTranslation.width < -width / 3 ? 1 : v.predictedEndTranslation.width > width / 3 ? -1 : 0
                withAnimation(Motion.bouncy) {
                    index = min(max(index + go, 0), files.count - 1)
                    drag = .zero
                }
            }
    }
}

private struct GalleryPage: View {
    @Environment(AppModel.self) private var model
    let file: FileRow
    let active: Bool
    let send: ((URL) -> Void)?
    let close: () -> Void
    let zoomed: (Bool) -> Void
    @State private var url: URL?

    var body: some View {
        Group {
            if let url { PhotoViewer(url: url, send: send, active: active, inGallery: true, zoomed: zoomed, close: close) }
            else { ProgressView().tint(.white).frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .task(id: file.id) { if url == nil { url = await model.localCopy(file) } }
    }
}
