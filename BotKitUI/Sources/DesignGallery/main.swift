// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

// Renders every primitive, in dark and light, to PNG files.
//   swift run DesignGallery <output-dir>

struct Gallery: View {
    @State private var tab = 2
    @State private var draft = ""
    @State private var typed = "Can you sort out today's b-rolls?"

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            // Sidebar
            VStack(alignment: .leading, spacing: Space.xxs) {
                HStack { Spacer(); IconButton("magnifyingglass", label: "Search"); IconButton("plus", label: "New chat") }
                    .padding(.bottom, Space.xs)
                BotRow(name: "Editor", seed: "a1", preview: "Which of these do I cut?", selected: true, unread: true)
                BotRow(name: "Organizer", seed: "b7", preview: "Done, moved 31 files", working: true)
                BotRow(name: "Research", seed: "c3", preview: "Sent 1 Markdown file", unread: true)
                InlineError("Couldn't load conversations").padding(.top, Space.sm).padding(.leading, Space.xs)
                Spacer()
            }
            .padding(Space.sm)
            .frame(width: Layout.sidebarWidth)
            .frame(maxHeight: .infinity)
            .background(Color.sidebar)

            // Conversation
            VStack(alignment: .leading, spacing: Space.sm) {
                DateSeparator("Today 12:59")
                MessageBubble(.bot, "Hi Alex! I'm your new Bot. I can work on your computer, browse and write files. **What should I be called?**")
                QuestionCard(prompt: "Pick a name. You can change it later.", options: ["Atlas", "Pixel", "Nova"])
                MessageBubble(.user, "Call yourself Editor. Review the v08 b-rolls.")
                MessageBubble(.bot, "On it. I opened the project and found 5 b-rolls with a focus issue", streaming: true)
                TypingIndicator()
                ApprovalCard(kind: .command, title: "Run on this Mac?", detail: "ffmpeg -i v08.mov -vf scale=1920:-1 v08_fix.mov")
                ApprovalCard(kind: .emailDraft, title: "E-mail draft to the team", detail: "Hi all, the v08 cut is ready for review.")
                Spacer()
                Banner("Trial: 12% of this week's usage", detail: "Resets Monday", actionTitle: "Usage")
                Composer(text: $draft, placeholder: "Message Editor")
                Composer(text: $typed, placeholder: "Message Editor")
            }
            .padding(Space.lg)
            .frame(width: 600)
            .frame(maxHeight: .infinity)
            .background(Color.bg)

            // Details panel
            VStack(spacing: Space.md) {
                BotAvatar(name: "Editor", seed: "a1", size: 56)
                VStack(spacing: 2) {
                    Text("Editor").textStyle(.title).foregroundStyle(Color.text)
                    Text("Add a label").textStyle(.small).foregroundStyle(Color.textSubtle)
                }
                SegmentTabs([(0, "Details"), (1, "Library"), (2, "Computer")], selection: $tab)
                ScreenViewer(state: .asleep)
                ScreenViewer(state: .live)
                HStack {
                    Button("Primary") {}.buttonStyle(BotButtonStyle(.primary))
                    Button("Secondary") {}.buttonStyle(BotButtonStyle(.secondary))
                }
                HStack {
                    Button("Ghost") {}.buttonStyle(BotButtonStyle(.ghost))
                    Button("Delete") {}.buttonStyle(BotButtonStyle(.danger))
                    Button("Off") {}.buttonStyle(BotButtonStyle(.primary)).disabled(true)
                }
                Spacer()
            }
            .padding(Space.lg)
            .frame(width: Layout.panelWidth)
            .frame(maxHeight: .infinity)
            .background(Color.bg)
            .overlay(alignment: .leading) { Rectangle().fill(Color.border).frame(width: 1) }

