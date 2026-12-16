// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import AppIntents
import Foundation
import UniformTypeIdentifiers

// Actions for the Atalhos (Shortcuts) app, on the iPhone and the Mac (Pessoa1's item 13): ask a Bot
// and get its answer, send a task, run a skill, send a file, who's working, what waits for you, and
// pause or resume the routines. They work without opening the app: the account's session and key
// already on this device, straight to the database, like the app itself.

enum IntentData {
    struct Problem: LocalizedError { let errorDescription: String? }
    /// The store, signed in as you, with this device's key for what's sealed.
    static func store() throws -> SupabaseStore {
        guard let s = SupabaseStore.fromConfig() else { throw Problem(errorDescription: "O Bots não está configurado neste aparelho.") }
        if E2E.current == nil { E2E.current = E2EKeyStore.load() }
        return s
    }
    static func snapshot() async throws -> (SupabaseStore, Snapshot) {
        let s = try store()
        do { return (s, try await s.snapshot()) }
        catch { throw Problem(errorDescription: "Não deu para falar com o Bots agora. Abra o app uma vez e tente de novo.") }
    }
    /// Where an action goes: the chat you picked, or (none picked, like Grok's "Send Message" on the
    /// Action Button) your main Bot's own chat.
    static func target(_ chat: ChatEntity?) async throws -> ChatEntity {
        if let chat { return chat }
        let (store, s) = try await snapshot()
        let visible = s.bots.filter { !$0.hidden }
        let main = try await store.primaryBotId().flatMap { id in visible.first { $0.id == id } } ?? visible.sorted { $0.createdAt < $1.createdAt }.first
        guard let main, let c = s.conversations.first(where: { $0.kind == "direct" && $0.botIds == [main.id] }) else {
            throw Problem(errorDescription: "Escolha para qual Bot mandar.")
        }
        return ChatEntity(id: c.id, name: main.name)
    }
    /// A file from Atalhos, as an attachment of that chat (on the Mac, copied into the Bot's folder).
    static func attach(_ file: IntentFile, to chat: ChatEntity, store: SupabaseStore) async throws -> Attachment {
        let name = file.filename.isEmpty ? "tela.png" : file.filename
        let dir = FileManager.default.temporaryDirectory.appending(path: "Atalhos/\(UUID().uuidString.prefix(8))")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appending(path: name)
        try file.data.write(to: url)
        let (_, s) = try await snapshot()
        let botId = s.conversations.first { $0.id == chat.id }?.botIds.first
        #if os(macOS)
        let imported = try await MainActor.run { try AppModel.importIntoWorkspace(url) }
        let id = try await store.registerFile(name: name, localPath: imported.absolute, sizeBytes: imported.size, mime: imported.mime, botId: botId, conversationId: chat.id)
        return Attachment(fileId: id, name: name, path: imported.relative, mime: imported.mime)
        #else
        return try await store.upload(fileAt: url, botId: botId, conversationId: chat.id)
        #endif
    }
    static func ago(_ d: Date?) -> String {
        guard let d else { return "" }
        let m = max(0, Int(Date().timeIntervalSince(d) / 60))
        return m < 1 ? "agora" : m < 60 ? "há \(m) min" : "há \(m / 60) h \(m % 60) min"
    }
}

