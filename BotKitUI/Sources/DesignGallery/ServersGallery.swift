// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import BotKitUI

// Servers (12/11): the Mac's rail beside a filtered list (many servers, long names, none), the iPhone's switcher and
// its sheet, and the Novo servidor form. `swift run DesignGallery <dir> --servidores` writes servers-dark.png and
// servers-light.png.

/// A stand-in photo, drawn here: a sunset over hills, shrunk the way the form shrinks a real one.
@MainActor private let samplePhoto: String = {
    let art = ZStack {
        LinearGradient(colors: [Color(red: 0.98, green: 0.55, blue: 0.25), Color(red: 0.55, green: 0.2, blue: 0.5)], startPoint: .top, endPoint: .bottom)
        Circle().fill(Color(red: 1, green: 0.88, blue: 0.5)).frame(width: 90, height: 90).offset(y: 10)
        Ellipse().fill(Color(red: 0.16, green: 0.2, blue: 0.3)).frame(width: 380, height: 200).offset(x: -40, y: 150)
        Ellipse().fill(Color(red: 0.1, green: 0.13, blue: 0.22)).frame(width: 340, height: 180).offset(x: 90, y: 170)
    }
    .frame(width: 320, height: 320)
    let r = ImageRenderer(content: art); r.scale = 1
    guard let cg = r.cgImage, let png = NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:]) else { return "" }
    return AvatarPhoto.dataURL(from: png, side: ServerLook.photoSide) ?? ""
}()

@MainActor private let many: [ServerEntry] = [
    ServerEntry(serverId: "yt", name: "YouTube", glyph: "▶️", hue: 0, about: "Canal sobre GTA 6 para quem joga no console. Tom leve, direto, sem enrolação.", unread: true, waiting: 2),
    ServerEntry(serverId: "ig", name: "Instagram da loja", glyph: "I", hue: 5, about: "Posts e stories da loja de roupas.", unread: true),
    ServerEntry(serverId: "dev", name: "DEV", glyph: "D", hue: 3, about: "O app e o site."),
    ServerEntry(serverId: "casa", name: "Casa", glyph: "🏠", hue: 2, waiting: 12),
    ServerEntry(serverId: "vg", name: "Viagens", glyph: "V", hue: 7, about: "Roteiros e fotos das viagens.", photo: samplePhoto, unread: true),
    ServerEntry(serverId: "cl", name: "Cliente: Padaria Pão Quente da Esquina, unidade centro", glyph: "P", hue: 6, about: "Cardápio, encomendas e o perfil no Google de uma padaria de bairro que abriu a segunda loja este ano e quer vender por encomenda.", unread: true),
    ServerEntry(serverId: "fin", name: "Finanças", glyph: "F", hue: 9),
    ServerEntry(serverId: "es", name: "Estudos", glyph: "E", hue: 10),
]

/// The Mac's rail with the list beside it, the way the app puts them: one server open, its header on top.
private struct RailColumn: View {
    let entries: [ServerEntry]
    let selected: String?
    var dropOn: String? = nil
    var body: some View {
        let open = entries.first { $0.serverId == selected }
        HStack(spacing: 0) {
            ServerRailStack(top: 16, onNew: {}) {
                ServerRailItem(.all(waiting: 1), selected: selected == nil) {}
                ServerRailDivider()
                ForEach(entries) { e in ServerRailItem(e, selected: e.serverId == selected, dropTarget: e.serverId == dropOn) {} }
            }
            Rectangle().fill(Color.border).frame(width: 1)
            VStack(alignment: .leading, spacing: Space.xxs) {
                if let open {
                    ServerHeader(open, onEdit: {}).padding(.horizontal, Space.sm).padding(.top, Space.md).padding(.bottom, Space.xs)
                } else {
                    ListSummary(name: "Alex", bots: 8, waiting: 3).padding(.horizontal, Space.sm).padding(.top, Space.md).padding(.bottom, Space.xs)
                }
                ListSectionLabel("Canais", folded: false, density: .compact, addRoom: true).overlay(alignment: .bottomTrailing) { SectionAddButton("Novo canal", density: .compact) {} }
                ChannelRow("pauta", unread: 3, onAddBot: {}, onSettings: {}).density(.compact)
                ChannelRow("roteiro", selected: true, onAddBot: {}, onSettings: {}).density(.compact)
                ListSectionLabel("Bots", folded: false, density: .compact, addRoom: true).overlay(alignment: .bottomTrailing) { SectionAddButton("Novo Bot", density: .compact) {} }
                BotRow("Leon", face: .bot(seed: "m:3:4", photo: nil), status: .waiting("Pede sua aprovação"), role: "Estratégia", unread: true).density(.compact)
                BotRow("Bia", face: .bot(seed: "m:7:8", photo: nil), status: .idle, role: "Roteiro").density(.compact)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Space.sm)
            .frame(width: 280)
        }
        .frame(height: 560)
        .background(Color.sidebar)
        .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
    }
}

