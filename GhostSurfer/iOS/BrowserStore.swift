import Foundation
import Observation
import CryptoKit
import CommonCrypto
import SwiftUI
import UniformTypeIdentifiers
import WebKit

struct ProfileArchiveDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.data] }
    static var writableContentTypes: [UTType] { [.data] }
    var data: Data

    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

private struct ProfileArchivePayload: Codable {
    var version: Int
    var profileName: String
    var bookmarks: [SavedPage]
    var history: [SavedPage]
    var bookmarkFolders: [String]
    var regularSession: [String]
    var closedTabs: [String]
    var startupMode: String
    var customStartupURL: String
    var siteZoom: [String: Double]
}

private enum ProfileArchiveCrypto {
    static let magic = Data("GHOSTSURFER-PROFILE-1\n".utf8)
    static let saltLength = 16
    static let iterations: UInt32 = 310_000
    static let maximumArchiveSize = 20 * 1024 * 1024

    static func seal(_ plaintext: Data, passphrase: String) throws -> Data {
        let salt = Data((0..<saltLength).map { _ in UInt8.random(in: .min ... .max) })
        let key = try deriveKey(passphrase: passphrase, salt: salt)
        let sealed = try AES.GCM.seal(plaintext, using: key, authenticating: magic)
        guard let combined = sealed.combined else { throw ProfileArchiveError.invalidArchive }
        let archive = magic + salt + combined
        guard archive.count <= maximumArchiveSize else { throw ProfileArchiveError.archiveTooLarge }
        return archive
    }

    static func open(_ archive: Data, passphrase: String) throws -> Data {
        guard archive.count <= maximumArchiveSize else { throw ProfileArchiveError.archiveTooLarge }
        guard archive.count > magic.count + saltLength,
              archive.prefix(magic.count) == magic else { throw ProfileArchiveError.invalidArchive }
        let saltStart = magic.count
        let salt = archive.subdata(in: saltStart..<(saltStart + saltLength))
        let combined = archive.subdata(in: (saltStart + saltLength)..<archive.count)
        let key = try deriveKey(passphrase: passphrase, salt: salt)
        do {
            let box = try AES.GCM.SealedBox(combined: combined)
            return try AES.GCM.open(box, using: key, authenticating: magic)
        } catch {
            throw ProfileArchiveError.invalidArchive
        }
    }

    private static func deriveKey(passphrase: String, salt: Data) throws -> SymmetricKey {
        guard passphrase.count >= 12 else { throw ProfileArchiveError.invalidPassphrase }
        var bytes = [UInt8](repeating: 0, count: 32)
        let status = passphrase.withCString { passwordPointer in
            salt.withUnsafeBytes { saltBuffer in
                bytes.withUnsafeMutableBytes { keyBuffer in
                    CCKeyDerivationPBKDF(
                        CCPBKDFAlgorithm(kCCPBKDF2), passwordPointer, passphrase.utf8.count,
                        saltBuffer.bindMemory(to: UInt8.self).baseAddress, salt.count,
                        CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), iterations,
                        keyBuffer.baseAddress, keyBuffer.count
                    )
                }
            }
        }
        guard status == kCCSuccess else { throw ProfileArchiveError.keyDerivationFailed }
        return SymmetricKey(data: bytes)
    }
}

enum ProfileArchiveError: LocalizedError {
    case invalidPassphrase, invalidArchive, archiveTooLarge, keyDerivationFailed, unsupportedVersion, invalidProfileData
    var errorDescription: String? {
        switch self {
        case .invalidPassphrase: "Use an archive passphrase with at least 12 characters."
        case .invalidArchive: "This file is not a valid Ghost Surfer profile archive, or its passphrase is incorrect."
        case .archiveTooLarge: "The profile archive is larger than the supported 20 MB limit."
        case .keyDerivationFailed: "Ghost Surfer could not prepare the archive encryption key."
        case .unsupportedVersion: "This profile archive version is not supported."
        case .invalidProfileData: "The profile archive contains invalid profile data."
        }
    }
}

