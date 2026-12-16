// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// The phone's taps: a light one when you send, a soft one when a Bot answers or starts writing,
/// and success or warning when you answer an approval. Here and not in the app, so the shared pieces
/// (swipe to reply, hold to talk, the selection bar) obey Ajustes › Retorno tátil too: they called the
/// system directly and buzzed with the switch off (review, 09/11).
public enum Haptics {
    /// Ajustes › Retorno tátil (on unless you turned it off).
    public static let key = "haptics"
    public static var on: Bool { UserDefaults.standard.object(forKey: key) as? Bool ?? true }

    #if os(iOS)
    public static func light() { if on { UIImpactFeedbackGenerator(style: .light).impactOccurred() } }
    public static func medium() { if on { UIImpactFeedbackGenerator(style: .medium).impactOccurred() } }
    public static func soft() { if on { UIImpactFeedbackGenerator(style: .soft).impactOccurred(intensity: 0.7) } }
    public static func success() { if on { UINotificationFeedbackGenerator().notificationOccurred(.success) } }
    public static func warning() { if on { UINotificationFeedbackGenerator().notificationOccurred(.warning) } }
    #else
    // The Mac has no taps: the shared code calls these without an #if.
    public static func light() {}
    public static func medium() {}
    public static func soft() {}
    public static func success() {}
    public static func warning() {}
    #endif
}

public extension View {
    /// `.sensoryFeedback` that stays quiet with Retorno tátil off.
    func haptic<T: Equatable>(_ feedback: SensoryFeedback, trigger: T) -> some View {
        sensoryFeedback(trigger: trigger) { _, _ in Haptics.on ? feedback : nil }
    }
}
