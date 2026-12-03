import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalize,
  canonicalStringify,
  computeHash,
  buildIssueSnapshot,
  buildPageEvidence,
  buildPREvidence,
  extractPRLinks,
  extractAdfText,
  canonicalizeAdf,
  compareCodeUnits,
  SNAPSHOT_VERSION,
  CANONICALIZATION_SCHEME
} from '../src/core/hasher.js';
import { makeIssue, makePage, makeAdf } from './helpers/fixtures.mjs';

// ---------------------------------------------------------------------------
// canonicalize
// ---------------------------------------------------------------------------

test('canonicalize produces identical output regardless of key insertion order', () => {
  const a = { z: 1, a: { second: 'two', first: 'one' } };
  const b = { a: { first: 'one', second: 'two' }, z: 1 };

  assert.deepEqual(canonicalize(a), canonicalize(b));
  assert.equal(computeHash(a), computeHash(b));
});

test('canonicalize sorts keys by UTF-16 code unit order at every depth', () => {
  const value = { b: 1, a: 2, A: 3, á: 4, Z: 5 };
  const canonical = canonicalize(value);
  assert.deepEqual(Object.keys(canonical), ['A', 'Z', 'a', 'b', 'á']);
});

// ---------------------------------------------------------------------------
// canonicalStringify — the canonical TEXT, not just the canonical structure
//
// `canonicalize()` sorts an object's keys, but JavaScript enumerates
// array-index-like keys ("0", "1", "10") FIRST and in ascending numeric
// order. `JSON.stringify()` follows that enumeration order, so it does
// NOT emit RFC 8785 §3.2.3 member ordering when such keys are present.
// The scheme recorded on every seal says the ordering is UTF-16 code
// unit order, so the serializer has to enforce it.
// ---------------------------------------------------------------------------

test('canonicalStringify orders array-index-like keys by UTF-16 code unit, not numeric order', () => {
  const text = canonicalStringify(canonicalize({ '10': 'ten', '2': 'two', '0': 'zero', a: 'a' }));

  // RFC 8785 §3.2.3 sorts by UTF-16 code unit value: "0" < "10" < "2" < "a".
  assert.equal(text, '{"0":"zero","10":"ten","2":"two","a":"a"}');

  // What the previous implementation (JSON.stringify) produced. It puts
  // the integer-like keys first in ascending NUMERIC order, which is not
  // the scheme the seal record claims.
  assert.notEqual(text, JSON.stringify(canonicalize({ '10': 'ten', '2': 'two', '0': 'zero', a: 'a' })));
});

test('the canonical text is identical whichever order the keys were inserted in', () => {
  const a = { '10': 1, '2': 2, '0': 3, b: 4, A: 5 };
  const b = { A: 5, b: 4, '0': 3, '2': 2, '10': 1 };

  assert.equal(canonicalStringify(canonicalize(a)), canonicalStringify(canonicalize(b)));
  assert.equal(computeHash(a), computeHash(b));
});

test('canonicalStringify matches JSON.stringify for the shapes the snapshot actually uses', () => {
  // The fix must not move any digest for an ordinary payload. These are
  // the shapes buildIssueSnapshot produces: no integer-like member names.
  const payload = {
    issue: { summary: 'Payment rollback', status: 'Approved', labels: ['a', 'b'] },
    linkedPages: [{ pageId: '101', title: 'Runbook', bodyHash: 'abc' }],
    count: 0,
    active: true,
    missing: null
  };

  assert.equal(canonicalStringify(canonicalize(payload)), JSON.stringify(canonicalize(payload)));
});

test('canonicalStringify escapes strings and renders numbers per the ECMAScript rules', () => {
  assert.equal(canonicalStringify('quote " backslash \\ newline \n tab \t'), JSON.stringify('quote " backslash \\ newline \n tab \t'));
  assert.equal(canonicalStringify('emoji 🎯 and ünïcode'), JSON.stringify('emoji 🎯 and ünïcode'));
  assert.equal(canonicalStringify(1e21), '1e+21');
  assert.equal(canonicalStringify(-0), '0');
  assert.equal(canonicalStringify(0.1), '0.1');
});

