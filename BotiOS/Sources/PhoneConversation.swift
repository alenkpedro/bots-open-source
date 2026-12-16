// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import PhotosUI
import BotKitUI

/// S16: one conversation. Read, answer questions, approve or refuse, handle drafts, write and
/// attach (photos, camera, files). A Bot's header opens its profile, a channel's its panel; "…" has the rest.
struct PhoneConversation: View {
    @Environment(AppModel.self) private var model
    @Environment(\.conversationLook) private var look
    let conversationId: String
    @Binding var path: [PhoneRoute]
    @State private var draft = ""
    @State private var keyboardUp = false
    /// The keyboard's top on the screen while it's up (its frame from the keyboard's own notices).
    @State private var keyboardTop: CGFloat?
    /// Where the field's bottom is on the screen, and the lift added under the bar when iOS didn't move it up itself.
    @State private var fieldBottom: CGFloat = 0
    @State private var lift: CGFloat = 0
    /// When the keyboard last started opening or closing: the view shrinks or grows under you
    /// then, which isn't you scrolling away from the end.
    @State private var keyboardMovedAt = Date.distantPast
    /// When this chat was opened: its last messages slide in for a moment after.
    @State private var openedAt = Date()
    @State private var pending: [PendingAttachment] = []
    @State private var picking: Picking?
    @State private var photos: [PhotosPickerItem] = []
    @State private var confirmDelete = false
    /// "O que está fazendo": a tap on the working row.
    @State private var showWork = false
    /// Height of the "trabalhando" row over the bottom, so the last message scrolls clear of it.
    @State private var workRoom: CGFloat = 0
    /// Buscar na conversa, Fotos e arquivos, Mandar depois.
    @State private var searching = false
    @State private var query = ""
    @State private var hit = 0
    @State private var showMedia = false
    @State private var scheduling = false
    @State private var scheduleAt = Date().addingTimeInterval(3600)
    /// Which pinned message the bar on top shows (they take turns on each tap).
    @State private var pinIndex = 0
    @State private var sending = false
    @State private var shownCount = ChatScroll.firstPage
    /// Older messages just drawn above: the view keeps its place from the end for a moment while they measure.
    @State private var olderAt = Date.distantPast
    @State private var atBottom = true
    /// When a quote or a request last moved the chat to a message (it's not the end, even if it ends up there).
    @State private var jumpedAt = Date.distantPast
    /// Bumped when a batch of messages arrives: the scroll settles at the end again.
    @State private var settles = 0
    /// The message a quote's tap went to, tinted for a moment.
    @State private var flashed: String?
    /// What the scroll view itself says, kept even while it isn't counted.
    @State private var geometryAtBottom = true
    /// Set once a scroll you made ends; programmatic jumps and the keyboard don't come here.
    @State private var userScrolled = false
    @State private var scrollPhase = ScrollPhase.idle
    @State private var scrollTracker = ChatScrollTracker()
    /// "Mostrar mensagens anteriores" is asking the server: the button shows it (it sat still; review, 09/11).
    @State private var loadingEarlier = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The page's width, for the name pill in the bar (UIScreen.main is deprecated, and isn't this window's size).
    @State private var pageWidth: CGFloat?

    enum Picking: Identifiable { case photos, camera, files; var id: Self { self } }

    private var conversation: Conversation? { model.conversations[conversationId] }
    private var isGroup: Bool { conversation?.kind == "group" }
    /// A chat with one Bot (or a person) reads like WhatsApp, in bubbles; the look you pick is the channels'
    /// (Alex, 13/11: "a conversa direta deveria ser como antes, como se fosse um whatsapp").
    private var shownLook: ConversationLook { isGroup ? look : .bubbles }
    /// Two Bots talking: you read, names on their messages, no composer.
    private var isPair: Bool { conversation?.kind == "pair" }
    /// The message you're replying to (swipe it right), until you send or drop it.
    @State private var replyTo: Message?
    /// "Citar": the passage of replyTo you quoted (nil: the whole message).
    @State private var replyExcerpt: String?
    /// Bumped by the "↓" button.
    @State private var jumpToEnd = 0
    /// The channel's panel (a tap on its header), the header's frame it grows from, where a row asked to go once it
    /// closes, and the board or the Bots pushed from it.
    @State private var channelMenu = false
    /// The brain's panel, and where its pill is (it grows from there).
    @State private var brainOpen = false
    @State private var brainFrame: CGRect = .zero
    /// The panel is really on screen (its cover appeared), not just asked for.
    @State private var menuUp = false
    @State private var headerFrame = CGRect.zero
    /// This chat is the page on screen (not under a pushed page): the window's tap on the name stays off otherwise.
    @State private var onScreen = false
    @State private var channelStop: ChannelMenuStop?
    @State private var channelPage: ChannelPage?
    enum ChannelPage: Hashable { case board, members }
    private var isChannel: Bool { isGroup && conversation?.isTeam == true }
    private var bot: Bot? { conversation?.botIds.first.flatMap { model.bots[$0] } }
    private var title: String {
        guard let c = conversation else { return "" }
        if isPair { return model.members(c).map(\.name).joined(separator: " e ") }
        return isGroup ? AppModel.groupTitle(c, model.members(c)) : (bot?.name ?? "")
    }

    /// A Bot is at work here and its card (with "Parar") is on screen.
    private var workingCardShown: Bool {
        guard !(isGroup || isPair), let c = conversation, let r = c.botIds.compactMap({ model.activeRun(botId: $0, in: c.id) }).first else { return false }
        return false && r.status == "running"
    }

    /// Ver perfil, fixar, copiar o link, exportar… (a long press on the name; "…" in a group).
    @ViewBuilder private var moreMenu: some View {
                    Button { path.append(.profile(conversationId)) } label: { Label("Ver perfil", systemImage: "person.crop.circle") }
                    Button { model.togglePin(conversationId) } label: {
                        Label(conversation?.pinned == true ? "Desafixar" : "Fixar no topo", systemImage: conversation?.pinned == true ? "pin.slash" : "pin")
                    }
                    Button { withAnimation(.easeOut(duration: Motion.fast)) { searching = true } } label: { Label("Buscar na conversa", systemImage: "magnifyingglass") }
                    Button { showMedia = true } label: { Label("Fotos e arquivos", systemImage: "photo.on.rectangle.angled") }
                    Button { UIPasteboard.general.string = AppModel.link(to: conversationId) } label: { Label("Copiar link da conversa", systemImage: "link") }
                    ShareLink(item: model.export(conversationId), preview: SharePreview("Conversa")) { Label("Exportar conversa", systemImage: "square.and.arrow.up") }
                    if !isGroup, let bot {
                        Button { model.duplicateBot(bot.id) { path = [.chat($0)] } } label: { Label("Duplicar Bot", systemImage: "plus.square.on.square") }
                        if let file = model.templateFile(of: bot.id) {
                            ShareLink(item: file) { Label("Compartilhar como modelo", systemImage: "square.and.arrow.up.on.square") }
                        }
                    }
                    if isGroup {
                        Button(role: .destructive) { confirmDelete = true } label: { Label(model.isGuest(conversationId) ? "Sair da equipe" : "Excluir equipe", systemImage: "trash") }
                    } else if let bot {
                        Button { model.setHidden(bot.id, true); path.removeAll() } label: { Label("Ocultar \(bot.name)", systemImage: "eye.slash") }
                    }
    }

    /// The line under the name in the header: what the Bot (or the group) is doing now.
    private var headerState: (text: String, color: Color, since: Date?)? {
        guard let c = conversation else { return nil }
        if model.call?.conversationId == c.id { return ("Em ligação", Color.success, nil) }
        if model.waitingForYou.contains(where: { $0.message.conversationId == c.id }) { return ("Esperando você", Color.warning, nil) }
        // Then paused, in the order the Mac's header and profile use (AppModel.botNow).
        if !isGroup, let id = c.botIds.first, model.botNow(id, in: c.id) == .paused { return ("Pausado", Color.warning, nil) }
        let runs = c.botIds.compactMap { model.activeRun(botId: $0, in: c.id) }
        guard let first = runs.min(by: { $0.createdAt < $1.createdAt }) else { return nil }
        if runs.allSatisfy({ $0.status == "queued" }) { return ("Na fila", Color.textMuted, nil) }
        // Named, as the line over the composer says it: "Nara e Tom trabalhando".
        if isGroup {
            let names = runs.filter { $0.status != "queued" }.compactMap { model.bots[$0.botId]?.name }
            return (names.isEmpty ? "Na fila" : BotThinking.names(names) + " trabalhando", Color.success, nil)
        }
        return ("Trabalhando", Color.success, first.startedAt ?? first.createdAt)
    }

