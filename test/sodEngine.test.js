import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateClearance,
  evaluateTamper,
  findCleanApprovers,
  CLEARANCE_CLEARED,
  CLEARANCE_CONFLICT,
  CLEARANCE_INDETERMINATE
} from '../src/core/sodEngine.js';
import { computeHash, buildIssueSnapshot, buildPageEvidence, extractPRLinks } from '../src/core/hasher.js';
import { extractLinkedPageIds } from '../src/core/confluenceLinks.js';
import { __reset as resetApi, __on as onApi, __response as response, calls } from './helpers/forge-api.mjs';
import { __reset as resetKvs, __store as kvsStore } from './helpers/forge-kvs.mjs';
import { makeIssue, makePage, makeComment, makeRemoteLink, makeSeal, withLinkedPages } from './helpers/fixtures.mjs';

/**
 * Reset every fake and install a healthy baseline environment:
 * one Jira issue, one comment, one Confluence remote link, one PR link.
 */
function setupHappyPath(overrides = {}) {
  resetApi();
  resetKvs();

  const issue = overrides.issue || makeIssue();
  const comments = overrides.comments || [makeComment('acct-commenter', 'Cody Commenter')];
  const remoteLinks = overrides.remoteLinks || [
    makeRemoteLink('https://acme.atlassian.net/wiki/spaces/SPACE/pages/101', 'Runbook'),
    makeRemoteLink('https://github.com/acme/pay/pull/42', 'PR #42')
  ];
  const pages = overrides.pages || { '101': makePage({ id: '101', title: 'Runbook', version: 3 }) };
  const pageHistory = overrides.pageHistory || { '101': ['acct-spec-editor'] };

  onApi('/rest/api/3/issue/PAY-42/comment', () => response({ json: { comments } }));
  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ json: remoteLinks }));
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: issue }));
  onApi('/wiki/api/v2/pages/', ({ url }) => {
    const id = url.match(/pages\/(\d+)/)?.[1];
    const page = pages[id];
    return page ? response({ json: page }) : response({ status: 404, text: 'not found' });
  });
  onApi('/wiki/rest/api/content/', ({ url }) => {
    const id = url.match(/content\/(\d+)/)?.[1];
    return response({ json: { createdBy: { accountId: 'acct-page-creator' }, results: [{ contributors: { publishers: { users: (pageHistory[id] || []).map(a => ({ accountId: a })) } } }] } });
  });
  onApi('aegis_getCrossProductContext', () => response({ json: { data: { devOps: { issueWorkspaceAssociations: { nodes: [] } } } } }));
  onApi('aegis_getIssueTeams', () => response({ json: { data: { jira: { issue: { assignee: { teams: { nodes: [] } } } } } } }));
  onApi('aegis_getTeamMembers', () => response({ json: { data: { team: { members: { nodes: [] } } } } }));
  onApi('/rest/api/3/user?', () => response({ json: { displayName: 'Resolved Name', avatarUrls: { '24x24': 'https://a/x.png' } } }));
  onApi('/rest/api/3/project/search', () => response({ json: { values: [{ key: 'PAY', id: '1', name: 'Payments' }] } }));
  onApi('/rest/api/3/user/assignable/search', () => response({ json: [
    { accountId: 'acct-clean-1', displayName: 'Nina Neutral' },
    { accountId: 'acct-clean-2', displayName: 'Aaron Approval' },
    { accountId: 'acct-reporter', displayName: 'Rita Reporter' }
  ] }));
  onApi('/rest/api/3/serverInfo', () => response({ json: { baseUrl: 'https://acme.atlassian.net' } }));

  return { issue, comments, remoteLinks, pages, pageHistory };
}

// ---------------------------------------------------------------------------
// evaluateClearance — contributor detection
// ---------------------------------------------------------------------------

test('evaluateClearance grants clearance to a user with no contribution', async () => {
  setupHappyPath();
  const result = await evaluateClearance('PAY-42', 'acct-clean-1');

  assert.equal(result.cleared, true);
  assert.equal(result.verdict, CLEARANCE_CLEARED);
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.partialCoverage, false);
  assert.deepEqual(result.failedSources, []);
});

test('evaluateClearance detects the Jira reporter as a conflict', async () => {
  setupHappyPath();
  const result = await evaluateClearance('PAY-42', 'acct-reporter');

  assert.equal(result.cleared, false);
  assert.equal(result.verdict, CLEARANCE_CONFLICT);
  assert.equal(result.conflicts.length, 1);
  assert.match(result.conflicts[0].role, /Reporter/);
});

