/**
 * rovoActions.js — Aegis Shield Rovo Agent & MCP Action Handlers
 *
 * These 4 functions are the shared implementation for BOTH:
 *   - rovo:agent actions (invoked when the Aegis Auditor conversational agent calls a tool)
 *   - rovo:mcp tools (invoked when an external MCP client calls the Aegis MCP server)
 *
 * Each handler receives a payload object and returns structured JSON.
 * Responses are designed to be both machine-readable (for MCP clients)
 * and human-readable (for the Rovo Agent to narrate back to users).
 *
 * Actions exposed:
 *   1. verifyClearanceAction      → verify-clearance
 *   2. detectTamperDriftAction    → detect-tamper-drift
 *   3. findCleanApproversAction   → find-clean-approvers
 *   4. exportAuditPacketAction    → export-audit-packet
 */

import { evaluateClearance, evaluateTamper, findCleanApprovers } from '../core/sodEngine.js';
import { getSeal, saveSeal } from '../core/storage.js';
import { buildAuditReportHtml } from '../services/confluenceClient.js';
import { createAuditPage, getFirstSpace } from '../services/confluenceClient.js';
import { getSiteBaseUrl } from '../services/jiraClient.js';

// ---------------------------------------------------------------------------
// Action 1: verify-clearance
// ---------------------------------------------------------------------------

/**
 * verifyClearanceAction(payload)
 *
 * Check whether a proposed approver has any SoD conflict with the
 * contributors of the specified Jira issue, its linked Confluence specs,
 * or its linked PRs.
 *
 * @param {object} payload
 * @param {string} payload.issueKey            - Jira issue key (required)
 * @param {string} [payload.approverAccountId] - Atlassian accountId (optional — defaults to current user)
 * @param {object} context                     - Forge invocation context
 * @returns {object} Structured clearance result
 */
export const verifyClearanceAction = async (payload, context) => {
  const issueKey = payload?.issueKey;
  if (!issueKey) {
    return { error: 'issueKey is required', status: 'ERROR' };
  }

  // Use provided accountId or fall back to current user from context
  const candidateAccountId = payload?.approverAccountId || context?.accountId;
  if (!candidateAccountId) {
    return { error: 'Could not determine candidate account ID', status: 'ERROR' };
  }

  try {
    const result = await evaluateClearance(issueKey, candidateAccountId);

    return {
      status: result.cleared ? 'CLEARED' : 'SOD_VIOLATION',
      issueKey,
      candidateAccountId,
      cleared: result.cleared,
      conflictCount: result.conflicts.length,
      conflicts: result.conflicts,
      contributors: result.contributors,
      partialCoverage: result.partialCoverage,
      regulatoryBasis: {
        sox404: result.cleared ? 'COMPLIANT' : 'VIOLATION',
        doraArticle9: 'N/A — Use detect-tamper-drift for DORA integrity check',
        fda21cfrPart11: result.cleared ? 'COMPLIANT' : 'REVIEW_REQUIRED'
      },
      message: result.cleared
        ? `Clearance GRANTED. ${candidateAccountId} has no contribution conflicts with ${issueKey}.`
        : `Clearance DENIED. ${candidateAccountId} has ${result.conflicts.length} contribution conflict(s) with ${issueKey}. Use find-clean-approvers to identify eligible approvers.`
    };
  } catch (err) {
    return { status: 'ERROR', error: err?.message || 'Unknown error', issueKey, candidateAccountId };
  }
};

// ---------------------------------------------------------------------------
// Action 2: detect-tamper-drift
// ---------------------------------------------------------------------------

/**
 * detectTamperDriftAction(payload)
 *
 * Recompute the live SHA-256 hash of a sealed Jira issue and all its
 * linked Confluence specs, then compare against the stored sealed hash.
 *
 * @param {object} payload
 * @param {string} payload.issueKey - Jira issue key (required)
 * @returns {object} Tamper evaluation result
 */
export const detectTamperDriftAction = async (payload) => {
  const issueKey = payload?.issueKey;
  if (!issueKey) {
    return { error: 'issueKey is required', status: 'ERROR' };
  }

  try {
    const result = await evaluateTamper(issueKey);

    return {
      status: result.tampered ? 'TAMPERED' : (result.sealed ? 'INTACT' : 'UNSEALED'),
      issueKey,
      sealed: result.sealed,
      tampered: result.tampered,
      sealedHash: result.sealedHash,
      liveHash: result.liveHash,
      sealedAt: result.sealedAt,
      sealedBy: result.sealedBy,
      diffCount: result.diff.length,
      diff: result.diff,
      regulatoryBasis: {
        doraArticle9: result.tampered ? 'VIOLATION — Post-seal modification detected' : 'COMPLIANT',
        fda21cfrPart11: result.tampered ? 'VIOLATION — Audit trail integrity broken' : 'COMPLIANT'
      },
      message: !result.sealed
        ? `${issueKey} has not been sealed yet. Use the Issue Panel to apply a cryptographic seal.`
        : result.tampered
          ? `TAMPER DETECTED on ${issueKey}! The issue or linked specs were modified after the seal was applied. ${result.diff.length} change(s) detected.`
          : `${issueKey} seal is INTACT. Live hash matches the sealed hash. No post-approval tampering detected.`
    };
  } catch (err) {
    return { status: 'ERROR', error: err?.message || 'Unknown error', issueKey };
  }
};

