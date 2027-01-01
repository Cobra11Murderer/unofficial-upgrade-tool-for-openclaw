'use strict';
const $ = id => document.getElementById(id);
const state = { status: null, reading: true, job: null, backups: [], closed: false, choicesFor: '' };
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const show = (e, on) => { e.hidden = !on; };
const time = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`; };
const size = b => b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`;
const day = at => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const busy = () => !!state.job && !state.job.outcome;

async function ask(what, body = {}) {
  const r = await fetch(`/api/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const v = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(v.error || `The tool answered ${r.status}`);
  return v;
}

function draw() {
  const s = state.status, g = s?.gateway, line = $('gateway'), hint = [];
  let look = '', text = 'Looking for OpenClaw...';
  if (state.closed) { look = 'bad'; text = state.updated ? 'The new version of this tool has a tab of its own. This one can be closed.' : 'The tool has ended. Open it again to go on.'; }
  else if (s?.problem === 'none') { look = 'bad'; text = 'OpenClaw was not found on this Mac.'; hint.push("If you have just installed it, open a new Terminal window, check that the command openclaw works there, and click Refresh. OpenClaw's guide to installing it: docs.openclaw.ai/install"); }
  else if (s?.problem === 'app') { look = 'warn'; text = "Only OpenClaw's own Mac app was found."; hint.push('It brings its own gateway and updates itself, so there is nothing to do here.'); }
  else if (s?.problem) { look = 'bad'; text = "OpenClaw's command doesn't answer."; hint.push(s.why || ''); }
  else if (g) {
    look = g.ready ? 'good' : g.up ? 'warn' : 'bad';
    text = g.ready ? 'The gateway runs' : g.up ? `The gateway is starting, or a part of it isn't ready${g.failing?.length ? ` (${g.failing.join(', ')})` : ''}` : 'The gateway is off';
    if (g.version && g.version !== s.installed) hint.push(`The gateway still runs version ${g.version}. A restart changes that.`);
    if (g.byApp) hint.push("This gateway belongs to OpenClaw's Mac app, which updates it itself. This tool leaves it alone.");
    if (s.trial) hint.push(`OpenClaw ${s.trial} is prepared and takes over when the gateway starts.`);
    if (!s.latest) hint.push('The newest version is not known right now. Is this Mac online?');
    else if (!s.update) hint.push('That is the newest version.');
    if (s.channel && s.channel !== 'stable') hint.push(`It follows the ${s.channel} releases.`);
  }
  line.className = look; line.querySelector('.text').textContent = text;
  const v = $('versions'); show(v, !!s?.installed);
  if (s?.installed) {
    v.querySelector('.have').textContent = s.installed;
    show(v.querySelector('.arrow'), s.update); show(v.querySelector('.new'), s.update); v.querySelector('.new').textContent = s.latest;
  }
  $('hint').textContent = hint.filter(Boolean).join(' '); show($('hint'), hint.length > 0);

  const holes = s?.installed ? s.holes : null; show($('holes'), !!holes?.text); $('holes').querySelector('span').textContent = holes?.text ?? ''; show($('which-holes'), !!holes?.list.length);

  const can = !!g && !g.byApp && !busy() && !state.closed;
  const none = !!s && !s.update; show($('upgrade'), !none); show($('check'), !none);
  $('upgrade').textContent = s?.update ? `Upgrade to ${s.latest}` : 'Upgrade'; $('upgrade').disabled = !can || !s.update;
  $('check').disabled = !can || !s.update; show($('notes'), !!s?.latest);
  for (const b of document.querySelectorAll('[data-do]')) b.disabled = busy() || state.closed || !s?.installed || (['restart', 'start', 'stop'].includes(b.dataset.do) && !(can && g.service)) || (b.dataset.do === 'start' && g?.up) || (b.dataset.do === 'stop' && !g?.up);
  $('dashboard').disabled = !g?.up || state.closed; $('refresh').disabled = state.reading || state.closed; $('refresh').textContent = state.reading ? 'Looking...' : 'Refresh';
  show($('repair-box'), !!s?.repair || ['unsure'].includes(state.job?.outcome) || /repair/.test(state.job?.message ?? ''));
  $('back-to').disabled = !can; $('back').disabled = !can || !$('back-to').value;
  const b = state.backups.filter(x => !x.folder), pick = $('put-back-what'), names = state.backups.map(x => x.name).join();
  if (pick.dataset.names !== names) {
    const had = pick.value; pick.dataset.names = names;
    pick.replaceChildren(new Option('Choose a backup', ''), ...state.backups.map(x => new Option(x.folder ? `Before the restore of ${day(x.at)}` : `${day(x.at)} (${size(x.bytes)})`, x.name)));
    pick.value = state.backups.some(x => x.name === had) ? had : '';
  }
  pick.disabled = !state.backups.length || busy() || state.closed; $('delete-backup').disabled = pick.disabled || !pick.value; $('put-back').disabled = $('delete-backup').disabled || !can;
  const newest = b.length ? day(b[0].at) : '';
  $('backups').textContent = !b.length ? 'None yet. An upgrade makes one first.' : b.length === 1 ? `One backup (${size(b[0].bytes)}) from ${newest}.` : `${b.length} backups, ${size(b.reduce((n, x) => n + x.bytes, 0))} in all. The newest is from ${newest}.`;
  $('backup-folder').disabled = !state.backups.length || state.closed;
  if (can && state.choicesFor !== s.installed) { state.choicesFor = s.installed; choices(); }
}

