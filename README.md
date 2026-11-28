# OverHead

## iOS Simulator

From the repository root on the Mac, run `./run-overhead-ios-simulator.sh` to fast-forward pull the latest GitHub code, build the `OverHeadMobile` Xcode scheme, install it on a booted or available iPhone simulator, and launch it. The helper stops if the working tree has uncommitted changes. To pick a particular available iPhone, run `SIMULATOR_NAME="iPhone 16 Pro" ./run-overhead-ios-simulator.sh`. This iOS helper does not alter the existing Windows desktop or Cylinder products.

### Firebase App Distribution (iOS)

The native OverHead iOS app is registered in the `overhead-office` Firebase project, but no iOS release has been uploaded. Firebase Hosting serves web content; it does not install a native iOS app. For pre-release testing, create a signed IPA in Xcode and upload it through Firebase App Distribution.

Signing is managed by Apple, not Firebase. Sign into an Apple Developer account in Xcode, choose the appropriate team under **Signing & Capabilities**, and let Xcode manage or install the certificate and provisioning profile. Ad Hoc distribution requires the testers' device IDs to be included in the provisioning profile. Then upload the IPA and select the Firebase tester group or email addresses.

As of 2026-11-07, this Mac has no installed Apple code-signing identities and the Xcode target has no team configured, so a distributable IPA cannot yet be produced. Firebase App Distribution is no-cost; distributing to outside testers or the App Store requires Apple Developer Program membership (currently US$99/year in the US; regional pricing may vary). A free Apple developer account can still be used to build and test on your own device with Xcode.

Current Linux release: **0.3.16** for x86_64. It provides separate OHD business operations, OBS workspace billing, and OHM installation/update packages. This release workflow builds and publishes Linux AppImage and Debian packages only. See [`docs/linux-release-0.3.16.md`](docs/linux-release-0.3.16.md) for download links, install behavior, and verification details.

OverHead is a desktop-first admin cleanup framework for small businesses. It focuses on admin-overload pain points that happen after the customer reaches the business:

- appointment scheduling
- repeated customer answers
- quotes and estimates
- invoicing and payment reminders
- customer follow-up
- owner task visibility

The repository contains multiple platform and product tracks. The current release covered by this handoff is Linux x86_64; it does not publish Windows packages.

## Current releases

