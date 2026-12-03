/**
 * complianceState.js — Derives the Aegis Shield panel state from a resolver
 * payload.
 *
 * This lives in `lib/` (rather than inside the JSX component) for two
 * reasons:
 *
 *   1. It is PURE, so it can be unit-tested directly with `node --test`
 *      without a browser, a bundler or a React renderer.
 *   2. The banner, the action button, the proof timeline and the export
 *      copy must never disagree about what state an issue is in. One
 *      function, one answer.
 *
 * THREE-STATE HONESTY
 * -------------------
 * The backend distinguishes three outcomes that a boolean `cleared` flag
 * collapses into two:
 *
 *   CLEARED        — the acting user contributed nothing, and every source
 *                    was successfully read.
 *   CONFLICT       — the acting user demonstrably contributed.
 *   INDETERMINATE  — some source could not be read, so independence cannot
 *                    be asserted either way.
 *
 * Treating `cleared === false` as "the user conflicted" made an API outage
 * display as "Self-Approval Blocked: You contributed to this change" — a
 * false accusation against a user who had done nothing wrong. It also
 * reported "Integrity verified" whenever a re-verification returned
 * `sealed`, without checking `indeterminate`, so a verification that could
 * not read its sources was announced as a pass.
 *
 * Both are corrected here: the verdict string drives the copy, and an
 * inconclusive check is always shown as inconclusive.
 */

/**
 * deriveState(data)
 *
 * Maps a resolver payload onto the state the UI renders.
 *
 * @param {object|null|undefined} data
 * @returns {{
 *   status: string,
 *   isTampered: boolean,
 *   isIndeterminate: boolean,
 *   isConflict: boolean,
 *   isSealed: boolean,
 *   isCleared: boolean,
 *   canSeal: boolean,
 *   headline: string,
 *   detail: string,
 *   failedSources: string[]
 * }}
 */
export function deriveState(data) {
  const sealStatus = data?.sealStatus || 'UNSEALED';
  const clearanceVerdict = data?.clearanceVerdict || null;

  const isTampered = Boolean(data?.isTampered) || sealStatus === 'TAMPERED';

  // Either half of the evaluation being inconclusive makes the WHOLE panel
  // inconclusive. A clear contributor set cannot make an unreadable seal
  // trustworthy, and a matching hash cannot make an unreadable contributor
  // set trustworthy.
  const isIndeterminate =
    Boolean(data?.indeterminate) ||
    sealStatus === 'INDETERMINATE' ||
    clearanceVerdict === 'INDETERMINATE';

  const isConflict = clearanceVerdict === 'CONFLICT' || sealStatus === 'SOD_CONFLICT';
  const isSealed = Boolean(data?.sealed) && !isTampered && !isIndeterminate;
  const isCleared = clearanceVerdict === 'CLEARED';

  // Sealing requires a COMPLETE clearance evaluation. The backend enforces
  // this too; the button is disabled so the user is not invited into an
  // error message.
  //
  // A TAMPERED issue remains sealable ON PURPOSE: re-sealing after an
  // investigation is the documented remediation path, and the backend
  // requires a fresh, independent approval over the current state. The
  // prior tamper events are carried forward, so the violation stays in the
  // audit record rather than disappearing when it is re-approved.
  const canSeal = isCleared;

  const failedSources = data?.failedSources || [];

  if (isTampered) {
    return {
      status: 'TAMPERED',
      isTampered,
      isIndeterminate,
      isConflict,
      isSealed,
      isCleared,
      canSeal,
      headline: 'Drift detected after approval',
      detail:
        'The live Jira or Confluence state no longer matches the sealed snapshot. ' +
        'The seal has been voided — an independent reviewer must investigate and re-seal before release.',
      failedSources
    };
  }

  if (isIndeterminate) {
    return {
      status: 'INDETERMINATE',
      isTampered,
      isIndeterminate,
      isConflict,
      isSealed,
      isCleared,
      canSeal,
      headline: 'Could not complete the verification',
      detail:
        'Aegis Shield could not read every source it needs, so it cannot confirm that this issue is ' +
        'intact or that the approver is independent. This is NOT a finding against anyone — it is a ' +
        'coverage gap. Retry once the sources are reachable.',
      failedSources
    };
  }

  if (isConflict) {
    const roles = (data?.conflicts || []).map(c => c.role).filter(Boolean);
    return {
      status: 'SOD_CONFLICT',
      isTampered,
      isIndeterminate,
      isConflict,
      isSealed,
      isCleared,
      canSeal,
      headline: 'Self-approval blocked',
      detail:
        `You contributed to this change${roles.length ? ` (${roles.join(', ')})` : ''}, so you cannot be ` +
        'the independent approver. Ask a teammate with no contribution to this issue to approve it.',
      failedSources
    };
  }

  if (isSealed) {
    return {
      status: 'SEALED',
      isTampered,
      isIndeterminate,
      isConflict,
      isSealed,
      isCleared,
      canSeal,
      headline: 'Seal verified',
      detail:
        `The live state matches the SHA-256 seal applied by ${data?.sealedByName || 'an independent approver'}. ` +
        'Drift detection is event-driven: Aegis Shield re-checks this issue and its linked specifications ' +
        'whenever an update event arrives. It is not continuous polling and not instantaneous.',
      failedSources
    };
  }

  if (isCleared) {
    return {
      status: 'CLEARED',
      isTampered,
      isIndeterminate,
      isConflict,
      isSealed,
      isCleared,
      canSeal,
      headline: 'Independent reviewer cleared',
      detail:
        'No contributor conflicts were found and every source was read. This issue is ready for the ' +
        'cryptographic seal to be applied.',
      failedSources
    };
  }

  return {
    status: 'UNSEALED',
    isTampered,
    isIndeterminate,
    isConflict,
    isSealed,
    isCleared,
    canSeal: false,
    headline: 'No seal applied',
    detail:
      'An independent reviewer must approve this release to lock a SHA-256 snapshot across Jira and Confluence.',
    failedSources
  };
}
