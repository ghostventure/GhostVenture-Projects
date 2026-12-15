# Current product and build status

**Checked: 2026-12-15.** This is a local checkout/build snapshot, not a production deployment audit.

## Local source and package

- `package.json` source version: `0.3.30`.
- `npm run dist:win` completed. The generated unpacked package is `release/win-unpacked/`; the NSIS installer and block map are `release/OverHead-Setup-0.3.30-win-x64.exe` and its `.blockmap`.
- The standalone Install Manager companion was built for `0.3.30` by the same command.
- The installer build log reports that code signing was skipped. The local package is unsigned and must not be described as publisher-trusted.
- The latest `npm run build` includes Billing-module separation, but the installer and unpacked package above predate this change and must be rebuilt before installation or publication.
- `release/latest.yml` was generated for `0.3.30` during packaging.
- `release/SHA256SUMS.txt` is an older mixed-product manifest. It still references historical desktop artifacts removed during the local cleanup and was not regenerated. Do not use it to validate or publish the new Desktop installer.
- The unpacked app was launched from the newly generated `release/win-unpacked/OverHead.exe`.
- The recorded package describes an earlier checkout snapshot, not the latest source state.

## Local UI state

The primary navigation uses one sidebar. Its five groups are Home & Insights, Customers & Sales, Operations, Team & Automation, and Administration. The duplicate Recent, Favorites, and open-workspace rows were removed. Navigation labels and keyboard shortcuts are available in the sidebar editor; the full navigation directory is no longer rendered in Settings.

The sign-in page uses one shared visual pattern for Customer Access, OverHead Team, Create Workspace, and Help. Plan selection and billing have moved to the separate owner-only Billing module. OverHead exposes a read-only License status view, refreshes license state after Billing changes it, checks once a minute, and provides a manual refresh. The main renderer build succeeds; an installer rebuild is still required before packaging this change.

## Production and integration evidence boundary

No Firebase, website, or GitHub deployment was performed as part of the 0.3.30 local build. The latest dated production audit in this documentation set is 2026-10-22. It is historical evidence and should be rechecked before making a current production claim.

Subscription, payment-reference, and license-issuance controls are centralized in the Billing window. OverHead reads the resulting entitlement/license state and enforces access. This source change does not establish that paid checkout, Stripe webhooks, provider authentication, or live synchronization are configured and working. Use the dated billing, identity, and integration records for the specific evidence boundary, then refresh them with a new deployment audit before publication.

## Cleanup performed

The local Vite output, unpacked Desktop package, and old Desktop staging folders were removed and rebuilt. Seventy-seven prior Desktop installer/ZIP files in the top-level `release` folder were removed. Cylinder and Manager artifacts, deployment records, and other historical source folders were preserved. The stale mixed `SHA256SUMS.txt` is called out above for the next signed release workflow.
