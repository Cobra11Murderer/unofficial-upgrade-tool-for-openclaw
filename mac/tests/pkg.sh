#!/bin/sh
# The installer to double-click (.pkg) on a Mac: what it shows, what it puts where, and that it and install.sh can replace
# each other's app. Only for a computer that is thrown away afterwards, such as GitHub's.
#   THROWAWAY=yes sh mac/tests/pkg.sh
set -eu
[ "${THROWAWAY:-}" = yes ] || { echo "This changes the computer it runs on. See the first lines of this file."; exit 2; }
cd "$(dirname "$0")/../.."
name="Upgrade Tool for OpenClaw.app"; app="/Applications/$name"; other="$HOME/Downloads/elsewhere"
id=io.github.cobra11murderer.upgrade-tool-for-openclaw
window="$HOME/Library/Application Support/OpenClaw Upgrade Tool/window.json"
work=$(mktemp -d); server=; trap 'rm -rf "$work"; [ -z "$server" ] || kill "$server" 2>/dev/null || true' EXIT
say() { echo; echo "######## $(date +%T) $*"; }
fail() { echo "FAILED: $*" >&2; exit 1; }
picture() { screencapture -x "dist/pkg-$1.png" || echo "No picture of the screen."; }
version_of() { plutil -extract CFBundleShortVersionString raw "$1/Contents/Info.plist"; }
[ ! -e "$app" ] || fail "the tool is on this Mac already"

sh mac/build.sh dist
version=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' mac/package.json)
pkg="$PWD/dist/OpenClawUpgradeTool-Setup-mac-$version.pkg"; zip="$PWD/dist/OpenClawUpgradeTool-mac-$version.zip"
ls -l "$pkg" "$zip"

say "What's in it"
pkgutil --expand "$pkg" "$work/parts"
cat "$work/parts/Distribution"; cat "$work/parts/app.pkg/PackageInfo"
! grep -rq '@VERSION@' "$work/parts/Distribution" "$work/parts/Resources" || fail "a page doesn't name the version"
! grep -q '<relocate>.*<bundle' "$work/parts/app.pkg/PackageInfo" || fail "it would look for the app elsewhere"
pkgutil --payload-files "$pkg" | grep -Ev '/(lib|ui)/' || fail "it's empty"

say "What it looks like"
open "$pkg"; sleep 15; picture window
killall Installer 2>/dev/null || echo "The Installer app wasn't open."

say "Installing it over an old app, with a second copy elsewhere"
ditto -x -k "$zip" /Applications; plutil -replace CFBundleShortVersionString -string 99.0.0 "$app/Contents/Info.plist"; plutil -replace CFBundleVersion -string 99.0.0 "$app/Contents/Info.plist"
echo old > "$app/Contents/Resources/tool/left-over.txt"
mkdir -p "$other"; ditto -x -k "$zip" "$other"; echo mine > "$other/$name/Contents/mark.txt"
installed() {
  [ "$(version_of "$app")" = "$version" ] || fail "$1: the version is $(version_of "$app")"
  [ ! -e "$app/Contents/Resources/tool/left-over.txt" ] || fail "$1: a file of the old app is still there"
  codesign --verify --deep --strict --verbose=2 "$app" || fail "$1: the app's signature doesn't fit its files"
  ! xattr -r "$app" | grep -q quarantine || fail "$1: macOS would ask about the app"
  [ -z "$(find "$app" ! -user "$(id -un)" | head -1)" ] || { find "$app" ! -user "$(id -un)" -exec ls -ld {} + | head -5; fail "$1: the app belongs to somebody else"; }
  [ -x "$app/Contents/MacOS/launch" ] || fail "$1: the app can't be started"
  echo "ok: $1"
}
# As a browser leaves it. "installer" doesn't ask about that, the window does (see the picture below).
xattr -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");Safari;$(uuidgen)" "$pkg"
sudo installer -pkg "$pkg" -target / || fail "installing"
installed "the installer, over a newer app"
[ -e "$other/$name/Contents/mark.txt" ] || fail "the copy elsewhere was touched"
pkgutil --pkg-info "$id"

say "install.sh over it, and the installer again over that"
node -e 'const http = require("http"), fs = require("fs"), { createHash } = require("crypto"), [pkg, zip, out] = process.argv.slice(1);
  const s = http.createServer((q, a) => q.url.startsWith("/file/") ? a.end(fs.readFileSync(q.url.endsWith(".zip") ? zip : pkg)) : a.end(JSON.stringify({ tag_name: "v0", assets: [pkg, zip].map(f => ({ name: f.split("/").pop(), digest: "sha256:" + createHash("sha256").update(fs.readFileSync(f)).digest("hex"), browser_download_url: `http://127.0.0.1:${s.address().port}/file/${f.split("/").pop()}` })) })));
  s.listen(0, "127.0.0.1", () => fs.writeFileSync(out, `http://127.0.0.1:${s.address().port}`));' "$pkg" "$zip" "$work/at" & server=$!
for _ in $(seq 1 30); do [ -s "$work/at" ] && break; sleep 1; done
echo old > "$app/Contents/Resources/tool/left-over.txt"
OCUT_GITHUB_URL=$(cat "$work/at") sh mac/install.sh || fail "install.sh"
installed "install.sh, over the installer's app"
echo old > "$app/Contents/Resources/tool/left-over.txt"
sudo installer -pkg "$pkg" -target / || fail "installing again"
installed "the installer, over the app of install.sh"

say "Opening the app"
open "$app"
for _ in $(seq 1 60); do [ -s "$window" ] && break; sleep 1; done
[ -s "$window" ] || { picture noopen; fail "the app didn't open its window"; }
node -e 'const w = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")), at = `http://127.0.0.1:${w.port}`, headers = { Cookie: `ocut=${w.key}`, Origin: at, "Content-Type": "application/json" };
  fetch(`${at}/api/hello`, { headers }).then(r => r.json()).then(async h => { console.log("The window answers:", h.tool, h.version); await fetch(`${at}/api/quit`, { method: "POST", headers, body: "{}" }); process.exit(h.version === process.argv[2] ? 0 : 1); }).catch(e => { console.error(e); process.exit(1); })' "$window" "$version" || fail "the window"
for _ in $(seq 1 20); do [ -e "$window" ] || break; sleep 1; done

say "What macOS says to it after a download with a browser"
# Only shows it. The answer is up to a window of the system's, which nobody clicks here.
spctl --status || sudo spctl --global-enable || true
spctl --assess --type install --verbose=2 "$pkg" || echo "(refused, as the README says)"
open "$pkg" & opening=$!
sleep 20; picture downloaded
kill $opening 2>/dev/null || true; killall Installer 2>/dev/null || true
xattr -d com.apple.quarantine "$pkg"

rm -rf "$app" "$other"; sudo pkgutil --forget "$id"
say "Everything worked"
