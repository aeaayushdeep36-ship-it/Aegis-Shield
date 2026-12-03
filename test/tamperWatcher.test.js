import test from 'node:test';
import assert from 'node:assert/strict';
import { tamperWatcherHandler, AEGIS_COMMENT_MARKER } from '../src/triggers/tamperWatcher.js';
import { __reset as resetApi, __on as onApi, __response as response, calls } from './helpers/forge-api.mjs';
import { __reset as resetKvs, __store as kvsStore } from './helpers/forge-kvs.mjs';
import { makeIssue, makePage, makeRemoteLink, makeSeal, withLinkedPages } from './helpers/fixtures.mjs';
import { computeHash, buildIssueSnapshot, buildPageEvidence, extractPRLinks } from '../src/core/hasher.js';
import { extractLinkedPageIds } from '../src/core/confluenceLinks.js';

/**
 * Baseline environment for the trigger: one issue, one linked page, one PR.
 */
function setupEnv({ issue = makeIssue(), pages = {}, remoteLinks = [] } = {}) {
  resetApi();
  resetKvs();

  onApi('/rest/api/3/issue/PAY-42/comment', () => response({ json: { comments: [] } }));
  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ json: remoteLinks }));
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: issue }));
  onApi('/wiki/api/v2/pages/', ({ url }) => {
    const id = url.match(/pages\/(\d+)/)?.[1];
    const page = pages[id];
    return page ? response({ json: page }) : response({ status: 404, text: 'not found' });
  });
  onApi('/wiki/rest/api/content/', () => response({ json: { createdBy: { accountId: 'acct-creator' }, results: [] } }));
  onApi('aegis_getCrossProductContext', () => response({ json: { data: { devOps: { issueWorkspaceAssociations: { nodes: [] } } } } }));
  onApi('/rest/api/3/user?', () => response({ json: { displayName: 'Resolved', avatarUrls: {} } }));
}

/**
 * Store a seal matching the current live state.
 */
function storeMatchingSeal(issue, pages = {}, remoteLinks = []) {
  // The link set must agree with the page set, exactly as it does in
  // production — a page only reaches Aegis through a Jira remote link.
  const links = withLinkedPages(remoteLinks, pages);
  // The live API must serve the same link set the seal was taken over,
  // otherwise the verifier correctly reports an unlinked spec.
  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ json: links }));

  const linkedPages = Object.values(pages).map(p => buildPageEvidence({
    id: p.id, title: p.title, version: p.version, body: p.body
  }));
  const linkedPageIds = extractLinkedPageIds(links);
  const snapshot = buildIssueSnapshot(issue, linkedPages, extractPRLinks(links), linkedPageIds);
  kvsStore.set('seal:PAY-42', makeSeal({
    sealedHash: computeHash(snapshot),
    snapshot,
    linkedPageIds
  }));
}

/** Count comment POSTs made through the fake API. */
function commentPosts() {
  return calls.filter(c => c.product === 'jira' && c.method === 'POST' && c.url.includes('/comment'));
}

// ---------------------------------------------------------------------------
// Event routing
// ---------------------------------------------------------------------------

test('tamper watcher ignores an unknown event type without throwing', async () => {
  setupEnv();
  await assert.doesNotReject(() => tamperWatcherHandler({ eventType: 'avi:jira:created:issue' }));
  await assert.doesNotReject(() => tamperWatcherHandler({ eventType: 'unknown' }));
  await assert.doesNotReject(() => tamperWatcherHandler(null));
  await assert.doesNotReject(() => tamperWatcherHandler({}));
});

test('tamper watcher makes its REST calls as the APP, not as a user', async () => {
  // A Forge trigger has no user context. asUser() calls there fail, which
  // meant the tamper check could never read the issue it was verifying.
  const issue = makeIssue();
  setupEnv({ issue });
  storeMatchingSeal(issue);

  await tamperWatcherHandler({
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'PAY-42' },
    actor: { accountId: 'acct-user' }
  });

  const reads = calls.filter(c => c.method === 'GET');
  assert.ok(reads.length > 0, 'expected the trigger to read the issue');
  assert.ok(reads.every(c => c.identity === 'app'), 'every trigger read must run as the app');
});

// ---------------------------------------------------------------------------
// Anti-loop guard
// ---------------------------------------------------------------------------

test('tamper watcher skips a comment-only update', async () => {
  const issue = makeIssue();
  setupEnv({ issue });
  storeMatchingSeal(issue);

  await tamperWatcherHandler({
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'PAY-42' },
    actor: { accountId: 'acct-user' },
    changelog: { items: [{ field: 'comment' }] }
  });

  assert.equal(commentPosts().length, 0, 'a comment-only update must not raise an alert');
});

