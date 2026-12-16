// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import Quartz
import BotKitUI

/// A chat's file seen inside the window (AppModel.open): the window darkens, the file in the middle (a photo,
/// a video, a PDF, a page, a sheet: whatever Quick Look shows), ‹ › or the arrow keys to the chat's other files,
/// Esc or a click outside closes. The system's Quick Look panel floated as a window of its own, "por fora"
/// (Alex, 23/10).
struct FileViewer: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if let url = model.lookURL {
            let items = model.lookItems.isEmpty ? [url] : model.lookItems
            let i = items.firstIndex(of: url) ?? 0
            ZStack {
                Color.black.opacity(0.86).ignoresSafeArea().onTapGesture { close() }.accessibilityHidden(true)
                VStack(spacing: Space.md) {
                    HStack(spacing: Space.sm) {
                        Text(url.lastPathComponent).textStyle(.body).fontWeight(.semibold).foregroundStyle(.white).lineLimit(1).truncationMode(.middle)
                        if items.count > 1 { Text("\(i + 1) de \(items.count)").textStyle(.small).foregroundStyle(.white.opacity(0.6)) }
                        Spacer()
                        ShareLink(item: url) { Image(systemName: "square.and.arrow.up") }.buttonStyle(ViewerButton()).help("Compartilhar")
                        Button { Platform.open(url) } label: { Image(systemName: "arrow.up.forward.app") }.buttonStyle(ViewerButton()).help("Abrir no app padrão")
                        Button { close() } label: { Image(systemName: "xmark") }.buttonStyle(ViewerButton())
                            .keyboardShortcut(.cancelAction).help("Fechar (Esc)")
                    }
                    HStack(spacing: Space.md) {
                        Button { go(items, i - 1) } label: { Image(systemName: "chevron.left") }.buttonStyle(ViewerButton(big: true))
                            .keyboardShortcut(.leftArrow, modifiers: []).disabled(i == 0)
                            .help("Arquivo anterior (←)").accessibilityLabel("Arquivo anterior").accessibilityHidden(items.count < 2).opacity(items.count > 1 ? 1 : 0)
                        QuickLookView(url: url)
                            .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                        Button { go(items, i + 1) } label: { Image(systemName: "chevron.right") }.buttonStyle(ViewerButton(big: true))
                            .keyboardShortcut(.rightArrow, modifiers: []).disabled(i >= items.count - 1)
                            .help("Arquivo seguinte (→)").accessibilityLabel("Arquivo seguinte").accessibilityHidden(items.count < 2).opacity(items.count > 1 ? 1 : 0)
                    }
                }
                .padding(Space.xl)
            }
            .dialogModal()
            .transition(.opacity)
        }
    }

    private func go(_ items: [URL], _ j: Int) { if items.indices.contains(j) { model.lookURL = items[j] } }
    private func close() { withAnimation(.easeOut(duration: Motion.fast)) { model.lookURL = nil } }
}

private struct ViewerButton: ButtonStyle {
    var big = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: big ? 18 : 14, weight: .semibold)).foregroundStyle(.white)
            .frame(width: big ? 44 : 32, height: big ? 44 : 32)
            .background(Circle().fill(.white.opacity(configuration.isPressed ? 0.25 : 0.14)))
            .contentShape(Circle())
    }
}

/// The system's own preview of any file (images, video with its controls, PDF, Office, Pages…), in the window.
private struct QuickLookView: NSViewRepresentable {
    let url: URL
    func makeNSView(context: Context) -> QLPreviewView {
        let v = QLPreviewView(frame: .zero, style: .normal)!
        v.autostarts = true
        v.previewItem = url as NSURL
        return v
    }
    func updateNSView(_ v: QLPreviewView, context: Context) {
        if (v.previewItem as? NSURL) as URL? != url { v.previewItem = url as NSURL }
    }
    static func dismantleNSView(_ v: QLPreviewView, coordinator: ()) { v.close() }
}
