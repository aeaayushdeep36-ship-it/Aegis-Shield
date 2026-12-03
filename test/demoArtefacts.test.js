import test from 'node:test';
import assert from 'node:assert/strict';
import { hasDemoMarker, isDemoIssue, DEMO_MARKER_PATTERN } from '../src/core/demoArtefacts.js';
import { uiResolverHandler } from '../src/resolvers/uiResolver.js';
import { detectTamperDriftAction, exportAuditPacketAction } from '../src/actions/rovoActions.js';
import { __reset as resetApi, __on as onApi, __response as response } from './helpers/forge-api.mjs';
import { __reset as resetKvs, __store as kvsStore } from './helpers/forge-kvs.mjs';
import { makeIssue, makePage, makeComment, makeRemoteLink, withLinkedPages } from './helpers/fixtures.mjs';
import * as vault from '../src/core/storage.js';
import { callResolver } from './helpers/forge-resolver.mjs';

/**
 * DEMO ARTEFACT EXCLUSION
 * -----------------------
 * The 1-click demo seeder creates real Jira issues, real Confluence pages
 * and a fake pull-request link inside the customer's tenant. Once such an
 * issue is approved, a REAL cryptographic seal is written to KVS.
 *
 * If those seals count as audited evidence, the compliance dashboard and
 * the published SOX 404 ledger report a population that includes fabricated
 * change-control records. That is assurance that never existed.
 *
 * These tests lock the exclusion shut.
 */

// ---------------------------------------------------------------------------
// Marker detection
// ---------------------------------------------------------------------------

test('hasDemoMarker recognises the generated demo tag', () => {
  assert.equal(hasDemoMarker('Deploy Payment Idempotency Hotfix [Demo #4821]'), true);
  assert.equal(hasDemoMarker('Deploy Payment Idempotency Hotfix [Aegis Demo #4821]'), true);
  assert.equal(hasDemoMarker('release [demo #a3f9c2]'), true, 'the tag is case-insensitive');
});

test('hasDemoMarker does not flag ordinary release titles', () => {
  assert.equal(hasDemoMarker('Deploy Payment Idempotency Hotfix'), false);
  assert.equal(hasDemoMarker('Upgrade the demo environment'), false);
  assert.equal(hasDemoMarker('Deploy Payment Idempotency Hotfix [Hotfix]'), false);
  assert.equal(hasDemoMarker(''), false);
  assert.equal(hasDemoMarker(null), false);
  assert.equal(hasDemoMarker(undefined), false);
  assert.equal(hasDemoMarker(42), false);
});

test('the demo marker pattern requires a numeric or alphanumeric id', () => {
  // A bare "[Demo]" is a normal word in a title and must not match.
  assert.equal(DEMO_MARKER_PATTERN.test('Release [Demo]'), false);
});

test('isDemoIssue flags an issue whose summary carries the demo tag', async () => {
  resetKvs();
  assert.equal(await isDemoIssue('PAY-42', 'Deploy Hotfix [Demo #4821]'), true);
  assert.equal(await isDemoIssue('PAY-42', 'Deploy Hotfix'), false);
});

test('the demo registry marks an issue as demo even after it is renamed', async (t) => {
  // The registry is the authoritative signal: it survives a rename of the
  // issue, which the summary marker alone cannot defend against.
  if (typeof vault.isDemoArtifact !== 'function') {
    t.skip('storage.isDemoArtifact is not implemented yet');
    return;
  }
  resetKvs();
  await vault.registerDemoArtifact('PAY-42', { pageId: '101' });
  assert.equal(await isDemoIssue('PAY-42', 'Renamed away from any demo wording'), true);
  assert.equal(await isDemoIssue('PAY-99', 'Renamed away from any demo wording'), false);
});

// ---------------------------------------------------------------------------
// The resolver honours the exclusion
// ---------------------------------------------------------------------------

const DEMO_SUMMARY = 'Deploy Payment Idempotency Hotfix [Demo #4821]';

function setupEnv({ issue = makeIssue(), comments = [], remoteLinks, pages = {} } = {}) {
  resetApi();
  resetKvs();

  const links = remoteLinks || withLinkedPages([], pages);

  onApi('/rest/api/3/issue/PAY-42/comment', () => response({ json: { comments } }));
  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ json: links }));
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: issue }));
  onApi('/wiki/api/v2/pages/', ({ url }) => {
    const id = url.match(/pages\/(\d+)/)?.[1];
    const page = pages[id];
    return page ? response({ json: page }) : response({ status: 404, text: 'not found' });
  });
  onApi('/wiki/rest/api/content/', () => response({ json: {
    createdBy: { accountId: 'acct-page-creator' },
    results: [{ contributors: { publishers: { users: [{ accountId: 'acct-spec-editor' }] } } }]
  } }));
  onApi('aegis_getCrossProductContext', () => response({ json: { data: { devOps: { issueWorkspaceAssociations: { nodes: [] } } } } }));
  onApi('aegis_getIssueTeams', () => response({ json: { data: { jira: { issue: { assignee: { teams: { nodes: [] } } } } } } }));
  onApi('aegis_getTeamMembers', () => response({ json: { data: { team: { members: { nodes: [] } } } } }));
  onApi('/rest/api/3/user?', () => response({ json: { displayName: 'Resolved Name', avatarUrls: {} } }));
  onApi('/rest/api/3/project/search', () => response({ json: { values: [{ key: 'PAY', id: '1', name: 'Payments' }] } }));
  onApi('/rest/api/3/user/assignable/search', () => response({ json: [
    { accountId: 'acct-clean-1', displayName: 'Nina Neutral' }
  ] }));
  onApi('/rest/api/3/serverInfo', () => response({ json: { baseUrl: 'https://acme.atlassian.net' } }));
  onApi('/wiki/api/v2/spaces', () => response({ json: { results: [{ id: '77', key: 'SPACE', name: 'Space' }] } }));

  return { issue, comments, links, pages };
}

