// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import UniformTypeIdentifiers
import ImageIO
#if os(iOS)
import PhotosUI
#endif

// Servers (Alex, 12/11: "servidor seria por exemplo um canal do YouTube, aí outro já seria outro canal só que do
// Instagram"): a project with its own name, icon, context, channels and Bots. In the app a server is a folder with a
// letter, emoji or photo and a colour. On the Mac they sit in a narrow column of tiles left of the list; on the iPhone a
// switcher on top of the list opens them in a sheet. Everything here is drawn the Bots way: the kit's rounded squares,
// the Bot hues, amber only for what waits on you.

/// How a server looks, worked out once for the Mac, the iPhone and the tests.
public enum ServerLook {
    /// The tile's mark: the icon you picked (its first letter or emoji), else the name's first letter, else "#".
    /// The palette's hue a photo shows most: its pixels (a 40 pt thumbnail) each go to the nearest palette colour,
    /// weighted by how vivid they are; a photo with nearly no colour gets the grey. Nil when it can't be read.
    public static func hue(ofPhoto data: Data) -> Int? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                                                          kCGImageSourceThumbnailMaxPixelSize: 40] as CFDictionary)
        else { return nil }
        let w = thumb.width, h = thumb.height
        var pixels = [UInt8](repeating: 0, count: w * h * 4)
        guard let ctx = CGContext(data: &pixels, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        ctx.draw(thumb, in: CGRect(x: 0, y: 0, width: w, height: h))
        var weights = [Double](repeating: 0, count: palette.count)
        var vivid = 0.0
        for i in stride(from: 0, to: pixels.count, by: 4) where pixels[i + 3] > 128 {
            let r = Double(pixels[i]), g = Double(pixels[i + 1]), b = Double(pixels[i + 2])
            let hi = max(r, g, b), lo = min(r, g, b)
            let saturation = hi == 0 ? 0 : (hi - lo) / hi, brightness = hi / 255
            let weight = saturation * brightness
            guard saturation > 0.2, brightness > 0.2 else { continue }
            vivid += weight
            let nearest = palette.indices.filter { $0 != grey }.min { a, b2 in
                distance(palette[a], (r, g, b)) < distance(palette[b2], (r, g, b))
            }!
            weights[nearest] += weight
        }
        // Under a tenth of the pixels' worth of colour: a black-and-white or washed-out photo.
        guard vivid > Double(w * h) * 0.06, let best = weights.indices.max(by: { weights[$0] < weights[$1] }) else { return grey }
        return best
    }
    /// BotHue.all as numbers (its order), and which one is the grey.
    private static let palette: [(Double, Double, Double)] = [(255, 90, 95), (255, 138, 61), (34, 197, 94), (56, 189, 248), (167, 139, 250),
        (244, 114, 182), (234, 179, 8), (229, 229, 229), (20, 184, 166), (99, 102, 241), (132, 204, 22), (192, 132, 87)]
    private static let grey = 7
    private static func distance(_ a: (Double, Double, Double), _ b: (Double, Double, Double)) -> Double {
        // The "redmean" weighting: closer to how far apart two colours look than plain RGB.
        let rm = (a.0 + b.0) / 2, dr = a.0 - b.0, dg = a.1 - b.1, db = a.2 - b.2
        return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db
    }

    public static func glyph(icon: String?, title: String?) -> String {
        let picked = cleanIcon(icon ?? "")
        if !picked.isEmpty { return picked }
        let fromName = cleanIcon(title ?? "")
        return fromName.isEmpty ? "#" : fromName
    }
    /// What the icon field keeps: one letter (in capitals) or one emoji; spaces and punctuation before it are skipped.
    public static func cleanIcon(_ typed: String) -> String {
        guard let first = typed.first(where: { !$0.isWhitespace && !($0.isPunctuation && !$0.isEmoji) }) else { return "" }
        return first.isLetter ? String(first).uppercased() : String(first)
    }
    /// The server's photo, when it's one the tile can draw: a small picture as a data URL (the same a Bot's photo is,
    /// AvatarPhoto.dataURL), kept in the folder's team JSON. Anything else, or one too big for a row, is no photo.
    public static func photo(_ dataURL: String?) -> String? {
        guard let dataURL, dataURL.hasPrefix("data:image/"), dataURL.count < photoLimit else { return nil }
        return dataURL
    }
    /// The longest photo kept, in characters (a Bot's has the same limit); the form shrinks pictures to `photoSide` px.
    public static let photoLimit = 400_000, photoSide = 160
    /// Emojis to pick from, eight per theme: work, video, money, home, study.
    public static let emojis: [String] = [
        "💼", "📈", "📊", "🗂️", "📝", "📣", "💡", "🎯",
        "🎬", "🎥", "📺", "▶️", "📸", "🎙️", "🎧", "🎮",
        "💰", "💳", "🧾", "🛒", "🏪", "📦", "🏷️", "🤝",
        "🏠", "🍳", "🧹", "🌱", "🐶", "🚗", "✈️", "❤️",
        "📚", "🎓", "🧠", "✏️", "🔬", "💻", "🌎", "⭐️",
    ]
    /// The server's colour: the one you picked, else one taken from its id (it never changes by itself).
    public static func hue(_ hue: Int?, id: String) -> Int {
        if let hue, BotHue.all.indices.contains(hue) { return hue }
        return BotHue.index(for: id)
    }
    /// The amber count on a tile: up to 9, then "9+", so the badge keeps one size.
    public static func count(_ n: Int) -> String { n > 9 ? "9+" : "\(n)" }
    /// What a screen reader says about a tile.
    public static func accessibility(name: String, selected: Bool, unread: Bool, waiting: Int) -> String {
        var parts = [name]
        if selected { parts.append("aberto") }
        if waiting > 0 { parts.append(waiting == 1 ? "1 esperando você" : "\(waiting) esperando você") }
        else if unread { parts.append("mensagens novas") }
        return parts.joined(separator: ", ")
    }
}

