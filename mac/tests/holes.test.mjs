// What the window says about known security holes in the version that is installed. All of them are invented.
import assert from 'node:assert/strict';
import http from 'node:http';
import { afterEach, test } from 'node:test';
import { setup } from './setup.mjs';

let t, w, q;
afterEach(async () => { q?.destroy(); w?.close(); q = w = null; await t?.end(); });
const hole = (n, range, severity = 'high') => ({ ghsa_id: `GHSA-aaaa-bbbb-000${n}`, severity, summary: `Invented hole ${n}`, vulnerabilities: [{ package: { ecosystem: 'npm', name: 'openclaw' }, vulnerable_version_range: range }] });
async function holes(list, state, change) {
  t = await setup(state); if (list) t.web.advisories = list; change?.(t.web);
  const { readHoles, readStatus } = await import('../lib/status.mjs'); return readHoles(await readStatus());
}

test('it says how many there are, and which of them the newest version closes', async () => {
  const h = await holes([hole(1, '< 2026.12.23', 'medium'), hole(2, '<= 2026.12.23', 'critical'), hole(3, '< 2026.12.1')]);
  assert.equal(h.text, 'OpenClaw 2026.12.22 has 2 known security holes (1 critical, 1 medium). 2026.12.23 closes 1 of them.');
  assert.deepEqual(h.list.map(x => [x.id, x.closed]), [['GHSA-aaaa-bbbb-0002', false], ['GHSA-aaaa-bbbb-0001', true]], 'the worst first');
});
test('all of them, or none', async () => {
  assert.match((await holes([hole(1, '< 2026.12.23'), hole(2, '< 2026.12.23')])).text, /2026\.12\.23 closes all of them\.$/); await t.end();
  assert.match((await holes([hole(1, '>= 2026.12.1')])).text, /2026\.12\.23 doesn't close it yet\.$/); await t.end();
  assert.match((await holes([hole(1, '>= 2026.12.1')], { installed: '2026.12.23' })).text, /^OpenClaw 2026\.12\.23 has 1 known security hole \(high\)\. There is no newer version yet\.$/);
});
test('nothing is said if there are none, and nothing is claimed if nobody answers', async () => {
  assert.equal((await holes([])).text, ''); await t.end();
  assert.equal(await holes(null, {}, web => { web.advisories = null; web.npmHoles = null; web.node = []; }), null);
});
test('the window gets them after the status, and keeps them if only one of the two lists answers later', async () => {
  t = await setup(); w = await (await import('../lib/server.mjs')).serve(); const seen = []; let rest = '';
  q = http.get({ host: '127.0.0.1', port: w.port, path: '/api/events', headers: { Cookie: `ocut=${w.key}` } }, a => a.on('data', d => { const all = (rest + d).split('\n\n'); rest = all.pop(); for (const e of all) if (/^event: (status|hello)/.test(e)) { const v = JSON.parse(e.slice(e.indexOf('data: ') + 6)); seen.push(v.status ?? v); } }));
  q.on('error', () => {});
  const until = async (f, what) => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise(r => setTimeout(r, 50)); } throw new Error(`waited in vain for ${what}`); };
  await until(() => seen.at(-1)?.holes, 'the holes'); assert.match(seen.at(-1).holes.text, /1 known security hole/);
  t.web.advisories = null; const n = seen.length, again = http.request({ host: '127.0.0.1', port: w.port, path: '/api/refresh', method: 'POST', headers: { Cookie: `ocut=${w.key}`, Origin: `http://127.0.0.1:${w.port}`, 'Content-Type': 'application/json' } }, a => a.resume()); again.end('{}');
  await until(() => seen.length > n, 'the next status'); await new Promise(r => setTimeout(r, 700)); assert.ok(seen.slice(n).every(s => /1 known security hole/.test(s.holes?.text)), JSON.stringify(seen.slice(n).map(s => s.holes)));
});
