# Ghost Surfer User Guide

## A consistent browsing layout

The left navigation rail keeps the main browser actions in one place. Each icon has a text label, and the address and tab area uses consistent control sizes, spacing, rounded corners, and focus states. The right-side **Ghost Control** panel is scrollable, so privacy, appearance, performance, tab, and library controls stay in a single organized place.

Use **Ctrl+L** to focus the address bar, **Ctrl+T** to open a tab, **Ctrl+W** to close one, **Ctrl+Shift+T** to reopen a closed tab, **Ctrl+R** to reload, **Ctrl+D** to bookmark the current page, **Ctrl+J** to open downloads, and **Esc** to stop loading.

Use **Ctrl+F** to find text on the current page; the find bar reports whether a match was found and closes with **Esc**. **Ctrl+Shift+A** opens tab search, where you can filter by page title or address. **Ctrl+Shift+R** opens a simplified reading view for the current page.

## Cookie and privacy choices

Cookie prompts and privacy alerts appear in one notification bar at the bottom of the browser window instead of opening separate pop-up dialogs. When a site asks to store first-party cookies, choose **Allow this site** or **Block this site** in that bar. The choice is saved for that site. If another site's cookie request is waiting, its notice appears in the same bar after the current decision.

To set the default for all sites, open **Ghost Control** and use **Cookies & Consent**:

- **Ask once per site** keeps the per-site prompt behavior.
- **Allow first-party cookies** allows first-party cookies across sites without prompting.
- **Block all cookies** rejects cookies across sites.

The **Allow first-party cookies on all sites** button in a cookie notice changes the global **Allow first-party cookies** setting; the adjacent **Allow this site** and **Block this site** buttons only affect the named site. Third-party cookies remain blocked under every option. Camera, microphone, location, notification, and clipboard requests remain blocked; the cookie setting does not grant these permissions. Tracker alerts are recorded in Ghost Control and wait until the current cookie choice is resolved before appearing in the notice bar, so the cookie buttons always apply only to the site named in the prompt.

The **Current Site** panel shows a protection snapshot for the open site, including its connection scheme, effective first-party cookie choice, tracker filtering, blocked sensitive permissions, Speed Mode filtering, and whether a local Tor route was detected when the browser started. It is a summary of active controls, not a tracker audit or anonymity guarantee. **Recent blocks for this site** lists blocked hosts and reasons Ghost Surfer recorded for that site; new entries store the host and reason, not the full request URL. Remove one selected entry or clear that site's local alert entries without changing cookies, history, cache, or site data. Temporary-session alerts stay in memory and disappear with their temporary profile. Allow or block first-party cookies there. **Clear this site's data** removes its saved cookie choice and matching cookies, plus local/session storage and IndexedDB for the current page origin. The shared HTTP cache and storage for closed subdomains are retained because Qt WebEngine does not expose reliable per-origin deletion for them. The **Cookie Decisions** list lets you forget one saved choice or all choices. **Clear cookies, cache, history** clears the shared cache, saved cookie choices, and recent privacy alerts while preserving bookmarks. The privacy status area shows the current cookie policy, blocked tracker count, privacy alerts, and Tor connection state.

## Appearance and browsing controls

Choose an accent color under **Theme Color** in Ghost Control; the change is applied immediately. **Page Zoom** offers 80%, 90%, 100%, 110%, 125%, and 150%. Use **Save for this site** to remember a separate zoom level for the current site; **Reset site zoom** returns it to the global setting. These preferences are saved locally. The same panel groups performance toggles, tab actions, downloads, bookmarks, history, and recent privacy alerts. The bookmark and history lists can be scrolled to reach entries beyond the visible rows; the Library menu labels its short history submenu as recent history.

Choose **Startpage**, **Blank page**, or **Restore last session** under **Startup Page**. Session restore saves up to 30 valid HTTP and HTTPS regular tabs on close, and only while **Restore last session** is selected. The currently published Windows 0.2.6 and Linux 0.2.6 releases do not include a temporary-session mode. Save bookmarks into folders with **Ctrl+D**; saving an existing bookmark into another folder moves it there. Use a bookmark's context menu to move it later. Existing bookmarks without a folder appear as **Unfiled**. The tab context menu offers duplicate and close actions.

Downloads show progress and completion state. Select a completed item to open it or its containing folder; an active download can be canceled, and finished entries can be cleared from the list.

## Scope of privacy controls

Ghost Surfer's controls describe browser behavior; they cannot guarantee that a site will not identify a user through its own account, content, or other browser signals. Allowing first-party cookies may be needed for sign-in, carts, and preferences. Tor routing is available only when a local Tor service is listening on the supported port when Ghost Surfer starts.

