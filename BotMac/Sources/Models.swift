// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import BotKitUI

// Rows as botd / Supabase send them (snake_case columns of replica/schema.sql).

enum JSONValue: Codable, Hashable {
    case string(String), number(Double), bool(Bool), array([JSONValue]), object([String: JSONValue]), null

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let s): try c.encode(s)
        case .number(let n): try c.encode(n)
        case .bool(let b): try c.encode(b)
        case .array(let a): try c.encode(a)
        case .object(let o): try c.encode(o)
        case .null: try c.encodeNil()
        }
    }
    var string: String? { if case .string(let s) = self { s } else { nil } }
    var int: Int? { if case .number(let n) = self { Int(n) } else { nil } }
    var bool: Bool? { if case .bool(let b) = self { b } else { nil } }
    var strings: [String] { if case .array(let a) = self { a.compactMap(\.string) } else { [] } }
    var object: [String: JSONValue]? { if case .object(let o) = self { o } else { nil } }
    /// A list of objects' "name" (a draft card's files).
    var names: [String] { if case .array(let a) = self { a.compactMap { $0.object?["name"]?.string } } else { [] } }
}

extension Dictionary where Key == String, Value == JSONValue {
    /// Payload keys arrive in snake_case from botd/Postgres; accept either spelling.
    subscript(snake key: String) -> JSONValue? {
        if let v = self[key] { return v }
        let camel = key.split(separator: "_").enumerated().map { $0.offset == 0 ? String($0.element) : $0.element.capitalized }.joined()
        return self[camel]
    }
}

struct Bot: Codable, Identifiable, Hashable {
    let id: String
    var name: String
    var label: String?
    var description: String
    var avatarSeed: String
    var avatarUrl: String?          // a photo, as a small data URL
    var model: String?
    var pinned: Bool
    var hidden: Bool
    var createdAt: Date
    /// Paused (migration 40): what it's doing finishes, and its queue waits until you resume it.
    var paused: Bool? = nil
    /// Whose Bot it is: someone else's when it's in a group with colleagues you joined (migration 49).
    var userId: String? = nil
    /// What you pinned on top of its Biblioteca, newest first: "f:<file id>" or "l:<url>" (migration 61).
    var libraryPins: [String]? = nil
}

struct Conversation: Codable, Identifiable, Hashable {
    let id: String
    var kind: String
    var title: String?
    var botIds: [String]
    var lastMessageAt: Date?
    var lastReadAt: Date?
    var draft: String
    var createdAt: Date
    /// Fixada no topo da lista (migration 0018).
    var pinned: Bool? = nil
    /// A team (migration 0031): its leader answers what names nobody; each member has a role.
    var leaderBotId: String? = nil
    var team: TeamInfo? = nil
    /// Whose conversation it is: someone else's when it's a group with colleagues you joined (migration 49).
    var userId: String? = nil
    /// Groups and teams are one thing, "Equipe" (Alex, 20/10): every group of Bots that isn't a
    /// folder, with a board and notes. A leader is optional and coordinates; a message that names
    /// nobody reaches whoever it concerns (botd's quick read), leader or not.
    var isTeam: Bool { kind == "group" && team?.folder != true }
    /// A team with a leader: in the list it holds its members (their own chats live inside it).
    var isLed: Bool { isTeam && leaderBotId != nil }
    var isFolder: Bool { kind == "group" && team?.folder == true }
    /// What keeps Bots and tables inside it in the list: a team or a folder.
    var isContainer: Bool { isLed || isFolder }
}

struct TeamInfo: Codable, Hashable {
    var roles: [String: String]? = nil
    var about: String? = nil
    /// The group's rules, set by you; every Bot in it follows them (also in plain groups).
    var rules: String? = nil
    /// A folder (Edição de Vídeo, DEV, Casa): a world of its own that keeps Bots, not a chat.
    /// Groups of its Bots are its work tables; its Bots only see each other (and the main Bot).
    var folder: Bool? = nil
    /// A folder is shown as a server (Alex, 12/11): one letter or emoji and its colour (an index into BotHue). About is
    /// the project's context, read by each of its Bots (botd team.ts serverPrompt).
    var icon: String? = nil
    var hue: Int? = nil
    /// The server's photo in place of the letter or emoji: a small picture as a data URL, like a Bot's (13/11).
    var photo: String? = nil
}

