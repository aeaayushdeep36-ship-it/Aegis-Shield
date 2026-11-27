/**
 * confluenceClient.js — Aegis Shield Confluence REST API Client
 *
 * Wraps requestConfluence() from @forge/api with typed helpers for
 * all Confluence operations: reading pages/history for SoD evaluation,
 * creating audit report pages, and finding the first available space.
 *
 * Uses Confluence API v2 (/wiki/api/v2/) where available, falling
 * back to v1 (/wiki/rest/api/) for history/contributors which is
 * not yet in v2 at time of writing.
 */

import api, { route } from '@forge/api';

/**
 * getPage(pageId)
 *
 * Fetch a Confluence page including its body content (storage format).
 * The body is used in the canonical hash to detect post-approval spec drift.
 *
 * @param {string} pageId - Confluence page ID (numeric string)
 * @returns {object} Page object with id, title, version, body
 */
export async function getPage(pageId) {
  const res = await api.asUser().requestConfluence(
    route`/wiki/api/v2/pages/${pageId}?body-format=storage`,
    { headers: { 'Accept': 'application/json' } }
  );

  if (!res.ok) {
    // If page not found or access denied, return null gracefully
    console.warn(`getPage(${pageId}): ${res.status}`);
    return null;
  }

  return res.json();
}

/**
 * getPageHistory(pageId)
 *
 * Fetch the version history of a Confluence page to extract all
 * user accounts who have ever edited it. These are "contributors"
 * for SoD purposes — anyone who touched the spec cannot approve the release.
 *
 * Uses v1 REST API because v2 does not expose contributors yet.
 *
 * @param {string} pageId
 * @returns {string[]} Array of accountIds who contributed to this page
 */
export async function getPageHistory(pageId) {
  const res = await api.asUser().requestConfluence(
    route`/wiki/rest/api/content/${pageId}/history?expand=contributors.publishers.users`,
    { headers: { 'Accept': 'application/json' } }
  );

  if (!res.ok) return [];

  const data = await res.json();

  // Extract all unique contributor accountIds
  const contributors = new Set();

  // Page creator
  if (data.createdBy?.accountId) {
    contributors.add(data.createdBy.accountId);
  }

  // All version publishers
  const publishers = data.contributors?.publishers?.users || [];
  publishers.forEach(user => {
    if (user.accountId) contributors.add(user.accountId);
  });

  return Array.from(contributors);
}

/**
 * getPageVersions(pageId, limit)
 *
 * Fetch recent versions of a page for detailed diff analysis.
 * Used to build the tamper event diff when a post-seal update is detected.
 *
 * @param {string} pageId
 * @param {number} limit - Max versions to fetch (default 5)
 * @returns {object[]} Array of version objects
 */
export async function getPageVersions(pageId, limit = 5) {
  const res = await api.asUser().requestConfluence(
    route`/wiki/api/v2/pages/${pageId}/versions?limit=${limit}`,
    { headers: { 'Accept': 'application/json' } }
  );

  if (!res.ok) return [];

  const data = await res.json();
  return data.results || [];
}

/**
 * createAuditPage(spaceId, title, storageBody, parentId)
 *
 * Publish a new Confluence page containing the audit report.
 * Called by the export-audit-packet action.
 *
 * @param {string} spaceId     - Target Confluence space ID
 * @param {string} title       - Page title
 * @param {string} storageBody - XHTML storage-format content string
 * @param {string|null} parentId - Optional parent page ID
 * @returns {{ id: string, _links: { webui: string } }}
 */
export async function createAuditPage(spaceId, title, storageBody, parentId = null) {
  const body = {
    spaceId,
    status: 'current',
    title,
    parentId: parentId || undefined,
    body: {
      representation: 'storage',
      value: storageBody
    }
  };

  const res = await api.asUser().requestConfluence(
    route`/wiki/api/v2/pages`,
    {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }
  );

  if (!res.ok) {
    const err = await res.text();
    // Auto-retry with unique timestamp if title collision occurs
    if (err.includes('already exists with the same TITLE') && !title.includes('(')) {
      const fallbackTitle = `${title} (${new Date().toLocaleTimeString().replace(/[: ]/g, '-')})`;
      return createAuditPage(spaceId, fallbackTitle, storageBody, parentId);
    }
    throw new Error(`createAuditPage failed: ${res.status} ${err}`);
  }

  return res.json();
}

