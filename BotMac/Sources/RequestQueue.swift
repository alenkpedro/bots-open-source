// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// "Esperando você" as a queue (the idea of Cue's agent approval card, Alex 29/10): the request on top whole, with
/// how risky it is, why the Bot asks, what exactly it'll run, "Sempre permitir" and the buttons; the others one line
/// each under "Na fila". Answered, the next one comes up. Mac's popover, the iPhone's list and the Windows popover.
extension AppModel {
    enum RequestRisk { case high, sensitive }

    /// Passwords, money, sharing and the rest of "Sempre com você": never all at once, never by a swipe.
    static func onTheFloor(_ w: Waiting) -> Bool { w.message.payload["floor"] != nil }

    /// High: it deletes or can't be undone (ApprovalRisk). Sensitive: "Sempre com você" (a password, money).
    func risk(_ w: Waiting) -> RequestRisk? {
        guard w.kind == "approval" else { return nil }
        if ApprovalRisk.isDangerous(command: w.message.payload["command"]?.string ?? "", title: w.message.body) { return .high }
        return Self.onTheFloor(w) ? .sensitive : nil
    }

    /// "agora", "há 6 min", "há 2 h".
    static func ago(_ date: Date, now: Date = Date()) -> String {
        let s = max(0, now.timeIntervalSince(date))
        if s < 60 { return "agora" }
        if s < 3600 { return "há \(Int(s / 60)) min" }
        if s < 86_400 { return "há \(Int(s / 3600)) h" }
        return date.formatted(.dateTime.day().month(.abbreviated))
    }

    /// The kind as a tag: what the request is (a password and money are their own).
    static func requestTag(_ w: Waiting) -> (text: String, symbol: String, tint: Color) {
        switch w.kind {
        case "question": return ("Pergunta", "bubble.left.fill", Color.accent)
        case "takeover": return ("Computador", "desktopcomputer", Color.teal)
        default:
            switch w.message.payload["floor"]?.string {
            case "credentials": return ("Senha", "lock.fill", Color.warning)
            case "money": return ("Dinheiro", "creditcard.fill", Color.warning)
            case "account_deletion": return ("Apagar conta", "trash.fill", Color.warning)
            case "security_settings": return ("Segurança", "lock.shield.fill", Color.warning)
            default: return ("Permissão", "checkmark.shield.fill", Color.warning)
            }
        }
    }
}

/// The request on top, whole.
struct RequestCard: View {
    @Environment(AppModel.self) private var model
    let waiting: AppModel.Waiting
    let open: () -> Void
    /// On the Mac: ⏎ allows and R refuses the one on top (not one that deletes or a password).
    var keys = false
    @State private var always = false
    @State private var reply = ""

