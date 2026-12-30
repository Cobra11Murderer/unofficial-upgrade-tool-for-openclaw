import assert from 'node:assert/strict';
import fs from 'node:fs';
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
