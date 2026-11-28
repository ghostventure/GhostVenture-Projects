# Billing ownership and module recovery

This note describes the billing boundary in the OverHead desktop build.

## Which product handles each transaction

- **OverHead (OHD)** handles the business's work with its own customers: quotes, invoices, due dates, payment status, and related customer records. Those records stay in OverHead's operational workflows.
- **OverHead Billing (OBS)** handles the workspace owner's relationship with OverHead: the workspace subscription, tier, member licenses, billing profile, and subscription charges or refunds through Stripe.
- OBS does not charge or collect payment from the business's customers. OHD's customer invoice and payment workflows must not be redirected into the workspace subscription ledger.

The desktop navigation calls the OBS destination **Workspace Billing**. Customer quotes and invoices remain in OHD's work queue.

## Tier and license authority

`functions/obs-tier-policy.json` is the shared plan contract for plan names, limits, and feature grants. OBS's billing service validates purchasable tiers and the signed Stripe webhook updates the server-side workspace entitlement and licenses. OHD reads the verified entitlement and applies its feature and workspace limits; a local tier selection does not grant paid access.

Stripe secrets remain server-side. Customer invoice and payment data in OHD is separate from the owner's OverHead subscription records.

## Installing and recovering OBS

On Linux, OBS is a separate AppImage and Debian package with its own Electron application ID, user-data folder, and GitHub update channel. It opens the Billing window directly and does not require the OverHead OHD application to be installed or running. OHM is a separate Linux Manager package that installs and updates OHD and OBS independently.

When a user opens Workspace Billing in OHD, the app launches the installed standalone OBS AppImage. If OBS is missing, it opens OHM with an OBS install request. OHM looks up the Linux-only release, downloads the standalone AppImage, verifies its GitHub SHA-256 digest, installs it under the user's home directory, creates an application launcher, and opens OBS. OBS independently verifies its Billing page, secure bridge, and tier policy at startup; if its own bundle is incomplete, its updater offers the standalone OBS repair release.

No Windows build or installer is part of this workflow. OHD and OBS use separate Linux AppImage and Debian packages; OHM installs the AppImage packages without root access. GitHub release assets are published at <https://github.com/ghostventure/GhostVenture-Projects/releases>.

## Management approvals

OHD's Accounts area records operational approval requests. An Owner can decide any request; a Front Desk user can decide a request only when assigned as its manager. A request can be decided once, and a rejection requires a reason. Decisions are recorded in the local audit trail. These approvals do not change OBS subscriptions, licenses, or workspace billing transactions.

## Local verification status

The Linux Manager validates GitHub's SHA-256 asset digest before installing packages. OBS and OHD each use their own Linux update feed. Linux package and installed-device behavior must be verified on Linux; Windows builds are outside this workflow.
