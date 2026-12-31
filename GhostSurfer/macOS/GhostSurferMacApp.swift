import AppKit
import SwiftUI
import UniformTypeIdentifiers
import WebKit

@main
struct GhostSurferMacApp: App {
    @State private var browser = BrowserStore()
    @State private var updater = UpdaterManager()
    @State private var showingUpdateConsent = false
    @State private var showingMenuBarClearConfirmation = false
    @State private var showingAppMenuClearConfirmation = false
    @Environment(\.openWindow) private var openWindow

    var body: some Scene {
        WindowGroup("Ghost Surfer", id: "browser") {
            MacBrowserRootView()
                .environment(browser)
                .frame(minWidth: 920, minHeight: 620)
                .preferredColorScheme(.dark)
                .confirmationDialog("Clear history and website data?", isPresented: $showingAppMenuClearConfirmation) {
                    Button("Clear Data", role: .destructive) { browser.clearBrowsingData() }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Cookies, cached files, and history for the \(browser.activeProfileName) profile will be removed. Bookmarks will stay saved.")
                }
                .task { showingUpdateConsent = !updater.hasAnsweredConsent }
                .sheet(isPresented: $showingUpdateConsent) {
                    UpdateConsentView(
                        enable: { updater.enableAutomaticUpdates(); showingUpdateConsent = false },
                        decline: { updater.declineAutomaticUpdates(); showingUpdateConsent = false }
                    )
                    .preferredColorScheme(.dark)
                }
                .alert("Update could not be installed", isPresented: Binding(
                    get: { updater.updateFailureMessage != nil },
                    set: { if !$0 { updater.updateFailureMessage = nil } }
                )) {
                    Button("Download Installer") {
                        if let url = URL(string: "https://ghost-surfer-browser.web.app/#download") {
                            NSWorkspace.shared.open(url)
                        }
                    }
                    Button("Later", role: .cancel) { updater.updateFailureMessage = nil }
                } message: {
                    Text(updater.updateFailureMessage ?? "")
                }
        }
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("New Tab") { requestBrowserAction { createRegularTab() } }
                    .keyboardShortcut("t", modifiers: .command)
                Button("New Private Tab") { requestBrowserAction { createPrivateTab() } }
                    .keyboardShortcut("n", modifiers: [.command, .shift])
                Button("Open Location…") { focusAddressBar() }
                    .keyboardShortcut("l", modifiers: .command)
                Button("Open File…") { openFile() }
                    .keyboardShortcut("o", modifiers: .command)
                Button("Save Page as PDF…") { savePageAsPDF() }
                    .keyboardShortcut("s", modifiers: .command)
                    .disabled(browser.currentTab == nil)
                Button("Print…") { printCurrentPage() }
                    .keyboardShortcut("p", modifiers: .command)
                    .disabled(browser.currentTab == nil)
                Divider()
                Button("Add Bookmark") { requestBrowserAction { browser.saveCurrentPage() } }
                    .keyboardShortcut("d", modifiers: .command)
                    .disabled(browser.currentTab?.displayedURL.isEmpty != false)
                Button("Close Tab") { requestBrowserAction { closeCurrentTab() } }
                    .keyboardShortcut("w", modifiers: [.command, .option])
                    .disabled(browser.currentTab == nil)
                Button("Reopen Closed Tab") { requestBrowserAction { browser.reopenClosedTab() } }
                    .keyboardShortcut("t", modifiers: [.command, .shift])
            }

            // SwiftUI supplies the standard Edit menu (Undo, Cut, Copy, Paste, Select All).
            CommandGroup(after: .appInfo) {
                Divider()
                Button("Check for Updates…") { updater.checkManually() }
                Button(updater.automaticUpdatesEnabled ? "Disable Automatic Updates" : "Enable Automatic Updates…") {
                    if updater.automaticUpdatesEnabled {
                        updater.disableAutomaticUpdates()
                    } else {
                        requestBrowserAction { showingUpdateConsent = true }
                    }
                }
            }

            CommandMenu("View") {
                Button("Back") { browser.currentTab?.webView.goBack() }
                    .keyboardShortcut("[", modifiers: .command)
                    .disabled(browser.currentTab?.canGoBack != true)
                Button("Forward") { browser.currentTab?.webView.goForward() }
                    .keyboardShortcut("]", modifiers: .command)
                    .disabled(browser.currentTab?.canGoForward != true)
                Button("Stop Loading") { browser.currentTab?.webView.stopLoading() }
                    .disabled(browser.currentTab?.isLoading != true)
                Button("Reload Page") { browser.currentTab?.webView.reload() }
                    .keyboardShortcut("r", modifiers: .command)
                    .disabled(browser.currentTab == nil)
                Divider()
                Button("Zoom In") { adjustZoom(by: 0.1) }
                    .keyboardShortcut("+", modifiers: .command)
                    .disabled(browser.currentTab == nil)
                Button("Zoom Out") { adjustZoom(by: -0.1) }
                    .keyboardShortcut("-", modifiers: .command)
                    .disabled(browser.currentTab == nil)
                Button("Actual Size") { setZoom(1.0) }
                    .keyboardShortcut("0", modifiers: .command)
                    .disabled(browser.currentTab == nil)
                Divider()
                Button("Find on Page…") { requestBrowserAction { browser.requestFindBar() } }
                    .keyboardShortcut("f", modifiers: .command)
                    .disabled(browser.currentTab == nil)
                Button("Reader View") { requestBrowserAction { browser.requestReader() } }
                    .disabled(browser.currentTab == nil)
                Button("Ghost Control…") { requestBrowserAction { browser.requestGhostControl() } }
                Button("Downloads…") { requestBrowserAction { browser.requestDownloads() } }
            }

