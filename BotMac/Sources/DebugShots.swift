// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
#if DEBUG && os(macOS)
import SwiftUI
import CoreImage
import AppKit
import BotKitUI

/// Screenshots of new pieces of UI with the made-up account (RootView's `-previewRoute ui-png:<folder>`).
@MainActor enum DebugShots {
    static func newUI(_ model: AppModel, dir: String) {
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        func save<V: View>(_ name: String, _ v: V, width: CGFloat, height: CGFloat? = nil, dark: Bool = false) {
            // In a window off screen, through AppKit: menus and switches drawn as they are (ImageRenderer can't draw them).
            let root = v.environment(model).frame(width: width).frame(height: height).padding(20).background(Color.bg).environment(\.colorScheme, dark ? .dark : .light)
            let host = NSHostingView(rootView: root)
            let size = host.fittingSize
            host.frame = NSRect(origin: .zero, size: size)
            let window = NSWindow(contentRect: host.frame, styleMask: [.borderless], backing: .buffered, defer: false)
            window.contentView = host
            window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
            host.layoutSubtreeIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.6))
            guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { return }
            host.cacheDisplay(in: host.bounds, to: rep)
            guard let png = rep.representation(using: .png, properties: [:]) else { return }
            try? png.write(to: URL(fileURLWithPath: "\(dir)/\(name).png"))
        }

        /// A few seconds of a view moving, to approve an animation before it goes into the app (Alex, 29/10): frames of
        /// the window's layers as they are on screen (their presentation, mid-animation), joined into an MP4 by ffmpeg.
        func record<V: View>(_ name: String, _ v: V, width: CGFloat, seconds: Double = 4, fps: Double = 30, dark: Bool = false, act: ((Double) -> Void)? = nil) {
            let root = v.environment(model).frame(width: width).padding(20).background(Color.bg).environment(\.colorScheme, dark ? .dark : .light)
            let host = NSHostingView(rootView: root)
            host.wantsLayer = true
            let size = host.fittingSize
            host.frame = NSRect(origin: .zero, size: size)
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: size.width, height: size.height), styleMask: [.borderless], backing: .buffered, defer: false)
            window.contentView = host
            window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
            // On screen but invisible: the layers only animate in a window that's being shown.
            window.alphaValue = 0.01
            window.orderFrontRegardless()
            host.layoutSubtreeIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.4))
            let frames = "\(dir)/\(name)-quadros"
            try? FileManager.default.removeItem(atPath: frames)
            try? FileManager.default.createDirectory(atPath: frames, withIntermediateDirectories: true)
            let scale = window.backingScaleFactor
            let pw = Int(size.width * scale) / 2 * 2, ph = Int(size.height * scale) / 2 * 2
            let start = Date()
            for i in 0..<Int(seconds * fps) {
                RunLoop.main.run(until: start.addingTimeInterval(Double(i) / fps))
                act?(Double(i) / fps)
                guard let layer = host.layer?.presentation() ?? host.layer,
                      let ctx = CGContext(data: nil, width: pw, height: ph, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { continue }
                // The hosting view's layers are flipped (top-down); the bitmap is bottom-up: turn it over.
                ctx.translateBy(x: 0, y: CGFloat(ph))
                ctx.scaleBy(x: scale, y: -scale)
                layer.render(in: ctx)
                guard let img = ctx.makeImage() else { continue }
                let rep = NSBitmapImageRep(cgImage: img)
                try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: String(format: "%@/%04d.png", frames, i)))
            }
            window.orderOut(nil)
            let ff = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].first { FileManager.default.isExecutableFile(atPath: $0) }
            guard let ff else { return }
            let p = Process()
            p.executableURL = URL(fileURLWithPath: ff)
            p.arguments = ["-y", "-v", "error", "-framerate", String(Int(fps)), "-i", "\(frames)/%04d.png", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "\(dir)/\(name).mp4"]
            try? p.run(); p.waitUntilExit()
        }

        // Moving pieces as videos (Alex, 29/10: "preview de motion"): see an animation before it goes in.
        if dir.hasSuffix("movimento") {
            for dark in [true, false] {
                let t = dark ? "-escuro" : ""
                record("brilho\(t)", Composer(text: .constant(""), placeholder: "Mensagem para Atlas", onStop: {}), width: 620, dark: dark)
                record("trilha\(t)", StepsLine(steps: ["Leu roteiro.md", "Pesquisou: preço da energia em outubro", "Rodou: ffmpeg -i bruto.mov -c:v libx264 final.mp4"], seconds: 95, done: false, who: "Vera"), width: 440, dark: dark)
            }
            return
        }

        // From Grok Bot's changelog (Alex, 26/10): the rule card, the pumpkin, number columns.
        if dir.hasSuffix("grok") {
            for dark in [false, true] {
                let tag = dark ? "-escuro" : ""
                save("regra\(tag)", VStack(alignment: .leading, spacing: Space.md) {
                    RuleProposalCard(remove: false, kind: .allow, rule: "brew install", replaces: nil, why: "Você disse que eu posso instalar programas com o brew sem perguntar.", status: .pending) { _ in nil }
                    RuleProposalCard(remove: false, kind: .ask, rule: "git push --force", replaces: "git push", why: "Só o push forçado precisa do seu ok.", status: .pending) { _ in nil }
                    RuleProposalCard(remove: false, kind: .allow, rule: "brew install", replaces: nil, why: "", status: .accepted) { _ in nil }
                }, width: 460, dark: dark)
                save("abobora\(tag)", HStack(spacing: Space.md) {
                    ForEach(0..<6, id: \.self) { h in Mascot(seed: MascotShape.seed(shape: MascotShape.pumpkin.rawValue, hue: h * 2), size: 56) }
                }, width: 460, dark: dark)
                save("tabela\(tag)", MarkdownView("| Loja | Preço | Nota |\n|---|---|---|\n| Mercado Livre | R$ 1.264,90 | 4,5 |\n| Magalu | R$ 1.837 | 4 |\n| Amazon | R$ 999,5 | 4,75 |\n| Total | R$ 4.101,40 | — |"), width: 420, dark: dark)
            }
            return
        }

        // A video edit's briefing card (Alex, 30/10).
        if dir.hasSuffix("briefing") {
            let qs = [BriefingCard.Question(prompt: "Que cara de efeito sonoro você quer?", options: ["Vox clássico: papel, foley sutil, whooshes discretos", "Mais pancada: impactos fortes no soco e no giro", "Meio a meio"]),
                      BriefingCard.Question(prompt: "Refaço a camada de efeitos do zero ou aproveito os que já estão?", options: ["Refaz do zero", "Aproveita e reforça"]),
                      BriefingCard.Question(prompt: "Onde entra trilha?", options: ["Abertura", "Viradas", "Fim"], multiple: true),
                      BriefingCard.Question(prompt: "Alguma referência de canal ou vídeo cujo som você curte?", options: [])]
            for dark in [false, true] { save("briefing\(dark ? "-escuro" : "")", BriefingCard(title: "Antes de editar", questions: qs), width: 560, dark: dark) }
            return
        }

        // Apps: your own MCP with its site's icon and the test's answer, and the window to add one (Alex, 30/10).
        if dir.hasSuffix("apps") {
            let made = Date()
            let apps = [
                Connector(id: "a0", kind: "mcp", provider: "playwright", displayName: "Navegador (Playwright)", url: nil, status: "connected", config: ["transport": .string("stdio")], approval: "ask", catalogId: "playwright", createdAt: made),
                Connector(id: "a1", kind: "mcp", provider: "custom", displayName: "Artlist", url: "https://mcp.artlist.io/mcp", status: "connected", config: ["url": .string("https://mcp.artlist.io/mcp")], approval: "ask", catalogId: nil, createdAt: made),
                Connector(id: "a2", kind: "mcp", provider: "custom", displayName: "n8n", url: "https://n8n.io/mcp", status: "connected", config: ["url": .string("https://n8n.io/mcp")], approval: "ask", catalogId: nil, createdAt: made),
                Connector(id: "a3", kind: "mcp", provider: "custom", displayName: "Epidemic Sound", url: "https://www.epidemicsound.com/mcp", status: "connected", config: ["url": .string("https://www.epidemicsound.com/mcp")], approval: "ask", catalogId: nil, createdAt: made),
            ]
            model.appChecks = ["a0": .ok(22), "a1": .ok(12), "a2": .failed("Recusado: o servidor respondeu 401. Confira o token ou a chave do app."), "a3": .checking]
            for dark in [false, true] {
                let t = dark ? "-escuro" : ""
                save("linhas\(t)", VStack(spacing: 0) { ForEach(apps) { ConnectedRow(connector: $0, version: 0) {} } }
                    .background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.surface)), width: 460, dark: dark)
                save("mcp-proprio\(t)", CustomConnectorSheet {}, width: 480, dark: dark)
            }
            return
        }

        // Servers (12/11): the rail with Tudo open, then a server open (its header, its channels and Bots).
        if dir.hasSuffix("servidores") {
            for dark in [false, true] {
                model.openServer(nil)
                save("servidores-tudo\(dark ? "-escuro" : "")", SidebarView(), width: 320 + Layout.serverRail, height: 900, dark: dark)
                model.openServer("folder-yt")
                save("servidores-youtube\(dark ? "-escuro" : "")", SidebarView(), width: 320 + Layout.serverRail, height: 900, dark: dark)
            }
            model.openServer(nil)
            return
        }

        // The list: folders back in Todos, a pinned Bot's role under its name (Alex, 29/10).
        if dir.hasSuffix("lista") {
            for dark in [false, true] { save("lista\(dark ? "-escuro" : "")", SidebarView(), width: 320, height: 900, dark: dark) }
            return
        }

        // The brain's short menu and the team's "Agora" in one line each (Alex, 28/10: "não gostei dessa UI").
        if dir.hasSuffix("modelo") {
            // The made-up account has no engines: the ones in Alex's screenshot (29/10), Codex with its levels.
            model.health = Health(ok: true, version: "dev", model: "cli:claude", providers: [], engines: [
                EngineInfo(id: "cli:claude", kind: "cli", label: "Claude Code", models: [EngineModel(id: "rotate", label: "Inteligente"),
                    EngineModel(id: "opus", label: "Opus"), EngineModel(id: "sonnet", label: "Sonnet"), EngineModel(id: "haiku", label: "Haiku")]),
                EngineInfo(id: "cli:codex", kind: "cli", label: "Codex", models: [
                    EngineModel(id: "gpt-6.1-sol", label: "GPT-6.1 Sol", efforts: ["low", "medium", "high", "xhigh"]),
                    EngineModel(id: "gpt-6.1-mini", label: "GPT-6.1 Mini", efforts: ["low", "medium", "high"])]),
                EngineInfo(id: "cli:opencode", kind: "cli", label: "OpenCode"),
                EngineInfo(id: "cli:antigravity", kind: "cli", label: "Antigravity", models: [EngineModel(id: "gemini-3-pro", label: "Gemini 3 Pro"), EngineModel(id: "gemini-3-flash", label: "Gemini 3 Flash")]),
                EngineInfo(id: "cli:grok", kind: "cli", label: "Grok CLI", models: [EngineModel(id: "grok-4.7", label: "Grok 4.7"), EngineModel(id: "grok-4.7-fast", label: "Grok 4.7 Fast")]),
                EngineInfo(id: "cli:opencode/deepseek", kind: "cli", label: "OpenCode · DeepSeek grátis (computador dos Bots)"),
                EngineInfo(id: "local:ollama/gemma3:4b", kind: "local", label: "Ollama · gemma3:4b"),
            ])
            for dark in [false, true] {
                let t = dark ? "-escuro" : ""
                if var b = model.bots["atlas"] ?? model.myBots.first {
                    let card = { (v: BrainChipMenu) in v.background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.surface)) }
                    b.model = "cli:claude#opus"; model.bots[b.id] = b
                    save("chip\(t)", BrainChip(bot: b), width: 260, dark: dark)
                    save("menu\(t)", card(BrainChipMenu(bot: b)), width: 300, dark: dark)
                    b.model = "cli:claude"; model.bots[b.id] = b
                    save("menu-padrao\(t)", card(BrainChipMenu(bot: b)), width: 300, dark: dark)
                    for (mdl, tag) in [("cli:antigravity#gemini-3-flash", "antigravity"), ("cli:grok", "grok")] {
                        b.model = mdl; model.bots[b.id] = b
                        save("menu-\(tag)\(t)", card(BrainChipMenu(bot: b)), width: 300, dark: dark)
                    }
                    b.model = "cli:codex#gpt-6.1-sol:high"; model.bots[b.id] = b
                    save("menu-codex\(t)", card(BrainChipMenu(bot: b)), width: 300, dark: dark)
                    b.model = nil; model.bots[b.id] = b
                    save("menu-auto\(t)", card(BrainChipMenu(bot: b)), width: 300, dark: dark)
                }
                if let team = model.conversations["team"] {
                    save("agora\(t)", TeamNowList(conversation: team).frame(width: 340).background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.surface)), width: 380, dark: dark)
                }
            }
            return
        }

        // The composer while a Bot works: the light around it (Alex, 29/10, from Cue's glowing chat input).
        if dir.hasSuffix("brilho") {
            for dark in [false, true] {
                let t = dark ? "-escuro" : ""
                save("trabalhando\(t)", Composer(text: .constant(""), placeholder: "Mensagem para Atlas", onStop: {}), width: 620, dark: dark)
                save("parado\(t)", Composer(text: .constant(""), placeholder: "Mensagem para Atlas"), width: 620, dark: dark)
                save("trilha\(t)", StepsLine(steps: ["Leu roteiro.md", "Pesquisou: preço da energia em outubro", "Rodou: ffmpeg -i bruto.mov -c:v libx264 final.mp4"], seconds: 95, done: false, who: "Vera"), width: 440, dark: dark)
            }
            return
        }

        // "Esperando você" as a queue (Alex, 29/10, from Cue's approval card): a few requests of each kind.
        if dir.hasSuffix("fila") {
            let now = Date()
            func ask(_ id: String, _ bot: String, _ conv: String, _ body: String, _ min: Double, _ payload: [String: JSONValue], approval: Bool = true) {
                var p = payload
                if approval { p["approval_id"] = .string("a-\(id)") }
                model.messages[id] = Message(id: id, conversationId: conv, authorKind: "bot", authorBotId: bot, kind: "approval", body: body,
                                             payload: p, status: "done", clientId: nil, createdAt: now.addingTimeInterval(-min * 60))
                model.approvals["a-\(id)"] = Approval(id: "a-\(id)", messageId: id, botId: bot, kind: "shell", summary: body, payload: payload, status: "pending")
            }
            model.approvals = model.approvals.filter { $0.value.status != "pending" }
            ask("f1", "atlas", "c-atlas", "Converter os 12 vídeos da pasta Brutos para MP4", 1,
                ["command": .string("ffmpeg -i Brutos/v08.mov -c:v libx264 -crf 18 Exports/v08.mp4"), "tool": .string("Bash"),
                 "brief": .string("Você pediu os cortes em MP4 para mandar ao cliente hoje.")])
            ask("f2", "lupa", "c-lupa", "Entrar no Mercado Livre com a sua senha", 4, ["floor": .string("credentials"), "tool": .string("browser")])
            ask("f3", "pixel", "c-pixel", "Apagar os rascunhos antigos do relatório", 9, ["command": .string("rm -rf ~/Relatorios/rascunhos"), "tool": .string("Bash")])
            ask("f4", "tom", "c-tom", "Pagar a fatura da Energia (R$ 796,78)", 30, ["floor": .string("money"), "tool": .string("browser")])
            for dark in [false, true] {
                let t = dark ? "-escuro" : ""
                // The question out of the way: the queue with a command on top.
                model.questions = model.questions.filter { $0.value.status != "open" }
                save("mac\(t)", WaitingCenter {}, width: 400, dark: dark)
                let w = model.waitingForYou
                save("iphone\(t)", VStack(alignment: .leading, spacing: Space.sm) {
                    RequestCard(waiting: w[0]) {}
                    ForEach(w.dropFirst().prefix(2), id: \.message.id) { RequestQueueRow(waiting: $0) {} }
                }, width: 370, dark: dark)
                save("senha\(t)", RequestCard(waiting: w.first { $0.message.id == "f2" }!) {}, width: 370, dark: dark)
                save("sem-volta\(t)", RequestCard(waiting: w.first { $0.message.id == "f3" }!) {}, width: 370, dark: dark)
            }
            // Nothing waiting: the quiet line and the week's work by day.
            model.approvals = model.approvals.filter { $0.value.status != "pending" }
            model.questions = model.questions.filter { $0.value.status != "open" }
            for dark in [false, true] { save("mac-trabalho\(dark ? "-escuro" : "")", WaitingCenter {}, width: 420, dark: dark) }
            return
        }

        // The other screens in Editar Bot's style (Alex, 28/10: "leva esse estilo para as outras telas").
        if dir.hasSuffix("telas") {
            for dark in [false, true] {
                let t = dark ? "-escuro" : ""
                if let b = model.bots["atlas"] ?? model.myBots.first { save("painel-bot\(t)", DetailsPanel(bot: b), width: 340, height: 1100, dark: dark) }
                if let team = model.conversations["team"] {
                    save("painel-grupo\(t)", GroupPanel(conversation: team), width: 340, height: 1100, dark: dark)
                    save("agora\(t)", VStack(alignment: .trailing, spacing: Space.md) {
                        TeamNowButton(conversation: team) { _ in }
                        TeamNowList(conversation: team).frame(width: 340).background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.surface))
                    }.padding(Space.lg).background(Color.bg), width: 400, dark: dark)
                    save("membros\(t)", PartSheet(title: "Membros", subtitle: "\(team.botIds.count) Bots") { GroupMembers(conversation: team) { _ in } }, width: 480, dark: dark)
                }
                save("conectar\(t)", ConnectorsSheet(), width: 720, dark: dark)
            }
            return
        }

        // Editar Bot (Alex, 28/10: "ainda não tá legal"), light and dark.
        if dir.hasSuffix("editar") {
            if let b = model.bots["atlas"] ?? model.myBots.first {
                for dark in [false, true] {
                    save("editar\(dark ? "-escuro" : "")", DetailsPanel(bot: b, editor: true), width: 520, dark: dark)
                    save("instrucoes\(dark ? "-escuro" : "")", JobEditor(bot: b), width: 640, dark: dark)
                    save("acordando\(dark ? "-escuro" : "")", ScreenWaking(seed: b.avatarSeed, label: "Abrindo a tela de \(b.name)…").aspectRatio(16 / 10, contentMode: .fit)
                        .background(RoundedRectangle(cornerRadius: Radius.md).fill(Color.surface)).clipShape(RoundedRectangle(cornerRadius: Radius.md)), width: 320, dark: dark)
                    if let lupa = model.myBots.first(where: { model.routines(of: $0.id).isEmpty }) {
                        save("rotinas-vazio\(dark ? "-escuro" : "")", DetailsPanel(bot: lupa), width: 340, height: 700, dark: dark)
                    }
                    if let r = model.routines.values.first { save("rotina\(dark ? "-escuro" : "")", PartSheet(title: "Rotina", width: 460) { RoutineCard(routine: r) }, width: 460, dark: dark) }
                    save("nova-pasta\(dark ? "-escuro" : "")", ServerSheet(), width: 480, height: 760, dark: dark)
                    // The WhatsApp card's two looks, with a made-up QR.
                    let qr: String = {
                        let f = CIFilter(name: "CIQRCodeGenerator")!; f.setValue(Data("https://wa.me/bots-demo".utf8), forKey: "inputMessage")
                        let rep = NSBitmapImageRep(ciImage: f.outputImage!)
                        return "data:image/png;base64," + (rep.representation(using: .png, properties: [:])?.base64EncodedString() ?? "")
                    }()
                    save("whats-qr\(dark ? "-escuro" : "")", QrLoginCard(title: "Conectar o WhatsApp", site: "WhatsApp", state: "waiting", stage: "qr", qr: qr,
                        phone: true, numberFirst: false, screen: false, onAnswer: { _ in }).padding(Space.lg), width: 460, dark: dark)
                    save("whats-codigo\(dark ? "-escuro" : "")", QrLoginCard(title: "Conectar o WhatsApp", site: "WhatsApp", state: "waiting", stage: "code", qr: qr, code: "K7M2-QX9L",
                        steps: "No celular: WhatsApp › Aparelhos conectados › Conectar com número de telefone.", phone: true, numberFirst: false, screen: false, onAnswer: { _ in }).padding(Space.lg), width: 460, dark: dark)
                    save("aviso-sair\(dark ? "-escuro" : "")", ConfirmSheet(symbol: "rectangle.portrait.and.arrow.right", title: "Sair desta equipe?",
                        message: "Você deixa de ver a conversa. Para voltar, só com um convite novo.", action: "Sair da equipe", onCancel: {}, onConfirm: {}), width: 360, dark: dark)
                    save("rotina-aviso\(dark ? "-escuro" : "")", VStack(alignment: .leading, spacing: Space.md) {
                        RoutineNotice(name: "Caça de vagas de editor de YouTube e shorts no X", reason: "o agente do Mac reiniciou no meio desta tarefa", off: false, fallback: "",
                                      action: ("Rodar agora", "play.fill", {}))
                        RoutineNotice(name: "Caça de vagas de editor de YouTube e shorts no X", reason: "o Codex chegou no limite de uso da sua conta", off: true, fallback: "",
                                      action: ("Ligar de novo", "power", {}))
                    }.padding(Space.lg).background(Color.bg), width: 600, dark: dark)
                }
            }
            return
        }

        // Iago's redesign of the group's sheets and the Bot picker (26/10), dark like his mockup.
        if dir.hasSuffix("abas") {
            if let team = model.conversations["team"] {
                save("membros", PartSheet(title: "Membros", subtitle: "\(team.botIds.count) Bots") { GroupMembers(conversation: team) { _ in } }, width: 480, dark: true)
                let others = model.myBots.filter { !team.botIds.contains($0.id) && !$0.hidden }
                save("seletor", SearchPicker(items: model.botPickItems(others), footer: "Entra como seu Bot, com o seu nome") { _ in }, width: 320, dark: true)
                save("lider", PartSheet(title: "Líder e cargos") { TeamSetup(conversation: team) }, width: 480, dark: true)
            }
            save("esperando", WaitingCenter {}, width: 400, dark: true)
            // A topic (Topics.swift): its card in the chat and its header, with what's freed in it.
            let json = #"{"id":"tp1","conversation_id":"team","author_kind":"user","author_bot_id":null,"kind":"text","body":"Episódio 4","payload":{"topic":{"title":"Episódio 4","state":"open","decide":true,"allow":["python3 /Users/pessoa1/Edicao/ep4/scripts/","ffmpeg"]}},"status":"done","client_id":null,"created_at":"2026-10-26T15:00:00Z"}"#
            if let root = try? JSONDecoder.botd.decode(Message.self, from: Data(json.utf8)) {
                model.messages[root.id] = root
                if let t = model.topic(root) {
                    save("topico", VStack(alignment: .leading, spacing: Space.md) { TopicCard(message: root) {}; TopicHeader(topic: t) }, width: 420, dark: true)
                }
                save("novo-topico", NewTopicSheet(conversationId: "team"), width: 420, dark: true)
            }
            if let b = model.bots["atlas"] ?? model.myBots.first { save("editar-bot", BotEditSheet(bot: b), width: 400, dark: true) }
            save("transcricao-vazia", CallTranscriptSheet(lines: [], botName: "Atlas"), width: 460, dark: true)
            if let g = model.conversations["g-colegas"] { save("quadro-vazio", PartSheet(title: "Quadro de tarefas", width: 560) { TeamBoard(conversation: g) }, width: 560, dark: true) }
            if let g = model.conversations["g-colegas"] ?? model.conversations["team"] {
                save("pessoas", PartSheet(title: "Pessoas", width: 460) { GroupPeopleSection(conversation: g) }, width: 460, dark: true)
            }
            return
        }

        // Tela 4, Hoje e Ajuste: the card with the player. The two MP4s come from record_compare, copied into the
        // folder as lado-a-lado.mp4 and um-em-cima.mp4 (an iPhone recording: 390×844 at 2x).
        if dir.hasSuffix("tela4") {
            let urls = ["side": "\(dir)/lado-a-lado.mp4", "stacked": "\(dir)/um-em-cima.mp4"]
            let video = CompareVideo(side: .init(fileId: "side", width: 1576, height: 1688), stacked: .init(fileId: "stacked", width: 780, height: 3392),
                                     arrangement: .side) { id in urls[id].map { URL(fileURLWithPath: $0) } }
            let card = ApprovalCard(kind: .step, title: "animação da folha Meus dados", detail: "").asking("Bento", ink: BotHue.inkColor(for: "hue:3"))
                .comparing(video) { _ in }
            save("4-hoje-ajuste", card, width: 520)
            return
        }

        // Every page of Ajustes, advanced mode on (Alex, 25/10: "as configurações completas não me agradam").
        if dir.hasSuffix("ajustes") {
            let was = UserDefaults.standard.bool(forKey: AppModel.advancedKey)
            UserDefaults.standard.set(true, forKey: AppModel.advancedKey)
            var rules = model.reviewRules
            rules.policy = "- Rodar os testes e instalar pacotes do projeto"
            rules.allow = ["npm test", "git status"]; rules.ask = ["git push"]
            model.reviewRules = rules
            model.localExecution = "auto_review"
            for page in SettingsView.Page.allCases where page != .plugins {
                UserDefaults.standard.set(page.rawValue, forKey: "previewSettingsPage")
                save(page.rawValue, SettingsView(snapshot: true), width: 960, height: 1100)
            }
            UserDefaults.standard.set(was, forKey: AppModel.advancedKey)
            UserDefaults.standard.removeObject(forKey: "previewSettingsPage")
            return
        }

        // Tela 3, Menos pedidos de ok: Ajustes › Aprovações, the sent line with Desfazer, the draft's caption.
        if dir.hasSuffix("tela3") {
            UserDefaults.standard.set("Comandos no Mac", forKey: "previewSettingsPage")
            var rules = model.reviewRules
            rules.policy = "- Pode rodar os testes e instalar pacotes do projeto\n- Nunca apagar arquivos fora da pasta do projeto"
            rules.allow = ["npm test", "git status"]; rules.ask = ["git push"]
            model.reviewRules = rules
            model.localExecution = "auto_review"
            save("3-aprovacoes-ajustes", SettingsView(snapshot: true), width: 760, height: 1500)
            UserDefaults.standard.removeObject(forKey: "previewSettingsPage")
            let lines = VStack(alignment: .leading, spacing: Space.lg) {
                SentLine("Enviado no Pessoa2 Exemplo (WhatsApp) · “Amanhã chego às 10!”", until: .now.addingTimeInterval(6.5)) {}
                SentLine("Enviado no Pessoa2 Exemplo (WhatsApp) · “Amanhã chego às 10!”") {}
                SentLine("Envio desfeito: não foi para Pessoa2 Exemplo (WhatsApp).", undone: true) {}
            }
            save("3-enviado-desfazer", lines, width: 520)
            save("3-rascunho-legenda", DraftCard(channel: .message, to: "Família", subject: "", body: "Oi, gente! Domingo o almoço é aqui em casa, 13h.", note: "",
                                                 status: .pending, sendsVia: "WhatsApp", bot: "Pixel", onSend: { _ in }, onCopy: { _ in }, onDiscard: {}), width: 560)
            return
        }

        // Codex with its models and reasoning (item 16).
        if var h = model.health {
            h.engines = h.engines?.map { e -> EngineInfo in
                guard e.id == "cli:codex" else { return e }
                var c = EngineInfo(id: e.id, kind: e.kind, label: e.label, ready: true)
                c.models = [EngineModel(id: "rotate", label: "Inteligente"),
                            EngineModel(id: "gpt-6.1-sol", label: "GPT-6.1-Sol", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"]),
                            EngineModel(id: "gpt-6-astra", label: "GPT-6-Astra", efforts: ["low", "medium", "high"])]
                return c
            }
            model.health = h
        }
        if var b = model.bots["pixel"] {
            b.model = "cli:codex#gpt-6.1-sol:high"
            model.bots[b.id] = b
            save("16-codex-raciocinio", DetailsPanel(bot: b, editor: true), width: 480, height: 760)
        }

        // "@" with the tools (item 19).
        let options = model.mentionOptions("c-pixel", bots: [], typed: "")
        save("19-arroba-ferramentas", MentionSuggestions(options: options) { _ in }, width: 420)

        // The call's voices, with and without your keys (item 18).
        let call = CallSession(model: model, conversationId: "c-pixel")
        call.keyNames = ["ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID", "OPENAI_API_KEY"]
        save("18-vozes-com-chave", VoiceList(session: call), width: 420)
        let bare = CallSession(model: model, conversationId: "c-pixel")
        save("18-vozes-sem-chave", VoiceList(session: bare), width: 420)

        // Connecting WhatsApp straight: the code card, without "Prefiro assumir a tela".
        let wa = QrLoginCard(title: "Conectar o WhatsApp", site: "WhatsApp", state: "waiting", stage: "code", code: "K7Q2-M9XA",
                             steps: "No WhatsApp do celular: Aparelhos conectados › Conectar um aparelho › Conectar com número de telefone, e digite este código.",
                             phone: true, numberFirst: false, screen: false) { _ in }
        save("whatsapp-codigo", wa, width: 420)

        // "Sempre permitir comandos como este" (item 4).
        let cmd = "cd /Users/g/proj && python3 scripts/sync.py --id 4512 --since 2026-10-24"
        let ap = Approval(id: "a-demo", messageId: "m-demo", botId: "pixel", kind: "shell", summary: "",
                          payload: ["command": .string(cmd), "tool": .string("Bash")], status: "pending")
        if let rule = model.alwaysRule(ap) {
            let card = ApprovalCard(kind: .command, title: "Sincronizar os pedidos de hoje", detail: cmd, always: (rule.label, rule.explains))
            save("4-sempre-permitir-como-este", card, width: 460)
        }

        // A routine woken by a WhatsApp message.
        let r = Routine(id: "r-demo", botId: "pixel", name: "Atendimento SendBoss", cron: "", timezone: "America/Sao_Paulo",
                        instructions: "Aperte o botão certo do funil no SendBoss.", enabled: true, nextRunAt: nil, lastRunAt: nil, createdAt: .now,
                        trigger: "message", triggerConfig: ["network": .string("WhatsApp"), "per_hour": .number(200)])
        save("rotina-mensagem", RoutineCard(routine: r), width: 460)

        // Questions with options (item 24): one answer, and several.
        save("24-pergunta-opcoes", QuestionCard(prompt: "Qual destes clientes eu atendo primeiro?",
                                                options: ["Ana Souza, pediu orçamento ontem", "Loja do João, quer marcar visita", "Carla, perguntou sobre parcelamento"]), width: 520)
        save("24-pergunta-varias", QuestionCard(prompt: "Quais redes eu incluo no relatório?", options: ["Instagram", "TikTok", "YouTube", "LinkedIn"], multiple: true), width: 520)

        // Modo direto, in Ajustes › Aparência (item 10).
        UserDefaults.standard.set("Aparência", forKey: "previewSettingsPage")
        save("10-modo-direto-ajustes", SettingsView(snapshot: true), width: 760, height: 900)
        UserDefaults.standard.removeObject(forKey: "previewSettingsPage")
    }
}
#endif
