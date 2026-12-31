#!/bin/bash
set -euo pipefail

script_dir="$(cd "$(dirname "$0")" && pwd)"
project_root="$(cd "$script_dir/../.." && pwd)"
tag="${GITHUB_RELEASE_TAG:-v0.2.7}"
version="${MACOS_VERSION:-0.2.5}"
package="$script_dir/Ghost-Surfer-macOS-${version}.pkg"
manager="$project_root/site/downloads/Ghost-Surfer-Install-Manager-macOS-1.0.zip"
temporary_directory="$(mktemp -d)"
checksums="$temporary_directory/SHA256SUMS.txt"
trap 'rm -rf "$temporary_directory"' EXIT

for asset in "$package" "$manager"; do
  if [[ ! -f "$asset" ]]; then
    echo "Missing release asset: $asset" >&2
    echo "Build the Mac package and install manager first." >&2
    exit 1
  fi
done

curl --fail --location --silent --show-error \
  "https://github.com/ghostventure/GhostVenture-Projects/releases/download/${tag}/SHA256SUMS.txt" \
  --output "$checksums"

for asset in "$package" "$manager"; do
  name="$(basename "$asset")"
  grep -v "  ${name}$" "$checksums" > "$checksums.next" || true
  mv "$checksums.next" "$checksums"
  shasum -a 256 "$asset" | awk -v name="$name" '{ print toupper($1) "  " name }' >> "$checksums"
done

gh release upload "$tag" "$package" --clobber
gh release upload "$tag" "$manager" --clobber
gh release upload "$tag" "$checksums" --clobber
echo "Uploaded Mac installer, install manager, and updated checksums to ${tag}."
