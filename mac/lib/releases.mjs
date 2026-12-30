// What npm, GitHub and nodejs.org say about OpenClaw's releases. They're told version numbers, nothing else.
import { compareVersions, inRange, isNewer, isStable } from './versions.mjs';

const urls = () => ({
  npm: process.env.OCUT_NPM_URL || 'https://registry.npmjs.org',
  github: process.env.OCUT_GITHUB_URL || 'https://api.github.com',
  raw: process.env.OCUT_RAW_URL || 'https://raw.githubusercontent.com',
  node: process.env.OCUT_NODE_URL || 'https://nodejs.org',
});
export async function getJson(url, { headers = {}, ms = 20000, ...rest } = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': 'OpenClawUpgradeTool', ...headers }, signal: AbortSignal.timeout(ms), ...rest });
  if (!r.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${r.status}`), { status: r.status });
  return r.json();
}
// Answers are kept for a while: GitHub allows 60 questions an hour without an account.
const kept = new Map();
async function keep(key, minutes, ask) {
  const had = kept.get(key);
  if (had && Date.now() - had.at < minutes * 60000) return had.value;
  const value = await ask();
  kept.set(key, { at: Date.now(), value });
  return value;
}
export const forgetReleases = () => kept.clear();

// { tags: { latest, 'extended-stable', beta }, versions: [newest first] }
export const versionList = () => keep('list', 10, async () => {
  const p = await getJson(`${urls().npm}/openclaw`, { headers: { Accept: 'application/vnd.npm.install-v1+json' } });
  return { tags: p['dist-tags'] ?? {}, versions: Object.keys(p.versions ?? {}).sort((a, b) => compareVersions(b, a)) };
});
// Its package.json: which Node.js it needs, how big it is, which database formats it reads.
export const versionInfo = v => keep(`info ${v}`, 60, async () => {
  const p = await getJson(`${urls().npm}/openclaw/${encodeURIComponent(v)}`);
  return { version: p.version, node: p.engines?.node ?? '', bytes: p.dist?.unpackedSize ?? 0, formats: p.openclaw?.schemaVersions ?? null };
});
// Versions to go back to: the ones that ran here before, then the newest ones older than today's.
export function backChoices(versions, installed, history, count = 8) {
  const ran = history.filter(h => h.status === 'succeeded').flatMap(h => [h.from, h.to]).filter(v => v && isNewer(installed, v));
  const older = versions.filter(v => isStable(v) && isNewer(installed, v));
  return [...new Set([...ran.sort((a, b) => compareVersions(b, a)), ...older])].filter(v => versions.includes(v)).slice(0, count)
    .map(version => ({ version, ranHere: ran.includes(version) }));
}

// The release notes as plain text. Newer releases keep them in a file that the release links to.
export const releaseNotes = v => keep(`notes ${v}`, 60, async () => {
  const u = urls();
  const r = await getJson(`${u.github}/repos/openclaw/openclaw/releases/tags/v${encodeURIComponent(v)}`);
  let text = String(r.body ?? '');
  const file = /https:\/\/raw\.githubusercontent\.com(\/openclaw\/openclaw\/[\w./-]+\/CHANGELOG\/[\w.-]+\.md)/.exec(text)?.[1];
  if (file) try {
    const a = await fetch(u.raw + file, { signal: AbortSignal.timeout(15000) });
    const t = a.ok ? await a.text() : '';
    if (t.trim()) text = t;
  } catch {}
  return { text: plainNotes(text), url: `https://github.com/openclaw/openclaw/releases/tag/v${v}`, day: String(r.published_at ?? '').slice(0, 10) };
});
// Without HTML comments, thanks, lines that are only links, and technical details.
export function plainNotes(text) {
  const out = [];
  let skip = false, blank = true;
  for (const line of String(text).replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    const t = line.trim();
    if (/^#{1,6}\s/.test(line)) { skip = /technical details/i.test(t); if (skip) continue; }
    else if (skip) { if (/^[-*]\s/.test(line)) skip = false; else continue; }
    if (/^Thanks\b/.test(t) || /^(\[[^\]]+\]\(https?:\/\/[^)]+\)[\s,.;]*)+$/.test(t)) continue;
    if (!t) { blank = true; continue; }
    if (blank && out.length && !/^\s*[-*]\s|^\s{2,}\S/.test(line)) out.push('');
    blank = false;
    out.push(line.trimEnd().replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1'));
  }
  return out.join('\n').trim();
}

