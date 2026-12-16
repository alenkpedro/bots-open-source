// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import UIKit
import SwiftUI
import UniformTypeIdentifiers
import Intents
import Supabase
import BotKitUI

/// "Compartilhar → Bots": what you shared (photos, a link, text, files) goes to the Bot or group you
/// pick, with a line of your own, straight from the other app. Sent as you (the sign-in the
/// Bots app keeps in the App Group), so the Bot starts on it right away.
final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        // A Bot tapped in the share sheet's top row (ShareSuggestions in the app): straight to its chat.
        let suggested = extensionContext?.intent as? INSendMessageIntent
        let direct = suggested?.conversationIdentifier.map { id in
            SharedGroup.targets().first { $0.conversationId == id }
                // Not in the list the app left (it changed since): the chat still is the id.
                ?? SharedGroup.Target(conversationId: id, title: suggested?.speakableGroupName?.spokenPhrase ?? "Bot",
                                      seed: suggested?.speakableGroupName?.spokenPhrase ?? id, photo: nil, isGroup: (suggested?.recipients ?? []).isEmpty)
        }
        let view = ShareView(items: items, sender: ShareSender.make(), direct: direct) { [weak self] sent in
            if sent { self?.extensionContext?.completeRequest(returningItems: nil) }
            else { self?.extensionContext?.cancelRequest(withError: NSError(domain: "Bots", code: 0)) }
        }
        let host = UIHostingController(rootView: view)
        addChild(host)
        host.view.frame = self.view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        self.view.addSubview(host.view)
        host.didMove(toParent: self)
    }
}

/// What was shared, read out of the other app's items.
struct SharedThing: Identifiable {
    let id = UUID()
    enum Kind { case image(Data, String), file(URL), link(URL), text(String) }
    let kind: Kind
}

enum ShareReader {
    static func read(_ items: [NSExtensionItem]) async -> [SharedThing] {
        var out: [SharedThing] = []
        for provider in items.flatMap({ $0.attachments ?? [] }) {
            if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier),
               let data = try? await provider.loadDataRepresentation(for: .image) {
                let ext = provider.registeredContentTypes.first { $0.conforms(to: .image) }?.preferredFilenameExtension ?? "jpg"
                out.append(SharedThing(kind: .image(data, ext)))
            } else if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier),
                      let url = try? await provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier) as? URL {
                out.append(SharedThing(kind: .file(url)))
            } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
                      let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL {
                out.append(SharedThing(kind: .link(url)))
            } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
                      let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
                out.append(SharedThing(kind: .text(text)))
            }
        }
        return out
    }
}

extension NSItemProvider {
    func loadDataRepresentation(for type: UTType) async throws -> Data {
        try await withCheckedThrowingContinuation { c in
            _ = loadDataRepresentation(forTypeIdentifier: type.identifier) { data, error in
                if let data { c.resume(returning: data) } else { c.resume(throwing: error ?? CocoaError(.fileReadUnknown)) }
            }
        }
    }
}

/// Sends as you: uploads files to your Storage folder, registers them, then the message.
struct ShareSender {
    let client: SupabaseClient

    /// The paired computer (Bots local: the data lives there), through the bridge, with the session the app keeps for
    /// it in the App Group. Not paired yet: nil, and the sheet says to open the app.
    static func make() -> ShareSender? {
        guard SharedGroup.canShare, let c = PairedComputer.config, let base = URL(string: c.url), let dir = PairedComputer.sessionDir else { return nil }
        return ShareSender(client: SupabaseClient(supabaseURL: base, supabaseKey: c.key,
                                                  options: SupabaseClientOptions(auth: .init(storage: FileSessionStorage(dir: dir, legacy: false), autoRefreshToken: false))))
    }

    /// A session kept for the paired computer (nothing asked over the network: the Mac may be off right now).
    func signedIn() async -> Bool { client.auth.currentSession != nil }

