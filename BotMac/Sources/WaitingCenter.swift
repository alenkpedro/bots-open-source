// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// "Esperando você": everything the Bots are waiting on (questions, approvals, your hands on the
/// computer), and what they did this week. The hand at the top of the list opens it; the Dock icon
/// shows the same count.
struct WaitingCenterButton: View {
    @Environment(AppModel.self) private var model
    @State private var open = false
    var body: some View {
        let count = model.waitingForYou.count
        Button { open.toggle() } label: {
            // The circle under the pointer and the press of the round buttons beside it (it answered nothing; review, 09/11).
            Image(systemName: count > 0 ? "hand.raised.fill" : "hand.raised")
                .font(.system(size: 14)).foregroundStyle(count > 0 ? Color.warning : Color.textMuted)
                // 32 like the round buttons beside it (one size for the top row, 10/11).
                .frame(width: 32, height: 32).hoverFill(Circle()).contentShape(Rectangle())
                .overlay(alignment: .topTrailing) {
                    if count > 0 {
                        // The one "esperando você" look everywhere: warning with the background's ink
                        // (5.9:1 light, 10.8:1 dark; 10/11).
                        Text("\(count)").textStyle(.caption).fontWeight(.bold).foregroundStyle(Color.bg)
                            .padding(.horizontal, 4).frame(minWidth: 16, minHeight: 16)
                            .background(Capsule().fill(Color.warning)).offset(x: 2, y: 2)
                    }
                }
        }
        .buttonStyle(PressableStyle())
        .help(count > 0 ? "\(count) esperando você" : "Esperando você")
        .accessibilityLabel(count > 0 ? "\(count) esperando você" : "Esperando você: nada agora")
        .popover(isPresented: $open, arrowEdge: .bottom) { WaitingCenter { open = false } }
        #if DEBUG
        // Screenshots with the made-up account: `-previewDemo YES -previewRoute waiting` opens it at launch.
        .task {
            guard DemoData.on, UserDefaults.standard.string(forKey: "previewRoute") == "waiting" else { return }
            try? await Task.sleep(for: .seconds(1.5)); open = true
        }
        #endif
    }
}

/// The iPhone's Atividade at the Mac's size (14/11): "Esperando você" with the amber count, Limpar tudo and Fechar; the
/// request on top a card you answer right there, the others a line each under "Na fila" (Alex, 29/10); then what the
/// Bots did, by day. Solid, not glass: the text fought the blurred mascots behind it (Iago, approved by Alex 26/10).
struct WaitingCenter: View {
    @Environment(AppModel.self) private var model
    let close: () -> Void
    @State private var confirmAll: Bulk?
    /// The request picked from "Na fila" to answer first (else the oldest, the list's first).
    @State private var top: String?
    /// Clearing the list at once (Pessoa1, 22/10: "bota pra limpar tudo"), each asked before.
    private enum Bulk: String, Identifiable { case allow, clear; var id: String { rawValue } }

    /// Passwords, money and sharing ("Sempre com você") stay one by one, and what can't be undone too.
    private var allowable: [Approval] {
        model.waitingForYou.compactMap { w in w.kind == "approval" && !AppModel.onTheFloor(w) && model.risk(w) != .high ? model.approval(for: w.message) : nil }
    }

