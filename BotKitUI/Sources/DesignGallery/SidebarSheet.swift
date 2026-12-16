// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

// The list of Bots (12/11): the Mac's sidebar and the iPhone's list, with a full list (long names, every state),
// many Bots, and none. `swift run DesignGallery <dir> --sidebar` writes sidebar-dark.png and sidebar-light.png.

private let now = Date()
private func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }

/// One column of the list at a density: the summary, sections, rows, and Novo Bot last.
struct SidebarColumn: View {
    let density: RowDensity
    var body: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            ListSummary(name: nil, bots: 8, waiting: 2)
                .padding(.horizontal, Space.sm).padding(.bottom, Space.sm)
            ListSectionLabel("Canais", folded: false, density: density, addRoom: true).overlay(alignment: .bottomTrailing) { SectionAddButton("Novo canal", density: density) {} }
            ChannelRow("pauta", unread: 3, onAddBot: {}, onSettings: {}).density(density)
            ChannelRow("roteiro", working: BotHue.color(for: "m:7:8"), onAddBot: {}, onSettings: {}).density(density)
            ChannelRow("Lançamento do site", selected: density == .compact, onAddBot: {}, onSettings: {}).density(density)
            ListSectionLabel("Bots", folded: false, density: density, addRoom: true).overlay(alignment: .bottomTrailing) { SectionAddButton("Novo Bot", density: density) {} }
            BotRow("Sonda", face: .bot(seed: "m:3:4"), status: .working("Comparando os preços da FX3 em quatro lojas…"),
                   role: "Pesquisa").density(density)
            BotRow("Editor", face: .bot(seed: "m:0:3"), status: .waiting("Pede sua aprovação"), role: "Edição de vídeo",
                   selected: density == .compact).density(density)
            BotRow("Bento", face: .bot(seed: "m:1:1"), role: "Chefe de gabinete", preview: "Pronto: a agenda de amanhã está no Drive.",
                   unread: true).density(density).summarized(false)
            BotRow("Organizadora de arquivos e pastas do escritório", face: .bot(seed: "m:9:2"),
                   role: "Arquivos, backups e limpeza do disco externo", pinned: true).density(density)
            BotRow("Kirk", face: .bot(seed: "m:2:3"), preview: "Você: manda o corte final").density(density)
            BotRow("Theo", face: .bot(seed: "m:11:3"), role: "Código").leads(true).density(density)
            ListSectionLabel("Arquivo morto", folded: true, count: 4, density: density)
            ListSectionLabel("Clientes", folded: false, density: density)
            InlineEmpty("Nenhum Bot aqui. Arraste um Bot para cá ou ", link: "crie um Bot nesta pasta", after: ".", density: density)
        }
        .padding(Space.sm)
        .frame(width: density == .compact ? 300 : 390)
        .background(density == .compact ? Color.sidebar : Color.bg)
    }
}

/// You at the foot of the Mac's sidebar: with something waiting, with nothing, and with a long name.
struct AccountCards: View {
    var body: some View {
        VStack(spacing: Space.sm) {
            AccountCard(name: "Pedro Alencar", waiting: 4, onAccount: {}, onBell: {})
            AccountCard(name: "Pedro Alencar", waiting: 0, onAccount: {}, onBell: {})
            AccountCard(name: "Fulano Beltrano de Albuquerque Sicrano Figueiredo", waiting: 120, onAccount: {}, onBell: {})
        }
        .frame(width: 320).padding(Space.sm).background(Color.sidebar)
    }
}

/// Many Bots, all quiet: how the list reads at a glance.
struct SidebarMany: View {
    let density: RowDensity
    var body: some View {
        let names = ["Atlas", "Pixel", "Nova", "Vega", "Orion", "Lia", "Davi", "Rui", "Íris", "Cora", "Lume", "Juno"]
        let roles = ["E-mail", "Pesquisa", nil, "Rotinas", "Código", "Produto", "Design", nil, "Finanças", "Agenda", nil, "Fotos"]
        VStack(alignment: .leading, spacing: Space.xxs) {
            ListSummary(name: nil, bots: 12, waiting: 0).padding(.horizontal, Space.sm).padding(.bottom, Space.sm)
            ForEach(Array(names.enumerated()), id: \.offset) { i, n in
                BotRow(n, face: .bot(seed: "m:\(i % 12):\((i * 5) % 12)"), role: roles[i], preview: "Sem mensagens")
                    .density(density)
            }
        }
        .padding(Space.sm)
        .frame(width: density == .compact ? 300 : 390)
        .background(density == .compact ? Color.sidebar : Color.bg)
    }
}

/// No Bots yet: the summary, the empty line written in the section, and Novo Bot.
struct SidebarNone: View {
    let density: RowDensity
    var body: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            ListSummary(name: nil, bots: 0, waiting: 0).padding(.horizontal, Space.sm).padding(.bottom, Space.sm)
            ListSectionLabel("Bots", folded: false, density: density, addRoom: true).overlay(alignment: .bottomTrailing) { SectionAddButton("Novo Bot", density: density) {} }
            InlineEmpty("Nenhum Bot ainda. ", link: "Crie o primeiro", after: " e diga o que ele faz por você.", density: density)
            Spacer(minLength: 0)
        }
        .padding(Space.sm)
        .frame(width: density == .compact ? 300 : 390)
        .background(density == .compact ? Color.sidebar : Color.bg)
    }
}