    /// A chat with one Bot (Alex, 14/11, from ChatGPT's): the Bot itself floating at the top, no capsule behind it, and
    /// its name in a small glass capsule tucked under the bottom of it, with what it's doing under the name. The capsule hangs
    /// below the bar (an overlay, not in the item's size), so the bar keeps its height.
    private func botHeader(_ bot: Bot) -> some View {
        let state = headerState
        let working = state?.since != nil
        return BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 44, state: working ? .working : .idle, photo: bot.avatarUrl, blinks: true, badge: false)
            .frame(width: 52, height: 44)
            // Behind the Bot, as in Alex's reference (14/11): the Bot sits in front, its bottom over the capsule's top.
            .background(alignment: .bottom) {
                namePill(bot)
                // Where the panel grows from, and where the tap that opens it lands (the capsule hangs below the bar,
                // where the bar takes no touches: `pillTap`).
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { headerFrame = $0 }
                .opacity(channelMenu && ChannelMenu<EmptyView>.morphs(reduceMotion: reduceMotion) ? 0 : 1)
                // The overlay offers the avatar's 52 pt: a wider box lets the name fit, the capsule still hugs it.
                .frame(width: pageWidth.map { $0 - 148 } ?? 220)
                // Its top just under the Bot's chin, the Bot overlapping it a little.
                .alignmentGuide(.bottom) { $0[.top] + 4 }
            }
            .contentShape(Rectangle())
    }

    /// The Bot's name in its glass capsule. Only the name, as in the reference (Alex, 14/11: "tira o trabalhando daqui");
    /// what it's doing is the line over the composer. Even room above and below, wider at the sides (Alex, 14/11).
    private func namePill(_ bot: Bot) -> some View {
        nameInPill(bot).glassSurface(Capsule())
    }

    /// The capsule's inside: the panel puts its own glass around it while it grows from it.
    private func nameInPill(_ bot: Bot) -> some View {
        Text(bot.name).textStyle(.callout).fontWeight(.bold).foregroundStyle(Color.text).lineLimit(1)
            .padding(.horizontal, 18).padding(.vertical, 8)
    }

    /// A tap on the name's capsule opens the panel, like Slack's header (Alex, 14/11), as the face does. The capsule is
    /// drawn by the bar but hangs below its item, and the bar takes every touch in its own area (the capsule's top half
    /// did nothing), so the tap is caught by the window, on the capsule's spot, only while the bar is what's there.
    @ViewBuilder private var pillTap: some View {
        if !isPair && !isGroup, bot != nil {
            WindowSpotTap(spot: headerFrame, enabled: onScreen && !channelMenu) { openChannelMenu() }
                .frame(width: 0, height: 0)
                .accessibilityHidden(true)
        }
    }

    /// A channel, as Slack's top: "# name", and under it who's working or what it's about (Alex, 13/11:
    /// the # with four faces and a second pill of faces beside it was a jumble). Also the panel's starting capsule.
    private func channelLabel(_ c: Conversation) -> some View {
        VStack(spacing: 0) {
            Text("# " + (c.title.map(ChannelName.display) ?? title)).textStyle(.callout)
                .foregroundStyle(Color.text).lineLimit(1)
            TimelineView(.periodic(from: .timelineAnchor, by: 30)) { ctx in
                if let state = headerState {
                    Text(state.text + (state.since.map { TypingIndicator.elapsedText($0, ctx.date) } ?? ""))
                        .textStyle(.caption).foregroundStyle(state.color).lineLimit(1)
                } else {
                    let n = model.members(c).count
                    Text(AppModel.channelTopic(c, model.members(c)) ?? (n == 1 ? "1 Bot" : "\(n) Bots"))
                        .textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                }
            }
        }
        .padding(.vertical, 2)
    }

    /// Up at once, no slide: the panel draws its own growth from the header.
    private func openChannelMenu() {
        Haptics.light()
        withTransaction(\.disablesAnimations, true) { channelMenu = true }
        // The panel could not come up (something else still presented, even unseen): the flag stayed on, the pill
        // stayed hidden and later taps did nothing until the app was closed (Alex, 14/11). Off again, so the pill
        // shows and the next tap tries again.
        Task {
            try? await Task.sleep(for: .milliseconds(800))
            if channelMenu, !menuUp { channelMenu = false }
        }
    }

    /// Where a row of the channel's panel goes, once the panel is gone (a sheet can't open over it).
    private func follow(_ stop: ChannelMenuStop) {
        switch stop {
        case .members: channelPage = .members
        case .board: channelPage = .board
        case .files: showMedia = true
        case .search: withAnimation(.easeOut(duration: Motion.fast)) { searching = true }
        case .settings: path.append(.profile(conversationId))
        case .delete: confirmDelete = true
        case .computer: path.append(.computer(conversation?.botIds.first))
        }
    }

    /// Who's working here, drawn above the composer (it used to end the message list, with a pill repeating it).
    @ViewBuilder private var workingRow: some View {
        // While the answer is being written, its own row says "Digitando…"; no second indicator.
        // On a call the answer is heard, not watched: no "pensando" row behind it.
        if let c = conversation, model.call?.conversationId != conversationId {
            let working = c.botIds.compactMap { model.activeRun(botId: $0, in: c.id) }
            if let first = working.min(by: { $0.createdAt < $1.createdAt }) {
                Group {
                    if !(isGroup || isPair), let b = model.bots[first.botId] {
                        BotThinking(seed: b.avatarSeed, phase: first.status == "queued" ? .queued : first.intro == true ? .arriving : model.isTyping(b.id, in: conversationId) ? .typing : .thinking, name: b.name,
                                    doing: model.activity(first, in: conversationId, steps: false), prop: model.activityProp(first, in: conversationId))
                            .id("thinking-\(first.id)")
                        // Making a picture: the grain it's coming out of, until it arrives.
                        if model.isMakingPicture(first) {
                            GeneratingImage(tint: BotHue.color(for: b.avatarSeed), label: "Esboçando…", since: first.startedAt ?? first.createdAt)
                                .padding(.top, Space.xs)
                                .transition(.pop(scale: 0.9, reduce: reduceMotion))
                        }
                    } else if isGroup {
                        // One line for the team, its faces stacked: "Nara e Tom estão trabalhando · 1 min" (Alex, 13/11: a
                        // line per Bot stacked up; what each does is in the sheet a tap opens).
                        let busy = working.filter { $0.status != "queued" }.sorted { $0.createdAt < $1.createdAt }
                        let shown = (busy.isEmpty ? working : busy).compactMap { r in model.bots[r.botId].map { (r, $0) } }
                        BotThinking(crew: shown.map { (seed: $0.1.avatarSeed, name: $0.1.name) },
                                    phase: busy.isEmpty ? .queued : busy.contains { model.isTyping($0.botId, in: conversationId) } ? .typing : .thinking,
                                    since: shown.first.map { $0.0.startedAt ?? $0.0.createdAt })
                    } else {
                        TypingIndicator(isGroup ? AppModel.groupActivity(working.compactMap { r in model.bots[r.botId].map { ($0, r) } })
                                        : first.status == "queued" ? "Na fila…" : "Trabalhando…", since: first.startedAt ?? first.createdAt,
                                        onStop: { working.forEach { model.stop($0) } })
                    }
                }
                .padding(.top, Space.sm)   // its face lines up with the cards and the + under it (Alex, 13/11)
                .padding(.bottom, Space.sm)
                // A tap: what it's doing, step by step, and Parar for each one.
                .contentShape(Rectangle())
                .onTapGesture { showWork = true }
                .accessibilityAddTraits(.isButton)
                .accessibilityHint("Mostra o que está fazendo")
            }
        }
    }

    var body: some View {
        page.environment(\.conversationLook, shownLook)
    }

    @ViewBuilder private var page: some View {
        // An answer you picked on a question card shows on the card (with a check), not again as a bubble.
        // A Bot still writing shows in the working row at the end, not as its own row: it sat where it started,
        // in the middle of what others said meanwhile, two of them stacked in a team (Alex, 22/10).
        // Photos and videos in a row: one album (the first message), the others out of the list.
        let grouped = model.albums(model.hidingCardTaps(model.collapsingAutoApprovals(model.mainThread(conversationId).filter { !model.answeredInCard($0) && !model.isBackstage($0) && $0.status != "streaming" })))
        let msgs = grouped.shown
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    // Plain VStack, like the Mac: a lazy one re-measured rows near the end and made it jump.
                    VStack(alignment: .leading, spacing: 0) {
                        if msgs.count > shownCount || model.mayHaveEarlier(conversationId) {
                            Button("Mostrar mensagens anteriores") {
                                if msgs.count > shownCount { shownCount += ChatScroll.page }
                                else {
                                    loadingEarlier = true
                                    Task { if await model.loadEarlier(conversationId) { shownCount += ChatScroll.page }; loadingEarlier = false }
                                }
                            }
                                .buttonStyle(BotButtonStyle(.ghost, size: .sm, loading: loadingEarlier)).disabled(loadingEarlier).frame(maxWidth: .infinity)
                        }
                        let shown = Array(msgs.suffix(shownCount))
                        // In lines: yours read once a Bot answered after it, or is working on it (PhoneMessageLines.swift).
                        let lines = shownLook == .lines
                        let lastBot = shown.lastIndex { $0.authorKind == "bot" } ?? -1
                        ForEach(Array(shown.enumerated()), id: \.element.id) { i, m in
                            if i == 0 || !Calendar.current.isDate(shown[i - 1].createdAt, inSameDayAs: m.createdAt) {
                                DayLabel(m.createdAt).padding(.top, i == 0 ? 0 : ChatRhythm.day)
                            }
                            // In a group, the Bot's name only above the first of its messages in a row (like WhatsApp).
                            // A colleague's run (a group with colleagues) the same way.
                            let sameAsPrev = i > 0 && (shown[i - 1].authorKind == "bot" && shown[i - 1].authorBotId == m.authorBotId || AppModel.samePerson(shown[i - 1], m))
                                && m.createdAt.timeIntervalSince(shown[i - 1].createdAt) < 600
                            let sameAsNext = i + 1 < shown.count && (shown[i + 1].authorKind == "bot" && shown[i + 1].authorBotId == m.authorBotId || AppModel.samePerson(shown[i + 1], m))
                                && shown[i + 1].createdAt.timeIntervalSince(m.createdAt) < 600
                            PhoneMessage(message: m, group: isGroup || isPair, showName: lines ? !PhoneLines.continues(i > 0 ? shown[i - 1] : nil, m) : !sameAsPrev, showAvatar: !sameAsNext, album: grouped.albums[m.id],
                                         read: lines && m.authorKind == "user" && !model.isColleague(m) ? i < lastBot || (i == shown.count - 1 && model.workNow(in: conversationId) != nil) : nil, openBot: { bot in
                                if let c = model.directConversation(of: bot.id) { path = [.chat(c.id)] }
                            }, openThread: { path.append(.chat($0)) }, openComputer: { path.append(.computer(m.authorBotId)) },
                               openPage: { path.append(.page($0)) },
                               onReply: isPair ? nil : { m in withAnimation(.easeOut(duration: Motion.fast)) { replyTo = m; replyExcerpt = nil } },
                               openReplies: isPair ? nil : { path.append(.thread($0)) })
                                .padding(.top, lines ? PhoneLines.gap(i > 0 ? shown[i - 1] : nil, m) : ChatRhythm.gap(PhoneLines.step(i > 0 ? shown[i - 1] : nil, m)))
                                .entrance(order: shown.count - 1 - i, active: Date().timeIntervalSince(openedAt) > 0.5 && Date().timeIntervalSince(m.createdAt) < 4)
                                .background(model.accent(for: conversationId).fill.opacity(flashed == m.id ? 0.14 : 0).padding(.horizontal, -Space.lg).allowsHitTesting(false))
                                .id(m.id)
                            let next = i + 1 < shown.count ? shown[i + 1] : nil
                            if !lines, m.status != "streaming", m.kind != "text", MessageTime.shows(kind: m.kind, author: m.authorKind, authorBot: m.authorBotId, next: next.map { ($0.authorKind, $0.authorBotId, $0.createdAt) }, at: m.createdAt) {
                                MessageTime(m.createdAt, mine: m.authorKind == "user" && !model.isColleague(m), leading: isGroup || isPair ? 38 : 0)
                            }
                        }
                        // The end marker: the room between the last message and the bar. The working row is in the bar now, so
                        // the system keeps the room for it; with Bots at work it sits a block's step under the last message (it
                        // was ~40 apart, Alex 14/11): ChatRhythm.block less its own top padding and this stack's (Space.md).
                        Color.clear.frame(height: workRoom > 0 ? max(0, ChatRhythm.block - Space.sm - Space.md) : Space.xl).id("bottom")
                    }
                    // Few messages sit at the bottom, by the composer, like a chat (the mockup), not at the top.
                    .frame(minHeight: max(0, scrollTracker.containerHeight - Space.md * 2), alignment: .bottom)
                    .padding(Space.md)
                }
                .softBottomEdge()
                // "@Name" in a message, like WhatsApp: in that Bot's colour, and a tap opens its chat.
                .environment(\.mentionTargets, model.mentionTargets(conversationId, bots: Array(model.bots.values)))
                .environment(\.openURL, OpenURLAction { url in
                    guard let id = Mentions.target(of: url) else { return .systemAction }
                    if let c = model.directConversation(of: id), c.id != conversationId { Haptics.light(); path.append(.chat(c.id)) }
                    return .handled
                })
                // Our own bar, sized to the whole conversation (only the latest messages are drawn).
                .scrollIndicators(.hidden)
                .onScrollGeometryChange(for: ChatScrollMetrics.self, of: { ChatScrollMetrics($0) }) { _, m in scrollTracker.metrics = m }
                .onScrollGeometryChange(for: CGFloat.self, of: { $0.containerSize.height }) { _, h in
                    scrollTracker.containerHeight = h
                    // The keyboard (or a banner) took room: the newest message rides up with it.
                    if atBottom { proxy.scrollTo("bottom", anchor: .bottom) }
                }
                .defaultScrollAnchor(.bottom, for: .initialOffset)
                // Rows that finish measuring (markdown) or arrive keep the end in place while you're at the
                // end (or older ones are coming in above). Scrolled up to read, the place you're reading
                // stays put: a new message from the Bot used to push it up and out of view (Alex, 22/10).
                .defaultScrollAnchor(atBottom || Date().timeIntervalSince(olderAt) < 1.5 ? .bottom : .top, for: .sizeChanges)
                .onChange(of: shownCount) { olderAt = Date() }
                // Rows keep measuring after the first scroll and push the end down: settle at the end
                // a few times while that happens, unless you've started scrolling (as on the Mac).
                // Older messages a page at a time, as you scroll up near the top (as on the Mac).
                .onScrollGeometryChange(for: Bool.self, of: ChatScroll.isNearTop) { _, near in
                    if near, scrollPhase != .idle, msgs.count > shownCount { shownCount += ChatScroll.page }
                }
                // Again when a batch arrives (the chat's history coming in after it opened), as on the Mac.
                .task(id: "\(conversationId)|\(settles)") {
                    for wait in [80, 170, 350, 600] {   // ends at about 1.2 s
                        try? await Task.sleep(for: .milliseconds(wait))
                        guard atBottom, scrollPhase == .idle else { return }
                        proxy.scrollTo("bottom", anchor: .bottom)
                    }
                }
                .scrollDismissesKeyboard(.interactively)
                // On top: the search when it's open, else the pinned messages (a tap goes to one).
                // One inset on top (the call bar, then the search or the pinned messages): stacked insets
                // made every layout pass measure the chat again for each (Pessoa1's hang report).
                .safeAreaInset(edge: .top, spacing: 0) {
                    VStack(spacing: 0) { callBar; topBar }
                        .motion(Motion.snappy, value: model.call == nil)
                }
                // A tap anywhere in the chat (an empty spot, a bubble) puts the keyboard away, like WhatsApp
                // (Alex, 20/10); the tap still does what it does there (open, react, link).
                .simultaneousGesture(TapGesture().onEnded {
                    guard keyboardUp else { return }
                    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
                })
                // Following is your choice: it stops only when you scroll up yourself, and starts again
                // when you scroll back to the end. Content growing or shrinking never changes it.
                .onScrollPhaseChange { _, phase in
                    if phase == .interacting { userScrolled = true }
                    scrollPhase = phase; scrollTracker.scrolling = phase != .idle
                    // When a scroll you made comes to rest, where it stopped decides (the end may
                    // have been reached while it was still bouncing, when changes aren't counted).
                    if phase == .idle, Date().timeIntervalSince(keyboardMovedAt) > 0.6 { settleAtBottom() }
                }
                .onScrollGeometryChange(for: Bool.self, of: ChatScroll.isAtBottom) { _, now in
                    geometryAtBottom = now
                    let keyboardMoving = Date().timeIntervalSince(keyboardMovedAt) < 0.6
                    if (scrollPhase == .interacting || scrollPhase == .decelerating), now || !keyboardMoving { atBottom = now }
                    // At the end, however it got there (a send, a scroll the app made, the content shrinking), the "↓"
                    // goes and the chat follows again: only your own scroll up turns following off, so the arrow
                    // stayed over the newest message after a send and the Bot's replies stopped coming into view
                    // (Alex, 14/11: "um bug que sempre volta"). Not while landing on a quoted message.
                    else if now, !atBottom, Date().timeIntervalSince(jumpedAt) > 1.5 { atBottom = true }
                }
                // Content that grows after it's drawn (a picture or chart loading) keeps the end in
                // view while you're there; otherwise the last message slips under the composer.
                .onScrollGeometryChange(for: CGFloat.self, of: { $0.contentSize.height }) { old, new in
                    if atBottom, scrollPhase == .idle, new > old { proxy.scrollTo("bottom", anchor: .bottom) }
                }
                .onChange(of: msgs.last?.body) { if atBottom { proxy.scrollTo("bottom", anchor: .bottom) } }
                // A tap on a reply's quote: to the message it answers (drawing older ones if needed), flashed a moment.
                // Also on opening, for a request opened from "Esperando você": the chat lands on it, not at the end.
                .onChange(of: model.jumpRequest, initial: true) { _, j in
                    guard let j, let i = msgs.firstIndex(where: { $0.id == j.messageId }) else { return }
                    model.jumpRequest = nil
                    jumpedAt = Date()
                    let opening = Date().timeIntervalSince(openedAt) < 1
                    shownCount = max(shownCount, msgs.count - i + 5)
                    atBottom = false
                    Task {
                        try? await Task.sleep(for: .milliseconds(60))
                        withAnimation(Motion.scroll) { proxy.scrollTo(j.messageId, anchor: .center) }
                        // Just opened: the rows are still measuring and push it away, so it lands again.
                        if opening {
                            for wait in [250, 400] {
                                try? await Task.sleep(for: .milliseconds(wait))
                                guard scrollPhase != .interacting else { break }
                                proxy.scrollTo(j.messageId, anchor: .center)
                            }
                        }
                        try? await Task.sleep(for: .milliseconds(250))
                        withAnimation(.easeOut(duration: Motion.base)) { flashed = j.messageId }   // appearing: ease out, not in
                        try? await Task.sleep(for: .seconds(1.2))
                        if flashed == j.messageId { withAnimation(.easeOut(duration: 0.6)) { flashed = nil } }
                    }
                }
                .onChange(of: keyboardUp) {
                    keyboardMovedAt = Date()
                    guard atBottom else { return }
                    // Once more after the keyboard has finished sliding, so nothing is left between.
                    Task { try? await Task.sleep(for: .milliseconds(320)); proxy.scrollTo("bottom", anchor: .bottom) }
                }
                // "↓": all the way to the newest message. A long answer above can still be measuring while
                // the animated scroll runs and leave it short, so it lands again once the scroll has ended.
                .onChange(of: model.quoteRequest) { _, q in
                    guard let q, q.message.conversationId == conversationId else { return }
                    withAnimation(.easeOut(duration: Motion.fast)) { replyTo = q.message; replyExcerpt = q.excerpt }
                    model.quoteRequest = nil
                }
                .onChange(of: jumpToEnd) {
                    atBottom = true; userScrolled = false
                    withAnimation(Motion.scroll) { proxy.scrollTo("bottom", anchor: .bottom) }
                    Task {
                        for wait in [300, 200, 300] {
                            try? await Task.sleep(for: .milliseconds(wait))
                            // Only your own finger stops it: the settling after the jump may say "not at the end" yet.
                            guard scrollPhase != .interacting else { return }
                            proxy.scrollTo("bottom", anchor: .bottom); atBottom = true
                        }
                    }
                }
                .onChange(of: msgs.count) { old, new in
                    // (The tap for a Bot's new message is on the newest message's id, below: here it also fired
                    // when older messages loaded.)
                    guard atBottom || msgs.last?.authorKind == "user" else { return }
                    // You sent it: you're following again, wherever you had scrolled to.
                    if msgs.last?.authorKind == "user", new > old { atBottom = true; userScrolled = false }
                    // Many at once (history, not a new message): to the end without a glide, and settle there.
                    if new - old > 3 { proxy.scrollTo("bottom", anchor: .bottom); settles &+= 1; return }
                    // Glides to the new message (yours or the Bot's) instead of jumping, like the original.
                    withAnimation(Motion.scroll) { proxy.scrollTo("bottom", anchor: .bottom) }
                    // Again once the new card has its real height (a question card grows as it lays out).
                    Task { try? await Task.sleep(for: .milliseconds(120)); withAnimation(Motion.scroll) { proxy.scrollTo("bottom", anchor: .bottom) } }
                }
            }
        }
        // The composer floats over the chat in glass (the messages scroll under it), like the
        // original; a "↓" above it jumps to the newest message when you've scrolled up.
        // The scroll bar sits over the conversation, not inside its scroll view (there it fought the scrolling).
        .overlay { ChatScrollBar(tracker: scrollTracker, loaded: min(shownCount, msgs.count), total: msgs.count) }
        // "↓": in the middle, round (like the Claude app), on the conversation just above the bar. It used to
        // hang from the bar, drawn outside it, where iOS 26's bar takes no touches: it showed but did nothing.
        .overlay(alignment: .bottom) {
            if !atBottom {
                Button { jumpToEnd += 1 } label: {
                    Image(systemName: "arrow.down").font(.system(size: 20, weight: .semibold)).foregroundStyle(Color.text)
                        .frame(width: 48, height: 48).glassSurface(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Ir para a mensagem mais recente")
                .padding(.bottom, Space.md)
                .transition(.pop(scale: 0.8, reduce: reduceMotion))
            }
        }
        .animation(.easeOut(duration: Motion.fast), value: atBottom)
        .bottomBar {
            let skillHits = model.skillMatches(draft, botIds: conversation?.botIds ?? [])
            let shortcutHits = isPair ? [] : model.shortcutMatches(draft)
            let mentions = isPair ? [] : mentionMatches
            let busy = !model.stoppableRuns(in: conversationId).isEmpty
            let pausedBot = model.botsPaused ? nil : conversation?.botIds.compactMap({ model.bots[$0] }).first(where: { $0.paused == true })
            // The rows over the field (connecting, no connection, an error, paused, a send that failed, the queue,
            // the suggestions) appeared and left dry (review, 09/11): they fade when the set of rows changes.
            // Built from which rows show, never from the text you type, so writing animates nothing.
            let rows = BannerRows(connection: BannerRows.kind(model.connection),
                                  error: model.lastError != nil, paused: model.botsPaused ? "all" : pausedBot?.id,
                                  failed: model.failedSends[conversationId] != nil, sending: (model.sendingFiles[conversationId] ?? 0) > 0,
                                  queued: busy ? (model.outbox[conversationId] ?? []).count + 1 : (model.outbox[conversationId] ?? []).count,
                                  suggesting: !skillHits.isEmpty || !shortcutHits.isEmpty, mentioning: !mentions.isEmpty)
            VStack(spacing: Space.xs) {
                // Bots at work here: the "avançando" row with its mascot, above the composer (Alex, 13/11: the pill said it
                // twice); a tap opens what it's doing, step by step, with Parar. In the bar, not laid over the chat: over it,
                // the room under the last message was worked out by hand and fell behind as the row changed, and the newest
                // message ended up under the row and the field (Alex, 14/11). Here the bar's height is the chat's inset.
                workingRow
                    .padding(.horizontal, Space.lg)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { workRoom = $0 }
                switch model.connection {
                case .live: EmptyView()
                case .offline(let why): Banner("Sem conexão", detail: why).padding(.horizontal, Space.md).transition(.opacity)
                default: Banner("Conectando…").padding(.horizontal, Space.md).transition(.opacity)
                }
                if let err = model.lastError { Banner("Não deu certo", detail: err, actionTitle: "Ok") { model.lastError = nil }.padding(.horizontal, Space.md).transition(.opacity) }
                if model.botsPaused {
                    Banner("Seus Bots estão pausados", detail: "Nada novo começa até você retomar.", actionTitle: "Retomar") { model.setBotsPaused(false) }
                        .padding(.horizontal, Space.md).transition(.opacity)
                }
                if let paused = pausedBot {
                    Banner("\(paused.name) está pausado", detail: "Suas mensagens esperam na fila até você retomar.", actionTitle: "Retomar") { model.setPaused(paused.id, false) }
                        .padding(.horizontal, Space.md).transition(.opacity)
                }
                // What's going up, or what didn't go: Tentar de novo, or Editar to have it back in the field.
                if let failed = model.failedSends[conversationId] {
                    SendStateRow(.failed(failed.why), retry: { model.retrySend(conversationId) }, edit: {
                        model.failedSends[conversationId] = nil
                        draft = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? failed.text : failed.text + "\n\n" + draft
                        pending = failed.attachments + pending
                    })
                    .padding(.horizontal, Space.md).transition(.opacity)
                } else if let n = model.sendingFiles[conversationId], n > 0 {
                    SendStateRow(model.sendingVoice[conversationId].map { .voice(transcribing: $0) } ?? .sending(files: n)).padding(.horizontal, Space.md).transition(.opacity)
                }
                // Writing while a Bot works: send now (interrupts) or when it's done; the queue can be cancelled.
                if !isPair, busy || !(model.outbox[conversationId] ?? []).isEmpty {
                    VStack(alignment: .leading, spacing: Space.xxs) {
                        ForEach(model.outbox[conversationId] ?? []) { later in
                            HStack(spacing: Space.xs) {
                                Image(systemName: "clock").font(.system(size: 12)).foregroundStyle(Color.textSubtle)
                                Text(later.text).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                                Spacer()
                                // The ✕ is some 18 pt: the finger gets 44 around it, nothing moves.
                                Button { model.cancelLater(conversationId, id: later.id) } label: { Image(systemName: "xmark.circle.fill").touchReach(13) }
                                    .foregroundStyle(Color.textSubtle).accessibilityLabel("Não mandar esta mensagem")
                            }
                        }
                        // No "Mandar quando o Bot terminar" any more: what you send joins what the Bot is doing, as on the Mac (Alex, 23/10).
                    }
                    .padding(.horizontal, Space.lg).transition(.opacity)
                }
                if (!skillHits.isEmpty || !shortcutHits.isEmpty) && !isPair {
                    SkillSuggestions(shortcuts: shortcutHits, skills: skillHits.map { (model.slug($0), $0.name) }, onShortcut: runShortcut) { slug in draft = completing(draft, marker: "/", with: slug) }.padding(.horizontal, Space.md)
                        .transition(.opacity)
                }
                // "@" in a group: its members, one tap to name one (it wakes only them).
                if !mentions.isEmpty {
                    MentionSuggestions(options: mentions) { name in
                        if let q = mentionQuery(draft) { draft = String(draft.dropLast(q.count)) + name + " " }
                    }
                    .padding(.horizontal, Space.md).transition(.opacity)
                }
                if isPair { ReadOnlyPill().padding(Space.sm) } else { composer }
            }
            .motion(Motion.snappy, value: rows)
            // iOS normally keeps the bar above the keyboard. Back from Control Center with the keyboard up, it didn't on a
            // phone (Alex, 14/11, iOS 27.2: the field and the newest messages stayed under the keyboard while the chat
            // jumped): the bar goes up by the part the keyboard covers, and back to 0 once iOS does it again.
            .padding(.bottom, lift)
        }
        .background(Color.bg)
        #if DEBUG
        .task { if UserDefaults.standard.bool(forKey: "previewWork") { try? await Task.sleep(for: .seconds(1.5)); showWork = true } }
        // -previewPin YES: the chat's first answer pinned (the bar on top), for screenshots.
        .task { if UserDefaults.standard.bool(forKey: "previewPin"), let m = model.thread(conversationId).first(where: { $0.authorKind == "bot" && $0.kind == "text" }), m.payload["pinned_at"] == nil { model.togglePinMessage(m) } }
        // -previewBrain YES (demo): the brain panel opens by itself, for screenshots.
        .task { if DemoData.on, UserDefaults.standard.bool(forKey: "previewBrain"), bot != nil { try? await Task.sleep(for: .seconds(1.5)); brainOpen = true } }
        // -previewChannelMenu YES (demo): the channel's panel opens by itself, for screenshots.
        .task { if DemoData.on, UserDefaults.standard.bool(forKey: "previewChannelMenu"), isChannel || (!isPair && !isGroup) { try? await Task.sleep(for: .seconds(1.5)); openChannelMenu() } }
        #endif
        .fullScreenCover(isPresented: $brainOpen) {
            if let bot { BrainPanel(bot: bot, from: brainFrame, shown: $brainOpen).presentationBackground(.clear) }
            else { Color.clear.onAppear { brainOpen = false } }
        }
        .fullScreenCover(isPresented: $channelMenu, onDismiss: { if let s = channelStop { channelStop = nil; follow(s) } }) {
            Group {
                if let c = conversation {
                    if !isPair && !isGroup, let bot {
                        ChannelMenu(conversation: c, from: headerFrame, state: headerState, shown: $channelMenu, stop: $channelStop, bot: bot) { nameInPill(bot) }
                    } else {
                        ChannelMenu(conversation: c, from: headerFrame, state: headerState, shown: $channelMenu, stop: $channelStop, bot: nil) { channelLabel(c) }
                    }
                } else {
                    // Nothing to show: an empty cover would sit invisible over the chat.
                    Color.clear.onAppear { channelMenu = false }
                }
            }
            .presentationBackground(.clear)
            .onAppear { menuUp = true }
            .onDisappear { menuUp = false }
        }
        .navigationDestination(item: $channelPage) { page in
            if let c = conversation {
                switch page {
                case .board: GroupPart(title: "Quadro de tarefas") { TeamBoard(conversation: c) }
                case .members: GroupPart(title: "Bots") { GroupMembers(conversation: c) { b in if let d = model.directConversation(of: b.id) { path = [.chat(d.id)] } } }
                }
            }
        }
        .sheet(isPresented: $showMedia) { ConversationMedia(conversationId: conversationId).presentationDetents([.large]) }
        .sheet(isPresented: $scheduling) {
            NavigationStack {
                Form {
                    Section { Text(draft).lineLimit(4).foregroundStyle(Color.textMuted) } header: { Text("Mensagem") }
                    DatePicker("Mandar em", selection: $scheduleAt, in: Date().addingTimeInterval(120)...).datePickerStyle(.graphical)
                }
                .navigationTitle("Mandar depois").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { scheduling = false } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Agendar") {
                            model.schedule(draft, in: conversationId, at: scheduleAt)
                            draft = ""; model.saveDraft(conversationId, ""); scheduling = false; Haptics.success()
                        }
                    }
                }
            }
            .presentationDetents([.large])
        }
        .sheet(isPresented: $showWork) {
            PhoneWorkSheet(conversationId: conversationId, openComputer: { id in path.append(.computer(id)) })
                .presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
        }
        .background { pillTap }
        .onAppear { onScreen = true }
        .onDisappear { onScreen = false }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                // A channel's header opens its panel, like Slack's on iOS 26 (Alex, 13/11); a Bot's face and name open the
                // Bot's (Alex, 14/11), whose last row is its profile.
                Button { if isChannel || (!isPair && !isGroup) { openChannelMenu() } else if !isPair { path.append(.profile(conversationId)) } } label: {
                    if !isPair && !isGroup, let bot { botHeader(bot) } else {
                    HStack(spacing: Space.xs) {
                        if isPair, let c = conversation {
                            HStack(spacing: -6) {
                                ForEach(model.members(c), id: \.id) { b in
                                    BotAvatar(name: b.name, seed: b.avatarSeed, size: 24, photo: b.avatarUrl)
                                        .background(Circle().fill(Color.surface2).padding(-1.5))
                                }
                            }
                        } else if isGroup, let c = conversation, c.isTeam {
                            channelLabel(c)
                        } else if isGroup, let c = conversation {
                            GroupAvatar(members: model.members(c).map { ($0.name, $0.avatarSeed) }, person: model.groupFace(c.id)?.name ?? AppModel.myName, personPhoto: model.groupFace(c.id)?.photo ?? AppModel.myPhoto, size: 26, personFirst: model.groupFace(c.id) != nil)
                        } else if let bot {
                            BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 26, photo: bot.avatarUrl)
                        }
                        // Like the Mac's: one line in a small pill in the middle, what it's doing beside the name.
                        if !(isGroup && conversation?.isTeam == true) {
                            Text(title).textStyle(.callout).foregroundStyle(Color.text).lineLimit(1).layoutPriority(1)
                        }
                        if let state = headerState, !(isGroup && conversation?.isTeam == true) {
                            TimelineView(.periodic(from: .timelineAnchor, by: 30)) { ctx in
                                Text("· " + state.text.prefix(1).lowercased() + state.text.dropFirst() + (state.since.map { TypingIndicator.elapsedText($0, ctx.date) } ?? ""))
                                    .textStyle(.small).foregroundStyle(state.color).lineLimit(1)
                            }
                        }
                    }
                    // The same room on both sides: 4 on the left and 8 on the right read as off-centre (Alex, 22/10).
                    .padding(.horizontal, Space.sm + 2).frame(minHeight: 40)
                    .frame(maxWidth: pageWidth.map { $0 - (isPair ? 100 : 148) } ?? .infinity)
                    .contentShape(Capsule())
                    .glassSurface(Capsule())
                    // Where the panel grows from; hidden while it does, so one capsule turns into the panel.
                    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { headerFrame = $0 }
                    .opacity(channelMenu && ChannelMenu<EmptyView>.morphs(reduceMotion: reduceMotion) ? 0 : 1)
                    }
                }
                .buttonStyle(.plain)
                .contextMenu { if !isPair && !isGroup { moreMenu } }
                .accessibilityLabel(isPair ? "Conversa entre \(title)" : isChannel ? "\(title). Abrir o menu do canal" : isGroup ? "\(title). Ver perfil" : "\(title). Abrir o menu da conversa")
            }
            if !isPair && !isGroup, let bot {
                ToolbarItem(placement: .topBarTrailing) {
                    // The Bot's brain, its engine's logo alone, as on the Mac (Alex, 14/11); a tap grows it into the picker.
                    // The computer that was here is in the name's panel (Computador).
                    Button { Haptics.light(); withTransaction(\.disablesAnimations, true) { brainOpen = true } } label: {
                        BrainPill(bot: bot)
                            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { brainFrame = $0.insetBy(dx: -11, dy: -11) }
                            .opacity(brainOpen && ChannelMenu<EmptyView>.morphs(reduceMotion: reduceMotion) ? 0 : 1)
                    }
                    .accessibilityLabel("Cérebro de \(bot.name): \(BrainChipMenu.label(model, bot)). Trocar")
                }
            }
            // A group has no call: its options stay under "…". A Bot's are on a long press of its name. Who's doing what is
            // the line under the channel's name and the sheet the working line opens (the faces' pill here repeated it).
            if isGroup { ToolbarItem(placement: .topBarTrailing) {
                Menu { moreMenu } label: { Image(systemName: "ellipsis").foregroundStyle(Color.text) }
                    .accessibilityLabel("Mais opções")
            } }
        }
        .fullScreenCover(isPresented: Binding(get: { model.call?.conversationId == conversationId && model.call?.expanded == true },
                                              set: { if !$0 { model.call?.expanded = false } })) {
            if let call = model.call, let bot { CallScreen(session: call, bot: bot).accentColors(model.accent(for: conversationId)) }
        }
        .accentColors(model.accent(for: conversationId))
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { pageWidth = $0 }
        // A widget's button (bots.reply) fills the composer; you still send it.
        // You started typing: the Bots' computer wakes ahead (if this Bot uses it), not at the first tool.
        .onChange(of: draft) { old, text in if old.isEmpty && !text.isEmpty { model.noteTyping(conversationId) } }
        .onChange(of: model.composerFill[conversationId]) { _, text in
            guard let text else { return }
            // Added to what you were writing (a widget's or a link's text used to take its place).
            let had = draft.trimmingCharacters(in: .whitespacesAndNewlines)
            draft = had.isEmpty || text.hasPrefix(had) ? text : had + "\n\n" + text
            model.composerFill[conversationId] = nil
        }
        .confirmationDialog("Excluir esta equipe?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button(model.isGuest(conversationId) ? "Sair da equipe" : "Excluir equipe", role: .destructive) { model.deleteGroup(conversationId); path.removeAll() }
        } message: { Text("As mensagens da equipe somem. Os Bots continuam com você.") }
        .photosPicker(isPresented: Binding(get: { picking == .photos }, set: { if !$0 { picking = nil } }),
                      selection: $photos, maxSelectionCount: AppModel.maxAttachments, matching: .any(of: [.images, .videos]))
        .onChange(of: photos) { _, items in Task { await importPhotos(items) } }
        .fileImporter(isPresented: Binding(get: { picking == .files }, set: { if !$0 { picking = nil } }),
                      allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            switch result {
            case .success(let urls):
                if urls.count + pending.count > AppModel.maxAttachments { model.lastError = "Até \(AppModel.maxAttachments) arquivos por mensagem: foram os primeiros." }
                for u in urls.prefix(max(0, AppModel.maxAttachments - pending.count)) {
                    do { pending.append(PendingAttachment(url: try PhoneFiles.copyIn(u))) }
                    catch { model.lastError = "Não deu para anexar \(u.lastPathComponent): \(error.localizedDescription)" }
                }
            case .failure(let error): model.lastError = "Não deu para abrir o arquivo: \(error.localizedDescription)"
            }
        }
        .fullScreenCover(isPresented: Binding(get: { picking == .camera }, set: { if !$0 { picking = nil } })) {
            CameraPicker { url in if let url { pending.append(PendingAttachment(url: url)) }; picking = nil }.ignoresSafeArea()
        }
        .onAppear {
            model.selectedConversationId = conversationId   // no notifications or unread dot for what you're reading
            Notifier.shared.setShowing(conversationId)
            model.markRead(conversationId)
            model.donateShareSuggestion(conversationId)
            if draft.isEmpty, let saved = conversation?.draft, !saved.isEmpty { draft = saved }
            if let fill = model.composerFill[conversationId] {
                let had = draft.trimmingCharacters(in: .whitespacesAndNewlines)
                draft = had.isEmpty || fill.hasPrefix(had) ? fill : had + "\n\n" + fill
                model.composerFill[conversationId] = nil
            }
        }
        .onChange(of: msgs.last?.id) {
            model.markRead(conversationId)
            // A tap when a Bot's message comes in while you're reading this chat. Only when the newest message is
            // another one and just came: counting messages, it also buzzed for "Mostrar mensagens anteriores" and
            // for the history loading as the chat opened (review, 09/11). A minute, not seconds: the message is as
            // old as the moment the Bot began writing it.
            if let m = msgs.last, m.authorKind == "bot", Date().timeIntervalSince(openedAt) > 0.5, Date().timeIntervalSince(m.createdAt) < 60 { Haptics.soft() }
        }
        .onDisappear {
            model.saveDraft(conversationId, draft)
            if model.selectedConversationId == conversationId { model.selectedConversationId = nil }
            Notifier.shared.setShowing(nil)
        }
    }

    /// The search (when open) or the pinned messages, under the header.
    /// A call in progress: a bar on top of the chat; tap or pull it for the full call.
    @ViewBuilder private var callBar: some View {
        if let call = model.call, call.conversationId == conversationId, let bot {
            CallBar(session: call, bot: bot)
                .padding(.horizontal, Space.md).padding(.vertical, Space.xs)
                .transition(.slide(from: .top, reduce: reduceMotion))
        }
    }

    @ViewBuilder private var topBar: some View {
        if searching {
            let hits = model.search(query, in: conversationId)
            HStack(spacing: Space.sm) {
                Image(systemName: "magnifyingglass").foregroundStyle(Color.textMuted)
                TextField("Buscar nesta conversa", text: $query).textInputAutocapitalization(.never).submitLabel(.search)
                    .onSubmit { go(hits, 0) }
                    .onChange(of: query) { hit = 0; go(model.search(query, in: conversationId), 0) }
                if !hits.isEmpty {
                    Text("\(min(hit + 1, hits.count)) de \(hits.count)").textStyle(.caption).foregroundStyle(Color.textMuted).monospacedDigit()
                    // Up is the older one (0 is the newest). Named for VoiceOver, with room for the finger.
                    Button { go(hits, hit + 1) } label: { Image(systemName: "chevron.up").touchReach(x: Space.xs, y: 12) }.disabled(hit + 1 >= hits.count)
                        .accessibilityLabel("Resultado anterior")
                    Button { go(hits, hit - 1) } label: { Image(systemName: "chevron.down").touchReach(x: Space.xs, y: 12) }.disabled(hit == 0)
                        .accessibilityLabel("Próximo resultado")
                } else if query.count >= 2 {
                    Text("Nada").textStyle(.caption).foregroundStyle(Color.textMuted)
                }
                Button("OK") { withAnimation(.easeOut(duration: Motion.fast)) { searching = false; query = "" } }.fontWeight(.semibold)
            }
            .foregroundStyle(Color.text)
            .padding(.horizontal, Space.md).frame(minHeight: 44)
            .glassSurface(Capsule())
            .padding(.horizontal, Space.md).padding(.top, Space.xs)
        } else {
            let pins = model.pinnedMessages(conversationId)
            if !pins.isEmpty {
                let m = pins[pinIndex % pins.count]
                Button {
                    model.jumpRequest = AppModel.JumpRequest(messageId: m.id)
                    pinIndex += 1
                } label: {
                    HStack(spacing: Space.sm) {
                        Image(systemName: "pin.fill").font(.system(size: 12)).foregroundStyle(model.accent(for: conversationId).ink)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(pins.count > 1 ? "Fixada \(pinIndex % pins.count + 1) de \(pins.count)" : "Fixada").textStyle(.caption).fontWeight(.semibold).foregroundStyle(model.accent(for: conversationId).ink)
                            Text(m.body.replacingOccurrences(of: "\n", with: " ")).textStyle(.small).foregroundStyle(Color.text).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, Space.md).frame(minHeight: 46)
                    .glassSurface(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
                    .padding(.horizontal, Space.md).padding(.top, Space.xs)
                }
                .buttonStyle(.plain)
                .contextMenu { Button("Desafixar", systemImage: "pin.slash") { model.togglePinMessage(m) } }
                .accessibilityLabel("Mensagem fixada: \(m.body)")
            }
        }
    }
    /// To the search's hit number i (0 is the newest).
    private func go(_ hits: [Message], _ i: Int) {
        guard hits.indices.contains(i) else { return }
        hit = i
        model.jumpRequest = AppModel.JumpRequest(messageId: hits[i].id)
    }

    private var mentionMatches: [MentionOption] {
        guard let c = conversation, let q = mentionQuery(draft) else { return [] }
        // The whole name typed still offers it, as on the Mac: picking marks it and adds the space (it vanished; Alex, 23/10).
        // The group's people come too (Alex, 23/10: Pessoa1 couldn't be called). In a Bot's own chat, its tools only.
        return model.mentionOptions(c.id, bots: isGroup ? model.members(c) : [], typed: q)
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: Space.sm) {
            Menu {
                Button { picking = .photos } label: { Label("Fotos", systemImage: "photo.on.rectangle") }
                if CameraPicker.available { Button { picking = .camera } label: { Label("Câmera", systemImage: "camera") } }
                Button { picking = .files } label: { Label("Arquivo", systemImage: "doc") }
                // What you wrote, sent at a time you choose.
                if model.canSchedule(conversationId), !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Button { scheduleAt = Date().addingTimeInterval(3600); scheduling = true } label: { Label("Mandar depois", systemImage: "clock") }
                }
                if UIPasteboard.general.hasImages {
                    Button { pasteImages() } label: { Label("Colar imagem", systemImage: "doc.on.clipboard") }
                }
            } label: {
                Image(systemName: "plus").font(.system(size: 17, weight: .medium)).foregroundStyle(Color.text)
                    .frame(width: 46, height: 46)
                    .glassSurface(Circle())
            }
            .accessibilityLabel("Anexar")
            .disabled(model.connection != .live || sending)
            Composer(text: $draft, placeholder: model.composerPlaceholder(conversationId),
                     disabled: model.connection != .live || sending, attachments: pending,
                     onRemove: { a in pending.removeAll { $0.id == a.id } }, showsPlus: false,
                     onCall: nil,   // the call is in the top bar, beside "…"
                     replying: replyTo.map { m in (model.quote(of: m).author, replyExcerpt ?? model.quote(of: m).text) }, onCancelReply: { withAnimation(.easeOut(duration: Motion.fast)) { replyTo = nil; replyExcerpt = nil } },
                     glass: true, onStop: workingCardShown ? nil : model.stopAction(in: conversationId)) { send() }
                .onVoiceMessage { sendVoice($0) }
        }
        // Room on the sides, and above the keyboard when it's up (not glued to it).
        .padding(.horizontal, Space.lg).padding(.bottom, keyboardUp ? Space.lg : Space.xxs)
        .animation(.easeOut(duration: 0.25), value: keyboardUp)
        // An "@Name" being written: marked in that Bot's colour, as on the Mac (the members, in a group).
        .environment(\.mentionTargets, model.mentionTargets(conversationId, bots: isGroup || isPair ? (conversation.map(model.members) ?? []) : Array(model.bots.values)))
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { n in keyboardMovedAt = Date(); keyboardUp = true; keyboardTop = Self.keyboardTop(n); dropUnseenKeyboard() }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)) { n in if keyboardUp { keyboardTop = Self.keyboardTop(n) } }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in keyboardMovedAt = Date(); keyboardUp = false; keyboardTop = nil }
        .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { fieldBottom = $0; keepAboveKeyboard() }
        .onChange(of: keyboardTop) { keepAboveKeyboard() }
    }

    /// A keyboard up for a field nobody can see (the computer screen's invisible one, a page left behind): it covered the
    /// field, didn't close by dragging and came back after a tap (Alex, 14/11). With this chat on screen, the field
    /// that has it must be on screen too; otherwise it's put away, and the log says whose it was.
    private func dropUnseenKeyboard() {
        Task {
            try? await Task.sleep(for: .milliseconds(400))
            guard onScreen, let r = FirstResponder.current as? UIView else { return }
            guard !FirstResponder.seen(r) else { return }
            AppLog.note("keyboard", "teclado de um campo que não aparece (\(type(of: r))): guardado")
            r.resignFirstResponder()
        }
    }

    /// The keyboard's top on the screen from one of its notices; nil when it says nothing or is off the screen.
    private static func keyboardTop(_ n: Notification) -> CGFloat? {
        guard let f = (n.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue, f.height > 0 else { return nil }
        return f.minY
    }

    /// The field's room above the keyboard: what the keyboard covers of it is added under the bar. The measured bottom
    /// already holds the field's gap over the keyboard (its bottom padding), so it should sit right at the keyboard's top.
    /// Measured against where the field would be with no lift, so the lift settles in one step and goes back to 0 when
    /// iOS moves the bar itself; only while the keyboard is up, after it has finished sliding.
    private func keepAboveKeyboard() {
        guard keyboardUp, let top = keyboardTop else { if lift != 0 { lift = 0 }; return }
        let natural = fieldBottom + lift
        let wanted = max(0, (natural - top).rounded())
        guard abs(wanted - lift) > 1 else { return }
        Task {
            try? await Task.sleep(for: .milliseconds(350))   // the keyboard's own slide first
            guard keyboardUp, let top = keyboardTop else { return }
            let again = max(0, (fieldBottom + lift - top).rounded())
            if abs(again - lift) > 1 {
                if again > 0 { AppLog.note("keyboard", "a barra ficou atrás do teclado: subi \(Int(again)) pt") }
                lift = again
            }
        }
    }

    private func settleAtBottom() {
        guard userScrolled else { return }
        userScrolled = false
        if geometryAtBottom != atBottom { atBottom = geometryAtBottom }
    }

    /// The app's own "/" shortcuts: they act here, nothing goes to the Bot.
    private func runShortcut(_ slug: String) {
        draft = ""
        switch slug {
        case "ensinar": draft = "Vou te ensinar a fazer uma coisa: "
        case "rotina": draft = AppModel.routinePrompt
        case "parar": model.stopAction(in: conversationId)?()
        case "login": path.append(.computer(conversation?.botIds.first))
        case "compactar", "limpar": model.send("/" + slug, attachments: [], to: conversationId, replyTo: nil, excerpt: nil)
        default: break
        }
        model.saveDraft(conversationId, draft)
    }

    private func send() {
        Haptics.light()
        if pending.isEmpty, let slug = AppModel.shortcut(in: draft) { runShortcut(slug); return }
        if pending.isEmpty, let q = model.openQuestion(in: conversationId) {
            model.answer(q, draft)
        } else {
            // Cleared at once (it feels sent). If it didn't go, it waits over the field with Tentar de novo
            // and Editar (SendStateRow), the same as on the Mac.
            let text = draft, files = pending, reply = replyTo, excerpt = replyExcerpt, conv = conversationId
            Task {
                guard await !model.sendNow(text, attachments: files, to: conv, replyTo: reply?.id, excerpt: excerpt) else { return }
                Haptics.warning()
            }
        }
        draft = ""; pending = []; replyTo = nil; replyExcerpt = nil
        model.saveDraft(conversationId, "")
    }

    /// A recorded voice message: its words are written down on the iPhone and go as the text, the audio as its file.
    /// What's typed in the field stays there.
    private func sendVoice(_ rec: VoiceRecording) {
        let reply = replyTo, conv = conversationId
        replyTo = nil; replyExcerpt = nil
        Task {
            guard await !model.sendVoiceNow(rec, to: conv, replyTo: reply?.id) else { return }
            Haptics.warning()
        }
    }

    /// A picture copied elsewhere (a screenshot, an image from a site), attached like a photo.
    private func pasteImages() {
        for image in UIPasteboard.general.images ?? [] {
            guard let data = image.pngData() else { continue }
            if let url = PhoneFiles.write(data, name: "Imagem colada \(PhoneFiles.stamp()).png") { pending.append(PendingAttachment(url: url)) }
        }
    }

    private func importPhotos(_ items: [PhotosPickerItem]) async {
        for item in items {
            // A video comes as a file (up to 1 GB), not into memory.
            if item.supportedContentTypes.contains(where: { $0.conforms(to: .movie) }), let movie = try? await item.loadTransferable(type: PickedMovie.self) {
                pending.append(PendingAttachment(url: movie.url)); continue
            }
            guard let data = try? await item.loadTransferable(type: Data.self) else { continue }
            let ext = item.supportedContentTypes.first?.preferredFilenameExtension ?? "jpg"
            if let url = PhoneFiles.write(data, name: "Foto \(PhoneFiles.stamp()).\(ext)") { pending.append(PendingAttachment(url: url)) }
        }
        photos = []
    }
}

