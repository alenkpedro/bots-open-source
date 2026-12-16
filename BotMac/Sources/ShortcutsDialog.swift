// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// ⌘/ (or Ajuda → Atalhos de teclado): every shortcut of the app on one screen, to work without the
/// mouse (painel de ideias, 26/10). Same look as "Sobre o Bots". When a shortcut changes, change it here too.
struct ShortcutsDialog: View {
    let close: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduce

    private static let sections: [(String, [(String, [String])])] = [
        ("Geral", [
            ("Novo Bot", ["⌘", "N"]),
            ("Novo canal", ["⇧", "⌘", "N"]),
            ("Buscar conversas e arquivos", ["⌘", "K"]),
            ("Mostrar ou esconder os detalhes", ["⌥", "⌘", "I"]),
            ("Só não lidas", ["⇧", "⌘", "U"]),
            ("Conversa anterior", ["⌥", "⌘", "↑"]),
            ("Conversa seguinte", ["⌥", "⌘", "↓"]),
            ("Ajustes", ["⌘", ","]),
            ("Estes atalhos", ["⌘", "/"]),
        ]),
        ("Na conversa", [
            ("Enviar", ["↩"]),
            ("Nova linha", ["⇧", "↩"]),
            ("Mandar para quando o Bot terminar", ["⌘", "↩"]),
            ("Mensagem anterior (campo vazio)", ["↑"]),
            ("Completar @nome ou /habilidade", ["⇥"]),
            ("Buscar nesta conversa", ["⌘", "F"]),
            ("Colar arquivos ou imagens", ["⌘", "V"]),
        ]),
        ("Cartões e arquivos", [
            ("Escolher uma opção da pergunta", ["⌘", "1…9"]),
            ("Confirmar o cartão", ["⌘", "↩"]),
            ("Arquivo anterior ou seguinte", ["←", "→"]),
            ("Fechar", ["esc"]),
        ]),
        ("Seleção", [
            ("Selecionar tudo", ["⌘", "A"]),
            ("Desfazer", ["⌘", "Z"]),
        ]),
    ]

    var body: some View {
        ZStack {
            Color.overlay.opacity(0.5).ignoresSafeArea().onTapGesture(perform: close).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Space.md) {
                Text("Atalhos de teclado").textStyle(.title).fontWeight(.semibold).foregroundStyle(Color.text)
                ScrollView {
                    VStack(alignment: .leading, spacing: Space.lg) {
                        ForEach(Self.sections, id: \.0) { section in
                            VStack(alignment: .leading, spacing: Space.xs) {
                                Text(section.0).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textSubtle)
                                ForEach(section.1, id: \.0) { row in
                                    HStack(spacing: Space.sm) {
                                        Text(row.0).textStyle(.body).foregroundStyle(Color.text)
                                        Spacer(minLength: Space.sm)
                                        HStack(spacing: 4) { ForEach(row.1, id: \.self) { Keycap(key: $0) } }
                                    }
                                    .frame(minHeight: 28)
                                    .accessibilityElement(children: .combine)
                                }
                            }
                        }
                    }
                }
                .scrollIndicators(.never)
            }
            .padding(Space.xl)
            .frame(width: 440)
            .frame(maxHeight: 620)
            .fixedSize(horizontal: false, vertical: true)
            .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).stroke(Color.border.opacity(0.8), lineWidth: 1))
            .overlay(alignment: .topTrailing) {
                // The app's own ✕, with its hover and press (it was a bare glyph; review, 09/11).
                IconButton("xmark", label: "Fechar", size: 28, action: close).keyboardShortcut(.cancelAction).padding(Space.sm)
            }
            .compositingGroup().elevation(Elevation.modal)
            .transition(.pop(scale: 0.96, reduce: reduce))
        }
        .dialogModal()
    }
}

/// One key, as printed on the keyboard (also the start screen's ⌘ K).
struct Keycap: View {
    let key: String
    var body: some View {
        Text(key).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textMuted).monospacedDigit()
            .padding(.horizontal, 6).frame(minWidth: 24, minHeight: 22)
            .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.surface2))
            .overlay(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).stroke(Color.border.opacity(0.7), lineWidth: 1))
    }
}