    var body: some View {
        let waiting = model.waitingForYou
        let days = WorkDay.recent(model)
        let clearable = waiting.contains { $0.kind == "approval" || $0.kind == "question" }
        VStack(alignment: .leading, spacing: 0) {
            // Centred, not on the baseline: the round Fechar has no text to line up.
            HStack(alignment: .center, spacing: Space.sm) {
                Text("Esperando você").screenTitleFont(17).foregroundStyle(Color.text)
                    .accessibilityAddTraits(.isHeader)
                if !waiting.isEmpty {
                    Text("\(waiting.count)").scaledFont(size: 11, weight: .bold).monospacedDigit().foregroundStyle(Color.bg)
                        .padding(.horizontal, 6).frame(minWidth: 20, minHeight: 18).background(Capsule().fill(Color.warning))
                        .fixedSize()
                        .accessibilityLabel(waiting.count == 1 ? "1 pedido" : "\(waiting.count) pedidos")
                }
                Spacer(minLength: Space.sm)
                if clearable && waiting.count > 1 {
                    Button("Limpar tudo") { confirmAll = .clear }.buttonStyle(.plain)
                        .textStyle(.body).foregroundStyle(Color.link)
                }
                // A visible way out, not only Esc or a click outside (Alex, 14/11); Esc still closes through it.
                IconButton("xmark", label: "Fechar", size: 28, action: close).keyboardShortcut(.cancelAction)
            }
            .padding(.leading, Space.lg).padding(.trailing, Space.md).padding(.top, Space.md).padding(.bottom, Space.xs)
            ScrollView {
                VStack(alignment: .leading, spacing: Space.md) {
                    if waiting.isEmpty {
                        if days.isEmpty { allQuiet } else { nothingWaiting }
                    }
                    // The one on top a card, the others a line each under "Na fila": a card for every request buried the
                    // second one under the first's buttons (Alex, 29/10, again 14/11). ⏎ and N answer the card; it's the
                    // only one with a field, so a bare "n" typed in a question can't refuse another request.
                    let first = waiting.first { $0.message.id == top } ?? waiting.first
                    if let first {
                        WaitingCard(waiting: first, open: { openChat(first) }, keys: true)
                            .id(first.message.id)
                            .transition(.opacity)
                        let rest = waiting.filter { $0.message.id != first.message.id }
                        if !rest.isEmpty { queue(rest) }
                    }
                    if allowable.count > 1 {
                        Button { confirmAll = .allow } label: {
                            Label("Permitir os \(allowable.count) pedidos", systemImage: "checkmark.circle")
                                .textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.link)
                        }
                        .buttonStyle(.plain)
                    }
                    if !days.isEmpty {
                        Text("Trabalho recente").screenTitleFont(15).foregroundStyle(Color.text)
                            .accessibilityAddTraits(.isHeader)
                            .padding(.top, waiting.isEmpty ? 0 : Space.md)
                        ForEach(days) { d in day(d) }
                    }
                }
                // Room above the first card for its shadow (the scroll view clips at its edge).
                .padding(.horizontal, Space.lg).padding(.top, Space.sm).padding(.bottom, Space.lg)
            }
            .frame(maxHeight: 620)
            .fixedSize(horizontal: false, vertical: true)
        }
        .frame(width: 420)
        .solidPopover()
        .confirmSheet(item: $confirmAll, symbol: confirmAll == .allow ? "checkmark.circle.fill" : "xmark.circle", tint: confirmAll == .allow ? .accent : .danger,
                      title: { $0 == .allow ? "Permitir os \(allowable.count) pedidos?" : "Limpar tudo o que está esperando você?" },
                      message: { $0 == .allow ? "Cada Bot segue com o que pediu. Senhas, dinheiro e compartilhamento continuam um por um."
                                              : "Os pedidos de permissão são negados e as perguntas dispensadas. Os Bots seguem sem elas." },
                      action: { $0 == .allow ? "Permitir todos" : "Limpar tudo" }, destructive: confirmAll != .allow) { run($0) }
    }

    /// "Na fila · N": the rest, one line each in one group; a click brings it up as the card.
    private func queue(_ rest: [AppModel.Waiting]) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Text("Na fila · \(rest.count)").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                .accessibilityLabel(rest.count == 1 ? "Na fila, 1 pedido" : "Na fila, \(rest.count) pedidos")
                .accessibilityAddTraits(.isHeader)
            VStack(spacing: 0) {
                ForEach(Array(rest.enumerated()), id: \.element.message.id) { i, w in
                    if i > 0 { Rectangle().fill(Color.border).frame(height: 1).padding(.leading, Space.md + 24 + Space.sm) }
                    RequestQueueRow(waiting: w, pick: { withAnimation(Motion.snappy) { top = w.message.id } }, open: { openChat(w) })
                }
            }
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.settingsCard))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        }
        .padding(.top, Space.xs)
    }

    /// Nothing waits, but there's work to show: a quiet line where the cards would be.
    private var nothingWaiting: some View {
        HStack(spacing: Space.md) {
            Mascot(seed: model.primaryBot?.avatarSeed ?? "m:0:4", size: 36).asleep()
            VStack(alignment: .leading, spacing: 2) {
                Text("Nada esperando você").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                Text("Perguntas e permissões dos Bots aparecem aqui.").textStyle(.small).foregroundStyle(Color.textMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
    }

    /// Nothing waits and nothing was done this week.
    private var allQuiet: some View {
        VStack(spacing: Space.sm) {
            Mascot(seed: model.primaryBot?.avatarSeed ?? "m:0:4", size: 64).asleep()
            Text("Nada esperando você").textStyle(.title).foregroundStyle(Color.text)
            Text("Quando um Bot precisar de você, aparece aqui.").textStyle(.small).foregroundStyle(Color.textMuted)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity).padding(.vertical, Space.xl)
        .accessibilityElement(children: .combine)
    }

    /// One day of work: "Hoje", "Ontem" or the date, then its rows in one group, like Ajustes'.
    private func day(_ d: WorkDay) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Text(d.title).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.textMuted)
                .accessibilityAddTraits(.isHeader)
            VStack(spacing: 0) {
                ForEach(Array(d.items.enumerated()), id: \.element.id) { i, work in
                    if i > 0 { Rectangle().fill(Color.border).frame(height: 1).padding(.leading, Space.md + 28 + Space.sm) }
                    WorkRow(work: work) { model.selectedConversationId = work.run.conversationId; close() }
                }
            }
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.settingsCard))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        }
    }

    /// Opens on the request itself, not at the chat's end (Alex, 28/10).
    private func openChat(_ w: AppModel.Waiting) {
        model.jumpRequest = AppModel.JumpRequest(messageId: w.message.id)
        model.selectedConversationId = w.message.conversationId
        close()
    }

    private func run(_ bulk: Bulk) {
        switch bulk {
        case .allow: allowable.forEach { model.decide($0, approve: true) }
        case .clear:
            // Approvals refused, questions dismissed; your hands on a computer stay (only you can do that).
            for w in model.waitingForYou {
                if w.kind == "approval", let a = model.approval(for: w.message) { model.decide(a, approve: false) }
                else if w.kind == "question", let q = model.question(for: w.message) { model.dismiss(q) }
            }
        }
    }
}

