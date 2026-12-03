import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, OctagonAlert, CircleCheckBig, CircleHelp, FileCode } from 'lucide-react';
import { copyTextToClipboard, selectElementText } from '../lib/browser';
import { formatDateTime } from '../lib/format';
import { deriveHashState } from '../lib/hashState';

/**
 * HashCompareCard — side-by-side sealed vs. live SHA-256 comparison.
 *
 * Copy behaviour notes:
 *   - Forge Custom UI runs in a sandboxed iframe where `navigator.clipboard`
 *     is frequently unavailable or blocked, so `copyTextToClipboard()` keeps a
 *     `document.execCommand('copy')` fallback.
 *   - On success a visible "Copied ✓" confirmation is shown for ~2 seconds and
 *     the change is announced through a polite live region.
 *   - On failure the digest is selected automatically and a "Select all"
 *     button is offered so the user can copy it manually.
 */
export default function HashCompareCard({ sealedHash, liveHash, diff = [], sealedAt, indeterminate = false }) {
  // `copyState` tracks the last copy interaction: which hash was touched,
  // whether it succeeded, and the message that is announced to screen readers.
  const [copyState, setCopyState] = useState({ key: null, status: 'idle', message: '' });

  const resetTimerRef = useRef(null);
  const mountedRef = useRef(true);
  const sealedHashRef = useRef(null);
  const liveHashRef = useRef(null);

  // Clear the "Copied ✓" timer on unmount so no state update happens after the
  // component is gone (React 18 would otherwise warn about that in StrictMode).
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };
  }, []);

  // The comparison rules live in `lib/hashState.js` so they can be unit
  // tested directly and so the badge, the label and the colour can never
  // disagree with each other.
  const {
    isMatch,
    isTampered,
    verificationComplete,
    badge,
    badgeTone,
    liveLabel,
    panelClass,
    labelClass
  } = deriveHashState({ sealedHash, liveHash, indeterminate });

  /**
   * scheduleReset()
   * Reverts the copy feedback to the idle state after ~2 seconds.
   */
  const scheduleReset = () => {
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    resetTimerRef.current = setTimeout(() => {
      if (!mountedRef.current) return;
      setCopyState({ key: null, status: 'idle', message: '' });
      resetTimerRef.current = null;
    }, 2000);
  };

  /**
   * handleCopy(text, key)
   * Copies the digest and updates the visible + announced feedback.
   */
  const handleCopy = async (text, key) => {
    if (!text) return;
    const result = await copyTextToClipboard(text);
    if (!mountedRef.current) return;

    if (result.ok) {
      setCopyState({
        key,
        status: 'copied',
        message: key === 'sealed' ? 'Sealed hash copied to the clipboard.' : 'Live hash copied to the clipboard.'
      });
      scheduleReset();
      return;
    }

    // Recovery path: select the digest so the user can copy it with the
    // keyboard and show a visible explanation of what went wrong.
    const target = key === 'sealed' ? sealedHashRef.current : liveHashRef.current;
    selectElementText(target);
    setCopyState({
      key,
      status: 'error',
      message: `Copy failed: ${result.error} The digest has been selected — press Control+C (Command+C on macOS) to copy it manually.`
    });
  };

  /**
   * handleManualSelect(key)
   * Manual "Select all" affordance shown when programmatic copying failed.
   */
  const handleManualSelect = (key) => {
    const target = key === 'sealed' ? sealedHashRef.current : liveHashRef.current;
    selectElementText(target);
  };

  // Nothing to compare yet — the parent renders the dedicated "no seal" state.
  if (!sealedHash && !liveHash) return null;

  /**
   * renderCopyFeedback(key)
   * Small inline feedback block for one of the two digest rows.
   */
  const renderCopyFeedback = (key) => {
    if (copyState.key !== key || copyState.status === 'idle') return null;

    if (copyState.status === 'copied') {
      return (
        <p className="mt-1 text-[10px] font-semibold text-emerald-700 flex items-center gap-1">
          <Check className="w-3 h-3 shrink-0" aria-hidden="true" />
          Copied ✓ to clipboard
        </p>
      );
    }

    return (
      <p className="mt-1 text-[10px] font-medium text-rose-700 flex flex-wrap items-center gap-1">
        <OctagonAlert className="w-3 h-3 shrink-0" aria-hidden="true" />
        Copy blocked by the browser sandbox.
        <button
          type="button"
          onClick={() => handleManualSelect(key)}
          className="underline font-bold cursor-pointer"
        >
          Select all
        </button>
        and press Ctrl+C / Cmd+C.
      </p>
    );
  };

  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
      <div className="px-3 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <FileCode className="w-3.5 h-3.5 text-slate-600 shrink-0" aria-hidden="true" />
          <span className="font-semibold text-slate-800 text-[11px] tracking-wide uppercase truncate">
            SHA-256 Verification
          </span>
        </div>
        {badge && (
          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0 ${
            badgeTone === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
              : badgeTone === 'danger'
                ? 'bg-rose-50 text-rose-800 border-rose-300'
                : 'bg-indigo-50 text-indigo-800 border-indigo-300'
          }`}>
            {badgeTone === 'success' && <CircleCheckBig className="w-3 h-3" aria-hidden="true" />}
            {badgeTone === 'indeterminate' && <CircleHelp className="w-3 h-3" aria-hidden="true" />}
            {badgeTone === 'danger' && <OctagonAlert className="w-3 h-3" aria-hidden="true" />}
            {badge}
          </span>
        )}
      </div>

      <div className="p-3 space-y-2.5">
        {/* Sealed Reference */}
        <div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 mb-1">
            <span className="font-semibold text-slate-800 min-w-0">Sealed Hash (RFC 8785 subset)</span>
            {sealedAt && (
              <span className="text-[10px] text-slate-500 whitespace-nowrap shrink-0">
                {formatDateTime(sealedAt)}
              </span>
            )}
          </div>
          <div className="flex items-start gap-1.5 bg-slate-50 border border-slate-200 rounded px-2 py-1.5 font-mono text-[11px] text-slate-700">
            <span ref={sealedHashRef} className="aegis-hash flex-1 select-all">
              {sealedHash || 'No seal recorded'}
            </span>
            {sealedHash && (
              <button
                type="button"
                onClick={() => handleCopy(sealedHash, 'sealed')}
                className="text-slate-500 hover:text-slate-800 transition shrink-0 mt-0.5 p-0.5 rounded"
                title="Copy sealed SHA-256 hash"
                aria-label="Copy sealed SHA-256 hash"
              >
                {copyState.key === 'sealed' && copyState.status === 'copied'
                  ? <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                  : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
              </button>
            )}
          </div>
          {renderCopyFeedback('sealed')}
        </div>

        {/* Live Hash */}
        <div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 mb-1">
            <span className="font-semibold text-slate-800 min-w-0">Live Hash (Current)</span>
            <span className={`text-[10px] font-semibold whitespace-nowrap shrink-0 ${labelClass}`}>
              {liveLabel}
            </span>
          </div>
          <div className={`flex items-start gap-1.5 border rounded px-2 py-1.5 font-mono text-[11px] ${panelClass}`}>
            <span ref={liveHashRef} className="aegis-hash flex-1 select-all">
              {liveHash || 'Computing live snapshot...'}
            </span>
            {liveHash && (
              <button
                type="button"
                onClick={() => handleCopy(liveHash, 'live')}
                className="text-slate-500 hover:text-slate-800 transition shrink-0 mt-0.5 p-0.5 rounded"
                title="Copy live SHA-256 hash"
                aria-label="Copy live SHA-256 hash"
              >
                {copyState.key === 'live' && copyState.status === 'copied'
                  ? <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                  : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
              </button>
            )}
          </div>
          {renderCopyFeedback('live')}
        </div>

        {/* Drift Diff Details if Tampered */}
        {diff && diff.length > 0 && (
          <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-md">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-800 mb-1">
              <OctagonAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Post-Approval Changes Detected:
            </div>
            <ul className="list-disc list-inside space-y-1 text-[11px] text-rose-800">
              {diff.map((item, idx) => (
                <li key={`${idx}-${item}`} className="aegis-wrap-anywhere font-mono text-[10px] leading-relaxed">
                  {item}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Live region: announces copy success/failure to screen readers. */}
      <div role="status" aria-live="polite" className="aegis-sr-only">
        {copyState.message}
      </div>

      <div className="px-3 py-1.5 bg-slate-50/60 border-t border-slate-100 text-[10px] text-slate-500 flex items-center justify-between gap-2">
        <span>SOX 404 • DORA Art 9</span>
        <span className="font-mono">SHA-256</span>
      </div>
    </div>
  );
}
