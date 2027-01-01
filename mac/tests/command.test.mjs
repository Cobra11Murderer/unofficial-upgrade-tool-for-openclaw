import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setup } from './setup.mjs';

let t;
afterEach(() => t?.end());
const tool = fileURLToPath(new URL('../openclaw-upgrade-tool.mjs', import.meta.url));
const run = (...args) => new Promise(r => { const p = spawn(process.execPath, [tool, ...args], { stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; }); p.on('close', code => r({ code, out })); });

test('status, check and the list of versions change nothing', async () => {
  t = await setup();
  const s = await run('status'); assert.equal(s.code, 0, s.out); assert.match(s.out, /OpenClaw 2026\.12\.22[\s\S]*Newest: 2026\.12\.23[\s\S]*Gateway: runs[\s\S]*OpenClaw 2026\.12\.22 has 1 known security hole \(high\)\. 2026\.12\.23 closes it\./);
  const c = await run('check'); assert.equal(c.code, 0, c.out); assert.match(c.out, /\[ ok \] Closes 1 known/);
  const b = await run('back'); assert.equal(b.code, 0); assert.match(b.out, /2026\.12\.21/);
  assert.ok(!t.calls().some(x => /^(backup|gateway (start|stop|restart)|update (--yes|--tag \S+ --yes))/.test(x)), t.calls().join('\n'));
});
test('an upgrade needs a yes, and a version other than the newest is refused', async () => {
  t = await setup();
  const a = await run('upgrade'); assert.equal(a.code, 1); assert.match(a.out, /Add --yes/); assert.equal(t.read().installed, '2026.12.22');
  const o = await run('upgrade', '2026.12.21', '--yes'); assert.equal(o.code, 1); assert.match(o.out, /goes to the newest version/);
  const x = await run('something'); assert.equal(x.code, 2); assert.match(x.out, /openclaw-upgrade-tool status/);
});
test('with nobody there, a failed backup ends it without a change', async () => {
  t = await setup({ backup: 'fails' });
  const r = await run('upgrade', '--yes'); assert.equal(r.code, 1, r.out); assert.match(r.out, /nothing is changed/i); assert.equal(t.read().installed, '2026.12.22');
});
test('backups are listed, put back and deleted, each only with a yes', async () => {
  t = await setup(); const b = path.join(t.dir, 'backups'), live = path.join(t.dir, '.openclaw', 'openclaw.json'), put = (n, day) => { fs.writeFileSync(path.join(b, n), 'x'); fs.utimesSync(path.join(b, n), day, day); };
  assert.match((await run('restore')).out, /There is no backup yet/); fs.mkdirSync(b); fs.writeFileSync(live, 'today');
  put('1-openclaw-backup.tar.gz', new Date(2026, 11, 1)); put('2-openclaw-backup.tar.gz', new Date(2026, 11, 2)); put('mine.tar.gz', new Date());
  const l = await run('restore'); assert.equal(l.code, 0); assert.equal(l.out.match(/^  \d  /gm).length, 2, l.out); assert.match(l.out, /restore <number>/);
  for (const a of [['restore', '1'], ['delete', '1'], ['restore', '3', '--yes'], ['delete', '3', '--yes'], ['delete', 'mine.tar.gz', '--yes'], ['delete', '../state.json', '--yes']]) assert.equal((await run(...a)).code, 1, a.join(' '));
  assert.equal(fs.readFileSync(live, 'utf8'), 'today'); assert.equal(fs.readdirSync(b).length, 3);
  const d = await run('delete', '2', '--yes'); assert.equal(d.code, 0, d.out); assert.deepEqual(fs.readdirSync(b).sort(), ['2-openclaw-backup.tar.gz', 'mine.tar.gz'], 'the older one is number 2');
});
test('opening the app starts the window as a program of its own, and only once', async () => {
  t = await setup();
  const a = await run('open'); assert.equal(a.code, 0, a.out);
  const file = path.join(process.env.OCUT_DATA, 'window.json'), first = JSON.parse(fs.readFileSync(file, 'utf8'));
  const b = await run('open'); assert.equal(b.code, 0, b.out); assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, first.pid);
  assert.doesNotMatch(fs.readFileSync(path.join(process.env.OCUT_DATA, 'window.log'), 'utf8'), new RegExp(first.key));
  const at = `http://127.0.0.1:${first.port}`; await fetch(`${at}/api/quit`, { method: 'POST', headers: { Cookie: `ocut=${first.key}`, Origin: at, 'Content-Type': 'application/json' }, body: '{}' });
  for (let i = 0; i < 100 && fs.existsSync(file); i++) await new Promise(r => setTimeout(r, 50));
  assert.ok(!fs.existsSync(file));
});
