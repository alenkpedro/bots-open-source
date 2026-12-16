// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import CryptoKit
import BotKitUI

#if os(macOS)
// Apps conectados (botd/src/app-api.ts): another app on this Mac reads your Bots (their memories and
// their work as it happens) with a key of its own, only reading (Pessoa2, 23/10). The key is shown
// once; this file keeps only its sha256. Revoking removes the line and botd refuses it at once.
enum AppKeys {
    struct Entry: Codable, Identifiable, Hashable { var id: String; var name: String; var hash: String; var created_at: String }

    static let file = MacSetup.support.appending(path: "app-keys.json")
    static let usedFile = MacSetup.support.appending(path: "app-keys-used.json")
    static let infoFile = MacSetup.support.appending(path: "app-api.json")

    static func all() -> [Entry] {
        guard let data = try? Data(contentsOf: file) else { return [] }
        return (try? JSONDecoder().decode([Entry].self, from: data)) ?? []
    }
    /// When botd last saw each key (it writes this file at most once a minute).
    static func lastUsed() -> [String: Date] {
        guard let data = try? Data(contentsOf: usedFile), let raw = try? JSONDecoder().decode([String: String].self, from: data) else { return [:] }
        let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return raw.compactMapValues { iso.date(from: $0) }
    }
    /// Where botd listens (it picks another port when its usual one is taken).
    static func address() -> String {
        guard let data = try? Data(contentsOf: infoFile), let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let url = json["url"] as? String else { return "http://127.0.0.1:4518/v1" }
        return url
    }

    /// A new key for an app: returns it (to show once); only its hash is saved.
    static func create(name: String) throws -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { throw CocoaError(.fileWriteUnknown) }
        let key = "bk_" + bytes.map { String(format: "%02x", $0) }.joined()
        let entry = Entry(id: UUID().uuidString.lowercased(), name: name, hash: hash(key), created_at: ISO8601DateFormatter().string(from: Date()))
        try save(all() + [entry])
        return key
    }
    static func revoke(_ id: String) throws { try save(all().filter { $0.id != id }) }

    static func hash(_ key: String) -> String { SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined() }

    /// Only the app writes this file; 0600 before it holds anything, put in place in one step.
    private static func save(_ entries: [Entry]) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        let tmp = file.path + ".app.tmp"
        unlink(tmp)
        guard FileManager.default.createFile(atPath: tmp, contents: try JSONEncoder().encode(entries), attributes: [.posixPermissions: 0o600]) else { throw CocoaError(.fileWriteUnknown) }
        guard rename(tmp, file.path) == 0 else { unlink(tmp); throw CocoaError(.fileWriteUnknown) }
    }
}

/// The section in Conectar apps: one row per app with its key, Revogar on each, and Nova chave.
struct AppKeysSettings: View {
    @State private var keys = AppKeys.all()
    @State private var used = AppKeys.lastUsed()
    @State private var naming = false
    @State private var name = ""
    @State private var shown: (name: String, key: String)?
    @State private var revoking: AppKeys.Entry?
    @State private var copied = false
    @State private var error: String?

    var body: some View {
        VStack(spacing: 0) {
            ForEach(keys) { k in
                HStack(spacing: Space.sm) {
                    AppLogo(domain: nil, symbol: "key.horizontal", size: 32)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(k.name).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                        Text(usedLine(k)).textStyle(.caption).foregroundStyle(Color.textMuted)
                    }
                    Spacer(minLength: Space.sm)
                    Button("Revogar", role: .destructive) { revoking = k }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
                        .accessibilityLabel("Revogar a chave de \(k.name)")
                }
                .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                Divider().overlay(Color.border.opacity(0.6)).padding(.leading, 56)
            }
            if let shown {
                // Shown once: this Mac keeps only its hash, so a lost key is revoked and made again.
                VStack(alignment: .leading, spacing: Space.xs) {
                    Text("Chave de \(shown.name). Copie agora: ela não aparece de novo.").textStyle(.caption).foregroundStyle(Color.textMuted)
                    HStack(spacing: Space.xs) {
                        Text(shown.key).textStyle(.caption).monospaced().textSelection(.enabled).lineLimit(1).truncationMode(.middle)
                            .foregroundStyle(Color.text)
                        Spacer(minLength: 0)
                        Button(copied ? "Copiada" : "Copiar") {
                            NSPasteboard.general.clearContents(); NSPasteboard.general.setString(shown.key, forType: .string); copied = true
                        }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
                        Button("Pronto") { self.shown = nil; copied = false }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
                    }
                    Text("Endereço: \(AppKeys.address()) · envie a chave em Authorization: Bearer").textStyle(.caption).foregroundStyle(Color.textSubtle)
                        .textSelection(.enabled)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                Divider().overlay(Color.border.opacity(0.6))
            }
            HStack(spacing: Space.sm) {
                AppLogo(domain: nil, symbol: "plus", size: 32)
                VStack(alignment: .leading, spacing: 1) {
                    Text(keys.isEmpty ? "Nenhum app conectado" : "Outro app").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text)
                    Text("Um app deste Mac lê os Bots, as memórias e os trabalhos ao vivo. Só lê.").textStyle(.caption).foregroundStyle(Color.textMuted)
                }
                Spacer(minLength: Space.sm)
                Button("Nova chave") { name = ""; naming = true }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
            }
            .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
            if let error {
                Text(error).textStyle(.caption).foregroundStyle(Color.textMuted)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 56).padding(.trailing, Space.md).padding(.bottom, Space.sm)
            }
        }
        // The same window as the rest of Ajustes, not the system's text alert (Alex, 30/10).
        .sheet(isPresented: $naming) {
            ModalSheet(symbol: "key.fill", tint: .accent, title: "Nova chave",
                       subtitle: "O app vai poder ler os Bots, as memórias e os trabalhos, sem mandar nada. Grupos com colegas ficam de fora.", width: 420) {
                // The app's floating field, like the other sheets', not the system's rounded box (10/11).
                FloatingField("Nome do app (ex.: App do Pessoa2)", text: $name, autofocus: true) {
                    if !name.trimmingCharacters(in: .whitespaces).isEmpty { naming = false; create() }
                }
            } footer: {
                ModalButtons(action: "Criar", enabled: !name.trimmingCharacters(in: .whitespaces).isEmpty, onCancel: { naming = false }) { naming = false; create() }
            }
        }
        .confirmSheet(item: $revoking, symbol: "key.slash", title: { "Revogar a chave de \($0.name)?" },
                      message: { _ in "O app para de ler na hora. Para voltar, crie uma chave nova." }, action: { _ in "Revogar" }) { revoke($0) }
        // botd writes "último uso" now and then: read it again while the window is open.
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                used = AppKeys.lastUsed()
            }
        }
    }

    private func usedLine(_ k: AppKeys.Entry) -> String {
        guard let last = used[k.id] else { return "Só leitura · ainda não usada" }
        return "Só leitura · último uso " + last.formatted(.relative(presentation: .named))
    }

    private func create() {
        let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let key = try AppKeys.create(name: clean.isEmpty ? "App sem nome" : clean)
            shown = (clean.isEmpty ? "App sem nome" : clean, key); copied = false; error = nil
            keys = AppKeys.all()
        } catch { self.error = "Não deu para criar a chave: \(error.localizedDescription)" }
    }

    private func revoke(_ k: AppKeys.Entry) {
        do { try AppKeys.revoke(k.id); keys = AppKeys.all(); error = nil; if shown?.name == k.name { shown = nil } }
        catch { self.error = "Não deu para revogar: \(error.localizedDescription)" }
        revoking = nil
    }
}
#endif