## Mac app and updates

Native Apple apps support named local profiles. Each profile keeps its own bookmarks, history, settings, saved regular-tab URLs, and WebKit website data. Switching profiles closes the current tabs; regular tabs remain in that profile's saved session list, while private tabs and their temporary site data are discarded. You can export and import a profile archive using a passphrase. Archives use PBKDF2-HMAC-SHA256 and AES-GCM authenticated encryption, include browser metadata and settings, bookmarks, history, and saved regular-tab URLs, and exclude cookies and all WebKit website storage. Import validates the archive and creates a new profile instead of replacing an existing one. Keep the passphrase safe; it cannot be recovered if forgotten.

The native Mac app requires macOS 14 or later and supports Apple silicon and Intel Macs. Its bundled Ghost Surfer icon appears in Finder, the Dock while the app is running, and the app switcher; you do not need to pin it to the Dock. The current icon draws a black outline over the glossy highlight around the ghost.

On Mac, use **⌘F** for in-page search, with match counts and next/previous controls. Filter tabs from the sidebar and use **Reader** to show the page's main text in a clean reading sheet. Downloads appear in a progress shelf with **Open** and **Show** actions after completion; downloads continue when switching tabs. Ghost Control offers per-site zoom, site-data clearing, and startup choices for the home page, restoring regular tabs, or a custom HTTP(S) URL. Zoom changes apply to other open tabs on the same host. Bookmarks can be saved to folders and moved from their context menu. Private tabs are never included in session restore or the reopen-closed-tab list. Site-data clearing removes matching WebKit data and history while keeping bookmarks.

On first launch, choose whether to enable automatic update checks and background downloads. If you agree, Ghost Surfer checks its signed update feed and prompts before installing an update. If an update cannot be installed automatically, the app shows an alert with a link to the installer. You can turn automatic updates off from the Ghost Surfer menu or check manually there. Existing 0.1.0 installs need one manual reinstall before in-app updates are available.

## Published builds

The current Mac browser package is 0.2.5, published on GitHub release v0.2.7. The native Mac menus and Apple local-profile features are included. Windows and Linux remain at version 0.2.6; their latest working-source privacy activity, tray, and temporary-session features have not been included in a public desktop package. The Mac install manager is hosted on Firebase and fetches the Mac browser package from GitHub.

## Working-source additions: quick menus and temporary sessions

The Windows/Linux tray and temporary-session features below are in working source and are not part of the currently published Windows/Linux 0.2.6 packages.

On Windows and Linux, the system-tray menu can show or hide the browser, open a regular tab or a temporary session, clear browsing data, or quit Ghost Surfer. **Hide window** keeps Ghost Surfer running in the tray; closing the browser window still quits the app. Choose **Quit Ghost Surfer** in the tray menu to end a hidden session. The tray icon appears only when the operating system provides a usable system tray.

Start a temporary session from the left rail or with **Ctrl+Shift+N**. Its tabs use an isolated in-memory browser profile. First-party cookies work only inside that temporary profile; third-party cookies remain blocked. Temporary tabs do not add pages to saved history, closed-tab recovery, or session restore, and their tracker alerts are not saved to the regular profile. Duplicating a temporary tab or opening a popup from it keeps the page in the same temporary profile. When the last temporary tab closes, Ghost Surfer releases that profile. Downloaded files are saved to the folder you choose and remain there after the tabs close; the temporary session does not delete them. Bookmarks are saved to the regular profile; the Bookmark action explains that you need a regular tab to save a page.

Mac 0.2.5 adds Chrome- and Safari-style app menus: **File** for tabs, address entry, bookmarks, and reopening closed tabs; **Edit** for standard text commands; **View** for navigation, reload, zoom, Find, Reader, Ghost Control, and Downloads; **History** and **Bookmarks** for recent items; **Profiles** for the active profile and profile manager; and **Help** for support and policy pages. The separate menu-bar extra offers quick access to browser and update actions. Independent multi-window browsing is not included yet.

## Working-source addition: local profiles on Apple platforms

The native iOS and Mac source now supports named local profiles. Each profile keeps its own bookmarks, history, browser settings, saved sessions, site zoom, and WebKit website data. The existing data migrates into **Default**. Switch profiles from the profile control in the browser; regular tabs are saved with their profile, while switching with private tabs open asks for confirmation because those temporary tabs and their data will be discarded. You can create, rename, or delete non-default profiles. Profile data stays on the device and does not sync. Profile archives do not include cookies or website storage. These profile features are not part of a current public release.
