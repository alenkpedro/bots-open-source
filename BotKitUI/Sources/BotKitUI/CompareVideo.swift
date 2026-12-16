// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AVKit
import AVFoundation

/// The Hoje/Ajuste video on an approval card (Iago, tela 4, 25/10): botd's record_compare records both
/// versions and sends two MP4s, side by side and one above the other; the card plays the default one and
/// a chip switches. The labels HOJE and AJUSTE are burned into the video, so they're in any player.
public struct CompareVideo {
    public enum Arrangement: String, CaseIterable {
        case side, stacked
        var label: String { self == .side ? "Lado a lado" : "Um em cima do outro" }
        var symbol: String { self == .side ? "rectangle.split.2x1" : "rectangle.split.1x2" }
    }
    public struct Clip {
        public let fileId: String
        public let width: CGFloat
        public let height: CGFloat
        public init(fileId: String, width: CGFloat, height: CGFloat) { self.fileId = fileId; self.width = width; self.height = height }
        var aspect: CGFloat { width > 0 && height > 0 ? width / height : 16 / 9 }
    }
    public let side: Clip
    public let stacked: Clip
    public let arrangement: Arrangement
    /// The clip's file on this device (the Mac's own copy, or the iPhone's download); nil when it can't come.
    public let load: (String) async -> URL?

    public init(side: Clip, stacked: Clip, arrangement: Arrangement, load: @escaping (String) async -> URL?) {
        self.side = side; self.stacked = stacked; self.arrangement = arrangement; self.load = load
    }
    func clip(_ a: Arrangement) -> Clip { a == .side ? side : stacked }
}

/// Plays one clip muted, in a loop (AVPlayerLooper) and at half speed, like the spec; each switch keeps the
/// moment it was at, so the two layouts show the same instant.
@MainActor
final class CompareEngine: ObservableObject {
    let player = AVQueuePlayer()
    private var looper: AVPlayerLooper?
    private var url: URL?
    private var ended: NSObjectProtocol?
    @Published var playing = true
    @Published var loop = true
    @Published var slow = true
    var rate: Float { slow ? 0.5 : 1 }

    init() {
        player.isMuted = true
        player.actionAtItemEnd = .pause
        // Without the loop it stops at the end, and the button shows play again.
        ended = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: nil, queue: .main) { [weak self] note in
            MainActor.assumeIsolated {
                guard let self, !self.loop, (note.object as? AVPlayerItem) === self.player.currentItem else { return }
                self.playing = false
            }
        }
    }
    deinit { if let ended { NotificationCenter.default.removeObserver(ended) } }

    func show(_ url: URL) {
        guard url != self.url else { return }
        let at = self.url == nil ? .zero : player.currentTime()
        self.url = url
        rebuild(at: at)
    }

    private func rebuild(at time: CMTime) {
        guard let url else { return }
        looper?.disableLooping(); looper = nil
        player.removeAllItems()
        let item = AVPlayerItem(url: url)
        if loop { looper = AVPlayerLooper(player: player, templateItem: item) } else { player.insert(item, after: nil) }
        if time.isValid, time.seconds > 0 { player.seek(to: time, toleranceBefore: .zero, toleranceAfter: .zero) }
        apply()
    }

    private func apply() {
        if playing { player.playImmediately(atRate: rate) } else { player.pause() }
    }

    func togglePlay() {
        playing.toggle()
        // At the end (loop off): from the start again.
        if playing, let item = player.currentItem, item.currentTime() >= item.duration { player.seek(to: .zero) }
        apply()
    }
    func toggleLoop() { loop.toggle(); rebuild(at: player.currentTime()) }
    func toggleSpeed() { slow.toggle(); if playing { player.rate = rate } }
    func pause() { player.pause() }
    func resume() { apply() }
}

/// A bare AVPlayerLayer: no controls on the card (the chips are the controls).
#if os(macOS)
struct PlayerLayer: NSViewRepresentable {
    let player: AVPlayer
    final class LayerView: NSView {
        let playerLayer = AVPlayerLayer()
        override init(frame: NSRect) { super.init(frame: frame); wantsLayer = true; layer = playerLayer; playerLayer.videoGravity = .resizeAspect }
        required init?(coder: NSCoder) { nil }
    }
    func makeNSView(context: Context) -> LayerView { let v = LayerView(); v.playerLayer.player = player; return v }
    func updateNSView(_ v: LayerView, context: Context) { v.playerLayer.player = player }
}
#else
struct PlayerLayer: UIViewRepresentable {
    let player: AVPlayer
    final class LayerView: UIView {
        override class var layerClass: AnyClass { AVPlayerLayer.self }
        var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
    }
    func makeUIView(context: Context) -> LayerView { let v = LayerView(); v.playerLayer.videoGravity = .resizeAspect; v.playerLayer.player = player; return v }
    func updateUIView(_ v: LayerView, context: Context) { v.playerLayer.player = player }
}
#endif

/// The player on the card: #0d0d0d, radius 12, padding 10; the video, then the chips (play/pause, Loop,
/// 0,5x and, on the right, the layout). A tap on the video opens it full screen.
public struct CompareVideoPlayer: View {
    let video: CompareVideo
    @StateObject private var engine = CompareEngine()
    @State private var arrangement: CompareVideo.Arrangement
    @State private var urls: [CompareVideo.Arrangement: URL] = [:]
    @State private var failed = false
    @State private var fullScreen = false

    public init(video: CompareVideo) {
        self.video = video
        _arrangement = State(initialValue: video.arrangement)
    }

