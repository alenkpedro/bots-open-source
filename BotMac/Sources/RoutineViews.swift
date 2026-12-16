// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// A Bot's routines (Mac Details and iPhone profile): each with its schedule in words, the next
/// run, on/off, "Testar agora", the last runs, and delete. New ones are asked for in the chat.
struct RoutineList: View {
    @Environment(AppModel.self) private var model
    let botId: String
    /// Starts "Configure uma rotina para " in the Bot's chat.
    let onAdd: () -> Void

    var body: some View {
        let items = model.routines(of: botId)
        VStack(alignment: .leading, spacing: Space.sm) {
            if items.isEmpty {
                Text("Peça no chat o que fazer e quando. Por exemplo: “todo dia às 9h, resuma meus e-mails”.")
                    .textStyle(.small).foregroundStyle(Color.textMuted)
            }
            ForEach(items) { RoutineCard(routine: $0) }
            Button(action: onAdd) { Label("Adicionar rotina", systemImage: "clock.arrow.circlepath") }
                .buttonStyle(BotButtonStyle(.secondary, size: .sm))
        }
    }
}

struct RoutineCard: View {
    @Environment(AppModel.self) private var model
    let routine: Routine
    private var githubWhen: String {
        let repo = routine.triggerConfig?["repo"]?.string ?? "repositório"
        let events = (routine.triggerConfig?["events"]?.strings ?? []).map(GitHubHookSetup.label).joined(separator: ", ")
        return "Quando houver \(events.isEmpty ? "eventos" : events) em \(repo)"
    }
    private var slackWhen: String {
        let c = routine.triggerConfig
        let events = (c?["events"]?.strings ?? ["message"]).map(SlackHookSetup.label).joined(separator: ", ")
        let channel = c?["channel"]?.string.flatMap { $0.isEmpty ? nil : " em #\($0)" } ?? ""
        let words = (c?["keywords"]?.strings ?? []).joined(separator: ", ")
        return "No Slack: \(events)\(channel)\(words.isEmpty ? "" : " com “\(words)”")"
    }
    private var onceWhen: String {
        guard routine.enabled, let at = routine.nextRunAt else { return "Uma vez · já aconteceu" }
        return "Uma vez · " + at.formatted(.dateTime.weekday(.abbreviated).day().month().hour().minute())
    }
    @State private var showHistory = false
    @State private var confirmDelete = false
    @State private var expanded = false

