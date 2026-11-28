# OverHead 0.3.16 for Linux x86_64

## Changes

- Adds standalone OverHead OBS with its own process, application identity, data directory, and Linux update channel.
- Makes OHD open installed OBS directly from Workspace Billing. If OBS is missing, OHD opens OHM with an OBS install request.
- Adds OHM, which downloads official GitHub AppImages, verifies their SHA-256 asset digests, installs them under the user's home directory, and creates Linux desktop launchers.
- Adds operational quote-to-invoice conversion with duplicate protection and a receipt ledger for payments already received. Recording a client receipt does not charge a card or invoke OBS billing.
- Validates appointment dates and workflow status transitions and improves customer deletion and receipt backup handling.
- Keeps customer transactions in OHD and workspace subscription, tier, and license billing in OBS.

## Published packages

- [OHD 0.3.16 on GitHub](https://github.com/ghostventure/GhostVenture-Projects/releases/tag/overhead-linux-latest): `OverHead-0.3.16-x86_64.AppImage`, `OverHead-0.3.16-amd64.deb`, update feed, and checksums.
- [OBS 0.3.16 on GitHub](https://github.com/ghostventure/GhostVenture-Projects/releases/tag/overhead-obs-linux-latest): `OBS-0.3.16-x86_64.AppImage`, `OBS-0.3.16-amd64.deb`, separate update feed, and checksums.
- [OHM 0.3.16 on Firebase Hosting](https://overhead-office.web.app/downloads/linux-manager/): Manager AppImage, Debian package, and checksum manifest.

## Verification

The Linux x86_64 AppImage and Debian packages for OHD, OBS, and OHM were built. OHD and OBS opened under an isolated X display. OHM downloaded OBS from the published release, verified the GitHub SHA-256 digest, installed it into a temporary user home, and the installed OBS opened Billing & Payments. The Firebase Manager page and package routes returned HTTP 200; downloaded Manager AppImage and Debian package hashes matched the published manifest. The Manager-only Firebase release preserved the 99 routes in its source version and added its four download-page routes.

This verification covers Linux x86_64. It does not establish compatibility with every distribution or architecture. Live Stripe checkout and production entitlement changes were not exercised during package verification.

See [`linux-release-0.3.16.md`](linux-release-0.3.16.md) for role boundaries, installation details, and release links.
