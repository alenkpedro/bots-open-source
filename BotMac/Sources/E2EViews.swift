// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import CryptoKit
import BotKitUI
#if os(iOS)
import VisionKit
import AVFoundation
#endif

/// The recovery code, readable: 14 groups of 4 in a monospaced grid.
struct RecoveryCodeView: View {
    let code: String
    var body: some View {
        let groups = code.split(separator: "-").map(String.init)
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Space.xs), count: 4), spacing: Space.xs) {
            ForEach(Array(groups.enumerated()), id: \.offset) { _, g in
                Text(g).scaledFont(size: 15, weight: .semibold, design: .monospaced).foregroundStyle(Color.text)
                    .frame(maxWidth: .infinity).padding(.vertical, 6)
                    .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.surface))
            }
        }
        .textSelection(.enabled)
        .accessibilityElement().accessibilityLabel("Código de recuperação: \(code)")
    }
}

private func copy(_ text: String) {
    #if os(macOS)
    NSPasteboard.general.clearContents(); NSPasteboard.general.setString(text, forType: .string)
    #else
    UIPasteboard.general.string = text
    #endif
}

// MARK: settings

/// Ajustes > Privacidade. Turned on from the Mac (botd lives there and needs the key too); the
/// iPhone shows the state and the code.
struct EncryptionSettings: View {
    @Environment(AppModel.self) private var model
    /// One settings row (the Mac's Ajustes › Geral) instead of the block.
    var compact = false
    @State private var setup: SymmetricKey?
    @State private var showQR = false
    @State private var showCode = false
    @State private var pending: KeyBox?
    /// The iPhone scanning a locked Mac's QR to send it the key (KeyHandoff).
    @State private var unlocking = false
    @State private var unlockSaid: String?

