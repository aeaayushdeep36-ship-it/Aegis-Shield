import test from 'node:test';
import assert from 'node:assert/strict';
import { __reset as resetKvs, __store as kvsStore, __failKey } from './helpers/forge-kvs.mjs';

import {
  AUDIT_INDEX_CAP,
  MAX_SEAL_BYTES,
  MAX_DOC_WATCH_ENTRIES,
  CHAIN_GENESIS,
  isValidIssueKey,
  isValidPageId,
  computeChainHash,
  saveSeal,
  getSeal,
  updateSealStatus,
  registerDocWatch,
  getWatchingIssues,
  addToAuditIndex,
  registerDemoArtifact,
  isDemoArtifact,
  listDemoArtifacts,
  verifyChain,
  listAllSeals,
  getAuditStats,
  listSealsByChain,
  getLatestSealInChain
} from '../src/core/storage.js';

/**
 * The storage layer is the audit register. Every claim the dashboard, the
 * SOX ledger and the agent make about the population is derived from what
 * these functions return, so the register's own behaviour has to be right
 * before any of those claims can be.
 */

function makeSeal(issueKey, overrides = {}) {
  return {
    sealedHash: `hash-${issueKey}`,
    sealedAt: new Date().toISOString(),
    sealedBy: 'acct-approver',
    status: 'SEALED',
    snapshot: { issue: { key: issueKey, summary: `Summary for ${issueKey}` } },
    contributors: ['acct-contributor'],
    linkedPageIds: [],
    tamperEvents: [],
    ...overrides
  };
}

test.beforeEach(() => {
  resetKvs();
});

// ---------------------------------------------------------------------------
// Key and page-id validation — the KVS key is built by interpolation, so an
// unvalidated issue key would let a caller write to another seal's slot.
// ---------------------------------------------------------------------------

test('only well-formed issue keys are accepted', () => {
  assert.equal(isValidIssueKey('PAY-42'), true);
  assert.equal(isValidIssueKey('ABC-1'), true);
  assert.equal(isValidIssueKey('MY_PROJ-1'), true);
  // Lowercase project keys are accepted: Jira resolves them case
  // insensitively, and rejecting one would make a legitimate issue
  // unreadable. What matters for the KVS key namespace is that no
  // separator, dot or control character can appear.
  assert.equal(isValidIssueKey('pay-42'), true);

  for (const bad of ['', null, undefined, 'PAY42', 'PAY-', '-42', 'PAY 42', 'PAY-42:x', '../etc', 'PAY-42/../../x']) {
    assert.equal(isValidIssueKey(bad), false, `expected ${JSON.stringify(bad)} to be rejected`);
  }
});

test('only numeric page ids are accepted', () => {
  assert.equal(isValidPageId('12345'), true);
  assert.equal(isValidPageId('1'), true);

  for (const bad of ['', null, undefined, '12a', 'abc', '12/3', '../../etc', '-1']) {
    assert.equal(isValidPageId(bad), false, `expected ${JSON.stringify(bad)} to be rejected`);
  }
});

test('an invalid issue key cannot be used to write a seal', async () => {
  await assert.rejects(() => saveSeal('not-a-key', makeSeal('x')));
  await assert.rejects(() => saveSeal('../seal:PAY-1', makeSeal('x')));
});

// ---------------------------------------------------------------------------
// saveSeal / getSeal
// ---------------------------------------------------------------------------

test('a saved seal round-trips', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  const seal = await getSeal('PAY-1');

  assert.equal(seal.issueKey, 'PAY-1');
  assert.equal(seal.sealedHash, 'hash-PAY-1');
  assert.equal(seal.status, 'SEALED');
  assert.equal(seal.sealedBy, 'acct-approver');
});

test('a missing seal reads as null rather than throwing', async () => {
  assert.equal(await getSeal('PAY-404'), null);
});

test('an extra field on the seal payload is persisted verbatim', async () => {
  await saveSeal('PAY-2', makeSeal('PAY-2', { isDemo: true }));
  const seal = await getSeal('PAY-2');
  assert.equal(seal.isDemo, true);
});

