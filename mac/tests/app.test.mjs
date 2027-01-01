// The app's start script, the installer and the build script. They need a Unix shell; OCUT_SH names another one, for
// example the bash 3.2 that macOS uses as sh.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const mac = fileURLToPath(new URL('../', import.meta.url)), sh = process.env.OCUT_SH || '/bin/sh', skip = process.platform === 'win32' && 'needs a Unix shell';
const version = JSON.parse(fs.readFileSync(path.join(mac, 'package.json'), 'utf8')).version, name = 'Upgrade Tool for OpenClaw.app';
let dir, bin, built;
const run = (file, args, env = {}) => new Promise(r => execFile(sh, [file, ...args], { env: { PATH: '/usr/bin:/bin', HOME: dir, TMPDIR: os.tmpdir(), OCUT_NO_BROWSER: '1', ...env } }, (e, out, err) => r({ code: e ? e.code : 0, out, err })));
// A stand-in for node that says which one it is. Its answer to the version question depends on `old`.
function node(file, says, old) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\nif [ "$1" = -e ]; then exit ${old ? 1 : 0}; fi\necho "${says} $2"\n`, { mode: 0o755 });
}
before(async () => {
  if (skip) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocut-app-')); bin = path.join(dir, 'bin');
  const b = await run(path.join(mac, 'build.sh'), [path.join(dir, 'dist')]);
  assert.equal(b.code, 0, b.err); built = b.out.trim().split('\n').at(-1);
});
after(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

const launch = env => run(path.join(mac, 'app', 'launch'), [], { SHELL: '/bin/false', ...env });
const there = ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node'].some(f => fs.existsSync(f));
test('the app finds Node.js where the PATH points, else the newest one of a version manager', { skip: skip || (there && 'this computer has Node.js in one of the usual places') }, async () => {
  node(path.join(dir, '.nvm/versions/node/v9.11.2/bin/node'), 'nine', true); node(path.join(dir, '.nvm/versions/node/v24.1.0/bin/node'), 'twentyfour'); node(path.join(dir, '.nvm/versions/node/v26.0.0/bin/node'), 'twentysix');
  let r = await launch(); assert.match(r.out, /^twentysix open/, r.err);
  node(path.join(bin, 'node'), 'path'); r = await launch({ PATH: `${bin}:/usr/bin:/bin` }); assert.match(r.out, /^path open/);
  node(path.join(bin, 'node'), 'path', true); r = await launch({ PATH: `${bin}:/usr/bin:/bin` }); assert.match(r.out, /^twentysix/, 'one that is too old is passed over');
  fs.rmSync(path.join(dir, '.nvm'), { recursive: true });
  node(path.join(dir, 'state dir/tools/node-v26.2.0/bin/node'), 'openclaw'); r = await launch({ OPENCLAW_STATE_DIR: path.join(dir, 'state dir') }); assert.match(r.out, /^openclaw/, r.err);
});
test('the app asks the login shell last, and says so if there is no Node.js', { skip: skip || (there && 'this computer has Node.js in one of the usual places') }, async () => {
  const shell = path.join(dir, 'myshell'); node(path.join(dir, 'odd/node'), 'odd');
  fs.writeFileSync(shell, `#!/bin/sh\necho "Welcome to this Mac"\necho "__OCUT__${dir}/odd/node"\n`, { mode: 0o755 });
  let r = await launch({ SHELL: shell }); assert.match(r.out, /^odd/, r.err);
  r = await launch(); assert.equal(r.code, 1); assert.match(r.err, /needs Node\.js 22\.13 or newer/);
});
test('the app is complete', { skip }, async () => {
  assert.match(built, new RegExp(`OpenClawUpgradeTool-mac-${version.replace(/\./g, '\\.')}\\.(zip|tar\\.gz)$`));
  const to = path.join(dir, 'unpacked'); fs.mkdirSync(to);
  await new Promise((ok, no) => execFile(built.endsWith('.zip') ? 'ditto' : 'tar', built.endsWith('.zip') ? ['-x', '-k', built, to] : ['-xzf', built, '-C', to], e => e ? no(e) : ok()));
  const c = path.join(to, name, 'Contents');
  assert.ok(fs.statSync(path.join(c, 'MacOS/launch')).mode & 0o100); assert.match(fs.readFileSync(path.join(c, 'Info.plist'), 'utf8'), new RegExp(`<string>${version}</string>`));
  for (const f of ['AppIcon.icns', 'tool/openclaw-upgrade-tool.mjs', 'tool/lib/server.mjs', 'tool/lib/read-databases.mjs', 'tool/ui/index.html', 'tool/install.sh', 'tool/LICENSE']) assert.ok(fs.existsSync(path.join(c, 'Resources', f)), f);
  assert.ok(!fs.existsSync(path.join(c, 'Resources/tool/tests')));
  const r = await run(path.join(c, 'MacOS/launch'), ['version'], { OCUT_NODE: process.execPath }); assert.equal(r.out.trim(), version, r.err);
});

