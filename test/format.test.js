import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDateTime,
  formatDateTimeUtc,
  formatDate,
  formatTime,
  toDate,
  shortHash,
  sanitizeFileNamePart,
  buildTimestampSlug,
  EMPTY_VALUE
} from '../static/sod-ui/src/lib/format.js';

/**
 * The formatting helpers sit on the audit surface: the seal timestamp an
 * examiner reads must be unambiguous about which moment it refers to and
 * in which zone.
 */

test('a seal timestamp is rendered with its timezone', () => {
  // The stored value is UTC. Rendering it in the viewer's local zone
  // without saying which zone that is produces ambiguous evidence.
  const rendered = formatDateTime('2026-12-03T11:49:00.000Z');
  assert.notEqual(rendered, EMPTY_VALUE);
  assert.match(rendered, /2026/);
  assert.ok(
    /\s([A-Z]{2,5}(?:[+-]\d{1,2})?)$/.test(rendered),
    `expected a timezone in ${JSON.stringify(rendered)}`
  );
  // The instant itself is preserved and is rendered correctly in UTC.
  assert.match(formatDateTimeUtc('2026-12-03T11:49:00.000Z'), /11:49/);

  // The local rendering must NOT be the zone-less string it used to be.
  const zoneLess = new Date('2026-12-03T11:49:00.000Z')
    .toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  assert.notEqual(
    rendered,
    zoneLess,
    'the timestamp must say which timezone it is in'
  );
});

test('the UTC rendering is stable regardless of the viewer timezone', () => {
  const rendered = formatDateTimeUtc('2026-12-03T11:49:00.000Z');
  assert.match(rendered, /3 Dec 2026/);
  assert.match(rendered, /11:49/);
  assert.match(rendered, /UTC/);
});

test('a missing or unparsable timestamp renders the placeholder, not "Invalid Date"', () => {
  for (const value of [null, undefined, '', 'not-a-date', NaN]) {
    assert.equal(formatDateTime(value), EMPTY_VALUE);
    assert.equal(formatDateTimeUtc(value), EMPTY_VALUE);
    assert.equal(formatDate(value), EMPTY_VALUE);
    assert.equal(formatTime(value), EMPTY_VALUE);
    assert.equal(toDate(value), null);
  }
});

test('a numeric epoch timestamp is accepted', () => {
  const rendered = formatDateTime(1764760140000);
  assert.notEqual(rendered, EMPTY_VALUE);
  assert.match(rendered, /\d{4}/);
});

test('a Date instance is accepted', () => {
  const rendered = formatDateTime(new Date('2026-12-03T11:49:00.000Z'));
  assert.match(rendered, /\d{4}/);
});

test('shortHash truncates for display without altering the digest', () => {
  const digest = 'a'.repeat(64);
  assert.equal(shortHash(digest).length < digest.length, true);
  assert.equal(digest.startsWith(shortHash(digest).replace(/…$/, '')), true);
  assert.equal(shortHash(null), EMPTY_VALUE);
  assert.equal(shortHash('short'), 'short');
});

test('file name parts cannot escape the download directory', () => {
  // Path separators are removed, so the result is a single filename
  // component no matter what was passed in.
  assert.doesNotMatch(sanitizeFileNamePart('../../etc/passwd'), /[/\\]/);
  assert.equal(sanitizeFileNamePart('PAY-42'), 'PAY-42');
  assert.equal(sanitizeFileNamePart(''), 'unknown');
  assert.equal(sanitizeFileNamePart(null), 'unknown');
  assert.doesNotMatch(sanitizeFileNamePart('a/b\\c:d*e?f"g<h>i|j'), /[\\/:*?"<>|]/);
});

test('a file name part can never be a directory reference', () => {
  assert.equal(sanitizeFileNamePart('..'), 'unknown');
  assert.equal(sanitizeFileNamePart('.'), 'unknown');
  assert.notEqual(sanitizeFileNamePart('..'), '..');
});

test('the timestamp slug is filename safe and keeps the UTC marker', () => {
  const slug = buildTimestampSlug(new Date('2026-12-03T11:49:00.000Z'));
  assert.doesNotMatch(slug, /:/);
  assert.match(slug, /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z$/);
});
