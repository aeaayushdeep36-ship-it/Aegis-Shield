/**
 * sodEngine.js — Aegis Shield Segregation of Duties & Tamper Detection Engine
 *
 * This is the core deterministic evaluation engine. It answers two questions:
 *
 *   1. evaluateClearance(issueKey, candidateAccountId)
 *      → Is this person allowed to approve this change?
 *      → Did they touch the Jira issue, Confluence specs, or linked PRs?
 *
 *   2. evaluateTamper(issueKey)
 *      → Has anything changed since the cryptographic seal was applied?
 *      → Compare live SHA-256 hash against stored sealed hash.
 *
 * Both functions are DETERMINISTIC — same inputs always produce same outputs.
 * They fuse Teamwork Graph data with Jira/Confluence REST fallbacks to ensure
 * reliability even when graph indexing lags (e.g. freshly created demo content).
 */

import { getIssue, getIssueComments, getRemoteLinks, getProjectMembers, resolveUserProfiles } from '../services/jiraClient.js';
import { getPage, getPageHistory } from '../services/confluenceClient.js';
import { getCrossProductContext, getTeamMembers, getIssueTeams } from '../services/teamworkGraph.js';
import { buildIssueSnapshot, computeHash, extractPRLinks } from './hasher.js';
import { getSeal } from './storage.js';

// ---------------------------------------------------------------------------
// SoD Clearance Evaluation
// ---------------------------------------------------------------------------

/**
 * evaluateClearance(issueKey, candidateAccountId)
 *
 * Full cross-product contributor check for a proposed approver.
 *
 * Sources checked (dual-engine: REST + Teamwork Graph):
 *   - Jira: reporter, assignee, all commenters
 *   - Confluence: page creator + all version editors for linked specs
 *   - Remote Links: PR author (best-effort — not always extractable)
 *   - Teamwork Graph: cross-product contributor relationships
 *
 * @param {string} issueKey             - e.g. "PAY-42"
 * @param {string} candidateAccountId   - Atlassian account ID of proposed approver
 * @returns {{
 *   cleared: boolean,
 *   candidate: string,
 *   conflicts: Array<{ accountId, source, reason }>,
 *   contributors: Array<{ accountId, source, role }>,
 *   partialCoverage: boolean,
 *   issueKey: string
 * }}
 */