test('canonicalStringify omits undefined members and nulls undefined array slots', () => {
  assert.equal(canonicalStringify(canonicalize({ a: 1, b: undefined })), '{"a":1}');
  assert.equal(canonicalStringify(canonicalize([1, undefined, 3])), '[1,null,3]');
  assert.equal(canonicalStringify(undefined), 'null');
});

test('canonicalStringify rejects non-finite numbers rather than colliding', () => {
  assert.throws(() => canonicalStringify(NaN), TypeError);
  assert.throws(() => canonicalStringify(Infinity), TypeError);
});

test('canonicalize preserves null but omits undefined object properties', () => {
  const canonical = canonicalize({ present: null, absent: undefined, value: 1 });
  assert.deepEqual(canonical, { present: null, value: 1 });
  assert.ok('present' in canonical);
  assert.ok(!('absent' in canonical));
});

test('canonicalize distinguishes null from an absent field (a blanking attack changes the hash)', () => {
  // A deny-list/strip-null implementation made these two hash identically,
  // which meant an approver could blank an attested field without moving
  // the seal. This assertion locks that hole shut.
  assert.notEqual(
    computeHash({ summary: 'Approved', approver: 'acct-1' }),
    computeHash({ summary: 'Approved' })
  );
  assert.notEqual(
    computeHash({ summary: null }),
    computeHash({})
  );
});

test('canonicalize converts undefined array entries to null (matching JSON.stringify)', () => {
  assert.deepEqual(canonicalize([1, undefined, 3]), [1, null, 3]);
  assert.equal(computeHash([1, undefined, 3]), computeHash([1, null, 3]));
});

test('canonicalize preserves array order', () => {
  assert.notEqual(computeHash(['a', 'b']), computeHash(['b', 'a']));
});

test('canonicalize rejects non-finite numbers rather than silently colliding', () => {
  assert.throws(() => canonicalize({ value: NaN }), TypeError);
  assert.throws(() => canonicalize({ value: Infinity }), TypeError);
  assert.throws(() => canonicalize([NaN]), TypeError);
});

test('canonicalize normalizes negative zero to zero', () => {
  assert.equal(computeHash({ v: -0 }), computeHash({ v: 0 }));
});

test('canonicalize handles deeply nested objects', () => {
  let deep = { leaf: 'value' };
  for (let i = 0; i < 60; i++) deep = { nested: deep, level: i };
  const reordered = JSON.parse(JSON.stringify(deep));
  assert.equal(computeHash(deep), computeHash(reordered));
  assert.equal(computeHash(deep).length, 64);
});

test('canonicalize handles large payloads deterministically', () => {
  const large = { records: Array.from({ length: 5000 }, (_, i) => ({ id: i, name: `row-${i}`, nested: { ok: i % 2 === 0 } })) };
  const hashA = computeHash(large);
  const hashB = computeHash(JSON.parse(JSON.stringify(large)));
  assert.equal(hashA, hashB);
  assert.equal(hashA.length, 64);
});

test('canonicalize handles Unicode, emoji, RTL text and surrogate pairs', () => {
  const unicode = { text: 'café — 日本語 🚀 مرحبا', emoji: '👨‍👩‍👧‍👦' };
  assert.equal(computeHash(unicode), computeHash(JSON.parse(JSON.stringify(unicode))));
  assert.notEqual(computeHash({ text: 'café' }), computeHash({ text: 'cafe' }));
});

test('canonicalize handles special characters that could break naive serializers', () => {
  const special = {
    quote: 'He said "hi"',
    backslash: 'C:\\path\\to\\file',
    newline: 'line1\nline2',
    tab: 'a\tb',
    html: '<script>alert(1)</script>'
  };
  const canonical = canonicalize(special);
  assert.equal(JSON.parse(JSON.stringify(canonical)).quote, special.quote);
  assert.equal(computeHash(special), computeHash(JSON.parse(JSON.stringify(special))));
});

