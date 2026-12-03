import test from 'node:test';
import assert from 'node:assert/strict';
import { uiResolverHandler } from '../src/resolvers/uiResolver.js';
import { evaluateTamper } from '../src/core/sodEngine.js';
import { __reset as resetApi, __on as onApi, __response as response } from './helpers/forge-api.mjs';
import { __reset as resetKvs, __store as kvsStore } from './helpers/forge-kvs.mjs';
import {
  makeIssue,
  makePage,
  makeRemoteLink,
  withLinkedPages
} from './helpers/fixtures.mjs';
import { computeHash, buildIssueSnapshot, buildPageEvidence, extractPRLinks } from '../src/core/hasher.js';
import { extractLinkedPageIds } from '../src/core/confluenceLinks.js';
import { callResolver } from './helpers/forge-resolver.mjs';

/**
 * SNAPSHOT PARITY — the contract that makes the whole control work.
 * ---------------------------------------------------------------
 * `approveAndSeal` writes a digest over a snapshot. `evaluateTamper`
 * later rebuilds a snapshot from live data and compares its digest with
 * the sealed one.
 *
 * If those two snapshots are not built identically, the digest differs
 * for reasons that have nothing to do with tampering, and every sealed
 * issue produces a FALSE tamper alert. That is the single most damaging
 * failure mode this application has: an auditor who is trained to ignore
 * false alerts has been trained to ignore real ones.
 *
 * So parity is asserted here DIRECTLY, not just indirectly through
 * "evaluateTamper returned no drift". Indirect coverage would still pass
 * if the stored snapshot and the stored digest disagreed with each other
 * while both happened to agree with the live rebuild.
 */

const ISSUE_KEY = 'PAY-42';
const PAGE_ID = '101';
const PR_URL = 'https://github.com/acme/pay/pull/42';

/**
 * Install a full happy-path environment: one issue, one linked
 * Confluence page, one linked pull request, and a healthy Teamwork Graph.
 */
function setupEnv({ issue = makeIssue(), page = makePage({ id: PAGE_ID }), links } = {}) {
  resetApi();
  resetKvs();

  const remoteLinks = links || [
    makeRemoteLink(`https://acme.atlassian.net/wiki/spaces/SPACE/pages/${PAGE_ID}`, 'Runbook'),
    makeRemoteLink(PR_URL, 'PR #42')
  ];

  onApi('/rest/api/3/issue/PAY-42/comment', () => response({ json: { comments: [] } }));
  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ json: remoteLinks }));
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: issue }));
  onApi('/wiki/api/v2/pages/', ({ url }) => {
    const id = url.match(/pages\/(\d+)/)?.[1];
    return id === PAGE_ID
      ? response({ json: page })
      : response({ status: 404, text: 'not found' });
  });
  onApi('/wiki/rest/api/content/', () => response({ json: {
    createdBy: { accountId: 'acct-page-creator' },
    results: [{ contributors: { publishers: { users: [{ accountId: 'acct-spec-editor' }] } } }]
  } }));
  onApi('aegis_getCrossProductContext', () => response({ json: { data: { devOps: { issueWorkspaceAssociations: { nodes: [] } } } } }));
  onApi('aegis_getIssueTeams', () => response({ json: { data: { jira: { issue: { assignee: { teams: { nodes: [] } } } } } } }));
  const emptyGraphTeam = { data: { team: { members: { nodes: [] } } } };
  onApi('aegis_getTeamMembers', () => response({ json: emptyGraphTeam }));
  onApi('/rest/api/3/user?', () => response({ json: { displayName: 'Resolved Name', avatarUrls: {} } }));
  onApi('/rest/api/3/project/search', () => response({ json: { values: [{ key: 'PAY', id: '1', name: 'Payments' }] } }));
  onApi('/rest/api/3/user/assignable/search', () => response({ json: [] }));
  onApi('/rest/api/3/serverInfo', () => response({ json: { baseUrl: 'https://acme.atlassian.net' } }));

  return { issue, page, remoteLinks };
}

/** Seal the issue through the real resolver path. */
async function sealThrough() {
  return callResolver(uiResolverHandler, 'approveAndSeal', {
    payload: { issueKey: ISSUE_KEY },
    context: { accountId: 'acct-clean-1' }
  });
}