test('a seal larger than the size cap is rejected instead of being written', async () => {
  const huge = makeSeal('PAY-3', { snapshot: { blob: 'x'.repeat(MAX_SEAL_BYTES + 1024) } });
  await assert.rejects(() => saveSeal('PAY-3', huge), /too large|exceeds|size/i);
  assert.equal(await getSeal('PAY-3'), null);
});

test('a seal payload that is not an object is rejected', async () => {
  await assert.rejects(() => saveSeal('PAY-4', null));
  await assert.rejects(() => saveSeal('PAY-4', 'a string'));
});

// ---------------------------------------------------------------------------
// updateSealStatus — the tamper event log and the alert debounce stamp
// ---------------------------------------------------------------------------

test('updating the status records the tamper event and stamps the alert time', async () => {
  await saveSeal('PAY-5', makeSeal('PAY-5'));
  await updateSealStatus('PAY-5', 'TAMPERED', { field: 'summary', before: 'a', after: 'b' });

  const seal = await getSeal('PAY-5');
  assert.equal(seal.status, 'TAMPERED');
  assert.equal(seal.tamperEvents.length, 1);
  assert.equal(seal.tamperEvents[0].field, 'summary');
  assert.ok(seal.tamperEvents[0].detectedAt, 'the event must be timestamped');
  assert.ok(seal.lastTamperAlertAt, 'a TAMPERED update must stamp the alert time');
});

test('a CLEARED update does not stamp the alert time', async () => {
  await saveSeal('PAY-6', makeSeal('PAY-6'));
  await updateSealStatus('PAY-6', 'CLEARED');
  const seal = await getSeal('PAY-6');
  assert.equal(seal.status, 'CLEARED');
  assert.equal(seal.lastTamperAlertAt, undefined);
});

test('updating the status of a seal that does not exist is a no-op', async () => {
  await updateSealStatus('PAY-404', 'TAMPERED');
  assert.equal(await getSeal('PAY-404'), null);
});

test('a status update preserves the existing tamper event history', async () => {
  await saveSeal('PAY-7', makeSeal('PAY-7'));
  await updateSealStatus('PAY-7', 'TAMPERED', { field: 'summary' });
  await updateSealStatus('PAY-7', 'TAMPERED', { field: 'description' });
  await updateSealStatus('PAY-7', 'CLEARED');

  const seal = await getSeal('PAY-7');
  assert.equal(seal.tamperEvents.length, 2, 'a later CLEARED must not erase the event log');
});

// ---------------------------------------------------------------------------
// Doc-watch index
// ---------------------------------------------------------------------------

test('a doc-watch registration is deduplicated', async () => {
  await registerDocWatch('101', 'PAY-1');
  await registerDocWatch('101', 'PAY-1');
  await registerDocWatch('101', 'PAY-2');

  const watching = await getWatchingIssues('101');
  assert.deepEqual(watching.slice().sort(), ['PAY-1', 'PAY-2']);
});

test('a doc-watch page with no registrations reads as an empty list', async () => {
  assert.deepEqual(await getWatchingIssues('999'), []);
});

test('the doc-watch list is capped so one page cannot grow without bound', async () => {
  for (let i = 0; i < MAX_DOC_WATCH_ENTRIES + 25; i++) {
    await registerDocWatch('102', `PAY-${1000 + i}`);
  }
  const watching = await getWatchingIssues('102');
  assert.ok(
    watching.length <= MAX_DOC_WATCH_ENTRIES,
    `expected at most ${MAX_DOC_WATCH_ENTRIES} watchers, got ${watching.length}`
  );
});

test('an invalid page id cannot be registered or read', async () => {
  await assert.rejects(() => registerDocWatch('../x', 'PAY-1'));
  assert.deepEqual(await getWatchingIssues('../x'), []);
});

// ---------------------------------------------------------------------------
// Audit index
// ---------------------------------------------------------------------------

test('the audit index does not contain the same issue twice', async () => {
  await addToAuditIndex('PAY-1');
  await addToAuditIndex('PAY-1');
  await addToAuditIndex('PAY-2');

  const index = kvsStore.get('audit-index');
  assert.deepEqual(index.slice().sort(), ['PAY-1', 'PAY-2']);
});

