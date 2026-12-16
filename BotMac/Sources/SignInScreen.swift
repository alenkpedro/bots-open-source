// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Signing in, on the Mac and the iPhone, at the central point (central/): Google or GitHub, or your e-mail and then
/// the 6-digit code sent to it (it can be pasted, a "Colar" button does it). The first time, the same code makes the account.
struct SignInScreen: View {
    var reconnectMac = false
    @Environment(\.dismiss) private var dismiss
    /// Debug builds: launched with `-previewSignIn YES`, the app shows this screen without signing out.
    #if DEBUG
    static let preview = UserDefaults.standard.bool(forKey: "previewSignIn")
    #else
    static let preview = false
    #endif
    /// Debug builds: `-previewStep code|error` opens that step (for screenshots).
    #if DEBUG
    static let previewStep = UserDefaults.standard.string(forKey: "previewStep")
    #else
    static let previewStep: String? = nil
    #endif

    @Environment(AppModel.self) private var model
    @AppStorage("lastEmail") private var email = ""
    @State private var step = Step.email
    @State private var route = Route.independent
    @State private var useVPS = false
    @State private var address = ""
    @State private var pairingCode = ""
    enum Route { case independent, server, legacy }
    @State private var code = ""
    @State private var busy = false
    @State private var error: String?
    @State private var resendAt: Date?
    /// The code already sent, kept outside the view: going to Mail to read it rebuilt this screen at its first
    /// step, and asking again inside the minute was refused (Alex's iPhone, 16/11).
    @AppStorage("signInCodeSentAt") private var codeSentAt: Double = 0
    @AppStorage("signInCodeEmail") private var codeEmail = ""
    /// A wrong code: the boxes shake once.
    @State private var shakes = 0
    /// Google and GitHub: only the ones turned on at the central point (its /auth/v1/settings).
    @State private var providers: [String] = []
    @FocusState private var focus: Field?

    enum Step { case email, code }
    enum Field { case email, code }

    private var validEmail: Bool {
        let e = email.trimmingCharacters(in: .whitespaces)
        return e.contains("@") && e.split(separator: "@").last?.contains(".") == true
    }
    private var cleanEmail: String { email.trimmingCharacters(in: .whitespaces).lowercased() }
    private var codeLooksRight: Bool { code.filter(\.isNumber).count >= Self.codeLength }

    var body: some View {
        AuthStage(title: title, subtitle: subtitle, cast: step == .code ? .three : .one, gaze: gaze) {
            VStack(alignment: .leading, spacing: AuthMetrics.gap) {
                switch step {
                case .email: emailStep
                case .code: codeStep
                }
            }
            .animation(.easeOut(duration: Motion.fast), value: step)
            .animation(.easeOut(duration: Motion.fast), value: error)
            .animation(.easeOut(duration: Motion.fast), value: focus)
        }
        .onAppear {
            focus = nil
            if reconnectMac { route = .server; return }
            switch Self.previewStep {
            case "error": step = .code; code = "482193"; error = "Esse código não confere ou venceu. Use o do e-mail mais recente, ou peça outro."
            case "code": step = .code; code = "4821"; resendAt = Date().addingTimeInterval(42)
            case "typing": Task { try? await Task.sleep(for: .seconds(1)); focus = .email }
            default:
                // A code sent in the last 15 minutes (the time it lasts) to this address: back on its step.
                let sent = Date(timeIntervalSince1970: codeSentAt)
                if route == .legacy, step == .email, codeEmail == cleanEmail, Date().timeIntervalSince(sent) < 15 * 60 {
                    route = .legacy; step = .code
                    if sent.addingTimeInterval(60) > Date() { resendAt = sent.addingTimeInterval(60) }
                }
            }
        }
        .task(id: route) {
            if route == .legacy { providers = Self.preview ? ["google", "github"] : await model.account?.providers() ?? [] }
        }
    }

    /// Where the Bot looks: at the field.
    private var gaze: AuthGaze { .field }

    // MARK: steps