function drawJob() {
  const j = state.job; show($('job'), !!j);
  if (!j) return;
  $('job-title').textContent = j.to && j.kind !== 'backup' ? `${j.title}${j.from ? ` from ${j.from}` : ''} to ${j.to}` : j.title;
  $('steps').replaceChildren(...j.steps.map(s => { const li = el('li', null, j.ask && s.state === 'running' ? 'asking' : s.state); li.append(el('span', s.text)); const t = el('time'); t.dataset.from = s.startedAt; t.dataset.to = s.endedAt || ''; li.append(t); return li; }));
  clock();
  const a = $('ask'), had = a.dataset.id; show(a, !!j.ask);
  if (j.ask && had !== String(j.ask.id)) {
    a.dataset.id = j.ask.id; a.querySelector('p').textContent = j.ask.text;
    a.querySelector('.row').replaceChildren(...j.ask.options.map(o => { const b = el('button', o.label); b.onclick = () => ask('answer', { id: j.ask.id, value: o.value }); return b; }));
    document.title = 'A question - Upgrade Tool for OpenClaw';
  }
  if (!j.ask) document.title = busy() ? `${j.title}... - Upgrade Tool for OpenClaw` : 'Upgrade Tool for OpenClaw';
  show($('outcome'), !!j.outcome); $('outcome').textContent = j.message || '';
  $('outcome').className = j.outcome === 'done' ? 'good' : ['cancelled', 'prepared', 'returned'].includes(j.outcome) ? 'warn' : 'bad';
  show($('cancel'), j.canCancel && !j.outcome && !j.ask);
}
function clock() { for (const t of document.querySelectorAll('#steps time')) t.textContent = time((Number(t.dataset.to) || Date.now()) - Number(t.dataset.from)); }
setInterval(() => { if (busy()) clock(); }, 1000);
function addLines(lines) {
  const p = $('log'), atEnd = p.scrollHeight - p.scrollTop - p.clientHeight < 30;
  p.append(lines.map(l => `${l}\n`).join('')); if (atEnd) p.scrollTop = p.scrollHeight;
}

// The card under the version: results of a check, or release notes.
function report(title, { checks, text, go, waiting } = {}) {
  $('report-title').textContent = title; show($('report'), true);
  $('checks').replaceChildren(...(checks ?? []).map(c => { const li = el('li'), t = el('span', c.text); li.append(el('b', c.label ?? { ok: 'OK', warn: 'Note', stop: 'Stop' }[c.level], { ok: 'good', warn: 'warn', stop: 'bad' }[c.level]), t); if (c.link) { const a = el('a', 'More'); a.href = c.link; a.target = '_blank'; a.rel = 'noreferrer'; t.append(' ', a); } return li; }));
  show($('report-text'), text != null); $('report-text').textContent = text ?? ''; $('report-text').scrollTop = 0;
  show($('report-go'), !!go); if (go) { $('report-go').textContent = go.label; $('report-go').onclick = () => { show($('report'), false); go.run(); }; }
  $('report').setAttribute('aria-busy', String(!!waiting));
}
let asked = 0;
async function check(kind, to) {
  const mine = ++asked;
  const name = kind === 'back' ? `Going back to ${to}` : `Upgrading to ${to}`;
  report(`${name}: looking whether anything speaks against it...`, { waiting: true });
  try {
    const r = await ask('check', { kind, to });
    if (mine !== asked) return;
    const stop = r.checks.some(c => c.level === 'stop');
    report(stop ? `${name} isn't possible right now` : name, { checks: r.checks, go: stop ? null : { label: kind === 'back' ? `Go back to ${r.to}` : `Upgrade to ${r.to}`, run: () => ask(kind, { to: r.to }).catch(oops) } });
  } catch (e) { if (mine === asked) report(`${name}: the check didn't work`, { text: e.message }); }
}
async function checkPutBack() {
  const mine = ++asked, pick = $('put-back-what'), name = pick.value, title = `Putting back: ${pick.selectedOptions[0].text}`;
  try {
    const { checks } = await ask('checkrestore', { name });
    if (mine === asked) report(title, { checks, go: checks.some(c => c.level === 'stop') ? null : { label: 'Put it back', run: () => { pick.value = ''; draw(); ask('restore', { name }).catch(oops); } } });
  } catch (e) { if (mine === asked) oops(e); }
}
function askDelete() {
  asked++; const pick = $('put-back-what'), name = pick.value, x = state.backups.find(b => b.name === name);
  report(`Delete: ${pick.selectedOptions[0].text}`, { checks: [{ level: 'warn', text: `${x.folder ? "That is OpenClaw's data from before the restore, with its settings, keys and chats." : state.backups.filter(b => !b.folder).length === 1 ? 'That is your only backup.' : 'Your other backups stay.'} It is deleted for good, not moved to the Trash.` }],
    go: { label: 'Delete for good', run: () => { pick.value = ''; draw(); ask('deletebackup', { name }).catch(oops); } } });
}
async function choices() {
  try {
    const { list } = await ask('choices'), pick = $('back-to');
    pick.replaceChildren(new Option('Choose a version', ''), ...list.map(v => new Option(v.version + (v.ranHere ? ' (ran here before)' : ''), v.version)));
  } catch { state.choicesFor = ''; }
}
const oops = e => report("That didn't work", { text: e.message });