test('the audit index is capped at AUDIT_INDEX_CAP', async () => {
  // Pre-seed the index directly so the cap is exercised without writing
  // a thousand full seal records.
  const seeded = [];
  for (let i = 0; i < AUDIT_INDEX_CAP + 10; i++) {
    seeded.push(`PAY-${10000 + i}`);
  }
  kvsStore.set('audit-index', seeded);

  await addToAuditIndex('PAY-99999');

  const index = kvsStore.get('audit-index');
  assert.equal(index.length, AUDIT_INDEX_CAP);
  assert.ok(index.includes('PAY-99999'), 'the newest entry must be kept');
});

// ---------------------------------------------------------------------------
// Demo-artifact registry
// ---------------------------------------------------------------------------

test('a registered demo artefact is recognised as demo', async () => {
  await registerDemoArtifact('PAY-1', { pageId: '101' });
  assert.equal(await isDemoArtifact('PAY-1'), true);
  assert.equal(await isDemoArtifact('PAY-2'), false);
});

test('registering the same demo artefact twice does not duplicate it', async () => {
  await registerDemoArtifact('PAY-1');
  await registerDemoArtifact('PAY-1');
  const all = await listDemoArtifacts();
  assert.equal(all.length, 1);
  assert.equal(all[0].issueKey, 'PAY-1');
});

test('an invalid issue key cannot be registered as a demo artefact', async () => {
  await assert.rejects(() => registerDemoArtifact('not-a-key'));
  assert.equal(await isDemoArtifact('not-a-key'), false);
});

// ---------------------------------------------------------------------------
// The hash chain
// ---------------------------------------------------------------------------

test('the genesis hash is a zero hash, not an empty string', () => {
  assert.equal(CHAIN_GENESIS, '0'.repeat(64));
  assert.equal(CHAIN_GENESIS.length, 64);
});

test('the chain hash is deterministic for the same inputs', () => {
  const args = { seq: 1, prevHash: CHAIN_GENESIS, sealedHash: 'abc', sealedAt: '2026-01-01T00:00:00.000Z', issueKey: 'PAY-1' };
  assert.equal(computeChainHash(args), computeChainHash({ ...args }));
});

test('the chain hash changes when any covered field changes', () => {
  const base = { seq: 1, prevHash: CHAIN_GENESIS, sealedHash: 'abc', sealedAt: '2026-01-01T00:00:00.000Z', issueKey: 'PAY-1' };
  const baseHash = computeChainHash(base);

  assert.notEqual(computeChainHash({ ...base, seq: 2 }), baseHash);
  assert.notEqual(computeChainHash({ ...base, prevHash: 'f'.repeat(64) }), baseHash);
  assert.notEqual(computeChainHash({ ...base, sealedHash: 'abcd' }), baseHash);
  assert.notEqual(computeChainHash({ ...base, sealedAt: '2026-01-02T00:00:00.000Z' }), baseHash);
  assert.notEqual(computeChainHash({ ...base, issueKey: 'PAY-2' }), baseHash);
});

test('verifyChain accepts a hand-built genesis-linked chain', () => {
  const hash = computeChainHash({
    seq: 1,
    prevHash: CHAIN_GENESIS,
    sealedHash: 'abc',
    sealedAt: '2026-01-01T00:00:00.000Z',
    issueKey: 'PAY-1'
  });
  const result = verifyChain(['PAY-1'], new Map([
    ['PAY-1', { chain: { seq: 1, prevHash: CHAIN_GENESIS, hash }, sealedHash: 'abc', sealedAt: '2026-01-01T00:00:00.000Z', issueKey: 'PAY-1' }]
  ]));

  assert.equal(result.chainValid, true);
  assert.equal(result.chainBrokenAt, null);
});

test('verifyChain reports a modified seal with a reason', () => {
  const seal = {
    chain: { seq: 1, prevHash: CHAIN_GENESIS, hash: 'a'.repeat(64) },
    sealedHash: 'abc',
    sealedAt: '2026-01-01T00:00:00.000Z',
    issueKey: 'PAY-1'
  };
  const result = verifyChain(['PAY-1'], new Map([['PAY-1', seal]]));

  assert.equal(result.chainValid, false);
  assert.equal(result.chainBrokenAt, 1);
  assert.ok(result.chainReason, 'a break must carry a human-readable reason');
});

