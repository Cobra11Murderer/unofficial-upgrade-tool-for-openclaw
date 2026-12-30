// Finding OpenClaw on this Mac, and running its commands.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const home = () => process.env.HOME || os.homedir();
export const stateDir = () => process.env.OPENCLAW_STATE_DIR || path.join(process.env.OPENCLAW_HOME || home(), '.openclaw');
export const backupDir = () => process.env.OCUT_BACKUPS || path.join(home(), 'OpenClawBackups');
// What the tool itself keeps: its log and the history of upgrades.
export const toolDir = () => process.env.OCUT_DATA || (process.platform === 'darwin'
  ? path.join(home(), 'Library', 'Application Support', 'OpenClaw Upgrade Tool')
  : path.join(home(), '.local', 'share', 'openclaw-upgrade-tool'));
export const tilde = p => String(p ?? '').replace(home(), '~');

// A program started from Finder gets only /usr/bin:/bin:/usr/sbin:/sbin, not what the shell's settings add. So ask the
// shell the way Terminal starts it, and add the folders that Homebrew, npm, nvm and OpenClaw's installer use.
let pathOnce;
export function searchPath() { return (pathOnce ??= buildPath()); }
export function forgetPath() { pathOnce = undefined; }
async function buildPath() {
  const dirs = [];
  const add = list => { for (const d of list) if (d && path.isAbsolute(d) && !dirs.includes(d)) dirs.push(d); };
  if (process.platform !== 'win32' && !process.env.OCUT_PLAIN_PATH) add((await shellPath()).split(path.delimiter));
  add((process.env.PATH ?? '').split(path.delimiter));
  const h = home(), s = stateDir();
  add([path.dirname(process.execPath)]);
  if (process.platform !== 'win32') {
    add(['/opt/homebrew/bin', '/usr/local/bin', `${h}/.npm-global/bin`, `${h}/.local/bin`, `${h}/Library/pnpm`, `${h}/.volta/bin`, `${h}/.bun/bin`, `${s}/bin`,
      ...newestFirst(`${s}/tools`, /^node-v/, 'bin'), ...newestFirst(`${h}/.nvm/versions/node`, /^v\d/, 'bin'), '/usr/bin', '/bin', '/usr/sbin', '/sbin']);
  }
  return dirs.join(path.delimiter);
}
function newestFirst(dir, pattern, sub) {
  try {
    return fs.readdirSync(dir).filter(n => pattern.test(n)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map(n => path.join(dir, n, sub));
  } catch { return []; }
}
async function shellPath() {
  const sh = process.env.SHELL || '/bin/zsh';
  if (!fs.existsSync(sh)) return '';
  // fish keeps PATH as a list, so let a program print it. The marks keep out what the shell's settings print themselves.
  const r = await runFile(sh, ['-l', '-i', '-c', '/usr/bin/env | /usr/bin/grep "^PATH=" | /usr/bin/sed "s/^/__OCUT__/"'], { timeoutMs: 8000, env: process.env });
  return /^__OCUT__PATH=(.*)$/m.exec(r.out)?.[1] ?? '';
}

// Runs a program without a shell in between. Ends it, and what it started, when the time is up or `signal` fires.
export function runFile(file, args, { timeoutMs = 0, env, onLine, signal, cwd } = {}) {
  return new Promise(resolve => {
    let out = '', err = '', timedOut = false, stopped = false, hard;
    const js = /\.[cm]?js$/.test(file);
    const group = process.platform !== 'win32';
    let p;
    try {
      p = spawn(js ? process.execPath : file, js ? [file, ...args] : args, { env, cwd, detached: group, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { return resolve({ code: -1, out, err: e.message, timedOut, stopped }); }
    const end = how => { try { group ? process.kill(-p.pid, how) : p.kill(how); } catch {} };
    const stop = () => { end('SIGTERM'); hard ??= setTimeout(() => end('SIGKILL'), 10000); };
    const timer = timeoutMs ? setTimeout(() => { timedOut = true; stop(); }, timeoutMs) : null;
    const abort = () => { stopped = true; stop(); };
    if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
    const lines = name => {
      let rest = '';
      return { add: t => { rest += t; const all = rest.split(/\r?\n|\r/); rest = all.pop(); for (const l of all) if (l.trim()) onLine?.(l, name); }, end: () => { if (rest.trim()) onLine?.(rest, name); } };
    };
    const lo = lines('out'), le = lines('err');
    p.stdout.setEncoding('utf8').on('data', t => { out += t; lo.add(t); });
    p.stderr.setEncoding('utf8').on('data', t => { err += t; le.add(t); });
    let done = false;
    const finish = code => {
      if (done) return; done = true;
      clearTimeout(timer); clearTimeout(hard); signal?.removeEventListener('abort', abort); lo.end(); le.end();
      resolve({ code, out, err, timedOut, stopped });
    };
    p.on('error', e => { err += e.message; finish(-1); });
    p.on('close', code => finish(code ?? -1));
    // A program that OpenClaw left running can hold the output open for good. What came until then is enough.
    p.on('exit', code => setTimeout(() => finish(code ?? -1), 3000).unref());
  });
}

export function findOnPath(name, searchIn) {
  for (const d of searchIn.split(path.delimiter)) {
    const f = path.join(d, name);
    try { if (fs.statSync(f).isFile()) { fs.accessSync(f, fs.constants.X_OK); return f; } } catch {}
  }
  return '';
}

// { cli, app }: the openclaw command, and whether OpenClaw's own Mac app is there.
export async function findOpenClaw() {
  const app = ['/Applications/OpenClaw.app', path.join(home(), 'Applications', 'OpenClaw.app')].find(p => fs.existsSync(p)) ?? '';
  const cli = process.env.OCUT_OPENCLAW || findOnPath('openclaw', await searchPath());
  return { cli, app };
}

// The search path for OpenClaw's own commands. A Mac can have several Node.js, and npm puts the openclaw command next to
// the one that it was installed with, so that one goes first, whatever the shell would take.
export async function commandPath() {
  const all = await searchPath(), { cli } = await findOpenClaw(), dir = cli ? path.dirname(cli) : '';
  return dir && findOnPath('node', dir) ? [dir, ...all.split(path.delimiter).filter(d => d !== dir)].join(path.delimiter) : all;
}

export async function openclaw(args, options = {}) {
  const { cli } = await findOpenClaw();
  if (!cli) return { code: -1, out: '', err: 'openclaw was not found', timedOut: false, stopped: false };
  // NO_COLOR: plain text for the log. The rest keeps commands from waiting for an answer nobody can give here.
  const env = { ...process.env, PATH: await commandPath(), NO_COLOR: '1', FORCE_COLOR: '0', ...options.env };
  return runFile(cli, args, { ...options, env });
}
// The result of a command with --json; `value` is null if there was none. Warnings can stand in front of it.
export async function openclawJson(args, options = {}) {
  const r = await openclaw(args, options);
  return { ...r, value: readJson(r.out) };
}
export function readJson(text) {
  try { return JSON.parse(text); } catch {}
  const at = String(text).search(/^[{[]/m);
  if (at >= 0) try { return JSON.parse(text.slice(at)); } catch {}
  return null;
}

// Keeps keys and passwords out of the log and the window.
export function redact(text) {
  return String(text ?? '')
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/([?#&](?:token|key|password|secret|auth)=)[^\s&"']+/gi, '$1***')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***')
    .replace(/("?(?:token|password|secret|api[_-]?key)"?\s*[:=]\s*"?)[^\s"',}]{6,}/gi, '$1***')
    .replace(/\b(?:sk|xox[abp]|gh[pousr])[-_][A-Za-z0-9_-]{12,}/g, '***');
}

export function freeBytes(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    try { const s = fs.statfsSync(d); return s.bavail * s.bsize; } catch {}
    if (path.dirname(d) === d) return null;
  }
}
export const readable = bytes => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
export const duration = ms => { const s = Math.round(ms / 1000); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`; };
export const sleep = (ms, signal) => new Promise(r => { const t = setTimeout(r, ms); signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });
