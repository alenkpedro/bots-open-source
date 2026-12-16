// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

// The conversation in lines on the Mac (Ajustes › Aparência › Conversa, Alex 12/11): each message a line with its
// author's face and name, cards in the text's column. MessageList and MessageRow pick this when the look is "Linhas";
// "Bolhas" keeps their bubbles as they were. The pieces themselves are BotKitUI's (ChatLines.swift).

extension MessageRow {
    /// Whose line it is: "bot:<id>" or "user:<id>" (the owner's id is empty); nil for notes that belong to nobody
    /// (the board's notes, routines, calls), which sit in the text's column without a face.
    static func lineAuthor(_ m: Message) -> String? {
        if m.authorKind == "system" || m.isRoutineTrigger || m.isRoutineNotice || m.payload[snake: "call_end"] != nil { return nil }
        switch m.authorKind {
        case "bot": return m.authorBotId.map { "bot:\($0)" }
        case "user": return "user:\(m.authorUserId ?? "")"
        default: return nil
        }
    }
    /// The message as the rhythm sees it: its author, and whether it's a line of text or a block.
    static func beat(_ m: Message) -> ChatRhythm.Beat {
        ChatRhythm.Beat(author: lineAuthor(m), block: !ChatRhythm.textKinds.contains(m.kind), at: m.createdAt)
    }
    /// The same author a moment ago, the same day: no face or name again.
    static func lineContinues(_ prev: Message?, _ m: Message) -> Bool { ChatRhythm.continues(prev.map(beat), beat(m)) }
    /// The step above a message (ChatRhythm): 4 inside a group, 14 above a block, 22 for a new turn.
    static func rhythm(_ prev: Message?, _ m: Message) -> ChatRhythm.Step? { ChatRhythm.step(prev.map(beat), beat(m)) }
    static func lineGap(_ prev: Message?, _ m: Message) -> CGFloat { LineRhythm.gap(rhythm(prev, m)) }
}

/// One message as a line: the face and the name (the first of a group), the time, your read marks, and the message's
/// own content in the text's column; under the pointer, a soft ground and the actions on the right.
struct LineMessageRow<Content: View>: View {
    @Environment(AppModel.self) private var model
    let message: Message
    let header: Bool
    var read: Bool? = nil
    var onReply: ((Message) -> Void)? = nil
    @ViewBuilder let content: Content
    @State private var picking = false

    var body: some View {
        if MessageRow.lineAuthor(message) == nil {
            content.padding(.leading, LineMetrics.column).frame(maxWidth: .infinity, alignment: .leading)
        } else {
            MessageLine(face: face, name: name, nameColor: nameColor, time: message.createdAt, read: read, header: header,
                        actions: hasActions ? AnyView(MessageActions(message: message, onReply: onReply, picking: $picking, react: message.authorKind == "bot")) : nil,
                        keepActions: picking, onName: openBot) { content }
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
    private var nameColor: Color { bot.map { BotHue.inkColor(for: $0.avatarSeed) } ?? .text }
    /// The name opens that Bot's own chat, from anywhere but that chat.
    private var openBot: (() -> Void)? {
        guard let bot, let c = model.directConversation(of: bot.id), c.id != message.conversationId else { return nil }
        return { model.selectedConversationId = c.id }
    }
    /// Text, voice and files: react, reply, copy and more (cards carry their own buttons).
    private var hasActions: Bool { ["text", "voice", "file"].contains(message.kind) && message.status != "streaming" }
}

/// A text message's words in a line: a Bot's in markdown (while it writes, the dots), yours as written with what it
/// replies to, and everyone's reactions under it; then the files sent with it.
struct LineMessageBody: View {
    @Environment(AppModel.self) private var model
    let message: Message
    var onReply: ((Message) -> Void)? = nil
    var inThread = false
    /// The Bot's acknowledgement on your message (it took a while to answer), with the reactions.
    var botReaction: (emoji: String, by: String)? = nil

    var body: some View {
        let files = model.attachments(for: message)
        VStack(alignment: .leading, spacing: Space.xs) {
            if !message.body.isEmpty || files.isEmpty {
                if message.authorKind == "bot" && message.status == "streaming" {
                    BotThinking(seed: message.authorBotId.flatMap { model.bots[$0]?.avatarSeed } ?? "", phase: .typing)
                } else {
                    LineText(message.authorKind == "bot" ? .bot : .person, message.body,
                             quote: message.authorKind == "user" ? model.replyQuote(message) : nil,
                             onQuote: { model.jump(toQuotedBy: message) },
                             reactions: reactions, onToggleReaction: { model.toggleReaction(message, $0) })
                }
            }
            ForEach(files) { f in
                Group {
                    if ChatImage.shows(f) && FileManager.default.fileExists(atPath: f.localPath) { ChatImage(file: f) }
                    else if ChatVideo.shows(f) && FileManager.default.fileExists(atPath: f.localPath) { ChatVideo(file: f) }
                    else if ChatDocument.shows(f) && FileManager.default.fileExists(atPath: f.localPath) { ChatDocument(file: f).appMenu(id: "file-\(f.id)") { FileActions.menu(f, model: model) } }
                    else { FileCard(name: f.name, sizeBytes: f.sizeBytes, missing: !FileManager.default.fileExists(atPath: f.localPath), version: model.version(of: f)) { model.open(f) }.appMenu(id: "file-\(f.id)") { FileActions.menu(f, model: model) } }
                }
                if let words = model.transcript(of: f, in: message) {
                    Text(words).textStyle(.small).foregroundStyle(Color.textMuted).textSelection(.enabled).frame(maxWidth: 420, alignment: .leading)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .appMenu(id: message.id) { model.messageMenu(message, onReply: onReply, reactions: message.authorKind == "bot", inThread: inThread) }
        .accessibilityActions {
            if message.authorKind == "bot" {
                Button(model.speakingMessageId == message.id ? "Parar leitura" : "Ler em voz alta") { model.speak(message) }
                if message.status != "streaming" && !message.body.isEmpty { Button("Copiar resposta") { Platform.copy(message.body) } }
            }
        }
    }

    /// Everyone's reactions; the Bot's acknowledgement on yours joins them.
    private var reactions: [(emoji: String, names: [String])] {
        var all = model.reactionGroups(on: message)
        if let botReaction, !all.contains(where: { $0.emoji == botReaction.emoji && $0.names.contains(botReaction.by) }) {
            all.append((botReaction.emoji, [botReaction.by]))
        }
        return all
    }
}
