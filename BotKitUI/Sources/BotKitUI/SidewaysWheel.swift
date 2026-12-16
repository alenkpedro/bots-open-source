// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
#if os(macOS)
import AppKit
#endif

public extension View {
    /// A horizontal strip (categories, filters) moves with a mouse's ordinary wheel too: macOS only scrolls
    /// it with a sideways swipe or Shift, so with a mouse the rest of it was out of reach (Alex, 22/10).
    /// The iPhone swipes sideways already: nothing changes there.
    func wheelScrollsSideways() -> some View {
        #if os(macOS)
        modifier(SidewaysWheel())
        #else
        self
        #endif
    }
}

#if os(macOS)
private struct SidewaysWheel: ViewModifier {
    @State private var position = ScrollPosition(edge: .leading)
    @State private var x: CGFloat = 0
    @State private var most: CGFloat = 0
    @State private var hovering = false
    @State private var monitor: Any?

    func body(content: Content) -> some View {
        content
            .scrollPosition($position)
            .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.x } action: { _, now in x = now }
            .onScrollGeometryChange(for: CGFloat.self) { max(0, $0.contentSize.width - $0.containerSize.width) } action: { _, now in most = now }
            .onHover { hovering = $0 }
            .onAppear {
                monitor = NSEvent.addLocalMonitorForEvents(matching: .scrollWheel) { e in
                    // Only an up/down turn over this strip, and only when it has more than it shows.
                    guard hovering, most > 0, abs(e.scrollingDeltaY) > abs(e.scrollingDeltaX) else { return e }
                    let step = e.hasPreciseScrollingDeltas ? e.scrollingDeltaY : e.scrollingDeltaY * 12
                    position.scrollTo(x: min(max(0, x - step), most))
                    return nil
                }
            }
            .onDisappear { if let monitor { NSEvent.removeMonitor(monitor) }; monitor = nil }
    }
}
#endif
