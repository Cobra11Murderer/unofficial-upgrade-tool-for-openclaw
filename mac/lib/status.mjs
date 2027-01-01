// What is installed, whether the gateway answers, and the checks before an upgrade.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { backupDir, commandPath, findOpenClaw, freeBytes, openclaw, openclawJson, readable, readJson, redact, runFile, stateDir, tilde, toolDir } from './system.mjs';
import { backChoices, countHoles, holesIn, knownHoles, nodeFix, versionInfo, versionList } from './releases.mjs';
import { inRange, isNewer } from './versions.mjs';

// { up, ready, status }. Something that answers without being ready is still starting, or a part of it failed.
export async function probe(url, ms = 5000) {
  try {
    const r = await fetch(new URL('readyz', url), { signal: AbortSignal.timeout(ms), redirect: 'manual' });
    const b = readJson(await r.text());
    // Older versions know no /readyz: there an answer at all has to do.
    return { up: true, ready: r.status === 404 || (b ? b.coreReady === true || b.ready === true : r.ok), failing: b?.failing ?? [], status: r.status };
  } catch { return { up: false, ready: false, failing: [], status: 0 }; }
}

const gatewayUrl = g => { try { return new URL(g?.gateway?.controlUiLinks?.httpUrl).href; } catch { return `http://127.0.0.1:${g?.gateway?.port ?? 18789}/`; } };
const commandText = g => (g?.service?.command?.programArguments ?? []).join(' ');
// The Node.js that the gateway's service runs on. OpenClaw's updater goes by it, and it needn't be the shell's.
const serviceNode = g => { const f = g?.service?.command?.programArguments?.[0] ?? ''; return path.isAbsolute(f) && path.basename(f) === 'node' && fs.existsSync(f) ? f : ''; };

export async function readStatus() {
  const { cli, app } = await findOpenClaw();
  const s = { at: Date.now(), cli, app, installed: '', latest: '', channel: 'stable', update: false, gateway: null, active: null, last: null, repair: '', problem: '' };
  if (!cli) { s.problem = app ? 'app' : 'none'; return s; }
  const [g, u] = await Promise.all([
    openclawJson(['gateway', 'status', '--json'], { timeoutMs: 90000 }),
    openclawJson(['update', 'status', '--json'], { timeoutMs: 90000 }),
  ]);
  const gv = g.value, uv = u.value;
  s.installed = uv?.releaseStatus?.cli?.version ?? gv?.cli?.version ?? '';
  if (!s.installed) {
    const r = await openclaw(['--version'], { timeoutMs: 60000 });
    s.installed = /\d{4}\.\d+\.\d+[\w.-]*/.exec(r.out)?.[0] ?? '';
    if (!s.installed) { s.problem = 'silent'; s.why = redact((r.err || r.out || g.err).trim().split('\n').slice(-3).join('\n')); return s; }
  }
  const url = gatewayUrl(gv), args = commandText(gv);
  s.gateway = {
    url, ...(await probe(url)), service: gv?.service?.loaded === true || !!gv?.service?.command,
    version: uv?.releaseStatus?.gateway?.version ?? gv?.gateway?.version ?? '',
    configValid: gv?.config?.cli?.valid !== false, node: serviceNode(gv),
    // OpenClaw's Mac app runs its own copy, and updates it itself.
    byApp: /\/OpenClaw\.app\//.test(args) || args.includes(path.join(stateDir(), 'runtime') + path.sep),
  };
  s.channel = uv?.channel?.value ?? 'stable';
  s.kind = uv?.update?.installKind ?? '';
  s.active = uv?.activeRun ?? null; s.last = uv?.lastRun ?? null;
  s.trial = uv?.releaseStatus?.trial?.phase === 'pending' ? uv.releaseStatus.trial.version : '';
  s.repair = uv?.abandonedRun || uv?.staleRun ? 'stale' : uv?.owedSteps?.length ? 'owed' : '';
  s.latest = uv?.availability?.latestVersion ?? '';
  try {
    const list = await versionList();
    s.latest = s.latest || list.tags[s.channel === 'extended-stable' || s.channel === 'beta' ? s.channel : 'latest'] || '';
  } catch (e) { s.offline = e.message; }
  s.update = uv?.availability?.available === true || isNewer(s.latest, s.installed);
  return s;
}

