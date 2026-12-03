import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractConfluencePageId,
  extractLinkedPageIds,
  extractUnresolvedConfluenceLinks,
  isConfluenceUrl
} from '../src/core/confluenceLinks.js';

// ---------------------------------------------------------------------------
// extractConfluencePageId
// ---------------------------------------------------------------------------

test('extractConfluencePageId resolves the /pages/<id> URL form', () => {
  assert.equal(extractConfluencePageId('https://acme.atlassian.net/wiki/pages/123456789'), '123456789');
});

test('extractConfluencePageId resolves the /spaces/<KEY>/pages/<id> URL form', () => {
  assert.equal(
    extractConfluencePageId('https://acme.atlassian.net/wiki/spaces/SPACE/pages/123456789/Page-Title'),
    '123456789'
  );
});

test('extractConfluencePageId resolves the viewpage.action?pageId=<id> URL form', () => {
  // This form was previously unrecognised, so the spec it pointed at was
  // never watched, never hashed and never contributed to the SoD set.
  assert.equal(
    extractConfluencePageId('https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=123456789'),
    '123456789'
  );
  assert.equal(
    extractConfluencePageId('https://acme.atlassian.net/wiki/display/SPACE/Page?pageId=987'),
    '987'
  );
});

test('extractConfluencePageId ignores a trailing slash', () => {
  assert.equal(extractConfluencePageId('https://acme.atlassian.net/wiki/pages/123/'), '123');
});

test('extractConfluencePageId returns null for URLs that are not page references', () => {
  const nonPages = [
    'https://acme.atlassian.net/wiki/spaces/SPACE/overview',
    'https://acme.atlassian.net/wiki/display/SPACE/Page+Title',
    'https://github.com/acme/pay/pull/42',
    'https://acme.atlassian.net/browse/PAY-42',
    '',
    null,
    undefined,
    12345
  ];
  for (const url of nonPages) {
    assert.equal(extractConfluencePageId(url), null, `expected null for ${String(url)}`);
  }
});

test('extractConfluencePageId does not treat a non-numeric path segment as a page ID', () => {
  assert.equal(extractConfluencePageId('https://acme.atlassian.net/wiki/pages/viewpage.action'), null);
});

// ---------------------------------------------------------------------------
// extractLinkedPageIds
// ---------------------------------------------------------------------------

test('extractLinkedPageIds returns a sorted, de-duplicated page set', () => {
  const links = [
    { object: { url: 'https://acme.atlassian.net/wiki/spaces/SPACE/pages/202' } },
    { object: { url: 'https://acme.atlassian.net/wiki/pages/101' } },
    { object: { url: 'https://acme.atlassian.net/wiki/pages/101/Title' } },
    { object: { url: 'https://github.com/acme/pay/pull/42' } }
  ];

  assert.deepEqual(extractLinkedPageIds(links), ['101', '202']);
});

test('extractLinkedPageIds accepts links that carry the URL at the top level', () => {
  const links = [
    { url: 'https://acme.atlassian.net/wiki/pages/303' },
    { object: { url: 'https://acme.atlassian.net/wiki/pages/404' } }
  ];

  assert.deepEqual(extractLinkedPageIds(links), ['303', '404']);
});

test('extractLinkedPageIds tolerates malformed link entries', () => {
  const links = [null, undefined, {}, { object: null }, { object: {} }, 'nonsense', 42];

  assert.deepEqual(extractLinkedPageIds(links), []);
});

test('extractLinkedPageIds tolerates a non-array input', () => {
  assert.deepEqual(extractLinkedPageIds(undefined), []);
  assert.deepEqual(extractLinkedPageIds(null), []);
  assert.deepEqual(extractLinkedPageIds('nope'), []);
});

// ---------------------------------------------------------------------------
// isConfluenceUrl
// ---------------------------------------------------------------------------

test('isConfluenceUrl recognises Confluence links', () => {
  assert.equal(isConfluenceUrl('https://acme.atlassian.net/wiki/pages/1'), true);
  assert.equal(isConfluenceUrl('https://confluence.example.com/display/SPACE/Page'), true);
});

test('isConfluenceUrl rejects non-Confluence links', () => {
  assert.equal(isConfluenceUrl('https://github.com/acme/pay/pull/42'), false);
  assert.equal(isConfluenceUrl(''), false);
  assert.equal(isConfluenceUrl(null), false);
});

test('isConfluenceUrl does not mistake an unrelated path segment for Confluence', () => {
  assert.equal(isConfluenceUrl('https://github.com/acme/confluence-helper/pull/42'), false);
  assert.equal(isConfluenceUrl('https://example.com/confluence-helper'), false);
});

// ---------------------------------------------------------------------------
// extractUnresolvedConfluenceLinks
//
// A linked spec Aegis cannot resolve is a spec whose editors are never
// checked. The link must be REPORTED, not silently ignored.
// ---------------------------------------------------------------------------

test('extractUnresolvedConfluenceLinks finds a page link with no resolvable id', () => {
  const links = [
    { object: { url: 'https://acme.atlassian.net/wiki/display/PAY/Runbook+Page' } }
  ];
  assert.deepEqual(
    extractUnresolvedConfluenceLinks(links),
    ['https://acme.atlassian.net/wiki/display/PAY/Runbook+Page']
  );
});

test('extractUnresolvedConfluenceLinks finds a page path with a non-numeric id', () => {
  const links = [
    { object: { url: 'https://acme.atlassian.net/wiki/spaces/PAY/pages/Runbook-Title' } }
  ];
  assert.equal(extractUnresolvedConfluenceLinks(links).length, 1);
});

test('extractUnresolvedConfluenceLinks finds a non-numeric pageId parameter', () => {
  const links = [
    { object: { url: 'https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=not-a-number' } }
  ];
  assert.equal(extractUnresolvedConfluenceLinks(links).length, 1);
});

test('extractUnresolvedConfluenceLinks ignores links that resolve normally', () => {
  const links = [
    { object: { url: 'https://acme.atlassian.net/wiki/spaces/PAY/pages/123456789/Runbook' } },
    { object: { url: 'https://acme.atlassian.net/wiki/pages/123456789/Runbook' } },
    { object: { url: 'https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=123456789' } }
  ];
  assert.deepEqual(extractUnresolvedConfluenceLinks(links), []);
});

test('extractUnresolvedConfluenceLinks ignores a bare space link', () => {
  // A space is not a page. Treating "see the Payments space" as an
  // unresolvable page would block an ordinary transition.
  const links = [
    { object: { url: 'https://acme.atlassian.net/wiki/spaces/PAY' } },
    { object: { url: 'https://acme.atlassian.net/wiki/display/PAY' } },
    { object: { url: 'https://acme.atlassian.net/wiki/' } }
  ];
  assert.deepEqual(extractUnresolvedConfluenceLinks(links), []);
});

test('extractUnresolvedConfluenceLinks ignores non-Confluence links', () => {
  const links = [
    { object: { url: 'https://github.com/acme/pay/pull/42' } },
    { object: { url: 'https://example.com/display/PAY/Runbook' } }
  ];
  assert.deepEqual(extractUnresolvedConfluenceLinks(links), []);
});

test('extractUnresolvedConfluenceLinks tolerates malformed input', () => {
  assert.deepEqual(extractUnresolvedConfluenceLinks(undefined), []);
  assert.deepEqual(extractUnresolvedConfluenceLinks(null), []);
  assert.deepEqual(extractUnresolvedConfluenceLinks([null, 'nope', {}]), []);
});
