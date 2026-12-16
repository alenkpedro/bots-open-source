// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import CryptoKit
import Intents
import SwiftUI
import UIKit
import BotKitUI

/// The Bots in the top row of the iPhone's share sheet, like contacts: tirou um print, tocou em
/// compartilhar, tocou no Bot e foi. iOS fills that row from "send message" interactions the app
/// tells it about (each chat you open or write in), ranks them itself, and opens our Share
/// Extension with the one you tapped (its conversationIdentifier is the chat). Used by the app and
/// by the extension (what you send from there counts too).
@MainActor
enum ShareSuggestions {
    /// Chats told to iOS, so the ones that disappear (a Bot deleted, even from the Mac) leave the row.
    private static let donatedKey = "shareSuggestionsDonated"
    private static let seededKey = "shareSuggestionsSeededAt"

    /// You opened or wrote in this chat: one more reason for iOS to put it up front.
    static func donate(_ target: SharedGroup.Target) {
        guard !target.conversationId.isEmpty else { return }
        let name = INSpeakableString(spokenPhrase: target.title)
        let image = avatar(for: target)
        // A Bot's chat is "a person" (its name and face); a group is a named conversation of several.
        let recipients = target.isGroup ? nil : [INPerson(personHandle: INPersonHandle(value: target.conversationId, type: .unknown),
                                                          nameComponents: nil, displayName: target.title, image: image,
                                                          contactIdentifier: nil, customIdentifier: target.conversationId)]
        let intent = INSendMessageIntent(recipients: recipients, outgoingMessageType: .outgoingMessageText, content: nil,
                                         speakableGroupName: name, conversationIdentifier: target.conversationId,
                                         serviceName: nil, sender: nil, attachments: nil)
        if let image { intent.setImage(image, forParameterNamed: \.speakableGroupName) }
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .outgoing
        // By chat, so deleting a Bot removes exactly its suggestions.
        interaction.groupIdentifier = target.conversationId
        interaction.donate { error in
            #if DEBUG
            if let error { NSLog("ShareSuggestions: donate failed: \(error)") }
            #endif
        }
        var done = donated; done.insert(target.conversationId); donated = done
    }

    /// At launch, once a day: your first Bots (pinned and most recent, the list's order), so the
    /// row isn't empty on a fresh install before you've opened any chat.
    static func seed(_ targets: [SharedGroup.Target]) {
        let last = defaults.object(forKey: seededKey) as? Date ?? .distantPast
        guard Date().timeIntervalSince(last) > 86_400, !targets.isEmpty else { return }
        defaults.set(Date(), forKey: seededKey)
        // Oldest first, so the list's top one is iOS's most recent.
        for t in targets.prefix(6).reversed() { donate(t) }
    }

    /// The chats you still have: the others' suggestions go away.
    static func keepOnly(_ ids: Set<String>) {
        let gone = donated.subtracting(ids)
        guard !gone.isEmpty else { return }
        forget(Array(gone))
    }

    static func forget(_ conversationIds: [String]) {
        guard !conversationIds.isEmpty else { return }
        for id in conversationIds { INInteraction.delete(with: id) { _ in } }
        donated = donated.subtracting(conversationIds)
    }

    /// Signed out: none of that account's Bots stay in the share sheet.
    static func forgetAll() {
        INInteraction.deleteAll { _ in }
        donated = []
        defaults.removeObject(forKey: seededKey)
    }

    /// In the App Group when there is one, so what the extension donates is forgotten by the app too.
    private static var defaults: UserDefaults {
        SharedGroup.container != nil ? UserDefaults(suiteName: SharedGroup.id) ?? .standard : .standard
    }
    private static var donated: Set<String> {
        get { Set(defaults.stringArray(forKey: donatedKey) ?? []) }
        set { defaults.set(Array(newValue), forKey: donatedKey) }
    }

    // MARK: The face

    /// Drawn once per mascot (or photo) and kept: the PNG iOS shows in the row.
    private static var cache: [String: INImage] = [:]

    static func avatar(for target: SharedGroup.Target) -> INImage? {
        let key = target.seed + "|" + (target.photo ?? "")
        if let hit = cache[key] { return hit }
        // A name that stays the same between launches (Swift's hashValue changes every run).
        let name = SHA256.hash(data: Data(key.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
        let file = cacheDir?.appending(path: "\(name).png")
        if let file, let data = try? Data(contentsOf: file) {
            let image = INImage(imageData: data); cache[key] = image; return image
        }
        guard let data = png(seed: target.seed, title: target.title, photo: target.photo) else { return nil }
        if let file { try? data.write(to: file, options: .atomic) }
        let image = INImage(imageData: data); cache[key] = image
        return image
    }

    /// The mascot on a soft round of its own colour, with room around it: iOS crops the face to a circle.
    static func png(seed: String, title: String, photo: String?) -> Data? {
        let side: CGFloat = 180
        let face = ZStack {
            Circle().fill(BotHue.color(for: seed).opacity(0.16))
            BotAvatar(name: title, seed: seed, size: side * 0.7, photo: photo, badge: false)
        }
        .frame(width: side, height: side)
        .environment(\.colorScheme, .light)
        let renderer = ImageRenderer(content: face)
        renderer.scale = 2
        return renderer.uiImage?.pngData()
    }

    private static let cacheDir: URL? = {
        guard let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appending(path: "share-faces") else { return nil }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()
}