/// Which rows sit over the composer. The bar animates when this changes: a row came or left.
private struct BannerRows: Equatable {
    var connection: Int
    var error: Bool
    var paused: String?
    var failed: Bool
    var sending: Bool
    var queued: Int
    var suggesting: Bool
    var mentioning: Bool
    /// 0 live (no row), 1 no connection, 2 connecting.
    static func kind(_ c: AppModel.Connection) -> Int {
        switch c {
        case .live: return 0
        case .offline: return 1
        default: return 2
        }
    }
}

/// A video from Photos, copied to a file of ours (the picker's copy goes away after the transfer).
struct PickedMovie: Transferable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(contentType: .movie) { SentTransferredFile($0.url) } importing: { received in
            let name = "Vídeo \(PhoneFiles.stamp()).\(received.file.pathExtension.isEmpty ? "mov" : received.file.pathExtension)"
            let dest = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
            try FileManager.default.createDirectory(at: dest, withIntermediateDirectories: true)
            let to = dest.appending(path: name)
            try FileManager.default.copyItem(at: received.file, to: to)
            return PickedMovie(url: to)
        }
    }
}

/// A message on the phone: the same cards as on the Mac, minus what needs the Mac itself.
struct PhoneMessage: View {
    @Environment(AppModel.self) private var model
    /// "Editar regra" on an approval card: the rules, in a sheet.
    @State private var editingRules = false
    /// Touch and hold a message: reactions and what you can do with it, in a sheet (like the original).
    @State private var actions = false
    let message: Message
    let group: Bool
    /// The name above it (a group, and the first of that Bot's messages in a row).
    var showName = true
    /// The Bot's mascot beside it, like a profile photo in WhatsApp (the last of its messages in a row).
    var showAvatar = true
    /// Photos and videos sent with this one, in a row: shown together as an album.
    var album: [FileRow]? = nil
    /// In lines, yours: read by the Bot (two checks) or only sent (one).
    var read: Bool? = nil
    @Environment(\.conversationLook) private var look
    /// In a group, tapping a Bot's name opens its own chat.
    var openBot: (Bot) -> Void = { _ in }
    /// The line "Enviou mensagem para…" opens the thread between the two Bots.
    var openThread: (String) -> Void = { _ in }
    /// A Bot asked you to take over its computer.
    var openComputer: () -> Void = {}
    /// A living page's card: the page, pushed.
    var openPage: (String) -> Void = { _ in }
    /// "Pronto" / "Pular" on a takeover card: when it doesn't reach the Mac (off, no connection),
    /// you're told, instead of the Bot waiting while nothing says so.
    private func answerTakeover(_ m: Message, _ answer: String) {
        Task {
            do { try await model.answerLogin(m, values: ["takeover": answer]) }
            catch { Haptics.warning(); model.lastError = "Não chegou ao Mac: \((error as? LocalizedError)?.errorDescription ?? error.localizedDescription). Veja se ele está ligado e tente de novo." }
        }
    }
    /// Swipe right (or "Responder" in the menu): reply to this message. nil where you can't write.
    var onReply: ((Message) -> Void)? = nil
    /// Opens this message's thread (nil inside a thread).
    var openReplies: ((String) -> Void)? = nil

