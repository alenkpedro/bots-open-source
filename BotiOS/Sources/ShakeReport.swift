// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import UIKit
import BotKitUI

/// "Agitar o iPhone para relatar um problema" (Alex, 20/10, like Instagram): shaking the phone takes a
/// picture of the screen as it is and opens "Relatar um problema" with it attached. It goes to the feedback
/// table like "Enviar feedback", with the app's log; the picture goes to your folder in Storage.
enum ShakeReport {
    /// Ajustes › Ajuda and the sheet's own switch (on unless you turned it off).
    static let key = "shakeToReport"
    static var enabled: Bool { UserDefaults.standard.object(forKey: key) as? Bool ?? true }

    /// Every window of the scene, bottom to top (the banners have their own), drawn small: about 1200 px tall.
    static func capture(_ window: UIWindow) -> UIImage? {
        let bounds = window.screen.bounds
        guard bounds.height > 0 else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = min(window.screen.scale, 1200 / bounds.height)
        format.opaque = true
        let windows = (window.windowScene?.windows ?? [window]).filter { !$0.isHidden && $0.alpha > 0 }.sorted { $0.windowLevel < $1.windowLevel }
        return UIGraphicsImageRenderer(bounds: bounds, format: format).image { ctx in
            UIColor.black.setFill(); ctx.fill(bounds)
            // The last frame on screen is quickest; a window that hasn't drawn one yet (it came back black) is drawn fresh.
            for w in windows where !w.drawHierarchy(in: w.frame, afterScreenUpdates: false) { w.drawHierarchy(in: w.frame, afterScreenUpdates: true) }
        }
    }

    /// The model ("iPhone16,2"), which feedback has no column for: it goes at the top of the log.
    static var model: String {
        if let sim = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] { return "\(sim) (Simulador)" }
        var info = utsname(); uname(&info)
        return withUnsafeBytes(of: &info.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    }

    /// What goes with the report: where it came from and the device, then the app's own log (already scrubbed).
    @MainActor static func logs() -> String {
        // The window scene's screen (UIScreen.main is deprecated).
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let size = (scenes.first { $0.activationState == .foregroundActive } ?? scenes.first)?.screen.bounds.size ?? .zero
        return "Relatado ao agitar o iPhone · \(model) · tela \(Int(size.width))×\(Int(size.height))\n" + AppLog.recent()
    }
}

extension UIWindow {
    // A shake travels up the responder chain and ends at the window when nothing on screen takes it,
    // which is the one place SwiftUI leaves to hear it for the whole app.
    open override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        super.motionEnded(motion, with: event)
        if motion == .motionShake { ShakePresenter.shared.shaken(in: self) }
    }
}

/// Opens the sheet over whatever is on screen (another sheet included), the UIKit way like Quick Look:
/// SwiftUI's root .sheet doesn't show while another sheet is up.
@MainActor final class ShakePresenter {
    static let shared = ShakePresenter()
    weak var model: AppModel?
    private weak var sheet: UIViewController?
    private var last = Date.distantPast

    func attach(_ model: AppModel) {
        self.model = model
        #if DEBUG
        // -previewShakeReport YES (debug builds): opens the sheet by itself a few seconds in, for screenshots.
        if UserDefaults.standard.bool(forKey: "previewShakeReport") {
            Task {
                try? await Task.sleep(for: .seconds(6))
                let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
                if let w = scene?.keyWindow { self.shaken(in: w, force: true) }
            }
        }
        #endif
    }

    func shaken(in window: UIWindow, force: Bool = false) {
        guard let model else { return }
        if !force {
            // Not while it's off, signed out, on a call (shaking happens walking around), or already open.
            guard ShakeReport.enabled, model.connection != .signedOut, model.call == nil else { return }
            guard Date.now.timeIntervalSince(last) > 2 else { return }
        }
        if let sheet, sheet.presentingViewController != nil { return }
        last = .now
        // The picture first: the sheet would be in it otherwise.
        let shot = ShakeReport.capture(window)
        guard var top = (window.windowScene?.keyWindow ?? window).rootViewController else { return }
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        Haptics.medium()
        var host: UIViewController?
        let view = ShakeReportSheet(screenshot: shot) { host?.dismiss(animated: true) }
            // Its own window, outside the app's root: the same blue, green switches and Reduzir movimento.
            .phoneAccent().calmMotion()
            .environment(model)
            .environment(\.botFont, model.font)
            .preferredColorScheme(model.appearance.scheme)
        let controller = UIHostingController(rootView: view)
        controller.modalPresentationStyle = .pageSheet
        controller.sheetPresentationController?.prefersGrabberVisible = true
        host = controller
        sheet = controller
        top.present(controller, animated: true)
        AppLog.note("feedback", "relatar um problema aberto ao agitar")
    }
}