// Known security holes, from two lists that each lack what the other has for a while: OpenClaw's own at GitHub, and
// npm's. `from` says which of them answered: an empty list means nothing if nobody could be asked.
export async function knownHoles(versions) {
  const r = await askForHoles(versions);
  if (r.from.length < 2) kept.delete(`holes ${versions}`); // half an answer: ask again next time
  return r;
}
const askForHoles = versions => keep(`holes ${versions}`, 120, async () => {
  const u = urls(), found = new Map(), from = [];
  const level = s => ({ moderate: 'medium' })[String(s).toLowerCase()] ?? (/^(critical|high|medium|low)$/i.test(s) ? String(s).toLowerCase() : 'unrated');
  const id = s => /GHSA(?:-[0-9a-z]{4}){3}/.exec(String(s ?? ''))?.[0] ?? '';
  const title = s => { const t = String(s ?? '').replace(/[\x00-\x20\x7f]+/g, ' ').trim(); return t.length > 160 ? `${t.slice(0, 157)}...` : t; };
  const [gh, npm] = await Promise.allSettled([
    getJson(`${u.github}/repos/openclaw/openclaw/security-advisories?per_page=100`),
    getJson(`${u.npm}/-/npm/v1/security/advisories/bulk`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ openclaw: versions }) }),
  ]);
  if (gh.status === 'fulfilled' && Array.isArray(gh.value)) {
    from.push('github');
    for (const a of gh.value) for (const v of a.vulnerabilities ?? []) {
      const g = id(a.ghsa_id);
      if (!g || v.package?.ecosystem !== 'npm' || v.package?.name !== 'openclaw') continue;
      const had = found.get(g);
      if (had) had.range += ` || ${v.vulnerable_version_range}`;
      else found.set(g, { id: g, severity: level(a.severity), title: title(a.summary), range: String(v.vulnerable_version_range ?? '') });
    }
  }
  if (npm.status === 'fulfilled' && npm.value && typeof npm.value === 'object') {
    from.push('npm');
    for (const a of npm.value.openclaw ?? []) {
      const g = id(a.url);
      if (g && !found.has(g)) found.set(g, { id: g, severity: level(a.severity), title: title(a.title), range: String(a.vulnerable_versions ?? '') });
    }
  }
  if (!from.length) throw new Error('neither GitHub nor npm answered');
  return { from, list: [...found.values()] };
});
const rank = ['critical', 'high', 'medium', 'low', 'unrated'];
export const holesIn = (known, version) => known.list.filter(h => inRange(h.range, version)).sort((a, b) => rank.indexOf(a.severity) - rank.indexOf(b.severity));
export function countHoles(list) {
  const kinds = rank.map(s => [list.filter(h => h.severity === s).length, s]).filter(([n]) => n);
  return `${list.length} known security hole${list.length === 1 ? '' : 's'} (${list.length === 1 ? kinds[0][1] : kinds.map(([n, s]) => `${n} ${s}`).join(', ')})`;
}
// The newest Node.js of the same line that closed a hole, if it's newer than this one.
export const nodeFix = version => keep(`node ${version}`, 360, async () => {
  const major = /^v?(\d+)\./.exec(version)?.[1];
  const all = await getJson(`${urls().node}/dist/index.json`);
  const best = all.filter(r => r.security === true && r.version.startsWith(`v${major}.`) && isNewer(r.version, version)).sort((a, b) => compareVersions(b.version, a.version))[0];
  return best ? best.version.slice(1) : '';
});
