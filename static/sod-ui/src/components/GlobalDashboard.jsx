import React, { useEffect, useState } from 'react';
import { invoke, router } from '@forge/bridge';
import {
  Shield,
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
  ChevronUp
} from 'lucide-react';

export default function GlobalDashboard({ context }) {
  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState(null);
  const [seeding, setSeeding] = useState(false);
  const [seedResult, setSeedResult] = useState(null);
  const [showSandbox, setShowSandbox] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [exporting, setExporting] = useState(false);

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
    if (explicitUrl && !explicitUrl.includes('api.atlassian.com')) {
      router.open(explicitUrl);
    } else if (siteOrigin) {
      router.open(`${siteOrigin}/browse/${issueKey}`);
    } else {
      router.navigate(`/browse/${issueKey}`);
    }
  };

  const openPageUrl = (pageId, explicitUrl = null) => {
    if (explicitUrl && !explicitUrl.includes('api.atlassian.com') && !explicitUrl.match(/\/pages\/\d+$/)) {
      router.open(explicitUrl);
    } else if (siteOrigin) {
      router.open(`${siteOrigin}/wiki/pages/viewpage.action?pageId=${pageId}`);
    } else {
      router.navigate(`/wiki/pages/viewpage.action?pageId=${pageId}`);
    }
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

  const handleExportJson = async () => {
    setExporting(true);
    try {
      const res = await invoke('getSoxLedgerExport', { siteUrl: siteOrigin || null });
      const payload = res?.success && res?.data ? res.data : {
        auditLedgerMetadata: {
          documentTitle: 'Aegis Shield — Sarbanes-Oxley (SOX) Section 404(b) Cryptographic Audit Ledger',
          auditStandard: 'Public Company Accounting Oversight Board (PCAOB) AS 2201 / SOX Section 404(b) ITGC',
          exportTimestamp: new Date().toISOString(),
          tenantOrigin: siteOrigin || 'atlassian.net'
        },
        executiveSummary: {
          totalPopulationAudited: metrics?.sealedCount || 0,
          verifiedIntactSeals: metrics?.clearedCount || 0,
          activeTamperAlerts: metrics?.violatedCount || 0,
          integrityPassRate: `${metrics?.integrityPassRate ?? 100}%`
        },
        populationSampleCensus: metrics?.recentSeals || []
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `aegis-sox404-compliance-ledger-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Failed to export SOX ledger:', err);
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
  const passRate = metrics?.integrityPassRate ?? 100;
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

      {/* 4 Formal KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span className="font-medium">Total Sealed Releases</span>
            <Lock className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono tracking-tight">{sealedCount}</div>
          <div className="text-[11px] text-slate-400 mt-1">
            <span className="text-emerald-600 font-medium">RFC 8785 Verified</span> • Active surveillance
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span className="font-medium">Integrity Pass Rate</span>
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono tracking-tight">{passRate}%</div>
          <div className="text-[11px] text-slate-400 mt-1">
            <span className={passRate >= 95 ? 'text-emerald-600 font-medium' : 'text-amber-600 font-medium'}>
              {passRate >= 95 ? 'Audit Grade: A+' : 'Audit Grade: Review'}
            </span> • Live hash check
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
              <span className="text-rose-600 font-semibold">Immediate Remediation Required</span>
            ) : (
              <span className="text-emerald-600 font-medium">All seals intact</span>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span className="font-medium">Dual-Control Gate</span>
            <FileCheck className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 font-mono tracking-tight">
            {tamperCount === 0 ? 'Enforced' : 'Alert'}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            <span className="text-slate-600 font-medium">SOX 404 / DORA Art 9</span> • Active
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

            <button
              type="button"
              disabled={seeding}
              onClick={handleSeedDemo}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-semibold text-xs transition shadow-sm flex items-center gap-2 whitespace-nowrap self-start md:self-center"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${seeding ? 'animate-spin' : ''}`} />
              {seeding ? 'Creating Sample Workspace...' : 'Seed Sample Release'}
            </button>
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
              Continuous 100% census population for SOX Section 404 internal audit sign-off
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
                      {seal.status === 'SEALED' && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          SEALED & INTACT
                        </span>
                      )}
                      {seal.status === 'TAMPERED' && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                          TAMPERED
                        </span>
                      )}
                      {seal.status !== 'SEALED' && seal.status !== 'TAMPERED' && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-600">
                          {seal.status || 'UNSEALED'}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                      {seal.hashPreview || 'N/A'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">
                      {seal.sealedAt ? new Date(seal.sealedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '—'}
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
          <span>Showing {filteredSeals.length} of {recentSeals.length} audited releases</span>
          <span>Sample population interval: 100% census</span>
        </div>
      </div>
    </div>
  );
}
