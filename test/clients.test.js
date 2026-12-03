import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getIssue,
  getIssueComments,
  getRemoteLinks,
  getProjectMembers
} from '../src/services/jiraClient.js';
import { getPage, getPageContributors, getPageHistory } from '../src/services/confluenceClient.js';
import {
  getCrossProductContext,
  getTeamMembers,
  getIssueTeams
} from '../src/services/teamworkGraph.js';
import { __reset as resetApi, __on as onApi, __response as response, calls } from './helpers/forge-api.mjs';

/**
 * A read that fails must be distinguishable from a read that found
 * nothing. Every contributor source in Aegis is a DENY list: "we did not
 * find this user among the contributors" grants the approval. So a failed
 * read has to raise, never silently return an empty set.
 */
test('getIssueComments throws when the read fails instead of returning an empty list', async () => {
  resetApi();
  onApi('/rest/api/3/issue/PAY-42/comment', () => response({ status: 503, text: 'unavailable' }));

  await assert.rejects(() => getIssueComments('PAY-42'), /failed: 503/);
});

test('getRemoteLinks throws when the read fails instead of returning an empty list', async () => {
  resetApi();
  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ status: 500, text: 'boom' }));

  await assert.rejects(() => getRemoteLinks('PAY-42'), /failed: 500/);
});

test('getProjectMembers throws when the read fails instead of returning an empty list', async () => {
  resetApi();
  onApi('/rest/api/3/user/assignable/search', () => response({ status: 403, text: 'forbidden' }));

  await assert.rejects(() => getProjectMembers('PAY'), /failed: 403/);
});

test('getIssue throws with the status and body included', async () => {
  resetApi();
  onApi('/rest/api/3/issue/PAY-42', () => response({ status: 404, text: 'Issue does not exist' }));

  await assert.rejects(() => getIssue('PAY-42'), /404/);
  await assert.rejects(() => getIssue('PAY-42'), /Issue does not exist/);
});

test('getPageHistory throws when the read fails', async () => {
  resetApi();
  onApi('/wiki/rest/api/content/', () => response({ status: 500, text: 'boom' }));

  await assert.rejects(() => getPageHistory('101'), /failed: 500/);
});

test('a failed read exposes the HTTP status on the error', async () => {
  // The engine has to tell "the page was deleted" (404) from "the app
  // cannot see the page" (403) from "Confluence is down" (5xx). Those
  // lead to different verdicts, so the status cannot be buried in a
  // message string.
  resetApi();
  onApi('/wiki/rest/api/content/', () => response({ status: 500, text: 'boom' }));

  await assert.rejects(
    () => getPageHistory('101'),
    (err) => err.status === 500
  );
});

test('getPage throws a typed error for a page that cannot be read', async () => {
  resetApi();
  onApi('/wiki/api/v2/pages/', () => response({ status: 404, text: 'not found' }));

  await assert.rejects(
    () => getPage('101'),
    (err) => err.status === 404
  );
});

test('getPage exposes a 403 separately from a 404', async () => {
  resetApi();
  onApi('/wiki/api/v2/pages/', () => response({ status: 403, text: 'forbidden' }));

  await assert.rejects(
    () => getPage('101'),
    (err) => err.status === 403
  );
});

// ---------------------------------------------------------------------------
// Execution identity
// ---------------------------------------------------------------------------

test('read helpers run as the user by default', async () => {
  resetApi();
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: { key: 'PAY-42' } }));
  onApi('/rest/api/3/issue/PAY-42/comment', () => response({ json: { comments: [] } }));
  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ json: [] }));
  onApi('/wiki/api/v2/pages/', () => response({ json: { id: '101' } }));
  onApi('/wiki/rest/api/content/', () => response({ json: { results: [] } }));

  await getIssue('PAY-42');
  await getIssueComments('PAY-42');
  await getRemoteLinks('PAY-42');
  await getPage('101');
  await getPageHistory('101');

  assert.ok(calls.length > 0);
  assert.ok(calls.every(c => c.identity === 'user'), 'reads default to the acting user');
});

test('read helpers run as the app when asked', async () => {
  // A Forge trigger has no user context. Every read issued from one must
  // be made as the app or it cannot succeed at all.
  resetApi();
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: { key: 'PAY-42' } }));
  onApi('/rest/api/3/issue/PAY-42/comment', () => response({ json: { comments: [] } }));
  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ json: [] }));
  onApi('/wiki/api/v2/pages/', () => response({ json: { id: '101' } }));
  onApi('/wiki/rest/api/content/', () => response({ json: { results: [] } }));

  await getIssue('PAY-42', { as: 'app' });
  await getIssueComments('PAY-42', { as: 'app' });
  await getRemoteLinks('PAY-42', { as: 'app' });
  await getPage('101', { as: 'app' });
  await getPageHistory('101', { as: 'app' });

  assert.ok(calls.every(c => c.identity === 'app'), 'trigger reads must run as the app');
});