    var body: some View {
        // A topic (a project inside the team): its card, which opens it (Topics.swift).
        if let openReplies, model.topic(message) != nil {
            TopicCard(message: message) { openReplies(message.id) }
        } else {
            bubble
        }
    }

    @ViewBuilder private var bubble: some View {
        let botName = message.authorBotId.flatMap { model.bots[$0]?.name }
        let replies = openReplies == nil ? [] : model.replies(to: message)
        let onRight = look == .bubbles && message.authorKind == "user" && !model.isColleague(message)
        VStack(alignment: onRight ? .trailing : .leading, spacing: Space.xxs) {
            if look == .lines {
                PhoneLineRow(message: message, header: showName, read: read, openBot: group ? openBot : nil) { content(botName) }
            } else
            // A colleague (a group with colleagues): their initials beside, their name above the first.
            if model.isColleague(message), let name = model.personName(message) {
                HStack(alignment: .bottom, spacing: Space.sm) {
                    Group { if showAvatar { PersonAvatar(name: name, size: 30, photo: model.personPhoto(message)) } else { Color.clear } }
                        .frame(width: 30, height: 30)
                    VStack(alignment: .leading, spacing: Space.xxs) {
                        if showName { Text(name).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textMuted).padding(.leading, Space.sm) }
                        content(botName)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else
            // In a group, the Bot's messages sit beside its mascot (on the last of a run), with its name
            // inside the first bubble, like WhatsApp; anything else (cards, files) keeps its place.
            if group, message.authorKind == "bot", let bot = message.authorBotId.flatMap({ model.bots[$0] }) {
                HStack(alignment: .bottom, spacing: Space.sm) {
                    Group {
                        if showAvatar {
                            Button { openBot(bot) } label: { BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 30, photo: bot.avatarUrl) }
                                .buttonStyle(.plain).accessibilityLabel("Abrir a conversa com \(bot.name)")
                        } else { Color.clear }
                    }
                    .frame(width: 30, height: 30)
                    content(botName)
                }
            } else {
                content(botName)
            }
            if message.viaShareSheet { ShareSheetCaption() }
            if !replies.isEmpty, let openReplies {
                ThreadSummary(count: replies.count, last: replies.last?.createdAt, faces: model.threadFaces(replies)) { openReplies(message.id) }
                    .padding(.leading, look == .lines ? LineMetrics.column : 0)
            }
        }
        .frame(maxWidth: .infinity, alignment: onRight ? .trailing : .leading)
    }

    /// A routine that didn't run, as on the Mac: Rodar agora (a test run), or Ligar de novo once it's off.
    private var routineNotice: some View {
        let p = message.payload
        let routine = p[snake: "routine_id"]?.string.flatMap { model.routines[$0] }
        let off = p[snake: "routine_fatigue"]?.string == "off"
        let action: (label: String, symbol: String, run: () -> Void)? = routine.map { r in
            off ? (r.enabled ? nil : ("Ligar de novo", "power", { model.setRoutineEnabled(r, true) }))
                : ("Rodar agora", "play.fill", { model.testRoutine(r) })
        } ?? nil
        return RoutineNotice(name: routine?.name ?? p[snake: "routine_name"]?.string ?? "Rotina", reason: p[snake: "routine_reason"]?.string,
                             off: off, fallback: message.body, action: action)
    }

    @ViewBuilder private func content(_ botName: String?) -> some View {
        switch message.kind {
        case _ where message.payload[snake: "call_end"] != nil:
            CallSummaryRow(message: message)
        case _ where message.isRoutineTrigger:
            RoutineTrigger(message: message)
        case _ where message.isRoutineNotice:
            routineNotice
        case "question":
            // Pieces to approve come first, numbered (show_preview); the question's buttons under them.
            VStack(alignment: .leading, spacing: Space.sm) {
                if let pv = model.previewOf(message) { PreviewGallery(title: pv.title, files: pv.files, caption: pv.caption) }
                if let team = model.teamCard(message) {
                    TeamProposalMessage(message: message, team: team)
                } else if let q = model.question(for: message), q.status == "open", let brief = AppModel.briefing(message) {
                    // Answering taps like approving (one weight per verb; review, 09/11).
                    BriefingCard(title: q.prompt, questions: brief, onAnswer: { Haptics.success(); model.answer(q, $0) }, onDismiss: { model.dismiss(q) })
                } else if let q = model.question(for: message), q.status == "open" {
                    QuestionCard(prompt: q.prompt, options: q.options, allowCustom: q.allowCustom, multiple: message.payload["multiple"]?.bool == true,
                                 onAnswer: { Haptics.success(); model.answer(q, $0) }, onDismiss: { model.dismiss(q) })
                } else if let q = model.question(for: message) {
                    if look == .lines && AppModel.briefing(message) == nil {
                        AnsweredLine(who: AppModel.myName.split(separator: " ").first.map(String.init) ?? AppModel.myName, prompt: q.prompt, options: q.options, answer: q.answer)
                    } else {
                        AnsweredQuestion(prompt: q.prompt, answer: q.answer, lines: AppModel.briefing(message) == nil ? 2 : nil)
                    }
                }
            }
        case "approval":
            if let a = model.approval(for: message) {
                if a.status == "pending", model.ownerDecides(a, in: message.conversationId) {
                    OwnerDecidesLine(title: message.body, owner: model.group(message.conversationId).map { $0.label(of: $0.ownerId, me: model.me) })
                } else if model.isAutoApproval(message) && a.status != "pending" {
                    AutoApprovalsLine(approvals: model.autoApprovalRun(startingAt: message))
                } else {
                    // Pending: the buttons. Answered: the same card, with how it ended.
                    ApprovalCard(kind: (a.payload["tool"]?.string ?? "Bash") == "Bash" || a.kind == "shell" ? .command : .step, title: message.body, detail: a.payload["command"]?.string ?? "",
                                 // In a topic: freed for every Bot in it, only there (Topics.swift).
                                 always: a.status == "pending" ? model.topicOffer(a) ?? model.alwaysRule(a).map { ($0.label, $0.explains) } : nil,
                                 pausedBy: message.payload[snake: "paused_by"]?.string, onEditRule: { editingRules = true },
                                 decided: a.status == "pending" ? nil : a.status == "approved" ? .approved : a.status == "rejected" ? .rejected : .expired,
                                 dangerous: ApprovalRisk.isDangerous(command: a.payload["command"]?.string ?? "", title: message.body),
                                 routine: a.status == "pending" ? model.routineOffer(message) : nil, brief: message.payload[snake: "brief"]?.string,
                                 onRoutine: { if let id = message.payload[snake: "routine_id"]?.string { model.setRoutineTrusted(id, true) }; Haptics.success(); model.decide(a, approve: true) },
                                 onApprove: { Haptics.success(); model.decide(a, approve: true) }, onReject: { Haptics.warning(); model.decide(a, approve: false); model.reasonFor = a.id },
                                 onAlways: { Haptics.success(); if model.topicOffer(a) != nil { model.allowInTopic(a) } else { model.alwaysAllow(a) } })
                        .asking(model.bots[message.authorBotId ?? ""]?.name ?? "O Bot", ink: BotHue.inkColor(for: model.bots[message.authorBotId ?? ""]?.avatarSeed ?? ""))
                        .decided(at: a.decidedAt)
                        // Hoje/Ajuste (record_compare, Iago tela 4): the video and Recusar, Mudar, Aprovar.
                        .comparing(model.compareVideo(a, message), changeAsked: a.payload["changed"]?.bool == true,
                                   onChange: { model.askChange(a, in: message.conversationId, $0) })
                        .sheet(isPresented: $editingRules) {
                            NavigationStack {
                                RulesPage()
                                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Pronto") { editingRules = false } } }
                            }
                        }
                    // Recusou, o Bot para (Iago, tela 1).
                    if a.status == "rejected", a.payload["changed"]?.bool != true {
                        RefusedLine(bot: model.bots[message.authorBotId ?? ""]?.name ?? "O Bot")
                        if model.reasonFor == a.id {
                            RefusalReason(onSend: { model.send($0, to: message.conversationId) }, onGone: { model.reasonFor = nil })
                        }
                    }
                }
            }
        case "draft":
            DraftCard(channel: message.payload["channel"]?.string == "email" ? .email : .message,
                      to: message.payload["to"]?.string ?? "", subject: message.payload["subject"]?.string ?? "",
                      body: message.body, note: message.payload["note"]?.string ?? "",
                      status: DraftCard.Status(rawValue: message.payload[snake: "draft_status"]?.string ?? "pending") ?? .pending, opens: AppModel.draftOpens(message),
                      sendsVia: message.payload[snake: "send_label"]?.string, error: message.payload[snake: "send_error"]?.string,
                      files: message.payload["files"]?.names ?? [], bot: message.authorBotId.flatMap { model.bots[$0]?.name },
                      onSend: { Haptics.success(); message.payload[snake: "send_via"] != nil ? model.decideDraft(message, "send_requested", body: $0) : model.sendDraft(message, body: $0) }, onCopy: { model.copyDraft(message, body: $0) },
                      onDiscard: { model.decideDraft(message, "discarded") })
        case "connector_card":
            ConnectorCardView(message: message)
        case "chart":
            if let c = AppModel.chart(message) {
                ChartCard(title: message.body, type: c.type, labels: c.labels, series: c.series, unit: c.unit)
            }
        case "widget" where AppModel.gmailPlan(message) != nil:
            // Organizing many e-mails: try on 50, apply, undo (botd gmail-organize.ts).
            GmailPlanCard(plan: AppModel.gmailPlan(message)!) { model.askGmailPlan(message, $0) }
        case "widget" where AppModel.ruleProposal(message) != nil:
            // A Bot offering a change to your approval rules (botd rule-proposal.ts).
            let r = AppModel.ruleProposal(message)!
            RuleProposalCard(remove: r.remove, kind: r.kind, rule: r.rule, replaces: r.replaces, why: r.why, status: r.status) { await model.answerRuleProposal(message, accept: $0) }
        case "widget" where AppModel.keyRequest(message) != nil:
            // A Bot asking for a key: a hidden field, the key goes to the Mac (botd keys.ts).
            let k = AppModel.keyRequest(message)!
            KeyRequestCard(name: k.name, why: k.why, hint: k.hint, status: k.status, last4: k.last4,
                           save: { await model.answerKey(message, value: $0) }, dismiss: { _ = await model.answerKey(message, value: nil) })
        case "widget" where AppModel.plan(message) != nil:
            // The Bot's steps for a long piece of work (botd plan.ts), ticked as it goes.
            PlanCard(plan: AppModel.plan(message)!)
        case "widget" where AppModel.replies(message) != nil:
            // Replies to approve, each with its post (propose_replies): a native card, not the page.
            RepliesCard(title: message.body, items: AppModel.replies(message) ?? [],
                        onApprove: { model.answerReplies(message, [$0], .approved, say: "Aprovo \($0.number) (\($0.who))") },
                        onChange: { model.answerReplies(message, [$0], .changed, say: "Mudar \($0.number): \($1)") },
                        onDiscard: { model.answerReplies(message, [$0], .discarded, say: "Descarto \($0.number) (\($0.who))") },
                        onApproveAll: { model.answerReplies(message, AppModel.replies(message) ?? [], .approved, say: "Aprovo todas") }) { domain in
                AppLogo(domain: domain, symbol: "globe", size: 20)
            }
            .playing { id in if let f = model.files[id] { model.preview(f) } }
        case "widget":
            // A living page (pages.ts): its card, or one line when the Bot updated it; payload.html is
            // only for apps that don't know pages.
            if let ref = AppModel.pageRef(message) {
                if ref.update { PageUpdateRow(title: ref.title, version: ref.version) { openPage(ref.id) } }
                else { PageCard(page: model.pageInfo(ref.id, title: ref.title)) { openPage(ref.id) } }
            } else {
                // A button in the card (Aprovar, Mudar…) sends its answer at once: filling the composer
                // left three "Aprovo…" lines waiting there to be sent (Alex, 20/10).
                VStack(alignment: .leading, spacing: Space.xs) {
                    let answer = model.cardAnswers(message.id, in: message.conversationId).last
                    WidgetCard(title: message.body, html: message.payload["html"]?.string ?? "", answered: answer) { text in
                        model.sendAnswer(text, to: message.conversationId, card: message.id)
                    }
                    // What you tapped, here under the card instead of a message of yours in the chat.
                    if let answer {
                        Label(answer, systemImage: "checkmark.circle.fill").textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
                    }
                }
            }
        case "voice":
            VoiceMemoBubble(transcript: message.body) {
                guard let f = model.file(for: message) else { return nil }
                return await model.localCopy(f)
            }
            .messageGestures($actions, message, onReply: onReply, openReplies: openReplies)
        case "file":
            // Files, photos and videos answer like text: swipe to reply, hold for actions, two taps ❤️.
            Group {
                if let album, album.count > 1 { MediaAlbum(files: album) }
                else if let f = model.file(for: message) {
                    if ChatImage.shows(f) && f.storagePath != nil { ChatImage(file: f) }
                    else if ChatVideo.shows(f) && f.storagePath != nil { ChatVideo(file: f) }
                    else if ChatDocument.shows(f) && f.storagePath != nil { ChatDocument(file: f) }
                    else { FileCard(name: f.name, sizeBytes: f.sizeBytes, location: model.whereIs(f), version: model.version(of: f)) { model.preview(f) } }
                } else {
                    FileCard(name: message.body, sizeBytes: message.payload[snake: "size_bytes"]?.int ?? 0, location: "Só no Mac") { model.lastError = "\(message.body) está só no Mac: arquivos acima de 20 MB, ou de antes desta versão, não vêm para o iPhone." }
                }
            }
            .messageGestures($actions, message, onReply: onReply, openReplies: openReplies)
        case "handoff" where message.payload[snake: "pair_conversation_id"] != nil:
            let p = message.payload
            let out = p["direction"]?.string == "out"
            let count = p["count"]?.int ?? 1
            if let other = (out ? p[snake: "to_bot_id"]?.string : message.authorBotId).flatMap({ model.bots[$0] }),
               let pair = p[snake: "pair_conversation_id"]?.string {
                ThreadLink(out ? "Enviou mensagem para" : (count == 1 ? "1 mensagem com" : "\(count) mensagens com"),
                           name: other.name, seed: other.avatarSeed, photo: other.avatarUrl) { openThread(pair) }
            }
        case "handoff":
            if message.payload["direction"]?.string == "in" {
                IncomingHandoff(from: botName ?? "um Bot", seed: message.authorBotId.flatMap { model.bots[$0]?.avatarSeed } ?? "", text: message.body)
            } else {
                HandoffRow(.asked, from: botName ?? "Bot", to: message.payload[snake: "to_bot_id"]?.string.flatMap { model.bots[$0]?.name } ?? "outro Bot", text: message.body)
            }
        case "status" where message.payload["steps"] != nil && message.payload["login"] == nil:
            StepsMessage(message: message)
        case "status" where message.payload[snake: "relay_sent"] != nil:
            SentLine(message.body, undone: message.payload["undone"] != nil, until: AppModel.sentUndo(message)) { Haptics.light(); model.undoSend(message) }
        case "status" where message.payload[snake: "used_login"] != nil:
            // The saved logins are in the Mac's Keychain (SavedLogins.swift): the line, without the Meus dados link.
            UsedLoginLine(site: message.payload[snake: "used_login"]?.object?["site"]?.string ?? "site")
        case "status" where message.payload["login"] != nil:
            LoginCard(message: message)
        case "text" where message.authorKind == "system":
            // The board's notes ("@Nara Quadro: …"): a notice line in the bubbles' column, not a bubble.
            SystemNote(message.body, symbol: SystemNote.symbol(board: message.payload["board"] != nil))
                .padding(.leading, look == .lines ? 0 : group ? 38 + Space.xxs : Space.xxs)
        case "status":
            if message.payload["takeover"] != nil {
                TakeoverCard(name: botName ?? "O Bot", reason: message.body, state: message.payload["takeover"]?.string ?? "waiting",
                             auth: message.payload["auth"]?.bool == true, thumb: message.payload["thumb"]?.string, onTakeOver: openComputer,
                             onDone: { answerTakeover(message, "done") },
                             onSkip: { answerTakeover(message, "skip") })
            } else if message.payload["loop"] != nil {
                LoopStopLine(message: message)
            } else if message.status == "error" {
                // It stopped: a card, and one tap picks up where it was (as on the Mac).
                StoppedCard(message.body, onContinue: model.canContinue(message) ? { Haptics.light(); model.continueWork(message) } : nil)
            } else {
                VStack(alignment: .leading, spacing: Space.xs) {
                    Label(message.body, systemImage: "info.circle").textStyle(.small).foregroundStyle(Color.textMuted)
                    // It stopped: one tap and it picks up where it was.
                    if model.canContinue(message) {
                        Button { Haptics.light(); model.continueWork(message) } label: {
                            Label("Continuar", systemImage: "arrow.clockwise").textStyle(.small).fontWeight(.semibold)
                                .padding(.horizontal, Space.md).frame(minHeight: 32).background(Capsule().fill(Color.surface2))
                                .touchReach(y: 6)   // 32 pt drawn, 44 for the finger
                        }
                        .buttonStyle(.plain).foregroundStyle(Color.text)
                    }
                }
            }
        default:
            if let note = AppModel.voiceNote(message) {
                // Your voice message (or a colleague's): the player, its words under it.
                let mine = message.authorKind == "user" && !model.isColleague(message)
                VoiceMessage(note: note, transcript: message.body, tone: mine && look != .lines ? .mine : .plain,
                             time: look == .lines ? nil : message.createdAt) { await model.voiceAudio(message) }
                    .messageGestures($actions, message, onReply: onReply, openReplies: openReplies)
                    .frame(maxWidth: .infinity, alignment: mine && look != .lines ? .trailing : .leading)
            } else if look == .lines {
                PhoneLineBody(message: message, onReactions: { actions = true })
                    .holdForActions($actions) { MessageActions(message: message, onReply: onReply != nil && AppModel.canReply(message) ? { onReply?(message) } : nil, openReplies: openReplies.map { f in { f(message.id) } }) }
                    .doubleTapHeart(message.status == "streaming" ? nil : message)
                    .replyable(onReply != nil && AppModel.canReply(message)) { onReply?(message) }
            } else if message.authorKind == "user" {
                ForEach(model.attachments(for: message)) { f in
                    Group {
                        if ChatImage.shows(f) && f.storagePath != nil { ChatImage(file: f) }
                        else if ChatVideo.shows(f) && f.storagePath != nil { ChatVideo(file: f) }
                        else if ChatDocument.shows(f) && f.storagePath != nil { ChatDocument(file: f) }
                        else { FileCard(name: f.name, sizeBytes: f.sizeBytes, location: model.whereIs(f), version: model.version(of: f)) { model.preview(f) } }
                    }
                    .messageGestures($actions, message, onReply: onReply, openReplies: openReplies)
                    // An audio you sent: its words, written down on the Mac.
                    if let words = model.transcript(of: f, in: message) {
                        Text(words).textStyle(.small).foregroundStyle(Color.textMuted).textSelection(.enabled)
                            .frame(maxWidth: 280, alignment: .trailing).frame(maxWidth: .infinity, alignment: .trailing)
                    }
                }
                if !message.body.isEmpty {
                    // Your reactions used to be saved but drawn nowhere on the iPhone: now one pill, like WhatsApp's.
                    MessageBubble(model.isColleague(message) ? .person : .user, message.body, quote: model.replyQuote(message), time: message.createdAt,
                                  reactions: model.reactionGroups(on: message), onReactions: { actions = true },
                                  onQuote: { model.jump(toQuotedBy: message) })
                        .holdForActions($actions) { MessageActions(message: message, onReply: onReply != nil && AppModel.canReply(message) ? { onReply?(message) } : nil, openReplies: openReplies.map { f in { f(message.id) } }) }
                        .doubleTapHeart(message)
                        .replyable(onReply != nil && AppModel.canReply(message)) { onReply?(message) }
                }
            } else {
                Group {
                    // While the Bot writes, "Digitando…" with the three dots; the answer shows whole when it's done
                    // (no text crawling in, nor stalling halfway).
                    if message.status == "streaming" {
                        BotThinking(seed: message.authorBotId.flatMap { model.bots[$0]?.avatarSeed } ?? "", phase: .typing)
                            .onAppear { Haptics.soft() }
                    } else {
                        MessageBubble(.bot, message.body, streaming: message.status == "streaming",
                              header: group && showName ? message.authorBotId.flatMap { model.bots[$0] }.map { ($0.name, BotHue.inkColor(for: $0.avatarSeed)) } : nil,
                              time: message.createdAt, reactions: model.reactionGroups(on: message), onReactions: { actions = true })
                    }
                }
                    .holdForActions($actions) { MessageActions(message: message, onReply: onReply != nil && AppModel.canReply(message) ? { onReply?(message) } : nil, openReplies: openReplies.map { f in { f(message.id) } }) }
                    .doubleTapHeart(message.status == "streaming" ? nil : message)
                    .replyable(onReply != nil && AppModel.canReply(message)) { onReply?(message) }
            }
        }
    }
}

/// Touch and hold a message: what you can do with it, from the bottom (reactions on top, then
/// Responder, Marcar como não lida, Copiar, Selecionar texto), like the original.
struct MessageActions: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let message: Message
    var onReply: (() -> Void)?
    var openReplies: (() -> Void)?
    @State private var selecting = false
    @State private var quoting = false
    @State private var editing = false
    @State private var edited = ""
    private static let emojis = ["👍", "👎", "❤️", "😂", "🎉", "😮", "🔥", "👀", "🙏", "😢", "💯", "✅"]