test('verifyChain reports a missing seal record with a reason', () => {
  const result = verifyChain(['PAY-1'], new Map());
  assert.equal(result.chainValid, false);
  assert.ok(result.chainReason);
});

test('verifyChain reports an empty register as valid', () => {
  const result = verifyChain([], {});
  assert.equal(result.chainValid, true);
  assert.equal(result.chainBrokenAt, null);
});

// ---------------------------------------------------------------------------
// listAllSeals / getAuditStats — the population the ledger is built from
// ---------------------------------------------------------------------------

test('listAllSeals returns the register newest first with a complete census flag', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await addToAuditIndex('PAY-1');
  await saveSeal('PAY-2', makeSeal('PAY-2'));
  await addToAuditIndex('PAY-2');

  const result = await listAllSeals(100, 0);
  assert.equal(result.seals.length, 2);
  assert.equal(result.seals[0].issueKey, 'PAY-2', 'the newest seal must come first');
  assert.equal(result.hasMore, false);
  assert.equal(result.total, 2);
  assert.equal(result.chainValid, true);
});

test('listAllSeals paginates with limit and offset', async () => {
  for (const key of ['PAY-1', 'PAY-2', 'PAY-3']) {
    await saveSeal(key, makeSeal(key));
    await addToAuditIndex(key);
  }

  const first = await listAllSeals(2, 0);
  assert.equal(first.seals.length, 2);
  assert.equal(first.hasMore, true);
  assert.equal(first.offset, 0);

  const second = await listAllSeals(2, 2);
  assert.equal(second.seals.length, 1);
  assert.equal(second.hasMore, false);
  assert.equal(second.offset, 2);
});

test('listAllSeals excludes demo seals from the audited population but counts them', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await addToAuditIndex('PAY-1');
  await saveSeal('PAY-2', makeSeal('PAY-2', { isDemo: true }));
  await addToAuditIndex('PAY-2');

  const withDemo = await listAllSeals(100, 0, { includeDemo: true });
  assert.equal(withDemo.seals.length, 2);

  const withoutDemo = await listAllSeals(100, 0, { includeDemo: false });
  assert.equal(withoutDemo.seals.length, 1);
  assert.equal(withoutDemo.seals[0].issueKey, 'PAY-1');
  assert.ok(withoutDemo.demoCount >= 1, 'the excluded demo count must be reported');
});

test('getAuditStats counts each status in its own population', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1', { status: 'SEALED' }));
  await addToAuditIndex('PAY-1');
  await saveSeal('PAY-2', makeSeal('PAY-2', { status: 'CLEARED' }));
  await addToAuditIndex('PAY-2');
  await saveSeal('PAY-3', makeSeal('PAY-3', { status: 'TAMPERED' }));
  await addToAuditIndex('PAY-3');

  const stats = await getAuditStats();
  assert.equal(stats.totalSealed, 3);
  assert.equal(stats.tampered, 1);
  assert.equal(stats.cleared, 1);
  assert.equal(stats.sealed, 1);
  assert.equal(stats.sealedOrCleared, 2);
});

test('getAuditStats over an empty register reports zero, not a rate', async () => {
  const stats = await getAuditStats();
  assert.equal(stats.totalSealed, 0);
  assert.equal(stats.tampered, 0);
  assert.equal(stats.chainValid, true);
});

test('the audit statistics expose the chain integrity result', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await addToAuditIndex('PAY-1');

  // Rewrite the stored seal so its chain link no longer matches.
  const stored = kvsStore.get('seal:PAY-1');
  stored.sealedHash = 'tampered-hash';
  kvsStore.set('seal:PAY-1', stored);

  const stats = await getAuditStats();
  assert.equal(stats.chainValid, false);
  assert.ok(stats.chainBrokenAt, 'the break position must be reported');
  assert.ok(stats.chainReason, 'the break reason must be reported');
  assert.ok(
    String(stats.chainReason).includes('PAY-1'),
    `the reason must name the broken seal: ${stats.chainReason}`
  );
});

test('listAllSeals reports why the chain is broken', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await addToAuditIndex('PAY-1');

  const stored = kvsStore.get('seal:PAY-1');
  stored.sealedHash = 'tampered-hash';
  kvsStore.set('seal:PAY-1', stored);

  const listed = await listAllSeals(100, 0);
  assert.equal(listed.chainValid, false);
  assert.ok(listed.chainReason, 'the reason must reach the reader, not just the verifier');
  assert.ok(listed.chainBrokenAt, 'the break position must reach the reader');
});

