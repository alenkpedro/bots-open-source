// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation

// Grupos com colegas (Alex, 22/10): a group of yours, with your Bots, that other people with a Bots
// account join by an invite link (migration 49). The rows stay the owner's, so his botd answers; each
// member reads the group and writes through the group's functions. What's written there is sealed with
// the group's key (E2E.swift, "g1:"), which reaches each member sealed to their account.

/// Someone in a group: the owner, an admin (invites and removes) or a member (talks).
struct GroupPerson: Codable, Hashable, Identifiable {
    let conversationId: String
    let userId: String
    var role: String                // owner | admin | member
    var name: String
    var lastReadAt: Date? = nil
    /// Their profile picture (a small data URL), when the group's photos could be read.
    var photo: String? = nil
    var id: String { "\(conversationId):\(userId)" }
    var isOwner: Bool { role == "owner" }
    var canInvite: Bool { role == "owner" || role == "admin" }
    /// The tag beside their name in the group: who made it, who invites.
    var roleTag: String? { role == "owner" ? "Dono" : role == "admin" ? "Admin" : nil }
}

/// What the owner frees for the group, besides talking and searching the web.
struct GroupPermissions: Codable, Hashable {
    /// The team's board, roles and notes (team_task, team_note, update_team…): always the members' now (botd).
    var team: Bool? = nil
    var computer: Bool? = nil
    var commands: Bool? = nil
    var connectors: [String]? = nil
    /// Your WhatsApp chats (the key is still "relay", as stored) and files outside the group's folder (Alex, 25/10).
    var relay: Bool? = nil
    var files: Bool? = nil
    /// One Bot's own, over the group's: "Sempre neste grupo" on a card frees one tool for that Bot.
    var bots: [String: BotOwn]? = nil
    struct BotOwn: Codable, Hashable {
        var computer: Bool? = nil, commands: Bool? = nil, relay: Bool? = nil, files: Bool? = nil, team: Bool? = nil
        var connectors: [String]? = nil
        /// What it has, in words ("conversas do WhatsApp, comandos no Mac").
        func words(apps: [String: String]) -> [String] {
            [relay == true ? "conversas do WhatsApp" : nil, commands == true ? "comandos no Mac" : nil, computer == true ? "computador dos Bots" : nil,
             files == true ? "arquivos fora da pasta" : nil].compactMap { $0 } + (connectors ?? []).compactMap { apps[$0] }
        }
    }
    /// That tool freed for that Bot ("group:relay", "group:connectors:<id>").
    mutating func free(_ use: String, connector: String?, for botId: String) {
        var own = bots?[botId] ?? BotOwn()
        switch use {
        case "relay": own.relay = true
        case "commands": own.commands = true
        case "computer": own.computer = true
        case "files": own.files = true
        case "team": own.team = true
        case "connectors": if let connector, !(own.connectors ?? []).contains(connector) { own.connectors = (own.connectors ?? []) + [connector] }
        default: return
        }
        bots = (bots ?? [:]).merging([botId: own]) { $1 }
    }
}

/// A group with colleagues: who's in it and what's freed there.
struct GroupInfo: Codable, Hashable, Identifiable {
    let conversationId: String
    var ownerId: String
    var people: [GroupPerson]
    var permissions: GroupPermissions = .init()
    var id: String { conversationId }
    func person(_ userId: String?) -> GroupPerson? { people.first { $0.userId == (userId ?? ownerId) } }
    func role(of userId: String?) -> String? { userId.flatMap { u in people.first { $0.userId == u }?.role } }
}

/// The invite link: a normal web address (WhatsApp and Mail make it clickable; "bots-app://" showed as plain
/// text, Alex 23/10) whose page hands the code to the app as "bots-app://grupo/<code>". The code rides after
/// the "#", so it never reaches the server. Either link, or the code alone, works when pasted.
enum GroupLink {
    static let page = "https://updates.example.invalid/grupo.html"
    /// Links sent before the site moved to Cloudflare Pages (23/10) still open the group.
    static let oldPage = "https://updates.example.invalid/bots/grupo.html"
    static func url(_ code: String) -> URL { URL(string: "\(page)#\(code)")! }
    static func code(from url: URL) -> String? {
        if url.scheme == "bots-app", url.host() == "grupo" { return code(fromText: url.lastPathComponent) }
        if [page, oldPage].contains(where: url.absoluteString.hasPrefix), let f = url.fragment { return code(fromText: f) }
        return nil
    }
    /// A code in what someone pasted: either link or the code itself.
    static func code(fromText text: String) -> String? {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.contains("://"), let u = URL(string: t) { return code(from: u) }
        let c = t.lowercased()
        return c.count == 16 && c.allSatisfy({ $0.isHexDigit }) ? c : nil
    }
}

