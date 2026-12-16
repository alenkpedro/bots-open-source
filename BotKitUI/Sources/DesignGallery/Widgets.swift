// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

// Widget concepts, drawn with the app's own mascots and colours: Home Screen (small, medium,
// large), the Lock Screen's accessories, and the Mac's desktop. `swift run DesignGallery <dir> --widgets`.

private struct Cast {
    static let kirk = (name: "Kirk", seed: "m:1:1")
    static let nara = (name: "Nara", seed: "m:5:5")
    static let tom = (name: "Tom", seed: "m:3:4")
    static let atlas = (name: "Atlas", seed: "m:9:2")
    static let pixel = (name: "Pixel", seed: "m:0:3")
}

private let widgetInk = Color(white: 0.96)
private let widgetMuted = Color(white: 0.62)
private let widgetSubtle = Color(white: 0.42)
private let working = Color(red: 0.20, green: 0.82, blue: 0.48)
private let waiting = Color(red: 1.00, green: 0.76, blue: 0.20)

/// A widget's card: dark, with the Bot's colour lit softly from the top corner.
private struct WidgetCard<Content: View>: View {
    var width: CGFloat = 170
    var height: CGFloat = 170
    var glow: Color? = nil
    @ViewBuilder let content: () -> Content
    var body: some View {
        content()
            .padding(16)
            .frame(width: width, height: height, alignment: .topLeading)
            .background {
                ZStack {
                    Color(red: 0.11, green: 0.11, blue: 0.12)
                    if let glow {
                        RadialGradient(colors: [glow.opacity(0.32), .clear], center: .topLeading, startRadius: 0, endRadius: width * 0.9)
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(.white.opacity(0.06), lineWidth: 1))
            .shadow(color: .black.opacity(0.35), radius: 14, y: 6)
    }
}

/// The working ring around a mascot, like the list's.
private struct Face: View {
    let seed: String
    var size: CGFloat = 40
    var state: Color? = nil
    var body: some View {
        Mascot(seed: seed, size: size, blinks: false, busy: state == working)
            .overlay(alignment: .bottomTrailing) {
                if let state {
                    Circle().fill(state).frame(width: size * 0.28, height: size * 0.28)
                        .overlay(Circle().stroke(Color(red: 0.11, green: 0.11, blue: 0.12), lineWidth: size * 0.06))
                        .offset(x: size * 0.04, y: size * 0.02)
                }
            }
    }
}

// MARK: Home Screen

/// Small: your main Bot, what it's doing right now. Tap opens its chat.
private struct MainBotWidget: View {
    var body: some View {
        WidgetCard(glow: BotHue.color(for: Cast.kirk.seed)) {
            VStack(alignment: .leading, spacing: 0) {
                Face(seed: Cast.kirk.seed, size: 58, state: working)
                Spacer()
                Text("Kirk").font(.system(size: 17, weight: .bold)).foregroundStyle(widgetInk)
                Text("lendo o roteiro").font(.system(size: 13, weight: .medium)).foregroundStyle(widgetMuted)
                HStack(spacing: 5) {
                    Circle().fill(working).frame(width: 6, height: 6)
                    Text("há 3 min").font(.system(size: 12)).foregroundStyle(widgetSubtle)
                }
                .padding(.top, 3)
            }
        }
    }
}

/// Small: what's waiting for you. The number is the hero.
private struct WaitingWidget: View {
    var body: some View {
        WidgetCard(glow: waiting) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .top) {
                    Image(systemName: "hand.raised.fill").font(.system(size: 18, weight: .semibold)).foregroundStyle(waiting)
                    Spacer()
                    HStack(spacing: -8) {
                        Mascot(seed: Cast.atlas.seed, size: 26)
                        Mascot(seed: Cast.nara.seed, size: 26)
                    }
                }
                Spacer()
                Text("2").font(.system(size: 52, weight: .bold)).tracking(-1.5).foregroundStyle(widgetInk)
                Text("esperando você").font(.system(size: 13, weight: .medium)).foregroundStyle(widgetMuted)
                Text("Atlas quer enviar um e-mail").font(.system(size: 12)).foregroundStyle(widgetSubtle).lineLimit(1)
                    .padding(.top, 2)
            }
        }
    }
}

