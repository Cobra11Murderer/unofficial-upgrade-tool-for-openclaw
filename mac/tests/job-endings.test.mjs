import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { runJob } from './setup.mjs';

let t;
afterEach(() => t?.end());
const run = async (...a) => { const r = await runJob(...a); t = r.t; return r.job; };
const updates = () => t.calls().filter(c => /^update --/.test(c) && !c.includes('--dry-run'));

test('gateway off and no service: the new version is only prepared, and that is what it says', async () => {
  const j = await run({ up: false, service: false }, 'upgrade');
  assert.equal(j.outcome, 'prepared', j.message); assert.match(j.message, /takes over when you start the gateway/);
  assert.ok(!t.calls().some(c => c.startsWith('gateway start')));
});
test('gateway off, but a service: it is started, and the new version runs', async () => {
  const j = await run({ up: false }, 'upgrade');
  assert.equal(j.outcome, 'done', j.log.join('\n')); assert.ok(t.calls().includes('gateway start')); assert.equal(t.read().running, '2026.12.23');
});
test('the updater went back by itself', async () => {
  const j = await run({ update: 'returns' }, 'upgrade');
  assert.equal(j.outcome, 'returned'); assert.match(j.message, /went back to 2026\.12\.22: the gateway did not come up/);
});
test('the updater failed: the reason is shown, without secrets', async () => {
  const j = await run({ update: 'fails' }, 'upgrade');
  assert.equal(j.outcome, 'failed'); assert.match(j.message, /global-install-failed.*npm error network/); assert.doesNotMatch(j.message, /abcdef123456/);
});
test('the updater refused', async () => {
  const j = await run({ update: 'error' }, 'upgrade');
  assert.equal(j.outcome, 'failed'); assert.match(j.message, /^Nothing was changed: OpenClaw's settings have a mistake/);
});
test('the command ends without an answer while the updater goes on: its record is waited for', async () => {
  const j = await run({ update: 'silent' }, 'upgrade');
  assert.equal(j.outcome, 'done', j.log.join('\n')); assert.equal(t.read().installed, '2026.12.23');
});
test('"succeeded" is not believed when the old version still runs', async () => {
  const j = await run({ update: 'liar' }, 'upgrade');
  assert.equal(j.outcome, 'failed'); assert.match(j.message, /reported success, but OpenClaw 2026\.12\.22 is running/);
});
test('"succeeded" is not believed when the gateway stays off', async () => {
  const j = await run({ update: 'dead' }, 'upgrade', {}, (job, t) => { t.limits.start = 400; });
  assert.equal(j.outcome, 'failed'); assert.match(j.message, /didn't become ready/);
});
test('a check that says stop ends it before the backup', async () => {
  const j = await run({ configValid: false }, 'upgrade');
  assert.equal(j.outcome, 'failed'); assert.match(j.message, /^Nothing was changed/); assert.ok(!t.calls().some(c => c.startsWith('backup'))); assert.deepEqual(updates(), []);
});