    var body: some View {
        let history = model.history(of: routine.id)
        let busy = history.first.map { $0.status == "queued" || $0.status == "running" } ?? false
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(alignment: .firstTextBaseline) {
                Text(routine.name).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                Spacer()
                Toggle("Ligada", isOn: Binding(get: { routine.enabled }, set: { model.setRoutineEnabled(routine, $0) }))
                    .labelsHidden().toggleStyle(.bots).controlSize(.small)
                    .accessibilityLabel(routine.enabled ? "Pausar \(routine.name)" : "Ligar \(routine.name)")
            }
            // The routine as a row of blocks: when, then who does what, then how it went. While it
            // runs, the light moves from one block to the next.
            let last = history.first
            let bot = model.bots[routine.botId]
            VStack(alignment: .leading, spacing: 0) {
                RoutineNode(symbol: routine.isGitHub ? "chevron.left.forwardslash.chevron.right" : routine.isSlack ? "number" : routine.isWebhook ? "antenna.radiowaves.left.and.right" : routine.watchWhen != nil ? routine.watchSymbol : routine.isOnce ? "bell" : "clock",
                            title: routine.isGitHub ? githubWhen : routine.isSlack ? slackWhen : routine.isWebhook ? routine.webhookWhen : routine.watchWhen ?? (routine.isOnce ? onceWhen : RoutineText.describe(routine.cron)),
                            caption: "Quando", state: busy ? .done : .idle)
                RoutineWire(flowing: busy)
                RoutineNode(seed: bot?.avatarSeed, title: "\(bot?.name ?? "O Bot") faz", detail: routine.instructions, expanded: $expanded,
                            caption: "O quê", state: busy ? .running : .idle)
                RoutineWire(flowing: false)
                RoutineNode(symbol: last.map { $0.status == "error" ? "exclamationmark.triangle" : $0.status == "done" ? "checkmark" : "hourglass" } ?? "tray",
                            title: busy ? "Esperando o resultado" : last?.summary.flatMap { $0.isEmpty ? nil : $0 } ?? (last == nil ? "Ainda não rodou" : last!.status == "error" ? "Deu erro" : "Feito"),
                            caption: "Resultado", state: busy ? .waiting : last?.status == "error" ? .failed : last?.status == "done" ? .done : .idle)
            }
            .animation(.easeInOut(duration: 0.35), value: busy)
            if routine.isGitHub {
                GitHubHookSetup(routine: routine)
            } else if routine.isSlack {
                SlackHookSetup(routine: routine)
            } else if routine.isWebhook {
                WebhookSetup(routine: routine)
            } else if let note = routine.watchNote {
                Label(note, systemImage: routine.watchSymbol)
                    .textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                // Something to reconnect (Google without the Agenda, Notion logged out): said here, not just in the chat.
                if let problem = routine.watchProblem {
                    Label("Não deu para olhar: \(problem)", systemImage: "exclamationmark.triangle")
                        .textStyle(.caption).foregroundStyle(Color.warning).fixedSize(horizontal: false, vertical: true)
                }
            } else {
            HStack(spacing: Space.xs) {
                Label(routine.enabled ? "Próxima: \(RoutineText.next(routine.nextRunAt, timezone: routine.timezone))" : "Pausada",
                      systemImage: routine.enabled ? "clock" : "pause.circle")
                    .textStyle(.caption).foregroundStyle(Color.textSubtle)
                Spacer()
            }
            // A check before each run (no model): the Bot wakes only when there's something new.
            if case .object(let check)? = routine.triggerConfig?["check"] {
                let what = check["url"]?.string ?? check["command"]?.string ?? ""
                Label(check["when"]?.string == "ok" ? "Antes, roda \(what); só acorda \(model.bots[routine.botId]?.name ?? "o Bot") se der certo."
                      : "Antes, confere \(what); só acorda \(model.bots[routine.botId]?.name ?? "o Bot") se mudou (sem gastar nada quando não muda).",
                      systemImage: "line.3.horizontal.decrease.circle")
                    .textStyle(.caption).foregroundStyle(Color.textSubtle).lineLimit(3).fixedSize(horizontal: false, vertical: true)
            }
            }
            // "Permitir sempre nesta rotina" (from an approval card): shown here, and undone here.
            if routine.isTrusted {
                HStack(spacing: Space.xs) {
                    Label("Age sozinha no que faz parte dela; o resto pergunta", systemImage: "checkmark.shield")
                        .textStyle(.caption).foregroundStyle(Color.textMuted)
                    Spacer()
                    Button("Voltar a perguntar") { model.setRoutineTrusted(routine.id, false) }
                        .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                }
            }
            HStack(spacing: Space.xs) {
                Button { model.testRoutine(routine) } label: { Label(busy ? "Rodando…" : "Testar", systemImage: "play").lineLimit(1) }
                    .buttonStyle(BotButtonStyle(.secondary, size: .sm)).disabled(busy)
                    .help("Roda a rotina agora, fora do horário")
                    .accessibilityLabel(busy ? "Rodando" : "Testar agora")
                Button { showHistory.toggle() } label: { Label("Histórico", systemImage: "list.bullet").lineLimit(1) }
                    .buttonStyle(BotButtonStyle(.ghost, size: .sm)).disabled(history.isEmpty)
                    .accessibilityLabel("Histórico, \(history.count) execuções")
                Spacer()
                Button(role: .destructive) { confirmDelete = true } label: { Image(systemName: "trash") }
                    .buttonStyle(BotButtonStyle(.ghost, size: .sm)).accessibilityLabel("Apagar \(routine.name)")
            }
            if showHistory {
                VStack(alignment: .leading, spacing: Space.xs) {
                    ForEach(history.prefix(20)) { RoutineRunRow(run: $0, timezone: routine.timezone) }
                }
                .padding(.top, Space.xxs)
            }
        }
        .padding(Space.sm)
        .background(RoundedRectangle(cornerRadius: Radius.md).fill(Color.surface2))
        .opacity(routine.enabled ? 1 : 0.75)
        .confirmSheet("Apagar a rotina “\(routine.name)”?", isPresented: $confirmDelete,
                      message: "Ela para de rodar. O que ela já fez continua no chat.", action: "Apagar") { model.deleteRoutine(routine) }
    }
}

