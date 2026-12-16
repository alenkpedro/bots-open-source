// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

// The 3D mascots (an exploration): one sheet per finish, the accessories side by side, and a few dressed Bots.
//   swift run -c release DesignGallery <dir> --mascotes-3d

private struct Ground {
    let dark: Bool
    var bg: Color { dark ? Color(red: 22 / 255, green: 22 / 255, blue: 22 / 255) : .white }
    var text: Color { dark ? Color(white: 0.93) : Color(white: 0.09) }
    var muted: Color { dark ? Color(white: 0.64) : Color(white: 0.36) }
    var line: Color { dark ? Color(white: 1, opacity: 0.08) : Color(white: 0, opacity: 0.08) }
}

private let showcase: [(Int, Int)] = [(0, 3), (1, 1), (5, 5), (6, 4), (7, 2), (10, 6)]
private let showcase2: [(Int, Int)] = [(2, 8), (3, 0), (4, 9), (8, 11), (9, 7), (11, 10)]
private let gridShapes: [(Int, Int)] = [(0, 3), (1, 1), (6, 4), (10, 6)]
private let combos: [(String, Int, Int, [MascotAccessory])] = [
    ("Revisor", 1, 9, [.glasses, .bowTie]),
    ("Artista", 0, 5, [.beret, .scarf]),
    ("DJ", 7, 2, [.cap, .headphones]),
    ("Festa", 10, 6, [.partyHat, .bowTie]),
    ("Jardim", 3, 8, [.flower, .glasses]),
    ("Estudo", 6, 4, [.headphones, .glasses]),
    ("Inverno", 5, 0, [.beret, .scarf, .glasses]),
]

private func seed(_ s: Int, _ h: Int) -> String { MascotShape.seed(shape: s, hue: h) }

private struct Title: View {
    let ground: Ground, title: String, detail: String
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.system(size: 22, weight: .semibold)).foregroundStyle(ground.text)
            Text(detail).font(.system(size: 13)).foregroundStyle(ground.muted)
        }
    }
}

private struct Caption: View {
    let ground: Ground, text: String
    var body: some View { Text(text).font(.system(size: 11, weight: .medium)).foregroundStyle(ground.muted) }
}

private struct FinishSheet: View {
    let finish: MascotFinish, ground: Ground
    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            Title(ground: ground, title: "\(letter) · \(finish.label)", detail: detail)
            ForEach([showcase, showcase2], id: \.first!.0) { row in
                HStack(spacing: 36) {
                    ForEach(row, id: \.0) { s, h in
                        VStack(spacing: 8) {
                            Mascot3D(seed: seed(s, h), size: 120, finish: finish)
                            Caption(ground: ground, text: MascotShape(rawValue: s)!.label)
                        }
                    }
                }
            }
            Rectangle().fill(ground.line).frame(height: 1)
            smallRow("32 pt", 32)
            smallRow("24 pt", 24)
            HStack(spacing: 14) {
                Caption(ground: ground, text: "hoje, 24 pt").frame(width: 70, alignment: .leading)
                ForEach(MascotShape.everyday, id: \.self) { s in Mascot(seed: seed(s.rawValue, (s.rawValue * 5) % 12), size: 24) }
            }
            Rectangle().fill(ground.line).frame(height: 1)
            HStack(alignment: .bottom, spacing: 36) {
                ForEach(combos.prefix(4), id: \.0) { name, s, h, acc in
                    VStack(spacing: 8) {
                        Mascot3D(seed: seed(s, h), size: 120, finish: finish, accessories: acc).fitsAccessories(false)
                            .padding(.top, 52).padding(.horizontal, 10)
                        Caption(ground: ground, text: name)
                    }
                }
            }
        }
        .padding(40)
        .background(ground.bg)
        .environment(\.colorScheme, ground.dark ? .dark : .light)
    }

    private func smallRow(_ label: String, _ size: CGFloat) -> some View {
        HStack(spacing: 14) {
            Caption(ground: ground, text: label).frame(width: 70, alignment: .leading)
            ForEach(MascotShape.everyday, id: \.self) { s in
                Mascot3D(seed: seed(s.rawValue, (s.rawValue * 5) % 12), size: size, finish: finish)
            }
            Spacer().frame(width: 20)
            ForEach(combos.prefix(5), id: \.0) { _, s, h, acc in Mascot3D(seed: seed(s, h), size: size, finish: finish, accessories: acc) }
        }
    }

    private var letter: String { switch finish { case .clay: "A"; case .plush: "B"; case .vinyl: "C" } }
    private var detail: String {
        switch finish {
        case .clay: "Massinha: luz macia de cima à esquerda, borda um pouco mais escura, um brilho pequeno, sombra no chão."
        case .plush: "Pelúcia: fosca, granulado fino, borda com fiapos que pegam luz, sombreado bem suave."
        case .vinyl: "Vinil: brinquedo de designer, brilho nítido, reflexo na lateral, borda limpa."
        }
    }
}