            CommandMenu("History") {
                Button("Back") { browser.currentTab?.webView.goBack() }
                    .disabled(browser.currentTab?.canGoBack != true)
                Button("Forward") { browser.currentTab?.webView.goForward() }
                    .disabled(browser.currentTab?.canGoForward != true)
                Divider()
                if browser.history.isEmpty {
                    Text("No Recent History").disabled(true)
                } else {
                    ForEach(browser.history.prefix(15)) { page in
                        Button(page.title.isEmpty ? page.url : page.title) {
                            requestBrowserAction { browser.navigate(page.url) }
                        }
                    }
                    Menu("All History") {
                        ForEach(browser.history) { page in
                            Button(page.title.isEmpty ? page.url : page.title) {
                                requestBrowserAction { browser.navigate(page.url) }
                            }
                        }
                    }
                }
                Button("Show All History…") { showBrowser() }
                Divider()
                Button("Clear History and Website Data…") {
                    requestBrowserAction { showingAppMenuClearConfirmation = true }
                }
            }

            CommandMenu("Bookmarks") {
                Button("Add Bookmark") { requestBrowserAction { browser.saveCurrentPage() } }
                    .keyboardShortcut("d", modifiers: .command)
                    .disabled(browser.currentTab?.displayedURL.isEmpty != false)
                Button("Show All Bookmarks…") { showBrowser() }
                Divider()
                if browser.bookmarks.isEmpty {
                    Text("No Bookmarks").disabled(true)
                } else {
                    ForEach(menuBookmarkFolders, id: \.self) { folder in
                        Menu(folder) {
                            ForEach(browser.bookmarks.filter { bookmarkFolder(for: $0) == folder }) { page in
                                Button(page.title.isEmpty ? page.url : page.title) {
                                    requestBrowserAction { browser.navigate(page.url) }
                                }
                            }
                        }
                    }
                }
            }

            CommandMenu("Profiles") {
                Label("Active Profile: \(browser.activeProfileName)", systemImage: "person.crop.circle.fill")
                    .disabled(true)
                Divider()
                Button("Manage Profiles…") { requestBrowserAction { browser.requestProfileManager() } }
            }

            CommandGroup(after: .windowArrangement) {
                Button("Show Ghost Surfer") { showBrowser() }
            }