    var body: some View {
        Group {
            if DirectServer.current?.localWrites == true {
                Text("As novas conversas pessoais ficam no Mac sem criptografia do Bots. O histórico protegido abre com a chave salva no computador.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            } else if compact {
                SettingsRow("Criptografia de ponta a ponta", detail: model.encryption == .on ? "Ligada: só os seus aparelhos leem as conversas" : "Conversas e memórias saem do Mac já cifradas") {
                    if model.encryption == .on {
                        #if os(macOS)
                        Button("QR para o iPhone") { showQR = true }.buttonStyle(.settingsLink)
                        #endif
                    } else {
                        #if os(macOS)
                        Button("Ligar…") { setup = E2E.newKey() }.buttonStyle(.settingsLink)
                        #endif
                    }
                }
            } else { block }
        }
        .sheet(item: Binding(get: { setup.map(KeyBox.init) }, set: { setup = $0?.key })) { box in
            EncryptionSetupSheet(key: box.key) { setup = nil }
        }
        .sheet(item: $pending) { box in EncryptionSetupSheet(key: box.key, alreadyOn: true) { pending = nil } }
        #if os(macOS)
        .sheet(isPresented: $showQR) { E2EQRSheet { showQR = false } }
        #endif
        .sheet(isPresented: $showCode) { codeSheet }
        #if os(iOS)
        .fullScreenCover(isPresented: $unlocking) {
            QRScanner(prefix: KeyHandoff.scheme) { text in
                unlocking = false
                Task {
                    do { try await model.sendKeyToOtherDevice(qr: text); unlockSaid = "Pronto: o Mac abre sozinho em instantes." }
                    catch { unlockSaid = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription }
                }
            }
        }
        .alert(unlockSaid ?? "", isPresented: Binding(get: { unlockSaid != nil }, set: { if !$0 { unlockSaid = nil } })) { Button("OK") { unlockSaid = nil } }
        #endif
    }

    private var block: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            HStack(spacing: Space.xs) {
                Image(systemName: model.encryption == .on ? "lock.fill" : "lock.open").foregroundStyle(model.encryption == .on ? Color.accent : Color.textMuted)
                Text("Criptografia de ponta a ponta").textStyle(.body).fontWeight(.medium).foregroundStyle(Color.text)
            }
            Text(model.encryption == .on
                 ? "Ativada. O que você e os seus Bots escrevem sai deste aparelho já cifrado: nem o servidor nem quem cuida dele consegue ler."
                 : "Cifra as conversas, os arquivos e as memórias no seu Mac antes de irem para o servidor. Só os seus aparelhos conseguem ler.")
                .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: Space.sm) {
                if model.encryption == .on {
                    #if os(macOS)
                    Button("Mostrar QR para o iPhone") { showQR = true }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
                    #else
                    if DataScannerViewController.isSupported {
                        Button("Destrancar um computador") { unlocking = true }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
                    }
                    #endif
                } else {
                    #if os(macOS)
                    Button("Ativar criptografia") { setup = E2E.newKey() }.buttonStyle(BotButtonStyle(.primary, size: .sm))
                    #else
                    Text("Para ativar, abra Ajustes no app do Mac.").textStyle(.small).foregroundStyle(Color.textSubtle)
                    #endif
                }
            }
        }
    }

    private var codeSheet: some View {
            VStack(alignment: .leading, spacing: Space.md) {
                HStack(spacing: Space.sm + 4) {
                    SettingsIcon("key.fill", tint: .success, size: 36)
                    Text("Código de recuperação").textStyle(.title).foregroundStyle(Color.text)
                }
                Text("Com ele você abre as suas conversas num aparelho novo. Guarde fora do Bots.")
                    .textStyle(.small).foregroundStyle(Color.textMuted)
                if let key = E2E.current { RecoveryCodeView(code: E2E.recoveryCode(key)) }
                HStack {
                    if let key = E2E.current { Button("Copiar") { copy(E2E.recoveryCode(key)) }.buttonStyle(BotButtonStyle(.secondary, size: .md)) }
                    Spacer()
                    Button("Fechar") { showCode = false }.buttonStyle(BotButtonStyle(.secondary, size: .md)).keyboardShortcut(.defaultAction)
                }
            }
            .padding(24).frame(minWidth: 420).background(Color.settingsCard)
    }
}

struct KeyBox: Identifiable { let key: SymmetricKey; var id: String { E2E.recoveryCode(key) } }