/// The Bots' work of the last week by day, newest first (a new Bot's hello isn't work); the same Bot, chat and state
/// in a row is one line ("2 pedidos na fila"). The iPhone's Atividade, with fewer rows: it's a popover.
struct WorkDay: Identifiable {
    struct Work: Identifiable { let run: Run; var count: Int; var id: String { run.id } }
    let day: Date
    var items: [Work]
    var id: Date { day }

    var title: String {
        let cal = Calendar.current
        if cal.isDateInToday(day) { return "Hoje" }
        if cal.isDateInYesterday(day) { return "Ontem" }
        let s = day.formatted(.dateTime.weekday(.wide).day().month(.wide))
        return s.prefix(1).uppercased() + s.dropFirst()
    }

    static func when(_ r: Run) -> Date { r.finishedAt ?? r.startedAt ?? r.createdAt }

    @MainActor static func recent(_ model: AppModel, limit: Int = 12) -> [WorkDay] {
        let since = Date().addingTimeInterval(-7 * 24 * 3600)
        let runs = model.runs.values.filter { $0.intro != true && model.bots[$0.botId] != nil && when($0) > since }
            .sorted { when($0) > when($1) }.prefix(limit)
        var days: [WorkDay] = []
        for r in runs {
            let day = Calendar.current.startOfDay(for: when(r))
            var items = days.last?.day == day ? days.removeLast().items : []
            if let last = items.last, last.run.botId == r.botId, last.run.conversationId == r.conversationId, last.run.status == r.status {
                items[items.count - 1].count += 1
            } else {
                items.append(Work(run: r, count: 1))
            }
            days.append(WorkDay(day: day, items: items))
        }
        return days
    }
}

/// One piece of work: the Bot and where, what it did (its last words) or is doing now, and the hour.
private struct WorkRow: View {
    @Environment(AppModel.self) private var model
    let work: WorkDay.Work
    let open: () -> Void
    @State private var hover = false