    private var title: String {
        switch step {
        case .email:
            switch route {
            case .independent:
                #if os(macOS)
                "Onde seus Bots vão rodar?"
                #else
                "Onde seus Bots rodam?"
                #endif
            case .server: useVPS ? "Conectar à VPS" : "Conectar ao Mac"
            case .legacy: "Entrar no Bots"
            }
        case .code: "Confira seu e\u{2011}mail"
        }
    }

    /// Local by default (14/11) signs everyone out once (the accounts moved to the central point): said here, where it
    /// matters, for a month.
    static let serverMoveNoticeEnds = DateComponents(calendar: Calendar(identifier: .gregorian), timeZone: TimeZone(identifier: "America/Sao_Paulo"), year: 2026, month: 12, day: 15).date!

    private var subtitle: AttributedString {
        if step == .email && route != .legacy {
            if route == .independent {
                #if os(macOS)
                return AttributedString("Já usava o Bots? Recupere seu histórico antes de criar uma instalação vazia. Você escolhe a IA depois.")
                #else
                return AttributedString("Escolha onde você configurou os Bots para conectar este iPhone.")
                #endif
            }
            return AttributedString(useVPS
                ? "Informe o endereço HTTPS da VPS. Para gerar o código, rode npm run pair na pasta botd do servidor."
                : "Informe o endereço HTTPS do Mac. Se usar Tailscale fora de casa, conecte o iPhone à mesma rede Tailscale do Mac. Em Ajustes → Conta → Parear o iPhone, gere o código.")
        }
        switch step {
        case .email:
            if Date() < Self.serverMoveNoticeEnds {
                #if os(macOS)
                return AttributedString("Agora suas conversas moram neste Mac. Entre de novo: seus Bots continuam\u{00A0}aqui.")
                #else
                return AttributedString("Agora suas conversas moram no seu Mac. Entre de novo e pareie o iPhone com\u{00A0}ele.")
                #endif
            }
            #if os(macOS)
            return AttributedString("Seus Bots trabalham neste Mac.\nEntre para falar com\u{00A0}eles.")
            #else
            return AttributedString("Seus Bots trabalham no Mac. Entre para falar com\u{00A0}eles.")
            #endif
        case .code:
            var mail = AttributedString(cleanEmail)
            mail.foregroundColor = Color.text
            mail.inlinePresentationIntent = .stronglyEmphasized
            return AttributedString("Mandamos um código para ") + mail + AttributedString(".")
        }
    }

    /// While you type the e-mail on the iPhone, Google and GitHub step aside (so the card fits over the keyboard).
    private var typingEmail: Bool {
        #if os(iOS)
        return focus == .email
        #else
        return false
        #endif
    }

    @ViewBuilder private var emailStep: some View {
        if route == .legacy {
            legacyForm
            link("Voltar") { route = .independent; error = nil }
        } else if route == .server {
            field {
                TextField("https://bots.seudominio.com", text: $address)
                    #if os(iOS)
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    #endif
            }
            field { SecureField("Código de pareamento", text: $pairingCode) }
            problems
            primary("Conectar", enabled: !busy && !address.isEmpty && !pairingCode.isEmpty) {
                run {
                    try await model.enterDirect(address: address, code: pairingCode)
                    if reconnectMac { dismiss() }
                }
            }
            link("Voltar") { if reconnectMac { dismiss() } else { route = .independent; pairingCode = ""; error = nil } }.disabled(busy)
        } else {
            #if os(macOS)
            hostingOption(false, "Neste Mac", "O Mac precisa ficar ligado. As novas conversas pessoais ficam no disco sem criptografia do Bots.")
            #else
            hostingOption(false, "No meu Mac", "O iPhone se conecta ao Mac enquanto ele estiver ligado e acessível.")
            #endif
            hostingOption(true, "Em uma VPS", "Os Bots continuam trabalhando mesmo com o Mac desligado. Você administra o servidor.")
            primary(busy ? "Preparando…" : "Continuar", enabled: !busy) {
                error = nil
                #if os(macOS)
                if !useVPS { run { try await model.enterDirect() }; return }
                #endif
                route = .server
            }
            problems
        }
    }

