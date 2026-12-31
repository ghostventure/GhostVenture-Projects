# Windows Codex handoff

## Current state

- Public Windows app: 0.2.6 on GitHub release `v0.2.6`.
- Public Mac app: 0.2.5 on GitHub release `v0.2.7`.
- The Windows source changes for per-site privacy activity, tray controls, and
  temporary sessions are in PR #2, branch
  `codex/ghost-surfer-improvements-20261231`.
- `site/downloads/installer-manifest.json` still marks the Windows manager as
  `awaiting-platform-manager-upload`. There is no Windows manager source or
  package in this repository yet. The existing PowerShell installer scripts
  are present under `installer/`.
- The signed-build workflow is at
  `../.github/workflows/ghost-surfer-windows-signed-build.yml`. It only runs
  from protected `main`, signs the Windows package, creates a GitHub provenance
  attestation, and uploads a workflow artifact. It does not publish a release.

## Pick up

1. Acknowledge this handoff with the current release state, work understood,
   blockers, and first action. Begin build and smoke-check work from PR #2's
   head branch now. The signed release workflow rejects a feature branch and
   requires `refs/heads/main`, so merge the source to `main` before dispatching
   it or publishing the release.
2. Build the Windows app on Windows and smoke-check install, upgrade, uninstall,
   tray hide/show/quit, temporary-session isolation, and per-site alert
   clearing. Confirm temporary downloads remain at the user-selected path.
3. Resolve the Windows manager package. Inspect the documented `GS Install
   Manager.exe` entrypoint and installer scripts. If the manager source/package
   is still unavailable, report that blocker and leave the catalog status
   unavailable; do not invent a manager checksum or mark it ready.
4. Configure the protected GitHub Environment `ghost-surfer-release` before
   dispatching the signed-build workflow. Required environment secrets are
   `WINDOWS_SIGNING_CERT_PFX_BASE64` and
   `WINDOWS_SIGNING_CERT_PASSWORD`; required variable is
   `WINDOWS_SIGNING_CERT_THUMBPRINT`. Add protected-branch rules and required
   reviewers. Keep signing material out of the repository and logs.
5. Run the signed-build workflow from `main`, verify Authenticode signatures
   and the GitHub attestation, then publish the verified package. The Mac-only
   `v0.2.7` release already exists; coordinate with Linux and use one shared
   next tag (currently `v0.2.8`) if Windows and Linux packages are released
   together. The Windows app version should advance from 0.2.6 to 0.2.7.
6. Update the Windows release entry and checksum in
   `site/downloads/installer-manifest.json` and
   `site/downloads/SHA256SUMS.txt`. Update the changelog and user guide. Keep
   the manager package status unavailable until a real manager archive is
   built, verified, and uploaded.
7. Coordinate with the Linux handoff and website maintainer before a shared
   Firebase deploy. Run the release preflight and verify the live catalog and
   download checksums after publication.

## Boundaries

- The published Windows 0.2.6 binaries are not Authenticode-signed. The new
  workflow requires a real signing certificate for the next signed package.
- Do not publish an unsigned artifact as if it were produced by the signed
  workflow.
- Keep Windows compatibility claims limited to versions actually smoke-checked.
