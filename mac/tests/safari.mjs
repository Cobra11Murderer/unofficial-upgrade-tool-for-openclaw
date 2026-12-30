// The window in the real Safari, with the stand-in for OpenClaw: is everything on the page to be seen, and does an
// upgrade work with clicks? Needs a Mac with "safaridriver --enable". Pictures go to the folder given.
//   node mac/tests/safari.mjs dist
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const to = path.resolve(process.argv[2] ?? '.'), env = { ...process.env }, wait = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(to, { recursive: true });
const { setup } = await import('./setup.mjs'), t = await setup({ slow: 60, backup: 'fails once' });
Object.assign(t.limits, { steadyMs: 2000, start: 60000, settle: 60000, answer: 60000, pollMs: 300 });
const w = await (await import('../lib/server.mjs')).serve({ idleMs: 600000 });
const driver = spawn('safaridriver', ['-p', '4455'], { env, stdio: 'inherit' });
async function call(method, where, body) {
  const r = await fetch(`http://127.0.0.1:4455${where}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), v = (await r.json()).value;
  if (!r.ok) throw new Error(`${where}: ${v?.error}: ${v?.message}`);
  return v;
}
let session = '', failed;
const run = script => call('POST', `${session}/execute/sync`, { script, args: [] });
const picture = async name => {
  fs.writeFileSync(path.join(to, `safari-${name}.png`), Buffer.from(await call('GET', `${session}/screenshot`), 'base64'));
  try { execFileSync('screencapture', ['-x', path.join(to, `safari-${name}-screen.png`)], { env }); } catch {}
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
  const s = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } }); session = `/session/${s.sessionId}`;
  console.log('Safari', s.capabilities.browserVersion);
  await call('POST', `${session}/window/rect`, { width: 900, height: 800 });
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
if (session) await call('DELETE', session).catch(() => {});
driver.kill(); w.close(); await t.end(); process.exit(failed ? 1 : 0);
