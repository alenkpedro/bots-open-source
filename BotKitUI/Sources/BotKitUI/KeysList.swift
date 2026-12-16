// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// Ajustes › Chaves: the API keys the Bots use (botd keys.ts), each by its name and last 4 characters,
/// never the whole value, with Trocar and Apagar, and Nova chave. The same rows on the Mac and the iPhone.
public struct KeysList: View {
    public struct Key: Hashable, Identifiable, Sendable {
        public let name: String
        public let last4: String
        public var id: String { name }
        public init(name: String, last4: String) { self.name = name; self.last4 = last4 }
    }

    /// nil while it asks the Mac.
    let keys: [Key]?
    /// Why the list couldn't come (the Mac off…).
    let failure: String?
    /// Asking the Mac again after a failure (Tentar de novo).
    var retry: (() -> Void)? = nil
    public func retrying(_ f: @escaping () -> Void) -> Self { var c = self; c.retry = f; return c }
    let save: (_ name: String, _ value: String) async -> String?
    let delete: (_ name: String) async -> String?
    /// The key being changed ("" for a new one), nil when no editor is open.
    @State private var editing: String?
    @State private var name = ""
    @State private var value = ""
    @State private var working = false
    @State private var error: String?
    @State private var confirmDelete: String?

    /// `save` and `delete` answer nil when done, or what went wrong.
    public init(keys: [Key]?, failure: String?, save: @escaping (String, String) async -> String?, delete: @escaping (String) async -> String?) {
        self.keys = keys; self.failure = failure; self.save = save; self.delete = delete
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let failure {
                ErrorState("Não deu para ver as chaves", line: failure, retry: retry)
            } else if let keys {
                if keys.isEmpty && editing == nil {
                    EmptyState("Nenhuma chave ainda", line: "Quando um Bot precisar de uma, ele pede no chat. Ou guarde uma aqui.", compact: true)
                }
                ForEach(keys) { k in
                    if editing == k.name { editor } else { row(k) }
                    Rectangle().fill(Color.border.opacity(0.5)).frame(height: 1).padding(.leading, Space.md)
                }
                if editing == "" { editor } else {
                    Button { open("") } label: {
                        Label("Nova chave", systemImage: "plus").textStyle(.body).fontWeight(.medium).foregroundStyle(Color.link)
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).padding(.horizontal, Space.md)
                }
            } else {
                LoadingRows(3, avatar: false)
            }
        }
        .animation(.easeOut(duration: Motion.fast), value: editing)
        .confirmationDialog("Apagar a chave \(confirmDelete ?? "")?", isPresented: Binding(get: { confirmDelete != nil }, set: { if !$0 { confirmDelete = nil } })) {
            Button("Apagar", role: .destructive) {
                guard let n = confirmDelete else { return }
                Task { working = true; error = await delete(n); working = false }
            }
        } message: { Text("Os Bots que usam essa chave vão pedir de novo quando precisarem.") }
    }

    private func row(_ k: Key) -> some View {
        HStack(spacing: Space.sm) {
            Image(systemName: "key.fill").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.warning)
                .frame(width: 28, height: 28).background(Circle().fill(Color.warning.opacity(0.14)))
            VStack(alignment: .leading, spacing: 1) {
                Text(k.name).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                Text("····\(k.last4)").textStyle(.small).monospaced().foregroundStyle(Color.textMuted)
            }
            Spacer(minLength: Space.sm)
            Button("Trocar") { open(k.name) }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
            Button { confirmDelete = k.name } label: {
                Image(systemName: "trash").font(.system(size: 13)).foregroundStyle(Color.textMuted).frame(width: 30, height: 30).contentShape(Rectangle())
            }
            .buttonStyle(.plain).accessibilityLabel("Apagar \(k.name)")
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        .disabled(working)
    }

    private var editor: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            if editing == "" {
                FloatingField("Nome (como ELEVENLABS_KEY)", text: $name, mono: true)
            } else {
                Text("Nova chave para \(editing ?? "")").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
            }
            FloatingField("Cole a chave aqui", text: $value, secure: true, mono: true) { submit() }
            if let error { Text(error).textStyle(.caption).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true) }
            HStack(spacing: Space.xs) {
                Button("Cancelar") { editing = nil; error = nil }.buttonStyle(CardButtonStyle(.outline))
                Button { submit() } label: { if working { ProgressView().controlSize(.small) } else { Text("Guardar") } }
                    .buttonStyle(CardButtonStyle(.primary))
                    .disabled(value.trimmingCharacters(in: .whitespacesAndNewlines).count < 4 || cleanName.isEmpty)
            }
            .disabled(working)
        }
        .padding(Space.md)
    }

    /// ELEVENLABS_KEY from "elevenlabs key": capitals, spaces and dashes as _.
    private var cleanName: String {
        let n = (editing == "" ? name : editing ?? "").uppercased()
            .replacingOccurrences(of: " ", with: "_").replacingOccurrences(of: "-", with: "_")
        return n.range(of: "^[A-Z][A-Z0-9_]{1,40}$", options: .regularExpression) != nil ? n : ""
    }

    private func open(_ key: String) { editing = key; name = ""; value = ""; error = nil }

    private func submit() {
        let v = value.trimmingCharacters(in: .whitespacesAndNewlines), n = cleanName
        guard v.count >= 4, !n.isEmpty, !working else { return }
        Task {
            working = true; error = nil
            error = await save(n, v)
            working = false
            if error == nil { editing = nil; value = "" }
        }
    }

    private func note(_ text: String, icon: String, color: Color) -> some View {
        Label(text, systemImage: icon).textStyle(.small).foregroundStyle(color)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
    }
}