private extension Character {
    var isEmoji: Bool { unicodeScalars.contains { $0.properties.isEmojiPresentation || ($0.properties.isEmoji && $0.value > 0xFF) } }
}

/// One entry of the rail or the switcher: the DMs (id nil) or a server.
public struct ServerEntry: Identifiable, Hashable {
    public let serverId: String?
    public var name: String
    public var glyph: String
    public var hue: Int
    public var about: String?
    /// Its photo (a data URL), drawn in place of the letter or emoji.
    public var photo: String?
    /// Something new to read in it (a dot).
    public var unread: Bool
    /// How many of its Bots wait on you (the amber count).
    public var waiting: Int
    public var id: String { serverId ?? "all" }
    public init(serverId: String?, name: String, glyph: String = "", hue: Int = 0, about: String? = nil, photo: String? = nil, unread: Bool = false, waiting: Int = 0) {
        self.serverId = serverId; self.name = name; self.glyph = glyph; self.hue = hue; self.about = about; self.photo = photo; self.unread = unread; self.waiting = waiting
    }
    /// The DMs: the Bots, channels and people in no server (Alex, 13/11: a "Tudo" with every server's mixed in was a mess).
    public static func all(unread: Bool = false, waiting: Int = 0) -> ServerEntry { ServerEntry(serverId: nil, name: "Mensagens diretas", unread: unread, waiting: waiting) }
}

