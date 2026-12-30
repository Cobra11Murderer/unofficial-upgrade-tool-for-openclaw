import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVersions, inRange, isNewer, isStable } from '../lib/versions.mjs';
import { readJson, redact, duration, readable } from '../lib/system.mjs';
import { backChoices, plainNotes } from '../lib/releases.mjs';
import { reasonText, whyUnreadable } from '../lib/status.mjs';

test('versions are compared as numbers, and a beta comes before its release', () => {
  assert.ok(isNewer('2026.12.10', '2026.12.9')); assert.ok(isNewer('2026.12.23', '2026.12.23-beta.3')); assert.ok(isNewer('2026.12.23-2', '2026.12.23')); assert.ok(!isNewer('', '2026.12.1'));
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0); assert.ok(isStable('2026.12.23-2')); assert.ok(!isStable('2026.12.23-beta.1'));
});
test('ranges', () => {
  assert.ok(inRange('>=22.13.0', '26.0.0')); assert.ok(!inRange('>=22.13.0', '22.9.0')); assert.ok(inRange('< 2026.12.23', '2026.12.9')); assert.ok(inRange('>=22.19 <23 || >=24', '24.1.0')); assert.ok(!inRange('>=22.19 <23 || >=24', '23.5.0'));
});
test('an answer is found between other text', () => {
  assert.deepEqual(readJson('Warning: x\n{\n "a": 1\n}\n'), { a: 1 }); assert.equal(readJson('nothing'), null); assert.equal(readJson(''), null);
});
test('secrets never reach the log', () => {
  for (const s of ['http://127.0.0.1:1/#token=abc123secret', 'Authorization: Bearer abc123secret', '"apiKey": "abc123secret"', 'password=abc123secret']) assert.doesNotMatch(redact(s), /abc123secret/, s);
  assert.equal(redact('staging: prepare:install'), 'staging: prepare:install');
});
test('release notes as plain text', () => {
  assert.equal(plainNotes('## New\n\n- A [thing](https://example.com)\n\nThanks @x\n<!-- hidden -->\n'), '## New\n- A thing');
});
test('versions to go back to: only stable and older ones, first those that ran here', () => {
  const v = backChoices(['2026.12.24', '2026.12.23', '2026.12.22', '2026.12.21-beta.1', '2026.12.9'], '2026.12.23', [{ status: 'succeeded', from: '2026.12.9', to: '2026.12.23' }]);
  assert.deepEqual(v.map(x => [x.version, x.ranHere]), [['2026.12.9', true], ['2026.12.22', false]]);
});
test('why an update ended', () => {
  assert.equal(reasonText({ status: 'error', reason: 'invalid-config' }), "OpenClaw's settings have a mistake. Run: openclaw config validate.");
  assert.match(reasonText({ run: { reason: 'something-new', steps: [{ failureFacts: [{ message: 'more\nlines' }] }] } }), /^"something-new": more$/); assert.equal(reasonText({}), 'no reason given');
});
test('databases that a version cannot read', () => {
  assert.equal(whyUnreadable({ state: 42, agent: 43 }, { state: 42, agent: 43 }), ''); assert.match(whyUnreadable({ state: 40, agent: 43 }, { state: 42, agent: 43 }), /main database needs format 42/);
  assert.equal(whyUnreadable(null, { state: 42 }), ''); assert.equal(whyUnreadable({ state: 40 }, {}), '');
});
test('sizes and times', () => { assert.equal(duration(65000), '1m 05s'); assert.equal(duration(9400), '9s'); assert.equal(readable(2.5e9), '2.5 GB'); });