    var body: some View {
        List {
            Section {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 6), spacing: Space.md) {
                    let mine = Set(model.myReactions(on: message))
                    ForEach(Self.emojis, id: \.self) { e in
                        // Yours stands out; a tap on it takes it back (it used to vanish with no sign).
                        Button { Haptics.light(); model.toggleReaction(message, e); dismiss() } label: {
                            Text(e).scaledFont(size: 30).frame(maxWidth: .infinity, minHeight: 44)
                                .background(Circle().fill(mine.contains(e) ? Color.surface2 : .clear).frame(width: 48, height: 48))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(mine.contains(e) ? "Tirar a reação \(e)" : "Reagir com \(e)")
                    }
                }
                .padding(.vertical, Space.xs)
            }
            .listRowBackground(Color.clear)
            // Who reacted, as on WhatsApp.
            let all = model.reactionGroups(on: message)
            if !all.isEmpty {
                Section("Reações") {
                    ForEach(all, id: \.emoji) { g in
                        HStack { Text(g.emoji).textStyle(.display).fontWeight(.regular); Text(g.names.joined(separator: ", ")).foregroundStyle(Color.text); Spacer() }
                    }
                }
            }
            Section {
                if let onReply { row("Responder", "arrowshape.turn.up.left") { dismiss(); onReply() } }
                if ["text", "voice", "file", "question"].contains(message.kind) {
                    row(message.payload["pinned_at"] != nil ? "Desafixar" : "Fixar", message.payload["pinned_at"] != nil ? "pin.slash" : "pin") { model.togglePinMessage(message); dismiss() }
                }
                if model.canEdit(message) { row("Editar", "pencil") { editing = true } }
                if model.canMakePDF(message) { row("Gerar PDF", "doc.richtext") { model.askPDF(message); dismiss() } }
                if onReply != nil && hasText { row("Citar um trecho", "text.quote") { quoting = true } }
                if let openReplies { row("Responder em tópico", "bubble.left.and.bubble.right") { dismiss(); openReplies() } }
                if message.authorKind == "bot" && message.kind == "text" {
                    row("Marcar como não lida", "envelope.badge") { model.markUnread(message.conversationId); dismiss() }
                    row(model.speakingMessageId == message.id ? "Parar leitura" : "Ler em voz alta",
                        model.speakingMessageId == message.id ? "stop.fill" : "speaker.wave.2") { model.speak(message); dismiss() }
                }
            }
            Section {
                if hasText {
                    row("Copiar", "doc.on.doc") { UIPasteboard.general.string = message.body; dismiss() }
                    row("Selecionar texto", "character.cursor.ibeam") { selecting = true }
                }
                // Like the Mac's: paste it to a Bot ("veja a mensagem …") and it finds that message.
                row("Copiar ID da mensagem", "number") { UIPasteboard.general.string = message.id; dismiss() }
            }
        }
        .settingsPage()
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .sheet(isPresented: $editing) {
            NavigationStack {
                TextEditor(text: $edited).padding(Space.md).scrollContentBackground(.hidden).background(Color.bg)
                    .navigationTitle("Editar").navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { editing = false } }
                        ToolbarItem(placement: .confirmationAction) {
                            // The Bot answers it again, as edited.
                            Button("Salvar") { model.edit(message, to: edited); editing = false; dismiss() }
                                .disabled(edited.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        }
                    }
            }
            .onAppear { edited = message.body }
            .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $quoting) {
            QuoteSheet(text: message.body, onQuote: { picked in
                model.quoteRequest = AppModel.QuoteRequest(message: message, excerpt: picked)
                quoting = false; dismiss()
            }, onAsk: message.authorKind == "bot" ? { action, picked in
                // A Bot's message: Explicar goes to the chat now; Perguntar sobre isso quotes it for your question.
                model.ask(about: picked, in: message, action)
                quoting = false; dismiss()
            } : nil)
        }
        .sheet(isPresented: $selecting) {
            NavigationStack {
                ScrollView {
                    Text(message.body).textSelection(.enabled).foregroundStyle(Color.text)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(Space.lg)
                }
                .background(Color.settingsPage)
                .navigationTitle("Selecionar texto").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Pronto") { selecting = false; dismiss() } } }
            }
        }
    }

    /// A file, photo or video has nothing to copy, select or quote.
    private var hasText: Bool { message.kind == "text" && !message.body.isEmpty }

    private func row(_ title: String, _ symbol: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Label(title, systemImage: symbol).foregroundStyle(Color.text) }
    }
}