test('evaluateClearance detects the Jira assignee as a conflict', async () => {
  setupHappyPath();
  const result = await evaluateClearance('PAY-42', 'acct-assignee');
  assert.equal(result.cleared, false);
  assert.match(result.conflicts[0].role, /Assignee/);
});

test('evaluateClearance detects the Jira creator as a conflict', async () => {
  setupHappyPath();
  const result = await evaluateClearance('PAY-42', 'acct-creator');
  assert.equal(result.cleared, false);
  assert.match(result.conflicts[0].role, /Creator/);
});

test('evaluateClearance detects a commenter as a conflict', async () => {
  setupHappyPath();
  const result = await evaluateClearance('PAY-42', 'acct-commenter');
  assert.equal(result.cleared, false);
  assert.match(result.conflicts[0].role, /Commenter/);
});

test('evaluateClearance detects a comment updateAuthor as a conflict', async () => {
  setupHappyPath({
    comments: [makeComment('acct-commenter', 'Cody', { updateAuthor: { accountId: 'acct-editor', displayName: 'Eddie Editor' } })]
  });
  const result = await evaluateClearance('PAY-42', 'acct-editor');
  assert.equal(result.cleared, false);
  assert.match(result.conflicts[0].role, /Comment Editor/);
});

test('evaluateClearance detects a Confluence page creator as a conflict', async () => {
  setupHappyPath();
  const result = await evaluateClearance('PAY-42', 'acct-page-creator');
  assert.equal(result.cleared, false);
  assert.match(result.conflicts[0].role, /Spec Editor/);
  // The report must say WHICH capacity the person had on the page. The
  // version number is not recorded anywhere, so the capacity is the
  // finest distinction the application can honestly make.
  assert.match(result.conflicts[0].role, /creator/i);
  assert.doesNotMatch(result.conflicts[0].role, /version \d/i, 'no version number is recorded, so none may be claimed');
});

test('evaluateClearance detects a Confluence version publisher as a conflict', async () => {
  setupHappyPath();
  const result = await evaluateClearance('PAY-42', 'acct-spec-editor');
  assert.equal(result.cleared, false);
  assert.match(result.conflicts[0].role, /Spec Editor/);
  assert.match(result.conflicts[0].role, /publisher/i);
});

test('evaluateClearance resolves Confluence page IDs from both URL formats', async () => {
  setupHappyPath({
    remoteLinks: [
      makeRemoteLink('https://acme.atlassian.net/wiki/pages/101', 'Runbook A'),
      makeRemoteLink('https://acme.atlassian.net/wiki/spaces/SPACE/pages/102', 'Runbook B'),
      makeRemoteLink('https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=103', 'Runbook C')
    ],
    pages: {
      '101': makePage({ id: '101' }),
      '102': makePage({ id: '102' }),
      '103': makePage({ id: '103' })
    },
    pageHistory: { '101': ['acct-a'], '102': ['acct-b'], '103': ['acct-c'] }
  });

  const result = await evaluateClearance('PAY-42', 'acct-c');
  assert.equal(result.cleared, false, 'pageId= URL format should still resolve its contributors');
  assert.ok(result.linkedPageIds.length >= 3);
});

test('evaluateClearance accumulates multiple roles for the same user without losing any', async () => {
  // Regression: roles were comma-joined strings and de-duplicated with
  // `role.includes(role)`, so "Commenter" was swallowed by "Comment Editor".
  setupHappyPath({
    comments: [makeComment('acct-both', 'Both', { updateAuthor: { accountId: 'acct-both', displayName: 'Both' } })]
  });

  const result = await evaluateClearance('PAY-42', 'acct-both');
  assert.equal(result.cleared, false);
  const roles = result.conflicts[0].roles;
  assert.ok(roles.includes('Commenter'), `expected Commenter in ${JSON.stringify(roles)}`);
});

test('evaluateClearance de-duplicates a user appearing in several sources', async () => {
  setupHappyPath({
    comments: [makeComment('acct-reporter', 'Rita Reporter')],
    pageHistory: { '101': ['acct-reporter'] }
  });
  const result = await evaluateClearance('PAY-42', 'acct-reporter');
  assert.equal(result.conflicts.length, 1);
  assert.match(result.conflicts[0].sources.join(','), /Jira/);
  assert.match(result.conflicts[0].sources.join(','), /Confluence/);
});

