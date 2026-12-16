// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

// The iPhone app comes from AltStore (a source on the project's Pages site, written by
// scripts/release.sh). When the source has a newer build than this one, the conversation list
// shows a row; tapping it opens AltStore on that source, where "Atualizar" does the rest.

@MainActor @Observable
final class PhoneUpdates {
    static let shared = PhoneUpdates()
    /// "Bots Dev" checks and opens its secret source (scripts/release-dev.sh) instead.
    static let source = DevChannel.feed?.absoluteString ?? "https://updates.example.invalid/bots/updates/altstore.json"
    static let ipa = "https://github.com/example/bots/releases/latest/download/Bots.ipa"
    /// A page where people pick their store and it opens the source there (AltDirect, open source).
    static let picker = "https://altdirect.app/?url=" + source
    private(set) var newer: String?

    func check() async {
        guard DirectServer.current == nil, MacLink.config != nil else { newer = nil; return }
        struct Source: Decodable { struct App: Decodable { struct V: Decodable { let version: String }; let bundleIdentifier: String; let versions: [V] }; let apps: [App] }
        guard let url = URL(string: Self.source),
              let (data, _) = try? await URLSession.shared.data(for: URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)),
              let src = try? JSONDecoder().decode(Source.self, from: data),
              // Sideloading stores often add a suffix to the identifier (com…ios.ABCDE12345).
              let latest = src.apps.first(where: { (Bundle.main.bundleIdentifier ?? "").hasPrefix($0.bundleIdentifier) })?.versions.first else { return }
        let mine = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        newer = latest.version.compare(mine, options: .numeric) == .orderedDescending ? latest.version : nil
    }

    /// The stores that take sources, with the link each opens a source with (from AltDirect's
    /// redirect.js, plus AltStore's documented one, plus FlareStore's from its Settings › URL Schemes).
    /// A store without a link gets "copy the address and open it".
    struct Store: Identifiable {
        let id: String       // the app's URL scheme
        let name: String
        let link: (String) -> String?
    }
    static let stores: [Store] = [
        // FlareStore first (Alex, 20/10): the store we point people to; AltStore and SideStore only
        // come first when they installed this copy (installed, below).
        Store(id: "flarestore", name: "FlareStore") { "flarestore://addRepo=\($0)" },
        Store(id: "altstore-classic", name: "AltStore") { "altstore-classic://source?url=\($0)" },
        Store(id: "altstore", name: "AltStore") { "altstore://source?url=\($0)" },
        Store(id: "sidestore", name: "SideStore") { "sidestore://source?url=\($0)" },
        Store(id: "feather", name: "Feather") { "feather://source/\($0)" },
        Store(id: "livecontainer", name: "LiveContainer") { "livecontainer://source?url=\($0)" },
        Store(id: "stikstore", name: "StikStore") { "stikstore://add-source?url=\($0.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? $0)" },
        Store(id: "trollapps", name: "TrollApps") { "trollapps://add?url=\($0)" },
    ]

    /// The stores on this iPhone, one per name, FlareStore first. If AltStore or SideStore installed
    /// this copy (they leave ALTDeviceID in it), that one comes first.
    static var installed: [Store] {
        var seen = Set<String>()
        let found = stores.filter { s in
            guard let u = URL(string: "\(s.id)://"), UIApplication.shared.canOpenURL(u), !seen.contains(s.name) else { return false }
            seen.insert(s.name); return true
        }
        let marked = Bundle.main.object(forInfoDictionaryKey: "ALTDeviceID") != nil
        return marked ? found.sorted { ($0.name == "AltStore" || $0.name == "SideStore") && !($1.name == "AltStore" || $1.name == "SideStore") } : found
    }
}

