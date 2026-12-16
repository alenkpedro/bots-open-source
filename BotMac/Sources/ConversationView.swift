// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import UniformTypeIdentifiers
import BotKitUI

/// How wide the conversation (and its composer) gets: like the original, it takes most of a big
/// window (~960 pt of text) instead of a narrow strip in the middle. Bubbles keep their own limit.
enum ChatColumn { static let width: CGFloat = 1000 }

struct ConversationView: View {
    @Environment(AppModel.self) private var model
    /// Height of the "trabalhando" row over the bottom, so the last message scrolls clear of it.
    @State private var workRoom: CGFloat = 0
    /// The Bot's computer, from the header.
    @State private var showScreen = false
    @Environment(\.accentColors) private var accent
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let conversationId: String
    @State private var draft = ""
    /// The header's buttons on the right: the title keeps that much room on both sides, so it stays centred and
    /// shortens instead of going under them (with the profile open it read "Pixel · esperan"; review, 28/10).
    @State private var headerSide: CGFloat = 0
    /// The Ofertas do dia offer was answered (or turned on in Ajustes): never again.
    @AppStorage("dailyOffered") private var dailyOffered = false
    private var offersDaily: Bool {
        guard !dailyOffered, !model.proactive, let main = model.primaryBotId,
              model.conversations[conversationId]?.kind == "direct", model.conversations[conversationId]?.botIds == [main] else { return false }
        let runs = model.runs.values.filter { $0.conversationId == conversationId }
        return runs.contains { $0.status == "done" } && !runs.contains { $0.status == "running" || $0.status == "queued" || $0.status == "waiting_user" }
    }
    /// What puts a notice above the composer or takes it away: the error, the pauses, the daily offer, the cloud or
    /// the agent off, no engine, a send going up or failed. Nothing you type is in it.
    private struct NoticeKey: Equatable {
        let error: Bool, paused: Bool, pausedBot: String?, offer: Bool, agent: Int, scripted: Bool, send: Int
    }
    private var noticeKey: NoticeKey {
        NoticeKey(error: model.lastError != nil, paused: model.botsPaused,
                  pausedBot: model.botsPaused ? nil : conversation?.botIds.first(where: { model.bots[$0]?.paused == true }),
                  offer: offersDaily, agent: model.cloudSilent ? 1 : model.agentOffline ? 2 : 0, scripted: model.scripted,
                  send: model.failedSends[conversationId] != nil ? 1 : (model.sendingFiles[conversationId] ?? 0) > 0 ? 2 : 0)
    }
    /// "Ligar o agente" clicked: waiting for the agent to answer.
    @State private var turningOn = false
    /// ↑ in the composer: which of your earlier messages is in it (nil: what you're typing), and what you were typing.
    @State private var recalled: Int?
    @State private var typed = ""

    /// ↑ (-1) / ↓ (+1) through what you sent in this chat, newest first, like a terminal or Claude
    /// Code; ↓ past the newest gives back what you were typing.
    private func recall(_ step: Int) -> Bool {
        let mine = model.thread(conversationId).filter { $0.authorKind == "user" && $0.kind == "text" && !$0.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }.map(\.body)
        guard !mine.isEmpty else { return false }
        if recalled.map({ mine.indices.contains($0) && mine[$0] == draft }) != true { recalled = nil }   // typed since: start over
        let next = (recalled ?? mine.count) + step
        if next >= mine.count {
            guard recalled != nil else { return false }
            recalled = nil; draft = typed; return true
        }
        guard next >= 0 else { return true }   // already the oldest: stay
        if recalled == nil { typed = draft }
        recalled = next; draft = mine[next]
        return true
    }
    @State private var pending: [PendingAttachment] = []
    /// ⌘V with a picture (a screenshot) or files copied in Finder attaches them; text pastes as always.
    @State private var pasteMonitor: Any?
    @State private var dropTargeted = false
    /// The message you're replying to (swipe or hover arrow), until you send or drop it.
    @State private var replyTo: Message?
    /// "Citar": the passage of replyTo you quoted (nil: the whole message).
    @State private var replyExcerpt: String?
    @State private var draftSave: Task<Void, Never>?
    @State private var viewportHeight: CGFloat = 0
    /// How many of the latest messages are drawn; "Mostrar anteriores" raises it.
    @State private var shownCount = ChatScroll.firstPage
    /// Older messages just drawn above: the view keeps its place from the end for a moment while they measure.
    @State private var olderAt = Date.distantPast
    /// You're at the end of the conversation: new messages and streaming text keep it in view.
    /// Where the scroll is, whatever moved it (shows the arrow back to the end).
    @State private var nearBottom = true
    @State private var atBottom = true
    /// The message a quote's tap went to, tinted for a moment.
    @State private var flashed: String?
    @State private var scrollPhase = ScrollPhase.idle
    /// When this chat opened: a jump asked for on opening lands again while the rows measure.
    @State private var openedAt = Date()
    /// Read mark when the conversation opened: the "Novas" divider goes before the first newer Bot message.
    @State private var unreadSince: Date?
    /// ⌘F: find in this conversation.
    @State private var finding = false
    @State private var pinIndex = 0
    @State private var scheduling = false
    @State private var otherTime = false
    @State private var scheduleAt = Date().addingTimeInterval(3600)
    @State private var edited = ""
    @State private var findQuery = ""
    @State private var findIndex = 0
    /// Bumped when a batch of messages arrives: the scroll settles at the end again (see body).
    @State private var settles = 0
    @FocusState private var findFocused: Bool

    private var conversation: Conversation? { model.conversations[conversationId] }
    private var bot: Bot? { conversation?.botIds.first.flatMap { model.bots[$0] } }
    private var openQuestion: Question? {
        model.thread(conversationId).reversed().lazy.compactMap { model.question(for: $0) }.first { $0.status == "open" && $0.allowCustom }
    }
    private var isGroup: Bool { conversation?.kind == "group" }
    /// Two Bots talking: you read, names on their messages, no composer.
    private var isPair: Bool { conversation?.kind == "pair" }
    private var members: [Bot] { conversation.map(model.members) ?? [] }
    /// Members whose name starts with the "@…" being typed (groups only).
    private var mentionMatches: [MentionOption] {
        guard let q = mentionQuery(draft) else { return [] }
        // The whole name typed still offers it: picking marks it and adds the space (it used to vanish; Alex, 22/10).
        // The group's people come too (Alex, 23/10: Pessoa1 couldn't be called). In a Bot's own chat, its tools only.
        return model.mentionOptions(conversationId, bots: isGroup ? members : [], typed: q)
    }