// ---------------------------------------------------------------------------
// evaluateClearance — fail-closed behaviour
// ---------------------------------------------------------------------------

test('evaluateClearance is INDETERMINATE (not cleared) when Confluence history is unavailable', async () => {
  setupHappyPath();
  onApi('/wiki/rest/api/content/', () => response({ status: 500, text: 'boom' }));

  const result = await evaluateClearance('PAY-42', 'acct-clean-1');

  // This is the core fail-open regression: the old code logged a warning
  // and still returned cleared:true, so an unavailable Confluence made
  // the control silently disappear.
  assert.equal(result.cleared, false);
  assert.equal(result.verdict, CLEARANCE_INDETERMINATE);
  assert.ok(result.failedSources.some(s => s.startsWith('confluence:history')));
});

test('evaluateClearance is INDETERMINATE when the Jira issue cannot be read', async () => {
  setupHappyPath();
  onApi('/rest/api/3/issue/PAY-42', () => response({ status: 500, text: 'boom' }));

  const result = await evaluateClearance('PAY-42', 'acct-clean-1');
  assert.equal(result.cleared, false);
  assert.equal(result.verdict, CLEARANCE_INDETERMINATE);
  assert.ok(result.failedSources.includes('jira:issue'));
});

test('evaluateClearance reports a demonstrated conflict even when coverage is incomplete', async () => {
  setupHappyPath();
  onApi('/wiki/rest/api/content/', () => response({ status: 500, text: 'boom' }));

  const result = await evaluateClearance('PAY-42', 'acct-reporter');
  assert.equal(result.cleared, false);
  assert.equal(result.verdict, CLEARANCE_CONFLICT);
  assert.ok(result.conflicts.length > 0);
});

test('evaluateClearance degrades gracefully when Teamwork Graph is unavailable', async () => {
  setupHappyPath();
  onApi('aegis_getCrossProductContext', () => response({ json: { errors: [{ message: 'scope missing' }] } }));

  const result = await evaluateClearance('PAY-42', 'acct-clean-1');
  // The graph is a SUPPLEMENTARY source — REST still covered everything,
  // so the candidate with no REST conflict stays cleared, but the
  // degradation is reported.
  assert.equal(result.cleared, true);
  assert.equal(result.partialCoverage, true);
  assert.ok(result.failedSources.includes('teamworkGraph:crossProductContext'));
});

test('evaluateClearance handles a completely empty issue without throwing', async () => {
  setupHappyPath({ issue: { key: 'PAY-42', fields: {} }, comments: [], remoteLinks: [] });
  const result = await evaluateClearance('PAY-42', 'acct-clean-1');
  assert.equal(result.cleared, true);
  assert.deepEqual(result.contributors, []);
});

// ---------------------------------------------------------------------------
// A linked spec Aegis cannot resolve
//
// The editors of an unresolvable page are NEVER CHECKED. Reporting
// CLEARED over it would turn "I could not see it" into "there was
// nothing to see" — a false assurance, which is the failure mode this
// whole engine exists to prevent.
// ---------------------------------------------------------------------------

test('evaluateClearance is INDETERMINATE when a linked Confluence page cannot be resolved', async () => {
  setupHappyPath({
    remoteLinks: [
      makeRemoteLink('https://acme.atlassian.net/wiki/spaces/SPACE/pages/101', 'Runbook'),
      // A page-shaped link with no page ID: this spec's editors would
      // never be checked.
      makeRemoteLink('https://acme.atlassian.net/wiki/display/SPACE/Runbook+Page', 'Legacy runbook link')
    ]
  });

  const result = await evaluateClearance('PAY-42', 'acct-clean-1');

  assert.equal(result.cleared, false, 'an unresolvable spec must not be cleared');
  assert.equal(result.verdict, CLEARANCE_INDETERMINATE);
  assert.ok(result.failedSources.includes('confluence:unresolvedLinks'));
  assert.equal(result.partialCoverage, true);
  assert.equal(result.unresolvedConfluenceLinks.length, 1);
  assert.match(result.unresolvedConfluenceLinks[0], /display\/SPACE/);
});