- **OHD 0.3.16:** Linux business operations for customer workflows, quotes, invoices, and receipts. [GitHub Linux release](https://github.com/ghostventure/GhostVenture-Projects/releases/tag/overhead-linux-latest).
- **OBS 0.3.16:** standalone Linux workspace subscription, tier, license, and billing module. [GitHub Linux release](https://github.com/ghostventure/GhostVenture-Projects/releases/tag/overhead-obs-linux-latest).
- **OHM 0.3.16:** standalone Linux Manager for installing/updating OHD and OBS. [Firebase Linux download page](https://overhead-office.web.app/downloads/linux-manager/).

These Linux packages target x86_64. AppImages bundle Electron; Debian packages use the distribution's standard system libraries. The Manager downloads official GitHub AppImages and verifies their SHA-256 digests before installation. The release guide documents the tested installation flow and its limits.

For OHD/OBS transaction ownership, shared tier policy, and Linux recovery behavior, see [`docs/billing-ownership-and-recovery.md`](docs/billing-ownership-and-recovery.md). OHD handles each business's customer quotes and invoices; OBS handles the workspace owner's OverHead subscription and licenses.

See `docs/cylinder-deployment.md` for server/IoT deployment, updates, and compatibility details.

## Shared browser and desktop access

The signed-in website and OverHead Desktop use the same Firebase account, workspace role, subscription entitlement, and member license. The website account page reflects the shared plan and, for administrators, provides the same Stripe billing service used by the EXE. Stripe secrets remain in Firebase Secret Manager and are never included in the Windows package or website files.

## 2026 Desktop GUI Direction

Research direction used for this prototype:

- Windows 11 / Fluent-style structure: left navigation, command bar, panels, accessible focus states, and restrained motion.
- Dense business surfaces: dashboards, queues, and tables before marketing-style pages.
- AI inside workflows: draft, summarize, route, and remind where the owner already works.
- Local-first reliability: usable without network, retry queues for failed jobs, backups before state changes, and clear health checks.
- Accessibility baseline: keyboard focus, readable contrast, stable dimensions, and no text squeezed into unstable controls.

Primary references:

- Microsoft Windows app design: https://learn.microsoft.com/en-us/windows/apps/design/
- Microsoft Fluent 2: https://fluent2.microsoft.design/
- Fluent accessibility: https://fluent2.microsoft.design/accessibility
- Microsoft Windows app best practices: https://learn.microsoft.com/en-us/windows/apps/get-started/best-practices

## Modules

1. Scheduling
   - booking rules
   - calendar holds
   - deposits
   - reminders
   - cancellation and reschedule rules

2. Customer Answers
   - approved answer library
   - AI draft replies
   - FAQ routing
   - owner approval queue

3. Quotes
   - intake-to-estimate flow
   - pricing rules
   - add-ons
   - proposal templates
   - quote follow-up

4. Invoices
   - invoice queue
   - due dates
   - payment reminders
   - escalation rules
   - payment status
   - full subscription receipt PDF on request (plan, payment references, and assigned licenses)

5. Follow-up
   - quote nudges
   - post-service review requests
   - retention reminders
   - owner daily summary

## Tailored Customer Database

The first schema lives in `src/customerDatabase.js`.

Planned tables:

- `customers`
- `user_profiles`
- `sessions`
- `workflow_preferences`
- `admin_state`
- `compliance_profile`
- `legal_documents`
- `support_tickets`
- `feature_entitlements`
- `audit_events`

This database is tailored for owner/operator admin work, not generic CRM bloat. It stores the customer profile, workflow rules, approval requirements, follow-up state, legal acknowledgements, and tamper-checkable audit events.

## Marketable Feature Layer

The product feature catalog lives in `src/productBlueprint.js`.

Included surfaces:

- sign-in workflow
- owner/business profile setup
- terms acceptance
- privacy notice
- acceptable use policy
- AI use disclosure
- data retention policy
- support policy
- support contact card
- emergency support bundle placeholder
- role profiles
- customer database
- workflow builder
- scheduling rules
- answer library
- quote builder
- invoice queue
- payment reminders
- customer follow-up
- owner daily view
- smart inbox triage
- task board
- template vault
- audit trail
- tamper checks
- session lock
- privacy mode masking
- screenshot deterrence through Electron content protection
- inactivity lock after app focus loss
- protected evidence schema
- runtime integrity manifest
- tamper event ledger
- offline queue
- backup manager
- restore workflow
- health monitor
- search and filters
- bulk actions
- import/export
- GeneBox bridge
- provider adapter boundaries
- notification rules
- settings guardrails
- launch checklist

## GeneBox Integration

GeneBox now has an OverHead bridge/plugin scaffold at:

- `C:\Users\solid\Desktop\GeneBox\LocalBusinessAutomationSuite\genebox_overhead_plugin.py`

GeneBox integration actions added to the Integrations tab:

- Connect OverHead
- Seed OverHead Records

The bridge exports:

- active GeneBox client profile
- OverHead module definitions
- bridge schema
- supported tables and capabilities
- sealed `overhead_%` app metadata

The seed command creates GeneBox records for:

- OverHead scheduling review
- OverHead answer library review
- OverHead quote workflow review
- OverHead invoice reminder review
- OverHead customer follow-up review
- OverHead setup payment draft

## Security And Resilience Plan

OverHead now includes the first installed-app backend layer:

- compiler-free local JSON data store with atomic temp-file replacement
- per-user profiles and roles with hashed local desktop passwords
- session lock and recovery phrase
- append-only audit log with checksums
- checksummed settings snapshots
- manual local backups
- support bundle ZIP exports
- local customer records
- durable workflow task queue
- backend health status
- Electron log file support
- updater status plumbing
- strict renderer CSP
- trusted IPC sender checks
- HTTPS allowlist for external links

Still planned:

- encrypted profile vault
- offline job queue
- retry and dead-letter queue
- legal acknowledgements
- data export and deletion tools
- restore workflow
- signed release certificate and hosted update feed

The practical goal is not magic uptime. The goal is that normal app failure should degrade into recoverable local state, queued work, and visible owner action items.

Sensitive customer data and audit evidence should be masked by default until an authorized local session is open and privacy mode is disabled. The Electron desktop shell uses single-instance enforcement and content protection where Windows/Electron supports it, but screenshot prevention is best treated as deterrence rather than a complete guarantee against someone photographing the screen with another device.

Tamper resistance should be layered: runtime watched-file hashes, tamper-event records, single-instance enforcement, installer hash verification, future code signing, OS disk encryption, and least-privilege user accounts. No local desktop app can guarantee safety against a fully compromised administrator account, so the design goal is to make tampering harder, visible, logged, and recoverable.

## Next Functional Components

Later build steps:

- background worker for reminders
- notification tray service
- import/export from GeneBox manifest
- calendar provider adapters
- email provider adapters
- QuickBooks/Square/Stripe adapter boundaries
- support ticket/contact form
- terms/privacy/legal pages
- signed release package

## Commands

```powershell
cd C:\Users\solid\Documents\Codex\OverHead
cmd /c npm install
cmd /c npm run dev
cmd /c npm run build
cmd /c npm run dist:win
cmd /c npm run dist:cylinder
```