    var body: some View {
        // An answer you picked on a question card shows on the card (with a check), not again as a bubble.
        // A Bot still writing shows in the working row at the end, not as its own row: it sat where it started,
        // in the middle of what others said meanwhile, two of them stacked in a team (Alex, 22/10).
        // Photos and videos in a row: one album (the first message), the others out of the list.
        let grouped = model.albums(model.hidingCardTaps(model.collapsingAutoApprovals(model.mainThread(conversationId).filter { !model.answeredInCard($0) && !model.isBackstage($0) && $0.status != "streaming" })))
        let msgs = grouped.shown
        let firstUnread = unreadSince.flatMap { since in msgs.firstIndex { $0.authorKind != "user" && $0.createdAt > since } }
        let notices = noticeKey
        VStack(spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    // A plain VStack: a lazy one measures rows only as they appear, and with the scroll
                    // anchored at the end every late measurement moved the view (the scroll "jumped").
                    // Its own view, compared by content: typing in the composer (or anything else
                    // around it) doesn't redraw every message.
                    MessageList(conversationId: conversationId, msgs: msgs, albums: grouped.albums, firstUnread: firstUnread, shownCount: shownCount,
                                isGroup: isGroup, isPair: isPair, flashed: flashed, onCall: model.call?.conversationId == conversationId,
                                bottomRoom: workRoom,
                                showMore: { shownCount += ChatScroll.page },
                                onReply: isPair ? nil : { m in withAnimation(.easeOut(duration: Motion.fast)) { replyTo = m; replyExcerpt = nil } })
                        .equatable()
                        // A chat with one Bot (or a person) reads like WhatsApp, in bubbles; the look you pick is the
                        // channels' (Alex, 13/11: "a conversa direta deveria ser como antes, como se fosse um whatsapp").
                        .environment(\.conversationLook, isGroup ? model.conversationLook : .bubbles)
                    // "@Name" in a message, like WhatsApp: in that Bot's colour, and a click opens its chat.
                    .environment(\.mentionTargets, model.mentionTargets(conversationId, bots: Array(model.bots.values)))
                    .environment(\.openURL, OpenURLAction { url in
                        guard let id = Mentions.target(of: url) else { return .systemAction }
                        if let c = model.directConversation(of: id), c.id != conversationId { model.selectedConversationId = c.id }
                        return .handled
                    })
                    .padding(.horizontal, Space.xl)
                    .padding(.top, Space.lg)
                    .frame(maxWidth: ChatColumn.width)
                    .frame(maxWidth: .infinity)
                    // At least as tall as the view, content at the top: short conversations start at the
                    // top (like the original) even though the scroll is anchored at the end.
                    .frame(minHeight: viewportHeight, alignment: .top)
                    // A click anywhere empty in the conversation clears a text selection, as anywhere on the Mac.
                    .background {
                        Color.clear.contentShape(Rectangle())
                            .onTapGesture { NSApp.keyWindow?.makeFirstResponder(nil) }
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { viewportHeight = $0 }
                .modifier(PassageBar(conversationId: conversationId, msgs: msgs, enabled: !isPair))
                // Anchored at the end: opens on the latest message, and follows new ones only while
                // you're at the end (scrolling up to read isn't undone by the next chunk of text).
                .defaultScrollAnchor(.bottom, for: .initialOffset)
                // Rows that finish measuring (markdown) or arrive keep the end in place while you're at the
                // end (or older ones are coming in above). Scrolled up to read, the place you're reading
                // stays put: a new message from the Bot used to push it up and out of view (Alex, 22/10).
                .defaultScrollAnchor(atBottom || Date().timeIntervalSince(olderAt) < 1.5 ? .bottom : .top, for: .sizeChanges)
                .onChange(of: shownCount) { olderAt = Date() }
                // Opening a long chat, rows keep measuring (markdown, cards) after the first scroll and
                // push the end down: the newest message was left below the view until you reopened it.
                // Settle at the end a few times while that happens, unless you've started scrolling.
                // Again when a batch arrives (the chat's history coming in after it opened: the app now
                // opens before it's here, and the chat stayed scrolled up: Alex, 20/10).
                .task(id: "\(conversationId)|\(settles)") {
                    for wait in [80, 170, 350, 600] {   // ends at about 1.2 s
                        try? await Task.sleep(for: .milliseconds(wait))
                        guard atBottom, scrollPhase == .idle else { return }
                        proxy.scrollTo("bottom", anchor: .bottom)
                    }
                }
                // Following is your choice: it stops only when you scroll up yourself, and starts again
                // when you scroll back to the end. Content growing or shrinking never changes it.
                .onScrollPhaseChange { _, phase in scrollPhase = phase }
                .onScrollGeometryChange(for: Bool.self, of: ChatScroll.isAtBottom) { _, now in
                    nearBottom = now
                    if scrollPhase == .interacting || scrollPhase == .decelerating { atBottom = now }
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
                        withAnimation(.easeOut(duration: Motion.base)) { flashed = j.messageId }   // something appearing eases out
                        try? await Task.sleep(for: .seconds(1.2))
                        if flashed == j.messageId { withAnimation(.easeOut(duration: 0.6)) { flashed = nil } }
                    }
                }
                .onChange(of: msgs.count) { old, new in
                    guard atBottom || msgs.last?.authorKind == "user" else { return }
                    // Many at once (history, not a new message): to the end without a glide, and settle there
                    // while they measure; a glide aimed at the old height stopped short of the end.
                    if new - old > 3 { proxy.scrollTo("bottom", anchor: .bottom); settles &+= 1; return }
                    // Glides to the new message (yours or the Bot's) instead of jumping, like the original.
                    withAnimation(Motion.scroll) { proxy.scrollTo("bottom", anchor: .bottom) }
                    // Again once the new card has its real height (a question card grows as it lays out): after the
                    // glide has landed and with no glide of its own, like the settling above. A second animated scroll
                    // 120 ms in cut into the first with another curve (review, 09/11).
                    Task {
                        try? await Task.sleep(for: .milliseconds(300))
                        guard scrollPhase == .idle || scrollPhase == .animating else { return }   // you took the scroll meanwhile
                        proxy.scrollTo("bottom", anchor: .bottom)
                    }
                }
                .onChange(of: conversationId) { shownCount = ChatScroll.firstPage; atBottom = true; finding = false; findQuery = "" }
                // Older messages a page at a time, as you scroll up near the top (only those already here; further
                // back is "Mostrar mensagens anteriores", which asks the server).
                .onScrollGeometryChange(for: Bool.self, of: ChatScroll.isNearTop) { _, near in
                    if near, scrollPhase != .idle, msgs.count > shownCount { shownCount += ChatScroll.page }
                }
                // Pinned messages, under the header (a click goes to one; they take turns).
                .overlay(alignment: .top) {
                    let pins = model.pinnedMessages(conversationId)
                    // Fades in and out (it cut; review, 09/11). The animation stays in here, so the messages under it
                    // are left alone.
                    ZStack {
                        if !finding, !pins.isEmpty {
                            let m = pins[pinIndex % pins.count]
                            Button { model.jumpRequest = AppModel.JumpRequest(messageId: m.id); pinIndex += 1 } label: {
                                HStack(spacing: Space.sm) {
                                    Image(systemName: "pin.fill").font(.system(size: 11)).foregroundStyle(Color.accentColor)
                                    Text(pins.count > 1 ? "Fixada \(pinIndex % pins.count + 1) de \(pins.count)" : "Fixada").textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.accentColor)
                                    Text(m.body.replacingOccurrences(of: "\n", with: " ")).textStyle(.small).foregroundStyle(Color.text).lineLimit(1)
                                }
                                .padding(.horizontal, Space.md).frame(height: 34).frame(maxWidth: 520)
                                .hoverFill(Capsule(), rest: Color.surface2)
                                .overlay(Capsule().stroke(Color.border, lineWidth: 1))
                            }
                            .buttonStyle(PressableStyle())   // it had no hover and no press
                            // The app's right-click card like the other menus, not the system's (10/11). Read when it
                            // opens: a click moves the banner to the next pin while the pointer stays on it.
                            .appMenu(id: "pinned-banner") {
                                let now = model.pinnedMessages(conversationId)
                                guard !now.isEmpty else { return [] }
                                let shown = now[pinIndex % now.count]
                                return [.item("pin.slash", "Desafixar") { model.togglePinMessage(shown) }]
                            }
                            .padding(.top, 60)
                            .transition(.opacity)
                        }
                    }
                    .animation(.easeOut(duration: Motion.fast), value: !finding && !pins.isEmpty)
                }
                // ⌘F: a bar over the messages; Return and the arrows go through the matches, newest first.
                .overlay(alignment: .top) {
                    ZStack {
                        if finding {
                            let hits = findHits(msgs)
                            HStack(spacing: Space.xs) {
                                Image(systemName: "magnifyingglass").foregroundStyle(Color.textMuted)
                                TextField("Procurar nesta conversa", text: $findQuery).textFieldStyle(.plain).focused($findFocused)
                                    .onSubmit { step(1, hits, proxy) }
                                    .onChange(of: findQuery) { findIndex = 0; jump(hits: findHits(msgs), proxy) }
                                Text(findQuery.isEmpty ? "" : hits.isEmpty ? "nada" : "\(findIndex + 1) de \(hits.count)").textStyle(.caption).foregroundStyle(Color.textSubtle).monospacedDigit()
                                // The kit's round button, 24 pt: these were bare glyphs, about 12 by 8 pt to hit (review, 09/11).
                                // It doesn't dim by itself when disabled, so the arrows do it here.
                                IconButton("chevron.up", label: "Anterior", size: 24) { step(1, hits, proxy) }
                                    .disabled(hits.count < 2).opacity(hits.count < 2 ? 0.5 : 1)
                                IconButton("chevron.down", label: "Seguinte", size: 24) { step(-1, hits, proxy) }
                                    .disabled(hits.count < 2).opacity(hits.count < 2 ? 0.5 : 1)
                                IconButton("xmark", label: "Fechar (Esc)", size: 24) { finding = false; findQuery = "" }
                                    .keyboardShortcut(.cancelAction)
                            }
                            .padding(.horizontal, Space.sm).frame(height: 36).frame(maxWidth: 420)
                            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
                            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
                            .padding(.top, 60)
                            .onAppear { findFocused = true }
                            .transition(.opacity)
                        }
                    }
                    .animation(.easeOut(duration: Motion.fast), value: finding)
                }
                .background { Button("") { finding = true; findFocused = true }.keyboardShortcut("f", modifiers: .command).hidden() }
                .sheet(isPresented: $scheduling) {
                    // One click for the usual times; the calendar waits in "Outro horário" (Iago, approved by Alex 26/10).
                    let send = { (at: Date) in model.schedule(draft, in: conversationId, at: at); draft = ""; model.saveDraft(conversationId, ""); scheduling = false }
                    ModalSheet(symbol: "clock", title: "Mandar depois", subtitle: draft.trimmingCharacters(in: .whitespacesAndNewlines), width: 420) {
                        ModalList {
                            ForEach(Self.quickTimes(), id: \.label) { t in
                                Button { send(t.at) } label: {
                                    HStack {
                                        Text(t.label).textStyle(.body).foregroundStyle(Color.text)
                                        Spacer()
                                        Text(t.at, format: .dateTime.weekday(.abbreviated).hour().minute()).textStyle(.small).foregroundStyle(Color.textMuted)
                                    }
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                            Button { withAnimation(.easeOut(duration: Motion.fast)) { otherTime.toggle() } } label: {
                                HStack {
                                    Text("Outro horário").textStyle(.body).foregroundStyle(Color.text)
                                    Spacer()
                                    // One glyph that turns (› to ⌄), so it moves with the section; swapping symbols cut.
                                    Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textSubtle)
                                        .rotationEffect(.degrees(otherTime ? 90 : 0))
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                        if otherTime {
                            DatePicker("Mandar em", selection: $scheduleAt, in: Date().addingTimeInterval(120)...).datePickerStyle(.graphical).labelsHidden()
                        }
                    } footer: {
                        ModalButtons(action: otherTime ? "Agendar" : nil, onCancel: { scheduling = false }, onAction: { send(scheduleAt) })
                    }
                    .onDisappear { otherTime = false }
                }
                .sheet(isPresented: Binding(get: { model.editingMessageId.flatMap { model.messages[$0] }?.conversationId == conversationId }, set: { if !$0 { model.editingMessageId = nil } })) {
                    VStack(alignment: .leading, spacing: Space.md) {
                        Text("Editar mensagem").textStyle(.title).fontWeight(.semibold).foregroundStyle(Color.text)
                        Text("O Bot responde de novo, ao texto editado.").textStyle(.small).foregroundStyle(Color.textMuted)
                        TextBox("Sua mensagem", text: $edited, minHeight: 120)
                        HStack {
                            Spacer()
                            Button("Cancelar") { model.editingMessageId = nil }.buttonStyle(BotButtonStyle(.secondary)).keyboardShortcut(.cancelAction)
                            Button("Salvar") {
                                if let m = model.editingMessageId.flatMap({ model.messages[$0] }) { model.edit(m, to: edited) }
                                model.editingMessageId = nil
                            }
                            .buttonStyle(BotButtonStyle(.primary)).keyboardShortcut(.defaultAction)
                            .disabled(edited.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        }
                    }
                    .padding(Space.lg).frame(width: 480).background(Color.bg)
                    .onAppear { edited = model.editingMessageId.flatMap { model.messages[$0] }?.body ?? "" }
                }
                // The header floats over the messages; they fade and blur out under it as they scroll up.
                .headerBar {
                    VStack(spacing: 0) {
                        header
                        EngineUpdateCards(inHeader: true)
                    }
                    .animation(Motion.snappy, value: model.engineUpdates.map(\.id))
                }
                // Bots at work here: the "avançando" row with its mascot, above the composer (Alex, 13/11: the pill
                // said it twice). A click opens what it's doing, step by step, with Parar.
                .overlay(alignment: .bottom) {
                    WorkingRow(conversationId: conversationId, isGroup: isGroup, isPair: isPair,
                               onCall: model.call?.conversationId == conversationId)
                        .padding(.horizontal, Space.xl)
                        .frame(maxWidth: ChatColumn.width, alignment: .leading)
                        .frame(maxWidth: .infinity)
                        // The messages fade out under it instead of running into its words.
                        .background(alignment: .bottom) {
                            if workRoom > 0 {
                                // A short fade, then solid behind the row: messages scrolled under it read through (14/11).
                                VStack(spacing: 0) {
                                    LinearGradient(colors: [Color.bg.opacity(0), Color.bg], startPoint: .top, endPoint: .bottom).frame(height: Space.lg)
                                    Color.bg
                                }
                                .padding(.top, -Space.lg).allowsHitTesting(false)
                            }
                        }
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { workRoom = $0 }
                }
                // Scrolled up to read: an arrow back to the latest message (the pill's Ver does it while Bots work).
                .overlay(alignment: .bottom) {
                    if !nearBottom {
                        Button {
                            atBottom = true
                            withAnimation(Motion.scroll) { proxy.scrollTo("bottom", anchor: .bottom) }
                        } label: {
                            Image(systemName: "arrow.down").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.text)
                                .frame(width: 36, height: 36)
                                .hoverFill(Circle(), rest: Color.surface2)
                                .overlay(Circle().stroke(Color.border.opacity(0.8), lineWidth: 1))
                                .shadow(color: .black.opacity(0.25), radius: 8, y: 3)
                        }
                        .buttonStyle(PressableStyle())   // it had no hover and no press
                        .padding(.bottom, Space.sm + workRoom)
                        .transition(.pop(scale: 0.9, reduce: reduceMotion))
                        .accessibilityLabel("Ir para a mensagem mais recente")
                    }
                }
                .animation(.easeOut(duration: Motion.fast), value: nearBottom)
            }
            VStack(spacing: Space.sm) {
                // Each notice fades in and out, and the field settles into its new place (the animation is at the end
                // of this stack, on `notices`): they cut, and what was under them jumped (review, 09/11).
                if let err = model.lastError { Banner("Não deu certo", detail: err, actionTitle: "Ok") { model.lastError = nil }.transition(.opacity) }
                if model.botsPaused {
                    Banner("Seus Bots estão pausados", detail: "Nada novo começa até você retomar. Suas mensagens ficam na fila.",
                           actionTitle: "Retomar") { model.setBotsPaused(false) }
                        .transition(.opacity)
                }
                if !model.botsPaused, let paused = model.conversations[conversationId]?.botIds.compactMap({ model.bots[$0] }).first(where: { $0.paused == true }) {
                    Banner("\(paused.name) está pausado", detail: "Suas mensagens esperam na fila até você retomar.",
                           actionTitle: "Retomar") { model.setPaused(paused.id, false) }
                        .transition(.opacity)
                }
                if notices.offer {
                    // Ofertas do dia, offered right after the main Bot's first finished task, when you've just seen
                    // what it does, instead of waiting in Ajustes (off by default; activation review, 28/10). Once.
                    HStack(spacing: Space.sm) {
                        Image(systemName: "sparkles").font(.system(size: 13, weight: .semibold)).foregroundStyle(accent.ink)
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Quer que eu traga 3 ideias toda manhã?").textStyle(.small).foregroundStyle(Color.text)
                            Text(AppModel.proactiveDetail).textStyle(.caption).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer()
                        Button("Agora não") { dailyOffered = true }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
                        Button("Quero") { model.setProactive(true); dailyOffered = true }.buttonStyle(BotButtonStyle(.primary, size: .sm))
                    }
                    .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                    .background(RoundedRectangle(cornerRadius: Radius.md).fill(Color.surface))
                    .transition(.opacity)
                }
                // What's left of Preparar este Mac, in the main Bot's chat (SetupChatCard.swift).
                SetupChatCard(conversationId: conversationId)
                if model.cloudSilent {
                    Banner("A nuvem não está respondendo", detail: "Seus Bots estão na nuvem, e ela pode estar acordando (leva uns minutos). Se demorar, volte para o Mac: os Bots trabalham aqui e o que está na fila segue.",
                           actionTitle: "Voltar para o Mac") { model.setCloudStandby(false) }
                        .transition(.opacity)
                } else if model.agentOffline {
                    // The click used to show nothing when the agent started and quit again (video of a new Mac):
                    // now it says it's turning on, waits for the agent to answer, and if it doesn't, says why
                    // (AppModel.turnOnAgent, shared with the offline screen).
                    Banner("O agente deste Mac está desligado", detail: turningOn ? "Ligando o agente… pode levar até um minuto." : "Suas mensagens ficam na fila e ele responde assim que ligar.",
                           actionTitle: turningOn ? nil : "Ligar o agente") {
                        turningOn = true
                        Task {
                            defer { turningOn = false }
                            if let why = await model.turnOnAgent() { model.lastError = why }
                        }
                    }
                    .transition(.opacity)
                }
                if model.scripted {
                    Banner("Nenhum motor disponível", detail: "Faça login no Claude Code, Codex, OpenCode, Antigravity, Grok ou Cursor, ou abra o LM Studio/Ollama com um modelo carregado.")
                        .transition(.opacity)
                }
                // What's going up, or what didn't go: Tentar de novo, or Editar to have it back in the field.
                if let failed = model.failedSends[conversationId] {
                    SendStateRow(.failed(failed.why), retry: { model.retrySend(conversationId) }, edit: {
                        model.failedSends[conversationId] = nil
                        draft = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? failed.text : failed.text + "\n\n" + draft
                        pending = failed.attachments + pending
                    })
                    .padding(.horizontal, Space.md)
                    .transition(.opacity)
                } else if let n = model.sendingFiles[conversationId], n > 0 {
                    SendStateRow(model.sendingVoice[conversationId].map { .voice(transcribing: $0) } ?? .sending(files: n)).padding(.horizontal, Space.md).transition(.opacity)
                }
                // Writing while a Bot works: interrupt it now (Enter), or send when it's done; the queue shows and can be cancelled.
                let busy = !model.stoppableRuns(in: conversationId).isEmpty
                if !isPair, busy || !(model.outbox[conversationId] ?? []).isEmpty {
                    VStack(alignment: .leading, spacing: Space.xxs) {
                        ForEach(model.outbox[conversationId] ?? []) { later in
                            HStack(spacing: Space.xs) {
                                Image(systemName: "clock").font(.system(size: 11)).foregroundStyle(Color.textSubtle)
                                Text(later.text).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                                Spacer()
                                // The kit's round button at the glyph's size (22 pt gives the same 10 pt ✕): it was a bare glyph.
                                IconButton("xmark", label: "Não mandar", size: 22) { model.cancelLater(conversationId, id: later.id) }
                                    .accessibilityLabel("Não mandar esta mensagem")
                            }
                        }
                        if busy && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            // No bar under the field any more (Alex, 22/10: "tá muito feio"): Enter sends and the
                            // message joins what the Bot is doing (botd joinRunning). ⌘ Enter still keeps it for when it's done.
                            Button("") { model.sendLater(draft, to: conversationId); draft = ""; draftSave?.cancel(); model.saveDraft(conversationId, "") }
                                .keyboardShortcut(.return, modifiers: .command).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
                        }
                    }
                    .padding(.horizontal, Space.sm)
                }
                let skillHits = model.skillMatches(draft, botIds: conversation?.botIds ?? [])
                let shortcutHits = isPair ? [] : model.shortcutMatches(draft)
                if !skillHits.isEmpty || !shortcutHits.isEmpty {
                    SkillSuggestions(shortcuts: shortcutHits, skills: skillHits.map { (model.slug($0), $0.name) }, onShortcut: runShortcut) { slug in draft = completing(draft, marker: "/", with: slug) }
                }
                if !mentionMatches.isEmpty {
                    MentionSuggestions(options: mentionMatches) { name in
                        if let q = mentionQuery(draft) { draft = String(draft.dropLast(q.count)) + name + " " }
                    }
                }
                if isPair {
                    ReadOnlyPill()
                } else {
                Composer(text: $draft, placeholder: model.composerPlaceholder(conversationId),
                         disabled: model.connection != .live,
                         attachments: pending, onAttach: pickFiles,
                         onTeach: { model.recorder.open(for: conversationId, computer: model.computer) }, onRemove: { a in pending.removeAll { $0.id == a.id } },
                         onCall: nil,   // the call is in the top right, as on the iPhone
                         replying: replyTo.map { m in (model.quote(of: m).author, replyExcerpt ?? model.quote(of: m).text) }, onCancelReply: { withAnimation(.easeOut(duration: Motion.fast)) { replyTo = nil; replyExcerpt = nil } },
                         onStop: model.stopAction(in: conversationId),
                         onTab: {
                             if let first = mentionMatches.first { draft = completing(draft, marker: "@", with: first.name); return true }
                             if let first = model.shortcutMatches(draft).first { draft = "/" + first.slug; return true }
                             if let first = model.skillMatches(draft, botIds: conversation?.botIds ?? []).first { draft = completing(draft, marker: "/", with: model.slug(first)); return true }
                             return false
                         },
                         onHistory: recall,
                         // Esc with nothing typed and nothing working: a reply being written goes first, then the chat
                         // closes to the start (Alex, 14/11). A panel, a menu or a sheet take their Esc before this.
                         onClose: {
                             if replyTo != nil { withAnimation(.easeOut(duration: Motion.fast)) { replyTo = nil; replyExcerpt = nil } }
                             else { closeChat() }
                         }) {
                    // The app's own shortcuts ("/parar", "/login"…) act here instead of going to the Bot.
                    if pending.isEmpty, let slug = AppModel.shortcut(in: draft) {
                        runShortcut(slug); return
                    } else
                    // An open question takes the typed text as its answer ("ou responda no chat abaixo").
                    if pending.isEmpty, let q = openQuestion, !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        model.answer(q, draft.trimmingCharacters(in: .whitespacesAndNewlines))
                    } else {
                        model.send(draft, attachments: pending, to: conversationId, replyTo: replyTo?.id, excerpt: replyExcerpt)
                    }
                    draft = ""; pending = []; replyTo = nil; replyExcerpt = nil
                    draftSave?.cancel()
                }
                // The mic records a voice message (its words written down on this Mac go as the text); what's typed stays.
                .onVoiceMessage { rec in
                    model.sendVoice(rec, to: conversationId, replyTo: replyTo?.id)
                    replyTo = nil; replyExcerpt = nil
                }
                // The "@Name"s you write, marked as in the sent message: the group's Bots, or any of yours elsewhere.
                .environment(\.mentionTargets, model.mentionTargets(conversationId, bots: isGroup ? members : Array(model.bots.values)))
                }
            }
            .padding(.horizontal, Space.xl)
            .padding(.bottom, Space.lg)
            .frame(maxWidth: ChatColumn.width)
            // Only when a notice comes or goes (NoticeKey): typing never animates the field. This is also what runs
            // the daily offer's fade, whose buttons change a stored setting with no animation of their own.
            .motion(Motion.snappy, value: notices)
        }
        .onAppear {
            draft = conversation?.draft ?? ""
            if let fill = model.composerFill[conversationId] { draft = fill; model.composerFill[conversationId] = nil }
            if let conv = conversation, let last = model.thread(conv.id).last(where: { $0.authorKind != "user" }),
               last.createdAt > (conv.lastReadAt ?? .distantPast) {
                unreadSince = conv.lastReadAt ?? .distantPast
            }
            markRead()
        }
        .onChange(of: msgs.last?.id) { markRead() }
        .onChange(of: model.quoteRequest) { _, q in
            guard let q, q.message.conversationId == conversationId else { return }
            withAnimation(.easeOut(duration: Motion.fast)) { replyTo = q.message; replyExcerpt = q.excerpt }
            model.quoteRequest = nil
        }
        // A widget's button (bots.reply) fills the composer; you still send it.
        .onChange(of: model.composerFill[conversationId]) { _, text in
            guard let text else { return }
            // Added to what you were writing (as on the iPhone), never in its place.
            let had = draft.trimmingCharacters(in: .whitespacesAndNewlines)
            draft = had.isEmpty || text.hasPrefix(had) ? text : had + "\n\n" + text
            model.composerFill[conversationId] = nil
        }
        // A finished "Ensinar uma tarefa" recording comes back here as an attachment, with a starter text.
        .onChange(of: model.recorder.finished?.url) { takeRecording() }
        .onAppear { takeRecording() }
        // Drafts are kept per conversation: saved a moment after you stop typing, and when you leave.
        .onChange(of: draft) { old, text in
            // You started typing: the Bots' computer wakes ahead (if this Bot uses it), not at the first tool.
            if old.isEmpty && !text.isEmpty { model.noteTyping(conversationId) }
            draftSave?.cancel()
            draftSave = Task { try? await Task.sleep(nanoseconds: 800_000_000); if !Task.isCancelled { model.saveDraft(conversationId, text) } }
        }
        .onDisappear { draftSave?.cancel(); model.saveDraft(conversationId, draft) }
        .onAppear {
            pasteMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { e in
                guard e.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command, e.charactersIgnoringModifiers == "v",
                      model.selectedConversationId == conversationId, !model.showSettings, let urls = Self.pastedAttachments() else { return e }
                add(urls)
                return nil
            }
        }
        .onDisappear { if let m = pasteMonitor { NSEvent.removeMonitor(m); pasteMonitor = nil } }
        // Drop files anywhere on the conversation to attach them.
        // Files from Finder, and pictures from a browser, Photos or a screenshot's thumbnail
        // (those arrive as an image, not a file: before, they were dropped on the floor).
        .onDrop(of: [.fileURL, .image], isTargeted: $dropTargeted) { providers in
            for p in providers {
                if p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                    _ = p.loadObject(ofClass: URL.self) { url, _ in
                        if let url { DispatchQueue.main.async { add([url]) } }
                    }
                } else if p.canLoadObject(ofClass: NSImage.self) {
                    _ = p.loadObject(ofClass: NSImage.self) { image, _ in
                        guard let image = image as? NSImage, let url = Self.saveDropped(image, named: p.suggestedName) else { return }
                        DispatchQueue.main.async { add([url]) }
                    }
                }
            }
            return true
        }
        // A call in progress: a bar on top of the chat (the full call opens from it).
        .overlay(alignment: .top) {
            if let call = model.call, call.conversationId == conversationId, let bot {
                CallBar(session: call, bot: bot)
                    .frame(maxWidth: 440)
                    .padding(.top, 60)
                    .transition(.slide(from: .top, reduce: reduceMotion))
            }
        }
        .motion(Motion.snappy, value: model.call == nil)
        .overlay {
            if dropTargeted { DropZone(bot: bot).transition(.opacity).allowsHitTesting(false) }
        }
        // Below the overlay, so the drop zone is in its reach: it sat above it, and the zone cut in and out. No bounce
        // either (it was a 0.65 spring): the zone only shows and hides (review, 09/11).
        .motion(Motion.snappy, value: dropTargeted)
    }

    private var header: some View {
        HStack(spacing: Space.sm) {
            Spacer()
            if isPair {
                HStack(spacing: Space.xs) {
                    HStack(spacing: -6) {
                        ForEach(members, id: \.id) { b in
                            BotAvatar(name: b.name, seed: b.avatarSeed, size: 20, photo: b.avatarUrl)
                                .background(Circle().fill(Color.surface2).padding(-1.5))
                        }
                    }
                    Text(members.map(\.name).joined(separator: " e ")).textStyle(.callout).foregroundStyle(Color.text).lineLimit(1)
                }
                .padding(.horizontal, Space.sm).frame(height: 30)
                .background(Capsule().fill(Color.surface2))
            } else if isGroup, let conversation {
                HeaderPill(open: model.showPanel, tall: conversation.isTeam) { model.showPanel.toggle() } content: {
                    if conversation.isTeam {
                        channelTitle(conversation)
                    } else {
                        GroupAvatar(members: members.map { ($0.name, $0.avatarSeed) }, person: model.groupFace(conversationId)?.name ?? AppModel.myName, personPhoto: model.groupFace(conversationId)?.photo ?? AppModel.myPhoto, size: 20, personFirst: model.groupFace(conversationId) != nil)
                        Text(AppModel.groupTitle(conversation, members)).textStyle(.callout).foregroundStyle(Color.text).lineLimit(1)
                    }
                }
            } else if let bot {
                let now = model.botNow(bot.id, in: conversationId)
                // The Bot itself at the top, its name in a small capsule over the bottom of it (Alex, 14/11, as on the
                // iPhone). The row keeps the traffic lights' line; the capsule hangs below it, in room the header adds.
                FloatingBotHeader(bot: bot, working: { if case .working = now { true } else { false } }(), open: model.showPanel) { model.showPanel.toggle() } line: {
                    // The name and what it's doing now, on one line so the header keeps its height when a run starts
                    // or ends; the capsule hangs in the open, so it isn't cut when the panel is open. Same words as
                    // the profile (AppModel.botNow).
                    HStack(spacing: 4) {
                        Text(bot.name).textStyle(.small).fontWeight(.semibold).foregroundStyle(Color.text).lineLimit(1)
                        switch now {
                        case .waiting: Text("· esperando você").textStyle(.caption).foregroundStyle(Color.warning).lineLimit(1)
                        case .paused: Text("· pausado").textStyle(.caption).foregroundStyle(Color.warning).lineLimit(1)
                        case .queued: Text("· na fila").textStyle(.caption).foregroundStyle(Color.textMuted).lineLimit(1)
                        case .working(let run):
                            TimelineView(.periodic(from: .timelineAnchor, by: 30)) { ctx in
                                Text("· trabalhando" + TypingIndicator.elapsedText(run.startedAt ?? run.createdAt, ctx.date))
                                    .textStyle(.caption).foregroundStyle(Color.success).lineLimit(1)
                            }
                        case .free: EmptyView()
                        }
                    }
                }
            }
            Spacer()
        }
        .padding(.horizontal, headerSide)
        // The chat's photos and files; what you wrote, sent later.
        .overlay(alignment: .trailing) {
            if !isPair {
                HStack(spacing: Space.xs) {
                    if model.canSchedule(conversationId), !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        IconButton("clock", label: "Mandar depois", size: 32) { scheduleAt = Date().addingTimeInterval(3600); scheduling = true }
                    }
                    // The Bot's brain, changed right here (a Windows tester, 28/10).
                    if !isGroup, let bot, !model.isGuest(conversationId) { BrainChip(bot: bot) }
                    // Where the call was (Alex, 13/11: "remove a opção de ligação"): the Bot's own computer, to watch it
                    // work, as on the iPhone.
                    if !isGroup, let bot {
                        IconButton("display", label: "Ver o computador de \(bot.name)", size: 32) { showScreen = true }
                            .sheet(isPresented: $showScreen) { ScreenSheet(bot: bot) }
                    }
                }
                .padding(.trailing, Space.md)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { headerSide = $0 + Space.xs }
            }
        }
        .overlay(alignment: .leading) {
            if isPair {
                IconButton("chevron.left", label: "Voltar", size: 32) {
                    model.selectedConversationId = model.threadOpenedFrom.flatMap { model.conversations[$0] != nil ? $0 : nil }
                        ?? members.first.flatMap { model.directConversation(of: $0.id)?.id }
                }
                .padding(.leading, Space.md)
            }
        }
        .frame(height: 52)   // the sidebar's top row: same line as the window's traffic lights
        // The capsule's hang plus room under it: with the hang alone its bottom sat on the header's edge, against the
        // first card (Alex, 14/11).
        .padding(.bottom, !isPair && !isGroup && bot != nil ? FloatingBotHeader<EmptyView>.hang + Space.sm + 2 : 0)
    }

    /// A channel as on the iPhone (14/11): "# nome" and under it who's working, else its topic or how many Bots. The
    /// four faces in the pill and the "2 trabalhando" pill beside it said again what the line over the composer says,
    /// and cut the name to "# ediçã…".
    private func channelTitle(_ c: Conversation) -> some View {
        let name = c.title.map(ChannelName.display).flatMap { $0.isEmpty ? nil : $0 } ?? AppModel.groupTitle(c, members)
        return VStack(spacing: 0) {
            Text("# " + name).textStyle(.callout).foregroundStyle(Color.text).lineLimit(1)
            TimelineView(.periodic(from: .timelineAnchor, by: 30)) { _ in
                let line = channelLine(c)
                Text(line.text).textStyle(.caption).foregroundStyle(line.color).lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
    }

    /// Back to the start (EmptyStateView): no conversation open, its panel closed with it.
    private func closeChat() {
        model.showPanel = false
        model.selectedConversationId = nil
    }

    /// The channel's second line: waiting on you, who's working, the queue, else what it's about.
    private func channelLine(_ c: Conversation) -> (text: String, color: Color) {
        if model.waitingForYou.contains(where: { $0.message.conversationId == c.id }) { return ("Esperando você", Color.warning) }
        let runs = c.botIds.compactMap { model.activeRun(botId: $0, in: c.id) }
        let names = runs.filter { $0.status != "queued" }.compactMap { model.bots[$0.botId]?.name }
        if !names.isEmpty { return (BotThinking.names(names) + " trabalhando", Color.success) }
        if !runs.isEmpty { return ("Na fila", Color.textMuted) }
        return (AppModel.channelTopic(c, members) ?? (members.count == 1 ? "1 Bot" : "\(members.count) Bots"), Color.textMuted)
    }

    /// The messages that have the words (any case, any accent), newest first.
    private func findHits(_ msgs: [Message]) -> [Message] {
        let q = findQuery.trimmingCharacters(in: .whitespaces).folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
        guard q.count >= 2 else { return [] }
        return msgs.filter { $0.body.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).contains(q) }.reversed()
    }
    private func jump(hits: [Message], _ proxy: ScrollViewProxy) {
        guard hits.indices.contains(findIndex) else { return }
        let target = hits[findIndex]
        // An older message may be above the part of the chat that's drawn: draw that far first.
        let all = model.mainThread(conversationId)
        if let i = all.firstIndex(where: { $0.id == target.id }) { shownCount = max(shownCount, all.count - i + 5) }
        atBottom = false
        Task { try? await Task.sleep(for: .milliseconds(60)); withAnimation(Motion.scroll) { proxy.scrollTo(target.id, anchor: .center) } }
    }
    private func step(_ by: Int, _ hits: [Message], _ proxy: ScrollViewProxy) {
        guard !hits.isEmpty else { return }
        findIndex = (findIndex + by + hits.count) % hits.count
        jump(hits: hits, proxy)
    }

    /// The app's own "/" shortcuts: they act here, nothing goes to the Bot.
    private func runShortcut(_ slug: String) {
        draft = ""
        let computer = conversation?.botIds.first.map { model.computer(for: $0) } ?? model.computer
        switch slug {
        case "ensinar": model.recorder.open(for: conversationId, computer: computer)
        case "rotina": draft = AppModel.routinePrompt
        case "parar": model.stopAction(in: conversationId)?()
        case "login": model.recorder.openHelp(reason: "Entre na conta que os Bots vão usar (o login fica salvo para todos). Depois devolva o controle.", computer: computer)
        case "compactar", "limpar": model.send("/" + slug, attachments: [], to: conversationId, replyTo: nil, excerpt: nil)
        default: break
        }
    }

    private func pickFiles() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.message = isGroup ? "Escolha arquivos para mandar à equipe" : "Escolha arquivos para mandar ao \(bot?.name ?? "Bot")"
        panel.prompt = "Anexar"
        if panel.runModal() == .OK { add(panel.urls) }
    }

    /// A picture dropped or pasted without a file behind it, saved as PNG to attach.
    nonisolated static func saveDropped(_ image: NSImage, named: String? = nil) -> URL? {
        guard let tiff = image.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { return nil }
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd HH.mm.ss"
        let dir = FileManager.default.temporaryDirectory.appending(path: "Colados/\(UUID().uuidString.prefix(8))")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let base = (named?.isEmpty == false ? named! : "Imagem \(f.string(from: .now))").replacingOccurrences(of: "/", with: "-")
        let url = dir.appending(path: base.hasSuffix(".png") ? base : base + ".png")
        return (try? png.write(to: url)) != nil ? url : nil
    }

    /// "Mandar depois" in one click: Em 1 hora, Hoje às 18h (while it's more than half an hour ahead), Amanhã às 9h.
    static func quickTimes(now: Date = Date()) -> [(label: String, at: Date)] {
        let cal = Calendar.current
        let today = { (h: Int) in cal.date(bySettingHour: h, minute: 0, second: 0, of: now)! }
        var out: [(label: String, at: Date)] = [("Em 1 hora", now.addingTimeInterval(3600))]
        if today(18).timeIntervalSince(now) > 30 * 60 { out.append(("Hoje às 18h", today(18))) }
        out.append(("Amanhã às 9h", cal.date(byAdding: .day, value: 1, to: today(9))!))
        return out
    }

    /// What ⌘V would attach: files copied in Finder, or a picture with no text alongside it
    /// (a screenshot, an image copied from Preview). nil: let the paste go to the text.
    static func pastedAttachments() -> [URL]? {
        let pb = NSPasteboard.general
        if let files = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !files.isEmpty { return files }
        guard pb.string(forType: .string) == nil, let image = NSImage(pasteboard: pb),
              let tiff = image.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { return nil }
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd HH.mm.ss"
        let dir = FileManager.default.temporaryDirectory.appending(path: "Colados/\(UUID().uuidString.prefix(8))")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appending(path: "Imagem colada \(f.string(from: .now)).png")
        return (try? png.write(to: url)) != nil ? [url] : nil
    }

    private func add(_ urls: [URL]) {
        for url in urls where !pending.contains(where: { $0.url == url }) {
            // Any size on the Mac: a big file (or one on an external drive) is used where it is, not copied.
            pending.append(PendingAttachment(url: url))
        }
    }

    private func takeRecording() {
        guard let done = model.recorder.finished, done.conversationId == conversationId else { return }
        model.recorder.finished = nil
        add([done.url])
        if draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { draft = "Gravei como faço esta tarefa: " }
    }

    private func markRead() {
        guard let conv = conversation, let last = model.thread(conv.id).last, last.createdAt > (conv.lastReadAt ?? .distantPast) else { return }
        model.markRead(conv.id)
    }

}