/// A team's knowledge base (kind "note") and task board (kind "task").
struct TeamItem: Codable, Identifiable, Hashable {
    let id: String
    var conversationId: String
    var kind: String                 // note | task
    var title: String
    var body: String
    var status: String               // todo | doing | done
    var assigneeBotId: String?
    var authorBotId: String?
    var position: Double
    var createdAt: Date
    var updatedAt: Date? = nil
}

/// A living page (pages, migration 47): the current version. html is nil while only the list was read
/// (the page's text comes when it's shown); changed lists the blocks (data-b) the Bot's last update touched.
struct Page: Codable, Identifiable, Hashable {
    let id: String
    var conversationId: String
    var botId: String?
    var title: String
    var html: String? = nil
    var note: String? = nil
    var version: Int
    var changed: [String] = []
    var updatedByKind: String = "bot"
    var updatedByBotId: String? = nil
    var routineId: String? = nil
    var createdAt: Date
    var updatedAt: Date
}

/// One saved version of a page (page_versions, written by the database's trigger).
struct PageVersionRow: Codable, Identifiable, Hashable {
    let id: String
    var pageId: String
    var version: Int
    var title: String
    var html: String
    var note: String
    var authorKind: String
    var authorBotId: String?
    var createdAt: Date
}

struct Message: Codable, Identifiable, Hashable {
    let id: String
    var conversationId: String
    var authorKind: String          // user | bot | system
    var authorBotId: String?
    var kind: String                // text | file | question | approval | status | connector_card
    var body: String
    var payload: [String: JSONValue]
    var status: String              // pending | streaming | done | error
    var clientId: String?
    var createdAt: Date
    /// In a thread: the message it hangs from (it doesn't show in the main conversation).
    var threadParentId: String? = nil
    /// In a group with colleagues: the person who wrote it, when it isn't the group's owner (migration 49).
    var authorUserId: String? = nil
}

struct Question: Codable, Identifiable, Hashable {
    let id: String
    var messageId: String
    var botId: String
    var prompt: String
    var options: [String]
    var allowCustom: Bool
    var answer: String?
    var status: String              // open | answered | dismissed
}

struct Approval: Codable, Identifiable, Hashable {
    let id: String
    var messageId: String
    var botId: String
    var kind: String
    var summary: String
    var payload: [String: JSONValue]
    var status: String              // pending | approved | rejected | expired
    /// In a group with colleagues: only the owner decides it (his Mac, his accounts); else who asked may.
    var ownerOnly: Bool? = nil
    var decidedAt: Date? = nil
}

struct Run: Codable, Identifiable, Hashable {
    let id: String
    var botId: String
    var conversationId: String
    var model: String
    var status: String              // queued | running | waiting_user | done | error | cancelled
    var createdAt: Date
    var startedAt: Date? = nil
    /// A new Bot's first run (it introduces itself).
    var intro: Bool? = nil
    // For the export's diagnosis.
    var engine: String? = nil
    var error: String? = nil
    var finishedAt: Date? = nil
    var triggerMessageId: String? = nil
    /// Started by a routine (its name says what's waiting in the queue).
    var routineId: String? = nil
}

struct FileRow: Codable, Identifiable, Hashable {
    let id: String
    var botId: String?
    var conversationId: String?
    var messageId: String?
    var origin: String? = nil      // bot_output | user_upload
    var name: String
    var mime: String
    var sizeBytes: Int
    var localPath: String
    var createdAt: Date
    /// The copy in Supabase Storage (sent from the iPhone, or a Bot's file botd mirrored): what the iPhone opens.
    var storagePath: String? = nil

