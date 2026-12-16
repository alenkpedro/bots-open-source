// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI
#if os(macOS)
import AppKit
#else
import UIKit
import AudioToolbox
#endif

/// News from another chat while the app is in front: a banner at the top, like a chat app's.
struct InAppNote: Identifiable, Equatable {
    let id: String
    let conversationId: String
    let title: String
    let body: String
    let botName: String
    let seed: String
    let photo: String?

    /// A short, quiet sound (not the system's notification sound).
    @MainActor static func chime() {
        #if os(macOS)
        NSSound(named: "Pop")?.play()
        #else
        AudioServicesPlaySystemSound(1003)
        Haptics.light()   // obeys Ajustes › Retorno tátil
        #endif
    }
}

/// Put over the whole window. Tap opens the chat; swipe up sends it away; the pile leaves by
/// itself after a few seconds. Several at once pile up, the newest on top: pull the pile down (or
/// point at it on the Mac) to spread it out, and each one opens or swipes away on its own.
struct InAppBannerLayer: View {
    @Bindable var notifier: Notifier = .shared
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var drags: [String: CGFloat] = [:]
    @State private var heights: [String: CGFloat] = [:]
    @State private var hover = false
    @State private var spread = false
    @State private var pull: CGFloat = 0

    private var notes: [InAppNote] { notifier.inApp }

    var body: some View {
        VStack(spacing: Space.sm) {
            // What went wrong, when the notice above the composer isn't in sight (AppModel.errorOverWindow).
            // The composer's own words and button in the news card; it stays until "Ok".
            if let err = model.errorOverWindow {
                Banner("Não deu certo", detail: err, actionTitle: "Ok") { withAnimation(Motion.snappy) { model.lastError = nil } }
                    .bannerCard()
                    .transition(.slide(from: .top, reduce: reduce))
            }
            pile
        }
        .frame(maxWidth: 380)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: alignment)
        .padding(.top, topPadding)
        .padding(.horizontal, Space.md)
        .motion(Motion.snappy, value: notes.map(\.id))
        .motion(Motion.snappy, value: model.errorOverWindow)
        .task(id: notes.last?.id) {
            // The pile stays while you point at it or have it spread out; otherwise it leaves.
            guard !notes.isEmpty else { spread = false; return }
            repeat { try? await Task.sleep(for: .seconds(notes.count > 1 ? 6 : 4)) } while (hover || spread) && !Task.isCancelled
            if !Task.isCancelled { clear() }
        }
    }

    private var pile: some View {
        ZStack(alignment: .top) {
            ForEach(Array(notes.enumerated()), id: \.element.id) { index, note in
                let depth = notes.count - 1 - index          // 0 = the newest, on top
                InAppBanner(note: note, count: depth == 0 && !spread ? notes.count : 1)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { heights[note.id] = $0 }
                    .scaleEffect(spread ? 1 : 1 - CGFloat(min(depth, 3)) * 0.05, anchor: .top)
                    .offset(y: offset(depth: depth, id: note.id))
                    .opacity(!spread && depth > 2 ? 0 : 1)
                    .zIndex(Double(index))
                    .allowsHitTesting(spread || depth == 0)
                    .onTapGesture {
                        notifier.openConversation = note.conversationId
                        clear()
                    }
                    .gesture(DragGesture(minimumDistance: 8)
                        .onChanged { v in
                            if v.translation.height > 0 && !spread { pull = min(v.translation.height, 60) }
                            else { drags[note.id] = min(0, v.translation.height) }
                        }
                        .onEnded { v in
                            withAnimation(Motion.snappy) {
                                if v.translation.height < -24 || v.predictedEndTranslation.height < -80 { dismiss(note) }
                                else if v.translation.height > 30 && notes.count > 1 { spread = true }
                                drags[note.id] = nil; pull = 0
                            }
                        })
                    .transition(.slide(from: .top, reduce: reduce))
                    .accessibilityAction(named: "Dispensar") { dismiss(note) }
            }
        }
        .frame(maxWidth: 380)
        #if os(macOS)
        .onHover { inside in
            hover = inside
            withAnimation(Motion.snappy) { spread = inside && notes.count > 1 }
        }
        #endif
    }

    private func offset(depth: Int, id: String) -> CGFloat {
        let drag = drags[id] ?? 0
        guard spread else { return CGFloat(min(depth, 3)) * 14 + (depth == 0 ? pull * 0.5 : pull * 0.5 * CGFloat(depth + 1)) + drag }
        // Spread: each one under the newer ones.
        let above = notes.suffix(depth).map { heights[$0.id] ?? 60 }.reduce(0, +)
        return above + CGFloat(depth) * 8 + drag
    }

    /// Mac: the top right corner, where the system's own notifications appear. iPhone: across the top.
    private var alignment: Alignment {
        #if os(macOS)
        .topTrailing
        #else
        .top
        #endif
    }

    private var topPadding: CGFloat {
        #if os(macOS)
        48
        #else
        4
        #endif
    }

    private func dismiss(_ note: InAppNote) {
        notifier.inApp.removeAll { $0.id == note.id }
        if notifier.inApp.count < 2 { spread = false }
    }

    private func clear() {
        withAnimation(Motion.snappy) { notifier.inApp = []; spread = false }
    }
}

