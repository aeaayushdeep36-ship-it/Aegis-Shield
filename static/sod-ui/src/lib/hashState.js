/**
 * hashState.js — Derives the SHA-256 comparison state shown by the
 * HashCompareCard.
 *
 * WHY THIS IS SEPARATED
 * ---------------------
 * The rule that matters here is subtle and easy to get wrong: a MATCHING
 * digest is only a clean result when every source could actually be read.
 *
 * When a source is unavailable, the verifier falls back to the sealed
 * values for the unreadable parts so the live snapshot does not spuriously
 * differ. The digests therefore still match — but the comparison never
 * covered the whole attested surface. The previous card reported "0 Drift"
 * and "Matches Seal" in that situation, which is a clean verification
 * claim the system never actually made.
 *
 * Keeping the rule pure and here means it can be unit-tested directly
 * with `node --test`, without a browser or a React renderer.
 */

/**
 * deriveHashState(data)
 *
 * @param {object|null|undefined} data
 * @param {string|null} [data.sealedHash]
 * @param {string|null} [data.liveHash]
 * @param {boolean} [data.indeterminate]
 * @returns {{
 *   hasSealed: boolean,
 *   hasLive: boolean,
 *   isMatch: boolean,
 *   isTampered: boolean,
 *   verificationComplete: boolean,
 *   badge: string,
 *   badgeTone: 'success'|'danger'|'indeterminate'|'neutral',
 *   liveLabel: string,
 *   panelClass: string,
 *   labelClass: string
 * }}
 */
export function deriveHashState(data) {
  const sealedHash = data?.sealedHash || null;
  const liveHash = data?.liveHash || null;
  const indeterminate = data?.indeterminate === true;

  const hasSealed = Boolean(sealedHash);
  const hasLive = Boolean(liveHash);
  const isMatch = hasSealed && hasLive && sealedHash === liveHash;
  const isTampered = hasSealed && hasLive && sealedHash !== liveHash;

  // The whole point: an incomplete read cannot produce a clean verdict.
  const verificationComplete = !indeterminate;

  let badge = '';
  let badgeTone = 'neutral';
  if (isMatch && verificationComplete) {
    badge = '0 Drift';
    badgeTone = 'success';
  } else if (isMatch && !verificationComplete) {
    badge = 'Not fully verified';
    badgeTone = 'indeterminate';
  } else if (isTampered) {
    badge = 'Hash Mismatch';
    badgeTone = 'danger';
  }

  let liveLabel = 'Evaluating...';
  let labelClass = 'text-slate-500';
  let panelClass = 'bg-slate-50 border-slate-200 text-slate-700';

  if (isTampered) {
    liveLabel = 'Modified Post-Seal';
    labelClass = 'text-rose-700';
    panelClass = 'bg-rose-50 border-rose-300 text-rose-900 font-semibold';
  } else if (isMatch && !verificationComplete) {
    liveLabel = 'Incomplete check';
    labelClass = 'text-indigo-700';
    panelClass = 'bg-indigo-50/50 border-indigo-200 text-indigo-900';
  } else if (isMatch) {
    liveLabel = 'Matches Seal';
    labelClass = 'text-emerald-700';
    panelClass = 'bg-emerald-50/50 border-emerald-200 text-emerald-900';
  }

  return {
    hasSealed,
    hasLive,
    isMatch,
    isTampered,
    verificationComplete,
    badge,
    badgeTone,
    liveLabel,
    panelClass,
    labelClass
  };
}