struct SidebarSheet: View {
    var body: some View {
        HStack(alignment: .top, spacing: Space.lg) {
            SidebarColumn(density: .compact)
            SidebarMany(density: .compact)
            AccountCards()
            SidebarNone(density: .compact)
            SidebarColumn(density: .roomy)
            SidebarNone(density: .roomy)
        }
        .padding(Space.lg)
        .background(Color.canvas)
    }
}

@MainActor func renderSidebar(to dir: URL) {
    BotRow.holdGlowStill(true)
    for dark in [true, false] {
        let host = NSHostingView(rootView: SidebarSheet().environment(\.colorScheme, dark ? .dark : .light))
        host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let size = host.fittingSize
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = host
        host.frame = NSRect(origin: .zero, size: size)
        host.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.6))
        guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { continue }
        host.cacheDisplay(in: host.bounds, to: rep)
        let url = dir.appendingPathComponent(dark ? "sidebar-dark.png" : "sidebar-light.png")
        try! rep.representation(using: .png, properties: [:])!.write(to: url)
        print("wrote", url.path)
    }
    BotRow.holdGlowStill(false)
}

// Channels (12/11): the Canais section in every state, long names, none, and the conversation's header.
// `swift run DesignGallery <dir> --channels` writes channels-dark.png and channels-light.png.

struct ChannelColumn: View {
    let density: RowDensity
    var body: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            ListSectionLabel("Canais", folded: false, density: density, addRoom: true).overlay(alignment: .bottomTrailing) { SectionAddButton("Novo canal", density: density) {} }
            ChannelRow("pauta", unread: 3, onAddBot: {}, onSettings: {}).density(density)
            ChannelRow("roteiro", unread: 128, onAddBot: {}, onSettings: {}).density(density)
            ChannelRow("produção", working: BotHue.color(for: "m:7:8"), onAddBot: {}, onSettings: {}).density(density)
            ChannelRow("aprovações", waiting: "Pede sua aprovação", onAddBot: {}, onSettings: {}).density(density)
            ChannelRow("Lançamento do site", selected: true, onAddBot: {}, onSettings: {}).density(density)
            ChannelRow("geral", onAddBot: {}, onSettings: {}).density(density).showingActions(true)
            ChannelRow("Canal do YouTube sobre GTA 6, ideias, roteiros e publicação", unread: 1, onAddBot: {}, onSettings: {}).density(density)
            ChannelRow("Você, Orion, Vega", slug: false, pinned: true).density(density)
            ListSectionLabel("Canais", folded: false, density: density, addRoom: true).overlay(alignment: .bottomTrailing) { SectionAddButton("Novo canal", density: density) {} }
            InlineEmpty("Nenhum canal ainda. ", link: "Crie um canal", after: " para cada assunto, com os Bots que cuidam dele.", density: density)
            ListSectionLabel("Canais", folded: true, count: 6, density: density, addRoom: true).overlay(alignment: .bottomTrailing) { SectionAddButton("Novo canal", density: density) {} }
        }
        .padding(Space.sm)
        .frame(width: density == .compact ? 300 : 390)
        .background(density == .compact ? Color.sidebar : Color.bg)
    }
}

/// The conversation's header for a channel: short, with a long topic, and many Bots.
struct ChannelHeaders: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            pill(ChannelHeaderTitle("pauta", topic: "Ideias e pautas da semana.", members: [("Leon", "m:3:4", nil), ("Bia", "m:7:8", nil)]))
            pill(ChannelHeaderTitle("Produção Final", topic: "Montagem, legenda, capa e publicação dos vídeos do canal, sempre com a sua aprovação antes de subir.",
                                    members: [("Rafa", "m:2:3", nil), ("Leon", "m:3:4", nil), ("Bia", "m:7:8", nil), ("Kirk", "m:0:3", nil), ("Theo", "m:11:3", nil), ("Íris", "m:5:5", nil)]))
            pill(ChannelHeaderTitle("geral", topic: nil, members: [("Orion", "m:4:9", nil)]))
        }
        .padding(Space.lg)
        .frame(width: 640, alignment: .leading)
        .background(Color.bg)
    }
    private func pill<V: View>(_ v: V) -> some View {
        v.padding(.horizontal, Space.sm).frame(height: 30).background(Capsule().fill(Color.surface2))
    }
}

struct ChannelSheet: View {
    var body: some View {
        HStack(alignment: .top, spacing: Space.lg) {
            ChannelColumn(density: .compact)
            ChannelColumn(density: .roomy)
            ChannelHeaders()
        }
        .padding(Space.lg)
        .background(Color.canvas)
    }
}

@MainActor func renderChannels(to dir: URL) {
    BotRow.holdGlowStill(true)
    for dark in [true, false] {
        let host = NSHostingView(rootView: ChannelSheet().environment(\.colorScheme, dark ? .dark : .light))
        host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let size = host.fittingSize
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = host
        host.frame = NSRect(origin: .zero, size: size)
        host.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.6))
        guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { continue }
        host.cacheDisplay(in: host.bounds, to: rep)
        let url = dir.appendingPathComponent(dark ? "channels-dark.png" : "channels-light.png")
        try! rep.representation(using: .png, properties: [:])!.write(to: url)
        print("wrote", url.path)
    }
    BotRow.holdGlowStill(false)
}