test('canonicalize does not strip volatile field names from meaningful nested content', () => {
  // Regression: the old deny-list removed "updated"/"version"/"comment"
  // at EVERY depth, so a nested object that legitimately used those names
  // was silently altered. Content must never be modified by the
  // canonicalizer.
  const payload = {
    issue: { summary: 'Release v1' },
    linkedPages: [{ pageId: '1', title: 'Spec', versionNumber: 2 }],
    audit: { updated: '2026-01-01', version: '3', comment: 'keep me' }
  };
  const canonical = canonicalize(payload);
  assert.equal(canonical.audit.updated, '2026-01-01');
  assert.equal(canonical.audit.version, '3');
  assert.equal(canonical.audit.comment, 'keep me');
});

test('computeHash returns a 64-character lowercase hex SHA-256 digest', () => {
  const hash = computeHash({ any: 'value' });
  assert.match(hash, /^[0-9a-f]{64}$/);
});

// ---------------------------------------------------------------------------
// extractAdfText
// ---------------------------------------------------------------------------

test('extractAdfText flattens nested Atlassian Document Format text', () => {
  const adf = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Deploy hotfix' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'to production' }] }
    ]
  };
  assert.equal(extractAdfText(adf), 'Deploy hotfix\nto production');
  assert.equal(extractAdfText(null), '');
});

test('extractAdfText keeps inline text nodes concatenated without inserted separators', () => {
  const adf = {
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Deploy ' },
        { type: 'text', text: 'hotfix' }
      ]
    }]
  };
  assert.equal(extractAdfText(adf), 'Deploy hotfix');
});

test('extractAdfText distinguishes documents that differ only in node boundaries', () => {
  // ["a","b"] and ["a b"] must not collapse to the same string.
  const twoNodes = makeAdf(['a', 'b']);
  const oneNode = makeAdf(['a b']);
  assert.notEqual(extractAdfText(twoNodes), extractAdfText(oneNode));
  assert.notEqual(computeHash(twoNodes), computeHash(oneNode));
});

test('extractAdfText preserves significant whitespace inside a text node', () => {
  assert.notEqual(extractAdfText(makeAdf(['a b'])), extractAdfText(makeAdf(['ab'])));
});

// ---------------------------------------------------------------------------
// canonicalizeAdf — structural fingerprint
// ---------------------------------------------------------------------------

test('canonicalizeAdf detects a link target change that plain text cannot see', () => {
  const before = {
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [{
        type: 'text',
        text: 'Runbook',
        marks: [{ type: 'link', attrs: { href: 'https://acme.atlassian.net/wiki/pages/101' } }]
      }]
    }]
  };
  const after = JSON.parse(JSON.stringify(before));
  after.content[0].content[0].marks[0].attrs.href = 'https://evil.example.com/phish';

  // Plain text is identical...
  assert.equal(extractAdfText(before), extractAdfText(after));
  // ...but the structural fingerprint must differ.
  assert.notEqual(canonicalizeAdf(before), canonicalizeAdf(after));
});

test('canonicalizeAdf detects a formatting change (bold → italic)', () => {
  const before = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Approved', marks: [{ type: 'strong' }] }] }] };
  const after = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Approved', marks: [{ type: 'em' }] }] }] };
  assert.equal(extractAdfText(before), extractAdfText(after));
  assert.notEqual(canonicalizeAdf(before), canonicalizeAdf(after));
});

test('canonicalizeAdf ignores volatile editor attributes (localId churn must not look like tamper)', () => {
  const before = { type: 'doc', content: [{ type: 'paragraph', attrs: { localId: 'aaa' }, content: [{ type: 'text', text: 'Same' }] }] };
  const after = { type: 'doc', content: [{ type: 'paragraph', attrs: { localId: 'zzz' }, content: [{ type: 'text', text: 'Same' }] }] };
  assert.equal(canonicalizeAdf(before), canonicalizeAdf(after));
});

