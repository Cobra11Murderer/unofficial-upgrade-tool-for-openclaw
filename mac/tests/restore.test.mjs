import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { setup } from './setup.mjs';

let t;
afterEach(() => t?.end());
const name = '2026-12-30T10-00-00.000-06-00-openclaw-backup.tar.gz';
const live = (...p) => path.join(t.dir, '.openclaw', ...p), read = f => { try { return fs.readFileSync(live(f), 'utf8'); } catch { return null; } };
const put = (dir, files) => { for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); } };
const tree = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => { const p = path.join(e.parentPath, e.name); return `${path.relative(dir, p).replaceAll('\\', '/')}=${fs.readFileSync(p, 'utf8')}`; }).sort();
const plugin = '{"dependencies":{"x":"1"}}', other = '{"dependencies":{"x":"2"}}';
const today = { 'openclaw.json': 'today', 'agents/main/chat': 'today', 'npm/packages': 'installed', 'logs/gateway.log': 'today', 'service-env/gateway.env': 'service',
  'extensions/a/package.json': plugin, 'extensions/a/node_modules/x/index.js': 'x1', 'extensions/b/package.json': other, 'extensions/b/node_modules/x/index.js': 'x2' };
const holds = { 'openclaw.json': 'then', 'agents/main/chat': 'then', 'logs/gateway.log': 'then', 'extensions/a/package.json': plugin, 'extensions/b/package.json': plugin };
// A Mac with one backup, and one restore of it from start to end.
async function mac(state = {}) { t = await setup({ holds, ...state }); put(live(), today); put(path.join(t.dir, 'backups'), { [name]: 'x'.repeat(5000) }); return t; }
async function run(what = name, watch) { const { startJob } = await import('../lib/job.mjs'), j = startJob('restore', { name: what }); watch?.(j); await j.done; return j; }
const left = () => fs.readdirSync(t.dir).filter(n => n.startsWith('.openclaw-')), aside = async () => (await import('../lib/restore.mjs')).listSetAside();
const stops = () => t.calls().filter(c => c.startsWith('gateway stop')).length;
// Nothing may have moved, and the gateway never stopped.
async function untouched(j, why) { assert.equal(j.outcome, 'failed', j.message); assert.match(j.message, /^Nothing was changed/); assert.match(j.message, why); assert.deepEqual(tree(live()).filter(f => !f.startsWith('state/')), Object.entries(today).map(([f, x]) => `${f}=${x}`).sort()); assert.deepEqual(left(), []); assert.deepEqual(await aside(), []); }

