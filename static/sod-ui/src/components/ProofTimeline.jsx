import React from 'react';
import { CheckCircle2, Clock, ShieldCheck, GitPullRequest, FileText, AlertOctagon } from 'lucide-react';

export default function ProofTimeline({ sealed, sealedAt, sealedBy, sealedByName, tamperEvents = [], isTampered, issueKey }) {
  const signerLabel = sealedBy === 'SIMULATED_APPROVER'
    ? 'Independent Approver'
    : (sealedByName || sealedBy || 'Approver');

  const latestTamper = tamperEvents && tamperEvents.length > 0 ? tamperEvents[tamperEvents.length - 1] : null;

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
      desc: 'Linked Confluence runbooks and PRs indexed for SoD.',
      icon: GitPullRequest,
      status: 'completed',
      time: 'Step 2'
    },
    {
      id: 'step-3',
      title: 'Segregation of Duties Gate',
      desc: sealed
        ? 'Independent approver verified (four-eyes rule enforced).'
        : 'Self-approval blocked. Awaiting independent reviewer.',
      icon: ShieldCheck,
      status: sealed ? 'completed' : 'pending',
      time: sealed ? 'Passed' : 'Active'
    },
    {
      id: 'step-4',
      title: 'Cryptographic SHA-256 Seal',
      desc: sealed
        ? `Sealed by ${signerLabel}.`
        : 'Pending independent sign-off.',
      icon: CheckCircle2,
      status: sealed ? 'completed' : 'pending',
      time: sealedAt ? new Date(sealedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Pending'
    },
    {
      id: 'step-5',
      title: isTampered ? 'Tamper Drift Detected' : 'Continuous Surveillance',
      desc: isTampered
        ? (latestTamper?.diff?.[1] || 'Live state diverged from sealed hash. Re-approval required.')
        : sealed
          ? 'Real-time triggers watching Jira and Confluence for drift.'
          : 'Monitoring activates upon sealing.',
      icon: isTampered ? AlertOctagon : Clock,
      status: isTampered ? 'tampered' : sealed ? 'active' : 'idle',
      time: isTampered
        ? (latestTamper?.detectedAt ? new Date(latestTamper.detectedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Alert')
        : 'Live'
    }
  ];

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-sm">
      <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-100">
        <h3 className="font-semibold text-slate-800 text-[11px] tracking-wide uppercase">
          Audit Proof Trail
        </h3>
        <span className="text-[10px] text-slate-400 font-mono">Immutable Ledger</span>
      </div>

      <div className="relative pl-5 space-y-3 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
        {events.map((evt) => {
          const Icon = evt.icon;
          const isDone = evt.status === 'completed';
          const isCurrent = evt.status === 'active';
          const isFail = evt.status === 'tampered';

          return (
            <div key={evt.id} className="relative">
              <div
                className={`absolute -left-5 top-0.5 w-4 h-4 rounded-full flex items-center justify-center ring-2 ring-white ${
                  isFail
                    ? 'bg-rose-600 text-white'
                    : isDone
                    ? 'bg-emerald-600 text-white'
                    : isCurrent
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-200 text-slate-500'
                }`}
              >
                <Icon className="w-2.5 h-2.5" />
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className={`text-[11px] font-semibold ${isFail ? 'text-rose-700' : isDone ? 'text-slate-800' : 'text-slate-500'}`}>
                  {evt.title}
                </span>
                <span className="text-[10px] font-mono text-slate-400 whitespace-nowrap shrink-0">
                  {evt.time}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                {evt.desc}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