private struct InAppBanner: View {
    let note: InAppNote
    /// On the top of a closed pile: how many there are (shown as "+2").
    var count = 1
    var body: some View {
        HStack(spacing: Space.sm) {
            BotAvatar(name: note.botName, seed: note.seed, size: 36, photo: note.photo)
            VStack(alignment: .leading, spacing: 2) {
                Text(note.title).textStyle(.callout).foregroundStyle(Color.text).lineLimit(1)
                Text(note.body).textStyle(.body).foregroundStyle(Color.textMuted).lineLimit(2)
            }
            Spacer(minLength: 0)
            if count > 1 {
                Text("+\(count - 1)").scaledFont(size: 12, weight: .semibold).monospacedDigit().foregroundStyle(Color.textMuted)
                    .padding(.horizontal, 7).padding(.vertical, 3)
                    .background(Capsule().fill(Color.surface2))
                    .transition(.opacity)
            }
        }
        .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
        .frame(maxWidth: .infinity)
        .bannerCard()
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel("\(note.title): \(note.body)")
        .accessibilityHint(count > 1 ? "Abre a conversa. Mais \(count - 1) avisos embaixo." : "Abre a conversa")
    }
}

private extension View {
    /// The banner's card: the news from a chat and the error over the window wear the same one.
    func bannerCard() -> some View {
        let shape = RoundedRectangle(cornerRadius: Radius.xl, style: .continuous)
        return background(shape.fill(Color.surface))
            .clipShape(shape)   // the error's own notice has smaller corners
            .overlay(shape.stroke(Color.border.opacity(0.8), lineWidth: 1))
            .compositingGroup().elevation(Elevation.pop)
            .contentShape(shape)
    }
}

extension AppModel {
    /// The error to say over the whole window (InAppBannerLayer): the notice above the composer isn't there to
    /// say it (no chat on screen) or sits behind Ajustes, Conectar apps, Preparar este Mac or a sheet. Nil while
    /// the composer's notice is in sight, so it is never said twice (review, 09/11: a setting that failed to
    /// save went back without a word, and hiring the first Bot failed with the button back from "Criando…").
    var errorOverWindow: String? {
        guard let lastError else { return nil }
        var chatOnScreen = selectedConversationId.map { conversations[$0] != nil } ?? false
        #if os(macOS)
        if case .offline = connection, bots.isEmpty { chatOnScreen = false }   // the offline screen takes the chat's place
        if showSetup || showSettings || showConnectors || showNewBot || showNewGroup || showNewFolder
            || showBrainForMany || showSuggestIdea || showFeedback { chatOnScreen = false }
        #endif
        return chatOnScreen ? nil : lastError
    }

    /// For a sheet that shows the error in its own words: it takes it, so the window doesn't repeat it.
    func takeError() -> String? {
        defer { lastError = nil }
        return lastError
    }
}

/// A notice from the admin panel ("Versões e avisos"): a card at the top, shown once on this device.
struct AnnouncementCard: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        if let a = model.announcement {
            VStack(alignment: .leading, spacing: Space.xs) {
                HStack(alignment: .top, spacing: Space.sm) {
                    Image(systemName: "megaphone.fill").foregroundStyle(Color.accent).padding(.top, 2)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(a.title).fontWeight(.semibold).foregroundStyle(Color.text)
                        if !a.body.isEmpty { Text(a.body).textStyle(.small).foregroundStyle(Color.textMuted).fixedSize(horizontal: false, vertical: true) }
                    }
                    Spacer(minLength: 0)
                    // The app's own ✕: hover and press on the Mac, 44 pt for the finger on the iPhone (it was a bare 28 pt glyph).
                    IconButton("xmark", label: "Fechar o aviso", size: 28) { withAnimation(Motion.snappy) { model.dismissAnnouncement() } }
                }
                if let link = a.link, let url = URL(string: link) {
                    Button("Saiba mais") { openURL(url); withAnimation(Motion.snappy) { model.dismissAnnouncement() } }
                        .buttonStyle(.plain).font(.callout.weight(.semibold)).foregroundStyle(Color.accent)
                        .padding(.leading, 28)
                }
            }
            .padding(Space.md)
            .frame(maxWidth: 440, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
            .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.text.opacity(0.08)))
            .compositingGroup().elevation(Elevation.pop)
            .padding(.top, Space.lg).padding(.horizontal, Space.md)
            .transition(.slide(from: .top, reduce: reduce))
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Aviso: \(a.title)")
        }
    }
}
