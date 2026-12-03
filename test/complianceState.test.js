import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveState } from '../static/sod-ui/src/lib/complianceState.js';

/**
 * The Issue Panel decides what a compliance reviewer is told. These tests
 * pin the rules that keep the UI honest:
 *
 *   - an incomplete evaluation is never reported as a pass
 *   - an incomplete evaluation is never reported as an accusation
 *   - a verified seal is only claimed when the verification was conclusive
 */

// ---------------------------------------------------------------------------
// Clearances
// ---------------------------------------------------------------------------

test('a clear clearance on an unsealed issue allows sealing', () => {
  const state = deriveState({
    clearanceVerdict: 'CLEARED',
    cleared: true,
    sealed: false,
    sealStatus: 'UNSEALED'
  });

  assert.equal(state.status, 'CLEARED');
  assert.equal(state.isCleared, true);
  assert.equal(state.canSeal, true);
  assert.match(state.headline, /cleared/i);
});

test('a genuine conflict blocks sealing and says why', () => {
  const state = deriveState({
    clearanceVerdict: 'CONFLICT',
    cleared: false,
    sealed: false,
    sealStatus: 'SOD_CONFLICT',
    conflicts: [{ accountId: 'acct-1', role: 'Reporter' }]
  });

  assert.equal(state.status, 'SOD_CONFLICT');
  assert.equal(state.isConflict, true);
  assert.equal(state.canSeal, false);
  assert.match(state.detail, /contributed/i);
  assert.match(state.detail, /Reporter/);
});

test('an INDETERMINATE clearance is NOT reported as a conflict', () => {
  // Regression: `cleared === false` used to mean "the user conflicted", so
  // an API outage accused an innocent user of contributing.
  const state = deriveState({
    clearanceVerdict: 'INDETERMINATE',
    cleared: false,
    sealed: false,
    sealStatus: 'INDETERMINATE',
    failedSources: ['jira:comments']
  });

  assert.equal(state.status, 'INDETERMINATE');
  assert.equal(state.isConflict, false, 'an incomplete evaluation is not an accusation');
  assert.equal(state.isIndeterminate, true);
  assert.equal(state.canSeal, false);
  assert.doesNotMatch(state.detail, /you contributed/i);
  assert.match(state.detail, /NOT a finding against anyone/i);
});

test('an INDETERMINATE clearance still surfaces the unavailable sources', () => {
  const state = deriveState({
    clearanceVerdict: 'INDETERMINATE',
    cleared: false,
    failedSources: ['confluence:history:101', 'jira:issue']
  });

  assert.deepEqual(state.failedSources, ['confluence:history:101', 'jira:issue']);
});

// ---------------------------------------------------------------------------
// Seal verification
// ---------------------------------------------------------------------------

test('a sealed and verified issue reports the seal as verified', () => {
  const state = deriveState({
    clearanceVerdict: 'CLEARED',
    cleared: true,
    sealed: true,
    isTampered: false,
    indeterminate: false,
    sealStatus: 'SEALED',
    sealedByName: 'Nina Neutral'
  });

  assert.equal(state.status, 'SEALED');
  assert.equal(state.isSealed, true);
  assert.match(state.detail, /Nina Neutral/);
});

test('an indeterminate seal verification is never reported as verified', () => {
  // Regression: the panel announced "Integrity verified" whenever a
  // re-verification returned `sealed`, without checking `indeterminate`.
  const state = deriveState({
    clearanceVerdict: 'CLEARED',
    cleared: true,
    sealed: true,
    indeterminate: true,
    isTampered: false,
    sealStatus: 'INDETERMINATE',
    failedSources: ['confluence:page:101']
  });

  assert.equal(state.status, 'INDETERMINATE');
  assert.equal(state.isSealed, false, 'a seal that could not be re-verified is not verified');
  assert.equal(state.isTampered, false, 'and it is not tampered either');
  assert.doesNotMatch(state.detail, /matches the SHA-256 seal/i);
});

test('tamper takes precedence over an indeterminate clearance', () => {
  const state = deriveState({
    clearanceVerdict: 'INDETERMINATE',
    cleared: false,
    sealed: true,
    isTampered: true,
    indeterminate: true,
    sealStatus: 'TAMPERED'
  });

  assert.equal(state.status, 'TAMPERED');
  assert.equal(state.isTampered, true);
  assert.equal(state.canSeal, false);
});

test('a tampered issue can be re-sealed only after the state is cleared', () => {
  const blocked = deriveState({
    clearanceVerdict: 'CONFLICT',
    cleared: false,
    sealed: true,
    isTampered: true,
    sealStatus: 'TAMPERED'
  });
  assert.equal(blocked.canSeal, false);

  const allowed = deriveState({
    clearanceVerdict: 'CLEARED',
    cleared: true,
    sealed: true,
    isTampered: true,
    sealStatus: 'TAMPERED'
  });
  assert.equal(allowed.canSeal, true, 'an independent reviewer may re-seal after investigating');
});

// ---------------------------------------------------------------------------
// Robustness
// ---------------------------------------------------------------------------

test('deriveState tolerates a missing payload', () => {
  for (const payload of [null, undefined, {}]) {
    const state = deriveState(payload);
    assert.equal(state.status, 'UNSEALED');
    assert.equal(state.canSeal, false);
    assert.ok(typeof state.headline === 'string' && state.headline.length > 0);
    assert.deepEqual(state.failedSources, []);
  }
});

test('deriveState never throws on a malformed payload', () => {
  const hostile = {
    conflicts: 'not-an-array',
    failedSources: null,
    sealedByName: 42
  };
  assert.doesNotThrow(() => deriveState(hostile));
});
