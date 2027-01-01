#!/usr/bin/env node
// Unofficial Upgrade Tool for OpenClaw, the version for macOS. Not made or endorsed by the OpenClaw Foundation.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { readable, sleep, tilde, toolDir } from './lib/system.mjs';
import { startJob } from './lib/job.mjs';
import { checkRestore, deleteBackup, restoreChoices } from './lib/restore.mjs';
import { checkBefore, goBackList, listBackups, readHoles, readStatus } from './lib/status.mjs';
import { openInBrowser, openWindow, serve, version } from './lib/server.mjs';

const help = `Unofficial Upgrade Tool for OpenClaw ${version} (macOS)

  openclaw-upgrade-tool                  opens the window
  openclaw-upgrade-tool status           what is installed, and whether the gateway runs
  openclaw-upgrade-tool check [version]  looks whether anything speaks against an upgrade; changes nothing
  openclaw-upgrade-tool upgrade          backup, upgrade, check. Asks first; --yes doesn't
  openclaw-upgrade-tool back [version]   goes back to an earlier version; without one, lists them
  openclaw-upgrade-tool backup           makes a backup and checks it
  openclaw-upgrade-tool restore [number] puts a backup back; without a number, lists them
  openclaw-upgrade-tool delete <number>  deletes a backup, or what a restore has set aside
  openclaw-upgrade-tool repair           finishes or repairs an update that was cut off
  openclaw-upgrade-tool restart | start | stop   the gateway
`;
const marks = { ok: ' ok ', warn: 'note', stop: 'STOP' };
const say = t => process.stdout.write(`${t}\n`);

async function follow(job) {
  job.on('line', say);
  job.on('change', async () => {
    const ask = job.ask;
    if (!ask || ask.shown) return;
    ask.shown = true;
    if (!process.stdin.isTTY) { say('Nobody is there to answer, so nothing is changed.'); return job.answer(ask.id, ask.options.at(-1).value); }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const n = Number(await rl.question(`${ask.options.map((o, i) => `  ${i + 1}  ${o.label}`).join('\n')}\nYour choice: `));
    rl.close(); job.answer(ask.id, (ask.options[n - 1] ?? ask.options.at(-1)).value);
  });
  // The first Ctrl+C cancels, as long as that is safe. After that the updater has to finish.
  process.on('SIGINT', () => { if (!job.cancel()) say("OpenClaw's updater is working. Let it finish: ending it now is what makes an update get stuck."); });
  await job.done;
  return ['done', 'prepared'].includes(job.outcome) ? 0 : 1;
}
async function sure(question, args) {
  if (args.includes('--yes')) return true;
  if (!process.stdin.isTTY) { say('Add --yes to go on without being asked.'); return false; }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question(`${question} [y/N] `); rl.close();
  return /^y(es)?$/i.test(a.trim());
}
function showStatus(s) {
  if (s.problem === 'none') return say('OpenClaw was not found on this Mac.');
  if (s.problem === 'app') return say("Only OpenClaw's Mac app was found. It updates itself.");
  if (s.problem) return say(`OpenClaw's command (${tilde(s.cli)}) doesn't answer: ${s.why}`);
  say(`OpenClaw ${s.installed}  (${tilde(s.cli)})`);
  say(s.update ? `Newest: ${s.latest}` : s.latest ? 'That is the newest.' : 'The newest version is not known right now.');
  say(`Gateway: ${s.gateway.ready ? 'runs' : s.gateway.up ? 'starting, or not ready' : 'off'}${s.gateway.version && s.gateway.version !== s.installed ? `, with version ${s.gateway.version}` : ''}  (${s.gateway.url})`);
  if (s.trial) say(`OpenClaw ${s.trial} is prepared and takes over when the gateway starts.`);
  if (s.repair) say('The last update is not finished: openclaw-upgrade-tool repair');
  const b = listBackups(); say(b.length ? `Backups: ${b.length}, the newest from ${new Date(b[0].at).toLocaleString()} (${readable(b[0].bytes)})` : 'Backups: none yet');
}
function showChecks(c) { for (const x of c.checks) say(`[${marks[x.level]}] ${x.text}`); return !c.checks.some(x => x.level === 'stop'); }