/// A server's square: its photo, else its letter or emoji in its colour on a soft fill of the same colour. The DMs'
/// is two speech bubbles.
public struct ServerTile: View {
    let glyph: String
    let hue: Int
    var size: CGFloat
    var selected: Bool
    var isAll: Bool
    var photo: String?
    public init(glyph: String, hue: Int, size: CGFloat = Layout.serverIcon, selected: Bool = false, photo: String? = nil) {
        self.glyph = glyph; self.hue = hue; self.size = size; self.selected = selected; self.isAll = false; self.photo = photo
    }
    public init(_ entry: ServerEntry, size: CGFloat = Layout.serverIcon, selected: Bool = false) {
        self.photo = entry.photo
        self.glyph = entry.glyph; self.hue = entry.hue; self.size = size; self.selected = selected; self.isAll = entry.serverId == nil
    }
    /// 30% of the side, as every control of the kit.
    static func radius(_ size: CGFloat) -> CGFloat { (size * 0.3).rounded() }
    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: Self.radius(size), style: .continuous)
        if isAll {
            // The DMs: two speech bubbles on the rail's quiet square, like Discord's first tile.
            Image(systemName: "bubble.left.and.bubble.right.fill")
                .scaledFont(size: size * 0.36, weight: .semibold)
                .foregroundStyle(selected ? Color.text : Color.textMuted)
                .frame(width: size, height: size)
                .background(shape.fill(Color.surface2))
                .overlay(shape.strokeBorder(Color.border, lineWidth: 1))
                .accessibilityHidden(true)
        } else {
            let color = BotHue.all[BotHue.all.indices.contains(hue) ? hue : 0]
            if let image = AvatarPhoto.image(ServerLook.photo(photo)) {
                // The photo fills the square, cut to its rounded shape; the colour stays as its fine edge.
                image.resizable().scaledToFill().frame(width: size, height: size).clipShape(shape)
                    .overlay(shape.strokeBorder(color.opacity(selected ? 0.7 : 0.35), lineWidth: 1))
                    .accessibilityHidden(true)
            } else {
            Text(glyph)
                .scaledFont(size: size * 0.44, weight: .bold, design: .rounded)
                .foregroundStyle(BotHue.ink[BotHue.ink.indices.contains(hue) ? hue : 0])
                .lineLimit(1).minimumScaleFactor(0.5)
                .frame(width: size, height: size)
                .background(shape.fill(color.opacity(selected ? 0.30 : 0.18)))
                .overlay(shape.strokeBorder(color.opacity(selected ? 0.55 : 0.28), lineWidth: 1))
                .accessibilityHidden(true)
            }
        }
    }
}

/// One tile of the Mac's rail: the square, a thin bar at the left edge (tall when open, a dot when there's something
/// new), and the amber count when a Bot in it waits on you. Hover shows the name as a tooltip.
public struct ServerRailItem: View {
    let entry: ServerEntry
    let selected: Bool
    var dropTarget: Bool
    let action: () -> Void
    @State private var hover = false
    public init(_ entry: ServerEntry, selected: Bool, dropTarget: Bool = false, action: @escaping () -> Void) {
        self.entry = entry; self.selected = selected; self.dropTarget = dropTarget; self.action = action
    }
    /// The bar's height: open, pointed at, something new, nothing.
    var barHeight: CGFloat { selected ? 24 : hover ? 16 : entry.unread || entry.waiting > 0 ? 8 : 0 }
    public var body: some View {
        Button(action: action) {
            ServerTile(entry, selected: selected || hover)
                .overlay {
                    RoundedRectangle(cornerRadius: ServerTile.radius(Layout.serverIcon) + 3, style: .continuous)
                        .strokeBorder(Color.accent, lineWidth: 2).padding(-3)
                        .opacity(dropTarget ? 1 : 0)
                }
                .overlay(alignment: .bottomTrailing) {
                    if entry.waiting > 0 { WaitingCount(n: entry.waiting).offset(x: 5, y: 5) }
                }
                .frame(width: Layout.serverRail, height: Layout.serverIcon)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .leading) {
            Capsule().fill(Color.text)
                .frame(width: 4, height: max(barHeight, 1))
                .opacity(barHeight > 0 ? 1 : 0)
                .offset(x: -2)   // half under the window's edge, like a tab pulled out
                .motion(Motion.spring, value: barHeight)
                .accessibilityHidden(true)
        }
        .onHover { hover = $0 }
        #if os(macOS)
        .help(entry.name)
        #endif
        .accessibilityLabel(ServerLook.accessibility(name: entry.name, selected: selected, unread: entry.unread, waiting: entry.waiting))
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }
}

