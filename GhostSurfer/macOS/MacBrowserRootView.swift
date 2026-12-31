import SwiftUI

private enum MacPalette {
    static let background = Color(red: 0.035, green: 0.055, blue: 0.085)
    static let sidebar = Color(red: 0.06, green: 0.085, blue: 0.12)
    static let panel = Color(red: 0.08, green: 0.115, blue: 0.16)
    static let cyan = Color(red: 0.22, green: 0.68, blue: 0.91)
    static let mint = Color(red: 0.39, green: 0.9, blue: 0.75)
    static let muted = Color(red: 0.56, green: 0.64, blue: 0.72)
}

struct MacBrowserRootView: View {
    @Environment(BrowserStore.self) private var browser
    @FocusState private var addressFocused: Bool
    @FocusState private var findFocused: Bool
    @State private var showingControls = false
    @State private var confirmsClear = false
    @State private var confirmsClearSite = false
    @State private var addingBookmarkFolder = false
    @State private var newBookmarkFolder = ""
    @State private var customStartupURL = ""
    @State private var startupSelection: StartupPageMode = .home
    @State private var tabFilter = ""
    @State private var libraryFilter = ""
    @State private var findQuery = ""
    @State private var showingFind = false
    @State private var findMessage = ""
    @State private var findRequestToken = UUID()
    @State private var readerText = ""
    @State private var readerTitle = "Reader"
    @State private var showingReader = false
    @State private var showingDownloads = false
    @State private var showingProfiles = false
    @State private var downloadCenter = MacDownloadCenter()

