import React from 'react';
import {
  CircleCheckBig,
  Clock,
  ShieldCheck,
  ShieldAlert,
  GitPullRequest,
  FileText,
  OctagonAlert,
  TriangleAlert,
  CircleSlash,
  CircleHelp
} from 'lucide-react';
import StatusBadge from './StatusBadge';
import { formatDateTime, formatTime } from '../lib/format';

/**
 * ProofTimeline — the step-by-step audit proof trail shown in the "Timeline"
 * tab of the Issue Panel.
 *
 * Each step carries an explicit status so that every backend state has a
 * distinct visual representation:
 *
 *   completed  — the step passed (green)
 *   active     — the step is currently running (blue)
 *   pending    — the step has not happened yet (grey)
 *   blocked    — segregation of duties blocked the flow (amber)
 *   degraded   — only partial coverage was available (amber)
 *   tampered   — cryptographic drift was detected (rose)
 *
 * Tamper events are listed underneath so the auditor sees *when* and *what*
 * changed, not just that something changed.
 */
export default function ProofTimeline({
  sealed,
  sealedAt,
  sealedBy,
  sealedByName,
  tamperEvents = [],
  isTampered,
  issueKey,
  cleared,
  clearanceVerdict,
  indeterminate,
  partialCoverage,
  isDemo
}) {
  // Demo content is identified by the `isDemo` flag carried on the seal
  // record itself. The previous implementation looked for a
  // `SIMULATED_APPROVER` sentinel that nothing in the codebase ever wrote,
  // so the demo badge never appeared.
  const isDemoSeal = isDemo === true;
  const signerLabel = isDemoSeal
    ? 'Sandbox demo approver'
    : (sealedByName || sealedBy || 'Approver');

  const latestTamper = tamperEvents && tamperEvents.length > 0 ? tamperEvents[tamperEvents.length - 1] : null;

  // A conflict and an incomplete evaluation are DIFFERENT outcomes and must
  // never share a message. Treating `cleared === false` as a conflict made
  // an API outage read as "you contributed to this change" — an accusation
  // against a user who had done nothing wrong.
  const verdict = clearanceVerdict || (cleared === true ? 'CLEARED' : (cleared === false ? 'CONFLICT' : null));
  const hasConflict = verdict === 'CONFLICT';
  const isUndetermined = verdict === 'INDETERMINATE' || indeterminate === true;
  const isCleared = verdict === 'CLEARED';

  const events = [
    {
      id: 'step-1',
      title: 'Release Ticket Logged',
      desc: `Change scope recorded on ${issueKey || 'this issue'}.`,
      icon: FileText,
      status: 'completed',
      time: 'Step 1'
    },
    {
      id: 'step-2',
      title: 'Cross-Product Artifacts Mapped',
      desc: partialCoverage
        ? 'Artifact indexing was incomplete — some Jira, Confluence or Teamwork sources could not be read.'
        : 'Linked Confluence runbooks and PRs indexed for SoD.',
      icon: GitPullRequest,
      status: partialCoverage ? 'degraded' : 'completed',
      time: partialCoverage ? 'Partial' : 'Step 2'
    },
    {
      id: 'step-3',
      title: 'Segregation of Duties Gate',
      desc: hasConflict
        ? 'Self-approval blocked — you contributed to this change. An independent reviewer must sign off.'
        : isUndetermined
          ? 'The contributor record could not be fully retrieved, so independence cannot be confirmed either way. No approval was granted.'
          : sealed
            ? 'Independent approver verified — no contributor conflict was detected for this approver.'
            : 'Clearance check complete — awaiting independent sign-off.',
      icon: hasConflict ? ShieldAlert : isUndetermined ? CircleHelp : ShieldCheck,
      status: hasConflict ? 'blocked' : isUndetermined ? 'degraded' : sealed || isCleared ? 'completed' : 'pending',
      time: hasConflict ? 'Blocked' : isUndetermined ? 'Incomplete' : sealed || isCleared ? 'Passed' : 'Active'
    },
    {
      id: 'step-4',
      title: 'Cryptographic SHA-256 Seal',
      desc: sealed
        ? `Sealed by ${signerLabel}.`
        : 'Pending independent sign-off.',
      icon: sealed ? CircleCheckBig : CircleSlash,
      status: sealed ? 'completed' : 'pending',
      time: sealedAt ? formatTime(sealedAt) : 'Pending'
    },
    {
      id: 'step-5',
      // NOT "continuous" and NOT "real-time". Detection runs when an
      // update event arrives; it is event-driven, not continuous polling.
      title: isTampered ? 'Tamper Drift Detected' : 'Drift Monitoring',
      desc: isTampered
        ? (latestTamper?.diff?.[1] || 'Live state diverged from sealed hash. Re-approval required.')
        : sealed
          ? 'Update triggers check Jira and Confluence for drift when a change event arrives.'
          : 'Monitoring activates upon sealing.',
      icon: isTampered ? OctagonAlert : Clock,
      status: isTampered ? 'tampered' : sealed ? 'active' : 'idle',
      time: isTampered
        ? (latestTamper?.detectedAt ? formatTime(latestTamper.detectedAt) : 'Alert')
        : 'Event-driven'
    }
  ];

  /**
   * stepDotClasses(status)
   * Maps a step status onto the colour of the timeline dot.
   */
  const stepDotClasses = (status) => {
    if (status === 'tampered') return 'bg-rose-600 text-white';
    if (status === 'blocked' || status === 'degraded') return 'bg-amber-500 text-white';
    if (status === 'completed') return 'bg-emerald-600 text-white';
    if (status === 'active') return 'bg-blue-600 text-white';
    return 'bg-slate-300 text-slate-700';
  };

  /**
   * stepTitleClasses(status)
   * Maps a step status onto the colour of the step title.
   */
  const stepTitleClasses = (status) => {
    if (status === 'tampered') return 'text-rose-800';
    if (status === 'blocked' || status === 'degraded') return 'text-amber-900';
    if (status === 'completed') return 'text-slate-800';
    if (status === 'active') return 'text-blue-800';
    return 'text-slate-600';
  };

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-sm">
      <div className="flex items-center justify-between gap-2 mb-3 pb-2 border-b border-slate-100">
        <h3 className="font-semibold text-slate-800 text-[11px] tracking-wide uppercase min-w-0">
          Audit Proof Trail
        </h3>
        {/* NOT "immutable". The store is tenant-scoped managed storage and
            the chain over it DETECTS alteration; it does not prevent it. */}
        <span className="text-[10px] text-slate-500 font-mono shrink-0">Tamper-Evident Register</span>
      </div>

      {isDemoSeal && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-indigo-300 bg-indigo-50 px-2 py-1.5 text-[10px] text-indigo-900">
          <StatusBadge status="DEMO" />
          <span className="font-semibold">Sandbox demo content.</span>
          <span>This seal was produced over seeded demo issues. It demonstrates the control but is excluded from the audited population and from the SOX ledger.</span>
        </div>
      )}

      <ol className="relative pl-5 space-y-3 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
        {events.map((evt) => {
          const Icon = evt.icon;
          const statusClass = stepDotClasses(evt.status);
          const titleClass = stepTitleClasses(evt.status);

          return (
            <li key={evt.id} className="relative">
              <div
                className={`absolute -left-5 top-0.5 w-4 h-4 rounded-full flex items-center justify-center ring-2 ring-white ${statusClass}`}
                aria-hidden="true"
              >
                <Icon className="w-2.5 h-2.5" />
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className={`text-[11px] font-semibold min-w-0 ${titleClass}`}>
                  {evt.title}
                </span>
                <span className="text-[10px] font-mono text-slate-500 whitespace-nowrap shrink-0">
                  {evt.time}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 mt-0.5 leading-snug aegis-wrap-anywhere">
                {evt.desc}
              </p>
            </li>
          );
        })}
      </ol>

      {/* Tamper event ledger — every recorded drift event, newest last. */}
      {tamperEvents && tamperEvents.length > 0 && (
        <div className="mt-3 pt-3 border-t border-slate-100">
          <h4 className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-800 mb-1.5">
            <TriangleAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Recorded tamper events ({tamperEvents.length})
          </h4>
          <ul className="space-y-1.5">
            {tamperEvents.map((event, idx) => (
              <li
                key={`${event.detectedAt || 'event'}-${event.field || 'field'}-${idx}`}
                className="rounded border border-rose-200 bg-rose-50/70 px-2 py-1.5 text-[10px] text-rose-900"
              >
                <div className="font-semibold">
                  {event.field ? `Field "${event.field}" changed` : 'Snapshot changed'}
                  {event.detectedAt ? ` — ${formatDateTime(event.detectedAt)}` : ''}
                </div>
                {event.actor && <div className="text-rose-800">Detected for: {event.actor}</div>}
                {Array.isArray(event.diff) && event.diff.length > 0 && (
                  <ul className="list-disc list-inside mt-0.5 space-y-0.5">
                    {event.diff.map((entry, diffIdx) => (
                      <li key={`${diffIdx}-${entry}`} className="aegis-wrap-anywhere">{entry}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