/// The messages of a conversation (with day separators, the "new" divider and the working line).
/// Equatable on what it shows, so the conversation around it can change (the draft, the scroll,
/// the panel) without redrawing them.
struct MessageList: View, Equatable {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.conversationLook) private var look
    let conversationId: String
    let msgs: [Message]
    /// Albums by their first message (AppModel.albums).
    var albums: [String: [FileRow]] = [:]
    let firstUnread: Int?
    let shownCount: Int
    let isGroup: Bool
    let isPair: Bool
    let flashed: String?
    var onCall = false
    /// The room the "trabalhando" row takes over the end of the list (it sits above the composer).
    var bottomRoom: CGFloat = 0
    let showMore: () -> Void
    let onReply: ((Message) -> Void)?
    /// When this conversation was opened: its last messages slide in for a moment after.
    @State private var openedAt = Date()

    static func == (a: MessageList, b: MessageList) -> Bool {
        a.conversationId == b.conversationId && a.msgs == b.msgs && a.albums == b.albums && a.firstUnread == b.firstUnread
            && a.shownCount == b.shownCount && a.isGroup == b.isGroup && a.isPair == b.isPair && a.flashed == b.flashed && a.onCall == b.onCall && a.bottomRoom == b.bottomRoom
    }

    private var conversation: Conversation? { model.conversations[conversationId] }
    private var members: [Bot] { conversation.map(model.members) ?? [] }
    private var bot: Bot? { conversation?.botIds.first.flatMap { model.bots[$0] } }

    var body: some View {
                    VStack(alignment: .leading, spacing: 0) {
                        if msgs.count > shownCount || model.mayHaveEarlier(conversationId) {
                            Button("Mostrar mensagens anteriores") {
                                if msgs.count > shownCount { showMore() }
                                else { Task { if await model.loadEarlier(conversationId) { showMore() } } }
                            }
                                .buttonStyle(BotButtonStyle(.ghost, size: .sm)).frame(maxWidth: .infinity)
                        }
                        // In lines: yours read once a Bot answered after it, or is working on it (MessageLines.swift).
                        let lastBot = msgs.lastIndex { $0.authorKind == "bot" } ?? -1
                        let lines = look == .lines
                        ForEach(Array(msgs.enumerated()).suffix(shownCount), id: \.element.id) { i, m in
                            let entering = Date().timeIntervalSince(openedAt) > 0.5 && Date().timeIntervalSince(m.createdAt) < 4
                            if i == firstUnread { NewMessagesDivider().padding(.vertical, Space.sm).entrance(order: msgs.count - 1 - i, active: entering) }
                            if i == 0 || !Calendar.current.isDate(msgs[i - 1].createdAt, inSameDayAs: m.createdAt) {
                                DateSeparator(dayLabel(m.createdAt)).padding(.top, i == 0 ? 0 : ChatRhythm.day - Space.sm).entrance(order: msgs.count - 1 - i, active: entering)
                            }
                            // In a group: a Bot's name (in its colour) above the first message of a run,
                            // its avatar beside the last one.
                            // A colleague's run of messages (a group with colleagues) too: the name once, the face once.
                            let sameAsPrev = i > 0 && (msgs[i - 1].authorKind == "bot" && msgs[i - 1].authorBotId == m.authorBotId || AppModel.samePerson(msgs[i - 1], m))
                            let sameAsNext = i + 1 < msgs.count && (msgs[i + 1].authorKind == "bot" && msgs[i + 1].authorBotId == m.authorBotId || AppModel.samePerson(msgs[i + 1], m))
                            MessageRow(message: m,
                                       groupBot: (isGroup || isPair) && m.authorKind == "bot" ? m.authorBotId.flatMap { model.bots[$0] } : nil, inGroup: isGroup || isPair,
                                       showName: lines ? !MessageRow.lineContinues(i > 0 ? msgs[i - 1] : nil, m) : !sameAsPrev, showAvatar: !sameAsNext, album: albums[m.id],
                                       onReply: onReply,
                                       read: lines && m.authorKind == "user" && !model.isColleague(m) ? i < lastBot || (i == msgs.count - 1 && model.workNow(in: conversationId) != nil) : nil)
                                .padding(.top, lines ? MessageRow.lineGap(i > 0 ? msgs[i - 1] : nil, m) : ChatRhythm.gap(MessageRow.rhythm(i > 0 ? msgs[i - 1] : nil, m)))
                                .entrance(order: msgs.count - 1 - i, active: entering)
                                .background(Color.accentColor.opacity(flashed == m.id ? 0.14 : 0).padding(.horizontal, -Space.xl).allowsHitTesting(false))
                                .id(m.id)
                            let next = i + 1 < msgs.count ? msgs[i + 1] : nil
                            if !lines, m.status != "streaming", m.kind != "text", MessageTime.shows(kind: m.kind, author: m.authorKind, authorBot: m.authorBotId, next: next.map { ($0.authorKind, $0.authorBotId, $0.createdAt) }, at: m.createdAt) {
                                MessageTime(m.createdAt, mine: m.authorKind == "user" && !model.isColleague(m), leading: isGroup || isPair ? 36 : 0)
                            }
                        }
                        // The end marker carries the room above the composer: scrolling "to the end" keeps it. With Bots at
                        // work, their row sits a block's step (ChatRhythm.block) under the last message.
                        Color.clear.frame(height: bottomRoom > 0 ? bottomRoom + ChatRhythm.block : Space.md).id("bottom")
                    }
    }

    private func dayLabel(_ d: Date) -> String {
        if Calendar.current.isDateInToday(d) { return "Hoje" }
        if Calendar.current.isDateInYesterday(d) { return "Ontem" }
        return d.formatted(.dateTime.day().month(.wide))
    }
}

