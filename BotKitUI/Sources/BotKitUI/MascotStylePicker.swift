// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// "Olhos" and "Acessórios" in a Bot's avatar editor (iPhone and Mac): each choice drawn on the Bot itself, so you see
/// it before you pick; the big mascot above shows the result. Everything goes into the avatar seed (MascotLook).
public struct MascotStylePicker: View {
    let seed: String
    /// The main Bot wears the crown: hats can't go on it (they'd be hidden), so they're shown off.
    let crowned: Bool
    /// iPhone: one row each, scrolled sideways. Mac (a narrow popover): wrapped in a grid.
    let wraps: Bool
    let onPick: (String) -> Void
    var tile: CGFloat = 40

    public init(seed: String, crowned: Bool = false, wraps: Bool = false, tile: CGFloat = 40, onPick: @escaping (String) -> Void) {
        self.seed = seed; self.crowned = crowned; self.wraps = wraps; self.tile = tile; self.onPick = onPick
    }

    public var body: some View {
        let look = MascotLook(seed: seed)
        VStack(alignment: .leading, spacing: Space.md) {
            // Bix has its own face.
            if !look.kind.isCharacter {
                section("Olhos") {
                    ForEach(MascotEyes.allCases, id: \.self) { e in
                        let next = look.with(eyes: e)
                        choice(e.label, on: look.eyes == e, hint: e.takesHead && look.accessory(.head) != nil ? "Tira o chapéu: os olhos ficam no alto da cabeça" : nil) {
                            Mascot(seed: next.seed, size: tile).crowned(crowned)
                        } action: { onPick(next.seed) }
                    }
                }
            }
            section("Acessórios") {
                choice("Nenhum", on: look.accessories.isEmpty, hint: nil) {
                    Image(systemName: "circle.slash").font(.system(size: tile * 0.42, weight: .regular)).foregroundStyle(Color.textMuted)
                } action: { onPick(look.bare.seed) }
                ForEach(MascotAccessory.allCases, id: \.self) { a in
                    let on = look.accessories.contains(a)
                    let next = look.toggling(a)
                    let hidden = crowned && a.slot == .head
                    choice(a.label, on: on, hint: hidden ? "O Bot principal usa a coroa na cabeça" : nil) {
                        // Shown on the Bot: what it wears in the other slot stays, so you see the pair.
                        Mascot(seed: (on ? look : next).seed, size: tile)
                    } action: { onPick(next.seed) }
                    .disabled(hidden)
                    .opacity(hidden ? 0.4 : 1)
                }
            }
        }
    }

    @ViewBuilder private func section<Content: View>(_ title: String, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Text(title).textStyle(.caption).foregroundStyle(Color.textMuted)
            if wraps {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: tile + 8, maximum: tile + 16), spacing: Space.xs)], alignment: .leading, spacing: Space.xs) { content() }
            } else {
                ScrollView(.horizontal) { HStack(spacing: Space.xs) { content() }.padding(.vertical, 2).padding(.horizontal, 2) }
                    .scrollIndicators(.hidden)
            }
        }
    }

    private func choice<Face: View>(_ label: String, on: Bool, hint: String?, @ViewBuilder face: () -> Face, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            face()
                .frame(width: tile + 8, height: tile + 8)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(on ? Color.surface2 : Color.clear))
                .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.text.opacity(0.7), lineWidth: on ? 1.5 : 0))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(hint.map { "\(label). \($0)" } ?? label)
        .accessibilityLabel(label)
        .accessibilityHint(hint ?? "")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
