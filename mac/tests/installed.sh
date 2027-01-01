#!/bin/sh
# The command from the README on a Mac that has never seen the tool, with the release that is out. Then the same release
# the way a browser leaves it. Only for a computer that is thrown away afterwards, such as GitHub's.
#   THROWAWAY=yes sh mac/tests/installed.sh
set -eu
[ "${THROWAWAY:-}" = yes ] || { echo "This changes the computer it runs on. See the first lines of this file."; exit 2; }
cd "$(dirname "$0")/../.."
mkdir -p dist
name="Upgrade Tool for OpenClaw.app"
app="/Applications/$name"
window="$HOME/Library/Application Support/OpenClaw Upgrade Tool/window.json"
say() { echo; echo "######## $(date +%T) $*"; }
fail() { echo "FAILED: $*" >&2; exit 1; }
picture() { screencapture -x "dist/installed-$1.png" || echo "No picture of the screen."; }
[ ! -e "$app" ] || fail "the tool is on this Mac already"

command=$(tr -d '\r' < README.md | grep '^curl .*/mac/install\.sh | sh$' | head -1)
[ -n "$command" ] || fail "the README names no command"
say "$command"
sh -c "$command" || fail "installing"
version=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")
latest=$(curl -fsSL -o /dev/null -w '%{url_effective}' https://github.com/Cobra11Murderer/unofficial-upgrade-tool-for-openclaw/releases/latest)
echo "Installed: $version, newest release: ${latest##*/}"
[ "v$version" = "${latest##*/}" ] || fail "that isn't the newest release"
codesign --verify --deep --strict --verbose=2 "$app" || fail "the app's signature doesn't fit its files"
! xattr -r "$app" | grep -q quarantine || fail "macOS would ask about the app"

say "The same command again, over the tool that is there"
sh -c "$command" || fail "installing it again"
[ -x "$app/Contents/MacOS/launch" ] || fail "the app is gone"
ls /Applications | grep "Upgrade Tool"

say "The same without GitHub's list, which has no answer left for an address that asked too often"
if curl -fsSL -o /dev/null "https://github.com/Cobra11Murderer/unofficial-upgrade-tool-for-openclaw/releases/download/v$version/SHA256SUMS-mac.txt"; then
  node -e 'require("http").createServer((q, a) => { a.statusCode = 403; a.end("{}"); }).listen(18099, "127.0.0.1")' & busy=$!
  sleep 2; rm -rf "$app"; OCUT_GITHUB_URL=http://127.0.0.1:18099 sh mac/install.sh || { kill $busy; fail "installing without the list"; }
  kill $busy; [ "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$version" ] || fail "that isn't the newest release"
else case $version in 1.27.* | 1.28.*) echo "This release has no list of checksums yet." ;; *) fail "the release has no SHA256SUMS-mac.txt" ;; esac; fi

say "Opening it, on a Mac without OpenClaw"
open "$app"
for _ in $(seq 1 60); do [ -s "$window" ] && break; sleep 1; done
[ -s "$window" ] || { picture noopen; fail "the app didn't open its window"; }
sleep 15; picture window
node -e 'const w = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")), at = `http://127.0.0.1:${w.port}`, headers = { Cookie: `ocut=${w.key}`, Origin: at, "Content-Type": "application/json" };
  fetch(`${at}/api/hello`, { headers }).then(r => r.json()).then(async h => { console.log("The window answers:", h.tool, h.version, "pages open:", h.pages); await fetch(`${at}/api/quit`, { method: "POST", headers, body: "{}" }); process.exit(h.pages > 0 ? 0 : 1); }).catch(e => { console.error(e); process.exit(1); })' "$window" || fail "the window"
for _ in $(seq 1 20); do [ -e "$window" ] || break; sleep 1; done
[ ! -e "$window" ] || fail "the window didn't end"

say "The way a browser leaves it: marked as downloaded"
# Only shows what macOS says to it. Its question is a window of the system's, which nobody answers here.
spctl --status || sudo spctl --global-enable || true
spctl --status || true
rm -rf "$app"
file=OpenClawUpgradeTool-mac-$version.zip
curl -fsSL "https://github.com/Cobra11Murderer/unofficial-upgrade-tool-for-openclaw/releases/download/v$version/$file" -o "/tmp/$file"
xattr -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");Safari;$(uuidgen)" "/tmp/$file"
mkdir -p /tmp/unpacked; ditto -x -k "/tmp/$file" /tmp/unpacked
xattr -p com.apple.quarantine "/tmp/unpacked/$name" || xattr -r -w com.apple.quarantine "0081;$(printf %x "$(date +%s)");Safari;$(uuidgen)" "/tmp/unpacked/$name"
spctl --assess --type execute --verbose=2 "/tmp/unpacked/$name" || echo "(refused, as the README says)"
open "/tmp/unpacked/$name" & opening=$!
sleep 25; picture downloaded
kill $opening 2>/dev/null || true
if [ -s "$window" ]; then echo "macOS opened it without a word."; else echo "macOS didn't open it."; fi
say "The installer to double-click"
setup=OpenClawUpgradeTool-Setup-mac-$version.pkg
if curl -fsSL "https://github.com/Cobra11Murderer/unofficial-upgrade-tool-for-openclaw/releases/download/v$version/$setup" -o "/tmp/$setup"; then
  sudo installer -pkg "/tmp/$setup" -target / || fail "the installer"
  [ "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$version" ] || fail "the installer has another version"
  codesign --verify --deep --strict --verbose=2 "$app" || fail "after the installer, the app's signature doesn't fit its files"
elif [ "$version" = 1.27.0 ] || [ "$version" = 1.27.1 ]; then echo "This release has none yet."
else fail "the release has no $setup"; fi
say "Everything worked"