extension GroupInfo {
    /// How someone shows in the group: their name, "Você" for you.
    func label(of userId: String?, me: String?) -> String {
        let id = userId ?? ownerId
        if id == me { return "Você" }
        let name = person(id)?.name.trimmingCharacters(in: .whitespaces) ?? ""
        return name.isEmpty ? "Colega" : name
    }
}

extension AppModel {
    /// Your Bots: a group you joined brings its owner's Bots along, but they're his, shown only there.
    var myBots: [Bot] { bots.values.filter { $0.userId == nil || me == nil || $0.userId == me } }
    func group(_ conversationId: String?) -> GroupInfo? { conversationId.flatMap { groups[$0] } }
    /// Someone else's group you're in.
    func isGuest(_ conversationId: String?) -> Bool { group(conversationId).map { $0.ownerId != me } ?? false }
    /// Your role in a group (owner, admin, member), nil when it isn't one with colleagues.
    func myRole(_ conversationId: String?) -> String? { group(conversationId)?.role(of: me) }

    /// Who wrote a person's message in a group with colleagues ("Você", "Ana"); nil anywhere else.
    func personName(_ m: Message) -> String? {
        guard m.authorKind == "user", let g = groups[m.conversationId] else { return nil }
        return g.label(of: m.authorUserId, me: me)
    }
    /// The photo of who wrote a person's message in a group with colleagues (yours, or theirs once readable).
    func personPhoto(_ m: Message) -> String? {
        guard m.authorKind == "user", let g = groups[m.conversationId] else { return nil }
        let id = m.authorUserId ?? g.ownerId
        return id == me ? profile?.photo : g.person(id)?.photo
    }
    /// A person's message that isn't yours (a colleague's): it shows on the other side, with their name.
    func isColleague(_ m: Message) -> Bool {
        guard m.authorKind == "user", let g = groups[m.conversationId], let me else { return false }
        return (m.authorUserId ?? g.ownerId) != me
    }
    /// Two messages from the same person (a group with colleagues): one name and one face for the run.
    nonisolated static func samePerson(_ a: Message, _ b: Message) -> Bool {
        a.authorKind == "user" && b.authorKind == "user" && a.authorUserId == b.authorUserId   // nil: the owner
    }
    /// In someone else's group, a card that's the owner's alone (his Mac, his accounts): you see it, he decides.
    func ownerDecides(_ a: Approval, in conversationId: String) -> Bool { isGuest(conversationId) && a.ownerOnly != false }