/// Who's working here, above the composer: the mascot "avançando" (one Bot), one line each (a team), or the
/// plain indicator; a click opens WorkSheet. It used to sit at the end of the messages, with a pill repeating it.
struct WorkingRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let conversationId: String
    let isGroup: Bool
    let isPair: Bool
    let onCall: Bool
    @State private var showWork = false
    private var conversation: Conversation? { model.conversations[conversationId] }
    private var members: [Bot] { conversation.map(model.members) ?? [] }
    private var bot: Bot? { conversation?.botIds.first.flatMap { model.bots[$0] } }

    var body: some View {
        // On a call the answer is heard, not watched: no "pensando" row behind it.
        VStack(alignment: .leading, spacing: 0) {
        if !onCall {
            // A paused Bot's queued run is the banner's "esperam na fila": not a second "Na fila…" here.
            let working = (isGroup || isPair ? members : bot.map { [$0] } ?? []).compactMap { b in
                model.activeRun(botId: b.id, in: conversationId).map { (b, $0) }
            }.filter { $0.1.status != "queued" || !(model.botsPaused || model.bots[$0.0.id]?.paused == true) }
            if !working.isEmpty {
                let label = !(isGroup || isPair) ? (working[0].1.status == "queued" ? "Na fila…" : "Trabalhando…")
                    : AppModel.groupActivity(working.map { ($0.0, $0.1) })
                let first = working.map(\.1).min { $0.createdAt < $1.createdAt }
                Group {
                    if !(isGroup || isPair), let (b, run) = working.first {
                        // One Bot: drawn with its own mascot and colour.
                        BotThinking(seed: b.avatarSeed, phase: run.status == "queued" ? .queued : run.intro == true ? .arriving : model.isTyping(b.id, in: conversationId) ? .typing : .thinking, name: b.name,
                                    doing: model.activity(run, in: conversationId, steps: false), prop: model.activityProp(run, in: conversationId))
                            .id("thinking-\(run.id)")
                        // Making a picture: the grain it's coming out of, until it arrives.
                        if model.isMakingPicture(run) {
                            GeneratingImage(tint: BotHue.color(for: b.avatarSeed), label: "Esboçando…", since: run.startedAt ?? run.createdAt)
                                .padding(.top, Space.xs)
                                .transition(.pop(scale: 0.9, reduce: reduceMotion))
                        }
                    } else if isGroup {
                        // One line for the team, its faces stacked: "Nara e Tom estão trabalhando · 1 min" (Alex, 13/11: a
                        // line per Bot stacked up; what each does is in the sheet a click opens).
                        let busy = working.filter { $0.1.status != "queued" }.sorted { $0.1.createdAt < $1.1.createdAt }
                        let shown = busy.isEmpty ? working : busy
                        BotThinking(crew: shown.map { (seed: $0.0.avatarSeed, name: $0.0.name) },
                                    phase: busy.isEmpty ? .queued : busy.contains { model.isTyping($0.0.id, in: conversationId) } ? .typing : .thinking,
                                    since: shown.first.map { $0.1.startedAt ?? $0.1.createdAt })
                    } else {
                        TypingIndicator(label, since: first?.startedAt ?? first?.createdAt, onStop: { working.forEach { model.stop($0.1) } })
                    }
                }
                .padding(.bottom, Space.sm)   // its face lines up with the messages and the composer (Alex, 13/11)
                // A click: what it's doing, step by step, and Parar (like the iPhone's).
                .contentShape(Rectangle())
                .onTapGesture { showWork = true }
                .help("Ver o que está fazendo")
                .accessibilityAction(named: "Ver o que está fazendo") { showWork = true }
            }
        }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .sheet(isPresented: $showWork) { WorkSheet(conversationId: conversationId) }
    }
}