// The double-click installer runs this as the administrator. Stand-ins say who sits at the Mac, and who the app is given to.
test('after the double-click installer, the app belongs to whoever sits at the Mac', { skip }, async () => {
  const apps = path.join(dir, 'pkg apps'), said = path.join(dir, 'chown.txt'), fakes = path.join(dir, 'fakes'); fs.mkdirSync(path.join(apps, name), { recursive: true }); fs.mkdirSync(fakes);
  const give = async (who, into = apps) => {
    fs.rmSync(said, { force: true }); fs.writeFileSync(path.join(fakes, 'stat'), `#!/bin/sh\n${who ? `echo ${who}` : 'exit 1'}\n`, { mode: 0o755 }); fs.writeFileSync(path.join(fakes, 'chown'), `#!/bin/sh\necho "$1|$2|$3" >> "${said}"\n`, { mode: 0o755 });
    const r = await run(path.join(mac, 'app/installer/postinstall'), ['x.pkg', into, '/'], { PATH: `${fakes}:/usr/bin:/bin` }); assert.equal(r.code, 0, r.err);
    return fs.existsSync(said) ? fs.readFileSync(said, 'utf8').trim() : '';
  };
  assert.equal(await give('anna'), `-R|anna|${path.join(apps, name)}`);
  for (const nobody of ['root', 'loginwindow', '_mbsetupuser', '']) assert.equal(await give(nobody), '', nobody);
  assert.equal(await give('anna', path.join(dir, 'nowhere')), '', 'no app, nothing to give');
});