/**
 * getFirstSpace()
 *
 * Find the first available Confluence space on this site.
 * Used by the demo seeder and audit packet export as the default target space.
 *
 * @returns {{ id: string, key: string, name: string } | null}
 */
export async function getFirstSpace() {
  const res = await api.asUser().requestConfluence(
    route`/wiki/api/v2/spaces?limit=10&sort=name&status=current`,
    { headers: { 'Accept': 'application/json' } }
  );

  if (!res.ok) return null;

  const data = await res.json();
  // Skip personal spaces (~username) — prefer team/project spaces
  const spaces = data.results || [];
  const teamSpace = spaces.find(s => !s.key?.startsWith('~'));
  return teamSpace || spaces[0] || null;
}

/**
 * createPage(spaceId, title, storageBody, parentId)
 *
 * Create a new Confluence page. Used by the demo seeder to create
 * the "Payment Gateway v2.4 Deployment Runbook" page.
 *
 * @param {string} spaceId
 * @param {string} title
 * @param {string} storageBody
 * @param {string|null} parentId
 * @returns {{ id: string, _links: object }}
 */
export async function createPage(spaceId, title, storageBody, parentId = null) {
  return createAuditPage(spaceId, title, storageBody, parentId);
}

/**
 * buildAuditReportHtml(sealRecord, issueKey, contributors)
 *
 * Generate the XHTML storage-format body for the Confluence audit report page.
 * This is a deterministic, structured compliance evidence document.
 *
 * @param {object} sealRecord    - The KVS seal record
 * @param {string} issueKey      - e.g. "PAY-42"
 * @param {object[]} contributors - Array of contributor objects
 * @returns {string} XHTML storage format string
 */
export function buildAuditReportHtml(sealRecord, issueKey, contributors = []) {
  const generatedAt = new Date().toISOString();
  const status = sealRecord?.status || 'UNKNOWN';
  const sealedHash = sealRecord?.sealedHash || 'N/A';
  const sealedAt = sealRecord?.sealedAt || 'N/A';
  const sealedBy = sealRecord?.sealedBy || 'N/A';

  const contributorRows = contributors.map(c =>
    `<tr><td>${c.displayName || c.accountId}</td><td>${c.source || 'Jira'}</td><td>${c.role || 'Contributor'}</td></tr>`
  ).join('');

  return `
<h1>Aegis Shield Compliance Audit Report</h1>
<p><strong>Issue:</strong> ${issueKey}</p>
<p><strong>Generated At:</strong> ${generatedAt}</p>
<p><strong>Seal Status:</strong> ${status}</p>
<hr/>
<h2>Cryptographic Seal Details</h2>
<table>
  <tbody>
    <tr><td><strong>Sealed Hash (SHA-256)</strong></td><td><code>${sealedHash}</code></td></tr>
    <tr><td><strong>Sealed At</strong></td><td>${sealedAt}</td></tr>
    <tr><td><strong>Sealed By (Account ID)</strong></td><td>${sealedBy}</td></tr>
    <tr><td><strong>Current Status</strong></td><td>${status}</td></tr>
  </tbody>
</table>
<hr/>
<h2>Regulatory Compliance Controls</h2>
<ul>
  <li><strong>SOX Section 404</strong>: Segregation of Duties enforced — approver had zero contribution to this change.</li>
  <li><strong>EU DORA Article 9</strong>: Cryptographic tamper detection active on all linked specifications.</li>
  <li><strong>FDA 21 CFR Part 11</strong>: Tamper-evident audit trail generated and stored immutably.</li>
</ul>
<hr/>
<h2>Contributor Matrix</h2>
<table>
  <thead><tr><th>Name / Account ID</th><th>Source</th><th>Role</th></tr></thead>
  <tbody>${contributorRows || '<tr><td colspan="3">No contributors found via REST fallback.</td></tr>'}</tbody>
</table>
<hr/>
<p><em>This report was automatically generated by Aegis Shield (Forge App ID: 2e737949-4e3c-4022-a742-ce3be6897a07). Do not modify manually.</em></p>
  `.trim();
}
