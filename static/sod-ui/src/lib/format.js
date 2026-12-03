/**
 * format.js — Shared display formatting helpers for the Aegis Shield Custom UI.
 *
 * These helpers exist so that dates, hashes and file names are rendered
 * identically everywhere in the app (Issue Panel, Global Vault, hash card).
 * Keeping them in one place avoids the duplicated `new Date(...).toLocale...`
 * calls that previously drifted apart between components.
 *
 * Every helper is defensive: resolver payloads can be missing fields when a
 * backend call partially fails, and a formatting helper must never throw.
 */

/** Placeholder rendered whenever a value is missing or unparsable. */
export const EMPTY_VALUE = '—';

/**
 * toDate(value)
 *
 * Converts a resolver value (ISO string, epoch number or Date) into a valid
 * Date object. Returns `null` when the value is missing or unparsable so that
 * callers can render a placeholder instead of "Invalid Date".
 *
 * @param {string|number|Date|null|undefined} value
 * @returns {Date|null}
 */
export function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * formatDateTime(value)
 *
 * Human readable local timestamp WITH its timezone, e.g.
 * "3 Dec 2026, 11:49 AM UTC+1". Used for seal timestamps in the Issue Panel
 * and audit tables.
 *
 * WHY THE TIMEZONE IS SHOWN
 * -------------------------
 * The stored seal timestamp is ISO-8601 UTC. Rendering it in the
 * viewer's local zone WITHOUT saying which zone it is in produces
 * ambiguous audit evidence: two reviewers in different zones read the
 * same seal as two different moments, and neither reading matches the
 * value actually recorded. A timestamp without a timezone is not
 * evidence of when something happened.
 *
 * `dateStyle`/`timeStyle` cannot be combined with `timeZoneName` (the
 * platform rejects that combination), so the components are listed
 * explicitly.
 *
 * @param {string|number|Date|null|undefined} value
 * @returns {string}
 */
export function formatDateTime(value) {
  const date = toDate(value);
  if (!date) return EMPTY_VALUE;
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short'
    }).format(date);
  } catch (_) {
    return date.toISOString();
  }
}

/**
 * formatDateTimeUtc(value)
 *
 * Canonical UTC rendering, e.g. "3 Dec 2026, 11:49 UTC". Used where a
 * timestamp must be comparable across viewers — the audit table footer
 * and any value that is compared, sorted or diffed.
 *
 * @param {string|number|Date|null|undefined} value
 * @returns {string}
 */
export function formatDateTimeUtc(value) {
  const date = toDate(value);
  if (!date) return EMPTY_VALUE;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short'
    }).format(date);
  } catch (_) {
    return date.toISOString();
  }
}

/**
 * formatDate(value)
 *
 * Date-only rendering (no time component).
 *
 * @param {string|number|Date|null|undefined} value
 * @returns {string}
 */
export function formatDate(value) {
  const date = toDate(value);
  if (!date) return EMPTY_VALUE;
  try {
    return date.toLocaleDateString(undefined, { dateStyle: 'medium' });
  } catch (_) {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * formatTime(value)
 *
 * Time-only rendering WITH its timezone (used by the proof timeline, where
 * the day is already shown in the surrounding context).
 *
 * @param {string|number|Date|null|undefined} value
 * @returns {string}
 */
export function formatTime(value) {
  const date = toDate(value);
  if (!date) return EMPTY_VALUE;
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short'
    }).format(date);
  } catch (_) {
    return date.toISOString().slice(11, 16);
  }
}

/**
 * shortHash(hash, length = 16)
 *
 * Truncates a SHA-256 digest for compact display (KPIs, table cells).
 * The full digest is never modified — only the preview is shortened.
 *
 * @param {string|null|undefined} hash
 * @param {number} length
 * @returns {string}
 */
export function shortHash(hash, length = 16) {
  if (!hash || typeof hash !== 'string') return EMPTY_VALUE;
  if (hash.length <= length) return hash;
  return `${hash.slice(0, length)}…`;
}

/**
 * sanitizeFileNamePart(value)
 *
 * Reduces an arbitrary string (issue key, site name) to a safe file name
 * fragment. Only letters, digits, dash and underscore survive, which keeps
 * the generated download names valid on Windows, macOS and Linux.
 *
 * @param {string|null|undefined} value
 * @returns {string}
 */
export function sanitizeFileNamePart(value) {
  if (!value || typeof value !== 'string') return 'unknown';
  const cleaned = value
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    // Leading/trailing dots are stripped as well as dashes: a fragment of
    // "." or ".." is a directory reference in some filesystem contexts,
    // and there is no reason for a generated file name to begin or end
    // with one.
    .replace(/^[.\-]+|[.\-]+$/g, '');
  return cleaned || 'unknown';
}

/**
 * buildTimestampSlug(date = new Date())
 *
 * Builds a filesystem-safe ISO-like timestamp, e.g. "2026-12-03T11-49-00".
 * Colons are illegal in filenames on Windows, so they are replaced with
 * dashes.
 *
 * @param {Date} date
 * @returns {string}
 */
export function buildTimestampSlug(date = new Date()) {
  const safeDate = toDate(date) || new Date();
  return safeDate.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/:/g, '-');
}