struct RoutineRunRow: View {
    let run: RoutineRun
    let timezone: String

    var body: some View {
        HStack(alignment: .top, spacing: Space.xs) {
            Image(systemName: icon).foregroundStyle(tint).frame(width: 16)
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: Space.xxs) {
                    Text(RoutineText.next(run.scheduledFor, timezone: timezone)).textStyle(.caption).foregroundStyle(Color.textMuted)
                    if run.isTest { Text("teste").textStyle(.caption).foregroundStyle(Color.textSubtle) }
                }
                if let s = run.summary, !s.isEmpty {
                    Text(s).textStyle(.small).foregroundStyle(Color.text).lineLimit(2)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var icon: String {
        switch run.status {
        case "done": "checkmark.circle"
        case "error": "exclamationmark.triangle"
        case "skipped": "forward"
        default: "clock"
        }
    }
    private var tint: Color { run.status == "error" ? Color.danger : run.status == "done" ? Color.success : Color.textMuted }
}

/// In the chat: the routine's turn starting ("Rotina · Bom dia"), instructions on tap.
struct RoutineTrigger: View {
    let message: Message
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            Button { open.toggle() } label: {
                Label {
                    Text("Rotina · \(message.payload[snake: "routine_name"]?.string ?? "")" + (message.payload[snake: "routine_test"]?.bool == true ? " (teste)" : ""))
                        .textStyle(.small).fontWeight(.medium)
                } icon: { Image(systemName: "clock.arrow.circlepath") }
                .foregroundStyle(Color.textMuted)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Mostra as instruções da rotina")
            if open {
                Text(message.body).textStyle(.small).foregroundStyle(Color.textMuted)
                    .padding(Space.xs).background(RoundedRectangle(cornerRadius: Radius.sm).fill(Color.surface2))
            }
        }
        .frame(maxWidth: .infinity, alignment: .center)
    }
}

extension Message {
    /// A routine's turn starting: not its notices (didn't run, turned off), which are cards of their own.
    var isRoutineTrigger: Bool { authorKind == "system" && payload[snake: "routine_id"] != nil && !isRoutineNotice }
    var isRoutineNotice: Bool { authorKind == "system" && payload[snake: "routine_fatigue"] != nil }
    /// Sent from another app's share sheet (the Share Extension marks it), shown under the bubble.
    var viaShareSheet: Bool { authorKind == "user" && payload["via"]?.string == "share_sheet" }
}


/// What to paste in GitHub (Settings → Webhooks) for an event routine: the address, the secret
/// (hidden until you ask), and a link straight to the repository's webhook page.
struct GitHubHookSetup: View {
    @Environment(AppModel.self) private var model
    let routine: Routine
    @State private var copied: String?

    static func label(_ e: String) -> String {
        switch e {
        case "pull_request.opened": "PR aberto"
        case "pull_request": "PRs"
        case "pull_request_review": "revisão de PR"
        case "issues.opened": "issue nova"
        case "issues": "issues"
        case "issue_comment": "comentário"
        case "push": "push"
        case "release": "release"
        case "workflow_run", "check_run": "fim de um CI"
        default: e
        }
    }