    var body: some View {
        let r = work.run
        let bot = model.bots[r.botId]
        let said = model.thread(r.conversationId).last { $0.authorBotId == r.botId && $0.kind == "text" && $0.createdAt >= r.createdAt }
            .map { AppModel.plainText($0.body) }.flatMap { $0.isEmpty ? nil : $0 }
        let (text, tint): (String, Color) = switch r.status {
        case "running": ((model.activity(r, in: r.conversationId) ?? "Trabalhando").firstUpper, Color.success)
        case "waiting_user": ("Esperando você", Color.warning)
        // "Tarefas", not "pedidos": under "Nada esperando você", "2 pedidos" read as two waiting on you.
        case "queued": (work.count > 1 ? "\(work.count) tarefas na fila" : "Na fila", Color.textMuted)
        case "done": (said ?? "Terminou", Color.textMuted)
        case "error": ("Não conseguiu terminar", Color.danger)
        default: ("Parou antes de terminar", Color.textMuted)
        }
        let place = model.conversations[r.conversationId].flatMap { c in
            c.kind == "group" ? "#" + ChannelName.display(c.title ?? AppModel.groupTitle(c, model.members(c))) : nil
        }
        Button(action: open) {
            HStack(alignment: .top, spacing: Space.sm) {
                // Working shows in the green line, not as a dot on the face.
                BotTile(seed: bot?.avatarSeed ?? "m:0:0", photo: bot?.avatarUrl, size: 28, busy: r.status == "running")
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                        Text(bot?.name ?? "Bot").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1).layoutPriority(1)
                        if let place { Text(place).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1) }
                        Spacer(minLength: Space.sm)
                        Text(WorkDay.when(r).formatted(.dateTime.hour().minute())).textStyle(.small).monospacedDigit().foregroundStyle(Color.textSubtle)
                    }
                    Text(text).textStyle(.small).foregroundStyle(tint).lineLimit(2).multilineTextAlignment(.leading)
                }
            }
            .padding(.horizontal, Space.md).padding(.vertical, Space.sm + 2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(hover ? Color.surfaceHover : Color.clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Abre a conversa")
    }
}

/// A request as an object you act on, the iPhone's Atividade card at the Mac's size (14/11): the Bot, the kind and the
/// time on one line; what it asks as the title; why under it; the answer right here (the options, a line to write,
/// Permitir); the actions on the right, the main one in the Bot's colour. ⏎ and N (Negar) on the first card.
struct WaitingCard: View {
    @Environment(AppModel.self) private var model
    let waiting: AppModel.Waiting
    let open: () -> Void
    var keys = false
    /// The options picked before Responder (several, when the question takes several).
    @State private var picked: [String] = []
    @State private var reply = ""
    @State private var always = false
    /// More than this and the options don't fit a card: they're chosen in the chat.
    static let inlineOptions = 6
    private static let shape = RoundedRectangle(cornerRadius: Radius.lg, style: .continuous)

    private var approval: Approval? { waiting.kind == "approval" ? model.approval(for: waiting.message) : nil }
    private var question: Question? { waiting.kind == "question" ? model.question(for: waiting.message) : nil }
    private var multiple: Bool { waiting.message.payload["multiple"]?.bool == true }
    private var floor: Bool { AppModel.onTheFloor(waiting) }

