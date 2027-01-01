// The window: a page that this program serves to the browser on the same Mac.
//
// Any web page can send requests to 127.0.0.1, so listening only there isn't enough. The page gets a cookie for a key
// that is different every time. The address that opens the page holds another one that works only once, since other users
// of the Mac can see it in the list of programs for a moment. Requests must name this address (a foreign name that
// points here is refused), and anything that changes something must come from the page itself.
import { execFile, spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupDir, forgetPath, openclaw, readJson, tilde, toolDir } from './system.mjs';
import { startJob } from './job.mjs';
import { checkRestore, deleteBackup, restoreChoices } from './restore.mjs';
import { checkBefore, goBackList, probe, readHoles, readStatus } from './status.mjs';
import { forgetReleases, getJson, releaseNotes } from './releases.mjs';
import { isNewer } from './versions.mjs';

export const version = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const ui = fileURLToPath(new URL('../ui/', import.meta.url));
const pages = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'], '/icon.png': ['icon.png', 'image/png'] };
const windowFile = () => path.join(toolDir(), 'window.json');
const versionLike = v => typeof v === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}(-[0-9A-Za-z.-]{1,40})?$/.test(v);

// The folder that holds this tool's app, or '' if it doesn't run from one. Only an app can be replaced from its window:
// by install.sh, which every app brings along and which says why if it can't.
const installer = fileURLToPath(new URL('../install.sh', import.meta.url));
export function ownApps(file = installer) { const i = file.indexOf('/Upgrade Tool for OpenClaw.app/Contents/'); return i > 0 && fs.existsSync(file) ? file.slice(0, i) : ''; }
function replaceApp(apps) {
  return new Promise((ok, no) => execFile('/bin/sh', [installer], { env: { ...process.env, OCUT_APPS: apps }, cwd: '/', timeout: 600000 }, (e, out, err) => {
    const app = /^Installed: (.+)$/m.exec(out)?.[1];
    if (e || !app) no(new Error(err.trim().split('\n').at(-1) || e?.message || "The installer didn't say where the app is.")); else ok(app);
  }));
}

export function openInBrowser(target) {
  if (process.env.OCUT_NO_BROWSER) return;
  const [file, args] = process.platform === 'darwin' ? ['/usr/bin/open', [target]] : process.platform === 'win32' ? ['explorer.exe', [target]] : ['xdg-open', [target]];
  try { const p = spawn(file, args, { stdio: 'ignore', detached: true }); p.on('error', () => {}); p.unref(); } catch {}
}

