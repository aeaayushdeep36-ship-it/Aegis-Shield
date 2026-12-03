import test from 'node:test';
import assert from 'node:assert/strict';
import { __reset as resetKvs, __store as kvsStore } from './helpers/forge-kvs.mjs';
import { saveSeal, listAllSeals, getAuditStats, computeChainHash, AUDIT_INDEX_CAP } from '../src/core/storage.js';

/**
 * AUDIT REGISTER HASH CHAIN
 * -------------------------
 * The seal register carries a hash chain so that a record altered or
 * removed after it was written becomes visible.
 *
 * The chain is only worth anything if it is SILENT on an untouched
 * register and LOUD on a tampered one. A chain that reports a break for
 * healthy data is worse than no chain at all: the dashboard would warn
 * every tenant that their audit register had been tampered with, and the
 * published SOX ledger would assert an integrity failure that never
 * happened.
 *
 * These tests pin both directions, plus the re-seal case — re-sealing a
 * TAMPERED issue is the documented remediation path, so it must not look
 * like tampering.
 */

/** Seal an issue with a deterministic payload. */
function seal(issueKey, marker = 'a') {
  return saveSeal(issueKey, {
    sealedHash: marker.repeat(64),
    sealedAt: `2026-01-01T00:00:00.000Z`,
    sealedBy: 'acct-approver',
    status: 'SEALED',
    snapshot: { issue: { key: issueKey, summary: `Release ${issueKey}` } }
  });
}

test('an untouched register reports a valid chain', async () => {
  resetKvs();
  await seal('AAA-1', 'a');
  await seal('BBB-2', 'b');
  await seal('CCC-3', 'c');

  const listed = await listAllSeals(50, 0);
  assert.equal(listed.chainValid, true, `chain reported broken at ${listed.chainBrokenAt}`);
  assert.equal(listed.chainBrokenAt, null);

  const stats = await getAuditStats();
  assert.equal(stats.chainValid, true, `chain reported broken at ${stats.chainBrokenAt}`);
});

test('a single-seal register reports a valid chain', async () => {
  resetKvs();
  await seal('AAA-1', 'a');

  const listed = await listAllSeals(50, 0);
  assert.equal(listed.chainValid, true);
});

test('re-sealing an issue does not look like tampering', async () => {
  // Re-sealing is the remediation path for a TAMPERED issue. It must
  // leave the register verifiable.
  resetKvs();
  await seal('AAA-1', 'a');
  await seal('BBB-2', 'b');

  await saveSeal('AAA-1', {
    sealedHash: 'c'.repeat(64),
    sealedAt: '2026-02-01T00:00:00.000Z',
    sealedBy: 'acct-approver-2',
    status: 'SEALED',
    snapshot: { issue: { key: 'AAA-1', summary: 'Release AAA-1 (re-approved)' } },
    tamperEvents: [{ field: 'issue_snapshot', detectedAt: '2026-01-20T00:00:00.000Z' }]
  });

  const listed = await listAllSeals(50, 0);
  assert.equal(listed.chainValid, true, `chain reported broken at ${listed.chainBrokenAt}`);

  // The re-seal must not erase the violation it remediated.
  const record = kvsStore.get('seal:AAA-1');
  assert.equal(record.tamperEvents.length, 1);
  assert.equal(record.sealedHash, 'c'.repeat(64));
});

test('a seal whose content was rewritten after sealing is detected', async () => {
  resetKvs();
  await seal('AAA-1', 'a');
  await seal('BBB-2', 'b');

  // Simulate an attacker (or a bug) rewriting the attested digest
  // directly in storage.
  const tampered = kvsStore.get('seal:BBB-2');
  tampered.sealedHash = 'f'.repeat(64);
  kvsStore.set('seal:BBB-2', tampered);

  const listed = await listAllSeals(50, 0);
  assert.equal(listed.chainValid, false, 'a rewritten seal must break the chain');
  assert.notEqual(listed.chainBrokenAt, null);
});

test('a deleted seal record is detected', async () => {
  resetKvs();
  await seal('AAA-1', 'a');
  await seal('BBB-2', 'b');

  kvsStore.delete('seal:BBB-2');

  const listed = await listAllSeals(50, 0);
  assert.equal(listed.chainValid, false, 'a removed seal must break the chain');
  assert.notEqual(listed.chainBrokenAt, null);
});

test('the chain is reported through both the listing and the statistics', async () => {
  resetKvs();
  await seal('AAA-1', 'a');
  await seal('BBB-2', 'b');

  const tampered = kvsStore.get('seal:BBB-2');
  tampered.sealedHash = 'f'.repeat(64);
  kvsStore.set('seal:BBB-2', tampered);

  const listed = await listAllSeals(50, 0);
  const stats = await getAuditStats();

  assert.equal(listed.chainValid, false);
  assert.equal(stats.chainValid, false);
  assert.equal(stats.chainBrokenAt, listed.chainBrokenAt);
});