// Which Node.js the openclaw command runs with, or the version of the one at `file`.
export async function nodeVersion(file) {
  const [program, ...args] = file ? [file] : process.platform === 'win32' ? [process.execPath] : ['/usr/bin/env', 'node'];
  const r = await runFile(program, [...args, '--version'], { env: { ...process.env, PATH: await commandPath() }, timeoutMs: 20000 });
  return /v(\d+\.\d+\.\d+)/.exec(r.out)?.[1] ?? '';
}

// The publicly known security holes in what is installed, and what closes them. null if nobody could be asked.
export async function readHoles(s) {
  if (!s.installed) return null;
  const to = s.update ? s.latest : '', node = s.gateway?.node ? await nodeVersion(s.gateway.node) : '';
  const [known, fix] = await Promise.all([knownHoles([...new Set([s.installed, to].filter(Boolean))]).catch(() => null), node ? nodeFix(node).catch(() => '') : '']);
  if (!known && !fix) return null;
  const now = known ? holesIn(known, s.installed) : [], then = to && known ? holesIn(known, to) : now;
  const list = now.map(h => ({ id: h.id, severity: h.severity, title: h.title, closed: then.every(x => x.id !== h.id) })), closed = list.filter(h => h.closed).length, them = now.length === 1 ? 'it' : 'them';
  const what = to ? ` ${to} ${closed === now.length ? `closes ${now.length === 1 ? 'it' : 'all of them'}` : closed ? `closes ${closed} of them` : `doesn't close ${them} yet`}.` : s.latest ? ` ${s.channel === 'stable' ? 'There is no newer version yet.' : `The ${s.channel} releases have nothing newer yet.`}` : '';
  return { list, to, sure: known?.from.length === 2, text: [now.length && `OpenClaw ${s.installed} has ${countHoles(now)}.${what}`, fix && `Node.js ${node}, which the gateway runs on, has a known security hole. ${fix} closes it.`].filter(Boolean).join(' ') };
}

export async function databaseFormats() {
  const r = await runFile(process.execPath, ['--no-warnings', fileURLToPath(new URL('./read-databases.mjs', import.meta.url)), stateDir()], { timeoutMs: 120000, env: process.env });
  return readJson(r.out) ?? {};
}
// Why a version that knows the formats `knows` can't read today's databases; '' if it can, or nothing says it can't.
export function whyUnreadable(knows, today) {
  if (!knows || !today) return '';
  return [['state', 'the main database needs'], ['agent', "the agents' databases need"]]
    .filter(([k]) => today[k] && knows[k] && Number(today[k]) > Number(knows[k]))
    .map(([k, t]) => `${t} format ${today[k]} now, and it knows up to ${knows[k]}`).join('; ');
}

const historyFile = () => path.join(toolDir(), 'history.jsonl');
export function readHistory() {
  try { return fs.readFileSync(historyFile(), 'utf8').split('\n').map(readJson).filter(Boolean); } catch { return []; }
}
export function addHistory(entry) {
  try { fs.mkdirSync(toolDir(), { recursive: true, mode: 0o700 }); fs.appendFileSync(historyFile(), `${JSON.stringify(entry)}\n`, { mode: 0o600 }); } catch {}
}

export function listBackups() {
  const dir = backupDir();
  try {
    return fs.readdirSync(dir).filter(n => n.endsWith('openclaw-backup.tar.gz'))
      .map(name => { const st = fs.statSync(path.join(dir, name)); return { name, path: path.join(dir, name), at: st.mtimeMs, bytes: st.size }; })
      .sort((a, b) => b.at - a.at);
  } catch { return []; }
}

export async function goBackList(status) {
  const list = await versionList();
  return backChoices(list.versions, status.installed, readHistory());
}

