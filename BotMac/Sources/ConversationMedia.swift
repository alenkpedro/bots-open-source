// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// "Fotos e arquivos" (Alex, 20/10): a chat's photos and videos in a grid, then its files, newest
/// first; a tap opens one (the viewer that closes by dragging down, or Quick Look).
struct ConversationMedia: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let conversationId: String
    var body: some View {
        let all = model.media(of: conversationId)
        let visual = all.filter { ChatImage.shows($0) || ChatVideo.shows($0) }
        let docs = all.filter { !(ChatImage.shows($0) || ChatVideo.shows($0)) }
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Space.lg) {
                    if all.isEmpty {
                        Text("Nenhuma foto nem arquivo nesta conversa ainda.").textStyle(.small).foregroundStyle(Color.textMuted).padding(.top, Space.xl)
                    }
                    if !visual.isEmpty {
                        Text("Fotos e vídeos").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 3), count: 3), spacing: 3) {
                            ForEach(visual) { f in
                                Button { open(f) } label: {
                                    Color.surface2.aspectRatio(1, contentMode: .fit)
                                        .overlay { if ChatImage.shows(f) && here(f) { ChatImage(file: f).scaledToFill() } else { Image(systemName: ChatImage.shows(f) ? "photo" : "play.fill").foregroundStyle(Color.textMuted) } }
                                        .clipped()
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    if !docs.isEmpty {
                        Text("Arquivos").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                        ForEach(docs) { f in
                            FileCard(name: f.name, sizeBytes: f.sizeBytes, version: model.version(of: f)) { open(f) }
                        }
                    }
                }
                .padding(Space.lg)
            }
            .background(Color.bg)
            .navigationTitle("Fotos e arquivos")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Fechar") { dismiss() } } }
        }
    }

    /// On the Mac it opens in place; on the iPhone it's downloaded first (preview).
    private func open(_ f: FileRow) {
        #if os(macOS)
        model.open(f)
        #else
        model.preview(f)
        #endif
    }
    private func here(_ f: FileRow) -> Bool {
        #if os(macOS)
        FileManager.default.fileExists(atPath: f.localPath)
        #else
        f.storagePath != nil
        #endif
    }
}
