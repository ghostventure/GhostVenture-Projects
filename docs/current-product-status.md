# Current product and build status

**Checked: 2026-12-15.** This is a local checkout/build snapshot with a verified Firebase Install Manager route; it is not a full production deployment audit.

## Local source and package

- `package.json` source version: `0.3.30`.
- `npm run build` and an isolated NSIS packaging run completed on 2026-12-15. The installer and block map are in `release/local-license-gate-20261215/`; its unpacked package was copied to `release/win-unpacked/`, the target used by the installed shortcuts.
- The standalone Install Manager companion was included in the package.
- The installer build log reports that code signing was skipped. This package is unsigned and must not be described as publisher-trusted or published as a trusted public release.
- The staged package and installed unpacked copy each contain 76 files and match by SHA-256 across the complete file tree.
- The generated `latest.yml` is local staging metadata only. Do not publish it with this installer until the release signing and checksum requirements are satisfied.
- `release/SHA256SUMS.txt` is an older mixed-product manifest. It still references historical desktop artifacts removed during the local cleanup and was not regenerated. Do not use it to validate or publish the new Desktop installer.
- The installed app was closed gracefully before the copy and relaunched from `release/win-unpacked/OverHead.exe`. The running process was confirmed; visual UI inspection was not performed.
- The app data directory had 27 files before and after the update, with no added or removed files. During app startup/shutdown, `overhead-store.secure` and its `.bak` changed hashes; the other 25 files matched the pre-update hashes. The package copy itself targeted only `release/win-unpacked/`.

## Local UI state

The primary navigation uses one sidebar. Its five groups are Home & Insights, Customers & Sales, Operations, Team & Automation, and Administration. The duplicate Recent, Favorites, and open-workspace rows were removed. Navigation labels and keyboard shortcuts are available in the sidebar editor; the full navigation directory is no longer rendered in Settings.

The sign-in page uses one shared visual pattern for Customer Access, OverHead Team, Create Workspace, and Help. Plan selection and billing have moved to the separate owner-only Billing module. After shared sign-in, OverHead validates the Billing-issued workspace entitlement and matching member license once. A missing, invalid, or unreachable license pins the process to read-only Demo Mode; the owner can still open Billing, then restart OverHead and sign in again to retry. The License and Plans section shows plan features only after verification. There is no timed license retry.

## Production and integration evidence boundary

On 2026-12-15, a Manager-only Firebase Hosting release was published to `overhead-office`. The existing 103 live routes were preserved; the release added the Manager and its dedicated checksum, and updated the combined checksum. The live Manager URL responds with HTTP 200 and the expected 110,306,646-byte content length. Both live checksum routes report SHA-256 `EC44892DA313C0B42FC78A3AD7B236845B015AD734D544F860357E0CDA5284EC`, matching the uploaded local artifact. The executable is unsigned (`NotSigned`), and the download page discloses that its checksum does not verify publisher identity. No Billing/functions deployment or broader website rebuild was published. The latest dated production audit in this documentation set is 2026-10-22; it remains historical evidence for the other production integrations.

Subscription, payment-reference, and license-issuance controls are centralized in the Billing window. OverHead reads the resulting entitlement/license state and enforces access. The implementation does not establish that paid checkout, Stripe webhooks, provider authentication, or live synchronization are configured and working. The shared billing production evidence remains limited to the 2026-10-22 audit; recheck deployment before making a current production claim.

## Install Manager diagnostics follow-up

- Added an exportable local JSON report for Windows compatibility, installed product versions, Manager signature/trust status, and backup inventory counts. The report excludes workspace/customer data, credentials, full paths, and log contents; it is not uploaded.
- `npm run install-manager:build` completed. The local portable package is `release/install-manager/0.3.30/OverHead-Install-Manager-0.3.30-win-x64.exe` (110,306,646 bytes, unsigned).
- Published the standalone Manager to Firebase Hosting at `https://overhead-office.web.app/downloads/OverHead-Install-Manager.exe` in release `sites/overhead-office/releases/1797381905633000`. The live download returned HTTP 200 and the expected size. The dedicated and combined live checksum files match the uploaded artifact's SHA-256: `EC44892DA313C0B42FC78A3AD7B236845B015AD734D544F860357E0CDA5284EC`.
- Fixed `scripts/deploy-install-manager.cjs` to read the versioned package output created by the Manager build. The earlier script expected the executable in the parent folder and stopped before deployment.
- Rebuilt the OverHead package with the updated Manager companion; the embedded companion hash matches the standalone Manager. The staged and installed Desktop package trees match at 76 files, and all 27 app-data hashes were unchanged across this package swap.
- Relaunched OverHead from the updated `release/win-unpacked/OverHead.exe`. The Manager binary is published unsigned with its status disclosed; the separate Desktop installer remains local.

## Cleanup performed

The local Vite output, unpacked Desktop package, and old Desktop staging folders were removed and rebuilt. Seventy-seven prior Desktop installer/ZIP files in the top-level `release` folder were removed. Cylinder and Manager artifacts, deployment records, and other historical source folders were preserved. The stale mixed `SHA256SUMS.txt` is called out above for the next signed release workflow.