    var body: some View {
        let w = waiting
        let bot = w.message.authorBotId.flatMap { model.bots[$0] }
        let tag = AppModel.requestTag(w)
        let risk = model.risk(w)
        let approval = w.kind == "approval" ? model.approval(for: w.message) : nil
        let question = w.kind == "question" ? model.question(for: w.message) : nil
        let command = w.message.payload["command"]?.string ?? ""
        let why = w.message.payload[snake: "brief"]?.string
        let floor = AppModel.onTheFloor(w)
        let rule = approval.flatMap { a in floor ? nil : model.topicOffer(a) ?? model.alwaysRule(a).map { ($0.label, $0.explains) } }
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.xs) {
                BotAvatar(name: bot?.name ?? "Bot", seed: bot?.avatarSeed ?? "m:0:0", size: 22, photo: bot?.avatarUrl)
                Text(bot?.name ?? "Bot").scaledFont(size: Self.pt(13), weight: .semibold).foregroundStyle(Color.text).lineLimit(1)
                RowTag(text: tag.text, tint: tag.tint, symbol: tag.symbol)
                Spacer(minLength: Space.xs)
                // The tag already says Senha or Dinheiro; what can't be undone gets its own word.
                if risk == .high {
                    Label("Sem volta", systemImage: "exclamationmark.triangle.fill")
                        .scaledFont(size: Self.pt(11), weight: .semibold).foregroundStyle(Color.danger)
                } else {
                    Text(AppModel.ago(w.message.createdAt)).textStyle(.small).foregroundStyle(Color.textSubtle)
                }
            }
            Text(w.message.body).scaledFont(size: Self.pt(15), weight: .semibold).foregroundStyle(Color.text)
                .lineLimit(4).fixedSize(horizontal: false, vertical: true)
            if let why, !why.isEmpty {
                (Text("Por quê  ").foregroundStyle(Color.textSubtle).fontWeight(.medium) + Text(why).foregroundStyle(Color.textMuted))
                    .textStyle(.small).lineLimit(3).fixedSize(horizontal: false, vertical: true)
            }
            if !command.isEmpty {
                Text(command).scaledFont(size: Self.pt(12), design: .monospaced).foregroundStyle(Color.text).lineLimit(4)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, Space.sm).padding(.vertical, Space.xs + 2)
                    .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.surface2))
                    .textSelection(.enabled)
            }
            if let approval {
                if floor || risk == .high {
                    // On purpose one by one, in the chat, where the whole thing is in view.
                    HStack(spacing: Space.xs) {
                        Text(floor ? "Senha, dinheiro e compartilhamento só na conversa." : "Pode apagar ou não ter volta: confira na conversa.")
                            .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: Space.xs)
                        if !floor { Button("Recusar") { model.decide(approval, approve: false) }.buttonStyle(BotButtonStyle(.secondary, size: .sm)) }
                        Button("Abrir", action: open).buttonStyle(BotButtonStyle(.primary, size: .sm))
                    }
                } else {
                    if let rule {
                        // A box, not a switch: it goes with the Permitir below, it doesn't act on its own.
                        Button { always.toggle() } label: {
                            HStack(spacing: 6) {
                                Image(systemName: always ? "checkmark.square.fill" : "square").font(.system(size: 13))
                                    .foregroundStyle(always ? Color.accent : Color.textSubtle)
                                Text(rule.0).textStyle(.small).foregroundStyle(Color.textMuted)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .help(rule.1)
                        .accessibilityValue(always ? "marcado" : "desmarcado")
                        #if os(iOS)
                        // No hover on the phone: what the box does is written under it.
                        Text(rule.1).textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                        #endif
                    }
                    let allow = {
                        if always, rule != nil {
                            if model.topicOffer(approval) != nil { model.allowInTopic(approval) } else { model.alwaysAllow(approval) }
                        }
                        Haptics.success()
                        model.decide(approval, approve: true)
                    }
                    let refuse = { Haptics.warning(); model.decide(approval, approve: false) }
                    #if os(iOS)
                    // The chat card's 44 pt buttons: these were the Mac's 24 pt ones, 4 pt apart, on the
                    // first thing you answer when you open the app (review, 31/10 S9 and 09/11).
                    HStack(spacing: Space.sm) {
                        Button("Abrir", action: open).buttonStyle(CardButtonStyle(.text))
                        Button("Recusar", action: refuse).buttonStyle(CardButtonStyle(.outline))
                        Button("Permitir", action: allow).buttonStyle(CardButtonStyle(.primary))
                    }
                    #else
                    HStack(spacing: Space.xs) {
                        Button("Abrir", action: open).buttonStyle(BotButtonStyle(.ghost, size: .sm))
                        Spacer()
                        Button(action: refuse) { Text("Recusar") + Text(keys ? "  R" : "").foregroundStyle(Color.textSubtle) }
                            .buttonStyle(BotButtonStyle(.secondary, size: .sm))
                            .keyboardShortcut(keys ? KeyboardShortcut("r", modifiers: []) : nil)
                        Button(action: allow) { Text("Permitir") + Text(keys ? "  ⏎" : "").foregroundStyle(Color.onAccent.opacity(0.7)) }
                            .buttonStyle(BotButtonStyle(.primary, size: .sm))
                            .keyboardShortcut(keys ? KeyboardShortcut(.return, modifiers: []) : nil)
                    }
                    #endif
                }
            } else if let question {
                // "Escolha quantas quiser", or more options than the four shown here: a tap on one answered with
                // that one alone and the Bot went on with half an answer. In the chat, like the notch island
                // does (NotchIsland.swift, question; review 31/10 B1).
                let multiple = w.message.payload["multiple"]?.bool == true
                if multiple || question.options.count > 4 {
                    HStack(spacing: Space.xs) {
                        Text(multiple ? "Dá para escolher mais de uma: responda na conversa." : "São \(question.options.count) opções: escolha na conversa.")
                            .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: Space.xs)
                        Button("Escolher na conversa", action: open).buttonStyle(BotButtonStyle(.primary, size: .sm))
                    }
                } else if !question.options.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(question.options, id: \.self) { o in
                            Button { model.answer(question, o) } label: {
                                Text(o).textStyle(.body).foregroundStyle(Color.text).multilineTextAlignment(.leading)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.horizontal, Space.sm).padding(.vertical, Space.xs + 2)
                                    .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.surface2))
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                if !(multiple || question.options.count > 4), question.allowCustom || question.options.isEmpty {
                    HStack(spacing: Space.xs) {
                        TextField("Sua resposta", text: $reply, axis: .vertical).lineLimit(1...4).textFieldStyle(.plain)
                            .textStyle(.body).padding(.horizontal, Space.sm).padding(.vertical, Space.xs + 2)
                            .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.surface2))
                            .onSubmit(send)
                        Button("Responder", action: send).buttonStyle(BotButtonStyle(.primary, size: .sm))
                            .disabled(reply.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                HStack {
                    Button("Dispensar") { model.dismiss(question) }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
                    Spacer()
                    Button("Abrir a conversa", action: open).buttonStyle(BotButtonStyle(.ghost, size: .sm))
                }
            } else {
                HStack { Spacer(); Button("Assumir", action: open).buttonStyle(BotButtonStyle(.primary, size: .sm)) }
            }
        }
        .padding(Space.sm + 4)
        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2.opacity(0.55)))
        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous)
            .stroke(risk == .high ? Color.danger.opacity(0.45) : Color.border, lineWidth: 1))
        .onChange(of: w.message.id) { always = false; reply = "" }
        .accessibilityElement(children: .contain)
    }

    /// A Mac point size at the phone's scale (the type tokens add the same 3 pt there).
    private static func pt(_ mac: CGFloat) -> CGFloat {
        #if os(iOS)
        mac + 3
        #else
        mac
        #endif
    }

    private func send() {
        guard let q = model.question(for: waiting.message) else { return }
        let text = reply.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        model.answer(q, text); reply = ""
    }
}