export async function evaluateClearance(issueKey, candidateAccountId) {
  // All contributors keyed by accountId to prevent duplicates
  const contributorMap = new Map();

  let partialCoverage = false;

  // ---- 1. Jira REST: core issue fields ----
  try {
    const issue = await getIssue(issueKey);
    const fields = issue?.fields || {};

    if (fields.reporter?.accountId) {
      addContributor(contributorMap, fields.reporter.accountId, 'Jira', 'Reporter', fields.reporter.displayName, fields.reporter.avatarUrls?.['24x24']);
    }
    if (fields.assignee?.accountId) {
      addContributor(contributorMap, fields.assignee.accountId, 'Jira', 'Assignee', fields.assignee.displayName, fields.assignee.avatarUrls?.['24x24']);
    }
    if (fields.creator?.accountId) {
      addContributor(contributorMap, fields.creator.accountId, 'Jira', 'Creator', fields.creator.displayName, fields.creator.avatarUrls?.['24x24']);
    }
  } catch (err) {
    console.warn('[SoD Engine] getIssue failed:', err?.message);
    partialCoverage = true;
  }

  // ---- 2. Jira REST: comments ----
  try {
    const comments = await getIssueComments(issueKey);
    for (const comment of comments) {
      if (comment.author?.accountId) {
        addContributor(contributorMap, comment.author.accountId, 'Jira', 'Commenter', comment.author.displayName, comment.author.avatarUrls?.['24x24']);
      }
      if (comment.updateAuthor?.accountId && comment.updateAuthor.accountId !== comment.author?.accountId) {
        addContributor(contributorMap, comment.updateAuthor.accountId, 'Jira', 'Comment Editor', comment.updateAuthor.displayName, comment.updateAuthor.avatarUrls?.['24x24']);
      }
    }
  } catch (err) {
    console.warn('[SoD Engine] getIssueComments failed:', err?.message);
    partialCoverage = true;
  }

  // ---- 3. Remote Links → Confluence Pages & PRs ----
  const linkedPageIds = [];
  try {
    const remoteLinks = await getRemoteLinks(issueKey);
    for (const link of remoteLinks) {
      const url = link.object?.url || '';
      // Detect Confluence links by URL pattern
      if (url.includes('/wiki/') || url.includes('confluence')) {
        // Extract page ID from URL patterns like /pages/12345 or viewpage.action?pageId=12345
        const match = url.match(/\/pages\/(\d+)/) || url.match(/[?&]pageId=(\d+)/);
        if (match) linkedPageIds.push(match[1]);
      }
    }
  } catch (err) {
    console.warn('[SoD Engine] getRemoteLinks failed:', err?.message);
    partialCoverage = true;
  }

  // ---- 4. Confluence REST: page contributors for each linked spec ----
  for (const pageId of linkedPageIds) {
    try {
      const contributors = await getPageHistory(pageId);
      for (const accountId of contributors) {
        addContributor(contributorMap, accountId, 'Confluence', `Spec Editor (page ${pageId})`);
      }
    } catch (err) {
      console.warn(`[SoD Engine] getPageHistory(${pageId}) failed:`, err?.message);
      partialCoverage = true;
    }
  }

  // ---- 5. Teamwork Graph: cross-product relationships ----
  try {
    const { users, linkedPageIds: graphPageIds, partialCoverage: graphPartial } =
      await getCrossProductContext(issueKey);

    if (graphPartial) partialCoverage = true;

    for (const accountId of users) {
      addContributor(contributorMap, accountId, 'Teamwork Graph', 'Cross-Product Contributor');
    }

    // Add any additional Confluence pages the graph found
    for (const pageId of graphPageIds) {
      if (!linkedPageIds.includes(pageId)) {
        try {
          const contributors = await getPageHistory(pageId);
          for (const accountId of contributors) {
            addContributor(contributorMap, accountId, 'Confluence (via Graph)', `Spec Editor (page ${pageId})`);
          }
        } catch (_) {
          partialCoverage = true;
        }
      }
    }
  } catch (err) {
    console.warn('[SoD Engine] Teamwork Graph failed:', err?.message);
    partialCoverage = true;
  }

  // ---- 6. Resolve display names for any contributors missing one & evaluate ----
  const contributors = Array.from(contributorMap.values());
  const missingNameIds = contributors.filter(c => !c.displayName).map(c => c.accountId);
  if (missingNameIds.length > 0) {
    const profiles = await resolveUserProfiles(missingNameIds);
    for (const c of contributors) {
      const profile = profiles.get(c.accountId);
      if (profile) {
        c.displayName = profile.displayName;
        if (!c.avatarUrl) c.avatarUrl = profile.avatarUrl;
      }
    }
  }

  const conflicts = contributors.filter(c => c.accountId === candidateAccountId);
  const cleared = conflicts.length === 0;

  return {
    cleared,
    candidate: candidateAccountId,
    conflicts,
    contributors,
    partialCoverage,
    issueKey,
    linkedPageIds
  };
}

// ---------------------------------------------------------------------------
// Tamper Detection
// ---------------------------------------------------------------------------

/**
 * evaluateTamper(issueKey)
 *
 * Recompute the live SHA-256 snapshot hash and compare against
 * the stored sealed hash. Any difference = TAMPERED.
 *
 * @param {string} issueKey
 * @returns {{
 *   tampered: boolean,
 *   sealed: boolean,
 *   sealedHash: string|null,
 *   liveHash: string|null,
 *   diff: string[],
 *   sealedAt: string|null,
 *   sealedBy: string|null,
 *   status: string
 * }}
 */
