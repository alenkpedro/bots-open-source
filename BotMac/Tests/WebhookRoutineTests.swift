// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import XCTest

/// Rotinas por webhook (Stripe, HubSpot…): como aparecem no app.
final class WebhookRoutineTests: XCTestCase {
    private func routine(_ config: [String: JSONValue]) -> Routine {
        Routine(id: "r1", botId: "b1", name: "Pagamentos", cron: "", timezone: "UTC", instructions: "Agradeça.", enabled: true,
                nextRunAt: nil, lastRunAt: nil, createdAt: .now, trigger: "webhook", triggerConfig: config, hookSecret: "abc")
    }

    func testWhenSaysServiceAndEvents() {
        let r = routine(["service": .string("Stripe"), "events": .array([.string("invoice.paid")])])
        XCTAssertTrue(r.isWebhook)
        XCTAssertEqual(r.webhookWhen, "Quando Stripe avisar: invoice.paid")
        XCTAssertEqual(routine(["service": .string("HubSpot")]).webhookWhen, "Quando HubSpot avisar")
        XCTAssertEqual(routine([:]).webhookWhen, "Quando um serviço avisar")
    }
}
