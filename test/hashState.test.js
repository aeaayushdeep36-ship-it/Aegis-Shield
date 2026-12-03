import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveHashState } from '../static/sod-ui/src/lib/hashState.js';

/**
 * The hash comparison card is the most trusted surface in the panel — it
 * is where an auditor looks to see whether the attested state still holds.
 *
 * The rule it must never break: a MATCHING digest is a clean result only
 * when every source could actually be read. When a source is unavailable
 * the verifier falls back to the sealed values for the unreadable parts,
 * so the digests still match while the comparison never covered the whole
 * attested surface.
 */

const SEALED = 'a'.repeat(64);
const LIVE = 'b'.repeat(64);

test('matching digests over a complete read report zero drift', () => {
  const state = deriveHashState({ sealedHash: SEALED, liveHash: SEALED, indeterminate: false });
  assert.equal(state.isMatch, true);
  assert.equal(state.verificationComplete, true);
  assert.equal(state.badge, '0 Drift');
  assert.equal(state.badgeTone, 'success');
  assert.equal(state.liveLabel, 'Matches Seal');
});

test('matching digests over an INCOMPLETE read are never reported as clean', () => {
  // This is the regression: the digests match because the unreadable
  // parts fell back to the sealed values, not because the live state was
  // verified.
  const state = deriveHashState({ sealedHash: SEALED, liveHash: SEALED, indeterminate: true });
  assert.equal(state.isMatch, true);
  assert.equal(state.verificationComplete, false);
  assert.equal(state.badge, 'Not fully verified');
  assert.equal(state.badgeTone, 'indeterminate');
  assert.notEqual(state.liveLabel, 'Matches Seal');
  assert.doesNotMatch(state.badge, /0 Drift/i);
});

test('differing digests are reported as a mismatch', () => {
  const state = deriveHashState({ sealedHash: SEALED, liveHash: LIVE, indeterminate: false });
  assert.equal(state.isTampered, true);
  assert.equal(state.isMatch, false);
  assert.equal(state.badge, 'Hash Mismatch');
  assert.equal(state.badgeTone, 'danger');
  assert.equal(state.liveLabel, 'Modified Post-Seal');
});

test('a mismatch is still reported as a mismatch when the read was incomplete', () => {
  const state = deriveHashState({ sealedHash: SEALED, liveHash: LIVE, indeterminate: true });
  assert.equal(state.isTampered, true);
  assert.equal(state.badge, 'Hash Mismatch');
  assert.equal(state.badgeTone, 'danger');
});

test('an unsealed issue reports no comparison', () => {
  const state = deriveHashState({ sealedHash: null, liveHash: null });
  assert.equal(state.hasSealed, false);
  assert.equal(state.hasLive, false);
  assert.equal(state.isMatch, false);
  assert.equal(state.isTampered, false);
  assert.equal(state.badge, '');
  assert.equal(state.liveLabel, 'Evaluating...');
});

test('a sealed issue with no live hash yet is not a match', () => {
  const state = deriveHashState({ sealedHash: SEALED, liveHash: null });
  assert.equal(state.isMatch, false);
  assert.equal(state.isTampered, false);
  assert.equal(state.badge, '');
});

test('the badge, the label and the colour always agree', () => {
  const cases = [
    { sealedHash: SEALED, liveHash: SEALED, indeterminate: false },
    { sealedHash: SEALED, liveHash: SEALED, indeterminate: true },
    { sealedHash: SEALED, liveHash: LIVE, indeterminate: false }
  ];
  for (const input of cases) {
    const state = deriveHashState(input);
    if (state.badgeTone === 'success') {
      assert.equal(state.liveLabel, 'Matches Seal');
      assert.match(state.panelClass, /emerald/);
    } else if (state.badgeTone === 'danger') {
      assert.equal(state.liveLabel, 'Modified Post-Seal');
      assert.match(state.panelClass, /rose/);
    } else if (state.badgeTone === 'indeterminate') {
      assert.equal(state.liveLabel, 'Incomplete check');
      assert.match(state.panelClass, /indigo/);
    }
  }
});