$('refresh').onclick = () => { state.choicesFor = ''; ask('refresh').catch(oops); };
$('upgrade').onclick = () => { show($('report'), false); ask('upgrade', { to: state.status.latest }).catch(oops); };
$('check').onclick = () => check('upgrade', state.status.latest);
$('back-to').onchange = draw; $('put-back-what').onchange = draw; $('put-back').onclick = checkPutBack; $('delete-backup').onclick = askDelete;
$('back').onclick = () => check('back', $('back-to').value);
$('notes').onclick = async () => {
  const mine = ++asked, v = state.status.latest;
  report(`What's new in ${v}: loading...`, { waiting: true });
  try { const n = await ask('notes', { version: v }); if (mine === asked) report(`What's new in ${v}${n.day ? `, ${n.day}` : ''}`, { text: n.text || 'This release has no notes.' }); }
  catch (e) { if (mine === asked) report(`What's new in ${v}`, { text: `The notes couldn't be loaded: ${e.message}` }); }
};
$('which-holes').onclick = () => {
  asked++; const s = state.status, h = s.holes;
  report(`Known security holes in OpenClaw ${s.installed}`, { checks: h.list.map(x => ({ level: ['critical', 'high'].includes(x.severity) ? 'stop' : 'warn', label: x.severity[0].toUpperCase() + x.severity.slice(1), text: `${x.title.replace(/([^.!?])$/, '$1.')}${h.to ? ` ${x.closed ? `Closed in ${h.to}.` : `Not closed in ${h.to}.`}` : ''}`, link: `https://github.com/openclaw/openclaw/security/advisories/${x.id}` })) });
};
$('report-close').onclick = () => { asked++; show($('report'), false); };
for (const b of document.querySelectorAll('[data-do]')) b.onclick = () => ask(b.dataset.do).catch(oops);
$('dashboard').onclick = () => ask('dashboard').catch(oops);
$('backup-folder').onclick = () => ask('folder', { which: 'backups' }).catch(oops);
$('log-folder').onclick = () => ask('folder', { which: 'logs' }).catch(oops);
$('cancel').onclick = () => ask('cancel').catch(oops);
$('log-toggle').onclick = () => { const p = $('log'); show(p, p.hidden); $('log-toggle').textContent = p.hidden ? 'Show the log' : 'Hide the log'; $('log-toggle').setAttribute('aria-expanded', String(!p.hidden)); p.scrollTop = p.scrollHeight; };
$('quit').onclick = async () => { const r = await ask('quit').catch(() => ({ ok: true })); if (!r.ok) report('Something is still running', { text: 'It goes on even if you close this page. The tool ends by itself afterwards.' }); };

const events = new EventSource('/api/events');
const on = (name, f) => events.addEventListener(name, e => f(JSON.parse(e.data)));
on('hello', h => {
  Object.assign(state, { status: h.status, reading: h.reading, job: h.job, backups: h.backups, closed: false });
  $('tool-version').textContent = `v${h.version}`; state.canUpdate = h.canUpdate; newTool(h.newTool);
  $('log').textContent = ''; addLines(h.log); drawJob(); draw();
});
on('status', s => { state.status = s; draw(); });
on('reading', r => { state.reading = r; draw(); });
on('job', j => { const was = state.job?.startedAt; state.job = j; if (was !== j.startedAt) show($('report'), false); drawJob(); draw(); });
on('line', l => addLines([l]));
on('clear', () => { $('log').textContent = ''; });
on('backups', b => { state.backups = b; draw(); });
on('newtool', v => newTool(v));
on('bye', () => { state.closed = true; events.close(); draw(); });
events.onerror = () => { if (events.readyState === EventSource.CLOSED || !state.job || state.job.outcome) { state.closed = true; draw(); } };
events.onopen = () => { state.closed = false; };
function newTool(v) { const a = $('new-tool'); show(a, !!v); show($('update-tool'), !!v && state.canUpdate); a.textContent = v ? `Version ${v} of this tool is out` : ''; }
$('update-tool').onclick = async () => {
  const b = $('update-tool'); b.disabled = true; asked++;
  report('Updating this tool: downloading and checking the new version...', { waiting: true });
  try { await ask('updatetool'); state.updated = true; report('This tool is up to date', { text: 'The new version opens in a new tab in a moment. This page can be closed.' }); }
  catch (e) { report("This tool couldn't be updated", { text: `${e.message}\n\nThe version you have still works. The new one can also be downloaded: click "${$('new-tool').textContent}" below.` }); b.disabled = false; }
};
