// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import UniformTypeIdentifiers
import BotKitUI

/// Suporte › "Sugerir uma ideia" and "Enviar feedback". An idea goes to roadmap_ideas, feedback to the
/// feedback table, and both show up in the admin panel. Feedback can carry the end of the agent's log,
/// with secrets already removed (LogScrubber); you see exactly what goes before sending. It can also carry one
/// picture (testers, 26/10: "não tem como anexar imagem"): picked, pasted or dropped, sent as a JPEG to the
/// same place as the iPhone's shake report (migration 43), so the admin panel shows it.
struct SuggestIdeaSheet: View {
    enum Kind { case idea, feedback }
    let kind: Kind
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var attachLogs = true
    @State private var showLogs = false
    @State private var logs = ""
    @State private var sending = false
    @State private var sent = false
    @State private var error: String?
    @State private var picture: NSImage?
    @State private var pictureJPEG: Data?

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var minimum: Int { kind == .idea ? 10 : 3 }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            Text(kind == .idea ? "Sugerir uma ideia" : "Enviar feedback").textStyle(.title).foregroundStyle(Color.text)
            if sent {
                Text(kind == .idea ? "Recebido. Obrigado! Toda ideia é lida antes de decidir o que entra no roadmap."
                                   : "Recebido. Obrigado! Se precisar de mais detalhes, a gente responde no seu e-mail.")
                    .textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                HStack { Spacer(); Button("Fechar") { dismiss() }.buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction) }
            } else {
                Text(kind == .idea ? "O que os Bots deviam fazer? Conte do seu jeito. A ideia vai para a lista que a gente lê antes de decidir o que entra no roadmap."
                                   : "Conte o que aconteceu ou o que podia ser melhor. A versão do app e do macOS vão junto.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                TextBox(kind == .idea ? "Ex.: os Bots podiam me avisar no WhatsApp quando uma rotina terminar" : "O que aconteceu, o que você esperava",
                        text: $text, minHeight: 150, limit: kind == .idea ? 2000 : 4000,
                        accessibilityLabel: kind == .idea ? "Sua ideia" : "Seu feedback")
                if kind == .feedback {
                    HStack(spacing: Space.sm) {
                        if let picture {
                            Image(nsImage: picture).resizable().aspectRatio(contentMode: .fill)
                                .frame(width: 72, height: 48).clipShape(RoundedRectangle(cornerRadius: Radius.sm))
                                .overlay(RoundedRectangle(cornerRadius: Radius.sm).strokeBorder(Color.border))
                                .accessibilityLabel("Imagem anexada")
                            Text("Uma imagem vai junto.").textStyle(.small).foregroundStyle(Color.textMuted)
                            Spacer()
                            Button("Tirar") { self.picture = nil; pictureJPEG = nil }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
                        } else {
                            Button("Anexar uma imagem") { pickPicture() }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
                            Button("Colar print") { pastePicture() }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
                                .help("Cole uma imagem copiada, por exemplo com ⌃⇧⌘4")
                            Text("Ou arraste uma imagem para cá.").textStyle(.caption).foregroundStyle(Color.textSubtle)
                        }
                    }
                    VStack(alignment: .leading, spacing: Space.xxs) {
                        Toggle("Anexar os registros do agente e do app", isOn: $attachLogs)
                        HStack(spacing: Space.xs) {
                            Text("O final do registro, sem senhas, chaves nem tokens.").textStyle(.caption).foregroundStyle(Color.textSubtle)
                            Button(showLogs ? "Esconder" : "Ver o que vai") {
                                if logs.isEmpty { logs = MacSetup.feedbackLog() }
                                showLogs.toggle()
                            }
                            .buttonStyle(.link).font(.caption)
                        }
                        if showLogs {
                            ScrollView { Text(logs.isEmpty ? "O registro está vazio." : logs).scaledFont(size: 11, design: .monospaced).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
                                .frame(height: 160).padding(Space.xs)
                                .background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.surface))
                        }
                    }
                }
                if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger) }
                HStack {
                    Spacer()
                    Button("Cancelar") { dismiss() }.buttonStyle(BotButtonStyle(.secondary)).keyboardShortcut(.cancelAction)
                    Button(sending ? "Enviando…" : (kind == .idea ? "Enviar ideia" : "Enviar feedback")) { send() }
                        .buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction)
                        .disabled(sending || trimmed.count < minimum)
                }
            }
        }
        .padding(Space.lg)
        .frame(width: 480)
        .dropDestination(for: Data.self) { items, _ in
            guard kind == .feedback, let data = items.first, let image = NSImage(data: data) else { return false }
            take(image); return true
        }
    }

    private func pickPicture() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.allowsMultipleSelection = false
        guard panel.runModal() == .OK, let url = panel.url, let image = NSImage(contentsOf: url) else { return }
        take(image)
    }

    private func pastePicture() {
        guard let image = NSImage(pasteboard: .general) else { error = "Não há imagem copiada. Copie um print e toque em Colar print."; return }
        take(image)
    }

    /// Any picture as a JPEG of at most 1920 px on its longer side, the one shape feedback.screenshot_path takes.
    private func take(_ image: NSImage) {
        guard let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { error = "Essa imagem não abriu. Tente outra."; return }
        let scale = min(1, 1920 / CGFloat(max(cg.width, cg.height)))
        let w = Int(CGFloat(cg.width) * scale), h = Int(CGFloat(cg.height) * scale)
        guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return }
        ctx.setFillColor(.white); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
        ctx.interpolationQuality = .high
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        guard let scaled = ctx.makeImage(),
              let data = NSBitmapImageRep(cgImage: scaled).representation(using: .jpeg, properties: [.compressionFactor: 0.85]) else { return }
        error = nil
        pictureJPEG = data
        picture = NSImage(cgImage: scaled, size: NSSize(width: w, height: h))
    }

    private func send() {
        guard let account = model.account, trimmed.count >= minimum else { return }
        sending = true; error = nil
        let body = String(trimmed.prefix(kind == .idea ? 2000 : 4000))
        Task {
            do {
                if kind == .idea { try await account.suggestIdea(body) }
                else {
                    let attached = attachLogs ? (logs.isEmpty ? MacSetup.feedbackLog() : logs) : nil
                    _ = try await account.sendFeedback(body, logs: attached, screenshot: pictureJPEG)
                }
                sent = true
            } catch { self.error = "Não deu para enviar agora. Tente de novo." }
            sending = false
        }
    }
}