/// One message, picked by kind.
struct MessageRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openWindow) private var openWindow
    let message: Message
    /// In groups, the Bot that wrote it: name above the first message of a run, avatar beside the last.
    var groupBot: Bot? = nil
    /// In a group or a pair: lines without a Bot (the board's) line up with the bubbles.
    var inGroup = false
    var showName = true
    var showAvatar = true
    /// Photos and videos sent with this one, in a row: shown together as an album.
    var album: [FileRow]? = nil
    /// Swipe / hover arrow / "Responder": reply to this message (nil where you can't write).
    var onReply: ((Message) -> Void)? = nil
    /// Drawn inside a thread panel: no thread summary under it.
    var inThread = false
    /// In lines, yours: read by the Bot (two checks) or only sent (one).
    var read: Bool? = nil
    @Environment(\.conversationLook) private var look

    var body: some View {
        let replies = inThread ? [] : model.replies(to: message)
        // A topic (a project inside the team): its card, which opens it; its replies are inside (Topics.swift).
        if !inThread, model.topic(message) != nil {
            TopicCard(message: message) { model.openThreadMessageId = message.id; model.showPanel = true }
                .frame(maxWidth: .infinity, alignment: .leading)
        } else {
        VStack(alignment: onRight ? .trailing : .leading, spacing: 2) {
            row
            if message.viaShareSheet { ShareSheetCaption() }
            if !replies.isEmpty {
                ThreadSummary(count: replies.count, last: replies.last?.createdAt, faces: model.threadFaces(replies)) {
                    model.openThreadMessageId = message.id; model.showPanel = true
                }
                .padding(.leading, look == .lines ? LineMetrics.column : groupBot != nil ? 26 + Space.xs : 0)
            }
        }
        .frame(maxWidth: .infinity, alignment: onRight ? .trailing : .leading)
        }
    }

    /// Your messages on the right; a Bot's, and a colleague's in a group with colleagues, on the left.
    private var onRight: Bool { look == .bubbles && message.authorKind == "user" && !model.isColleague(message) }

    /// Cards' small step in from the bubbles' edge; in lines they start where the text does.
    private var inset: CGFloat { look == .lines ? 0 : Space.xs }

    @ViewBuilder private var row: some View {
        if look == .lines {
            LineMessageRow(message: message, header: showName, read: read, onReply: onReply) { content }
        } else if model.isColleague(message), let name = model.personName(message) {
            // A colleague (a group with colleagues): their initials beside, their name above the first.
            HStack(alignment: .bottom, spacing: Space.xs) {
                Group { if showAvatar { PersonAvatar(name: name, size: 26, photo: model.personPhoto(message)) } else { Color.clear } }
                    .frame(width: 26, height: 26)
                VStack(alignment: .leading, spacing: Space.xxs) {
                    if showName {
                        Text(name).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textMuted)
                            .padding(.leading, Space.sm).padding(.top, Space.xs)
                    }
                    content
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(name)
        } else if let bot = groupBot {
            HStack(alignment: .bottom, spacing: Space.xs) {
                Group {
                    if showAvatar { BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 26, photo: bot.avatarUrl) } else { Color.clear }
                }
                .frame(width: 26, height: 26)
                VStack(alignment: .leading, spacing: Space.xxs) {
                    if showName {
                        // The name opens that Bot's own chat.
                        Button { if let c = model.directConversation(of: bot.id) { model.selectedConversationId = c.id } } label: {
                            Text(bot.name).textStyle(.small).fontWeight(.medium).foregroundStyle(BotHue.inkColor(for: bot.avatarSeed))
                        }
                        .buttonStyle(.plain)
                        .padding(.leading, Space.sm).padding(.top, Space.xs)
                        .help("Abrir a conversa com \(bot.name)")
                        .accessibilityLabel("Abrir a conversa com \(bot.name)")
                    }
                    content
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(bot.name)
        } else {
            content.frame(maxWidth: .infinity, alignment: onRight ? .trailing : .leading)
        }
    }

    private func botName(_ id: String?) -> String { id.flatMap { model.bots[$0]?.name } ?? "um Bot" }

    /// "Enviou mensagem para Vega" (where it was sent from) or "2 mensagens com Orion" (the other Bot's chat).
    @ViewBuilder private var threadLink: some View {
        let p = message.payload
        let out = p["direction"]?.string == "out"
        let other = (out ? p[snake: "to_bot_id"]?.string : message.authorBotId).flatMap { model.bots[$0] }
        let count = p["count"]?.int ?? 1
        if let other, let pair = p[snake: "pair_conversation_id"]?.string {
            ThreadLink(out ? "Enviou mensagem para" : (count == 1 ? "1 mensagem com" : "\(count) mensagens com"),
                       name: other.name, seed: other.avatarSeed, photo: other.avatarUrl) { model.openThread(pair) }
        }
    }

    /// A routine that didn't run: Rodar agora (a test run, so it doesn't count as another failure), or Ligar de novo once it's off.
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

    @ViewBuilder private var content: some View {
        switch message.kind {
        case _ where message.payload[snake: "call_end"] != nil:
            CallSummaryRow(message: message)
        case _ where message.isRoutineTrigger:
            RoutineTrigger(message: message)
        case _ where message.isRoutineNotice:
            routineNotice.padding(.leading, inset)
        case "handoff" where message.payload[snake: "pair_conversation_id"] != nil:
            threadLink
        case "handoff":
            let p = message.payload
            switch p["direction"]?.string {
            case "out": HandoffRow(.asked, from: botName(message.authorBotId), to: botName(p[snake: "to_bot_id"]?.string), text: message.body)
            case "in":
                IncomingHandoff(from: botName(message.authorBotId), seed: message.authorBotId.flatMap { model.bots[$0]?.avatarSeed } ?? "", text: message.body)
            default:
                let asker = p[snake: "to_bot_id"]?.string ?? model.conversations[message.conversationId]?.botIds.first
                HandoffRow(.answered, from: botName(message.authorBotId), to: botName(asker), text: message.body)
            }
        case "question":
            // Pieces to approve come first, numbered (show_preview); the question's buttons under them.
            VStack(alignment: .leading, spacing: Space.sm) {
                if let pv = model.previewOf(message) { PreviewGallery(title: pv.title, files: pv.files, caption: pv.caption) }
                if let team = model.teamCard(message) {
                    TeamProposalMessage(message: message, team: team)
                } else if let q = model.question(for: message), q.status == "open", let brief = AppModel.briefing(message) {
                    BriefingCard(title: q.prompt, questions: brief, onAnswer: { model.answer(q, $0) }, onDismiss: { model.dismiss(q) })
                } else if let q = model.question(for: message), q.status == "open" {
                    QuestionCard(prompt: q.prompt, options: q.options, allowCustom: q.allowCustom, multiple: message.payload["multiple"]?.bool == true,
                                 onAnswer: { model.answer(q, $0) }, onDismiss: { model.dismiss(q) })
                } else if let q = model.question(for: message), q.status == "answered" {
                    if look == .lines && AppModel.briefing(message) == nil {
                        AnsweredLine(who: AppModel.myName.split(separator: " ").first.map(String.init) ?? AppModel.myName, prompt: q.prompt, options: q.options, answer: q.answer)
                    } else {
                        AnsweredQuestion(prompt: q.prompt, answer: q.answer, lines: AppModel.briefing(message) == nil ? 2 : nil)
                    }
                } else {
                    MessageBubble(.bot, message.body)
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
                                 pausedBy: message.payload[snake: "paused_by"]?.string,
                                 // A tool closed in a group with colleagues: its switch is in the group's own settings.
                                 onEditRule: a.payload[snake: "group_use"] != nil ? { model.selectedConversationId = message.conversationId; model.showPanel = true }
                                                                              : { model.settingsPage = "Comandos no Mac"; model.showSettings = true },
                                 decided: a.status == "pending" ? nil : a.status == "approved" ? .approved : a.status == "rejected" ? .rejected : .expired,
                                 dangerous: ApprovalRisk.isDangerous(command: a.payload["command"]?.string ?? "", title: message.body),
                                 routine: a.status == "pending" ? model.routineOffer(message) : nil, brief: message.payload[snake: "brief"]?.string,
                                 onRoutine: { if let id = message.payload[snake: "routine_id"]?.string { model.setRoutineTrusted(id, true) }; model.decide(a, approve: true) },
                                 onApprove: { model.decide(a, approve: true) }, onReject: { model.decide(a, approve: false); model.reasonFor = a.id }, onAlways: { if model.topicOffer(a) != nil { model.allowInTopic(a) } else { model.alwaysAllow(a) } })
                    .asking(model.bots[message.authorBotId ?? ""]?.name ?? "O Bot", ink: BotHue.inkColor(for: model.bots[message.authorBotId ?? ""]?.avatarSeed ?? ""))
                    .decided(at: a.decidedAt)
                    // Hoje/Ajuste (record_compare, Iago tela 4): the video and Recusar, Mudar, Aprovar.
                    .comparing(model.compareVideo(a, message), changeAsked: a.payload["changed"]?.bool == true,
                               onChange: { model.askChange(a, in: message.conversationId, $0) })
                    // Recusou, o Bot para (Iago, tela 1): the line, and right after the tap, the optional reason.
                    if a.status == "rejected", a.payload["changed"]?.bool != true {
                        RefusedLine(bot: model.bots[message.authorBotId ?? ""]?.name ?? "O Bot")
                        if model.reasonFor == a.id {
                            RefusalReason(onSend: { model.send($0, to: message.conversationId) }, onGone: { model.reasonFor = nil })
                        }
                    }
                }
            }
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
            .playing { id in if let f = model.files[id] { model.open(f) } }
        case "widget":
            // A living page (pages.ts): its card, or one line when the Bot updated it; payload.html is
            // only for apps that don't know pages. Opens in its own window.
            if let ref = AppModel.pageRef(message) {
                if ref.update {
                    PageUpdateRow(title: ref.title, version: ref.version) { openWindow(id: "page", value: ref.id) }
                } else {
                    PageCard(page: model.pageInfo(ref.id, title: ref.title)) { openWindow(id: "page", value: ref.id) }
                }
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
                guard let f = model.file(for: message), FileManager.default.fileExists(atPath: f.localPath) else { return nil }
                return URL(fileURLWithPath: f.localPath)
            }
            .replyable(onReply != nil) { onReply?(message) }
        case "file":
            // Files, photos and videos can be replied to like text (the arrow on hover, or swipe).
            if let album, album.count > 1 {
                MediaAlbum(files: album).replyable(onReply != nil && AppModel.canReply(message)) { onReply?(message) }
            } else if let f = model.file(for: message) {
                Group {
                    if ChatImage.shows(f) && FileManager.default.fileExists(atPath: f.localPath) { ChatImage(file: f) }
                    else if ChatVideo.shows(f) && FileManager.default.fileExists(atPath: f.localPath) { ChatVideo(file: f).appMenu(id: "file-\(f.id)") { FileActions.menu(f, model: model) } }
                    else if ChatDocument.shows(f) && FileManager.default.fileExists(atPath: f.localPath) { ChatDocument(file: f).appMenu(id: "file-\(f.id)") { FileActions.menu(f, model: model) } }
                    else { FileCard(name: f.name, sizeBytes: f.sizeBytes, missing: !FileManager.default.fileExists(atPath: f.localPath), version: model.version(of: f)) { model.open(f) }.appMenu(id: "file-\(f.id)") { FileActions.menu(f, model: model) } }
                }
                .replyable(onReply != nil && AppModel.canReply(message)) { onReply?(message) }
            }
        case "draft":
            DraftCard(channel: message.payload["channel"]?.string == "email" ? .email : .message,
                      to: message.payload["to"]?.string ?? "", subject: message.payload["subject"]?.string ?? "",
                      body: message.body, note: message.payload["note"]?.string ?? "",
                      status: DraftCard.Status(rawValue: message.payload[snake: "draft_status"]?.string ?? "pending") ?? .pending, opens: AppModel.draftOpens(message),
                      sendsVia: message.payload[snake: "send_label"]?.string, error: message.payload[snake: "send_error"]?.string,
                      files: message.payload["files"]?.names ?? [], bot: message.authorBotId.flatMap { model.bots[$0]?.name },
                      onSend: { message.payload[snake: "send_via"] != nil ? model.decideDraft(message, "send_requested", body: $0) : model.sendDraft(message, body: $0) }, onCopy: { model.copyDraft(message, body: $0) },
                      onDiscard: { model.decideDraft(message, "discarded") })
            .id("\(message.id)-\(message.payload[snake: "draft_status"]?.string ?? "")")
        case "status" where message.payload["steps"] != nil && message.payload["login"] == nil:
            StepsMessage(message: message).padding(.leading, inset)
        case "status" where message.payload[snake: "relay_sent"] != nil:
            SentLine(message.body, undone: message.payload["undone"] != nil, until: AppModel.sentUndo(message)) { model.undoSend(message) }
                .padding(.leading, inset)
        case "status" where message.payload[snake: "used_login"] != nil:
            // botd typed a login saved in Meus dados (saved-logins.ts): Meus dados opens Ajustes on that page.
            UsedLoginLine(site: message.payload[snake: "used_login"]?.object?["site"]?.string ?? "site") {
                model.settingsPage = "Pagamentos e logins"; model.showSettings = true
            }
        case "status" where message.payload["takeover"] != nil:
            TakeoverRequest(message: message)
        case "status" where message.payload["login"] != nil:
            LoginCard(message: message)
        case "text" where message.authorKind == "system":
            // The board's notes ("@Nara Quadro: …"): a notice line in the bubbles' column, not a bubble.
            SystemNote(message.body, symbol: SystemNote.symbol(board: message.payload["board"] != nil))
                .padding(.leading, look == .lines ? 0 : inGroup ? 26 + Space.xs * 2 : Space.xs)
        case "status" where message.payload["loop"] != nil:
            LoopStopLine(message: message).padding(.leading, inset)
        case "status" where message.status == "error":
            // It stopped: a card, and one click picks up where it was.
            StoppedCard(message.body, onContinue: model.canContinue(message) ? { model.continueWork(message) } : nil)
                .padding(.leading, inset)
        case "status":
            HStack(spacing: Space.sm) {
                Label(message.body, systemImage: "info.circle").textStyle(.small).foregroundStyle(Color.textMuted)
                if model.canContinue(message) {
                    Button("Continuar") { model.continueWork(message) }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
                }
            }
            .padding(.leading, inset)
        default:
            if let note = AppModel.voiceNote(message) {
                // Your voice message (or a colleague's): the player, its words under it.
                let mine = message.authorKind == "user" && !model.isColleague(message)
                VoiceMessage(note: note, transcript: message.body, tone: mine && look != .lines ? .mine : .plain,
                             time: look == .lines ? nil : message.createdAt) { await model.voiceAudio(message) }
                    .replyable(onReply != nil && AppModel.canReply(message), leading: !onRight) { onReply?(message) }
                    .appMenu(id: message.id) { model.messageMenu(message, onReply: onReply, reactions: message.authorKind == "bot", inThread: inThread) }
                    .frame(maxWidth: .infinity, alignment: look == .lines || !onRight ? .leading : .trailing)
            } else if look == .lines {
                LineMessageBody(message: message, onReply: onReply, inThread: inThread, botReaction: botReaction)
            } else {
            let files = model.attachments(for: message)
            let isUser = message.authorKind == "user"
            VStack(alignment: onRight ? .trailing : .leading, spacing: Space.xs) {
                if !message.body.isEmpty || files.isEmpty {
                    if isUser {
                        UserMessage(message: message, reaction: botReaction, onReply: onReply, inThread: inThread)
                            .replyable(onReply != nil && AppModel.canReply(message), leading: !onRight) { onReply?(message) }
                    } else {
                        BotMessage(message: message, onReply: onReply)
                            .replyable(onReply != nil && AppModel.canReply(message)) { onReply?(message) }
                    }
                }
                ForEach(files) { f in
                    Group {
                        if ChatImage.shows(f) && FileManager.default.fileExists(atPath: f.localPath) { ChatImage(file: f) }
                        else if ChatVideo.shows(f) && FileManager.default.fileExists(atPath: f.localPath) { ChatVideo(file: f) }
                        else if ChatDocument.shows(f) && FileManager.default.fileExists(atPath: f.localPath) { ChatDocument(file: f).appMenu(id: "file-\(f.id)") { FileActions.menu(f, model: model) } }
                        else { FileCard(name: f.name, sizeBytes: f.sizeBytes, missing: !FileManager.default.fileExists(atPath: f.localPath), version: model.version(of: f)) { model.open(f) }.appMenu(id: "file-\(f.id)") { FileActions.menu(f, model: model) } }
                    }
                    .replyable(onReply != nil && AppModel.canReply(message), leading: !onRight) { onReply?(message) }
                    // An audio you sent: its words, written down on this Mac.
                    if let words = model.transcript(of: f, in: message) {
                        Text(words).textStyle(.small).foregroundStyle(Color.textMuted).textSelection(.enabled).frame(maxWidth: 420, alignment: .trailing)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: onRight ? .trailing : .leading)
            }
        }
    }
}

extension MessageRow {
    /// The Bot's acknowledgement on your message, when it took a while to answer.
    var botReaction: (emoji: String, by: String)? {
        guard let r = model.botReactions(on: message).first else { return nil }
        return (r.emoji, r.byBotId.flatMap { model.bots[$0]?.name } ?? "O Bot")
    }
}

/// A Bot message you can react to: hover shows the picker, your reactions sit under it.
struct BotMessage: View {
    @Environment(AppModel.self) private var model
    let message: Message
    var onReply: ((Message) -> Void)? = nil
    @State private var hover = false
    @State private var picking = false

    var body: some View {
        let mine = model.myReactions(on: message)
        VStack(alignment: .leading, spacing: Space.xxs) {
            // While the Bot writes, "Digitando…" with the three dots; the answer shows whole when it's done
                    // (no text crawling in, nor stalling halfway).
            if message.status == "streaming" {
                BotThinking(seed: message.authorBotId.flatMap { model.bots[$0]?.avatarSeed } ?? "", phase: .typing)
            } else {
            MessageBubble(.bot, message.body, streaming: message.status == "streaming",
                          side: (hover || picking) && message.status != "streaming"
                            ? AnyView(MessageActions(message: message, onReply: onReply, picking: $picking).transition(.opacity)) : nil,
                          time: message.createdAt,
                          // Everyone's reactions in one pill on the bubble's edge, like WhatsApp (and the iPhone); a click opens the picker.
                          reactions: model.reactionGroups(on: message), onReactions: { picking = true })
                .reactionToggle { model.toggleReaction(message, $0) }
            }
        }
        .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
        .appMenu(id: message.id) { model.messageMenu(message, onReply: onReply, reactions: true) }
        // VoiceOver and keyboard users react from the actions rotor.
        .accessibilityElement(children: .combine)
        .accessibilityActions {
            Button(model.speakingMessageId == message.id ? "Parar leitura" : "Ler em voz alta") { model.speak(message) }
            // The hover button only shows under the mouse: VoiceOver gets the same copy here.
            if message.status != "streaming" && !message.body.isEmpty { Button("Copiar resposta") { Platform.copy(message.body) } }
            ForEach(reactionChoices, id: \.self) { e in
                Button(mine.contains(e) ? "Remover reação \(e)" : "Reagir com \(e)") { model.toggleReaction(message, e) }
            }
        }
    }
}

/// Your message: the same hover actions (reply, more) on the bubble's left.
struct UserMessage: View {
    @Environment(AppModel.self) private var model
    let message: Message
    let reaction: (emoji: String, by: String)?
    var onReply: ((Message) -> Void)? = nil
    var inThread = false
    @State private var hover = false
    @State private var picking = false

    var body: some View {
        MessageBubble(model.isColleague(message) ? .person : .user, message.body, quote: model.replyQuote(message),
                      side: hover ? AnyView(MessageActions(message: message, onReply: onReply, picking: $picking, react: false).transition(.opacity)) : nil,
                      time: message.createdAt, reactions: model.reactionGroups(on: message),
                      onQuote: { model.jump(toQuotedBy: message) })
            .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
            .appMenu(id: message.id) { model.messageMenu(message, onReply: onReply, reactions: false, inThread: inThread) }
    }
}

/// Beside a message on hover: react (Bot messages), reply, and more.
struct MessageActions: View {
    @Environment(AppModel.self) private var model
    let message: Message
    var onReply: ((Message) -> Void)?
    @Binding var picking: Bool
    var react = true

    var body: some View {
        HStack(spacing: Space.xxs) {
            if react {
                action("face.smiling", "Reagir") { picking.toggle() }
                    .popover(isPresented: $picking, arrowEdge: .top) {
                        ReactionPicker(selected: Set(model.myReactions(on: message))) { model.toggleReaction(message, $0); picking = false }
                            .padding(Space.xs).solidPopover()
                    }
            }
            if let onReply, AppModel.canReply(message) { action("arrowshape.turn.up.left", "Responder") { onReply(message) } }
            // The Bot's answer, whole, in one click (before, only code blocks had "Copiar"; the rest meant selecting it).
            // The same circle under the pointer as its neighbours here (its press is the kit's own to add).
            if message.authorKind == "bot" && !message.body.isEmpty { CopyReplyButton(message.body).hoverFill(Circle()) }
            action("ellipsis", "Mais ações") { model.showMenu(model.messageMenu(message, onReply: onReply, reactions: false)) }
        }
    }

    /// A glyph with nothing behind it at rest; IconButton's circle under the pointer and its press (these answered
    /// nothing; review, 09/11).
    private func action(_ symbol: String, _ label: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Image(systemName: symbol).font(.system(size: 15, weight: .medium)).foregroundStyle(Color.textMuted)
                .frame(width: 28, height: 28).hoverFill(Circle()).contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .help(label)
        .accessibilityLabel(label)
    }
}

extension AppModel {
    /// A message's menu (right click, or "…"): reactions on top (the Bot's messages), then reply,
    /// read aloud, copy and the id.
    /// The text selected in that message's bubble right now, if any: the selection copies itself
    /// (the system's Copy, sent to whatever has it) and the clipboard is put back as it was.
    static func selectedText(in message: Message) -> String? {
        let pb = NSPasteboard.general
        let saved = (pb.pasteboardItems ?? []).map { item in item.types.compactMap { t in item.data(forType: t).map { (t, $0) } } }
        let before = pb.changeCount
        guard NSApp.sendAction(#selector(NSText.copy(_:)), to: nil, from: nil), pb.changeCount != before else { return nil }
        let picked = pb.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        pb.clearContents()
        pb.writeObjects(saved.map { pairs in let it = NSPasteboardItem(); for (t, d) in pairs { it.setData(d, forType: t) }; return it })
        // Only a passage of this message (the markdown drawn may lose its * and #: compare letters and digits).
        let letters = { (s: String) in String(s.lowercased().unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }) }
        let p = letters(picked)
        guard !p.isEmpty, letters(message.body).contains(p) else { return nil }
        return picked
    }

    func messageMenu(_ message: Message, onReply: ((Message) -> Void)?, reactions: Bool, inThread: Bool = false) -> [AppMenuItem] {
        var items: [AppMenuItem] = []
        if reactions { items.append(.custom(AnyView(AppMenuReactions(message: message)))) }
        if let onReply, AppModel.canReply(message) { items.append(.item("arrowshape.turn.up.left", "Responder") { onReply(message) }) }
        // "Citar": the passage you selected in it goes to the composer as a quote (like Antigravity's).
        if onReply != nil, AppModel.canReply(message), let picked = Self.selectedText(in: message) {
            items.insert(.item("text.quote", "Citar") { self.quoteRequest = QuoteRequest(message: message, excerpt: picked) }, at: reactions ? 1 : 0)
        }
        if !inThread && message.threadParentId == nil {
            items.append(.item("bubble.left.and.bubble.right", "Responder em tópico") { self.openThreadMessageId = message.id; self.showPanel = true })
        }
        if message.authorKind == "bot" {
            let speaking = speakingMessageId == message.id
            items.append(.item(speaking ? "stop.fill" : "speaker.wave.2", speaking ? "Parar leitura" : "Ler em voz alta") { self.speak(message) })
        }
        if ["text", "voice", "file", "question"].contains(message.kind) {
            let pinned = message.payload["pinned_at"] != nil
            items.append(.item(pinned ? "pin.slash" : "pin", pinned ? "Desafixar" : "Fixar") { self.togglePinMessage(message) })
        }
        if canEdit(message) { items.append(.item("pencil", "Editar") { self.editingMessageId = message.id }) }
        if canMakePDF(message) { items.append(.item("doc.richtext", "Gerar PDF") { self.askPDF(message) }) }
        items.append(.item("doc.on.doc", "Copiar") { Platform.copy(message.body) })
        items.append(.item("number", "Copiar ID da mensagem") { Platform.copy(message.id) })
        return items
    }
}

/// The Bot asked you to take over its computer (sign in, CAPTCHA, payment): a card with the button.
struct TakeoverRequest: View {
    @Environment(AppModel.self) private var model
    let message: Message
    var body: some View {
        TakeoverCard(name: message.authorBotId.flatMap { model.bots[$0]?.name } ?? "O Bot", reason: message.body,
                     state: message.payload["takeover"]?.string ?? "waiting", auth: message.payload["auth"]?.bool == true,
                     thumb: message.payload["thumb"]?.string, onTakeOver: {
            // The screen the Bot asked from (its own); older cards: screen 1.
            let screen = message.payload["screen"]?.int ?? 1
            model.recorder.openHelp(reason: message.body, computer: model.computer(screen: screen))
        }, onDone: { answer("done") }, onSkip: { answer("skip") })
    }
    /// Terminei / Pular go to botd like a sign-in's answer (the Bot is waiting on that card).
    private func answer(_ what: String) {
        Task { try? await model.answerLogin(message, values: ["takeover": what]) }
    }
}

private extension View {
    /// The header over the messages. macOS 26: a scroll-edge bar, so they blur and fade out under
    /// it (the system's soft edge); earlier systems: an inset with a fade to the background.
    /// A band of the background behind it on both: with the soft edge alone, the name and "trabalhando"
    /// floated over the messages and mixed with their text (Iago's audit, 22/10).
    @ViewBuilder func headerBar<H: View>(@ViewBuilder _ header: () -> H) -> some View {
        if #available(macOS 26.0, *) {
            self.safeAreaBar(edge: .top, spacing: 0) { header().background(Self.band) }.scrollEdgeEffectStyle(.soft, for: .top)
        } else {
            self.safeAreaInset(edge: .top, spacing: 0) { header().background(Self.band) }
        }
    }
    /// The background under the header (85% and blurred), fading out 16 pt below it.
    private static var band: some View {
        VStack(spacing: 0) {
            Rectangle().fill(.ultraThinMaterial).overlay(Color.bg.opacity(0.85))
            LinearGradient(colors: [Color.bg.opacity(0.85), Color.bg.opacity(0)], startPoint: .top, endPoint: .bottom).frame(height: 16)
        }
        .padding(.bottom, -16)
        .ignoresSafeArea(edges: .top)
        .allowsHitTesting(false)
    }
}

/// Over the chat while files are dragged in: the Bot comes up to take them (it grows a little and looks at them).
private struct DropZone: View {
    let bot: Bot?
    @Environment(\.accentColors) private var accent
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The mascot grows once the zone is up, the way OverlaySheet's card does: a transition on something inside a
    /// view that is itself being put in never runs (the one written on it here didn't; review, 09/11).
    @State private var shown = false
    var body: some View {
        RoundedRectangle(cornerRadius: Radius.lg).fill(accent.fill.opacity(0.08))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg).stroke(accent.fill, style: StrokeStyle(lineWidth: 2, dash: [6])))
            .padding(Space.sm)
            .overlay {
                VStack(spacing: Space.sm) {
                    if let bot {
                        Mascot(seed: bot.avatarSeed, size: 96).looking(CGSize(width: 0, height: -0.6))
                            .scaleEffect(shown || reduceMotion ? 1 : 0.6)
                    }
                    Text(bot.map { "Solte para \($0.name)" } ?? "Solte para anexar").textStyle(.callout).fontWeight(.semibold).foregroundStyle(accent.ink)
                    Text("Arquivos e imagens vão junto com a sua próxima mensagem.").textStyle(.small).foregroundStyle(Color.textMuted)
                }
            }
            .onAppear { withAnimation(Motion.snappy) { shown = true } }
    }
}

