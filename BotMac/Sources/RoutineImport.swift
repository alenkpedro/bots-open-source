// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation

/// Routines from a JSON file (Pessoa1): one routine or a list, with a template to download.
/// Same fields as when a Bot makes one: name, instructions, and when (a 5-field cron, or "em" for once).
enum RoutineImport {
    struct Item: Equatable {
        var name: String, instructions: String, cron: String, timezone: String, at: Date?
    }

    static let template = """
    {
      "formato": "bots-rotina",
      "rotinas": [
        {
          "nome": "Resumo da manhã",
          "instrucoes": "Leia meus e-mails não lidos e me mande um resumo em tópicos, com o que precisa de resposta hoje.",
          "cron": "0 8 * * 1-5",
          "fuso": "America/Sao_Paulo"
        },
        {
          "nome": "Lembrete da reunião",
          "instrucoes": "Me lembre da reunião com a equipe e mande a pauta.",
          "em": "2026-11-03T14:30:00-03:00"
        }
      ],
      "ajuda": "cron: minuto hora dia-do-mês mês dia-da-semana (0 8 * * 1-5 = 8h de segunda a sexta). Use \\"em\\" (data e hora) para uma vez só. fuso é opcional."
    }
    """

    enum Problem: LocalizedError {
        case notJSON, empty, missing(Int, String), badCron(String, String)
        var errorDescription: String? {
            switch self {
            case .notJSON: "O arquivo não é um JSON válido. Baixe o modelo e siga o formato dele."
            case .empty: "Nenhuma rotina no arquivo."
            case .missing(let n, let field): "A rotina \(n) está sem \(field)."
            case .badCron(let name, let cron): "“\(name)”: o horário “\(cron)” não é um cron de 5 campos (ex.: 0 8 * * 1-5)."
            }
        }
    }

    static func parse(_ data: Data, timezone fallback: String = TimeZone.current.identifier) throws -> [Item] {
        guard let json = try? JSONSerialization.jsonObject(with: data) else { throw Problem.notJSON }
        let list: [[String: Any]]
        if let one = json as? [String: Any] {
            list = (one["rotinas"] ?? one["routines"]) as? [[String: Any]] ?? [one]
        } else { list = json as? [[String: Any]] ?? [] }
        guard !list.isEmpty else { throw Problem.empty }
        let iso = ISO8601DateFormatter()
        return try list.prefix(20).enumerated().map { i, r in
            func s(_ keys: String...) -> String { keys.lazy.compactMap { r[$0] as? String }.first?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }
            let name = String(s("nome", "name").prefix(80)), instructions = String(s("instrucoes", "instruções", "instructions").prefix(4000))
            guard !name.isEmpty else { throw Problem.missing(i + 1, "nome") }
            guard !instructions.isEmpty else { throw Problem.missing(i + 1, "instruções") }
            let at = iso.date(from: s("em", "at"))
            let cron = s("cron", "quando", "schedule")
            if at == nil {
                guard !cron.isEmpty else { throw Problem.missing(i + 1, "cron ou em") }
                // Five fields, each made of what a cron field can hold (digits, * / , - and names like mon).
                let fields = cron.split(whereSeparator: \.isWhitespace)
                guard fields.count == 5, fields.allSatisfy({ $0.range(of: #"^[0-9A-Za-z*/,\-?]+$"#, options: .regularExpression) != nil }) else { throw Problem.badCron(name, cron) }
            }
            let tz = s("fuso", "timezone")
            return Item(name: name, instructions: instructions, cron: at == nil ? cron : "", timezone: TimeZone(identifier: tz) != nil ? tz : fallback, at: at)
        }
    }
}

extension AppModel {
    /// Adds the routines in a JSON file to a Bot; botd schedules them. Says how many came in.
    func importRoutines(from url: URL, botId: String) async throws -> Int {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let items = try RoutineImport.parse(try Data(contentsOf: url))
        // The same file brought in again doesn't make each routine twice.
        let have = Set(routines(of: botId).map { "\($0.name)|\($0.cron)" })
        let new = items.filter { !have.contains("\($0.name)|\($0.cron)") || $0.at != nil }
        var done = 0
        for item in new {
            do { try await store.createRoutine(botId: botId, item); done += 1 }
            catch {
                // Said with what already came in, so trying again is safe (the ones made are skipped).
                let why = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
                throw StoreError.said("\(done) de \(new.count) rotinas entraram; “\(item.name)” não: \(why). Importe o arquivo de novo para trazer as que faltam.")
            }
        }
        return done
    }

    /// The template, written to a temporary file (to save or share).
    static var routineTemplateFile: URL? {
        let url = FileManager.default.temporaryDirectory.appending(path: "modelo-rotina.json")
        return (try? Data(RoutineImport.template.utf8).write(to: url)) == nil ? nil : url
    }
}