test('a bare space link does not make the clearance indeterminate', async () => {
  setupHappyPath({
    remoteLinks: [
      makeRemoteLink('https://acme.atlassian.net/wiki/spaces/SPACE/pages/101', 'Runbook'),
      makeRemoteLink('https://acme.atlassian.net/wiki/spaces/SPACE', 'The Payments space')
    ]
  });

  const result = await evaluateClearance('PAY-42', 'acct-clean-1');

  assert.equal(result.cleared, true, 'a space link is not a spec and must not block clearance');
  assert.deepEqual(result.unresolvedConfluenceLinks, []);
});

test('evaluateClearance tolerates malformed comment and remote-link payloads', async () => {
  setupHappyPath({ comments: [{}, null, { author: {} }], remoteLinks: [{}, null, { object: {} }] });
  const result = await evaluateClearance('PAY-42', 'acct-clean-1');
  assert.equal(result.cleared, true);
});

// ---------------------------------------------------------------------------
// evaluateTamper
// ---------------------------------------------------------------------------

/**
 * Install a seal whose digest matches the current live state exactly.
 */
function sealCurrentState(issue, pages, remoteLinks, extra = {}) {
  // The link set must agree with the page set, exactly as it does in
  // production — a page only reaches Aegis through a Jira remote link.
  const links = withLinkedPages(remoteLinks, pages);
  const linkedPages = Object.values(pages || {}).map(p => buildPageEvidence({
    id: p.id, title: p.title, version: p.version, body: p.body
  }));
  const linkedPageIds = extractLinkedPageIds(links);

  // Use the SAME helpers the production paths use, so the fixture cannot
  // drift from the engine's expectations.
  const snapshot = buildIssueSnapshot(issue, linkedPages, extractPRLinks(links), linkedPageIds);
  const seal = makeSeal({
    sealedHash: computeHash(snapshot),
    snapshot,
    linkedPageIds,
    ...extra
  });
  kvsStore.set('seal:PAY-42', seal);
  return seal;
}

test('evaluateTamper reports UNSEALED when no seal exists', async () => {
  setupHappyPath();
  const result = await evaluateTamper('PAY-42');
  assert.equal(result.sealed, false);
  assert.equal(result.tampered, false);
  assert.equal(result.status, 'UNSEALED');
});

test('evaluateTamper confirms an unchanged issue is intact (snapshot parity)', async () => {
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks);

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.sealed, true);
  assert.equal(result.tampered, false);
  assert.equal(result.indeterminate, false);
  assert.equal(result.status, 'SEALED');
  assert.equal(result.sealedHash, result.liveHash);
});

test('evaluateTamper detects a Jira summary change and names the field', async () => {
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks);

  const mutated = makeIssue({ fields: { summary: 'Deploy Payment Idempotency Hotfix v2' } });
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: mutated }));

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, true);
  assert.equal(result.status, 'TAMPERED');
  assert.ok(result.diff.some(d => d.includes('"summary"')), result.diff.join(' | '));
  assert.ok(result.diff.some(d => d.includes('Hotfix v2')));
});

test('evaluateTamper detects a Confluence body change and names the page', async () => {
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks);

  const changedPage = makePage({ id: '101', title: 'Runbook', version: 4, body: '<h1>Runbook</h1><p>DIFFERENT</p>' });
  onApi('/wiki/api/v2/pages/', () => response({ json: changedPage }));

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, true);
  assert.ok(result.diff.some(d => d.includes('101')), result.diff.join(' | '));
});

test('evaluateTamper detects a linked PR removal', async () => {
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks);

  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ json: [
    makeRemoteLink('https://acme.atlassian.net/wiki/spaces/SPACE/pages/101', 'Runbook')
  ] }));

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, true);
  assert.ok(result.diff.some(d => /pull request/i.test(d)), result.diff.join(' | '));
});

test('evaluateTamper is INDETERMINATE (not tampered) when the Jira issue cannot be read', async () => {
  // Regression: a transient Jira failure produced an empty snapshot whose
  // hash differed from the seal, so every transient outage raised a FALSE
  // tamper accusation against a compliant issue.
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks);
  onApi('/rest/api/3/issue/PAY-42', () => response({ status: 503, text: 'unavailable' }));

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, false);
  assert.equal(result.indeterminate, true);
  assert.equal(result.status, 'INDETERMINATE');
  assert.ok(result.failedSources.includes('jira:issue'));
  assert.ok(result.diff.some(d => /not a clean result/i.test(d)));
});