test('canonicalizeAdf detects a heading level change and a task-state change', () => {
  const para = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Step' }] }] };
  const heading = { type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Step' }] }] };
  assert.notEqual(canonicalizeAdf(para), canonicalizeAdf(heading));

  const todo = { type: 'doc', content: [{ type: 'taskItem', attrs: { state: 'TODO' }, content: [{ type: 'text', text: 'Check' }] }] };
  const done = { type: 'doc', content: [{ type: 'taskItem', attrs: { state: 'DONE' }, content: [{ type: 'text', text: 'Check' }] }] };
  assert.notEqual(canonicalizeAdf(todo), canonicalizeAdf(done));
});

test('canonicalizeAdf is order-insensitive for object keys but order-sensitive for arrays', () => {
  const a = { type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'u', title: 't' } }] };
  const b = { marks: [{ attrs: { title: 't', href: 'u' }, type: 'link' }], text: 'x', type: 'text' };
  assert.equal(canonicalizeAdf(a), canonicalizeAdf(b));
});

// ---------------------------------------------------------------------------
// extractPRLinks
// ---------------------------------------------------------------------------

test('extractPRLinks filters only supported VCS PR URLs', () => {
  const links = [
    { object: { url: 'https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=123', title: 'Runbook' } },
    { object: { url: 'https://github.com/acme/pay/pull/42', title: 'PR #42' } },
    { object: { url: 'https://bitbucket.org/acme/core/pull-requests/7', title: 'PR #7' } }
  ];

  const prs = extractPRLinks(links);
  assert.equal(prs.length, 2);
  assert.equal(prs[0].object.title, 'PR #42');
});

test('extractPRLinks detects self-hosted enterprise forges by URL shape', () => {
  // The old host allow-list (github.com/gitlab.com/bitbucket.org) missed
  // every self-hosted forge, so PRs from them were entirely unmonitored.
  const links = [
    { object: { url: 'https://github.acme.internal/payments/pull/482' } },
    { object: { url: 'https://gitlab.acme.internal/payments/pay/-/merge_requests/91' } },
    { object: { url: 'https://bitbucket.acme.internal/projects/PAY/repos/service/pull-requests/12' } },
    { object: { url: 'https://dev.azure.com/acme/Payments/_git/service/pullrequest/77' } },
    { object: { url: 'https://acme.atlassian.net/wiki/pages/123' } }
  ];
  assert.equal(extractPRLinks(links).length, 4);
});

test('extractPRLinks ignores malformed and empty input', () => {
  assert.deepEqual(extractPRLinks([]), []);
  assert.deepEqual(extractPRLinks(null), []);
  assert.deepEqual(extractPRLinks(undefined), []);
  assert.deepEqual(extractPRLinks([{}, { object: {} }, null]), []);
});

// ---------------------------------------------------------------------------
// Evidence projection helpers
// ---------------------------------------------------------------------------

test('buildPageEvidence accepts both the raw API page and a flattened evidence page', () => {
  const raw = makePage({ id: '101', title: 'Runbook', version: 4, body: '<p>Body</p>' });
  const fromRaw = buildPageEvidence(raw);

  const flattened = buildPageEvidence({
    id: '101',
    title: 'Runbook',
    versionNumber: 4,
    bodyHash: fromRaw.bodyHash
  });

  assert.deepEqual(fromRaw, flattened);
  assert.equal(fromRaw.pageId, '101');
  assert.equal(fromRaw.versionNumber, 4);
  assert.equal(fromRaw.bodyHash.length, 64);
});

test('buildPageEvidence is stable for a missing or empty page', () => {
  const empty = buildPageEvidence({ id: '102' });
  assert.deepEqual(empty, { pageId: '102', title: null, versionNumber: null, bodyHash: null });
  assert.deepEqual(buildPageEvidence(null), { pageId: null, title: null, versionNumber: null, bodyHash: null });
});

test('buildPREvidence normalizes remote-link and flattened shapes', () => {
  const fromLink = buildPREvidence({ object: { url: 'https://github.com/a/b/pull/1', title: 'PR', status: 'open' } });
  assert.deepEqual(fromLink, { url: 'https://github.com/a/b/pull/1', title: 'PR', state: 'open' });

  const fromFlat = buildPREvidence({ url: 'https://github.com/a/b/pull/1', title: 'PR', state: 'open' });
  assert.deepEqual(fromFlat, fromLink);
});

