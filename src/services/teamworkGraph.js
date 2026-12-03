/**
 * teamworkGraph.js — Aegis Shield Teamwork Graph GraphQL Client
 *
 * Atlassian Teamwork Graph provides a unified graph of relationships
 * across Jira issues, Confluence pages, users, and teams.
 * Aegis uses it to find cross-product contributor relationships that
 * REST APIs alone cannot surface.
 *
 * CRITICAL RULES (Forge 2026):
 *   1. Every GraphQL operation MUST be named with format: <prefix3+>_<name4+>
 *      e.g. "aegis_getCrossProductContext" — unnamed operations are rejected.
 *   2. ALWAYS inspect response.errors — HTTP 200 does NOT mean success.
 *      Teamwork Graph returns errors inside the JSON body even on 200 OK.
 *   3. Missing read:graph:* scopes cause silently empty arrays, not 403s.
 *      Always merge results with Jira/Confluence REST fallbacks.
 *   4. Raw Cypher strings are rejected — use curated GraphQL schema fields only.
 *   5. A response that is NOT ok, or that carries no `data` at all, is a
 *      FAILED READ — never a successful read that found nothing.
 */

import api from '@forge/api';
import { withRetry } from './httpRetry.js';

/**
 * The Forge execution identity used for graph reads.
 *
 * `api.asUser()` runs the query with the requesting user's permissions.
 * `api.asApp()` runs it with the app's own scopes, which is what a TRIGGER
 * needs: triggers have no user context, so a trigger-initiated read must
 * not try to borrow a user identity that does not exist.
 *
 * @param {object} [options]
 * @param {'app'|'user'} [options.as]
 * @returns {object} An execution identity
 */
function client(options = {}) {
  return options.as === 'app' ? api.asApp() : api.asUser();
}

/**
 * executeGraphQuery(operationName, query, variables, options)
 *
 * Shared executor for all Teamwork Graph queries.
 * Handles:
 *   - Named operation enforcement
 *   - Response error inspection
 *   - HTTP status inspection
 *   - Retry of transient failures (429 / 5xx)
 *   - Graceful degradation on failure (returns null + partialCoverage flag)
 *
 * WHY partialCoverage MATTERS
 * ---------------------------
 * The graph is a SUPPLEMENTARY contributor source. When it cannot be read
 * the REST sources still stand, so the result degrades coverage rather than
 * becoming indeterminate on its own. But that degradation must be REPORTED.
 * The previous implementation only looked at `json.errors`; a 403 or 500
 * whose body happened to parse as JSON without an `errors` array was
 * reported as `partialCoverage: false` — "we checked and found nobody" —
 * which is a false clean result.
 *
 * @param {string} operationName - Must match the name in the query string
 * @param {string} query         - GraphQL query string with named operation
 * @param {object} variables     - Query variables
 * @param {object} [options]
 * @param {'app'|'user'} [options.as] - Forge execution identity
 * @returns {{ data: object|null, partialCoverage: boolean }}
 */
async function executeGraphQuery(operationName, query, variables = {}, options = {}) {
  try {
    const res = await withRetry(
      () => client(options).requestTeamworkGraph(query, variables, operationName),
      { label: `teamworkGraph:${operationName}` }
    );

    // RULE: a non-2xx response is a failed read, whatever its body says.
    if (!res?.ok) {
      console.warn(
        `[Aegis Teamwork Graph] ${operationName} returned HTTP ${res?.status ?? 'unknown'}.`
      );
      return { data: null, partialCoverage: true };
    }

    const json = await res.json();

    // RULE: Inspect errors even on HTTP 200
    if (json.errors && json.errors.length > 0) {
      console.warn(`[Aegis Teamwork Graph] ${operationName} returned errors:`,
        JSON.stringify(json.errors));
      return { data: json.data || null, partialCoverage: true };
    }

    // RULE: a 200 with no `data` is a failed read, not an empty result.
    // "The graph found no contributors" and "the graph did not answer" are
    // different facts, and only the first one is a clean result.
    if (json.data === null || json.data === undefined) {
      console.warn(`[Aegis Teamwork Graph] ${operationName} returned no data payload.`);
      return { data: null, partialCoverage: true };
    }

    return { data: json.data, partialCoverage: false };
  } catch (err) {
    // Network error, timeout, or scope missing — degrade gracefully
    console.warn(`[Aegis Teamwork Graph] ${operationName} threw:`, err?.message);
    return { data: null, partialCoverage: true };
  }
}