/// A Bot's chat or a team's, to send to.
struct ChatEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Bot ou equipe"
    static let defaultQuery = ChatQuery()
    let id: String
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}
struct ChatQuery: EntityQuery {
    private func all() async throws -> [ChatEntity] {
        let (_, s) = try await IntentData.snapshot()
        let bots = Dictionary(s.bots.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let direct = s.conversations.filter { $0.kind == "direct" }.compactMap { c -> ChatEntity? in
            guard let b = c.botIds.first.flatMap({ bots[$0] }), !b.hidden else { return nil }
            return ChatEntity(id: c.id, name: b.name)
        }
        let teams = s.conversations.filter { $0.kind == "group" && !$0.isFolder }.map { c in
            ChatEntity(id: c.id, name: c.title?.isEmpty == false ? c.title! : c.botIds.compactMap { bots[$0]?.name }.joined(separator: ", "))
        }
        return (direct.sorted { $0.name < $1.name }) + teams.sorted { $0.name < $1.name }
    }
    func entities(for identifiers: [String]) async throws -> [ChatEntity] { try await all().filter { identifiers.contains($0.id) } }
    func suggestedEntities() async throws -> [ChatEntity] { try await all() }
}

/// "Perguntar a um Bot": sends what you wrote and, if you want, waits for the answer (up to 2 minutes).
struct AskBotIntent: AppIntent {
    static let title: LocalizedStringResource = "Perguntar a um Bot"
    static let description = IntentDescription("Manda uma mensagem a um Bot (ou equipe) e devolve a resposta.")
    /// None: your main Bot.
    @Parameter(title: "Para") var chat: ChatEntity?
    @Parameter(title: "Mensagem", requestValueDialog: "O que dizer?") var text: String
    @Parameter(title: "Esperar a resposta", default: true) var wait: Bool
    static var parameterSummary: some ParameterSummary { Summary("Perguntar a \(\.$chat): \(\.$text)") { \.$wait } }

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let store = try IntentData.store()
        let chat = try await IntentData.target(chat)
        let sentAt = Date().addingTimeInterval(-1)
        try await store.send(conversationId: chat.id, body: text, clientId: UUID().uuidString, attachments: [], replyTo: nil)
        guard wait else { return .result(value: "", dialog: "Enviado para \(chat.name).") }
        for _ in 0..<40 {
            try await Task.sleep(for: .seconds(3))
            let said = try await store.botMessages(conversationId: chat.id, after: sentAt).filter { $0.kind == "text" && $0.status == "done" && !$0.body.isEmpty }
            if !said.isEmpty {
                let answer = said.map(\.body).joined(separator: "\n\n")
                return .result(value: answer, dialog: "\(answer)")
            }
        }
        return .result(value: "", dialog: "Enviado. \(chat.name) ainda está trabalhando; a resposta chega no app.")
    }
}

/// "Mandar tarefa": a task for a Bot or a team, without waiting.
struct SendTaskIntent: AppIntent {
    static let title: LocalizedStringResource = "Mandar tarefa"
    static let description = IntentDescription("Passa uma tarefa para um Bot ou equipe; o resultado chega no app.")
    @Parameter(title: "Para") var chat: ChatEntity
    @Parameter(title: "Tarefa") var task: String
    static var parameterSummary: some ParameterSummary { Summary("Mandar \(\.$task) para \(\.$chat)") }
    func perform() async throws -> some IntentResult & ProvidesDialog {
        try await IntentData.store().send(conversationId: chat.id, body: task, clientId: UUID().uuidString, attachments: [], replyTo: nil)
        return .result(dialog: "Tarefa enviada para \(chat.name).")
    }
}

/// "Rodar habilidade": the same as writing /habilidade to the Bot.
struct RunSkillIntent: AppIntent {
    static let title: LocalizedStringResource = "Rodar habilidade"
    static let description = IntentDescription("Pede a um Bot que use uma das habilidades dele, como escrever /nome no chat.")
    @Parameter(title: "Bot") var chat: ChatEntity
    @Parameter(title: "Habilidade") var skill: String
    @Parameter(title: "Detalhes", default: "") var details: String
    static var parameterSummary: some ParameterSummary { Summary("Rodar \(\.$skill) em \(\.$chat)") { \.$details } }
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let (store, s) = try await IntentData.snapshot()
        let wanted = skill.trimmingCharacters(in: .whitespaces).lowercased().replacingOccurrences(of: "/", with: "")
        let slug = (s.skills ?? []).first { $0.slug.lowercased() == wanted || $0.name.lowercased() == wanted }?.slug ?? wanted
        let body = "/\(slug)" + (details.isEmpty ? "" : " \(details)")
        try await store.send(conversationId: chat.id, body: body, clientId: UUID().uuidString, attachments: [], replyTo: nil)
        return .result(dialog: "Pedi para \(chat.name) rodar /\(slug).")
    }
}

/// "Mandar arquivo para um Bot" (also from the share sheet, through Atalhos).
struct SendFileIntent: AppIntent {
    static let title: LocalizedStringResource = "Mandar arquivo para um Bot"
    static let description = IntentDescription("Manda um arquivo (e uma mensagem, se quiser) para um Bot ou equipe.")
    @Parameter(title: "Para") var chat: ChatEntity
    @Parameter(title: "Arquivo") var file: IntentFile
    @Parameter(title: "Mensagem", default: "") var text: String
    static var parameterSummary: some ParameterSummary { Summary("Mandar \(\.$file) para \(\.$chat)") { \.$text } }
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let store = try IntentData.store()
        let attachment = try await IntentData.attach(file, to: chat, store: store)
        try await store.send(conversationId: chat.id, body: text, clientId: UUID().uuidString, attachments: [attachment], replyTo: nil)
        return .result(dialog: "\(file.filename) enviado para \(chat.name).")
    }
}