private struct AccessorySheet: View {
    let ground: Ground
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Title(ground: ground, title: "Acessórios", detail: "Cada um preso ao contorno da forma (topo da cabeça, olhos, laterais, pescoço), no mesmo material do corpo.")
            HStack(spacing: 0) {
                Spacer().frame(width: 120)
                ForEach(MascotFinish.allCases, id: \.self) { f in
                    Text(f.label).font(.system(size: 14, weight: .semibold)).foregroundStyle(ground.text)
                        .frame(width: CGFloat(gridShapes.count) * 140, alignment: .leading)
                }
            }
            ForEach(MascotAccessory.allCases, id: \.self) { a in
                HStack(alignment: .bottom, spacing: 0) {
                    Text(a.label).font(.system(size: 13, weight: .medium)).foregroundStyle(ground.text).frame(width: 120, alignment: .leading).padding(.bottom, 50)
                    ForEach(MascotFinish.allCases, id: \.self) { f in
                        ForEach(gridShapes, id: \.0) { s, h in
                            Mascot3D(seed: seed(s, h), size: 110, finish: f, accessories: [a]).fitsAccessories(false)
                                .padding(.top, 50).frame(width: 140)
                        }
                    }
                }
            }
        }
        .padding(40)
        .background(ground.bg)
        .environment(\.colorScheme, ground.dark ? .dark : .light)
    }
}

private struct ComboSheet: View {
    let ground: Ground
    var body: some View {
        VStack(alignment: .leading, spacing: 26) {
            Title(ground: ground, title: "Bots vestidos", detail: "Combinações; abaixo, as mesmas em 32 e 24 pt (o corpo encolhe para caber o chapéu).")
            ForEach(MascotFinish.allCases, id: \.self) { f in
                VStack(alignment: .leading, spacing: 10) {
                    Text(f.label).font(.system(size: 14, weight: .semibold)).foregroundStyle(ground.text)
                    HStack(alignment: .bottom, spacing: 30) {
                        ForEach(combos, id: \.0) { name, s, h, acc in
                            VStack(spacing: 8) {
                                Mascot3D(seed: seed(s, h), size: 120, finish: f, accessories: acc).fitsAccessories(false).padding(.top, 52)
                                Caption(ground: ground, text: name)
                            }
                        }
                    }
                    HStack(spacing: 16) {
                        ForEach(combos, id: \.0) { _, s, h, acc in Mascot3D(seed: seed(s, h), size: 32, finish: f, accessories: acc) }
                        Spacer().frame(width: 20)
                        ForEach(combos, id: \.0) { _, s, h, acc in Mascot3D(seed: seed(s, h), size: 24, finish: f, accessories: acc) }
                    }
                }
            }
        }
        .padding(40)
        .background(ground.bg)
        .environment(\.colorScheme, ground.dark ? .dark : .light)
    }
}

