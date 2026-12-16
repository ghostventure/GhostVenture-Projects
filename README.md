# OverHead

OverHead is a Windows desktop workspace for small-business customer work, team operations, finance, and administration. This repository contains the Electron desktop app, its React interface, the standalone Install Manager, the Cylinder Server and Client variants, Firebase Functions, and the Next.js public site.

## Current local state

- Source/package version: **0.3.30**.
- Local Windows build: `release/win-unpacked/`.
- Latest local installer: `release/local-license-gate-20261215/OverHead-Setup-0.3.30-win-x64.exe`.
- Build date: **2026-12-15**.
- The installer was built locally and is **unsigned**. A local build does not prove publisher identity or mean a public release was published.
- The latest renderer, backend, unpacked package, and local installer include Billing-module separation and startup license verification. `release/win-unpacked/` is the copy used by the installed shortcuts.
- The public release signing and checksum requirements in [`docs/windows-release-signing.md`](docs/windows-release-signing.md) are not satisfied by this unsigned local package. Do not treat its `latest.yml` as a public update feed.

The current user experience has one sidebar for workspace navigation, with sections grouped under Home & Insights, Customers & Sales, Operations, Team & Automation, and Administration. Search and commands open from the top toolbar. Navigation labels and keyboard shortcuts are edited from the sidebar. See [`docs/user-guide-content.mjs`](docs/user-guide-content.mjs) for the guide source and [`docs/release-notes-0.3.30.md`](docs/release-notes-0.3.30.md) for this checkout's release note.

## Build and run

Use Windows PowerShell from the repository root.

```powershell
npm ci
npm run dev
```

Useful build commands:

```powershell
npm run build       # Build the React/Vite renderer
npm run lint        # Lint JavaScript and JSX
npm run desktop     # Build the renderer and run Electron from source
npm run dist:win    # Build the renderer, Install Manager companion, and Windows NSIS installer
npm run billing:desktop  # Run the dedicated Billing window from source
```

`npm run dist:win` writes the unpacked app to `release/win-unpacked/` and the installer to `release/`. It also builds the Install Manager companion. It does not install the app, publish a website, upload a GitHub release, or certify publisher identity.

## Repository map

- `src/` — React workspaces, shared controls, and styling.
- `electron-main.cjs`, `electron-preload.cjs`, `electron-backend.cjs` — Electron window, IPC boundary, and local/backend operations.
- `installation-manager/` — standalone Windows product and update management UI.
- `functions/` — Firebase Functions and related configuration.
- `website-next/` — public site source and checked-in downloadable artifacts.
- `docs/` — current documentation, dated audits, feature records, and historical release notes.
- `scripts/` — build, packaging, documentation, deployment, and verification utilities.
- `release/`, `dist/`, `build/`, `output/` — generated packages and review artifacts; do not treat their presence as proof of publication.

For the documentation map and the status of older notes, see [`docs/README.md`](docs/README.md). For the latest local state and production evidence boundaries, see [`docs/current-product-status.md`](docs/current-product-status.md).

## Product and trust boundaries

- Desktop business records and files can be local. A Firebase sign-in or shared account does not mean every local record or attachment synchronizes between computers.
- Provider preferences and import/export screens are not proof of an authenticated live provider connection. Check the relevant integration documentation before describing a provider as active.
- The Billing window is a distinct owner-facing surface. A built UI is not evidence that paid checkout, subscription changes, or webhooks are live.
- Billing owns plan selection, subscriptions, payment references, and license issuance. OverHead reads the issued license and applies its access rules.
- Cylinder Server and Cylinder Client are separate packages with separate data paths and update channels. Cylinder policy controls OverHead access; it does not configure native Active Directory, Entra, or Windows Group Policy.
- Public release requires the project signing and artifact-verification process. Do not describe an unsigned local build as publisher-trusted.

## Documentation

Start with [`docs/README.md`](docs/README.md), then use the current product status, release note, user guide, and the technical documents for identity, billing, deployment, updates, and security. Dated production audits remain historical snapshots; consult their dates before applying them to today's deployment.
