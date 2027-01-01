import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { answerWith, runJob, setup } from './setup.mjs';

let t;
afterEach(() => t?.end());
const run = async (...a) => { const r = await runJob(...a); t = r.t; return r.job; };
const updates = () => t.calls().filter(c => /^update --/.test(c) && !c.includes('--dry-run'));

test('an upgrade makes a backup first, then updates, and watches the gateway', async () => {
  const j = await run({}, 'upgrade');
  assert.equal(j.outcome, 'done', j.log.join('\n'));
  assert.match(j.message, /OpenClaw 2026\.12\.23 runs\. The gateway was offline for 9s/);
  assert.equal(t.read().installed, '2026.12.23');
  const calls = t.calls(), backup = calls.findIndex(c => c.startsWith('backup create')), update = calls.findIndex(c => c === 'update --yes --json');
  assert.ok(backup >= 0 && update > backup, calls.join('\n'));
  assert.ok(fs.existsSync(j.backup));
  assert.deepEqual(j.steps.map(s => s.id), ['check', 'backup', 'prepare', 'validate', 'switch', 'healthy']);
  assert.ok(j.steps.every(s => s.state === 'done' && s.endedAt));
  const { readHistory } = await import('../lib/status.mjs');
  assert.equal(readHistory().at(-1).status, 'succeeded');
  assert.match(fs.readFileSync(j.logFile, 'utf8'), /staging: prepare:install/);
});

test('without a backup nothing goes on before an answer, and Cancel changes nothing', async () => {
  const j = await run({ backup: 'fails' }, 'upgrade', {}, answerWith('cancel'));
  assert.equal(j.outcome, 'cancelled'); assert.deepEqual(updates(), []); assert.equal(t.read().installed, '2026.12.22');
  assert.match(j.log.join('\n'), /a file changed while it was read/);
});
test('no answer counts as Cancel', async () => {
  const j = await run({ backup: 'fails' }, 'upgrade', {}, (job, t) => { t.limits.answer = 100; });
  assert.equal(j.outcome, 'cancelled'); assert.deepEqual(updates(), []);
});
test('the backup can be tried again', async () => {
  const j = await run({ backup: 'fails once' }, 'upgrade', {}, answerWith('again'));
  assert.equal(j.outcome, 'done'); assert.ok(j.backup);
});
test('it can go on without a backup, and says so in its steps', async () => {
  const j = await run({ backup: 'fails' }, 'upgrade', {}, answerWith('without'));
  assert.equal(j.outcome, 'done'); assert.equal(j.backup, ''); assert.equal(j.steps.find(s => s.id === 'backup').state, 'skipped');
});
test('a backup that OpenClaw could not verify is none', async () => {
  const j = await run({ backup: 'unverified' }, 'backup');
  assert.equal(j.outcome, 'failed');
});
test('a backup folder that cannot be made is a failed backup, not a crash', async () => {
  t = await setup(); fs.writeFileSync(path.join(t.dir, 'backups'), 'a file');
  const { startJob } = await import('../lib/job.mjs'), j = startJob('backup'); await j.done;
  assert.equal(j.outcome, 'failed'); assert.match(j.message, /^The backup failed: the folder .* can't be made/);
});
test('an older OpenClaw that lacks an option of the backup still gets one', async () => {
  const j = await run({ backup: 'old' }, 'backup');
  assert.equal(j.outcome, 'done', j.message); assert.equal(t.calls().filter(c => c.startsWith('backup create')).length, 2);
});

// What a backup that is ended leaves behind holds keys: half an archive, and a copy of the settings and databases.
const left = () => [path.join(t.dir, 'backups'), os.tmpdir()].flatMap(d => fs.readdirSync(d)).filter(n => /^\.?openclaw-backup-/.test(n));
test('a backup that takes too long is ended, and nothing of it is left', async () => {
  const { limits } = await import('../lib/job.mjs'), usual = limits.backup; limits.backup = 2500;
  let made; const j = await run({ backup: 'hangs' }, 'backup', {}, (job, t) => { const look = setInterval(() => { if (t.read().hangs) { made = fs.existsSync(t.read().hangs); clearInterval(look); } }, 50); });
  limits.backup = usual; assert.equal(j.outcome, 'failed'); assert.match(j.message, /it wasn't done after/); assert.equal(made, true); assert.deepEqual(left(), []);
});
test('nor of one that is cancelled', async () => {
  const j = await run({ backup: 'hangs' }, 'backup', {}, (job, t) => { const look = setInterval(() => { if (t.read().hangs) { clearInterval(look); job.cancel(); } }, 50); });
  assert.equal(j.outcome, 'cancelled', j.message); assert.deepEqual(left(), []);
});
test('only what is of that time goes, and nothing while another backup is at work', async () => {
  t = await setup(); const { removeCutOff } = await import('../lib/job.mjs'), { DatabaseSync } = await import('node:sqlite'), dir = path.join(t.dir, 'backups'), id = '-1c8c-4143-aa87-29778ef8383a';
  const names = [`openclaw-backup-owned-aaaaaaaa${id}`, `openclaw-backup-retired-bbbbbbbb${id}`, 'openclaw-backup-of-mine', `openclaw-backup-owned-aaaaaaaa${id}-2`];
  fs.mkdirSync(path.join(dir, '.openclaw-backup-publish-x'), { recursive: true }); fs.writeFileSync(path.join(dir, 'my-openclaw-backup.tar.gz'), 'x');
  for (const n of names) { fs.mkdirSync(path.join(os.tmpdir(), n)); fs.writeFileSync(path.join(os.tmpdir(), n, 'config-0'), 'keys'); } fs.writeFileSync(path.join(os.tmpdir(), names[1], 'owner.sqlite'), '');
  assert.deepEqual(await removeCutOff(dir, 0, Date.now() - 3600000), [], 'too new'); assert.deepEqual(await removeCutOff(dir, Date.now() + 3600000), [], 'too old'); assert.equal(left().length, 5);
  const d = new DatabaseSync(path.join(os.tmpdir(), names[0], 'owner.sqlite')); d.exec('BEGIN EXCLUSIVE');
  assert.deepEqual((await removeCutOff(dir, 0)).map(p => path.basename(p)), [names[1]]); d.exec('ROLLBACK'); d.close();
  assert.deepEqual((await removeCutOff(dir, 0)).map(p => path.basename(p)), [names[0], '.openclaw-backup-publish-x']); assert.deepEqual(left().sort(), names.slice(2).sort()); assert.ok(fs.existsSync(path.join(dir, 'my-openclaw-backup.tar.gz')));
});