struct SavedPage: Identifiable, Codable, Hashable {
    var id: String { url }
    var title: String
    var url: String
    var folder: String? = nil

    private enum CodingKeys: String, CodingKey { case title, url, folder }

    init(title: String, url: String, folder: String? = nil) {
        self.title = title
        self.url = url
        self.folder = folder
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        title = try values.decode(String.self, forKey: .title)
        url = try values.decode(String.self, forKey: .url)
        folder = try values.decodeIfPresent(String.self, forKey: .folder)
    }
}

enum StartupPageMode: String, CaseIterable, Identifiable, Equatable {
    case home = "Home page"
    case restoreLastSession = "Restore last session"
    case custom = "Custom page"
    var id: String { rawValue }
}

struct BrowserProfile: Identifiable, Codable, Equatable {
    var id: String
    var name: String
    var websiteDataStoreID: String?

    static let defaultProfile = BrowserProfile(id: "default", name: "Default", websiteDataStoreID: nil)
}

@MainActor
@Observable
final class BrowserTab: Identifiable {
    let id = UUID()
    let isPrivate: Bool
    let profileID: String
    let webView: WKWebView
    var title = "New Tab"
    var displayedURL = ""
    var isLoading = false
    var progress = 0.0
    var canGoBack = false
    var canGoForward = false

    init(privateMode: Bool, profileID: String, websiteDataStore: WKWebsiteDataStore = .default()) {
        isPrivate = privateMode
        self.profileID = profileID
        let configuration = WKWebViewConfiguration()
        if privateMode {
            configuration.websiteDataStore = .nonPersistent()
        } else {
            configuration.websiteDataStore = websiteDataStore
        }
        #if os(iOS)
        configuration.allowsInlineMediaPlayback = true
        #endif
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.allowsBackForwardNavigationGestures = true
        webView.isInspectable = false
    }
}

@MainActor
@Observable
final class BrowserStore {
    private(set) var tabs: [BrowserTab] = []
    var selectedTabID: UUID?
    var addressText = ""
    var isPrivateMode = false
    var showingGhostControl = false
    var showingLibrary = false
    var librarySelection: LibrarySelection = .bookmarks
    var bookmarks: [SavedPage] = []
    var history: [SavedPage] = []
    var blockedTrackerCount = 0
    var lastError: String?
    var addressFocusRequest = 0
    var profileManagerRequest = 0
    var findBarRequest = 0
    var readerRequest = 0
    var ghostControlRequest = 0
    var downloadsRequest = 0
    private(set) var profiles: [BrowserProfile] = [.defaultProfile]
    private(set) var activeProfileID = BrowserProfile.defaultProfile.id

    @ObservationIgnored private var trackerRules: WKContentRuleList?
    @ObservationIgnored private let userDefaults = UserDefaults.standard
    @ObservationIgnored private let profilesKey = "ghostSurfer.profiles.v1"
    @ObservationIgnored private let activeProfileKey = "ghostSurfer.activeProfileID.v1"
    @ObservationIgnored private let legacyKeys: [String] = [
        "ghostSurfer.bookmarks.v1", "ghostSurfer.history.v1", "ghostSurfer.bookmarkFolders.v1",
        "ghostSurfer.regularSession.v1", "ghostSurfer.closedTabs.v1", "ghostSurfer.startupMode.v1",
        "ghostSurfer.customStartupURL.v1", "ghostSurfer.siteZoom.v1"
    ]
    private var bookmarksKey: String { profileKey("bookmarks") }
    private var historyKey: String { profileKey("history") }
    private var bookmarkFoldersKey: String { profileKey("bookmarkFolders") }
    private var sessionKey: String { profileKey("regularSession") }
    private var closedTabsKey: String { profileKey("closedTabs") }
    private var startupModeKey: String { profileKey("startupMode") }
    private var customStartupURLKey: String { profileKey("customStartupURL") }
    private var siteZoomKey: String { profileKey("siteZoom") }
    @ObservationIgnored private var lastPersistedRegularSession: [String]?
    @ObservationIgnored private var isRestoringSession = false