/// Turning it on: the code first (written down before anything changes), then the switch.
/// `alreadyOn`: it came on by itself (a new account), so only the code is left to keep.
struct EncryptionSetupSheet: View {
    @Environment(AppModel.self) private var model
    let key: SymmetricKey
    var alreadyOn = false
    let onClose: () -> Void
    @State private var saved = false
    @State private var working = false
    @State private var done = false
    @State private var failure: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            HStack(spacing: Space.sm + 4) {
                SettingsIcon(done ? "checkmark.shield.fill" : "lock.shield.fill", tint: .success, size: 36)
                Text(alreadyOn ? "Guarde o código de recuperação" : done ? "Criptografia ligada" : "Ligar a criptografia de ponta a ponta")
                    .textStyle(.title).foregroundStyle(Color.text)
            }
            if alreadyOn {
                Text("As suas conversas já saem deste Mac cifradas: nem o servidor nem quem cuida do Bots consegue ler. Este código é a única forma de abri-las se você perder este Mac e o iPhone.")
                    .textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                RecoveryCodeView(code: E2E.recoveryCode(key))
                HStack {
                    Button("Copiar código") { copy(E2E.recoveryCode(key)) }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
                    Spacer()
                }
                Toggle("Guardei este código num lugar seguro (um gerenciador de senhas, papel)", isOn: $saved)
                    .textStyle(.small)
            } else if done {
                Text("O seu Mac está cifrando as conversas antigas agora, em segundo plano. No iPhone, abra o Bots e escaneie o QR em Ajustes › Privacidade › Mostrar QR para o iPhone.")
                    .textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
            } else {
                // No code to keep (Alex, 29/10): a copy of the key goes to the person's iCloud Drive, and the other
                // devices open with the QR.
                Text("As suas conversas passam a sair deste Mac cifradas: nem o servidor nem quem cuida do Bots consegue ler. Uma cópia da chave fica no seu iCloud Drive e os seus outros aparelhos abrem pelo QR: não há código para guardar.")
                    .textStyle(.body).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                if let failure { Text(failure).textStyle(.small).foregroundStyle(Color.danger) }
            }
            HStack(spacing: Space.sm) {
                Spacer()
                if alreadyOn {
                    // "Depois" keeps it pending: it comes back the next time the app opens.
                    Button("Depois", action: onClose).buttonStyle(BotButtonStyle(.secondary, size: .md))
                    Button("Pronto") { model.recoveryCodePending = false; onClose() }
                        .buttonStyle(BotButtonStyle(.primary, size: .md)).disabled(!saved).keyboardShortcut(.defaultAction)
                } else if done {
                    Button("Pronto", action: onClose).buttonStyle(BotButtonStyle(.primary, size: .md)).keyboardShortcut(.defaultAction)
                } else {
                    Button("Agora não", action: onClose).buttonStyle(BotButtonStyle(.secondary, size: .md))
                    Button(working ? "Ligando…" : "Ligar") {
                        working = true; failure = nil
                        Task {
                            do { try await model.turnOnEncryption(key); done = true }
                            catch { failure = "Não deu para ativar: \((error as? LocalizedError)?.errorDescription ?? error.localizedDescription)" }
                            working = false
                        }
                    }
                    .buttonStyle(BotButtonStyle(.primary, size: .md)).disabled(working).keyboardShortcut(.defaultAction)
                }
            }
        }
        .padding(24).frame(width: 480).background(Color.settingsCard)
    }
}

#if os(macOS)
/// The key for the iPhone, as a QR (the recovery code inside). Shown only on demand.
struct E2EQRSheet: View {
    let onClose: () -> Void
    var body: some View {
        VStack(spacing: Space.md) {
            SettingsIcon("qrcode", tint: .accent, size: 36)
            Text("Trazer a chave para o iPhone").textStyle(.title).foregroundStyle(Color.text)
            Text("No iPhone, abra o Bots e toque em “Escanear o QR do Mac”. Não mostre este QR para ninguém: ele abre as suas conversas.")
                .textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center).frame(maxWidth: 360)
            if let key = E2E.current, let image = PhoneQRDialog.qr(E2EQR.text(key)) {
                Image(nsImage: image).interpolation(.none).resizable().frame(width: 220, height: 220)
                    .padding(Space.md).background(RoundedRectangle(cornerRadius: Radius.lg).fill(.white))
                    .accessibilityLabel("QR com a chave")
            }
            Button("Fechar", action: onClose).buttonStyle(BotButtonStyle(.secondary, size: .md)).keyboardShortcut(.defaultAction)
        }
        .padding(24).frame(width: 440).background(Color.settingsCard)
    }
}
#endif

// MARK: a device without the key

/// The account is protected and this device doesn't have the key yet: nothing loads until it
/// does. Another device opens it (the Mac's QR on the iPhone, the iPhone sending it to the Mac); the
/// iCloud Drive copy usually opens it before this shows; the recovery code is a small link for who kept one.
struct EncryptionKeyScreen: View {
    @Environment(AppModel.self) private var model
    @State private var code = ""
    @State private var checking = false
    @State private var wrong = false
    @State private var scanning = false
    /// The recovery code, only for who kept one: a small link, not the way in (Alex, 29/10).
    @State private var typing = false
    #if os(macOS)
    /// Unlocking with the iPhone (KeyHandoff): this screen's own request, made once.
    @State private var request = KeyHandoff.newRequest()
    /// No device with the key and no code: a new key, so the account can be used again (Alex, 30/10).
    @State private var startingOver = false
    @State private var startOverFailed: String?
    #endif