// ---------------------------------------------------------------------------
// Confluence history parsing
// ---------------------------------------------------------------------------

test('getPageHistory reads publishers from the per-version results array', async () => {
  // This is the shape the v1 history endpoint actually returns with
  // ?expand=contributors.publishers.users. The previous implementation
  // looked for a top-level `contributors` key, found nothing, and
  // reported every spec editor as an independent approver.
  resetApi();
  onApi('/wiki/rest/api/content/', () => response({ json: {
    results: [
      { contributors: { publishers: { users: [{ accountId: 'acct-editor-1' }] } } },
      { contributors: { publishers: { users: [{ accountId: 'acct-editor-2' }] } } }
    ]
  } }));

  const contributors = await getPageHistory('101');
  assert.deepEqual(contributors.sort(), ['acct-editor-1', 'acct-editor-2']);
});

test('getPageHistory includes the page creator', async () => {
  resetApi();
  onApi('/wiki/rest/api/content/', () => response({ json: {
    createdBy: { accountId: 'acct-creator' },
    results: []
  } }));

  const contributors = await getPageHistory('101');
  assert.deepEqual(contributors, ['acct-creator']);
});

test('getPageHistory also reads a top-level contributors expansion', async () => {
  resetApi();
  onApi('/wiki/rest/api/content/', () => response({ json: {
    contributors: { publishers: { users: [{ accountId: 'acct-editor' }] } },
    results: []
  } }));

  const contributors = await getPageHistory('101');
  assert.deepEqual(contributors, ['acct-editor']);
});

test('getPageHistory de-duplicates contributors seen in several places', async () => {
  resetApi();
  onApi('/wiki/rest/api/content/', () => response({ json: {
    createdBy: { accountId: 'acct-same' },
    contributors: { publishers: { users: [{ accountId: 'acct-same' }] } },
    results: [
      { contributors: { publishers: { users: [{ accountId: 'acct-same' }] } } }
    ]
  } }));

  const contributors = await getPageHistory('101');
  assert.deepEqual(contributors, ['acct-same']);
});

test('getPageHistory tolerates a malformed response', async () => {
  resetApi();
  onApi('/wiki/rest/api/content/', () => response({ json: { results: 'not-an-array' } }));
  assert.deepEqual(await getPageHistory('101'), []);

  resetApi();
  onApi('/wiki/rest/api/content/', () => response({ json: {} }));
  assert.deepEqual(await getPageHistory('101'), []);

  resetApi();
  onApi('/wiki/rest/api/content/', () => response({ json: { results: [null, { contributors: { publishers: { users: [null, {}] } } }] } }));
  assert.deepEqual(await getPageHistory('101'), []);
});

// ---------------------------------------------------------------------------
// getPageContributors — the same read, but it keeps the CAPACITY each
// person had on the page. The creator of a runbook and a publisher of a
// later version are different facts, and the version number is not
// recorded anywhere, so the capacity is the finest honest distinction.
// ---------------------------------------------------------------------------

test('getPageContributors distinguishes the page creator from a version publisher', async () => {
  resetApi();
  onApi('/wiki/rest/api/content/', () => response({ json: {
    createdBy: { accountId: 'acct-creator' },
    results: [
      { contributors: { publishers: { users: [{ accountId: 'acct-editor' }] } } }
    ]
  } }));

  const contributors = await getPageContributors('101');
  const byAccount = new Map(contributors.map(c => [c.accountId, c.role]));

  assert.equal(byAccount.get('acct-creator'), 'creator');
  assert.equal(byAccount.get('acct-editor'), 'publisher');
});

test('getPageContributors reports a person who was both creator and publisher as the creator', async () => {
  resetApi();
  onApi('/wiki/rest/api/content/', () => response({ json: {
    createdBy: { accountId: 'acct-same' },
    results: [
      { contributors: { publishers: { users: [{ accountId: 'acct-same' }] } } }
    ]
  } }));

  const contributors = await getPageContributors('101');
  assert.deepEqual(contributors, [{ accountId: 'acct-same', role: 'creator' }]);
});

