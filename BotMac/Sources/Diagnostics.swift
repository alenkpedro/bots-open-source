// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation
import SwiftUI
import BotKitUI
#if canImport(MetricKit)
import MetricKit
#endif

/// The app's own diary of errors (Mac and iPhone): what the app already notices (an error shown to you,
/// the connection dropping, a call that failed), one line each, the last 500 kept. It goes with
/// "Enviar feedback" when you tick "Anexar os registros", scrubbed like the agent's log (LogScrubber).
enum AppLog {
    /// Where the diary lives (the caches folder: the system may clear it, and that's fine). Tests point it elsewhere.
    nonisolated(unsafe) static var directory: URL = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        .appending(path: "BotsDiagnostics", directoryHint: .isDirectory)
    static var file: URL { directory.appending(path: "app-events.log") }
    static let keep = 500
    private static let queue = DispatchQueue(label: "bots.applog")

    /// One line: when, where in the app, what. Secrets are removed before it touches the disk.
    static func note(_ area: String, _ message: String) {
        let line = "\(ISO8601DateFormatter().string(from: .now)) [\(area)] \(LogScrubber.scrub(oneLine(message)))\n"
        queue.async { append(line) }
    }
    /// For tests: the same, but waits until it's written.
    static func noteNow(_ area: String, _ message: String) {
        let line = "\(ISO8601DateFormatter().string(from: .now)) [\(area)] \(LogScrubber.scrub(oneLine(message)))\n"
        queue.sync { append(line) }
    }
    private static func append(_ line: String) {
        let fm = FileManager.default
        try? fm.createDirectory(at: directory, withIntermediateDirectories: true)
        if let h = try? FileHandle(forWritingTo: file) {
            defer { try? h.close() }
            _ = try? h.seekToEnd(); try? h.write(contentsOf: Data(line.utf8))
        } else {
            try? Data(line.utf8).write(to: file)
        }
        // Trim now and then (not on every line): keep the newest `keep` lines once it passes 1.2x that.
        guard let text = try? String(contentsOf: file, encoding: .utf8) else { return }
        let lines = text.split(separator: "\n", omittingEmptySubsequences: true)
        if lines.count > keep * 6 / 5 { try? (lines.suffix(keep).joined(separator: "\n") + "\n").write(to: file, atomically: true, encoding: .utf8) }
    }
    /// What goes with feedback: the app and system versions, then the newest lines (scrubbed again).
    static func recent(limit: Int = 60_000) -> String {
        let body = queue.sync { (try? String(contentsOf: file, encoding: .utf8)) ?? "" }
        let header = "Bots \(AppInstall.version) · \(AppInstall.system)\n\n"
        return LogScrubber.tail(header + (body.isEmpty ? "(nenhum erro registrado)\n" : body), limit: limit)
    }
}

/// A crash, a hang or a resource exception, as the system's MetricKit reports it the next time the app opens.
/// Only technical data: where it broke (offsets in the app), the kind, versions. Never what you wrote.
struct CrashReport: Codable, Hashable, Sendable {
    var kind: String            // crash, hang, cpu, disk
    var signature: String       // groups the same problem: kind · exception · the app's innermost frame where it was
    var reason: String          // a readable line: the exception, the signal, how long it hung
    var payload: String         // a summary (the app's frames) first, then MetricKit's call stack, compact, cut to 150 KB
    var app_version: String
    var os_version: String
    var device: String
    var occurred_at: String
}

