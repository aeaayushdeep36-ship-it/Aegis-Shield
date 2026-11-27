import React, { useEffect, useState } from 'react';
import { invoke, router } from '@forge/bridge';
import {
  Shield,
  ShieldAlert,
  ShieldCheck,
  Lock,
  RefreshCw,
  FileCheck,
  AlertTriangle,
  ExternalLink,
  CheckCircle2
} from 'lucide-react';
import HashCompareCard from './HashCompareCard';
import ProofTimeline from './ProofTimeline';

export default function IssuePanel({ context }) {
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [data, setData] = useState(null);
  const [message, setMessage] = useState(null);
  const [activeTab, setActiveTab] = useState('overview');

  const issueKey = context?.extension?.issue?.key || '';

  const loadComplianceState = async () => {
    if (!issueKey) return;
    setLoading(true);
    try {
      const result = await invoke('getIssueClearance', { issueKey });
      setData(result);
    } catch (err) {
      console.error('Error loading clearance:', err);
      setData({ status: 'ERROR', error: err?.message, sealStatus: 'ERROR' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadComplianceState();
  }, [issueKey]);

  const handleSeal = async () => {
    setActionLoading(true);
    setMessage(null);
    try {
      const result = await invoke('approveAndSeal', { issueKey });

      if (result.status === 'BLOCKED') {
        setMessage({
          type: 'error',
          text: result.message || 'Approval blocked by Segregation of Duties policy.'
        });
      } else if (result.status === 'ERROR') {
        setMessage({
          type: 'error',
          text: result.error || 'Unable to seal issue.'
        });
      } else {
        setMessage({
          type: 'success',
          text: result.message || 'Release cryptographically sealed with SHA-256.'
        });
      }
      await loadComplianceState();
    } catch (err) {
      setMessage({ type: 'error', text: err?.message || 'Operation failed' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleReverify = async () => {
    setActionLoading(true);
    setMessage(null);
    try {
      const result = await invoke('reverifySeal', { issueKey });
      setData(prev => ({ ...prev, ...result }));
      if (result.tampered) {
        setMessage({
          type: 'error',
          text: 'Post-approval drift detected. Live state no longer matches sealed hash.'
        });
      } else if (result.sealed) {
        setMessage({
          type: 'success',
          text: 'Integrity verified: Live state matches approved seal (0 drift).'
        });
      } else {
        setMessage({ type: 'info', text: 'Issue is not yet sealed.' });
      }
    } catch (err) {
      setMessage({ type: 'error', text: err?.message || 'Re-verification failed' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleExport = async () => {
    setActionLoading(true);
    setMessage(null);
    try {
      const result = await invoke('exportAuditReport', { issueKey });
      if (result.status === 'EXPORTED') {
        setMessage({
          type: 'success',
          text: `Audit report published: ${result.pageTitle}`,
          url: result.pageUrl
        });
      } else {
        setMessage({ type: 'error', text: result.error || 'Failed to export audit report.' });
      }
    } catch (err) {
      setMessage({ type: 'error', text: err?.message || 'Export error' });
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="p-5 bg-slate-50 min-h-[220px] flex flex-col items-center justify-center text-slate-500">
        <RefreshCw className="w-5 h-5 animate-spin text-slate-400 mb-2" />
        <span className="text-xs font-medium text-center">Evaluating SoD & Cryptographic Seal...</span>
      </div>
    );
  }

  const sealStatus = data?.sealStatus || 'UNSEALED';
  const isTampered = data?.isTampered || sealStatus === 'TAMPERED';
  const isConflict = sealStatus === 'SOD_CONFLICT' || data?.cleared === false;
  const isSealed = data?.sealed && !isTampered;
  const canSeal = !isConflict;

  return (
    <div className="bg-slate-50 text-slate-900 text-xs p-2.5 space-y-2.5 font-sans max-w-full">
      {/* Compact Status Banner (Designed for narrow Jira sidebars & wide panels alike) */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-sm space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src="./aegis-logo.jpg"
              alt="Aegis Shield Logo"
              className={`w-7 h-7 rounded-md object-cover shrink-0 ring-2 ${
                isTampered
                  ? 'ring-rose-500'
                  : isConflict
                  ? 'ring-amber-400'
                  : isSealed
                  ? 'ring-emerald-500'
                  : 'ring-slate-200'
              }`}
            />
            <div className="min-w-0">
              <h2 className="font-semibold text-slate-900 text-xs truncate">Aegis Shield</h2>
              <p className="text-[10px] text-slate-500 truncate">SOX 404 Dual-Control Gate</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={loadComplianceState}
              title="Refresh compliance state"
              className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            {isTampered && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300 whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
                TAMPERED
              </span>
            )}
            {isConflict && !isTampered && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 whitespace-nowrap">
                SOD BLOCKED
              </span>
            )}
            {isSealed && !isConflict && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
                <CheckCircle2 className="w-3 h-3" />
                SEALED
              </span>
            )}
            {!isTampered && !isConflict && !isSealed && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200 whitespace-nowrap">
                CLEARED
              </span>
            )}
          </div>
        </div>

        <div className={`p-2.5 rounded-md border text-[11px] leading-relaxed ${
          isTampered
            ? 'bg-rose-50 border-rose-200 text-rose-800'
            : isConflict
            ? 'bg-amber-50 border-amber-200 text-amber-800'
            : isSealed
            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
            : 'bg-slate-50 border-slate-200 text-slate-600'
        }`}>
          {isTampered && (
            <span><strong>Drift Detected:</strong> Linked Confluence or Jira state changed after approval. An independent reviewer must re-seal before release.</span>
          )}
          {isConflict && !isTampered && (
            <div className="space-y-1.5">
              <span><strong>Self-Approval Blocked:</strong> You contributed to this change ({data?.conflicts?.map(c => c.role).join(', ') || 'Author'}). Ask an independent teammate to open this panel and approve.</span>
              {data?.cleanApprovers?.length > 0 && (
                <div className="pt-1.5 border-t border-amber-200/70">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-amber-900 block mb-1">
                    Eligible Independent Reviewers:
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {data.cleanApprovers.map(approver => (
                      <span
                        key={approver.accountId}
                        className="px-2 py-0.5 rounded bg-white/80 border border-amber-300 text-amber-900 font-medium text-[10px]"
                      >
                        {approver.displayName}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          {isSealed && !isConflict && (
            <span><strong>Compliance Verified:</strong> Release locked with SHA-256 by {data?.sealedByName || 'Independent Approver'}. Continuous tamper surveillance active.</span>
          )}
          {!isTampered && !isConflict && !isSealed && (
            <span><strong>Independent Reviewer Cleared:</strong> Zero contributor conflicts detected. Ready to apply cryptographic SHA-256 seal.</span>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {message && (
        <div className={`p-2.5 rounded-lg border text-[11px] flex items-start justify-between gap-2 ${
          message.type === 'error'
            ? 'bg-rose-50 border-rose-200 text-rose-800'
            : message.type === 'success'
            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
            : 'bg-blue-50 border-blue-200 text-blue-800'
        }`}>
          <div className="flex-1 min-w-0">
            <p className="font-medium break-words">{message.text}</p>
            {message.url && (
              <button
                type="button"
                onClick={() => router.open(message.url)}
                className="inline-flex items-center gap-1 text-emerald-700 underline font-semibold mt-1 cursor-pointer"
              >
                Open Audit Report <ExternalLink className="w-3 h-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setMessage(null)}
            className="text-slate-400 hover:text-slate-600 text-xs shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {/* Single-Line Tabs */}
      <div className="grid grid-cols-3 border border-slate-200 bg-white rounded-lg p-0.5 shadow-sm">
        <button
          type="button"
          onClick={() => setActiveTab('overview')}
          className={`py-1.5 px-2 rounded-md text-[11px] font-semibold transition whitespace-nowrap ${
            activeTab === 'overview'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Seal & Hash
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('contributors')}
          className={`py-1.5 px-2 rounded-md text-[11px] font-semibold transition whitespace-nowrap flex items-center justify-center gap-1 ${
            activeTab === 'contributors'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <span>Actors</span>
          <span className={`px-1.5 rounded-full text-[10px] ${
            activeTab === 'contributors' ? 'bg-slate-700 text-slate-200' : 'bg-slate-100 text-slate-600'
          }`}>
            {data?.contributors?.length || 0}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`py-1.5 px-2 rounded-md text-[11px] font-semibold transition whitespace-nowrap ${
            activeTab === 'audit'
              ? 'bg-slate-900 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Timeline
        </button>
      </div>

      {/* Tab 1: Overview & Cryptographic Verification */}
      {activeTab === 'overview' && (
        <div>
          <HashCompareCard
            sealedHash={data?.sealedHash}
            liveHash={data?.liveHash}
            diff={data?.diff}
            sealedAt={data?.sealedAt}
          />

          {!data?.sealed && (
            <div className="bg-white border border-slate-200 rounded-lg p-3.5 text-center space-y-1.5">
              <Lock className="w-5 h-5 text-slate-400 mx-auto" />
              <div className="font-semibold text-slate-800 text-xs">No Cryptographic Seal Applied</div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                An independent reviewer must approve this release to lock a SHA-256 snapshot across Jira and Confluence.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Contributor Matrix */}
      {activeTab === 'contributors' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-sm">
          <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="font-semibold text-slate-800 text-[11px] uppercase tracking-wide">Detected Contributors</span>
            <span className="text-[10px] text-slate-500">Blocked from approving</span>
          </div>
          <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
            {(!data?.contributors || data.contributors.length === 0) ? (
              <div className="p-4 text-center text-slate-400 text-xs">No contributors detected</div>
            ) : (
              data.contributors.map((c, idx) => {
                const isConflicted = (data.conflicts || []).some(conf => conf.accountId === c.accountId);
                const label = c.displayName || c.accountId;
                return (
                  <div key={idx} className="p-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/50">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-800 text-xs flex items-center gap-1.5 truncate">
                        <span className="truncate">{label}</span>
                        {isConflicted && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-rose-100 text-rose-700 border border-rose-200 shrink-0">
                            YOU (BLOCKED)
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                        {c.role}
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                      {c.source}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Proof Timeline */}
      {activeTab === 'audit' && (
        <ProofTimeline
          sealed={data?.sealed}
          sealedAt={data?.sealedAt}
          sealedBy={data?.sealedBy}
          sealedByName={data?.sealedByName}
          tamperEvents={data?.tamperEvents}
          isTampered={isTampered}
          issueKey={issueKey}
        />
      )}

      {/* Clean Action Footer */}
      <div className="bg-white border border-slate-200 rounded-lg p-2.5 shadow-sm space-y-2">
        <button
          type="button"
          disabled={actionLoading || !canSeal}
          onClick={handleSeal}
          className={`w-full py-2 px-3 rounded-md font-semibold text-xs flex items-center justify-center gap-1.5 transition shadow-sm ${
            !canSeal
              ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
              : 'bg-slate-900 hover:bg-slate-800 text-white cursor-pointer'
          }`}
        >
          <Lock className="w-3.5 h-3.5" />
          {isTampered ? 'Re-Seal Release (SHA-256)' : isSealed ? 'Update SHA-256 Seal' : 'Approve & Seal Release (SHA-256)'}
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={actionLoading}
            onClick={handleReverify}
            className="py-1.5 px-2.5 rounded-md font-medium text-[11px] bg-slate-50 hover:bg-slate-100 text-slate-700 transition border border-slate-200 flex items-center justify-center gap-1.5"
          >
            <RefreshCw className={`w-3 h-3 ${actionLoading ? 'animate-spin' : ''}`} />
            Re-verify
          </button>

          <button
            type="button"
            disabled={actionLoading}
            onClick={handleExport}
            className="py-1.5 px-2.5 rounded-md font-medium text-[11px] bg-slate-50 hover:bg-slate-100 text-slate-700 transition border border-slate-200 flex items-center justify-center gap-1.5"
          >
            <FileCheck className="w-3 h-3 text-slate-500" />
            Confluence Report
          </button>
        </div>
      </div>
    </div>
  );
}
