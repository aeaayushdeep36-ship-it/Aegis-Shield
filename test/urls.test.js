import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSafeUrl,
  isSafeInProductPath,
  isNavigableUrl,
  openAtlassianUrl,
  openJiraIssue,
  openConfluencePage,
  buildSiteUrl
} from '../static/sod-ui/src/lib/urls.js';
import {
  __reset as resetBridge,
  calls as routerCalls,
  __failNext as failNext
} from './helpers/forge-bridge.mjs';

/**
 * The UI's URL helpers are the last control between a resolver-supplied
 * string and a navigation. The resolver's data is derived from tenant
 * content — issue summaries, page titles, audit-packet URLs — so it is
 * not trusted input.
 *
 * Two failure modes matter:
 *
 *   1. Executing a dangerous scheme (`javascript:`, `data:`).
 *   2. Navigating to a foreign origin (open redirect), including the
 *      protocol-relative form `//evil.example.com` and the
 *      backslash form `/\evil.example.com` that browsers normalise to a
 *      protocol-relative URL.
 *
 * Every rejection must also mean NOTHING was dispatched to the router.
 */

// ---------------------------------------------------------------------------
// isSafeUrl
// ---------------------------------------------------------------------------

test('isSafeUrl accepts ordinary absolute http(s) URLs', () => {
  assert.equal(isSafeUrl('https://acme.atlassian.net/wiki/pages/123'), true);
  assert.equal(isSafeUrl('http://acme.atlassian.net/browse/PAY-42'), true);
  assert.equal(isSafeUrl('  https://acme.atlassian.net/  '), true);
});

test('isSafeUrl rejects script-bearing schemes', () => {
  assert.equal(isSafeUrl('javascript:alert(1)'), false);
  assert.equal(isSafeUrl('JavaScript:alert(1)'), false);
  assert.equal(isSafeUrl('data:text/html;base64,PHNjcmlwdD4='), false);
  assert.equal(isSafeUrl('vbscript:msgbox(1)'), false);
  assert.equal(isSafeUrl('file:///etc/passwd'), false);
});

test('isSafeUrl rejects control characters used to smuggle a scheme', () => {
  assert.equal(isSafeUrl('java\nscript:alert(1)'), false);
  assert.equal(isSafeUrl('java\tscript:alert(1)'), false);
  assert.equal(isSafeUrl('https://acme.atlassian.net/\u0000'), false);
});

test('isSafeUrl rejects non-strings and empties', () => {
  assert.equal(isSafeUrl(''), false);
  assert.equal(isSafeUrl('   '), false);
  assert.equal(isSafeUrl(null), false);
  assert.equal(isSafeUrl(undefined), false);
  assert.equal(isSafeUrl(42), false);
  assert.equal(isSafeUrl({}), false);
});

test('isSafeUrl rejects a relative path', () => {
  // A relative path is not a navigable absolute URL; it belongs to the
  // in-product path branch.
  assert.equal(isSafeUrl('/browse/PAY-42'), false);
});

// ---------------------------------------------------------------------------
// isSafeInProductPath
// ---------------------------------------------------------------------------

test('isSafeInProductPath accepts root-relative Atlassian paths', () => {
  assert.equal(isSafeInProductPath('/browse/PAY-42'), true);
  assert.equal(isSafeInProductPath('/wiki/pages/viewpage.action?pageId=123'), true);
  assert.equal(isSafeInProductPath('  /browse/PAY-42  '), true);
});

test('isSafeInProductPath rejects a protocol-relative or absolute URL', () => {
  assert.equal(isSafeInProductPath('//evil.example.com'), false);
  assert.equal(isSafeInProductPath('https://evil.example.com'), false);
  assert.equal(isSafeInProductPath('browse/PAY-42'), false);
});

test('isSafeInProductPath rejects the backslash form browsers normalise away', () => {
  assert.equal(isSafeInProductPath('/\\evil.example.com'), false);
  assert.equal(isSafeInProductPath('\\\\evil.example.com'), false);
});

test('isSafeInProductPath rejects control characters and whitespace', () => {
  assert.equal(isSafeInProductPath('/browse/PAY\u000042'), false);
  assert.equal(isSafeInProductPath('/browse/PAY 42'), false);
  assert.equal(isSafeInProductPath('/browse/PAY\n42'), false);
});

test('isSafeInProductPath rejects non-strings', () => {
  assert.equal(isSafeInProductPath(null), false);
  assert.equal(isSafeInProductPath(undefined), false);
  assert.equal(isSafeInProductPath(123), false);
});

// ---------------------------------------------------------------------------
// isNavigableUrl
// ---------------------------------------------------------------------------

