import SwiftUI

private enum SurferPalette {
    static let background = Color(red: 0.035, green: 0.055, blue: 0.085)
    static let panel = Color(red: 0.075, green: 0.105, blue: 0.15)
    static let raised = Color(red: 0.105, green: 0.14, blue: 0.19)
    static let cyan = Color(red: 0.22, green: 0.68, blue: 0.91)
    static let mint = Color(red: 0.39, green: 0.9, blue: 0.75)
    static let muted = Color(red: 0.56, green: 0.64, blue: 0.72)
}

struct BrowserRootView: View {
    @Environment(BrowserStore.self) private var browser
    @FocusState private var addressFocused: Bool
    @State private var showingTabs = false

    var body: some View {
        VStack(spacing: 0) {
            header
            addressBar
            if let message = browser.lastError {
                HStack(spacing: 8) {
                    Image(systemName: "info.circle.fill")
                    Text(message).lineLimit(2)
                    Spacer(minLength: 0)
                    Button { browser.lastError = nil } label: { Image(systemName: "xmark") }
                        .accessibilityLabel("Dismiss message")
                }
                .font(.footnote)
                .foregroundStyle(.white.opacity(0.9))
                .padding(.horizontal, 14).padding(.vertical, 9)
                .background(SurferPalette.raised)
            }
            if let tab = browser.currentTab {
                if tab.displayedURL.isEmpty && !tab.isLoading {
                    homePage
                } else {
                    WebBrowserView(tab: tab)
                        .environment(browser)
                        .background(.white)
                        .accessibilityLabel("Web page")
                }
            }
            bottomBar
        }
        .background(SurferPalette.background.ignoresSafeArea())
        .preferredColorScheme(.dark)
        .sheet(isPresented: Bindable(browser).showingGhostControl) { GhostControlSheet() }
        .sheet(isPresented: Bindable(browser).showingLibrary) { LibrarySheet() }
        .sheet(isPresented: $showingTabs) { TabSwitcherSheet() }
    }

    private var header: some View {
        HStack(spacing: 10) {
            ZStack {
                Circle().fill(SurferPalette.cyan.opacity(0.15)).frame(width: 36, height: 36)
                Image(systemName: "water.waves").font(.system(size: 17, weight: .semibold)).foregroundStyle(SurferPalette.cyan)
            }
            VStack(alignment: .leading, spacing: 0) {
                Text("GHOST SURFER").font(.system(size: 13, weight: .heavy, design: .rounded)).tracking(1.3)
                Text("Browse with more control").font(.system(size: 11)).foregroundStyle(SurferPalette.muted)
            }
            Spacer()
            Button { browser.showingGhostControl = true } label: {
                Label(browser.activeProfileName, systemImage: "person.crop.circle")
                    .font(.caption.weight(.semibold)).foregroundStyle(SurferPalette.cyan)
                    .lineLimit(1).frame(maxWidth: 112)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Active profile: \(browser.activeProfileName). Open profile controls.")
            if browser.isPrivateMode {
                Label("Private", systemImage: "eye.slash.fill")
                    .font(.caption.weight(.semibold)).foregroundStyle(SurferPalette.mint)
                    .padding(.horizontal, 10).padding(.vertical, 7)
                    .background(SurferPalette.mint.opacity(0.12), in: Capsule())
            }
            Button { browser.showingGhostControl = true } label: {
                Image(systemName: "shield.lefthalf.filled")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(SurferPalette.mint)
                    .frame(width: 40, height: 40)
                    .background(SurferPalette.panel, in: Circle())
            }
            .accessibilityLabel("Open Ghost Control privacy settings")
        }
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 12)
    }