// What the app does when it's opened: brings the window back, or starts it as a program of its own and ends.
async function open() {
  const there = await openWindow();
  if (there) { openInBrowser(there); return 0; }
  fs.mkdirSync(toolDir(), { recursive: true, mode: 0o700 });
  const log = path.join(toolDir(), 'window.log'), to = fs.openSync(log, 'w', 0o600);
  const p = spawn(process.execPath, [fileURLToPath(import.meta.url), 'window'], { detached: true, stdio: ['ignore', to, to], windowsHide: true });
  let ended = false; p.on('exit', () => { ended = true; }); p.on('error', () => { ended = true; }); p.unref();
  for (let i = 0; i < 50 && !ended; i++) { if (await openWindow()) return 0; await sleep(200); }
  say(`The window didn't open. ${tilde(log)} says more.`); return 1;
}

async function main([what = 'window', ...args]) {
  const given = args.find(a => !a.startsWith('-'));
  if (['help', '--help', '-h'].includes(what)) { say(help); return 0; }
  if (['version', '--version', '-v'].includes(what)) { say(version); return 0; }
  if (what === 'open') return open();
  if (what === 'window') {
    const there = await openWindow();
    if (there) { openInBrowser(there); say('The window is open already.'); return 0; }
    const w = await serve(); openInBrowser(w.url);
    say(`The window is open in your browser.${process.stdout.isTTY ? ` If it isn't, open this address, which works once: ${w.url}` : ''}`);
    process.on('SIGINT', () => { if (w.job && !w.job.outcome) say('Something is still running. It ends by itself when that is done.'); else w.close(); });
    await w.whenClosed; return 0;
  }
  if (what === 'status') { const s = await readStatus(); showStatus(s); const h = s.problem ? null : await readHoles(s); if (h?.text) say(h.text); return s.problem ? 1 : 0; }
  if (['backup', 'repair', 'restart', 'start', 'stop'].includes(what)) return follow(startJob(what));
  if (what === 'restore' || what === 'delete') {
    const list = restoreChoices();
    if (!given) {
      list.forEach((b, i) => say(`  ${i + 1}  ${new Date(b.at).toLocaleString()}  ${b.folder ? 'what was there before a restore' : `backup, ${readable(b.bytes)}`}`));
      say(list.length ? `Then: openclaw-upgrade-tool ${what} <number>` : 'There is no backup yet.'); return 0;
    }
    const pick = list.find(b => b.name === given) ?? (/^\d{1,4}$/.test(given) ? list[given - 1] : null);
    if (!pick) { say('There is no such backup. Without a number, this lists them.'); return 1; }
    if (what === 'delete') {
      if (!await sure(`Delete ${pick.folder ? 'what was there before the restore of' : 'the backup from'} ${new Date(pick.at).toLocaleString()} for good?`, args)) { say('Nothing was deleted.'); return 1; }
      deleteBackup(pick.name); say(`Deleted: ${tilde(pick.path)}`); return 0;
    }
    const s = await readStatus();
    if (s.problem) { showStatus(s); return 1; }
    say(`${pick.folder ? 'What was there before the restore of' : 'The backup from'} ${new Date(pick.at).toLocaleString()}`);
    if (!showChecks(checkRestore(s, pick.name))) return 1;
    if (!await sure('Put it back?', args)) { say('Nothing was changed.'); return 1; }
    return follow(startJob('restore', { name: pick.name }));
  }
  if (['check', 'upgrade', 'back'].includes(what)) {
    const s = await readStatus();
    if (s.problem) { showStatus(s); return 1; }
    const kind = what === 'back' ? 'back' : 'upgrade';
    if (kind === 'back' && !given) { for (const v of await goBackList(s)) say(`  ${v.version}${v.ranHere ? '  (ran here before)' : ''}`); say('Then: openclaw-upgrade-tool back <version>'); return 0; }
    if (kind === 'upgrade' && !given && !s.update) { say(`OpenClaw ${s.installed} is the newest.`); return 0; }
    const to = given ?? s.latest;
    if (what === 'upgrade' && given && given !== s.latest) { say(`An upgrade goes to the newest version, ${s.latest}. For another one: openclaw-upgrade-tool back <version>`); return 1; }
    say(`OpenClaw ${s.installed} -> ${to}`);
    if (!showChecks(await checkBefore(s, to, kind))) return 1;
    if (what === 'check') return 0;
    if (!await sure(`${kind === 'back' ? 'Go back' : 'Upgrade'} to OpenClaw ${to}?`, args)) { say('Nothing was changed.'); return 1; }
    return follow(startJob(kind, { to, skipCheck: true }));
  }
  say(help); return 2;
}
main(process.argv.slice(2)).then(code => { process.exitCode = code; setTimeout(() => process.exit(code), 500).unref(); }, e => { console.error(`It didn't work: ${e.message}`); process.exit(1); });