/// A chat with one Bot: its mascot floating in the header row, no pill behind it, and its name (with what it's doing)
/// in a small capsule over the bottom of it, hanging `hang` points below the row. Click either for its profile.
private struct FloatingBotHeader<Line: View>: View {
    /// How far the capsule reaches below the row.
    static var hang: CGFloat { 14 }
    let bot: Bot
    let working: Bool
    let open: Bool
    let action: () -> Void
    @ViewBuilder let line: () -> Line
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 40, state: working ? .working : .idle, photo: bot.avatarUrl,
                      follow: .near(220), blinks: true, badge: false)
                .frame(width: 48, height: 52)
                .overlay(alignment: .bottom) {
                    HStack(spacing: 4) {
                        line()
                        Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Color.textMuted)
                            .rotationEffect(.degrees(open ? 180 : 0))
                            .opacity(hover || open ? 1 : 0)
                    }
                    .padding(.leading, Space.sm + 2).padding(.trailing, Space.sm - 2).padding(.vertical, 3)
                    .background(Capsule().fill(hover ? Color.surfaceHover : Color.surface2))
                    .overlay(Capsule().stroke(Color.border, lineWidth: 0.5))
                    .fixedSize()
                    // Over the Bot's chin, not its face; the rest below the row.
                    .alignmentGuide(.bottom) { $0[.top] + 8 }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
        .help(open ? "Fechar o perfil" : "Ver o perfil")
        .accessibilityLabel(open ? "Fechar o perfil de \(bot.name)" : "Ver o perfil de \(bot.name)")
    }
}

