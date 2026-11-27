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
 */

import api from '@forge/api';

/**
 * executeGraphQuery(operationName, query, variables)
 *
 * Shared executor for all Teamwork Graph queries.
 * Handles:
 *   - Named operation enforcement
 *   - Response error inspection
 *   - Graceful degradation on failure (returns null + partialCoverage flag)
 *
 * @param {string} operationName - Must match the name in the query string
 * @param {string} query         - GraphQL query string with named operation
 * @param {object} variables     - Query variables
 * @returns {{ data: object|null, partialCoverage: boolean }}
 */
async function executeGraphQuery(operationName, query, variables = {}) {
  try {
    const res = await api.asUser().requestTeamworkGraph(query, variables, operationName);
    const json = await res.json();

    // RULE: Inspect errors even on HTTP 200
    if (json.errors && json.errors.length > 0) {
      console.warn(`[Aegis Teamwork Graph] ${operationName} returned errors:`,
        JSON.stringify(json.errors));
      return { data: json.data || null, partialCoverage: true };
    }

    return { data: json.data || null, partialCoverage: false };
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
 * @returns {{ users: string[], linkedPageIds: string[], partialCoverage: boolean }}
 */
export async function getCrossProductContext(issueKey) {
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
    { issueKey }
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
 * @returns {{ members: object[], partialCoverage: boolean }}
 */
export async function getTeamMembers(teamId) {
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
    { teamId }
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
 * @returns {{ teamIds: string[], partialCoverage: boolean }}
 */
export async function getIssueTeams(issueKey) {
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
    { issueKey }
  );

  const teamsFromAssignee = data?.jira?.issue?.assignee?.teams?.nodes || [];
  const teamIds = teamsFromAssignee.map(t => t.id).filter(Boolean);

  return { teamIds, partialCoverage };
}