            // Modals
            VStack(spacing: Space.lg) {
                ModalCard(width: 420) {
                    VStack(alignment: .leading, spacing: Space.md) {
                        Text("Settings · Computer").textStyle(.title).foregroundStyle(Color.text)
                        SettingsGroup("This Mac") {
                            SettingsRow("Run on this computer", detail: "Bots can open files and run commands here.") {
                                Text("Always ask").textStyle(.small).foregroundStyle(Color.textMuted)
                            }
                            Divider().overlay(Color.border)
                            SettingsRow("Route traffic through this Mac") { Toggle("", isOn: .constant(true)).labelsHidden().toggleStyle(.bots).tint(.accent) }
                        }
                        SettingsGroup("Bot computer") {
                            SettingsRow("Reset the computer", detail: "Rebuilds it from the last snapshot.") {
                                Button("Reset") {}.buttonStyle(BotButtonStyle(.danger, size: .sm))
                            }
                        }
                    }.padding(Space.lg)
                }
                ModalCard(width: 420) {
                    VStack(alignment: .leading, spacing: Space.sm) {
                        Text("Connect apps").textStyle(.title).foregroundStyle(Color.text)
                        HStack { Chip("All", selected: true); Chip("Productivity"); Chip("Code"); Chip("Design") }
                        ConnectorCard(name: "Notion", detail: "Search and edit pages", symbol: "doc.text")
                        ConnectorCard(name: "GitHub", detail: "Issues, pull requests", symbol: "chevron.left.forwardslash.chevron.right", connected: true)
                    }.padding(Space.lg)
                }
                ModalCard(width: 420) {
                    VStack(spacing: 2) {
                        PaletteRow(symbol: "person.crop.square", title: "Editor", subtitle: "Bot", highlighted: true)
                        PaletteRow(symbol: "gearshape", title: "Settings: General", subtitle: "Settings")
                        PaletteRow(symbol: "circle.lefthalf.filled", title: "Theme: system", subtitle: "Settings · Appearance", checked: true)
                    }.padding(Space.sm)
                }
                Spacer()
            }
            .padding(Space.lg)
            .frame(width: 470)
            .frame(maxHeight: .infinity)
            .background(Color.overlay.opacity(0.35))
        }
        .frame(height: 900)
    }
}

/// Every mascot shape, in every colour, at three sizes.
struct MascotSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(MascotShape.allCases, id: \.self) { s in
                HStack(spacing: 10) {
                    Text(s.label).font(.system(size: 11)).foregroundStyle(Color.textMuted).frame(width: 80, alignment: .leading)
                    Mascot(seed: MascotShape.seed(shape: s.rawValue, hue: s.rawValue % 12), size: 64)
                    Mascot(seed: MascotShape.seed(shape: s.rawValue, hue: (s.rawValue + 5) % 12), size: 30)
                    Mascot(seed: MascotShape.seed(shape: s.rawValue, hue: (s.rawValue + 9) % 12), size: 16)
                }
            }
        }
        .padding(20)
        .background(Color.bg)
    }
}

/// The app icon: the antenna mascot on a dark ground. `mac` draws the macOS shape (a rounded
/// square inset in the canvas, with its shadow); otherwise full bleed for iOS, which masks it.
/// The app icon: "Espiando", the welcome screen's blue mascot peeking up from the bottom. On the
/// Mac it sits in the rounded tile with room around it (the system's grid); on the iPhone it fills
/// the square and iOS rounds it.
struct AppIconArt: View {
    let mac: Bool
    var body: some View {
        let side: CGFloat = 1024
        let tile: CGFloat = mac ? 824 : 1024
        ZStack {
            IconIdeaArt(idea: .espiando, side: tile)
                .clipShape(RoundedRectangle(cornerRadius: mac ? 185 : 0, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: mac ? 185 : 0, style: .continuous)
                    .strokeBorder(.white.opacity(0.07), lineWidth: mac ? 3 : 0))
                .shadow(color: .black.opacity(mac ? 0.35 : 0), radius: 18, y: 10)
        }
        .frame(width: side, height: side)
    }
}


/// New icon ideas, drawn with the app's own mascots (the ones on the welcome screen).
enum IconIdea: String, CaseIterable { case elenco, trabalhando, espiando }
enum IconMode { case normal, dark, tinted }

struct IconIdeaArt: View {
    let idea: IconIdea
    var mode: IconMode = .normal
    var side: CGFloat = 1024
    var body: some View {
        let t = side
        ZStack {
            if mode == .normal {
                LinearGradient(colors: [Color(red: 0.16, green: 0.17, blue: 0.20), Color(red: 0.07, green: 0.07, blue: 0.09)], startPoint: .top, endPoint: .bottom)
            } else { Color.black }
            Group {
                switch idea {
                case .elenco:
                    Mascot(seed: "m:5:5", size: t * 0.40).offset(x: -t * 0.21, y: -t * 0.13)
                    Mascot(seed: "m:3:4", size: t * 0.38).offset(x: t * 0.22, y: -t * 0.15)
                    Mascot(seed: "m:0:3", size: t * 0.54).offset(y: t * 0.12)
                        .compositingGroup()
                        .shadow(color: .black.opacity(0.55), radius: t * 0.025, y: t * 0.012)
                case .trabalhando:
                    Mascot(seed: "m:0:3", size: t * 0.62).offset(x: -t * 0.03, y: -t * 0.01)
                    Circle().fill(Color(red: 0.20, green: 0.82, blue: 0.48))
                        .frame(width: t * 0.2, height: t * 0.2)
                        .overlay(Circle().stroke(mode == .normal ? Color(red: 0.08, green: 0.08, blue: 0.10) : .black, lineWidth: t * 0.035))
                        .offset(x: t * 0.2, y: t * 0.2)
                case .espiando:
                    Mascot(seed: "m:0:3", size: t * 0.86).offset(y: t * 0.27)
                }
            }
        }
        .compositingGroup()
        .saturation(mode == .tinted ? 0 : 1)
        .brightness(mode == .tinted ? 0.1 : 0)
        .frame(width: t, height: t)
        .clipped()
    }
}