test('tamper watcher skips an app-originated update', async () => {
  const issue = makeIssue();
  setupEnv({ issue });
  storeMatchingSeal(issue);

  await tamperWatcherHandler({
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'PAY-42' },
    actor: { type: 'app' }
  });

  assert.equal(commentPosts().length, 0);
});

test('tamper watcher skips an update whose comment body carries the Aegis marker', async () => {
  const issue = makeIssue();
  setupEnv({ issue });
  storeMatchingSeal(issue);

  await tamperWatcherHandler({
    eventType: 'avi:jira:updated:issue',
    issue: {
      key: 'PAY-42',
      fields: { comment: { comments: [{ body: { text: `alert\n[${AEGIS_COMMENT_MARKER}]` } }] } }
    },
    actor: { accountId: 'acct-user' }
  });

  assert.equal(commentPosts().length, 0);
});

test('tamper watcher does NOT skip a legitimate edit that happens to carry no actor id', async () => {
  // The old guard was `if (!actorId) return;`, which silently ignored
  // every system-generated change. A real tamper with a missing actor
  // must still be detected.
  const issue = makeIssue();
  setupEnv({ issue });
  storeMatchingSeal(issue);
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: makeIssue({ fields: { summary: 'Changed' } }) }));

  await tamperWatcherHandler({
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'PAY-42' }
  });

  assert.equal(commentPosts().length, 1, 'a missing actor ID must not disable tamper detection');
});

// ---------------------------------------------------------------------------
// Tamper detection and alerting
// ---------------------------------------------------------------------------

test('tamper watcher posts an ADF warning comment on a real tamper', async () => {
  const issue = makeIssue();
  setupEnv({ issue });
  storeMatchingSeal(issue);
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: makeIssue({ fields: { summary: 'Drifted' } }) }));

  await tamperWatcherHandler({
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'PAY-42' },
    actor: { accountId: 'acct-user' }
  });

  const posts = commentPosts();
  assert.equal(posts.length, 1);
  const body = JSON.parse(posts[0].body);
  assert.equal(body.body.type, 'doc');
  assert.ok(body.body.content[0].content[0].content[0].text.includes('Aegis Shield Alert'));
  const alertText = body.body.content[0].content[1].content[0].text;
  assert.match(alertText, /POST-APPROVAL TAMPER DETECTED/);
  assert.match(alertText, /Sealed Hash:/);
  assert.match(alertText, /Live Hash:/);
  assert.ok(alertText.includes(AEGIS_COMMENT_MARKER));
});

test('tamper watcher marks the seal TAMPERED and records the event', async () => {
  const issue = makeIssue();
  setupEnv({ issue });
  storeMatchingSeal(issue);
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: makeIssue({ fields: { summary: 'Drifted' } }) }));

  await tamperWatcherHandler({
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'PAY-42' },
    actor: { accountId: 'acct-user' }
  });

  const seal = kvsStore.get('seal:PAY-42');
  assert.equal(seal.status, 'TAMPERED');
  assert.equal(seal.tamperEvents.length, 1);
  assert.equal(seal.tamperEvents[0].actor, 'acct-user');
  assert.ok(seal.tamperEvents[0].detectedAt);
});

test('tamper watcher does nothing when the issue has no seal', async () => {
  setupEnv();
  await tamperWatcherHandler({
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'PAY-42' },
    actor: { accountId: 'acct-user' }
  });
  assert.equal(commentPosts().length, 0);
});

test('tamper watcher does not alert when the hash still matches', async () => {
  const issue = makeIssue();
  setupEnv({ issue });
  storeMatchingSeal(issue);

  await tamperWatcherHandler({
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'PAY-42' },
    actor: { accountId: 'acct-user' }
  });

  assert.equal(commentPosts().length, 0);
  assert.equal(kvsStore.get('seal:PAY-42').status, 'SEALED');
});

// ---------------------------------------------------------------------------
// Debounce
// ---------------------------------------------------------------------------

test('tamper watcher debounces repeated alerts within 60 seconds', async () => {
  const issue = makeIssue();
  setupEnv({ issue });
  storeMatchingSeal(issue);
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: makeIssue({ fields: { summary: 'Drifted' } }) }));

  const event = {
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'PAY-42' },
    actor: { accountId: 'acct-user' }
  };

  await tamperWatcherHandler(event);
  assert.equal(commentPosts().length, 1);

  // Immediately afterwards the debounce window must suppress a second alert.
  await tamperWatcherHandler(event);
  assert.equal(commentPosts().length, 1, 'a second alert inside the debounce window must be suppressed');
});