    var bookmarkFolders: [String] = []
    var startupPageMode: StartupPageMode = .home
    var customStartupURL = ""

    var currentTab: BrowserTab? {
        tabs.first { $0.id == selectedTabID }
    }

    var activeProfileName: String {
        activeProfile.name
    }

    func requestProfileManager() {
        profileManagerRequest += 1
    }

    func requestFindBar() { findBarRequest += 1 }
    func requestReader() { readerRequest += 1 }
    func requestGhostControl() { ghostControlRequest += 1 }
    func requestDownloads() { downloadsRequest += 1 }

    private var activeProfile: BrowserProfile {
        profiles.first { $0.id == activeProfileID } ?? .defaultProfile
    }

    init() {
        loadProfileRegistryAndMigrateLegacyData()
        loadActiveProfileState()
        openStartupTabs()
        compileTrackerRules()
    }

    private func loadActiveProfileState() {
        bookmarks = decode([SavedPage].self, key: bookmarksKey) ?? []
        history = decode([SavedPage].self, key: historyKey) ?? []
        bookmarkFolders = decode([String].self, key: bookmarkFoldersKey) ?? []
        let savedFolders = bookmarks.compactMap(\.folder)
        bookmarkFolders = Array(Set(bookmarkFolders + savedFolders)).sorted {
            $0.localizedCaseInsensitiveCompare($1) == .orderedAscending
        }
        persist(bookmarkFolders, key: bookmarkFoldersKey)
        startupPageMode = StartupPageMode(rawValue: userDefaults.string(forKey: startupModeKey) ?? "") ?? .home
        customStartupURL = userDefaults.string(forKey: customStartupURLKey) ?? ""
    }

    private func openStartupTabs() {
        let restoredURLs = startupPageMode == .restoreLastSession ? regularSessionURLs() : []
        if restoredURLs.isEmpty {
            createStartupTab()
        } else {
            isRestoringSession = true
            for url in restoredURLs {
                let tab = createTab(loadHome: false)
                tab.displayedURL = url
                guard let destination = Self.webURL(from: url) else { continue }
                tab.webView.load(URLRequest(url: destination))
                persistRegularSession()
            }
            isRestoringSession = false
            persistRegularSession()
        }
    }

    private func loadProfileRegistryAndMigrateLegacyData() {
        if let data = userDefaults.data(forKey: profilesKey),
           let stored = try? JSONDecoder().decode([BrowserProfile].self, from: data),
           !stored.isEmpty {
            profiles = stored
        } else {
            profiles = [.defaultProfile]
            saveProfiles()
        }
        if !profiles.contains(where: { $0.id == BrowserProfile.defaultProfile.id }) {
            profiles.insert(.defaultProfile, at: 0)
            saveProfiles()
        }
        let requestedID = userDefaults.string(forKey: activeProfileKey) ?? BrowserProfile.defaultProfile.id
        activeProfileID = profiles.contains(where: { $0.id == requestedID }) ? requestedID : BrowserProfile.defaultProfile.id
        userDefaults.set(activeProfileID, forKey: activeProfileKey)

        let migrationKey = "ghostSurfer.profileMigration.default.v1"
        if !userDefaults.bool(forKey: migrationKey) {
            let legacyNames = ["bookmarks", "history", "bookmarkFolders", "regularSession", "closedTabs", "startupMode", "customStartupURL", "siteZoom"]
            var migrationComplete = true
            for (legacyKey, name) in zip(legacyKeys, legacyNames) {
                let scoped = "ghostSurfer.profile.default.\(name).v1"
                if userDefaults.object(forKey: scoped) == nil, let oldValue = userDefaults.object(forKey: legacyKey) {
                    userDefaults.set(oldValue, forKey: scoped)
                    if userDefaults.object(forKey: scoped) != nil {
                        userDefaults.removeObject(forKey: legacyKey)
                    } else {
                        migrationComplete = false
                    }
                }
            }
            // Remove legacy values only after each namespaced copy is readable; failed copies are retried next launch.
            if migrationComplete { userDefaults.set(true, forKey: migrationKey) }
        }
    }