/// The Bot (or group) at the top of the chat: click it for its profile on the right, like the
/// original. A small chevron shows on hover so it reads as something you can open.
private struct HeaderPill<C: View>: View {
    let open: Bool
    /// Two lines inside (a channel's name over who's working): 38 instead of 30.
    var tall = false
    let action: () -> Void
    @ViewBuilder let content: () -> C
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            HStack(spacing: Space.xs) {
                content()
                // Always in the layout, only seen on hover or open: put in on hover, it pushed the name some 7 pt
                // under the pointer (review, 09/11).
                Image(systemName: "chevron.right").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.textMuted)
                    .rotationEffect(.degrees(open ? 180 : 0))
                    .opacity(hover || open ? 1 : 0)
            }
            .padding(.horizontal, tall ? Space.md : Space.sm).frame(height: tall ? 38 : 30)
            // Hover goes up to surfaceHover like every other control (it went back down to surface).
            .background(Capsule().fill(hover ? Color.surfaceHover : Color.surface2))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
        .help(open ? "Fechar o perfil" : "Ver o perfil")
        .accessibilityLabel(open ? "Fechar o perfil" : "Ver o perfil")
    }
}

/// A file's right-click card: open, "Abrir com" any app that takes it, show in Finder.
enum FileActions {
    @MainActor static func menu(_ f: FileRow, model: AppModel) -> [AppMenuItem] {
        let url = URL(fileURLWithPath: f.localPath)
        guard FileManager.default.fileExists(atPath: url.path) else { return [] }
        let ws = NSWorkspace.shared
        let preferred = ws.urlForApplication(toOpen: url)
        // The default first, then the others by name; a few at most so the card stays short.
        let others = ws.urlsForApplications(toOpen: url).filter { $0 != preferred }
            .sorted { $0.deletingPathExtension().lastPathComponent.localizedCaseInsensitiveCompare($1.deletingPathExtension().lastPathComponent) == .orderedAscending }
        let apps = ([preferred].compactMap { $0 } + others).prefix(10)
        let openWith: [AppMenuItem] = apps.map { app in
            let name = FileManager.default.displayName(atPath: app.path).replacingOccurrences(of: ".app", with: "")
            return .item(app == preferred ? "star" : "app", app == preferred ? "\(name) (padrão)" : name) {
                ws.open([url], withApplicationAt: app, configuration: NSWorkspace.OpenConfiguration())
            }
        }
        // A file the Bot revised: open any other version of it.
        let versions = model.versions(of: f)
        let versionItems: [AppMenuItem] = versions.count < 2 ? [] : [.submenu("clock.arrow.circlepath", "Versões", versions.enumerated().map { i, v in
            .item(v.id == f.id ? "checkmark" : "doc", "Versão \(i + 1) · \(v.createdAt.formatted(date: .abbreviated, time: .shortened))") { model.open(v) }
        })]
        return [
            .item("eye", "Ver") { model.open(f) },
            .item("arrow.up.forward.app", "Abrir no app padrão") { model.openOutside(f) },
        ] + versionItems + [
            .submenu("square.on.square", "Abrir com", openWith.isEmpty ? [.item("questionmark.app", "Nenhum app abre este arquivo") {}] : openWith),
            .item("folder", "Mostrar no Finder") { ws.activateFileViewerSelecting([url]) },
            .divider,
            .item("doc.on.doc", "Copiar caminho") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(url.path, forType: .string) },
        ]
    }
}


