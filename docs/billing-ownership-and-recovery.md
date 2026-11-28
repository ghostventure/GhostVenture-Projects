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

OBS is bundled with the OverHead desktop application; it is not a separate package. The desktop Install Manager installs or updates the OverHead Desktop package, which includes the Billing window, its isolated preload bridge, and the shared tier policy.

When a user opens Workspace Billing, the desktop checks that the app page, referenced JavaScript and CSS bundles, secure Billing bridge, and tier policy are present. If an item is missing on Linux, the manager checks public GitHub releases for an x64 AppImage, the matching `latest-linux.yml` update feed, and a SHA-256 manifest. It offers only a compatible OverHead Linux release page; if the verified Linux update has already downloaded, the user can install that repair directly from the manager. If GitHub cannot be reached or no compatible Linux resource is listed, the general releases page is offered instead. This recovery installs the full Linux OverHead package because OBS is bundled with it.

This recovery path does not silently download or replace an installation. The user reviews and launches the repair resource. The GitHub resources are published at <https://github.com/ghostventure/GhostVenture-Projects/releases>.

## Management approvals

OHD's Accounts area records operational approval requests. An Owner can decide any request; a Front Desk user can decide a request only when assigned as its manager. A request can be decided once, and a rejection requires a reason. Decisions are recorded in the local audit trail. These approvals do not change OBS subscriptions, licenses, or workspace billing transactions.

## Local verification status

The Linux manager uses the same signed update feed as the Linux desktop package. A missing OBS bundle triggers a GitHub release check; an update already verified and downloaded by `electron-updater` can be installed after the user confirms. Otherwise the manager opens the compatible Linux release page for a manual package repair. Linux package and installed-device behavior must be verified on Linux; Windows builds are outside this workflow.
