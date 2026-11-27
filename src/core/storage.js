/**
 * storage.js — Aegis Shield Forge KVS Cryptographic Vault
 *
 * This module wraps @forge/kvs to provide a typed, opinionated
 * key-value store for all Aegis seal records, doc-watch indices,
 * and audit logs.
 *
 * Key schema:
 *   seal:<issueKey>        → SealRecord (hash, status, contributors, timestamps)
 *   doc-watch:<pageId>     → string[] (list of Jira issue keys watching this page)
 *   audit-index            → string[] (ordered list of all sealed issueKeys)
 *
 * IMPORTANT: Forge KVS must only be called from backend functions
 * (resolvers, triggers, validators, actions). Never call from UI.
 */

import { kvs as storage } from '@forge/kvs';

// ---------------------------------------------------------------------------
// Seal Records  —  seal:<issueKey>
// ---------------------------------------------------------------------------

/**
 * saveSeal(issueKey, sealData)
 *
 * Persist a new cryptographic seal for the given Jira issue.
 * Also appends the issueKey to the global audit-index list.
 *
 * @param {string} issueKey   - e.g. "PAY-42"
 * @param {object} sealData   - Full seal payload:
 *   {
 *     sealedHash: string,       // SHA-256 hex of the canonical snapshot
 *     sealedAt: string,         // ISO 8601 timestamp
 *     sealedBy: string,         // Atlassian accountId of the approver
 *     status: string,           // "SEALED" | "TAMPERED" | "CLEARED"
 *     snapshot: object,         // The raw canonical snapshot object (for diff)
 *     contributors: string[],   // All accountIds who contributed
 *     linkedPageIds: string[],  // Confluence page IDs included in the seal
 *     tamperEvents: object[]    // Array of tamper event records (empty initially)
 *   }
 */
export async function saveSeal(issueKey, sealData) {
  await storage.set(`seal:${issueKey}`, {
    ...sealData,
    issueKey,
    createdAt: sealData.sealedAt || new Date().toISOString(),
    tamperEvents: sealData.tamperEvents || []
  });

  // Also register in the global audit index (for the dashboard)
  await addToAuditIndex(issueKey);
}

/**
 * getSeal(issueKey)
 *
 * Retrieve the seal record for a Jira issue. Returns null if not sealed.
 *
 * @param {string} issueKey
 * @returns {object|null}
 */
export async function getSeal(issueKey) {
  return await storage.get(`seal:${issueKey}`) || null;
}

/**
 * updateSealStatus(issueKey, status, tamperDetail)
 *
 * Partially update an existing seal — changes the status field and
 * appends a tamper event record if provided.
 * Leaves all other seal fields (sealedHash, sealedBy, etc.) intact.
 *
 * @param {string} issueKey
 * @param {string} status         - "TAMPERED" | "CLEARED" | "SEALED"
 * @param {object|null} tamperDetail - Optional: { field, before, after, actor, timestamp }
 */
export async function updateSealStatus(issueKey, status, tamperDetail = null) {
  const existing = await getSeal(issueKey);
  if (!existing) return; // Nothing to update

  const now = new Date().toISOString();
  const tamperEvents = existing.tamperEvents || [];
  if (tamperDetail) {
    tamperEvents.push({
      ...tamperDetail,
      detectedAt: now
    });
  }

  await storage.set(`seal:${issueKey}`, {
    ...existing,
    status,
    tamperEvents,
    lastCheckedAt: now,
    ...(status === 'TAMPERED' && tamperDetail ? { lastTamperAlertAt: now } : {})
  });
}

// ---------------------------------------------------------------------------
// Doc-Watch Index  —  doc-watch:<pageId>
// ---------------------------------------------------------------------------

/**
 * registerDocWatch(pageId, issueKey)
 *
 * Register that a Jira issue's seal includes a specific Confluence page.
 * When that page is updated, Aegis can look up all watching issue keys
 * and re-evaluate their tamper status.
 *
 * @param {string} pageId    - Confluence page ID (numeric string)
 * @param {string} issueKey  - Jira issue key, e.g. "PAY-42"
 */
export async function registerDocWatch(pageId, issueKey) {
  const existing = await storage.get(`doc-watch:${pageId}`) || [];
  if (!existing.includes(issueKey)) {
    existing.push(issueKey);
    await storage.set(`doc-watch:${pageId}`, existing);
  }
}

/**
 * getWatchingIssues(pageId)
 *
 * Retrieve all Jira issue keys that have sealed this Confluence page.
 *
 * @param {string} pageId
 * @returns {string[]} Array of issueKeys, may be empty
 */
export async function getWatchingIssues(pageId) {
  return await storage.get(`doc-watch:${pageId}`) || [];
}

// ---------------------------------------------------------------------------
// Audit Index  —  audit-index
// ---------------------------------------------------------------------------

/**
 * addToAuditIndex(issueKey)
 *
 * Add an issue key to the global ordered list of all sealed issues.
 * This powers the Global Audit Vault dashboard without requiring a
 * full KVS scan.
 *
 * @param {string} issueKey
 */
export async function addToAuditIndex(issueKey) {
  const index = await storage.get('audit-index') || [];
  if (!index.includes(issueKey)) {
    index.unshift(issueKey); // Most recent first
    // Cap the index to prevent unbounded growth (1000 entries max)
    const capped = index.slice(0, 1000);
    await storage.set('audit-index', capped);
  }
}

/**
 * listAllSeals(limit, offset)
 *
 * Paginate through the audit-index and fetch each seal record.
 * Returns the seal records with any nulls (deleted/missing) filtered out.
 *
 * @param {number} limit   - Max records to return (default 25)
 * @param {number} offset  - Start offset for pagination (default 0)
 * @returns {{ seals: object[], total: number }}
 */
export async function listAllSeals(limit = 25, offset = 0) {
  const index = await storage.get('audit-index') || [];
  const total = index.length;
  const page = index.slice(offset, offset + limit);

  // Fetch each seal record in parallel
  const seals = await Promise.all(page.map(key => getSeal(key)));

  return {
    seals: seals.filter(Boolean), // Remove nulls for deleted seals
    total
  };
}

/**
 * getAuditStats()
 *
 * Compute aggregate stats for the Global Dashboard KPI strip.
 * Reads all seals (up to 100) and counts statuses.
 *
 * @returns {{ totalSealed: number, tampered: number, cleared: number }}
 */
export async function getAuditStats() {
  const { seals } = await listAllSeals(100, 0);
  return {
    totalSealed: seals.length,
    tampered: seals.filter(s => s.status === 'TAMPERED').length,
    cleared: seals.filter(s => s.status === 'CLEARED' || s.status === 'SEALED').length
  };
}
