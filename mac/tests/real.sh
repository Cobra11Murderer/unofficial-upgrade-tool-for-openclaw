#!/bin/sh
# The whole tool with a real OpenClaw: install an older version, upgrade it, go back, stop and start the gateway.
# Only for a computer that is thrown away afterwards, such as GitHub's: it installs OpenClaw and sets it up.
#   THROWAWAY=yes sh mac/tests/real.sh            on a Mac, with the gateway as a real launchd service
#   THROWAWAY=yes BY_HAND=yes sh mac/tests/real.sh   elsewhere, with a gateway that was started by hand
set -eu
[ "${THROWAWAY:-}" = yes ] || { echo "This changes the computer it runs on. See the first lines of this file."; exit 2; }
[ ! -e "$HOME/.openclaw" ] || { echo "There is an OpenClaw on this computer already."; exit 2; }
here=$(cd "$(dirname "$0")/.." && pwd)
export OPENCLAW_NO_AUTO_UPDATE=1 OCUT_NO_BROWSER=1
tool() { node "$here/openclaw-upgrade-tool.mjs" "$@" < /dev/null; }
say() { echo; echo "######## $(date +%T) $*"; }
fail() { echo "FAILED: $*" >&2; exit 1; }
port=18789
ready() { for _ in $(seq 1 "$1"); do curl -fs -m 3 "http://127.0.0.1:$port/readyz" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
is() { tool status | tee /tmp/ocut-status; grep -q "^OpenClaw $1 " /tmp/ocut-status || fail "OpenClaw $1 should be installed"; grep -q "^Gateway: $2" /tmp/ocut-status || fail "the gateway should be: $2"; }

new=$(npm view openclaw dist-tags.latest)
old=$(npm view openclaw versions --json | node -e 'const v = JSON.parse(require("fs").readFileSync(0, "utf8")).filter(x => /^\d+\.\d+\.\d+$/.test(x)); console.log(v.filter(x => x !== process.argv[1] && x.localeCompare(process.argv[1], "en", { numeric: true }) < 0).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1))' "$new")
say "Installing OpenClaw $old; the newest is $new"
npm install -g "openclaw@$old" --allow-scripts=openclaw 2>&1 | tail -3
openclaw config set gateway.mode local; openclaw config set gateway.bind loopback; openclaw config set gateway.auth.mode none
if [ -n "${BY_HAND:-}" ]; then nohup openclaw gateway > /tmp/ocut-gateway.log 2>&1 & else openclaw gateway install; openclaw gateway start || true; fi
ready 180 || fail "the gateway of $old didn't start"
is "$old" runs

if [ "$(uname -s)" = Darwin ]; then
  say "The app"
  sh "$here/build.sh" "$here/../dist"
  mkdir -p "$HOME/Applications"; ditto -x -k "$(ls "$here"/../dist/OpenClawUpgradeTool-mac-*.zip)" "$HOME/Applications"
  # "open" hands the environment on to the app, and here the browser is to open.
  env -u OCUT_NO_BROWSER open "$HOME/Applications/Upgrade Tool for OpenClaw.app"
  window="$HOME/Library/Application Support/OpenClaw Upgrade Tool/window.json"
  for _ in $(seq 1 60); do [ -s "$window" ] && break; sleep 1; done
  [ -s "$window" ] || fail "the app didn't open its window"
  cat > /tmp/ocut-pages.mjs <<'JS'
import fs from 'node:fs';
const w = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
for (let i = 0; i < 90; i++) {
  const h = await (await fetch(`http://127.0.0.1:${w.port}/api/hello`, { headers: { Cookie: `ocut=${w.key}` } })).json();
  if (h.pages > 0) { console.log(`The page is open in the browser (after ${i} s).`); process.exit(0); }
  await new Promise(r => setTimeout(r, 1000));
}
process.exit(1);
JS
  shown=yes; node /tmp/ocut-pages.mjs "$window" || shown=no
  sleep 8; screencapture -x "$here/../dist/mac-screen.png" || echo "No picture of the screen."
  [ $shown = yes ] || fail "the page didn't open in the browser"
  node -e 'const w = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")), at = `http://127.0.0.1:${w.port}`, headers = { Cookie: `ocut=${w.key}`, Origin: at, "Content-Type": "application/json" };
    fetch(`${at}/api/hello`, { headers }).then(r => r.json()).then(async h => { console.log("The window answers:", h.tool, h.version); const c = await (await fetch(`${at}/api/check`, { method: "POST", headers, body: "{}" })).json(); console.log(c.checks.map(x => `${x.level}  ${x.text}`).join("\n")); await fetch(`${at}/api/quit`, { method: "POST", headers, body: "{}" }); if (!c.checks.length || c.checks.some(x => x.level === "stop")) process.exit(1); }).catch(e => { console.error(e); process.exit(1); })' "$window" || fail "the window's check"
fi

say "Check"; tool check || fail "the check found something that speaks against it"
say "Upgrade"; tool upgrade --yes || fail "the upgrade"
is "$new" runs
ls -l "$HOME/OpenClawBackups"; [ "$(ls "$HOME/OpenClawBackups" | wc -l)" -eq 1 ] || fail "there should be one backup"
say "Going back"
if tool back "$old" --yes; then is "$old" runs
else
  # Allowed only for one reason: the newer version has changed the data.
  tool check "$old" > /dev/null 2>&1 || true
  tool back "$old" --yes 2>&1 | grep -q "can't read today's data" || fail "going back"
  echo "Going back isn't possible between these two versions, and the tool said why."; is "$new" runs
fi
if [ -z "${BY_HAND:-}" ]; then
  say "Stop, start, restart"
  tool stop || fail "stop"; ready 1 && fail "the gateway still answers"
  tool start || fail "start"; tool restart || fail "restart"; ready 5 || fail "the gateway should run"
  say "Put a backup back, and then what was there before"
  note="$HOME/.openclaw/ocut-note" backups="$HOME/OpenClawBackups"; rm -f "$note"
  tool backup || fail "the backup"; echo later > "$note"
  tool restore "$(ls "$backups" | grep 'openclaw-backup.tar.gz$' | sort | tail -1)" --yes || fail "putting the backup back"
  ready 5 || fail "the gateway should run with the backup"; [ ! -e "$note" ] || fail "the backup isn't what is there"
  [ "$(cat "$backups"/before-restore-*/ocut-note)" = later ] || fail "what was there before should be set aside"
  tool restore "$(ls "$backups" | grep '^before-restore-')" --yes || fail "putting back what was there before"
  ready 5 || fail "the gateway should run again"; [ "$(cat "$note")" = later ] || fail "what was there before isn't back"
  tool restore; ls -A "$HOME" | grep '^\.openclaw-' && fail "a copy was left behind"
fi
say "Everything worked"