// ---------------------------------------------------------------------------
// The population at scale — the ledger's figures must survive a register
// larger than one page of the dashboard.
// ---------------------------------------------------------------------------

test('the audit statistics stay accurate across more than a hundred seals', async () => {
  // 150 seals: 100 SEALED, 25 CLEARED, 25 TAMPERED.
  const expected = { SEALED: 100, CLEARED: 25, TAMPERED: 25 };
  let counter = 0;

  for (const [status, count] of Object.entries(expected)) {
    for (let i = 0; i < count; i++) {
      const key = `PAY-${counter++}`;
      await saveSeal(key, makeSeal(key, { status }));
      await addToAuditIndex(key);
    }
  }

  const stats = await getAuditStats();
  assert.equal(stats.totalSealed, 150);
  assert.equal(stats.sealed, expected.SEALED);
  assert.equal(stats.cleared, expected.CLEARED);
  assert.equal(stats.tampered, expected.TAMPERED);
  assert.equal(stats.sealedOrCleared, expected.SEALED + expected.CLEARED);
});

test('pagination over a register larger than one page covers every seal exactly once', async () => {
  for (let i = 0; i < 120; i++) {
    const key = `PAY-${1000 + i}`;
    await saveSeal(key, makeSeal(key));
    await addToAuditIndex(key);
  }

  const seen = new Set();
  let offset = 0;
  for (;;) {
    const page = await listAllSeals(50, offset);
    for (const seal of page.seals) seen.add(seal.issueKey);
    if (!page.hasMore) break;
    offset += page.seals.length;
    assert.ok(offset <= 120, 'the offset must not run away');
  }

  assert.equal(seen.size, 120, 'every seal must appear exactly once across the pages');
});

test('a seal deleted from the store is excluded from the population but still breaks the chain', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await addToAuditIndex('PAY-1');
  await saveSeal('PAY-2', makeSeal('PAY-2'));
  await addToAuditIndex('PAY-2');

  // Delete one seal record without touching the index — the shape of a
  // removal that the register itself cannot see.
  kvsStore.delete('seal:PAY-2');

  const stats = await getAuditStats();
  assert.equal(stats.totalSealed, 1, 'the deleted seal is not part of the live population');
  assert.equal(stats.chainValid, false, 'but its removal must be visible');

  const listed = await listAllSeals(100, 0);
  assert.equal(listed.seals.length, 1);
  assert.equal(listed.chainValid, false);
});

test('a missing seal record does not make listAllSeals throw', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await addToAuditIndex('PAY-1');
  kvsStore.set('audit-index', ['PAY-1', 'PAY-MISSING']);

  const listed = await listAllSeals(100, 0);
  assert.equal(listed.seals.length, 1);
  assert.equal(listed.seals[0].issueKey, 'PAY-1');
  assert.equal(listed.chainValid, false);
});

// ---------------------------------------------------------------------------
// Chain-ordered views
// ---------------------------------------------------------------------------

test('listSealsByChain returns the seals oldest first', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await addToAuditIndex('PAY-1');
  await saveSeal('PAY-2', makeSeal('PAY-2'));
  await addToAuditIndex('PAY-2');

  const chronological = await listSealsByChain();
  assert.equal(chronological.length, 2);
  assert.equal(chronological[0].issueKey, 'PAY-1');
  assert.equal(chronological[1].issueKey, 'PAY-2');
});

test('getLatestSealInChain returns the newest seal', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await addToAuditIndex('PAY-1');
  await saveSeal('PAY-2', makeSeal('PAY-2'));
  await addToAuditIndex('PAY-2');

  const latest = await getLatestSealInChain();
  assert.equal(latest.issueKey, 'PAY-2');
});

test('getLatestSealInChain over an empty register is null', async () => {
  assert.equal(await getLatestSealInChain(), null);
});

