// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

// The conversation in lines on the iPhone (Ajustes › Aparência › Conversa, Alex 12/11): the same lines as the Mac's
// (BotKitUI's ChatLines.swift), with a face of 36. PhoneConversation and PhoneMessage pick these when the look is
// "Linhas"; touch and hold, double tap and the swipe to reply stay as in the bubbles.

enum PhoneLines {
    /// Whose line it is: "bot:<id>" or "user:<id>"; nil for notes that belong to nobody (the board's, routines, calls).
    static func author(_ m: Message) -> String? {
        if m.authorKind == "system" || m.isRoutineTrigger || m.isRoutineNotice || m.payload[snake: "call_end"] != nil { return nil }
        switch m.authorKind {
        case "bot": return m.authorBotId.map { "bot:\($0)" }
        case "user": return "user:\(m.authorUserId ?? "")"
        default: return nil
        }
    }
    /// The message as the rhythm sees it: its author, and whether it's a line of text or a block.
    static func beat(_ m: Message) -> ChatRhythm.Beat {
        ChatRhythm.Beat(author: author(m), block: !ChatRhythm.textKinds.contains(m.kind), at: m.createdAt)
    }
    /// The same author a moment ago, the same day: no face or name again.
    static func continues(_ prev: Message?, _ m: Message) -> Bool { ChatRhythm.continues(prev.map(beat), beat(m)) }
    /// The step above a message (ChatRhythm): 4 inside a group, 14 above a block, 22 for a new turn.
    static func step(_ prev: Message?, _ m: Message) -> ChatRhythm.Step? { ChatRhythm.step(prev.map(beat), beat(m)) }
    static func gap(_ prev: Message?, _ m: Message) -> CGFloat { LineRhythm.gap(step(prev, m)) }
}

/// One message as a line: face and name (the first of a group), time, your read marks, then its content.
struct PhoneLineRow<Content: View>: View {
    @Environment(AppModel.self) private var model
    let message: Message
    let header: Bool
    var read: Bool? = nil
    var openBot: ((Bot) -> Void)? = nil
    @ViewBuilder let content: Content

    var body: some View {
        if PhoneLines.author(message) == nil {
            content.padding(.leading, LineMetrics.column).frame(maxWidth: .infinity, alignment: .leading)
        } else {
            MessageLine(face: face, name: name, nameColor: bot.map { BotHue.inkColor(for: $0.avatarSeed) } ?? .text,
                        time: message.createdAt, read: read, header: header,
                        onName: bot.flatMap { b in openBot.map { open in { open(b) } } }) { content }
        }
    }

    private var bot: Bot? { message.authorKind == "bot" ? message.authorBotId.flatMap { model.bots[$0] } : nil }
    private var face: MessageLine<Content>.Face {
        if let bot { return .bot(name: bot.name, seed: bot.avatarSeed, photo: bot.avatarUrl) }
        if model.isColleague(message) { return .person(name: model.personName(message) ?? "", photo: model.personPhoto(message)) }
        return .person(name: AppModel.myName, photo: AppModel.myPhoto)
    }
    private var name: String {
        if let bot { return bot.name }
        if model.isColleague(message) { return model.personName(message) ?? "Alguém" }
        return AppModel.myName
    }
}

/// A text message's words in a line, and the files sent with it (yours); a Bot's shows the dots while it writes.
struct PhoneLineBody: View {
    @Environment(AppModel.self) private var model
    let message: Message
    var onReactions: () -> Void = {}

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            if message.authorKind == "user" {
                ForEach(model.attachments(for: message)) { f in
                    Group {
                        if ChatImage.shows(f) && f.storagePath != nil { ChatImage(file: f) }
                        else if ChatVideo.shows(f) && f.storagePath != nil { ChatVideo(file: f) }
                        else if ChatDocument.shows(f) && f.storagePath != nil { ChatDocument(file: f) }
                        else { FileCard(name: f.name, sizeBytes: f.sizeBytes, location: model.whereIs(f), version: model.version(of: f)) { model.preview(f) } }
                    }
                    if let words = model.transcript(of: f, in: message) {
                        Text(words).textStyle(.small).foregroundStyle(Color.textMuted).textSelection(.enabled)
                    }
                }
            }
            if message.authorKind == "bot" && message.status == "streaming" {
                BotThinking(seed: message.authorBotId.flatMap { model.bots[$0]?.avatarSeed } ?? "", phase: .typing)
                    .onAppear { Haptics.soft() }
            } else if !message.body.isEmpty {
                LineText(message.authorKind == "bot" ? .bot : .person, message.body,
                         quote: message.authorKind == "user" ? model.replyQuote(message) : nil,
                         onQuote: { model.jump(toQuotedBy: message) },
                         reactions: model.reactionGroups(on: message), onReactions: onReactions)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
