/**
 * hasher.js — Aegis Shield Canonical JSON + SHA-256 Engine
 *
 * Deterministic hashing is the foundation of our tamper detection.
 * To ensure the same content always produces the same hash regardless
 * of field ordering or server-side timestamp noise, we:
 *   1. Strip volatile fields that change without meaningful content changes.
 *   2. Sort all object keys alphabetically at every nesting level.
 *   3. Compute SHA-256 on the resulting canonical JSON string.
 *
 * Node.js 'crypto' is a built-in module — zero external dependencies.
 */

import { createHash } from 'crypto';

/**
 * Fields that change frequently without indicating a meaningful content change.
 * Hashing these would cause false-positive tamper alerts on every minor update.
 */
const VOLATILE_FIELDS = new Set([
  'updated',
  'lastViewed',
  'timespent',
  'aggregateTimeSpent',
  'aggregateProgress',
  'progress',
  'worklog',
  'watches',
  'votes',
  'comment',       // Comments have their own separate hash tracking
  'transitions',
  'editmeta',
  'changelog',
  'names',
  'schema',
  'self',          // Self URLs change per environment
  '_links',        // Confluence HAL links change per environment
  'version',       // Confluence page version object (not number) is volatile
  '_expandable',
  'metadata',
  'history'
]);

/**
 * canonicalize(obj) — Recursively produce a deterministic representation.
 *
 * Rules:
 *   - null, primitives → returned as-is
 *   - Arrays → each element is canonicalized in order
 *   - Objects → volatile keys stripped, remaining keys sorted alphabetically,
 *               values recursively canonicalized
 *
 * @param {any} obj - The value to canonicalize
 * @returns {any} A new structure safe for JSON.stringify determinism
 */
export function canonicalize(obj) {
  if (obj === null || obj === undefined) return null;

  if (Array.isArray(obj)) {
    return obj.map(canonicalize);
  }

  if (typeof obj === 'object') {
    const sorted = {};
    // Sort keys and filter volatile fields
    Object.keys(obj)
      .filter(key => !VOLATILE_FIELDS.has(key))
      .sort()
      .forEach(key => {
        const value = canonicalize(obj[key]);
        if (value !== null && value !== undefined) {
          sorted[key] = value;
        }
      });
    return sorted;
  }

  // Primitives: string, number, boolean
  return obj;
}

/**
 * computeHash(payload) — Compute SHA-256 hex digest of a canonicalized payload.
 *
 * @param {any} payload - Any value. Will be canonicalized then JSON-stringified.
 * @returns {string} Hex-encoded SHA-256 digest (64 characters)
 */
export function computeHash(payload) {
  const canonical = canonicalize(payload);
  const jsonStr = JSON.stringify(canonical);
  return createHash('sha256').update(jsonStr, 'utf8').digest('hex');
}

/**
 * buildIssueSnapshot(issueData, linkedPages, linkedPRs) — Compose the
 * deterministic snapshot object used as the basis for the SHA-256 seal.
 *
 * We capture:
 *   - Core Jira fields (summary, description, status, reporter, assignee, labels, priority)
 *   - Linked Confluence pages (page ID, title, version number, body hash)
 *   - Linked PRs (URL, title, state) from remote links
 *
 * This snapshot is what gets hashed and stored as the "sealed" state.
 * Any post-approval change to these surfaces will produce a different hash.
 *
 * @param {object} issueData - Jira issue object (fields)
 * @param {Array}  linkedPages - Array of Confluence page objects
 * @param {Array}  linkedPRs - Array of PR remote link objects
 * @returns {object} Canonical snapshot object
 */
export function buildIssueSnapshot(issueData, linkedPages = [], linkedPRs = []) {
  const fields = issueData?.fields || {};

  return {
    snapshotVersion: '1.0',
    issue: {
      key: issueData?.key,
      summary: fields.summary || null,
      // Description is an ADF object — we extract plain text representation for hashing
      descriptionText: extractAdfText(fields.description),
      status: fields.status?.name || null,
      statusCategory: fields.status?.statusCategory?.name || null,
      reporter: fields.reporter?.accountId || null,
      assignee: fields.assignee?.accountId || null,
      labels: (fields.labels || []).slice().sort(),
      priority: fields.priority?.name || null,
      issuetype: fields.issuetype?.name || null
    },
    linkedPages: linkedPages.map(page => ({
      pageId: page.id || page.pageId,
      title: page.title,
      versionNumber: page.version?.number || page.versionNumber,
      // Hash the page body content separately for efficiency
      bodyHash: page.bodyHash || (page.body ? computeHash(page.body) : null)
    })).sort((a, b) => String(a.pageId).localeCompare(String(b.pageId))),
    linkedPRs: linkedPRs.map(pr => ({
      url: pr.url || pr.object?.url,
      title: pr.object?.title || pr.title,
      state: pr.object?.status || pr.state || null
    })).sort((a, b) => String(a.url).localeCompare(String(b.url)))
  };
}

/**
 * extractPRLinks(remoteLinks) — Filter Jira remote links to VCS Pull Requests.
 * Shared by both sealing and tamper verification to guarantee identical snapshots.
 *
 * @param {Array} remoteLinks
 * @returns {Array}
 */
export function extractPRLinks(remoteLinks = []) {
  return (remoteLinks || []).filter(link => {
    const url = link?.object?.url || link?.url || '';
    return url.includes('github.com') || url.includes('gitlab.com') || url.includes('bitbucket.org');
  });
}

/**
 * extractAdfText(adfNode) — Extract plain text from Atlassian Document Format.
 *
 * ADF is a JSON tree. We walk it and collect all 'text' node values.
 * This avoids hashing structural ADF differences that don't reflect content changes.
 *
 * @param {object|null} adfNode - ADF document root or null
 * @returns {string} Concatenated plain text
 */
export function extractAdfText(adfNode) {
  if (!adfNode) return '';
  if (typeof adfNode === 'string') return adfNode;

  let text = '';
  if (adfNode.type === 'text' && adfNode.text) {
    text += adfNode.text;
  }
  if (adfNode.content && Array.isArray(adfNode.content)) {
    const parts = adfNode.content.map(extractAdfText).filter(Boolean);
    text += (text && parts.length ? ' ' : '') + parts.join(' ');
  }
  return text.trim();
}
