// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// Ajustes › Chaves (Mac and iPhone): the keys the Bots use, asked from botd on the Mac, which keeps
/// them (keys.ts). Only names and last 4 characters ever come back (Grok idea 3, Alex 22/10).
struct KeysSettings: View {
    @Environment(AppModel.self) private var model
    @State private var keys: [KeysList.Key]?
    @State private var failure: String?

    var body: some View {
        KeysList(keys: keys, failure: failure,
                 save: { await run("key_put", name: $0, value: $1) },
                 delete: { await run("key_delete", name: $0, value: nil) })
            .retrying { failure = nil; Task { _ = await run("keys_list", name: nil, value: nil) } }
            .task { _ = await run("keys_list", name: nil, value: nil) }
    }

    /// One request; the list comes back after it. Nil when it went, or what went wrong.
    private func run(_ event: String, name: String?, value: String?) async -> String? {
        do { keys = try await model.store.manageKeys(event, name: name, value: value); failure = nil; return nil }
        catch {
            let why = AppModel.plainError(error)
            if keys == nil { failure = why }
            return why
        }
    }
}
