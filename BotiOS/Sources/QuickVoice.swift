// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// "Falar com o Bot" (the Action Button, Control Center, Siri): the Bot's chat opens with this on top,
/// already listening. You speak; Enviar (or the Action Button again) sends it as a message, and the
/// answer comes in the chat like any other, with its notice when the Bot is done.
struct QuickVoiceSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accentColors) private var accent
    let conversationId: String
    @State private var dictation = Dictation()
    @State private var text = ""
    @State private var sent = false

    private var bot: Bot? { model.conversations[conversationId]?.botIds.first.flatMap { model.bots[$0] } }

    var body: some View {
        VStack(spacing: Space.lg) {
            if let bot {
                BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 56, state: dictation.isListening ? .working : .idle, photo: bot.avatarUrl)
                Text("Falando com \(bot.name)").textStyle(.title).foregroundStyle(Color.text)
            }
            ScrollView {
                Text(text.isEmpty ? status : text)
                    .textStyle(.body).foregroundStyle(text.isEmpty ? Color.textMuted : Color.text)
                    .frame(maxWidth: .infinity, alignment: .center).multilineTextAlignment(.center)
            }
            .frame(maxHeight: 160)
            // How loud you are, so you see it's listening.
            Capsule().fill(accent.fill.opacity(0.25 + dictation.level * 0.75))
                .frame(width: 60 + dictation.level * 140, height: 6).animation(.easeOut(duration: 0.1), value: dictation.level)
            HStack(spacing: Space.md) {
                Button("Cancelar") { dictation.stop(cancel: true); close() }
                    .buttonStyle(BotButtonStyle(.secondary, size: .lg))
                Button("Enviar") { send() }
                    .buttonStyle(BotButtonStyle(.primary, size: .lg))
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(Space.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.bg)
        .onAppear { dictation.start(current: "") { text = $0 } }
        .onDisappear { if !sent { dictation.stop(cancel: true) } ; model.quickVoice = nil }
        // The Action Button pressed again: send what was said.
        .onChange(of: model.quickVoiceSend) { send() }
    }

    private var status: String {
        switch dictation.state {
        case .denied(let why), .failed(let why): return why
        case .downloading: return "Baixando o reconhecimento de voz…"
        default: return "Pode falar…"
        }
    }

    private func send() {
        let said = text.trimmingCharacters(in: .whitespacesAndNewlines)
        dictation.stop()
        guard !said.isEmpty, !sent else { if said.isEmpty { close() }; return }
        sent = true
        Haptics.light()   // sending taps the same everywhere (it was medium here; review, 09/11)
        model.send(said, to: conversationId)
        close()
    }

    private func close() { model.quickVoice = nil; dismiss() }
}