/// "Perguntar sobre a tela", like Grok Bot's (Alex, 30/10): the atalho "Perguntar sobre a tela" (Capturar Tela,
/// Ditar Texto, this) on the Action Button. It stays in the app you're in: the Bot sees the print, answers in one or
/// two lines, and the answer shows over that app. Without an answer in 45 s it comes as a notification, as usual.
struct AskAboutScreenIntent: AppIntent {
    static let title: LocalizedStringResource = "Perguntar sobre a tela"
    static let description = IntentDescription("Manda um print da tela e a sua pergunta para um Bot e mostra a resposta curta por cima do app em que você está.")
    @Parameter(title: "Print", supportedContentTypes: [.image]) var screenshot: IntentFile
    @Parameter(title: "Pergunta", requestValueDialog: "O que você quer saber?") var question: String
    /// None: your main Bot.
    @Parameter(title: "Para") var chat: ChatEntity?
    static var parameterSummary: some ParameterSummary { Summary("Perguntar sobre \(\.$screenshot): \(\.$question)") { \.$chat } }

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let store = try IntentData.store()
        let chat = try await IntentData.target(chat)
        let attachment = try await IntentData.attach(screenshot, to: chat, store: store)
        let sentAt = Date().addingTimeInterval(-1)
        try await store.sendAboutScreen(conversationId: chat.id, body: question, attachment: attachment)
        for _ in 0..<15 {
            try await Task.sleep(for: .seconds(3))
            let said = try await store.botMessages(conversationId: chat.id, after: sentAt).filter { $0.kind == "text" && $0.status == "done" && !$0.body.isEmpty }
            if !said.isEmpty {
                let answer = said.map(\.body).joined(separator: "\n\n")
                return .result(value: answer, dialog: "\(answer)")
            }
        }
        return .result(value: "", dialog: "\(chat.name) ainda está vendo. A resposta chega numa notificação.")
    }
}

/// "Quem está trabalhando": each Bot at work, where and for how long.
struct WhoIsWorkingIntent: AppIntent {
    static let title: LocalizedStringResource = "Quem está trabalhando"
    static let description = IntentDescription("Diz quais Bots estão trabalhando agora, e há quanto tempo.")
    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let (_, s) = try await IntentData.snapshot()
        let bots = Dictionary(s.bots.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        let titles = Dictionary(s.conversations.map { ($0.id, $0.kind == "group" ? $0.title : nil) }, uniquingKeysWith: { a, _ in a })
        let lines = s.runs.filter { ["running", "queued", "waiting_user"].contains($0.status) }.compactMap { r -> String? in
            guard let name = bots[r.botId] else { return nil }
            let state = r.status == "queued" ? "na fila" : r.status == "waiting_user" ? "esperando você" : "trabalhando \(IntentData.ago(r.startedAt ?? r.createdAt))"
            let place = titles[r.conversationId].flatMap { $0 }.map { " (em \($0))" } ?? ""
            return "\(name): \(state)\(place)"
        }
        let text = lines.isEmpty ? "Nenhum Bot está trabalhando agora." : lines.joined(separator: "\n")
        return .result(value: text, dialog: "\(text)")
    }
}

/// "O que está esperando por mim": approvals and questions still open.
struct PendingIntent: AppIntent {
    static let title: LocalizedStringResource = "Ver pendências"
    static let description = IntentDescription("Os pedidos de aprovação e as perguntas dos Bots que esperam por você.")
    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let (_, s) = try await IntentData.snapshot()
        let bots = Dictionary(s.bots.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        let asks = s.approvals.filter { $0.status == "pending" }.map { "\(bots[$0.botId] ?? "Um Bot") pede: \($0.summary)" }
        let questions = s.questions.filter { $0.status == "open" }.map { "\(bots[$0.botId] ?? "Um Bot") pergunta: \($0.prompt)" + ($0.options.isEmpty ? "" : " (\($0.options.joined(separator: " / ")))") }
        let all = asks + questions
        let text = all.isEmpty ? "Nada esperando por você." : all.joined(separator: "\n")
        return .result(value: text, dialog: "\(text)")
    }
}