    private func hostingOption(_ vps: Bool, _ name: String, _ detail: String) -> some View {
        let selected = useVPS == vps
        let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        return Button {
            if !selected { address = ""; pairingCode = ""; error = nil }
            useVPS = vps
        } label: {
            HStack(spacing: Space.md) {
                Image(systemName: vps ? "server.rack" : "desktopcomputer")
                    .font(.system(size: 22)).frame(width: 28).foregroundStyle(selected ? Color.accent : Color.textMuted)
                VStack(alignment: .leading, spacing: 4) {
                    Text(name).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                    Text(detail).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                }.frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(selected ? Color.accent : Color.textSubtle).font(.system(size: 19))
            }
            .multilineTextAlignment(.leading).padding(14)
            .background(shape.fill(selected ? Color.accent.opacity(0.08) : AuthColor.field))
            .overlay(shape.stroke(selected ? Color.accent : Color.border, lineWidth: selected ? 1.5 : 1))
            .contentShape(shape)
        }.buttonStyle(.plain).disabled(busy).accessibilityAddTraits(selected ? .isSelected : [])
    }

    @ViewBuilder private var legacyForm: some View {
        if !providers.isEmpty && !typingEmail {
            ForEach(providers, id: \.self) { providerButton($0) }
            HStack(spacing: Space.sm) {
                Rectangle().fill(Color.border).frame(height: 1)
                Text("ou").textStyle(.caption).foregroundStyle(Color.textSubtle)
                Rectangle().fill(Color.border).frame(height: 1)
            }
            .padding(.vertical, 2).padding(.horizontal, 6)
            .accessibilityHidden(true)
        }
        field {
            TextField("E-mail", text: $email, prompt: Text(""))
                .placeholder("Seu e\u{2011}mail", when: email.isEmpty)
                .textContentType(.emailAddress)
                #if os(iOS)
                .keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                #endif
                .focused($focus, equals: .email)
                .submitLabel(.continue)
                .onSubmit(next)
        }
        problems
        // Says what the button does (Alex, 31/10). The same code makes the account the first time (Alex, 23/10).
        primary("Receber código por e\u{2011}mail", enabled: validEmail && !busy, action: next)
        if typingEmail && !providers.isEmpty {
            HStack { Spacer(); link("Google ou GitHub") { focus = nil } }
        }
    }

    /// The code: as many boxes as the e-mail's code has digits, in two groups. A hidden field takes
    /// the typing (and the code from Mail above the keyboard).
    static let codeLength = 6