/// Each idea in the three iOS modes and at home-screen sizes, with the current icon for comparison.
struct IconIdeasSheet: View {
    func tile<V: View>(_ v: V, _ size: CGFloat) -> some View {
        v.frame(width: size, height: size).clipShape(RoundedRectangle(cornerRadius: size * 0.225, style: .continuous))
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 34) {
            HStack(spacing: 28) {
                Text("Boas-vindas").font(.system(size: 20, weight: .bold)).foregroundStyle(.white).frame(width: 150, alignment: .leading)
                HStack(spacing: 18) {
                    ForEach(["m:5:5", "m:0:3", "m:3:4", "m:1:1", "m:9:2"], id: \.self) { Mascot(seed: $0, size: $0 == "m:0:3" ? 110 : 70) }
                }
            }
            ForEach(IconIdea.allCases, id: \.self) { idea in
                HStack(spacing: 28) {
                    Text(idea.rawValue.capitalized).font(.system(size: 20, weight: .bold)).foregroundStyle(.white).frame(width: 150, alignment: .leading)
                    tile(IconIdeaArt(idea: idea, side: 260), 260)
                    tile(IconIdeaArt(idea: idea, mode: .dark, side: 260), 260)
                    tile(IconIdeaArt(idea: idea, side: 120), 120)
                    tile(IconIdeaArt(idea: idea, side: 60), 60)
                    tile(IconIdeaArt(idea: idea, side: 40), 40)
                }
            }
            HStack(spacing: 28) {
                Spacer().frame(width: 150)
                ForEach(["padrão", "escuro"], id: \.self) { Text($0).font(.system(size: 15)).foregroundStyle(.white.opacity(0.7)).frame(width: 260) }
                Text("tamanhos da tela inicial").font(.system(size: 15)).foregroundStyle(.white.opacity(0.7))
            }
        }
        .padding(48)
        .background(LinearGradient(colors: [Color(red: 0.16, green: 0.20, blue: 0.31), Color(red: 0.06, green: 0.08, blue: 0.14)], startPoint: .topLeading, endPoint: .bottomTrailing))
    }
}

@MainActor func renderIconIdeas(to dir: URL) {
    renderView(IconIdeasSheet(), name: "icon-ideas.png", to: dir)
    for idea in IconIdea.allCases {
        let r = ImageRenderer(content: IconIdeaArt(idea: idea).environment(\.colorScheme, .dark))
        r.scale = 1
        guard let cg = r.cgImage else { continue }
        try! NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:])!.write(to: dir.appendingPathComponent("icon-\(idea.rawValue).png"))
        print("wrote icon-\(idea.rawValue).png")
    }
}

/// The sidebar with a team: inline among the chats, ⌄ open, the leader first with its flag.
struct TeamSidebarSheet: View {
    func chevron(_ open: Bool) -> some View {
        Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textMuted)
            .rotationEffect(.degrees(open ? 180 : 0)).frame(width: 26, height: 30).padding(.trailing, Space.xs)
    }
    var body: some View {
        VStack(spacing: 2) {
            BotRow(name: "Sonda", seed: "m:3:4", preview: "Pronto: comparei os 4 preços.", primary: true, tag: "Pesquisa")
            BotRow(name: "Lançamento do site", seed: "m:1:2", preview: "Lia: o quadro está montado, Davi já começou.", selected: true,
                   members: [("Davi", "m:5:6"), ("Lia", "m:7:8")], person: "Alex", team: true, trailingRoom: 22)
                .overlay(alignment: .trailing) { chevron(true) }
            VStack(spacing: 0) {
                TeamMemberRow(name: "Lia", seed: "m:7:8", role: "Produto", leader: true)
                TeamMemberRow(name: "Davi", seed: "m:5:6", role: "Design", working: true)
                TeamMemberRow(name: "Rui", seed: "m:9:10", role: "Código")
            }
            .padding(.leading, Space.xl)
            BotRow(name: "Edição", seed: "m:2:3", preview: "Você: manda o corte final", members: [("Kirk", "m:2:3"), ("Orion", "m:4:9")], person: "Alex",
                   team: true, trailingRoom: 22)
                .overlay(alignment: .trailing) { chevron(false) }
            BotRow(name: "Grupo da casa", seed: "m:6:1", preview: "Orion: lista do mercado feita", members: [("Orion", "m:4:9"), ("Vega", "m:6:1")], person: "Alex")
        }
        .padding(Space.sm).frame(width: 300).background(Color.sidebar)
    }
}

