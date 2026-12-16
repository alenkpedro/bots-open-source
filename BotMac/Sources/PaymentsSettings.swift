// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// Ajustes › Pagamentos (Mac and iPhone): small purchases the Bots may make alone, within limits kept by
/// botd on the Mac (payments.ts). Off until you turn it on; above the limits the click to pay still asks
/// you on a card (Pessoa12's idea 4, Alex 22/10).
struct PaymentsSettings: View {
    @Environment(AppModel.self) private var model
    @State private var info: PaymentInfo?
    @State private var failure: String?
    @State private var saving: Task<Void, Never>?
    /// What the Mac last confirmed: a save that fails goes back to it (the screen kept the new limit while
    /// the Mac kept the old one; review 31/10 B3).
    @State private var saved: PaymentInfo?
    @State private var saveError: String?
    /// Tried to untick the last Bot allowed to pay.
    @State private var needOne = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let failure {
                ErrorState("Não deu para ver os pagamentos", line: failure) { self.failure = nil; Task { await load(nil) } }
            } else if let info {
                if let saveError {
                    Label("Não deu para salvar, voltou ao que estava. \(saveError)", systemImage: "exclamationmark.triangle.fill")
                        .textStyle(.small).foregroundStyle(Color.warning).fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                }
                SettingsRow("Bots podem pagar sozinhos", detail: "Só o que você pediu, dentro dos limites. Acima deles, você aprova no cartão") {
                    Toggle("", isOn: bind(\.enabled)).toggleStyle(.bots).labelsHidden().accessibilityLabel("Bots podem pagar sozinhos")
                }
                if info.enabled {
                    line
                    SettingsRow("Por compra", detail: "O máximo de cada pagamento") { MoneyField(value: bind(\.perPurchase)) }
                    line
                    SettingsRow("Por mês", detail: nil) { MoneyField(value: bind(\.perMonth)) }
                    month(info).padding(.horizontal, Space.md).padding(.bottom, Space.sm)
                    line
                    who(info)
                    if !info.recent.isEmpty { line; recent(info) }
                }
            } else {
                LoadingRows(3, avatar: false)
            }
        }
        .animation(.easeOut(duration: Motion.fast), value: info?.enabled)
        .animation(.easeOut(duration: Motion.fast), value: needOne)
        .animation(.easeOut(duration: Motion.fast), value: saveError)
        .task { await load(nil) }
    }

    private var line: some View { Rectangle().fill(Color.border.opacity(0.5)).frame(height: 1).padding(.leading, Space.md) }

    /// "R$ 32,90 de R$ 200 este mês", with a bar.
    private func month(_ i: PaymentInfo) -> some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            GeometryReader { g in
                Capsule().fill(Color.surface2).overlay(alignment: .leading) {
                    Capsule().fill(i.month >= i.perMonth ? Color.warning : Color.success)
                        .frame(width: g.size.width * min(1, i.perMonth > 0 ? i.month / i.perMonth : 0))
                }
            }
            .frame(height: 4)
            Text("\(Self.reais(i.month)) de \(Self.reais(i.perMonth)) este mês").textStyle(.caption).monospacedDigit().foregroundStyle(Color.textSubtle)
        }
    }

    /// Every Bot, or only the ones picked.
    private func who(_ i: PaymentInfo) -> some View {
        let bots = model.myBots.filter { !$0.hidden }.sorted { $0.name < $1.name }
        return VStack(alignment: .leading, spacing: Space.xs) {
            Text("Quem pode pagar").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text)
            FlowRow(spacing: Space.xs) {
                Button { needOne = false; change { $0.bots = [] } } label: { Chip("Todos", selected: i.bots.isEmpty) }.buttonStyle(.plain)
                ForEach(bots) { b in
                    Button {
                        var set = Set(i.bots)
                        if set.contains(b.id) { set.remove(b.id) } else { set.insert(b.id) }
                        let next = bots.map(\.id).filter(set.contains)
                        // An empty list means every Bot: unticking the last one handed the card to all of
                        // them (review 31/10 B2). "Todos" is the only way to say that.
                        if next.isEmpty { needOne = true; return }
                        needOne = false
                        change { $0.bots = next }
                    } label: { Chip(b.name, selected: i.bots.contains(b.id)) }.buttonStyle(.plain)
                }
            }
            if needOne {
                Text("Deixe ao menos um Bot marcado, ou escolha Todos.").textStyle(.caption).foregroundStyle(Color.warning)
                    .fixedSize(horizontal: false, vertical: true).transition(.opacity)
            }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
    }

    private func recent(_ i: PaymentInfo) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Text("Últimos pagamentos").textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text)
            ForEach(Array(i.recent.prefix(5).enumerated()), id: \.offset) { _, p in
                HStack(spacing: Space.sm) {
                    Text(p.bot).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text)
                    Text([p.site, p.what].filter { !$0.isEmpty }.joined(separator: " · ")).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1)
                    Spacer(minLength: Space.sm)
                    Text(Self.reais(p.amount)).textStyle(.small).monospacedDigit().foregroundStyle(Color.text)
                    if let at = p.at { Text(at, format: .dateTime.day().month(.twoDigits)).textStyle(.caption).foregroundStyle(Color.textSubtle) }
                }
            }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
    }

    static func reais(_ n: Double) -> String { n.formatted(.currency(code: "BRL").locale(Locale(identifier: "pt_BR")).precision(.fractionLength(n.rounded() == n ? 0 : 2))) }

    private func bind<T>(_ key: WritableKeyPath<PaymentInfo, T>) -> Binding<T> {
        Binding(get: { info![keyPath: key] }, set: { v in change { $0[keyPath: key] = v } })
    }

    /// Shown at once, saved on the Mac a moment later (typing a limit doesn't send every digit).
    private func change(_ edit: (inout PaymentInfo) -> Void) {
        guard var next = info else { return }
        edit(&next)
        info = next
        saving?.cancel()
        saving = Task {
            try? await Task.sleep(for: .milliseconds(600))
            guard !Task.isCancelled else { return }
            await load(next)
        }
    }

    private func load(_ change: PaymentInfo?) async {
        #if DEBUG
        // The demo (screenshots) has no Mac answering: an example month.
        if DemoData.on {
            saved = info; info = change ?? PaymentInfo(enabled: true, perPurchase: 60, perMonth: 200, bots: ["pixel"], month: 87.4, recent: [
                .init(at: .now.addingTimeInterval(-3_600), amount: 32.9, what: "almoço da equipe", site: "iFood", bot: "Pixel"),
                .init(at: .now.addingTimeInterval(-86_400 * 3), amount: 54.5, what: "domínio lawbymike.com.br", site: "Registro.br", bot: "Pixel")])
            return
        }
        #endif
        do { info = try await model.store.managePayments(change); saved = info; failure = nil; saveError = nil }
        catch {
            let why = AppModel.plainError(error)
            if info == nil { failure = why }
            // A save that failed: back to what the Mac has, with the reason in view.
            else if change != nil { if let saved { info = saved }; saveError = why }
        }
    }
}

/// "R$ [ 60 ]": a small number field for a limit in reais.
private struct MoneyField: View {
    @Binding var value: Double
    var body: some View {
        HStack(spacing: Space.xxs) {
            Text("R$").textStyle(.small).foregroundStyle(Color.textMuted)
            TextField("", value: $value, format: .number.precision(.fractionLength(0...2)))
                .textFieldStyle(.plain).multilineTextAlignment(.trailing).monospacedDigit()
                #if os(iOS)
                .keyboardType(.decimalPad)
                #endif
                .frame(width: 64)
        }
        .padding(.horizontal, Space.sm).frame(height: 30)
        .background(RoundedRectangle(cornerRadius: Radius.sm, style: .continuous).fill(Color.surface2))
    }
}