// MARK: - A passage selected in a Bot's message

/// Selecting part of a Bot's message offers a small bar under it: Explicar, Perguntar sobre isso, or your own
/// question, each sent to the chat quoting the passage (Alex, 14/11). SwiftUI's selectable text doesn't say
/// what's selected nor where; its view does through accessibility (the selected text, its range and which line
/// a character is on), so the bar reads that after the mouse lets go and sits under the last selected line.
struct PickedPassage: Equatable {
    let text: String
    /// In the conversation's scroll area: the passage's horizontal centre, its first line's top, its last line's bottom.
    var centerX: CGFloat
    var top: CGFloat
    var bottom: CGFloat
}

/// Where the bar is on screen (window coordinates, top-left), so a click on it isn't read as a click in the chat.
final class PassageBarFrame { var rect: CGRect = .zero }

struct PassageWatcher: NSViewRepresentable {
    @Binding var picked: PickedPassage?
    let bar: PassageBarFrame

    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeNSView(context: Context) -> Anchor {
        let v = Anchor(); context.coordinator.anchor = v; context.coordinator.start()
        #if DEBUG
        context.coordinator.preview()
        #endif
        return v
    }
    func updateNSView(_ v: Anchor, context: Context) { context.coordinator.parent = self }
    static func dismantleNSView(_ v: Anchor, coordinator: Coordinator) { coordinator.stop() }

    /// Covers the chat, catches nothing: only a place to measure from (flipped, like SwiftUI).
    final class Anchor: NSView {
        override var isFlipped: Bool { true }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
    }

    @MainActor final class Coordinator {
        var parent: PassageWatcher
        weak var anchor: Anchor?
        weak var text: NSView?
        private var monitor: Any?
        private var downX: CGFloat?
        /// A one-line passage's centre, from where the drag began and ended, kept relative to its text view.
        private var offsetX: CGFloat?
        private var watching: [NSObjectProtocol] = []
        init(_ p: PassageWatcher) { parent = p }

        func start() {
            monitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseUp, .keyUp]) { [weak self] e in
                self?.handle(e); return e
            }
        }
        #if DEBUG
        /// Screens of the bar without a mouse: `-previewPassage "texto"` selects it in the chat once it's drawn.
        func preview() {
            guard let words = UserDefaults.standard.string(forKey: "previewPassage"), !words.isEmpty else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self] in
                guard let self, let root = self.anchor?.window?.contentView else { return }
                func find(_ v: NSView) -> NSView? {
                    if Self.isText(v), let all = v.accessibilityValue() as? String, all.contains(words) { return v }
                    for s in v.subviews.reversed() { if let f = find(s) { return f } }
                    return nil
                }
                guard let v = find(root), let all = v.accessibilityValue() as? String else { return }
                let r = (all as NSString).range(of: words)
                v.window?.makeFirstResponder(v)
                v.setAccessibilitySelectedTextRange(r)
                self.read(upX: nil)
            }
        }
        #endif
        func stop() {
            if let monitor { NSEvent.removeMonitor(monitor) }
            monitor = nil; unwatch()
        }

        private func handle(_ e: NSEvent) {
            guard let anchor, let window = anchor.window, e.window === window else { return }
            let p = e.locationInWindow
            if let content = window.contentView, parent.bar.rect.contains(CGPoint(x: p.x, y: content.bounds.height - p.y)) { return }
            switch e.type {
            case .leftMouseDown: downX = anchor.convert(p, from: nil).x
            // After SwiftUI has the selection (the next turn of the run loop).
            case .leftMouseUp: let upX = anchor.convert(p, from: nil).x; DispatchQueue.main.async { self.read(upX: upX) }
            // ⇧ with the arrows, ⌘A: the selection changed from the keyboard.
            case .keyUp where e.modifierFlags.contains(.shift) || e.modifierFlags.contains(.command): DispatchQueue.main.async { self.read(upX: nil) }
            default: break
            }
        }

        nonisolated private static func isText(_ v: NSView) -> Bool { String(describing: type(of: v)).contains("TextInteraction") }

        private func read(upX: CGFloat?) {
            guard let anchor, let window = anchor.window else { return }
            guard let v = window.firstResponder as? NSView, Self.isText(v),
                  let picked = v.accessibilitySelectedText()?.trimmingCharacters(in: .whitespacesAndNewlines), !picked.isEmpty,
                  anchor.bounds.intersects(anchor.convert(v.bounds, from: v)) else {
                text = nil; offsetX = nil; unwatch()
                if parent.picked != nil { parent.picked = nil }
                return
            }
            let frame = anchor.convert(v.bounds, from: v)
            if let upX, let downX, abs(upX - downX) > 2 { offsetX = (min(upX, downX) + max(upX, downX)) / 2 - frame.minX } else if upX != nil { offsetX = nil }
            text = v
            watch(v)
            parent.picked = measure(v, picked)
        }

        /// The selected lines from accessibility (which line each end is on), the line height from the view's.
        private func measure(_ v: NSView, _ picked: String) -> PickedPassage? {
            guard let anchor else { return nil }
            let frame = anchor.convert(v.bounds, from: v)
            let sel = v.accessibilitySelectedTextRange()
            let length = (v.accessibilityValue() as? String).map { ($0 as NSString).length } ?? NSMaxRange(sel)
            let lines = max(1, v.accessibilityLine(for: max(0, length - 1)) + 1)
            let first = max(0, v.accessibilityLine(for: sel.location))
            let last = max(first, v.accessibilityLine(for: max(sel.location, NSMaxRange(sel) - 1)))
            let line = frame.height / CGFloat(lines)
            let center = first == last ? offsetX.map { frame.minX + $0 } ?? frame.midX : frame.midX
            return PickedPassage(text: picked, centerX: center, top: frame.minY + CGFloat(first) * line, bottom: frame.minY + CGFloat(last + 1) * line)
        }

        /// The bar follows the passage while the chat scrolls or the window changes size; gone with its text.
        private func watch(_ v: NSView) {
            unwatch()
            let again: @Sendable (Notification) -> Void = { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, let v = self.text, v.window != nil, let old = self.parent.picked else { self?.parent.picked = nil; return }
                    if let now = self.measure(v, old.text), now != old { self.parent.picked = now }
                }
            }
            if let clip = v.enclosingScrollView?.contentView {
                clip.postsBoundsChangedNotifications = true
                watching.append(NotificationCenter.default.addObserver(forName: NSView.boundsDidChangeNotification, object: clip, queue: .main, using: again))
            }
            if let w = v.window { watching.append(NotificationCenter.default.addObserver(forName: NSWindow.didResizeNotification, object: w, queue: .main, using: again)) }
        }
        private func unwatch() { watching.forEach(NotificationCenter.default.removeObserver); watching = [] }
    }
}

/// The bar under a passage of a Bot's message: under its last line, centred on it, inside the chat; above it near
/// the composer. Pops in and out; following the passage as the chat scrolls doesn't animate.
struct PassageBar: ViewModifier {
    let conversationId: String
    let msgs: [Message]
    let enabled: Bool
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var passage: PickedPassage?
    @State private var draft = ""
    @State private var frame = PassageBarFrame()
    @State private var size: CGSize = .zero

    func body(content: Content) -> some View {
        content
            .overlay { if enabled { PassageWatcher(picked: $passage, bar: frame) } }
            .overlay(alignment: .topLeading) {
                GeometryReader { g in bar(in: g.size) }
                    .animation(SelectionBar.curve(reduce: reduceMotion), value: passage == nil)
            }
            .onChange(of: passage == nil) { if passage == nil { draft = ""; frame.rect = .zero } }
            .onChange(of: conversationId) { passage = nil }
    }

    @ViewBuilder private func bar(in area: CGSize) -> some View {
        if let passage, let message = model.message(holding: passage.text, in: msgs) {
            let gap: CGFloat = 8, edge: CGFloat = 12
            let below = passage.bottom + gap
            let y = below + size.height <= area.height - edge ? below : passage.top - gap - size.height
            let x = min(max(passage.centerX - size.width / 2, edge), max(edge, area.width - size.width - edge))
            let shown = passage.bottom > 0 && passage.top < area.height
            SelectionBar(kind: .message, phase: .idle, draft: $draft, onAction: { action in
                model.ask(about: passage.text, in: message, action)
                self.passage = nil
                NSApp.keyWindow?.makeFirstResponder(nil)   // the selection goes with the bar
            }, onClose: { self.passage = nil })
            .accentColors(model.accent(for: conversationId))
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame.rect = $0; size = $0.size }
            .offset(x: x, y: max(edge, y))
            .opacity(shown && size != .zero ? 1 : 0)
            .allowsHitTesting(shown)
            .transition(.pop(scale: 0.96, anchor: .top, reduce: reduceMotion))
        }
    }
}
