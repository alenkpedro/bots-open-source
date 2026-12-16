// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import Observation

/// The installers of "Preparar este Mac", run by the app itself (no Terminal window): one at a
/// time, in order, each showing its step, its progress when the tool reports one, and what went
/// wrong if it fails. They keep going if you close the checklist.
@MainActor @Observable
final class SetupInstaller {
    static let shared = SetupInstaller()

    enum Kind: String, CaseIterable { case brain, codex, free, computer, voice }

    struct Job: Equatable {
        enum State: Equatable { case waiting, running, done, failed(String) }
        var state: State = .waiting
        /// The step it's on, in words ("Baixando o Linux…").
        var step = ""
        /// 0...1 when the tool reports a percentage, nil otherwise.
        var progress: Double?
        var startedAt: Date?
    }

    private(set) var jobs: [Kind: Job] = [:]
    private var queue: [Kind] = []
    private var running: Process?

    func job(_ kind: Kind) -> Job? { jobs[kind] }
    var isBusy: Bool { jobs.values.contains { $0.state == .running || $0.state == .waiting } }

    /// Adds an installer to the line (again, if it failed). Nothing happens if it's already in it.
    func start(_ kind: Kind) {
        if let j = jobs[kind], j.state == .running || j.state == .waiting { return }
        jobs[kind] = Job(step: "Na fila…")
        queue.append(kind)
        if running == nil { next() }
    }

    func dismiss(_ kind: Kind) { if case .failed = jobs[kind]?.state { jobs[kind] = nil } }

    private func next() {
        guard !queue.isEmpty else { return }
        let kind = queue.removeFirst()
        guard let script = MacSetup.script(for: kind) else {
            jobs[kind] = Job(state: .failed("Este app não traz o instalador."))
            return next()
        }
        jobs[kind] = Job(state: .running, step: "Começando…", startedAt: .now)

        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/zsh")
        p.arguments = ["-c", script]
        var env = ProcessInfo.processInfo.environment
        env["BOTS_IN_APP"] = "1"
        env["PATH"] = "\(NSHomeDirectory())/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        env["TERM"] = "dumb"
        p.environment = env
        let pipe = Pipe()
        p.standardOutput = pipe; p.standardError = pipe
        p.standardInput = FileHandle.nullDevice

        // Output arrives in pieces; curl and limactl redraw their bars with \r.
        let lines = LineSplitter()
        pipe.fileHandleForReading.readabilityHandler = { [weak self] h in
            let data = h.availableData
            guard !data.isEmpty else { h.readabilityHandler = nil; return }
            let chunk = lines.feed(data)
            Task { @MainActor in self?.read(chunk, kind) }
        }
        p.terminationHandler = { [weak self] proc in
            let code = proc.terminationStatus
            // Whatever was still in the pipe (the last lines say why it failed).
            pipe.fileHandleForReading.readabilityHandler = nil
            let rest = lines.feed(pipe.fileHandleForReading.readDataToEndOfFile())
            Task { @MainActor in self?.read(rest, kind) }
            Task { @MainActor in self?.finished(kind, code: code, tail: lines.tail) }
        }
        do { try p.run(); running = p }
        catch {
            jobs[kind]?.state = .failed("Não deu para começar: \(error.localizedDescription)")
            next()
        }
    }

    private func read(_ lines: [String], _ kind: Kind) {
        for raw in lines {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("▸ ") {
                jobs[kind]?.step = String(line.dropFirst(2))
                jobs[kind]?.progress = nil
            } else if let pct = Self.percent(in: line) {
                jobs[kind]?.progress = pct
            }
        }
    }

    private func finished(_ kind: Kind, code: Int32, tail: [String]) {
        running = nil
        if code == 0 {
            jobs[kind]?.state = .done
            jobs[kind]?.progress = 1
        } else {
            // The script's own last words ("O servidor não respondeu…") say it best.
            let said = tail.reversed().first { $0.hasPrefix("✗ ") }.map { String($0.dropFirst(2)) }
            jobs[kind]?.state = .failed(said ?? "Não deu certo (\(jobs[kind]?.step ?? "")). Veja sua internet e tente de novo.")
        }
        next()
    }

    /// "30.06%" in limactl's bar, "  45.2%" or "100.0%" in curl's.
    static func percent(in line: String) -> Double? {
        guard let r = line.range(of: #"(\d{1,3}(?:[.,]\d+)?)\s?%"#, options: .regularExpression, range: line.startIndex..<line.endIndex, locale: nil) else { return nil }
        let n = line[r].filter { $0.isNumber || $0 == "." || $0 == "," }.replacingOccurrences(of: ",", with: ".")
        guard let v = Double(n), v >= 0, v <= 100 else { return nil }
        return v / 100
    }
}

/// Splits a byte stream into lines on \n or \r, keeping the last few for error messages.
private final class LineSplitter: @unchecked Sendable {
    private var pending = ""
    private let lock = NSLock()
    private var lastLines: [String] = []
    var tail: [String] { lock.lock(); defer { lock.unlock() }; return lastLines }

    func feed(_ data: Data) -> [String] {
        lock.lock(); defer { lock.unlock() }
        pending += String(decoding: data, as: UTF8.self)
        var out: [String] = []
        while let i = pending.firstIndex(where: { $0 == "\n" || $0 == "\r" }) {
            let line = String(pending[..<i])
            pending = String(pending[pending.index(after: i)...])
            if !line.trimmingCharacters(in: .whitespaces).isEmpty { out.append(line) }
        }
        lastLines = Array((lastLines + out.map { $0.trimmingCharacters(in: .whitespaces) }).suffix(20))
        return out
    }
}
