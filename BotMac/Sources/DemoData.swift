// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import Foundation

#if DEBUG
/// `-previewDemo YES` (debug builds only): a made-up account to look at the screens (screenshots,
/// the simulator) without signing in or touching anyone's data. Nothing is saved anywhere.
enum DemoData {
    static var on: Bool { UserDefaults.standard.bool(forKey: "previewDemo") }
    static let demoPageId = "p-demo"
    /// The demo's living page: version 4, two blocks just updated by Pixel (the green marks).
    static var demoPage: Page {
        Page(id: demoPageId, conversationId: "c-pixel", botId: "pixel", title: "Canal Exemplo: semana 43",
             html: #"<p class="lead" data-b="a1">Quatro episódios na semana: três no prazo e um esperando o cliente.</p>"#
                + #"<div class="stats" data-b="a2"><div class="stat"><b>4</b><span>episódios na semana</span><em class="up">+1 vs semana 42</em></div><div class="stat"><b>75%</b><span>entregues no prazo</span><em class="warn">meta 90%</em></div><div class="stat"><b>13,2 mil</b><span>views no Shorts</span><em class="up">+38%</em></div><div class="stat"><b>2 d</b><span>de atraso no EP 216</span><em class="down">cliente</em></div></div>"#
                + #"<h2 data-b="a3">Onde está o tempo</h2><div class="tabs" data-b="a4"><section data-tab="Por etapa"><ul class="bars"><li data-value="14"><span>Edição</span><b>14 h · 4 eps</b></li><li data-value="6"><span>Cor e som</span><b>6 h</b></li><li data-value="3.5"><span>Revisão do cliente</span><b>3,5 h</b></li><li data-value="2"><span>Shorts</span><b>2 h · 6 cortes</b></li></ul></section><section data-tab="Por episódio"><ul class="bars"><li data-value="7"><span>EP 214</span><b>7 h</b></li><li data-value="6"><span>EP 215</span><b>6 h</b></li><li data-value="8.5"><span>EP 216</span><b>8,5 h</b></li><li data-value="4"><span>EP 217</span><b>4 h</b></li></ul></section></div>"#
                + #"<figure data-b="c1" data-chart='{"type":"bar","title":"Episódios entregues por semana","labels":["S39","S40","S41","S42","S43"],"series":[{"name":"Entregues","values":[3,4,2,4,3]},{"name":"Meta","values":[4,4,4,4,4]}]}'></figure>"#
                + #"<div class="grid" data-b="a5"><div class="card"><h3>O que funcionou</h3><p>Cortes do Shorts no mesmo dia da entrega puxaram as views.</p></div><div class="card"><h3>O que travou</h3><p>A aprovação do cliente no Frame.io levou dois dias no EP 216.</p></div><div class="card"><h3>Próximo passo</h3><p>Lembrete automático ao cliente 24 h depois de subir o corte.</p></div></div>"#
                + #"<h2 data-b="a6">Entregas</h2><table data-b="a7"><tr><th>Episódio</th><th>Status</th><th>Prazo</th></tr><tr><td>EP 214</td><td>Entregue</td><td>seg</td></tr><tr><td>EP 215</td><td>Entregue</td><td>ter</td></tr><tr><td>EP 216</td><td>Esperando o cliente</td><td>qua</td></tr><tr><td>EP 217</td><td>Em edição</td><td>sex</td></tr></table>"#
                + #"<p class="sources" data-b="a8"><a href="https://frame.io">Frame.io</a><a href="https://youtube.com">YouTube Studio</a></p>"#,
             version: 4, changed: ["a2"], createdAt: Date().addingTimeInterval(-3 * 86_400), updatedAt: Date().addingTimeInterval(-300))
    }

