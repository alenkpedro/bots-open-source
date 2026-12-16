// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// A file the Bot produced or the user attached (S04 message, S05 Library row).
public struct FileCard: View {
    let name: String
    let sizeBytes: Int
    var missing = false
    /// Shown instead of type and size when set (e.g. "No seu Mac" on the iPhone), without the error look.
    var location: String? = nil
    /// A file the Bot revised: which version this card is (shown from 2 on).
    var version: Int? = nil
    let onOpen: () -> Void
    @State private var hover = false

    public init(name: String, sizeBytes: Int, missing: Bool = false, location: String? = nil, version: Int? = nil, onOpen: @escaping () -> Void = {}) {
        self.name = name; self.sizeBytes = sizeBytes; self.missing = missing; self.location = location; self.version = version; self.onOpen = onOpen
    }

    private var ext: String { (name as NSString).pathExtension.uppercased() }
    private var stem: String { (name as NSString).deletingPathExtension }

    public var body: some View {
        Button(action: onOpen) {
            HStack(spacing: Space.sm) {
                Image(systemName: missing ? "doc.badge.ellipsis" : "doc.text")
                    .font(.system(size: 16)).foregroundStyle(Color.textMuted)
                    .frame(width: 34, height: 40)
                    .background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.surfaceHover))
                VStack(alignment: .leading, spacing: 1) {
                    Text(stem).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                    Text((version.map { $0 > 1 ? "Versão \($0) · " : "" } ?? "") + (location ?? (missing ? "Não está mais no disco" : "\(ext.isEmpty ? "Arquivo" : ext) · \(ByteCountFormatter.string(fromByteCount: Int64(sizeBytes), countStyle: .file))")))
                        .textStyle(.small).foregroundStyle(missing && location == nil ? Color.danger : Color.textMuted)
                }
                Spacer(minLength: Space.md)
                Image(systemName: "arrow.up.forward.square").foregroundStyle(Color.textSubtle).opacity(hover ? 1 : 0)
            }
            .padding(Space.sm)
            .frame(width: 280, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(hover ? Color.surfaceHover : Color.surface2))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        // Only a file that's gone is dead: "Toque para abrir" (and "Só no Mac", which says why) still take the tap.
        .disabled(missing)
        .onHover { hover = $0 }
        .accessibilityLabel("Abrir \(name)")
    }
}
