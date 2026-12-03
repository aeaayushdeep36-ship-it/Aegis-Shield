import test from 'node:test';
import assert from 'node:assert/strict';
import {
  verifyClearanceAction,
  detectTamperDriftAction,
  findCleanApproversAction,
  exportAuditPacketAction
} from '../src/actions/rovoActions.js';
import { __reset as resetApi, __on as onApi, __response as response, calls } from './helpers/forge-api.mjs';
import { __reset as resetKvs, __store as kvsStore } from './helpers/forge-kvs.mjs';
import { makeIssue, makePage, makeComment, makeRemoteLink, makeSeal, withLinkedPages } from './helpers/fixtures.mjs';
import { computeHash, buildIssueSnapshot, buildPageEvidence, extractPRLinks } from '../src/core/hasher.js';
import { extractLinkedPageIds } from '../src/core/confluenceLinks.js';

/**
 * The Rovo actions and MCP tools are reachable by an agent and by an
 * external MCP client. Two properties matter most:
 *
 *   1. An incomplete evaluation must never be reported as a clearance.
 *   2. The response must not assert a regulatory opinion the tool has no
 *      standing to give, and must not leak personal data it does not need.
 */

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
    { accountId: 'acct-clean-1', displayName: 'Nina Neutral' },
    { accountId: 'acct-clean-2', displayName: 'Aaron Approval' }
  ] }));
  onApi('/rest/api/3/serverInfo', () => response({ json: { baseUrl: 'https://acme.atlassian.net' } }));
  onApi('/wiki/api/v2/spaces', () => response({ json: { results: [{ id: '77', key: 'SPACE', name: 'Space' }] } }));

  return { issue, comments, links, pages };
}