/// The composer with short and very long text (past 8 lines it scrolls inside).
struct ComposerSheet: View {
    var body: some View {
        VStack(spacing: Space.md) {
            Composer(text: .constant("Oi, tudo bem?"), placeholder: "Mensagem")
            Composer(text: .constant((1...20).map { "Linha \($0) de um texto bem comprido que o Pessoa2 escreveu." }.joined(separator: "\n")), placeholder: "Mensagem")
        }
        .padding(Space.md).frame(width: 520).background(Color.bg)
    }
}

struct StepsSheet: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            StepsLine(steps: ["Leu roteiro.md", "Buscou na web: preço da FX3 usada", "Abriu kabum.com.br no navegador", "Rodou: ffmpeg -i bruto.mov -c:v libx264 final.mp4"], seconds: 104, done: true)
        }
        .padding(Space.md).frame(width: 520, alignment: .leading).background(Color.bg)
    }
}

struct ApprovalSheet: View {
    var body: some View {
        VStack(spacing: Space.md) {
            ApprovalCard(kind: .step, title: "Deletar os Bots Chefe, RH, Aprendiz, Garimpeiro Envato, Cirurgião, Montador, Curador Musical, Diretor de Arte, Revisor Final, Operador AE, Sonoplasta, Checador e Inspetor para sempre?",
                         detail: "Some a conversa, as memórias, as habilidades próprias e as rotinas. Não dá para desfazer. (Para só tirar da lista, é demitir.)")
            ApprovalCard(kind: .command, title: "Converter o vídeo para MP4", detail: "ffmpeg -i bruto.mov -c:v libx264 -crf 18 final.mp4",
                         always: ("Sempre permitir para Kirk", "“Sempre permitir” libera, só para Kirk, os comandos que começam com “ffmpeg”. Dá para desfazer em Ajustes › Suas regras."))
            ApprovalCard(kind: .command, title: "Abrir o Discord no seu computador", detail: "open -a Discord", decided: .expired, onApprove: {}, onReject: {}, onAlways: {})
            ApprovalCard(kind: .step, title: "Deletar o Bot Cirurgião para sempre?", detail: "", decided: .approved, onApprove: {}, onReject: {}, onAlways: {})
        }
        .padding(Space.md).frame(width: 620).background(Color.bg)
    }
}

struct DraftSheet: View {
    var body: some View {
        VStack(spacing: Space.md) {
            DraftCard(channel: .email, to: "voce@exemplo.com", subject: "Oi", body: "Oi! Teste da caixa de aprovação do Bots.", note: "",
                      status: .pending, sendsVia: "Gmail", onSend: { _ in }, onCopy: { _ in }, onDiscard: {})
            DraftCard(channel: .message, to: "#edicao", subject: "", body: "Versão 2 do Reels no ar no Frame.io.", note: "",
                      status: .sent, sendsVia: "Slack", onSend: { _ in }, onCopy: { _ in }, onDiscard: {})
            DraftCard(channel: .email, to: "pessoa1@exemplo.com", subject: "Guia", body: "Segue o guia.", note: "",
                      status: .failed, sendsVia: "Gmail", error: "O Gmail não está mais conectado para este Bot.", onSend: { _ in }, onCopy: { _ in }, onDiscard: {})
        }
        .padding(Space.md).frame(width: 620).background(Color.bg)
    }
}

/// A made-up screen for the takeover card's live picture (a sign-in page in the Bot's browser).
@MainActor func fakeScreen() -> String {
    let page = ZStack {
        Color(red: 0.36, green: 0.40, blue: 0.95)
        VStack(alignment: .leading, spacing: 10) {
            Text("Boas-vindas de volta!").font(.system(size: 20, weight: .bold)).foregroundStyle(.white)
            Text("Estamos muito animados em te ver novamente!").font(.system(size: 11)).foregroundStyle(.white.opacity(0.7))
            RoundedRectangle(cornerRadius: Radius.xs).fill(Color.black.opacity(0.35)).frame(height: 30)
            RoundedRectangle(cornerRadius: Radius.xs).fill(Color.black.opacity(0.35)).frame(height: 30)
            RoundedRectangle(cornerRadius: Radius.xs).fill(Color(red: 0.35, green: 0.40, blue: 0.95)).frame(height: 32)
                .overlay(Text("Entrar").font(.system(size: 12, weight: .semibold)).foregroundStyle(.white))
        }
        .padding(22).frame(width: 330).background(RoundedRectangle(cornerRadius: 8).fill(Color(white: 0.19)))
    }
    .frame(width: 480, height: 300)
    let r = ImageRenderer(content: page); r.scale = 1
    guard let cg = r.cgImage else { return "" }
    let jpg = NSBitmapImageRep(cgImage: cg).representation(using: .jpeg, properties: [.compressionFactor: 0.7])!
    return "data:image/jpeg;base64," + jpg.base64EncodedString()
}