    func send(_ things: [SharedThing], note: String, to target: SharedGroup.Target) async throws {
        let uid = try await client.auth.session.user.id.uuidString.lowercased()
        var lines: [String] = note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? [] : [note.trimmingCharacters(in: .whitespacesAndNewlines)]
        var attachments: [[String: String]] = []
        for (i, thing) in things.enumerated() {
            switch thing.kind {
            case .link(let url): lines.append(url.absoluteString)
            case .text(let text): lines.append(text)
            case .image(let data, let ext):
                attachments.append(try await upload(data, name: "Imagem \(i + 1).\(ext)", uid: uid, target: target))
            case .file(let url):
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                attachments.append(try await upload(try Data(contentsOf: url), name: url.lastPathComponent, uid: uid, target: target))
            }
        }
        // "via": the chat writes "Enviado pela folha de compartilhar" under it (Message.viaShareSheet).
        struct Payload: Encodable { var via = "share_sheet"; let attachments: [[String: String]]? }
        struct Params: Encodable { let p_conversation: String; let p_body: String; let p_client_id: String; let p_payload: Payload }
        try await client.rpc("send_message", params: Params(p_conversation: target.conversationId, p_body: lines.joined(separator: "\n\n"),
                                                              p_client_id: UUID().uuidString, p_payload: Payload(attachments: attachments.isEmpty ? nil : attachments))).execute()
    }

    private func upload(_ data: Data, name: String, uid: String, target: SharedGroup.Target) async throws -> [String: String] {
        guard data.count <= 150 * 1024 * 1024 else { throw CocoaError(.fileWriteOutOfSpace) }
        let safe = name.replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression)
        let stored = "\(UUID().uuidString.prefix(6).lowercased())-\(safe)"
        let mime = UTType(filenameExtension: (name as NSString).pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let path = "\(uid)/\(stored)"
        try await client.storage.from("uploads").upload(path, data: data, options: FileOptions(contentType: mime))
        struct Row: Encodable { let user_id: String; let conversation_id: String; let origin = "user_upload"; let name: String; let mime: String; let size_bytes: Int; let local_path: String; let storage_path: String }
        struct Id: Decodable { let id: String }
        let made: Id = try await client.from("files")
            .insert(Row(user_id: uid, conversation_id: target.conversationId, name: name, mime: mime, size_bytes: data.count,
                        local_path: "/BotComputer/workspace/anexos/\(stored)", storage_path: path))
            .select("id").single().execute().value
        return ["file_id": made.id, "name": name, "path": "anexos/\(stored)", "mime": mime, "storage_path": path]
    }
}

struct ShareView: View {
    let items: [NSExtensionItem]
    let sender: ShareSender?
    /// The Bot tapped in the share sheet's top row: a short confirm for it instead of the list.
    @State var direct: SharedGroup.Target?
    let done: (Bool) -> Void
    @State private var things: [SharedThing] = []
    @State private var targets = SharedGroup.targets()
    @State private var picked: SharedGroup.Target?
    @State private var note = ""
    @State private var busy = false
    @State private var problem: String?
    @State private var signedIn = true