struct UpdateRowPhone: View {
    @Environment(\.accentColors) private var accent
    let version: String
    @State private var copied = false
    @State private var choosing = false
    var body: some View {
        let stores = PhoneUpdates.installed
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.sm) {
                Image(systemName: "arrow.down.circle.fill").font(.system(size: 22)).foregroundStyle(accent.ink)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Bots \(version) disponível").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                    Text(stores.isEmpty ? "Atualize pela loja onde você instalou o Bots." : "Atualize pela loja onde você instalou o Bots:")
                        .textStyle(.small).foregroundStyle(Color.textMuted)
                }
                Spacer()
            }
            ForEach(stores.prefix(3)) { store in
                Button {
                    if let link = store.link(PhoneUpdates.source).flatMap(URL.init(string:)) { UIApplication.shared.open(link) }
                    else if let app = URL(string: "\(store.id)://") {
                        UIPasteboard.general.string = PhoneUpdates.source   // ready to paste in its sources
                        UIApplication.shared.open(app)
                    }
                } label: {
                    Text(store.link(PhoneUpdates.source) == nil ? "Copiar a fonte e abrir a \(store.name)" : "Abrir na \(store.name)").frame(maxWidth: .infinity)
                }
                .buttonStyle(BotButtonStyle(store.id == stores.first?.id ? .primary : .secondary, size: .sm))
            }
            if stores.isEmpty {
                HStack(spacing: Space.xs) {
                    Button { UIPasteboard.general.string = PhoneUpdates.source; copied = true } label: {
                        Text(copied ? "Endereço copiado" : "Copiar a fonte").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(BotButtonStyle(.secondary, size: .sm))
                    Button { choosing = true } label: { Text("Escolher a loja").frame(maxWidth: .infinity) }
                        .buttonStyle(BotButtonStyle(.secondary, size: .sm))
                }
            }
            // Pessoa1: the store still listed 0.8.5 (it keeps an old copy of the source for a while).
            DisclosureGroup("A loja mostra uma versão antiga?") {
                VStack(alignment: .leading, spacing: Space.xs) {
                    Text("Atualize a fonte na loja (na aba Fontes, puxe a lista para baixo) ou baixe o arquivo do Bots \(version) e abra com a sua loja para assinar.")
                        .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                    Button { if let u = URL(string: PhoneUpdates.ipa) { UIApplication.shared.open(u) } } label: {
                        Label("Baixar o Bots \(version) (.ipa)", systemImage: "arrow.down.doc").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(BotButtonStyle(.secondary, size: .sm))
                }
                .padding(.top, Space.xxs)
            }
            .textStyle(.small).tint(Color.textMuted)
        }
        .padding(Space.sm)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .sheet(isPresented: $choosing) { StorePicker().presentationDetents([.medium, .large]) }
    }
}

/// "Escolher a loja", inside the app (instead of a web page): every store that takes sources. The
/// ones with a link open on the Bots source; any without one gets it copied, then opens.
struct StorePicker: View {
    @Environment(\.dismiss) private var dismiss
    @State private var note: String?
    private var stores: [PhoneUpdates.Store] {
        var seen = Set<String>()
        return PhoneUpdates.stores.filter { seen.insert($0.name).inserted }
    }
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Space.sm) {
                    Text(PhoneUpdates.source).textStyle(.small).foregroundStyle(Color.textMuted)
                        .multilineTextAlignment(.center).textSelection(.enabled)
                        .padding(Space.md).frame(maxWidth: .infinity)
                        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
                    ForEach(stores) { store in
                        Button { open(store) } label: {
                            Text(store.link(PhoneUpdates.source) == nil ? "Copiar e abrir a \(store.name)" : "Abrir na \(store.name)").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(BotButtonStyle(.secondary, size: .md))
                    }
                    Button {
                        UIPasteboard.general.string = PhoneUpdates.source
                        note = "Copiado. Cole na aba de fontes da sua loja."
                    } label: { Label("Copiar o link da fonte", systemImage: "doc.on.doc").frame(maxWidth: .infinity) }
                        .buttonStyle(BotButtonStyle(.primary, size: .md))
                    if let note { Text(note).textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center) }
                }
                .padding(Space.md)
            }
            .background(Color.bg)
            .navigationTitle("Escolha a sua loja").navigationBarTitleDisplayMode(.inline)
            .toolbar { CloseItem { dismiss() } }
        }
    }

    private func open(_ store: PhoneUpdates.Store) {
        if let link = store.link(PhoneUpdates.source).flatMap(URL.init(string:)) {
            UIApplication.shared.open(link) { ok in if !ok { note = "A \(store.name) não está instalada neste iPhone." } }
        } else {
            UIPasteboard.general.string = PhoneUpdates.source
            guard let app = URL(string: "\(store.id)://") else { return }
            UIApplication.shared.open(app) { ok in
                note = ok ? "Link copiado: na \(store.name), abra as fontes, toque em + e cole."
                          : "Link copiado. Abra a \(store.name), vá nas fontes, toque em + e cole."
            }
        }
    }
}
