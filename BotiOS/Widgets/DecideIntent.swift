// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import AppIntents
import WidgetKit
import Supabase
import Foundation

/// Permitir / Negar on the Aprovação widget: decides the request as you on the paired computer (the session the app
/// keeps in the App Group, like the share extension), the same update the app's card makes, then takes it off the
/// widget at once.
struct DecideIntent: AppIntent {
    static let title: LocalizedStringResource = "Responder a um pedido do Bot"
    static let isDiscoverable = false

    @Parameter(title: "Pedido") var approvalId: String
    @Parameter(title: "Permitir") var approve: Bool

    init() {}
    init(approvalId: String, approve: Bool) { self.approvalId = approvalId; self.approve = approve }

    func perform() async throws -> some IntentResult {
        guard let client = Self.client() else { return .result() }
        // Allowing from here is only for what the widget showed as one tap (never a command).
        if approve, WidgetSnapshot.load()?.asks.first(where: { $0.id == approvalId })?.oneTap != true { return .result() }
        try await client.from("approvals")
            .update(["status": approve ? "approved" : "rejected", "decided_at": Date().ISO8601Format()])
            .eq("id", value: approvalId).eq("status", value: "pending").execute()
        if var s = WidgetSnapshot.load() {
            s.asks.removeAll { $0.id == approvalId }
            s.waiting = max(0, s.waiting - 1)
            s.save()
        }
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }

    /// The paired computer (Bots local: the request lives in its database), through the bridge, with the session the
    /// app keeps for it in the App Group. Not paired: nothing to answer here.
    static func client() -> SupabaseClient? {
        guard SharedGroup.canShare, let c = PairedComputer.config, let base = URL(string: c.url), let dir = PairedComputer.sessionDir else { return nil }
        return SupabaseClient(supabaseURL: base, supabaseKey: c.key,
                              options: SupabaseClientOptions(auth: .init(storage: FileSessionStorage(dir: dir, legacy: false), autoRefreshToken: false)))
    }
}