    var body: some View {
        let repo = routine.triggerConfig?["repo"]?.string ?? ""
        VStack(alignment: .leading, spacing: Space.xs) {
            Text("No GitHub: Settings → Webhooks → Add webhook. Cole o endereço e o segredo, tipo application/json, e escolha os eventos.")
                .textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: Space.xs) {
                if let url = model.hookURL(routine) { copy("Copiar endereço", url) }
                if let secret = routine.hookSecret { copy("Copiar segredo", secret) }
                if !repo.isEmpty, let page = URL(string: "https://github.com/\(repo)/settings/hooks/new") {
                    SwiftUI.Link(destination: page) { Label("Abrir no GitHub", systemImage: "arrow.up.right.square") }
                        .textStyle(.small)
                }
            }
        }
    }

    private func copy(_ title: String, _ value: String) -> some View {
        Button { Platform.copy(value); copied = title } label: {
            Label(copied == title ? "Copiado" : title, systemImage: copied == title ? "checkmark" : "doc.on.doc").lineLimit(1)
        }
        .buttonStyle(BotButtonStyle(.secondary, size: .sm))
    }
}


/// What to paste in the other service (Stripe, HubSpot…) for a webhook routine: one address, with
/// its own key inside, so it's copied and never shown. Up to 30 events an hour wake the Bot.
struct WebhookSetup: View {
    @Environment(AppModel.self) private var model
    let routine: Routine
    @State private var copied = false

    var body: some View {
        let service = routine.triggerConfig?["service"]?.string ?? "o outro serviço"
        VStack(alignment: .leading, spacing: Space.xs) {
            Text("Em \(service), crie um webhook (às vezes chamado de URL de notificação) e cole este endereço. Ele já leva a chave da rotina: não compartilhe. No máximo 30 avisos por hora acordam o Bot.")
                .textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
            if let url = model.hookURL(routine) {
                Button { Platform.copy(url); copied = true } label: {
                    Label(copied ? "Copiado" : "Copiar endereço", systemImage: copied ? "checkmark" : "doc.on.doc").lineLimit(1)
                }
                .buttonStyle(BotButtonStyle(.secondary, size: .sm))
            } else {
                Text("O endereço aparece quando a rotina terminar de salvar.").textStyle(.caption).foregroundStyle(Color.textSubtle)
            }
        }
    }
}

/// What to set up in Slack for an event routine: a Slack app of your own (api.slack.com/apps),
/// Event Subscriptions pointing at this routine's address, and its Signing Secret pasted here.
struct SlackHookSetup: View {
    @Environment(AppModel.self) private var model
    let routine: Routine
    @State private var copied = false
    @State private var secret = ""

    static func label(_ e: String) -> String {
        switch e {
        case "message": "mensagens novas"
        case "app_mention": "menções ao app"
        case "reaction_added": "reações"
        default: e
        }
    }

    var body: some View {
        let saved = routine.triggerConfig?["secret_set"]?.bool == true
        VStack(alignment: .leading, spacing: Space.xs) {
            Text("No Slack: crie um app em api.slack.com/apps. Em Event Subscriptions, ligue os eventos, cole o endereço abaixo e assine message.channels, app_mention ou reaction_added. Instale o app no workspace, adicione ao canal e cole aqui o Signing Secret (Basic Information).")
                .textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: Space.xs) {
                if let url = model.hookURL(routine) {
                    Button { Platform.copy(url); copied = true } label: {
                        Label(copied ? "Copiado" : "Copiar endereço", systemImage: copied ? "checkmark" : "doc.on.doc").lineLimit(1)
                    }
                    .buttonStyle(BotButtonStyle(.secondary, size: .sm))
                }
                if let page = URL(string: "https://api.slack.com/apps") {
                    SwiftUI.Link(destination: page) { Label("Abrir o Slack", systemImage: "arrow.up.right.square") }.textStyle(.small)
                }
            }
            HStack(spacing: Space.xs) {
                SecureField(saved ? "Signing Secret salvo · cole outro para trocar" : "Signing Secret do app", text: $secret)
                    .modifier(QuietField()).frame(maxWidth: 280)   // the app's field, not the system's box (10/11)
                Button("Salvar") { model.setSlackSecret(routine, secret.trimmingCharacters(in: .whitespacesAndNewlines)); secret = "" }
                    .buttonStyle(BotButtonStyle(.secondary, size: .sm))
                    .disabled(secret.trimmingCharacters(in: .whitespacesAndNewlines).count < 16)
                if saved { Label("Salvo", systemImage: "checkmark.circle").textStyle(.caption).foregroundStyle(Color.success) }
            }
        }
    }
}