    @ViewBuilder private var codeStep: some View {
        let digits = Array(code.filter(\.isNumber).prefix(Self.codeLength))
        ZStack {
            TextField("Código", text: $code, prompt: Text(""))
                .textContentType(.oneTimeCode)
                #if os(iOS)
                .keyboardType(.numberPad)
                #endif
                .focused($focus, equals: .code)
                .onSubmit(verify)
                .onChange(of: code) { if digits.count >= Self.codeLength { verify() } }
                .opacity(0.02).frame(width: 1, height: 1)
                .accessibilityLabel("Código do e-mail")
            HStack(spacing: AuthMetrics.groupGap) {
                ForEach([0, Self.codeLength / 2], id: \.self) { from in
                    HStack(spacing: 6) {
                        ForEach(from..<(from + Self.codeLength / 2), id: \.self) { i in
                            CodeSlot(digit: i < digits.count ? String(digits[i]) : nil, current: focus == .code && i == digits.count,
                                     index: i, checking: busy && digits.count >= Self.codeLength, shakes: shakes)
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
            .onTapGesture { focus = .code }
            .accessibilityHidden(true)
        }
        problems
        primary("Entrar", enabled: codeLooksRight, action: verify)
        HStack {
            link("Trocar e\u{2011}mail") { step = .email; code = ""; error = nil; codeSentAt = 0 }
            Spacer()
            link("Colar", action: paste)
            Spacer()
            TimelineView(.periodic(from: .timelineAnchor, by: 1)) { ctx in
                let wait = resendAt.map { Int($0.timeIntervalSince(ctx.date).rounded(.up)) } ?? 0
                link(wait > 0 ? String(format: "Reenviar em %d:%02d", wait / 60, wait % 60) : "Reenviar o e\u{2011}mail") { sendCode() }
                    .disabled(wait > 0 || busy)
            }
        }
        #if os(macOS)
        foot("Não chegou? Veja o spam.")
        #endif
    }

    // MARK: pieces

    @ViewBuilder private var problems: some View {
        if let linkError = model.linkError, error == nil {
            Text(linkError).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 8)
        }
        if let error {
            Text(error).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 8)
                .transition(.opacity)
        }
    }

    private func field<C: View>(error: Bool = false, @ViewBuilder _ content: () -> C) -> some View {
        content().authField(focused: focus != nil, error: error)
    }

    private func primary(_ title: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        AuthPrimaryButton(title: title, enabled: enabled, busy: busy, action: action)
    }

    /// "Continuar com Google" / "Continuar com GitHub": a pill like the app's buttons, with the real logo.
    private func providerButton(_ provider: String) -> some View {
        let (title, domain, icon) = provider == "google" ? ("Continuar com Google", "google.com", "g.circle.fill")
                                                         : ("Continuar com GitHub", "github.com", "chevron.left.forwardslash.chevron.right")
        return Button { run { try await model.signIn(with: provider) } } label: {
            HStack(spacing: Space.sm) {
                AppLogo(domain: domain, symbol: icon, size: 22)
                Text(title).textStyle(.body).fontWeight(.semibold)
            }
            .foregroundStyle(Color.text)
            .frame(maxWidth: .infinity).authPillHeight()
            .background(Capsule().fill(AuthColor.field))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(busy)
    }

    private func link(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).padding(.horizontal, 6).padding(.vertical, 2)
                #if os(iOS)
                // The text stays small; the finger gets the 44 pt the iPhone asks for (it was ~23; Codex review, 31/10).
                .frame(minHeight: 44).contentShape(Rectangle())
                #endif
        }
        .buttonStyle(.plain).textStyle(.small).foregroundStyle(Color.link)
    }

    private func foot(_ text: String) -> some View {
        Text(text).textStyle(.caption).foregroundStyle(Color.textSubtle)
            .fixedSize(horizontal: false, vertical: true).padding(.horizontal, 6)
    }

    // MARK: actions

    /// Continuar: the code, for everyone (it signs in, or makes the account).
    private func next() {
        guard validEmail else { return }
        error = nil
        sendCode()
    }

    private func sendCode() {
        guard validEmail else { return }
        run {
            try await model.sendCode(cleanEmail)
            step = .code; code = ""; focus = .code
            resendAt = Date().addingTimeInterval(60)
            codeSentAt = Date().timeIntervalSince1970; codeEmail = cleanEmail
        }
    }

    private func verify() {
        guard codeLooksRight, !busy else { return }
        run {
            try await model.verify(cleanEmail, String(code.filter(\.isNumber).prefix(Self.codeLength)))
            codeSentAt = 0
        }
    }

    private func paste() {
        #if os(macOS)
        let text = NSPasteboard.general.string(forType: .string)
        #else
        let text = UIPasteboard.general.string
        #endif
        guard let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else {
            error = "Não há nada copiado. Copie o código do e-mail e toque em Colar."
            return
        }
        code = String(text.filter(\.isNumber).prefix(Self.codeLength))
        if codeLooksRight { verify() }
    }

    private func run(_ op: @escaping () async throws -> Void) {
        busy = true; error = nil
        Task {
            do { try await op() }
            catch is CancellationError {}                    // closed the browser sheet: nothing to say
            catch {
                self.error = Self.say(error)
                if step == .code { shakes += 1; Self.buzz() }
            }
            busy = false
        }
    }

    private static func buzz() {
        #if os(iOS)
        // The error tap, only with Ajustes › Retorno tátil on (Haptics has no error of its own).
        if Haptics.on { UINotificationFeedbackGenerator().notificationOccurred(.error) }
        #endif
    }

    /// Errors in words a person would use.
    static func say(_ error: Error) -> String {
        let text = ((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)
        let lower = text.lowercased()
        if lower.contains("expired") || lower.contains("invalid") && (lower.contains("otp") || lower.contains("token")) { return "Esse código não confere ou venceu. Use o do e-mail mais recente, ou peça outro." }
        if lower.contains("offline") || lower.contains("internet") || lower.contains("network") { return "Sem conexão com a internet." }
        // The central point down or unreachable: the library only says "Unexpected error".
        if lower == "unexpected error" || lower.contains("could not connect") { return "O serviço de contas dos Bots não respondeu. Tente de novo daqui a pouco." }
        return text
    }
}

extension View {
    /// A hint inside an empty field, in the muted text colour on both platforms.
    func placeholder(_ text: String, when empty: Bool) -> some View {
        overlay(alignment: .leading) {
            if empty { Text(text).foregroundStyle(Color.textSubtle).allowsHitTesting(false).accessibilityHidden(true) }
        }
    }
}

extension View {
    /// The sign-in look for a text field: a pill inside the card, outlined while you type, red when it went wrong.
    func authField(focused: Bool, error: Bool = false, fill: Color = AuthColor.field) -> some View {
        self.textFieldStyle(.plain)
            .textStyle(.body)
            .padding(.horizontal, AuthMetrics.fieldInset)
            .authPillHeight()
            .background(Capsule().fill(fill))
            // A thin edge always, so the field reads as one against the card (it was 1.19:1; Codex review); the blue
            // or red one on focus or error.
            .overlay(Capsule().strokeBorder(error ? Color.danger : focused ? Color.focus : Color.borderInput,
                                            lineWidth: error || focused ? 1.5 : 1))
    }

    /// The pills' height: 52 on the iPhone, taller when the phone's text is bigger (Dynamic Type) so the
    /// words don't spill out of the pill; 44 on the Mac.
    func authPillHeight() -> some View {
        #if os(iOS)
        self.padding(.vertical, 12).frame(minHeight: AuthMetrics.height)
        #else
        self.frame(height: AuthMetrics.height)
        #endif
    }
}

/// Sizes of the sign-in and profile screens (design/auth/mockup.html): the pills are the app's
/// large buttons, 52 on the phone and 44 on the Mac.
enum AuthMetrics {
    #if os(iOS)
    static let height: CGFloat = 52
    static let gap: CGFloat = 10
    static let cardRadius: CGFloat = 34
    static let cardPadding = EdgeInsets(top: 22, leading: 18, bottom: 18, trailing: 18)
    static let fieldInset: CGFloat = 20
    static let disc: CGFloat = 34
    static let groupGap: CGFloat = 18
    static let slot = CGSize(width: 34, height: 52)
    #else
    static let height: CGFloat = 44
    static let gap: CGFloat = 8
    static let cardRadius: CGFloat = 26
    static let cardPadding = EdgeInsets(top: 18, leading: 16, bottom: 14, trailing: 16)
    static let fieldInset: CGFloat = 18
    static let disc: CGFloat = 30
    static let groupGap: CGFloat = 14
    static let slot = CGSize(width: 34, height: 46)
    #endif
}

/// The colours of the sign-in card: a lifted card on a darker page, with fields a step lighter.
enum AuthColor {
    static let page = Color.adaptive(light: (242, 242, 242), dark: (16, 16, 16))
    static let card = Color.adaptive(light: (255, 255, 255), dark: (28, 28, 30))
    static let field = Color.adaptive(light: (240, 240, 242), dark: (42, 42, 45))
    /// The glint along the card's top edge: the blue Bot's own colour.
    static let glint = Color(red: 92 / 255, green: 205 / 255, blue: 251 / 255)
}

/// Where the Bots look: down at the field (or the photo), or up and away (a step that asks them not to watch).
enum AuthGaze { case field, away }

/// Who peeks over the card: the blue Bot; with two friends on the code; five on the profile.
enum AuthCast { case one, three, five, none }

/// The sign-in and profile screens: a title, the Bots peeking over the top edge of a card, and
/// everything you touch inside the card. On the iPhone the card sits at the bottom (it rides up
/// with the keyboard and the Bots shrink into what is left); on the Mac it is a centred column.
struct AuthStage<Card: View>: View {
    let title: String
    let subtitle: AttributedString
    var cast: AuthCast = .one
    var gaze: AuthGaze = .field
    @ViewBuilder let card: () -> Card
    /// Where the finger (or the pointer) is, in the stage: the Bots look at it.
    @State private var pointer: CGPoint?
    @State private var lastMove = Date.distantPast
    #if os(iOS)
    /// The title's and the card's heights: the Bots get exactly the room between them (Codex review, 12/11).
    @State private var headerHeight: CGFloat = 0
    @State private var cardHeight: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize
    #endif

    var body: some View {
        stage
            .coordinateSpace(.named(AuthCastView.space))
            #if os(iOS)
            .simultaneousGesture(DragGesture(minimumDistance: 0, coordinateSpace: .named(AuthCastView.space))
                .onChanged { point($0.location) }
                .onEnded { _ in letGo() })
            #else
            .onContinuousHover(coordinateSpace: .named(AuthCastView.space)) { phase in
                if case .active(let p) = phase { point(p) } else { letGo() }
            }
            #endif
    }

    private func point(_ p: CGPoint) { pointer = p; lastMove = .now }

    /// A moment after the finger lifts (or the pointer stops), the eyes go back to the field.
    private func letGo() {
        let at = lastMove
        Task {
            try? await Task.sleep(for: .seconds(1.2))
            if lastMove == at { withAnimation(.spring(response: 0.6, dampingFraction: 0.75)) { pointer = nil } }
        }
    }

    @ViewBuilder private var stage: some View {
        #if os(iOS)
        GeometryReader { page in
            // A short screen with the keyboard up: only the card (and the title) stay.
            let tight = page.size.height < 430
            // Scrolls only when it doesn't fit (a small iPhone with the keyboard, an error and big text): before, the
            // bottom of the card could end up out of reach (Codex review, 31/10). Dragging it down puts the keyboard away.
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(title).font(.largeTitle.bold()).tracking(-0.6).foregroundStyle(Color.text)
                        if !tight {
                            Text(subtitle).textStyle(.body).foregroundStyle(Color.textMuted)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .padding(.horizontal, 24).padding(.top, tight ? 12 : 44)
                    .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { headerHeight = $0 }
                    // Inside a scroll an open-ended space doesn't grow, so the Bots get an explicit height: what's left
                    // between the title and the card, so the card stays at the bottom by the thumb. None on a short
                    // screen or with the largest text: 16 between the title and the card instead.
                    let room = page.size.height - headerHeight - cardHeight
                    if tight || typeSize.isAccessibilitySize || room < 90 {
                        Color.clear.frame(height: max(Space.lg, room))
                    } else {
                        AuthCastView(cast: cast, gaze: gaze, room: CGSize(width: page.size.width, height: room - 8), pointer: pointer)
                            .frame(height: room - 8)
                            .padding(.top, 8)
                            .zIndex(0)
                    }
                    AuthCard { card() }
                        .padding(.horizontal, 10).padding(.bottom, 10)
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { cardHeight = $0 }
                        .zIndex(1)
                }
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
        }
        .background(AuthColor.page.ignoresSafeArea())
        .motion(Motion.spring, value: gaze)
        #else
        VStack(spacing: 0) {
            VStack(spacing: 6) {
                Text(title).scaledFont(size: 28, weight: .bold).tracking(-0.4).foregroundStyle(Color.text)
                Text(subtitle).textStyle(.callout).fontWeight(.regular).foregroundStyle(Color.textMuted).multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
            AuthCastView(cast: cast, gaze: gaze, room: CGSize(width: 380, height: 110), pointer: pointer)
                .frame(width: 380, height: 110).padding(.top, 24)
                .zIndex(0)
            AuthCard { card() }.zIndex(1)
        }
        .frame(width: 380)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(AuthColor.page.ignoresSafeArea())
        .motion(Motion.spring, value: gaze)
        #endif
    }
}

/// The card everything you touch sits in: lifted off the page, a thin glint along its top edge.
struct AuthCard<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: AuthMetrics.cardRadius, style: .continuous)
        VStack(alignment: .leading, spacing: AuthMetrics.gap) { content() }
            .padding(AuthMetrics.cardPadding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background {
                shape.fill(AuthColor.card)
                    .shadow(color: .black.opacity(scheme == .dark ? 0.2 : 0.1), radius: 6, y: -6)
            }
            .overlay(alignment: .top) {
                ZStack(alignment: .top) {
                    Ellipse().fill(RadialGradient(colors: [AuthColor.glint.opacity(0.10), .clear], center: .top, startRadius: 0, endRadius: 90))
                        .frame(height: 80).offset(y: -40).clipped()
                    LinearGradient(colors: [.clear, AuthColor.glint.opacity(0.55), .clear], startPoint: .leading, endPoint: .trailing)
                        .frame(height: 1)
                        .padding(.horizontal, 60)
                }
                .opacity(scheme == .dark ? 1 : 0.5)
                .clipShape(shape)
                .allowsHitTesting(false)
            }
            .overlay(shape.inset(by: 0.5).stroke(LinearGradient(colors: [.white.opacity(scheme == .dark ? 0.07 : 0), .clear], startPoint: .top, endPoint: .init(x: 0.5, y: 0.08)), lineWidth: 1).allowsHitTesting(false))
    }
}

/// The Bots behind the card: as big as the room above it allows, a third of them hidden behind
/// its edge, so they look over it. Too little room (a small phone with the keyboard up): none.
struct AuthCastView: View {
    let cast: AuthCast
    let gaze: AuthGaze
    let room: CGSize
    /// The finger or the pointer, in the stage's space (AuthCastView.space).
    var pointer: CGPoint? = nil
    static let space = "authStage"
    @State private var frame = CGRect.zero