enum CrashReports {
    /// "Enviar relatórios de travamento": on unless you turn it off (Ajustes › Privacidade).
    static var enabled: Bool {
        get { UserDefaults.standard.object(forKey: "sendCrashReports") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "sendCrashReports") }
    }
    static var pendingFile: URL { AppLog.directory.appending(path: "pending-crashes.json") }

    /// MetricKit's JSON → a report. `appBinary` is this app's executable name, to find the first frame that is ours.
    static func parse(_ json: Data, kind: String, appBinary: String, device: String = AppInstall.device, now: Date = .now) -> CrashReport? {
        guard let root = try? JSONSerialization.jsonObject(with: json) as? [String: Any] else { return nil }
        let meta = root["diagnosticMetaData"] as? [String: Any] ?? [:]
        let appVersion = meta["appVersion"] as? String ?? AppInstall.version
        let osVersion = meta["osVersion"] as? String ?? AppInstall.system
        var why: [String] = []
        if let t = meta["exceptionType"] as? Int { why.append("exceção \(exceptionName(t))") }
        if let s = meta["signal"] as? Int { why.append("sinal \(signalName(s))") }
        if let r = meta["terminationReason"] as? String, !r.isEmpty { why.append(oneLine(r)) }
        if let h = meta["hangDuration"] as? String { why.append("travou por \(h)") }
        if kind == "cpu" { why.append("uso de CPU acima do limite") }
        if kind == "disk" { why.append("escrita em disco acima do limite") }
        let hot = hotPath(in: root, appBinary: appBinary)
        let exception = (meta["exceptionType"] as? Int).map(exceptionName) ?? (meta["signal"] as? Int).map(signalName) ?? kind
        let signature = [kind, exception, hot.frames.first ?? "sem quadro do app"].joined(separator: " · ")
        return CrashReport(kind: kind, signature: String(signature.prefix(300)), reason: String((why.isEmpty ? kind : why.joined(separator: " · ")).prefix(500)),
                           payload: payload(root, hot: hot), app_version: String(appVersion.prefix(40)), os_version: String(osVersion.prefix(80)),
                           device: device, occurred_at: ISO8601DateFormatter().string(from: now))
    }

    /// Where it was: the thread that matters (the attributed one, else the one with the most samples)
    /// and, on its heaviest path, the app's frames, innermost first ("Bots+0x1a2b"). The first one
    /// in the app from the top was always main (every hang grouped as one: Alex, 20/10).
    struct Hot { var thread: [String: Any]?; var frames: [String]; var uuid: String? }
    static func hotPath(in root: [String: Any], appBinary: String) -> Hot {
        guard let tree = root["callStackTree"] as? [String: Any], let stacks = tree["callStacks"] as? [[String: Any]] else { return Hot(thread: nil, frames: [], uuid: nil) }
        func samples(_ frames: [[String: Any]]) -> Int { frames.reduce(0) { $0 + (($1["sampleCount"] as? Int) ?? 1) } }
        let thread = stacks.first { ($0["threadAttributed"] as? Bool) == true }
            ?? stacks.max { samples($0["callStackRootFrames"] as? [[String: Any]] ?? []) < samples($1["callStackRootFrames"] as? [[String: Any]] ?? []) }
        var path: [String] = [], uuid: String?
        var frames = thread?["callStackRootFrames"] as? [[String: Any]] ?? []
        // Down the heaviest branch each time (the one with the most samples).
        while let f = frames.max(by: { (($0["sampleCount"] as? Int) ?? 1) < (($1["sampleCount"] as? Int) ?? 1) }) {
            if (f["binaryName"] as? String) == appBinary, let off = f["offsetIntoBinaryTextSegment"] as? Int {
                path.append("\(appBinary)+0x\(String(off, radix: 16))")
                uuid = uuid ?? f["binaryUUID"] as? String
            }
            frames = f["subFrames"] as? [[String: Any]] ?? []
        }
        return Hot(thread: thread, frames: path.reversed(), uuid: uuid)
    }

    /// The summary first (it survives the cut), then the rest compact: MetricKit's own JSON is
    /// indented so deep that 150 KB held only the outer frames, never the app's.
    static func payload(_ root: [String: Any], hot: Hot) -> String {
        func json(_ o: Any) -> String { (try? JSONSerialization.data(withJSONObject: o)).map { String(decoding: $0, as: UTF8.self) } ?? "null" }
        var summary: [String: Any] = ["appFrames": hot.frames]
        if let u = hot.uuid { summary["binaryUUID"] = u }
        var parts = ["\"summary\":" + json(summary)]
        if let m = root["diagnosticMetaData"] { parts.append("\"diagnosticMetaData\":" + json(m)) }
        if let t = hot.thread { parts.append("\"callStackTree\":" + json(["callStacks": [t]])) }
        let out = "{" + parts.joined(separator: ",") + "}"
        return out.utf8.count > 150_000 ? String(out.prefix(150_000)) : out
    }

    static func exceptionName(_ t: Int) -> String {
        [1: "EXC_BAD_ACCESS", 2: "EXC_BAD_INSTRUCTION", 3: "EXC_ARITHMETIC", 4: "EXC_EMULATION", 5: "EXC_SOFTWARE", 6: "EXC_BREAKPOINT", 10: "EXC_CRASH", 11: "EXC_RESOURCE", 12: "EXC_GUARD"][t] ?? "EXC_\(t)"
    }
    static func signalName(_ s: Int) -> String {
        [4: "SIGILL", 5: "SIGTRAP", 6: "SIGABRT", 8: "SIGFPE", 9: "SIGKILL", 10: "SIGBUS", 11: "SIGSEGV", 13: "SIGPIPE", 15: "SIGTERM"][s] ?? "SIG\(s)"
    }

    // Reports wait on disk until the app is signed in and online, then go out one by one.
    static func queue(_ reports: [CrashReport]) {
        guard !reports.isEmpty else { return }
        let all = (pending() + reports).suffix(50)
        try? FileManager.default.createDirectory(at: AppLog.directory, withIntermediateDirectories: true)
        try? JSONEncoder().encode(Array(all)).write(to: pendingFile, options: .atomic)
    }
    static func pending() -> [CrashReport] {
        (try? Data(contentsOf: pendingFile)).flatMap { try? JSONDecoder().decode([CrashReport].self, from: $0) } ?? []
    }
    /// Sends what's waiting; what fails stays for the next time. Turned off: what's waiting is thrown away.
    static func flush(_ send: (CrashReport) async throws -> Void) async {
        guard enabled else { try? FileManager.default.removeItem(at: pendingFile); return }
        var left: [CrashReport] = []
        for r in pending() { do { try await send(r) } catch { left.append(r) } }
        if left.isEmpty { try? FileManager.default.removeItem(at: pendingFile) }
        else { try? JSONEncoder().encode(left).write(to: pendingFile, options: .atomic) }
    }
}