    /// A voice message's recording (VoiceRecorder names them "Mensagem de voz …"): it lives in its chat, not in the
    /// Biblioteca, the files pages or the recent files (Alex, 14/11).
    var isVoiceMessage: Bool {
        let audio = mime.hasPrefix("audio/") || ["m4a", "aac", "caf", "wav", "mp3", "ogg", "opus"].contains((name as NSString).pathExtension.lowercased())
        return audio && (name as NSString).lastPathComponent.hasPrefix("Mensagem de voz")
    }
}

struct Memory: Codable, Identifiable, Hashable {
    let id: String
    var botId: String
    var kind: String        // preference | fact | summary
    var text: String
    var createdAt: Date
}

struct Reaction: Codable, Identifiable, Hashable {
    let id: String
    var messageId: String
    var byKind: String      // user | bot
    var byBotId: String?
    var emoji: String
}

/// Something a Bot does on a schedule (S08). Created by the Bot from the chat; paused, tested
/// or deleted in the app.
/// A skill a Bot saved from a task: "/slug" in the composer runs it again.
struct Skill: Codable, Identifiable, Hashable {
    let id: String
    var name: String
    var slug: String
    var whenToUse: String
    var instructions: String
    var status: String
    var botId: String?
    var createdAt: Date
    /// Came with a connector (and goes away with it).
    var connectorId: String? = nil
}

struct Routine: Codable, Identifiable, Hashable {
    let id: String
    var botId: String
    var name: String
    var cron: String            // 5 fields, read in `timezone`
    var timezone: String
    var instructions: String
    var enabled: Bool
    var nextRunAt: Date?
    var lastRunAt: Date?
    var createdAt: Date
    /// "schedule" (cron) or "github" (a webhook wakes it).
    var trigger: String? = nil
    var triggerConfig: [String: JSONValue]? = nil
    var hookSecret: String? = nil
    var isGitHub: Bool { trigger == "github" }
    var isSlack: Bool { trigger == "slack" }
    /// Woken by an e-mail: a Gmail search botd checks every two minutes.
    var isEmail: Bool { trigger == "email" }
    var emailWhen: String { "Quando chegar um e-mail: \(triggerConfig?["query"]?.string ?? "")" }
    /// Woken by the calendar (N minutes before each meeting), a new file in a Drive folder or a
    /// Notion page that changed: botd looks every so often, like for e-mail.
    var isCalendar: Bool { trigger == "calendar" }
    var isDrive: Bool { trigger == "drive" }
    var isNotion: Bool { trigger == "notion" }
    /// The "Quando" of a routine botd watches for (e-mail, agenda, Drive, Notion); nil for the others.
    var watchWhen: String? {
        let c = triggerConfig
        switch trigger {
        case "email": return emailWhen
        case "calendar":
            let what = c?["with_guests"]?.bool == true ? "reunião" : "evento"
            let word = c?["query"]?.string.flatMap { $0.isEmpty ? nil : " com “\($0)”" } ?? ""
            return "\(c?["minutes_before"]?.int ?? 15) min antes de cada \(what)\(word)"
        case "drive": return "Arquivo novo em Drive › \(c?["folder_name"]?.string ?? c?["folder"]?.string ?? "pasta")"
        case "notion": return "Quando mudar no Notion: \(c?["title"]?.string ?? c?["page"]?.string ?? "página")"
        case "message": return messageWhen
        default: return nil
        }
    }
    /// How often botd looks, for the card.
    var watchNote: String? {
        switch trigger {
        case "email": return "O Gmail é conferido a cada 2 minutos; cada e-mail novo que bate com a busca roda a rotina uma vez."
        case "calendar": return "A Agenda do Google é conferida a cada minuto; cada reunião roda a rotina uma vez, antes de começar."
        case "drive": return "A pasta é conferida a cada 2 minutos; cada arquivo novo roda a rotina uma vez (os que já estavam lá não contam)."
        case "notion": return "A página é conferida a cada 5 minutos; quando ela muda, a rotina roda uma vez."
        case "message": return "Roda na hora em que a mensagem chega (WhatsApp conectado), com o Mac ligado. Mensagens seguidas e várias pessoas vão juntas, e o que não precisa do Bot, como um obrigado, fica de fora. No máximo \(triggerConfig?["per_hour"]?.int ?? 120) vezes por hora."
        default: return nil
        }
    }
    var watchSymbol: String {
        switch trigger { case "calendar": "calendar"; case "drive": "folder"; case "notion": "doc.text"; case "message": "message"; default: "envelope" }
    }
    /// Woken by a WhatsApp message the moment it arrives: "Quando chegar mensagem do Pessoa1 Exemplo com “boleto”".
    var messageWhen: String {
        let c = triggerConfig
        let network = c?["network"]?.string ?? "WhatsApp"
        let chat = c?["chat_name"]?.string.flatMap { $0.isEmpty ? nil : " em \($0)" }
            ?? (c?["chat"] != nil ? " na conversa escolhida" : c?["groups"]?.bool == true ? "" : " (fora dos grupos)")
        let from = c?["from"]?.string.flatMap { $0.isEmpty ? nil : " de \($0)" } ?? ""
        let words = (c?["keywords"]?.strings ?? []).map { "“\($0)”" }.joined(separator: ", ")
        return "Quando chegar mensagem no \(network)\(chat)\(from)\(words.isEmpty ? "" : " com \(words)")"
    }
    /// What the user has to fix for botd to keep looking ("Reconecte o Google…"), if anything.
    var watchProblem: String? { triggerConfig?["problem"]?.string }
    /// Woken by another service's webhook (Stripe, HubSpot…), at its own address (routine-hook).
    var isWebhook: Bool { trigger == "webhook" }
    var webhookWhen: String {
        let service = triggerConfig?["service"]?.string ?? "um serviço"
        let events = triggerConfig?["events"]?.strings ?? []
        return events.isEmpty ? "Quando \(service) avisar" : "Quando \(service) avisar: \(events.joined(separator: ", "))"
    }
    /// A reminder: runs once at nextRunAt, then turns itself off.
    var isOnce: Bool { triggerConfig?["once"]?.bool == true }
    /// "Permitir sempre nesta rotina": acts on its own in what's part of it.
    var isTrusted: Bool { triggerConfig?["trusted"]?.bool == true }
}

