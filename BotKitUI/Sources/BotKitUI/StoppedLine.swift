// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// Under work that stopped before the end, one quiet line: "Parado por você · Continuar" after Parar, or why botd
/// stopped it when the Bot went in circles (botd stuck.ts, `payload.loop`). Continuar picks up where it was.
public struct StoppedLine: View {
    let text: String
    let onContinue: (() -> Void)?
    public init(_ text: String, onContinue: (() -> Void)? = nil) { self.text = text; self.onContinue = onContinue }

    /// After Parar.
    public static let byYou = "Parado por você"

    /// botd's loop signal (stuck.ts StuckSignal) in words: "Parou porque estava repetindo a mesma coisa".
    public static func loop(_ signal: String) -> String {
        let what = ["sameCall": "repetindo a mesma coisa", "sameError": "batendo no mesmo erro",
                    "failing": "só falhando", "nothingNew": "andando em círculos"][signal] ?? "andando em círculos"
        return "Parou porque estava \(what)"
    }

    public var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
            Image(systemName: "stop.circle").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.textSubtle)
            Text(text).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            if let onContinue {
                Text("·").textStyle(.small).foregroundStyle(Color.textSubtle).accessibilityHidden(true)
                Button(action: onContinue) {
                    Text("Continuar").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.link)
                        .contentShape(Rectangle())
                        .touchReach(x: Space.sm, y: 12)
                }
                .buttonStyle(.plain)
                .accessibilityHint("O Bot continua de onde parou")
            }
        }
        .frame(minHeight: 24, alignment: .leading)
        .accessibilityElement(children: .contain)
    }
}
