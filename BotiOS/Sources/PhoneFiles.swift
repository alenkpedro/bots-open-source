// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Picked files are copied into the app's temporary folder first: photos come as data, and files
/// from the Files app are only readable while their security scope is open.
enum PhoneFiles {
    static let folder: URL = {
        let dir = FileManager.default.temporaryDirectory.appending(path: "anexos", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    static func write(_ data: Data, name: String) -> URL? {
        let url = unique(name)
        do { try data.write(to: url); return url } catch { return nil }
    }

    /// A file from the Files app. One in iCloud Drive that isn't on the iPhone yet can't simply be
    /// copied (that's why a PDF failed while photos went): coordinated reading downloads it first.
    static func copyIn(_ source: URL) throws -> URL {
        let scoped = source.startAccessingSecurityScopedResource()
        defer { if scoped { source.stopAccessingSecurityScopedResource() } }
        let url = unique(source.lastPathComponent)
        var coordError: NSError?, copyError: Error?
        NSFileCoordinator().coordinate(readingItemAt: source, options: [.forUploading], error: &coordError) { readable in
            do { try FileManager.default.copyItem(at: readable, to: url) } catch { copyError = error }
        }
        if let e = coordError ?? copyError as NSError? { throw e }
        return url
    }

    static func stamp() -> String {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd HH.mm.ss"
        return f.string(from: .now)
    }

    /// Same name as picked, in its own folder so two "IMG_0001.jpg" don't clash.
    private static func unique(_ name: String) -> URL {
        let dir = folder.appending(path: UUID().uuidString.prefix(8).lowercased(), directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appending(path: name)
    }
}

/// The camera, for a photo to attach.
struct CameraPicker: UIViewControllerRepresentable {
    static var available: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }
    let done: (URL?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }
    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(done: done) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let done: (URL?) -> Void
        init(done: @escaping (URL?) -> Void) { self.done = done }
        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            let image = info[.originalImage] as? UIImage
            done(image?.jpegData(compressionQuality: 0.85).flatMap { PhoneFiles.write($0, name: "Foto \(PhoneFiles.stamp()).jpg") })
        }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { done(nil) }
    }
}
