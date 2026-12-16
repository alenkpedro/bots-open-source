// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import AppKit
import ObjectiveC

/// Every scroll bar in the app is a thin line: no track, shown only while you scroll, over the content.
/// With a mouse plugged in (or "Mostrar barras de rolagem: Sempre"), macOS gave each list a wide bar
/// that never went away, and even its floating style grew wide with a track under the mouse (Alex,
/// 22/10: "um scroll mais discreto em todo o app"). SwiftUI's lists are NSScrollViews underneath, so
/// each one gets the app's own scroller as it shows up.
enum Scrollers {
    static func floatEverywhere() {
        swap(NSScroller.self, class: true, #selector(getter: NSScroller.preferredScrollerStyle), #selector(NSScroller.bots_floatingStyle))
        swap(NSScrollView.self, class: false, #selector(NSView.viewDidMoveToWindow), #selector(NSScrollView.bots_viewDidMoveToWindow))
        // Whoever sets a list back to the old style (SwiftUI does, with a mouse plugged in) gets the floating
        // one: the old style takes room from the list, and its contents moved sideways when the bar came
        // and went (Alex's video, 22/10: the filters shifted between Todos and Não lidas).
        swap(NSScrollView.self, class: false, #selector(setter: NSScrollView.scrollerStyle), #selector(NSScrollView.bots_setScrollerStyle(_:)))
        // Lists already on screen pick it up too.
        NotificationCenter.default.post(name: NSScroller.preferredScrollerStyleDidChangeNotification, object: nil)
    }

    /// Swaps two methods of this class only. NSScrollView doesn't have its own viewDidMoveToWindow (it's
    /// NSView's): swapping the inherited one changed it for every view in the app, and windows stopped
    /// opening. So the original is first copied into the class itself, then replaced there.
    private static func swap(_ cls: AnyClass, class isClass: Bool, _ a: Selector, _ b: Selector) {
        guard let target: AnyClass = isClass ? object_getClass(cls) : cls,
              let m1 = class_getInstanceMethod(target, a), let m2 = class_getInstanceMethod(target, b) else { return }
        if class_addMethod(target, a, method_getImplementation(m2), method_getTypeEncoding(m2)) {
            class_replaceMethod(target, b, method_getImplementation(m1), method_getTypeEncoding(m1))
        } else {
            method_exchangeImplementations(m1, m2)
        }
    }
}

extension NSScroller {
    @objc class func bots_floatingStyle() -> NSScroller.Style { .overlay }
}

extension NSScrollView {
    @objc func bots_viewDidMoveToWindow() {
        bots_viewDidMoveToWindow()   // the original (swapped)
        guard window != nil else { return }
        if hasVerticalScroller, !(verticalScroller is ThinScroller) { verticalScroller = ThinScroller() }
        if hasHorizontalScroller, !(horizontalScroller is ThinScroller) { horizontalScroller = ThinScroller() }
        scrollerStyle = .overlay
    }
    @objc func bots_setScrollerStyle(_ style: NSScroller.Style) {
        bots_setScrollerStyle(.overlay)   // the original (swapped), always floating
    }
}

/// A 4-point rounded line, a little wider under the mouse; no track behind it.
final class ThinScroller: NSScroller {
    override class var isCompatibleWithOverlayScrollers: Bool { true }
    private var hovering = false
    private var tracking: NSTrackingArea?

    override func drawKnobSlot(in slotRect: NSRect, highlight flag: Bool) {}

    override func drawKnob() {
        let knob = rect(for: .knob)
        guard !knob.isEmpty else { return }
        let thick: CGFloat = hovering ? 6 : 4
        let vertical = bounds.height > bounds.width
        let line = vertical
            ? NSRect(x: bounds.maxX - thick - 3, y: knob.minY + 2, width: thick, height: knob.height - 4)
            : NSRect(x: knob.minX + 2, y: bounds.maxY - thick - 3, width: knob.width - 4, height: thick)
        NSColor.labelColor.withAlphaComponent(hovering ? 0.45 : 0.28).setFill()
        NSBezierPath(roundedRect: line, xRadius: thick / 2, yRadius: thick / 2).fill()
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self)
        addTrackingArea(area)
        tracking = area
    }
    override func mouseEntered(with event: NSEvent) { super.mouseEntered(with: event); hovering = true; needsDisplay = true }
    override func mouseExited(with event: NSEvent) { super.mouseExited(with: event); hovering = false; needsDisplay = true }
}