    /// The groups again (someone joined, left, a role or a key changed). A key that just arrived opens
    /// what showed as locked: those chats are read again.
    func reloadGroups() async {
        guard let list = try? await store.groups() else { return }
        groups = Dictionary(list.map { ($0.id, $0) }) { _, new in new }
        // Its name too: a chat that became shared got its title sealed with the group's key, and it stayed
        // "🔒 Mensagem protegida" on the iPhone, in the list, the header and the field (Alex, 23/10).
        // Only those chats are read again (it used to be everything: the whole snapshot).
        let lockedNames = list.map(\.id).filter { conversations[$0]?.title == E2E.locked }
        if !lockedNames.isEmpty, let rows = try? await store.conversations(ids: lockedNames) { for c in rows { conversations[c.id] = c } }
        for g in list where (logsMessages(g.id).contains { $0.body == E2E.locked }) {
            guard let rows = try? await store.messages(conversationId: g.id, before: nil, limit: 150) else { continue }
            for m in rows { messages[m.id] = m }
            reindex(rows)
        }
    }
    /// Something here still shows as locked: a group's key may have come since (checked with the health poll,
    /// when the change itself didn't arrive live).
    var hasLockedGroup: Bool { conversations.values.contains { $0.kind == "group" && $0.title == E2E.locked } }
    /// A group's Bot this app has no row for (one its owner added after you joined).
    var hasUnknownGroupBot: Bool { conversations.values.contains { c in c.kind == "group" && c.botIds.contains { bots[$0] == nil } } }
    /// Reads just those Bots' rows, once at a time; one asked in the last 10 minutes waits (it may not be
    /// readable at all, and every change to a chat used to read everything again for it).
    func fetchUnknownGroupBots() async {
        guard !fetchingGroupBots else { return }
        let now = Date()
        let ids = Set(conversations.values.filter { $0.kind == "group" }.flatMap(\.botIds))
            .filter { bots[$0] == nil && now.timeIntervalSince(groupBotsAskedAt[$0] ?? .distantPast) > 600 }
        guard !ids.isEmpty else { return }
        fetchingGroupBots = true; defer { fetchingGroupBots = false }
        for id in ids { groupBotsAskedAt[id] = now }
        if let rows = try? await store.bots(ids: Array(ids)) { for b in rows { bots[b.id] = b } }
    }
    private func logsMessages(_ conversationId: String) -> [Message] { messages.values.filter { $0.conversationId == conversationId } }

    /// "Convidar pessoas": the group becomes one with colleagues (once), and a new link.
    func inviteLink(_ conversationId: String) async throws -> URL {
        #if DEBUG
        if DemoData.on { return GroupLink.url("0123456789abcdef") }   // screenshots of the link's screen
        #endif
        if group(conversationId) == nil {
            try await store.shareGroup(conversationId: conversationId, name: profile?.name ?? "")
            await reloadGroups()
        }
        return GroupLink.url(try await store.createInvite(conversationId: conversationId, hours: 72))
    }

    /// In through a link: the group comes in with its history, and opens.
    func join(code: String) async throws {
        let conv = try await store.joinGroup(code: code, name: profile?.name ?? "")
        connect(quiet: true)
        Notifier.shared.openConversation = conv
        #if os(macOS)
        selectedConversationId = conv
        #endif
    }

