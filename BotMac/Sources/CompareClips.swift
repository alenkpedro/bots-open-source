// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import BotKitUI

// Hoje/Ajuste (Iago, tela 4, 25/10): the record_compare card's video (botd record-compare.ts). Shared by the
// Mac and the iPhone: the payload's `compare` has the two MP4s (side by side and one above the other) and
// the default layout.
extension AppModel {
    /// The card's video, or nil when the approval isn't a recording.
    func compareVideo(_ a: Approval, _ m: Message) -> CompareVideo? {
        guard let c = (m.payload["compare"] ?? a.payload["compare"])?.object,
              let side = clip(c["side"]?.object), let stacked = clip(c["stacked"]?.object) else { return nil }
        return CompareVideo(side: side, stacked: stacked, arrangement: c["layout"]?.string == "stacked" ? .stacked : .side) { [weak self] id in
            await self?.compareURL(id)
        }
    }

    /// Mudar on the card: what to change goes to the Bot as a message, and the card closes (botd reads the
    /// "Mudar: …" and doesn't stop, as it would on Recusar).
    /// The words go first and the card closes a moment later, so botd has them when it hears the answer
    /// (the other way round, a slow message read as Recusar: "Você recusou" and the Bot stopped).
    func askChange(_ a: Approval, in conversationId: String, _ text: String) {
        send("Mudar: \(text)", to: conversationId)
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(1500))
            self.decide(a, approve: false)
        }
    }

    private func clip(_ o: [String: JSONValue]?) -> CompareVideo.Clip? {
        guard let o, let id = o[snake: "file_id"]?.string else { return nil }
        let n = { (k: String) -> CGFloat in if case .number(let v)? = o[k] { CGFloat(v) } else { 0 } }
        return CompareVideo.Clip(fileId: id, width: n("width"), height: n("height"))
    }

    /// The clip on this device: the Mac's own file when botd runs here, else the copy botd mirrored to
    /// Storage (downloaded once). Its row, and on the iPhone its copy, can come a few seconds after the card.
    private func compareURL(_ id: String) async -> URL? {
        for _ in 0..<40 {
            if let f = files[id] {
                if FileManager.default.fileExists(atPath: f.localPath) { return URL(fileURLWithPath: f.localPath) }
                if let path = f.storagePath {
                    let dest = FileManager.default.temporaryDirectory.appending(path: "Comparar/\(f.id).mp4")
                    if ((try? FileManager.default.attributesOfItem(atPath: dest.path)[.size] as? Int) ?? 0) > 0 { return dest }
                    guard let data = try? await store.downloadFile(storagePath: path) else { return nil }
                    try? FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
                    return (try? data.write(to: dest)) != nil ? dest : nil
                }
            }
            try? await Task.sleep(for: .milliseconds(500))
        }
        return nil
    }
}
