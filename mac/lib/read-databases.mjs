// Prints the format that OpenClaw's databases need, for example {"state":52,"agent":31}. Only reads. Runs as a program
// of its own, because reading a big one would hold up the window.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const dir = process.argv[2], found = {};
const size = f => { try { return fs.statSync(f).size; } catch { return 0; } };
function read(name, options, floor, content) {
  const d = new DatabaseSync(name, options), one = q => { try { return q && d.prepare(q).get(); } catch {} };
  try {
    let v = d.prepare('pragma user_version').get().user_version;
    const f = one(floor), c = one(content);
    if (c && Number(c.v) > v) v = Number(c.v);
    return f && f.v != null ? Number(f.v) : v;
  } finally { d.close(); }
}
function look(key, file, ...queries) {
  if (!size(file)) return;
  let v, tmp;
  // What a gateway that was ended had not yet moved from the journal into the database counts too. The journal is only
  // read together with a copy: opening the original would change the files next to it.
  if (size(`${file}-wal`) > 32 && size(file) + size(`${file}-wal`) < 1e9) try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-tool-'));
    const t = path.join(tmp, 'copy');
    fs.copyFileSync(file, t); fs.copyFileSync(`${file}-wal`, `${t}-wal`);
    v = read(t, {}, ...queries);
  } catch {} finally { if (tmp) try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
  if (!(v > 0)) try { const u = pathToFileURL(file); u.search = '?immutable=1'; v = read(u, { readOnly: true }, ...queries); } catch {}
  if (v > 0 && !(found[key] >= v)) found[key] = v;
}
look('state', path.join(dir, 'state', 'openclaw.sqlite'),
  "select min_reader v from config_machine_state where state_key='state.schema.contentVersion'",
  "select value_json v from config_machine_state where state_key='state.schema.contentVersion'");
let agents = [];
try { agents = fs.readdirSync(path.join(dir, 'agents')); } catch {}
for (const a of agents) look('agent', path.join(dir, 'agents', a, 'agent', 'openclaw-agent.sqlite'), "select min_reader v from schema_meta where meta_key='primary'");
console.log(JSON.stringify(found));