test('tamper watcher persists lastTamperAlertAt so the debounce survives across invocations', async () => {
  const issue = makeIssue();
  setupEnv({ issue });
  storeMatchingSeal(issue);
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: makeIssue({ fields: { summary: 'Drifted' } }) }));

  await tamperWatcherHandler({
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'PAY-42' },
    actor: { accountId: 'acct-user' }
  });

  const seal = kvsStore.get('seal:PAY-42');
  assert.ok(seal.lastTamperAlertAt, 'lastTamperAlertAt must be persisted on the seal');
  assert.ok(!Number.isNaN(new Date(seal.lastTamperAlertAt).getTime()));
});

test('tamper watcher alerts again once the debounce window has elapsed', async () => {
  const issue = makeIssue();
  setupEnv({ issue });
  // Seed a seal whose alert timestamp is well outside the window.
  storeMatchingSeal(issue);
  const seal = kvsStore.get('seal:PAY-42');
  seal.lastTamperAlertAt = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  kvsStore.set('seal:PAY-42', seal);

  onApi('/rest/api/3/issue/PAY-42', () => response({ json: makeIssue({ fields: { summary: 'Drifted' } }) }));

  await tamperWatcherHandler({
    eventType: 'avi:jira:updated:issue',
    issue: { key: 'PAY-42' },
    actor: { accountId: 'acct-user' }
  });

  assert.equal(commentPosts().length, 1);
});

// ---------------------------------------------------------------------------
// Confluence page updates
// ---------------------------------------------------------------------------

test('tamper watcher resolves all watching issues for an updated Confluence page', async () => {
  const issue = makeIssue();
  const pages = { '101': makePage({ id: '101' }) };
  setupEnv({ issue, pages });
  storeMatchingSeal(issue, pages);

  // Two issues are watching page 101.
  kvsStore.set('doc-watch:101', ['PAY-42', 'PAY-43']);

  onApi('/wiki/api/v2/pages/', () => response({ json: makePage({ id: '101', title: 'Runbook', version: 9, body: '<p>CHANGED</p>' }) }));

  await tamperWatcherHandler({
    eventType: 'avi:confluence:updated:page',
    page: { id: '101' },
    actor: { accountId: 'acct-editor' }
  });

  // PAY-42 has a seal; PAY-43 does not, so only one alert is expected.
  const posts = commentPosts();
  assert.equal(posts.length, 1);
  assert.match(JSON.parse(posts[0].body).body.content[0].content[1].content[0].text, /SPEC DRIFT DETECTED/);
});

test('tamper watcher does nothing when no issue watches the updated page', async () => {
  setupEnv();
  await tamperWatcherHandler({
    eventType: 'avi:confluence:updated:page',
    page: { id: '999' },
    actor: { accountId: 'acct-editor' }
  });
  assert.equal(commentPosts().length, 0);
});

test('tamper watcher keeps processing other watching issues when one fails', async () => {
  const issue = makeIssue();
  const pages = { '101': makePage({ id: '101' }) };
  setupEnv({ issue, pages });
  storeMatchingSeal(issue, pages);

  kvsStore.set('doc-watch:101', ['PAY-99', 'PAY-42']);

  // Make the PAY-99 seal read throw, so the loop must skip it and
  // continue to PAY-42.
  const originalGet = kvsStore.get.bind(kvsStore);
  const spy = (key) => {
    if (key === 'seal:PAY-99') throw new Error('KVS read failed for PAY-99');
    return originalGet(key);
  };
  kvsStore.get = spy;

  onApi('/wiki/api/v2/pages/', () => response({ json: makePage({ id: '101', title: 'Runbook', version: 9, body: '<p>CHANGED</p>' }) }));

  try {
    await assert.doesNotReject(() => tamperWatcherHandler({
      eventType: 'avi:confluence:updated:page',
      page: { id: '101' },
      actor: { accountId: 'acct-editor' }
    }));
  } finally {
    kvsStore.get = originalGet;
  }

  assert.equal(commentPosts().length, 1, 'PAY-42 must still be alerted despite PAY-99 failing');
});

test('tamper watcher does not throw when the Confluence event lacks a page id', async () => {
  setupEnv();
  await assert.doesNotReject(() => tamperWatcherHandler({
    eventType: 'avi:confluence:updated:page',
    actor: { accountId: 'acct-editor' }
  }));
});

test('tamper watcher handles the content.id page shape', async () => {
  const issue = makeIssue();
  const pages = { '101': makePage({ id: '101' }) };
  setupEnv({ issue, pages });
  storeMatchingSeal(issue, pages);
  kvsStore.set('doc-watch:101', ['PAY-42']);

  onApi('/wiki/api/v2/pages/', () => response({ json: makePage({ id: '101', title: 'Runbook', version: 9, body: '<p>CHANGED</p>' }) }));

  await tamperWatcherHandler({
    eventType: 'avi:confluence:updated:page',
    content: { id: '101' },
    actor: { accountId: 'acct-editor' }
  });

  assert.equal(commentPosts().length, 1);
});
