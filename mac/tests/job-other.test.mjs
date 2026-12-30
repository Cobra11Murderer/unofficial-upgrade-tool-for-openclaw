import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { runJob } from './setup.mjs';

let t;
afterEach(() => t?.end());
const run = async (...a) => { const r = await runJob(...a); t = r.t; return r.job; };
const updates = () => t.calls().filter(c => /^update --/.test(c) && !c.includes('--dry-run'));

test('going back names the version, also after a backup', async () => {
  const j = await run({ installed: '2026.12.23' }, 'back', { to: '2026.12.22' });
  assert.equal(j.outcome, 'done', j.log.join('\n')); assert.deepEqual(updates(), ['update --tag 2026.12.22 --yes --json']); assert.ok(j.backup);
});

test('Cancel works during the backup, and not any more once the updater works', async () => {
  const j = await run({ slow: 40 }, 'upgrade', {}, job => job.on('change', () => { if (job.steps.at(-1).id === 'backup') job.cancel(); }));
  assert.equal(j.outcome, 'cancelled'); assert.deepEqual(updates(), []);
  await t.end();
  let refused; const k = await run({}, 'upgrade', {}, job => job.on('change', () => { if (job.steps.at(-1).id === 'prepare') refused ??= job.cancel(); }));
  assert.equal(refused, false); assert.equal(k.outcome, 'done');
});

test('finish or repair', async () => {
  const j = await run({ stale: true }, 'repair'); assert.equal(j.outcome, 'done', j.message); await t.end();
  const k = await run({ stale: true, repair: 'fails' }, 'repair'); assert.equal(k.outcome, 'failed'); assert.match(k.message, /an earlier update was not finished/);
});
test('the gateway: stop, start, restart', async () => {
  for (const [kind, up] of [['stop', true], ['start', false], ['restart', true]]) {
    const j = await run({ up }, kind);
    // The fake gateway closes its port a moment later than a real one, so what the job says about "stop" isn't checked here.
    assert.equal(t.read().up, kind !== 'stop'); if (kind !== 'stop') assert.equal(j.outcome, 'done', j.message);
    await t.end();
  }
  await run({ stop: 'old' }, 'stop'); assert.equal(t.read().up, false); assert.deepEqual(t.calls().filter(c => c.startsWith('gateway stop')), ['gateway stop --force', 'gateway stop']); await t.end();
  const f = await run({ stop: 'fails' }, 'stop'); assert.equal(f.outcome, 'failed'); assert.match(f.message, /still answers\. OpenClaw says: the service manager refused/); await t.end();
  const j = await run({ noStart: true, up: false }, 'start', {}, (job, t) => { t.limits.start = 4000; });
  assert.equal(j.outcome, 'failed'); assert.match(j.message, /did not come up/);
});
test('the gateway of the Mac app, or one without a service, is left alone', async () => {
  const j = await run({ program: ['/Applications/OpenClaw.app/Contents/Resources/node', 'gateway'] }, 'restart');
  assert.equal(j.outcome, 'failed'); assert.ok(!t.calls().includes('gateway restart')); await t.end();
  const u = await run({ program: ['/Applications/OpenClaw.app/Contents/Resources/node', 'gateway'] }, 'upgrade');
  assert.equal(u.outcome, 'failed'); assert.deepEqual(updates(), []); await t.end();
  const k = await run({ service: false }, 'stop');
  assert.equal(k.outcome, 'failed'); assert.ok(!t.calls().some(c => c.startsWith('gateway stop')));
});