struct TakeoverSheet: View {
    let thumb: String
    var body: some View {
        VStack(spacing: Space.md) {
            TakeoverCard(name: "Bia", reason: "Entre no Discord de novo e toque em Terminei.", state: "waiting", auth: true, thumb: thumb, onTakeOver: {})
            TakeoverCard(name: "Bia", reason: "Resolva o CAPTCHA do Reddit pra eu continuar.", state: "waiting", thumb: nil, onTakeOver: {})
            TakeoverCard(name: "Bia", reason: "Entre no Discord de novo e toque em Terminei.", state: "done", auth: true, onTakeOver: {})
            TakeoverCard(name: "Bia", reason: "Confirme o pagamento no site.", state: "skipped", onTakeOver: {})
        }
        .padding(Space.md).frame(width: 620).background(Color.bg)
    }
}

/// How the sign-in cards look (a copy of BotMac's LoginCard and LoginSheet layout, which need the app).
struct LoginMock: View {
    var body: some View {
        HStack(alignment: .top, spacing: Space.lg) {
            VStack(spacing: Space.md) {
                card("Entrar no Discord", "Digite seu e-mail (ou telefone) e senha do Discord para eu abrir sua conta.", waiting: true)
                card("Código do Discord", "Digite o código que o Discord te mandou (SMS, e-mail ou app autenticador).", waiting: true)
                card("Entrar no Discord", "Você vai digitar direto na tela do computador do Bot.", waiting: false, outcome: ("Na tela", "desktopcomputer", Color.textMuted))
                card("Entrar no Discord", "A página não aceitou: the page has no sign-in fields. Entre direto na tela, no cartão abaixo.", waiting: false, outcome: ("Não deu para preencher", "exclamationmark.triangle.fill", Color.warning))
            }
            .frame(width: 420)
            VStack(spacing: Space.lg) { passwordSheet; sheet }
        }
        .padding(Space.lg).background(Color.bg)
    }

    func card(_ title: String, _ detail: String, waiting: Bool, outcome: (String, String, Color)? = nil) -> some View {
        VStack(alignment: .leading, spacing: Space.md) {
            VStack(alignment: .leading, spacing: Space.xs) {
                Text(title).textStyle(.callout).foregroundStyle(Color.text)
                Text(detail).textStyle(.small).foregroundStyle(waiting ? Color.text : Color.textMuted).fixedSize(horizontal: false, vertical: true)
            }
            if waiting {
                Button("Continuar") {}.buttonStyle(CardButtonStyle(.primary))
            } else if let (text, icon, color) = outcome {
                Label(text, systemImage: icon).textStyle(.small).fontWeight(.semibold).foregroundStyle(color)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(color.opacity(0.16)))
            }
        }
        .padding(Space.lg).frame(maxWidth: 420, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Color.surface))
    }

    func box(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Text(label + " *").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textMuted)
            Text(value).textStyle(.body).foregroundStyle(Color.text)
                .padding(.horizontal, Space.md).frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
        }
    }

    var passwordSheet: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            HStack {
                Text("Entrar no Discord").textStyle(.title).foregroundStyle(Color.text)
                Spacer()
                Image(systemName: "desktopcomputer").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.text).frame(width: 36, height: 36).background(Circle().fill(Color.surface2))
                Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.text).frame(width: 36, height: 36).background(Circle().fill(Color.surface2))
            }
            Text("Digite seu e-mail (ou telefone) e senha do Discord para eu abrir sua conta.").textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            box("E-mail ou telefone", "pedro@exemplo.com")
            box("Senha", "••••••••••")
            Label("Preenche só a página aberta no navegador em discord.com. A senha nunca é mostrada ao Bot.", systemImage: "checkmark.shield")
                .textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            HStack(spacing: Space.md) {
                Button("Dispensar") {}.buttonStyle(CardButtonStyle(.text))
                Button("Continuar") {}.buttonStyle(CardButtonStyle(.primary))
            }
        }
        .padding(Space.xl).frame(width: 440, height: 440)
        .background(RoundedRectangle(cornerRadius: 20).fill(Color.surface2.opacity(0.4)))
    }

    var sheet: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            HStack {
                Text("Código do Discord").textStyle(.title).foregroundStyle(Color.text)
                Spacer()
                Image(systemName: "desktopcomputer").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.text).frame(width: 36, height: 36).background(Circle().fill(Color.surface2))
                Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.text).frame(width: 36, height: 36).background(Circle().fill(Color.surface2))
            }
            Text("Digite o código que o Discord te mandou (SMS, e-mail ou app autenticador).").textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: Space.xs) {
                Text("Código *").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.textMuted)
                Text("482 913").font(.system(size: 22, weight: .semibold, design: .monospaced)).foregroundStyle(Color.text)
                    .padding(.horizontal, Space.md).frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
            }
            Label("Preenche só a página aberta no navegador em discord.com. O código nunca é mostrado ao Bot.", systemImage: "checkmark.shield")
                .textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            HStack(spacing: Space.md) {
                Button("Dispensar") {}.buttonStyle(CardButtonStyle(.text))
                Button("Continuar") {}.buttonStyle(CardButtonStyle(.primary))
            }
        }
        .padding(Space.xl).frame(width: 440, height: 440)
        .background(RoundedRectangle(cornerRadius: 20).fill(Color.surface2.opacity(0.4)))
    }
}

