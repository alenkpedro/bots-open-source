// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import AVKit
import SwiftUI
import UIKit

/// The Bot's screen in picture-in-picture (like Cua's live view): a small window that stays over the
/// other apps while you use the iPhone. Each frame from the computer becomes a picture in a sample
/// buffer layer, which is what the system's PiP can float.
@MainActor @Observable
final class ScreenPiP: NSObject, AVPictureInPictureControllerDelegate, AVPictureInPictureSampleBufferPlaybackDelegate {
    let layer = AVSampleBufferDisplayLayer()
    private var controller: AVPictureInPictureController?
    private(set) var active = false
    static var supported: Bool { AVPictureInPictureController.isPictureInPictureSupported() }

    override init() {
        super.init()
        layer.videoGravity = .resizeAspect
    }

    /// Made once the layer is on screen (the system wants it in the window).
    func prepare() {
        guard controller == nil, Self.supported else { return }
        let c = AVPictureInPictureController(contentSource: .init(sampleBufferDisplayLayer: layer, playbackDelegate: self))
        c.delegate = self
        c.requiresLinearPlayback = true
        controller = c
    }

    func toggle() {
        guard let controller else { return }
        if controller.isPictureInPictureActive { controller.stopPictureInPicture(); return }
        // Floats like a video: the app keeps running behind it and the frames keep coming.
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback, options: [.mixWithOthers])
        try? AVAudioSession.sharedInstance().setActive(true)
        controller.startPictureInPicture()
    }

    /// A new picture of the screen.
    func show(_ image: UIImage) {
        guard let buffer = Self.sampleBuffer(image) else { return }
        if layer.status == .failed { layer.flush() }
        layer.enqueue(buffer)
    }

    private static func sampleBuffer(_ image: UIImage) -> CMSampleBuffer? {
        guard let cg = image.cgImage else { return nil }
        var pixel: CVPixelBuffer?
        let attrs = [kCVPixelBufferCGImageCompatibilityKey: true, kCVPixelBufferCGBitmapContextCompatibilityKey: true, kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary
        guard CVPixelBufferCreate(nil, cg.width, cg.height, kCVPixelFormatType_32BGRA, attrs, &pixel) == kCVReturnSuccess, let pixel else { return nil }
        CVPixelBufferLockBaseAddress(pixel, [])
        defer { CVPixelBufferUnlockBaseAddress(pixel, []) }
        guard let ctx = CGContext(data: CVPixelBufferGetBaseAddress(pixel), width: cg.width, height: cg.height, bitsPerComponent: 8,
                                  bytesPerRow: CVPixelBufferGetBytesPerRow(pixel), space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { return nil }
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: cg.width, height: cg.height))
        var format: CMVideoFormatDescription?
        guard CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: pixel, formatDescriptionOut: &format) == noErr, let format else { return nil }
        // Shown as soon as it arrives: no clock to follow (a live screen, not a video).
        var timing = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()), decodeTimeStamp: .invalid)
        var sample: CMSampleBuffer?
        guard CMSampleBufferCreateReadyWithImageBuffer(allocator: nil, imageBuffer: pixel, formatDescription: format, sampleTiming: &timing, sampleBufferOut: &sample) == noErr,
              let sample else { return nil }
        if let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: true) as? [NSMutableDictionary] {
            attachments.first?[kCMSampleAttachmentKey_DisplayImmediately] = true
        }
        return sample
    }

    // MARK: delegates (a live stream: always playing, nothing to seek)

    nonisolated func pictureInPictureControllerDidStartPictureInPicture(_ c: AVPictureInPictureController) { Task { @MainActor in self.active = true } }
    nonisolated func pictureInPictureControllerDidStopPictureInPicture(_ c: AVPictureInPictureController) { Task { @MainActor in self.active = false } }
    nonisolated func pictureInPictureController(_ c: AVPictureInPictureController, setPlaying playing: Bool) {}
    nonisolated func pictureInPictureControllerTimeRangeForPlayback(_ c: AVPictureInPictureController) -> CMTimeRange {
        CMTimeRange(start: .negativeInfinity, duration: .positiveInfinity)
    }
    nonisolated func pictureInPictureControllerIsPlaybackPaused(_ c: AVPictureInPictureController) -> Bool { false }
    nonisolated func pictureInPictureController(_ c: AVPictureInPictureController, didTransitionToRenderSize newRenderSize: CMVideoDimensions) {}
    nonisolated func pictureInPictureController(_ c: AVPictureInPictureController, skipByInterval skipInterval: CMTime) async {}
}

/// The layer PiP floats, in the window (behind the screen's picture, the same size).
struct PiPLayerView: UIViewRepresentable {
    let pip: ScreenPiP
    func makeUIView(context: Context) -> UIView {
        let v = LayerHost()
        v.backgroundColor = .clear
        v.layer.addSublayer(pip.layer)
        v.host = pip.layer
        DispatchQueue.main.async { pip.prepare() }
        return v
    }
    func updateUIView(_ v: UIView, context: Context) {}
    final class LayerHost: UIView {
        weak var host: CALayer?
        override func layoutSubviews() { super.layoutSubviews(); host?.frame = bounds }
    }
}