test('evaluateTamper is INDETERMINATE when a sealed Confluence page cannot be read', async () => {
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks);
  onApi('/wiki/api/v2/pages/', () => response({ status: 404, text: 'not found' }));

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, false);
  assert.equal(result.indeterminate, true);
  assert.ok(result.failedSources.some(s => s.startsWith('confluence:page')));
});

test('a sealed Confluence specification deleted after sealing is reported as drift', async () => {
  // A deletion is post-approval drift, not an outage. It is only reported
  // as drift when BOTH Confluence APIs agree the page is gone.
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks);

  onApi('/wiki/api/v2/pages/', () => response({ status: 404, text: 'not found' }));
  onApi('/wiki/rest/api/content/', () => response({ status: 404, text: 'not found' }));

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, true, 'a deleted sealed specification is drift');
  assert.equal(result.status, 'TAMPERED');
  assert.ok(
    result.diff.some(d => /no longer exists/i.test(d) && /deleted/i.test(d)),
    `expected a deletion message, got: ${JSON.stringify(result.diff)}`
  );
});

test('a page the v2 endpoint cannot see but v1 still finds is NOT called deleted', async () => {
  // The v1 content API still knows the page, so the v2 read failed for
  // some other reason (endpoint difference, visibility). Accusing the
  // user of deleting the spec on that evidence would be a false
  // accusation.
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks);

  onApi('/wiki/api/v2/pages/', () => response({ status: 404, text: 'not found' }));
  // The v1 history endpoint keeps returning the page — as the default
  // happy-path handler already does.

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, false);
  assert.equal(result.indeterminate, true);
  assert.ok(!result.diff.some(d => /no longer exists/i.test(d)));
});

test('evaluateTamper still reports TAMPERED when a real change coincides with an outage', async () => {
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks);

  // The issue changed AND remote links are unavailable.
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: makeIssue({ fields: { summary: 'Changed' } }) }));
  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ status: 500, text: 'boom' }));

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, true, 'a positive mismatch is still proof of change');
  assert.equal(result.status, 'TAMPERED');
});

test('evaluateTamper compares against the SEALED page set, so removing a remote link is detected', async () => {
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks);

  // Drop every remote link — the Confluence page is now unlinked, but the
  // seal still attests to it.
  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ json: [] }));

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, true);
});

test('evaluateTamper includes the seal metadata in its result', async () => {
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks, { sealedBy: 'acct-approver', sealedAt: '2026-01-01T00:00:00.000Z' });

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.sealedBy, 'acct-approver');
  assert.equal(result.sealedAt, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(result.tamperEvents, []);
});

// ---------------------------------------------------------------------------
// findCleanApprovers
// ---------------------------------------------------------------------------

test('findCleanApprovers excludes every cross-product contributor', async () => {
  setupHappyPath();
  const result = await findCleanApprovers('PAY-42', 5);

  const ids = result.cleanApprovers.map(a => a.accountId);
  assert.ok(ids.includes('acct-clean-1'));
  assert.ok(ids.includes('acct-clean-2'));
  assert.ok(!ids.includes('acct-reporter'), 'the reporter must be excluded');
  assert.ok(!ids.includes('acct-assignee'));
  assert.ok(!ids.includes('acct-creator'));
  assert.ok(!ids.includes('acct-commenter'));
  assert.ok(!ids.includes('acct-spec-editor'));
});

test('findCleanApprovers deduplicates candidates appearing in Jira and Graph', async () => {
  setupHappyPath();
  onApi('aegis_getIssueTeams', () => response({ json: { data: { jira: { issue: { assignee: { teams: { nodes: [{ id: 'team-1' }] } } } } } } }));
  onApi('aegis_getTeamMembers', () => response({ json: { data: { team: { members: { nodes: [
    { member: { accountId: 'acct-clean-1', displayName: 'Nina Neutral' } },
    { member: { accountId: 'acct-clean-2', displayName: 'Aaron Approval' } }
  ] } } } } }));

  const result = await findCleanApprovers('PAY-42', 10);
  const ids = result.cleanApprovers.map(a => a.accountId);
  assert.equal(new Set(ids).size, ids.length, 'no candidate should appear twice');
});

test('findCleanApprovers returns an empty list for a project with no eligible approvers', async () => {
  setupHappyPath();
  onApi('/rest/api/3/user/assignable/search', () => response({ json: [
    { accountId: 'acct-reporter', displayName: 'Rita Reporter' },
    { accountId: 'acct-assignee', displayName: 'Alex Assignee' }
  ] }));

  const result = await findCleanApprovers('PAY-42', 5);
  assert.deepEqual(result.cleanApprovers, []);
  assert.equal(result.partialCoverage, false);
});

