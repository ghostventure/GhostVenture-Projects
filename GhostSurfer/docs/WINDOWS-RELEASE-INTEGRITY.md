# Ghost Surfer release integrity

## Preflight

The repository's `ghost-surfer-release-preflight` GitHub Actions workflow checks the release catalog and dependency pins on pull requests, pushes to `main`, and its weekly schedule. You can also run the same check locally from the project root:

```powershell
python scripts/release_preflight.py --check-pypi
```

For a Hosting deployment after restoring the exact Mac update assets and ready manager packages, run:

```powershell
python scripts/release_preflight.py --hosting
```

The Hosting check verifies ready manager archives and checks that each item in the signed Sparkle appcast has a matching local release-note or update file. These checks catch catalog mistakes and accidental file changes; they do not authenticate the catalog against a compromised hosting account.

## Windows signed build and provenance

The `ghost-surfer-windows-signed-build` workflow is a manual, Windows-only build. It runs the release preflight, builds the app from the selected `main` revision, imports the code-signing PFX into the ephemeral runner's current-user certificate store, invokes `scripts/sign-windows-release.ps1`, and creates a GitHub build-provenance attestation for the resulting ZIP. It uploads the signed ZIP as a workflow artifact; it does not publish a GitHub Release or deploy Firebase Hosting.

Before running it, configure the GitHub repository's `ghost-surfer-release` Environment:

1. Restrict deployment branches to protected `main` and add required reviewers. The environment name in the workflow alone does not create reviewer approval rules.
2. Add `WINDOWS_SIGNING_CERT_PFX_BASE64` and `WINDOWS_SIGNING_CERT_PASSWORD` as environment secrets.
3. Add `WINDOWS_SIGNING_CERT_THUMBPRINT` as an environment variable containing the matching 40-character certificate thumbprint.
4. Protect `main` with the repository's branch rules or ruleset.

If any signing value is absent or the imported certificate does not match the configured thumbprint, the workflow stops before packaging. Do not put a PFX, password, private key, or signing certificate file in the repository. The version input labels the package filename only; it does not change application version metadata, the release catalog, or checksums.

After the workflow completes, download the artifact from its run and verify its GitHub attestation with GitHub CLI:

```powershell
gh attestation verify .\GhostSurfer-Setup-v0.2.7.zip --owner ghostventure
```

Use the actual artifact filename from the workflow run. The attestation establishes that GitHub Actions built that artifact from the recorded source revision and workflow identity. It is not a detached signature of `installer-manifest.json`, and it does not retroactively attest the currently published Windows 0.2.6 package. Updating the release, checksum list, and manifest remains a separate reviewed publication step.

## Remaining trust setup

Windows Authenticode signing and GitHub build provenance strengthen new Windows packages, but the Windows and Linux managers still trust the HTTPS release catalog for both the package URL and expected SHA-256. A compromise of that catalog and package channel could replace both values together. Independent signed catalog verification needs a real trust root: generate and keep a catalog-signing private key outside the repository, distribute its public key in the managers, and define key rotation/revocation and metadata expiry before enabling verification. No placeholder key is shipped here.

The currently published Windows binaries are not Authenticode-signed. The current Mac installer is unsigned and unnotarized. For a future Mac Developer ID release, use the existing `RELEASE_BUILD=1` gate in `installer/macos/build-installer.sh` with `APP_SIGN_IDENTITY`, `INSTALLER_SIGN_IDENTITY`, and `NOTARY_PROFILE` configured in the release environment. The Sparkle feed's EdDSA key is a separate updater trust mechanism; it does not sign the initial `.pkg`.