/// One time a routine ran (the last 20 are kept).
struct RoutineRun: Codable, Identifiable, Hashable {
    let id: String
    var routineId: String
    var runId: String?
    var scheduledFor: Date
    var isTest: Bool
    var status: String          // queued | running | done | error | skipped
    var summary: String?
    var createdAt: Date
}

/// An app your Bots can use: an MCP server (S09). The token is not here: it stays on the Mac.
struct Connector: Codable, Identifiable, Hashable {
    let id: String
    var kind: String
    var provider: String
    var displayName: String
    var url: String?
    var status: String            // connected | needs_auth | error | disabled
    var config: [String: JSONValue]
    var approval: String          // ask | free
    var catalogId: String?
    var createdAt: Date

    var enabled: Bool { status == "connected" }
    /// The kind of secret it needs (a token in a header or an environment variable), if any.
    var needsSecret: Bool { config["secret"] != nil }
}

struct Snapshot: Codable {
    var bots: [Bot]
    var conversations: [Conversation]
    var messages: [Message]
    var questions: [Question]
    var approvals: [Approval]
    var runs: [Run]
    var files: [FileRow]
    var memories: [Memory]? = nil
    var reactions: [Reaction]? = nil
    var routines: [Routine]? = nil
    var routineRuns: [RoutineRun]? = nil
    var connectors: [Connector]? = nil
    var skills: [Skill]? = nil
    var teamItems: [TeamItem]? = nil
    /// Groups with colleagues you own or joined (migration 49), and who you are (to tell yours apart).
    var groups: [GroupInfo]? = nil
    var me: String? = nil
}

