# Billing-issued Desktop license verification

**Implementation note: 2026-12-15.** This records local source and package behavior. It is not a fresh production audit of Firebase Billing or Stripe.

## Ownership

The dedicated Billing module owns plan selection, subscription and payment actions, and issuance or refresh of workspace licenses. OverHead consumes the workspace entitlement and per-member license in Firestore:

- `workspaces/{workspaceId}/billing/current`
- `workspaces/{workspaceId}/licenses/{firebaseUid}`

Local subscriptions and license rows are caches for display and history. They do not grant paid or trial access on their own.

## Startup check

After the user signs in with the shared OverHead account, Desktop reads the workspace entitlement and that account's license. It enables the plan only when all of these match:

- The plan tier is Silver, Gold, or Black.
- The license belongs to the active workspace, Firebase UID, and tier.
- A paid plan has active billing status and an Active license; or a trial has trialing billing status, a Trial license, and a future trial expiry.

If either record is absent, the records disagree, access is suspended or expired, or the request fails, Desktop enters Demo Mode. It does not reserve staff seats or synchronize customers during that sign-in. While a session remains verified, the existing five-minute billing sync can apply later plan changes.

## Demo Mode and recovery

Demo Mode is pinned for the life of the process. It permits read-only views and access to Billing, while blocking workspace changes, background jobs, seat reservation, and customer synchronization. The License and Plans view hides locally cached plan features and explains the verification result. It skips timed billing retries. A later Billing event or an in-process refresh does not clear Demo Mode.

The user can activate or repair the plan in Billing. To retry, restart OverHead and sign in again with the shared account so it can obtain fresh credentials and repeat the startup check. Local-only accounts and remembered sessions cannot verify a shared license; OverHead requires a fresh sign-in after restart. Cylinder Server and Client continue to use their separate Cylinder access policy.

## Local verification evidence

- `node --check electron-backend.cjs`, `node --check electron-main.cjs`, and `git diff --check` completed successfully.
- `npm run build` completed successfully.
- An isolated unsigned NSIS package was built under `release/local-license-gate-20261215/`.
- The staged package and installed `release/win-unpacked/` copy matched by SHA-256 across all 76 files.
- The OverHead process was relaunched from the updated unpacked package. Visual UI inspection was not performed.
- The `%APPDATA%/OverHead/data` tree stayed at 27 files with no additions or removals. Its encrypted store and `.bak` changed hashes during app startup/shutdown; the other 25 files retained their pre-update hashes.
- The user guide was regenerated as 16 chapters and 26 PDF pages; desktop, mobile, and search rendering checks completed.

No authenticated license scenario, live payment, Firebase deployment, website deployment, or signed public installer was verified in this local build.