/** Store a seal whose digest matches the current live state exactly. */
function storeMatchingSeal(issue, pages = {}, remoteLinks = []) {
  const links = withLinkedPages(remoteLinks, pages);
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

// ---------------------------------------------------------------------------
// verify-clearance
// ---------------------------------------------------------------------------

test('verify-clearance grants clearance to an independent approver', async () => {
  setupEnv();
  const result = await verifyClearanceAction(
    { issueKey: 'PAY-42', approverAccountId: 'acct-clean-1' },
    {}
  );

  assert.equal(result.status, 'CLEARED');
  assert.equal(result.cleared, true);
  assert.equal(result.verdict, 'CLEARED');
  assert.deepEqual(result.failedSources, []);
});

test('verify-clearance reports a conflict as a violation', async () => {
  setupEnv({ comments: [makeComment('acct-reporter', 'Rita Reporter')] });
  const result = await verifyClearanceAction(
    { issueKey: 'PAY-42', approverAccountId: 'acct-reporter' },
    {}
  );

  assert.equal(result.status, 'SOD_VIOLATION');
  assert.equal(result.cleared, false);
  assert.equal(result.verdict, 'CONFLICT');
  assert.ok(result.conflictCount > 0);
});

test('verify-clearance never reports an incomplete evaluation as a clearance', async () => {
  setupEnv();
  onApi('/rest/api/3/issue/PAY-42', () => response({ status: 500, text: 'boom' }));

  const result = await verifyClearanceAction(
    { issueKey: 'PAY-42', approverAccountId: 'acct-clean-1' },
    {}
  );

  assert.equal(result.status, 'INDETERMINATE');
  assert.equal(result.cleared, false, 'an incomplete evaluation must not report cleared:true');
  assert.equal(result.verdict, 'INDETERMINATE');
  assert.ok(result.failedSources.length > 0);
  assert.match(result.message, /treat this as NOT cleared/i);
});

test('verify-clearance requires an issue key', async () => {
  setupEnv();
  const result = await verifyClearanceAction({}, {});
  assert.equal(result.status, 'ERROR');
});

test('verify-clearance requires a candidate account id', async () => {
  setupEnv();
  const result = await verifyClearanceAction({ issueKey: 'PAY-42' }, {});
  assert.equal(result.status, 'ERROR');
});

test('verify-clearance does not return personal email addresses', async () => {
  // The action is reachable from an external MCP client. Email addresses
  // are personal data that is not needed to make a control decision.
  setupEnv();
  const result = await verifyClearanceAction(
    { issueKey: 'PAY-42', approverAccountId: 'acct-clean-1' },
    {}
  );

  const serialised = JSON.stringify(result);
  assert.doesNotMatch(serialised, /emailAddress/i);
  assert.doesNotMatch(serialised, /@acme\.test/i);
});

test('verify-clearance does not assert a regulatory compliance opinion', async () => {
  setupEnv();
  const result = await verifyClearanceAction(
    { issueKey: 'PAY-42', approverAccountId: 'acct-clean-1' },
    {}
  );

  assert.doesNotMatch(result.regulatoryBasis.sox404_dualControlObjective, /^COMPLIANT/i);
  assert.match(result.regulatoryBasis.sox404_dualControlObjective, /CONTROL_EFFECTIVE/);
});

test('no regulatory basis value anywhere claims compliance, a signature or enforcement', async () => {
  setupEnv();
  const result = await verifyClearanceAction(
    { issueKey: 'PAY-42', approverAccountId: 'acct-clean-1' },
    {}
  );

  // Every framework key in the payload is checked, because a downstream
  // MCP client reads the STRUCTURE and not the surrounding prose. A
  // "CONTROL_EFFECTIVE" sitting under a framework key is read as a
  // statement about that framework.
  for (const [framework, value] of Object.entries(result.regulatoryBasis)) {
    assert.doesNotMatch(
      value,
      /^COMPLIANT|NON_COMPLIANT/i,
      `${framework} must not state a compliance verdict`
    );
    assert.doesNotMatch(
      value,
      /\b(signed|non-repudiation|immutable|enforced)\b/i,
      `${framework} must not claim a signature, immutability or enforcement: ${value}`
    );
  }
});

test('a clearance result does not present itself as a Part 11 electronic-signature check', async () => {
  setupEnv();
  const result = await verifyClearanceAction(
    { issueKey: 'PAY-42', approverAccountId: 'acct-clean-1' },
    {}
  );

  // The clearance evaluation measures CONTRIBUTOR OVERLAP. Part 11 is
  // about electronic records and electronic signatures, and Aegis Shield
  // produces no signature at all. Reporting a Part 11 control outcome
  // from a contributor-overlap check would let a consumer read it as a
  // signature opinion.
  assert.match(result.regulatoryBasis.fda21cfrPart11, /NOT_ASSESSED/);
  assert.doesNotMatch(result.regulatoryBasis.fda21cfrPart11, /CONTROL_EFFECTIVE/);
});

// ---------------------------------------------------------------------------
// detect-tamper-drift
// ---------------------------------------------------------------------------

test('detect-tamper-drift reports an unsealed issue', async () => {
  setupEnv();
  const result = await detectTamperDriftAction({ issueKey: 'PAY-42' });

  assert.equal(result.status, 'UNSEALED');
  assert.equal(result.sealed, false);
  assert.equal(result.tampered, false);
});

test('detect-tamper-drift reports an intact seal', async () => {
  const env = setupEnv({ pages: { '101': makePage({ id: '101' }) } });
  storeMatchingSeal(env.issue, env.pages, env.links);

  const result = await detectTamperDriftAction({ issueKey: 'PAY-42' });

  assert.equal(result.status, 'INTACT');
  assert.equal(result.tampered, false);
  assert.equal(result.indeterminate, false);
  assert.equal(result.sealedHash, result.liveHash);
});

test('detect-tamper-drift reports drift', async () => {
  const env = setupEnv({ pages: { '101': makePage({ id: '101' }) } });
  storeMatchingSeal(env.issue, env.pages, env.links);

  onApi('/rest/api/3/issue/PAY-42', () => response({ json: makeIssue({ fields: { summary: 'Changed' } }) }));

  const result = await detectTamperDriftAction({ issueKey: 'PAY-42' });
  assert.equal(result.status, 'TAMPERED');
  assert.equal(result.tampered, true);
  assert.ok(result.diffCount > 0);
});

test('detect-tamper-drift never reports an incomplete verification as intact', async () => {
  const env = setupEnv({ pages: { '101': makePage({ id: '101' }) } });
  storeMatchingSeal(env.issue, env.pages, env.links);

  onApi('/wiki/api/v2/pages/', () => response({ status: 503, text: 'unavailable' }));

  const result = await detectTamperDriftAction({ issueKey: 'PAY-42' });

  assert.equal(result.status, 'INDETERMINATE');
  assert.equal(result.tampered, false);
  assert.equal(result.indeterminate, true);
  assert.match(result.message, /NOT been shown to be intact/i);
});

test('detect-tamper-drift requires an issue key', async () => {
  setupEnv();
  const result = await detectTamperDriftAction({});
  assert.equal(result.status, 'ERROR');
});

// ---------------------------------------------------------------------------
// find-clean-approvers
// ---------------------------------------------------------------------------

test('find-clean-approvers lists eligible reviewers', async () => {
  setupEnv({ comments: [makeComment('acct-reporter', 'Rita Reporter')] });
  const result = await findCleanApproversAction({ issueKey: 'PAY-42' });

  assert.equal(result.status, 'FOUND');
  const ids = result.cleanApprovers.map(a => a.accountId);
  assert.ok(ids.includes('acct-clean-1'));
  assert.ok(!ids.includes('acct-reporter'), 'a contributor must never be suggested');
});

test('find-clean-approvers flags suggestions made from an incomplete record', async () => {
  setupEnv();
  onApi('/rest/api/3/issue/PAY-42', () => response({ status: 500, text: 'boom' }));

  const result = await findCleanApproversAction({ issueKey: 'PAY-42' });

  assert.equal(result.status, 'NONE_FOUND_WITH_INCOMPLETE_EVIDENCE');
  assert.equal(result.partialCoverage, true);
  assert.match(result.message, /NOT a finding that the project has no eligible approvers/i);
});

test('find-clean-approvers warns that a listed person may still have contributed', async () => {
  setupEnv({ comments: [makeComment('acct-reporter', 'Rita Reporter')] });
  // Confluence history is unreachable, so the contributor set is incomplete
  // while the project member list is still readable.
  onApi('/wiki/rest/api/content/', () => response({ status: 500, text: 'boom' }));
  onApi('/rest/api/3/issue/PAY-42/remotelink', () => response({ json: [
    makeRemoteLink('https://acme.atlassian.net/wiki/spaces/SPACE/pages/101', 'Runbook')
  ] }));

  const result = await findCleanApproversAction({ issueKey: 'PAY-42' });

  assert.equal(result.status, 'FOUND_WITH_INCOMPLETE_EVIDENCE');
  assert.match(result.message, /may still have contributed/i);
});

test('find-clean-approvers does not return personal email addresses', async () => {
  setupEnv();
  const result = await findCleanApproversAction({ issueKey: 'PAY-42' });

  assert.doesNotMatch(JSON.stringify(result), /emailAddress/i);
});

// ---------------------------------------------------------------------------
// export-audit-packet
// ---------------------------------------------------------------------------

test('export-audit-packet publishes a Confluence page', async () => {
  const env = setupEnv({ pages: { '101': makePage({ id: '101' }) } });
  storeMatchingSeal(env.issue, env.pages, env.links);

  onApi('/wiki/api/v2/pages', () => response({ json: {
    id: '9001',
    _links: { webui: '/spaces/SPACE/pages/9001', base: 'https://acme.atlassian.net' }
  } }));

  const result = await exportAuditPacketAction({ issueKey: 'PAY-42' });

  assert.equal(result.status, 'EXPORTED');
  assert.equal(result.pageId, '9001');
  assert.equal(result.sealStatus, 'SEALED');
  assert.ok(result.pageUrl.includes('acme.atlassian.net'));
});

test('export-audit-packet reports the real seal status, not a fixed one', async () => {
  const env = setupEnv({ pages: { '101': makePage({ id: '101' }) } });
  storeMatchingSeal(env.issue, env.pages, env.links);

  onApi('/wiki/api/v2/pages', () => response({ json: {
    id: '9001',
    _links: { webui: '/spaces/SPACE/pages/9001', base: 'https://acme.atlassian.net' }
  } }));
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: makeIssue({ fields: { summary: 'Changed' } }) }));

  const result = await exportAuditPacketAction({ issueKey: 'PAY-42' });
  assert.equal(result.sealStatus, 'TAMPERED');
});

