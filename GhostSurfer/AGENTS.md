# Ghost Surfer platform handoffs

Before changing or publishing a platform package, read the matching handoff:

- Windows: [`docs/WINDOWS-CODEX-HANDOFF.md`](docs/WINDOWS-CODEX-HANDOFF.md)
- Linux: [`docs/LINUX-CODEX-HANDOFF.md`](docs/LINUX-CODEX-HANDOFF.md)

At pickup, acknowledge the handoff with a short read-back of the current
release, assigned work, blockers, and first action before making changes.

The public Mac 0.2.5 package is on GitHub release `v0.2.7`; the Mac manager and
Sparkle feed are live on Firebase. Windows and Linux remain at 0.2.6. Keep the
release catalog, package checksums, GitHub assets, and public site in sync. Do
not publish a platform package until its build and platform-specific integrity
checks pass. Coordinate shared GitHub tags and Firebase deploys with the other
platform handoff.