    /// The people of a group with colleagues, the owner first and then you last; empty anywhere else.
    func people(_ conversationId: String) -> [GroupPerson] {
        guard let g = group(conversationId) else { return [] }
        return g.people.sorted { a, b in
            if a.isOwner != b.isOwner { return a.isOwner }
            if (a.userId == me) != (b.userId == me) { return b.userId == me }
            return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
        }
    }
    /// The face a group with colleagues shows beside its Bots: someone else in it (the owner, in theirs).
    func groupFace(_ conversationId: String) -> (name: String, photo: String?)? {
        guard let g = group(conversationId) else { return nil }
        let other = g.ownerId != me ? g.person(g.ownerId) : people(conversationId).first { $0.userId != me }
        guard let p = other else { return nil }
        return (p.name.isEmpty ? "Colega" : p.name, p.photo)
    }
    /// "de Ana": a Bot of someone else's in a group with colleagues (migration 53); nil for yours and anywhere else.
    func botOwnerTag(_ b: Bot, in conversationId: String) -> String? {
        guard let g = group(conversationId), let owner = b.userId, owner != me else { return nil }
        let name = g.person(owner)?.name.trimmingCharacters(in: .whitespaces) ?? ""
        return "de \(name.isEmpty ? "um colega" : name)"
    }
    /// You may bring Bots of yours here: your group, or one where you're an admin (Alex, 23/10).
    func canBringBots(_ conversationId: String) -> Bool {
        guard let g = group(conversationId) else { return !isGuest(conversationId) }
        return g.person(me)?.canInvite == true
    }
    /// You may take this Bot out: it's yours, or the group is.
    func canTakeOut(_ b: Bot, of conversationId: String) -> Bool { !isGuest(conversationId) || b.userId == me }
    /// Who "@" offers in a group: its Bots, then the people in it (not you), as typed so far.
    func mentionOptions(_ conversationId: String, bots: [Bot], typed q: String) -> [MentionOption] {
        let q = q.lowercased()
        let fromBots = bots.filter { $0.name.lowercased().hasPrefix(q) }.map { MentionOption(name: $0.name, seed: $0.avatarSeed, tag: $0.label) }
        let fromPeople = people(conversationId).filter { $0.userId != me && !$0.name.isEmpty }
            .filter { p in p.name.lowercased().hasPrefix(q) || p.name.lowercased().split(separator: " ").contains { $0.hasPrefix(q) } }
            .map { MentionOption(name: $0.name, seed: $0.userId, tag: "Pessoa", person: true, photo: $0.photo) }
        return fromBots + fromPeople + mentionApps.filter { $0.name.lowercased().hasPrefix(q) }
            .map { MentionOption(name: $0.name, seed: $0.name, tag: "Ferramenta", symbol: $0.symbol) }
    }
    /// What "@" can point a Bot to besides Bots and people: its browser, its computer and your connected
    /// apps (Pessoa5, 24/10: "usar @ no chat para indicar a ferramenta"). botd tells the Bot to use it.
    var mentionApps: [(name: String, symbol: String)] {
        var list: [(String, String)] = [("Navegador", "globe"), ("Computador", "desktopcomputer")]
        for c in connectors.values where c.enabled && !c.displayName.isEmpty {
            let name = c.displayName.replacingOccurrences(of: " ", with: "")
            if !list.contains(where: { $0.0.caseInsensitiveCompare(name) == .orderedSame }) { list.append((name, "puzzlepiece.extension")) }
        }
        return list.map { (name: $0.0, symbol: $0.1) }
    }
    /// What "@Name" marks in a chat: its Bots, and in a group with colleagues its people (they open nothing).
    func mentionTargets(_ conversationId: String, bots: [Bot]) -> [MentionTarget] {
        // The Bot's colour for text (4.5:1 or more): the bright one vanished, a grey Bot's on a light page (Alex, 13/11).
        bots.map { MentionTarget(id: $0.id, name: $0.name, color: BotHue.inkColor(for: $0.avatarSeed)) }
            + people(conversationId).filter { !$0.name.isEmpty }.map { MentionTarget(id: "person-\($0.userId)", name: $0.name, color: Color.link) }
            + mentionApps.map { MentionTarget(id: "app-\($0.name)", name: $0.name, color: Color.link) }
    }

    func leave(_ conversationId: String) async throws {
        guard let me else { return }
        try await store.removeMember(conversationId: conversationId, userId: me)
        conversations[conversationId] = nil
        groups[conversationId] = nil
        if selectedConversationId == conversationId { selectedConversationId = nil }
    }
}

import SwiftUI
import BotKitUI

