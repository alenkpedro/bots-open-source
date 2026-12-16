// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Encolhe uma foto de perfil: lê a imagem de um arquivo, deixa quadrada em até 224 px (a maior foto do app
// tem 112 pt, ou seja 224 px em tela Retina), pinta o fundo de branco (JPEG não tem transparência) e grava em JPEG 0,7.
// Uso: swiftc -O encolher-foto.swift -o encolher-foto && ./encolher-foto entrada saida.jpg
import AppKit

let args = CommandLine.arguments
guard args.count == 3, let src = NSImage(contentsOfFile: args[1]),
      let cg = src.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    FileHandle.standardError.write("não consegui abrir a imagem\n".data(using: .utf8)!); exit(1)
}
let w = CGFloat(cg.width), h = CGFloat(cg.height), s = min(w, h), side = min(224, s)
guard let square = cg.cropping(to: CGRect(x: (w - s) / 2, y: (h - s) / 2, width: s, height: s)),
      let ctx = CGContext(data: nil, width: Int(side), height: Int(side), bitsPerComponent: 8, bytesPerRow: 0,
                          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { exit(1) }
ctx.setFillColor(.white)
ctx.fill(CGRect(x: 0, y: 0, width: side, height: side))
ctx.interpolationQuality = .high
ctx.draw(square, in: CGRect(x: 0, y: 0, width: side, height: side))
guard let out = ctx.makeImage(),
      let jpg = NSBitmapImageRep(cgImage: out).representation(using: .jpeg, properties: [.compressionFactor: 0.7]) else { exit(1) }
try! jpg.write(to: URL(fileURLWithPath: args[2]))
