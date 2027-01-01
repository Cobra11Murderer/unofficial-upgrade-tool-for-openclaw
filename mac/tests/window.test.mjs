import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { setup } from './setup.mjs';

let t, w;
afterEach(async () => { w?.close(); w = null; await t?.end(); });
async function open(state, options) { t = await setup(state); w = await (await import('../lib/server.mjs')).serve(options); return w; }
// fetch() doesn't let a request name another host, a hostile page's trick does.
const ask = (method, where, { host = `127.0.0.1:${w.port}`, key = w.key, origin = `http://127.0.0.1:${w.port}`, type = 'application/json', body } = {}) => new Promise((ok, no) => {
  const q = http.request({ host: '127.0.0.1', port: w.port, path: where, method, headers: { Host: host, ...(key ? { Cookie: `ocut=${key}` } : {}), ...(origin ? { Origin: origin } : {}), ...(type ? { 'Content-Type': type } : {}) } }, a => { let text = ''; a.on('data', d => { text += d; }); a.on('end', () => ok({ status: a.statusCode, headers: a.headers, text })); });
  q.on('error', no); q.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
});
async function until(f, what) { for (let i = 0; i < 400; i++) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } throw new Error(`waited in vain for ${what}`); }

test('only the page that this program opened gets in', async () => {
  await open();
  assert.equal((await ask('GET', '/', { key: '' })).status, 403);
  assert.equal((await ask('GET', '/', { key: 'a'.repeat(48) })).status, 403);
  assert.equal((await ask('GET', '/?key=wrong', { key: '' })).status, 403);
  assert.equal((await ask('GET', `/?key=${w.key}`, { key: '' })).status, 403, "the page's own key is not for the address");
  const way = new URL(w.url), first = await ask('GET', way.pathname + way.search, { key: '' });
  assert.equal(first.status, 303); assert.equal(first.headers.location, '/'); assert.match(first.headers['set-cookie'][0], /HttpOnly; SameSite=Lax/);
  assert.equal((await ask('GET', way.pathname + way.search, { key: '' })).status, 403, 'the address works only once'); assert.equal((await ask('GET', way.pathname + way.search)).status, 200);
  const page = await ask('GET', '/'); assert.equal(page.status, 200); assert.match(page.headers['content-security-policy'], /default-src 'none'/);
  for (const f of ['/app.js', '/style.css', '/icon.png']) assert.equal((await ask('GET', f)).status, 200, f);
  assert.equal((await ask('GET', '/', { host: `evil.example:${w.port}` })).status, 403, 'a foreign name that points here');
  assert.equal((await ask('GET', '/../package.json')).status, 404); assert.equal((await ask('GET', '/%2e%2e/package.json')).status, 404);
});
test('nothing changes on the word of another page', async () => {
  await open();
  for (const o of [{ origin: 'https://evil.example' }, { origin: '' }, { origin: 'http://127.0.0.1:1' }, { type: 'text/plain' }, { key: '' }]) assert.equal((await ask('POST', '/api/upgrade', { ...o, body: {} })).status, 403, JSON.stringify(o));
  assert.equal((await ask('GET', '/api/upgrade')).status, 404);
  assert.equal((await ask('POST', '/api/constructor', { body: {} })).status, 404);
  assert.equal((await ask('POST', '/api/back', { body: { to: '2026.1.1; rm -rf /' } })).status, 500);
  assert.equal((await ask('POST', '/api/notes', { body: { version: '../../x' } })).status, 500);
  assert.equal((await ask('POST', '/api/check', { body: 'x'.repeat(20000) })).status, 413);
  assert.equal(w.job, null);
});
test('an upgrade from the page, with its events, and only one at a time', async () => {
  await open({ slow: 20 });
  let events = ''; const q = http.get({ host: '127.0.0.1', port: w.port, path: '/api/events', headers: { Cookie: `ocut=${w.key}` } }, a => a.on('data', d => { events += d; }));
  q.on('error', () => {});
  await until(() => /event: status/.test(events), 'the first status');
  assert.deepEqual(JSON.parse((await ask('POST', '/api/upgrade', { body: { to: '2026.12.23' } })).text), { started: true });
  assert.deepEqual(JSON.parse((await ask('POST', '/api/restart', { body: {} })).text), { started: false });
  assert.deepEqual(JSON.parse((await ask('POST', '/api/quit', { body: {} })).text), { ok: false });
  await until(() => w.job.outcome, 'the end of the upgrade');
  assert.equal(w.job.outcome, 'done', w.job.log.join('\n'));
  await until(() => /event: status\ndata: \{[^\n]*"installed":"2026\.12\.23"/.test(events), 'the new version on the page');
  assert.match(events, /event: hello/); assert.match(events, /event: backups/); assert.match(events, /staging: prepare:install/); q.destroy();
});
test("the dashboard's key is not kept or shown", async () => {
  await open();
  const r = await ask('POST', '/api/dashboard', { body: {} }); assert.equal(r.text, '{}');
  await until(() => t.calls().includes('dashboard'), 'the command');
  const all = fs.readdirSync(process.env.OCUT_DATA, { recursive: true }).map(f => path.join(process.env.OCUT_DATA, f)).filter(f => fs.statSync(f).isFile()).map(f => fs.readFileSync(f, 'utf8')).join('');
  assert.doesNotMatch(all, /very-secret/);
});
test('a backup is put back from the page, after a look at what to know', async () => {
  const name = '2026-12-30T10-00-00.000-06-00-openclaw-backup.tar.gz';
  await open(); const b = path.join(t.dir, 'backups'); fs.mkdirSync(b); fs.writeFileSync(path.join(b, name), 'x'); fs.writeFileSync(path.join(t.dir, '.openclaw', 'openclaw.json'), 'today');
  const look = JSON.parse((await ask('POST', '/api/checkrestore', { body: { name } })).text); assert.ok(look.checks.length > 3 && look.checks.every(c => c.level !== 'stop'), JSON.stringify(look));
  assert.equal(JSON.parse((await ask('POST', '/api/checkrestore', { body: { name: '../state.json' } })).text).checks[0].level, 'stop');
  for (const bad of [{}, { name: '../state.json' }, { name: `${name}/..` }]) assert.equal((await ask('POST', '/api/restore', { body: bad })).status, 500); assert.equal(w.job, null);
  assert.equal(JSON.parse((await ask('POST', '/api/restore', { body: { name } })).text).started, true);
  assert.equal((await ask('POST', '/api/deletebackup', { body: { name } })).status, 500, 'not while it is being put back'); await w.job.done;
  assert.equal(w.job.outcome, 'done', w.job.message); assert.equal(fs.readFileSync(path.join(t.dir, '.openclaw', 'openclaw.json'), 'utf8'), 'then');
  assert.equal((await ask('POST', '/api/deletebackup', { body: { name: '../state.json' } })).status, 500); assert.ok(fs.existsSync(path.join(b, name)));
  assert.equal((await ask('POST', '/api/deletebackup', { body: { name } })).status, 200); assert.ok(!fs.existsSync(path.join(b, name)));
});
test('the window is found again while it is open, and ends by itself when its page is gone', async () => {
  await open({}, { idleMs: 1500 });
  const { openWindow } = await import('../lib/server.mjs'), file = path.join(process.env.OCUT_DATA, 'window.json');
  const again = await openWindow(); assert.match(again, new RegExp(`^http://127\\.0\\.0\\.1:${w.port}/\\?key=[0-9a-f]{48}$`)); assert.equal((await ask('GET', again.slice(again.indexOf('/?')), { key: '' })).status, 303);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  await w.whenClosed;
  assert.ok(!fs.existsSync(file)); assert.equal(await openWindow(), '');
  fs.writeFileSync(file, '{broken'); assert.equal(await openWindow(), '');
});

test('a newer version of this tool is only news once there is one for macOS', async () => {
  const { ownApps } = await import('../lib/server.mjs'); assert.equal(ownApps(), '', 'not an app');
  const hello = async files => {
    t = await setup(); t.web.tool = 'v99.0.0'; if (files) t.web.toolFiles = files; w = await (await import('../lib/server.mjs')).serve();
    let events = ''; const q = http.get({ host: '127.0.0.1', port: w.port, path: '/api/events', headers: { Cookie: `ocut=${w.key}` } }, a => a.on('data', d => { events += d; })); q.on('error', () => {});
    await until(() => /event: status/.test(events), 'the status'); await new Promise(r => setTimeout(r, 200)); q.destroy();
    const no = await ask('POST', '/api/updatetool', { body: {} }); assert.equal(no.status, 500); assert.match(no.text, /isn't an app/); w.close(); w = null; await t.end(); t = null;
    return events;
  };
  assert.match(await hello(), /"newTool":"99\.0\.0"|event: newtool\ndata: "99\.0\.0"/);
  assert.doesNotMatch(await hello([{ name: 'OpenClawUpgradeTool-Setup-99.0.0.exe' }]), /99\.0\.0/);
});
