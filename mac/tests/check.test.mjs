import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, test } from 'node:test';
import { setup } from './setup.mjs';

let t;
afterEach(() => t?.end());
async function check(state, kind = 'upgrade', to, before) {
  t = await setup(state); before?.();
  const { checkBefore, readStatus } = await import('../lib/status.mjs'), s = await readStatus();
  const c = await checkBefore(s, to ?? s.latest, kind);
  return { s, ...c, stops: c.checks.filter(x => x.level === 'stop').map(x => x.text), warns: c.checks.filter(x => x.level === 'warn').map(x => x.text), oks: c.checks.filter(x => x.level === 'ok').map(x => x.text) };
}
function database(file, format) { fs.mkdirSync(path.dirname(file), { recursive: true }); const d = new DatabaseSync(file); d.exec(`PRAGMA user_version = ${format}`); d.close(); }

test('nothing speaks against an ordinary upgrade', async () => {
  const c = await check({});
  assert.deepEqual(c.stops, []); assert.deepEqual(c.warns, []);
  assert.ok(c.oks.some(x => /^Closes 1 known security hole \(high\)/.test(x)), c.oks.join('\n'));
  assert.equal(c.s.installed, '2026.12.22'); assert.equal(c.s.update, true); assert.equal(c.s.gateway.ready, true);
  assert.ok(!t.calls().some(x => /^(backup|gateway (start|stop|restart)|update --yes)/.test(x)), 'the check changed something');
});
test('text before the answer does not matter', async () => { const c = await check({ noise: true }); assert.equal(c.s.installed, '2026.12.22'); });
test('settings with a mistake, an unfinished update and a refusal are stops', async () => {
  let c = await check({ configValid: false }); assert.match(c.stops.join(), /config validate/); await t.end();
  c = await check({ activeRun: { runId: 'x', status: 'running' } }); assert.match(c.stops.join(), /Another update/); await t.end();
  c = await check({ dry: 'refuses' }); assert.match(c.stops.join(), /updater refuses: it can't stop the gateway safely/);
});
test('of several Node.js, the one next to the openclaw command counts', async () => {
  t = await setup({}); const { commandPath, forgetPath } = await import('../lib/system.mjs'), before = { ...process.env };
  const own = path.join(t.dir, 'own'), other = path.join(t.dir, 'other');
  for (const d of [own, other]) { fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'node'), '#!/bin/sh\necho v1.2.3\n', { mode: 0o755 }); }
  fs.writeFileSync(path.join(own, 'openclaw'), '#!/bin/sh\n', { mode: 0o755 });
  try {
    process.env.PATH = [other, own, before.PATH].join(path.delimiter); delete process.env.OCUT_OPENCLAW; forgetPath();
    const dirs = (await commandPath()).split(path.delimiter);
    assert.equal(dirs[0], own); assert.equal(dirs.filter(d => d === own).length, 1); assert.ok(dirs.includes(other));
    fs.rmSync(path.join(own, 'node')); assert.equal((await commandPath()).split(path.delimiter)[0], other, 'without a Node.js beside it, the usual order');
  } finally { process.env.PATH = before.PATH; process.env.OCUT_OPENCLAW = before.OCUT_OPENCLAW; forgetPath(); }
});
test("the gateway's own Node.js is looked at too", { skip: process.platform === 'win32' && 'needs a shell script as a program' }, async () => {
  const service = v => () => { const f = path.join(t.dir, 'node'); fs.writeFileSync(f, `#!/bin/sh\necho v${v}\n`, { mode: 0o755 }); t.set({ program: [f, 'index.js', 'gateway'] }); };
  let c = await check({}, 'upgrade', undefined, service('20.1.0'));
  assert.equal(c.stops.length, 1); assert.match(c.stops[0], /needs Node\.js >=22\.0\.0, and the gateway runs on 20\.1\.0\. Update that Node\.js first/); await t.end();
  c = await check({}, 'upgrade', undefined, service('23.4.5'));
  assert.deepEqual(c.stops, []); assert.ok(c.oks.some(x => /^Node\.js 23\.4\.5 and [\d.]+ fit\.$/.test(x)), c.oks.join('\n'));
});
test('a Node.js that is too old is a stop', async () => {
  const c = await check({}, 'upgrade', undefined, () => { const info = t.web.info; t.web.info = v => ({ ...info(v), engines: { node: '>=98.0.0' } }); });
  assert.match(c.stops.join(), /needs Node\.js >=98/);
});
test('a gateway that is starting, off, or not a service', async () => {
  let c = await check({ notReady: true }); assert.match(c.warns.join(), /isn't ready \(startup\)/); await t.end();
  c = await check({ up: false }); assert.match(c.warns.join(), /The new version starts it at the end/); await t.end();
  c = await check({ up: false, service: false }); assert.match(c.warns.join(), /when you start the gateway yourself/); await t.end();
  c = await check({ service: false }); assert.match(c.warns.join(), /doesn't run as a service/);
});
test("the Mac app's gateway is left alone", async () => {
  const c = await check({ program: ['/Applications/OpenClaw.app/Contents/Resources/node'] });
  assert.equal(c.checks.length, 1); assert.match(c.stops[0], /Mac app/);
});
test('going back to a version that cannot read the databases is stopped, to one that can it is not', async () => {
  const databases = () => { const d = path.join(t.dir, '.openclaw'); database(path.join(d, 'state', 'openclaw.sqlite'), 42); database(path.join(d, 'agents', 'main', 'agent', 'openclaw-agent.sqlite'), 43); };
  let c = await check({ installed: '2026.12.23' }, 'back', '2026.11.35', databases);
  assert.match(c.stops.join(), /can't read today's data: the agents' databases need format 43 now, and it knows up to 30/); await t.end();
  c = await check({ installed: '2026.12.23' }, 'back', '2026.12.22', databases);
  assert.deepEqual(c.stops, []); assert.ok(c.oks.some(x => /can read today's data/.test(x))); assert.ok(c.warns.some(x => /^Has 1 known security hole/.test(x)), c.warns.join('\n')); await t.end();
  c = await check({ installed: '2026.11.35' }, 'upgrade', undefined, () => { database(path.join(t.dir, '.openclaw', 'state', 'openclaw.sqlite'), 42); });
  assert.ok(c.warns.some(x => /changes the format.* 2026\.11\.35 may not be able/.test(x)), c.warns.join('\n')); await t.end();
  // Both versions know agent format 48, and these databases can be read from 43 on.
  c = await check({}, 'upgrade', undefined, databases);
  assert.deepEqual(c.warns, []); assert.ok(c.oks.includes('The databases keep their format.'), c.oks.join('\n')); await t.end();
  c = await check({}, 'upgrade', undefined, () => { databases(); delete t.web.versions['2026.12.22']; });
  assert.ok(c.warns.some(x => /^Whether this upgrade changes the format/.test(x)), c.warns.join('\n'));
});
test('when only one of the two lists of security holes answers, it says so, and asks again next time', async () => {
  let c = await check({}, 'upgrade', undefined, () => { t.web.advisories = null; });
  assert.ok(c.warns.some(x => /^Only npm's list/.test(x)), c.warns.join('\n')); assert.ok(!c.oks.some(x => /hole/.test(x)));
  t.web.advisories = []; const { checkBefore } = await import('../lib/status.mjs');
  assert.ok((await checkBefore(c.s, c.s.latest, 'upgrade')).checks.some(x => x.level === 'ok' && /^No security hole is known/.test(x.text))); await t.end();
  c = await check({}, 'upgrade', undefined, () => { t.web.npmHoles = null; });
  assert.ok(c.warns.some(x => /^Only GitHub's list/.test(x)), c.warns.join('\n')); assert.ok(c.oks.some(x => /^Closes 1/.test(x)));
});
test('going back: a version npm does not have, and the extended-stable channel', async () => {
  let c = await check({}, 'back', '2026.12.1'); assert.match(c.stops.join(), /npm has no OpenClaw 2026\.12\.1/); await t.end();
  c = await check({ channel: 'extended-stable' }, 'back', '2026.12.21'); assert.match(c.stops.join(), /extended-stable/);
});
test('without npm and GitHub it says so, and does not claim that no hole is known', async () => {
  const c = await check({}, 'upgrade', undefined, () => { t.web.down = true; });
  assert.ok(c.warns.some(x => /npm couldn't be asked/.test(x))); assert.ok(!c.oks.some(x => /hole/.test(x)), c.oks.join('\n'));
});
test('no OpenClaw, and one that does not answer', async () => {
  t = await setup(); const { readStatus } = await import('../lib/status.mjs'), { forgetPath } = await import('../lib/system.mjs');
  const real = process.env.OCUT_OPENCLAW;
  process.env.OCUT_OPENCLAW = path.join(t.dir, 'broken.mjs'); fs.writeFileSync(process.env.OCUT_OPENCLAW, 'throw new Error("a broken installation")'); forgetPath();
  const s = await readStatus(); process.env.OCUT_OPENCLAW = real; forgetPath();
  assert.equal(s.problem, 'silent'); assert.match(s.why, /broken|Node\.js/);
});
test('the versions to go back to', async () => {
  t = await setup({ installed: '2026.12.23' }); const { goBackList, readStatus, addHistory } = await import('../lib/status.mjs');
  addHistory({ kind: 'upgrade', from: '2026.12.21', to: '2026.12.23', status: 'succeeded' });
  const list = await goBackList(await readStatus());
  assert.ok(list.every(v => !/beta/.test(v.version) && v.version < '2026.12.23')); assert.equal(list.find(v => v.version === '2026.12.21').ranHere, true); assert.ok(!list.find(v => v.version === '2026.12.22').ranHere);
});
