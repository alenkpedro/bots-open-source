// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import PhotosUI
import UniformTypeIdentifiers
import BotKitUI

/// Your picture and name, editable. Used by "Crie seu perfil" and by the settings.
/// The picture comes from the photo library (iPhone) or a file, dragged or picked (Mac); it is cut
/// to a small square, so it fits in your settings row.
struct ProfileFields: View {
    @Binding var name: String
    @Binding var photo: String?
    /// While you type the name on the iPhone: the photo becomes a small row, so the card fits over the keyboard.
    var compact = false
    /// Tells the screen when the name field is being typed in.
    var onTyping: (Bool) -> Void = { _ in }
    @FocusState private var nameFocused: Bool
    @State private var problem: String?
    @State private var loading = false
    #if os(iOS)
    @State private var item: PhotosPickerItem?
    #else
    @State private var picking = false
    @State private var dropping = false
    #endif

    #if os(iOS)
    private let big: CGFloat = 96
    #else
    private let big: CGFloat = 80
    #endif

    var body: some View {
        VStack(alignment: .leading, spacing: AuthMetrics.gap) {
            if compact {
                HStack(spacing: Space.md) {
                    picker { avatar(44) }
                    photoLinks
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 6)
            } else {
                VStack(spacing: Space.sm) {
                    picker { avatar(big) }
                    photoLinks
                }
                .frame(maxWidth: .infinity)
                .padding(.top, 6)
            }
            if let problem { Text(problem).textStyle(.small).foregroundStyle(Color.danger).padding(.horizontal, 6) }
            Text("Como os Bots vão te chamar?").textStyle(.caption).foregroundStyle(Color.textMuted)
                .padding(.horizontal, 6).padding(.bottom, -4)
            TextField("Nome", text: $name, prompt: Text(""))
                .placeholder("Seu nome", when: name.isEmpty)
                .textContentType(.name)
                #if os(iOS)
                .textInputAutocapitalization(.words)
                #endif
                .focused($nameFocused)
                .submitLabel(.done)
                .authField(focused: nameFocused)
                .onChange(of: name) { if name.count > 60 { name = String(name.prefix(60)) } }
                .onChange(of: nameFocused) { onTyping(nameFocused) }
        }
        .animation(.easeOut(duration: Motion.fast), value: compact)
        #if DEBUG
        .task { if SignInScreen.previewStep == "typing" { try? await Task.sleep(for: .seconds(1)); nameFocused = true } }
        #endif
        #if os(iOS)
        .onChange(of: item) {
            guard let item else { return }
            loading = true
            Task {
                use(try? await item.loadTransferable(type: Data.self))
                self.item = nil
            }
        }
        #else
        .fileImporter(isPresented: $picking, allowedContentTypes: [.image]) { result in
            if case .success(let url) = result { useFile(url) }
        }
        #endif
    }

    private var photoLinks: some View {
        HStack(spacing: Space.md) {
            picker { Text(photo == nil ? "Escolher foto" : "Trocar foto").textStyle(.small).foregroundStyle(Color.link) }
            if photo != nil {
                Button { withAnimation(.easeOut(duration: Motion.fast)) { photo = nil } } label: {
                    Text("Remover").textStyle(.small).foregroundStyle(Color.textMuted)
                }
                .buttonStyle(.plain)
            }
        }
        .accessibilityElement(children: .contain)
    }

    private var initials: String {
        let words = name.split(separator: " ").filter { $0.first?.isLetter == true }
        let letters = [words.first, words.count > 1 ? words.last : nil].compactMap { $0?.first }
        return letters.isEmpty ? "" : String(letters).uppercased()
    }

    /// Your photo, or your initials on a graphite disc; a small camera on its corner.
    private func avatar(_ size: CGFloat) -> some View {
        ZStack {
            if photo != nil {
                PersonAvatar(name: name.isEmpty ? "Você" : name, size: size, photo: photo)
            } else {
                Circle().fill(LinearGradient(colors: [Color(red: 58 / 255, green: 58 / 255, blue: 63 / 255), Color(red: 35 / 255, green: 35 / 255, blue: 38 / 255)], startPoint: .top, endPoint: .bottom))
                    .overlay(Circle().inset(by: 1).stroke(LinearGradient(colors: [.white.opacity(0.08), .clear], startPoint: .top, endPoint: .center), lineWidth: 1))
                    .overlay {
                        if initials.isEmpty {
                            Image(systemName: "person.fill").font(.system(size: size * 0.38)).foregroundStyle(Color(white: 0.95).opacity(0.8))
                        } else {
                            Text(initials).font(.system(size: size * 0.35, weight: .semibold)).tracking(0.5).foregroundStyle(Color(white: 0.95))
                        }
                    }
                    .frame(width: size, height: size)
            }
            if loading { Circle().fill(Color.bg.opacity(0.6)).frame(width: size, height: size); ProgressView() }
        }
        .overlay(Circle().stroke(.white.opacity(0.10), lineWidth: 2))
        .shadow(color: .black.opacity(size > 50 ? 0.35 : 0), radius: 11, y: 10)
        .overlay(alignment: .bottomTrailing) {
            let badge = size > 50 ? size / 3 : 20
            Image(systemName: "camera.fill").font(.system(size: badge * 0.45, weight: .semibold)).foregroundStyle(Color.text)
                .frame(width: badge, height: badge)
                .background(Circle().fill(AuthColor.field))
                .overlay(Circle().stroke(AuthColor.card, lineWidth: size > 50 ? 3 : 2))
                .offset(x: 4, y: 4)
        }
        #if os(macOS)
        .overlay { if dropping { Circle().stroke(Color.focus, lineWidth: 3).frame(width: size + 8, height: size + 8) } }
        .dropDestination(for: URL.self) { urls, _ in
            guard let url = urls.first else { return false }
            useFile(url); return true
        } isTargeted: { dropping = $0 }
        #endif
        .animation(.easeOut(duration: Motion.fast), value: photo)
        .accessibilityLabel(photo == nil ? "Escolher uma foto" : "Trocar a foto")
    }