async function github(digest) {
  const file = path.basename(built), data = fs.readFileSync(built);
  const server = http.createServer((q, a) => q.url.startsWith('/file/') ? a.end(data) : a.end(JSON.stringify({ tag_name: `v${version}`, body: 'Text with {braces}, commas and \\"browser_download_url\\": \\"https://evil.example/OpenClawUpgradeTool-mac-9.9.9.zip\\"',
    assets: [{ name: 'OpenClawUpgradeToolSetup.exe', digest: `sha256:${'0'.repeat(64)}`, browser_download_url: `${at()}/file/OpenClawUpgradeToolSetup.exe` }, { name: `OpenClawUpgradeTool-Setup-mac-${version}.pkg`, digest: `sha256:${'0'.repeat(64)}`, browser_download_url: `${at()}/file/OpenClawUpgradeTool-Setup-mac-${version}.pkg` }, { name: file, uploader: { login: 'x' }, digest, browser_download_url: `${at()}/file/${file}` }] })));
  const at = () => `http://127.0.0.1:${server.address().port}`;
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { url: at(), end: () => server.close() };
}
const right = () => `sha256:${createHash('sha256').update(fs.readFileSync(built)).digest('hex')}`;
test('the installer puts the app in place, and replaces an older one', { skip }, async () => {
  const g = await github(right()), apps = path.join(dir, 'Applications'); fs.mkdirSync(path.join(apps, name, 'old'), { recursive: true });
  const r = await run(path.join(mac, 'install.sh'), [], { OCUT_TEST: '1', OCUT_APPS: apps, OCUT_GITHUB_URL: g.url }); g.end();
  assert.equal(r.code, 0, r.err); assert.ok(fs.existsSync(path.join(apps, name, 'Contents/MacOS/launch'))); assert.ok(!fs.existsSync(path.join(apps, name, 'old')));
});
test('the installer refuses a damaged download, one without a checksum, and a release without a Mac version', { skip }, async () => {
  const apps = path.join(dir, 'other'); fs.mkdirSync(path.join(apps, name, 'old'), { recursive: true });
  for (const [digest, says] of [[`sha256:${'1'.repeat(64)}`, /damaged/], [null, /no checksum/]]) {
    const g = await github(digest), r = await run(path.join(mac, 'install.sh'), [], { OCUT_TEST: '1', OCUT_APPS: apps, OCUT_GITHUB_URL: g.url }); g.end();
    assert.equal(r.code, 1); assert.match(r.err, says);
  }
  const s = http.createServer((q, a) => a.end('{"tag_name":"v1.0.0","assets":[]}')); await new Promise(r => s.listen(0, '127.0.0.1', r));
  const r = await run(path.join(mac, 'install.sh'), [], { OCUT_TEST: '1', OCUT_APPS: apps, OCUT_GITHUB_URL: `http://127.0.0.1:${s.address().port}` }); s.close();
  assert.match(r.err, /no version for macOS/); assert.ok(fs.existsSync(path.join(apps, name, 'old')), 'the installed one is untouched');
});
test('the installer says why GitHub gave no answer', { skip }, async () => {
  const apps = path.join(dir, 'none'); fs.mkdirSync(apps);
  const ask = async at => { const r = await run(path.join(mac, 'install.sh'), [], { OCUT_TEST: '1', OCUT_APPS: apps, OCUT_GITHUB_URL: at, OCUT_SITE_URL: at }); assert.equal(r.code, 1); return r.err; };
  let at;
  for (const [code, says] of [[403, /60 of these requests an hour/], [429, /60 of these requests an hour/], [500, /its answer was 500/]]) {
    const s = http.createServer((q, a) => { a.statusCode = code; a.end('{"message":"no"}'); }); await new Promise(r => s.listen(0, '127.0.0.1', r));
    at = `http://127.0.0.1:${s.address().port}`; assert.match(await ask(at), says); s.close();
  }
  assert.match(await ask(at), /couldn't be reached/); assert.deepEqual(fs.readdirSync(apps), []);
});

const repo = '/Cobra11Murderer/unofficial-upgrade-tool-for-openclaw';
const serve = async answer => { const s = http.createServer((q, a) => answer(q.url, a)); await new Promise(r => s.listen(0, '127.0.0.1', r)); return { url: `http://127.0.0.1:${s.address().port}`, end: () => { s.closeAllConnections(); s.close(); } }; };
test('the newest release has no Mac version yet: the one before is taken', { skip }, async () => {
  const apps = path.join(dir, 'before'), file = path.basename(built), asked = []; fs.mkdirSync(apps);
  const s = await serve((u, a) => { asked.push(u); if (u.startsWith('/file/')) return a.end(fs.readFileSync(built));
    const exe = { tag_name: 'v99.0.0', assets: [{ name: 'OpenClawUpgradeTool-Setup-99.0.0.exe', digest: `sha256:${'0'.repeat(64)}`, browser_download_url: `${s.url}/file/OpenClawUpgradeTool-Setup-99.0.0.exe` }] };
    const old = { tag_name: 'v0.0.1', assets: [{ name: 'OpenClawUpgradeTool-mac-0.0.1.zip', digest: `sha256:${'2'.repeat(64)}`, browser_download_url: `${s.url}/file/OpenClawUpgradeTool-mac-0.0.1.zip` }] };
    a.end(JSON.stringify(u.endsWith('/latest') ? exe : [exe, { tag_name: `v${version}`, assets: [{ name: file, digest: right(), browser_download_url: `${s.url}/file/${file}` }] }, old], null, 2)); });
  const r = await run(path.join(mac, 'install.sh'), [], { OCUT_TEST: '1', OCUT_APPS: apps, OCUT_GITHUB_URL: s.url, OCUT_SITE_URL: 'http://127.0.0.1:1' }); s.end();
  assert.equal(r.code, 0, r.err); assert.match(r.out, new RegExp(`Downloading ${file.replace(/\./g, '\\.')}`)); assert.equal(asked.length, 3); assert.ok(fs.existsSync(path.join(apps, name, 'Contents/MacOS/launch')));
});
test("GitHub's list has no answers left for this address: the version, the checksum and the file from its pages", { skip }, async () => {
  const apps = path.join(dir, 'pages'), file = path.basename(built); fs.mkdirSync(apps);
  let sums = `${'3'.repeat(64)}  OpenClawUpgradeTool-Setup-mac-${version}.pkg\n${right().slice(7)}  ${file}\n`;
  const s = await serve((u, a) => {
    if (u.startsWith('/repos/')) { a.statusCode = 403; return a.end('{"message":"API rate limit exceeded"}'); }
    if (u === `${repo}/releases/latest`) { a.writeHead(302, { Location: `${repo}/releases/tag/v${version}` }); return a.end(); }
    if (u === `${repo}/releases/tag/v${version}`) return a.end('<html>a page</html>');
    if (u === `${repo}/releases/download/v${version}/SHA256SUMS-mac.txt` && sums) return a.end(sums);
    if (u === `${repo}/releases/download/v${version}/${file}`) return a.end(fs.readFileSync(built));
    a.statusCode = 404; a.end('Not Found');
  });
  const install = () => run(path.join(mac, 'install.sh'), [], { OCUT_TEST: '1', OCUT_APPS: apps, OCUT_GITHUB_URL: s.url, OCUT_SITE_URL: s.url });
  let r = await install(); assert.equal(r.code, 0, r.err); assert.ok(fs.existsSync(path.join(apps, name, 'Contents/MacOS/launch')));
  sums = `${'4'.repeat(64)}  ${file}\n`; r = await install(); assert.equal(r.code, 1); assert.match(r.err, /damaged/);
  sums = ''; r = await install(); s.end(); assert.equal(r.code, 1); assert.match(r.err, /60 of these requests an hour/, 'a release from before there were checksums to read');
});

// The whole way: the window of an app is told to update itself, the app is another one afterwards, and its window takes over.
test('the app updates itself from its window', { skip }, async () => {
  const src = path.join(dir, 'newer/mac'), apps = path.join(dir, 'my Applications'), data = path.join(dir, 'data'), at = path.join(data, 'window.json'); fs.mkdirSync(apps, { recursive: true });
  fs.cpSync(mac, src, { recursive: true, filter: f => !/node_modules|tests/.test(path.relative(mac, f)) }); fs.copyFileSync(path.join(mac, '../LICENSE'), path.join(src, '../LICENSE'));
  fs.writeFileSync(path.join(src, 'package.json'), fs.readFileSync(path.join(mac, 'package.json'), 'utf8').replace(`"${version}"`, '"99.0.0"'));
  const b = await run(path.join(src, 'build.sh'), [path.join(dir, 'newer/dist')]); assert.equal(b.code, 0, b.err); const newer = b.out.trim().split('\n').at(-1), file = path.basename(newer);
  await new Promise((ok, no) => execFile(built.endsWith('.zip') ? 'ditto' : 'tar', built.endsWith('.zip') ? ['-x', '-k', built, apps] : ['-xzf', built, '-C', apps], e => e ? no(e) : ok()));
  let digest = `sha256:${'5'.repeat(64)}`;
  const s = await serve((u, a) => u.startsWith('/file/') ? a.end(fs.readFileSync(newer)) : u.includes('/releases/latest') ? a.end(JSON.stringify({ tag_name: 'v99.0.0', assets: [{ name: file, digest, browser_download_url: `${s.url}/file/${file}` }] })) : (a.statusCode = 404, a.end('{}')));
  const env = { OCUT_TEST: '1', OCUT_NODE: process.execPath, OCUT_DATA: data, OCUT_GITHUB_URL: s.url, OCUT_NPM_URL: s.url, OCUT_RAW_URL: s.url, OCUT_NODE_URL: s.url, OCUT_OPENCLAW: '/nowhere/openclaw', OPENCLAW_STATE_DIR: path.join(dir, 'state') };
  const seen = async want => { for (let i = 0; i < 300; i++) { try { const w = JSON.parse(fs.readFileSync(at, 'utf8')); if (await want(w)) return w; } catch {} await new Promise(r => setTimeout(r, 100)); } throw new Error('waited in vain for the window'); };
  const ask = (w, what) => fetch(`http://127.0.0.1:${w.port}/api/${what}`, { method: 'POST', headers: { Cookie: `ocut=${w.key}`, Origin: `http://127.0.0.1:${w.port}`, 'Content-Type': 'application/json' }, body: '{}' });
  const hello = async w => (await (await fetch(`http://127.0.0.1:${w.port}/api/hello`, { headers: { Cookie: `ocut=${w.key}` } })).json()).version;
  let last;
  try {
    const r = await run(path.join(apps, name, 'Contents/MacOS/launch'), ['open'], env); assert.equal(r.code, 0, r.err + r.out);
    const old = last = await seen(() => true); assert.equal(await hello(old), version);
    const no = await ask(old, 'updatetool'); assert.equal(no.status, 500); assert.match((await no.json()).error, /damaged/); assert.equal(await hello(old), version, 'it goes on as before');
    digest = `sha256:${createHash('sha256').update(fs.readFileSync(newer)).digest('hex')}`;
    const yes = await ask(old, 'updatetool'); assert.equal(yes.status, 200, await yes.text());
    const now = last = await seen(async w => w.key !== old.key && await hello(w) === '99.0.0');
    for (let i = 0; i < 50 && await hello(old).catch(() => ''); i++) await new Promise(r => setTimeout(r, 100));
    await assert.rejects(hello(old), 'the old window is gone');
    assert.match(fs.readFileSync(path.join(apps, name, 'Contents/Info.plist'), 'utf8'), /<string>99\.0\.0<\/string>/); assert.notEqual(now.pid, old.pid);
  } finally { if (last) await ask(last, 'quit').catch(() => {}); s.end(); }
});
