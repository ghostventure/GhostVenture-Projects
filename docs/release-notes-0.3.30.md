# OverHead Desktop 0.3.30

**Local checkout and package notes — 2026-12-15.** These notes describe the source and local package built in this checkout. They do not certify a GitHub release, Firebase deployment, or installation on another computer.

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
- OverHead retains license reading and entitlement enforcement. It refreshes an open workspace when Billing issues an update, checks the local license once a minute, and provides a manual refresh.
- The dedicated Billing preload exposes billing and license-management APIs. The OverHead preload keeps license reads and the action to open Billing; its other APIs remain limited to workspace functionality.
- This build does not prove that paid checkout, webhooks, or a production billing service are configured.
- `npm run dist:win` builds the renderer, Install Manager companion, unpacked Desktop app, and Windows NSIS installer.

## Local artifact status

- Installer: `release/OverHead-Setup-0.3.30-win-x64.exe`.
- Unpacked app: `release/win-unpacked/`.
- The local build log reports code signing was skipped. Treat these artifacts as unsigned local builds.
- `release/latest.yml` was regenerated for 0.3.30. The retained `release/SHA256SUMS.txt` is an older mixed-product manifest and does not validate this installer.
- No public upload or deployment is recorded by this note.