    var body: some View {
        VStack(spacing: 0) {
            toolbar
            if showingFind { findBar }
            Divider().overlay(.white.opacity(0.08))
            HStack(spacing: 0) {
                tabSidebar
                Divider().overlay(.white.opacity(0.08))
                pageArea
                if showingControls {
                    Divider().overlay(.white.opacity(0.08))
                    ghostControlSidebar
                }
            }
        }
        .background(MacPalette.background)
        .foregroundStyle(.white)
        .alert("Clear browsing data?", isPresented: $confirmsClear) {
            Button("Clear Data", role: .destructive) { browser.clearBrowsingData() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Cookies, cached files, and history will be removed. Bookmarks will stay saved.")
        }
        .alert("Clear data for this site?", isPresented: $confirmsClearSite) {
            Button("Clear Site Data", role: .destructive) {
                if let host = currentHost { browser.clearCurrentSiteData(host: host) }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This removes cookies, cached site data, and history for \(currentHost ?? "this site"). Bookmarks stay saved.")
        }
        .alert("New Bookmark Folder", isPresented: $addingBookmarkFolder) {
            TextField("Folder name", text: $newBookmarkFolder)
            Button("Create & Save") {
                browser.addBookmarkFolder(newBookmarkFolder)
                browser.saveCurrentPage(in: newBookmarkFolder)
                newBookmarkFolder = ""
            }
            .disabled(newBookmarkFolder.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button("Cancel", role: .cancel) { newBookmarkFolder = "" }
        }
        .onChange(of: browser.addressFocusRequest) { _, _ in addressFocused = true }
        .onChange(of: browser.profileManagerRequest) { _, _ in showingProfiles = true }
        .onChange(of: browser.findBarRequest) { _, _ in showingFind = true }
        .onChange(of: browser.readerRequest) { _, _ in openReader() }
        .onChange(of: browser.ghostControlRequest) { _, _ in showingControls = true }
        .onChange(of: browser.downloadsRequest) { _, _ in showingDownloads = true }
        .onChange(of: showingFind) { _, isShowing in if isShowing { findFocused = true } }
        .onChange(of: browser.currentTab?.id) { _, _ in
            if showingFind && !findQuery.isEmpty { findInPage() }
        }
        .onChange(of: browser.currentTab?.displayedURL) { _, _ in
            if showingFind && !findQuery.isEmpty { findInPage() }
        }
        .onAppear {
            customStartupURL = browser.customStartupURL
            startupSelection = browser.startupPageMode
        }
        .sheet(isPresented: $showingReader) {
            ReaderSheet(title: readerTitle, text: readerText)
                .preferredColorScheme(.light)
        }
        .sheet(isPresented: $showingProfiles) { MacProfileManagerSheet() }
    }

    private var toolbar: some View {
        HStack(spacing: 10) {
            Button { browser.currentTab?.webView.goBack() } label: {
                Image(systemName: "chevron.backward").frame(width: 28, height: 30)
            }
            .disabled(browser.currentTab?.canGoBack != true)
            .help("Back")
            .keyboardShortcut("[", modifiers: .command)

            Button { browser.currentTab?.webView.goForward() } label: {
                Image(systemName: "chevron.forward").frame(width: 28, height: 30)
            }
            .disabled(browser.currentTab?.canGoForward != true)
            .help("Forward")
            .keyboardShortcut("]", modifiers: .command)

            Button {
                if browser.currentTab?.isLoading == true { browser.currentTab?.webView.stopLoading() }
                else { browser.currentTab?.webView.reload() }
            } label: {
                Image(systemName: browser.currentTab?.isLoading == true ? "xmark" : "arrow.clockwise")
                    .frame(width: 28, height: 30)
            }
            .help(browser.currentTab?.isLoading == true ? "Stop loading" : "Reload")

            HStack(spacing: 9) {
                Image(systemName: addressIcon).foregroundStyle(addressColor)
                TextField("Search or enter a web address", text: Binding(
                    get: { browser.addressText }, set: { browser.addressText = $0 }
                ))
                .textFieldStyle(.plain)
                .focused($addressFocused)
                .onSubmit { browser.submitAddress(); addressFocused = false }
                .accessibilityLabel("Search or enter a web address")
                if !browser.addressText.isEmpty {
                    Button { browser.addressText = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(MacPalette.muted) }
                        .buttonStyle(.plain).help("Clear address")
                }
            }
            .padding(.horizontal, 11).frame(height: 34)
            .background(MacPalette.panel, in: RoundedRectangle(cornerRadius: 9))
            .overlay(RoundedRectangle(cornerRadius: 9).stroke(.white.opacity(0.09), lineWidth: 1))
            .frame(maxWidth: 720)

            Menu {
                Button("Unfiled") { browser.saveCurrentPage() }
                ForEach(browser.bookmarkFolders, id: \.self) { folder in
                    Button(folder) { browser.saveCurrentPage(in: folder) }
                }
                Divider()
                Button("New Folder…") { addingBookmarkFolder = true }
            } label: { Image(systemName: "bookmark").frame(width: 30, height: 30) }
                .help("Bookmark this page")
                .keyboardShortcut("d", modifiers: .command)

            Button { showingFind.toggle() } label: { Image(systemName: "text.magnifyingglass").frame(width: 30, height: 30) }
                .help("Find on page")
                .keyboardShortcut("f", modifiers: .command)

            Button { openReader() } label: { Image(systemName: "text.page").frame(width: 30, height: 30) }
                .help("Reader mode")
                .disabled(browser.currentTab?.displayedURL.isEmpty != false)

            Button { showingProfiles = true } label: {
                Label(browser.activeProfileName, systemImage: "person.crop.circle")
                    .font(.caption.weight(.semibold)).lineLimit(1)
            }
            .buttonStyle(.plain).foregroundStyle(MacPalette.cyan)
            .help("Manage local profiles")

            if browser.currentTab?.isPrivate == true {
                Label("Private", systemImage: "eye.slash.fill")
                    .font(.caption.weight(.semibold)).foregroundStyle(MacPalette.mint)
                    .padding(.horizontal, 9).padding(.vertical, 6)
                    .background(MacPalette.mint.opacity(0.12), in: Capsule())
            }

            Button { showingControls.toggle() } label: {
                Image(systemName: "shield.lefthalf.filled").foregroundStyle(MacPalette.mint)
                    .frame(width: 32, height: 30)
            }
            .help("Ghost Control")
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(MacPalette.background)
    }

    private var addressIcon: String {
        guard let url = URL(string: browser.currentTab?.displayedURL ?? "") else { return "magnifyingglass" }
        return url.scheme == "https" ? "lock.fill" : "exclamationmark.triangle.fill"
    }

    private var addressColor: Color { addressIcon == "lock.fill" ? MacPalette.mint : MacPalette.muted }
    private var currentHost: String? { URL(string: browser.currentTab?.displayedURL ?? "")?.host }

    private var findBar: some View {
        HStack(spacing: 10) {
            TextField("Find in page", text: $findQuery)
                .textFieldStyle(.roundedBorder)
                .frame(maxWidth: 340)
                .focused($findFocused)
                .onSubmit { findInPage() }
            Button("Previous") { findInPage(backwards: true) }
            Button("Next") { findInPage() }
            Text(findMessage).font(.caption).foregroundStyle(MacPalette.muted)
            Spacer()
            Button {
                browser.currentTab?.webView.evaluateJavaScript("window.getSelection()?.removeAllRanges()")
                findRequestToken = UUID()
                showingFind = false
                findQuery = ""
                findMessage = ""
            } label: { Image(systemName: "xmark") }
                .buttonStyle(.plain).help("Close Find")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .background(MacPalette.panel)
    }

    private func findInPage(backwards: Bool = false) {
        guard let webView = browser.currentTab?.webView else { return }
        let requestToken = UUID()
        findRequestToken = requestToken
        guard !findQuery.isEmpty,
              let data = try? JSONSerialization.data(withJSONObject: [findQuery]),
              let json = String(data: data, encoding: .utf8) else {
            findMessage = ""
            webView.evaluateJavaScript("window.getSelection()?.removeAllRanges()")
            return
        }
        let quotedQuery = String(json.dropFirst().dropLast())
        let direction = backwards ? "true" : "false"
        let script = "(function(){const q=\(quotedQuery);const t=document.body.innerText.toLocaleLowerCase();let n=0,p=0;while(q&&((p=t.indexOf(q.toLocaleLowerCase(),p))!==-1)){n++;p+=q.length;}return {found:window.find(q,false,\(direction),true,false,true,false),count:n};})()"
        webView.evaluateJavaScript(script) { result, _ in
            guard findRequestToken == requestToken else { return }
            let response = result as? [String: Any]
            if response?["found"] as? Bool == true {
                let count = response?["count"] as? Int ?? 1
                findMessage = "\(count) match\(count == 1 ? "" : "es")"
            } else {
                findMessage = "No match"
            }
        }
    }

    private func openReader() {
        guard let webView = browser.currentTab?.webView else { return }
        let script = "(function(){const e=document.querySelector('article')||document.querySelector('main')||document.body;return {title:document.title,text:e.innerText||''};})()"
        webView.evaluateJavaScript(script) { result, _ in
            guard let page = result as? [String: Any], let text = page["text"] as? String, !text.isEmpty else {
                browser.lastError = "This page does not have readable text."
                return
            }
            readerTitle = page["title"] as? String ?? "Reader"
            readerText = text
            showingReader = true
        }
    }

    private var tabSidebar: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(spacing: 9) {
                    Image(systemName: "water.waves").foregroundStyle(MacPalette.cyan)
                    Text("GHOST SURFER").font(.caption.weight(.heavy)).tracking(1.1)
                    Spacer()
                }
                .padding(.horizontal, 11).padding(.top, 15)

                VStack(alignment: .leading, spacing: 6) {
                    sectionHeader("TABS")
                    TextField("Search tabs", text: $tabFilter)
                        .textFieldStyle(.roundedBorder)
                        .padding(.horizontal, 8)
                    ForEach(filteredTabs) { tab in
                        HStack(spacing: 2) {
                            Button { browser.selectTab(tab.id) } label: {
                                HStack(spacing: 9) {
                                    Image(systemName: tab.isPrivate ? "eye.slash" : "globe")
                                        .foregroundStyle(tab.isPrivate ? MacPalette.mint : MacPalette.muted)
                                    Text(tab.title).lineLimit(1)
                                    Spacer(minLength: 0)
                                }
                                .font(.system(size: 12, weight: tab.id == browser.selectedTabID ? .semibold : .regular))
                                .padding(.horizontal, 10).frame(height: 32)
                                .background(tab.id == browser.selectedTabID ? MacPalette.cyan.opacity(0.15) : .clear,
                                            in: RoundedRectangle(cornerRadius: 7))
                            }
                            .buttonStyle(.plain)
                            .help(tab.displayedURL.isEmpty ? "New tab" : tab.displayedURL)
                            Button { browser.closeTab(tab.id) } label: {
                                Image(systemName: "xmark").font(.system(size: 9, weight: .bold))
                                    .frame(width: 25, height: 26).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain).foregroundStyle(MacPalette.muted)
                            .help("Close tab")
                        }
                        .contextMenu {
                            Button("Duplicate Tab") { browser.selectTab(tab.id); browser.duplicateCurrentTab() }
                            Button("Close Tab") { browser.closeTab(tab.id) }
                        }
                    }
                    Button { browser.createTab() } label: {
                        Label("New Tab", systemImage: "plus").font(.system(size: 12))
                            .foregroundStyle(MacPalette.muted).padding(.horizontal, 10).frame(height: 30)
                    }
                    .buttonStyle(.plain)
                    Button("Reopen Closed Tab") { browser.reopenClosedTab() }
                        .font(.system(size: 11)).buttonStyle(.plain).foregroundStyle(MacPalette.cyan)
                }

                VStack(alignment: .leading, spacing: 6) {
                    sectionHeader("BOOKMARKS")
                    TextField("Search bookmarks and history", text: $libraryFilter)
                        .textFieldStyle(.roundedBorder)
                        .padding(.horizontal, 8)
                    if browser.bookmarks.isEmpty {
                        Text("Saved pages appear here.").font(.caption).foregroundStyle(MacPalette.muted).padding(.horizontal, 10)
                    } else if filteredBookmarks.isEmpty {
                        Text("No matching bookmarks.").font(.caption).foregroundStyle(MacPalette.muted).padding(.horizontal, 10)
                    } else {
                        ForEach(filteredBookmarks.filter { $0.folder == nil }) { page in
                            Button { browser.navigate(page.url) } label: { libraryRow(page, icon: "bookmark") }
                                .buttonStyle(.plain)
                                .contextMenu {
                                    ForEach(browser.bookmarkFolders, id: \.self) { destination in
                                        Button("Move to \(destination)") { browser.moveBookmark(page, toFolder: destination) }
                                    }
                                    if !browser.bookmarkFolders.isEmpty { Divider() }
                                    Button("Remove Bookmark", role: .destructive) { browser.removeBookmark(page) }
                                }
                        }
                        ForEach(browser.bookmarkFolders.filter { folder in
                            filteredBookmarks.contains { $0.folder == folder }
                        }, id: \.self) { folder in
                            Text(folder.uppercased()).font(.system(size: 9, weight: .bold)).tracking(0.8)
                                .foregroundStyle(MacPalette.cyan).padding(.horizontal, 10).padding(.top, 5)
                            ForEach(filteredBookmarks.filter { $0.folder == folder }) { page in
                                Button { browser.navigate(page.url) } label: { libraryRow(page, icon: "bookmark.fill") }
                                    .buttonStyle(.plain)
                                    .contextMenu {
                                        Button("Move to Unfiled") { browser.moveBookmark(page, toFolder: nil) }
                                        ForEach(browser.bookmarkFolders.filter { $0 != folder }, id: \.self) { destination in
                                            Button("Move to \(destination)") { browser.moveBookmark(page, toFolder: destination) }
                                        }
                                    }
                            }
                        }
                    }
                }

                VStack(alignment: .leading, spacing: 6) {
                    sectionHeader("RECENT HISTORY")
                    if browser.history.isEmpty {
                        Text("Regular browsing appears here.").font(.caption).foregroundStyle(MacPalette.muted).padding(.horizontal, 10)
                    } else if filteredHistory.isEmpty {
                        Text("No matching history.").font(.caption).foregroundStyle(MacPalette.muted).padding(.horizontal, 10)
                    } else {
                        ForEach(filteredHistory) { page in
                            Button { browser.navigate(page.url) } label: { libraryRow(page, icon: "clock") }
                                .buttonStyle(.plain)
                                .contextMenu {
                                    Button("Remove from History", role: .destructive) { browser.removeHistoryEntry(page) }
                                }
                        }
                    }
                }
            }
            .padding(.horizontal, 10).padding(.bottom, 18)
        }
        .frame(width: 245)
        .background(MacPalette.sidebar)
    }

    private func sectionHeader(_ title: String) -> some View {
        Text(title).font(.system(size: 10, weight: .bold)).tracking(1).foregroundStyle(MacPalette.muted)
            .padding(.horizontal, 10).padding(.top, 4)
    }

    private func libraryRow(_ page: SavedPage, icon: String) -> some View {
        HStack(spacing: 9) {
            Image(systemName: icon).foregroundStyle(MacPalette.muted).frame(width: 14)
            VStack(alignment: .leading, spacing: 2) {
                Text(page.title).lineLimit(1).foregroundStyle(.white)
                Text(page.url).lineLimit(1).font(.system(size: 10)).foregroundStyle(MacPalette.muted)
            }
            Spacer(minLength: 0)
        }
        .font(.system(size: 11)).padding(.horizontal, 10).padding(.vertical, 5)
        .contentShape(Rectangle())
    }

    private var filteredTabs: [BrowserTab] {
        guard !tabFilter.isEmpty else { return browser.tabs }
        return browser.tabs.filter {
            $0.title.localizedCaseInsensitiveContains(tabFilter) || $0.displayedURL.localizedCaseInsensitiveContains(tabFilter)
        }
    }

    private var filteredBookmarks: [SavedPage] {
        guard !libraryFilter.isEmpty else { return browser.bookmarks }
        return browser.bookmarks.filter {
            $0.title.localizedCaseInsensitiveContains(libraryFilter) ||
                $0.url.localizedCaseInsensitiveContains(libraryFilter) ||
                ($0.folder?.localizedCaseInsensitiveContains(libraryFilter) ?? false)
        }
    }

    private var filteredHistory: [SavedPage] {
        guard !libraryFilter.isEmpty else { return browser.history }
        return browser.history.filter {
            $0.title.localizedCaseInsensitiveContains(libraryFilter) || $0.url.localizedCaseInsensitiveContains(libraryFilter)
        }
    }

    private var pageArea: some View {
        VStack(spacing: 0) {
            if let message = browser.lastError {
                HStack(spacing: 8) {
                    Image(systemName: "info.circle.fill")
                    Text(message).lineLimit(1)
                    Spacer()
                    Button { browser.lastError = nil } label: { Image(systemName: "xmark") }
                        .buttonStyle(.plain).help("Dismiss message")
                }
                .font(.caption).padding(.horizontal, 14).padding(.vertical, 8)
                .background(MacPalette.panel)
            }
            if let tab = browser.currentTab {
                if tab.displayedURL.isEmpty && !tab.isLoading {
                    homePage
                } else {
                    MacWebBrowserView(tab: tab, downloadCenter: downloadCenter)
                        .environment(browser)
                        .background(.white).frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            HStack {
                if let tab = browser.currentTab, tab.isLoading {
                    ProgressView(value: tab.progress).frame(maxWidth: 180)
                    Text("Loading").font(.caption).foregroundStyle(MacPalette.muted)
                } else {
                    Label("WebKit privacy protections active", systemImage: "shield.lefthalf.filled")
                        .font(.caption).foregroundStyle(MacPalette.muted)
                }
                Spacer()
                Text("\(browser.tabs.count) tab\(browser.tabs.count == 1 ? "" : "s")")
                    .font(.caption).foregroundStyle(MacPalette.muted)
            }
            .padding(.horizontal, 13).padding(.vertical, 7)
            .background(MacPalette.background)
            if showingDownloads || !downloadCenter.records.isEmpty { downloadsShelf }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var downloadsShelf: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("DOWNLOADS").font(.system(size: 10, weight: .bold)).tracking(1).foregroundStyle(MacPalette.muted)
                Spacer()
                Button("Clear finished") { downloadCenter.clearFinished() }
                    .buttonStyle(.plain).font(.caption)
                    .disabled(!downloadCenter.records.contains(where: \.finished))
                Button { showingDownloads = false } label: { Image(systemName: "xmark") }
                    .buttonStyle(.plain).help("Hide downloads")
            }
            if downloadCenter.records.isEmpty {
                Text("No downloads in this session.")
                    .font(.caption).foregroundStyle(MacPalette.muted)
            }
            ForEach(downloadCenter.records.suffix(4)) { item in
                HStack(spacing: 8) {
                    Image(systemName: item.succeeded ? "checkmark.circle.fill" : item.finished ? "exclamationmark.circle.fill" : "arrow.down.circle")
                        .foregroundStyle(item.succeeded ? MacPalette.mint : item.finished ? .orange : MacPalette.cyan)
                    Text(item.name).lineLimit(1)
                    Spacer()
                    if item.finished {
                        Text(item.status).font(.caption).foregroundStyle(MacPalette.muted)
                    } else {
                        ProgressView(value: item.progress).frame(width: 100)
                        Text("\(Int(item.progress * 100))%").font(.caption).foregroundStyle(MacPalette.muted)
                    }
                    if item.succeeded, let url = item.fileURL {
                        Button("Open") { NSWorkspace.shared.open(url) }
                            .buttonStyle(.plain).font(.caption)
                        Button("Show") { NSWorkspace.shared.activateFileViewerSelecting([url]) }
                            .buttonStyle(.plain).font(.caption)
                    }
                }
                .font(.caption)
            }
        }
        .padding(11).background(MacPalette.panel)
    }

    private var homePage: some View {
        VStack(alignment: .leading, spacing: 18) {
            Spacer()
            Image(systemName: "water.waves").font(.system(size: 43)).foregroundStyle(MacPalette.cyan)
            Text("Find your quiet corner.")
                .font(.system(size: 34, weight: .bold, design: .rounded))
            Text("Search with Startpage, or type an address above.")
                .font(.title3).foregroundStyle(MacPalette.muted)
            Button { browser.navigate("https://www.startpage.com/") } label: {
                Label("Search with Startpage", systemImage: "magnifyingglass")
                    .font(.headline).padding(.horizontal, 16).padding(.vertical, 11)
                    .background(MacPalette.panel, in: RoundedRectangle(cornerRadius: 9))
            }
            .buttonStyle(.plain)
            Button { browser.togglePrivateMode() } label: {
                Label("Open a private tab", systemImage: "eye.slash")
                    .font(.subheadline).foregroundStyle(MacPalette.mint)
            }
            .buttonStyle(.plain)
            Spacer()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(.leading, 70)
        .background(MacPalette.background)
    }

    private var ghostControlSidebar: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
            HStack {
                Label("GHOST CONTROL", systemImage: "shield.lefthalf.filled")
                    .font(.caption.weight(.bold)).tracking(0.7).foregroundStyle(MacPalette.mint)
                Spacer()
                Button { showingControls = false } label: { Image(systemName: "xmark") }
                    .buttonStyle(.plain).foregroundStyle(MacPalette.muted).help("Close controls")
            }
            Button { showingProfiles = true } label: {
                Label("Profile: \(browser.activeProfileName)", systemImage: "person.crop.circle.fill")
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.plain).foregroundStyle(MacPalette.cyan)
            controlCard(title: "Tracker blocking", detail: "Known advertising and analytics hosts are blocked by WebKit content rules.", icon: "hand.raised.fill")
            controlCard(title: "HTTPS upgrades", detail: "Top-level HTTP links are upgraded to HTTPS when possible.", icon: "lock.fill")
            controlCard(title: "Cookie controls", detail: "WebKit manages cookie storage and tracking prevention. iOS and macOS do not expose the desktop app's per-site cookie interception.", icon: "circle.grid.2x2.fill")
            if let host = currentHost {
                controlCard(title: "This site", detail: "WebKit tracking protections, Ghost Surfer's known tracker blocklist, and HTTPS upgrades are active for \(host). Site data stays in WebKit's local store.", icon: "globe")
                Menu {
                    ForEach([0.8, 0.9, 1.0, 1.1, 1.25, 1.5], id: \.self) { factor in
                        Button("\(Int(factor * 100))%") {
                            browser.setZoomLevel(factor, for: browser.currentTab?.displayedURL ?? "")
                        }
                    }
                } label: {
                    Label("Site zoom: \(Int(browser.zoomLevel(for: browser.currentTab?.displayedURL ?? "") * 100))%", systemImage: "text.magnifyingglass")
                }
                if browser.currentTab?.isPrivate == true {
                    Text("Private tab site data is temporary and cleared when the tab closes.")
                        .font(.caption2).foregroundStyle(MacPalette.muted)
                } else {
                    Button(role: .destructive) { confirmsClearSite = true } label: {
                        Label("Clear data for \(host)", systemImage: "trash")
                    }
                    .buttonStyle(.plain)
                }
            }
            Divider().overlay(.white.opacity(0.08))
            VStack(alignment: .leading, spacing: 8) {
                Text("STARTUP PAGE").font(.system(size: 10, weight: .bold)).tracking(1).foregroundStyle(MacPalette.muted)
                Picker("Startup page", selection: Binding(
                    get: { startupSelection },
                    set: { mode in
                        startupSelection = mode
                        if mode != .custom { browser.setStartupPageMode(mode) }
                    }
                )) {
                    ForEach(StartupPageMode.allCases) { mode in Text(mode.rawValue).tag(mode) }
                }
                if startupSelection == .custom {
                    TextField("https://example.com", text: $customStartupURL)
                        .textFieldStyle(.roundedBorder)
                        .onSubmit {
                            if browser.setCustomStartupURL(customStartupURL) { startupSelection = .custom }
                        }
                    Button("Save Custom Address") {
                        if browser.setCustomStartupURL(customStartupURL) { startupSelection = .custom }
                    }
                    .buttonStyle(.plain)
                }
                Text("Session restore saves regular tabs only. Private tabs are never restored.")
                    .font(.caption2).foregroundStyle(MacPalette.muted)
            }
            Divider().overlay(.white.opacity(0.08))
            Button { browser.togglePrivateMode() } label: {
                Label(browser.currentTab?.isPrivate == true ? "Open a regular tab" : "Open a private tab",
                      systemImage: browser.currentTab?.isPrivate == true ? "safari" : "eye.slash")
                    .font(.subheadline.weight(.semibold))
            }
            .buttonStyle(.plain).foregroundStyle(MacPalette.cyan)
            Text("Private tabs use a temporary WebKit data store and do not save history. Network operators and websites may still observe activity.")
                .font(.caption).foregroundStyle(MacPalette.muted).fixedSize(horizontal: false, vertical: true)
            Button(role: .destructive) { confirmsClear = true } label: {
                Label("Clear cookies, cache, history", systemImage: "trash")
            }
            .buttonStyle(.plain)
            Text("The desktop app's optional local Tor routing is not included in this native Mac build.")
                .font(.caption2).foregroundStyle(MacPalette.muted).fixedSize(horizontal: false, vertical: true)
        }
            .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(width: 290)
        .frame(maxHeight: .infinity)
        .background(MacPalette.sidebar)
    }

    private func controlCard(title: String, detail: String, icon: String) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Label(title, systemImage: icon).font(.subheadline.weight(.semibold))
            Text(detail).font(.caption).foregroundStyle(MacPalette.muted).fixedSize(horizontal: false, vertical: true)
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .background(MacPalette.panel, in: RoundedRectangle(cornerRadius: 10))
    }
}

private struct MacProfileManagerSheet: View {
    @Environment(BrowserStore.self) private var browser
    @Environment(\.dismiss) private var dismiss
    @State private var selectedProfileID = BrowserProfile.defaultProfile.id
    @State private var profileName = ""
    @State private var editingProfileID: String?
    @State private var pendingDelete: BrowserProfile?
    @State private var showingDeleteConfirmation = false
    @State private var pendingProfileID: String?
    @State private var showingSwitchConfirmation = false
    @State private var archivePassphrase = ""
    @State private var exportDocument: ProfileArchiveDocument?
    @State private var showingExporter = false
    @State private var showingImporter = false
    @State private var importData: Data?
    @State private var importPassphrase = ""
    @State private var importedProfileName = "Imported Profile"
    @State private var archiveError: String?