test('export-audit-packet requires an issue key', async () => {
  setupEnv();
  const result = await exportAuditPacketAction({});
  assert.equal(result.status, 'ERROR');
});

// ---------------------------------------------------------------------------
// The segregation-of-duties verdict in the published packet.
//
// The export runs a clearance evaluation against a PLACEHOLDER candidate
// so it can build the contributor matrix. That evaluation's verdict says
// nothing about any person, so it must never be rendered as an approver's
// independence result. The verdict that applies to the approver is the
// one recorded on the seal at sealing time.
// ---------------------------------------------------------------------------

test('export-audit-packet reports the segregation-of-duties verdict recorded on the seal', async () => {
  const env = setupEnv({ pages: { '101': makePage({ id: '101' }) } });
  storeMatchingSeal(env.issue, env.pages, env.links);

  const seal = kvsStore.get('seal:PAY-42');
  seal.sodVerdict = 'CLEARED';
  seal.sodEvidence = {
    evaluatedAt: '2026-01-01T00:00:00.000Z',
    candidate: 'acct-clean-1',
    verdict: 'CLEARED',
    conflicts: [],
    failedSources: []
  };
  kvsStore.set('seal:PAY-42', seal);

  const read = capturePublishedPage();
  const result = await exportAuditPacketAction({ issueKey: 'PAY-42' });

  assert.equal(result.sodVerdict, 'CLEARED');
  assert.equal(result.sodVerdictSource, 'recorded-on-seal');

  const html = read();
  assert.match(html, /Segregation of Duties Verdict:<\/strong> CLEARED/);
  assert.match(html, /recorded on the seal/i);
  assert.doesNotMatch(html, /proposed approver/i);
});

