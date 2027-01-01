// A stand-in Mac: a folder of its own with a fake openclaw, and fake servers for the gateway, npm, GitHub and nodejs.org.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const temp = os.tmpdir();   // each test gets a folder for temporary files of its own in here
export async function setup(state = {}) {
  const dir = fs.mkdtempSync(path.join(temp, 'ocut-test-')), file = path.join(dir, 'state.json');
  const read = () => { for (let i = 0; ; i++) try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (i > 20) throw e; } };
  const set = change => fs.writeFileSync(file, JSON.stringify({ ...read(), ...change }));
  const web = {
    versions: { '2026.12.24-beta.1': {}, '2026.12.23': {}, '2026.12.22': {}, '2026.12.21': {}, '2026.11.35': {}, '2026.11.2': {} },
    info: v => ({ version: v, engines: { node: '>=22.0.0' }, dist: { unpackedSize: 2e8 }, openclaw: { schemaVersions: { state: 42, agent: v < '2026.12' ? 30 : 48 } } }),
    advisories: [{ ghsa_id: 'GHSA-aaaa-bbbb-cccc', severity: 'high', summary: 'An invented hole', vulnerabilities: [{ package: { ecosystem: 'npm', name: 'openclaw' }, vulnerable_version_range: '< 2026.12.23' }] }],
    npmHoles: { openclaw: [] }, body: '## 2026.12.23\n\n- An [invented](https://example.com/1) change\n\nThanks @nobody\n', node: [{ version: 'v99.0.0', security: true }],
  };
  const server = http.createServer((q, a) => {
    const json = (v, code = 200) => { a.writeHead(code, { 'Content-Type': 'application/json' }); a.end(JSON.stringify(v)); }, s = read();
    if (web.down) return a.destroy();
    if (q.url === '/openclaw') return json({ 'dist-tags': { latest: s.latest, 'extended-stable': '2026.11.35', beta: '2026.12.24-beta.1' }, versions: web.versions });
    if (q.url.startsWith('/openclaw/')) { const v = decodeURIComponent(q.url.slice(10)); return web.versions[v] ? json(web.info(v)) : json({}, 404); }
    if (q.url.includes('/advisories/bulk')) return web.npmHoles ? json(web.npmHoles) : json({}, 500);
    if (q.url.includes('/security-advisories')) return web.advisories ? json(web.advisories) : json({}, 403);
    if (q.url.includes('/releases/tags/')) return json({ body: web.body, published_at: '2026-12-28T10:00:00Z' });
    if (q.url.includes('/releases/latest')) return json({ tag_name: web.tool ?? 'v0.0.1', assets: web.toolFiles ?? [{ name: 'OpenClawUpgradeTool-mac-9.9.9.zip' }] });
    if (q.url === '/dist/index.json') return json(web.node);
    json({}, 404);
  });
  // The gateway is only there while it is "up".
  let gateway;
  const gate = http.createServer((q, a) => { const s = read(); a.writeHead(s.notReady ? 503 : 200); a.end(JSON.stringify({ ready: !s.notReady, coreReady: !s.notReady, failing: s.notReady ? ['startup'] : [] })); });
  const port = await new Promise(r => { const p = http.createServer().listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => r(n)); }); });
  fs.writeFileSync(file, JSON.stringify({ installed: '2026.12.22', latest: '2026.12.23', service: true, up: true, port, ...state }));
  const follow = async () => {
    const up = read().up;
    if (up && !gateway) { gateway = true; await new Promise(r => gate.listen(port, '127.0.0.1', r)); }
    else if (!up && gateway) { gateway = false; gate.closeAllConnections(); await new Promise(r => gate.close(r)); }
  };
  await follow();
  let busy = false; const timer = setInterval(async () => { if (busy) return; busy = true; try { await follow(); } catch {} busy = false; }, 15);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${server.address().port}`;
  fs.mkdirSync(path.join(dir, 'tmp'));
  Object.assign(process.env, { FAKE: dir, HOME: dir, TMPDIR: path.join(dir, 'tmp'), TMP: path.join(dir, 'tmp'), TEMP: path.join(dir, 'tmp'), OCUT_OPENCLAW: fileURLToPath(new URL('./fakes/openclaw.mjs', import.meta.url)), OCUT_DATA: path.join(dir, 'tool'), OCUT_BACKUPS: path.join(dir, 'backups'),
    OPENCLAW_STATE_DIR: path.join(dir, '.openclaw'), OCUT_NO_BROWSER: '1', OCUT_PLAIN_PATH: '1', OCUT_NPM_URL: at, OCUT_GITHUB_URL: at, OCUT_RAW_URL: at, OCUT_NODE_URL: at });
  fs.mkdirSync(path.join(dir, '.openclaw', 'state'), { recursive: true });
  const { limits } = await import('../lib/job.mjs'), { forgetReleases } = await import('../lib/releases.mjs');
  Object.assign(limits, { pollMs: 40, steadyMs: 120, start: 3000, settle: 5000, answer: 4000 }); forgetReleases();
  return {
    dir, web, read, set, limits, port,
    calls: () => { try { return fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').trim().split('\n'); } catch { return []; } },
    end: async () => { clearInterval(timer); server.closeAllConnections(); gate.closeAllConnections(); server.close(); gate.close(); await new Promise(r => setTimeout(r, 30)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); },
  };
}

// One job on a stand-in Mac, from start to end. `watch` sees the job before anything has happened.
export async function runJob(state, kind, options, watch) {
  const t = await setup(state), { startJob } = await import('../lib/job.mjs');
  const job = startJob(kind, options); watch?.(job, t);
  await job.done;
  return { t, job };
}
export const answerWith = (...values) => job => job.on('change', () => { const a = job.ask; if (a && !a.seen) { a.seen = true; setImmediate(() => job.answer(a.id, values.shift())); } });
