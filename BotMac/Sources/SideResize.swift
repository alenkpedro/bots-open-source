// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// The two side columns can be resized by dragging their edge, like the original: the sidebar
/// (narrowed far enough it becomes a rail of avatars) and the details panel. Widths are remembered.
enum SideWidths {
    /// Folded all the way: the servers' rail alone (its width), which also clears the window's three buttons.
    static let rail: CGFloat = Layout.serverRail
    /// The list stops widening where a name and its last line still read in one glance, like Discord's channel list
    /// (Alex, 14/11: "o discord tem uma largura máxima pra parte de conversas"); it was 420, too wide to scan.
    static let sidebarRange: ClosedRange<CGFloat> = 220...340
    static let panelRange: ClosedRange<CGFloat> = 300...1400
    /// The conversation keeps at least this much when the panel is dragged wide.
    static let conversationMin: CGFloat = 360
    /// Dragging the sidebar narrower than this snaps it to the rail.
    static let railBelow: CGFloat = 170

    static var sidebar: CGFloat {
        get { let v = UserDefaults.standard.double(forKey: "sidebarWidth"); return v == 0 ? Layout.sidebarWidth : max(CGFloat(v), rail) }
        set { UserDefaults.standard.set(Double(newValue), forKey: "sidebarWidth") }
    }
    static var panel: CGFloat {
        // A new key: widths saved when the panel's default was 280 start over at the roomier one.
        get { let v = UserDefaults.standard.double(forKey: "panelWidth.v2"); return v == 0 ? Layout.panelWidth : max(CGFloat(v), panelRange.lowerBound) }
        set { UserDefaults.standard.set(Double(newValue), forKey: "panelWidth.v2") }
    }
}

#if os(macOS)
/// An invisible strip over a column's edge: the resize cursor on hover, and a drag that reports the
/// change in width (`grows` says which way: the sidebar grows to the right, the panel to the left).
struct ResizeHandle: View {
    let grows: Edge
    let onDrag: (CGFloat) -> Void
    let onEnd: () -> Void
    var onDoubleClick: (() -> Void)? = nil
    @State private var hover = false

    var body: some View {
        Rectangle()
            .fill(Color.text.opacity(hover ? 0.12 : 0.001))
            .frame(width: 7)
            .contentShape(Rectangle())
            .pointerStyle(.columnResize)
            .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
            .gesture(DragGesture(minimumDistance: 1, coordinateSpace: .global)
                .onChanged { v in onDrag(grows == .trailing ? v.translation.width : -v.translation.width) }
                .onEnded { _ in onEnd() })
            .onTapGesture(count: 2) { onDoubleClick?() }
            .accessibilityHidden(true)
    }
}
#endif