/// What the app draws now (`Mascot`, Pelúcia): the eye styles, the three glasses, dressed Bots at every list size,
/// asleep, crowned and looking aside.
private struct ShippedSheet: View {
    let ground: Ground
    private let shapes: [(Int, Int)] = [(0, 3), (1, 1), (6, 4), (3, 8), (10, 6), (5, 0)]
    private let dressed: [(String, String)] = [
        ("Redondos", "m:1:9:beret,glasses"), ("Ovais", "m:0:5:ovalGlasses"), ("Escuros", "m:7:2:cap,sunglasses"),
        ("Pontinhos", "m:2:8:flower,beads"), ("Sonolentos", "m:4:9:scarf,sleepy"), ("Saltados", "m:0:2:bowTie,frog"),
        ("Saltados + escuros", "m:6:4:sunglasses,frog"), ("Saltados + redondos", "m:0:1:glasses,frog"), ("Festa", "m:10:6:partyHat,bowTie"), ("Bix", "m:12:3:headphones"),
    ]
    var body: some View {
        VStack(alignment: .leading, spacing: 26) {
            Title(ground: ground, title: "Pelúcia no app", detail: "Olhos: Grandes, Pontinhos, Sonolentos, Saltados. Óculos: redondos, ovais, escuros. Abaixo de 32 pt, menos fiapo e granulado.")
            ForEach(MascotEyes.allCases, id: \.self) { e in
                HStack(alignment: .bottom, spacing: 22) {
                    Text(e.label).font(.system(size: 13, weight: .medium)).foregroundStyle(ground.text).frame(width: 100, alignment: .leading)
                    ForEach(shapes, id: \.0) { s, h in Mascot(seed: MascotLook(shape: s, hue: h, eyes: e).seed, size: 88) }
                    Spacer().frame(width: 10)
                    Mascot(seed: MascotLook(shape: 0, hue: 3, eyes: e).seed, size: 88).asleep()
                    Mascot(seed: MascotLook(shape: 1, hue: 1, eyes: e).seed, size: 88).crowned(true)
                    Mascot(seed: MascotLook(shape: 6, hue: 4, eyes: e).seed, size: 88).looking(CGSize(width: 0.8, height: -0.3))
                }
            }
            Rectangle().fill(ground.line).frame(height: 1)
            HStack(alignment: .bottom, spacing: 26) {
                ForEach(dressed, id: \.0) { name, seed in
                    VStack(spacing: 8) { Mascot(seed: seed, size: 96); Caption(ground: ground, text: name) }
                }
            }
            ForEach([44, 32, 28, 24, 18] as [CGFloat], id: \.self) { size in
                HStack(spacing: 14) {
                    Caption(ground: ground, text: "\(Int(size)) pt").frame(width: 50, alignment: .leading)
                    ForEach(MascotShape.everyday, id: \.self) { s in Mascot(seed: seed(s.rawValue, (s.rawValue * 5) % 12), size: size) }
                    Spacer().frame(width: 16)
                    ForEach(dressed, id: \.0) { _, seed in Mascot(seed: seed, size: size) }
                }
            }
        }
        .padding(40)
        .background(ground.bg)
        .environment(\.colorScheme, ground.dark ? .dark : .light)
    }
}

@MainActor private func write<V: View>(_ view: V, _ name: String, to dir: URL) {
    let r = ImageRenderer(content: view.environment(\.displayScale, 2))
    r.scale = 2
    guard let cg = r.cgImage, let png = NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:]) else { return }
    try? png.write(to: dir.appendingPathComponent(name))
    print("wrote", name)
}

@MainActor func renderMascots3D(to dir: URL) {
    for dark in [false, true] {
        let g = Ground(dark: dark), tag = dark ? "dark" : "light"
        write(FinishSheet(finish: .clay, ground: g), "a-massinha-\(tag).png", to: dir)
        write(FinishSheet(finish: .plush, ground: g), "b-pelucia-\(tag).png", to: dir)
        write(FinishSheet(finish: .vinyl, ground: g), "c-vinil-\(tag).png", to: dir)
        write(AccessorySheet(ground: g), "acessorios-\(tag).png", to: dir)
        write(ComboSheet(ground: g), "combos-\(tag).png", to: dir)
        write(ShippedSheet(ground: g), "app-pelucia-\(tag).png", to: dir)
    }
}