/// The amber count of what waits on you: the one "esperando você" look (warning with the background's ink).
struct WaitingCount: View {
    let n: Int
    var body: some View {
        Text(ServerLook.count(n)).scaledFont(size: 11, weight: .bold).monospacedDigit()
            .foregroundStyle(Color.bg)
            .padding(.horizontal, 5).frame(minWidth: 18, minHeight: 18)
            .background(Capsule().fill(Color.warning))
            .overlay(Capsule().strokeBorder(Color.sidebar, lineWidth: 2).padding(-2))
            .fixedSize()
            .accessibilityHidden(true)
    }
}

/// "+ Novo servidor" at the foot of the rail: a dashed square, like Novo Bot's.
public struct NewServerTile: View {
    let action: () -> Void
    @State private var hover = false
    public init(action: @escaping () -> Void) { self.action = action }
    public var body: some View {
        let size = Layout.serverIcon
        Button(action: action) {
            RoundedRectangle(cornerRadius: ServerTile.radius(size), style: .continuous)
                .strokeBorder(Color.borderInput.opacity(hover ? 0.9 : 0.55), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                .background(RoundedRectangle(cornerRadius: ServerTile.radius(size), style: .continuous).fill(hover ? Color.surface2 : .clear))
                .frame(width: size, height: size)
                .overlay(Image(systemName: "plus").font(.system(size: 16, weight: .semibold)).foregroundStyle(hover ? Color.text : Color.textMuted))
                .frame(width: Layout.serverRail, height: size)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        #if os(macOS)
        .help("Novo servidor")
        #endif
        .accessibilityLabel("Novo servidor")
    }
}

/// The rail's column: room for the window's buttons on top, then the tiles (Tudo, a line, the servers) scrolling, with
/// Novo servidor right after the last one, like Slack's (Alex, 13/11: it sat alone at the foot). The app passes the
/// tiles, with its own menus and drops.
public struct ServerRailStack<Content: View>: View {
    var top: CGFloat
    let onNew: () -> Void
    @ViewBuilder let content: () -> Content
    public init(top: CGFloat = 52, onNew: @escaping () -> Void, @ViewBuilder content: @escaping () -> Content) {
        self.top = top; self.onNew = onNew; self.content = content
    }
    public var body: some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: top)
            ScrollView {
                VStack(spacing: Space.sm) {
                    content()
                    NewServerTile(action: onNew).padding(.top, Space.xxs)
                }
                .padding(.vertical, Space.xs)
            }
            .scrollIndicators(.never)
        }
        .frame(width: Layout.serverRail)
        .frame(maxHeight: .infinity)
    }
}

/// The short line between Tudo and the servers.
public struct ServerRailDivider: View {
    public init() {}
    public var body: some View { Capsule().fill(Color.border).frame(width: Layout.serverIcon * 0.6, height: 2).accessibilityHidden(true) }
}