test('findCleanApprovers reports INDETERMINATE when the contributor set is incomplete', async () => {
  setupHappyPath();
  onApi('/wiki/rest/api/content/', () => response({ status: 500, text: 'boom' }));

  const result = await findCleanApprovers('PAY-42', 5);
  assert.equal(result.verdict, CLEARANCE_INDETERMINATE);
  assert.equal(result.partialCoverage, true);
});

test('findCleanApprovers honours the maxResults limit and sorts by display name', async () => {
  setupHappyPath();
  const result = await findCleanApprovers('PAY-42', 1);
  assert.equal(result.cleanApprovers.length, 1);
  assert.equal(result.cleanApprovers[0].displayName, 'Aaron Approval');
});

// ---------------------------------------------------------------------------
// evaluateTamper — linked specification set
// ---------------------------------------------------------------------------

test('evaluateTamper detects a Confluence spec that was unlinked after sealing', async () => {
  // Regression: the verifier deliberately re-reads the SEALED page set, so
  // detaching a spec produced no content difference and the digest never
  // moved — the unlink escaped the tamper chain entirely, while removing a
  // linked pull request was correctly detected.
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks);

  // The Confluence link is removed; the PR link stays.
  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ json: [
    makeRemoteLink('https://github.com/acme/pay/pull/42', 'PR #42')
  ] }));

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, true, 'unlinking an approved spec must be detected');
  assert.ok(
    result.diff.some(d => /unlinked/i.test(d) && /101/.test(d)),
    result.diff.join(' | ')
  );
});

test('evaluateTamper detects a Confluence spec that was linked after sealing', async () => {
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks);

  // A second spec is attached after the seal.
  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ json: [
    makeRemoteLink('https://acme.atlassian.net/wiki/spaces/SPACE/pages/101', 'Runbook'),
    makeRemoteLink('https://github.com/acme/pay/pull/42', 'PR #42'),
    makeRemoteLink('https://acme.atlassian.net/wiki/spaces/SPACE/pages/202', 'Late spec')
  ] }));

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, true, 'attaching a new spec after sealing must be detected');
  assert.ok(
    result.diff.some(d => /linked/i.test(d) && /202/.test(d)),
    result.diff.join(' | ')
  );
});

test('evaluateTamper still verifies the SEALED spec after it is unlinked', async () => {
  // The unlink must not also blind the verifier: the approved document is
  // still re-read, so a change made to it is reported too.
  const env = setupHappyPath();
  sealCurrentState(env.issue, env.pages, env.remoteLinks);

  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ json: [] }));
  onApi('/wiki/api/v2/pages/', () => response({ json: makePage({ id: '101', title: 'Runbook', version: 4, body: '<h1>Runbook</h1><p>EDITED</p>' }) }));

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, true);
  assert.ok(result.diff.some(d => /body content changed/i.test(d)), result.diff.join(' | '));
});

test('evaluateTamper reports INDETERMINATE for a seal issued under an older snapshot schema', async () => {
  // A schema migration changes the attested field set, so the old digest can
  // never match. Reporting TAMPERED would be a false accusation; the honest
  // answer is "cannot verify", which drives a re-seal rather than an incident.
  const env = setupHappyPath();
  const seal = sealCurrentState(env.issue, env.pages, env.remoteLinks);
  seal.snapshot.snapshotVersion = '1.0';
  kvsStore.set('seal:PAY-42', seal);

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, false);
  assert.equal(result.indeterminate, true);
  assert.equal(result.status, 'INDETERMINATE');
  assert.ok(result.diff.some(d => /snapshot schema/i.test(d)), result.diff.join(' | '));
});

test('evaluateTamper does not report a schema mismatch when the seal has no snapshot', async () => {
  // A seal written before snapshots existed has no version to compare. It
  // must not be treated as a schema mismatch — it simply cannot be
  // field-verified, and the digest comparison still applies.
  const env = setupHappyPath();
  const seal = sealCurrentState(env.issue, env.pages, env.remoteLinks);
  delete seal.snapshot.snapshotVersion;
  kvsStore.set('seal:PAY-42', seal);

  const result = await evaluateTamper('PAY-42');
  assert.equal(result.tampered, false);
  assert.equal(result.indeterminate, false);
});