/// Medium: your Bots at a glance, each with its state in one word.
private struct CastWidget: View {
    let rows: [(name: String, seed: String, state: String, color: Color?)] = [
        ("Kirk", Cast.kirk.seed, "lendo", working),
        ("Nara", Cast.nara.seed, "escrevendo", working),
        ("Atlas", Cast.atlas.seed, "pede você", waiting),
        ("Pixel", Cast.pixel.seed, "livre", nil),
    ]
    var body: some View {
        WidgetCard(width: 364) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("Seus Bots").font(.system(size: 15, weight: .bold)).foregroundStyle(widgetInk)
                    Spacer()
                    Text("2 trabalhando").font(.system(size: 12, weight: .medium)).foregroundStyle(working)
                }
                HStack(alignment: .top, spacing: 0) {
                    ForEach(rows, id: \.name) { r in
                        VStack(spacing: 6) {
                            Face(seed: r.seed, size: 50, state: r.color)
                            Text(r.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(widgetInk)
                            Text(r.state).font(.system(size: 11, weight: .medium)).foregroundStyle(r.color == waiting ? waiting : widgetMuted)
                                .lineLimit(1)
                        }
                        .frame(maxWidth: .infinity)
                    }
                }
            }
        }
    }
}

/// Medium, interactive: an approval you answer without opening the app.
private struct ApprovalWidget: View {
    var body: some View {
        WidgetCard(width: 364, glow: BotHue.color(for: Cast.atlas.seed)) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .top, spacing: 12) {
                    Face(seed: Cast.atlas.seed, size: 44, state: waiting)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Atlas quer enviar um e-mail").font(.system(size: 15, weight: .bold)).foregroundStyle(widgetInk)
                        Text("Para Pessoa1 · \u{201C}Segue o orçamento do episódio 4\u{201D}")
                            .font(.system(size: 12)).foregroundStyle(widgetMuted).lineLimit(2)
                    }
                }
                Spacer()
                HStack(spacing: 8) {
                    Text("Negar").font(.system(size: 14, weight: .semibold)).foregroundStyle(widgetInk)
                        .frame(maxWidth: .infinity, minHeight: 38)
                        .background(Capsule().fill(.white.opacity(0.1)))
                    Text("Permitir").font(.system(size: 14, weight: .semibold)).foregroundStyle(.black)
                        .frame(maxWidth: .infinity, minHeight: 38)
                        .background(Capsule().fill(widgetInk))
                }
            }
        }
    }
}

/// Large: a team at work. Who's on what, from the board, and the last word in the chat.
private struct TeamWidget: View {
    let tasks: [(title: String, seed: String, doing: Bool)] = [
        ("Decupar o bruto do episódio 4", Cast.nara.seed, true),
        ("Trilha do episódio 4", Cast.tom.seed, true),
        ("Montagem do corte 1", Cast.kirk.seed, false),
        ("Cor e finalização", "m:0:3", false),
    ]
    var body: some View {
        WidgetCard(width: 364, height: 382) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 10) {
                    HStack(spacing: -10) {
                        Mascot(seed: Cast.kirk.seed, size: 30)
                        Mascot(seed: Cast.nara.seed, size: 30)
                        Mascot(seed: Cast.tom.seed, size: 30)
                    }
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Edição de Vídeos").font(.system(size: 15, weight: .bold)).foregroundStyle(widgetInk)
                        Text("Nara e Tom estão trabalhando").font(.system(size: 12, weight: .medium)).foregroundStyle(working)
                    }
                    Spacer()
                }
                Text("QUADRO").font(.system(size: 11, weight: .semibold)).tracking(0.6).foregroundStyle(widgetSubtle)
                    .padding(.top, 18).padding(.bottom, 8)
                VStack(spacing: 0) {
                    ForEach(Array(tasks.enumerated()), id: \.offset) { i, t in
                        HStack(spacing: 10) {
                            Image(systemName: t.doing ? "circle.lefthalf.filled" : "circle")
                                .font(.system(size: 14)).foregroundStyle(t.doing ? Color(red: 0.36, green: 0.55, blue: 1) : widgetSubtle)
                            Text(t.title).font(.system(size: 14, weight: .medium)).foregroundStyle(widgetInk).lineLimit(1)
                            Spacer(minLength: 6)
                            Mascot(seed: t.seed, size: 22)
                        }
                        .padding(.vertical, 9)
                        if i < tasks.count - 1 { Rectangle().fill(.white.opacity(0.06)).frame(height: 1) }
                    }
                }
                HStack(spacing: 6) {
                    Image(systemName: "checkmark.circle.fill").font(.system(size: 13)).foregroundStyle(working)
                    Text("2 feitas hoje").font(.system(size: 12, weight: .medium)).foregroundStyle(widgetMuted)
                }
                .padding(.top, 8)
                Spacer(minLength: 10)
                HStack(alignment: .bottom, spacing: 8) {
                    Mascot(seed: Cast.nara.seed, size: 24)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Nara").font(.system(size: 11, weight: .semibold)).foregroundStyle(BotHue.color(for: Cast.nara.seed))
                        Text("Já separei as melhores tomadas do bruto.").font(.system(size: 13)).foregroundStyle(widgetInk).lineLimit(2)
                    }
                    .padding(.horizontal, 11).padding(.vertical, 8)
                    .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(.white.opacity(0.07)))
                }
            }
        }
    }
}