    /// Fixed colours: the player is dark in both themes, like a video should be (spec values).
    static let ground = Color(red: 13 / 255, green: 13 / 255, blue: 13 / 255)
    static let chip = Color(red: 38 / 255, green: 38 / 255, blue: 38 / 255)
    static let chipOn = Color(red: 236 / 255, green: 236 / 255, blue: 236 / 255)
    static let inkOn = Color(red: 23 / 255, green: 23 / 255, blue: 23 / 255)
    #if os(iOS)
    static let maxHeight: CGFloat = 420
    #else
    static let maxHeight: CGFloat = 460
    #endif

    public var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            screen
            controls
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Self.ground))
        .task(id: arrangement) { await load(arrangement) }
        .onDisappear { engine.pause() }
        .onAppear { if !urls.isEmpty { engine.resume() } }
        #if os(iOS)
        .fullScreenCover(isPresented: $fullScreen) { FullScreenCompare(player: engine.player) { fullScreen = false } }
        #else
        .sheet(isPresented: $fullScreen) { FullScreenCompare(player: engine.player) { fullScreen = false } }
        #endif
    }

    private var screen: some View {
        let clip = video.clip(arrangement)
        // The clip's own shape, as big as fits the card's width and the height cap (the player has no size of its own).
        return VideoBox(aspect: clip.aspect, maxHeight: Self.maxHeight) { Color.clear }
            .overlay {
                if urls[arrangement] != nil {
                    PlayerLayer(player: engine.player)
                } else if failed {
                    Text("O vídeo não chegou a este aparelho.").scaledFont(size: 12).foregroundStyle(.white.opacity(0.6))
                        .multilineTextAlignment(.center).padding()
                } else {
                    ProgressView().controlSize(.small).tint(.white)
                }
            }
        .clipShape(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous))
        .contentShape(Rectangle())
        .onTapGesture { if urls[arrangement] != nil { fullScreen = true } }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Vídeo comparando Hoje e Ajuste, \(arrangement.label.lowercased())")
        .accessibilityHint("Abre em tela cheia")
        .accessibilityAddTraits(.isButton)
    }

    private var controls: some View {
        HStack(spacing: 6) {
            chip(on: false, label: engine.playing ? "Pausar" : "Tocar", action: engine.togglePlay) {
                Image(systemName: engine.playing ? "pause.fill" : "play.fill").font(.system(size: 10, weight: .bold))
            }
            chip(on: engine.loop, label: engine.loop ? "Loop ligado" : "Loop desligado", action: engine.toggleLoop) {
                Label("Loop", systemImage: "repeat")
            }
            chip(on: engine.slow, label: engine.slow ? "Velocidade 0,5x" : "Velocidade 1x", action: engine.toggleSpeed) {
                Text(engine.slow ? "0,5x" : "1x")
            }
            Spacer(minLength: 6)
            chip(on: false, label: "Layout: \(arrangement.label). Trocar", action: { arrangement = arrangement == .side ? .stacked : .side }) {
                Label(arrangement.label, systemImage: arrangement.symbol)
            }
        }
    }

    private func chip<L: View>(on: Bool, label: String, action: @escaping () -> Void, @ViewBuilder content: () -> L) -> some View {
        Button(action: action) {
            content()
                .font(.system(size: 12, weight: .medium))
                .labelStyle(ChipLabelStyle())
                .foregroundStyle(on ? Self.inkOn : .white)
                .padding(.horizontal, 10)
                .frame(minWidth: 26, minHeight: 26, maxHeight: 26)
                .background(Capsule().fill(on ? Self.chipOn : Self.chip))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .lineLimit(1)
        .accessibilityLabel(label)
    }

    private func load(_ a: CompareVideo.Arrangement) async {
        if let url = urls[a] { engine.show(url); return }
        guard let url = await video.load(video.clip(a).fileId) else { failed = true; return }
        failed = false
        urls[a] = url
        engine.show(url)
    }
}

/// The card's width, and the height the clip's shape gives it, up to a cap. A chat proposes no height, so
/// aspectRatio alone grew past the cap.
private struct VideoBox: SwiftUI.Layout {
    let aspect: CGFloat
    let maxHeight: CGFloat
    func sizeThatFits(proposal: ProposedViewSize, subviews: LayoutSubviews, cache: inout ()) -> CGSize {
        let w = proposal.width ?? 360
        return CGSize(width: w, height: min(maxHeight, w / max(aspect, 0.05)))
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: LayoutSubviews, cache: inout ()) {
        for v in subviews { v.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size)) }
    }
}

/// Icon and words close together, the icon a step smaller.
private struct ChipLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 4) { configuration.icon.font(.system(size: 10, weight: .semibold)); configuration.title }
    }
}

/// Full screen: the same player with the system's controls (scrub, pause), and Fechar.
struct FullScreenCompare: View {
    let player: AVPlayer
    let close: () -> Void
    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()
            VideoPlayer(player: player).ignoresSafeArea(edges: .bottom)
            Button(action: close) {
                Text("Fechar").scaledFont(size: 13, weight: .semibold).foregroundStyle(.white)
                    .padding(.horizontal, 12).scaledHeight(30, relativeTo: .body).background(Capsule().fill(.black.opacity(0.6)))
            }
            .buttonStyle(.plain).padding(12)
            .keyboardShortcut(.cancelAction)
        }
        #if os(macOS)
        .frame(minWidth: 900, minHeight: 640)
        #endif
    }
}