    private struct Member { let seed: String; let scale: CGFloat; let x: CGFloat; let sink: CGFloat; let look: CGSize }

    private var members: [Member] {
        let hero = Member(seed: "m:0:3", scale: 1, x: 0, sink: 0.36,
                          look: gaze == .away ? CGSize(width: 1, height: -0.9) : CGSize(width: 0, height: 0.9))
        switch cast {
        case .none: return []
        case .one: return [hero]
        case .three:
            return [Member(seed: "m:5:5", scale: 0.64, x: -0.37, sink: 0.20, look: CGSize(width: 0.5, height: 0.6)),
                    Member(seed: "m:3:4", scale: 0.64, x: 0.37, sink: 0.17, look: CGSize(width: -0.5, height: 0.6)),
                    hero]
        case .five:
            return [Member(seed: "m:1:1", scale: 0.62, x: -0.34, sink: 0.22, look: CGSize(width: 0.4, height: 0.7)),
                    Member(seed: "m:9:2", scale: 0.62, x: 0.34, sink: 0.22, look: CGSize(width: -0.4, height: 0.7)),
                    Member(seed: "m:5:5", scale: 0.75, x: -0.19, sink: 0.14, look: CGSize(width: 0.5, height: 0.6)),
                    Member(seed: "m:3:4", scale: 0.73, x: 0.19, sink: 0.14, look: CGSize(width: -0.5, height: 0.6)),
                    Member(seed: "m:0:3", scale: 1, x: 0, sink: 0.2, look: CGSize(width: 0, height: 0.9))]
        }
    }