// MARK: Lock Screen (one colour, the system tints it)

private struct LockCircular: View {
    var body: some View {
        ZStack {
            Circle().fill(.white.opacity(0.14))
            Circle().trim(from: 0, to: 0.66).stroke(.white, style: StrokeStyle(lineWidth: 3.5, lineCap: .round)).rotationEffect(.degrees(-90)).padding(2)
            Mascot(seed: "m:1:7", size: 34)
        }
        .frame(width: 64, height: 64)
    }
}

private struct LockWaiting: View {
    var body: some View {
        ZStack {
            Circle().fill(.white.opacity(0.14))
            VStack(spacing: 0) {
                Image(systemName: "hand.raised.fill").font(.system(size: 15, weight: .semibold))
                Text("2").font(.system(size: 22, weight: .bold))
            }
            .foregroundStyle(.white)
        }
        .frame(width: 64, height: 64)
    }
}

private struct LockRectangular: View {
    var body: some View {
        HStack(spacing: 8) {
            Mascot(seed: "m:1:7", size: 30)
            VStack(alignment: .leading, spacing: 1) {
                Text("Kirk").font(.system(size: 14, weight: .bold))
                Text("lendo o roteiro").font(.system(size: 12, weight: .medium)).opacity(0.8).lineLimit(1)
                Text("+2 trabalhando").font(.system(size: 11)).opacity(0.6).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 10)
        .frame(width: 170, height: 64)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(.white.opacity(0.14)))
    }
}

/// The phone's lock screen with the accessories under the clock.
private struct LockScreen: View {
    var body: some View {
        VStack(spacing: 0) {
            Text("sábado, 17 de outubro").font(.system(size: 15, weight: .semibold)).foregroundStyle(.white.opacity(0.85))
            Text("15:24").font(.system(size: 64, weight: .bold, design: .rounded)).foregroundStyle(.white.opacity(0.92))
            HStack(spacing: 10) {
                LockCircular()
                LockWaiting()
                LockRectangular()
            }
            .padding(.top, 6)
            Spacer()
        }
        .padding(.top, 22)
        .frame(width: 364, height: 190)
        .background(LinearGradient(colors: [Color(red: 0.24, green: 0.20, blue: 0.42), Color(red: 0.10, green: 0.10, blue: 0.20)], startPoint: .top, endPoint: .bottom))
        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(.white.opacity(0.08), lineWidth: 1))
    }
}

private var wallpaper: some View {
    LinearGradient(colors: [Color(red: 0.16, green: 0.20, blue: 0.34), Color(red: 0.07, green: 0.07, blue: 0.13), Color(red: 0.20, green: 0.11, blue: 0.22)],
                   startPoint: .topLeading, endPoint: .bottomTrailing)
}

// MARK: The sheet

struct WidgetsSheet: View {
    private func label(_ title: String, _ note: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.system(size: 22, weight: .bold)).foregroundStyle(.white)
            Text(note).font(.system(size: 14)).foregroundStyle(.white.opacity(0.6))
        }
    }
    private func caption(_ s: String) -> some View {
        Text(s).font(.system(size: 13, weight: .medium)).foregroundStyle(.white.opacity(0.75))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 34) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Widgets do Bots").font(.system(size: 34, weight: .bold)).foregroundStyle(.white)
                Text("Seus Bots na tela de início e na tela bloqueada, com o mesmo mascote do app.")
                    .font(.system(size: 16)).foregroundStyle(.white.opacity(0.7))
            }
            label("Tela de início", "Toque abre a conversa. O de aprovação responde sem abrir o app.")
            HStack(alignment: .top, spacing: 22) {
                VStack(alignment: .leading, spacing: 10) { MainBotWidget(); caption("Bot principal · pequeno") }
                VStack(alignment: .leading, spacing: 10) { WaitingWidget(); caption("Esperando você · pequeno") }
                VStack(alignment: .leading, spacing: 10) { CastWidget(); caption("Seus Bots · médio") }
            }
            HStack(alignment: .top, spacing: 22) {
                VStack(alignment: .leading, spacing: 10) { TeamWidget(); caption("Equipe · grande: o quadro e a última fala") }
                VStack(alignment: .leading, spacing: 22) {
                    VStack(alignment: .leading, spacing: 10) { ApprovalWidget(); caption("Aprovação · médio, com Permitir e Negar") }
                    VStack(alignment: .leading, spacing: 10) {
                        LockScreen()
                        caption("Tela bloqueada · em uma cor só: o Bot trabalhando, os pedidos e o que ele faz")
                    }
                }
            }
            Text("No Mac, os mesmos widgets na mesa e na Central de Notificações.")
                .font(.system(size: 14)).foregroundStyle(.white.opacity(0.6))
        }
        .padding(56)
        .frame(width: 862, alignment: .leading)
        .background(wallpaper)
    }
}