struct EngineInfo: Codable, Hashable, Identifiable {
    let id: String      // "cli:claude", "cli:codex", "local:lmstudio/<model>", "xai/grok-4.7"
    let kind: String    // cli | local | api
    let label: String
    var ready: Bool? = nil   // false: installed but not set up yet (Codex without its sign-in, LM Studio with no model)
    var setup: String? = nil // what to do, when not ready
    /// The models a Bot can pick with this engine (Opus, Sonnet; Gemini Flash High or Low…).
    var models: [EngineModel]? = nil
    /// Your other accounts for this engine (a second Claude, another ChatGPT…), for a Bot to pick.
    var accounts: [EngineAccount]? = nil
    /// A newer version of this agent CLI (botd's engine-updates.ts), for Atualizar.
    var update: EngineVersionUpdate? = nil
    /// How much of its plan is used, as the engine reports it (botd limits.ts): Claude Code and Codex.
    var limits: [EngineLimits]? = nil
    var isReady: Bool { ready != false }
    /// Its logo's website: the model it runs when the name says it (OpenCode · DeepSeek shows DeepSeek),
    /// else the engine's own (Ajustes › Cérebro on the Mac, and the iPhone's Cérebro for the cloud).
    var logoDomain: String? {
        let own: [String: String] = ["cli:claude": "claude.ai", "cli:codex": "openai.com", "cli:opencode": "opencode.ai",
                                     "cli:antigravity": "antigravity.google", "cli:grok": "x.ai", "cli:gemini": "gemini.google.com",
                                     "local:lmstudio": "lmstudio.ai", "local:ollama": "ollama.com"]
        let name = label.lowercased()
        let model = [("deepseek", "deepseek.com"), ("qwen", "qwen.ai"), ("kimi", "moonshot.ai"), ("glm", "z.ai"), ("mistral", "mistral.ai")]
            .first { name.contains($0.0) }?.1
        return model ?? own[id] ?? own.first { id.hasPrefix($0.key) }?.value
            ?? (name.contains("opencode") ? "opencode.ai" : name.contains("claude") ? "claude.ai" : nil)
    }
}

struct EngineVersionUpdate: Codable, Hashable { let current: String; let latest: String }

/// One account's plan use (botd limits.ts): the 5-hour window and the week, each with when it starts over.
struct EngineLimits: Codable, Hashable {
    var account: String? = nil
    let windows: [LimitWindow]
    var status: String? = nil
    struct LimitWindow: Codable, Hashable {
        /// 5h | week | week_opus | day | month | period: plain text, so a kind a newer botd sends still decodes.
        let kind: String
        var used: Double? = nil // percent
        var resetsAt: String? = nil
        /// Tells apart two windows of one kind ("Gemini", "Claude e GPT" in Antigravity; "Auto", "API" in Cursor).
        var label: String? = nil
        var id: String { kind + "|" + (label ?? "") }
        static func kindName(_ kind: String) -> String {
            switch kind {
            case "5h": return "5 horas"
            case "week": return "Semana"
            case "week_opus": return "Semana (Opus)"
            case "day": return "Dia"
            case "month": return "Mês"
            default: return "Período"
            }
        }
        var name: String { label.map { "\($0) · \(Self.kindName(kind))" } ?? Self.kindName(kind) }
        var resets: Date? {
            guard let t = resetsAt else { return nil }
            let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            return f.date(from: t) ?? ISO8601DateFormatter().date(from: t)
        }
        /// "82% · zera às 18:40", "9% · zera sáb, 21:00".
        var line: String {
            let pct = used.map { "\(Int($0.rounded()))%" } ?? "em uso"
            guard let r = resets, r > Date() else { return pct }
            let f = DateFormatter(); f.locale = Locale(identifier: "pt_BR")
            f.dateFormat = Calendar.current.isDateInToday(r) ? "'às' HH:mm" : "EEE, HH:mm"
            return "\(pct) · zera \(f.string(from: r))"
        }
    }
    /// Past 80% in any window, or the engine itself warning.
    var nearLimit: Bool { status == "allowed_warning" || status == "rejected" || windows.contains { ($0.used ?? 0) >= 80 } }
}

struct EngineAccount: Codable, Hashable, Identifiable { let id: String; let label: String; let ready: Bool }

