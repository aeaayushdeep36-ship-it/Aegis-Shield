import React from 'react';
import {
  CircleCheckBig,
  OctagonAlert,
  ShieldAlert,
  ShieldCheck,
  CircleSlash,
  FlaskConical,
  CircleHelp
} from 'lucide-react';

/**
 * StatusBadge — single source of truth for compliance status pills.
 *
 * The Issue Panel banner, the Global Vault audit matrix and the proof
 * timeline all render the same seal states. Previously each component
 * hard-coded its own colours, which made it easy to introduce a state that
 * looked different in the sidebar and in the global page.
 *
 * Every tone keeps the label text on the light background at or above the
 * WCAG AA contrast ratio (all label colours are the 700/800/900 shades, not
 * the 400 shades that failed contrast in the original build).
 */

/** Tone → Tailwind classes. Full class names are literal so Tailwind can see them. */
const TONE_CLASSES = {
  emerald: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  rose: 'bg-rose-50 text-rose-800 border-rose-300',
  amber: 'bg-amber-50 text-amber-900 border-amber-300',
  slate: 'bg-slate-100 text-slate-700 border-slate-300',
  indigo: 'bg-indigo-50 text-indigo-800 border-indigo-300'
};

/**
 * SEAL_STATUS_META — canonical label + tone for each known seal status.
 * `UNKNOWN` is the fallback for statuses the backend may add later.
 */
export const SEAL_STATUS_META = {
  SEALED: { label: 'SEALED & INTACT', tone: 'emerald', Icon: CircleCheckBig },
  CLEARED: { label: 'CLEARED', tone: 'emerald', Icon: ShieldCheck },
  TAMPERED: { label: 'TAMPERED', tone: 'rose', Icon: OctagonAlert },
  SOD_CONFLICT: { label: 'SOD BLOCKED', tone: 'amber', Icon: ShieldAlert },
  // "Could not determine" is its own state, not a variant of TAMPERED and
  // not a pass. It is rendered in indigo so it can never be mistaken for
  // either the green "verified" pill or the red "tampered" pill.
  INDETERMINATE: { label: 'COULD NOT VERIFY', tone: 'indigo', Icon: CircleHelp },
  UNSEALED: { label: 'UNSEALED', tone: 'slate', Icon: CircleSlash },
  ERROR: { label: 'ERROR', tone: 'rose', Icon: OctagonAlert },
  DEMO: { label: 'DEMO', tone: 'indigo', Icon: FlaskConical },
  UNKNOWN: { label: 'UNKNOWN', tone: 'slate', Icon: CircleHelp }
};

/**
 * getStatusMeta(status)
 *
 * Normalises an arbitrary backend status string into badge metadata.
 *
 * @param {string|null|undefined} status
 * @returns {{ label: string, tone: string, Icon: React.ComponentType }}
 */
export function getStatusMeta(status) {
  if (!status) return SEAL_STATUS_META.UNKNOWN;
  return SEAL_STATUS_META[String(status).toUpperCase()] || SEAL_STATUS_META.UNKNOWN;
}

/**
 * StatusBadge
 *
 * @param {object} props
 * @param {string} [props.status]   Canonical status key (SEALED, TAMPERED, …)
 * @param {string} [props.label]    Overrides the canonical label
 * @param {string} [props.tone]     Overrides the canonical tone
 * @param {boolean} [props.withIcon] Render the status icon (default true)
 * @param {string} [props.className] Extra classes for the wrapper
 */
export default function StatusBadge({
  status,
  label,
  tone,
  withIcon = true,
  className = ''
}) {
  const meta = getStatusMeta(status);
  const Icon = meta.Icon;
  const toneClasses = TONE_CLASSES[tone || meta.tone] || TONE_CLASSES.slate;

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap ${toneClasses} ${className}`}
    >
      {withIcon && Icon ? <Icon className="w-3 h-3 shrink-0" aria-hidden="true" /> : null}
      {label || meta.label}
    </span>
  );
}
