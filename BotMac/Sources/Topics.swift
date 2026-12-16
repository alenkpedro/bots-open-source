// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

// Tópicos: a project inside a team's group (Pessoa1, 22/10; Alex said go, 26/10). A topic is a message of the group
// with payload.topic = { title, state, allow, decide } (botd topics.ts); what's said in it is that message's thread.
// Each Bot keeps a session per topic, and the topic carries its own approvals: commands freed in it ("Sempre neste
// tópico") and "Decidir por mim" for every Bot in it. Passwords, money, sharing and deleting still ask.

struct TopicInfo: Equatable {
    let id: String
    var title: String
    var open: Bool
    var allow: [String]
    var decide: Bool
}

extension AppModel {
    /// The topic a message opens.
    func topic(_ m: Message) -> TopicInfo? {
        guard m.threadParentId == nil, let t = m.payload["topic"]?.object else { return nil }
        let allow = t["allow"]?.strings ?? []
        return TopicInfo(id: m.id, title: t["title"]?.string ?? "Tópico", open: t["state"]?.string != "closed", allow: allow, decide: t["decide"]?.bool == true)
    }
    /// The topic a message is in (its thread's root), or the one it opens.
    func topicOf(_ m: Message) -> TopicInfo? {
        if let parent = m.threadParentId { return messages[parent].flatMap(topic) }
        return topic(m)
    }
    /// A group's topics: open ones first, then by the latest thing said in them.
    func topics(in conversationId: String) -> [Message] {
        let roots = thread(conversationId).filter { topic($0) != nil }
        let last = { (m: Message) in self.replies(to: m).last?.createdAt ?? m.createdAt }
        return roots.sorted { a, b in
            let (oa, ob) = (topic(a)!.open, topic(b)!.open)
            return oa != ob ? oa : last(a) > last(b)
        }
    }

    /// "Novo tópico": its title, sent to no one, so no Bot answers it; then its thread opens.
    func openTopic(in conversationId: String, title: String) {
        let t = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
        guard !t.isEmpty else { return }
        perform { try await self.store.openTopic(conversationId: conversationId, title: t, clientId: UUID().uuidString.lowercased()) }
    }

    /// Changes a topic (its name, closed or open, what's freed in it, "Decidir por mim"), on its message.
    func updateTopic(_ id: String, _ change: (inout [String: JSONValue]) -> Void) {
        guard let root = messages[id], var t = root.payload["topic"]?.object else { return }
        change(&t)
        var payload = root.payload
        payload["topic"] = .object(t)
        let before = root.payload
        messages[id]?.payload = payload
        perform(undo: { self.messages[id]?.payload = before }) { try await self.store.updateMessage(id: id, body: nil, payload: payload) }
    }
    func setTopicDecides(_ id: String, _ on: Bool) { updateTopic(id) { $0["decide"] = .bool(on) } }
    func setTopicOpen(_ id: String, _ open: Bool) { updateTopic(id) { $0["state"] = .string(open ? "open" : "closed") } }
    func removeTopicRule(_ id: String, _ rule: String) {
        updateTopic(id) { t in t["allow"] = .array((t["allow"]?.strings ?? []).filter { $0 != rule }.map { .string($0) }) }
    }

    /// What "Sempre neste tópico" frees for a command: a script's folder for python3/node ("python3 /…/scripts/"),
    /// or the program ("ffmpeg"). nil when that can't be said safely: chained, sudo, rm, a program that runs anything else.
    nonisolated static func topicRule(for command: String) -> String? {
        let cmd = command.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cmd.isEmpty, cmd.range(of: #"[;&|<>`\n]|\$\(|\bsudo\b|\brm\b"#, options: .regularExpression) == nil else { return nil }
        let words = cmd.split(whereSeparator: \.isWhitespace).map(String.init)
        guard let first = words.first, !first.contains("=") else { return nil }
        let program = (first as NSString).lastPathComponent
        if ["python", "python3", "node", "ruby", "php", "bash", "sh", "zsh"].contains(program) {
            // The script's own folder, an absolute one, never a home or the root.
            guard let script = words.dropFirst().first(where: { !$0.hasPrefix("-") }), script.hasPrefix("/"), !script.contains("..") else { return nil }
            let folder = (script as NSString).deletingLastPathComponent
            guard folder.split(separator: "/").count >= 3 else { return nil }
            return "\(first) \(folder)/"
        }
        if runsAnything.contains(program) { return nil }
        return first
    }
    /// "Sempre neste tópico" on a card in a topic: this kind of command, freed for every Bot in the topic.
    func topicOffer(_ a: Approval) -> (label: String, explains: String)? {
        guard let id = a.payload[snake: "topic_id"]?.string, let root = messages[id], let t = topic(root),
              (a.payload["tool"]?.string ?? "Bash") == "Bash", let rule = Self.topicRule(for: a.payload["command"]?.string ?? "") else { return nil }
        return ("Sempre neste tópico", "“Sempre neste tópico” libera “\(rule)” para todos os Bots de “\(t.title)”, só neste tópico. Senha, dinheiro e apagar continuam pedindo.")
    }
    func allowInTopic(_ a: Approval) {
        guard let id = a.payload[snake: "topic_id"]?.string, let rule = Self.topicRule(for: a.payload["command"]?.string ?? "") else { return }
        updateTopic(id) { t in
            let now = t["allow"]?.strings ?? []
            if !now.contains(rule) { t["allow"] = .array((now + [rule]).suffix(50).map { .string($0) }) }
        }
        decide(a, approve: true)
    }
}

/// A topic in the group's chat: its name, how much was said, who's in it, Abrir.
struct TopicCard: View {
    @Environment(AppModel.self) private var model
    let message: Message
    let open: () -> Void

