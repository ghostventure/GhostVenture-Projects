# OverHead Linux billing module

OverHead for Linux opens **Billing & Payments** as a dedicated Electron window from the Plans page. It reuses the app's authenticated billing service and shared workspace entitlement; it does not keep a second login or a second payment database.

The module handles the OverHead workspace owner's subscription, tier, licenses, billing profile, and subscription transactions. Quotes, invoices, payment status, and billing work for the business's own customers remain in OverHead's operational workflows. OBS is packaged as its own Linux application, independent of OHD's installation and process. See [`billing-ownership-and-recovery.md`](billing-ownership-and-recovery.md) for the tier authority and recovery behavior.

The standalone OBS build opens Billing & Payments directly. It has its own app identity, data folder, and `overhead-obs-linux-latest` update channel. OHD launches the installed OBS application as a separate Linux process; if it is absent, OHD launches OHM with an OBS install request. OHM verifies the GitHub SHA-256 digest, installs the AppImage under `~/.local/opt/overhead/`, and adds a desktop launcher. The user can then open OBS from OHM. No Windows package is built in this workflow.

## Payment flow

- The owner signs in to OverHead, selects Silver, Gold, or Black, enters the billing address, and accepts the recurring billing and cancellation terms.
- The Linux window asks the existing `billingApi` function to create an embedded Stripe Checkout session. Stripe collects payment details in its hosted checkout frame; no card number or CVC is handled by OverHead.
- The signed Stripe webhook remains the source of truth for paid access, subscription changes, and member license updates. The module refreshes the shared entitlement after checkout.
- Owners can start the one-time no-card trial, review billing activity, create a subscription receipt, or cancel and request a refund for eligible unused time.

Stripe secret keys and webhook signing secrets stay in Firebase Functions. The Linux desktop calls the same server endpoints as the existing desktop billing flow; it does not need a Stripe secret in the package.

## Build on Linux

```sh
npm ci
npm run desktop:linux
npm run dist:linux
```

`dist:linux` creates OHD x64 AppImage and Debian packages. `dist:obs:linux` creates the independent OBS packages and its own update feed. `dist:manager:linux` creates OHM packages. OHD and OBS use separate stable GitHub release tags; Debian users can install the matching `.deb` package directly, while OHM installs and verifies the standalone AppImages without root access.

For version 0.3.16, download OHD from [its stable GitHub release](https://github.com/ghostventure/GhostVenture-Projects/releases/tag/overhead-linux-latest), OBS from [its separate stable GitHub release](https://github.com/ghostventure/GhostVenture-Projects/releases/tag/overhead-obs-linux-latest), and OHM from the [Firebase Linux download page](https://overhead-office.web.app/downloads/linux-manager/). Each OHD/OBS GitHub release includes an AppImage, Debian package, `latest-linux.yml`, and `SHA256SUMS.txt`. The Manager page provides its AppImage, Debian package, and SHA-256 manifest.

The app can be built locally without deploying. Paid checkout and startup plan verification depend on the updated `billingApi` being deployed, Stripe prices and secrets being configured, and a signed webhook being active. Do not treat a local package build as proof that a live payment succeeded.
