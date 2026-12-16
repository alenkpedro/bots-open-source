// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

// A milestone (1.0, 2.0…) gets a party instead of the plain "Novidades" header: confetti, your own
// Bots hopping in a row and the big number (Alex, 20/10: "é a tão esperada 1.0").

extension WhatsNew {
    /// 1.0, 1.0.0, 2.0…: a new major version.
    static func isMilestone(_ version: String) -> Bool {
        let parts = version.split(separator: ".").compactMap { Int($0) }
        guard let major = parts.first, major >= 1 else { return false }
        return parts.dropFirst().allSatisfy { $0 == 0 }
    }
    /// "1.0" for 1.0.0.
    static func short(_ version: String) -> String {
        let parts = version.split(separator: ".")
        return parts.count > 2 && parts.dropFirst(2).allSatisfy({ $0 == "0" }) ? parts.prefix(2).joined(separator: ".") : version
    }
}

extension AppModel {
    /// Your Bots for the party, the main one in the middle (up to 7).
    var celebrationCast: [String] {
        let all = myBots.filter { !$0.hidden }.sorted { $0.createdAt < $1.createdAt }
        guard !all.isEmpty else { return WhatsNewView.cast }
        var picked = Array(all.filter { $0.id != primaryBotId }.prefix(6))
        if let main = primaryBotId.flatMap({ bots[$0] }) { picked.insert(main, at: picked.count / 2) }
        return picked.prefix(7).map(\.avatarSeed)
    }
    /// "Seus 18 Bots, 4 equipes e 12 rotinas comemoram com você."
    var celebrationTally: String? {
        let n = myBots.filter { !$0.hidden }.count
        guard n > 0 else { return nil }
        let teams = conversations.values.filter(\.isTeam).count
        var parts = ["\(n == 1 ? "Seu" : "Seus") \(n) \(n == 1 ? "Bot" : "Bots")"]
        if teams > 0 { parts.append("\(teams) \(teams == 1 ? "equipe" : "equipes")") }
        if !routines.isEmpty { parts.append("\(routines.count) \(routines.count == 1 ? "rotina" : "rotinas")") }
        let list = parts.count == 1 ? parts[0] : parts.dropLast().joined(separator: ", ") + " e " + parts.last!
        return "\(list) \(n == 1 && parts.count == 1 ? "comemora" : "comemoram") com você."
    }
}

/// The party: confetti bursting from behind the number, the Bots hopping, the number springing in.
/// Tapping the number throws another handful.
struct CelebrationHeader: View {
    let version: String
    let cast: [String]
    var tally: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var burst = Date()
    @State private var shown = false

    var body: some View {
        VStack(spacing: Space.sm) {
            hoppers
            Button { burst = Date(); haptic() } label: {
                Text(WhatsNew.short(version))
                    .font(.system(size: 96, weight: .black, design: .rounded))
                    .tracking(-3)
                    .foregroundStyle(LinearGradient(colors: [BotHue.all[0], BotHue.all[1], BotHue.all[6], BotHue.all[2], BotHue.all[3], BotHue.all[4]],
                                                    startPoint: .topLeading, endPoint: .bottomTrailing))
                    .shadow(color: BotHue.all[4].opacity(0.35), radius: 18, y: 6)
            }
            .buttonStyle(.plain)
            .scaleEffect(shown || reduceMotion ? 1 : 0.3)   // Reduzir movimento: it only fades in
            .opacity(shown ? 1 : 0)
            .accessibilityLabel("Versão \(WhatsNew.short(version))")
            Text("Chegou a \(WhatsNew.short(version))").scaledFont(size: 28, weight: .bold).tracking(-0.4).foregroundStyle(Color.text)
            Text(tally.map { "Obrigado por construir isso com a gente. \($0)" } ?? "Obrigado por construir isso com a gente.")
                .textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: 380)
        }
        .frame(maxWidth: .infinity)
        .overlay(alignment: .top) {
            if !reduceMotion { Confetti(start: burst).frame(height: 620).offset(y: -40).allowsHitTesting(false) }
        }
        .onAppear {
            withAnimation(Motion.adaptive(.spring(response: 0.6, dampingFraction: 0.55), reduce: reduceMotion).delay(0.15)) { shown = true }
            burst = Date()
            haptic()
        }
    }

    /// Your Bots in a row, hopping one after the other (a wave), then every few seconds.
    private var hoppers: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: reduceMotion)) { tl in
            let t = tl.date.timeIntervalSince(burst)
            HStack(spacing: -8) {
                ForEach(Array(cast.enumerated()), id: \.offset) { i, seed in
                    let middle = i == cast.count / 2
                    Mascot(seed: seed, size: middle ? 58 : 44, blinks: middle)
                        .offset(y: (middle ? 0 : 6) - (reduceMotion ? 0 : hop(t, i)))
                        .zIndex(middle ? 1 : 0)
                }
            }
        }
        .padding(.bottom, Space.xs)
        .accessibilityHidden(true)
    }

    /// How high Bot `i` is at `t`: a wave along the row, again every 3.5 s.
    private func hop(_ t: Double, _ i: Int) -> CGFloat {
        let local = t.truncatingRemainder(dividingBy: 3.5) - Double(i) * 0.09
        guard local > 0, local < 0.42 else { return 0 }
        return CGFloat(sin(local / 0.42 * .pi)) * (t < 3.5 ? 22 : 12)
    }

    private func haptic() { Haptics.success() }   // obeys Ajustes › Retorno tátil; nothing on the Mac
}

