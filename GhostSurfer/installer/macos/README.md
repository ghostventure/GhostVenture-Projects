# Ghost Surfer macOS installer and updater

## Native installation manager

`build-install-manager.sh` builds a standalone SwiftUI app and publishes its ZIP to `site/downloads/`. The public website serves the manager ZIP from Firebase Hosting at `https://ghost-surfer-browser.web.app/downloads/Ghost-Surfer-Install-Manager-macOS-1.0.zip`; the archive is also attached to GitHub release `v0.2.7`. The manager requires macOS 14 or later, downloads the universal Ghost Surfer 0.2.5 package from GitHub Releases over HTTPS, checks its pinned SHA-256 and confirms the app executable and bundled Sparkle framework are present, then opens Apple's Installer to place Ghost Surfer in `/Applications`. Installer requests the user's authorization when required. WebKit is supplied by macOS; Sparkle is already embedded in Ghost Surfer, so the manager does not install a separate runtime framework. The build updates `site/downloads/SHA256SUMS.txt` for the manager archive.

The manager's **Check for Updates** button opens Ghost Surfer. Sparkle checks its signed appcast on launch and about once a day when automatic updates are enabled; choose **Ghost Surfer > Check for Updates…** for an immediate check. Sparkle verifies signed updates before extraction and can download and install them automatically after the user opts in. The initial app package remains separately built by `build-installer.sh`.

Build the manager on macOS with Xcode Command Line Tools:

```sh
./installer/macos/build-install-manager.sh
```

The produced manager is ad-hoc signed and not notarized. Distribution outside this machine requires Developer ID signing and notarization to avoid Gatekeeper approval steps. Rebuild it when the package URL or package SHA-256 changes.

The Mac 0.2.5 package and manager ZIP are assets on GitHub release `v0.2.7`; the manager ZIP is additionally hosted on Firebase. After building both, `./installer/macos/publish-github-release.sh` uploads them and replaces that release's `SHA256SUMS.txt` with the package and manager checksums. This requires an authenticated GitHub CLI session with permission to edit the release. To update the Firebase-hosted manager or website, build the manager ZIP and run `npx firebase deploy --only hosting --project ghost-surfer-browser` from the project root.

`build-installer.sh` builds a universal Apple silicon and Intel macOS app, verifies its code signature and architecture, creates an installer package and Sparkle update ZIP, signs `site/appcast-macos.xml`, then verifies the feed, archive, and release notes before finishing. The default version is 0.2.5. Set `VERSION`, `OUTPUT_PACKAGE`, `DERIVED_DATA_PATH`, or `UPDATES_DIR` to customize the build.

The updater uses Sparkle 2 and the EdDSA public key embedded in `macOS/Info.plist`. The matching private key must remain in the release maintainer's macOS login Keychain. Do not export or commit that private key. `generate_appcast` must be run with access to that same key whenever the feed is changed.

The app bundle is ad-hoc signed when no `APP_SIGN_IDENTITY` is provided, which allows Sparkle's code-signature checks but does not identify an Apple developer. The `.pkg` itself has no Apple Developer ID signature, so macOS may ask the user to approve it once. For Developer ID distribution, set `APP_SIGN_IDENTITY`, `INSTALLER_SIGN_IDENTITY`, and `NOTARY_PROFILE` to the corresponding Apple Developer credentials.

The version 0.1.0 package has no updater. Those installs must install version 0.2.4 manually once; future appcast releases can update through Sparkle after the user opts in. The update prompt links the Privacy Policy and Terms, automatic checks are disabled until the user agrees, and users can turn automatic updates off in the app menu. Update requests do not include browsing history, bookmarks, or page contents; anonymous system profiling is disabled. The Ghost Surfer app icon is built into the app bundle and appears in Finder, the Dock while the app is running, and the app switcher; pinning it to the Dock is optional. Version 0.2.5 adds local profiles, encrypted profile archives, and expanded Mac menus. The installer package is unsigned and unnotarized; Gatekeeper may require manual approval.
