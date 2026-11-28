# Linux release 0.3.16

Published 2026-11-28 for Linux x86_64. This release has three distinct applications:

- **OHD — OverHead:** customer appointments, quotes, invoices, and recorded receipts.
- **OBS — OverHead Billing:** the workspace owner's OverHead subscription, tier, member licenses, and billing transactions.
- **OHM — OverHead Manager:** installs and updates OHD and OBS.

Customer invoices and receipts remain in OHD. OBS does not charge a business's customers. The shared tier policy and verified workspace entitlement control feature access in OHD.

## Published packages

| Application | Download | Linux packages | Release/update channel |
| --- | --- | --- | --- |
| OHD | [GitHub release](https://github.com/ghostventure/GhostVenture-Projects/releases/tag/overhead-linux-latest) | `OverHead-0.3.16-x86_64.AppImage`, `OverHead-0.3.16-amd64.deb` | `overhead-linux-latest` |
| OBS | [GitHub release](https://github.com/ghostventure/GhostVenture-Projects/releases/tag/overhead-obs-linux-latest) | `OBS-0.3.16-x86_64.AppImage`, `OBS-0.3.16-amd64.deb` | `overhead-obs-linux-latest` |
| OHM | [Firebase download page](https://overhead-office.web.app/downloads/linux-manager/) | `OverHead-Manager.AppImage`, `OverHead-Manager-amd64.deb` | Firebase download page |

Each OHD and OBS GitHub release includes `latest-linux.yml` and `SHA256SUMS.txt`. The Firebase Manager page includes its own `SHA256SUMS.txt`. OBS has a distinct Debian package name (`overhead-obs`), desktop application ID, and `/opt/OverHead OBS` package path, so it can be installed independently of OHD.

## Install behavior

OHM installs AppImages under `~/.local/opt/overhead/` and creates desktop launchers. It fetches package metadata from the official GitHub release, checks that the release and asset URLs belong to the expected repository and release tag, and verifies the downloaded bytes against GitHub's SHA-256 asset digest before installing.

OHD opens installed OBS directly from **Workspace Billing**. If OBS is absent, OHD opens OHM with an OBS install request. OHM installs OBS and displays its **Open OBS** control; the user starts Billing & Payments from there. OBS has its own data directory and can run without OHD installed or running.

AppImages include Electron and are the recommended standalone packages. Debian packages integrate with Debian-based systems and rely on their standard system libraries. These packages target x86_64; the release has not been certified against every Linux distribution or architecture.

## OHD customer workflow updates

The OHD Workflows area supports appointments, quotes, and client invoices. An accepted quote can create one linked invoice; repeated conversion returns the existing invoice. Staff can record payments already received by cash, check, bank transfer, or an external card processor reference. Receipt entries update invoice balances and status. They do not charge a card or call OBS billing. Scheduling validates local date/time input and workflow status changes reject stale or invalid transitions. Receipt history is retained in the local data store and reflected in safety backups and deletion handling.

## Verification performed

On 2026-11-28, the Linux x86_64 AppImage and Debian packages for OHD, OBS, and OHM were built. The OBS Debian package identity and installation path were inspected. OHD and OBS opened under an isolated X display. In a temporary user home, OHM fetched OBS from the published release, installed it, and recorded version 0.3.16 and the expected SHA-256 digest; the installed OBS then opened Billing & Payments.

The OHM Firebase download page, AppImage, Debian package, and checksum manifest returned HTTP 200. Both remotely downloaded packages matched the hashes in the Firebase checksum manifest. Firebase release `1795902972001000` (version `f6ef174bfed149b6`) preserved the 99 routes in its source version and added the four Manager routes. Live Stripe checkout and production entitlement changes were not exercised as part of this package verification.

## Source and docs

The release source is on branch `codex/overhead-linux-billing` in `ghostventure/GhostVenture-Projects`. The Linux package identity fix is commit `4d74ac7`; the standalone OBS/Manager packaging and ownership documentation are in `c6df896`. This release workflow publishes Linux packages only.