// ---------------------------------------------------------------------------
// buildIssueSnapshot
// ---------------------------------------------------------------------------

test('buildIssueSnapshot records its version and canonicalization scheme', () => {
  const snapshot = buildIssueSnapshot(makeIssue(), [], []);
  assert.equal(snapshot.snapshotVersion, SNAPSHOT_VERSION);
  assert.equal(snapshot.canonicalizationScheme, CANONICALIZATION_SCHEME);
});

test('buildIssueSnapshot detects tamper on Jira, Confluence, or PR changes and stays stable otherwise', () => {
  const issue = makeIssue();
  const pages = [buildPageEvidence({ id: '101', title: 'Runbook', versionNumber: 1, bodyHash: 'abc123' })];
  const prs = extractPRLinks([{ object: { url: 'https://github.com/acme/pay/pull/42', title: 'PR #42' } }]);

  const sealedHash = computeHash(buildIssueSnapshot(issue, pages, prs));
  const reverifySame = computeHash(buildIssueSnapshot(issue, pages, prs));
  assert.equal(sealedHash, reverifySame);

  const tamperedPageHash = computeHash(
    buildIssueSnapshot(issue, [buildPageEvidence({ id: '101', title: 'Runbook', versionNumber: 2, bodyHash: 'def456' })], prs)
  );
  assert.notEqual(sealedHash, tamperedPageHash);

  const tamperedPrHash = computeHash(buildIssueSnapshot(issue, pages, []));
  assert.notEqual(sealedHash, tamperedPrHash);
});

test('buildIssueSnapshot is order-insensitive for linked pages and PRs', () => {
  const issue = makeIssue();
  const pageA = buildPageEvidence({ id: '101', title: 'A', versionNumber: 1, bodyHash: 'a' });
  const pageB = buildPageEvidence({ id: '102', title: 'B', versionNumber: 2, bodyHash: 'b' });
  const prA = { object: { url: 'https://github.com/a/b/pull/1', title: 'One' } };
  const prB = { object: { url: 'https://github.com/a/b/pull/2', title: 'Two' } };

  const forward = computeHash(buildIssueSnapshot(issue, [pageA, pageB], [prA, prB]));
  const reverse = computeHash(buildIssueSnapshot(issue, [pageB, pageA], [prB, prA]));
  assert.equal(forward, reverse);
});

test('buildIssueSnapshot sorts Jira labels so label reordering is not a tamper', () => {
  const a = makeIssue({ fields: { labels: ['sox', 'prod'] } });
  const b = makeIssue({ fields: { labels: ['prod', 'sox'] } });
  assert.equal(
    computeHash(buildIssueSnapshot(a, [], [])),
    computeHash(buildIssueSnapshot(b, [], []))
  );
});

// ---------------------------------------------------------------------------
// Sensitivity — a single-character edit must change the digest
// ---------------------------------------------------------------------------

const SENSITIVITY_CASES = [
  ['summary', issue => ({ ...issue, fields: { ...issue.fields, summary: 'Deploy Payment Idempotency Hotfix!' } })],
  ['status', issue => ({ ...issue, fields: { ...issue.fields, status: { name: 'In RevieW', statusCategory: { name: 'In Progress' } } } })],
  ['assignee', issue => ({ ...issue, fields: { ...issue.fields, assignee: { accountId: 'acct-assigneX', displayName: 'Alex Assignee' } } })],
  ['reporter', issue => ({ ...issue, fields: { ...issue.fields, reporter: { accountId: 'acct-reporteX', displayName: 'Rita Reporter' } } })],
  ['creator', issue => ({ ...issue, fields: { ...issue.fields, creator: { accountId: 'acct-creatoX', displayName: 'Casey Creator' } } })],
  ['priority', issue => ({ ...issue, fields: { ...issue.fields, priority: { name: 'Critical!' } } })],
  ['issuetype', issue => ({ ...issue, fields: { ...issue.fields, issuetype: { name: 'Tasks' } } })],
  ['descriptionText', issue => ({ ...issue, fields: { ...issue.fields, description: makeAdf(['Deploy hotfix', 'to productioN']) } })],
  ['labels', issue => ({ ...issue, fields: { ...issue.fields, labels: ['production', 'sox-critical2'] } })]
];

