// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI

/// "Entrar no WhatsApp" by QR, inside the chat (botd's qr-login.ts): just the QR, cropped from the
/// Bot's page and refreshed as the site rotates it, or "Entrar com número de telefone": the number
/// goes over your private channel straight to the page (the Bot never sees it, nothing keeps it),
/// and the site's pairing code comes back here with Copiar and where to type it. On the iPhone the
/// number comes first (you can't scan the phone you're holding); the QR is one tap away, to scan
/// from another phone. Whatever fails on the page, the card says so and offers the screen.
/// The card closes by itself ("Pronto, entrou") once the site's own app is on screen.
public struct QrLoginCard: View {
    @Environment(\.accentColors) private var accent
    let title: String
    let site: String
    /// The card's end: waiting, done, escalated (on the screen), dismissed, timeout.
    let state: String
    /// What botd is at while waiting: starting, qr, number (asks again), phone (typing it), code, failed.
    let stage: String
    let qr: String?
    let code: String?
    let why: String?
    let numberError: String?
    let scan: String?
    let steps: String?
    /// The site can link by phone number (WhatsApp can).
    let phone: Bool
    /// Number first (the iPhone).
    let numberFirst: Bool
    /// The Bot's screen is an option (WhatsApp Web in its browser); not when botd links WhatsApp itself.
    let screen: Bool
    /// The card's answer to botd (nil dismisses it). Throws when it didn't get there.
    let onAnswer: ([String: String]?) async throws -> Void

    @State private var askingNumber: Bool
    @State private var country = "+55"
    @State private var number = ""
    @State private var waitingBotd = false
    @State private var copied = false
    @State private var failure: String?
    @FocusState private var numberFocused: Bool

