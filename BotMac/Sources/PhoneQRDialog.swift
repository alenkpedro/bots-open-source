// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import CoreImage.CIFilterBuiltins
import BotKitUI

/// "Bots no iPhone": a QR code to scan with the iPhone's camera, for the store source (AltStore,
/// FlareStore…), the install page (for an iPhone without a store yet), or to pair it with this Mac (Parear: the
/// iPhone, signed in to the same account, then reads and writes the data here through the bridge). In the app's own style.
struct PhoneQRDialog: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduce
    let close: () -> Void
    enum Target: String, CaseIterable { case source = "Pela loja", site = "Instalar", pair = "Parear" }
    /// A pairing code on screen, until it expires.
    struct Code: Equatable { let link: String; let expires: Date }
    @State private var target: Target = .source
    @State private var copied = false
    @State private var login: Code?
    @State private var making = false
    @State private var failure: String?

    init(close: @escaping () -> Void, target: Target = .source, login: Code? = nil) {
        self.close = close; _target = State(initialValue: target == .source ? .site : target); _login = State(initialValue: login)
    }

    /// `-previewQRTab "Sem loja"|"Parear"` (demo, screenshots): the dialog opens on that tab.
    static var previewTab: Target {
        #if DEBUG
        guard DemoData.on, let raw = UserDefaults.standard.string(forKey: "previewQRTab") else { return .source }
        return Target(rawValue: raw) ?? .source
        #else
        return .source
        #endif
    }

    // The AltStore source stays on github.io: its address is how AltStore knows the source already added.
    static let source = "https://updates.example.invalid/bots/updates/altstore.json"
    static let site = "https://github.com/alenkpedro/bots-open-source/blob/main/INSTALAR.md#iphone"
    /// What the QR opens on the iPhone: a page with "Copiar link da fonte" (the camera opens links,
    /// it can't copy them), or the install steps.
    private var qrLink: String { target == .source ? "https://updates.example.invalid/fonte.html" : Self.site }
    /// What "Copiar link" copies here on the Mac.
    private var link: String { target == .source ? Self.source : Self.site }

    var body: some View {
        ZStack {
            Color.overlay.opacity(0.5).ignoresSafeArea().onTapGesture(perform: close).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Space.lg) {
                // The name on the ✕'s line, the modes under it as one control (Alex, 14/11: a big centred title over
                // loose words read as a poster, not a Mac window).
                HStack(alignment: .center) {
                    Text("Bots no iPhone").textStyle(.title).fontWeight(.semibold).foregroundStyle(Color.text)
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: Space.md)
                    IconButton("xmark", label: "Fechar", size: 28, action: close).keyboardShortcut(.cancelAction)
                }
                SegmentTabs([Target.site, Target.pair].map { ($0, $0.rawValue) }, selection: $target, filled: true)
                // Every tab the same size: the code on the left, the steps on the right, the buttons under them
                // (Alex, 22/10: the window changed size from tab to tab and read as a wall of text).
                TimelineView(.periodic(from: .timelineAnchor, by: 1)) { ctx in
                    let left = login.map { Int($0.expires.timeIntervalSince(ctx.date)) } ?? 0
                    HStack(alignment: .top, spacing: Space.xl) {
                        code(left: left)
                        VStack(alignment: .leading, spacing: 0) {
                            steps(left: left)
                            Spacer(minLength: Space.md)
                            note(left: left)
                            actions(left: left).padding(.top, Space.md)
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    }
                    .frame(height: Self.tile)
                }
            }
            .padding(Space.xl)
            .frame(width: 560)
            .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).stroke(Color.border.opacity(0.8), lineWidth: 1))
            .compositingGroup().elevation(Elevation.modal)
            .transition(.pop(scale: 0.96, reduce: reduce))
        }
        .dialogModal()
    }

    private static let codeSize: CGFloat = 168
    /// The code's tile, and so the row's height on every tab.
    private static let tile: CGFloat = codeSize + Space.md * 2

    /// The code, always this size and here; on Parear before there's one, its quiet place.
    @ViewBuilder private func code(left: Int) -> some View {
        let text: String? = target == .pair ? (left > 0 ? login?.link : nil) : qrLink
        Group {
            if target == .pair, DirectServer.current != nil, let text {
                Text(text).font(.system(size: 16, weight: .semibold, design: .monospaced))
                    .foregroundStyle(.black).textSelection(.enabled).frame(width: Self.codeSize, height: Self.codeSize)
            } else if let text, let image = Self.qr(text) {
                Image(nsImage: image).interpolation(.none).resizable().frame(width: Self.codeSize, height: Self.codeSize)
                    .accessibilityLabel(target == .pair ? "QR para parear o iPhone" : "QR code de \(text)")
            } else {
                VStack(spacing: Space.sm) {
                    if making { ProgressView().controlSize(.small) }
                    else { Image(systemName: "qrcode").font(.system(size: 44, weight: .ultraLight)).foregroundStyle(Color.textSubtle.opacity(0.7)) }
                    Text(making ? "Gerando…" : "Ainda sem código").textStyle(.small).foregroundStyle(Color.textSubtle)
                }
                .frame(width: Self.codeSize, height: Self.codeSize)
            }
        }
        .padding(Space.md)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(text == nil ? Color.surface2 : .white))
        .overlay {
            if text == nil { RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1) }
        }
    }

    /// What to do, one step per line: the camera, then what happens on the iPhone.
    private func stepTexts(left: Int) -> [String] {
        switch target {
        case .source:
            return ["Aponte a câmera do iPhone para o código.",
                    "Na página que abrir, copie o link da fonte.",
                    "Adicione na sua loja (FlareStore, AltStore…). As atualizações chegam por lá."]
        case .site:
            return ["Aponte a câmera do iPhone para o código.",
                    "Veja como compilar e assinar o app no Mac com o Xcode."]
        case .pair:
            if let d = DirectServer.current {
                return [d.local ? "Configure o acesso HTTPS ao Mac. Para acessar fora de casa, você pode usar sua rede Tailscale." : "Na VPS, rode npm run pair na pasta botd.",
                        d.local ? "No iPhone, escolha No meu Mac." : "No iPhone, escolha Em uma VPS.",
                        "Informe o endereço HTTPS e cole o código de uso único."]
            }
            let key = model.encryption == .on ? ", já com a chave das suas conversas" : ""
            return ["No iPhone, entre no Bots com a mesma conta.",
                    "Toque em Parear com o Mac e aponte a câmera para este código.",
                    "Ele passa a falar com este Mac\(key)."]
        }
    }

    private func steps(left: Int) -> some View {
        VStack(alignment: .leading, spacing: Space.md) {
            ForEach(Array(stepTexts(left: left).enumerated()), id: \.offset) { i, line in
                // On Parear, the code is up: the first step is the iPhone's, nothing to tick here.
                let done = false
                HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                    ZStack {
                        Circle().fill(done ? Color.success.opacity(0.18) : Color.accent.opacity(0.16))
                        if done { Image(systemName: "checkmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Color.success) }
                        else { Text("\(i + 1)").textStyle(.caption).fontWeight(.semibold).monospacedDigit().foregroundStyle(Color.accent) }
                    }
                    .frame(width: 18, height: 18)
                    .alignmentGuide(.firstTextBaseline) { $0.height / 2 + 4 }
                    .accessibilityHidden(true)
                    Text(line).textStyle(.body).foregroundStyle(done ? Color.textMuted : Color.text)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel("Passo \(i + 1): \(line)")
            }
        }
    }

    /// Under the steps, only on Parear: how long the code lasts, or why it couldn't be made.
    @ViewBuilder private func note(left: Int) -> some View {
        if target == .pair {
            if let failure {
                Label(failure, systemImage: "exclamationmark.circle").textStyle(.small).foregroundStyle(Color.danger)
                    .fixedSize(horizontal: false, vertical: true)
            } else if left > 0 {
                (Text("Vence em \(left / 60):\(String(format: "%02d", left % 60))").foregroundStyle(left < 30 ? Color.warning : Color.text).monospacedDigit()
                 + Text(" · Vale uma vez. Não mostre para ninguém.").foregroundStyle(Color.textMuted))
                    .textStyle(.small)
            } else {
                Text("Vale por 10 minutos e uma vez só.").textStyle(.small).foregroundStyle(Color.textMuted)
            }
        }
    }

    /// The Mac's way: the main action on the right, the other beside it.
    @ViewBuilder private func actions(left: Int) -> some View {
        HStack(spacing: Space.sm) {
            Spacer(minLength: 0)
            switch target {
            case .source, .site:
                Button { if let u = URL(string: Self.site) { NSWorkspace.shared.open(u) } } label: {
                    Label("Abrir página", systemImage: "safari").lineLimit(1)
                }
                .buttonStyle(BotButtonStyle(.secondary, size: .md))
                Button {
                    NSPasteboard.general.clearContents(); NSPasteboard.general.setString(link, forType: .string)
                    copied = true
                    Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
                } label: {
                    Label(copied ? "Copiado" : target == .source ? "Copiar fonte" : "Copiar link", systemImage: copied ? "checkmark" : "doc.on.doc").lineLimit(1)
                        .contentTransition(.opacity)
                }
                .buttonStyle(BotButtonStyle(.primary, size: .md))
                .keyboardShortcut(.defaultAction)
            case .pair:
                Button { make() } label: {
                    Label(making ? "Gerando…" : left > 0 ? "Gerar outro" : "Gerar código", systemImage: left > 0 ? "arrow.clockwise" : "qrcode").lineLimit(1)
                }
                .buttonStyle(BotButtonStyle(left > 0 ? .secondary : .primary, size: .md)).disabled(making)
                .keyboardShortcut(.defaultAction)
            }
        }
    }

    private func make() {
        making = true; failure = nil
        Task {
            do { let p = try await model.makePairing(); login = Code(link: p.text, expires: p.expires) }
            catch { failure = "Não deu para gerar: \((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)" }
            making = false
        }
    }

    static func qr(_ text: String) -> NSImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let out = filter.outputImage,
              let cg = CIContext().createCGImage(out, from: out.extent) else { return nil }
        return NSImage(cgImage: cg, size: NSSize(width: out.extent.width, height: out.extent.height))
    }
}