    private func profileKey(_ name: String) -> String {
        "ghostSurfer.profile.\(activeProfileID).\(name).v1"
    }

    private func saveProfiles() {
        guard let data = try? JSONEncoder().encode(profiles) else { return }
        userDefaults.set(data, forKey: profilesKey)
    }

    private func websiteDataStore(for profile: BrowserProfile) -> WKWebsiteDataStore {
        guard let value = profile.websiteDataStoreID, let identifier = UUID(uuidString: value) else {
            return .default()
        }
        return WKWebsiteDataStore(forIdentifier: identifier)
    }

    func createProfile(named rawName: String) -> Bool {
        let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.count <= 40,
              !profiles.contains(where: { $0.name.caseInsensitiveCompare(name) == .orderedSame }) else {
            lastError = "Choose a unique profile name with 1 to 40 characters."
            return false
        }
        let id = UUID().uuidString.lowercased()
        profiles.append(BrowserProfile(id: id, name: name, websiteDataStoreID: id))
        saveProfiles()
        return switchProfile(to: id)
    }

    func renameProfile(_ id: String, to rawName: String) -> Bool {
        let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.count <= 40,
              !profiles.contains(where: { $0.id != id && $0.name.caseInsensitiveCompare(name) == .orderedSame }),
              let index = profiles.firstIndex(where: { $0.id == id }) else {
            lastError = "Choose a unique profile name with 1 to 40 characters."
            return false
        }
        profiles[index].name = name
        saveProfiles()
        return true
    }

    @discardableResult
    func switchProfile(to id: String) -> Bool {
        guard profiles.contains(where: { $0.id == id }) else { return false }
        guard id != activeProfileID else { return true }
        let previousName = activeProfileName
        let regularTabCount = tabs.filter { !$0.isPrivate }.count
        let privateTabCount = tabs.filter(\.isPrivate).count
        persistRegularSession()
        tabs.forEach { $0.webView.stopLoading() }
        tabs.removeAll()
        selectedTabID = nil
        addressText = ""
        isPrivateMode = false
        activeProfileID = id
        userDefaults.set(id, forKey: activeProfileKey)
        lastPersistedRegularSession = nil
        loadActiveProfileState()
        openStartupTabs()
        lastError = "Switched from \(previousName) to \(activeProfileName). \(regularTabCount) regular tab(s) were saved in the old profile's session list; \(privateTabCount) private tab(s) were closed and their temporary data discarded."
        return true
    }

