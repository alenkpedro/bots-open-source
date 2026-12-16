// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import ActivityKit
import WidgetKit
import SwiftUI
import BotKitUI

/// A Bot at work, as a Live Activity: in the Dynamic Island and on the Lock Screen, saying what it
/// is doing ("lendo o arquivo") while it works. The app starts, updates and ends it (BotActivityFeed);
/// the drawings are here, in the widgets.
struct BotWorkAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        /// "lendo o arquivo", "precisa da sua resposta"…
        var doing: String
        /// It stopped to ask you something.
        var waiting: Bool
        /// More Bots working at the same time (shown as "+2").
        var others: Int
        /// It finished (like iFood's "Pedido entregue"): a check, and the start of its answer in `said`.
        var done: Bool? = nil
        var said: String? = nil
    }
    var botId: String
    var name: String
    var seed: String
    var conversationId: String
    /// Where it works: the chat's name ("Lançamento do site"), or nil for its own chat.
    var place: String?
    var since: Date
}

struct BotActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: BotWorkAttributes.self) { context in
            BotActivityLockView(a: context.attributes, s: context.state)
                .activityBackgroundTint(W.card)
                .activitySystemActionForegroundColor(W.ink)
                .widgetURL(W.link(context.attributes.conversationId))
        } dynamicIsland: { context in
            let a = context.attributes, s = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Mascot(seed: a.seed, size: 44).padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    StatusRing(waiting: s.waiting, done: s.done == true).frame(width: 22, height: 22).padding(.trailing, 6).padding(.top, 10)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(a.name) \(s.doing)").font(.system(size: 15, weight: .semibold)).foregroundStyle(W.ink).lineLimit(1)
                        if s.done == true {
                            Text(s.said ?? a.place ?? "Toque para ver").font(.system(size: 13)).foregroundStyle(W.muted).lineLimit(2)
                        } else {
                            HStack(spacing: 4) {
                                if let place = a.place { Text(place).lineLimit(1); Text("·") }
                                Text(a.since, style: .timer).monospacedDigit()
                                if s.others > 0 { Text("· +\(s.others)") }
                            }
                            .font(.system(size: 13)).foregroundStyle(W.muted)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            } compactLeading: {
                Mascot(seed: a.seed, size: 22)
            } compactTrailing: {
                if s.done == true {
                    Image(systemName: "checkmark.circle.fill").font(.system(size: 15)).foregroundStyle(W.working)
                } else if s.waiting {
                    Image(systemName: "hand.raised.fill").font(.system(size: 13)).foregroundStyle(W.waiting)
                } else {
                    StatusRing(waiting: false).frame(width: 16, height: 16).padding(.leading, 2)
                }
            } minimal: {
                Mascot(seed: a.seed, size: 20)
            }
            .widgetURL(W.link(a.conversationId))
            .keylineTint(s.waiting && s.done != true ? W.waiting : W.working)
        }
    }
}

/// On the Lock Screen: the Bot, what it's doing, where and for how long.
struct BotActivityLockView: View {
    let a: BotWorkAttributes
    let s: BotWorkAttributes.ContentState
    var body: some View {
        HStack(spacing: 12) {
            Mascot(seed: a.seed, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text("\(a.name) \(s.doing)").font(.system(size: 16, weight: .semibold)).foregroundStyle(W.ink).lineLimit(1)
                if s.done == true {
                    Text(s.said ?? a.place ?? "Toque para ver").font(.system(size: 13)).foregroundStyle(W.muted).lineLimit(2)
                } else {
                    HStack(spacing: 4) {
                        if let place = a.place { Text(place).lineLimit(1); Text("·") }
                        Text(a.since, style: .timer).monospacedDigit()
                        if s.others > 0 { Text("· mais \(s.others) trabalhando") }
                    }
                    .font(.system(size: 13)).foregroundStyle(W.muted)
                }
            }
            Spacer(minLength: 0)
            StatusRing(waiting: s.waiting, done: s.done == true).frame(width: 22, height: 22)
        }
        .padding(16)
    }
}

/// Working: a green ring that turns (drawn as an arc; the system animates Live Activities only
/// between updates). Waiting on you: an amber dot. Done: a green check.
struct StatusRing: View {
    let waiting: Bool
    var done = false
    var body: some View {
        if done {
            Image(systemName: "checkmark.circle.fill").resizable().scaledToFit().foregroundStyle(W.working)
        } else if waiting {
            Circle().fill(W.waiting).padding(5)
        } else {
            ZStack {
                // Inside its frame: a stroke centred on the edge stuck out, and the island cut the left of it (Alex, 23/10).
                Circle().inset(by: 1.25).stroke(Color.white.opacity(0.15), lineWidth: 2.5)
                Circle().inset(by: 1.25).trim(from: 0, to: 0.3).stroke(W.working, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                    .rotationEffect(.degrees(-90))
            }
        }
    }
}