/// An empty server: the header asks for the project's line, the list says what to do.
private struct EmptyServerColumn: View {
    var body: some View {
        let e = ServerEntry(serverId: "novo", name: "Podcast", glyph: "🎙", hue: 4)
        HStack(spacing: 0) {
            ServerRailStack(top: 16, onNew: {}) {
                ServerRailItem(.all(), selected: false) {}
                ServerRailDivider()
                ServerRailItem(e, selected: true) {}
            }
            Rectangle().fill(Color.border).frame(width: 1)
            VStack(alignment: .leading, spacing: Space.xxs) {
                ServerHeader(e, onEdit: {}).padding(.horizontal, Space.sm).padding(.top, Space.md).padding(.bottom, Space.xs)
                ListSectionLabel("Canais", folded: false, density: .compact, addRoom: true).overlay(alignment: .bottomTrailing) { SectionAddButton("Novo canal", density: .compact) {} }
                InlineEmpty("Nenhum canal ainda. ", link: "Crie um canal", after: " para cada assunto, com os Bots que cuidam dele.", density: .compact)
                ListSectionLabel("Bots", folded: false, density: .compact, addRoom: true).overlay(alignment: .bottomTrailing) { SectionAddButton("Novo Bot", density: .compact) {} }
                InlineEmpty("Nenhum Bot aqui. Arraste um Bot para cá ou ", link: "crie um Bot neste servidor", after: ".", density: .compact)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Space.sm)
            .frame(width: 280)
        }
        .frame(height: 560)
        .background(Color.sidebar)
        .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
    }
}

/// The iPhone: the switcher on top of the list (Tudo, a server, a long name) and its sheet.
private struct PhoneServers: View {
    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            VStack(alignment: .leading, spacing: Space.sm) {
                ServerSwitcherButton(.all(), waitingElsewhere: 0, unreadElsewhere: false) {}
                ServerSwitcherButton(many[0], waitingElsewhere: 3) {}
                ServerSwitcherButton(many[4], unreadElsewhere: true) {}
                Text(many[0].about!).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(2)
            }
            .padding(Space.lg)
            .frame(width: 390, alignment: .leading)
            .background(Color.bg)
            .clipShape(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
            VStack(alignment: .leading, spacing: Space.sm) {
                Capsule().fill(Color.borderInput.opacity(0.5)).frame(width: 36, height: 5).frame(maxWidth: .infinity)
                Text("Servidores").textStyle(.title).foregroundStyle(Color.text).padding(.horizontal, Space.sm)
                ServerPicker([.all(waiting: 1)] + many, selected: "yt", onPick: { _ in }, onNew: {})
            }
            .padding(Space.lg)
            .frame(width: 390, alignment: .leading)
            .background(Color.bg)
            .clipShape(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
            VStack(alignment: .leading, spacing: Space.sm) {
                Text("Sem servidores").textStyle(.caption).foregroundStyle(Color.textSubtle).padding(.horizontal, Space.sm)
                ServerPicker([.all()], selected: nil, onPick: { _ in }, onNew: {})
            }
            .padding(Space.lg)
            .frame(width: 390, alignment: .leading)
            .background(Color.bg)
            .clipShape(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
        }
    }
}

/// Novo servidor, filled in: with the name's letter, an emoji or a photo on the tile.
private struct FormCard: View {
    @State var name = "Instagram da loja"
    @State var icon = ""
    @State var photo: String? = nil
    @State var hue = 5
    @State var about = "Posts e stories da loja de roupas, para mulheres de 25 a 40 anos. Tom próximo, sem gíria."
    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            Text("Novo servidor").textStyle(.title).foregroundStyle(Color.text)
            ServerFormFields(name: $name, icon: $icon, photo: $photo, hue: $hue, about: $about, autofocus: false)
            HStack {
                Spacer()
                Button("Cancelar") {}.buttonStyle(BotButtonStyle(.secondary))
                Button("Criar servidor") {}.buttonStyle(BotButtonStyle(.primary))
            }
        }
        .padding(20)
        .frame(width: 440)
        .background(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).fill(Color.bg))
        .overlay(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
    }
}