// ---------------------------------------------------------------------------
// THE CAPPED INDEX MUST NOT MANUFACTURE A TAMPER FINDING
// ---------------------------------------------------------------------------
//
// The audit index retains only the newest AUDIT_INDEX_CAP entries. Once a
// register grows past that cap, the oldest indexed seal's predecessor has
// aged OUT of the index. Its chain link therefore does not point at genesis
// — because the chain is longer than the window.
//
// Reporting that as "Chain does not start at genesis" would tell every
// large tenant that their audit register had been tampered with, when the
// only thing that happened is that the register grew. That is a false
// accusation of evidence destruction, and it is the exact failure mode
// this module's own documentation warns against.
//
// The register is still fully verifiable in the sense that matters: every
// link WITHIN the retained window is checked, and a genuine alteration
// among those records is still reported.

test('a register past the index cap is reported as truncated, not tampered', async () => {
  resetKvs();

  // Build a register larger than the cap. Each seal is written through
  // the real saveSeal path, so the chain links are the real ones.
  const OVER = AUDIT_INDEX_CAP + 25;
  for (let i = 1; i <= OVER; i++) {
    await seal(`ISS-${i}`, String.fromCharCode(97 + (i % 26)));
  }

  const listed = await listAllSeals(AUDIT_INDEX_CAP + 10, 0);

  assert.equal(
    listed.chainValid, false,
    'a truncated chain cannot be verified back to genesis, so it is not "valid"'
  );
  assert.equal(
    listed.chainIndeterminate, true,
    'a truncated chain is INDETERMINATE — not a tamper finding'
  );
  assert.equal(
    listed.chainTruncated, true,
    'the truncation must be reported as its own condition'
  );
  assert.equal(
    listed.chainBrokenAt, null,
    'no record was broken, so no break position may be attributed'
  );
  assert.match(
    listed.chainReason || '',
    /aged out of the index/i,
    'the reason must name the truncation'
  );
  assert.doesNotMatch(
    listed.chainReason || '',
    /altered after it was written|Missing seal record/i,
    'a truncation must never be worded as an alteration or a deletion'
  );

  // Every retained record was still verified link by link.
  assert.equal(
    listed.chainLength, AUDIT_INDEX_CAP,
    'the whole retained window must be walked, not abandoned at the first seal'
  );
});

test('a genuine alteration inside the retained window is still reported when the register is truncated', async () => {
  resetKvs();

  const OVER = AUDIT_INDEX_CAP + 5;
  for (let i = 1; i <= OVER; i++) {
    await seal(`ISS-${i}`, String.fromCharCode(97 + (i % 26)));
  }

  // Alter a record that is INSIDE the retained window.
  const victim = kvsStore.get('seal:ISS-10');
  victim.sealedHash = 'f'.repeat(64);
  kvsStore.set('seal:ISS-10', victim);

  const listed = await listAllSeals(AUDIT_INDEX_CAP + 10, 0);

  assert.equal(listed.chainValid, false);
  assert.equal(
    listed.chainIndeterminate, false,
    'a real alteration is a break, not an indeterminate result'
  );
  assert.equal(
    listed.chainTruncated, false,
    'a real alteration must not be masked by the truncation flag'
  );
  assert.match(listed.chainReason || '', /modified after it was written/i);
});

test('a register below the cap whose oldest seal does not link to genesis is a genuine break', async () => {
  resetKvs();

  await seal('AAA-1', 'a');
  await seal('BBB-2', 'b');
  await seal('CCC-3', 'c');

  // Rewrite the OLDEST seal's chain link. The register is far below the
  // cap, so nothing can have aged out of the index: this is tampering.
  const oldest = kvsStore.get('seal:AAA-1');
  oldest.chain.prevHash = '9'.repeat(64);
  oldest.chain.hash = computeChainHash({
    seq: oldest.chain.seq,
    prevHash: oldest.chain.prevHash,
    sealedHash: oldest.sealedHash,
    sealedAt: oldest.sealedAt,
    issueKey: 'AAA-1'
  });
  kvsStore.set('seal:AAA-1', oldest);

  const listed = await listAllSeals(50, 0);

  assert.equal(listed.chainValid, false);
  assert.equal(
    listed.chainTruncated, false,
    'below the cap, a non-genesis first seal is tampering, not truncation'
  );
  assert.equal(listed.chainIndeterminate, false);
  assert.match(listed.chainReason || '', /does not start at genesis/i);
});

test('the truncation flag is reported through the statistics as well as the listing', async () => {
  resetKvs();

  const OVER = AUDIT_INDEX_CAP + 3;
  for (let i = 1; i <= OVER; i++) {
    await seal(`ISS-${i}`, String.fromCharCode(97 + (i % 26)));
  }

  const listed = await listAllSeals(AUDIT_INDEX_CAP + 10, 0);
  const stats = await getAuditStats();

  assert.equal(stats.chainTruncated, true);
  assert.equal(stats.chainIndeterminate, true);
  assert.equal(stats.chainValid, false);
  assert.equal(stats.chainBrokenAt, null);
  assert.equal(stats.chainReason, listed.chainReason);
});