    @ViewBuilder private func picker<L: View>(@ViewBuilder _ label: () -> L) -> some View {
        #if os(iOS)
        PhotosPicker(selection: $item, matching: .images, photoLibrary: .shared()) { label() }.buttonStyle(.plain)
        #else
        Button { picking = true } label: { label() }.buttonStyle(.plain)
        #endif
    }

    #if os(macOS)
    private func useFile(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        use(try? Data(contentsOf: url))
    }
    #endif

    private func use(_ data: Data?) {
        loading = false
        guard let data, let url = AvatarPhoto.dataURL(from: data) else { problem = "Não consegui abrir essa imagem. Tente outra."; return }
        problem = nil
        photo = url
    }
}

/// Right after the first sign-in: your name and picture.
/// "Agora não" skips it; the settings have the same fields later.
struct ProfileSetupScreen: View {
    /// Debug builds: `-previewProfileSetup YES` shows this screen on the iPhone (for screenshots).
    #if DEBUG
    static let preview = UserDefaults.standard.bool(forKey: "previewProfileSetup")
    #else
    static let preview = false
    #endif
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var name = ""
    @State private var photo: String?
    @State private var busy = false
    @State private var error: String?
    @State private var typingName = false

    private var cleanName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        AuthStage(title: "Crie seu perfil", subtitle: AttributedString("Seus Bots vão te chamar pelo nome."), cast: .five) {
            ProfileFields(name: $name, photo: $photo, compact: compact) { typing in typingName = typing }
            if let error {
                Text(error).textStyle(.small).foregroundStyle(Color.danger)
                    .fixedSize(horizontal: false, vertical: true).padding(.horizontal, 6)
            }
            AuthPrimaryButton(title: "Salvar perfil", enabled: !cleanName.isEmpty, busy: busy) { finish(skipping: false) }
            if !compact {
                Button { finish(skipping: true) } label: {
                    Text("Agora não").textStyle(.body).foregroundStyle(Color.textMuted)
                        .frame(maxWidth: .infinity).padding(.top, 4).padding(.bottom, 2)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(busy)
            }
        }
        .animation(.easeOut(duration: Motion.fast), value: compact)
        .task { await prefill() }
    }

    /// The iPhone with the keyboard up (typing the name): a smaller card.
    private var compact: Bool {
        #if os(iOS)
        return typingName
        #else
        return false
        #endif
    }

    /// Starts from what's saved, then from what Google or GitHub said, then from this Mac's account name.
    private func prefill() async {
        let p = model.profile ?? UserProfile()
        if name.isEmpty {
            name = !p.name.isEmpty ? p.name : (p.suggestedName ?? (Platform.userName == "Você" ? "" : Platform.userName))
        }
        if photo == nil { photo = p.photo }
        if photo == nil, let url = p.suggestedPhoto,
           let (data, _) = try? await URLSession.shared.data(from: url) {
            photo = AvatarPhoto.dataURL(from: data)
        }
    }

    private func finish(skipping: Bool) {
        busy = true; error = nil
        Task {
            do {
                var p = model.profile ?? UserProfile()
                p.name = skipping ? p.name : cleanName
                p.photo = skipping ? p.photo : photo
                p.done = true
                try await model.saveProfile(p)
            } catch {
                self.error = SignInScreen.say(error)
            }
            busy = false
        }
    }
}

/// Editing your profile later (Settings → Conta on the Mac, the top of Settings on the iPhone).
struct ProfileEditSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var photo: String?
    @State private var busy = false
    @State private var error: String?

    private var changed: Bool { name != (model.profile?.name ?? "") || photo != model.profile?.photo }
    private var canSave: Bool { !name.trimmingCharacters(in: .whitespaces).isEmpty && changed && !busy }

    var body: some View {
        #if os(iOS)
        NavigationStack {
            ScrollView { fields.padding(Space.lg) }
                .background(Color.bg)
                .navigationTitle("Seu perfil")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancelar") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        if busy { ProgressView() } else { Button("Salvar", action: save).disabled(!canSave) }
                    }
                }
        }
        .onAppear(perform: load)
        #else
        ModalSheet(symbol: "person.crop.circle", tint: .accent, title: "Seu perfil", subtitle: "Como os Bots e as pessoas dos grupos veem você.") {
            fields
        } footer: {
            ModalButtons(action: "Salvar", enabled: canSave, busy: busy, onCancel: { dismiss() }, onAction: save)
        }
        .onAppear(perform: load)
        #endif
    }

    private var fields: some View {
        VStack(spacing: Space.md) {
            ProfileFields(name: $name, photo: $photo)
            if let error { Text(error).textStyle(.small).foregroundStyle(Color.danger) }
        }
    }

    private func load() { name = model.profile?.name ?? ""; photo = model.profile?.photo }

    private func save() {
        busy = true; error = nil
        Task {
            do {
                var p = model.profile ?? UserProfile()
                p.name = name.trimmingCharacters(in: .whitespacesAndNewlines); p.photo = photo; p.done = true
                try await model.saveProfile(p)
                dismiss()
            } catch { self.error = SignInScreen.say(error) }
            busy = false
        }
    }
}
