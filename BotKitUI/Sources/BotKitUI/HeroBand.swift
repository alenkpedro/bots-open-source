// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

public extension View {
    /// The top of a Bot's or a group's page on a band of its colour, like Editar Bot (Alex, 28/10);
    /// the same on the Mac and the iPhone.
    func heroBand(_ hue: Color) -> some View {
        padding(.vertical, Space.lg).padding(.horizontal, Space.sm)
            .frame(maxWidth: .infinity)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous)
                .fill(LinearGradient(colors: [hue.opacity(0.26), hue.opacity(0.06)], startPoint: .top, endPoint: .bottom)))
    }
}
