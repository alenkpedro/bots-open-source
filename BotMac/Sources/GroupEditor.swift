// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// A group's name, editable. Empty goes back to the members' names ("Você, Orion, Vega").
struct GroupNameField: View {
    @Environment(AppModel.self) private var model
    let conversation: Conversation
    @State private var draft = ""

    var body: some View {
        let fallback = AppModel.groupTitle(Conversation.untitled(conversation), model.members(conversation))
        VStack(alignment: .leading, spacing: Space.xs) {
            FloatingField("Nome da equipe", text: $draft, limit: 60, autofocus: true, onSubmit: save)
            Text(draft.isEmpty ? "Sem nome, fica \(fallback)." : "Salvo quando você fecha.").textStyle(.caption).foregroundStyle(Color.textSubtle)
        }
        .onAppear { draft = conversation.title ?? "" }
        // Saved as you leave or press Return: one way out (Pronto) instead of a Salvar beside it (Alex, 22/10).
        .onDisappear { if draft != (conversation.title ?? "") { save() } }
        // Someone else renamed it: follow along unless you were mid-edit.
        .onChange(of: conversation.title) { old, t in if draft == (old ?? "") { draft = t ?? "" } }
    }

    private func save() {
        model.renameGroup(conversation.id, draft)
    }
}

/// Who's in a group: open a Bot's own chat, take it out (a group keeps 2), or add another. Leader as a tag,
/// the actions in ⋯, and "Adicionar um Bot seu" opens the picker with search and mascots instead of a system
/// menu of 21 bare names that ran past the window (Iago, approved by Alex 26/10).
struct GroupMembers: View {
    @Environment(AppModel.self) private var model
    let conversation: Conversation
    let open: (Bot) -> Void
    @State private var picking = false

    /// In a team, the member's role (and who leads); elsewhere, what the Bot does.
    static func subtitle(_ c: Conversation, _ bot: Bot) -> String {
        if c.isTeam {
            let role = c.team?.roles?[bot.id]?.trimmingCharacters(in: .whitespaces) ?? ""
            if bot.id == c.leaderBotId {
                if role.isEmpty { return "Líder" }
                return role.folding(options: .diacriticInsensitive, locale: nil).lowercased().contains("lider") ? role : "Líder · \(role)"
            }
            if !role.isEmpty { return role }
        }
        return bot.description.isEmpty ? "Sem função definida" : bot.description
    }

    /// The line under a member's name when Líder is already its tag: the role, or what it does.
    private func detail(_ bot: Bot) -> String {
        let role = conversation.team?.roles?[bot.id]?.trimmingCharacters(in: .whitespaces) ?? ""
        let leads = role.folding(options: .diacriticInsensitive, locale: nil).lowercased() == "lider"
        let what = conversation.isTeam && !role.isEmpty && !leads ? role : (bot.description.isEmpty ? "Sem função definida" : bot.description)
        return [what, model.botOwnerTag(bot, in: conversation.id)].compactMap { $0 }.joined(separator: " · ")
    }

    var body: some View {
        let members = model.members(conversation)
        let others = model.myBots.filter { !conversation.botIds.contains($0.id) && !$0.hidden }.sorted { $0.createdAt < $1.createdAt }
        // Someone else's group: you take out only your own Bots, whatever the count (it's not your group to keep at two).
        let guest = model.isGuest(conversation.id)
        let canRemove = guest || members.count > AppModel.groupLimits.lowerBound
        let full = members.count >= AppModel.groupLimits.upperBound
        let name = conversation.title ?? AppModel.groupTitle(conversation, members)
        SheetSection(title: "Na equipe \(name)") {
            ForEach(members) { bot in
                HStack(spacing: Space.sm) {
                    Button { open(bot) } label: {
                        HStack(spacing: Space.sm) {
                            BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 32,
                                      state: model.activeRun(botId: bot.id, in: conversation.id) != nil ? .working : .idle, photo: bot.avatarUrl)
                            VStack(alignment: .leading, spacing: 1) {
                                HStack(spacing: Space.xs) {
                                    Text(bot.name).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                                    if conversation.isTeam && bot.id == conversation.leaderBotId { RowTag(text: "Líder", tint: Color.accent) }
                                }
                                Text(detail(bot)).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                            }
                            Spacer(minLength: 0)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help("Abrir a conversa com \(bot.name)")
                    .accessibilityLabel("\(bot.name). Abrir a conversa")
                    RowMore(label: "Ações de \(bot.name)") {
                        Button("Abrir a conversa") { open(bot) }
                        if model.canTakeOut(bot, of: conversation.id) {
                            Button("Tirar da equipe", role: .destructive) { model.removeGroupMember(conversation.id, bot.id) }
                                .disabled(!canRemove)
                            if !canRemove { Text("Uma equipe precisa de pelo menos 2 Bots") }
                        }
                    }
                }
            }
            Button { picking = true } label: {
                HStack(spacing: Space.sm) {
                    TileIcon(symbol: "plus", size: 32, tint: Color.accent)
                    Text("Adicionar um Bot seu").textStyle(.body).fontWeight(.medium).foregroundStyle(full || others.isEmpty ? Color.textSubtle : Color.accent)
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(full || others.isEmpty)
            .help(full ? "Uma equipe tem no máximo \(AppModel.groupLimits.upperBound) Bots" : others.isEmpty ? "Todos os seus Bots já estão aqui" : "Escolher um Bot para entrar")
            .popover(isPresented: $picking, arrowEdge: .bottom) {
                SearchPicker(items: model.botPickItems(others), footer: guest ? "Entra como seu Bot, com o seu nome" : nil) { id in
                    picking = false
                    model.addGroupMember(conversation.id, id)
                }
            }
        }
    }
}

extension Conversation {
    /// The same conversation without its own name, to show what the default name would be.
    static func untitled(_ c: Conversation) -> Conversation { var u = c; u.title = nil; return u }
}
