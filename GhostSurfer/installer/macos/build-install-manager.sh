#!/bin/bash
set -euo pipefail

script_dir="$(cd "$(dirname "$0")" && pwd)"
project_root="$(cd "$script_dir/../.." && pwd)"
output_dir="${OUTPUT_DIR:-${TMPDIR:-/tmp}/GhostSurferInstallManagerBuild}"
app="$output_dir/Ghost Surfer Install Manager.app"
archive="${ARCHIVE_PATH:-$project_root/site/downloads/Ghost-Surfer-Install-Manager-macOS-1.0.zip}"

rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
mkdir -p "$(dirname "$archive")"
swiftc -parse-as-library -Onone \
  "$script_dir/InstallManager.swift" \
  -framework SwiftUI -framework AppKit -framework CryptoKit \
  -o "$app/Contents/MacOS/Ghost Surfer Install Manager"
cp "$project_root/macOS/Resources/GhostSurfer.icns" "$app/Contents/Resources/GhostSurfer.icns"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>Ghost Surfer Install Manager</string>
  <key>CFBundleIdentifier</key><string>com.blacklion.ghostsurfer.install-manager</string>
  <key>CFBundleName</key><string>Ghost Surfer Install Manager</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleIconFile</key><string>GhostSurfer.icns</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><false/></dict>
</dict></plist>
PLIST
codesign --force --deep --sign - "$app"
ditto -c -k --sequesterRsrc --keepParent "$app" "$archive"
checksums="$project_root/site/downloads/SHA256SUMS.txt"
if [[ -f "$checksums" ]]; then
  grep -v '  Ghost-Surfer-Install-Manager-macOS-1.0.zip$' "$checksums" > "$checksums.tmp" || true
  mv "$checksums.tmp" "$checksums"
fi
archive_name="$(basename "$archive")"
shasum -a 256 "$archive" | awk -v name="$archive_name" '{ print toupper($1) "  " name }' >> "$checksums"
echo "Built $app and $archive"