for (const [field, mutate] of SENSITIVITY_CASES) {
  test(`buildIssueSnapshot is sensitive to a single-character change in "${field}"`, () => {
    const original = makeIssue();
    const baseline = computeHash(buildIssueSnapshot(original, [], []));
    const mutated = computeHash(buildIssueSnapshot(mutate(original), [], []));
    assert.notEqual(baseline, mutated, `expected a hash change for field ${field}`);
  });
}

test('buildIssueSnapshot is sensitive to a Confluence bodyHash change', () => {
  const original = buildPageEvidence({ id: '101', title: 'R', versionNumber: 1, bodyHash: 'a'.repeat(64) });
  const mutated = buildPageEvidence({ id: '101', title: 'R', versionNumber: 1, bodyHash: 'b'.repeat(64) });
  assert.notEqual(
    computeHash(buildIssueSnapshot(makeIssue(), [original], [])),
    computeHash(buildIssueSnapshot(makeIssue(), [mutated], []))
  );
});

test('buildIssueSnapshot is sensitive to a Confluence versionNumber change', () => {
  const original = buildPageEvidence({ id: '101', title: 'R', versionNumber: 1, bodyHash: 'a'.repeat(64) });
  const mutated = buildPageEvidence({ id: '101', title: 'R', versionNumber: 2, bodyHash: 'a'.repeat(64) });
  assert.notEqual(
    computeHash(buildIssueSnapshot(makeIssue(), [original], [])),
    computeHash(buildIssueSnapshot(makeIssue(), [mutated], []))
  );
});

test('buildIssueSnapshot is sensitive to a linked PR title change', () => {
  const prs = [{ object: { url: 'https://github.com/a/b/pull/1', title: 'PR #1' } }];
  const changed = [{ object: { url: 'https://github.com/a/b/pull/1', title: 'PR #2' } }];
  assert.notEqual(
    computeHash(buildIssueSnapshot(makeIssue(), [], prs)),
    computeHash(buildIssueSnapshot(makeIssue(), [], changed))
  );
});

test('buildIssueSnapshot is sensitive to a linked PR being added or removed', () => {
  const prs = [{ object: { url: 'https://github.com/a/b/pull/1', title: 'PR #1' } }];
  assert.notEqual(
    computeHash(buildIssueSnapshot(makeIssue(), [], prs)),
    computeHash(buildIssueSnapshot(makeIssue(), [], []))
  );
});

test('buildIssueSnapshot is sensitive to a Confluence page being added or removed', () => {
  const pages = [buildPageEvidence({ id: '101', title: 'R', versionNumber: 1, bodyHash: 'a'.repeat(64) })];
  assert.notEqual(
    computeHash(buildIssueSnapshot(makeIssue(), pages, [])),
    computeHash(buildIssueSnapshot(makeIssue(), [], []))
  );
});

test('benign Jira metadata churn does not change the digest', () => {
  const original = makeIssue();
  const churned = makeIssue({
    fields: {
      updated: '2026-12-03T09:00:00.000+0000',
      created: '2026-01-01T00:00:00.000+0000',
      lastViewed: '2026-12-03T09:00:00.000+0000',
      votes: { votes: 12 },
      watches: { watchCount: 4 },
      progress: { percent: 50 },
      worklog: { total: 100 },
      timespent: 3600,
      self: 'https://acme.atlassian.net/rest/api/3/issue/99999',
      _links: { self: 'https://acme.atlassian.net/rest/api/3/issue/99999' },
      issuelinks: [],
      changelog: { histories: [] }
    }
  });
  assert.equal(
    computeHash(buildIssueSnapshot(original, [], [])),
    computeHash(buildIssueSnapshot(churned, [], []))
  );
});

