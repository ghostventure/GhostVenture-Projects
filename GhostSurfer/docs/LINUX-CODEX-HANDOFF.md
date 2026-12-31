# Linux Codex handoff

## Current state

- Public Linux app: 0.2.6 on GitHub release `v0.2.6`.
- Public Mac app: 0.2.5 on GitHub release `v0.2.7`.
- The Linux source changes for per-site privacy activity, tray controls, and
  isolated temporary sessions are in PR #2, branch
  `codex/ghost-surfer-improvements-20261231`.
- The x86_64 Linux installation manager is already published and reads
  `site/downloads/installer-manifest.json` at run time. It does not need a new
  package unless its own behavior changes.
- Kali Linux with glibc 2.43 is the only verified target. Alpine/musl, ARM, and
  32-bit systems are unsupported. Other glibc distributions remain explicitly
  unverified.

## Pick up

1. Acknowledge this handoff with the current release state, work understood,
   blockers, and first action. Begin build and smoke-check work from PR #2's
   head branch now. Wait for the source to merge before publishing a release
   artifact.
2. Build the Linux app on x86_64 Kali with glibc 2.43. Inspect the current
   `Ghost Surfer.spec` and the published 0.2.6 archive to preserve the existing
   launch and per-user install layout. Add or document a reproducible Linux
   packaging command if the current release build cannot be repeated from the
   repository.
3. Smoke-check startup, browsing, tray show/hide/quit, temporary-session data
   isolation, per-site privacy alerts, download persistence, and installation
   through the existing Linux manager. Do not broaden distro support based on
   a successful build on Kali alone.
4. Package the verified x86_64/glibc build as
   `GhostSurfer-Linux-x86_64-v0.2.7.tar.gz`. Coordinate with Windows before
   creating the next shared GitHub tag: Mac-only `v0.2.7` is already in use,
   and `v0.2.8` is currently the next available tag.
5. Update the Linux release entry and SHA-256 in
   `site/downloads/installer-manifest.json` and
   `site/downloads/SHA256SUMS.txt`. Update the changelog, Linux guide, and
   user guide. Preserve the existing manager's dynamic catalog behavior.
6. Coordinate one shared Firebase Hosting deploy with the Windows handoff and
   website maintainer. Run `python scripts/release_preflight.py` and
   `python scripts/release_preflight.py --hosting`; after deployment, verify
   the live manifest and manager download.

## Boundaries

- Do not change the Linux manager's ready status or compatibility list unless
  its package and checksum are actually published and verified.
- Keep other glibc distributions marked unverified. Do not claim Alpine/musl,
  ARM, or 32-bit support.
- Do not edit the signed Mac Sparkle appcast for a Linux release.
