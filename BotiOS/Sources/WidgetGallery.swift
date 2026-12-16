// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if DEBUG
import SwiftUI
import WidgetKit
import BotKitUI

/// The widgets at their real sizes, fed by the app's own snapshot (`-previewDemo YES -previewRoute
/// widgets`, debug builds): to look at them without placing them on the Home Screen.
struct WidgetGallery: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    private func tile<V: View>(_ v: V, _ w: CGFloat, _ h: CGFloat, glow: Color? = nil) -> some View {
        v.padding(16).frame(width: w, height: h, alignment: .topLeading)
            .background(CardBackground(glow: glow))
            .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
    }

    /// The demo's engines with made-up use, for the plans widget's sizes.
    private func plansSample(_ s: WidgetSnapshot?) -> WidgetSnapshot? {
        guard var s else { return nil }
        let used: [(Double, Double)] = [(24, 44), (31, 49), (64, 27), (12, 61), (88, 40)]
        s.plans = model.engines.filter { $0.kind == "cli" }.prefix(5).enumerated().map { i, e in
            let u = used[i % used.count]
            return WidgetSnapshot.Plan(name: AppModel.shortEngine(e.label), windows: [
                .init(kind: "5h", used: u.0, resetsAt: .now.addingTimeInterval(Double(70 + i * 40) * 60)),
                .init(kind: "week", used: u.1, resetsAt: .now.addingTimeInterval(Double(3 + i) * 86_400 + 13 * 3600))],
                logo: e.logoDomain.flatMap(AppModel.shareLogo))
        }
        return s
    }

    private func onePlan(_ s: WidgetSnapshot?) -> WidgetSnapshot? {
        var one = s; one?.plans = s?.plans.map { Array($0.prefix(1)) }
        return one
    }

    var body: some View {
        let entry = SnapshotEntry(date: .now, snapshot: model.widgetSnapshot())
        let s = entry.snapshot
        ScrollView {
            VStack(spacing: 18) {
                // What the widgets will read, and from where (checked every second).
                TimelineView(.periodic(from: .timelineAnchor, by: 1)) { _ in
                    Text((WidgetSnapshot.load() == nil ? "Os widgets não leem nada"
                          : SharedGroup.container != nil ? "Os widgets leem pelo grupo de apps"
                          : "Os widgets leem pelo chaveiro") + " · chaveiro \(SharedVault.available ? "ok" : "recusado") (\(SharedVault.prefix ?? "sem prefixo"))")
                        .font(.system(size: 12, weight: .medium)).foregroundStyle(.white.opacity(0.8))
                }
                liveActivity
                HStack(spacing: 22) {
                    tile(MainBotView(entry: entry), 170, 170, glow: s?.main.map { BotHue.color(for: $0.seed) })
                    tile(WaitingView(entry: entry), 170, 170, glow: (s?.waiting ?? 0) > 0 ? W.waiting : nil)
                }
                tile(CastView(entry: entry), 364, 170)
                tile(ApprovalView(entry: entry), 364, 170, glow: s?.asks.first.map { BotHue.color(for: $0.seed) })
                tile(TeamView(entry: entry), 364, 382)
                // Uso dos planos: one brain, several (made up beside the demo's), each size.
                let many = SnapshotEntry(date: .now, snapshot: plansSample(s))
                HStack(spacing: 22) {
                    tile(PlansView(entry: SnapshotEntry(date: .now, snapshot: onePlan(many.snapshot)), shownAs: .systemSmall), 170, 170)
                    tile(PlansView(entry: many, shownAs: .systemSmall), 170, 170)
                }
                tile(PlansView(entry: many, shownAs: .systemMedium), 364, 170)
                tile(PlansView(entry: many, shownAs: .systemLarge), 364, 382)
                HStack(spacing: 10) {
                    MainBotView(entry: entry, shownAs: .accessoryCircular).frame(width: 64, height: 64)
                        .background(Circle().fill(.white.opacity(0.14)))
                    WaitingView(entry: entry, shownAs: .accessoryCircular).frame(width: 64, height: 64)
                        .background(Circle().fill(.white.opacity(0.14)))
                    MainBotView(entry: entry, shownAs: .accessoryRectangular).padding(.horizontal, 8)
                        .frame(width: 170, height: 64, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: Radius.lg).fill(.white.opacity(0.14)))
                }
                .foregroundStyle(.white)
            }
            .padding(.vertical, 60)
            .frame(maxWidth: .infinity)
        }
        .background(LinearGradient(colors: [Color(red: 0.16, green: 0.20, blue: 0.34), Color(red: 0.07, green: 0.07, blue: 0.13)], startPoint: .top, endPoint: .bottom).ignoresSafeArea())
        .onTapGesture(count: 2) { dismiss() }
    }

    /// The Live Activity as the system draws it: the island closed and open, and the Lock Screen.
    @ViewBuilder private var liveActivity: some View {
        let a = BotWorkAttributes(botId: "kirk", name: "Kirk", seed: "m:1:1", conversationId: "c-kirk", place: nil, since: .now.addingTimeInterval(-134))
        let st = BotWorkAttributes.ContentState(doing: "lendo o arquivo", waiting: false, others: 2)
        VStack(spacing: 10) {
            HStack(spacing: 0) {
                Mascot(seed: a.seed, size: 22)
                Spacer()
                StatusRing(waiting: false).frame(width: 16, height: 16)
            }
            .padding(.horizontal, 10).frame(width: 200, height: 36).background(Capsule().fill(.black))
            HStack(spacing: 12) {
                Mascot(seed: a.seed, size: 44)
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(a.name) \(st.doing)").textStyle(.small).fontWeight(.semibold).foregroundStyle(W.ink)
                    HStack(spacing: 4) { Text(a.since, style: .timer).monospacedDigit(); Text("· +\(st.others)") }
                        .font(.system(size: 13)).foregroundStyle(W.muted)
                }
                Spacer()
                StatusRing(waiting: false).frame(width: 22, height: 22)
            }
            .padding(.horizontal, 18).frame(width: 364, height: 84).background(RoundedRectangle(cornerRadius: 42, style: .continuous).fill(.black))
            BotActivityLockView(a: a, s: st).frame(width: 364).background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(W.card))
        }
    }
}
#endif