// ---------------------------------------------------------------------------
// The status history — 21 CFR §11.10(e)
//
// "Record changes shall not obscure previously recorded information."
//
// `status` is mutable: a seal can go SEALED -> TAMPERED -> CLEARED while
// an incident is investigated and remediated. Overwriting the field in
// place destroys the record that it EVER was TAMPERED — which is exactly
// the previously recorded information the regulation protects.
// ---------------------------------------------------------------------------

test('a new seal records the creation of its status history', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));

  const seal = await getSeal('PAY-1');
  assert.ok(Array.isArray(seal.statusHistory), 'the history must be an array');
  assert.equal(seal.statusHistory.length, 1);
  assert.equal(seal.statusHistory[0].from, null, 'there was no status before the seal existed');
  assert.equal(seal.statusHistory[0].to, 'SEALED');
  assert.equal(seal.statusHistory[0].at, seal.sealedAt);
});

test('a status transition appends an entry with the correct from, to and at', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await updateSealStatus('PAY-1', 'TAMPERED', { field: 'summary', before: 'a', after: 'b' });

  const seal = await getSeal('PAY-1');
  assert.equal(seal.statusHistory.length, 2);

  const transition = seal.statusHistory[1];
  assert.equal(transition.from, 'SEALED', 'the transition must record the status it replaced');
  assert.equal(transition.to, 'TAMPERED');
  assert.ok(transition.at, 'the transition must be timestamped');
  assert.equal(transition.detail?.field, 'summary', 'the tamper detail rides along with the transition');
});

test('two status transitions produce two entries in order', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await updateSealStatus('PAY-1', 'TAMPERED', { field: 'summary' });
  await updateSealStatus('PAY-1', 'CLEARED');

  const seal = await getSeal('PAY-1');
  assert.equal(seal.statusHistory.length, 3, 'the creation plus two transitions');
  assert.deepEqual(
    seal.statusHistory.map((entry) => [entry.from, entry.to]),
    [[null, 'SEALED'], ['SEALED', 'TAMPERED'], ['TAMPERED', 'CLEARED']],
    'the history must record the whole sequence, in order, without obscuring the intermediate state'
  );
});

test('a status change does not break the chain', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await saveSeal('PAY-2', makeSeal('PAY-2'));

  await updateSealStatus('PAY-1', 'TAMPERED', { field: 'summary' });

  const listed = await listAllSeals(50, 0);
  assert.equal(listed.chainValid, true, `the chain broke at ${listed.chainBrokenAt}: ${listed.chainReason}`);
  assert.equal(listed.chainBrokenAt, null);

  const stats = await getAuditStats();
  assert.equal(stats.chainValid, true, 'the chain must survive a legitimate status change');
  assert.equal(stats.tampered, 1, 'the new status is still counted');
});

// ---------------------------------------------------------------------------
// The three-state chain
//
// A transient KVS read failure is an INFRASTRUCTURE event. Reporting it
// as a missing seal accuses the tenant of deleting an audit record when
// the truth is that the storage backend briefly failed. A register that
// cries wolf about deletions loses its credibility exactly when it is
// needed, so the two cases must stay distinguishable.
// ---------------------------------------------------------------------------

test('a KVS read failure is reported as indeterminate, not as a deletion', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await saveSeal('PAY-2', makeSeal('PAY-2'));

  // The record exists and is intact — the STORE is what fails.
  __failKey('seal:PAY-1');

  const stats = await getAuditStats();
  assert.equal(stats.chainIndeterminate, true, 'the chain could not be verified');
  assert.ok(stats.chainReason, 'the reason must name the seal that could not be read');
  assert.ok(stats.chainReason.includes('PAY-1'), `the reason must name the seal: ${stats.chainReason}`);

  const reason = String(stats.chainReason).toLowerCase();
  assert.ok(!reason.includes('missing'), `an outage must not read as a deletion: ${stats.chainReason}`);
  assert.ok(!reason.includes('deleted'), `an outage must not read as a deletion: ${stats.chainReason}`);
  assert.ok(!reason.includes('removed'), `an outage must not read as a deletion: ${stats.chainReason}`);

  // No sequence position can be attributed to an unverifiable chain.
  assert.equal(stats.chainBrokenAt, null);
});

