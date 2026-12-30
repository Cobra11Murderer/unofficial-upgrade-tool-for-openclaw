// Opens the window on the stand-in, to look at it: node tests/window-demo.mjs [port-file] [state as JSON]
import fs from 'node:fs';
import { setup } from './setup.mjs';
const t = await setup({ slow: 120, ...JSON.parse(process.argv[3] ?? '{}') });
Object.assign(t.limits, { steadyMs: 4000, start: 60000, settle: 60000, answer: 600000, pollMs: 500 });
const { serve } = await import('../lib/server.mjs');
const w = await serve({ idleMs: 20 * 60000 });
if (process.argv[2]) fs.writeFileSync(process.argv[2], w.url); else console.log(w.url);
await w.whenClosed; await t.end(); process.exit(0);
