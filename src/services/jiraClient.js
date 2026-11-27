/**
 * jiraClient.js — Aegis Shield Jira REST API Client
 *
 * Wraps requestJira() from @forge/api with typed helper functions
 * for all Jira operations Aegis needs: reading issues, comments,
 * remote links, posting tamper alerts, and creating demo content.
 *
 * All reads use .asUser() so Forge enforces the caller's permission scope.
 * Write operations (addComment, createIssue) also use .asUser() so
 * the action is attributed to the acting user, not the app itself.
 */

import api, { route } from '@forge/api';

/**
 * getIssue(issueKey)
 *
 * Fetch core Jira issue fields needed for SoD evaluation and snapshotting.
 *
 * @param {string} issueKey - e.g. "PAY-42"
 * @returns {object} Full Jira issue object with fields
 */
export async function getIssue(issueKey) {
  const fields = [
    'summary',
    'description',
    'status',
    'reporter',
    'assignee',
    'labels',
    'priority',
    'issuetype',
    'project',
    'created',
    'creator'
  ].join(',');

  const res = await api.asUser().requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=${fields}`,
    { headers: { 'Accept': 'application/json' } }
  );

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`getIssue(${issueKey}) failed: ${res.status} ${body}`);
  }

  return res.json();
}

/**
 * getIssueComments(issueKey)
 *
 * Fetch all comments on an issue. Used for two purposes:
 *   1. SoD evaluation — commenters count as "contributors"
 *   2. Conditional approval detection — Rovo agent scans comment text
 *
 * @param {string} issueKey
 * @returns {object[]} Array of comment objects
 */
export async function getIssueComments(issueKey) {
  const res = await api.asUser().requestJira(
    route`/rest/api/3/issue/${issueKey}/comment?maxResults=100`,
    { headers: { 'Accept': 'application/json' } }
  );

  if (!res.ok) return []; // Graceful fallback — don't block evaluation on comment failure

  const data = await res.json();
  return data.comments || [];
}

/**
 * getRemoteLinks(issueKey)
 *
 * Fetch all remote links attached to a Jira issue.
 * This is how we find linked Confluence pages and Git/PR URLs.
 * Confluence links have globalId starting with "appId=" or contain
 * the site's confluence domain. PR links have URLs matching GitHub/GitLab patterns.
 *
 * @param {string} issueKey
 * @returns {object[]} Array of remote link objects
 */
export async function getRemoteLinks(issueKey) {
  const res = await api.asUser().requestJira(
    route`/rest/api/3/issue/${issueKey}/remotelink`,
    { headers: { 'Accept': 'application/json' } }
  );

  if (!res.ok) return [];

  return res.json();
}

/**
 * addIssueComment(issueKey, bodyText)
 *
 * Post a plain-text comment on a Jira issue as an Atlassian Document Format body.
 * Used by the tamper watcher to alert stakeholders of post-approval changes.
 *
 * We guard against infinite loops by using asApp() here — triggering a comment
 * via the app itself won't fire the avi:jira:updated:issue trigger with a user
 * accountId that matches any contributor, so the tamper watcher skips it.
 *
 * @param {string} issueKey
 * @param {string} bodyText - Plain text alert message
 */
export async function addIssueComment(issueKey, bodyText) {
  const adfBody = {
    version: 1,
    type: 'doc',
    content: [
      {
        type: 'panel',
        attrs: { panelType: 'warning' },
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: '🛡️ Aegis Shield Alert',
                marks: [{ type: 'strong' }]
              }
            ]
          },
          {
            type: 'paragraph',
            content: [{ type: 'text', text: bodyText }]
          }
        ]
      }
    ]
  };

  // Use asApp() for automated comments to avoid triggering self-loop
  await api.asApp().requestJira(
    route`/rest/api/3/issue/${issueKey}/comment`,
    {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: adfBody })
    }
  );
}

/**
 * getFirstProject()
 *
 * Find the first available Jira Software or Business project on this site.
 * Used by the demo seeder to avoid hardcoding a project key.
 *
 * @returns {{ key: string, id: string, name: string } | null}
 */
export async function getFirstProject() {
  const res = await api.asUser().requestJira(
    route`/rest/api/3/project/search?maxResults=10&orderBy=name&typeKey=software`,
    { headers: { 'Accept': 'application/json' } }
  );

  if (!res.ok) {
    // Try business projects as fallback
    const res2 = await api.asUser().requestJira(
      route`/rest/api/3/project/search?maxResults=10&orderBy=name`,
      { headers: { 'Accept': 'application/json' } }
    );
    if (!res2.ok) return null;
    const data2 = await res2.json();
    return data2.values?.[0] || null;
  }

  const data = await res.json();
  return data.values?.[0] || null;
}

/**
 * createIssue(projectKey, summary, descriptionText)
 *
 * Create a new Jira issue. Used by the demo seeder.
 *
 * @param {string} projectKey     - e.g. "PAY"
 * @param {string} summary        - Issue title
 * @param {string} descriptionText - Plain text description
 * @returns {{ id: string, key: string, self: string }}
 */
export async function createIssue(projectKey, summary, descriptionText) {
  const body = {
    fields: {
      project: { key: projectKey },
      summary,
      description: {
        version: 1,
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: descriptionText }]
          }
        ]
      },
      issuetype: { name: 'Task' }
    }
  };

  const res = await api.asUser().requestJira(
    route`/rest/api/3/issue`,
    {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }
  );

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`createIssue failed: ${res.status} ${err}`);
  }

  return res.json();
}

/**
 * createRemoteLink(issueKey, url, title, iconUrl)
 *
 * Attach a remote link (Confluence page or PR URL) to a Jira issue.
 * Used by the demo seeder to establish the cross-product linkage
 * that Aegis then tracks for SoD evaluation.
 *
 * @param {string} issueKey
 * @param {string} url      - Full URL of the linked resource
 * @param {string} title    - Display title of the link
 * @param {string} iconUrl  - Optional icon URL for the link type
 */
export async function createRemoteLink(issueKey, url, title, iconUrl = null) {
  const body = {
    object: {
      url,
      title,
      icon: iconUrl ? { url16x16: iconUrl } : undefined
    }
  };

  const res = await api.asUser().requestJira(
    route`/rest/api/3/issue/${issueKey}/remotelink`,
    {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }
  );

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`createRemoteLink failed: ${res.status} ${err}`);
  }

  return res.json();
}

/**
 * getProjectMembers(projectKey)
 *
 * Fetch users who have roles in a project — used by findCleanApprover
 * to build the candidate pool before subtracting SoD conflicts.
 *
 * @param {string} projectKey
 * @returns {object[]} Array of user objects with accountId and displayName
 */
export async function getProjectMembers(projectKey) {
  const res = await api.asUser().requestJira(
    route`/rest/api/3/user/assignable/search?project=${projectKey}&maxResults=50`,
    { headers: { 'Accept': 'application/json' } }
  );

  if (!res.ok) return [];

  const users = await res.json();
  return Array.isArray(users) ? users : [];
}

/**
 * resolveUserProfiles(accountIds)
 *
 * Resolve an array of Atlassian accountIds into human-readable displayName and avatarUrl.
 *
 * @param {string[]} accountIds
 * @returns {Promise<Map<string, { displayName: string, avatarUrl: string|null }>>}
 */
export async function resolveUserProfiles(accountIds) {
  const profileMap = new Map();
  const uniqueIds = [...new Set((accountIds || []).filter(Boolean))];
  if (uniqueIds.length === 0) return profileMap;

  await Promise.all(
    uniqueIds.slice(0, 25).map(async (accountId) => {
      try {
        const res = await api.asApp().requestJira(
          route`/rest/api/3/user?accountId=${accountId}`,
          { headers: { 'Accept': 'application/json' } }
        );
        if (res.ok) {
          const user = await res.json();
          profileMap.set(accountId, {
            displayName: user.displayName || accountId,
            avatarUrl: user.avatarUrls?.['24x24'] || user.avatarUrls?.['32x32'] || null
          });
        }
      } catch (_) {
        // Fallback silently to accountId if user lookup fails
      }
    })
  );

  return profileMap;
}

/**
 * getSiteBaseUrl()
 *
 * Dynamically retrieve the customer's Atlassian site base URL (e.g. https://acme.atlassian.net)
 * via Jira serverInfo so no domain is ever hardcoded.
 *
 * @returns {Promise<string|null>}
 */
export async function getSiteBaseUrl() {
  try {
    const res = await api.asApp().requestJira(
      route`/rest/api/3/serverInfo`,
      { headers: { 'Accept': 'application/json' } }
    );
    if (!res.ok) return null;
    const info = await res.json();
    return info?.baseUrl ? info.baseUrl.replace(/\/+$/, '') : null;
  } catch (_) {
    return null;
  }
}
