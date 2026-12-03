import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import {
  ShieldCheck,
  ShieldAlert,
  Lock,
  FileCheck,
  ExternalLink,
  RefreshCw,
  Download,
  Search,
  FlaskConical,
  ChevronDown,
  ChevronUp,
  TriangleAlert
} from 'lucide-react';
import StatusBadge from './StatusBadge';
import { downloadJsonFile } from '../lib/browser';
import { formatDateTime } from '../lib/format';
import {
  isSafeUrl,
  openAtlassianUrl,
  openJiraIssue,
  openConfluencePage
} from '../lib/urls';

export default function GlobalDashboard({ context }) {
  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState(null);
  const [seeding, setSeeding] = useState(false);
  const [seedResult, setSeedResult] = useState(null);
  const [showSandbox, setShowSandbox] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(null);

  const siteOrigin = (context?.siteUrl && !context.siteUrl.includes('api.atlassian.com'))
    ? context.siteUrl.replace(/\/+$/, '')
    : '';

  const loadMetrics = async () => {
    setLoading(true);
    try {
      const data = await invoke('getAuditMetrics');
      setMetrics(data);
      if ((data?.sealedCount ?? 0) === 0) {
        setShowSandbox(true);
      }
    } catch (err) {
      console.error('Error loading audit metrics:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMetrics();
  }, []);

  const openIssueUrl = (issueKey, explicitUrl = null) => {
    // URLs are validated before navigation — a resolver-supplied value must
    // never be handed to the router unchecked.
    if (explicitUrl && isSafeUrl(explicitUrl)) {
      openAtlassianUrl(explicitUrl);
      return;
    }
    if (siteOrigin) {
      openAtlassianUrl(`${siteOrigin}/browse/${issueKey}`);
      return;
    }
    openJiraIssue(issueKey);
  };

  const openPageUrl = (pageId, explicitUrl = null) => {
    if (explicitUrl && isSafeUrl(explicitUrl) && !explicitUrl.match(/\/pages\/\d+$/)) {
      openAtlassianUrl(explicitUrl);
      return;
    }
    if (siteOrigin) {
      openAtlassianUrl(`${siteOrigin}/wiki/pages/viewpage.action?pageId=${pageId}`);
      return;
    }
    openConfluencePage(pageId);
  };

  const handleSeedDemo = async () => {
    setSeeding(true);
    setSeedResult(null);
    try {
      const result = await invoke('seedDemoScenario', { siteUrl: siteOrigin || null });
      setSeedResult(result);
      await loadMetrics();
    } catch (err) {
      setSeedResult({ success: false, message: err?.message });
    } finally {
      setSeeding(false);
    }
  };

  const handleResetSandbox = async () => {
    setSeeding(true);
    setSeedResult(null);
    try {
      const result = await invoke('resetDemoAndLegacySeals');
      setSeedResult(result);
      await loadMetrics();
    } catch (err) {
      setSeedResult({ success: false, message: err?.message });
    } finally {
      setSeeding(false);
    }
  };

  const handleExportJson = async () => {
    setExporting(true);
    setExportError(null);
    try {
      const res = await invoke('getSoxLedgerExport', { siteUrl: siteOrigin || null });

      // A ledger is compliance EVIDENCE. When the backend cannot produce the
      // real document, the previous implementation fabricated a plausible
      // substitute — including a 100% integrity pass rate for an empty
      // population. A hand-made audit document is indistinguishable from a
      // real one once it leaves the browser, so a failure here must be an
      // explicit failure, never a substitute file.
      if (!res?.success || !res?.data) {
        setExportError(
          res?.error
            ? `The audit ledger could not be generated: ${res.error}`
            : 'The audit ledger could not be generated. No ledger was downloaded.'
        );
        return;
      }

      downloadJsonFile(
        `aegis-sox404-compliance-ledger-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(res.data, null, 2)
      );
    } catch (err) {
      console.error('Failed to export SOX ledger:', err);
      setExportError(`The audit ledger could not be generated: ${err?.message || 'unknown error'}. No ledger was downloaded.`);
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center text-slate-500">
        <RefreshCw className="w-7 h-7 animate-spin text-slate-400 mb-2" />
        <span className="text-sm font-medium">Loading Aegis Shield Compliance Vault...</span>
      </div>
    );
  }

  const sealedCount = metrics?.sealedCount ?? 0;
  const tamperCount = metrics?.violatedCount ?? 0;

  // `integrityPassRate` is null when there is no audited population. A 100%
  // pass rate over zero samples is a false assurance claim, so the UI shows
  // "not measurable" instead of defaulting the null away.
  const passRate = metrics?.integrityPassRate ?? null;
  const hasPassRate = typeof passRate === 'number' && Number.isFinite(passRate);
  const populationCapped = metrics?.populationCapped === true;
  // The register's live, non-demo population. When it is larger than the
  // figures above, the banner says how many records were not reached
  // rather than implying the whole register was counted.
  const registerPopulation = metrics?.registerPopulation ?? null;
  // Demo records are kept out of the audited population. The count is
  // disclosed so a reader can see that some seals exist but were excluded,
  // rather than wondering where they went.
  const demoExcluded = metrics?.demoExcluded ?? 0;
  const chainValid = metrics?.chainValid !== false;
  const chainBrokenAt = metrics?.chainBrokenAt ?? null;
  const chainReason = metrics?.chainReason ?? null;
  // A chain that could NOT BE CHECKED is not a broken chain. When a seal
  // record could not be read because the store failed, showing the
  // integrity-failure banner would present an outage as evidence that
  // records were altered.
  const chainIndeterminate = metrics?.chainIndeterminate === true;
  // Indexed records that could not be read, and records that were readable
  // but structurally corrupt. Neither is in the counts below, so the
  // figures are a lower bound whenever these are non-zero.
  const unreadableCount = metrics?.unreadableCount ?? 0;
  const corruptCount = metrics?.corruptCount ?? 0;
  const recentSeals = metrics?.recentSeals || [];

  const filteredSeals = recentSeals.filter(s =>
    (s.issueKey || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
    (s.summary || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
    (s.status || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
    (s.sealedByName || s.sealedBy || '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans p-6 max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-slate-200 gap-4">
        <div className="flex items-center gap-3">
          <img
            src="./aegis-logo.jpg"
            alt="Aegis Shield Logo"
            className="w-11 h-11 rounded-lg object-cover shadow-sm border border-slate-200 shrink-0"
          />
          <div>
            <h1 className="text-lg font-bold text-slate-900 tracking-tight">
              Aegis Shield — Global Compliance Vault
            </h1>
            <p className="text-xs text-slate-500">
              Cross-product Segregation of Duties & Cryptographic Release Ledger
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSandbox(prev => !prev)}
            className="px-3 py-1.5 bg-white border border-slate-200 rounded-md text-xs font-medium text-slate-700 hover:bg-slate-50 transition shadow-sm flex items-center gap-1.5"
          >
            <FlaskConical className="w-3.5 h-3.5 text-slate-500" />
            Sandbox Demo
            {showSandbox ? <ChevronUp className="w-3.5 h-3.5 text-slate-400" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
          </button>
          <button
            type="button"
            onClick={loadMetrics}
            className="px-3 py-1.5 bg-white border border-slate-200 rounded-md text-xs font-medium text-slate-700 hover:bg-slate-50 transition shadow-sm flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
            Refresh
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportJson}
            className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-semibold transition shadow-sm flex items-center gap-1.5 disabled:opacity-50"
          >
            <Download className={`w-3.5 h-3.5 ${exporting ? 'animate-bounce' : ''}`} />
            {exporting ? 'Generating Ledger...' : 'Export SOX 404 Ledger (JSON)'}
          </button>
        </div>
      </div>

      {/* Export failure — an audit document must never be silently replaced
          by a fabricated substitute. */}
      {exportError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900 flex items-start gap-2"
        >
          <TriangleAlert className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
          <span>{exportError}</span>
        </div>
      )}

      {/* Population cap disclosure — the figures above cover only the part
          of the register this view could enumerate, so they are a lower
          bound. Two different things can cause it, and the banner names
          the one that actually happened. */}
      {populationCapped && (
        <div
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2"
        >
          <TriangleAlert className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
          <span>
            {typeof registerPopulation === 'number' && registerPopulation > sealedCount ? (
              <>
                These figures cover {sealedCount} of the {registerPopulation} live, non-demo seal records in the
                register. The remaining records were not enumerated in this view, so the figures above are a lower
                bound rather than a complete census.
              </>
            ) : (
              <>
                The seal register has reached its index limit. These figures cover the indexed population only —
                seals created earlier than that limit are not included.
              </>
            )}
          </span>
        </div>
      )}

      {/* Audit register integrity — a broken hash chain means a seal record
          was altered or removed after it was written. */}
      {!chainValid && !chainIndeterminate && (
        <div
          role="alert"
          className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900 flex items-start gap-2"
        >
          <TriangleAlert className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
          <span>
            <span className="font-semibold">Audit register integrity failure.</span>{' '}
            The hash chain over the seal register did not verify
            {chainBrokenAt !== null ? ` (broken at position ${chainBrokenAt})` : ''}.
            One or more seal records were altered or removed after they were written.
            {chainReason ? ` Verifier: ${chainReason}.` : ''}
            The figures below cannot be relied upon until the register is restored.
          </span>
        </div>
      )}

      {/* The register could not be CHECKED — a record could not be read.
          This is a coverage gap, not an allegation of alteration. It is
          shown in a different colour and with different words on purpose:
          an unavailable store is not evidence that records were changed. */}
      {chainIndeterminate && (
        <div
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2"
        >
          <TriangleAlert className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
          <span>
            <span className="font-semibold">Audit register not verified.</span>{' '}
            The hash chain over the seal register could not be checked because one or more
            seal records could not be read from storage. No alteration is alleged, and the
            integrity of the register is not established.
            {chainReason ? ` Verifier: ${chainReason}.` : ''}
            The figures below are incomplete until the register can be read.
          </span>
        </div>
      )}

      {/* Records that could not be read, or that were readable but
          structurally corrupt. They are not in the figures below, so
          those figures are a lower bound — say so rather than let a
          shortfall pass as a complete census. */}
      {(unreadableCount > 0 || corruptCount > 0) && (
        <div
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2"
        >
          <TriangleAlert className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
          <span>
            <span className="font-semibold">Incomplete population.</span>{' '}
            {unreadableCount > 0 && `${unreadableCount} indexed record${unreadableCount === 1 ? '' : 's'} could not be read from storage.`}
            {unreadableCount > 0 && corruptCount > 0 && ' '}
            {corruptCount > 0 && `${corruptCount} indexed record${corruptCount === 1 ? '' : 's'} were readable but structurally corrupt.`}
            {' '}Neither is included in the figures below, so those figures are a lower bound, not a complete census.
          </span>
        </div>
      )}

      {/* Demo exclusion disclosure — demo seals are visible in the table
          below but are not counted as assurance. */}
      {demoExcluded > 0 && (
        <div
          role="status"
          className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs text-indigo-900 flex items-start gap-2"
        >
          <FlaskConical className="w-4 h-4 shrink-0 mt-px" aria-hidden="true" />
          <span>
            <span className="font-semibold">{demoExcluded} sandbox demo seal{demoExcluded === 1 ? '' : 's'} excluded.</span>{' '}
            Demo content demonstrates that the control functions; it is not a record that a production
            change was controlled, so it is not counted in the audited population.
          </span>
        </div>
      )}

      {/* 4 Formal KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span className="font-medium">Total Sealed Releases</span>
            <Lock className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono tracking-tight">{sealedCount}</div>
          <div className="text-[11px] text-slate-400 mt-1">
            <span className="text-emerald-600 font-medium">RFC 8785-subset digest</span> • Active surveillance
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span className="font-medium">Integrity Pass Rate</span>
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono tracking-tight">
            {hasPassRate ? `${passRate}%` : '—'}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {hasPassRate ? (
              <span className="text-emerald-600 font-medium">Live hash check</span>
            ) : (
              <span className="text-slate-500 font-medium">Not measurable — no audited population</span>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span className="font-medium">Active Tamper Alerts</span>
            <ShieldAlert className={`w-4 h-4 ${tamperCount > 0 ? 'text-rose-600' : 'text-slate-400'}`} />
          </div>
          <div className={`text-2xl font-bold font-mono tracking-tight ${tamperCount > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
            {tamperCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {tamperCount > 0 ? (
              <span className="text-rose-600 font-semibold">Immediate remediation required</span>
            ) : sealedCount > 0 ? (
              <span className="text-emerald-600 font-medium">No drift detected in the audited population</span>
            ) : (
              <span className="text-slate-500 font-medium">No seals under surveillance yet</span>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span className="font-medium">Dual-Control Gate</span>
            <FileCheck className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono tracking-tight">
            {sealedCount > 0 ? 'Active' : 'Standby'}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            <span className="text-slate-600 font-medium">SOX 404 / DORA Art 9</span> •{' '}
            {sealedCount > 0
              ? 'Every seal was created through an independent-approver check'
              : 'Activates on the first seal'}
          </div>
        </div>
      </div>

      {/* Collapsible Sandbox Demo Utility */}
      {showSandbox && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-sm">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <div className="flex items-center gap-2">
                <FlaskConical className="w-4 h-4 text-slate-600" />
                <h2 className="text-xs font-semibold text-slate-900 uppercase tracking-wider">
                  Evaluation Sandbox Seeder
                </h2>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Generate a sample Confluence deployment runbook linked to a new Jira release ticket to test Segregation of Duties blocking and post-approval tamper detection.
              </p>
            </div>

            <div className="flex items-center gap-2 self-start md:self-center">
              <button
                type="button"
                disabled={seeding}
                onClick={handleResetSandbox}
                className="px-3 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-md font-medium text-xs transition shadow-sm whitespace-nowrap"
              >
                Clear Demo / Legacy Records
              </button>
              <button
                type="button"
                disabled={seeding}
                onClick={handleSeedDemo}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-semibold text-xs transition shadow-sm flex items-center gap-2 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${seeding ? 'animate-spin' : ''}`} />
                {seeding ? 'Creating Sample Workspace...' : 'Seed Sample Release'}
              </button>
            </div>
          </div>

          {seedResult && (
            <div className={`mt-3 p-3 rounded border text-xs ${
              seedResult.success
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}>
              <div className="font-semibold">{seedResult.message}</div>
              {seedResult.issueKey && (
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => openIssueUrl(seedResult.issueKey, seedResult.issueUrl)}
                    className="inline-flex items-center gap-1 underline font-mono text-emerald-700 hover:text-emerald-900 cursor-pointer font-semibold"
                  >
                    Open Jira Issue: {seedResult.issueKey} <ExternalLink className="w-3 h-3" />
                  </button>
                  <span className="text-slate-400">•</span>
                  <button
                    type="button"
                    onClick={() => openPageUrl(seedResult.pageId, seedResult.pageUrl)}
                    className="inline-flex items-center gap-1 underline text-emerald-700 hover:text-emerald-900 cursor-pointer font-semibold"
                  >
                    Open Confluence Runbook <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Auditor Sampling Matrix Table */}
      <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/50">
          <div>
            <h3 className="font-semibold text-slate-800 text-xs tracking-wider uppercase">
              Auditor Release Sampling Matrix
            </h3>
            <p className="text-[11px] text-slate-500">
              Evidence for SOX Section 404 change-control review — not an audit opinion or sign-off
            </p>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="Filter key, status, or signer..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-1 focus:ring-slate-400 w-60"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/75 text-slate-500 text-[11px] uppercase tracking-wider font-semibold">
                <th className="py-2.5 px-4">Release Key</th>
                <th className="py-2.5 px-4">Compliance Status</th>
                <th className="py-2.5 px-4">SHA-256 Digest</th>
                <th className="py-2.5 px-4">Approved At</th>
                <th className="py-2.5 px-4">Audited Signer</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filteredSeals.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400 text-xs">
                    No sealed releases recorded yet. Approve a Jira release via Aegis Shield or use Sandbox Demo to test.
                  </td>
                </tr>
              ) : (
                filteredSeals.map((seal, i) => (
                  <tr key={i} className="hover:bg-slate-50/60 transition">
                    <td className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => openIssueUrl(seal.issueKey)}
                        className="font-mono font-semibold text-slate-900 hover:text-indigo-600 underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        {seal.issueKey}
                        <ExternalLink className="w-3 h-3 text-slate-400" />
                      </button>
                      {seal.summary && (
                        <div className="text-[11px] text-slate-500 truncate max-w-[220px] mt-0.5">
                          {seal.summary}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex flex-wrap items-center gap-1">
                        <StatusBadge status={seal.status || 'UNSEALED'} />
                        {seal.isDemo === true && <StatusBadge status="DEMO" />}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                      {seal.hashPreview || 'N/A'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">
                      {seal.sealedAt ? formatDateTime(seal.sealedAt) : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-medium text-slate-700">
                      {seal.sealedByName || seal.sealedBy || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-2 bg-slate-50 border-t border-slate-100 text-[11px] text-slate-400 flex items-center justify-between">
          <span>
            Showing {filteredSeals.length} of {recentSeals.length} most recent seals
            {demoExcluded > 0 ? ` • ${demoExcluded} demo seal${demoExcluded === 1 ? '' : 's'} excluded from the population` : ''}
          </span>
          <span>
            {sealedCount > recentSeals.length
              ? `Window of ${recentSeals.length} of ${sealedCount} audited releases`
              : 'All audited releases shown'}
          </span>
        </div>
      </div>
    </div>
  );
}
