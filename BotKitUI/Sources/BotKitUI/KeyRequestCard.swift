// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// A Bot asking for an API key or token (ElevenLabs, Notion…): a hidden field right in the chat, and
/// the key goes to the Mac, never into the conversation (Grok idea 3, Alex 22/10). The Bot only gets
/// its name. Once saved the card turns into one line with the last 4 characters, so you know which one.
public struct KeyRequestCard: View {
    public enum Status: String { case pending, saved, dismissed }

    let name: String
    let why: String
    let hint: String
    let status: Status
    let last4: String?
    let save: (String) async -> String?
    let dismiss: () async -> Void
    @State private var value = ""
    @State private var working = false
    @State private var failure: String?

    /// `save` answers nil when the key reached the Mac, or what went wrong.
    public init(name: String, why: String, hint: String, status: Status, last4: String?,
                save: @escaping (String) async -> String?, dismiss: @escaping () async -> Void) {
        self.name = name; self.why = why; self.hint = hint; self.status = status; self.last4 = last4
        self.save = save; self.dismiss = dismiss
    }

    public var body: some View {
        Group {
            switch status {
            case .pending: form
            case .saved: line("\(name) guardada no Mac", detail: last4.map { "····\($0)" }, icon: "checkmark.seal.fill", color: .success)
            case .dismissed: line("Chave \(name) não enviada", detail: nil, icon: "key.slash", color: .textMuted)
            }
        }
        .animation(.easeOut(duration: Motion.fast), value: status)
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.sm) {
                Image(systemName: "key.fill").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.warning)
                    .frame(width: 26, height: 26).background(Circle().fill(Color.warning.opacity(0.14)))
                Text("Chave \(name)").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
            }
            if !why.isEmpty {
                Text(why).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            }
            FloatingField("Cole a chave aqui", text: $value, secure: true, mono: true) { submit() }
            if !hint.isEmpty {
                Label(hint, systemImage: "questionmark.circle").textStyle(.caption).foregroundStyle(Color.textSubtle)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Label("Fica só no seu Mac. O Bot usa a chave sem nunca ver o valor.", systemImage: "lock.fill")
                .textStyle(.caption).foregroundStyle(Color.textSubtle)
            if let failure {
                Text(failure).textStyle(.caption).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: Space.xs) {
                Button("Agora não") { Task { working = true; await dismiss(); working = false } }
                    .buttonStyle(CardButtonStyle(.outline))
                Button { submit() } label: {
                    if working { ProgressView().controlSize(.small) } else { Text("Guardar") }
                }
                .buttonStyle(CardButtonStyle(.primary))
                .disabled(value.trimmingCharacters(in: .whitespacesAndNewlines).count < 4)
            }
            .disabled(working)
        }
        .padding(Space.md)
        .frame(maxWidth: 440, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
    }

    private func submit() {
        let v = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard v.count >= 4, !working else { return }
        Task {
            working = true; failure = nil
            failure = await save(v)
            if failure == nil { value = "" }
            working = false
        }
    }

    /// Saved or turned down: one line, like the plan card folded.
    private func line(_ text: String, detail: String?, icon: String, color: Color) -> some View {
        HStack(spacing: Space.sm) {
            Image(systemName: icon).font(.system(size: 12, weight: .semibold)).foregroundStyle(color)
            Text(text).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
            if let detail { Text(detail).textStyle(.small).monospaced().foregroundStyle(Color.textMuted) }
        }
        .padding(.horizontal, Space.md).scaledHeight(32, like: .small)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
        .accessibilityElement(children: .combine)
    }
}