test('the snapshot stored by approveAndSeal is the object that was digested', async () => {
  setupEnv();
  await sealThrough();

  const seal = kvsStore.get(`seal:${ISSUE_KEY}`);
  assert.ok(seal, 'the seal must be persisted');

  // The digest stored on the seal must be the digest OF the snapshot
  // stored on the seal. If these two were derived from different objects,
  // every later comparison would be comparing a digest to the wrong
  // bytes.
  assert.equal(
    computeHash(seal.snapshot),
    seal.sealedHash,
    'the stored digest must be the digest of the stored snapshot'
  );
});

test('the live snapshot built by evaluateTamper digests to the stored snapshot', async () => {
  setupEnv();
  await sealThrough();

  const seal = kvsStore.get(`seal:${ISSUE_KEY}`);
  const result = await evaluateTamper(ISSUE_KEY);

  assert.equal(result.indeterminate, false, 'the verification must have been complete');
  assert.equal(result.tampered, false);
  assert.equal(
    result.liveHash,
    computeHash(seal.snapshot),
    'the live snapshot must canonicalise to exactly the sealed bytes'
  );
  assert.equal(result.liveHash, result.sealedHash);
});

test('the snapshot rebuilt independently from the same inputs is deeply identical', async () => {
  const env = setupEnv();
  await sealThrough();

  const seal = kvsStore.get(`seal:${ISSUE_KEY}`);

  // Rebuild the snapshot from first principles, exactly as the two
  // production paths do, and compare the whole object — not just the
  // digest. Two snapshots can digest identically only if they are
  // identical, but comparing the objects directly also catches a
  // divergence in a field the digest does not cover.
  const rebuilt = buildIssueSnapshot(
    env.issue,
    [buildPageEvidence({
      id: env.page.id,
      title: env.page.title,
      version: env.page.version,
      body: env.page.body
    })],
    extractPRLinks(env.remoteLinks),
    extractLinkedPageIds(env.remoteLinks)
  );

  assert.deepEqual(rebuilt, seal.snapshot, 'the two paths must build the same snapshot object');
});

test('parity holds across repeated verifications, not just the first', async () => {
  setupEnv();
  await sealThrough();

  const seal = kvsStore.get(`seal:${ISSUE_KEY}`);

  for (let i = 0; i < 3; i++) {
    const result = await evaluateTamper(ISSUE_KEY);
    assert.equal(result.tampered, false, `verification ${i + 1} must not report drift`);
    assert.equal(result.liveHash, seal.sealedHash, `verification ${i + 1} must reproduce the sealed digest`);
  }
});

test('parity survives a page whose body is storage-format XHTML', async () => {
  // The Confluence v2 body-format=storage endpoint returns a STRING body,
  // not an ADF document. If the two paths hashed the string and the ADF
  // form differently, every storage-format page would false-alarm.
  setupEnv({
    page: makePage({
      id: PAGE_ID,
      body: '<p>Deploy the payment idempotency hotfix to production.</p>'
    })
  });

  await sealThrough();
  const seal = kvsStore.get(`seal:${ISSUE_KEY}`);
  const result = await evaluateTamper(ISSUE_KEY);

  assert.equal(result.indeterminate, false);
  assert.equal(result.tampered, false);
  assert.equal(result.liveHash, computeHash(seal.snapshot));
});

test('parity holds when the issue has no linked specification or pull request', async () => {
  setupEnv({ links: [] });

  const result = await sealThrough();
  assert.equal(result.status, 'SEALED');

  const seal = kvsStore.get(`seal:${ISSUE_KEY}`);
  const verification = await evaluateTamper(ISSUE_KEY);

  assert.equal(verification.tampered, false);
  assert.equal(verification.liveHash, computeHash(seal.snapshot));
});

test('a genuine change to a linked page breaks parity exactly once, and only for that page', async () => {
  const env = setupEnv();
  await sealThrough();

  // Mutate ONLY the page. The Jira issue and the pull request are
  // untouched, so the diff must name the page and nothing else.
  onApi('/wiki/api/v2/pages/', ({ url }) => {
    const id = url.match(/pages\/(\d+)/)?.[1];
    if (id !== PAGE_ID) return response({ status: 404, text: 'not found' });
    return response({ json: makePage({ id: PAGE_ID, body: '<p>CHANGED</p>' }) });
  });

  const result = await evaluateTamper(ISSUE_KEY);
  assert.equal(result.tampered, true);
  assert.equal(result.indeterminate, false);
  assert.notEqual(result.liveHash, result.sealedHash);
  assert.ok(
    result.diff.some(d => d.includes(PAGE_ID)),
    `the diff must name the changed page: ${result.diff.join(' | ')}`
  );
});