/// "Citar um trecho": the message's text, selectable; Citar (in the bar, or in the menu over the
/// selection) puts the passage in the composer as a quote.
private struct QuoteSheet: View {
    let text: String
    let onQuote: (String) -> Void
    /// A Bot's message: the menu over the selection also asks about it (SelectionAction .explain / .ask).
    var onAsk: ((SelectionAction, String) -> Void)?
    @Environment(\.dismiss) private var dismiss
    @State private var picked = ""

    var body: some View {
        NavigationStack {
            SelectableText(text: text, picked: $picked, onQuote: onQuote, onAsk: onAsk)
                .padding(.horizontal, Space.md)
                .background(Color.settingsPage)
                .navigationTitle("Selecione o trecho").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Citar") { onQuote(picked) }.disabled(picked.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
        }
    }
}

private struct SelectableText: UIViewRepresentable {
    let text: String
    @Binding var picked: String
    let onQuote: (String) -> Void
    var onAsk: ((SelectionAction, String) -> Void)?

    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIView(context: Context) -> UITextView {
        let v = UITextView()
        v.isEditable = false; v.isSelectable = true; v.backgroundColor = .clear
        v.font = .preferredFont(forTextStyle: .body); v.adjustsFontForContentSizeCategory = true
        v.textColor = UIColor(Color.text); v.text = text
        v.textContainerInset = UIEdgeInsets(top: 16, left: 0, bottom: 16, right: 0)
        v.delegate = context.coordinator
        return v
    }
    func updateUIView(_ v: UITextView, context: Context) { context.coordinator.parent = self }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: SelectableText
        init(_ p: SelectableText) { parent = p }
        func textViewDidChangeSelection(_ v: UITextView) {
            parent.picked = v.selectedTextRange.flatMap { v.text(in: $0) } ?? ""
        }
        /// "Citar" first in the menu over the selection.
        func textView(_ v: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
            let picked = (v.text as NSString).substring(with: range)
            let quote = UIAction(title: "Citar", image: UIImage(systemName: "text.quote")) { [weak self] _ in self?.parent.onQuote(picked) }
            guard let ask = parent.onAsk else { return UIMenu(children: [quote] + suggestedActions) }
            // A Bot's message: Explicar and Perguntar sobre isso first (the bar's actions, native on the phone).
            let explain = UIAction(title: "Explicar", image: UIImage(systemName: "text.bubble")) { _ in ask(.explain, picked) }
            let question = UIAction(title: "Perguntar sobre isso", image: UIImage(systemName: "questionmark.bubble")) { _ in ask(.ask, picked) }
            return UIMenu(children: [UIMenu(options: .displayInline, children: [explain, question])] + suggestedActions)
        }
    }
}

