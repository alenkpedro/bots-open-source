// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import AppKit
import SwiftUI

/// The Bot's screen in a small window that floats over the other apps (like Cua's live view, and the
/// iPhone's picture-in-picture): watch only, on every desktop, resizable, closed with its button.
@MainActor
enum FloatingScreen {
    private static var panels: [Int: NSPanel] = [:]

    static func show(title: String, password: String, port: Int) {
        if let open = panels[port] { open.orderFrontRegardless(); return }
        let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 480, height: 300),
                            styleMask: [.titled, .closable, .resizable, .utilityWindow, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.title = title
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.isReleasedWhenClosed = false
        panel.hidesOnDeactivate = false
        panel.contentAspectRatio = NSSize(width: 16, height: 10)
        panel.contentView = NSHostingView(rootView: LiveScreen(password: password, interactive: false, port: port).background(Color.black))
        if let screen = NSScreen.main?.visibleFrame {
            panel.setFrameOrigin(NSPoint(x: screen.maxX - 500, y: screen.minY + 20))
        }
        panel.orderFrontRegardless()
        panels[port] = panel
        NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: panel, queue: .main) { _ in
            MainActor.assumeIsolated { panels[port] = nil }
        }
    }
}