    var body: some View {
        let bot = waiting.message.authorBotId.flatMap { model.bots[$0] }
        let accent = bot.map { AccentColors.bot($0.avatarSeed) } ?? .standard
        VStack(alignment: .leading, spacing: 0) {
            meta(bot)
            // 14 semibold, not the title: three cards fit the popover before it scrolls (critic, 14/11).
            Text(AppModel.plainText(waiting.message.body)).textStyle(.callout).foregroundStyle(Color.text)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, Space.sm + 2)
            if let why = context, !why.isEmpty {
                Text(why).textStyle(.small).foregroundStyle(Color.textMuted)
                    .frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
                    .padding(.top, Space.xxs + 2)
            }
            middle(ink: accent.ink)
            actions.padding(.top, Space.sm + 2)
        }
        .padding(Space.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Self.shape.fill(Color.settingsCard))
        .overlay(Self.shape.strokeBorder(Color.border, lineWidth: 1))
        // An object resting on the popover: a contact shadow and a soft one.
        .shadow(color: .black.opacity(0.04), radius: 1, y: 1)
        .shadow(color: .black.opacity(0.06), radius: 10, y: 4)
        .accentColors(accent)
        .onChange(of: waiting.message.id) { always = false; reply = ""; picked = [] }
        .accessibilityElement(children: .contain)
        .accessibilityAction(named: "Abrir a conversa", open)
    }

    /// Why the Bot asks (its brief), else what the card can't hold.
    private var context: String? {
        let why = waiting.message.payload[snake: "brief"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines)
        if let why, !why.isEmpty { return why }
        if let q = question {
            if q.options.count > Self.inlineOptions { return "São \(q.options.count) opções: escolha na conversa." }
            if multiple { return "Marque quantas quiser." }
        }
        if waiting.kind == "takeover" { return "Precisa das suas mãos no computador para seguir." }
        return nil
    }

    /// The tile, the name, the kind (its glyph in its colour) and how long ago, one line.
    private func meta(_ bot: Bot?) -> some View {
        let tag = AppModel.requestTag(waiting)
        // Amber for what asks permission (the "waiting" colour), else the Bot's own colour.
        let glyph = waiting.kind == "approval" ? tag.tint : bot.map { BotHue.inkColor(for: $0.avatarSeed) } ?? tag.tint
        return HStack(spacing: Space.sm) {
            BotTile(seed: bot?.avatarSeed ?? "m:0:0", photo: bot?.avatarUrl, size: 24)
            (Text(bot?.name ?? "Bot").fontWeight(.semibold).foregroundStyle(Color.text)
             + Text("  ") + Text(Image(systemName: tag.symbol)).foregroundStyle(glyph)
             + Text(" \(tag.text) · \(AppModel.ago(waiting.message.createdAt))").foregroundStyle(Color.textMuted))
                .textStyle(.small).lineLimit(1)
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private func middle(ink: Color) -> some View {
        let command = waiting.message.payload["command"]?.string ?? ""
        let risk = model.risk(waiting)
        if !command.isEmpty {
            Text(command).scaledFont(size: 12, design: .monospaced).foregroundStyle(Color.text).lineLimit(3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Space.sm + 2).padding(.vertical, Space.sm)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.text.opacity(0.05)))
                .textSelection(.enabled)
                .padding(.top, Space.sm + 2)
                .accessibilityLabel("Comando: \(command)")
        }
        if risk == .high {
            riskNote("exclamationmark.triangle.fill", command.isEmpty ? "Isso não dá para desfazer. Confira na conversa antes."
                     : "Esse comando não dá para desfazer. Confira na conversa antes.", tint: .danger)
        } else if risk == .sensitive {
            let tag = AppModel.requestTag(waiting)
            riskNote(tag.symbol, "\(tag.text) só na conversa: lá você vê o pedido inteiro.", tint: .warning)
        }
        if let approval, !floor, risk != .high, let rule = model.topicOffer(approval) ?? model.alwaysRule(approval).map({ ($0.label, $0.explains) }) {
            // A box, not a switch: it goes with Permitir, it doesn't act on its own.
            Button { always.toggle() } label: {
                HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                    Image(systemName: always ? "checkmark.square.fill" : "square").foregroundStyle(always ? ink : Color.textSubtle)
                    Text(rule.0).foregroundStyle(Color.text)
                }
                .textStyle(.small)
                .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(rule.1)
            .padding(.top, Space.sm + 2)
            .accessibilityValue(always ? "marcado" : "desmarcado")
        }
        if let q = question, q.options.count <= Self.inlineOptions {
            // The options as one list with hairlines, not boxes in the card; a free answer is its last line.
            let custom = q.allowCustom || q.options.isEmpty
            VStack(spacing: 0) {
                ForEach(Array(q.options.enumerated()), id: \.element) { i, o in
                    if i > 0 { hairline }
                    option(o, ink: ink)
                }
                if custom {
                    if !q.options.isEmpty { hairline }
                    HStack(alignment: .center, spacing: Space.sm) {
                        Image(systemName: "pencil").foregroundStyle(reply.isEmpty ? Color.textSubtle : ink).frame(width: 18)
                        TextField(q.options.isEmpty ? "Sua resposta" : "Outra resposta", text: $reply, axis: .vertical)
                            .textFieldStyle(.plain).lineLimit(1...4)
                            .onChange(of: reply) { if !reply.isEmpty && !multiple { picked = [] } }
                            .onSubmit(send)
                    }
                    .textStyle(.body)
                    .padding(.vertical, Space.sm)
                }
            }
            .padding(.top, Space.xs)
        }
    }

    private var hairline: some View {
        Rectangle().fill(Color.border).frame(height: 1).padding(.leading, 18 + Space.sm)
    }

    private func riskNote(_ symbol: String, _ text: String, tint: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
            Image(systemName: symbol)
            Text(text).fixedSize(horizontal: false, vertical: true)
        }
        .textStyle(.small).fontWeight(.medium).foregroundStyle(tint)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Space.sm + 2).padding(.vertical, Space.sm)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(tint.opacity(0.1)))
        .padding(.top, Space.sm + 2)
        .accessibilityElement(children: .combine)
    }

    /// An option: a circle (one answer) or a square (several), picked in the Bot's colour. Nothing goes until Responder.
    private func option(_ o: String, ink: Color) -> some View {
        let on = picked.contains(o)
        return Button {
            if multiple { if on { picked.removeAll { $0 == o } } else { picked.append(o) } }
            else { picked = on ? [] : [o]; if !on { reply = "" } }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                Image(systemName: multiple ? (on ? "checkmark.square.fill" : "square") : (on ? "largecircle.fill.circle" : "circle"))
                    .foregroundStyle(on ? ink : Color.textSubtle).frame(width: 18)
                Text(o).fontWeight(on ? .semibold : .regular).foregroundStyle(Color.text)
                    .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .textStyle(.body)
            .padding(.vertical, Space.sm)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// What's picked (joined by "; ", as the chat's card sends several) and what's written.
    private var answer: String {
        let text = reply.trimmingCharacters(in: .whitespacesAndNewlines)
        return (picked + (text.isEmpty ? [] : [text])).joined(separator: "; ")
    }

    private func send() {
        guard let q = question, !answer.isEmpty else { return }
        model.answer(q, answer); picked = []; reply = ""
    }

    /// The Mac's order: something quiet on the left, then the second action and the main one on the right.
    @ViewBuilder private var actions: some View {
        let risk = model.risk(waiting)
        HStack(spacing: Space.xs) {
            if let approval {
                // When the main button already opens the chat (a password, what can't be undone), no second way there.
                if !floor && risk != .high { Button("Abrir a conversa", action: open).buttonStyle(BotButtonStyle(.ghost, size: .sm)) }
                Spacer(minLength: Space.xs)
                if floor {
                    Button("Decidir na conversa", action: open).buttonStyle(BotButtonStyle(.primary, size: .sm))
                } else {
                    let quick = keys && risk != .high
                    Button { Haptics.warning(); model.decide(approval, approve: false) } label: {
                        Text("Negar") + Text(quick ? "  N" : "").foregroundStyle(.secondary)
                    }
                    .buttonStyle(BotButtonStyle(.secondary, size: .sm))
                    .keyboardShortcut(quick ? KeyboardShortcut("n", modifiers: []) : nil)
                    if risk == .high {
                        // What can't be undone isn't a "go" in the Bot's colour: the main button only opens the chat.
                        Button("Ver na conversa", action: open).buttonStyle(BotButtonStyle(.secondary, size: .sm))
                    } else {
                        Button {
                            if always {
                                if model.topicOffer(approval) != nil { model.allowInTopic(approval) } else { model.alwaysAllow(approval) }
                            }
                            Haptics.success()
                            model.decide(approval, approve: true)
                        } label: {
                            Text("Permitir") + Text(quick ? "  ⏎" : "").foregroundStyle(.secondary)
                        }
                        .buttonStyle(BotButtonStyle(.primary, size: .sm))
                        .keyboardShortcut(quick ? KeyboardShortcut(.return, modifiers: []) : nil)
                    }
                }
            } else if let q = question {
                Button("Dispensar") { model.dismiss(q) }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
                Spacer(minLength: Space.xs)
                if q.options.count <= Self.inlineOptions {
                    Button("Abrir a conversa", action: open).buttonStyle(BotButtonStyle(.secondary, size: .sm))
                    Button("Responder", action: send).buttonStyle(BotButtonStyle(.primary, size: .sm)).disabled(answer.isEmpty)
                } else {
                    Button("Ver as \(q.options.count) opções", action: open).buttonStyle(BotButtonStyle(.primary, size: .sm))
                }
            } else {
                Spacer(minLength: 0)
                Button("Assumir o computador", action: open).buttonStyle(BotButtonStyle(.primary, size: .sm))
            }
        }
    }
}

private extension String {
    /// "lendo o roteiro" → "Lendo o roteiro".
    var firstUpper: String { prefix(1).uppercased() + dropFirst() }
}