/// How the computer's screen looks after Assumir (a copy of BotiOS's PhoneComputer and BotMac's
/// TeachStage layout, which need the app and the live screen).
struct ViewerMock: View {
    let thumb: String
    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            HStack(alignment: .top, spacing: Space.lg) { phone(control: false); phone(control: true) }
            mac
        }
        .padding(Space.lg).background(Color.bg)
    }

    var screen: some View {
        (TakeoverCard.picture(thumb) ?? Image(systemName: "display")).resizable().aspectRatio(16 / 10, contentMode: .fit)
    }

    func phone(control: Bool) -> some View {
        VStack(spacing: 0) {
            HStack {
                Image(systemName: "chevron.left").font(.system(size: 17, weight: .semibold))
                Spacer()
                Text("Tela de Bia").font(.system(size: 17, weight: .semibold))
                Spacer()
                Image(systemName: "questionmark"); Image(systemName: "ellipsis")
            }
            .foregroundStyle(.white).padding(.horizontal, Space.md).frame(height: 56)
            Spacer()
            screen.overlay(RoundedRectangle(cornerRadius: 2).stroke(control ? Color.accent : .clear, lineWidth: 2))
            Spacer()
            VStack(spacing: Space.sm) {
                Label(control ? "Você está no controle" : "Assistindo · assuma o controle para clicar e digitar", systemImage: control ? "hand.point.up.left.fill" : "eye")
                    .textStyle(.small).foregroundStyle(.white.opacity(0.75))
                HStack(spacing: Space.md) {
                    if control {
                        Image(systemName: "keyboard").font(.system(size: 18)).foregroundStyle(.white).frame(width: 48, height: 48).background(Circle().fill(Color.white.opacity(0.14)))
                        Button("Terminei") {}.buttonStyle(CardButtonStyle(.primary))
                        Image(systemName: "doc.on.clipboard").font(.system(size: 18)).foregroundStyle(.white).frame(width: 48, height: 48).background(Circle().fill(Color.white.opacity(0.14)))
                    } else {
                        Button {} label: { Label("Assumir o controle", systemImage: "hand.raised") }.buttonStyle(CardButtonStyle(.primary))
                    }
                }
            }
            .padding(.horizontal, Space.lg).padding(.vertical, Space.md)
        }
        .frame(width: 390, height: 760).background(Color.black)
        .clipShape(RoundedRectangle(cornerRadius: 40, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 40, style: .continuous).stroke(Color.border, lineWidth: 2))
    }

    var mac: some View {
        VStack(spacing: Space.md) {
            HStack(spacing: Space.md) {
                Text("O Bot pediu: Entre no Discord de novo. Quando terminar, toque em Terminei.").textStyle(.body).foregroundStyle(Color.text)
                Spacer()
                Button("Terminei") {}.buttonStyle(CardButtonStyle(.primary)).frame(width: 120)
                Image(systemName: "xmark").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.textMuted).frame(width: 28, height: 28).background(Circle().fill(Color.surface2))
            }
            screen.frame(height: 420).clipShape(RoundedRectangle(cornerRadius: Radius.md))
            HStack(spacing: Space.sm) {
                Image(systemName: "hand.point.up.left").foregroundStyle(Color.textMuted)
                Text("Você está no controle").textStyle(.callout).foregroundStyle(Color.text)
            }
            .padding(.horizontal, Space.md).frame(height: 44)
            .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).stroke(Color.border, lineWidth: 1))
        }
        .padding(Space.lg).frame(width: 796)
        .background(RoundedRectangle(cornerRadius: Radius.lg).fill(Color.black.opacity(0.72)))
    }
}

@MainActor func renderView<V: View>(_ view: V, name: String, to dir: URL) {
    let host = NSHostingView(rootView: view.environment(\.colorScheme, .dark))
    host.appearance = NSAppearance(named: .darkAqua)
    let size = host.fittingSize
    let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: .borderless, backing: .buffered, defer: false)
    window.contentView = host
    host.frame = NSRect(origin: .zero, size: size)
    host.layoutSubtreeIfNeeded()
    RunLoop.main.run(until: Date().addingTimeInterval(0.6)); host.layoutSubtreeIfNeeded(); window.setContentSize(host.fittingSize); host.frame = NSRect(origin: .zero, size: host.fittingSize); RunLoop.main.run(until: Date().addingTimeInterval(0.6)); host.layoutSubtreeIfNeeded()
    guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { return }
    host.cacheDisplay(in: host.bounds, to: rep)
    try! rep.representation(using: .png, properties: [:])!.write(to: dir.appendingPathComponent(name))
    print("wrote", name)
}