/// The icon's picker as it opens from the tile (drawn in place: a popover is a window of its own), in its three
/// states: nothing picked, an emoji picked, a photo.
private struct PickerCard: View {
    @State var icon: String
    @State var photo: String?
    let hue: Int
    var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            ServerIconTile(glyph: ServerLook.glyph(icon: icon, title: "Loja"), hue: hue, photo: photo)
            ServerIconPicker(icon: $icon, photo: $photo, onPhoto: {})
                .clipShape(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).strokeBorder(Color.border, lineWidth: 1))
        }
    }
}

/// The form on the iPhone's width: the colours wrap in two rows.
private struct PhoneForm: View {
    @State var name = "Cliente: Padaria Pão Quente da Esquina"
    @State var icon = "🍳"
    @State var photo: String? = nil
    @State var hue = 6
    @State var about = ""
    var body: some View {
        ServerFormFields(name: $name, icon: $icon, photo: $photo, hue: $hue, about: $about, autofocus: false)
            .padding(Space.lg)
            .frame(width: 390, alignment: .leading)
            .background(Color.bg)
            .clipShape(RoundedRectangle(cornerRadius: Radius.xl, style: .continuous))
    }
}

struct ServersSheet: View {
    var body: some View {
        HStack(alignment: .top, spacing: Space.lg) {
            RailColumn(entries: many, selected: "yt", dropOn: "dev")
            RailColumn(entries: [], selected: nil)
            EmptyServerColumn()
            PhoneServers()
            VStack(alignment: .leading, spacing: Space.lg) {
                FormCard()
                FormCard(icon: "🎬", hue: 0)
                FormCard(name: "Viagens", photo: samplePhoto, hue: 7)
                PhoneForm()
            }
            VStack(alignment: .leading, spacing: Space.lg) {
                PickerCard(icon: "", photo: nil, hue: 5)
                PickerCard(icon: "🎬", photo: nil, hue: 0)
                PickerCard(icon: "", photo: samplePhoto, hue: 7)
            }
        }
        .padding(Space.lg)
        .background(Color.canvas)
    }
}

@MainActor func renderServers(to dir: URL) {
    for dark in [true, false] {
        let host = NSHostingView(rootView: ServersSheet().environment(\.colorScheme, dark ? .dark : .light))
        host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let size = host.fittingSize
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = host
        host.frame = NSRect(origin: .zero, size: size)
        host.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.6))
        guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { continue }
        host.cacheDisplay(in: host.bounds, to: rep)
        let url = dir.appendingPathComponent(dark ? "servers-dark.png" : "servers-light.png")
        try! rep.representation(using: .png, properties: [:])!.write(to: url)
        print("wrote", url.path)
    }
}