/// One block of a routine: an icon (or the Bot), what it is, and a small caption ("Quando").
struct RoutineNode: View {
    enum State { case idle, running, waiting, done, failed }
    var symbol: String? = nil
    var seed: String? = nil
    let title: String
    var detail: String? = nil
    var expanded: Binding<Bool>? = nil
    let caption: String
    let state: State
    @SwiftUI.State private var pulse = false
    @Environment(\.accentColors) private var accent
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        HStack(alignment: .top, spacing: Space.sm) {
            ZStack {
                RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surfaceHover)
                if let seed { Mascot(seed: seed, size: 22) }
                else if let symbol { Image(systemName: symbol).font(.system(size: 12, weight: .semibold)).foregroundStyle(tint) }
            }
            .frame(width: 30, height: 30)
            VStack(alignment: .leading, spacing: 1) {
                Text(caption).textStyle(.caption).foregroundStyle(Color.textSubtle)
                Text(title).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text).lineLimit(2)
                if let detail, !detail.isEmpty {
                    Text(detail).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(expanded?.wrappedValue == true ? nil : 2)
                        .onTapGesture { expanded?.wrappedValue.toggle() }
                        .accessibilityAction(named: expanded?.wrappedValue == true ? "Mostrar menos" : "Mostrar tudo") { expanded?.wrappedValue.toggle() }
                }
            }
            Spacer(minLength: 0)
            if state == .running { ProgressView().controlSize(.small) }
            else if state == .done { Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.success).transition(.pop(scale: 0, reduce: reduce)) }
            else if state == .failed { Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Color.danger) }
        }
        .padding(Space.sm)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(state == .running ? accent.fill : .clear, lineWidth: 1.5))
        .shadow(color: state == .running ? accent.fill.opacity(pulse ? 0.35 : 0.1) : .clear, radius: 8)
        .onChange(of: state, initial: true) {
            guard state == .running else { pulse = false; return }
            // Reduzir movimento: the glow stays lit instead of breathing.
            if reduce { pulse = true } else { withAnimation(.easeInOut(duration: 0.9).repeatForever()) { pulse = true } }
        }
        .accessibilityElement(children: .combine)
    }

    private var tint: Color { state == .failed ? Color.danger : state == .done ? Color.success : Color.textMuted }
}

/// The line between two blocks; while the routine runs, a light runs down it.
struct RoutineWire: View {
    let flowing: Bool
    @Environment(\.accentColors) private var accent
    @Environment(\.accessibilityReduceMotion) private var reduce
    var body: some View {
        // Reduzir movimento: the light stands on the wire instead of running down it.
        TimelineView(.animation(paused: !flowing || reduce)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 0.9) / 0.9
            ZStack(alignment: .top) {
                Rectangle().fill(Color.border).frame(width: 2)
                if flowing {
                    Capsule().fill(accent.fill).frame(width: 2, height: 6).offset(y: t * 12)
                }
            }
            .frame(width: 2, height: 14)
            .clipped()
        }
        .padding(.leading, Space.sm + 14)
        .accessibilityHidden(true)
    }
}
