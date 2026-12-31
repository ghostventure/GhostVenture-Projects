#!/usr/bin/env python3
"""Check Ghost Surfer release metadata before publishing artifacts.

This intentionally uses only the Python standard library. It does not build,
upload, sign, or modify release files.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import urllib.error
import urllib.request
import urllib.parse
import xml.etree.ElementTree as ET
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "site/downloads/installer-manifest.json"
CHECKSUMS = ROOT / "site/downloads/SHA256SUMS.txt"
SITE = ROOT / "site"
APPCAST = SITE / "appcast-macos.xml"
REQUIREMENTS = ROOT / "requirements.txt"
PYPI_PYSIDE = "https://pypi.org/pypi/PySide6/json"
PYPI_WEBENGINE = "https://pypi.org/pypi/PySide6-WebEngine/json"
SHA256_RE = re.compile(r"^[0-9a-fA-F]{64}$")


def read_checksum_file(path: Path) -> dict[str, str]:
    checksums: dict[str, str] = {}
    if not path.is_file():
        raise ValueError(f"Checksum file is missing: {path}")
    for line_number, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
        if not line.strip():
            continue
        fields = line.split(maxsplit=1)
        if len(fields) != 2:
            raise ValueError(f"Malformed checksum line {line_number}: expected '<sha256>  <filename>'")
        digest, name = fields
        name = name.lstrip("* ")
        if not SHA256_RE.fullmatch(digest):
            raise ValueError(f"Malformed SHA-256 on line {line_number}: {digest}")
        if name in checksums and checksums[name].lower() != digest.lower():
            raise ValueError(f"Conflicting checksums for {name}")
        checksums[name] = digest.lower()
    return checksums


def pinned_package_version(path: Path, package: str) -> str:
    package_pattern = re.escape(package)
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        match = re.match(rf"\s*{package_pattern}\s*==\s*([0-9][A-Za-z0-9.+!-]*)\s*(?:#.*)?$", line, re.I)
        if match:
            return match.group(1)
    raise ValueError(f"requirements.txt must pin {package} with an exact == version")


def latest_package_version(url: str, timeout: float) -> str:
    request = urllib.request.Request(url, headers={"User-Agent": "GhostSurfer-Release-Preflight/1"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        data = json.load(response)
    version = data.get("info", {}).get("version")
    if not isinstance(version, str) or not version:
        raise ValueError("PyPI did not return a current PySide6 version")
    return version


def check_manifest(checksums: dict[str, str]) -> list[str]:
    errors: list[str] = []
    data = json.loads(MANIFEST.read_text(encoding="utf-8"))
    platforms = data.get("platforms")
    if not isinstance(platforms, dict) or not platforms:
        return ["installer-manifest.json has no platform entries"]

    seen = 0
    for platform_name, platform in platforms.items():
        for index, release in enumerate(platform.get("releases", []), 1):
            seen += 1
            artifact = release.get("artifact") or {}
            name = artifact.get("name")
            url = artifact.get("url", "")
            digest = artifact.get("sha256", "")
            label = f"{platform_name} release #{index}"
            if not name:
                errors.append(f"{label} has no artifact name")
            if not isinstance(url, str) or not url.startswith("https://"):
                errors.append(f"{label} artifact URL must use HTTPS")
            if not isinstance(digest, str) or not SHA256_RE.fullmatch(digest):
                errors.append(f"{label} artifact must have a 64-character SHA-256")
            elif name and checksums.get(name, "").lower() != digest.lower():
                errors.append(f"{label} SHA-256 does not match site/downloads/SHA256SUMS.txt for {name}")

        managers = platform.get("managerPackages", {})
        for architecture, manager in managers.items():
            label = f"{platform_name} {architecture} manager"
            status = manager.get("status")
            digest = manager.get("sha256")
            if status == "ready":
                if not isinstance(digest, str) or not SHA256_RE.fullmatch(digest):
                    errors.append(f"{label} is marked ready but has no valid SHA-256")
                url = manager.get("url")
                if not isinstance(url, str) or not url:
                    errors.append(f"{label} is marked ready but has no download URL")
                elif isinstance(digest, str) and SHA256_RE.fullmatch(digest):
                    filename = url.rstrip("/").rsplit("/", 1)[-1]
                    checksum = next(
                        (value for name, value in checksums.items() if Path(name).name == filename),
                        "",
                    )
                    if checksum.lower() != digest.lower():
                        errors.append(f"{label} SHA-256 does not match site/downloads/SHA256SUMS.txt for {filename}")
            elif status in {"available", "published"}:
                if not isinstance(digest, str) or not SHA256_RE.fullmatch(digest):
                    errors.append(f"{label} is published but has no valid SHA-256")
    if not seen:
        errors.append("installer-manifest.json has no release artifacts")
    return errors


def check_hosting_assets() -> list[str]:
    """Check local files that Firebase Hosting would publish for active routes."""
    errors: list[str] = []
    data = json.loads(MANIFEST.read_text(encoding="utf-8"))
    for platform_name, platform in data.get("platforms", {}).items():
        for architecture, manager in platform.get("managerPackages", {}).items():
            if manager.get("status") != "ready":
                continue
            label = f"{platform_name} {architecture} manager"
            url = manager.get("url")
            if not isinstance(url, str) or not url:
                errors.append(f"{label} has no valid local Hosting URL")
                continue
            parsed = urllib.parse.urlparse(url)
            relative_path = urllib.parse.unquote(parsed.path).lstrip("/")
            if parsed.scheme or parsed.netloc or not relative_path.startswith("downloads/managers/"):
                errors.append(f"{label} must use a same-origin downloads/managers/ path for Hosting")
                continue
            asset = (SITE / relative_path).resolve()
            try:
                asset.relative_to(SITE.resolve())
            except ValueError:
                errors.append(f"{label} path escapes the Hosting directory")
                continue
            if not asset.is_file():
                errors.append(
                    f"{label} asset is missing from the local Hosting tree: {asset.relative_to(SITE)}; "
                    "restore the verified package before deploying"
                )
                continue
            digest = hashlib.sha256()
            with asset.open("rb") as asset_file:
                for chunk in iter(lambda: asset_file.read(1024 * 1024), b""):
                    digest.update(chunk)
            actual = digest.hexdigest()
            if actual.lower() != str(manager.get("sha256", "")).lower():
                errors.append(f"{label} local Hosting asset does not match the manifest SHA-256")

    if not APPCAST.is_file():
        errors.append("macOS update feed is missing from the Hosting tree: site/appcast-macos.xml")
        return errors

    try:
        appcast = ET.parse(APPCAST).getroot()
    except (OSError, ET.ParseError) as exc:
        errors.append(f"macOS update feed could not be parsed: {exc}")
        return errors

    for node in appcast.iter():
        raw_url = node.get("url")
        if raw_url is None and node.tag.endswith("releaseNotesLink"):
            raw_url = node.text
        if not raw_url:
            continue
        parsed = urllib.parse.urlparse(raw_url.strip())
        if parsed.scheme != "https" or parsed.netloc != "ghost-surfer-browser.web.app":
            errors.append(f"macOS update feed contains a non-production Hosting URL: {raw_url}")
            continue
        relative_path = urllib.parse.unquote(parsed.path).lstrip("/")
        if not relative_path.startswith("updates/"):
            errors.append(f"macOS update feed asset is outside /updates/: {raw_url}")
            continue
        asset = (SITE / relative_path).resolve()
        try:
            asset.relative_to(SITE.resolve())
        except ValueError:
            errors.append(f"macOS update feed asset path escapes the Hosting directory: {raw_url}")
            continue
        if not asset.is_file():
            errors.append(
                f"macOS update feed asset is missing locally: {relative_path}; "
                "restore the signed update archive or release-notes file before deploying"
            )

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-pypi", action="store_true", help="compare the pinned PySide6 version with PyPI's latest stable release")
    parser.add_argument("--strict-engine", action="store_true", help="fail when the PySide6 pin differs from PyPI's latest release (requires --check-pypi)")
    parser.add_argument("--hosting", action="store_true", help="also verify ready manager files and signed macOS update assets in the local Hosting tree")
    parser.add_argument("--timeout", type=float, default=8.0, help="PyPI request timeout in seconds (default: 8)")
    args = parser.parse_args()
    if args.strict_engine and not args.check_pypi:
        parser.error("--strict-engine requires --check-pypi")

    errors: list[str] = []
    warnings: list[str] = []
    try:
        checksums = read_checksum_file(CHECKSUMS)
        errors.extend(check_manifest(checksums))
        if args.hosting:
            errors.extend(check_hosting_assets())
        pinned = pinned_package_version(REQUIREMENTS, "PySide6")
        pinned_webengine = pinned_package_version(REQUIREMENTS, "PySide6-WebEngine")
        print(f"Desktop UI dependency: PySide6 {pinned}")
        print(f"Desktop browser engine dependency: PySide6-WebEngine {pinned_webengine}")
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        errors.append(str(exc))
        pinned = ""

    if args.check_pypi and pinned:
        try:
            for package, pin, url in (
                ("PySide6", pinned, PYPI_PYSIDE),
                ("PySide6-WebEngine", pinned_webengine, PYPI_WEBENGINE),
            ):
                latest = latest_package_version(url, args.timeout)
                print(f"Latest PyPI {package} release: {latest}")
                if latest != pin:
                    message = f"{package} pin {pin} differs from latest PyPI release {latest}; review Qt WebEngine security/compatibility notes before release."
                    (errors if args.strict_engine else warnings).append(message)
        except (OSError, ValueError, json.JSONDecodeError, urllib.error.URLError) as exc:
            message = f"Could not check PyPI for current PySide6: {exc}"
            (errors if args.strict_engine else warnings).append(message)

    for warning in warnings:
        print(f"WARNING: {warning}", file=sys.stderr)
    for error in errors:
        print(f"ERROR: {error}", file=sys.stderr)
    if errors:
        return 1
    print("Release metadata preflight passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