extension View {
    /// Touch and hold opens the message's actions in a sheet (with a tap of haptics), instead of the
    /// system's menu over a blurred chat.
    func holdForActions<S: View>(_ shown: Binding<Bool>, @ViewBuilder sheet: @escaping () -> S) -> some View {
        self.gesture(HoldPress { Haptics.medium(); shown.wrappedValue = true })   // UIKit: the scroll starts as soon as you move
            // VoiceOver can't touch and hold a bubble: the same sheet as a named action.
            .accessibilityAction(named: "Mais ações") { shown.wrappedValue = true }
            .sheet(isPresented: shown, content: sheet)
    }
    /// What a bubble answers to, for files and media too: hold for actions, two taps ❤️, swipe to reply.
    func messageGestures(_ actions: Binding<Bool>, _ message: Message, onReply: ((Message) -> Void)?, openReplies: ((String) -> Void)?) -> some View {
        holdForActions(actions) { MessageActions(message: message, onReply: onReply != nil && AppModel.canReply(message) ? { onReply?(message) } : nil, openReplies: openReplies.map { f in { f(message.id) } }) }
            .doubleTapHeart(message)
            .replyable(onReply != nil && AppModel.canReply(message)) { onReply?(message) }
    }
    /// Two taps on a bubble: ❤️, like WhatsApp and iMessage (two more take it back).
    func doubleTapHeart(_ message: Message?) -> some View {
        modifier(DoubleTapHeart(message: message))
    }
}

private struct DoubleTapHeart: ViewModifier {
    @Environment(AppModel.self) private var model
    let message: Message?
    func body(content: Content) -> some View {
        if let message {
            // A reaction is a light tap, here and in the picker (it was medium here and nothing there).
            content.gesture(DoubleTap { Haptics.light(); model.toggleReaction(message, "❤️") })
        } else { content }
    }
}

extension View {
    /// The messages fade softly into Liquid Glass under the top and bottom bars (iOS 26), no hard line.
    @ViewBuilder func softBottomEdge() -> some View {
        if #available(iOS 26.0, *) { self.scrollEdgeEffectStyle(.soft, for: [.top, .bottom]) } else { self }
    }
    /// The floating bar at the bottom: on iOS 26 a system bar, so the messages scrolling under it
    /// get the same Liquid Glass edge blur as under the top bar; before that, a plain inset.
    @ViewBuilder func bottomBar<C: View>(@ViewBuilder _ content: () -> C) -> some View {
        if #available(iOS 26.0, *) { self.safeAreaBar(edge: .bottom, spacing: 0, content: content) }
        else { self.safeAreaInset(edge: .bottom, spacing: 0, content: content) }
    }
}

/// "Hoje", "Ontem" or the date, centred above the first message of each day.
private struct DayLabel: View {
    let date: Date
    init(_ date: Date) { self.date = date }
    private var text: String {
        let cal = Calendar.current
        if cal.isDateInToday(date) { return "Hoje" }
        if cal.isDateInYesterday(date) { return "Ontem" }
        return date.formatted(.dateTime.weekday(.wide).day().month(.wide).locale(Locale(identifier: "pt_BR")))
    }
    var body: some View {
        Text(text).textStyle(.caption).foregroundStyle(Color.textMuted)
            .frame(maxWidth: .infinity).padding(.vertical, 6)
    }
}

// `Haptics` (the phone's taps) lives in BotKitUI now, so the shared views obey Ajustes › Retorno tátil too.

/// Where a row of a channel's panel goes.
enum ChannelMenuStop { case members, board, files, search, settings, delete, computer }