// The address of a window that is open already, or ''. One that an older version of this tool left open is closed, unless
// it's in the middle of something.
export async function openWindow() {
  const w = readJson((() => { try { return fs.readFileSync(windowFile(), 'utf8'); } catch { return ''; } })());
  if (!w?.port || !w.key) return '';
  try {
    const r = await fetch(`http://127.0.0.1:${w.port}/api/hello`, { headers: { Cookie: `ocut=${w.key}` }, signal: AbortSignal.timeout(2000) });
    const hello = await r.json(), at = `http://127.0.0.1:${w.port}`;
    if (hello.tool !== 'openclaw-upgrade-tool') return '';
    if (hello.version !== version) {
      const q = await fetch(`${at}/api/quit`, { method: 'POST', headers: { Cookie: `ocut=${w.key}`, Origin: at, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(2000) });
      if ((await q.json()).ok) return '';
    }
    const t = await fetch(`${at}/api/ticket`, { method: 'POST', headers: { Cookie: `ocut=${w.key}`, Origin: at, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(2000) });
    return `${at}/?key=${(await t.json()).ticket}`;
  } catch { return ''; }
}

export async function serve({ idleMs = 90000 } = {}) {
  const key = randomBytes(24).toString('hex'), watchers = new Set();
  let job = null, status = null, reading = null, quietSince = Date.now(), newTool = '', updating = false;
  const same = given => { const a = Buffer.from(String(given ?? '')), b = Buffer.from(key); return a.length === b.length && timingSafeEqual(a, b); };
  const tickets = new Set(), ticket = () => { const t = randomBytes(24).toString('hex'); tickets.add(t); if (tickets.size > 20) tickets.delete([...tickets][0]); return t; };
  const send = (event, data) => { for (const w of watchers) w.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };

  const refresh = () => (reading ??= (async () => {
    send('reading', true); const had = status;
    try { status = await readStatus(); } catch (e) { status = { ...(status ?? {}), problem: 'silent', why: e.message }; }
    finally { reading = null; }
    // The lists of known holes come from the internet, so nothing waits for them. Until then, the last answer holds.
    const now = status; if (had?.holes && had.installed === now.installed) now.holes = had.holes;
    // One of the two lists can know fewer than both did a moment ago.
    readHoles(now).then(h => { if (h && status === now && (h.sure || h.list.length >= (now.holes?.list.length ?? 0))) { now.holes = h; send('status', now); } }).catch(() => {});
    send('status', status); send('reading', false);
    return status;
  })());
  const begin = (kind, options) => {
    if (updating || (job && !job.outcome)) return false;
    job = startJob(kind, options);
    const show = () => send('job', job.view());
    job.on('change', show); job.on('line', l => send('line', l));
    job.on('end', () => { show(); quietSince = Date.now(); refresh(); send('backups', restoreChoices()); });
    send('clear', null); show();
    return true;
  };
  // Whether the gateway answers is quick to see, so look often. The rest takes OpenClaw's commands a few seconds.
  const look = setInterval(async () => {
    if (!watchers.size || !status?.gateway) return;
    const p = await probe(status.gateway.url, 3000);
    if (p.up !== status.gateway.up || p.ready !== status.gateway.ready) { Object.assign(status.gateway, p); send('status', status); }
  }, 5000);

  // The new app closes this window and opens its own (see openWindow).
  async function updateTool() {
    const apps = ownApps();
    if (!apps) throw new Error("This copy of the tool isn't an app, so it can't replace itself.");
    if (updating || (job && !job.outcome)) throw new Error('Something is still running. Try again when it is done.');
    updating = true;
    try {
      const app = await replaceApp(apps);
      const p = spawn(path.join(app, 'Contents/MacOS/launch'), ['open'], { detached: true, stdio: 'ignore', cwd: '/', env: { ...process.env, OCUT_NODE: process.execPath } });
      p.on('error', () => {}); p.unref();
      return { ok: true };
    } finally { updating = false; quietSince = Date.now(); }
  }

  const actions = {
    ticket: () => ({ ticket: ticket() }),
    refresh: () => { forgetPath(); forgetReleases(); refresh(); return {}; },
    check: async b => { const s = status ?? await refresh(); return checkBefore(s, versionLike(b.to) ? b.to : s.latest, b.kind === 'back' ? 'back' : 'upgrade'); },
    choices: async () => ({ list: await goBackList(status ?? await refresh()) }),
    notes: b => { if (!versionLike(b.version)) throw new Error('no such version'); return releaseNotes(b.version); },
    upgrade: b => ({ started: begin('upgrade', { to: versionLike(b.to) ? b.to : '' }) }),
    checkrestore: async b => ({ checks: checkRestore(status ?? await refresh(), String(b.name)).checks }),
    restore: b => { const name = String(b.name); if (!restoreChoices().some(c => c.name === name)) throw new Error('no such backup'); return { started: begin('restore', { name }) }; },
    deletebackup: b => { if (job && !job.outcome) throw new Error('Something is still running. Try again when it is done.'); try { deleteBackup(String(b.name)); } finally { send('backups', restoreChoices()); } return {}; },
    back: b => { if (!versionLike(b.to)) throw new Error('no such version'); return { started: begin('back', { to: b.to }) }; },
    backup: () => ({ started: begin('backup') }), repair: () => ({ started: begin('repair') }),
    restart: () => ({ started: begin('restart') }), start: () => ({ started: begin('start') }), stop: () => ({ started: begin('stop') }),
    answer: b => ({ ok: job?.answer(b.id, b.value) ?? false }),
    cancel: () => ({ ok: job?.cancel() ?? false }),
    // OpenClaw opens its page itself, signed in. What it prints holds the key for that, so it isn't kept.
    dashboard: () => { openclaw(['dashboard'], { timeoutMs: 60000 }); return {}; },
    folder: b => { const d = b.which === 'logs' ? path.join(toolDir(), 'logs') : backupDir(); if (fs.existsSync(d)) openInBrowser(d); return { ok: fs.existsSync(d) }; },
    updatetool: updateTool,
    quit: () => { if (updating || (job && !job.outcome)) return { ok: false }; setTimeout(close, 200); return { ok: true }; },
  };

  const server = http.createServer(async (q, a) => {
    const reply = (code, body, type = 'application/json', more = {}) => {
      a.writeHead(code, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'", ...more });
      a.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    try {
      const here = `127.0.0.1:${server.address().port}`;
      if (q.headers.host !== here) return reply(403, { error: 'wrong address' });
      const u = new URL(q.url, `http://${here}`);
      // Lax, not Strict: with that, a browser that opens the page in place of another site's leaves the cookie out right
      // here. Nothing is lost by it, since only a request with this page's own address as its origin changes anything.
      if (u.pathname === '/' && tickets.delete(u.searchParams.get('key'))) return reply(303, '', 'text/plain', { Location: '/', 'Set-Cookie': `ocut=${key}; HttpOnly; SameSite=Lax; Path=/` });
      if (!same(/(?:^|;\s*)ocut=([0-9a-f]+)/.exec(q.headers.cookie ?? '')?.[1])) return reply(403, 'This window is closed. Open the Upgrade Tool for OpenClaw again.', 'text/plain');
      if (q.method === 'GET' && pages[u.pathname]) { const [f, type] = pages[u.pathname]; return reply(200, fs.readFileSync(path.join(ui, f)), type); }
      if (q.method === 'GET' && u.pathname === '/api/hello') return reply(200, { tool: 'openclaw-upgrade-tool', version, pages: watchers.size });
      if (q.method === 'GET' && u.pathname === '/api/events') {
        a.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        a.write(`event: hello\ndata: ${JSON.stringify({ version, newTool, canUpdate: !!ownApps(), status, reading: !!reading, job: job?.view() ?? null, log: job?.log.slice(-800) ?? [], backups: restoreChoices(), backupDir: tilde(backupDir()) })}\n\n`);
        watchers.add(a); q.on('close', () => { watchers.delete(a); quietSince = Date.now(); });
        return;
      }
      const act = /^\/api\/([a-z]+)$/.exec(u.pathname)?.[1];
      if (q.method === 'POST' && act && Object.hasOwn(actions, act)) {
        if (q.headers.origin !== `http://${here}` || !/^application\/json/.test(q.headers['content-type'] ?? '')) return reply(403, { error: 'not from this window' });
        let text = '';
        for await (const part of q) { text += part; if (text.length > 10000) return reply(413, { error: 'too much' }); }
        return reply(200, await actions[act](readJson(text) ?? {}));
      }
      reply(404, { error: 'not found' });
    } catch (e) { if (!a.headersSent) reply(500, { error: e.message }); else a.end(); }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  const port = server.address().port;
  fs.mkdirSync(toolDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(windowFile(), JSON.stringify({ port, key, pid: process.pid }), { mode: 0o600 });

  let closed; const whenClosed = new Promise(r => { closed = r; });
  // Without a page, and with nothing to do, this program ends by itself. A page that was closed during an upgrade
  // doesn't stop the upgrade.
  const idle = setInterval(() => { if (!watchers.size && (!job || job.outcome) && !reading && !updating && Date.now() - quietSince > idleMs) close(); }, Math.min(idleMs, 5000));
  function close() {
    clearInterval(look); clearInterval(idle); send('bye', null); for (const w of watchers) w.end();
    try { if (readJson(fs.readFileSync(windowFile(), 'utf8'))?.key === key) fs.rmSync(windowFile(), { force: true }); } catch {}
    server.close(); server.closeAllConnections?.(); closed();
  }
  refresh();
  getJson(`${process.env.OCUT_GITHUB_URL || 'https://api.github.com'}/repos/Cobra11Murderer/unofficial-upgrade-tool-for-openclaw/releases/latest`)
    // The Windows version comes out first. Until there's one for macOS, nothing is new here.
    .then(r => { const v = String(r.tag_name ?? '').replace(/^v/, ''); if (isNewer(v, version) && r.assets?.some(f => f.name?.startsWith('OpenClawUpgradeTool-mac-'))) { newTool = v; send('newtool', v); } }).catch(() => {});
  return { get url() { return `http://127.0.0.1:${port}/?key=${ticket()}`; }, port, key, close, whenClosed, get job() { return job; } };
}
