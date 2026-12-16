# OverHead Desktop 0.3.30

**Checkout, package, and Manager deployment notes — 2026-12-15.** These notes describe the source and local package built in this checkout, plus the Manager-only Firebase Hosting release. They do not certify a GitHub Desktop release, Billing deployment, or installation on another computer.

## Workspace navigation

- Consolidated workspace navigation into one sidebar with five groups: Home & Insights, Customers & Sales, Operations, Team & Automation, and Administration.
- Removed the duplicate Recent, Favorites, and open-workspace tab rows.
- Kept the existing workspace routes and made the sidebar the single navigation list. The full workspace directory was removed from the Settings page.
- Simplified the top search/command controls into one workspace-and-command search action.
- Updated navigation customization to cover labels and keyboard shortcuts in the sidebar editor.

## Sign-in and interaction polish

- Unified sign-in tab sizing, active states, inputs, buttons, and focus indicators across the Customer, Team, Workspace creation, and Help modes.
- Refreshed the sign-in layout with a paired brand/access panel, clearer type hierarchy, and responsive spacing.
- Updated the helper copy to match the sidebar navigation model.

## Billing and package surfaces

- Centralizes subscription tiers, payment references, billing-profile workflows, and license issuance in the dedicated owner-only Billing window (`--billing`).
- OverHead checks the Billing-issued workspace entitlement and matching member license once after shared sign-in. It validates workspace, Firebase UID, tier, subscription status, license status, and trial expiry before enabling plan features.
- Missing, mismatched, expired, suspended, or unreachable license data pins the current process in Demo Mode. Reads and Billing remain available; workspace writes, background jobs, customer synchronization, and seat reservation are held until restart and fresh shared sign-in.
- The License and Plans page hides cached plan features unless the remote license is verified. Billing events do not unlock a Demo Mode process, and Demo Mode skips timed retries. The existing five-minute billing sync remains active for sessions that passed verification.
- The dedicated Billing preload exposes billing and license-management APIs. The OverHead preload keeps license reads and the action to open Billing; its other APIs remain limited to workspace functionality.
- The Install Manager can export a local diagnostics JSON with OS compatibility, installed product versions, Manager signature/trust status, and backup inventory counts. It excludes workspace records, customer files, credentials, full file paths, and log contents; no report upload occurs.
- Published the standalone Manager to Firebase Hosting at `https://overhead-office.web.app/downloads/OverHead-Install-Manager.exe`; its live checksum routes match SHA-256 `EC44892DA313C0B42FC78A3AD7B236845B015AD734D544F860357E0CDA5284EC`. The executable is unsigned, and the download page discloses that status.
- Fixed the Firebase Manager deployment script to locate the Manager in its versioned build directory.
- The local Desktop package embeds this updated Manager companion; its SHA-256 matches the standalone portable Manager build.
- This build does not prove that paid checkout, webhooks, or a production billing service are configured.
- `npm run dist:win` builds the renderer, Install Manager companion, unpacked Desktop app, and Windows NSIS installer.

## Local artifact status

- Installer: `release/local-license-gate-20261215/OverHead-Setup-0.3.30-win-x64.exe`.
- Unpacked app: `release/win-unpacked/`.
- The local build log reports code signing was skipped. Treat these artifacts as unsigned local builds. The staged and installed unpacked trees match at 76 files. The app-data directory stayed at 27 files with no additions or removals; the encrypted store and its backup changed hashes during app startup/shutdown, while the other 25 file hashes matched the pre-update baseline.
- `latest.yml` in the isolated staging directory is local-only. The retained top-level `release/SHA256SUMS.txt` is an older mixed-product manifest and does not validate this installer.
- Source and documentation are pushed to the existing GitHub branch. The unsigned Manager is published to Firebase as described above. The Desktop installer remains local; no signed GitHub installer release or Billing/functions deployment was made.