/// A request under "Na fila", a line (Alex, 29/10; back 14/11): the Bot and the kind, what it asks, how long ago. A
/// click brings it up as the card on top; a quick answer where one is safe (on the Mac on hover, on the iPhone a swipe
/// in the list), and the chat from the right click or a long press.
struct RequestQueueRow: View {
    @Environment(AppModel.self) private var model
    let waiting: AppModel.Waiting
    let pick: () -> Void
    var open: (() -> Void)? = nil
    @State private var hover = false

    #if os(iOS)
    private static let tile: CGFloat = 32
    #else
    private static let tile: CGFloat = 24
    #endif

    /// Answerable from the line: an approval that can go without its card (not a password, money or what can't be undone).
    private var approval: Approval? {
        waiting.kind == "approval" && !AppModel.onTheFloor(waiting) && model.risk(waiting) != .high ? model.approval(for: waiting.message) : nil
    }
    private var question: Question? { waiting.kind == "question" ? model.question(for: waiting.message) : nil }

    var body: some View {
        let w = waiting
        let bot = w.message.authorBotId.flatMap { model.bots[$0] }
        let tag = AppModel.requestTag(w)
        let high = model.risk(w) == .high
        // Amber for what asks permission (the "waiting" colour), red for what can't be undone, else the Bot's colour.
        let glyph = high ? Color.danger : w.kind == "approval" ? tag.tint : bot.map { BotHue.inkColor(for: $0.avatarSeed) } ?? tag.tint
        let asks = AppModel.plainText(w.message.body).replacingOccurrences(of: "\n", with: " ")
        let quick = hover && (approval != nil || question != nil)
        HStack(spacing: Space.sm) {
            Button(action: pick) {
                HStack(spacing: Space.sm) {
                    BotTile(seed: bot?.avatarSeed ?? "m:0:0", photo: bot?.avatarUrl, size: Self.tile)
                    VStack(alignment: .leading, spacing: 1) {
                        HStack(alignment: .firstTextBaseline, spacing: Space.xs) {
                            (Text(bot?.name ?? "Bot").fontWeight(.semibold).foregroundStyle(Color.text)
                             + Text("  ") + Text(Image(systemName: high ? "exclamationmark.triangle.fill" : tag.symbol)).foregroundStyle(glyph)
                             + Text(" " + (high ? "Sem volta" : tag.text)).foregroundStyle(Color.textMuted))
                                .lineLimit(1)
                            Spacer(minLength: Space.xs)
                            if !quick {
                                Text(AppModel.ago(w.message.createdAt)).foregroundStyle(Color.textSubtle).monospacedDigit().fixedSize()
                            }
                        }
                        .textStyle(.small)
                        Text(asks).textStyle(.small).foregroundStyle(Color.text).lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(bot?.name ?? "Bot"), \(high ? "Sem volta" : tag.text), \(AppModel.ago(w.message.createdAt)): \(asks)")
            .accessibilityHint("Mostra este pedido em cima")
            .accessibilityActions {
                if let open { Button("Abrir a conversa", action: open) }
                if let approval {
                    Button("Permitir") { model.decide(approval, approve: true) }
                    Button("Negar") { model.decide(approval, approve: false) }
                }
                if let question { Button("Dispensar") { model.dismiss(question) } }
            }
            #if os(macOS)
            if quick {
                // Negar or Dispensar beside Permitir, round and quiet: the card is where you read before you go.
                if let approval {
                    IconButton("xmark", label: "Negar", size: 24) { Haptics.warning(); model.decide(approval, approve: false) }
                    IconButton("checkmark", label: "Permitir", size: 24) { Haptics.success(); model.decide(approval, approve: true) }
                } else if let question {
                    IconButton("xmark", label: "Dispensar", size: 24) { model.dismiss(question) }
                }
            }
            #endif
        }
        #if os(iOS)
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm + 2)
        .frame(minHeight: Layout.listRowPhone)
        #else
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        .frame(minHeight: 44)
        .background(hover ? Color.surfaceHover : Color.clear)
        .onHover { hover = $0 }
        #endif
        .contextMenu {
            if let open { Button("Abrir a conversa", systemImage: "bubble.left.and.text.bubble.right", action: open) }
            if let approval {
                Button("Permitir", systemImage: "checkmark") { Haptics.success(); model.decide(approval, approve: true) }
                Button("Negar", systemImage: "xmark", role: .destructive) { Haptics.warning(); model.decide(approval, approve: false) }
            }
            if let question { Button("Dispensar", systemImage: "xmark", role: .destructive) { model.dismiss(question) } }
        }
    }
}
