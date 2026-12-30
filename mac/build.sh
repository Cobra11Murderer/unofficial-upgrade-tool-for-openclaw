#!/bin/sh
# Puts the Mac app together in dist/: sh mac/build.sh
# On a Mac it's signed without an identity ("ad hoc") and packed as a zip. Elsewhere, for the tests, it's a tar.gz.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=${1:-$here/../dist}
version=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "$here/package.json")
name="Upgrade Tool for OpenClaw.app"
mkdir -p "$out"; out=$(cd "$out" && pwd)
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
app="$work/$name"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/tool"
sed "s/@VERSION@/$version/g" "$here/app/Info.plist" > "$app/Contents/Info.plist"
cp "$here/app/launch" "$app/Contents/MacOS/launch"
cp "$here/app/AppIcon.icns" "$app/Contents/Resources/"
cp -R "$here/lib" "$here/ui" "$here/package.json" "$here/openclaw-upgrade-tool.mjs" "$here/../LICENSE" "$app/Contents/Resources/tool/"
find "$app" -type d -exec chmod 755 {} +; find "$app" -type f -exec chmod 644 {} +
chmod 755 "$app/Contents/MacOS/launch" "$app/Contents/Resources/tool/openclaw-upgrade-tool.mjs"
base="$out/OpenClawUpgradeTool-mac-$version"
rm -f "$base.zip" "$base.tar.gz"
if command -v codesign >/dev/null 2>&1; then
  plutil -lint "$app/Contents/Info.plist" >/dev/null
  codesign --force --sign - "$app"
  codesign --verify --strict "$app"
  ditto -c -k --sequesterRsrc --keepParent "$app" "$base.zip"
  echo "$base.zip"
else
  tar -czf "$base.tar.gz" -C "$work" "$name"
  echo "$base.tar.gz"
fi
