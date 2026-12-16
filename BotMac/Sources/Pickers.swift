// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import AppKit
import UniformTypeIdentifiers
import BotKitUI

/// "Conversar com um Bot": who do you want to talk to? Only your Bots (hidden ones too; opening one shows
/// it again). Creating a Bot, a team or a folder and importing stay in the "+" menu (Alex, 28/10).
struct NewChatPicker: View {
    @Environment(AppModel.self) private var model
    @Binding var isPresented: Bool
    @State private var query = ""
    @FocusState private var focused: Bool

    private var bots: [Bot] {
        let all = model.myBots.sorted { $0.createdAt < $1.createdAt }
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return q.isEmpty ? all : all.filter { $0.name.lowercased().contains(q) || ($0.label ?? "").lowercased().contains(q) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            HStack(spacing: Space.xs) {
                Text("Para:").textStyle(.small).foregroundStyle(Color.textSubtle)
                TextField("Comece uma conversa com…", text: $query)
                    .textFieldStyle(.plain).textStyle(.body).focused($focused)
                    .onSubmit { if let first = bots.first { open(first) } }
            }
            .padding(.horizontal, Space.sm).frame(height: 32)
            Divider().overlay(Color.border)
            ForEach(bots) { bot in
                Button { open(bot) } label: {
                    HStack(spacing: Space.sm) {
                        BotAvatar(name: bot.name, seed: bot.avatarSeed, size: 20, photo: bot.avatarUrl)
                        Text(bot.name).textStyle(.body).foregroundStyle(Color.text)
                        if bot.hidden { Text("oculto").textStyle(.caption).foregroundStyle(Color.textSubtle) }
                        Spacer()
                    }
                    .padding(.horizontal, Space.sm).frame(height: 30).contentShape(Rectangle())
                }
                .buttonStyle(HoverRowStyle())
            }
            if bots.isEmpty && !query.isEmpty {
                Text("Nenhum Bot com esse nome").textStyle(.small).foregroundStyle(Color.textSubtle).padding(Space.sm)
            }
        }
        .padding(Space.xs)
        .frame(width: 300)
        .onAppear { focused = true }
    }

    private func open(_ bot: Bot) { isPresented = false; model.openBot(bot.id) }
}

/// A list row that highlights on hover and while pressed: the pickers' rows, and the panel's rows that open
/// something (DetailsPanel's PanelRow and Biblioteca; review, 09/11). The label brings its own padding.
struct HoverRowStyle: ButtonStyle {
    var radius: CGFloat = Radius.sm
    func makeBody(configuration: Configuration) -> some View { Hovering(configuration: configuration, radius: radius) }
    private struct Hovering: View {
        let configuration: ButtonStyleConfiguration
        let radius: CGFloat
        @State private var hover = false
        var body: some View {
            configuration.label
                .background(RoundedRectangle(cornerRadius: radius, style: .continuous).fill(hover || configuration.isPressed ? Color.surfaceHover : .clear))
                .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
        }
    }
}

/// A hand-made button's fill that answers the pointer the way IconButton's does: from `rest` (nothing, for a bare
/// glyph) to surfaceHover. With PressableStyle on the button, for the ones that had no hover and no press
/// (review, 09/11).
private struct HoverFill<S: Shape>: ViewModifier {
    let shape: S
    let rest: Color
    @State private var hover = false
    func body(content: Content) -> some View {
        content
            .background(shape.fill(hover ? Color.surfaceHover : rest))
            .onHover { h in withAnimation(.easeOut(duration: Motion.fast)) { hover = h } }
    }
}

extension View {
    func hoverFill<S: Shape>(_ shape: S, rest: Color = .clear) -> some View { modifier(HoverFill(shape: shape, rest: rest)) }
}

/// The avatar in the Details panel. The mascot looks at the pointer when it comes near and blinks;
/// clicking it opens the editor: a mascot (shape × colour, morphing as you pick), a few drawn at
/// random, or a photo.
struct AvatarEditor: View {
    @Environment(AppModel.self) private var model
    let bot: Bot
    var size: CGFloat = 64
    @State private var open = false
    @State private var hover = false
    @State private var tab = Tab.mascot
    @State private var draws: [String] = []

    enum Tab: String, CaseIterable { case mascot = "Mascote", shuffle = "Sortear", photo = "Foto" }

    private var shape: Int { MascotShape.index(for: bot.avatarSeed) }
    private var hue: Int { BotHue.index(for: bot.avatarSeed) }
    /// A new shape or colour keeps what it wears and its eyes.
    private var look: MascotLook { MascotLook(seed: bot.avatarSeed) }