test('getPageContributors and getPageHistory agree on the contributor SET', async () => {
  resetApi();
  onApi('/wiki/rest/api/content/', () => response({ json: {
    createdBy: { accountId: 'acct-creator' },
    results: [
      { contributors: { publishers: { users: [{ accountId: 'acct-editor' }] } } }
    ]
  } }));

  const detailed = await getPageContributors('101');
  const flat = await getPageHistory('101');

  assert.deepEqual(
    detailed.map(c => c.accountId).sort(),
    flat.sort(),
    'the two views must never disagree about WHO contributed'
  );
});

test('getPageContributors tolerates a malformed response', async () => {
  resetApi();
  onApi('/wiki/rest/api/content/', () => response({ json: { results: 'not-an-array' } }));
  assert.deepEqual(await getPageContributors('101'), []);
});

// ---------------------------------------------------------------------------
// Teamwork Graph — the supplementary source
// ---------------------------------------------------------------------------

/**
 * The graph is a SUPPLEMENTARY contributor source. When it cannot be
 * read, the REST sources still stand and the result degrades coverage
 * rather than becoming indeterminate. But that degradation must be
 * REPORTED as `partialCoverage: true`.
 *
 * The bug this guards against: the client used to inspect only
 * `json.errors`. A 403 or a 500 whose body happened to parse as JSON
 * without an `errors` array came back as `partialCoverage: false` — the
 * same value a healthy read with no contributors returns. The engine
 * would then treat a source that never answered as a source that found
 * nobody, which is a false clean result.
 */

test('a Teamwork Graph permission error degrades coverage instead of reporting a clean read', async () => {
  resetApi();
  onApi('aegis_getCrossProductContext', () => response({ status: 403, text: 'Forbidden' }));

  const result = await getCrossProductContext('PAY-42');
  assert.equal(result.partialCoverage, true, 'an unreadable source must not report full coverage');
  assert.deepEqual(result.users, []);
});

test('a Teamwork Graph server error degrades coverage instead of reporting a clean read', async () => {
  resetApi();
  onApi('aegis_getCrossProductContext', () => response({ status: 500, text: 'boom' }));

  const result = await getCrossProductContext('PAY-42');
  assert.equal(result.partialCoverage, true);
  assert.deepEqual(result.users, []);
});

test('a Teamwork Graph response with no data payload is a failed read, not an empty result', async () => {
  resetApi();
  onApi('aegis_getCrossProductContext', () => response({ json: {} }));

  const result = await getCrossProductContext('PAY-42');
  assert.equal(result.partialCoverage, true, 'no data payload means the source did not answer');
});

test('a Teamwork Graph response carrying errors degrades coverage', async () => {
  resetApi();
  onApi('aegis_getCrossProductContext', () => response({
    json: { errors: [{ message: 'scope missing' }], data: null }
  }));

  const result = await getCrossProductContext('PAY-42');
  assert.equal(result.partialCoverage, true);
});

test('a healthy Teamwork Graph read reports full coverage', async () => {
  resetApi();
  onApi('aegis_getCrossProductContext', () => response({
    json: { data: { devOps: { issueWorkspaceAssociations: { nodes: [] } } } }
  }));

  const result = await getCrossProductContext('PAY-42');
  assert.equal(result.partialCoverage, false, 'a successful read must report full coverage');
});

test('a Teamwork Graph read that throws degrades coverage', async () => {
  resetApi();
  onApi('aegis_getCrossProductContext', () => {
    throw new Error('socket reset');
  });

  const result = await getCrossProductContext('PAY-42');
  assert.equal(result.partialCoverage, true);
});

test('Teamwork Graph reads default to the acting user', async () => {
  resetApi();
  onApi('aegis_getCrossProductContext', () => response({ json: { data: {} } }));
  onApi('aegis_getIssueTeams', () => response({ json: { data: {} } }));
  onApi('aegis_getTeamMembers', () => response({ json: { data: {} } }));

  await getCrossProductContext('PAY-42');
  await getIssueTeams('PAY-42');
  await getTeamMembers('team-1');

  assert.ok(calls.every(c => c.identity === 'user'), 'graph reads default to the acting user');
});

test('Teamwork Graph reads run as the app when asked', async () => {
  // A Forge trigger has no user context, so a trigger-initiated graph
  // read must borrow the app's identity or it cannot succeed at all.
  resetApi();
  onApi('aegis_getCrossProductContext', () => response({ json: { data: {} } }));
  onApi('aegis_getIssueTeams', () => response({ json: { data: {} } }));
  onApi('aegis_getTeamMembers', () => response({ json: { data: {} } }));

  await getCrossProductContext('PAY-42', { as: 'app' });
  await getIssueTeams('PAY-42', { as: 'app' });
  await getTeamMembers('team-1', { as: 'app' });

  assert.ok(calls.every(c => c.identity === 'app'), 'trigger graph reads must run as the app');
});