    var body: some View {
        let t = model.topic(message)
        let replies = model.replies(to: message)
        Button(action: open) {
            HStack(spacing: Space.sm) {
                Image(systemName: t?.open == false ? "checkmark.circle" : "number")
                    .font(.system(size: 14, weight: .semibold)).foregroundStyle(t?.open == false ? Color.textSubtle : Color.accent)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.surfaceHover))
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: Space.xs) {
                        Text(t?.title ?? "Tópico").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                        if t?.open == false { RowTag(text: "Fechado") }
                    }
                    Text(replies.isEmpty ? "Tópico novo" : "\(replies.count) \(replies.count == 1 ? "mensagem" : "mensagens") · \(Self.ago(replies.last?.createdAt ?? message.createdAt))")
                        .textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                }
                Spacer(minLength: Space.sm)
                Text("Abrir").textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.accent)
            }
            .padding(Space.sm + 2)
            .frame(maxWidth: 420, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Tópico \(t?.title ?? ""). Abrir")
    }

    static func ago(_ d: Date) -> String {
        let s = Date().timeIntervalSince(d)
        if s < 60 { return "agora" }
        if s < 3600 { return "há \(Int(s / 60)) min" }
        if s < 86_400 { return "há \(Int(s / 3600)) h" }
        return d.formatted(.dateTime.day().month(.abbreviated))
    }
}

/// The top of an open topic: its approvals ("Decidir por mim" here, what's freed here) and Fechar / Reabrir.
struct TopicHeader: View {
    @Environment(AppModel.self) private var model
    let topic: TopicInfo

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Toggle(isOn: Binding(get: { topic.decide }, set: { model.setTopicDecides(topic.id, $0) })) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Decidir por mim neste tópico").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text)
                    Text("Para todos os Bots daqui. Senha, dinheiro e apagar continuam pedindo.").textStyle(.caption).foregroundStyle(Color.textMuted)
                }
            }
            .toggleStyle(.bots)
            if !topic.allow.isEmpty {
                Text("Liberado neste tópico").textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.textSubtle).padding(.top, 2)
                ForEach(topic.allow, id: \.self) { rule in
                    HStack(spacing: Space.xs) {
                        Text(rule).scaledFont(size: 12, design: .monospaced).foregroundStyle(Color.text).lineLimit(1).truncationMode(.middle)
                        Spacer(minLength: Space.xs)
                        Button("Tirar") { model.removeTopicRule(topic.id, rule) }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
                    }
                }
            }
            Button(topic.open ? "Fechar tópico" : "Reabrir tópico") { model.setTopicOpen(topic.id, !topic.open) }
                .buttonStyle(BotButtonStyle(.ghost, size: .sm))
        }
        .padding(Space.sm + 2)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2.opacity(0.55)))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
    }
}

/// "Novo tópico": a name, then its thread opens.
struct NewTopicSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let conversationId: String
    @State private var title = ""

    var body: some View {
        ModalSheet(symbol: "number", title: "Novo tópico", subtitle: "Um projeto dentro da equipe: cada Bot tem uma sessão só dele aqui, e as aprovações valem só aqui.", width: 420) {
            FloatingField("Nome (ex.: Episódio 4)", text: $title, limit: 80, autofocus: true, onSubmit: create)
        } footer: {
            ModalButtons(action: "Criar", enabled: !title.trimmingCharacters(in: .whitespaces).isEmpty, onCancel: { dismiss() }, onAction: create)
        }
    }

    private func create() {
        guard !title.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        model.openTopic(in: conversationId, title: title)
        dismiss()
    }
}