@MainActor func renderTeam(to dir: URL) {
    let host = NSHostingView(rootView: TeamSidebarSheet().environment(\.colorScheme, .dark))
    host.appearance = NSAppearance(named: .darkAqua)
    let size = host.fittingSize
    let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: .borderless, backing: .buffered, defer: false)
    window.contentView = host
    host.frame = NSRect(origin: .zero, size: size)
    host.layoutSubtreeIfNeeded()
    RunLoop.main.run(until: Date().addingTimeInterval(0.4))
    guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { return }
    host.cacheDisplay(in: host.bounds, to: rep)
    let url = dir.appendingPathComponent("team-sidebar.png")
    try! rep.representation(using: .png, properties: [:])!.write(to: url)
    print("wrote", url.path)
}

@MainActor func renderIcon(mac: Bool, to dir: URL) {
    let r = ImageRenderer(content: AppIconArt(mac: mac).environment(\.colorScheme, .dark))
    r.scale = 1
    guard let cg = r.cgImage else { return }
    let rep = NSBitmapImageRep(cgImage: cg)
    let url = dir.appendingPathComponent(mac ? "icon-mac.png" : "icon-ios.png")
    try! rep.representation(using: .png, properties: [:])!.write(to: url)
    print("wrote", url.path)
}

@MainActor func render(_ dark: Bool, to dir: URL, mascots: Bool = false) {
    // Offscreen window + NSHostingView, so AppKit-backed controls (TextField, Toggle) draw for real.
    let root = mascots ? AnyView(MascotSheet()) : AnyView(Gallery())
    let host = NSHostingView(rootView: root.environment(\.colorScheme, dark ? .dark : .light))
    host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    let size = host.fittingSize
    let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: .borderless, backing: .buffered, defer: false)
    window.contentView = host
    host.frame = NSRect(origin: .zero, size: size)
    host.layoutSubtreeIfNeeded()
    RunLoop.main.run(until: Date().addingTimeInterval(0.4))
    guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { return }
    host.cacheDisplay(in: host.bounds, to: rep)
    let url = dir.appendingPathComponent(mascots ? "mascots.png" : dark ? "gallery-dark.png" : "gallery-light.png")
    try! rep.representation(using: .png, properties: [:])!.write(to: url)
    print("wrote", url.path)
}