    private var addressBar: some View {
        HStack(spacing: 10) {
            Image(systemName: addressIcon)
                .foregroundStyle(addressColor).frame(width: 18)
                .accessibilityHidden(true)
            TextField("Search privately or enter address", text: Binding(
                get: { browser.addressText }, set: { browser.addressText = $0 }
            ))
            .font(.system(size: 15))
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .keyboardType(.URL)
            .submitLabel(.go)
            .focused($addressFocused)
            .onSubmit { browser.submitAddress(); addressFocused = false }
            .accessibilityLabel("Search or enter a web address")
            if addressFocused && !browser.addressText.isEmpty {
                Button { browser.addressText = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(SurferPalette.muted) }
                    .accessibilityLabel("Clear address")
            } else {
                Button {
                    if browser.currentTab?.isLoading == true {
                        browser.currentTab?.webView.stopLoading()
                    } else {
                        browser.currentTab?.webView.reload()
                    }
                } label: {
                    Image(systemName: browser.currentTab?.isLoading == true ? "xmark" : "arrow.clockwise")
                        .foregroundStyle(.white.opacity(0.82))
                }
                .accessibilityLabel(browser.currentTab?.isLoading == true ? "Stop loading" : "Reload page")
            }
        }
        .padding(.horizontal, 14).frame(height: 48)
        .background(SurferPalette.panel, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 15, style: .continuous).stroke(.white.opacity(0.07), lineWidth: 1))
        .padding(.horizontal, 14)
        .padding(.bottom, 10)
        .overlay(alignment: .bottom) {
            if let tab = browser.currentTab, tab.isLoading {
                ProgressView(value: tab.progress).tint(SurferPalette.cyan)
                    .padding(.horizontal, 18).offset(y: 2)
            }
        }
    }

    private var addressIcon: String {
        guard let tab = browser.currentTab, let url = URL(string: tab.displayedURL) else { return "magnifyingglass" }
        return url.scheme == "https" ? "lock.fill" : "exclamationmark.triangle.fill"
    }

    private var addressColor: Color {
        addressIcon == "lock.fill" ? SurferPalette.mint : SurferPalette.muted
    }

    private var homePage: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: 23) {
                Spacer(minLength: 14)
                HStack {
                    Spacer()
                    Image(systemName: "water.waves")
                        .font(.system(size: 34, weight: .medium))
                        .foregroundStyle(SurferPalette.cyan)
                        .frame(width: 82, height: 82)
                        .background(SurferPalette.cyan.opacity(0.1), in: Circle())
                    Spacer()
                }
                VStack(alignment: .leading, spacing: 9) {
                    Text("Find your\nquiet corner.")
                        .font(.system(size: 34, weight: .bold, design: .rounded))
                        .tracking(-0.8).lineSpacing(-1)
                    Text("Search with Startpage, or enter a site to get moving.")
                        .font(.subheadline).foregroundStyle(SurferPalette.muted).fixedSize(horizontal: false, vertical: true)
                }
                Button { browser.navigate("https://www.startpage.com/") } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "magnifyingglass")
                        Text("Search with Startpage")
                        Spacer()
                        Image(systemName: "arrow.up.right").font(.caption.weight(.bold))
                    }
                    .font(.subheadline.weight(.semibold)).foregroundStyle(.white)
                    .padding(16).background(SurferPalette.panel, in: RoundedRectangle(cornerRadius: 16))
                }
                VStack(alignment: .leading, spacing: 12) {
                    Label("GHOST CONTROL", systemImage: "shield.lefthalf.filled")
                        .font(.caption.weight(.bold)).tracking(1).foregroundStyle(SurferPalette.mint)
                    Text("Tracker blocking and HTTPS upgrades are on. Private tabs keep browsing data in a temporary WebKit store.")
                        .font(.subheadline).foregroundStyle(SurferPalette.muted).fixedSize(horizontal: false, vertical: true)
                    Button { browser.showingGhostControl = true } label: {
                        Text("Review privacy controls").font(.subheadline.weight(.semibold)).foregroundStyle(SurferPalette.cyan)
                    }
                }
                .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                .background(SurferPalette.panel, in: RoundedRectangle(cornerRadius: 18))
                if !browser.bookmarks.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        HStack {
                            Text("BOOKMARKS").font(.caption.weight(.bold)).tracking(1).foregroundStyle(SurferPalette.muted)
                            Spacer()
                            Button("See all") { browser.librarySelection = .bookmarks; browser.showingLibrary = true }
                                .font(.caption.weight(.semibold)).foregroundStyle(SurferPalette.cyan)
                        }
                        ForEach(browser.bookmarks.prefix(3)) { page in
                            Button { browser.navigate(page.url) } label: {
                                Label(page.title, systemImage: "bookmark.fill").font(.subheadline)
                                    .foregroundStyle(.white).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 22).padding(.bottom, 28)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var bottomBar: some View {
        HStack(spacing: 0) {
            barButton("chevron.backward", label: "Back", enabled: browser.currentTab?.canGoBack == true) { browser.currentTab?.webView.goBack() }
            barButton("chevron.forward", label: "Forward", enabled: browser.currentTab?.canGoForward == true) { browser.currentTab?.webView.goForward() }
            Spacer(minLength: 4)
            barButton("bookmark", label: "Bookmark") { browser.saveCurrentPage() }
            Button { showingTabs = true } label: {
                Text("\(browser.tabs.count)")
                    .font(.system(size: 13, weight: .bold, design: .rounded))
                    .frame(width: 29, height: 25)
                    .overlay(RoundedRectangle(cornerRadius: 7).stroke(.white.opacity(0.75), lineWidth: 1.5))
                    .foregroundStyle(.white).frame(maxWidth: .infinity)
            }.accessibilityLabel("\(browser.tabs.count) tabs")
            barButton("plus", label: "New tab") { browser.createTab() }
        }
        .padding(.horizontal, 12).padding(.top, 9).padding(.bottom, 5)
        .background(SurferPalette.background.opacity(0.98))
        .overlay(alignment: .top) { Rectangle().fill(.white.opacity(0.07)).frame(height: 1) }
    }

    private func barButton(_ icon: String, label: String, enabled: Bool = true, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 17, weight: .medium))
                .foregroundStyle(enabled ? .white : SurferPalette.muted.opacity(0.4))
                .frame(maxWidth: .infinity).frame(height: 38)
                .contentShape(Rectangle())
        }
        .disabled(!enabled)
        .accessibilityLabel(label)
    }
}