/// Confetti from the middle: pieces fly up and out, tumble, fall and fade in about four seconds.
struct Confetti: View {
    let start: Date
    var count = 150
    private static let colors = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10].map { BotHue.all[$0] }
    /// The last piece has faded: the clock stops. It kept ticking at 60 a second, drawing nothing, for as long
    /// as Novidades or the update dialog stayed open (review, 09/11).
    @State private var over = false

    var body: some View {
        TimelineView(.animation(paused: over)) { tl in
            let t = tl.date.timeIntervalSince(start)
            Canvas { ctx, size in
                guard t < 4.6 else { return }
                for i in 0..<count {
                    var r = Seeded(UInt64(i + 1) &* 0x9E37_79B9_7F4A_7C15)
                    let delay = r.next(0, 0.18)
                    let tt = t - delay
                    guard tt > 0 else { continue }
                    let angle = r.next(-0.92, -0.08) * .pi            // up, fanned out
                    let speed = r.next(320, 820)
                    // Air slows them; gravity pulls them down.
                    let k = 1.6, travel = (1 - exp(-k * tt)) / k
                    let x = size.width / 2 + r.next(-30, 30) + cos(angle) * speed * travel + sin(tt * r.next(3, 7) + Double(i)) * 10 * tt
                    let y = size.height * 0.36 + sin(angle) * speed * travel + 260 * tt * tt
                    guard y < size.height + 20 else { continue }
                    let fade = tt < 3.2 ? 1 : max(0, 1 - (tt - 3.2) / 1.2)
                    var piece = ctx
                    piece.opacity = fade
                    piece.translateBy(x: x, y: y)
                    piece.rotate(by: .radians(tt * r.next(3, 11) * (i.isMultiple(of: 2) ? 1 : -1)))
                    let color = Self.colors[i % Self.colors.count]
                    switch i % 3 {
                    case 0: piece.fill(Path(CGRect(x: -3.5, y: -6, width: 7, height: 12)), with: .color(color))
                    case 1: piece.fill(Path(ellipseIn: CGRect(x: -4, y: -4, width: 8, height: 8)), with: .color(color))
                    default:
                        // A ribbon flipping: its width breathes as it turns.
                        let w = 10 * abs(cos(tt * 6 + Double(i)))
                        piece.fill(Path(roundedRect: CGRect(x: -w / 2, y: -2, width: max(1, w), height: 4), cornerRadius: 2), with: .color(color))
                    }
                }
            }
        }
        // A new handful (another `start`) sets the clock going again, for its 4.6 s.
        .task(id: start) {
            over = false
            try? await Task.sleep(for: .seconds(max(0, 4.6 - Date().timeIntervalSince(start)) + 0.1))
            if !Task.isCancelled { over = true }
        }
    }
}

/// The same pieces every frame: a tiny seeded generator.
private struct Seeded {
    var state: UInt64
    init(_ seed: UInt64) { state = seed }
    mutating func next(_ lo: Double, _ hi: Double) -> Double {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        z ^= z >> 31
        return lo + (hi - lo) * Double(z >> 11) / Double(1 << 53)
    }
}