            CommandGroup(after: .help) {
                Button("Ghost Surfer Support") { openHelpPage("support.html") }
                Button("Ghost Surfer FAQ") { openHelpPage("faq.html") }
                Button("Privacy Policy") { openHelpPage("privacy.html") }
                Button("Terms of Use") { openHelpPage("terms.html") }
            }
        }
        MenuBarExtra("Ghost Surfer", systemImage: "shield.lefthalf.filled") {
            VStack(alignment: .leading, spacing: 10) {
                Label("Ghost Surfer", systemImage: "water.waves")
                    .font(.headline)
                Text(updater.automaticUpdatesEnabled ? "Automatic updates are on" : "Automatic updates are off")
                    .font(.caption)
                    .foregroundStyle(.secondary)

                Divider()
                Button("Open Browser") { showBrowser() }
                Button("New Tab") { requestBrowserAction { createRegularTab() } }
                Button("New Private Tab") { requestBrowserAction { createPrivateTab() } }
                Button("Focus Address Bar") { focusAddressBar() }

                Divider()
                Button("Check for Updates…") {
                    showBrowser()
                    updater.checkManually()
                }
                Button("Clear Browsing Data…") { showingMenuBarClearConfirmation = true }

                Divider()
                Button("Quit Ghost Surfer") { NSApplication.shared.terminate(nil) }
                    .keyboardShortcut("q", modifiers: .command)
            }
            .padding(16)
            .frame(width: 240)
            .confirmationDialog("Clear browsing data?", isPresented: $showingMenuBarClearConfirmation) {
                Button("Clear Data", role: .destructive) { browser.clearBrowsingData() }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Cookies, cached files, and history for the \(browser.activeProfileName) profile will be removed. Bookmarks will stay saved.")
            }
        }
        .menuBarExtraStyle(.window)
    }

    @discardableResult
    private func showBrowser() -> Bool {
        if let browserWindow = NSApplication.shared.windows.first(where: { $0.title == "Ghost Surfer" }) {
            browserWindow.makeKeyAndOrderFront(nil)
            NSApplication.shared.activate(ignoringOtherApps: true)
            return true
        } else {
            openWindow(id: "browser")
            NSApplication.shared.activate(ignoringOtherApps: true)
            return false
        }
    }

    private func createRegularTab() {
        if browser.isPrivateMode {
            browser.togglePrivateMode()
        } else {
            browser.createTab(loadHome: true)
        }
    }

    private func createPrivateTab() {
        if browser.isPrivateMode {
            browser.createTab(loadHome: false)
        } else {
            browser.togglePrivateMode()
        }
    }

    private func focusAddressBar() {
        requestBrowserAction { browser.addressFocusRequest += 1 }
    }

    private func requestBrowserAction(_ action: @escaping @MainActor () -> Void) {
        if showBrowser() {
            action()
        } else {
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(200))
                action()
            }
        }
    }

    private func closeCurrentTab() {
        guard let id = browser.currentTab?.id else { return }
        browser.closeTab(id)
    }

    private func adjustZoom(by delta: Double) {
        guard let tab = browser.currentTab else { return }
        let current = browser.zoomLevel(for: tab.displayedURL)
        setZoom(min(max(current + delta, 0.5), 3.0))
    }

    private func setZoom(_ level: Double) {
        guard let tab = browser.currentTab else { return }
        browser.setZoomLevel(level, for: tab.displayedURL)
        tab.webView.pageZoom = CGFloat(level)
    }

    private func openHelpPage(_ path: String) {
        guard let url = URL(string: "https://ghost-surfer-browser.web.app/\(path)") else { return }
        NSWorkspace.shared.open(url)
    }

    private var menuBookmarkFolders: [String] {
        let folders = Set(browser.bookmarks.map { bookmarkFolder(for: $0) })
        return folders.sorted { left, right in
            if left == "Unfiled" { return true }
            if right == "Unfiled" { return false }
            return left.localizedCaseInsensitiveCompare(right) == .orderedAscending
        }
    }

    private func bookmarkFolder(for page: SavedPage) -> String {
        let folder = page.folder?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return folder.isEmpty ? "Unfiled" : folder
    }

    private func openFile() {
        let panel = NSOpenPanel()
        panel.title = "Open a File"
        panel.prompt = "Open"
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.begin { response in
            guard response == .OK, let url = panel.url else { return }
            requestBrowserAction {
                browser.currentTab?.webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
            }
        }
    }

    private func savePageAsPDF() {
        guard let webView = browser.currentTab?.webView else { return }
        let panel = NSSavePanel()
        panel.title = "Save Page as PDF"
        panel.prompt = "Save PDF"
        panel.allowedContentTypes = [.pdf]
        panel.nameFieldStringValue = safeFileName(browser.currentTab?.title ?? "Web Page") + ".pdf"
        panel.begin { response in
            guard response == .OK, let destination = panel.url else { return }
            webView.createPDF(configuration: WKPDFConfiguration()) { result in
                switch result {
                case .success(let data):
                    do {
                        try data.write(to: destination, options: .atomic)
                    } catch {
                        browser.lastError = "Could not save the PDF: \(error.localizedDescription)"
                    }
                case .failure(let error):
                    browser.lastError = "Could not create the PDF: \(error.localizedDescription)"
                }
            }
        }
    }

    private func printCurrentPage() {
        guard let webView = browser.currentTab?.webView else { return }
        webView.printOperation(with: NSPrintInfo.shared).run()
    }

    private func safeFileName(_ value: String) -> String {
        let cleaned = value
            .replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: ":", with: "-")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned.isEmpty ? "Web Page" : String(cleaned.prefix(80))
    }
}

private struct UpdateConsentView: View {
    let enable: () -> Void
    let decline: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Label("Automatic updates", systemImage: "arrow.down.circle.fill")
                .font(.title2.weight(.semibold))
                .foregroundStyle(Color(red: 0.39, green: 0.9, blue: 0.75))
            Text("Ghost Surfer can check for updates about once a day, download signed updates in the background, and install them when macOS allows. You may be asked to quit the app or enter your Mac password.")
            Text("When checking, the update service receives your IP address and standard connection details. The request user-agent includes Ghost Surfer and Sparkle version information; anonymous system profiling is disabled. Your browsing history, bookmarks, and page contents are not included.")
            HStack(spacing: 5) {
                Text("Review the")
                Link("Privacy Policy", destination: URL(string: "https://ghost-surfer-browser.web.app/privacy.html")!)
                Text("and")
                Link("Terms", destination: URL(string: "https://ghost-surfer-browser.web.app/terms.html")!)
                Text("before choosing.")
            }
            .font(.callout)
            HStack {
                Button("Not Now", action: decline).keyboardShortcut(.cancelAction)
                Spacer()
                Button("Agree and Enable", action: enable).keyboardShortcut(.defaultAction)
                    .buttonStyle(.borderedProminent)
            }
        }
        .padding(24)
        .frame(width: 470)
    }
}