struct GhostControlSheet: View {
    @Environment(BrowserStore.self) private var browser
    @Environment(\.dismiss) private var dismiss
    @State private var confirmClear = false
    @State private var showingProfiles = false

    var body: some View {
        NavigationStack {
            List {
                Section("Profile") {
                    Label(browser.activeProfileName, systemImage: "person.crop.circle.fill")
                    Button("Manage local profiles") { showingProfiles = true }
                    Text("Each profile keeps its own bookmarks, history, settings, and website data on this device.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Section("Protection") {
                    Label {
                        VStack(alignment: .leading, spacing: 3) {
                            Text("Tracker blocking").font(.body.weight(.semibold))
                            Text("Known ad and analytics hosts are blocked in page content.")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    } icon: { Image(systemName: "shield.lefthalf.filled").foregroundStyle(SurferPalette.mint) }
                    Label {
                        VStack(alignment: .leading, spacing: 3) {
                            Text("HTTPS upgrades").font(.body.weight(.semibold))
                            Text("Top-level HTTP links are upgraded to HTTPS when available.")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    } icon: { Image(systemName: "lock.fill").foregroundStyle(SurferPalette.cyan) }
                    Label {
                        VStack(alignment: .leading, spacing: 3) {
                            Text("WebKit privacy protections").font(.body.weight(.semibold))
                            Text("Cookie storage and tracking prevention use Apple WebKit defaults.")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    } icon: { Image(systemName: "hand.raised.fill").foregroundStyle(.orange) }
                }
                Section("Private browsing") {
                    Button {
                        browser.togglePrivateMode()
                        dismiss()
                    } label: {
                        Label(browser.isPrivateMode ? "Open a regular tab" : "Open a private tab",
                              systemImage: browser.isPrivateMode ? "safari" : "eye.slash")
                    }
                    Text("Private tabs use a temporary website store and are not added to Ghost Surfer history. Network operators and websites may still see your connection.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Section("Your library") {
                    Button { browser.librarySelection = .bookmarks; browser.showingLibrary = true; dismiss() } label: {
                        Label("Bookmarks", systemImage: "bookmark")
                    }
                    Button { browser.librarySelection = .history; browser.showingLibrary = true; dismiss() } label: {
                        Label("History", systemImage: "clock")
                    }
                    Button(role: .destructive) { confirmClear = true } label: {
                        Label("Clear cookies, cache, and history", systemImage: "trash")
                    }
                }
                Section {
                    Text("Ghost Surfer does not promise anonymity. Sites can still recognize activity through accounts, page content, and network-level signals. Tor routing from the desktop app is not available in this iOS build.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            .scrollContentBackground(.hidden)
            .background(SurferPalette.background)
            .navigationTitle("Ghost Control")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
            .confirmationDialog("Clear browsing data?", isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Clear data", role: .destructive) { browser.clearBrowsingData() }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("This clears cookies, cached files, and history. Bookmarks stay saved.")
            }
            .sheet(isPresented: $showingProfiles) { ProfileManagerSheet() }
        }
        .tint(SurferPalette.cyan)
        .preferredColorScheme(.dark)
    }
}

struct ProfileManagerSheet: View {
    @Environment(BrowserStore.self) private var browser
    @Environment(\.dismiss) private var dismiss
    @State private var selectedProfileID = BrowserProfile.defaultProfile.id
    @State private var profileName = ""
    @State private var editingProfileID: String?
    @State private var showingNameEditor = false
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
                    Text("Profile data stays on this device. Switching profiles closes the current tabs and opens the selected profile.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Section("Manage profiles") {
                    Button { beginNameEdit(for: nil) } label: { Label("Create profile…", systemImage: "plus") }
                    Button { beginNameEdit(for: selectedProfile) } label: { Label("Rename selected profile…", systemImage: "pencil") }
                    Button(role: .destructive) {
                        pendingDelete = selectedProfile
                        showingDeleteConfirmation = true
                    } label: { Label("Delete selected profile…", systemImage: "trash") }
                    .disabled(selectedProfile.id == BrowserProfile.defaultProfile.id || selectedProfile.id == browser.activeProfileID)
                    if selectedProfile.id == browser.activeProfileID && selectedProfile.id != BrowserProfile.defaultProfile.id {
                        Text("Switch to another profile before deleting this one.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    if selectedProfile.id == BrowserProfile.defaultProfile.id {
                        Text("The Default profile cannot be deleted.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    SecureField("Archive passphrase (12+ characters)", text: $archivePassphrase)
                        .textContentType(.password)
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
                            .textContentType(.password)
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
                        Button("Cancel Import", role: .cancel) { self.importData = nil; importPassphrase = "" }
                    }
                    if let archiveError {
                        Text(archiveError).font(.caption).foregroundStyle(.red)
                    }
                }
                if let message = browser.lastError {
                    Section { Text(message).font(.caption).foregroundStyle(.secondary) }
                }
            }
            .navigationTitle("Local Profiles")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
            .onAppear { selectedProfileID = browser.activeProfileID }
            .alert(editingProfileID == nil ? "Create profile" : "Rename profile", isPresented: $showingNameEditor) {
                TextField("Profile name", text: $profileName)
                Button(editingProfileID == nil ? "Create" : "Save") {
                    if let editingProfileID {
                        _ = browser.renameProfile(editingProfileID, to: profileName)
                    } else if browser.createProfile(named: profileName), let created = browser.profiles.first(where: { $0.name.caseInsensitiveCompare(profileName.trimmingCharacters(in: .whitespacesAndNewlines)) == .orderedSame }) {
                        selectedProfileID = created.id
                    }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Profile names must be unique and 1 to 40 characters.")
            }
            .confirmationDialog("Delete this profile and its saved website data?", isPresented: $showingDeleteConfirmation, titleVisibility: .visible, presenting: pendingDelete) { profile in
                Button("Delete \(profile.name)", role: .destructive) {
                    browser.deleteProfile(profile.id) { _ in
                        selectedProfileID = browser.activeProfileID
                    }
                }
                Button("Cancel", role: .cancel) { pendingDelete = nil }
            } message: { profile in
                Text("Bookmarks, history, settings, and cookies for \(profile.name) will be removed from this device. The Default profile stays available.")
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
        .tint(SurferPalette.cyan)
        .preferredColorScheme(.dark)
    }

    private func beginNameEdit(for profile: BrowserProfile?) {
        editingProfileID = profile?.id
        profileName = profile?.name ?? ""
        showingNameEditor = true
    }
}

struct LibrarySheet: View {
    @Environment(BrowserStore.self) private var browser
    @Environment(\.dismiss) private var dismiss
    @State private var searchQuery = ""

    var body: some View {
        NavigationStack {
            Group {
                let allPages = browser.librarySelection == .bookmarks ? browser.bookmarks : browser.history
                let pages = allPages.filter {
                    searchQuery.isEmpty || $0.title.localizedCaseInsensitiveContains(searchQuery) ||
                        $0.url.localizedCaseInsensitiveContains(searchQuery)
                }
                if pages.isEmpty {
                    ContentUnavailableView(
                        allPages.isEmpty ? browser.librarySelection.rawValue : "No Matches",
                        systemImage: browser.librarySelection == .bookmarks ? "bookmark" : "clock",
                        description: Text(allPages.isEmpty
                            ? (browser.librarySelection == .bookmarks ? "Pages you save will appear here." : "Visited pages will appear here.")
                            : "Try a different title or address.")
                    )
                } else {
                    List(pages) { page in
                        Button { browser.navigate(page.url); dismiss() } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(page.title).font(.body.weight(.medium)).foregroundStyle(.primary).lineLimit(1)
                                Text(page.url).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            }
                            .padding(.vertical, 4)
                        }
                        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                            Button(role: .destructive) {
                                if browser.librarySelection == .bookmarks {
                                    browser.removeBookmark(page)
                                } else {
                                    browser.removeHistoryEntry(page)
                                }
                            } label: {
                                Label(browser.librarySelection == .bookmarks ? "Remove Bookmark" : "Remove History",
                                      systemImage: "trash")
                            }
                        }
                    }
                    .listStyle(.plain)
                }
            }
            .searchable(text: $searchQuery, prompt: "Search \(browser.librarySelection.rawValue.lowercased())")
            .navigationTitle(browser.librarySelection.rawValue)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        ForEach(LibrarySelection.allCases) { item in
                            Button(item.rawValue) { browser.librarySelection = item }
                        }
                    } label: { Image(systemName: "line.3.horizontal.decrease.circle") }
                    .accessibilityLabel("Choose bookmarks or history")
                }
                ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } }
            }
        }
        .tint(SurferPalette.cyan)
        .preferredColorScheme(.dark)
    }
}

struct TabSwitcherSheet: View {
    @Environment(BrowserStore.self) private var browser
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(spacing: 12) {
                    ForEach(browser.tabs) { tab in
                        HStack(spacing: 8) {
                            Button { browser.selectTab(tab.id); dismiss() } label: {
                                VStack(alignment: .leading, spacing: 10) {
                                    HStack(spacing: 8) {
                                        Image(systemName: tab.isPrivate ? "eye.slash" : "globe")
                                            .foregroundStyle(SurferPalette.cyan)
                                        Text(tab.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                                        Spacer(minLength: 0)
                                    }
                                    Text(tab.displayedURL.isEmpty ? "New tab" : tab.displayedURL)
                                        .font(.caption).foregroundStyle(SurferPalette.muted).lineLimit(1)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(14)
                                .contentShape(RoundedRectangle(cornerRadius: 16))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Select tab: \(tab.title)")
                            .accessibilityValue(tab.id == browser.selectedTabID ? "Selected" : "")

                            Button { browser.closeTab(tab.id) } label: {
                                Image(systemName: "xmark")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(SurferPalette.muted)
                                    .frame(width: 40, height: 40)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Close tab: \(tab.title)")
                        }
                        .background(tab.id == browser.selectedTabID ? SurferPalette.cyan.opacity(0.14) : SurferPalette.panel,
                                    in: RoundedRectangle(cornerRadius: 16))
                        .overlay(RoundedRectangle(cornerRadius: 16).stroke(tab.id == browser.selectedTabID ? SurferPalette.cyan.opacity(0.55) : .clear, lineWidth: 1))
                    }
                    Button { browser.createTab(); dismiss() } label: {
                        Label("New tab", systemImage: "plus")
                            .font(.subheadline.weight(.semibold)).frame(maxWidth: .infinity).padding(15)
                            .background(SurferPalette.raised, in: RoundedRectangle(cornerRadius: 14))
                    }
                    .buttonStyle(.plain)
                }
                .padding(16)
            }
            .background(SurferPalette.background)
            .navigationTitle("\(browser.tabs.count) Tabs")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
        }
        .tint(SurferPalette.cyan)
        .preferredColorScheme(.dark)
    }
}