// What to know before a change to version `to`. Every check: { level: 'ok' | 'warn' | 'stop', text }.
export async function checkBefore(status, to, kind) {
  const checks = [], say = (level, text) => checks.push({ level, text });
  const g = status.gateway, back = kind === 'back';
  if (g?.byApp) {
    say('stop', "This gateway belongs to OpenClaw's Mac app, which updates it itself: in OpenClaw's dashboard, Settings, Updates. This tool leaves it alone.");
    return { to, checks };
  }
  if (!to) { say('stop', 'Which version is the newest could not be found out. Is this Mac online?'); return { to, checks }; }
  if (status.active) say('stop', 'Another update of OpenClaw is running, or was cut off. Wait until it has finished, or use Finish or repair.');
  if (back && status.channel === 'extended-stable') say('stop', "This OpenClaw follows the extended-stable releases, and there its updater doesn't go back to a version.");

  const tag = back ? ['--tag', to] : [];
  const [info, had, node, serviceRuns, today, dry, holes] = await Promise.all([
    versionInfo(to).catch(e => ({ error: e })), back ? null : versionInfo(status.installed).catch(() => null), nodeVersion(), g?.node ? nodeVersion(g.node) : '', databaseFormats(),
    openclawJson(['update', ...tag, '--dry-run', '--json', ...(back ? ['--yes'] : [])], { timeoutMs: 180000 }),
    knownHoles([...new Set([status.installed, to])]).catch(() => null),
  ]);
  if (info.error) say(info.error.status === 404 ? 'stop' : 'warn', info.error.status === 404 ? `npm has no OpenClaw ${to}.` : `npm couldn't be asked about OpenClaw ${to} (${info.error.message}).`);
  if (g?.ready) say('ok', 'The gateway runs. It keeps running while the new version is prepared.');
  else if (g?.up) say('warn', `The gateway answers, but isn't ready${g.failing.length ? ` (${g.failing.join(', ')})` : ''}.`);
  else say('warn', g?.service ? 'The gateway is off. The new version starts it at the end.' : "The gateway is off, and isn't a service of this Mac. The new version gets ready, and takes over when you start the gateway yourself.");
  if (g?.up && !g.service) say('warn', "The gateway doesn't run as a service of this Mac. If it was started by hand in Terminal, it may have to be started by hand again.");
  if (g && !g.configValid) say('stop', "OpenClaw's settings have a mistake, so the new version couldn't start with them. Run: openclaw config validate");

  const nodes = [...new Set([serviceRuns, node].filter(Boolean))], unfit = info.node ? nodes.filter(n => !inRange(info.node, n)) : [];
  for (const n of unfit) say('stop', `OpenClaw ${to} needs Node.js ${info.node}, and ${nodes.length < 2 ? 'this Mac has' : n === serviceRuns ? 'the gateway runs on' : 'the openclaw command runs on'} ${n}. Update ${nodes.length < 2 ? 'Node.js' : 'that Node.js'} first.`);
  if (info.node && nodes.length && !unfit.length) say('ok', `Node.js ${nodes.join(' and ')} ${nodes.length < 2 ? 'fits' : 'fit'}.`);
  const why = whyUnreadable(info.formats, today);
  if (why && back) say('stop', `OpenClaw ${to} can't read today's data: ${why}. Going back to it also needs the data from before the change, and this tool can't change both at once. OpenClaw's own steps: docs.openclaw.ai/cli/update/repair-and-recovery`);
  else if (why) say('stop', `OpenClaw ${to} can't read today's data: ${why}.`);
  else if (info.formats && today.state) {
    // The two versions are compared, not the new one with today's databases: these only say who can read them, which is
    // nearly always an older version than the one that wrote them.
    if (back) say('ok', `OpenClaw ${to} can read today's data.`);
    else if (!had?.formats) say('warn', "Whether this upgrade changes the format of OpenClaw's databases couldn't be found out, so the backup matters.");
    else if (['state', 'agent'].some(k => Number(info.formats[k]) > Number(had.formats[k]))) say('warn', `This upgrade changes the format of OpenClaw's databases. OpenClaw ${status.installed} may not be able to read them afterwards, so the backup matters.`);
    else say('ok', 'The databases keep their format.');
  }
  if (back) say('warn', "Going back changes only the program. Settings that a newer version has changed stay as they are.");

  const room = [['OpenClaw', freeBytes(stateDir()), 3e9], ['the backup', freeBytes(backupDir()), 1e9]].filter(([, free]) => free != null);
  const tight = room.find(([, free, need]) => free < need);
  if (tight) say('stop', `Only ${readable(tight[1])} is free for ${tight[0]}. The upgrade needs about ${readable(tight[2])}.`);
  else if (room.length) say('ok', `${readable(Math.min(...room.map(r => r[1])))} free.`);

  // What OpenClaw's own updater thinks of it, without changing anything.
  const run = dry.value?.run ?? dry.value;
  if (dry.value?.status === 'error' || run?.status === 'failed') say('stop', `OpenClaw's updater refuses: ${reasonText(dry.value)}`);
  else if (!dry.value) say('warn', `OpenClaw's updater couldn't give a preview${dry.timedOut ? ' within 3 minutes' : ''}.`);
  for (const n of dry.value?.notes ?? []) if (/would refuse/i.test(n)) say('stop', redact(n));

  let closes = [], opens = [];
  if (holes) {
    const now = holesIn(holes, status.installed), then = holesIn(holes, to);
    closes = now.filter(h => !then.some(x => x.id === h.id)); opens = then.filter(h => !now.some(x => x.id === h.id));
    if (closes.length) say('ok', `Closes ${countHoles(closes)}.`);
    if (opens.length) say('warn', `Has ${countHoles(opens)} that ${status.installed} doesn't have.`);
    if (!then.length && holes.from.length === 2) say('ok', `No security hole is known in OpenClaw ${to}.`);
    if (!closes.length && !opens.length && then.length) say('warn', `Still has ${countHoles(then)}.`);
    if (holes.from.length < 2) say('warn', `Only ${holes.from[0] === 'npm' ? "npm's" : "GitHub's"} list of known security holes could be looked up. There may be more.`);
  } else say('warn', "Known security holes couldn't be looked up.");
  for (const n of nodes) { const fix = await nodeFix(n).catch(() => ''); if (fix) say('warn', `Node.js ${n} has a known security hole. ${fix} closes it.`); }
  return { to, checks, closes, opens };
}