/// In someone else's group, a card only its owner decides (his Mac, his accounts): you see what waits.
struct OwnerDecidesLine: View {
    let title: String
    let owner: String?
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
            Image(systemName: "lock").foregroundStyle(Color.textMuted).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).textStyle(.body).foregroundStyle(Color.text)
                Text("Esperando \(owner ?? "o dono da equipe") aprovar: é no computador ou numa conta dele.").textStyle(.small).foregroundStyle(Color.textMuted)
            }
        }
        .padding(Space.md)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .frame(maxWidth: Layout.messageMaxWidth, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

import CoreImage
import CoreImage.CIFilterBuiltins

extension AppModel {
    /// The link's confirmation said "Entrar".
    func acceptJoinOffer() {
        guard let code = joinOffer else { return }
        joinOffer = nil
        Task {
            do { try await join(code: code) }
            catch { lastError = Self.groupError(error) }
        }
    }
    /// What went wrong with a group, in words.
    static func groupError(_ error: Error) -> String {
        let text = "\(error)"
        if text.contains("invite not valid") { return "Este convite expirou ou foi cancelado. Peça um novo a quem te convidou." }
        if text.contains("not approved") { return "Sua conta ainda espera aprovação para usar o Bots." }
        if text.contains("join_group") || text.contains("schema cache") { return "Equipes com colegas ainda não estão ligados no servidor." }
        return "Não deu certo: \((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)"
    }
}

/// A group's people (a group with colleagues): who's in it, the invite link, roles, and what your Bots
/// may use there. Before it's shared, the way to invite.
struct GroupPeopleSection: View {
    @Environment(AppModel.self) private var model
    let conversation: Conversation
    @State private var link: URL?
    @State private var working = false
    @State private var leaving = false

    var body: some View {
        let g = model.group(conversation.id)
        let mine = model.myRole(conversation.id)
        VStack(alignment: .leading, spacing: Space.lg) {
            if let g {
                // The invite is a row next to the people, not a big button below them (Iago, approved by Alex 26/10).
                SheetSection(title: g.people.count == 1 ? "Só você por enquanto" : "\(g.people.count) pessoas") {
                    ForEach(g.people.sorted { ($0.isOwner ? 0 : $0.role == "admin" ? 1 : 2, $0.name) < ($1.isOwner ? 0 : $1.role == "admin" ? 1 : 2, $1.name) }) { p in
                        row(p, g: g, mine: mine)
                    }
                    if mine == "owner" || mine == "admin" {
                        Button { invite() } label: {
                            HStack(spacing: Space.sm) {
                                TileIcon(symbol: "person.badge.plus", size: 32, tint: Color.accent)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(working ? "Gerando o link…" : "Convidar pessoas").textStyle(.body).fontWeight(.medium).foregroundStyle(Color.accent)
                                    Text("Link ou QR, vale 3 dias").textStyle(.small).foregroundStyle(Color.textMuted)
                                }
                                Spacer(minLength: 0)
                                Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.textSubtle)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).disabled(working)
                    }
                }
                if let link { InviteLink(url: link) { invite() } }
                if mine == "owner" { GroupFreedom(conversationId: conversation.id, permissions: g.permissions) }
                if mine != "owner" {
                    Button(role: .destructive) { leaving = true } label: { Label("Sair da equipe", systemImage: "rectangle.portrait.and.arrow.right") }
                        .buttonStyle(BotButtonStyle(.ghost, size: .md))
                        .confirmSheet("Sair da equipe?", isPresented: $leaving, symbol: "rectangle.portrait.and.arrow.right",
                                      message: "Você deixa de ver a conversa. Para voltar, só com um convite novo.", action: "Sair") {
                            Task { do { try await model.leave(conversation.id) } catch { model.lastError = AppModel.groupError(error) } }
                        }
                }
            } else if let link {
                InviteLink(url: link) { invite() }
            } else {
                pitch
            }
        }
    }

    /// Before anyone joined: you and your Bots with empty seats beside you, what a colleague gets, one button.
    private var pitch: some View {
        let bots = model.members(conversation)
        return VStack(spacing: Space.lg) {
            HStack(spacing: -10) {
                PersonAvatar(name: model.profile?.name ?? "Você", size: 48, photo: model.profile?.photo)
                    .background(Circle().fill(Color.surface2).padding(-3))
                ForEach(bots.prefix(3)) { b in
                    BotAvatar(name: b.name, seed: b.avatarSeed, size: 48, photo: b.avatarUrl)
                        .background(Circle().fill(Color.surface2).padding(-3))
                }
                ForEach(0..<2, id: \.self) { _ in
                    Circle().strokeBorder(Color.textSubtle.opacity(0.6), style: StrokeStyle(lineWidth: 1.5, dash: [4, 4]))
                        .overlay(Image(systemName: "plus").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.textMuted))
                        .frame(width: 48, height: 48)
                        .padding(.leading, 16)
                }
            }
            .accessibilityHidden(true)
            VStack(spacing: Space.xs) {
                Text("Chame colegas para esta equipe").textStyle(.title).foregroundStyle(Color.text)
                Text("Quem tem conta no Bots entra por um link e conversa aqui com você e com os seus Bots.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            }
            VStack(alignment: .leading, spacing: Space.sm) {
                perk("eye", "Vê a conversa toda, desde o começo")
                perk("bubble.left.and.bubble.right", "Pede coisas aos seus Bots, aqui na equipe")
                perk("lock", "Seus Bots só usam o que você liberar; o resto continua só seu")
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button { invite() } label: { Label(working ? "Gerando o link…" : "Gerar link de convite", systemImage: "link").frame(maxWidth: .infinity) }
                .buttonStyle(BotButtonStyle(.primary, size: .lg)).disabled(working)
        }
        .padding(.vertical, Space.sm)
    }

    private func perk(_ symbol: String, _ text: String) -> some View {
        HStack(spacing: Space.sm) {
            Image(systemName: symbol).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.textMuted)
                .frame(width: 28, height: 28).background(Circle().fill(Color.surface2))
            Text(text).textStyle(.body).foregroundStyle(Color.text).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func row(_ p: GroupPerson, g: GroupInfo, mine: String?) -> some View {
        let name = g.label(of: p.userId, me: model.me)
        return HStack(spacing: Space.sm) {
            PersonAvatar(name: name, size: 32, photo: p.userId == model.me ? model.profile?.photo : p.photo)
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: Space.xs) {
                    Text(name).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(1)
                    if p.isOwner { RowTag(text: "Dono") } else if p.role == "admin" { RowTag(text: "Admin") }
                }
                Text(p.isOwner ? (p.userId == model.me ? "Os Bots do grupo são seus" : "Os Bots do grupo são dele") : p.role == "admin" ? "Convida e remove" : "Membro")
                    .textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
            }
            Spacer(minLength: 0)
            // The owner makes admins; the owner or an admin takes someone out (an admin, only members).
            if p.userId != model.me, !p.isOwner, mine == "owner" || (mine == "admin" && p.role == "member") {
                RowMore(label: "Opções para \(name)") {
                    if mine == "owner" {
                        Button(p.role == "admin" ? "Tirar de admin" : "Tornar admin") { act { try await model.store.setMemberRole(conversationId: conversation.id, userId: p.userId, admin: p.role != "admin") } }
                    }
                    Button("Remover da equipe", role: .destructive) { act { try await model.store.removeMember(conversationId: conversation.id, userId: p.userId) } }
                }
            }
        }
    }

    private func act(_ work: @escaping () async throws -> Void) {
        Task {
            do { try await work(); await model.reloadGroups() } catch { model.lastError = AppModel.groupError(error) }
        }
    }
    private func invite() {
        working = true
        Task {
            do { link = try await model.inviteLink(conversation.id) } catch { model.lastError = AppModel.groupError(error) }
            working = false
        }
    }
}

/// The invite: its QR code to scan, the link to copy or send, good for 3 days.
struct InviteLink: View {
    let url: URL
    var again: (() -> Void)? = nil
    @State private var copied = false
    var body: some View {
        VStack(spacing: Space.md) {
            if let qr = Self.qr(url.absoluteString) {
                qr.interpolation(.none).resizable().scaledToFit().frame(width: 156, height: 156)
                    .padding(Space.sm).background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.white))
                    .accessibilityLabel("Código QR do convite")
            }
            VStack(spacing: 2) {
                Text("Link de convite pronto").textStyle(.title).foregroundStyle(Color.text)
                Text("Vale 3 dias. Quem abrir precisa ter conta no Bots.").textStyle(.small).foregroundStyle(Color.textMuted)
                    .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            }
            Text(url.absoluteString).scaledFont(size: TypeToken.body.size, design: .monospaced).foregroundStyle(Color.text)
                .lineLimit(1).truncationMode(.middle).textSelection(.enabled)
                .padding(.horizontal, Space.md).frame(maxWidth: .infinity, minHeight: 36)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
            HStack(spacing: Space.sm) {
                Button { Platform.copy(url.absoluteString); copied = true } label: {
                    Label(copied ? "Copiado" : "Copiar", systemImage: copied ? "checkmark" : "doc.on.doc").lineLimit(1).frame(maxWidth: .infinity)
                }
                .buttonStyle(BotButtonStyle(.primary, size: .lg))
                ShareLink(item: url, message: Text("Entra na minha equipe no Bots")) {
                    Label("Enviar", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity)
                }
                .buttonStyle(BotButtonStyle(.secondary, size: .lg))
            }
            if let again { Button("Gerar outro link", action: again).buttonStyle(BotButtonStyle(.ghost, size: .sm)) }
        }
        .padding(.vertical, Space.sm)
    }
    static func qr(_ text: String) -> Image? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let out = filter.outputImage, let cg = CIContext().createCGImage(out, from: out.extent) else { return nil }
        return Image(decorative: cg, scale: 1)
    }
}