    /// The blue Bot's size: what fits above the card once part of it is behind the edge.
    private var heroSize: CGFloat {
        let sink = members.last?.sink ?? 0.36
        #if os(iOS)
        let most: CGFloat = cast == .five ? 160 : 200
        #else
        let most: CGFloat = cast == .five ? 130 : 160
        #endif
        return min(most, room.height / (1 - sink), room.width * 0.5)
    }

    var body: some View {
        let s = heroSize
        ZStack(alignment: .bottom) {
            if s >= 64 {
                ForEach(members, id: \.seed) { m in
                    Mascot(seed: m.seed, size: s * m.scale, blinks: true).looking(look(for: m, size: s * m.scale))
                        .frame(width: s * m.scale, height: s * m.scale)
                        .offset(x: m.x * room.width, y: s * m.scale * m.sink)
                }
                .transition(.opacity)
            }
        }
        .frame(width: room.width, height: room.height, alignment: .bottom)
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.space)) } action: { frame = $0 }
        .motion(.interactiveSpring(response: 0.3, dampingFraction: 0.7), value: pointer)
        .accessibilityHidden(true)
    }

    /// At the finger while you touch the screen; otherwise where the step says. Not while you type
    /// the password: then they keep looking away.
    private func look(for m: Member, size: CGFloat) -> CGSize {
        guard let pointer, gaze != .away, frame != .zero else { return m.look }
        let centre = CGPoint(x: frame.midX + m.x * room.width, y: frame.maxY + size * m.sink - size / 2)
        let dx = pointer.x - centre.x, dy = pointer.y - centre.y, d = hypot(dx, dy)
        guard d > 1 else { return .zero }
        let reach = min(1, d / (size * 1.2))
        return CGSize(width: dx / d * reach, height: dy / d * reach)
    }
}

