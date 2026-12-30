// For now: why are Safari's pictures of the window empty?
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ink } from './picture.mjs';
const to = path.resolve(process.argv[2]), env = { ...process.env }, wait = ms => new Promise(r => setTimeout(r, ms)); fs.mkdirSync(to, { recursive: true });
const { setup } = await import('./setup.mjs'), t = await setup({}), w = await (await import('../lib/server.mjs')).serve({ idleMs: 600000 });
const plain = http.createServer((q, a) => { a.writeHead(200, { 'Content-Type': 'text/html' }); a.end('<!doctype html><title>x</title><body style="background:#fafafc"><h1>A simple page</h1><p style="background:#27796c;color:#fff;padding:40px">Some text on a color</p><button>A button</button>'); });
await new Promise(r => plain.listen(0, '127.0.0.1', r));
const driver = spawn('safaridriver', ['-p', '4455'], { env, stdio: 'inherit' });
async function call(method, where, body) { const r = await fetch(`http://127.0.0.1:4455${where}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }), v = (await r.json()).value; if (!r.ok) throw new Error(`${where}: ${v?.error}: ${v?.message}`); return v; }
let s = '';
const run = script => call('POST', `${s}/execute/sync`, { script, args: [] });
const shot = async () => Buffer.from(await call('GET', `${s}/screenshot`), 'base64');
const look = async (name, ms = 1500) => { await wait(ms); const p = await shot(); fs.writeFileSync(path.join(to, `why-${name}.png`), p); let screen = '-'; try { const f = path.join(to, `why-${name}-screen.png`); execFileSync('screencapture', ['-x', '-R0,90,850,600', f], { env }); screen = ink(fs.readFileSync(f)); } catch (e) { screen = e.message.slice(0, 80); } const n = ink(p); console.log(`${n > 300 ? 'DRAWN' : 'EMPTY'}  ${name}: ${n} (screen: ${screen})`); return n > 300; };
let code = 0;
try {
  for (let i = 0; ; i++) try { if ((await call('GET', '/status')).ready) break; } catch (e) { if (i > 50) throw e; await wait(200); }
  s = `/session/${(await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } })).sessionId}`;
  await call('POST', `${s}/window/rect`, { width: 900, height: 740 });
  await call('POST', `${s}/url`, { url: `http://127.0.0.1:${plain.address().port}/` }); await look('simple page');
  await call('POST', `${s}/url`, { url: 'https://example.com/' }); await look('example.com');
  await call('POST', `${s}/url`, { url: w.url }); const drawn = await look('the window'); console.log('Opened after another site:', await run('return location.href.replace(/key=.*/, "key") + " | " + document.styleSheets.length + " styles | " + document.body.innerText.slice(0, 150).replace(/\\n/g, " / ")'));
  console.log(await run("return JSON.stringify({ dark: matchMedia('(prefers-color-scheme: dark)').matches, hidden: document.hidden, state: document.visibilityState, paint: performance.getEntriesByType('paint').map(p => p.name + ' ' + Math.round(p.startTime)), rules: document.styleSheets[0].cssRules.length })"));
  await run("window.scrollTo(0, 40)"); await look('after scrolling'); await run("window.scrollTo(0, 0)");
  await run("document.styleSheets[0].disabled = true"); await look('without its styles'); await run("document.styleSheets[0].disabled = false"); await look('with its styles again');
  if (!drawn) {
    const n = await run('return document.styleSheets[0].cssRules.length');
    for (let i = 0; i < n; i++) {
      const text = await run(`const s = document.styleSheets[0], r = s.cssRules[${i}].cssText; s.deleteRule(${i}); return r`);
      await wait(150); const p = ink(await shot()); if (p > 300) console.log(`DRAWN without rule ${i}: ${p}  ${text.slice(0, 200)}`);
      await run(`document.styleSheets[0].insertRule(${JSON.stringify(text)}, ${i})`);
    }
  }
} catch (e) { console.error(e); code = 1; }
if (s) await call('DELETE', s).catch(() => {});
driver.kill(); plain.close(); w.close(); await t.end(); process.exit(code);