/// A channel's panel, like Slack's on iOS 26 (Alex, 13/11, from a screen recording): the header's capsule grows into a
/// glass panel hanging from the top, with the channel's places one tap away. ✕, a tap on the chat behind or escape fold
/// it back into the capsule; a row fades it and goes. Before iOS 26 a material panel grows down from the top; with
/// Reduce Motion it only fades.
struct ChannelMenu<Header: View>: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let conversation: Conversation
    /// The header's capsule, in window points.
    let from: CGRect
    let state: (text: String, color: Color, since: Date?)?
    @Binding var shown: Bool
    @Binding var stop: ChannelMenuStop?
    /// A chat with one Bot: the same panel from its name's capsule (Alex, 14/11), with the Bot's places.
    let bot: Bot?
    @ViewBuilder let header: () -> Header
    @Namespace private var glass
    @State private var open = false
    /// A row was picked: the panel fades rather than folding back, since a page is about to cover the header.
    @State private var leaving = false

    /// Only Liquid Glass morphs; without it (or with Reduce Motion) the header stays put under the panel.
    static func morphs(reduceMotion: Bool) -> Bool {
        if #available(iOS 26, *) { return !reduceMotion }
        return false
    }

    private var c: Conversation { model.conversations[conversation.id] ?? conversation }
    private var accent: AccentColors { model.accent(for: c.id) }
    private static var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 30, style: .continuous) }

    var body: some View {
        GeometryReader { geo in
            let origin = geo.frame(in: .global).origin
            // Not measured yet: just under the status bar.
            let top = from == .zero ? 54 : from.minY - origin.y
            ZStack(alignment: .top) {
                Color.black.opacity(open ? 0.28 : 0)
                    .contentShape(Rectangle())
                    .onTapGesture { close() }
                    .accessibilityHidden(true)
                stage(top: top, left: from.minX - origin.x)
            }
        }
        .ignoresSafeArea()
        .opacity(leaving ? 0 : 1)
        .onAppear { withAnimation(reduceMotion ? .easeOut(duration: Motion.base) : Motion.spring) { open = true } }
        .accessibilityAction(.escape) { close() }
    }

    @ViewBuilder private func stage(top: CGFloat, left: CGFloat) -> some View {
        if #available(iOS 26, *), !reduceMotion {
            // One glass shape under one ID: the capsule and the panel are the same piece, so it grows and folds back.
            GlassEffectContainer {
                if open {
                    hugging(panel).glassEffect(.regular, in: Self.shape).glassEffectID("header", in: glass)
                        .padding(.horizontal, Space.sm).padding(.top, top - Space.xs)
                } else {
                    header().frame(width: from.width, height: from.height)
                        .glassEffect(.regular.interactive(), in: Capsule()).glassEffectID("header", in: glass)
                        .padding(.leading, left).padding(.top, top)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        } else if open {
            Group {
                if #available(iOS 26, *) { hugging(panel).glassEffect(.regular, in: Self.shape) }
                else {
                    hugging(panel).background(.regularMaterial, in: Self.shape)
                        .overlay(Self.shape.stroke(Color.border.opacity(0.5), lineWidth: 0.5))
                        .shadow(color: .black.opacity(0.18), radius: 24, y: 12)
                }
            }
            .padding(.horizontal, Space.sm).padding(.top, top - Space.xs)
            .transition(reduceMotion ? .opacity : .scale(scale: 0.92, anchor: .top).combined(with: .opacity))
        }
    }

    /// A phone's width at most, on an iPad too.
    private func hugging<V: View>(_ v: V) -> some View { v.frame(maxWidth: 560) }

    private var panel: some View {
        VStack(spacing: 0) {
            HStack(spacing: Space.sm) {
                Button { close() } label: { roundLabel("xmark") }
                    .buttonStyle(PressableStyle()).accessibilityLabel("Fechar")
                VStack(spacing: 1) {
                    Text(bot?.name ?? ("# " + (c.title.map(ChannelName.display) ?? AppModel.groupTitle(c, model.members(c)))))
                        .textStyle(.callout).foregroundStyle(Color.text).lineLimit(1)
                    subtitle
                }
                .frame(maxWidth: .infinity)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)
                Menu { more } label: { roundLabel("ellipsis") }
                    .accessibilityLabel("Mais opções")
            }
            // As tall as its rows; at the largest text sizes they scroll instead of running off the screen.
            ViewThatFits(in: .vertical) {
                places
                ScrollView { places }.scrollBounceBehavior(.basedOnSize)
            }
        }
        .padding(Space.md)
        .accessibilityAddTraits(.isModal)
    }

    /// The chips and the rows, under the name.
    @ViewBuilder private var places: some View {
        if let bot { botPlaces(bot) } else { channelPlaces }
    }

    /// A Bot's: its computer, pinning and search on top; the chat, its files and its profile below.
    private func botPlaces(_ bot: Bot) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: Space.sm) {
                chip("Computador", "display") { go(.computer) }
                chip(c.pinned == true ? "Desafixar" : "Fixar", c.pinned == true ? "pin.slash" : "pin") { Haptics.light(); model.togglePin(c.id) }
                chip("Buscar", "magnifyingglass") { go(.search) }
            }
            .padding(.top, Space.lg)
            VStack(spacing: 0) {
                row("Mensagens", "bubble.left.and.bubble.right", current: true) { close() }
                row("Fotos e arquivos", "photo.on.rectangle.angled") { go(.files) }
                Divider().padding(.vertical, Space.xs).padding(.horizontal, Space.md)
                row("Perfil de \(bot.name)", "person.crop.circle") { go(.settings) }
            }
            .padding(.top, Space.md)
        }
    }

    private var channelPlaces: some View {
        VStack(spacing: 0) {
            HStack(spacing: Space.sm) {
                // Someone else's channel where you can't bring Bots: no chip that would only say no.
                if model.canBringBots(c.id) { chip("Adicionar Bot", "person.badge.plus") { go(.members) } }
                // Pinning stays here (the chip's word flips), like Slack's: nothing to go to.
                chip(c.pinned == true ? "Desafixar" : "Fixar", c.pinned == true ? "pin.slash" : "pin") { Haptics.light(); model.togglePin(c.id) }
                chip("Buscar", "magnifyingglass") { go(.search) }
            }
            .padding(.top, Space.lg)
            VStack(spacing: 0) {
                row("Mensagens", "bubble.left.and.bubble.right", current: true) { close() }
                row("Fotos e arquivos", "photo.on.rectangle.angled") { go(.files) }
                let tasks = model.teamItems(c.id, kind: "task").filter { $0.status != "done" }.count
                row("Quadro", "rectangle.split.3x1", value: tasks > 0 ? "\(tasks) \(tasks == 1 ? "aberta" : "abertas")" : nil) { go(.board) }
                Divider().padding(.vertical, Space.xs).padding(.horizontal, Space.md)
                row("Bots", "person.2", value: "\(model.members(c).count)") { go(.members) }
                row("Ajustes do canal", "gearshape") { go(.settings) }
            }
            .padding(.top, Space.md)
        }
    }

    /// "5 Bots", and who's working now, in the header's colours.
    private var subtitle: some View {
        let n = model.members(c).count
        // A Bot's: its role (or "Bot") where a channel counts its Bots.
        let count = bot.map { b in b.label.flatMap { $0.isEmpty ? nil : $0 } ?? "Bot" } ?? (n == 1 ? "1 Bot" : "\(n) Bots")
        return TimelineView(.periodic(from: .timelineAnchor, by: 30)) { ctx in
            if let state {
                let doing = state.text + (state.since.map { TypingIndicator.elapsedText($0, ctx.date) } ?? "")
                Text("\(Text(count + " · ").foregroundStyle(Color.textMuted))\(Text(doing).foregroundStyle(state.color))")
            } else {
                Text(count).foregroundStyle(Color.textMuted)
            }
        }
        .textStyle(.caption).lineLimit(1)
    }

    /// What "…" had that isn't a row here.
    @ViewBuilder private var more: some View {
        Button { UIPasteboard.general.string = AppModel.link(to: c.id); Haptics.success() } label: { Label("Copiar link da conversa", systemImage: "link") }
        ShareLink(item: model.export(c.id), preview: SharePreview("Conversa")) { Label("Exportar conversa", systemImage: "square.and.arrow.up") }
        if bot == nil {
            Divider()
            Button(role: .destructive) { go(.delete) } label: { Label(model.isGuest(c.id) ? "Sair da equipe" : "Excluir equipe", systemImage: "trash") }
        }
    }

    private func roundLabel(_ symbol: String) -> some View {
        Image(systemName: symbol).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.text)
            .frame(width: 38, height: 38)
            .background(Color.text.opacity(0.07), in: Circle())
            .contentShape(Circle())
            .touchReach(3)
    }

    private func chip(_ title: String, _ symbol: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            VStack(spacing: Space.xs) {
                Image(systemName: symbol).font(.system(size: 18, weight: .medium)).frame(height: 22)
                    .contentTransition(.symbolEffect(.replace))
                Text(title).textStyle(.caption).lineLimit(1).minimumScaleFactor(0.85)
            }
            .foregroundStyle(Color.text)
            .frame(maxWidth: .infinity, minHeight: 62)
            .background(Color.text.opacity(0.07), in: RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
        }
        .buttonStyle(PressableStyle())
    }

    private func row(_ title: String, _ symbol: String, value: String? = nil, current: Bool = false, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            HStack(spacing: Space.md) {
                Image(systemName: symbol).font(.system(size: 17, weight: .medium)).frame(width: 26)
                Text(title).textStyle(current ? .callout : .body).lineLimit(1)
                Spacer(minLength: Space.sm)
                if let value { Text(value).textStyle(.small).foregroundStyle(Color.textMuted).monospacedDigit().lineLimit(1) }
                if !current { Chevron() }
            }
            .foregroundStyle(current ? accent.ink : Color.text)
            .padding(.horizontal, Space.md).frame(minHeight: 48)
            // The page you're on, as Slack marks it: the channel's colour behind it.
            .background(current ? accent.fill.opacity(0.14) : Color.clear, in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(ChannelRowStyle())
        .accessibilityAddTraits(current ? .isSelected : [])
    }

    private func close() {
        guard open, !leaving else { return }
        withAnimation(reduceMotion ? .easeOut(duration: Motion.base) : Motion.spring) { open = false } completion: { dismiss() }
        dismissAnyway(after: 0.9)
    }

    private func go(_ s: ChannelMenuStop) {
        guard !leaving else { return }
        stop = s
        withAnimation(.easeOut(duration: Motion.fast)) { leaving = true } completion: { dismiss() }
        dismissAnyway(after: Motion.fast + 0.5)
    }

    /// Gone at once: the header under it is already back in its place.
    private func dismiss() { withTransaction(\.disablesAnimations, true) { shown = false } }

    /// SwiftUI can lose an animation's completion: the panel had folded or faded away but stayed presented, unseen over
    /// the chat, and no sheet, panel or keyboard of the chat worked under it until the app was closed (Alex, 14/11).
    /// Dismissed anyway a moment after the animation should have ended.
    private func dismissAnyway(after seconds: Double) {
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(seconds))
            if shown { dismiss() }
        }
    }
}

/// A row of the channel's panel: a soft fill while pressed, no scaling (rows sit edge to edge).
private struct ChannelRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(Color.text.opacity(configuration.isPressed ? 0.08 : 0), in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
    }
}

/// A tap on one spot of the window, seen even where a navigation bar takes the touches (a recognizer on the window,
/// which doesn't cancel them). Only while nothing is presented over this view, so a sheet or menu above it keeps its own
/// taps.
private struct WindowSpotTap: UIViewRepresentable {
    let spot: CGRect
    let enabled: Bool
    let action: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> Host {
        let view = Host()
        view.coordinator = context.coordinator
        context.coordinator.host = view
        view.isUserInteractionEnabled = false
        return view
    }

    func updateUIView(_ view: Host, context: Context) {
        context.coordinator.spot = spot
        context.coordinator.enabled = enabled
        context.coordinator.action = action
    }

    static func dismantleUIView(_ view: Host, coordinator: Coordinator) { coordinator.detach() }

    final class Host: UIView {
        weak var coordinator: Coordinator?
        override func didMoveToWindow() {
            super.didMoveToWindow()
            coordinator?.attach(to: window)
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var spot = CGRect.zero
        var enabled = false
        var action: () -> Void = {}
        weak var host: UIView?
        private var tap: UITapGestureRecognizer?

        func attach(to window: UIWindow?) {
            detach()
            guard let window else { return }
            let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
            tap.cancelsTouchesInView = false
            tap.delegate = self
            window.addGestureRecognizer(tap)
            self.tap = tap
        }

        func detach() {
            if let tap { tap.view?.removeGestureRecognizer(tap) }
            tap = nil
        }

        @objc private func tapped() { if enabled { action() } }

        func gestureRecognizer(_ g: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            guard enabled, spot != .zero, let window = g.view as? UIWindow else { return false }
            let point = touch.location(in: window)
            guard spot.contains(point), let host, let root = window.rootViewController else { return false }
            // The topmost presented screen must be the one this chat is in: a sheet or menu over it keeps its taps.
            var top = root
            while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
            return host.isDescendant(of: top.view)
        }

        func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
    }
}

/// Who has the keyboard now, from UIKit's own chain (an action sent to no one reaches the first responder).
@MainActor enum FirstResponder {
    fileprivate static weak var found: UIResponder?
    static var current: UIResponder? {
        found = nil
        UIApplication.shared.sendAction(#selector(UIResponder.bots_noteFirstResponder), to: nil, from: nil, for: nil)
        return found
    }
    /// The view can be seen: in a window, not hidden or faded out on the way up, and bigger than a speck.
    static func seen(_ v: UIView) -> Bool {
        guard let window = v.window, v.bounds.width > 2, v.bounds.height > 2 else { return false }
        var at: UIView? = v
        while let x = at { if x.isHidden || x.alpha < 0.05 { return false }; at = x.superview }
        return v.convert(v.bounds, to: window).intersects(window.bounds)
    }
}

extension UIResponder {
    @objc fileprivate func bots_noteFirstResponder() { FirstResponder.found = self }
}