/// The round grey disc behind the mail glyph (and the initials on the profile).
struct AuthDisc: View {
    var body: some View {
        Circle().fill(LinearGradient(colors: [Color(white: 0.23), Color(white: 0.14)], startPoint: .top, endPoint: .bottom))
            .overlay(Circle().stroke(.white.opacity(0.10), lineWidth: 1))
    }
}

/// One box of the e-mail code: the digit (it hops in), or the blinking line where the next one goes.
/// While the code is checked the boxes make a wave; a wrong code shakes them.
struct CodeSlot: View {
    let digit: String?
    let current: Bool
    var index = 0
    var checking = false
    var shakes = 0
    @State private var on = true
    @State private var lift = false
    /// Reduzir movimento: the digit fades in, the line stays lit, no wave and no shake (the green and the words say it).
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(checking ? Color.success.opacity(0.22) : AuthColor.field)
            .frame(width: AuthMetrics.slot.width, height: AuthMetrics.slot.height)
            .overlay {
                if let digit {
                    Text(digit).scaledFont(size: 24, weight: .semibold, design: .rounded).monospacedDigit().foregroundStyle(Color.text)
                        .id(digit)
                        .transition(.asymmetric(insertion: reduce ? .opacity : .scale(scale: 0.5).combined(with: .offset(y: 8)).combined(with: .opacity), removal: .opacity))
                } else if current {
                    Rectangle().fill(Color.focus).frame(width: 2, height: AuthMetrics.slot.height * 0.46).opacity(on ? 1 : 0)
                        .onAppear { if !reduce { withAnimation(.easeInOut(duration: 0.5).repeatForever()) { on = false } } }
                }
            }
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(current ? Color.focus : .clear, lineWidth: 2))
            .motion(.spring(response: 0.28, dampingFraction: 0.55), value: digit)
            .offset(y: lift ? -6 : 0)
            .keyframeAnimator(initialValue: CGFloat(0), trigger: shakes) { view, x in view.offset(x: reduce ? 0 : x) } keyframes: { _ in
                KeyframeTrack { SpringKeyframe(-6, duration: 0.07); SpringKeyframe(6, duration: 0.07); SpringKeyframe(-4, duration: 0.07); SpringKeyframe(0, duration: 0.1) }
            }
            .task(id: checking) {
                // The wave: each box hops a little after the one before.
                guard checking, !reduce else { lift = false; return }
                try? await Task.sleep(for: .milliseconds(45 * index))
                while !Task.isCancelled {
                    withAnimation(.easeOut(duration: 0.18)) { lift = true }
                    try? await Task.sleep(for: .milliseconds(180))
                    withAnimation(.easeIn(duration: 0.22)) { lift = false }
                    try? await Task.sleep(for: .milliseconds(900))
                }
            }
    }
}

/// The one big button of a sign-in or profile step. Keeps its label for VoiceOver while busy.
struct AuthPrimaryButton: View {
    let title: String
    var enabled = true
    var busy = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ZStack {
                Text(title).opacity(busy ? 0 : 1)
                    .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                if busy { ProgressView().controlSize(.small) }
            }
            .textStyle(.body).fontWeight(.semibold)
            .foregroundStyle(enabled ? Color.onAccent : Color.textSubtle)
            .padding(.horizontal, 20)
            .frame(maxWidth: .infinity).authPillHeight()
            .background(Capsule().fill(enabled ? Color.accent : Color.surface2))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(!enabled || busy)
        .keyboardShortcut(.defaultAction)
        .accessibilityLabel(busy ? "\(title), aguarde" : title)
    }
}