let dir = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ".")
try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
_ = NSApplication.shared
MainActor.assumeIsolated {
    if CommandLine.arguments.contains("--icons") { renderIconIdeas(to: dir); exit(0) }
    if CommandLine.arguments.contains("--mascotes-3d") { renderMascots3D(to: dir); exit(0) }
    if CommandLine.arguments.contains("--mascot-pngs") {
        // The real mascots as transparent PNGs at 3x, for the HTML mockups (name, seed, points, gaze).
        let set: [(String, String, CGFloat, CGSize)] = [
            ("blue-down", "m:0:3", 200, CGSize(width: 0, height: 0.9)), ("blue", "m:0:3", 200, .zero),
            ("blue-away", "m:0:3", 200, CGSize(width: 1, height: -0.9)),
            ("pink", "m:5:5", 80, CGSize(width: 0.5, height: 0.6)), ("violet", "m:3:4", 80, CGSize(width: -0.5, height: 0.6)),
            ("orange", "m:1:1", 80, CGSize(width: 0.4, height: 0.7)), ("green", "m:9:2", 80, CGSize(width: -0.4, height: 0.7)),
            ("white", "m:5:7", 80, CGSize(width: 0.3, height: 0.5)),
        ]
        for (name, seed, size, look) in set {
            // Room around it: a turned head leans past its own square.
            let r = ImageRenderer(content: Mascot(seed: seed, size: size).looking(look).frame(width: size * 1.3, height: size * 1.15).environment(\.colorScheme, .dark))
            r.scale = 3
            if let cg = r.cgImage { try! NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:])!.write(to: dir.appendingPathComponent("mascot-\(name).png")) }
        }
        print("wrote mascots"); exit(0)
    }
    if CommandLine.arguments.contains("--birth") {
        // A new Bot being born (BotBirth), moment by moment, in two colours.
        let ts: [Double] = [0.1, 0.25, 0.4, 0.6, 1.2, 2.0, 2.6, 3.2, 3.4, 3.55, 3.7, 3.9]
        let sheet = VStack(alignment: .leading, spacing: 16) {
            ForEach(["m:3:5", "m:0:4"], id: \.self) { seed in
                HStack(spacing: 14) {
                    ForEach(ts, id: \.self) { t in
                        VStack(spacing: 4) { BotBirth(seed: seed, size: 56).at(t); Text(String(format: "%.2fs", t)).font(.system(size: 10)).foregroundStyle(Color.textSubtle) }
                    }
                }
            }
        }
        .padding(30).background(Color.bg).environment(\.colorScheme, .dark)
        let r = ImageRenderer(content: sheet); r.scale = 2
        try? r.nsImage?.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0)?.representation(using: .png, properties: [:]) }?.write(to: dir.appending(path: "birth.png"))
        exit(0)
    }
    if CommandLine.arguments.contains("--sleeping") {
        // Bots asleep (the Computador tab while they rest): a few shapes, at four moments of the loop.
        let seeds = ["m:0:4", "m:1:2", "m:3:7", "m:5:1", "m:11:3", "m:2:9"]
        let card = VStack(spacing: Space.sm) {
            SleepingMascot(seed: "m:11:3", size: 64).at(1.2)
            VStack(spacing: 2) {
                Text("Theo está descansando").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                Text("Clique para acordar e ver a tela.").textStyle(.caption).foregroundStyle(Color.textSubtle).multilineTextAlignment(.center)
            }
        }
        .padding(.horizontal, Space.md)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .aspectRatio(16 / 10, contentMode: .fit)
        .frame(width: 330)
        .background(RoundedRectangle(cornerRadius: Radius.md).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.md).stroke(Color.border.opacity(0.6), lineWidth: 1))
        let sheet = VStack(spacing: 24) {
            HStack(spacing: 24) { card; RoundedRectangle(cornerRadius: Radius.md).fill(Color(white: 0.1)).aspectRatio(16 / 10, contentMode: .fit).frame(width: 330).overlay(Text("tela acordada (16:10)").textStyle(.caption).foregroundStyle(Color.textSubtle)); Button("Ensinar") {}.buttonStyle(BotButtonStyle(.primary, size: .sm)); Button("Ensinar") {}.buttonStyle(BotButtonStyle(.primary, size: .sm)).disabled(true) }
            ForEach([0.0, 1.0, 2.0, 3.0], id: \.self) { t in
                HStack(spacing: 40) { ForEach(seeds, id: \.self) { SleepingMascot(seed: $0, size: 88).at(t).frame(width: 150, height: 150) } }
            }
        }
        .padding(40).background(Color.surface2).environment(\.colorScheme, .dark)
        let r = ImageRenderer(content: sheet); r.scale = 2
        try? r.nsImage?.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0)?.representation(using: .png, properties: [:]) }?.write(to: dir.appending(path: "sleeping.png"))
        exit(0)
    }
    if CommandLine.arguments.contains("--pagina") { renderBotPage(to: dir); exit(0) }
    if CommandLine.arguments.contains("--widgets") { renderView(WidgetsSheet(), name: "widgets.png", to: dir); exit(0) }
    if CommandLine.arguments.contains("--app-icon") { renderIcon(mac: false, to: dir); renderIcon(mac: true, to: dir); exit(0) }
    if CommandLine.arguments.contains("--team") { renderTeam(to: dir); exit(0) }
    if CommandLine.arguments.contains("--steps") { renderView(StepsSheet(), name: "steps.png", to: dir); exit(0) }
    if CommandLine.arguments.contains("--conversa") { renderConversation(to: dir); exit(0) }
    if CommandLine.arguments.contains("--linhas") { renderLines(to: dir); exit(0) }
    if CommandLine.arguments.contains("--viewer") { renderView(ViewerMock(thumb: fakeScreen()), name: "viewer.png", to: dir); exit(0) }
    if CommandLine.arguments.contains("--qr-login") { renderQrLogin(to: dir); exit(0) }
    if CommandLine.arguments.contains("--login") { renderView(LoginMock(), name: "login.png", to: dir); exit(0) }
    if CommandLine.arguments.contains("--takeover") { renderView(TakeoverSheet(thumb: fakeScreen()), name: "takeover.png", to: dir); exit(0) }
    if CommandLine.arguments.contains("--replies") { renderReplies(to: dir); exit(0) }
    if CommandLine.arguments.contains("--draft") { renderView(DraftSheet(), name: "draft.png", to: dir); exit(0) }
    if CommandLine.arguments.contains("--approval") { renderView(ApprovalSheet(), name: "approval.png", to: dir); exit(0) }
    if CommandLine.arguments.contains("--composer") { renderView(ComposerSheet(), name: "composer.png", to: dir); exit(0) }
    if CommandLine.arguments.contains("--sidebar") { renderSidebar(to: dir); exit(0) }
    if CommandLine.arguments.contains("--channels") { renderChannels(to: dir); exit(0) }
    if CommandLine.arguments.contains("--servidores") { renderServers(to: dir); exit(0) }
    if CommandLine.arguments.contains("--ajustes") { renderSettings(to: dir); exit(0) }
    render(true, to: dir)
    render(false, to: dir)
    render(true, to: dir, mascots: true)
    renderIcon(mac: false, to: dir)
    renderIcon(mac: true, to: dir)
}