test('isNavigableUrl accepts both safe forms and rejects everything else', () => {
  assert.equal(isNavigableUrl('https://acme.atlassian.net/wiki/pages/1'), true);
  assert.equal(isNavigableUrl('/browse/PAY-42'), true);
  assert.equal(isNavigableUrl('javascript:alert(1)'), false);
  assert.equal(isNavigableUrl('//evil.example.com'), false);
  assert.equal(isNavigableUrl(null), false);
});

// ---------------------------------------------------------------------------
// openAtlassianUrl — the control itself
// ---------------------------------------------------------------------------

test('openAtlassianUrl refuses a javascript: URL and dispatches nothing', () => {
  resetBridge();
  const result = openAtlassianUrl('javascript:alert(document.cookie)');

  assert.equal(result, false);
  assert.equal(routerCalls.length, 0, 'no navigation may be dispatched for an unsafe URL');
});

test('openAtlassianUrl refuses a protocol-relative URL and dispatches nothing', () => {
  resetBridge();
  const result = openAtlassianUrl('//evil.example.com/steal');

  assert.equal(result, false);
  assert.equal(routerCalls.length, 0);
});

test('openAtlassianUrl opens an absolute https URL through the router', () => {
  resetBridge();
  const result = openAtlassianUrl('https://acme.atlassian.net/wiki/pages/123');

  assert.equal(result, true);
  assert.equal(routerCalls.length, 1);
  assert.equal(routerCalls[0].method, 'open');
  assert.equal(routerCalls[0].args[0], 'https://acme.atlassian.net/wiki/pages/123');
});

test('openAtlassianUrl navigates in-product for a relative path', () => {
  resetBridge();
  const result = openAtlassianUrl('/browse/PAY-42');

  assert.equal(result, true);
  assert.equal(routerCalls.length, 1);
  assert.equal(routerCalls[0].method, 'navigate');
  assert.equal(routerCalls[0].args[0], '/browse/PAY-42');
});

test('a router rejection does not become an unhandled rejection', () => {
  resetBridge();
  failNext('the parent frame refused the navigation');

  // The helper swallows the failure and reports that nothing was
  // dispatched. An unhandled rejection here would surface as a console
  // error in the Forge iframe.
  const result = openAtlassianUrl('https://acme.atlassian.net/wiki/pages/123');
  assert.equal(result, true);
});

// ---------------------------------------------------------------------------
// openJiraIssue / openConfluencePage
// ---------------------------------------------------------------------------

test('openJiraIssue prefers a validated explicit URL', () => {
  resetBridge();
  const result = openJiraIssue('PAY-42', 'https://acme.atlassian.net/browse/PAY-42');

  assert.equal(result, true);
  assert.equal(routerCalls[0].method, 'open');
  assert.equal(routerCalls[0].args[0], 'https://acme.atlassian.net/browse/PAY-42');
});

test('openJiraIssue ignores an unsafe explicit URL and falls back to the typed location', () => {
  resetBridge();
  const result = openJiraIssue('PAY-42', 'javascript:alert(1)');

  assert.equal(result, true);
  assert.equal(routerCalls[0].method, 'open');
  const location = routerCalls[0].args[0];
  assert.equal(location.target, 'Issue');
  assert.equal(location.issueKey, 'PAY-42');
});

test('openJiraIssue refuses a malformed issue key', () => {
  resetBridge();
  assert.equal(openJiraIssue('not a key'), false);
  assert.equal(openJiraIssue(null), false);
  assert.equal(openJiraIssue('PAY-42; DROP TABLE'), false);
  assert.equal(routerCalls.length, 0);
});

test('openConfluencePage accepts a numeric content id', () => {
  resetBridge();
  const result = openConfluencePage('123456789');

  assert.equal(result, true);
  assert.equal(routerCalls[0].args[0].target, 'ContentView');
  assert.equal(routerCalls[0].args[0].contentId, '123456789');
});

test('openConfluencePage refuses a non-numeric content id', () => {
  resetBridge();
  assert.equal(openConfluencePage('not-a-number'), false);
  assert.equal(openConfluencePage(null), false);
  assert.equal(routerCalls.length, 0);
});

// ---------------------------------------------------------------------------
// buildSiteUrl
// ---------------------------------------------------------------------------

test('buildSiteUrl joins a trusted origin with a product path', () => {
  assert.equal(
    buildSiteUrl('https://acme.atlassian.net', '/browse/PAY-42'),
    'https://acme.atlassian.net/browse/PAY-42'
  );
  assert.equal(
    buildSiteUrl('https://acme.atlassian.net/', 'browse/PAY-42'),
    'https://acme.atlassian.net/browse/PAY-42'
  );
});

test('buildSiteUrl refuses an origin with an unusable protocol', () => {
  assert.equal(buildSiteUrl('javascript:alert(1)', '/browse/PAY-42'), null);
  assert.equal(buildSiteUrl('not a url', '/browse/PAY-42'), null);
  assert.equal(buildSiteUrl(null, '/browse/PAY-42'), null);
});