/// The top of the list while a server is open: its tile, its name and what the project is (two lines at most).
public struct ServerHeader: View {
    let entry: ServerEntry
    var onBand = false
    var onEdit: (() -> Void)?
    /// `onBand`: on the server's colour (the Mac's band, as the iPhone's): the name large, bold and wide, in white.
    public init(_ entry: ServerEntry, onBand: Bool = false, onEdit: (() -> Void)? = nil) { self.entry = entry; self.onBand = onBand; self.onEdit = onEdit }
    public var body: some View {
        HStack(alignment: onBand ? .center : .top, spacing: Space.md) {
            ServerTile(entry, size: Layout.listFace)
            VStack(alignment: .leading, spacing: Space.xxs) {
                if onBand {
                    Text(entry.name).font(.system(size: 20, weight: .bold).width(.expanded)).foregroundStyle(.white)
                        .lineLimit(1).truncationMode(.tail).accessibilityAddTraits(.isHeader)
                } else {
                    Text(entry.name).textStyle(.callout).foregroundStyle(Color.text).lineLimit(1).truncationMode(.tail)
                }
                if let about = entry.about?.trimmingCharacters(in: .whitespacesAndNewlines), !about.isEmpty {
                    Text(about).textStyle(.caption).foregroundStyle(onBand ? Color.white.opacity(0.82) : Color.textMuted).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                } else if let onEdit {
                    InlineEmpty("", link: "Diga do que é o projeto", after: ": os Bots dele leem isso.", density: .compact, action: onEdit)
                        .padding(.horizontal, -Space.sm).padding(.vertical, -Space.xs)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let onEdit { IconButton("pencil", label: "Editar servidor", size: 28, action: onEdit) }
        }
        .accessibilityElement(children: .contain)
    }
}

/// The iPhone's switcher on top of the list: the open server's tile and name with a ⌄; the amber count says how many
/// wait on you in the other servers.
public struct ServerSwitcherButton: View {
    let entry: ServerEntry
    var waitingElsewhere: Int
    var unreadElsewhere: Bool
    let action: () -> Void
    public init(_ entry: ServerEntry, waitingElsewhere: Int = 0, unreadElsewhere: Bool = false, action: @escaping () -> Void) {
        self.entry = entry; self.waitingElsewhere = waitingElsewhere; self.unreadElsewhere = unreadElsewhere; self.action = action
    }
    public var body: some View {
        Button(action: action) {
            HStack(spacing: Space.sm) {
                ServerTile(entry, size: 28)
                Text(entry.name).textStyle(.title).foregroundStyle(Color.text).lineLimit(1).truncationMode(.tail)
                Image(systemName: "chevron.down").font(.system(size: 13, weight: .bold)).foregroundStyle(Color.textMuted)
                if waitingElsewhere > 0 {
                    WaitingCount(n: waitingElsewhere)
                } else if unreadElsewhere {
                    Circle().fill(Color.unread).frame(width: 8, height: 8).accessibilityHidden(true)
                }
                Spacer(minLength: 0)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Servidor: \(entry.name)")
        .accessibilityHint(waitingElsewhere > 0 ? "\(waitingElsewhere) esperando você em outros servidores. Toque para trocar." : "Toque para trocar de servidor.")
    }
}

/// The switcher's sheet: Tudo and every server (what waits on you, what's new), the open one checked, and Novo servidor.
public struct ServerPicker: View {
    let entries: [ServerEntry]
    let selected: String?
    let onPick: (ServerEntry) -> Void
    let onNew: () -> Void
    public init(_ entries: [ServerEntry], selected: String?, onPick: @escaping (ServerEntry) -> Void, onNew: @escaping () -> Void) {
        self.entries = entries; self.selected = selected; self.onPick = onPick; self.onNew = onNew
    }
    public var body: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            ForEach(entries) { e in
                ServerPickerRow(e, selected: e.serverId == selected) { onPick(e) }
            }
            NewBotRow("Novo servidor", density: .roomy, action: onNew)
        }
    }
}

/// One server in the switcher's sheet, 52 tall.
public struct ServerPickerRow: View {
    let entry: ServerEntry
    let selected: Bool
    let action: () -> Void
    public init(_ entry: ServerEntry, selected: Bool, action: @escaping () -> Void) { self.entry = entry; self.selected = selected; self.action = action }
    public var body: some View {
        Button(action: action) {
            HStack(spacing: Space.md) {
                ServerTile(entry, size: Layout.listFacePhone, selected: selected)
                VStack(alignment: .leading, spacing: 1) {
                    Text(entry.name).textStyle(.body).fontWeight(entry.unread || entry.waiting > 0 ? .semibold : .medium)
                        .foregroundStyle(Color.text).lineLimit(1).truncationMode(.tail)
                    if let about = entry.about?.trimmingCharacters(in: .whitespacesAndNewlines), !about.isEmpty {
                        Text(about).textStyle(.small).foregroundStyle(Color.textMuted).lineLimit(1).truncationMode(.tail)
                    }
                }
                Spacer(minLength: Space.sm)
                if entry.waiting > 0 { WaitingCount(n: entry.waiting) }
                else if entry.unread { Circle().fill(Color.unread).frame(width: 8, height: 8).accessibilityHidden(true) }
                if selected { Image(systemName: "checkmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.accent) }
            }
            .padding(.horizontal, Space.sm)
            .frame(minHeight: Layout.listRowPhone)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(selected ? Color.surface2 : .clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(ServerLook.accessibility(name: entry.name, selected: selected, unread: entry.unread, waiting: entry.waiting))
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }
}

/// Novo servidor / Editar servidor: the name, the icon, the colour from the Bots' hues and "Sobre o projeto" in a
/// sentence or two. The tile on top shows it as it will look, and a click on it picks the icon: an emoji, a letter or
/// a photo (Alex, 13/11: "colocar a opção de emoji ou foto, quando clica ali na foto").
public struct ServerFormFields: View {
    @Binding var name: String
    @Binding var icon: String
    @Binding var photo: String?
    @Binding var hue: Int
    @Binding var about: String
    var autofocus: Bool
    @State private var choosing = false
    @State private var dropping = false
    @State private var problem: String?
    #if os(iOS)
    @State private var item: PhotosPickerItem?
    #endif
    public static let nameLimit = 40, aboutLimit = 600
    #if os(iOS)
    static let iconHint = "Toque no ícone para pôr uma foto. Sem foto, vale a primeira letra ou emoji do nome."
    #else
    static let iconHint = "Clique no ícone ou arraste uma imagem nele. Sem foto, vale a primeira letra ou emoji do nome."
    #endif
    public init(name: Binding<String>, icon: Binding<String>, photo: Binding<String?>, hue: Binding<Int>, about: Binding<String>, autofocus: Bool = true) {
        _name = name; _icon = icon; _photo = photo; _hue = hue; _about = about; self.autofocus = autofocus
    }
    public var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            VStack(alignment: .leading, spacing: Space.sm) {
                HStack(spacing: Space.md) {
                    iconButton
                    FloatingField("Nome do servidor", text: $name, limit: Self.nameLimit, autofocus: autofocus)
                }
                if let problem {
                    Text(problem).textStyle(.small).foregroundStyle(Color.danger).fixedSize(horizontal: false, vertical: true)
                } else if photo == nil {
                    Text(Self.iconHint)
                        .textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true)
                }
            }
            VStack(alignment: .leading, spacing: Space.xs) {
                Text("Cor").textStyle(.caption).foregroundStyle(Color.textSubtle)
                // One row on every screen (Alex, 14/11: on the iPhone it broke in two): the swatches share the width.
                HuePicker(selection: $hue, columns: BotHue.all.count, fill: true)
            }
            VStack(alignment: .leading, spacing: Space.xs) {
                Text("Sobre o projeto").textStyle(.caption).foregroundStyle(Color.textSubtle)
                TextBox("Para quem é, o tom, o que é. Uma ou duas frases.", text: $about, minHeight: 88, limit: Self.aboutLimit)
                    .frame(height: 88)
                Text("Cada Bot deste servidor lê isso antes de trabalhar.").textStyle(.small).foregroundStyle(Color.textMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        #if os(iOS)
        .photosPicker(isPresented: $choosing, selection: $item, matching: .images)
        .onChange(of: item) { _, picked in
            guard let picked else { return }
            Task { let data = try? await picked.loadTransferable(type: Data.self); await MainActor.run { use(data); item = nil } }
        }
        #else
        .fileImporter(isPresented: $choosing, allowedContentTypes: [.image]) { result in
            if case .success(let url) = result { useFile(url) }
        }
        #endif
    }

    /// The tile as a button that goes straight to a photo (Alex, 14/11: only a photo or text; an emoji goes in the
    /// name, whose first letter or emoji is the icon). A pencil on its corner says it changes; held (or right-clicked), it
    /// can go back to the name's letter. On the Mac a picture dropped on it is the photo.
    private var iconButton: some View {
        Button {
            #if os(iOS)
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
            #endif
            choosing = true
        } label: {
            ServerIconTile(glyph: ServerLook.glyph(icon: icon, title: name), hue: hue, photo: photo, dropping: dropping)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(photo == nil ? "Escolher uma foto para o servidor" : "Trocar a foto do servidor")
        .contextMenu {
            Button { choosing = true } label: { Label(photo == nil ? "Escolher foto" : "Trocar foto", systemImage: "photo") }
            if photo != nil || !icon.isEmpty {
                Button(role: .destructive) { icon = ""; photo = nil } label: { Label("Usar a letra do nome", systemImage: "textformat") }
            }
        }
        #if os(macOS)
        .help("Escolher uma foto para o servidor")
        .dropDestination(for: URL.self) { urls, _ in
            guard let url = urls.first else { return false }
            useFile(url); return true
        } isTargeted: { dropping = $0 }
        #endif
    }

    private func useFile(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        use(try? Data(contentsOf: url))
    }

    private func use(_ data: Data?) {
        guard let data, let url = ServerLook.photo(AvatarPhoto.dataURL(from: data, side: ServerLook.photoSide)) else {
            problem = "Não consegui abrir essa imagem. Tente outra."; return
        }
        problem = nil
        photo = url
        // The colour follows the photo (Alex, 14/11): the palette's hue it shows most; still yours to change.
        if let picked = ServerLook.hue(ofPhoto: data) { hue = picked }
    }
}

/// The form's tile, 56 wide, with the pencil that says a click changes it.
public struct ServerIconTile: View {
    let glyph: String
    let hue: Int
    var photo: String?
    var dropping: Bool
    public init(glyph: String, hue: Int, photo: String? = nil, dropping: Bool = false) {
        self.glyph = glyph; self.hue = hue; self.photo = photo; self.dropping = dropping
    }
    public var body: some View {
        let size: CGFloat = 56
        ServerTile(glyph: glyph, hue: hue, size: size, selected: true, photo: photo)
            .overlay {
                RoundedRectangle(cornerRadius: ServerTile.radius(size) + 3, style: .continuous)
                    .strokeBorder(Color.accent, lineWidth: 2).padding(-3).opacity(dropping ? 1 : 0)
            }
            .overlay(alignment: .bottomTrailing) {
                Image(systemName: "pencil").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.text)
                    .frame(width: 20, height: 20)
                    .background(Circle().fill(Color.surface))
                    .overlay(Circle().strokeBorder(Color.border, lineWidth: 1))
                    .offset(x: 5, y: 5)
                    .accessibilityHidden(true)
            }
            .contentShape(Rectangle())
    }
}

/// What opens from the form's tile: emojis to pick by theme, a field for any other emoji or one letter, "Escolher
/// foto" and, when there's something to take off, "Tirar" (back to the name's first letter).
public struct ServerIconPicker: View {
    @Binding var icon: String
    @Binding var photo: String?
    let onPhoto: () -> Void
    let onDone: () -> Void
    @FocusState private var typing: Bool
    public init(icon: Binding<String>, photo: Binding<String?>, onPhoto: @escaping () -> Void, onDone: @escaping () -> Void = {}) {
        _icon = icon; _photo = photo; self.onPhoto = onPhoto; self.onDone = onDone
    }
    #if os(iOS)
    /// A finger's reach on the iPhone's sheet.
    private static let cell: CGFloat = 44
    #else
    private static let cell: CGFloat = 32
    #endif
    public var body: some View {
        #if os(iOS)
        // Taller than half the screen: it scrolls, and the large detent shows it all.
        ScrollView { content }
            .scrollBounceBehavior(.basedOnSize)
            .background(Color.surface)
        #else
        content
        #endif
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            VStack(alignment: .leading, spacing: Space.sm) {
                Text("Emoji").textStyle(.caption).foregroundStyle(Color.textSubtle)
                LazyVGrid(columns: Self.columns, spacing: Space.xxs) {
                    ForEach(ServerLook.emojis, id: \.self) { e in
                        EmojiCell(emoji: e, picked: photo == nil && icon == e, side: Self.cell) { icon = e; photo = nil; onDone() }
                    }
                }
                HStack(spacing: Space.sm) {
                    TextField("", text: Binding(get: { icon }, set: { icon = ServerLook.cleanIcon($0); if !icon.isEmpty { photo = nil } }),
                              prompt: Text("Outro emoji ou uma letra").foregroundStyle(Color.textSubtle))
                        .textFieldStyle(.plain).textStyle(.body).foregroundStyle(Color.text)
                        .focused($typing)
                        .onSubmit(onDone)
                        .padding(.horizontal, Space.sm).scaledHeight(32, like: .body)
                        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(Color.surface2))
                        .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).strokeBorder(typing ? Color.accent : Color.border, lineWidth: 1))
                        .accessibilityLabel("Outro emoji ou uma letra")
                    #if os(macOS)
                    // The Mac's own emoji panel types into the field.
                    IconButton("face.smiling", label: "Abrir os emojis do Mac", size: 32) {
                        typing = true
                        DispatchQueue.main.async { NSApp.orderFrontCharacterPalette(nil) }
                    }
                    .help("Abrir os emojis do Mac")
                    #endif
                }
            }
            Rectangle().fill(Color.border).frame(height: 1)
            HStack(spacing: Space.sm) {
                Button(action: onPhoto) { Label(photo == nil ? "Escolher foto" : "Trocar foto", systemImage: "photo") }
                    .buttonStyle(BotButtonStyle(.secondary, size: .sm))
                Spacer(minLength: 0)
                if photo != nil || !icon.isEmpty {
                    Button("Tirar") { icon = ""; photo = nil; onDone() }
                        .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                        .accessibilityLabel("Tirar o ícone")
                }
            }
        }
        #if os(iOS)
        // The sheet's whole width, the grid spread across it.
        .padding(.horizontal, Space.lg).padding(.top, Space.xl).padding(.bottom, Space.lg)
        .frame(maxWidth: .infinity, alignment: .top)
        #else
        .padding(Space.md)
        .frame(width: Self.cell * 8 + Space.xxs * 7 + Space.md * 2)
        .background(Color.surface)
        #endif
    }

    private static var columns: [GridItem] {
        #if os(iOS)
        Array(repeating: GridItem(.flexible(), spacing: Space.xxs), count: 8)
        #else
        Array(repeating: GridItem(.fixed(cell), spacing: Space.xxs), count: 8)
        #endif
    }
}

private struct EmojiCell: View {
    let emoji: String
    let picked: Bool
    var side: CGFloat = 32
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            Text(emoji).scaledFont(size: side > 32 ? 26 : 18)
                .frame(maxWidth: side, minHeight: side, maxHeight: side)
                .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(picked ? Color.accent.opacity(0.18) : hover ? Color.surface2 : .clear))
                .overlay(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).strokeBorder(Color.accent, lineWidth: 1).opacity(picked ? 1 : 0))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .accessibilityAddTraits(picked ? [.isButton, .isSelected] : .isButton)
    }
}

/// The twelve Bot hues as round swatches; the picked one has a ring.
public struct HuePicker: View {
    @Binding var selection: Int
    var columns: Int
    /// The swatches share the row's width (one row on a phone too) instead of 28 pt each.
    var fill = false
    public init(selection: Binding<Int>, columns: Int = 6, fill: Bool = false) { _selection = selection; self.columns = columns; self.fill = fill }
    public var body: some View {
        let columns = Array(repeating: fill ? GridItem(.flexible(minimum: 24, maximum: 32), spacing: 2) : GridItem(.fixed(28), spacing: Space.xs), count: columns)
        LazyVGrid(columns: columns, alignment: .leading, spacing: Space.xs) {
            ForEach(BotHue.all.indices, id: \.self) { i in
                Button { selection = i } label: {
                    Circle().fill(BotHue.all[i]).frame(width: 20, height: 20)
                        .overlay(Circle().strokeBorder(Color.text, lineWidth: 2).padding(-4).opacity(selection == i ? 1 : 0))
                        .frame(width: 28, height: 28)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Cor \(i + 1)")
                .accessibilityAddTraits(selection == i ? [.isButton, .isSelected] : .isButton)
            }
        }
    }
}