/// "Relatar um problema": what happened, the picture (tap to see it, ✕ to leave it out), Enviar, and at
/// the bottom the switch that turns shaking off. Layout in design/feedback.
struct ShakeReportSheet: View {
    let screenshot: UIImage?
    let close: () -> Void
    @Environment(AppModel.self) private var model
    @AppStorage(ShakeReport.key) private var shakeOn = true
    @State private var text = ""
    @State private var attached = true
    @State private var viewing = false
    @State private var sending = false
    @State private var sent: Bool?          // nil: not yet; true/false: whether the picture went too
    @State private var error: String?
    @FocusState private var focused: Bool

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            List {
                if let sent {
                    Section {
                        Label("Recebido. Obrigado!", systemImage: "checkmark.circle.fill").foregroundStyle(Color.success)
                    } footer: {
                        Text(screenshot != nil && attached && !sent ? "O texto chegou, mas a captura não foi desta vez." : "Se precisar de mais detalhes, a gente responde no seu e-mail.")
                    }
                } else {
                    Section {
                        TextField("O que aconteceu?", text: $text, axis: .vertical)
                            .lineLimit(4...10)
                            .focused($focused)
                    } header: {
                        Text("Conte o que você estava fazendo e o que deu errado. A captura da tela, a versão do app e os últimos erros que ele anotou vão junto, sem senhas, chaves nem tokens.")
                            .textCase(nil).font(.subheadline).foregroundStyle(Color.textMuted)
                            .padding(.bottom, Space.xs)
                    } footer: {
                        if let error { Text(error).foregroundStyle(Color.danger) }
                    }
                    if let screenshot {
                        Section {
                            if attached {
                                HStack(alignment: .top, spacing: Space.md) {
                                    Button { viewing = true } label: {
                                        Image(uiImage: screenshot).resizable().scaledToFit()
                                            .frame(height: 150)
                                            .clipShape(RoundedRectangle(cornerRadius: Radius.md, style: .continuous))
                                            .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).strokeBorder(Color.border))
                                    }
                                    .buttonStyle(.plain)
                                    .accessibilityLabel("Captura da tela")
                                    .accessibilityHint("Abre a captura inteira")
                                    .overlay(alignment: .topTrailing) {
                                        Button { withAnimation(Motion.snappy) { attached = false } } label: {
                                            Image(systemName: "xmark.circle.fill").font(.system(size: 22))
                                                .symbolRenderingMode(.palette).foregroundStyle(Color.bg, Color.text.opacity(0.75))
                                                .touchReach(11)   // 22 pt drawn, 44 for the finger
                                        }
                                        .buttonStyle(.plain)
                                        .offset(x: 8, y: -8)
                                        .accessibilityLabel("Tirar a captura")
                                    }
                                    Text("Toque para ver. Se aparecer algo que você não quer mandar, tire a captura.")
                                        .textStyle(.small).foregroundStyle(Color.textMuted)
                                        .fixedSize(horizontal: false, vertical: true)
                                    Spacer(minLength: 0)
                                }
                                .padding(.vertical, Space.xs)
                            } else {
                                Button("Anexar a captura de novo") { withAnimation(Motion.snappy) { attached = true } }
                            }
                        } header: { Text("Captura da tela") }
                    }
                }
                Section {
                    Toggle("Agitar o iPhone para relatar um problema", isOn: $shakeOn)
                } footer: {
                    Text(shakeOn ? "Também dá para relatar em Ajustes › Ajuda › Enviar feedback." : "Para ligar de novo: Ajustes › Ajuda.")
                }
            }
            .settingsPage()
            // Dragging the list puts the keyboard away, to see the picture and the switch below.
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Relatar um problema")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(sent == nil ? "Cancelar" : "Fechar") { close() } }
                if sent == nil {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(sending ? "Enviando…" : "Enviar") { send() }
                            .fontWeight(.semibold)
                            .disabled(sending || trimmed.count < 3)
                    }
                }
            }
        }
        .fullScreenCover(isPresented: $viewing) {
            if let screenshot { ScreenshotPreview(image: screenshot) { viewing = false } }
        }
        .onAppear { focused = true }
    }

    private func send() {
        guard let account = model.account, trimmed.count >= 3 else { return }
        sending = true; error = nil; focused = false
        let picture = attached ? screenshot?.jpegData(compressionQuality: 0.6) : nil
        let logs = ShakeReport.logs()
        Task {
            do {
                let went = try await account.sendFeedback(String(trimmed.prefix(4000)), logs: logs, screenshot: picture)
                Haptics.success()
                withAnimation(Motion.snappy) { sent = went }
                try? await Task.sleep(for: .seconds(2.5))
                close()
            } catch { self.error = "Não deu para enviar agora. Tente de novo." }
            sending = false
        }
    }
}

/// The picture whole, on black; a tap or ✕ closes it.
private struct ScreenshotPreview: View {
    let image: UIImage
    let close: () -> Void
    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()
            Image(uiImage: image).resizable().scaledToFit().padding(Space.md)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .onTapGesture(perform: close)
                .accessibilityLabel("Captura da tela")
            Button(action: close) {
                Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(.white)
                    .frame(width: 36, height: 36).background(.white.opacity(0.18), in: Circle())
                    .touchReach(4)
            }
            .padding(Space.md)
            .accessibilityLabel("Fechar")
        }
    }
}
