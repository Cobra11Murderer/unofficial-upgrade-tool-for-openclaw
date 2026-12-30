// OpenClaw's releases as text that sorts in their order: 2026.7.1-beta.2, 2026.7.1, 2026.7.1-2.
export function versionKey(v) {
  const m = /^\s*v?(\d{1,6})\.(\d{1,6})(?:\.(\d{1,6}))?(?:-([0-9A-Za-z.-]+))?/.exec(String(v ?? ''));
  if (!m) return '';
  const tag = m[4] ?? '';
  let kind = 5, n = 0;
  if (tag) {
    kind = /^\d+$/.test(tag) ? 6 : tag.startsWith('alpha') ? 1 : tag.startsWith('beta') ? 2 : 3;
    n = Number(/(\d{1,9})$/.exec(tag)?.[1] ?? 0);
  }
  const pad = (x, w) => String(Number(x ?? 0)).padStart(w, '0');
  return `${pad(m[1], 6)}.${pad(m[2], 6)}.${pad(m[3], 6)}.${kind}.${pad(n, 9)}`;
}
export const compareVersions = (a, b) => { const x = versionKey(a), y = versionKey(b); return x < y ? -1 : x > y ? 1 : 0; };
export const isNewer = (a, b) => !!versionKey(a) && !!versionKey(b) && compareVersions(a, b) > 0;
export const isStable = v => /^\d+\.\d+\.\d+(-\d+)?$/.test(String(v ?? ''));

// Is a version in a range like ">= 2026.2.26, < 2026.7.1 || = 2026.7.3"? Also reads npm's ">=24.16.0 <25 || >=26.1.0".
export function inRange(range, version) {
  const v = versionKey(version);
  if (!v) return false;
  return String(range ?? '').split('||').some(part => {
    if (part.trim() === '*') return true;
    const all = [...part.matchAll(/(>=|<=|<|>|=)?\s*v?(\d+(?:\.\d+[0-9A-Za-z.-]*)?)/g)];
    return all.length > 0 && all.every(([, op, w]) => {
      const k = versionKey(w.includes('.') ? w : `${w}.0`);
      return op === '>=' ? v >= k : op === '<=' ? v <= k : op === '<' ? v < k : op === '>' ? v > k : v === k;
    });
  });
}