    public init(title: String, site: String, state: String, stage: String, qr: String? = nil, code: String? = nil, why: String? = nil,
                numberError: String? = nil, scan: String? = nil, steps: String? = nil, phone: Bool, numberFirst: Bool, screen: Bool = true,
                onAnswer: @escaping ([String: String]?) async throws -> Void) {
        self.title = title; self.site = site; self.state = state; self.stage = stage; self.qr = qr; self.code = code; self.why = why
        self.numberError = numberError; self.scan = scan; self.steps = steps; self.phone = phone; self.numberFirst = numberFirst; self.screen = screen; self.onAnswer = onAnswer
        // Number first only while nothing's under way: a card opened again on a code shows the code.
        _askingNumber = State(initialValue: phone && numberFirst && (stage == "qr" || stage == "starting"))
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: Space.xs) {
                    Text(title).textStyle(.callout).foregroundStyle(Color.text)
                    // The QR and the code say what to do under them; up here it only repeated it.
                    if !(state == "waiting" && (showing == .qr || showing == .code || (phone && !numberFirst && [.number, .working].contains(showing)))) {
                        Text(detail).textStyle(.small).foregroundStyle(state == "waiting" ? Color.text : Color.textMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: Space.sm)
                if state == "waiting" {
                    Button { send(nil) } label: {
                        Image(systemName: "xmark").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.textMuted)
                            .frame(width: 28, height: 28).background(Circle().fill(Color.surface2))
                    }
                    .buttonStyle(.plain).accessibilityLabel("Dispensar")
                    #if os(macOS)
                    .help("Dispensar")
                    #endif
                }
            }
            if state == "waiting" { waiting } else { ended }
            if let failure { Text(failure).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true) }
        }
        .padding(Space.lg)
        .frame(maxWidth: 420, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface))
        .onChange(of: stage) { _, now in
            // botd took the number (or refused it): its stage leads again.
            if now != "qr" && now != "starting" { waitingBotd = false }
            if now == "code" || now == "phone" { askingNumber = false }
            if now == "number" { askingNumber = true }
        }
    }

    // MARK: - What it shows

    private enum Showing { case starting, qr, number, working, code, failed }
    private var showing: Showing {
        if stage == "failed" { return .failed }
        if stage == "phone" || waitingBotd { return .working }
        if stage == "number" || askingNumber { return .number }
        if stage == "code", code != nil { return .code }
        if stage == "qr", qr != nil { return .qr }
        return .starting
    }

    private var detail: String {
        switch state {
        case "waiting":
            switch showing {
            case .number: "Digite o seu número do \(site), com o código do país. Ele vai direto para a página no navegador do Bot."
            case .code: "Digite este código no \(site) do seu celular."
            case .failed: "Não deu para mostrar o login aqui."
            case .working: "Pedindo o código ao \(site)…"
            default: "Escaneie o código com o \(site) do seu celular."
            }
        case "done": "O \(site) está conectado no navegador do Bot."
        case "escalated": "Você vai entrar direto na tela do computador do Bot."
        case "dismissed": "Nada foi conectado."
        default: "O código expirou e nada foi conectado."
        }
    }

    @ViewBuilder private var waiting: some View {
        // On the Mac (QR first) everything is one card, like Grok Bot's "Link your phone": the QR on top and, under
        // it, the code's place, which is the number's field until there's a code (Alex, 28/10: "o código embaixo").
        if phone && !numberFirst && [.qr, .number, .working, .code].contains(showing) { linkView } else { stageView }
    }

    @ViewBuilder private var stageView: some View {
        switch showing {
        case .starting: progress("Abrindo o login do \(site)…")
        case .working: progress("Pedindo o código ao \(site)…")
        case .qr: qrView
        case .number: numberForm
        case .code: codeView
        case .failed: failedView
        }
    }

    private var linkView: some View {
        VStack(spacing: Space.md) {
            if let qr {
                (TakeoverCard.picture(qr) ?? Image(systemName: "qrcode")).resizable().interpolation(.none).aspectRatio(1, contentMode: .fit)
                    .frame(width: 196, height: 196)
                    .padding(12)
                    .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(.white))
                    .accessibilityLabel("QR code do \(site)")
                Text(scan ?? (showing == .code ? "Escaneie com a câmera do \(site) do seu celular" : "Escaneie com a câmera do \(site) do seu celular, ou receba um código pelo seu número")).textStyle(.small).foregroundStyle(Color.textMuted)
                    .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            } else if showing != .code {
                progress("Abrindo o login do \(site)…")
            }
            switch showing {
            case .code: codePill
            case .working: progress("Pedindo o código ao \(site)…")
            default: numberPill
            }
            if let numberError, stage == "number" {
                Text(numberError).textStyle(.small).foregroundStyle(Color.danger).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            }
            Text(showing == .code ? (steps ?? "Digite este código no \(site) do seu celular.") : "O QR muda a cada 20 segundos; este cartão acompanha.")
                .textStyle(.caption).foregroundStyle(Color.textSubtle).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            if showing == .code {
                Button("Usar outro número") { send(["qr": "1"]); askingNumber = false; number = "" }.buttonStyle(CardButtonStyle(.text))
            }
            if screen { Button("Prefiro assumir a tela") { send(["on_screen": "1"]) }.buttonStyle(CardButtonStyle(.text)) }
        }
        .frame(maxWidth: .infinity)
    }

    /// Where the code goes: the number to get one, in the same pill.
    private var numberPill: some View {
        HStack(spacing: Space.xs) {
            TextField("+55", text: $country).textFieldStyle(.plain).multilineTextAlignment(.center).frame(width: 44)
                .accessibilityLabel("Código do país")
            Rectangle().fill(Color.border).frame(width: 1, height: 22)
            TextField("Seu número", text: $number).textFieldStyle(.plain)
                .focused($numberFocused).onSubmit(sendNumber)
                .accessibilityLabel("Número de telefone")
            Button(action: sendNumber) {
                Text("Receber código").textStyle(.small).fontWeight(.semibold)
                    .padding(.horizontal, Space.sm).scaledHeight(30, like: .small)
                    .background(Capsule().fill(digits.count < 8 ? Color.surface : Color.accent))
                    .foregroundStyle(digits.count < 8 ? Color.textSubtle : Color.onAccent)
            }
            .buttonStyle(.plain).disabled(digits.count < 8)
        }
        .textStyle(.body)
        .padding(.leading, Space.md).padding(.trailing, 6).scaledHeight(48, like: .body)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(numberFocused ? Color.accent : Color.border, lineWidth: 1))
    }

    /// The code in the pill ("K7M2-QX9L  Clique para copiar"): the whole pill copies it.
    private var codePill: some View {
        Button {
            CopyReplyButton.copy((code ?? "").filter { $0.isLetter || $0.isNumber })   // the dash is only for reading
            withAnimation(.easeOut(duration: Motion.fast)) { copied = true }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { withAnimation(.easeOut(duration: Motion.fast)) { copied = false } }
        } label: {
            HStack(spacing: Space.md) {
                Text(code ?? "").scaledFont(size: 26, weight: .semibold, design: .monospaced).tracking(3).foregroundStyle(Color.text)
                    .lineLimit(1).minimumScaleFactor(0.6)
                    .accessibilityLabel("Código: \((code ?? "").map(String.init).joined(separator: " "))")
                Label(copied ? "Copiado" : Self.copyHint, systemImage: copied ? "checkmark" : "doc.on.doc")
                    .textStyle(.caption).foregroundStyle(copied ? Color.success : Color.textSubtle)
                    .contentTransition(.symbolEffect(.replace))
            }
            .padding(.horizontal, Space.lg).frame(minHeight: 56)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
            .contentShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder private var ended: some View {
        switch state {
        case "done": outcome("Pronto, entrou", "checkmark.circle.fill", Color.success)
        case "escalated": outcome("Na tela", "desktopcomputer", Color.textMuted)
        case "dismissed": outcome("Dispensado", "xmark.circle.fill", Color.textMuted)
        default: outcome("Expirou", "clock", Color.textMuted)
        }
    }

    /// Like Grok Bot's "Link your phone" (Alex, 28/10): the QR centred on white, one line under it, and the code's
    /// pill below it. WhatsApp only gives a code for a number, so until there's one the pill offers it.
    private var qrView: some View {
        VStack(spacing: Space.md) {
            // The QR on white, pixels kept sharp (a smoothed QR scans worse).
            (TakeoverCard.picture(qr) ?? Image(systemName: "qrcode")).resizable().interpolation(.none).aspectRatio(1, contentMode: .fit)
                .frame(width: 196, height: 196)
                .padding(12)
                .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(.white))
                .accessibilityLabel("QR code do \(site)")
            Text(scan ?? "Escaneie com a câmera do \(site) do seu celular").textStyle(.small).foregroundStyle(Color.textMuted)
                .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            if phone {
                Button { askingNumber = true; numberFocused = true } label: {
                    HStack(spacing: Space.xs) {
                        Image(systemName: "number").font(.system(size: 12, weight: .semibold))
                        Text("Usar um código pelo seu número").textStyle(.small).fontWeight(.medium)
                    }
                    .foregroundStyle(Color.text)
                    .padding(.horizontal, Space.md).scaledHeight(36, like: .small)
                    .background(Capsule().fill(Color.surface2))
                    .overlay(Capsule().stroke(Color.border, lineWidth: 1))
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
            Text("O QR muda a cada 20 segundos; este cartão acompanha.").textStyle(.caption).foregroundStyle(Color.textSubtle)
                .multilineTextAlignment(.center)
            if screen { Button("Prefiro assumir a tela") { send(["on_screen": "1"]) }.buttonStyle(CardButtonStyle(.text)) }
        }
        .frame(maxWidth: .infinity)
    }

    private var numberForm: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            HStack(spacing: Space.xs) {
                TextField("+55", text: $country)
                    .multilineTextAlignment(.center)
                    .frame(width: 64)
                    .fieldBox()
                    .accessibilityLabel("Código do país")
                TextField("11 98765-4321", text: $number)
                    #if os(iOS)
                    .textContentType(.telephoneNumber).keyboardType(.phonePad)
                    #endif
                    .focused($numberFocused)
                    .submitLabel(.send).onSubmit(sendNumber)
                    .fieldBox()
                    .accessibilityLabel("Número de telefone")
            }
            if let numberError, stage == "number" {
                Text(numberError).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true)
            }
            Label("O número vai direto para a página do \(site). O Bot não vê, e nada fica guardado.", systemImage: "checkmark.shield")
                .textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
            VStack(spacing: Space.xs) {
                Button("Receber código", action: sendNumber).buttonStyle(CardButtonStyle(.primary)).disabled(digits.count < 8)
                HStack(spacing: Space.xs) {
                    Button(numberFirst ? "Mostrar o QR" : "Voltar ao QR", action: showQR).buttonStyle(CardButtonStyle(.text))
                    if screen { Button("Prefiro assumir a tela") { send(["on_screen": "1"]) }.buttonStyle(CardButtonStyle(.text)) }
                }
            }
            if numberFirst {
                Text("O QR serve para escanear de outro celular.").textStyle(.caption).foregroundStyle(Color.textSubtle)
            }
        }
    }

    /// The code in the same pill as Grok Bot's "K7M-2QX  Click to copy": the whole pill copies it.
    private var codeView: some View {
        VStack(spacing: Space.md) {
            Button {
                CopyReplyButton.copy((code ?? "").filter { $0.isLetter || $0.isNumber })   // the dash is only for reading
                withAnimation(.easeOut(duration: Motion.fast)) { copied = true }
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { withAnimation(.easeOut(duration: Motion.fast)) { copied = false } }
            } label: {
                HStack(spacing: Space.md) {
                    Text(code ?? "").scaledFont(size: 26, weight: .semibold, design: .monospaced).tracking(3).foregroundStyle(Color.text)
                        .lineLimit(1).minimumScaleFactor(0.6)
                        .accessibilityLabel("Código: \((code ?? "").map(String.init).joined(separator: " "))")
                    Label(copied ? "Copiado" : Self.copyHint, systemImage: copied ? "checkmark" : "doc.on.doc")
                        .textStyle(.caption).foregroundStyle(copied ? Color.success : Color.textSubtle)
                        .contentTransition(.symbolEffect(.replace))
                }
                .padding(.horizontal, Space.lg).frame(minHeight: 56)
                .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
                .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border, lineWidth: 1))
                .contentShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
            }
            .buttonStyle(.plain)
            Text(steps ?? "Digite este código no \(site) do seu celular.").textStyle(.small).foregroundStyle(Color.textMuted)
                .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            Text("Este cartão fecha sozinho quando o \(site) conectar.").textStyle(.caption).foregroundStyle(Color.textSubtle)
                .multilineTextAlignment(.center)
            HStack(spacing: Space.xs) {
                Button("Usar outro número") { askingNumber = true; number = ""; numberFocused = true }.buttonStyle(CardButtonStyle(.text))
                if screen { Button("Prefiro assumir a tela") { send(["on_screen": "1"]) }.buttonStyle(CardButtonStyle(.text)) }
            }
        }
        .frame(maxWidth: .infinity)
    }
    #if os(iOS)
    private static let copyHint = "Toque para copiar"
    #else
    private static let copyHint = "Clique para copiar"
    #endif

    private var failedView: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            Label(why ?? "Algo na página do \(site) não estava onde eu esperava.", systemImage: "exclamationmark.triangle.fill")
                .textStyle(.small).foregroundStyle(Color.warning).fixedSize(horizontal: false, vertical: true)
            Text(screen ? "Você pode entrar direto na tela do computador do Bot, ou eu tento de novo." : "Eu posso tentar de novo.").textStyle(.small).foregroundStyle(Color.textMuted)
                .fixedSize(horizontal: false, vertical: true)
            VStack(spacing: Space.xs) {
                if screen { Button("Prefiro assumir a tela") { send(["on_screen": "1"]) }.buttonStyle(CardButtonStyle(.primary)) }
                Button("Tentar de novo") { askingNumber = false; send(["retry": "1"]) }.buttonStyle(CardButtonStyle(screen ? .outline : .primary))
            }
        }
    }

    // MARK: - Pieces

    private func progress(_ text: String) -> some View {
        HStack(spacing: Space.sm) {
            ProgressView().controlSize(.small)
            Text(text).textStyle(.small).foregroundStyle(Color.textMuted)
        }
        .frame(maxWidth: .infinity, minHeight: 44)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
    }

    private func outcome(_ text: String, _ icon: String, _ color: Color) -> some View {
        Label(text, systemImage: icon).textStyle(.small).fontWeight(.semibold).foregroundStyle(color)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(color.opacity(0.16)))
    }

    /// The whole number, country code first, digits only after a "+".
    private var digits: String { (country + number).filter(\.isNumber) }

    private func sendNumber() {
        guard digits.count >= 8 else { return }
        let full = "+" + digits
        waitingBotd = true
        send(["phone": full]) { number = "" }   // not kept on the card either
    }

    private func showQR() {
        askingNumber = false
        // botd is on the phone screens (a code shown, or a number refused): it goes back to the QR.
        if stage == "code" || stage == "number" { send(["qr": "1"]) }
    }

    private func send(_ values: [String: String]?, then: @escaping () -> Void = {}) {
        failure = nil
        Task {
            do { try await onAnswer(values); then() }
            catch {
                waitingBotd = false
                failure = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            }
        }
    }
}

private extension View {
    func fieldBox() -> some View {
        textStyle(.body).padding(.horizontal, Space.md).scaledHeight(44, like: .body)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface2))
            .textFieldStyle(.plain)
    }
}