test('a backup takes the place of what is there, and that is set aside', async () => {
  await mac(); const j = await run();
  assert.equal(j.outcome, 'done', j.log.join('\n')); assert.match(j.message, /^The backup from .* is back\. The gateway was offline for \d+s\. What it replaced is in /);
  assert.equal(read('openclaw.json'), 'then'); assert.equal(read('agents/main/chat'), 'then');
  // What backups never hold, and this Mac's own, is still there.
  assert.equal(read('npm/packages'), 'installed'); assert.equal(read('service-env/gateway.env'), 'service'); assert.equal(read('logs/gateway.log'), 'today');
  assert.equal(read('extensions/a/node_modules/x/index.js'), 'x1', 'the packages of a plugin that is the same');
  assert.equal(read('extensions/b/node_modules/x/index.js'), null, 'not those of another version'); assert.match(j.log.join('\n'), /openclaw plugins update b/); assert.match(j.message, /A plugin needs its packages again/);
  const [was, ...more] = await aside(); assert.equal(more.length, 0); assert.equal(fs.readFileSync(path.join(was.path, 'openclaw.json'), 'utf8'), 'today'); assert.equal(was.version, '2026.12.22');
  assert.deepEqual(left(), [], 'no unpacked copy is left');
  const calls = t.calls(), at = w => calls.findIndex(c => c.startsWith(w));
  assert.ok(at('backup restore') < at('gateway stop') && at('gateway stop') < at('doctor') && at('doctor') < at('gateway start'), calls.join('\n'));
  assert.equal(t.read().doctor, 'external', 'doctor leaves the service alone'); assert.equal(t.read().doctorSaw, 'then'); assert.equal(t.read().up, true);
});
test('what was set aside can be put back in the same way', async () => {
  await mac(); await run(); const [was] = await aside(); await new Promise(r => setTimeout(r, 1100));
  const j = await run(was.name); assert.equal(j.outcome, 'done', j.log.join('\n')); assert.match(j.message, /^What was there before is back/);
  assert.equal(read('openclaw.json'), 'today'); assert.equal(read('npm/packages'), 'installed'); assert.equal(read('service-env/gateway.env'), 'service');
  assert.equal(read('extensions/a/node_modules/x/index.js'), 'x1'); assert.equal(read('extensions/b/node_modules/x/index.js'), 'x2');
  const { deleteBackup } = await import('../lib/restore.mjs'); assert.throws(() => deleteBackup('tmp')); assert.throws(() => deleteBackup(''));
  const now = await aside(); assert.equal(now.length, 1); assert.notEqual(now[0].name, was.name); assert.equal(fs.readFileSync(path.join(now[0].path, 'openclaw.json'), 'utf8'), 'then'); assert.deepEqual(left(), []);
  deleteBackup(now[0].name); assert.deepEqual(await aside(), []); assert.equal(read('openclaw.json'), 'today'); assert.deepEqual(fs.readdirSync(path.join(t.dir, 'backups')), [name]);
});
test("if the gateway doesn't come up with it, everything is as it was before", async () => {
  await mac({ badBackup: true }); const before = tree(live()); t.limits.start = 2500;
  const j = await run(); assert.equal(j.outcome, 'returned', j.message); assert.match(j.message, /didn't come up with this backup\. the gateway did not come up\. Everything is as it was before, and the gateway runs/);
  assert.deepEqual(tree(live()), before); assert.deepEqual(left(), []); assert.deepEqual(await aside(), []); assert.equal(t.read().up, true);
  assert.deepEqual(j.steps.slice(-2).map(s => `${s.id} ${s.state}`), ['healthy failed', 'undo done']);
});
test('a doctor that complains is no reason to give up', async () => {
  await mac({ doctorFails: true }); const j = await run(); assert.equal(j.outcome, 'done', j.message); assert.equal(read('openclaw.json'), 'then');
});
for (const [what, state, why] of [
  ['that is cut off', { restore: 'bad' }, /can't be put back: Backup archive verification failed: the archive is cut off/], ['of the settings only', { restore: 'part' }, /doesn't hold all of OpenClaw's data/],
  ['of another Mac', { madeFor: '/Users/somebody/.openclaw' }, /from another Mac or another user/], ['of a newer OpenClaw', { madeBy: '2026.12.23' }, /from OpenClaw 2026\.12\.23, and the 2026\.12\.22 installed here/],
  ['with an OpenClaw that is too old for it', { restore: 'old' }, /can't unpack backups yet/],
]) test(`a backup ${what} changes nothing, and the gateway runs on`, async () => { await mac(state); const j = await run(); await untouched(j, why); assert.equal(stops(), 0); });
test('nor is anything changed if the gateway is not ours to stop', async () => {
  await mac({ service: false }); await untouched(await run(), /isn't a service of this Mac/); assert.equal(stops(), 0); assert.ok(!t.calls().some(c => c.startsWith('backup restore')));
});
test("or if it doesn't stop", async () => { await mac({ stop: 'fails' }); t.limits.start = 2500; await untouched(await run(), /the gateway didn't stop\. the service manager refused/); assert.equal(t.calls().at(-1), 'gateway start', 'it could still end later'); });
test('or for a name that is no backup', async () => { await mac(); await untouched(await run('../state.json'), /isn't there any more/); });
test('cancelling while it unpacks changes nothing and leaves nothing', async () => {
  await mac({ restore: 'hangs' }); const before = tree(live());
  const j = await run(name, job => { const look = setInterval(() => { if (t.read().hangs) { clearInterval(look); job.cancel(); } }, 50); });
  assert.equal(j.outcome, 'cancelled', j.message); assert.deepEqual(tree(live()), before); assert.deepEqual(left(), []); assert.equal(stops(), 0);
});
test('without a service, the gateway is left to whoever starts it', async () => {
  await mac({ service: false, up: false }); const j = await run(); assert.equal(j.outcome, 'done', j.message); assert.match(j.message, /Start the gateway where you usually do/); assert.equal(read('openclaw.json'), 'then'); assert.ok(!t.calls().some(c => /^gateway (start|stop)/.test(c)));
});
test('what OpenClaw keeps elsewhere is named, and its copy is kept', async () => {
  await mac({ outside: '/somewhere/workspace' }); const j = await run(); assert.equal(j.outcome, 'done'); assert.match(j.message, /keeps elsewhere wasn't put back/); assert.match(j.log.join('\n'), /\/somewhere\/workspace\. The copies are in .*not-put-back-/);
  assert.deepEqual(left(), []); assert.equal((await aside()).length, 1); assert.equal(fs.readdirSync(path.join(t.dir, 'backups')).filter(n => n.startsWith('not-put-back-')).length, 1);
});
test('a workspace inside of it is no such thing, by whatever name the backup calls the folder', async () => {
  await mac(); const link = path.join(t.dir, 'link'); fs.symlinkSync(t.dir, link, 'junction'); const other = path.join(link, '.openclaw');
  t.set({ calledLive: other, outside: path.join(other, 'workspace') }); const j = await run();
  assert.equal(j.outcome, 'done', j.message); assert.doesNotMatch(j.message, /wasn't put back/); assert.equal(read('openclaw.json'), 'then'); assert.deepEqual(left(), []);
});
test('the copy of one that was cut off long ago goes, and nothing else', async () => {
  await mac(); const old = new Date(Date.now() - 86400000);
  for (const [n, at] of [['.openclaw-restoring-2026-12-01-101010', old], ['.openclaw-restoring-2026-12-31-101010', new Date()], ['.openclaw-restoring-of-mine', old]]) { put(path.join(t.dir, n), { keys: 'x' }); fs.utimesSync(path.join(t.dir, n), at, at); }
  assert.equal((await run()).outcome, 'done'); assert.deepEqual(left(), ['.openclaw-restoring-2026-12-31-101010', '.openclaw-restoring-of-mine']);
});