    func deleteProfile(_ id: String, completion: @escaping (Bool) -> Void) {
        guard id != BrowserProfile.defaultProfile.id, id != activeProfileID,
              profiles.count > 1, let profile = profiles.first(where: { $0.id == id }) else {
            completion(false)
            return
        }
        let store = websiteDataStore(for: profile)
        store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) { [weak self] in
            Task { @MainActor in
                guard let self else { completion(false); return }
                self.profiles.removeAll { $0.id == id }
                self.saveProfiles()
                for name in ["bookmarks", "history", "bookmarkFolders", "regularSession", "closedTabs", "startupMode", "customStartupURL", "siteZoom"] {
                    self.userDefaults.removeObject(forKey: "ghostSurfer.profile.\(id).\(name).v1")
                }
                completion(true)
            }
        }
    }

    func exportProfileArchive(_ id: String, passphrase: String) throws -> Data {
        guard let profile = profiles.first(where: { $0.id == id }) else { throw ProfileArchiveError.invalidProfileData }
        let prefix = "ghostSurfer.profile.\(id)."
        let payload = ProfileArchivePayload(
            version: 1,
            profileName: profile.name,
            bookmarks: decode([SavedPage].self, key: prefix + "bookmarks.v1") ?? [],
            history: decode([SavedPage].self, key: prefix + "history.v1") ?? [],
            bookmarkFolders: decode([String].self, key: prefix + "bookmarkFolders.v1") ?? [],
            regularSession: decode([String].self, key: prefix + "regularSession.v1") ?? [],
            closedTabs: decode([String].self, key: prefix + "closedTabs.v1") ?? [],
            startupMode: userDefaults.string(forKey: prefix + "startupMode.v1") ?? StartupPageMode.home.rawValue,
            customStartupURL: userDefaults.string(forKey: prefix + "customStartupURL.v1") ?? "",
            siteZoom: userDefaults.dictionary(forKey: prefix + "siteZoom.v1") as? [String: Double] ?? [:]
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try ProfileArchiveCrypto.seal(encoder.encode(payload), passphrase: passphrase)
    }

    @discardableResult
    func importProfileArchive(_ archive: Data, passphrase: String, named rawName: String) throws -> String {
        let plaintext = try ProfileArchiveCrypto.open(archive, passphrase: passphrase)
        let payload = try JSONDecoder().decode(ProfileArchivePayload.self, from: plaintext)
        guard payload.version == 1 else { throw ProfileArchiveError.unsupportedVersion }
        let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.count <= 40,
              !profiles.contains(where: { $0.name.caseInsensitiveCompare(name) == .orderedSame }),
              payload.bookmarks.count <= 10_000, payload.history.count <= 100,
              payload.bookmarkFolders.count <= 1_000, payload.regularSession.count <= 10_000,
              payload.closedTabs.count <= 20, payload.siteZoom.count <= 5_000,
              StartupPageMode(rawValue: payload.startupMode) != nil,
              payload.bookmarks.allSatisfy({ Self.isWebURL($0.url) }),
              payload.history.allSatisfy({ Self.isWebURL($0.url) }),
              payload.regularSession.allSatisfy(Self.isWebURL),
              payload.closedTabs.allSatisfy(Self.isWebURL),
              (payload.customStartupURL.isEmpty || Self.isWebURL(payload.customStartupURL)),
              payload.siteZoom.values.allSatisfy({ (0.5...3.0).contains($0) }) else {
            throw ProfileArchiveError.invalidProfileData
        }
        guard createProfile(named: name) else { throw ProfileArchiveError.invalidProfileData }
        persist(payload.bookmarks, key: bookmarksKey)
        persist(payload.history, key: historyKey)
        bookmarkFolders = payload.bookmarkFolders
        persist(bookmarkFolders, key: bookmarkFoldersKey)
        persist(payload.regularSession, key: sessionKey)
        persist(payload.closedTabs, key: closedTabsKey)
        startupPageMode = StartupPageMode(rawValue: payload.startupMode) ?? .home
        userDefaults.set(startupPageMode.rawValue, forKey: startupModeKey)
        customStartupURL = payload.customStartupURL
        userDefaults.set(customStartupURL, forKey: customStartupURLKey)
        userDefaults.set(payload.siteZoom, forKey: siteZoomKey)
        bookmarks = payload.bookmarks
        history = payload.history
        return activeProfileID
    }

    @discardableResult
    func createTab(loadHome: Bool = false) -> BrowserTab {
        let tab = BrowserTab(privateMode: isPrivateMode, profileID: activeProfileID, websiteDataStore: websiteDataStore(for: activeProfile))
        tabs.append(tab)
        selectedTabID = tab.id
        addressText = ""
        if let trackerRules {
            tab.webView.configuration.userContentController.add(trackerRules)
        }
        if loadHome { tab.webView.load(URLRequest(url: Self.homeURL)) }
        persistRegularSession()
        return tab
    }

    func selectTab(_ id: UUID) {
        guard let tab = tabs.first(where: { $0.id == id }) else { return }
        selectedTabID = id
        isPrivateMode = tab.isPrivate
        addressText = tab.displayedURL
        persistRegularSession()
    }

    func closeTab(_ id: UUID) {
        guard let index = tabs.firstIndex(where: { $0.id == id }) else { return }
        let tab = tabs[index]
        if !tab.isPrivate, let url = tab.webView.url?.absoluteString, Self.isWebURL(url) {
            var closed = decode([String].self, key: closedTabsKey) ?? []
            closed.append(url)
            persist(Array(closed.suffix(20)), key: closedTabsKey)
        }
        tabs[index].webView.stopLoading()
        tabs.remove(at: index)
        if tabs.isEmpty {
            createTab(loadHome: false)
        } else if selectedTabID == id {
            let next = tabs[min(index, tabs.count - 1)]
            selectTab(next.id)
        }
        persistRegularSession()
    }

    func duplicateCurrentTab() {
        guard let source = currentTab else { return }
        let url = source.webView.url?.absoluteString ?? source.displayedURL
        guard Self.isWebURL(url) else { return }
        isPrivateMode = source.isPrivate
        let duplicate = createTab(loadHome: false)
        duplicate.displayedURL = url
        duplicate.webView.load(URLRequest(url: URL(string: url)!))
    }

    func reopenClosedTab() {
        var closed = decode([String].self, key: closedTabsKey) ?? []
        guard let url = closed.popLast(), Self.isWebURL(url) else { return }
        persist(closed, key: closedTabsKey)
        isPrivateMode = false
        let tab = createTab(loadHome: false)
        tab.displayedURL = url
        tab.webView.load(URLRequest(url: URL(string: url)!))
    }

    func setStartupPageMode(_ mode: StartupPageMode, customURL: String? = nil) {
        if mode == .custom {
            if let customURL {
                _ = setCustomStartupURL(customURL)
            } else {
                startupPageMode = mode
                userDefaults.set(mode.rawValue, forKey: startupModeKey)
                if customStartupURL.isEmpty { lastError = "Enter a website address for the custom startup page." }
            }
            return
        }
        startupPageMode = mode
        userDefaults.set(mode.rawValue, forKey: startupModeKey)
    }

    @discardableResult
    func setCustomStartupURL(_ value: String) -> Bool {
        guard let validURL = Self.webURL(from: value) else {
            lastError = "Enter a valid website address for the custom startup page."
            return false
        }
        customStartupURL = validURL.absoluteString
        startupPageMode = .custom
        userDefaults.set(customStartupURL, forKey: customStartupURLKey)
        userDefaults.set(StartupPageMode.custom.rawValue, forKey: startupModeKey)
        lastError = nil
        return true
    }

    func submitAddress() {
        guard let tab = currentTab else { return }
        let input = addressText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty else { return }
        lastError = nil
        var destination: URL
        if input.contains(" ") || (!input.contains(".") && !input.hasPrefix("http")) {
            let query = input.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? input
            destination = URL(string: "https://www.startpage.com/sp/search?query=\(query)")!
        } else {
            let value = input.contains("://") ? input : "https://\(input)"
            guard let url = URL(string: value), ["http", "https"].contains(url.scheme?.lowercased() ?? ""), url.host != nil else {
                lastError = "Enter a web address or search phrase."
                return
            }
            destination = url
        }
        if destination.scheme?.lowercased() == "http", var components = URLComponents(url: destination, resolvingAgainstBaseURL: false) {
            components.scheme = "https"
            if let secureURL = components.url { destination = secureURL }
        }
        tab.displayedURL = destination.absoluteString
        tab.isLoading = true
        tab.progress = 0
        tab.webView.load(URLRequest(url: destination))
    }

    func navigate(_ url: String) {
        addressText = url
        submitAddress()
        showingLibrary = false
    }

    func togglePrivateMode() {
        isPrivateMode.toggle()
        createTab(loadHome: false)
    }

    func saveCurrentPage(in folder: String? = nil) {
        guard let tab = currentTab, let url = tab.webView.url?.absoluteString, url.hasPrefix("http") else { return }
        let normalizedFolder = normalizeFolder(folder)
        let page = SavedPage(title: tab.title.isEmpty ? url : tab.title, url: url, folder: normalizedFolder)
        if let index = bookmarks.firstIndex(where: { $0.url == page.url }) { bookmarks[index] = page }
        else { bookmarks.insert(page, at: 0) }
        persist(bookmarks, key: bookmarksKey)
    }

    func addBookmarkFolder(_ name: String) {
        let folder = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !folder.isEmpty,
              !bookmarkFolders.contains(where: { $0.caseInsensitiveCompare(folder) == .orderedSame }) else { return }
        bookmarkFolders.append(folder)
        bookmarkFolders.sort { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
        persist(bookmarkFolders, key: bookmarkFoldersKey)
    }

    func moveBookmark(_ bookmark: SavedPage, toFolder folder: String?) {
        guard let index = bookmarks.firstIndex(where: { $0.url == bookmark.url }) else { return }
        bookmarks[index].folder = normalizeFolder(folder)
        persist(bookmarks, key: bookmarksKey)
    }

    func removeBookmark(_ bookmark: SavedPage) {
        bookmarks.removeAll { $0.url == bookmark.url }
        persist(bookmarks, key: bookmarksKey)
    }

    func removeHistoryEntry(_ page: SavedPage) {
        history.removeAll { $0.url == page.url }
        persist(history, key: historyKey)
    }

    func zoomLevel(for url: String) -> Double {
        guard let host = URL(string: url)?.host?.lowercased() else { return 1.0 }
        let zooms = userDefaults.dictionary(forKey: siteZoomKey) as? [String: Double] ?? [:]
        return zooms[host] ?? 1.0
    }

    func setZoomLevel(_ level: Double, for url: String) {
        guard let host = URL(string: url)?.host?.lowercased() else { return }
        var zooms = userDefaults.dictionary(forKey: siteZoomKey) as? [String: Double] ?? [:]
        let boundedLevel = min(max(level, 0.5), 3.0)
        if abs(boundedLevel - 1.0) < 0.001 { zooms.removeValue(forKey: host) }
        else { zooms[host] = boundedLevel }
        userDefaults.set(zooms, forKey: siteZoomKey)
        #if os(macOS)
        for tab in tabs where URL(string: tab.displayedURL)?.host?.lowercased() == host {
            tab.webView.pageZoom = CGFloat(boundedLevel)
        }
        #endif
    }

    func clearCurrentSiteData(host: String) {
        let host = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        guard !host.isEmpty else { return }
        let profileID = activeProfileID
        let dataStore = websiteDataStore(for: activeProfile)
        let types = WKWebsiteDataStore.allWebsiteDataTypes()
        dataStore.fetchDataRecords(ofTypes: types) { [weak self] records in
            let matching = records.filter {
                let name = $0.displayName.lowercased()
                return name == host || name.hasSuffix("." + host) || host.hasSuffix("." + name)
            }
            dataStore.removeData(ofTypes: types, for: matching) {
                Task { @MainActor in
                    guard let self, self.activeProfileID == profileID else { return }
                    self.history.removeAll { page in
                        guard let pageHost = URL(string: page.url)?.host?.lowercased() else { return false }
                        return pageHost == host || pageHost.hasSuffix("." + host) || host.hasSuffix("." + pageHost)
                    }
                    self.persist(self.history, key: self.historyKey)
                    self.lastError = "Website data and history cleared for \(host). Bookmarks were kept."
                }
            }
        }
    }

    func recordHistory(_ tab: BrowserTab) {
        guard tab.profileID == activeProfileID, !tab.isPrivate,
              let url = tab.webView.url?.absoluteString, url.hasPrefix("http") else { return }
        let page = SavedPage(title: tab.title.isEmpty ? url : tab.title, url: url)
        history.removeAll { $0.url == url }
        history.insert(page, at: 0)
        history = Array(history.prefix(100))
        persist(history, key: historyKey)
    }

    func clearBrowsingData() {
        let allWebsiteDataTypes = WKWebsiteDataStore.allWebsiteDataTypes()
        let profileID = activeProfileID
        websiteDataStore(for: activeProfile).removeData(ofTypes: allWebsiteDataTypes, modifiedSince: .distantPast) { [weak self] in
            Task { @MainActor in
                guard let self, self.activeProfileID == profileID else { return }
                self.history = []
                self.persist([SavedPage](), key: self.historyKey)
                self.lastError = "Cookies, cache, and history cleared. Bookmarks were kept."
            }
        }
    }

    func update(_ tab: BrowserTab) {
        guard tab.profileID == activeProfileID else { return }
        tab.displayedURL = tab.webView.url?.absoluteString ?? ""
        tab.title = tab.webView.title?.isEmpty == false ? (tab.webView.title ?? "New Tab") : "New Tab"
        tab.isLoading = tab.webView.isLoading
        tab.canGoBack = tab.webView.canGoBack
        tab.canGoForward = tab.webView.canGoForward
        tab.progress = tab.webView.estimatedProgress
        if tab.id == selectedTabID { addressText = tab.displayedURL }
        persistRegularSession()
    }

    private func compileTrackerRules() {
        let hosts = [
            "doubleclick\\.net", "googlesyndication\\.com", "google-analytics\\.com",
            "googletagmanager\\.com", "facebook\\.net", "connect\\.facebook\\.net",
            "hotjar\\.com", "segment\\.io", "mixpanel\\.com", "scorecardresearch\\.com",
            "criteo\\.com", "taboola\\.com", "outbrain\\.com", "appsflyer\\.com"
        ].joined(separator: "|")
        let rules: [[String: Any]] = [[
            "trigger": ["url-filter": "^https?://([^/]+\\.)?(" + hosts + ")/"],
            "action": ["type": "block"]
        ]]
        guard let data = try? JSONSerialization.data(withJSONObject: rules),
              let encoded = String(data: data, encoding: .utf8) else { return }
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "GhostSurferTrackerProtection",
            encodedContentRuleList: encoded
        ) { [weak self] list, _ in
            Task { @MainActor in
                guard let self, let list else { return }
                self.trackerRules = list
                self.tabs.forEach { $0.webView.configuration.userContentController.add(list) }
            }
        }
    }

    private func decode<T: Decodable>(_ type: T.Type, key: String) -> T? {
        guard let data = userDefaults.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    private func persist<T: Encodable>(_ value: T, key: String) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        userDefaults.set(data, forKey: key)
    }

    private func createStartupTab() {
        let tab = createTab(loadHome: false)
        guard startupPageMode == .custom else { return }
        guard let url = Self.webURL(from: customStartupURL) else {
            lastError = "Set a valid custom startup address in Ghost Control."
            return
        }
        tab.displayedURL = url.absoluteString
        tab.webView.load(URLRequest(url: url))
        persistRegularSession()
    }

    private func regularSessionURLs() -> [String] {
        (decode([String].self, key: sessionKey) ?? []).filter(Self.isWebURL)
    }

    private func persistRegularSession() {
        guard !isRestoringSession else { return }
        let urls = tabs.compactMap { tab -> String? in
            guard !tab.isPrivate else { return nil }
            let url = tab.webView.url?.absoluteString ?? tab.displayedURL
            return Self.isWebURL(url) ? url : nil
        }
        guard urls != lastPersistedRegularSession else { return }
        lastPersistedRegularSession = urls
        persist(urls, key: sessionKey)
    }

    private func normalizeFolder(_ folder: String?) -> String? {
        guard let folder else { return nil }
        let value = folder.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return nil }
        addBookmarkFolder(value)
        return bookmarkFolders.first { $0.caseInsensitiveCompare(value) == .orderedSame } ?? value
    }

    private static func isWebURL(_ value: String) -> Bool {
        webURL(from: value) != nil
    }

    private static func webURL(from value: String) -> URL? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let candidate = trimmed.contains("://") ? trimmed : "https://\(trimmed)"
        guard let components = URLComponents(string: candidate),
              let scheme = components.scheme?.lowercased(),
              ["http", "https"].contains(scheme),
              let host = components.host, !host.isEmpty,
              components.user == nil, components.password == nil else { return nil }
        return components.url
    }

    static let homeURL = URL(string: "https://www.startpage.com/")!
}

enum LibrarySelection: String, CaseIterable, Identifiable {
    case bookmarks = "Bookmarks"
    case history = "History"
    var id: String { rawValue }
}