    var body: some View {
        NavigationStack {
            Group {
                if sender == nil || !signedIn || (targets.isEmpty && direct == nil) {
                    ContentUnavailableView("Abra o Bots primeiro", systemImage: "person.crop.circle.badge.exclamationmark",
                                           description: Text("Entre na sua conta no app Bots e pareie com o seu Mac; depois dá para compartilhar com seus Bots daqui."))
                } else if let direct {
                    confirm(direct)
                } else {
                    List {
                        Section {
                            summary
                            TextField("Escreva algo para o Bot (opcional)", text: $note, axis: .vertical).lineLimit(1...4)
                        }
                        Section("Mandar para") {
                            ForEach(targets) { t in
                                Button { picked = t } label: {
                                    HStack(spacing: Space.sm) {
                                        BotAvatar(name: t.title, seed: t.seed, size: 30, photo: t.photo)
                                        Text(t.title).foregroundStyle(Color.text).lineLimit(1)
                                        Spacer()
                                        if picked == t { Image(systemName: "checkmark").foregroundStyle(Color.link) }
                                    }
                                }
                            }
                        }
                        if let problem { Text(problem).foregroundStyle(Color.danger) }
                    }
                }
            }
            .navigationTitle(direct.map { "Mandar para \($0.title)" } ?? "Mandar para um Bot")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { done(false) } }
                // The confirm has its own big Enviar; the toolbar one is for the list.
                if direct == nil {
                    ToolbarItem(placement: .confirmationAction) {
                        if busy { ProgressView() } else { Button("Enviar", action: send).disabled(picked == nil || things.isEmpty) }
                    }
                }
            }
        }
        .task {
            things = await ShareReader.read(items)
            signedIn = await sender?.signedIn() ?? false
            picked = direct ?? targets.first
        }
    }

    /// One tap: who it goes to, what goes, an optional line, and Enviar right under your thumb.
    private func confirm(_ target: SharedGroup.Target) -> some View {
        ScrollView {
            VStack(spacing: Space.lg) {
                VStack(spacing: Space.sm) {
                    BotAvatar(name: target.title, seed: target.seed, size: 64, photo: target.photo, badge: false)
                    Text(target.title).font(.headline).foregroundStyle(Color.text).lineLimit(1)
                }
                .padding(.top, Space.md)
                thumbnails
                summary.frame(maxWidth: .infinity, alignment: .leading)
                TextField("Escreva algo para o Bot (opcional)", text: $note, axis: .vertical)
                    .lineLimit(1...4)
                    .padding(Space.md)
                    .background(Color.surface, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                if let problem { Text(problem).foregroundStyle(Color.danger).frame(maxWidth: .infinity, alignment: .leading) }
                Button(action: send) {
                    Group { if busy { ProgressView().tint(.white) } else { Text("Enviar").font(.headline) } }
                        .frame(maxWidth: .infinity).frame(height: 30)
                }
                .buttonStyle(.borderedProminent).controlSize(.large)
                .tint(Color.bubbleUser)   // your message's blue, white text on any Bot
                .keyboardShortcut(.defaultAction)
                .disabled(busy || things.isEmpty)
                Button("Mandar para outro Bot") { withAnimation { direct = nil } }
                    .font(.subheadline).foregroundStyle(Color.link)
            }
            .padding(.horizontal, Space.lg)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    /// The pictures themselves (a print, usually), small, so you see what's going before it goes.
    private var thumbnails: some View {
        let images: [UIImage] = things.compactMap {
            if case .image(let data, _) = $0.kind { UIImage(data: data)?.preparingThumbnail(of: CGSize(width: 360, height: 360)) } else { nil }
        }
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Space.sm) {
                ForEach(images.indices, id: \.self) { i in
                    Image(uiImage: images[i]).resizable().scaledToFill()
                        .frame(width: images.count == 1 ? 160 : 96, height: images.count == 1 ? 200 : 120)
                        .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                }
            }
            .frame(maxWidth: .infinity)
        }
        .opacity(images.isEmpty ? 0 : 1)
        .frame(height: images.isEmpty ? 0 : nil)
    }

    private var summary: some View {
        let images = things.filter { if case .image = $0.kind { true } else { false } }.count
        let files = things.filter { if case .file = $0.kind { true } else { false } }.count
        let links = things.compactMap { if case .link(let u) = $0.kind { u } else { nil } }
        let texts = things.compactMap { if case .text(let t) = $0.kind { t } else { nil } }
        var parts: [String] = []
        if images > 0 { parts.append(images == 1 ? "1 imagem" : "\(images) imagens") }
        if files > 0 { parts.append(files == 1 ? "1 arquivo" : "\(files) arquivos") }
        return VStack(alignment: .leading, spacing: 4) {
            if !parts.isEmpty { Label(parts.joined(separator: " e "), systemImage: "paperclip") }
            ForEach(links, id: \.self) { Label($0.host() ?? $0.absoluteString, systemImage: "link").lineLimit(1) }
            ForEach(texts, id: \.self) { Text($0).lineLimit(3).foregroundStyle(Color.textMuted) }
            if things.isEmpty { Text("Lendo o que você compartilhou…").foregroundStyle(Color.textMuted) }
        }
    }

    private func send() {
        guard let sender, let picked else { return }
        busy = true; problem = nil
        Task {
            do {
                try await sender.send(things, note: note, to: picked)
                ShareSuggestions.donate(picked)   // it moves up the share sheet's row
                done(true)
            }
            catch { problem = "Não deu para enviar. Seu computador está desligado ou sem internet? Tente de novo quando ele voltar."; busy = false }
        }
    }
}
