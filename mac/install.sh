#!/bin/sh
# Installs the Unofficial Upgrade Tool for OpenClaw on a Mac, or updates it:
#   curl -fsSL https://raw.githubusercontent.com/Cobra11Murderer/unofficial-upgrade-tool-for-openclaw/master/mac/install.sh | sh
# It takes the newest release from GitHub, compares its checksum with the one GitHub names, and puts the app into
# Applications. Nothing else is changed, and it needs no administrator rights.
set -eu
main() {
  repo="Cobra11Murderer/unofficial-upgrade-tool-for-openclaw"
  api=${OCUT_GITHUB_URL:-https://api.github.com}
  site=${OCUT_SITE_URL:-https://github.com}
  name="Upgrade Tool for OpenClaw.app"
  stop() { echo "$1" >&2; exit 1; }
  [ "$(uname -s)" = Darwin ] || [ -n "${OCUT_TEST:-}" ] || stop "This is the version for macOS. For Windows, see https://github.com/$repo"
  work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
  url=; want=
  ask() { curl -sSL -H "User-Agent: OpenClawUpgradeTool" "$api/repos/$repo/$1" -o "$work/release.json" -w '%{http_code}'; }
  # The first Mac file in GitHub's answer, and its checksum, which stands in the same entry.
  look() {
    # One line for each value, whichever way GitHub breaks the lines.
    tr ',{}' '\n\n\n' < "$work/release.json" > "$work/lines"
    url=$(grep -o '"browser_download_url": *"[^"]*OpenClawUpgradeTool-mac-[0-9.]*\.[a-z.]*"' "$work/lines" | head -1 | sed 's/.*: *"//; s/"$//')
    file=${url##*/}
    [ -z "$url" ] || want=$(awk -v f="$file" 'index($0, "\"name\"") && index($0, "\"" f "\"") { here = 1 } here && /"digest"/ { print; exit }' "$work/lines" | sed -n 's/.*sha256:\([0-9a-f]\{64\}\).*/\1/p')
  }
  # Without GitHub's list, which answers only 60 requests an hour for one internet address: the page of the newest release
  # has its version in its address, and the checksums are a file next to the others.
  look_at_page() {
    tag=$(curl -fsSL -o /dev/null -w '%{url_effective}' "$site/$repo/releases/latest" 2>/dev/null) || return 0
    tag=${tag##*/}; case $tag in v[0-9]*) ;; *) return 0 ;; esac
    file="OpenClawUpgradeTool-mac-${tag#v}.$([ "$(uname -s)" = Darwin ] && echo zip || echo tar.gz)"
    want=$(curl -fsSL "$site/$repo/releases/download/$tag/SHA256SUMS-mac.txt" 2>/dev/null | awk -v f="$file" '$2 == f && length($1) == 64 { print $1; exit }')
    [ -z "$want" ] || url="$site/$repo/releases/download/$tag/$file"
  }
  code=$(ask releases/latest) || stop "GitHub couldn't be reached."
  case $code in
    200)
      look
      # The Windows version comes out first, the one for macOS within the hour. Until then, the one before.
      if [ -z "$url" ] && [ "$(ask 'releases?per_page=10')" = 200 ]; then look; fi
      [ -n "$url" ] || stop "The newest releases have no version for macOS." ;;
    403 | 429)
      look_at_page
      [ -n "$url" ] || stop "GitHub answers only 60 of these requests an hour for one internet address, and yours has used them up. Try again in an hour." ;;
    *) stop "GitHub didn't name the newest release (its answer was $code). Try again later." ;;
  esac
  [ -n "$want" ] || stop "GitHub names no checksum for $file, so it isn't installed."
  echo "Downloading $file..."
  curl -fsSL "$url" -o "$work/$file" || stop "The download didn't work."
  if command -v shasum >/dev/null 2>&1; then have=$(shasum -a 256 "$work/$file"); else have=$(sha256sum "$work/$file"); fi
  [ "${have%% *}" = "$want" ] || stop "The download is damaged: its checksum isn't the one GitHub names. Nothing was installed."
  mkdir "$work/new"
  case $file in *.zip) ditto -x -k "$work/$file" "$work/new" ;; *) tar -xzf "$work/$file" -C "$work/new" ;; esac
  [ -x "$work/new/$name/Contents/MacOS/launch" ] || stop "The download doesn't hold the app. Nothing was installed."
  into=${OCUT_APPS:-/Applications}
  if [ ! -w "$into" ]; then into="$HOME/Applications"; mkdir -p "$into"; fi
  # The old one is moved aside until the new one is in place.
  if [ -e "$into/$name" ]; then mv "$into/$name" "$work/old"; fi
  if ! mv "$work/new/$name" "$into/$name"; then [ ! -e "$work/old" ] || mv "$work/old" "$into/$name"; stop "The app couldn't be put into $into."; fi
  echo "Installed: $into/$name"
  echo "Open it from Launchpad or Finder, or with:"
  echo "  open \"$into/$name\""
}
# In a function, so that a download of this script that breaks off does nothing.
main