/// What your Bots may use in this group besides talking and searching the web: off until you free it. Each
/// permission with its icon and one line on what it frees; the apps in a group of their own; what one Bot
/// got with "Sempre neste grupo" with its mascot and Tirar (Iago, approved by Alex 26/10).
struct GroupFreedom: View {
    @Environment(AppModel.self) private var model
    let conversationId: String
    @State var permissions: GroupPermissions
    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            SheetSection(title: "O que os Bots usam sem pedir", note: "Desligado, o Bot pede a você na hora, com um cartão no grupo.") {
                toggle("globe", "Computador dos Bots", "Navegar e usar sites", \.computer)
                toggle("terminal", "Comandos no seu Mac", "Rodar comandos no Terminal", \.commands)
                toggle("bubble.left.and.bubble.right", "WhatsApp", "Ler suas conversas", \.relay)
                toggle("folder", "Arquivos fora da pasta", "Abrir o que está fora do grupo", \.files)
            }
            let apps = model.connectors.values.filter { $0.status == "connected" }.sorted { $0.displayName < $1.displayName }
            if !apps.isEmpty {
                SheetSection(title: "Apps conectados") {
                    ForEach(apps) { c in
                        let item = CatalogConnector.all.first { $0.id == c.catalogId }
                        row(AnyView(AppLogo(domain: item?.domain, symbol: item?.symbol ?? "puzzlepiece.extension", size: 30)), c.displayName, nil,
                            Binding(get: { permissions.connectors?.contains(c.id) == true }, set: { on in
                                var list = permissions.connectors ?? []
                                list.removeAll { $0 == c.id }
                                if on { list.append(c.id) }
                                permissions.connectors = list
                                save()
                            }))
                    }
                }
            }
            // What each Bot got with "Sempre neste grupo": one line each, taken back with one click.
            let names = Dictionary(uniqueKeysWithValues: model.connectors.values.map { ($0.id, $0.displayName) })
            let own = (permissions.bots ?? [:]).compactMap { id, p -> (String, [String])? in
                let words = p.words(apps: names)
                return words.isEmpty ? nil : (id, words)
            }.sorted { (model.bots[$0.0]?.name ?? "") < (model.bots[$1.0]?.name ?? "") }
            if !own.isEmpty {
                SheetSection(title: "Liberado só para um Bot") {
                    ForEach(own, id: \.0) { id, words in
                        let b = model.bots[id]
                        HStack(spacing: Space.sm) {
                            BotAvatar(name: b?.name ?? "Bot", seed: b?.avatarSeed ?? "m:0:0", size: 32, photo: b?.avatarUrl)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(b?.name ?? "Bot").textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text)
                                Text(words.joined(separator: ", ")).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
                            }
                            Spacer(minLength: Space.sm)
                            Button("Tirar") { permissions.bots?[id] = nil; save() }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
                        }
                    }
                }
            }
        }
    }
    private func toggle(_ symbol: String, _ title: String, _ detail: String, _ path: WritableKeyPath<GroupPermissions, Bool?>) -> some View {
        row(AnyView(TileIcon(symbol: symbol, size: 30)), title, detail,
            Binding(get: { permissions[keyPath: path] == true }, set: { permissions[keyPath: path] = $0; save() }))
    }
    /// The switch on the right edge, like the settings rows, not right after the words.
    private func row(_ icon: AnyView, _ title: String, _ detail: String?, _ isOn: Binding<Bool>) -> some View {
        HStack(spacing: Space.sm) {
            icon
            VStack(alignment: .leading, spacing: 1) {
                Text(title).textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text)
                if let detail { Text(detail).textStyle(.small).foregroundStyle(Color.textMuted) }
            }
            Spacer(minLength: Space.sm)
            Toggle(title, isOn: isOn).labelsHidden().toggleStyle(.bots)
        }
    }
    private func save() {
        let p = permissions
        Task {
            do { try await model.store.setGroupPermissions(conversationId: conversationId, p); await model.reloadGroups() }
            catch { model.lastError = AppModel.groupError(error) }
        }
    }
}