#if canImport(MetricKit)
/// Listens to MetricKit: the system hands the app what went wrong in earlier runs (crashes, hangs, CPU and
/// disk exceptions), usually the next time it opens. Each one becomes a CrashReport waiting to be sent.
final class CrashCatcher: NSObject, MXMetricManagerSubscriber, @unchecked Sendable {
    static let shared = CrashCatcher()
    private var started = false
    func start() {
        guard !started else { return }
        started = true
        MXMetricManager.shared.add(self)
        take(MXMetricManager.shared.pastDiagnosticPayloads)
    }
    func didReceive(_ payloads: [MXDiagnosticPayload]) { take(payloads) }

    private func take(_ payloads: [MXDiagnosticPayload]) {
        let binary = Bundle.main.executableURL?.lastPathComponent ?? "Bots"
        var out: [CrashReport] = []
        for p in payloads {
            let groups: [(String, [MXDiagnostic])] = [("crash", p.crashDiagnostics ?? []), ("hang", p.hangDiagnostics ?? []),
                                                     ("cpu", p.cpuExceptionDiagnostics ?? []), ("disk", p.diskWriteExceptionDiagnostics ?? [])]
            for (kind, list) in groups {
                for d in list {
                    if let r = CrashReports.parse(d.jsonRepresentation(), kind: kind, appBinary: binary, now: p.timeStampEnd) {
                        out.append(r)
                        AppLog.note("travamento", "\(r.reason) (\(r.app_version))")
                    }
                }
            }
        }
        CrashReports.queue(out)
    }
}
#endif

/// Ajustes › Privacidade: whether crash reports go to the admin panel, with what they carry.
/// Ajustes › Privacidade: "Informar minha cidade" (user_settings.share_city). The agent sends this Mac's approximate
/// city once a day to the live map of whoever looks after the Bots; off, it sends nothing and erases what it had sent.
struct ShareCityToggle: View {
    var compact = false
    @Environment(AppModel.self) private var model
    var body: some View {
        let on = Binding(get: { model.shareCity }, set: { model.setShareCity($0) })
        if compact {
            SettingsRow("Informar minha cidade", detail: "Só a cidade aproximada, para quem cuida dos Bots") {
                Toggle("Informar minha cidade", isOn: on).toggleStyle(.bots).labelsHidden().controlSize(.small)
            }
        } else {
            VStack(alignment: .leading, spacing: Space.xxs) {
                Toggle("Informar minha cidade", isOn: on)
                Text("Uma vez por dia, o agente no seu Mac manda a cidade aproximada (uns 10 km) para o mapa de quem cuida dos Bots. Nunca o endereço nem o IP. Desligado, não manda e apaga o que tinha mandado.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

struct CrashReportsToggle: View {
    /// One settings row (the Mac's Ajustes › Geral) instead of the block.
    var compact = false
    @State private var on = CrashReports.enabled
    var body: some View {
        if compact {
            SettingsRow("Mandar relatórios de erro", detail: "Só onde o app quebrou, nada do que você escreveu") {
                Toggle("Mandar relatórios de erro", isOn: $on).toggleStyle(.bots).labelsHidden().controlSize(.small)
                    .onChange(of: on) { _, v in CrashReports.enabled = v }
            }
        } else {
        VStack(alignment: .leading, spacing: Space.xxs) {
            Toggle("Enviar relatórios de travamento", isOn: $on)
                .onChange(of: on) { _, v in CrashReports.enabled = v }
            Text("Quando o app fecha sozinho ou trava, o sistema entrega um relatório técnico: onde quebrou e em que versão. Ele vai para quem cuida dos Bots, sem nada do que você escreveu.")
                .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
        }
        }
    }
}
