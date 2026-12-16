// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import CoreImage
import BotKitUI

/// A made-up QR (what botd crops from WhatsApp Web's page), as the PNG data URL the card gets.
@MainActor func fakeQR(_ text: String = "2@Bots-design-gallery,QR-de-exemplo") -> String {
    guard let f = CIFilter(name: "CIQRCodeGenerator") else { return "" }
    f.setValue(Data(text.utf8), forKey: "inputMessage"); f.setValue("M", forKey: "inputCorrectionLevel")
    guard let out = f.outputImage?.transformed(by: CGAffineTransform(scaleX: 8, y: 8)),
          let cg = CIContext().createCGImage(out, from: out.extent) else { return "" }
    return "data:image/png;base64," + NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:])!.base64EncodedString()
}

/// Every state of the QR sign-in card, one PNG each (design/login-qr/), plus all of them side by side.
@MainActor func renderQrLogin(to dir: URL) {
    let qr = fakeQR()
    let scan = "No WhatsApp do celular: Aparelhos conectados › Conectar um aparelho, e aponte a câmera para este código."
    let steps = "No WhatsApp do celular: Aparelhos conectados › Conectar um aparelho › Conectar com número de telefone, e digite este código."
    func card(_ state: String, _ stage: String, qr: String? = nil, code: String? = nil, why: String? = nil, numberError: String? = nil, numberFirst: Bool = false) -> some View {
        QrLoginCard(title: "Entrar no WhatsApp", site: "WhatsApp", state: state, stage: stage, qr: qr, code: code, why: why, numberError: numberError,
                    scan: scan, steps: steps, phone: true, numberFirst: numberFirst) { _ in }
            .frame(width: 400).padding(Space.lg).background(Color.bg)
    }
    let states: [(String, AnyView)] = [
        ("1-mac-qr.png", AnyView(card("waiting", "qr", qr: qr))),
        ("2-iphone-numero.png", AnyView(card("waiting", "qr", qr: qr, numberFirst: true))),
        ("3-numero-recusado.png", AnyView(card("waiting", "number", numberError: "O WhatsApp não aceitou esse número. Confira o código do país e tente de novo.", numberFirst: true))),
        ("4-pedindo-codigo.png", AnyView(card("waiting", "phone"))),
        ("5-codigo.png", AnyView(card("waiting", "code", code: "K7Q2-M9XA", numberFirst: true))),
        ("6-pronto-entrou.png", AnyView(card("done", "code"))),
        ("7-falhou.png", AnyView(card("waiting", "failed", why: "Não achei “Entrar com número de telefone” no WhatsApp."))),
        ("8-na-tela.png", AnyView(card("escalated", "failed"))),
    ]
    for (name, view) in states { renderView(view, name: name, to: dir) }
    renderView(HStack(alignment: .top, spacing: 0) { ForEach(states.indices, id: \.self) { states[$0].1 } }, name: "todos.png", to: dir)
}