    private var selectedProfile: BrowserProfile {
        browser.profiles.first { $0.id == selectedProfileID } ?? .defaultProfile
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Active profile") {
                    Picker("Profile", selection: $selectedProfileID) {
                        ForEach(browser.profiles) { profile in
                            Text(profile.name).tag(profile.id)
                        }
                    }
                    .onChange(of: selectedProfileID) { _, id in
                        guard id != browser.activeProfileID else { return }
                        if browser.tabs.contains(where: \.isPrivate) {
                            pendingProfileID = id
                            selectedProfileID = browser.activeProfileID
                            showingSwitchConfirmation = true
                        } else {
                            _ = browser.switchProfile(to: id)
                        }
                    }
                    .confirmationDialog("Switch profile and close private tabs?", isPresented: $showingSwitchConfirmation, titleVisibility: .visible) {
                        Button("Switch Profile", role: .destructive) {
                            if let pendingProfileID {
                                _ = browser.switchProfile(to: pendingProfileID)
                                selectedProfileID = pendingProfileID
                            }
                            pendingProfileID = nil
                        }
                        Button("Cancel", role: .cancel) { pendingProfileID = nil }
                    } message: {
                        Text("Regular tabs will stay in the old profile's saved session list and reopen if Restore last session is selected. Private tabs will close and their temporary website data will be discarded.")
                    }
                    Text("Each profile keeps separate bookmarks, history, settings, and website data on this Mac.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Section("Manage profiles") {
                    if editingProfileID == nil {
                        Button("Create Profile…") {
                            editingProfileID = ""
                            profileName = ""
                        }
                        Button("Rename Selected Profile…") {
                            editingProfileID = selectedProfile.id
                            profileName = selectedProfile.name
                        }
                        Button("Delete Selected Profile…", role: .destructive) {
                            pendingDelete = selectedProfile
                            showingDeleteConfirmation = true
                        }
                        .disabled(selectedProfile.id == BrowserProfile.defaultProfile.id || selectedProfile.id == browser.activeProfileID)
                        if selectedProfile.id == browser.activeProfileID && selectedProfile.id != BrowserProfile.defaultProfile.id {
                            Text("Switch to another profile before deleting this one.")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        if selectedProfile.id == BrowserProfile.defaultProfile.id {
                            Text("The Default profile cannot be deleted.")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    } else {
                        TextField("Profile name", text: $profileName)
                        HStack {
                            Button("Save") {
                                if editingProfileID?.isEmpty == true {
                                    if browser.createProfile(named: profileName), let created = browser.profiles.first(where: { $0.name.caseInsensitiveCompare(profileName.trimmingCharacters(in: .whitespacesAndNewlines)) == .orderedSame }) {
                                        selectedProfileID = created.id
                                    }
                                } else if let editingProfileID {
                                    _ = browser.renameProfile(editingProfileID, to: profileName)
                                }
                                editingProfileID = nil
                            }
                            .disabled(profileName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                            Button("Cancel") { editingProfileID = nil }
                        }
                        Text("Names must be unique and 1 to 40 characters.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    SecureField("Archive passphrase (12+ characters)", text: $archivePassphrase)
                    Button("Export Selected Profile…") {
                        do {
                            exportDocument = ProfileArchiveDocument(data: try browser.exportProfileArchive(selectedProfile.id, passphrase: archivePassphrase))
                            showingExporter = true
                        } catch { archiveError = error.localizedDescription }
                    }
                    .disabled(archivePassphrase.count < 12)
                    Button("Import Profile Archive…") { showingImporter = true }
                    Text("Archives are encrypted. They include bookmarks, history, settings, and saved regular-tab URLs. Cookies and website storage are excluded. Import always creates a new profile.")
                        .font(.caption).foregroundStyle(.secondary)
                    if let importData {
                        SecureField("Archive passphrase", text: $importPassphrase)
                        TextField("New profile name", text: $importedProfileName)
                        Button("Decrypt and Create Profile") {
                            do {
                                _ = try browser.importProfileArchive(importData, passphrase: importPassphrase, named: importedProfileName)
                                self.importData = nil
                                importPassphrase = ""
                                archiveError = nil
                                selectedProfileID = browser.activeProfileID
                            } catch { archiveError = error.localizedDescription }
                        }
                        .disabled(importPassphrase.isEmpty || importedProfileName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        Button("Cancel Import") { self.importData = nil; importPassphrase = "" }
                    }
                    if let archiveError {
                        Text(archiveError).font(.caption).foregroundStyle(.red)
                    }
                }
                if let message = browser.lastError {
                    Section { Text(message).font(.caption).foregroundStyle(.secondary) }
                }
            }
            .formStyle(.grouped)
            .frame(minWidth: 430, minHeight: 330)
            .navigationTitle("Local Profiles")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .onAppear { selectedProfileID = browser.activeProfileID }
            .confirmationDialog("Delete this profile and its saved website data?", isPresented: $showingDeleteConfirmation, titleVisibility: .visible, presenting: pendingDelete) { profile in
                Button("Delete \(profile.name)", role: .destructive) {
                    browser.deleteProfile(profile.id) { _ in selectedProfileID = browser.activeProfileID }
                }
                Button("Cancel", role: .cancel) { pendingDelete = nil }
            } message: { profile in
                Text("Bookmarks, history, settings, and cookies for \(profile.name) will be removed from this Mac. The Default profile stays available.")
            }
            .fileExporter(isPresented: $showingExporter, document: exportDocument, contentType: .data, defaultFilename: "Ghost-Surfer-Profile.gsp") { result in
                if case .failure(let error) = result { archiveError = error.localizedDescription }
                exportDocument = nil
                archivePassphrase = ""
            }
            .fileImporter(isPresented: $showingImporter, allowedContentTypes: [.data], allowsMultipleSelection: false) { result in
                do {
                    guard let url = try result.get().first else { return }
                    let hasAccess = url.startAccessingSecurityScopedResource()
                    defer { if hasAccess { url.stopAccessingSecurityScopedResource() } }
                    guard let fileSize = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize else { throw ProfileArchiveError.invalidArchive }
                    guard fileSize <= 20 * 1024 * 1024 else { throw ProfileArchiveError.archiveTooLarge }
                    importData = try Data(contentsOf: url)
                    importPassphrase = ""
                    importedProfileName = "\(selectedProfile.name) Copy"
                    archiveError = nil
                } catch { archiveError = error.localizedDescription }
            }
        }
        .tint(MacPalette.cyan)
        .preferredColorScheme(.dark)
    }
}

private struct ReaderSheet: View {
    let title: String
    let text: String

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(title).font(.title2.bold()).lineLimit(1)
                Spacer()
            }
            .padding(.horizontal, 24).padding(.vertical, 18)
            Divider()
            ScrollView {
                Text(text)
                    .font(.system(size: 17, design: .serif))
                    .lineSpacing(6)
                    .frame(maxWidth: 680, alignment: .leading)
                    .frame(maxWidth: .infinity)
                    .padding(32)
                    .textSelection(.enabled)
            }
        }
        .frame(minWidth: 600, minHeight: 500)
        .foregroundStyle(.black)
        .background(.white)
    }
}

struct MacDownloadRecord: Identifiable {
    let id: UUID
    var name: String
    var status: String
    var fileURL: URL?
    var finished: Bool
    var progress: Double = 0

    var succeeded: Bool { finished && status == "Finished" }
}
