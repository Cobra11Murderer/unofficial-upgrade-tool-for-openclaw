// Putting a backup back. OpenClaw's own command checks an archive and unpacks it into an empty folder, and leaves the
// rest to you. The rest is here: the gateway stops, today's data is set aside (not deleted), the backup takes its place,
// and the gateway starts. If it doesn't come up, everything goes back to where it was.
import fs from 'node:fs';
import path from 'node:path';
import { backupDir, duration, freeBytes, openclaw, openclawJson, readable, readJson, redact, sleep, stateDir, tilde } from './system.mjs';
import { addHistory, listBackups, probe, readHistory, readStatus } from './status.mjs';
import { limits, patience, steady, stopService } from './job.mjs';
import { isNewer } from './versions.mjs';

// This Mac's own, which stays as it is: programs and packages that OpenClaw has installed in there (most of them aren't
// in a backup), what the gateway's service starts with, and the logs.
const own = /^(bin|lib|tools|runtime|dev|git|git-install|npm|npm-runtime|plugin-runtime-deps|plugin-skills|\.pnpm-store|service-env|logs|tmp|cache|completions)$/;
const there = p => { try { fs.lstatSync(p); return true; } catch { return false; } };
const names = d => { try { return fs.readdirSync(d); } catch { return []; } };
const text = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const same = (a, b) => { const real = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } }; return real(a) === real(b); };
const sentence = t => t.trim().replace(/([^.!?])$/, '$1.');
const when = at => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const stampOf = d => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-') + `-${[d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join('')}`;

// What an earlier restore has set aside. It lies with the backups, where Finder shows it, or next to OpenClaw's own
// folder if the backups are on another disk.
const besides = () => [[backupDir(), 'before-restore-'], [path.dirname(stateDir()), `${path.basename(stateDir())}-before-restore-`]];
export function listSetAside() {
  const history = readHistory();
  return besides().flatMap(([dir, start]) => names(dir).filter(n => n.startsWith(start) && /^\d{4}-\d\d-\d\d-\d{6}$/.test(n.slice(start.length))).map(name => {
    const p = path.join(dir, name), t = name.slice(start.length), at = new Date(`${t.slice(0, 10)}T${t.slice(11, 13)}:${t.slice(13, 15)}:${t.slice(15)}`).getTime();
    return { name, path: p, at, folder: true, version: history.findLast(h => h.aside === p)?.from ?? '' };
  })).sort((a, b) => b.at - a.at);
}
export const restoreChoices = () => [...listBackups(), ...listSetAside()].sort((a, b) => b.at - a.at);

// Deletes a backup, or what a restore has set aside. Only one that is in the list, and for good: macOS lets no program
// like this one put things into the Trash.
export function deleteBackup(name) {
  const what = restoreChoices().find(c => c.name === name);
  if (!what) throw new Error("That backup isn't there any more.");
  fs.rmSync(what.path, { recursive: true, force: true, maxRetries: 3 });
  return what;
}

// What to know before it. The backup itself is looked at by the job, before anything is touched: that takes a while.
export function checkRestore(status, name) {
  const what = restoreChoices().find(c => c.name === name), checks = [], say = (level, t) => checks.push({ level, text: t }), g = status.gateway;
  if (!what) { say('stop', "That backup isn't there any more."); return { checks }; }
  if (!status.installed) say('stop', 'OpenClaw was not found on this Mac.');
  if (g?.byApp) say('stop', "This gateway belongs to OpenClaw's Mac app. This tool leaves it alone.");
  else if (g?.up && !g.service) say('stop', "The gateway runs, but isn't a service of this Mac, so this tool can't stop it. Stop it where it was started, then try again.");
  if (status.active) say('stop', 'An update of OpenClaw is running, or was cut off. Wait until it has finished, or use Finish or repair.');
  try { if (fs.lstatSync(stateDir()).isSymbolicLink()) say('stop', `${tilde(stateDir())} is a link to another folder. This tool only replaces a folder.`); } catch {}
  if (checks.length) return { what, checks };
  say('ok', `Everything goes back to how it was ${what.folder ? 'before the restore of' : 'on'} ${when(what.at)}: settings, sign-ins, chats, agents and their workspaces.`);
  say('ok', "What is there today isn't deleted. It's set aside, and can be put back in the same way.");
  say('warn', 'Channels can lose their connection, WhatsApp above all, and may have to be linked again. Approvals go back too, so look through them afterwards.');
  say(g?.service ? 'ok' : 'warn', g?.up ? 'The gateway runs until the backup is checked and unpacked. Then it is offline for a moment.' : g?.service ? 'The gateway is off. It starts at the end, to see whether it works with the backup.' : "The gateway isn't a service of this Mac. Start it yourself at the end.");
  const free = freeBytes(stateDir()); if (free != null) say(what.folder || free > what.bytes * 4 ? 'ok' : 'warn', `${readable(free)} free.${what.folder ? '' : ' The backup is unpacked next to what is there.'}`);
  return { what, checks };
}