struct EngineModel: Codable, Hashable {
    let id: String; let label: String
    /// Its reasoning levels (Codex: low…max), when the Bot can pick one: "<model>:<level>".
    var efforts: [String]? = nil
    /// "gpt-6.1-sol:high" → "gpt-6.1-sol" and "high".
    static func split(_ choice: String?) -> (model: String?, effort: String?) {
        guard let choice, !choice.isEmpty else { return (nil, nil) }
        let parts = choice.split(separator: ":", maxSplits: 1).map(String.init)
        return (parts[0], parts.count > 1 ? parts[1] : nil)
    }
    /// How a level reads in the app.
    static func effortLabel(_ e: String) -> String {
        ["minimal": "Mínimo", "low": "Leve", "medium": "Médio", "high": "Alto", "xhigh": "Muito alto", "max": "Máximo", "ultra": "Ultra"][e] ?? e
    }
}

/// A Bot's brain: "cli:claude#opus" is Claude Code with Opus; no "#", the engine's own default.
/// "~id" at the end: one of your other accounts for that engine ("cli:claude#opus~k3f9").
struct BrainChoice: Equatable {
    var engine: String?
    var model: String?
    var account: String?
    /// The reserve brain, after "|": used when this one hits its usage limit.
    var reserve: String?
    init(_ value: String?) {
        var raw = value
        if let r = raw, let bar = r.firstIndex(of: "|") {
            reserve = String(r[r.index(after: bar)...]).nilIfEmpty
            raw = String(r[..<bar]).nilIfEmpty
        }
        if let r = raw, let tilde = r.lastIndex(of: "~") {
            account = String(r[r.index(after: tilde)...]).nilIfEmpty
            raw = String(r[..<tilde]).nilIfEmpty
        }
        guard let raw, let at = raw.firstIndex(of: "#") else { engine = raw; model = nil; return }
        engine = String(raw[..<at]); model = String(raw[raw.index(after: at)...]).nilIfEmpty
    }
    var raw: String? {
        guard let engine else { return nil }
        return engine + (model.map { "#\($0)" } ?? "") + (account.map { "~\($0)" } ?? "") + (reserve.map { "|\($0)" } ?? "")
    }
}

private extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }

struct Health: Codable {
    var ok: Bool
    var version: String
    var model: String               // engine "auto" resolves to, "scripted" (none) or "offline"
    var providers: [String]
    var engines: [EngineInfo]? = nil
}

/// One change from the live stream.
struct Change: Decodable {
    let table: String
    let op: String
    let row: Data   // decoded per table by the store

    init(table: String, op: String, row: Data) { self.table = table; self.op = op; self.row = row }

    enum CodingKeys: String, CodingKey { case table, op, row }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        table = try c.decode(String.self, forKey: .table)
        op = try c.decode(String.self, forKey: .op)
        row = try JSONEncoder().encode(try c.decode(JSONValue.self, forKey: .row))
    }
}

extension JSONDecoder {
    static let botd: JSONDecoder = {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let isoWhole = ISO8601DateFormatter(); isoWhole.formatOptions = [.withInternetDateTime]
        d.dateDecodingStrategy = .custom { dec in
            // botd sends .283Z, Postgres .283456+00:00, and drops the fraction entirely when it's zero.
            let s = try dec.singleValueContainer().decode(String.self)
            if let date = iso.date(from: s) ?? isoWhole.date(from: s) { return date }
            throw DecodingError.dataCorrupted(.init(codingPath: dec.codingPath, debugDescription: "bad date \(s)"))
        }
        return d
    }()
}

extension Message {
    /// Your reply to a question card (it already shows on the card).
    /// Your answer to a card (a question, a button of a Bot's card, Continuar, Fazer PDF): the Bot gets it,
    /// the chat doesn't show it as if you'd written it; the card says what you chose (Alex, 22/10: Theo's
    /// "Aprovo 2", "Descarto 3" piled up in the chat).
    var answersQuestion: Bool { authorKind == "user" && (payload[snake: "answers_question_id"] != nil || payload[snake: "card_answer"] != nil) }