/** Seal the demo issue as an independent approver would. */
async function sealDemoIssue() {
  const env = setupEnv({
    issue: makeIssue({ fields: { summary: DEMO_SUMMARY } }),
    pages: { '101': makePage({ id: '101' }) },
    remoteLinks: [
      makeRemoteLink('https://acme.atlassian.net/wiki/spaces/SPACE/pages/101', 'Runbook'),
      makeRemoteLink('https://github.com/acme-corp/payment-service/pull/482', 'PR #482')
    ]
  });

  const result = await callResolver(uiResolverHandler, 'approveAndSeal', {
    payload: { issueKey: 'PAY-42' },
    context: { accountId: 'acct-clean-1' }
  });

  return { env, result };
}

test('approveAndSeal persists the demo flag on the seal itself', async () => {
  const { result } = await sealDemoIssue();

  assert.equal(result.status, 'SEALED');
  assert.equal(result.isDemo, true);

  const seal = kvsStore.get('seal:PAY-42');
  assert.ok(seal, 'the seal must still be persisted — demo content is not a prohibition');
  assert.equal(seal.isDemo, true, 'the flag must live on the seal so a rename cannot erase it');
});

test('approveAndSeal says plainly that a demo seal is not assurance', async () => {
  const { result } = await sealDemoIssue();
  assert.match(result.message, /demo/i);
  assert.match(result.message, /excluded from the audited population/i);
});

test('a normal issue is not flagged as demo', async () => {
  setupEnv({ pages: { '101': makePage({ id: '101' }) } });
  const result = await callResolver(uiResolverHandler, 'approveAndSeal', {
    payload: { issueKey: 'PAY-42' },
    context: { accountId: 'acct-clean-1' }
  });

  assert.equal(result.status, 'SEALED');
  assert.equal(result.isDemo, false);
  assert.equal(kvsStore.get('seal:PAY-42').isDemo, false);
});

test('getIssueClearance surfaces the demo flag', async () => {
  await sealDemoIssue();

  const result = await callResolver(uiResolverHandler, 'getIssueClearance', {
    payload: { issueKey: 'PAY-42' },
    context: { accountId: 'acct-clean-1' }
  });

  assert.equal(result.isDemo, true);
});

test('the SOX ledger excludes demo seals from the audited population', async () => {
  await sealDemoIssue();

  const result = await callResolver(uiResolverHandler, 'getSoxLedgerExport', { payload: {}, context: {} });
  const ledger = result.data;

  assert.equal(ledger.executiveSummary.totalPopulationAudited, 0,
    'a demo seal must not be counted as an audited release');
  assert.equal(ledger.populationSampleCensus.length, 0,
    'a demo seal must not appear in the census');
  assert.equal(ledger.executiveSummary.demoSealsExcluded, 1);
  assert.match(ledger.executiveSummary.demoExclusionNote, /excluded from this population/i);
  assert.equal(
    ledger.auditLedgerMetadata.independentAuditConclusion.complianceStatus,
    'NO_POPULATION_AUDITED'
  );
});

test('the SOX ledger discloses the demo exclusion in its limitations', async () => {
  await sealDemoIssue();
  const result = await callResolver(uiResolverHandler, 'getSoxLedgerExport', { payload: {}, context: {} });
  const limitations = result.data.auditLedgerMetadata.independentAuditConclusion.limitations.join(' ');
  assert.match(limitations, /demo/i);
});

test('the dashboard counts exclude demo seals but still list them, badged', async () => {
  await sealDemoIssue();

  const metrics = await callResolver(uiResolverHandler, 'getAuditMetrics', { payload: {}, context: {} });

  assert.equal(metrics.sealedCount, 0, 'the KPI must not count a demo seal');
  assert.equal(metrics.demoExcluded, 1);
  assert.equal(metrics.recentSeals.length, 1, 'the demo seal is still visible');
  assert.equal(metrics.recentSeals[0].isDemo, true);
});

test('the dashboard integrity pass rate is null, not 100%, over a demo-only population', async () => {
  await sealDemoIssue();
  const metrics = await callResolver(uiResolverHandler, 'getAuditMetrics', { payload: {}, context: {} });
  assert.equal(metrics.integrityPassRate, null);
});

// ---------------------------------------------------------------------------
// The Rovo / MCP actions
// ---------------------------------------------------------------------------

test('detect-tamper-drift labels a demo result as demo evidence', async () => {
  await sealDemoIssue();

  const result = await detectTamperDriftAction({ issueKey: 'PAY-42' });

  assert.equal(result.isDemo, true);
  assert.match(result.message, /SANDBOX DEMO/i);
  assert.match(result.message, /excluded from the audited population/i);
});

test('export-audit-packet marks a demo packet in its title', async () => {
  await sealDemoIssue();

  onApi('/wiki/api/v2/pages', () => response({ json: {
    id: '9001',
    _links: { webui: '/spaces/SPACE/pages/9001', base: 'https://acme.atlassian.net' }
  } }));

  const result = await exportAuditPacketAction({ issueKey: 'PAY-42' });

  assert.equal(result.isDemo, true);
  assert.match(result.pageTitle, /SANDBOX DEMO/i);
  assert.match(result.message, /not evidence of a controlled production change/i);
});