export async function restore(job, { name }) {
  job.step('check', 'Looking whether anything speaks against it');
  const s = await readStatus(), { what, checks } = checkRestore(s, name), stop = checks.find(c => c.level === 'stop');
  if (stop) return job.finish('failed', `Nothing was changed. ${stop.text}`);
  job.title = what.folder ? `Putting back what was there before the restore of ${when(what.at)}` : `Putting back the backup from ${when(what.at)}`; job.changed();
  const live = stateDir(), stamp = stampOf(new Date()), stage = `${live}-restoring-${stamp}`, g = s.gateway;
  const drop = () => { try { fs.rmSync(stage, { recursive: true, force: true }); } catch {} };
  // One that was cut off, by a power failure say, has left its copy behind, with the keys in it. The archive is still there.
  for (const n of names(path.dirname(live))) {
    const p = path.join(path.dirname(live), n);
    if (/^-restoring-\d{4}-\d\d-\d\d-\d{6}$/.test(n.slice(path.basename(live).length)) && n.startsWith(path.basename(live))) try { if (Date.now() - fs.lstatSync(p).mtimeMs > 2 * limits.backup) fs.rmSync(p, { recursive: true, force: true }); } catch {}
  }
  let from = what.path, outside = [];
  if (!what.folder) {
    job.step('unpack', `Checking and unpacking the backup${g?.up ? '. The gateway keeps running' : ''}`);
    const no = why => { drop(); job.finish('failed', `Nothing was changed. ${why}`); };
    const r = await openclawJson(['backup', 'restore', what.path, '--target', stage, '--json'], { timeoutMs: limits.backup, signal: job.abort.signal, onLine: (l, by) => { if (by === 'err') job.say(l); } });
    if (job.abort.signal.aborted) { drop(); return job.finish('cancelled', 'Cancelled. Nothing was changed.'); }
    if (r.code !== 0) {
      if (/unknown command/i.test(r.err + r.out)) return no(`OpenClaw ${s.installed} can't unpack backups yet. Upgrade it first.`);
      return no(r.timedOut ? `Unpacking wasn't done after ${duration(limits.backup)}.` : `This backup can't be put back: ${redact(r.value?.error?.message || (r.err || r.out).trim().split('\n').at(-1)) || `the command ended with ${r.code}`}`);
    }
    const root = path.basename(String(r.value?.archiveRoot ?? '')), m = readJson(text(path.join(stage, root, 'manifest.json'))), state = m?.assets?.find(a => a.kind === 'state');
    from = state ? path.resolve(stage, String(state.archivePath)) : '';
    if (!from.startsWith(stage + path.sep) || !there(from)) return no("This archive doesn't hold all of OpenClaw's data, so it can't take its place.");
    job.say(`Made by OpenClaw ${m.runtimeVersion}, on ${when(m.createdAt)}.`);
    if (!same(m.paths?.stateDir ?? '', live)) return no(`This backup is from another Mac or another user (${m.paths?.stateDir}), and its settings name that folder. OpenClaw's guide covers such a move: docs.openclaw.ai/install/migrating`);
    if (isNewer(m.runtimeVersion, s.installed)) return no(`This backup is from OpenClaw ${m.runtimeVersion}, and the ${s.installed} installed here may not be able to read it. Upgrade OpenClaw first.`);
    // The same folder can have two names, if there is a link on the way to it.
    outside = m.assets.filter(a => a !== state).map(a => String(a.sourcePath)).filter(p => ![live, m.paths.stateDir].some(d => p.startsWith(d + path.sep)));
  } else if (what.version && isNewer(what.version, s.installed)) return job.finish('failed', `Nothing was changed. That data is from OpenClaw ${what.version}, and the ${s.installed} installed here may not be able to read it. Upgrade OpenClaw first.`);
  if (job.abort.signal.aborted) { drop(); return job.finish('cancelled', 'Cancelled. Nothing was changed.'); }

  job.canCancel = false;
  job.step('switch', g?.up ? 'Switching. The gateway is offline for a moment' : 'Putting it in place');
  const off = Date.now(), start = () => openclaw(['gateway', 'start'], { timeoutMs: limits.start, onLine: l => job.say(l) });
  if (g?.service) {
    const r = await stopService(job), until = Date.now() + Math.min(limits.start, 180000);
    while ((await probe(g.url)).up && Date.now() < until) await sleep(Math.min(limits.pollMs, 1000));
    // It may still end a moment later. `start` leaves one that runs alone.
    if ((await probe(g.url)).up) { drop(); if (g.up) await start(); return job.finish('failed', sentence(`Nothing was changed, because the gateway didn't stop. ${redact((r.err || r.out).trim().split('\n').at(-1) ?? '')}`)); }
  }
  // Only renames, so it takes no time and no space, and can be undone in the opposite order.
  const moved = [], move = (a, b) => { fs.mkdirSync(path.dirname(b), { recursive: true, mode: 0o700 }); fs.renameSync(a, b); moved.push([a, b]); };
  const undo = () => { while (moved.length) { const [a, b] = moved.at(-1); fs.renameSync(b, a); moved.pop(); } };
  // Nothing may end here without saying where the data is.
  const backOut = async why => {
    job.endStep('failed'); job.step('undo', 'Putting everything back as it was');
    if (g?.service) await stopService(job);
    try { undo(); } catch (e) { return job.finish('failed', `${why} And not all of it could be put back as it was (${e.message}). Your data from before is in ${tilde(moved[0][1])}.`); }
    drop();
    if (!g?.up) { job.endStep('done'); return job.finish('returned', `${why} Everything is as it was before.`); }
    const runs = await steady(g.url, patience(await start())); job.endStep(runs ? 'done' : 'failed');
    job.finish('returned', `${why} Everything is as it was before${runs ? ', and the gateway runs' : ", but the gateway isn't ready yet"}.`);
  };
  let aside = '';
  const lost = [];
  try {
    const [dir, begin] = besides().find(([d]) => { try { fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return fs.statSync(d).dev === fs.statSync(path.dirname(live)).dev; } catch { return false; } });
    aside = path.join(dir, `${begin}${stamp}`);
    if (there(live)) move(live, aside);
    move(from, live);
    for (const n of names(aside).filter(n => own.test(n))) { if (there(path.join(live, n))) move(path.join(live, n), path.join(stage, 'unused', n)); move(path.join(aside, n), path.join(live, n)); }
    // A plugin's packages aren't in a backup either. They still fit if the plugin is the same.
    for (const n of names(path.join(live, 'extensions'))) {
      const now = path.join(live, 'extensions', n), was = path.join(aside, 'extensions', n), p = text(path.join(now, 'package.json'));
      if (!Object.keys(readJson(p)?.dependencies ?? {}).length || there(path.join(now, 'node_modules'))) continue;
      if (p === text(path.join(was, 'package.json')) && there(path.join(was, 'node_modules'))) move(path.join(was, 'node_modules'), path.join(now, 'node_modules')); else lost.push(n);
    }
  } catch (e) { return backOut(`The backup couldn't be put in place: ${e.message}.`); }

  job.step('doctor', 'OpenClaw brings the data up to date');
  // Only the data: the gateway's service has to fit today's data too, if this has to be undone.
  const d = await openclaw(['doctor', '--fix', '--non-interactive'], { timeoutMs: limits.settle, env: { OPENCLAW_SERVICE_REPAIR_POLICY: 'external' }, onLine: l => job.say(l) });
  if (d.code !== 0) job.say(`OpenClaw's doctor ended with ${d.code}. Whether the gateway starts counts.`);
  let ran = '';
  if (g?.service) {
    job.step('healthy', 'Waiting until the gateway is ready');
    const r = await start();
    const url = (await readStatus()).gateway?.url ?? g.url;   // the backup can have another port
    if (!await steady(url, patience(r))) return backOut(sentence(`The gateway didn't come up with this backup. ${redact((r.err || r.out).trim().split('\n').at(-1) ?? '')}`));
    ran = g.up ? ` The gateway was offline for ${duration(Date.now() - off - limits.steadyMs)}.` : ' The gateway runs.';
  }
  addHistory({ at: new Date().toISOString(), kind: 'restore', from: s.installed, to: s.installed, status: 'succeeded', backup: what.path, aside });
  if (outside.length) {
    let copies = stage; try { const to = path.join(path.dirname(aside), `not-put-back-${stamp}`); fs.renameSync(stage, to); copies = to; } catch {}
    job.say(`Not put back, because OpenClaw keeps it outside of ${tilde(live)}: ${outside.map(tilde).join(', ')}. The copies are in ${tilde(copies)}.`);
  } else drop();
  if (lost.length) job.say(`These plugins need their packages again: ${lost.map(n => `openclaw plugins update ${n}`).join('; ')}`);
  job.finish('done', [`${what.folder ? 'What was there before' : `The backup from ${when(what.at)}`} is back.${ran}`, there(aside) && `What it replaced is in ${tilde(aside)}. It holds keys and chats, so delete it once you are happy.`,
    !g?.service && 'Start the gateway where you usually do.', lost.length && `${lost.length === 1 ? 'A plugin needs its' : `${lost.length} plugins need their`} packages again; the log says how.`, outside.length && "Some data that OpenClaw keeps elsewhere wasn't put back; the log says which."].filter(Boolean).join(' '));
}
