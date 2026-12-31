# Ghost Surfer for macOS

Native macOS browser client built with SwiftUI and WebKit. It shares the browser state, privacy rules, bookmarks, history, and private tab behavior with the iOS version while using a Mac window layout, sidebar, and keyboard shortcuts.

## Local profiles and archives

Profiles keep bookmarks, history, saved regular-tab URLs, settings, site zoom, and WebKit website data in separate local stores. Switching profiles closes current tabs; regular tabs are retained in that profile's saved session list, while private tabs and their temporary website data are discarded. Profile archives can be exported and imported with a passphrase. Archives use PBKDF2-HMAC-SHA256 and AES-GCM authentication and include profile metadata/settings, bookmarks, history, and saved regular-tab URLs. They exclude cookies and all WebKit website storage. Import always creates a new profile. Keep the passphrase safe; it cannot be recovered if forgotten.

## Build and run

Open `GhostSurferMac.xcodeproj` in Xcode and run the `GhostSurferMac` scheme on macOS 14 or later. The target uses Apple's WebKit and SwiftUI frameworks plus Sparkle 2 for opt-in automatic updates. The first launch asks whether to enable automatic checks and background downloads. The choice is stored locally; automatic updates can be disabled from the Ghost Surfer menu. Manual update checks remain available.

Ghost Surfer uses its bundled app icon in Finder, the Dock while it is running, and the app switcher. Dock pinning is optional. The current icon uses a black outline around the ghost, drawn above its glossy highlight so the outline stays visible.

From the `GhostSurfer` project folder, run `./installer/macos/build-installer.sh` to create the universal installer package. The `.pkg` installs into `/Applications`; Sparkle update archives and the appcast are signed with the private EdDSA key in the macOS login Keychain; only the public key is embedded in `Info.plist`. Never export or commit the private key. Existing 0.1.0 installs require a one-time reinstall. Installer signing and notarization requirements are described in `../installer/macos/README.md`.

The native SwiftUI installation manager is built with `./installer/macos/build-install-manager.sh`. Its ZIP is hosted at `https://ghost-surfer-browser.web.app/downloads/Ghost-Surfer-Install-Manager-macOS-1.0.zip`; the manager downloads the Mac browser package from the GitHub `v0.2.6` release, verifies its pinned SHA-256 and bundled Sparkle framework, then opens macOS Installer. WebKit is provided by macOS. Installer places Ghost Surfer in `/Applications` and requests authorization as needed. Its update button opens Ghost Surfer; Sparkle checks its signed feed automatically when consent is enabled, and the app menu has an immediate manual check.

Keyboard shortcuts include Command-T for a new tab, Command-Shift-T to reopen the last closed regular tab, Command-Shift-N for a private tab, Command-L to focus the address bar, Command-D to bookmark the current page, Command-F to find on the page, and Command-[ / Command-] for back and forward navigation.

The sidebar can filter tabs, shows bookmarks grouped by folder and recent history, and can reopen the most recently closed regular tab with Command-Shift-T. Command-F opens in-page find with match counts and next/previous controls. The Reader button extracts the article's main text into a clean reading sheet. Downloads appear in a progress shelf, continue when switching tabs, and are saved to Downloads; completed files can be opened or revealed in Finder. Ghost Control includes per-host zoom, clearing WebKit data and matching history for the current site, and startup choices (home, restore regular tabs, or a validated custom HTTP(S) URL). Session state avoids repeat writes while page progress changes. Private tabs are never session-restored or included in the closed-tab list.

The currently published browser package is Mac 0.2.4. The UX and backend improvements above are in the working source and require a new versioned browser build before they are included in a release. The install manager is hosted by Firebase Hosting; the browser package it installs is hosted by GitHub Releases.

## Platform notes

- Tracker protection uses WebKit content rules for a built-in list of advertising and analytics hosts.
- Top-level HTTP navigations are upgraded to HTTPS where possible.
- Private tabs use a non-persistent WebKit website data store and are excluded from history.
- macOS WebKit manages cookie behavior; it does not expose the desktop app's per-site cookie interception.
- Optional local Tor routing from the desktop app is not part of this native Mac version.