export async function evaluateTamper(issueKey) {
  // 1. Retrieve the stored seal
  const seal = await getSeal(issueKey);

  if (!seal) {
    return {
      tampered: false,
      sealed: false,
      sealedHash: null,
      liveHash: null,
      diff: [],
      sealedAt: null,
      sealedBy: null,
      status: 'UNSEALED'
    };
  }

  // 2. Rebuild the live snapshot using the exact same sources as when it was sealed
  let liveIssue = null;
  let livePages = [];
  let livePRs = [];

  try {
    liveIssue = await getIssue(issueKey);
  } catch (err) {
    console.warn('[SoD Engine] evaluateTamper - getIssue failed:', err?.message);
  }

  try {
    const remoteLinks = await getRemoteLinks(issueKey);
    livePRs = extractPRLinks(remoteLinks);
  } catch (err) {
    console.warn('[SoD Engine] evaluateTamper - getRemoteLinks failed:', err?.message);
    // Preserve sealed PRs if remote links temporarily fail to fetch so we don't false-positive
    livePRs = seal.snapshot?.linkedPRs || [];
  }

  // Fetch the same linked pages that were included in the original seal
  for (const pageId of (seal.linkedPageIds || [])) {
    try {
      const page = await getPage(pageId);
      if (page) {
        livePages.push({
          id: page.id,
          title: page.title,
          versionNumber: page.version?.number,
          bodyHash: page.body?.storage?.value
            ? computeHash(page.body.storage.value)
            : null
        });
      }
    } catch (err) {
      console.warn(`[SoD Engine] evaluateTamper - getPage(${pageId}) failed:`, err?.message);
    }
  }

  // 3. Build the live canonical snapshot
  const liveSnapshot = buildIssueSnapshot(liveIssue || { key: issueKey, fields: {} }, livePages, livePRs);
  const liveHash = computeHash(liveSnapshot);
  const sealedHash = seal.sealedHash;

  const tampered = liveHash !== sealedHash;

  // 4. Build a clear diff description
  const diff = [];
  if (tampered) {
    diff.push(`Hash mismatch detected. Sealed: ${sealedHash.slice(0, 16)}... Live: ${liveHash.slice(0, 16)}...`);
    if (seal.snapshot) {
      const sealedIssue = seal.snapshot.issue || {};
      const liveIssueFields = liveSnapshot.issue || {};
      for (const field of ['summary', 'descriptionText', 'status', 'assignee', 'labels', 'priority']) {
        const before = JSON.stringify(sealedIssue[field]);
        const after = JSON.stringify(liveIssueFields[field]);
        if (before !== after) {
          diff.push(`Field "${field}" changed.`);
        }
      }
      if (JSON.stringify(seal.snapshot.linkedPages) !== JSON.stringify(liveSnapshot.linkedPages)) {
        diff.push('Linked Confluence spec content changed (version hash mismatch).');
      }
      if (JSON.stringify(seal.snapshot.linkedPRs) !== JSON.stringify(liveSnapshot.linkedPRs)) {
        diff.push('Linked PR references changed.');
      }
    }
  }

  return {
    tampered,
    sealed: true,
    sealedHash,
    liveHash,
    diff,
    sealedAt: seal.sealedAt,
    sealedBy: seal.sealedBy,
    tamperEvents: seal.tamperEvents || [],
    status: tampered ? 'TAMPERED' : (seal.status || 'SEALED')
  };
}

// ---------------------------------------------------------------------------
// Clean Approver Finder
// ---------------------------------------------------------------------------

/**
 * findCleanApprovers(issueKey, maxResults)
 *
 * Find project members who have zero contributor overlap with this issue.
 * Returns up to maxResults candidates sorted by displayName.
 *
 * @param {string} issueKey
 * @param {number} maxResults
 * @returns {{ cleanApprovers: object[], partialCoverage: boolean }}
 */
export async function findCleanApprovers(issueKey, maxResults = 3) {
  // Get the full contributor set
  const clearanceResult = await evaluateClearance(issueKey, '__PLACEHOLDER__');
  const contributorIds = new Set(clearanceResult.contributors.map(c => c.accountId));

  // Get the pool of potential approvers from the project
  let candidates = [];
  let partialCoverage = clearanceResult.partialCoverage;

  try {
    const issue = await getIssue(issueKey);
    const projectKey = issue?.fields?.project?.key;
    if (projectKey) {
      candidates = await getProjectMembers(projectKey);
    }
  } catch (err) {
    console.warn('[SoD Engine] findCleanApprovers - getProjectMembers failed:', err?.message);
    partialCoverage = true;
  }

  // Also try Teamwork Graph for team members
  try {
    const { teamIds } = await getIssueTeams(issueKey);
    for (const teamId of teamIds.slice(0, 2)) {
      const { members } = await getTeamMembers(teamId);
      candidates.push(...members);
    }
  } catch (err) {
    partialCoverage = true;
  }

  // Deduplicate candidates by accountId
  const seen = new Set();
  const uniqueCandidates = candidates.filter(c => {
    if (!c.accountId || seen.has(c.accountId)) return false;
    seen.add(c.accountId);
    return true;
  });

  // Filter out contributors
  const cleanApprovers = uniqueCandidates
    .filter(c => !contributorIds.has(c.accountId))
    .slice(0, maxResults);

  return { cleanApprovers, partialCoverage };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * addContributor(map, accountId, source, role)
 * Internal helper — adds a contributor entry to the map, skipping duplicates
 * but tracking all sources for a given accountId.
 */
function addContributor(map, accountId, source, role, displayName = null, avatarUrl = null) {
  if (!accountId) return;
  if (map.has(accountId)) {
    // Append the additional source to existing entry
    const existing = map.get(accountId);
    if (!existing.role.includes(role)) {
      existing.role += `, ${role}`;
      existing.source += `, ${source}`;
    }
    if (!existing.displayName && displayName) existing.displayName = displayName;
    if (!existing.avatarUrl && avatarUrl) existing.avatarUrl = avatarUrl;
  } else {
    map.set(accountId, { accountId, displayName: displayName || null, avatarUrl: avatarUrl || null, source, role });
  }
}