// ---------------------------------------------------------------------------
// LOCALE-INDEPENDENT ORDERING
// ---------------------------------------------------------------------------
//
// The canonicalization scheme claims RFC 8785 alignment, and RFC 8785
// §3.2.3 requires "pure value comparisons, where code units are treated
// as unsigned integers, independent of locale settings".
//
// `localeCompare` does NOT satisfy that: it is ICU-driven, so its result
// depends on the collation data and default locale of the Node build.
// Two Forge workers with different ICU data could order the same two
// strings differently and emit different bytes for the same snapshot —
// which the tamper detector would then report as a modification that
// never happened.
//
// The concrete case: "Acme" and "acme" collate EQUALLY under a typical
// en-US collation (the difference is only in case), so `localeCompare`
// returns 0 and the sort order between them is whatever the engine
// happens to do. Under a code-unit comparison, "Acme" < "acme" because
// 'A' (0x41) < 'a' (0x61), deterministically.

test('compareCodeUnits orders by UTF-16 code unit, independent of locale', () => {
  // Uppercase before lowercase: a pure code-unit comparison.
  assert.ok(compareCodeUnits('A', 'a') < 0);
  assert.ok(compareCodeUnits('a', 'A') > 0);

  // A prefix sorts before the longer string.
  assert.ok(compareCodeUnits('abc', 'abcd') < 0);
  assert.ok(compareCodeUnits('abcd', 'abc') > 0);

  // Equal strings.
  assert.equal(compareCodeUnits('same', 'same'), 0);

  // Digits before letters, by code unit.
  assert.ok(compareCodeUnits('1', 'a') < 0);
});

test('compareCodeUnits agrees with localeCompare only where localeCompare is unambiguous', () => {
  // These pairs have the same ordering under BOTH comparisons, so the
  // implementation must agree with the locale-independent expectation.
  assert.ok(compareCodeUnits('alpha', 'beta') < 0);
  assert.ok(compareCodeUnits('beta', 'alpha') > 0);
  assert.ok(compareCodeUnits('10', '9') < 0, 'code units: "1" (0x31) < "9" (0x39)');
});

test('compareCodeUnits is not localeCompare: case-differing strings are ordered deterministically', () => {
  // The pair localeCompare treats as equal. The code-unit comparison
  // must still produce a strict, reproducible order.
  const cmp = compareCodeUnits('Acme', 'acme');
  assert.notEqual(cmp, 0, 'a case difference must produce a strict order');
  assert.ok(cmp < 0);
});

test('linked pull-request evidence is ordered by code unit, not by locale', () => {
  // Two URLs differing only in case. Under a locale collation they tie;
  // under a code-unit comparison "Acme" sorts before "acme".
  const upper = { url: 'https://github.com/Acme/pay/pull/42', id: '1', title: 'Upper' };
  const lower = { url: 'https://github.com/acme/pay/pull/42', id: '2', title: 'Lower' };

  const forward = buildIssueSnapshot(makeIssue(), [], [upper, lower]);
  const reversed = buildIssueSnapshot(makeIssue(), [], [lower, upper]);

  // The order in which the caller supplies the links must not change
  // the bytes: the snapshot sorts them itself.
  assert.equal(
    computeHash(forward),
    computeHash(reversed),
    'the input order of linked pull requests must not affect the digest'
  );

  assert.deepEqual(
    forward.linkedPRs.map(pr => pr.url),
    ['https://github.com/Acme/pay/pull/42', 'https://github.com/acme/pay/pull/42'],
    'the emitted order must be the code-unit order'
  );
});

test('linked page evidence is ordered by code unit, not by locale', () => {
  const pageA = { id: '101', title: 'A', version: { number: 1 }, body: { storage: { value: 'x' } } };
  const pageB = { id: '99', title: 'B', version: { number: 1 }, body: { storage: { value: 'y' } } };

  const forward = buildIssueSnapshot(makeIssue(), [pageA, pageB], []);
  const reversed = buildIssueSnapshot(makeIssue(), [pageB, pageA], []);

  assert.equal(computeHash(forward), computeHash(reversed));
  assert.deepEqual(
    forward.linkedPages.map(p => p.pageId),
    ['101', '99'],
    '"101" sorts before "99" by code unit ("1" < "9"), not by numeric value'
  );
});
