/**
 * fixtures.mjs — Shared, realistic data builders for the Aegis Shield test suite.
 *
 * Keeping fixtures in one place means a test asserts against a
 * representative payload rather than a two-field toy object, which is how
 * shape bugs slip through.
 */

/**
 * Build a Jira issue payload.
 *
 * @param {object} [overrides]
 * @returns {object}
 */
export function makeIssue(overrides = {}) {
  const { key = 'PAY-42', fields = {}, ...rest } = overrides;
  return {
    key,
    self: `https://acme.atlassian.net/rest/api/3/issue/10001`,
    fields: {
      summary: 'Deploy Payment Idempotency Hotfix',
      description: {
        version: 1,
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Deploy hotfix' }]
          },
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'to production' }]
          }
        ]
      },
      status: {
        name: 'In Review',
        statusCategory: { name: 'In Progress', key: 4 }
      },
      reporter: {
        accountId: 'acct-reporter',
        displayName: 'Rita Reporter',
        avatarUrls: { '24x24': 'https://avatar/r.png' }
      },
      assignee: {
        accountId: 'acct-assignee',
        displayName: 'Alex Assignee',
        avatarUrls: { '24x24': 'https://avatar/a.png' }
      },
      creator: {
        accountId: 'acct-creator',
        displayName: 'Casey Creator'
      },
      labels: ['production', 'sox-critical'],
      priority: { name: 'Critical' },
      issuetype: { name: 'Task' },
      project: { key: 'PAY', id: '10000', name: 'Payments' },
      created: '2026-01-01T00:00:00.000+0000',
      updated: '2026-11-25T12:00:00.000+0000',
      ...fields
    },
    ...rest
  };
}

/**
 * Build a Confluence page payload (v2 API shape).
 *
 * @param {object} [overrides]
 * @returns {object}
 */
export function makePage(overrides = {}) {
  const {
    id = '101',
    title = 'Payment Gateway v2.4 Deployment Runbook',
    version = 3,
    body = '<h1>Runbook</h1><p>Deploy the hotfix.</p>',
    ...rest
  } = overrides;

  return {
    id,
    status: 'current',
    title,
    version: typeof version === 'object' ? version : { number: version, when: '2026-01-01T00:00:00.000Z' },
    body: { storage: { value: body, representation: 'storage' } },
    _links: { webui: `/spaces/SPACE/pages/${id}`, base: 'https://acme.atlassian.net' },
    ...rest
  };
}

/**
 * Build a Jira remote link (Confluence page or PR).
 *
 * @param {string} url
 * @param {string} [title]
 * @returns {object}
 */
export function makeRemoteLink(url, title = 'Linked resource') {
  return {
    id: 1000 + Math.floor(Math.random() * 1000),
    object: {
      url,
      title,
      icon: { url16x16: 'https://icon/16.png' }
    }
  };
}

/**
 * Build a Jira comment.
 *
 * @param {string} accountId
 * @param {string} [displayName]
 * @param {object} [extra]
 * @returns {object}
 */
export function makeComment(accountId, displayName = 'User', extra = {}) {
  return {
    id: '10000',
    author: { accountId, displayName },
    body: 'A comment',
    created: '2026-01-01T00:00:00.000+0000',
    updated: '2026-01-02T00:00:00.000+0000',
    ...extra
  };
}

/**
 * Build an ADF document from an array of paragraph strings.
 *
 * @param {string[]} paragraphs
 * @returns {object}
 */
export function makeAdf(paragraphs) {
  return {
    version: 1,
    type: 'doc',
    content: paragraphs.map(text => ({
      type: 'paragraph',
      content: [{ type: 'text', text }]
    }))
  };
}

/**
 * Build a seal record as it is stored in KVS.
 *
 * @param {object} [overrides]
 * @returns {object}
 */
export function makeSeal(overrides = {}) {
  return {
    issueKey: 'PAY-42',
    sealedHash: 'a'.repeat(64),
    sealedAt: '2026-01-01T00:00:00.000Z',
    sealedBy: 'acct-approver',
    status: 'SEALED',
    snapshot: {
      snapshotVersion: '1.1',
      issue: {
        key: 'PAY-42',
        summary: 'Deploy Payment Idempotency Hotfix',
        descriptionText: 'Deploy hotfix\nto production',
        status: 'In Review',
        assignee: 'acct-assignee'
      },
      linkedPageIds: [],
      linkedPages: [],
      linkedPRs: []
    },
    linkedPageIds: [],
    contributors: [],
    tamperEvents: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

/**
 * withLinkedPages(remoteLinks, pages) — Return a remote-link list that is
 * CONSISTENT with the given Confluence pages.
 *
 * In production a Confluence page only reaches Aegis through a Jira remote
 * link, so the link set and the page set always agree. Test fixtures that
 * declared pages without a matching link produced seals that could never
 * be re-verified (the sealed snapshot listed a page whose link was absent),
 * which showed up as phantom tamper events rather than as a fixture bug.
 *
 * @param {object[]} remoteLinks - Existing remote links
 * @param {object} pages - Map of pageId → page object
 * @returns {object[]} Remote links, with a Confluence link added per page
 */
export function withLinkedPages(remoteLinks = [], pages = {}) {
  const links = [...(remoteLinks || [])];

  for (const page of Object.values(pages || {})) {
    const pageId = String(page.id);
    const alreadyLinked = links.some(link => {
      const url = link?.object?.url || link?.url || '';
      return new RegExp(`/pages/${pageId}(?:\\?|/|$)`).test(url) || url.includes(`pageId=${pageId}`);
    });
    if (!alreadyLinked) {
      links.push(makeRemoteLink(
        `https://acme.atlassian.net/wiki/spaces/SPACE/pages/${pageId}`,
        page.title || `Page ${pageId}`
      ));
    }
  }

  return links;
}