// Why an update ended the way it did, in a sentence. Takes both forms of the updater's answer.
const reasons = {
  'no-target': 'that version could not be found',
  'gateway-stop-unverified': "it can't stop the gateway safely, because the gateway doesn't run as a service of this Mac. Stop it where it was started, then try again",
  'invalid-config': "OpenClaw's settings have a mistake. Run: openclaw config validate",
  'update-running': 'another update is running',
  'already-current': 'this version is installed already',
  'state-migrated-no-rollback': 'the new version has already changed the data, so the old one could not be put back. Use Finish or repair',
  'rollback-state-unverified': 'it is not certain that the old version can read the data. Use Finish or repair',
  'update-recovery-pending': 'an earlier update was not finished. Use Finish or repair',
  'gateway-readiness-unverified': 'the gateway was still starting when the updater stopped waiting',
  'still-starting': 'the gateway was still starting when the updater stopped waiting',
  'global-install-permission-denied': "this account may not write to npm's folder. The administrator who installed OpenClaw has to update it",
  'preflight-insufficient-space': 'there is not enough free space', 'snapshot-capacity-insufficient': 'there is not enough free space', 'snapshot-space-preflight': 'there is not enough free space',
  'restart-unhealthy': 'the gateway did not come up with the new version',
};
export function reasonText(v) {
  const run = v?.run ?? v, reason = v?.reason ?? run?.reason ?? '';
  const more = run?.origin?.nextAction ?? v?.failedStep?.stderrTail ?? run?.steps?.flatMap(s => s.failureFacts ?? []).find(f => f.message)?.message ?? '';
  const first = redact(more).split('\n').find(l => l.trim()) ?? '';
  return reasons[reason] ? `${reasons[reason]}.` : [reason && `"${reason}"`, first].filter(Boolean).join(': ') || 'no reason given';
}
export { tilde };