    var body: some View {
        Button { open.toggle() } label: {
            BotAvatar(name: bot.name, seed: bot.avatarSeed, size: size, photo: bot.avatarUrl, follow: .near(260), blinks: true)
                .overlay(alignment: .bottomTrailing) {
                    Image(systemName: "pencil.circle.fill").font(.system(size: 18)).foregroundStyle(Color.text, Color.surface2)
                        .offset(x: 4, y: 4).opacity(hover || open ? 1 : 0)
                }
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .animation(.easeOut(duration: Motion.fast), value: hover)
        .help("Editar avatar")
        .accessibilityLabel("Avatar de \(bot.name). Editar")
        .popover(isPresented: $open, arrowEdge: .bottom) { editor.padding(Space.md).frame(width: 300).solidPopover() }
    }

    private var editor: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            HStack(spacing: Space.xs) {
                ForEach(Tab.allCases, id: \.self) { t in
                    Button(t.rawValue) { tab = t }
                        .buttonStyle(BotButtonStyle(tab == t ? .secondary : .ghost, size: .sm))
                }
                Spacer()
                Button("Padrão") { model.setAvatarSeed(bot.id, MascotShape.seed(shape: MascotShape.index(for: bot.id), hue: BotHue.index(for: bot.id))) }
                    .buttonStyle(BotButtonStyle(.ghost, size: .sm))
                    .help("Volta ao mascote com que o Bot nasceu")
            }
            switch tab {
            case .mascot: mascots
            case .shuffle: shuffle
            case .photo: photo
            }
        }
    }

    private var mascots: some View {
        VStack(alignment: .leading, spacing: Space.md) {
            characters
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Space.xs), count: 6), spacing: Space.xs) {
                ForEach(MascotShape.shapes, id: \.self) { s in
                    Button { model.setAvatarSeed(bot.id, look.with(shape: s.rawValue).seed) } label: {
                        Mascot(seed: look.with(shape: s.rawValue).seed, size: 30)
                            .padding(4)
                            .background(Circle().stroke(Color.text.opacity(0.7), lineWidth: shape == s.rawValue && bot.avatarUrl == nil ? 1.5 : 0))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(s.label)
                    .help(s.label)
                }
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Space.xs), count: 6), spacing: Space.xs) {
                ForEach(BotHue.all.indices, id: \.self) { i in
                    Button { model.setAvatarSeed(bot.id, look.with(hue: i).seed) } label: {
                        Circle().fill(BotHue.all[i]).frame(width: 22, height: 22)
                            .padding(3)
                            .overlay(Circle().stroke(Color.text, lineWidth: hue == i && bot.avatarUrl == nil ? 2 : 0))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Cor \(i + 1)")
                }
            }
            // Eyes and things to wear (Alex, 14/11), drawn on the Bot; its avatar on the page shows the result.
            MascotStylePicker(seed: bot.avatarSeed, crowned: bot.id == model.primaryBot?.id, wraps: true, tile: 30) { model.setAvatarSeed(bot.id, $0) }
        }
    }

    /// Characters (drawn like the mascots, with their own face), above the shapes.
    private var characters: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Text("Personagens").textStyle(.caption).foregroundStyle(Color.textMuted)
            HStack(spacing: Space.sm) {
                ForEach(MascotShape.allCases.filter(\.isCharacter), id: \.self) { c in
                    let seed = look.with(shape: c.rawValue, hue: shape == c.rawValue ? hue : 3).seed
                    Button { model.setAvatarSeed(bot.id, seed) } label: {
                        VStack(spacing: 2) {
                            Mascot(seed: seed, size: 40)
                            Text(c.label).textStyle(.small).foregroundStyle(Color.text)
                        }
                        .padding(4)
                        .background(RoundedRectangle(cornerRadius: Radius.md).stroke(Color.text.opacity(0.7), lineWidth: shape == c.rawValue && bot.avatarUrl == nil ? 1.5 : 0))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help(c.label)
                    .accessibilityLabel(c.label)
                }
                Spacer(minLength: 0)
            }
        }
    }

    private var shuffle: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Space.xs), count: 4), spacing: Space.sm) {
                ForEach(Array(draws.enumerated()), id: \.offset) { _, seed in
                    Button { model.setAvatarSeed(bot.id, seed) } label: { Mascot(seed: seed, size: 44, blinks: true) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(MascotShape(rawValue: MascotShape.index(for: seed))?.label ?? "Mascote")
                }
            }
            Button { draw() } label: { Label("Sortear de novo", systemImage: "dice") }
                .buttonStyle(BotButtonStyle(.secondary, size: .sm))
        }
        .onAppear { if draws.isEmpty { draw() } }
    }

    private var photo: some View {
        HStack {
            Button("Escolher foto…") { pickPhoto() }.buttonStyle(BotButtonStyle(.secondary, size: .sm))
            if bot.avatarUrl != nil {
                Button("Remover foto") { model.setAvatarPhoto(bot.id, from: nil) }.buttonStyle(BotButtonStyle(.ghost, size: .sm))
            }
        }
    }

    private func draw() {
        withAnimation(.spring(response: 0.5, dampingFraction: 0.7)) {
            draws = (0..<8).map { _ in MascotShape.seed(shape: Int.random(in: 0..<MascotShape.everyday.count), hue: Int.random(in: 0..<BotHue.all.count)) }
        }
    }

    private func pickPhoto() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.message = "Escolha uma foto para \(bot.name)"
        panel.prompt = "Usar foto"
        if panel.runModal() == .OK, let url = panel.url { model.setAvatarPhoto(bot.id, from: url) }
    }
}
