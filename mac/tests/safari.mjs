// The window in the real Safari, with the stand-in for OpenClaw: is everything on the page to be seen, and does an
// upgrade work with clicks? Needs a Mac with "safaridriver --enable". Pictures go to the folder given.
//   node mac/tests/safari.mjs dist
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ink } from './picture.mjs';

// Safari's remote control sometimes stops answering, on GitHub's Intel Macs for one. That says nothing about the window,
// so then it's tried once more from the start, with a new Safari. Anything wrong with the window itself fails at once.
const silent = 75;
if (!process.env.OCUT_SAFARI_TRY) {
  let r;
  for (const go of ['1', '2']) {
    r = spawnSync(process.execPath, process.argv.slice(1), { stdio: 'inherit', timeout: 130000, killSignal: 'SIGKILL', env: { ...process.env, OCUT_SAFARI_TRY: go } });
    if (r.status !== silent && !r.error) break;
    console.log(`::warning::Safari's remote control stopped answering (try ${go} of 2).`);
    if (process.env.CI) for (const name of ['safaridriver', 'Safari']) spawnSync('killall', ['-9', name]);
  }
  process.exit(r.status ?? 1);
}

const to = path.resolve(process.argv[2] ?? '.'), env = { ...process.env }, wait = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(to, { recursive: true });
const { setup } = await import('./setup.mjs'), t = await setup({ slow: 60, backup: 'fails once' });
Object.assign(t.limits, { steadyMs: 2000, start: 60000, settle: 60000, answer: 60000, pollMs: 300 });
const w = await (await import('../lib/server.mjs')).serve({ idleMs: 600000 });
// Another site ("localhost" is one to the browser), which shows whether Safari draws anything at all here: on some of
// GitHub's virtual Macs every page stays empty in pictures.
const plain = http.createServer((q, a) => { a.writeHead(200, { 'Content-Type': 'text/html' }); a.end('<!doctype html><title>x</title><body style="background:#fafafc"><h1>A simple page</h1><p style="background:#27796c;padding:40px">Text</p>'); });
await new Promise(r => plain.listen(0, r));
const driver = spawn('safaridriver', ['-p', '4455'], { env, stdio: 'inherit' });
async function call(method, where, body, ms = 25000) {
  const r = await fetch(`http://127.0.0.1:4455${where}`, { signal: AbortSignal.timeout(ms), method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), v = (await r.json()).value;
  if (!r.ok) throw new Error(`${where}: ${v?.error}: ${v?.message}`);
  return v;
}
let session = '', failed, draws = false;
const run = script => call('POST', `${session}/execute/sync`, { script, args: [] });
const picture = async name => {
  await wait(700);
  const p = Buffer.from(await call('GET', `${session}/screenshot`), 'base64'), points = ink(p);
  fs.writeFileSync(path.join(to, `safari-${name}.png`), p); console.log(`Picture "${name}": ${points} dark points`);
  if (draws) assert.ok(points > 1500, `Safari shows next to nothing: ${name}`);
  return points;
};
const click = async css => { const e = await call('POST', `${session}/element`, { using: 'css selector', value: css }); await call('POST', `${session}/element/${Object.values(e)[0]}/click`, {}); };
const until = async (script, what) => { for (let i = 0; i < 150; i++) { const v = await run(script); if (v) return v; await wait(200); } throw new Error(`waited in vain for ${what}`); };
// Everything that should be on the page has a size, a place inside the window's width, and isn't see-through.
const seen = `return ['h1', '#gateway .text', '.versions .have', '.versions .new', '#upgrade', '#check', '[data-do=restart]', '[data-do=backup]', '#back-to', '#donate', '#quit'].map(q => {
  const e = document.querySelector(q), r = e.getBoundingClientRect(), s = getComputedStyle(e);
  return { q, text: e.textContent.trim().slice(0, 40), ok: r.width > 5 && r.height > 5 && r.left >= 0 && r.right <= innerWidth + 1 && s.visibility === 'visible' && Number(s.opacity) > 0.5 };
})`;
try {
  for (let i = 0; ; i++) try { if ((await call('GET', '/status')).ready) break; } catch (e) { if (i > 50) throw e; await wait(200); }
  const s = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } }, 60000); session = `/session/${s.sessionId}`;
  console.log('Safari', s.capabilities.browserVersion);
  await call('POST', `${session}/window/rect`, { width: 900, height: 800 });
  await call('POST', `${session}/url`, { url: `http://localhost:${plain.address().port}/` });
  draws = await picture('0-simple-page') > 1500; if (!draws) console.log("::notice::Safari draws no page at all on this Mac, so the pictures prove nothing here.");
  await call('POST', `${session}/url`, { url: w.url });
  await until("return !document.querySelector('#upgrade').disabled", 'the status');
  assert.equal(await run('return location.pathname + location.search'), '/', 'the key is gone from the address');
  const all = await run(seen); console.log(all.map(x => `${x.ok ? 'seen ' : 'NOT SEEN'} ${x.q}: ${x.text}`).join('\n')); assert.ok(all.every(x => x.ok));
  await picture('1-start');
  await click('#upgrade'); await until("return !document.querySelector('#ask').hidden", 'the question about the backup'); await picture('2-question');
  await click('#ask button'); await until("return !document.querySelector('#outcome').hidden", 'the end');
  const end = await run("return document.querySelector('#outcome').textContent"); console.log(end); assert.match(end, /^OpenClaw 2026\.12\.23 runs/); await picture('3-done');
  await call('POST', `${session}/window/rect`, { width: 420, height: 800 }); await wait(500); console.log('Too wide for a narrow window:', await run('return document.documentElement.scrollWidth - innerWidth')); await picture('4-narrow');
  console.log('The window works in Safari.');
} catch (e) { failed = e; console.error(e); }
if (session) await call('DELETE', session, undefined, 5000).catch(() => {});
driver.kill(); plain.close(); w.close(); await t.end(); process.exit(failed ? (failed.name === 'TimeoutError' ? silent : 1) : 0);
