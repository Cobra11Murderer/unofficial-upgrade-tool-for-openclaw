// The things that change something: an upgrade, going back, a backup, restarting the gateway. One at a time.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backupDir, duration, openclaw, openclawJson, readable, redact, sleep, tilde, toolDir } from './system.mjs';
import { addHistory, checkBefore, probe, readStatus, reasonText } from './status.mjs';
import { restore } from './restore.mjs';

const minutes = n => n * 60000;
// The tests shorten these.
export const limits = { backup: minutes(30), answer: minutes(30), update: minutes(75), settle: minutes(20), start: minutes(15), steadyMs: 30000, pollMs: 3000 };
const titles = { upgrade: 'Upgrade', back: 'Going back', backup: 'Backup', restore: 'Putting a backup back', repair: 'Finish or repair', restart: 'Restart', start: 'Start', stop: 'Stop' };

export class Job extends EventEmitter {
  constructor(kind, { to = '', from = '' } = {}) {
    super();
    Object.assign(this, { kind, to, from, title: titles[kind], startedAt: Date.now(), endedAt: 0, steps: [], log: [], ask: null, outcome: '', message: '', canCancel: true, backup: '', offlineMs: null });
    this.abort = new AbortController();
    try {
      const dir = path.join(toolDir(), 'logs');
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const old = fs.readdirSync(dir).filter(n => /^\d{4}-.*\.log$/.test(n)).sort();
      for (const n of old.slice(0, Math.max(0, old.length - 29))) fs.rmSync(path.join(dir, n), { force: true });
      this.logFile = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${kind}.log`);
    } catch {}
  }
  view() {
    const { kind, to, from, title, startedAt, endedAt, steps, ask, outcome, message, canCancel, backup, offlineMs, logFile } = this;
    return { kind, to, from, title, startedAt, endedAt, steps, ask: ask && { id: ask.id, text: ask.text, options: ask.options }, outcome, message, canCancel, backup, offlineMs, logFile: tilde(logFile) };
  }
  changed() { this.emit('change'); }
  say(text) {
    const line = `${new Date().toTimeString().slice(0, 8)}  ${redact(text).trimEnd()}`;
    this.log.push(line);
    if (this.log.length > 3000) this.log.splice(0, 500);
    if (this.logFile) try { fs.appendFileSync(this.logFile, `${line}\n`, { mode: 0o600 }); } catch {}
    this.emit('line', line);
  }
  step(id, text) {
    const now = this.steps.at(-1);
    if (now?.id === id) { if (now.text !== text) { now.text = text; this.changed(); } return; }
    if (now && !now.endedAt) { now.endedAt = Date.now(); now.state = 'done'; }
    this.steps.push({ id, text, state: 'running', startedAt: Date.now(), endedAt: 0 });
    this.say(`== ${text}`); this.changed();
  }
  endStep(state) { const s = this.steps.at(-1); if (s && !s.endedAt) { s.endedAt = Date.now(); s.state = state; } }
  finish(outcome, message) {
    if (this.outcome) return;
    this.endStep(outcome === 'done' || outcome === 'prepared' ? 'done' : 'failed');
    Object.assign(this, { outcome, message: redact(message), endedAt: Date.now(), ask: null, canCancel: false });
    this.say(`${this.title}: ${message}`); this.changed(); this.emit('end');
  }
  // Waits for a click. Without an answer it's the last option, which has to be the one that changes nothing.
  question(text, options) {
    return new Promise(resolve => {
      const id = Math.random().toString(36).slice(2), done = value => { clearTimeout(timer); this.ask = null; this.say(`Answer: ${options.find(o => o.value === value)?.label}`); this.changed(); resolve(value); };
      const timer = setTimeout(() => { this.say('Nobody answered.'); done(options.at(-1).value); }, limits.answer);
      this.ask = { id, text, options, done };
      this.say(text); this.changed();
    });
  }
  answer(id, value) { if (this.ask?.id !== id || !this.ask.options.some(o => o.value === value)) return false; this.ask.done(value); return true; }
  cancel() {
    if (!this.canCancel || this.outcome) return false;
    this.say('Cancel was clicked.'); this.abort.abort();
    if (this.ask) this.ask.done(this.ask.options.at(-1).value);
    return true;
  }
}

// Keeps the Mac from falling asleep until this program ends or the job is over.
function stayAwake() {
  if (process.platform !== 'darwin') return () => {};
  try { const p = spawn('/usr/bin/caffeinate', ['-i', '-m', '-w', String(process.pid)], { stdio: 'ignore' }); p.on('error', () => {}); return () => p.kill(); } catch { return () => {}; }
}

export function startJob(kind, options = {}) {
  const job = new Job(kind, options), awake = stayAwake();
  const work = { upgrade: change, back: change, backup: onlyBackup, restore, repair, restart: gateway, start: gateway, stop: gateway }[kind];
  job.done = (async () => {
    try { await work(job, options); } catch (e) { job.finish('failed', `Something in this tool went wrong: ${e.message}`); }
    if (!job.outcome) job.finish('failed', 'It ended without a result.');
    awake();
    return job;
  })();
  return job;
}

// --- Backup
// What backups that were ended left behind, made between the two times: half an archive in the backup folder, and in the
// folder for temporary files a copy of OpenClaw's settings and databases, with the keys in them. A backup at work keeps
// its owner.sqlite locked: then nothing of that time goes. Returns what is gone.
async function atWork(owner) {
  if (!fs.existsSync(owner)) return false;
  try {
    const { DatabaseSync } = await import('node:sqlite'), d = new DatabaseSync(owner, { timeout: 0 });
    try { d.exec('BEGIN EXCLUSIVE'); d.exec('ROLLBACK'); return false; } finally { d.close(); }
  } catch { return true; }
}
export async function removeCutOff(dir, since, before = Infinity) {
  const look = (where, name) => {
    try {
      return fs.readdirSync(where).filter(n => name.test(n)).map(n => path.join(where, n)).filter(p => {
        const s = fs.lstatSync(p), at = s.birthtimeMs || s.ctimeMs;
        return s.isDirectory() && (!process.getuid || s.uid === process.getuid()) && at >= since && at <= before;
      });
    } catch { return []; }
  };
  const copies = look(os.tmpdir(), /^openclaw-backup-(owned|retired)-([a-z0-9]{6}|[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12})$/i), gone = [];
  let busy = false;
  for (const c of copies) if (await atWork(path.join(c, 'owner.sqlite'))) busy = true; else gone.push(c);
  if (!busy) gone.push(...look(dir, /^\.openclaw-backup-publish-/));
  return gone.filter(p => { try { fs.rmSync(p, { recursive: true, force: true }); return true; } catch { return false; } });
}
async function makeBackup(job) {
  const dir = backupDir();
  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (e) { return { why: `the folder ${tilde(dir)} can't be made (${e.code ?? e.message})` }; }
  const args = ['backup', 'create', '--output', dir, '--verify', '--json'], options = { timeoutMs: limits.backup, signal: job.abort.signal, onLine: (l, from) => { if (from === 'err' && !/^Backup progress:/.test(l)) job.say(l); } }, since = Date.now() - 1000;
  // OpenClaw's own copies from before each change of the databases' format would only make it bigger. Older versions don't know the option.
  let r = await openclawJson([...args, '--exclude-migration-backups'], options);
  if (r.code !== 0 && /unknown option/i.test(r.err + r.out)) r = await openclawJson(args, options);
  if (job.abort.signal.aborted) { await removeCutOff(dir, since); return { cancelled: true }; }
  const file = r.value?.archivePath;
  if (r.code === 0 && file && r.value.verified !== false && fs.existsSync(file)) {
    try { fs.chmodSync(file, 0o600); } catch {}
    job.backup = file; job.say(`Backup: ${tilde(file)} (${readable(fs.statSync(file).size)})`); job.changed();
    for (const p of await removeCutOff(dir, 0, Date.now() - 24 * 3600000)) job.say(`Removed what an earlier backup that was cut off had left behind: ${tilde(p)}`);
    return { file };
  }
  await removeCutOff(dir, since);
  return { why: r.timedOut ? `it wasn't done after ${duration(limits.backup)}` : redact((r.err || r.out).trim().split('\n').filter(l => !/^Backup progress:/.test(l)).slice(-2).join(' ')) || `the command ended with ${r.code}` };
}
async function onlyBackup(job) {
  job.step('backup', 'Making a backup, and checking that it can be read');
  const b = await makeBackup(job);
  job.finish(b.file ? 'done' : b.cancelled ? 'cancelled' : 'failed', b.file ? `Backup made: ${tilde(b.file)}` : b.cancelled ? 'Cancelled. There is no new backup.' : `The backup failed: ${b.why}`);
}

// --- Upgrade and going back. OpenClaw's own updater does the change: it prepares the new version next to the running
// one, starts it on trial, and returns to the old version if it doesn't come up.
const phases = [
  [/^requested/, 'prepare', "OpenClaw's updater looks at this Mac"],
  [/^staging/, 'prepare', 'Downloading and preparing the new version', true],
  [/^validating/, 'validate', 'Checking that the new version runs here', true],
  [/^(activating|restarting)/, 'switch', 'Switching. The gateway is offline for a moment'],
  [/^verifying/, 'verify', 'The new version starts'],
];
async function change(job, { skipCheck } = {}) {
  const back = job.kind === 'back';
  job.step('check', 'Looking whether anything speaks against it');
  const before = await readStatus();
  job.from = before.installed;
  if (!before.installed) return job.finish('failed', 'OpenClaw was not found on this Mac.');
  if (!job.to) job.to = before.latest;
  if (!skipCheck) {
    const { checks } = await checkBefore(before, job.to, job.kind);
    for (const c of checks) job.say(`${{ ok: 'ok  ', warn: 'note', stop: 'STOP' }[c.level]}  ${c.text}`);
    const stop = checks.find(c => c.level === 'stop');
    if (stop) return job.finish('failed', `Nothing was changed. ${stop.text}`);
  }
  if (job.abort.signal.aborted) return job.finish('cancelled', 'Cancelled. Nothing was changed.');
  const meanwhile = text => before.gateway?.up ? `${text}. The gateway keeps running` : text;

  for (;;) {
    job.step('backup', meanwhile('Making a backup, and checking that it can be read'));
    const b = await makeBackup(job);
    if (b.file) break;
    if (b.cancelled) return job.finish('cancelled', 'Cancelled. Nothing was changed.');
    const answer = await job.question(`The backup failed: ${b.why}. Nothing has been changed yet${before.gateway?.up ? ', and the gateway runs as before' : ''}.`,
      [{ value: 'again', label: 'Try again' }, { value: 'without', label: 'Go on without a new backup' }, { value: 'cancel', label: 'Cancel' }]);
    if (answer === 'again') continue;
    if (answer === 'without' && !job.abort.signal.aborted) { job.endStep('skipped'); break; }
    return job.finish('cancelled', 'Cancelled because there was no backup. Nothing was changed.');
  }
  // From here on it belongs to the updater. Ending that in the middle is what makes updates get stuck.
  if (job.abort.signal.aborted) return job.finish('cancelled', 'Cancelled. Nothing was changed.');
  job.canCancel = false;
  job.step('prepare', phases[0][2]);
  const r = await openclawJson(['update', ...(back ? ['--tag', job.to] : []), '--yes', '--json'], {
    timeoutMs: limits.update,
    onLine: (l, from) => { if (from !== 'err') return; job.say(l); const p = phases.find(([m]) => m.test(l.trim())); if (p) job.step(p[1], p[3] ? meanwhile(p[2]) : p[2]); },
  });
  const done = await settle(job, r, before);
  record(job, before, done);
  if (done.outcome) return job.finish(done.outcome, done.message);

  job.step('healthy', 'Watching whether the gateway stays up');
  const h = await steady(before.gateway?.url);
  const after = await readStatus();
  const runs = after.gateway?.version || after.installed;
  const offline = job.offlineMs ? ` The gateway was offline for ${duration(job.offlineMs)}.` : '';
  if (!h) return job.finish('failed', `OpenClaw ${job.to} is installed, but its gateway didn't become ready within ${duration(limits.start)}. Look at the log, or go back to ${job.from}.`);
  if (runs !== job.to) return job.finish('failed', `The updater reported success, but OpenClaw ${runs || 'of an unknown version'} is running, not ${job.to}.`);
  job.finish('done', `OpenClaw ${job.to} runs.${offline}`);
}
const runOf = v => v?.run ?? (v?.runId ? v : null);
// What really became of it. The updater can end with "no error" while the new version is only prepared: with the
// gateway off, it takes over at the gateway's next start. So its record counts, not how the command ended.
async function settle(job, r, before) {
  const id = runOf(r.value)?.runId ?? '';
  if (r.value?.status === 'error') return { outcome: 'failed', message: `Nothing was changed: ${reasonText(r.value)}` };
  const until = Date.now() + limits.settle;
  let run = runOf(r.value), started = false;
  for (;;) {
    if (run?.status && run.status !== 'running') break;
    const s = (await openclawJson(['update', 'status', '--json'], { timeoutMs: 90000 })).value;
    const seen = [s?.activeRun, s?.lastRun].find(x => x && (id ? x.runId === id : x.createdAtMs >= job.startedAt - 1000));
    run = seen ?? run;
    if (run?.status && run.status !== 'running') break;
    if (s?.releaseStatus?.trial?.phase === 'pending' && !started) {
      const answers = await probe(before.gateway?.url);
      if (!answers.up) {
        if (!before.gateway?.service) return { outcome: 'prepared', message: `OpenClaw ${job.to} is ready and takes over when you start the gateway. It isn't a service of this Mac, so this tool can't start it.` };
        started = true;
        job.step('switch', 'The gateway was off. Starting it with the new version');
        await openclaw(['gateway', 'start'], { timeoutMs: limits.start, onLine: l => job.say(l) });
      }
    }
    if (Date.now() > until) return { outcome: 'unsure', message: `OpenClaw's updater hasn't said how it ended. ${r.timedOut ? `It was still working after ${duration(limits.update)}.` : `The command ended with ${r.code}.`} Use Finish or repair.` };
    await sleep(limits.pollMs);
  }
  job.offlineMs = run.downtimeMs ?? null; job.runStatus = run.status;
  if (run.status === 'succeeded') return {};
  if (run.status === 'skipped' && /readiness-unverified|still-starting/.test(run.reason ?? '')) return {};
  if (run.status === 'skipped' && run.reason === 'already-current') return { outcome: 'done', message: `OpenClaw ${before.installed} was installed already.` };
  if (run.status === 'rolled-back') return { outcome: 'returned', message: `OpenClaw ${job.to} didn't work here, so the updater went back to ${run.after?.version || before.installed}: ${reasonText(run)}` };
  return { outcome: 'failed', message: `It didn't work: ${reasonText(run)}` };
}
function record(job, before, done) {
  addHistory({ at: new Date().toISOString(), kind: job.kind, from: before.installed, to: job.to, status: job.runStatus ?? done.outcome ?? 'succeeded', offlineMs: job.offlineMs, backup: job.backup });
}
// True once the gateway has answered as ready for a while without a gap.
export async function steady(url, max = limits.start) {
  const until = Date.now() + max;
  let since = 0;
  while (Date.now() < until) {
    if ((await probe(url)).ready) { since ||= Date.now(); if (Date.now() - since >= limits.steadyMs) return true; } else since = 0;
    await sleep(Math.min(limits.pollMs, 2000));
  }
  return false;
}

async function repair(job) {
  job.canCancel = false;
  job.step('repair', "OpenClaw's updater finishes or repairs its last update");
  const r = await openclawJson(['update', 'repair', '--yes', '--json'], { timeoutMs: limits.update, onLine: (l, from) => { if (from === 'err') job.say(l); } });
  const run = runOf(r.value);
  if (r.code !== 0 || r.value?.status === 'error' || run?.status === 'failed') return job.finish('failed', `The repair didn't work: ${reasonText(r.value) === 'no reason given' ? redact(r.err.trim().split('\n').at(-1)) || `the command ended with ${r.code}` : reasonText(r.value)}`);
  const s = await readStatus();
  if (s.active || s.repair === 'stale') return job.finish('failed', 'The update is still not finished. OpenClaw says more with: openclaw update status');
  job.finish('done', `Finished. OpenClaw ${s.installed} is installed${s.gateway?.ready ? ', and the gateway runs' : ', and the gateway is not running'}.`);
}

// How long to wait after `gateway start`. The command gives up on a slow start before the gateway does (exit code 2).
export const patience = r => r.code === 0 || r.code === 2 ? limits.start : Math.min(limits.start, minutes(2));
// Outside of Terminal, OpenClaw stops a gateway only with --force. It still ends in an orderly way. Older versions may
// not know that option for "stop".
export async function stopService(job) {
  const options = { timeoutMs: limits.start, onLine: l => job.say(l) }, r = await openclaw(['gateway', 'stop', '--force'], options);
  return r.code !== 0 && /unknown option/i.test(r.err + r.out) ? openclaw(['gateway', 'stop'], options) : r;
}
async function gateway(job) {
  job.canCancel = false;
  job.step('gateway', { restart: 'Restarting the gateway', start: 'Starting the gateway', stop: 'Stopping the gateway' }[job.kind]);
  const s = await readStatus();
  if (s.gateway?.byApp) return job.finish('failed', "This gateway belongs to OpenClaw's Mac app. Start and stop it there.");
  if (!s.gateway?.service) return job.finish('failed', "The gateway isn't a service of this Mac, so this tool can't do that. OpenClaw makes it one with: openclaw gateway install");
  const stop = job.kind === 'stop', r = stop ? await stopService(job) : await openclaw(['gateway', job.kind], { timeoutMs: limits.start, onLine: l => job.say(l) });
  if (stop) {
    const p = await probe(s.gateway.url), why = redact((r.err || r.out).trim().split('\n').at(-1) ?? '');
    return job.finish(p.up ? 'failed' : 'done', p.up ? `The gateway still answers.${r.code !== 0 && why ? ` OpenClaw says: ${why}` : ''}` : 'The gateway is stopped. It starts again when you log in, or with Start.');
  }
  job.step('healthy', 'Waiting until the gateway is ready');
  const until = Date.now() + patience(r);
  while (Date.now() < until) { if ((await probe(s.gateway.url)).ready) return job.finish('done', 'The gateway runs.'); await sleep(limits.pollMs); }
  job.finish('failed', `The gateway didn't become ready. ${redact((r.err || r.out).trim().split('\n').at(-1) ?? '')}`);
}