// ---------------------------------------------------------------------------
// Action 3: find-clean-approvers
// ---------------------------------------------------------------------------

/**
 * findCleanApproversAction(payload)
 *
 * Identify project team members who have no contribution to the
 * specified Jira issue — eligible to be independent approvers.
 *
 * @param {object} payload
 * @param {string} payload.issueKey - Jira issue key (required)
 * @returns {object} List of clean approvers
 */
export const findCleanApproversAction = async (payload) => {
  const issueKey = payload?.issueKey;
  if (!issueKey) {
    return { error: 'issueKey is required', status: 'ERROR' };
  }

  try {
    const { cleanApprovers, partialCoverage } = await findCleanApprovers(issueKey, 5);

    return {
      status: cleanApprovers.length > 0 ? 'FOUND' : 'NONE_FOUND',
      issueKey,
      cleanApproverCount: cleanApprovers.length,
      cleanApprovers: cleanApprovers.map(a => ({
        accountId: a.accountId,
        displayName: a.displayName,
        emailAddress: a.emailAddress
      })),
      partialCoverage,
      message: cleanApprovers.length > 0
        ? `Found ${cleanApprovers.length} eligible independent approver(s) for ${issueKey}: ${cleanApprovers.map(a => a.displayName || a.accountId).join(', ')}.`
        : `No conflict-free approvers found for ${issueKey}. This may indicate the entire project team contributed to this change. Consider escalating to an external reviewer.`
    };
  } catch (err) {
    return { status: 'ERROR', error: err?.message || 'Unknown error', issueKey };
  }
};

// ---------------------------------------------------------------------------
// Action 4: export-audit-packet
// ---------------------------------------------------------------------------

/**
 * exportAuditPacketAction(payload)
 *
 * Generate a formal compliance audit packet as a Confluence page.
 * Includes: SHA-256 seal details, contributor matrix, tamper history,
 * and regulatory compliance mapping.
 *
 * @param {object} payload
 * @param {string} payload.issueKey   - Jira issue key (required)
 * @param {string} [payload.spaceId]  - Target Confluence space (optional)
 * @returns {object} Audit packet result with Confluence page URL
 */
export const exportAuditPacketAction = async (payload) => {
  const issueKey = payload?.issueKey;
  if (!issueKey) {
    return { error: 'issueKey is required', status: 'ERROR' };
  }

  try {
    // Get the seal record
    const seal = await getSeal(issueKey);
    const tamperResult = await evaluateTamper(issueKey);
    const clearanceResult = await evaluateClearance(issueKey, '__AUDIT_EXPORT__');

    // Determine target space
    let spaceId = payload?.spaceId;
    if (!spaceId) {
      const space = await getFirstSpace();
      spaceId = space?.id;
    }

    if (!spaceId) {
      return {
        status: 'ERROR',
        error: 'No Confluence space available for audit export',
        issueKey
      };
    }

    // Build the report content
    const reportHtml = buildAuditReportHtml(seal, issueKey, clearanceResult.contributors);
    const pageTitle = `Aegis Audit Report — ${issueKey} — ${new Date().toISOString().slice(0, 10)}`;

    const page = await createAuditPage(spaceId, pageTitle, reportHtml);
    const serverBase = (page._links?.base && !page._links.base.includes('api.atlassian.com'))
      ? page._links.base.replace(/\/+$/, '')
      : await getSiteBaseUrl();

    let pageUrl = '';
    if (serverBase && page._links?.webui && page._links.webui.includes('/spaces/')) {
      pageUrl = `${serverBase}${page._links.webui.startsWith('/wiki') ? '' : '/wiki'}${page._links.webui}`;
    } else if (serverBase) {
      pageUrl = `${serverBase}/wiki/pages/viewpage.action?pageId=${page.id}`;
    } else {
      pageUrl = `/wiki/pages/viewpage.action?pageId=${page.id}`;
    }

    return {
      status: 'EXPORTED',
      issueKey,
      pageId: page.id,
      pageUrl,
      pageTitle,
      sealStatus: tamperResult.tampered ? 'TAMPERED' : (seal ? 'SEALED' : 'UNSEALED'),
      sealedHash: seal?.sealedHash || null,
      sealedAt: seal?.sealedAt || null,
      contributorCount: clearanceResult.contributors.length,
      tamperEventCount: seal?.tamperEvents?.length || 0,
      message: `Audit packet exported to Confluence: "${pageTitle}". View at: ${pageUrl}`
    };
  } catch (err) {
    return { status: 'ERROR', error: err?.message || 'Unknown error', issueKey };
  }
};