    /// Who said it, for the conversation's rhythm: "user", a Bot's id, or nil for cards and status lines.
    /// Pictures, voice, charts and widgets are part of what that person or Bot said, so they sit
    /// as close to their text as the text does to itself. Cards and status lines stand apart.
    var speaker: String? {
        guard ["text", "voice", "file", "chart", "widget", "connector_card"].contains(kind) else { return nil }
        return authorKind == "user" ? "user" : authorKind == "bot" ? authorBotId : nil
    }
}

/// One picture of the Bots' computer, relayed by botd to the iPhone (see botd/src/screen-relay.ts).
/// The Bots' computer's use, like Cua Spaces' resources at a glance.
struct ComputerStats: Sendable, Equatable {
    var cpu: Int
    var memUsed: Double, memTotal: Double, diskUsed: Double, diskTotal: Double
    /// "Processador 12% · Memória 1,8 de 4 GB · Disco 9 de 30 GB"
    var line: String {
        func gb(_ b: Double) -> String { let g = b / 1_073_741_824; return g < 10 ? String(format: "%.1f", g).replacingOccurrences(of: ".", with: ",") : String(Int(g.rounded())) }
        return "Processador \(cpu)% · Memória \(gb(memUsed)) de \(gb(memTotal)) GB · Disco \(gb(diskUsed)) de \(gb(diskTotal)) GB"
    }
    /// The three lines of botd's STATS_COMMAND (screen-relay.ts).
    static func parse(_ out: String) -> ComputerStats? {
        let rows = out.split(whereSeparator: \.isNewline).map { $0.split(separator: " ").compactMap { Double($0) } }
        guard rows.count >= 3, rows[0].count >= 4, rows[1].count >= 2, rows[2].count >= 2 else { return nil }
        let total = rows[0][2] - rows[0][0], idle = rows[0][3] - rows[0][1]
        return ComputerStats(cpu: total > 0 ? Int((100 * (1 - idle / total)).rounded()).clamped(0, 100) : 0,
                             memUsed: rows[1][1], memTotal: rows[1][0], diskUsed: rows[2][1], diskTotal: rows[2][0])
    }
    static let command = #"a=$(awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8, $5+$6}' /proc/stat); sleep 0.5; b=$(awk '/^cpu /{print $2+$3+$4+$5+$6+$7+$8, $5+$6}' /proc/stat); echo "$a $b"; free -b | awk '/^Mem:/{print $2, $3}'; df -B1 / | awk 'NR==2{print $2, $3}'"#
}
private extension Int { func clamped(_ lo: Int, _ hi: Int) -> Int { Swift.min(hi, Swift.max(lo, self)) } }

struct ScreenFrame: Sendable {
    var jpeg: Data?
    /// You have the mouse and keyboard (the Bot waits).
    var control: Bool
    /// "Mexer junto": you and the Bot on the screen at once (it keeps working).
    var together = false
    /// How busy the computer is (processor, memory, disk), every few seconds.
    var stats: ComputerStats? = nil
    /// The computer is asleep (no picture).
    var off: Bool
    /// The Bot you opened has no screen on to show (it never used the computer, or it's resting).
    var none = false
    /// Resting: its own screen is off, to wake ("wake"). full: it couldn't, every screen on has a Bot working.
    var asleep = false
    var full = false
    /// "Copiar para o telefone": the computer's clipboard, come back (only this, no picture).
    var clipboard: String? = nil
    /// botd's word when the screen didn't come up ("A tela não respondeu."), instead of "asleep".
    var error: String? = nil
    /// The Bot just clicked or typed here (only this, no picture): its mascot flies there (ScreenBuddy.swift).
    var pointer: ScreenPointer? = nil
}

/// You, as your Bots and your groups show you. Kept in user_settings.
struct UserProfile: Equatable, Sendable {
    var name = ""
    /// A small square picture, as a data URL (see AvatarPhoto.dataURL).
    var photo: String?
    /// Went through "Crie seu perfil" once (or skipped it).
    var done = false
    /// What Google or GitHub told us, to fill the form with.
    var suggestedName: String?
    var suggestedPhoto: URL?
}