test('export-audit-packet asserts no clearance when the seal records none', async () => {
  const env = setupEnv({ pages: { '101': makePage({ id: '101' }) } });
  storeMatchingSeal(env.issue, env.pages, env.links);

  const read = capturePublishedPage();
  const result = await exportAuditPacketAction({ issueKey: 'PAY-42' });

  assert.equal(result.sodVerdict, 'INDETERMINATE');
  assert.equal(result.sodVerdictSource, 'not-recorded');

  const html = read();
  assert.match(html, /No segregation-of-duties verdict was recorded on the seal/i);
  assert.doesNotMatch(html, /Segregation of Duties Verdict:<\/strong> CLEARED/);
});

// ---------------------------------------------------------------------------
// The published audit packet — what the report BODY claims
// ---------------------------------------------------------------------------

/**
 * Capture the XHTML body of the Confluence page the audit packet
 * publishes. The body is the artefact an examiner actually reads, so a
 * false assurance there is worse than a false assurance in an API
 * response — it is the one that gets pasted into an audit file.
 */
function capturePublishedPage() {
  let captured = null;
  onApi('/wiki/api/v2/pages', ({ body }) => {
    // The client serialises the request body to JSON, so the storage
    // representation has to be parsed back out.
    try {
      captured = JSON.parse(body)?.body?.value ?? null;
    } catch (_) {
      captured = null;
    }
    return response({ json: {
      id: '9001',
      _links: { webui: '/spaces/SPACE/pages/9001', base: 'https://acme.atlassian.net' }
    } });
  });
  return () => captured;
}

test('the published audit packet states what was measured, not a blanket assurance', async () => {
  const env = setupEnv({ pages: { '101': makePage({ id: '101' }) } });
  storeMatchingSeal(env.issue, env.pages, env.links);

  const read = capturePublishedPage();
  const result = await exportAuditPacketAction({ issueKey: 'PAY-42' });
  assert.equal(result.status, 'EXPORTED');

  const html = read();
  assert.ok(html, 'the page body must be captured');

  // The old template printed these regardless of what was actually
  // measured. Each one is an assertion the app cannot support.
  assert.doesNotMatch(html, /Segregation of Duties enforced/i);
  assert.doesNotMatch(html, /stored immutably/i);
  assert.doesNotMatch(html, /Do not modify manually/i);
  assert.doesNotMatch(html, /Cryptographic tamper detection active on all linked specifications/i);

  // The replacement states the storage limitation explicitly.
  assert.match(html, /not an immutable/i);
  assert.match(html, /not a digitally signed attestation/i);

  // And it derives the findings from the measured state.
  assert.match(html, /Integrity Verdict/);
  assert.match(html, /Segregation of Duties Verdict/);
});

test('the published audit packet reports a TAMPERED verdict when the seal drifted', async () => {
  const env = setupEnv({ pages: { '101': makePage({ id: '101' }) } });
  storeMatchingSeal(env.issue, env.pages, env.links);

  const read = capturePublishedPage();
  onApi('/rest/api/3/issue/PAY-42', () => response({ json: makeIssue({ fields: { summary: 'Changed' } }) }));

  await exportAuditPacketAction({ issueKey: 'PAY-42' });
  const html = read();

  assert.match(html, /TAMPERED/);
  assert.match(html, /seal was voided/i);
});

test('the published audit packet discloses the coverage gaps it hit', async () => {
  const env = setupEnv({ pages: { '101': makePage({ id: '101' }) } });
  storeMatchingSeal(env.issue, env.pages, env.links);

  const read = capturePublishedPage();
  onApi('/wiki/api/v2/pages/', () => response({ status: 503, text: 'unavailable' }));

  await exportAuditPacketAction({ issueKey: 'PAY-42' });
  const html = read();

  // An incomplete evaluation must say so on the page, not merely return
  // an INDETERMINATE code in the API response.
  assert.match(html, /Coverage gaps:/);
  assert.match(html, /INDETERMINATE/);
});

test('the published audit packet does not present a clearance as a signature', async () => {
  const env = setupEnv({ pages: { '101': makePage({ id: '101' }) } });
  storeMatchingSeal(env.issue, env.pages, env.links);

  const read = capturePublishedPage();
  await exportAuditPacketAction({ issueKey: 'PAY-42' });
  const html = read();

  assert.doesNotMatch(html, /digitally signed(?! attestation)/i);

  // The report may mention non-repudiation ONLY to deny it. A positive
  // claim is the overclaim; the disclaimer is the honest form.
  assert.doesNotMatch(
    html,
    /(with|carries|provides|grants|offering)\s+(a\s+)?non-repudiation/i
  );
  assert.match(html, /not a digitally signed attestation/i);
});