test('a genuinely deleted seal is distinguishable from an unreadable one', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await saveSeal('PAY-2', makeSeal('PAY-2'));

  // The record is genuinely gone: the read succeeds and the key is absent.
  kvsStore.delete('seal:PAY-2');

  const stats = await getAuditStats();
  assert.equal(stats.chainIndeterminate, false, 'a deletion is a definite finding, not an indeterminate one');
  assert.equal(stats.chainValid, false);
  assert.ok(
    String(stats.chainReason).includes('Missing seal record'),
    `a deletion must keep its existing wording: ${stats.chainReason}`
  );
  assert.equal(stats.unreadableCount, 0, 'a deletion is not an unreadable record');
});

test('the chain state distinguishes an unreadable record from a deleted one', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await saveSeal('PAY-2', makeSeal('PAY-2'));

  __failKey('seal:PAY-1');
  const unreadable = await getAuditStats();
  __failKey(null);

  kvsStore.delete('seal:PAY-2');
  const deleted = await getAuditStats();

  assert.equal(unreadable.chainIndeterminate, true);
  assert.equal(deleted.chainIndeterminate, false);
  assert.notEqual(unreadable.chainReason, deleted.chainReason);
});

test('an unreadable record is excluded from the population but disclosed', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  await saveSeal('PAY-2', makeSeal('PAY-2'));

  __failKey('seal:PAY-1');

  const stats = await getAuditStats();
  assert.equal(stats.unreadableCount, 1, 'the unreadable record must be disclosed, not silently dropped');
  assert.equal(stats.totalSealed, 1, 'an unreadable record cannot be counted in the tallies');

  const listed = await listAllSeals(100, 0);
  assert.equal(listed.unreadableCount, 1);
  assert.equal(listed.seals.length, 1);
});

test('pagination still returns a full page when one entry in the middle is unreadable', async () => {
  for (let i = 0; i < 5; i++) {
    const key = `PAY-${2000 + i}`;
    await saveSeal(key, makeSeal(key));
  }

  // PAY-2002 sits in the middle of the register.
  __failKey('seal:PAY-2002');

  const first = await listAllSeals(2, 0);
  assert.equal(first.seals.length, 2, 'a page must not come back short because one record is unreadable');
  assert.equal(first.hasMore, true);
  assert.equal(first.unreadableCount, 1);

  const second = await listAllSeals(2, 2);
  assert.equal(second.seals.length, 2, 'the next page must still be full');
  assert.equal(second.hasMore, false);

  const seen = new Set([...first.seals, ...second.seals].map((seal) => seal.issueKey));
  assert.equal(seen.size, 4, 'every readable seal must appear exactly once across the pages');
});

// ---------------------------------------------------------------------------
// Corrupt records
//
// A record that exists and is readable but is not a seal record (a
// string, a number, an array) cannot be rendered, counted, or compared.
// It must not take down the dashboard, and it must not be laundered.
// ---------------------------------------------------------------------------

test('a corrupt record does not take down the population reader', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  kvsStore.set('seal:PAY-1', 'CORRUPT-NOT-AN-OBJECT');

  const listed = await listAllSeals(100, 0);
  assert.equal(listed.seals.length, 0, 'a corrupt record cannot be displayed');
  assert.equal(listed.corruptCount, 1, 'the corruption must be disclosed');
  assert.equal(listed.chainValid, false, 'a corrupt record breaks the chain');
  assert.ok(listed.chainReason, 'the break must carry a reason');
});

test('a corrupt record is not counted as a sealed record', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  kvsStore.set('seal:PAY-1', 'CORRUPT-NOT-AN-OBJECT');

  const stats = await getAuditStats();
  assert.equal(stats.totalSealed, 0, 'a corrupt record is not a sealed record');
  assert.equal(stats.corruptCount, 1);
  assert.equal(stats.chainValid, false);
});

test('a corrupt record is not laundered by a status update', async () => {
  await saveSeal('PAY-1', makeSeal('PAY-1'));
  kvsStore.set('seal:PAY-1', 'CORRUPT-NOT-AN-OBJECT');

  await updateSealStatus('PAY-1', 'TAMPERED', { field: 'summary' });

  assert.equal(
    kvsStore.get('seal:PAY-1'),
    'CORRUPT-NOT-AN-OBJECT',
    'the corrupt record must be left exactly as found, for investigation'
  );
});
