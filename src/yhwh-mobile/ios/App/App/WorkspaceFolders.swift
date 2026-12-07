import Capacitor
import UIKit
import UniformTypeIdentifiers

final class WorkspaceViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(WorkspaceFolders())
    }
}

@objc(WorkspaceFolders)
final class WorkspaceFolders: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    let identifier = "WorkspaceFolders"
    let jsName = "WorkspaceFolders"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "locations", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pick", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "access", returnType: CAPPluginReturnPromise)
    ]

    private struct Folder: Codable {
        let name: String
        var bookmark: Data
    }

    private let files = FileManager.default
    private let queue = DispatchQueue(label: "yhwh.files.folders")
    private var saved: [String: Folder]?
    private var scopedURLs: [String: URL] = [:]
    private var pickerCall: CAPPluginCall?
    private let metadataKeys: Set<URLResourceKey> = [.isDirectoryKey, .fileSizeKey, .contentModificationDateKey, .creationDateKey, .contentAccessDateKey]
    private var bookmarksFile: URL {
        files.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("yhwh-folder-bookmarks.json")
    }
    private var documents: URL {
        files.urls(for: .documentDirectory, in: .userDomainMask)[0]
    }

    deinit {
        for url in scopedURLs.values { url.stopAccessingSecurityScopedResource() }
    }

    @objc func locations(_ call: CAPPluginCall) {
        respond(call) {
            let folders = try self.loadFolders()
            let items = folders.map { (id, folder) -> [String: Any] in
                var result: [String: Any] = ["id": id, "name": folder.name]
                if let url = self.scopedURLs[id] { result["uri"] = url.absoluteString }
                return result
            }
            return ["folders": items]
        }
    }

    @objc func pick(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let controller = self.bridge?.viewController, self.pickerCall == nil else {
                call.reject("Close the current Files picker before opening another folder.")
                return
            }
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
            self.pickerCall = call
            picker.delegate = self
            controller.present(picker, animated: true)
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        pickerCall?.resolve()
        pickerCall = nil
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let call = pickerCall else { return }
        pickerCall = nil
        guard let url = urls.first else { call.resolve(); return }
        respond(call) {
            var folders = try self.loadFolders()
            guard url.startAccessingSecurityScopedResource() else {
                throw self.failure("Files did not grant access to that folder.")
            }
            do {
                let id = folders.first { (id, folder) in
                    var stale = false
                    let previous = self.scopedURLs[id] ?? (try? URL(resolvingBookmarkData: folder.bookmark, options: .withoutUI,
                                                                   relativeTo: nil, bookmarkDataIsStale: &stale))
                    return previous?.standardizedFileURL == url.standardizedFileURL
                }?.key ?? UUID().uuidString
                let bookmark = try url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
                folders[id] = Folder(name: url.lastPathComponent, bookmark: bookmark)
                try self.saveFolders(folders)
                self.scopedURLs.updateValue(url, forKey: id)?.stopAccessingSecurityScopedResource()
                return ["id": id]
            } catch {
                url.stopAccessingSecurityScopedResource()
                throw error
            }
        }
    }

    @objc func access(_ call: CAPPluginCall) {
        respond(call) {
            let operation = call.getString("operation", "")
            let path = call.getString("path", "")
            let url = try self.resolve(path, folder: call.getString("folder"))
            switch operation {
            case "stat":
                return try self.read(url, options: .withoutChanges, self.metadata)
            case "readdir":
                return try self.read(url, options: .withoutChanges) { directory in
                    let items = try self.files.contentsOfDirectory(at: directory, includingPropertiesForKeys: Array(self.metadataKeys))
                    return ["files": items.compactMap { try? self.metadata($0) }]
                }
            case "getUri":
                return try self.read(url) { ["uri": $0.absoluteString] }
            case "readFile":
                return try self.read(url) { ["data": try Data(contentsOf: $0).base64EncodedString()] }
            case "mkdir", "writeFile", "rmdir":
                try self.requireChild(path)
                try self.write(url, options: operation == "rmdir" ? .forDeleting : .forReplacing) { target in
                    switch operation {
                    case "mkdir":
                        try self.files.createDirectory(at: target, withIntermediateDirectories: false)
                    case "rmdir":
                        try self.files.removeItem(at: target)
                    default:
                        guard let data = Data(base64Encoded: call.getString("data", "")) else {
                            throw self.failure("Invalid file data.")
                        }
                        try data.write(to: target, options: .atomic)
                    }
                }
                return [:]
            case "copy", "rename":
                let destination = call.getString("to", "")
                try self.requireChild(path)
                try self.requireChild(destination)
                let target = try self.resolve(destination, folder: call.getString("toFolder"))
                try self.transfer(url, to: target, move: operation == "rename")
                return [:]
            default:
                throw self.failure("Unknown Files operation.")
            }
        }
    }

    private func loadFolders() throws -> [String: Folder] {
        if let saved { return saved }
        var folders: [String: Folder] = [:]
        if files.fileExists(atPath: bookmarksFile.path) {
            folders = try JSONDecoder().decode([String: Folder].self, from: Data(contentsOf: bookmarksFile))
        }
        var updated = false
        for (id, folder) in folders {
            var stale = false
            guard let url = try? URL(resolvingBookmarkData: folder.bookmark, options: .withoutUI,
                                     relativeTo: nil, bookmarkDataIsStale: &stale),
                  url.startAccessingSecurityScopedResource() else { continue }
            scopedURLs[id] = url
            if stale, let bookmark = try? url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil) {
                folders[id]?.bookmark = bookmark
                updated = true
            }
        }
        saved = folders
        if updated { try saveFolders(folders) }
        return folders
    }

    private func saveFolders(_ folders: [String: Folder]) throws {
        try files.createDirectory(at: bookmarksFile.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(folders).write(to: bookmarksFile, options: .atomic)
        saved = folders
    }

    private func resolve(_ path: String, folder: String?) throws -> URL {
        let root: URL
        if let folder {
            guard let url = scopedURLs[folder] else { throw failure("Open this folder again in Files to restore access.") }
            root = url
        } else {
            root = documents
        }
        if path.isEmpty { return root }
        let parts = path.components(separatedBy: "/")
        guard parts.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." && !$0.contains("\0") && !$0.contains("\\") }) else {
            throw failure("Invalid file path.")
        }
        let url = parts.reduce(root) { $0.appendingPathComponent($1) }
        let boundary = root.resolvingSymlinksInPath().path
        guard url.resolvingSymlinksInPath().path.hasPrefix(boundary + "/") else {
            throw failure("Open this file through its own Files folder.")
        }
        return url
    }

    private func requireChild(_ path: String) throws {
        if path.isEmpty { throw failure("Choose a file or subfolder inside this storage location.") }
    }

    private func metadata(_ url: URL) throws -> [String: Any] {
        let values = try url.resourceValues(forKeys: metadataKeys)
        return [
            "name": url.lastPathComponent, "type": values.isDirectory == true ? "directory" : "file",
            "size": values.fileSize ?? 0, "mtime": (values.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000,
            "ctime": (values.creationDate?.timeIntervalSince1970 ?? 0) * 1000,
            "atime": (values.contentAccessDate?.timeIntervalSince1970 ?? 0) * 1000
        ]
    }

    private func read<T>(_ url: URL, options: NSFileCoordinator.ReadingOptions = [], _ action: @escaping (URL) throws -> T) throws -> T {
        try coordinate { coordinator, error, run in
            coordinator.coordinate(readingItemAt: url, options: options, error: error) { file in run { try action(file) } }
        }
    }

    private func write(_ url: URL, options: NSFileCoordinator.WritingOptions, _ action: @escaping (URL) throws -> Void) throws {
        try coordinate { coordinator, error, run in
            coordinator.coordinate(writingItemAt: url, options: options, error: error) { file in run { try action(file) } }
        }
    }

    private func transfer(_ source: URL, to target: URL, move: Bool) throws {
        let from = source.resolvingSymlinksInPath().path
        let to = target.resolvingSymlinksInPath().path
        guard from != to && !to.hasPrefix(from + "/") else { throw failure("Choose a destination outside the source folder.") }
        try coordinate { coordinator, error, run in
            if move {
                coordinator.coordinate(writingItemAt: source, options: .forMoving, writingItemAt: target, options: .forReplacing, error: error) {
                    from, to in run {
                        try self.files.moveItem(at: from, to: to)
                        coordinator.item(at: from, didMoveTo: to)
                    }
                }
            } else {
                coordinator.coordinate(readingItemAt: source, options: [], writingItemAt: target, options: .forReplacing, error: error) {
                    from, to in run { try self.files.copyItem(at: from, to: to) }
                }
            }
        }
    }

    private func coordinate<T>(_ action: (NSFileCoordinator, NSErrorPointer, @escaping (() throws -> T) -> Void) -> Void) throws -> T {
        var error: NSError?
        var result: Result<T, Error>?
        action(NSFileCoordinator(filePresenter: nil), &error) { work in result = Result(catching: work) }
        if let error { throw error }
        guard let result else { throw failure("Files could not access that location.") }
        return try result.get()
    }

    private func respond(_ call: CAPPluginCall, _ action: @escaping () throws -> [String: Any]) {
        queue.async {
            do { call.resolve(try action()) }
            catch let error as NSError {
                let missing = error.domain == NSCocoaErrorDomain && [NSFileNoSuchFileError, NSFileReadNoSuchFileError].contains(error.code)
                call.reject(error.localizedDescription, missing ? "ENOENT" : nil, error)
            }
        }
    }

    private func failure(_ message: String) -> NSError {
        NSError(domain: "YHWH.Files", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
}