/// "Pausar rotinas" / "Retomar rotinas": the ones that were on go off, and come back on (only those).
struct PauseRoutinesIntent: AppIntent {
    static let title: LocalizedStringResource = "Pausar rotinas"
    static let description = IntentDescription("Desliga as rotinas ligadas dos seus Bots; Retomar rotinas liga de volta as mesmas.")
    static let pausedKey = "intentPausedRoutines"
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let (store, s) = try await IntentData.snapshot()
        let on = (s.routines ?? []).filter(\.enabled)
        for r in on { try await store.setRoutineEnabled(id: r.id, enabled: false) }
        let before = UserDefaults.standard.stringArray(forKey: Self.pausedKey) ?? []
        UserDefaults.standard.set(Array(Set(before + on.map(\.id))), forKey: Self.pausedKey)
        return .result(dialog: on.isEmpty ? "Nenhuma rotina estava ligada." : "\(on.count) \(on.count == 1 ? "rotina pausada" : "rotinas pausadas").")
    }
}
struct ResumeRoutinesIntent: AppIntent {
    static let title: LocalizedStringResource = "Retomar rotinas"
    static let description = IntentDescription("Liga de volta as rotinas que Pausar rotinas desligou.")
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let (store, s) = try await IntentData.snapshot()
        let paused = Set(UserDefaults.standard.stringArray(forKey: PauseRoutinesIntent.pausedKey) ?? [])
        let back = (s.routines ?? []).filter { paused.contains($0.id) && !$0.enabled }
        for r in back { try await store.setRoutineEnabled(id: r.id, enabled: true) }
        UserDefaults.standard.removeObject(forKey: PauseRoutinesIntent.pausedKey)
        return .result(dialog: back.isEmpty ? "Nenhuma rotina para retomar." : "\(back.count) \(back.count == 1 ? "rotina retomada" : "rotinas retomadas").")
    }
}

/// "Mandar mensagem" (Grok's "Send Message"): what you say goes to a Bot (your main Bot when you
/// don't pick one), without waiting; the answer comes in the app.
struct SendMessageIntent: AppIntent {
    static let title: LocalizedStringResource = "Mandar mensagem"
    static let description = IntentDescription("Manda uma mensagem a um Bot (o principal, se você não escolher) sem abrir o app.")
    @Parameter(title: "Para") var chat: ChatEntity?
    @Parameter(title: "Mensagem", requestValueDialog: "O que dizer?") var text: String
    static var parameterSummary: some ParameterSummary { Summary("Mandar \(\.$text) para \(\.$chat)") }
    func perform() async throws -> some IntentResult & ProvidesDialog {
        let chat = try await IntentData.target(chat)
        try await IntentData.store().send(conversationId: chat.id, body: text, clientId: UUID().uuidString, attachments: [], replyTo: nil)
        return .result(dialog: "Enviado para \(chat.name).")
    }
}

/// "Seus Bots" (Grok's "List Bots"): their names, the main one first, with what each does.
struct ListBotsIntent: AppIntent {
    static let title: LocalizedStringResource = "Seus Bots"
    static let description = IntentDescription("Diz quais Bots você tem e o que cada um faz.")
    func perform() async throws -> some IntentResult & ReturnsValue<[String]> & ProvidesDialog {
        let (store, s) = try await IntentData.snapshot()
        let main = try? await store.primaryBotId()
        let bots = s.bots.filter { !$0.hidden }.sorted { ($0.id == main ? 0 : 1, $0.name) < ($1.id == main ? 0 : 1, $1.name) }
        guard !bots.isEmpty else { return .result(value: [], dialog: "Você ainda não tem Bots.") }
        let names = bots.map(\.name)
        let list = names.count == 1 ? names[0] : names.dropLast().joined(separator: ", ") + " e " + names.last!
        return .result(value: bots.map { b in b.label.map { "\(b.name) (\($0))" } ?? b.name },
                       dialog: "Você tem \(bots.count) \(bots.count == 1 ? "Bot" : "Bots"): \(list).")
    }
}

/// "Ligar para o Bot" (Grok's "Start Voice Chat"): the app opens already on a call with the Bot
/// (your main Bot when you don't pick one).
struct CallBotIntent: AppIntent {
    static let title: LocalizedStringResource = "Ligar para o Bot"
    static let description = IntentDescription("Abre o Bots já em ligação com o Bot.")
    static let openAppWhenRun = true
    @Parameter(title: "Bot") var chat: ChatEntity?
    func perform() async throws -> some IntentResult & OpensIntent {
        var link = URLComponents(string: "bots-app://ligar")!
        if let chat { link.queryItems = [URLQueryItem(name: "conversa", value: chat.id)] }
        return .result(opensIntent: OpenURLIntent(link.url!))
    }
}