/**
 * getCrossProductContext(issueKey)
 *
 * Query Teamwork Graph for all users connected to a Jira issue
 * through cross-product relationships — issue edits, Confluence page
 * links, comments, and PR associations known to the graph.
 *
 * Returns the accountIds of all contributors found, plus a flag
 * indicating whether the data is partial (scope gap or graph lag).
 *
 * @param {string} issueKey - e.g. "PAY-42"
 * @param {object} [options]
 * @param {'app'|'user'} [options.as] - Forge execution identity
 * @returns {{ users: string[], linkedPageIds: string[], partialCoverage: boolean }}
 */
export async function getCrossProductContext(issueKey, options = {}) {
  // Named operation: aegis_getCrossProductContext matches aegis_ prefix (5 chars) + name (22 chars)
  const query = `
    query aegis_getCrossProductContext($issueKey: String!) {
      devOps {
        issueWorkspaceAssociations(issueKey: $issueKey) {
          nodes {
            associatedContributors {
              nodes {
                accountId
                displayName
              }
            }
            associatedPages {
              nodes {
                confluencePageId
              }
            }
          }
        }
      }
    }
  `;

  const { data, partialCoverage } = await executeGraphQuery(
    'aegis_getCrossProductContext',
    query,
    { issueKey },
    options
  );

  const users = new Set();
  const linkedPageIds = new Set();

  // Extract from devOps.issueWorkspaceAssociations if available
  const associations = data?.devOps?.issueWorkspaceAssociations?.nodes || [];
  for (const assoc of associations) {
    const contributors = assoc.associatedContributors?.nodes || [];
    contributors.forEach(u => { if (u.accountId) users.add(u.accountId); });

    const pages = assoc.associatedPages?.nodes || [];
    pages.forEach(p => { if (p.confluencePageId) linkedPageIds.add(p.confluencePageId); });
  }

  return {
    users: Array.from(users),
    linkedPageIds: Array.from(linkedPageIds),
    partialCoverage
  };
}

/**
 * getTeamMembers(teamId)
 *
 * Query Teamwork Graph for all members of a given Atlassian team.
 * Used by find-clean-approvers to get the full candidate pool
 * before subtracting contributors.
 *
 * @param {string} teamId - Atlassian team ID (UUID)
 * @param {object} [options]
 * @param {'app'|'user'} [options.as] - Forge execution identity
 * @returns {{ members: object[], partialCoverage: boolean }}
 */
export async function getTeamMembers(teamId, options = {}) {
  const query = `
    query aegis_getTeamMembers($teamId: String!) {
      team(id: $teamId) {
        id
        displayName
        members {
          nodes {
            member {
              accountId
              displayName
            }
          }
        }
      }
    }
  `;

  const { data, partialCoverage } = await executeGraphQuery(
    'aegis_getTeamMembers',
    query,
    { teamId },
    options
  );

  const members = (data?.team?.members?.nodes || [])
    .map(n => n.member)
    .filter(Boolean);

  return { members, partialCoverage };
}

/**
 * getIssueTeams(issueKey)
 *
 * Find all teams associated with a Jira issue through Teamwork Graph.
 * Used to find the approver pool when no explicit teamId is provided.
 *
 * @param {string} issueKey
 * @param {object} [options]
 * @param {'app'|'user'} [options.as] - Forge execution identity
 * @returns {{ teamIds: string[], partialCoverage: boolean }}
 */
export async function getIssueTeams(issueKey, options = {}) {
  const query = `
    query aegis_getIssueTeams($issueKey: String!) {
      jira {
        issue(issueKey: $issueKey) {
          id
          assignee {
            accountId
            teams {
              nodes {
                id
                displayName
              }
            }
          }
        }
      }
    }
  `;

  const { data, partialCoverage } = await executeGraphQuery(
    'aegis_getIssueTeams',
    query,
    { issueKey },
    options
  );

  const teamsFromAssignee = data?.jira?.issue?.assignee?.teams?.nodes || [];
  const teamIds = teamsFromAssignee.map(t => t.id).filter(Boolean);

  return { teamIds, partialCoverage };
}
