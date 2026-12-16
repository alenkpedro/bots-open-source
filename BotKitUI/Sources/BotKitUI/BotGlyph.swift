// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// The sign for "Bots" where a symbol stands for them (the DMs' Bots filter, an empty list): a mascot's head, a rounded
/// blob with two eyes, drawn in outline like the system's symbols beside it (the envelope, the people). The sparkles it
/// replaced read as "AI magic", not as the Bots you talk to (Alex, 14/11).
public struct BotGlyph: View {
    let size: CGFloat
    public init(size: CGFloat = 15) { self.size = size }
    public var body: some View {
        let line = max(1.3, size * 0.1)
        ZStack {
            BotGlyphHead().stroke(style: StrokeStyle(lineWidth: line))
            BotGlyphEyes().fill()
        }
        .padding(line / 2)
        .frame(width: size * 1.08, height: size * 0.92)
        .accessibilityHidden(true)
    }
}

/// The head: a soft blob, wider than tall, like the mascots.
struct BotGlyphHead: Shape {
    func path(in r: CGRect) -> Path {
        Path(roundedRect: r, cornerSize: CGSize(width: r.width * 0.42, height: r.height * 0.48), style: .continuous)
    }
}

/// The eyes: two upright ovals a little above the middle.
struct BotGlyphEyes: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        let w = r.width * 0.15, h = r.height * 0.24, y = r.minY + r.height * 0.34
        p.addEllipse(in: CGRect(x: r.midX - r.width * 0.2 - w / 2, y: y, width: w, height: h))
        p.addEllipse(in: CGRect(x: r.midX + r.width * 0.2 - w / 2, y: y, width: w, height: h))
        return p
    }
}
