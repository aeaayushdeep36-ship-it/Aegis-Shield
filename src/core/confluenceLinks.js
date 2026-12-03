/**
 * confluenceLinks.js — Confluence URL parsing helpers.
 *
 * Atlassian surfaces the same Confluence page through several URL forms
 * depending on how the link was created (a user pasting from the browser,
 * an app constructing a link, an old bookmark, a space shortcut). All of
 * these appear on Jira remote links in practice:
 *
 *   /wiki/spaces/SPACE/pages/123456789/Page-Title
 *   /wiki/pages/123456789/Page-Title
 *   /wiki/pages/viewpage.action?pageId=123456789
 *   /wiki/display/SPACE/Page+Title        ← no numeric id; unresolvable
 *   /wiki/spaces/SPACE/overview           ← a space, not a page
 *
 * The original implementation only recognised `/pages/<id>` and
 * `pageId=<id>`, so a link in the `viewpage.action` form was silently
 * treated as "not a Confluence page" — meaning the spec it pointed at was
 * never watched, never hashed, and never contributed to the SoD
 * contributor set. That is a silent hole in both the tamper chain and the
 * segregation-of-duties check.
 *
 * This module is the single source of truth for that parsing, so the
 * sealing path, the verification path and the SoD engine cannot disagree
 * about which links are Confluence pages.
 */

/**
 * Extract the numeric Confluence page ID from a URL.
 *
 * @param {string} url - The URL to parse
 * @returns {string|null} The page ID as a string, or null when the URL is
 *          not a resolvable Confluence page reference
 */
export function extractConfluencePageId(url) {
  if (!url || typeof url !== 'string') return null;

  // Normalize away query-parameter ordering and trailing slashes so the
  // patterns below stay readable and deterministic.
  const normalized = url.replace(/\/+$/, '');

  // /wiki/spaces/KEY/pages/123[/Title] and /wiki/pages/123[/Title]
  const pagesPath = normalized.match(/\/pages\/(\d+)/);
  if (pagesPath) return pagesPath[1];

  // /wiki/pages/viewpage.action?pageId=123  (and any other endpoint that
  // carries a pageId query parameter)
  const pageIdParam = normalized.match(/[?&]pageId=(\d+)/);
  if (pageIdParam) return pageIdParam[1];

  return null;
}

/**
 * Determine whether a URL points at Confluence at all.
 *
 * Used to distinguish "this is a Confluence link we could not resolve to
 * a page" from "this is some other kind of link" — a distinction that
 * matters when reporting coverage gaps.
 *
 * @param {string} url
 * @returns {boolean}
 */
export function isConfluenceUrl(url) {
  if (!url || typeof url !== 'string') return false;

  // The `/wiki/` path segment is how Confluence Cloud serves pages.
  if (/\/wiki\//i.test(url)) return true;

  // A self-hosted Confluence is recognised by its hostname, not by the
  // word "confluence" appearing anywhere in the URL — a path segment
  // such as "/confluence-helper/" is not a Confluence site.
  try {
    const parsed = new URL(url);
    return /confluence/i.test(parsed.hostname);
  } catch (_) {
    return false;
  }
}

/**
 * extractUnresolvedConfluenceLinks(remoteLinks)
 *
 * Find links that POINT AT A CONFLUENCE PAGE but whose page ID could not
 * be extracted.
 *
 * WHY THIS EXISTS
 * ---------------
 * A linked spec that Aegis cannot resolve is a spec whose EDITORS ARE
 * NEVER CHECKED. The contributor set is then provably incomplete: an
 * approver who edited that page would still be reported as having no
 * conflict, and the seal would attest to a spec whose content was never
 * hashed. Silently ignoring such a link is the worst outcome available —
 * it converts "I could not see it" into "there was nothing to see".
 *
 * The links detected here are the ones that are unambiguously PAGE
 * references:
 *
 *   /wiki/display/SPACE/Page+Title        ← legacy page URL
 *   /wiki/spaces/SPACE/pages/Page-Title   ← page path with no numeric id
 *   .../viewpage.action?pageId=abc        ← a pageId that is not numeric
 *
 * A bare space link (`/wiki/`, `/wiki/spaces/SPACE`, `/wiki/display/SPACE`)
 * is deliberately NOT reported: it points at a space, not at a page, and
 * treating it as a page would block transitions over an ordinary
 * "see the Payments space" link.
 *
 * @param {Array} remoteLinks - Jira remote link objects
 * @returns {string[]} The URLs that could not be resolved
 */
export function extractUnresolvedConfluenceLinks(remoteLinks = []) {
  const links = Array.isArray(remoteLinks) ? remoteLinks : [];
  const unresolved = [];

  for (const link of links) {
    if (!link || typeof link !== 'object') continue;
    const url = link?.object?.url || link?.url || '';
    if (!url || typeof url !== 'string') continue;

    // Already resolvable — not a problem.
    if (extractConfluencePageId(url)) continue;

    if (!isConfluenceUrl(url)) continue;

    const path = (() => {
      try { return new URL(url).pathname; } catch (_) {
        const match = url.match(/^[^:]+:\/\/[^/]+(\/[^?#]*)/);
        return match ? match[1] : url.split('?')[0];
      }
    })();

    // A `/pages/` segment whose value is not a page id.
    const pagesSegment = path.match(/\/pages\/([^/]+)/);
    if (pagesSegment && !/^\d+$/.test(pagesSegment[1])) {
      unresolved.push(url);
      continue;
    }

    // The legacy `/display/SPACE/Title` page form: a space key AND a
    // title. `/display/SPACE` alone is the space itself.
    const displayForm = path.match(/\/display\/[^/]+\/[^/]+/);
    if (displayForm) {
      unresolved.push(url);
      continue;
    }

    // A `pageId` parameter that is not a numeric page id.
    if (/[?&]pageId=[^&]*/i.test(url)) {
      unresolved.push(url);
    }
  }

  return Array.from(new Set(unresolved));
}

/**
 * Extract the ordered, de-duplicated set of Confluence page IDs linked
 * from a Jira issue's remote links.
 *
 * This is the SINGLE source of truth for "which specs does this issue
 * depend on". Both the sealing path and the verification path call it, so
 * the two can never disagree about the linked-spec set.
 *
 * The IDs are sorted so the result is order-independent: Jira does not
 * guarantee a stable order for remote links, and an unstable order would
 * make the snapshot digest flap without any real change.
 *
 * @param {Array} remoteLinks - Jira remote link objects
 * @returns {string[]} Sorted, unique page IDs
 */
export function extractLinkedPageIds(remoteLinks = []) {
  const links = Array.isArray(remoteLinks) ? remoteLinks : [];
  const ids = new Set();

  for (const link of links) {
    if (!link || typeof link !== 'object') continue;
    const url = link?.object?.url || link?.url || '';
    const pageId = extractConfluencePageId(url);
    if (pageId) ids.add(pageId);
  }

  return Array.from(ids).sort();
}
