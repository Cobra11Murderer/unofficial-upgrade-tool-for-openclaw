// A stand-in for the openclaw command. What it is and does stands in $FAKE/state.json. All of it is invented; only the
// shape of the answers follows OpenClaw 2026.12.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const file = path.join(process.env.FAKE, 'state.json'), args = process.argv.slice(2);
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const save = change => { const s = { ...read(), ...change }; fs.writeFileSync(`${file}.new`, JSON.stringify(s)); fs.renameSync(`${file}.new`, file); return s; };
const out = v => process.stdout.write(`${typeof v === 'string' ? v : JSON.stringify(v, null, 2)}\n`), err = t => process.stderr.write(`${t}\n`);
const quit = async code => { await Promise.all([process.stdout, process.stderr].map(s => new Promise(r => s.write('', r)))); process.exit(code); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const s = read(), is = (...w) => w.every((x, i) => args[i] === x), after = n => args[args.indexOf(n) + 1];
fs.appendFileSync(path.join(process.env.FAKE, 'calls.log'), `${args.join(' ')}\n`);
const slow = s.slow ?? 5;
const run = more => ({ runId: 'run-1', createdAtMs: Date.now(), trigger: 'cli', phase: 'finished', status: 'succeeded', reason: null, origin: { cause: 'none' }, target: { kind: 'package', version: s.latest }, before: { version: s.installed }, after: {}, steps: [], downtimeMs: null, ...more });

if (is('--version')) out(`OpenClaw ${s.installed} (abc1234)`);
else if (is('gateway', 'status')) {
  out({ cli: { version: s.installed }, service: { loaded: s.service, command: s.service ? { programArguments: s.program ?? ['/opt/homebrew/bin/node', '/opt/homebrew/lib/node_modules/openclaw/dist/index.js', 'gateway'] } : null },
    config: { cli: { valid: s.configValid ?? true } }, gateway: { port: s.port, controlUiLinks: { httpUrl: `http://127.0.0.1:${s.port}/` }, version: null } });
} else if (is('gateway')) {
  if (args[1] === 'stop' && s.stop === 'old' && args.includes('--force')) { err("error: unknown option '--force'"); await quit(1); }
  if (args[1] === 'stop' && s.stop !== 'old' && !args.includes('--force')) { err('This stops a running gateway. Use --force if you mean it.'); await quit(1); }
  if (args[1] === 'stop' && s.stop === 'fails') { err('the service manager refused'); await quit(1); }
  if (args[1] !== 'stop' && (s.noStart || (s.badBackup && /then/.test(fs.readFileSync(path.join(process.env.OPENCLAW_STATE_DIR, 'openclaw.json'), 'utf8'))))) { err('the gateway did not come up'); await quit(1); }
  save({ up: args[1] !== 'stop', ...(s.trial && args[1] !== 'stop' ? { installed: s.trial, running: s.trial, trial: '', last: run({ after: { version: s.trial }, downtimeMs: 4000 }), activeRun: null } : { running: s.installed }) });
} else if (is('update', 'status')) {
  if (s.noise) out('Warning: something harmless');
  out({ update: { installKind: 'package' }, channel: { value: s.channel ?? 'stable' }, availability: { available: s.installed !== s.latest, latestVersion: s.installed !== s.latest ? s.latest : null },
    releaseStatus: { cli: { version: s.installed }, gateway: s.up ? { kind: 'responding', version: s.running ?? s.installed } : { kind: 'unavailable' }, ...(s.trial ? { trial: { phase: 'pending', version: s.trial } } : {}) },
    activeRun: s.activeRun ?? null, lastRun: s.last ?? null, ...(s.stale ? { staleRun: { runId: 'run-0' } } : {}) });
} else if (is('update', 'repair')) {
  if (s.repair === 'fails') { out({ status: 'error', reason: 'update-recovery-pending' }); await quit(1); }
  save({ stale: false, activeRun: null }); out(run());
} else if (is('update') && args.includes('--dry-run')) {
  if (s.dry === 'refuses') { out({ status: 'error', reason: 'gateway-stop-unverified', failedStep: { stderrTail: 'inspection is unavailable' } }); await quit(1); }
  out({ run: run({ status: 'skipped', reason: 'dry-run' }), dryRun: true, notes: s.notes ?? [] });
} else if (is('update')) {
  const to = args.includes('--tag') ? after('--tag') : s.latest;
  for (const l of ['requested', 'staging: prepare:pack', 'staging: prepare:install', 'validating']) { err(l); await wait(slow * 10); }
  const how = s.update ?? 'ok', id = { target: { kind: 'package', version: to } };
  if (how === 'error') { out({ status: 'error', reason: 'invalid-config' }); await quit(1); }
  if (how === 'fails') { const r = run({ ...id, status: 'failed', reason: 'global-install-failed', steps: [{ step: 'staging', status: 'failed', failureFacts: [{ code: 'x', message: 'npm error network token=abcdef123456' }] }] }); save({ last: r }); out(r); await quit(1); }
  if (!s.up) { const r = run({ ...id, phase: 'activating', status: 'running' }); save({ trial: to, activeRun: r }); out(r); await quit(0); }
  err('restarting: waiting-for-active-work'); save({ up: false }); await wait(slow * 20);
  if (how === 'returns') { const r = run({ ...id, status: 'rolled-back', reason: 'restart-unhealthy', after: { version: s.installed }, downtimeMs: 9000 }); save({ up: true, last: r }); out(r); await quit(1); }
  const r = run({ ...id, after: { version: to }, downtimeMs: 9400 });
  // The command is gone without an answer, and the updater goes on in the background.
  if (how === 'silent') { save({ activeRun: { ...r, status: 'running', phase: 'restarting' } }); setTimeout(() => save({ installed: to, running: to, up: true, activeRun: null, last: r }), slow * 60); }
  else { save({ installed: how === 'liar' ? s.installed : to, running: how === 'liar' ? s.installed : to, up: how !== 'dead', last: r }); err('finished: waiting-for-active-work'); out(r); }
} else if (is('backup', 'create')) {
  if (s.backup === 'old' && args.includes('--exclude-migration-backups')) { err("error: unknown option '--exclude-migration-backups'"); await quit(1); }
  await wait(slow * 10);
  if (s.backup === 'fails' || s.backup === 'fails once') { if (s.backup === 'fails once') save({ backup: 'ok' }); err('Backup progress: stage=x'); err('Error: a file changed while it was read'); await quit(1); }
  if (s.backup === 'hangs') {
    const { DatabaseSync } = await import('node:sqlite'), half = path.join(after('--output'), '.openclaw-backup-publish-1'), copy = path.join(os.tmpdir(), `openclaw-backup-owned-${crypto.randomUUID()}`);
    for (const d of [half, copy]) fs.mkdirSync(d); fs.writeFileSync(path.join(half, 'archive.tar.gz.tmp'), 'half'); fs.writeFileSync(path.join(copy, 'config-0'), 'keys');
    const own = new DatabaseSync(path.join(copy, 'owner.sqlite')); own.exec('BEGIN EXCLUSIVE'); save({ hangs: copy }); await wait(600000); own.close();
  }
  const archivePath = path.join(after('--output'), `${new Date().toISOString().replace(/:/g, '-')}-openclaw-backup.tar.gz`);
  fs.writeFileSync(archivePath, 'x'.repeat(5000)); out({ archivePath, verified: s.backup !== 'unverified' });
} else if (is('backup', 'restore')) {
  if (s.restore === 'old') { err("error: unknown command 'restore'"); await quit(1); }
  const to = after('--target'), root = '2026-12-30T10-00-00.000-06-00-openclaw-backup', live = s.madeFor ?? process.env.OPENCLAW_STATE_DIR, state = `${root}/payload/posix/home/.openclaw`;
  fs.mkdirSync(to);
  if (s.restore === 'hangs') { save({ hangs: to }); await wait(600000); }
  if (s.restore === 'bad') { fs.rmSync(to, { recursive: true }); out({ ok: false, error: { message: 'Backup archive verification failed: the archive is cut off' } }); await quit(1); }
  const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(to, state, f)), { recursive: true }); fs.writeFileSync(path.join(to, state, f), text); };
  for (const [f, text] of Object.entries(s.holds ?? { 'openclaw.json': 'then' })) put(f, text);
  const assets = [{ kind: s.restore === 'part' ? 'config' : 'state', sourcePath: live, archivePath: state }, ...(s.outside ? [{ kind: 'workspace', sourcePath: s.outside, archivePath: `${root}/payload/x` }] : [])];
  fs.writeFileSync(path.join(to, root, 'manifest.json'), JSON.stringify({ schemaVersion: 1, createdAt: '2026-12-30T16:00:00Z', archiveRoot: root, runtimeVersion: s.madeBy ?? s.installed, paths: { stateDir: s.calledLive ?? live }, assets }));
  out({ ok: true, archiveRoot: root, targetPath: to });
} else if (is('doctor')) { save({ doctor: process.env.OPENCLAW_SERVICE_REPAIR_POLICY ?? 'none', doctorSaw: fs.readFileSync(path.join(process.env.OPENCLAW_STATE_DIR, 'openclaw.json'), 'utf8') }); if (s.doctorFails) await quit(1);
} else if (is('dashboard')) out(`http://127.0.0.1:${s.port}/#token=very-secret`);
else { err(`unknown command ${args.join(' ')}`); await quit(1); }
