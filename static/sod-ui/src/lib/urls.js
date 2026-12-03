/**
 * urls.js — URL validation and safe Atlassian navigation helpers.
 *
 * Every URL that reaches this module originates from resolver data (for
 * example the `pageUrl` returned by `exportAuditReport` or the `issueUrl`
 * returned by `seedDemoScenario`). Those values are interpolated into
 * navigation calls, so they MUST be validated before use:
 *
 *   - `javascript:`, `data:` and `vbscript:` schemes are rejected outright.
 *   - Protocol-relative URLs (`//evil.example.com`) are rejected because they
 *     escape the Atlassian origin.
 *   - Control characters are rejected because they can be used to smuggle a
 *     dangerous scheme past naive `startsWith()` checks.
 *
 * Navigation itself is always performed through the Forge bridge router:
 *   - `router.open(...)` opens an Atlassian resource in the correct product
 *     context (new tab / product tab) instead of hijacking the iframe.
 *   - `router.navigate(...)` is used for in-product relative paths.
 * `window.open` / `window.location` are never used.
 */

import { router, NavigationTarget } from '@forge/bridge';

/** Only plain web URLs may ever be handed to the router. */
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

/**
 * isSafeUrl(rawUrl)
 *
 * Returns true only for absolute http(s) URLs. Relative paths are rejected
 * here — use `isSafeInProductPath()` for those.
 *
 * @param {unknown} rawUrl
 * @returns {boolean}
 */
export function isSafeUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;

  // Reject control characters (including newlines/tabs) which can be used to
  // hide a dangerous scheme from a prefix check.
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return false;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_) {
    return false;
  }

  return ALLOWED_PROTOCOLS.has(parsed.protocol);
}

/**
 * isSafeInProductPath(rawPath)
 *
 * Returns true for root-relative Atlassian paths such as
 * `/browse/PAY-42` or `/wiki/pages/viewpage.action?pageId=123`.
 *
 * @param {unknown} rawPath
 * @returns {boolean}
 */
export function isSafeInProductPath(rawPath) {
  if (typeof rawPath !== 'string') return false;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith('/')) return false;
  // "//host" is protocol-relative and points at a foreign origin.
  if (trimmed.startsWith('//')) return false;
  // Browsers normalise backslashes to slashes, so "/\evil.com" would escape.
  if (trimmed.includes('\\')) return false;
  // Whitespace and control characters have no place in an Atlassian path.
  if (/[\u0000-\u001F\u007F\s]/.test(trimmed)) return false;
  return true;
}

/**
 * isNavigableUrl(rawUrl)
 *
 * Convenience predicate used by the UI to decide whether a resolver supplied
 * URL may be rendered as a clickable control at all.
 *
 * @param {unknown} rawUrl
 * @returns {boolean}
 */
export function isNavigableUrl(rawUrl) {
  return isSafeUrl(rawUrl) || isSafeInProductPath(rawPathOf(rawUrl));
}

/**
 * rawPathOf(rawUrl)
 *
 * Tiny helper that returns the trimmed string (or an empty string) so that
 * `isNavigableUrl` can test both branches without throwing on non-strings.
 *
 * @param {unknown} rawUrl
 * @returns {string}
 */
function rawPathOf(rawUrl) {
  return typeof rawUrl === 'string' ? rawUrl : '';
}

/**
 * safeRouterCall(fn, ...args)
 *
 * Calls a router method and swallows (but logs) failures. `router.open()` and
 * `router.navigate()` return promises that reject when the parent frame
 * refuses the navigation; an unhandled rejection would surface as a console
 * error in the Forge iframe.
 *
 * @param {Function} fn
 * @param {...unknown} args
 * @returns {boolean} true when the navigation was dispatched
 */
function safeRouterCall(fn, ...args) {
  try {
    const result = fn(...args);
    if (result && typeof result.catch === 'function') {
      result.catch((err) => {
        console.warn('[aegis-ui] router navigation failed:', err?.message);
      });
    }
    return true;
  } catch (err) {
    console.warn('[aegis-ui] router navigation failed:', err?.message);
    return false;
  }
}

/**
 * openAtlassianUrl(rawUrl)
 *
 * Opens a resolver supplied URL through the bridge router.
 * Relative in-product paths navigate inside the current context, absolute
 * http(s) URLs open in a new product tab.
 *
 * @param {unknown} rawUrl
 * @returns {boolean} true when the URL was accepted and dispatched
 */
export function openAtlassianUrl(rawUrl) {
  if (isSafeInProductPath(rawUrl)) {
    return safeRouterCall(router.navigate, rawUrl.trim());
  }
  if (isSafeUrl(rawUrl)) {
    return safeRouterCall(router.open, rawUrl.trim());
  }
  console.warn('[aegis-ui] blocked unsafe URL navigation attempt.');
  return false;
}

/**
 * openJiraIssue(issueKey, explicitUrl = null)
 *
 * Opens a Jira issue. When the backend supplies an explicit URL it is
 * validated first; otherwise the typed Forge navigation location is used,
 * which does not depend on knowing the site origin.
 *
 * @param {string|null|undefined} issueKey
 * @param {string|null} explicitUrl
 * @returns {boolean}
 */
export function openJiraIssue(issueKey, explicitUrl = null) {
  if (isSafeUrl(explicitUrl)) {
    return safeRouterCall(router.open, explicitUrl.trim());
  }
  if (typeof issueKey === 'string' && /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(issueKey.trim())) {
    return safeRouterCall(router.open, { target: NavigationTarget.Issue, issueKey: issueKey.trim() });
  }
  return false;
}

/**
 * openConfluencePage(pageId, explicitUrl = null)
 *
 * Opens a Confluence page the same way as `openJiraIssue`: a validated
 * explicit URL wins, otherwise the typed content-view location is used.
 *
 * @param {string|number|null|undefined} pageId
 * @param {string|null} explicitUrl
 * @returns {boolean}
 */
export function openConfluencePage(pageId, explicitUrl = null) {
  if (isSafeUrl(explicitUrl)) {
    return safeRouterCall(router.open, explicitUrl.trim());
  }
  const contentId = String(pageId ?? '').trim();
  if (/^\d+$/.test(contentId)) {
    return safeRouterCall(router.open, { target: NavigationTarget.ContentView, contentId });
  }
  return false;
}

/**
 * buildSiteUrl(siteOrigin, path)
 *
 * Joins a trusted site origin with a product path and validates the result.
 * Returns `null` when the origin is unusable, so callers can fall back to
 * the typed Forge navigation locations.
 *
 * @param {string|null|undefined} siteOrigin
 * @param {string} path
 * @returns {string|null}
 */
export function buildSiteUrl(siteOrigin, path) {
  if (!siteOrigin || typeof siteOrigin !== 'string') return null;
  try {
    const base = new URL(siteOrigin.trim());
    if (!ALLOWED_PROTOCOLS.has(base.protocol)) return null;
    return new URL(String(path).replace(/^\//, ''), base.origin).toString();
  } catch (_) {
    return null;
  }
}
