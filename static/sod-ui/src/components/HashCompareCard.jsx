import React, { useState } from 'react';
import { Check, Copy, AlertOctagon, CheckCircle2, FileCode } from 'lucide-react';

export default function HashCompareCard({ sealedHash, liveHash, diff = [], sealedAt }) {
  const [copiedKey, setCopiedKey] = useState(null);

  const copyToClipboard = (text, key) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const isMatch = Boolean(sealedHash && liveHash && sealedHash === liveHash);
  const isTampered = Boolean(sealedHash && liveHash && sealedHash !== liveHash);

  if (!sealedHash && !liveHash) return null;

  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
      <div className="px-3 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <FileCode className="w-3.5 h-3.5 text-slate-600 shrink-0" />
          <span className="font-semibold text-slate-800 text-[11px] tracking-wide uppercase truncate">
            SHA-256 Verification
          </span>
        </div>
        {isMatch && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap shrink-0">
            <CheckCircle2 className="w-3 h-3" />
            0 Drift
          </span>
        )}
        {isTampered && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 whitespace-nowrap shrink-0">
            <AlertOctagon className="w-3 h-3" />
            Hash Mismatch
          </span>
        )}
      </div>

      <div className="p-3 space-y-2.5">
        {/* Sealed Reference */}
        <div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 mb-1">
            <span className="font-medium text-slate-700">Sealed Hash (RFC 8785)</span>
            {sealedAt && (
              <span className="text-[10px] text-slate-400 whitespace-nowrap">
                {new Date(sealedAt).toLocaleDateString()} {new Date(sealedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded px-2 py-1.5 font-mono text-[11px] text-slate-700">
            <span className="truncate flex-1 select-all">{sealedHash || 'No seal recorded'}</span>
            {sealedHash && (
              <button
                type="button"
                onClick={() => copyToClipboard(sealedHash, 'sealed')}
                className="text-slate-400 hover:text-slate-700 transition shrink-0"
                title="Copy SHA-256 hash"
              >
                {copiedKey === 'sealed' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>
        </div>

        {/* Live Hash */}
        <div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 mb-1">
            <span className="font-medium text-slate-700">Live Hash (Current)</span>
            <span className={`text-[10px] font-semibold whitespace-nowrap ${
              isMatch ? 'text-emerald-600' : isTampered ? 'text-rose-600' : 'text-slate-400'
            }`}>
              {isMatch ? 'Matches Seal' : isTampered ? 'Modified Post-Seal' : 'Evaluating...'}
            </span>
          </div>
          <div className={`flex items-center gap-1.5 border rounded px-2 py-1.5 font-mono text-[11px] ${
            isMatch ? 'bg-emerald-50/50 border-emerald-200 text-emerald-900' :
            isTampered ? 'bg-rose-50 border-rose-300 text-rose-900 font-semibold' :
            'bg-slate-50 border-slate-200 text-slate-700'
          }`}>
            <span className="truncate flex-1 select-all">{liveHash || 'Computing live snapshot...'}</span>
            {liveHash && (
              <button
                type="button"
                onClick={() => copyToClipboard(liveHash, 'live')}
                className="text-slate-400 hover:text-slate-700 transition shrink-0"
                title="Copy live hash"
              >
                {copiedKey === 'live' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>
        </div>

        {/* Drift Diff Details if Tampered */}
        {diff && diff.length > 0 && (
          <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-md">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-800 mb-1">
              <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
              Post-Approval Changes Detected:
            </div>
            <ul className="list-disc list-inside space-y-1 text-[11px] text-rose-700">
              {diff.map((item, idx) => (
                <li key={idx} className="font-mono text-[10px] leading-relaxed break-words">
                  {item}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="px-3 py-1.5 bg-slate-50/60 border-t border-slate-100 text-[10px] text-slate-500 flex items-center justify-between">
        <span>SOX 404 • DORA Art 9</span>
        <span className="font-mono">SHA-256</span>
      </div>
    </div>
  );
}