    var body: some View {
        VStack(spacing: Space.lg) {
            Spacer()
            Image(systemName: "lock.shield").font(.system(size: 44, weight: .regular)).foregroundStyle(Color.accent)
            VStack(spacing: Space.sm) {
                Text("Suas conversas estão protegidas").textStyle(.title).fontWeight(.semibold).foregroundStyle(Color.text).multilineTextAlignment(.center)
                Text(Self.howTo).textStyle(.body).foregroundStyle(Color.textMuted).multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true).frame(maxWidth: 400)
            }
            #if os(iOS)
            if DataScannerViewController.isSupported {
                Button("Escanear o QR do Mac") { scanning = true }.buttonStyle(BotButtonStyle(.primary, size: .md))
            }
            #endif
            #if os(macOS)
            // No code needed: the iPhone, already open, sends the key to this screen (Alex, 29/10: "nem todo mundo salvou").
            VStack(spacing: Space.sm) {
                if let img = PhoneQRDialog.qr(request.qr) {
                    Image(nsImage: img).interpolation(.none).resizable().frame(width: 180, height: 180)
                        .padding(Space.sm).background(RoundedRectangle(cornerRadius: Radius.md).fill(.white))
                }
                Text("No iPhone, abra o Bots › Ajustes › Privacidade › Destrancar um computador e aponte a câmera para cá.")
                    .textStyle(.small).foregroundStyle(Color.textMuted).multilineTextAlignment(.center).frame(maxWidth: 360)
            }
            .task { _ = await model.waitForKeyFromOtherDevice(request) }
            #endif
            if !typing {
                Button("Tenho um código de recuperação") { typing = true }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
            } else {
            VStack(spacing: Space.xs) {
                TextField("Código de recuperação", text: $code, axis: .vertical)
                    .textFieldStyle(.plain).font(.system(size: 15, design: .monospaced)).lineLimit(2...3)
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .textInputAutocapitalization(.characters)
                    #endif
                    .padding(Space.sm).background(RoundedRectangle(cornerRadius: Radius.md).fill(Color.surface))
                    .frame(maxWidth: 400)
                    .onChange(of: code) { wrong = false }
                if wrong { Text("Esse código não abre esta conta. Confira as letras.").textStyle(.small).foregroundStyle(Color.danger) }
                Button(checking ? "Conferindo…" : "Usar este código") { try_(E2E.key(fromRecoveryCode: code)) }
                    .buttonStyle(BotButtonStyle(.secondary, size: .md)).disabled(code.count < 50 || checking)
            }
            }
            #if os(macOS)
            // Who kept no code and has no other device with the key ("muita gente não salvou", Alex 30/10).
            Button("Não tenho como destrancar") { startingOver = true }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
            if let startOverFailed { Text(startOverFailed).textStyle(.small).foregroundStyle(Color.danger) }
            #else
            Text("Sem nenhum aparelho com a chave? No Mac ou no PC, use “Não tenho como destrancar”.")
                .textStyle(.small).foregroundStyle(Color.textSubtle).multilineTextAlignment(.center).frame(maxWidth: 360)
            #endif
            Button("Sair desta conta") { model.signOut() }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
            Spacer()
        }
        #if os(macOS)
        .confirmSheet("Começar com uma chave nova?", isPresented: $startingOver, symbol: "key.fill",
                      message: "Use só se nenhum aparelho seu abre o Bots e você não tem o código. As conversas protegidas de antes deixam de poder ser lidas, aqui e pelos Bots. Seus Bots, rotinas, apps e a conta continuam, e os outros aparelhos pedem a chave nova pelo QR.",
                      action: "Começar de novo") {
            Task { do { try await model.startOverEncryption() } catch { startOverFailed = "Não deu: \(error.localizedDescription)" } }
        }
        #endif
        .padding(Space.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.bg)
        #if os(iOS)
        .fullScreenCover(isPresented: $scanning) {
            QRScanner { text in
                scanning = false
                try_(E2EQR.key(from: text))
            }
        }
        #endif
    }

    #if os(iOS)
    static let howTo = "Para abrir aqui, escaneie o QR em Ajustes › Privacidade no app do Mac."
    #else
    static let howTo = "Para abrir neste Mac, use o iPhone onde o Bots já está aberto."
    #endif

    private func try_(_ key: SymmetricKey?) {
        guard let key else { wrong = true; return }
        checking = true
        Task { let ok = await model.useKey(key); checking = false; wrong = !ok }
    }
}