    /// The engines a Mac like Alex's has: some ready, some still to set up (screenshots of Cérebro).
    static let health = Health(ok: true, version: "demo", model: "cli:claude", providers: [], engines: [
        EngineInfo(id: "cli:claude", kind: "cli", label: "Claude Code",
                   models: [EngineModel(id: "rotate", label: "Inteligente"), EngineModel(id: "haiku", label: "Haiku"), EngineModel(id: "sonnet", label: "Sonnet"), EngineModel(id: "opus", label: "Opus")],
                   update: EngineVersionUpdate(current: "2.1.304", latest: "2.1.306"),
                   // The plan's use, for the sidebar's meters, Início's card and the widget (Alex, 14/11).
                   limits: [EngineLimits(windows: [
                       .init(kind: "5h", used: 42, resetsAt: ISO8601DateFormatter().string(from: .now.addingTimeInterval(2 * 3600))),
                       .init(kind: "week", used: 18, resetsAt: ISO8601DateFormatter().string(from: .now.addingTimeInterval(3 * 86400))),
                   ])]),
        EngineInfo(id: "cli:opencode", kind: "cli", label: "OpenCode"),
        EngineInfo(id: "cli:antigravity", kind: "cli", label: "Antigravity"),
        EngineInfo(id: "cli:grok", kind: "cli", label: "Grok CLI", update: EngineVersionUpdate(current: "1.0.52", latest: "1.0.62")),
        EngineInfo(id: "vm:opencode", kind: "cli", label: "OpenCode · DeepSeek grátis (computador dos Bots)"),
        EngineInfo(id: "cli:codex", kind: "cli", label: "Codex", ready: false, setup: "Entre com sua conta do ChatGPT."),
        EngineInfo(id: "local:lmstudio", kind: "local", label: "LM Studio", ready: false, setup: "Instale o LM Studio (lmstudio.ai), baixe um modelo e ligue o servidor local (Developer → Start Server)."),
        EngineInfo(id: "local:ollama", kind: "local", label: "Ollama", ready: false, setup: "Abra o Ollama e baixe um modelo, por exemplo no Terminal: ollama pull qwen3"),
    ])
    /// A long board (Alex, 25/10: it didn't scroll on the iPhone past the first screen).
    static func longBoard(_ at: Date) -> [TeamItem] {
        var list: [TeamItem] = []
        for i in 1...16 {
            let status = i % 3 == 0 ? "done" : i % 3 == 1 ? "todo" : "doing"
            list.append(TeamItem(id: "tx\(i)", conversationId: "team", kind: "task", title: "Tarefa de exemplo \(i)",
                                 body: "Uma linha de detalhe para a tarefa \(i), como as do quadro de verdade.",
                                 status: status, assigneeBotId: nil, authorBotId: "kirk", position: Double(3 + i), createdAt: at))
        }
        return list
    }
    static func snapshot() -> Snapshot {
        let now = Date()
        func ago(_ min: Double) -> Date { now.addingTimeInterval(-min * 60) }
        func bot(_ id: String, _ name: String, _ label: String, _ seed: String, _ min: Double) -> Bot {
            Bot(id: id, name: name, label: label, description: "", avatarSeed: seed, avatarUrl: nil, model: id == "kirk" ? "cli:claude#rotate" : nil, pinned: false, hidden: false, createdAt: ago(min + 5000))
        }
        var bots = [
            // Some dressed and with other eyes (MascotLook), so the screenshots show them.
            bot("pixel", "Pixel", "CEO", "m:2:4:sunglasses", 900), bot("kirk", "Kirk", "Editor", "m:0:1:beret,glasses", 800), bot("nara", "Nara", "Decupagem e roteiro", "m:5:7:flower,beads", 700),
            bot("tom", "Tom", "Áudio e trilha", "m:3:9:headphones", 600), bot("iris", "Iris", "Cor e finalização", "m:6:3:bowTie,frog", 500), bot("lena", "Lena", "Legendas e redes", "m:9:11:scarf,sleepy", 400),
            bot("atlas", "Atlas", "Financeiro", "m:4:6:ovalGlasses", 300), bot("lupa", "Lupa", "Pesquisadora", "m:8:2", 200),
        ]
        // Atlas paused, with work waiting (Fila).
        if let i = bots.firstIndex(where: { $0.id == "atlas" }) { bots[i].paused = true }
        func direct(_ b: Bot, _ min: Double, read: Bool = true) -> Conversation {
            Conversation(id: "c-\(b.id)", kind: "direct", title: nil, botIds: [b.id], lastMessageAt: ago(min), lastReadAt: read ? now : ago(min + 1),
                         // `-previewDraft "texto"`: Pixel's chat opens with that typed, to see the send button.
                         draft: b.id == "pixel" ? UserDefaults.standard.string(forKey: "previewDraft") ?? "" : "", createdAt: ago(5000))
        }
        var convs = bots.map { direct($0, Double(["pixel": 2, "kirk": 30, "nara": 40, "tom": 50, "iris": 60, "lena": 8, "atlas": 90, "lupa": 120][$0.id] ?? 100), read: $0.id != "lena") }
        convs.append(Conversation(id: "team", kind: "group", title: "Edição de Vídeos", botIds: ["kirk", "nara", "tom", "iris", "lena"], lastMessageAt: ago(5), lastReadAt: now,
                                  draft: "", createdAt: ago(3000), leaderBotId: "kirk",
                                  team: TeamInfo(roles: ["kirk": "Líder e montagem", "nara": "Decupagem e roteiro", "tom": "Áudio e trilha", "iris": "Cor e finalização", "lena": "Legendas e redes"],
                                                 about: "Edição dos vídeos da produtora")))
        // Two pinned: they show big at the top of the list.
        for i in convs.indices where ["c-pixel", "c-iris"].contains(convs[i].id) { convs[i].pinned = true }
        // A folder: a section of the list of its own (a category).
        convs.append(Conversation(id: "folder-fin", kind: "group", title: "Finanças", botIds: ["atlas", "lupa"], lastMessageAt: ago(90), lastReadAt: now,
                                  draft: "", createdAt: ago(4000), team: TeamInfo(folder: true, icon: "F", hue: 9)))
        // A server (12/11): a folder with its icon, colour and what the project is.
        convs.append(Conversation(id: "folder-yt", kind: "group", title: "YouTube", botIds: ["kirk", "nara", "tom", "iris", "lena"], lastMessageAt: ago(5), lastReadAt: now,
                                  draft: "", createdAt: ago(4500), team: TeamInfo(about: "Canal sobre GTA 6 para quem joga no console. Tom leve e direto.", folder: true, icon: "▶️", hue: 0)))
        func msg(_ id: String, _ conv: String, _ who: String?, _ body: String, _ min: Double) -> Message {
            Message(id: id, conversationId: conv, authorKind: who == nil ? "user" : "bot", authorBotId: who, kind: "text", body: body, payload: [:], status: "done", clientId: nil, createdAt: ago(min))
        }
        var messages = [
            msg("m1", "team", "kirk", "Montei o quadro: cinco tarefas, uma para cada função. @Nara, você abre o fluxo com a decupagem.", 6),
            msg("m2", "team", "nara", "Fico com a decupagem e o roteiro de edição, Kirk.", 5),
            msg("m2b", "team", "nara", "Já separei as melhores tomadas do bruto.", 4.8),
            msg("m2c", "team", "nara", "Te mando o roteiro em 10 minutos.", 4.6),
            Message(id: "m2t1", conversationId: "team", authorKind: "user", authorBotId: nil, kind: "text",
                    body: "Separa também as tomadas do drone, se tiver.", payload: [:], status: "done", clientId: nil, createdAt: ago(4.7), threadParentId: "m2b"),
            Message(id: "m2t2", conversationId: "team", authorKind: "bot", authorBotId: "nara", kind: "text",
                    body: "Tem três do drone. Coloquei na pasta Tomadas/drone.", payload: [:], status: "done", clientId: nil, createdAt: ago(4.65), threadParentId: "m2b"),
            Message(id: "m2d", conversationId: "team", authorKind: "system", authorBotId: nil, kind: "text",
                    body: "@Tom Quadro: a tarefa “Trilha do episódio 4” agora é sua, por Kirk. Comece por ela.", payload: ["board": .string("t-demo")],
                    status: "done", clientId: nil, createdAt: ago(4.4)),
            msg("m3", "c-lena", "lena", "Terminei as legendas do episódio 3. Quer revisar antes de eu gerar os cortes?", 8),
            msg("m4", "c-pixel", "pixel", "Bom dia, Alex. Hoje tem a entrega do Canal Exemplo às 16h.", 2),
        ]
        // Lena stopped before finishing: the "Parei por aqui" card.
        messages.append(Message(id: "m3s", conversationId: "c-lena", authorKind: "bot", authorBotId: "lena", kind: "status",
                                body: "Parei: fiquei 12 minutos sem avançar. Me peça de novo, se quiser, talvez de outro jeito.", payload: [:],
                                status: "error", clientId: nil, createdAt: ago(7)))
        // Pixel's answer came with its steps, now done: the "Feito" card.
        messages.append(Message(id: "m7", conversationId: "c-pixel", authorKind: "bot", authorBotId: "pixel", kind: "status", body: "Passo a passo",
                                payload: ["run_id": .string("r-pixel"), "done": .bool(true), "seconds": .number(14),
                                          "steps": .array(["Leu a agenda de hoje", "Conferiu o prazo no Frame.io"].map { .string($0) })],
                                status: "done", clientId: nil, createdAt: ago(1.9)))
        // Lena wrote several while you were away: one line for them in the list (digest.ts).
        if let i = messages.firstIndex(where: { $0.id == "m3" }) {
            messages[i].payload["digest"] = .object(["text": .string("Legendas do episódio 3 prontas; cortes esperando sua revisão"), "count": .number(3)])
        }
        // Steps cards (plan.ts): Kirk's cut going on, and a finished one folded in Pixel's chat.
        let step = { (t: String, s: String) -> JSONValue in .object(["text": .string(t), "status": .string(s)]) }
        let iso = { (m: Double) -> JSONValue in .string(ago(m).ISO8601Format()) }
        messages.append(Message(id: "m-plan", conversationId: "c-kirk", authorKind: "bot", authorBotId: "kirk", kind: "widget", body: "Etapas",
                                payload: ["plan": .object(["run_id": .string("r-kirk"), "started_at": iso(3), "steps": .array([
                                    step("Baixar o bruto do Frame.io", "completed"), step("Sincronizar as duas câmeras", "completed"),
                                    step("Tirar silêncios e falsos começos", "in_progress"), step("Trocar câmeras e J-cuts", "pending"),
                                    step("Exportar e mandar para revisão", "pending")])])],
                                status: "done", clientId: nil, createdAt: ago(2.9)))
        messages.append(Message(id: "m-plan2", conversationId: "c-pixel", authorKind: "bot", authorBotId: "pixel", kind: "widget", body: "Etapas",
                                payload: ["plan": .object(["run_id": .string("r-pixel"), "started_at": iso(14), "finished_at": iso(2), "outcome": .string("done"), "steps": .array([
                                    step("Ler a agenda", "completed"), step("Conferir o prazo", "completed"), step("Escrever o resumo", "completed")])])],
                                status: "done", clientId: nil, createdAt: ago(1.85)))
        // A key Lupa asks for (keys.ts): the safe field, and one already saved, folded to its last 4.
        let keyAsk = { (n: String, why: String, hint: String, st: String, l4: String?) -> [String: JSONValue] in
            var k: [String: JSONValue] = ["name": .string(n), "why": .string(why), "hint": .string(hint), "status": .string(st)]
            if let l4 { k["last4"] = .string(l4) }
            return ["key_request": .object(k), "html": .string("<p>Chave</p>")]
        }
        messages.append(Message(id: "m-key2", conversationId: "c-lupa", authorKind: "bot", authorBotId: "lupa", kind: "widget", body: "Chave NOTION_TOKEN",
                                payload: keyAsk("NOTION_TOKEN", "", "", "saved", "x9Qa"), status: "done", clientId: nil, createdAt: ago(1.83)))
        messages.append(Message(id: "m-key", conversationId: "c-lupa", authorKind: "bot", authorBotId: "lupa", kind: "widget", body: "Chave ELEVENLABS_KEY",
                                payload: keyAsk("ELEVENLABS_KEY", "Para gerar a narração do episódio com a sua voz clonada.", "elevenlabs.io › Developers › API Keys", "pending", nil),
                                status: "done", clientId: nil, createdAt: ago(1.82)))
        // Organizing the inbox (gmail-organize.ts): Lupa's plan, waiting for Testar com 50.
        let mail = { (f: String, s: String) -> JSONValue in .object(["from": .string(f), "subject": .string(s)]) }
        messages.append(Message(id: "m-gmail", conversationId: "c-lupa", authorKind: "bot", authorBotId: "lupa", kind: "widget", body: "Arquivar (tirar da caixa de entrada): 1.284 e-mails",
                                payload: ["gmail_plan": .object(["query": .string("category:promotions older_than:30d"), "action": .string("archive"), "why": .string("Promoções com mais de 30 dias"),
                                    "total": .number(1284), "capped": .bool(false), "status": .string("proposed"), "done": .number(0),
                                    "sample": .array([mail("Amazon", "Ofertas do dia para você"), mail("iFood", "Cupom de R$ 15 só hoje"), mail("Netshoes", "Black Week antecipada"), mail("Zara", "Nova coleção chegou")])]),
                                    "html": .string("<p>Plano</p>")], status: "done", clientId: nil, createdAt: ago(1.81)))
        // A living page from Pixel (its card), and the line when it updated it (pages: demoPage).
        messages.append(Message(id: "m-page", conversationId: "c-pixel", authorKind: "bot", authorBotId: "pixel", kind: "widget", body: "Canal Exemplo: semana 43",
                                payload: ["page": .object(["id": .string(demoPageId), "title": .string("Canal Exemplo: semana 43"), "version": .number(1)]), "html": .string("<p>Página</p>")],
                                status: "done", clientId: nil, createdAt: ago(1.8)))
        messages.append(Message(id: "m-page2", conversationId: "c-pixel", authorKind: "bot", authorBotId: "pixel", kind: "widget", body: "Atualizei",
                                payload: ["page_update": .object(["id": .string(demoPageId), "title": .string("Canal Exemplo: semana 43"), "version": .number(4), "changed": .number(2)]), "html": .string("<p>Atualizei</p>")],
                                status: "done", clientId: nil, createdAt: ago(1.75)))
        // Atlas waits for you on a command; Lupa's was approved: the approval cards, both ways.
        messages.append(Message(id: "m8", conversationId: "c-atlas", authorKind: "bot", authorBotId: "atlas", kind: "approval", body: "Rodar no seu Mac?",
                                payload: ["command": .string("rm ~/Downloads/extrato-setembro.csv"), "tool": .string("Bash"), "approval_id": .string("a1"),
                                          "paused_by": .string("Sempre perguntar: “rm”")], status: "done", clientId: nil, createdAt: ago(1)))
        messages.append(Message(id: "m9", conversationId: "c-lupa", authorKind: "bot", authorBotId: "lupa", kind: "approval", body: "Rodar no seu Mac?",
                                payload: ["command": .string("open -a Safari https://reddit.com/r/videography"), "tool": .string("Bash"), "approval_id": .string("a2"),
                                          "paused_by": .string("Suas regras do Decidir por mim")], status: "done", clientId: nil, createdAt: ago(20)))
        // Tom wants a sign-in: the login card.
        messages.append(msg("m10", "c-tom", nil, "abre meu Discord", 3))
        messages.append(msg("m11", "c-tom", "tom", "O Discord pediu login aqui. Tudo o que você digitar vai direto pra página, e eu não vejo nada.", 2.5))
        messages.append(Message(id: "m12", conversationId: "c-tom", authorKind: "bot", authorBotId: "tom", kind: "status", body: "Entrar no Discord",
                                payload: ["login": .string("waiting"), "site": .string("Discord"), "host": .string("discord.com"), "onepassword": .bool(true)]
                                    // `-previewLoginCode YES`: a code card instead (the boxes, for screenshots).
                                    .merging(UserDefaults.standard.bool(forKey: "previewLoginCode") ? ["fields": .array([.object(["key": .string("code")])])] : [:]) { $1 },
                                status: "done", clientId: nil, createdAt: ago(2.4)))
        // Kirk at work: your request, and the live "Passo a passo" the working card shows.
        messages.append(msg("m5", "c-kirk", nil, "Monta o corte 1 do episódio 4 com a decupagem da Nara", 3))
        // A voice message of yours (VoiceMessage): the player, and its words under it.
        var speech: [JSONValue] = []
        for i in 0..<48 { let v: Int = i % 11 == 0 ? 12 : 30 + (i * 37) % 70; speech.append(.number(Double(v))) }
        messages.append(Message(id: "m5v", conversationId: "c-kirk", authorKind: "user", authorBotId: nil, kind: "text",
                                body: "Ah, e usa a trilha nova que o Tom mandou ontem, a do violão. Deixa ela baixinha embaixo das falas e sobe só na abertura.",
                                payload: ["voice": .object(["duration": .number(14.2), "peaks": .array(speech), "transcribed": .bool(true)]),
                                          "attachments": .array([.object(["file_id": .string("f-voz"), "name": .string("Mensagem de voz.m4a"),
                                                                          "path": .string("anexos/mensagem-de-voz.m4a"), "mime": .string("audio/mp4")])])],
                                status: "done", clientId: nil, createdAt: ago(2.7)))
        messages.append(Message(id: "m6", conversationId: "c-kirk", authorKind: "bot", authorBotId: "kirk", kind: "status", body: "Passo a passo",
                                payload: ["run_id": .string("r-kirk"), "steps": .array(["Leu a decupagem da Nara", "Abriu o projeto no Premiere", "Montou as 12 primeiras cenas", "Ajustando os cortes do segundo bloco"].map { .string($0) })],
                                status: "done", clientId: nil, createdAt: ago(2.5)))
        for b in bots where !["lena", "pixel", "kirk", "atlas", "lupa", "tom"].contains(b.id) { messages.append(msg("m-\(b.id)", "c-\(b.id)", b.id, "Tranquilo, Alex. Fico no aguardo.", 40)) }
        let items = [
            TeamItem(id: "t1", conversationId: "team", kind: "task", title: "Decupar o bruto do episódio 4", body: "", status: "doing", assigneeBotId: "nara", authorBotId: "kirk", position: 1, createdAt: ago(6)),
            TeamItem(id: "t2", conversationId: "team", kind: "task", title: "Montagem do corte 1", body: "", status: "todo", assigneeBotId: "kirk", authorBotId: "kirk", position: 2, createdAt: ago(6)),
            TeamItem(id: "t3", conversationId: "team", kind: "task", title: "Legendas do episódio 3", body: "", status: "done", assigneeBotId: "lena", authorBotId: "kirk", position: 3, createdAt: ago(6)),
        ] + longBoard(ago(6)) + [
            TeamItem(id: "n1", conversationId: "team", kind: "note", title: "Ordem do fluxo", body: "Nara → Kirk → Tom e Iris → Lena. Nada é publicado sem o Alex.", status: "todo", assigneeBotId: nil, authorBotId: "kirk", position: 1, createdAt: ago(6)),
        ]
        // A question with several answers (checked letters and Concluído).
        messages.append(Message(id: "m-atlas-ask", conversationId: "c-atlas", authorKind: "user", authorBotId: nil, kind: "text", body: "Quanto falta receber das notas de outubro?", payload: [:], status: "done", clientId: nil, createdAt: ago(42)))
        messages.append(Message(id: "m-atlas-pixel", conversationId: "c-atlas", authorKind: "bot", authorBotId: "pixel", kind: "text", body: "Fecha o fluxo de caixa da semana para a reunião de sexta?", payload: [:], status: "done", clientId: nil, createdAt: ago(7)))
        messages.append(Message(id: "m-q", conversationId: "c-pixel", authorKind: "bot", authorBotId: "pixel", kind: "question", body: "Quais seções o relatório deve ter?",
                                payload: ["question_id": .string("q-multi"), "multiple": .bool(true)], status: "done", clientId: nil, createdAt: ago(0.5)))
        var snap = Snapshot(bots: bots, conversations: convs, messages: messages,
                            questions: [Question(id: "q-multi", messageId: "m-q", botId: "pixel", prompt: "Quais seções o relatório deve ter?",
                                                 options: ["Receita e gastos", "Contratações da semana", "Lançamentos do produto", "Pedidos aos investidores"],
                                                 allowCustom: true, answer: nil, status: "open")],
                        approvals: [Approval(id: "a1", messageId: "m8", botId: "atlas", kind: "shell", summary: "Rodar no seu Mac?", payload: ["command": .string("rm ~/Downloads/extrato-setembro.csv"), "tool": .string("Bash")], status: "pending"),
                                    Approval(id: "a2", messageId: "m9", botId: "lupa", kind: "shell", summary: "Rodar no seu Mac?", payload: ["command": .string("open -a Safari https://reddit.com/r/videography"), "tool": .string("Bash")], status: "approved")],
                        runs: [Run(id: "r-kirk", botId: "kirk", conversationId: "c-kirk", model: "cli:claude", status: "running", createdAt: ago(3), startedAt: ago(3)),
                               Run(id: "r-nara-team", botId: "nara", conversationId: "team", model: "cli:claude", status: "running", createdAt: ago(1), startedAt: ago(1)),
                               Run(id: "r-tom-team", botId: "tom", conversationId: "team", model: "cli:claude", status: "running", createdAt: ago(1), startedAt: ago(1)),
                               Run(id: "r-atlas-1", botId: "atlas", conversationId: "c-atlas", model: "cli:claude", status: "queued", createdAt: ago(42), triggerMessageId: "m-atlas-ask"),
                               Run(id: "r-atlas-2", botId: "atlas", conversationId: "c-atlas", model: "cli:claude", status: "queued", createdAt: ago(7), triggerMessageId: "m-atlas-pixel")], files: [], teamItems: items)
        // `-previewMoreWaiting YES`: two more approvals, for "Esperando você" with a queue and a Bot-coloured Permitir.
        if UserDefaults.standard.bool(forKey: "previewMoreWaiting") {
            for (id, conv, bot, body, min) in [("w1", "c-atlas", "atlas", "Mandar o fluxo de caixa da semana para a Bia por e-mail?", 0.2),
                                               ("w2", "c-lena", "lena", "Publicar as legendas do episódio 3 no YouTube?", 4.0)] {
                snap.messages.append(Message(id: "m-\(id)", conversationId: conv, authorKind: "bot", authorBotId: bot, kind: "approval", body: body,
                                             payload: ["approval_id": .string("a-\(id)"), "tool": .string("Gmail")], status: "done", clientId: nil, createdAt: ago(min)))
                snap.approvals.append(Approval(id: "a-\(id)", messageId: "m-\(id)", botId: bot, kind: "tool", summary: body, payload: [:], status: "pending"))
            }
        }
        // A group with colleagues (migration 49): yours, with Pixel and Lupa, and two people who joined by the link.
        snap.conversations.append(Conversation(id: "g-colegas", kind: "group", title: "Lançamento do curso", botIds: ["pixel", "lupa"], lastMessageAt: ago(1), lastReadAt: now,
                                               // `-previewGroupDraft "@"`: the group opens with that typed, to see the "@" list.
                                               draft: UserDefaults.standard.string(forKey: "previewGroupDraft") ?? "", createdAt: ago(2000), userId: "demo-me"))
        func person(_ id: String, _ who: String?, _ body: String, _ min: Double) -> Message {
            Message(id: id, conversationId: "g-colegas", authorKind: "user", authorBotId: nil, kind: "text", body: body, payload: [:], status: "done", clientId: nil, createdAt: ago(min), authorUserId: who)
        }
        snap.messages += [
            person("gc1", nil, "Pessoal, o Pixel e a Lupa vão ajudar a gente no lançamento.", 12),
            person("gc2", "demo-pessoa1", "Boa! @Lupa, acha 3 cursos parecidos e quanto cobram?", 10),
            person("gc3", "demo-pessoa1", "Pode ser em tabela.", 9.8),
            Message(id: "gc4", conversationId: "g-colegas", authorKind: "bot", authorBotId: "lupa", kind: "text",
                    body: "Achei três, Pessoa1: R$ 297, R$ 397 e R$ 497. O do meio tem mentoria em grupo, como o nosso.", payload: [:], status: "done", clientId: nil, createdAt: ago(8)),
            person("gc5", "demo-pessoa2", "Então a gente fica nos R$ 397 com bônus?", 2),
        ]
        snap.me = "demo-me"
        snap.groups = [GroupInfo(conversationId: "g-colegas", ownerId: "demo-me", people: [
            GroupPerson(conversationId: "g-colegas", userId: "demo-me", role: "owner", name: "Alex"),
            GroupPerson(conversationId: "g-colegas", userId: "demo-pessoa1", role: "admin", name: "Pessoa1"),
            GroupPerson(conversationId: "g-colegas", userId: "demo-pessoa2", role: "member", name: "Pessoa2 Exemplo")])]
        // Reactions on the team's chat (the pill on the bubble's edge).
        snap.reactions = [Reaction(id: "rx1", messageId: "m2", byKind: "user", byBotId: nil, emoji: "👍"),
                          Reaction(id: "rx2", messageId: "m2", byKind: "bot", byBotId: "kirk", emoji: "🔥"),
                          Reaction(id: "rx3", messageId: "m2t1", byKind: "bot", byBotId: "nara", emoji: "👍")]
        snap.memories = [
            Memory(id: "mem1", botId: "pixel", kind: "preference", text: "Prefere respostas curtas, em português, sem listas longas.", createdAt: ago(9000)),
            Memory(id: "mem2", botId: "pixel", kind: "fact", text: "A equipe de edição é liderada pelo Kirk; a Nara cuida da decupagem e do roteiro, o Tom do áudio e a Iris da cor.", createdAt: ago(8000)),
            Memory(id: "mem3", botId: "kirk", kind: "fact", text: "Projetos do cliente ficam no SSD externo, na pasta Canal Exemplo, uma pasta por vídeo com Audio, Music e SFX dentro.", createdAt: ago(7000)),
            Memory(id: "mem4", botId: "kirk", kind: "preference", text: "Cortes secos, sem respiros; J-cuts só depois de pausa.", createdAt: ago(6000)),
            Memory(id: "mem5", botId: "atlas", kind: "fact", text: "As contas do mês ficam no Notion, no banco Gerenciamento de gastos, uma linha por conta com valor, status, quem pagou e data.", createdAt: ago(5000)),
        ]
        return snap
    }
}
#endif