#if os(iOS)
/// The camera, looking for the Mac's QR; hands back the first one that's ours. Started once it's on screen
/// and the camera is allowed: started earlier, it opened and closed at once (Alex, 22/10).
struct QRScanner: View {
    /// Only QR codes that start with this (the Mac's key, or its pairing code).
    var prefix = E2EQR.scheme
    let found: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var allowed: Bool?

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()
            if allowed == true {
                Camera(prefix: prefix, found: found).ignoresSafeArea()
            } else if allowed == false {
                VStack(spacing: Space.md) {
                    Image(systemName: "camera.fill").font(.system(size: 30)).foregroundStyle(.white.opacity(0.8))
                    Text("O Bots não tem acesso à câmera.").textStyle(.title).foregroundStyle(.white)
                    Text("Libere em Ajustes › Bots › Câmera e tente de novo.").textStyle(.small).foregroundStyle(.white.opacity(0.7))
                    Button("Abrir Ajustes") { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) } }
                        .buttonStyle(BotButtonStyle(.primary, size: .md))
                }
                .multilineTextAlignment(.center).padding(Space.xl)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
                    .frame(width: 36, height: 36).background(Circle().fill(.black.opacity(0.5)))
            }
            .padding(Space.md).accessibilityLabel("Fechar")
        }
        .task {
            switch AVCaptureDevice.authorizationStatus(for: .video) {
            case .authorized: allowed = true
            case .notDetermined: allowed = await AVCaptureDevice.requestAccess(for: .video)
            default: allowed = false
            }
        }
    }

    private struct Camera: UIViewControllerRepresentable {
        let prefix: String
        let found: (String) -> Void
        func makeUIViewController(context: Context) -> Host {
            let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
            scanner.delegate = context.coordinator
            return Host(scanner)
        }
        func updateUIViewController(_ vc: Host, context: Context) {}
        func makeCoordinator() -> Coordinator { Coordinator(prefix: prefix, found: found) }

        /// Holds the scanner and scans only while it's on screen (DataScannerViewController can't be subclassed).
        final class Host: UIViewController {
            let scanner: DataScannerViewController
            init(_ scanner: DataScannerViewController) { self.scanner = scanner; super.init(nibName: nil, bundle: nil) }
            required init?(coder: NSCoder) { fatalError() }
            override func viewDidLoad() {
                super.viewDidLoad()
                addChild(scanner); scanner.view.frame = view.bounds
                scanner.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                view.addSubview(scanner.view); scanner.didMove(toParent: self)
            }
            override func viewDidAppear(_ animated: Bool) { super.viewDidAppear(animated); try? scanner.startScanning() }
            override func viewWillDisappear(_ animated: Bool) { super.viewWillDisappear(animated); scanner.stopScanning() }
        }
        final class Coordinator: NSObject, DataScannerViewControllerDelegate {
            let prefix: String
            let found: (String) -> Void
            private var done = false
            init(prefix: String, found: @escaping (String) -> Void) { self.prefix = prefix; self.found = found }
            func dataScanner(_ s: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
                for case .barcode(let b) in items {
                    guard !done, let text = b.payloadStringValue, text.hasPrefix(prefix) else { continue }
                    done = true; s.stopScanning(); found(text)
                }
            }
        }
    }
}
#endif
