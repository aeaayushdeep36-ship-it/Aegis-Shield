/**
 * httpRetry.js — Aegis Shield shared HTTP resilience helpers
 *
 * Atlassian Cloud APIs are shared infrastructure. They rate-limit, they
 * return 5xx when a regional edge is unhappy, and they occasionally drop
 * a connection outright. A single transient blip must not:
 *
 *   - silently empty a contributor list (which would grant clearance to
 *     somebody who actually contributed — a fail-open SoD bypass), and
 *   - hammer the API with an immediate re-request, which is exactly how
 *     a rate limit gets escalated into an outage.
 *
 * This module provides ONE dependency-free retry helper used by every
 * REST client in the app, so the backoff behaviour is uniform and
 * auditable.
 *
 * DESIGN RULES
 * ------------
 *  1. Retry ONLY on transient failures:
 *       - HTTP 429 (rate limited)
 *       - HTTP 5xx (server / gateway / edge failure)
 *       - network-level errors (the request threw before a response
 *         arrived — DNS, TLS, socket reset, timeout)
 *     A 4xx other than 429 means the request itself is wrong (bad key,
 *     missing permission, malformed payload). Retrying it cannot help and
 *     only burns quota, so it is NEVER retried.
 *
 *  2. Honour `Retry-After` when the server sends it. Atlassian sends
 *     this header on 429 responses and it is authoritative — ignoring it
 *     and retrying "soon" is how a client gets its access suspended.
 *
 *  3. Exponential backoff with jitter. Exponential alone synchronises
 *     every concurrent caller onto the same retry instant (a thundering
 *     herd); jitter spreads them out.
 *
 *  4. Bounded attempts. An unbounded retry loop turns a sustained outage
 *     into an infinite Forge invocation.
 *
 *  5. READS ONLY. This helper is applied to GET-style reads. Writes are
 *     NOT retried automatically because a retried write can duplicate a
 *     side effect (two Jira issues, two Confluence pages).
 */

/**
 * Default number of attempts (1 initial + 2 retries).
 */
export const DEFAULT_ATTEMPTS = 3;

/**
 * Base delay for the exponential backoff, in milliseconds.
 */
export const DEFAULT_BASE_DELAY_MS = 250;

/**
 * Upper bound on any single backoff delay, in milliseconds. Without this
 * cap, attempt 6 of an exponential backoff would sleep for over a minute
 * inside a Forge function that has its own execution time limit.
 */
export const DEFAULT_MAX_DELAY_MS = 5_000;

/**
 * RetryableHttpError — A transport-level failure (the request never
 * produced an HTTP response).
 *
 * Atlassian's fetch wrapper throws rather than returning a response for
 * connection-level problems, so we need to recognise those and treat
 * them as retryable.
 */
export class RetryableHttpError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'RetryableHttpError';
    this.cause = cause;
  }
}

/**
 * isRetryableStatus(status)
 *
 * Decide whether an HTTP status code represents a transient condition.
 *
 * @param {number} status
 * @returns {boolean} true for 429 and any 5xx
 */
export function isRetryableStatus(status) {
  if (!Number.isFinite(status)) return false;
  // 429 — too many requests. The server explicitly asked us to back off.
  if (status === 429) return true;
  // 5xx — the server failed to handle a request it accepted. Transient
  // in the overwhelming majority of cases (edge restarts, deploys).
  if (status >= 500 && status <= 599) return true;
  // Everything else — including 403 and 404 — is a permanent condition.
  // Retrying it cannot change the outcome.
  return false;
}

/**
 * parseRetryAfter(value, now)
 *
 * Parse a `Retry-After` header value into milliseconds to wait.
 *
 * The header may be either a number of seconds ("120") or an HTTP-date
 * ("Wed, 21 Oct 2015 07:28:00 GMT"). Both forms are handled. An
 * unparseable or negative value yields null, which means "fall back to
 * the exponential backoff".
 *
 * @param {string|null|undefined} value
 * @param {number} [now] - Current epoch millis (injectable for tests)
 * @returns {number|null} Milliseconds to wait, or null when not usable
 */
export function parseRetryAfter(value, now = Date.now()) {
  if (value === null || value === undefined) return null;

  const asString = String(value).trim();
  if (!asString) return null;

  // Numeric form: seconds.
  if (/^\d+$/.test(asString)) {
    const seconds = Number(asString);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return seconds * 1000;
  }

  // HTTP-date form.
  const asDate = Date.parse(asString);
  if (Number.isFinite(asDate)) {
    const delta = asDate - now;
    // A date in the past means "retry now", not "wait negative time".
    return delta > 0 ? delta : 0;
  }

  return null;
}

/**
 * HttpError — A typed error carrying the HTTP status of a failed read.
 *
 * WHY A TYPED ERROR
 * -----------------
 * "The page could not be read" is not one condition, it is several, and
 * the caller must be able to tell them apart:
 *
 *   404 — the resource is gone (or was never visible to this app).
 *   403 — the resource exists but this identity may not read it.
 *   5xx / timeout — the service is unavailable; the resource's state is
 *         simply unknown.
 *
 * A caller that only sees "it failed" must treat every case as
 * INDETERMINATE. A caller that can see the STATUS can distinguish a
 * deleted resource from an outage — which is the difference between a
 * real drift finding and a false accusation.
 *
 * The status is ALSO included in the message so that log output and
 * simple substring assertions remain useful.
 */
export class HttpError extends Error {
  /**
   * @param {string} message
   * @param {object} [details]
   * @param {number} [details.status] - HTTP status code
   * @param {string} [details.body] - Response body (truncated)
   * @param {string} [details.operation] - Name of the failing operation
   */
  constructor(message, details = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = Number.isFinite(details.status) ? details.status : undefined;
    this.body = details.body ?? '';
    this.operation = details.operation ?? undefined;
  }
}

/**
 * readHeader(response, name)
 *
 * Read a header from a Fetch Response without assuming the exact shape
 * of the object the Forge SDK returns. Atlassian's response exposes a
 * standard `headers.get()`; the test fakes may expose a plain object.
 *
 * @param {object} response
 * @param {string} name
 * @returns {string|null}
 */
export function readHeader(response, name) {
  const headers = response?.headers;
  if (!headers) return null;

  if (typeof headers.get === 'function') {
    try {
      return headers.get(name) ?? null;
    } catch (_) {
      return null;
    }
  }

  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      const value = headers[key];
      return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
    }
  }
  return null;
}

/**
 * computeBackoffDelay(attempt, options)
 *
 * Exponential backoff with full jitter.
 *
 * delay = min(maxDelay, base * 2^(attempt - 1)), then a random fraction
 * of that value is applied so that concurrent callers do not all wake up
 * at the same instant.
 *
 * @param {number} attempt - 1-based number of the attempt that just failed
 * @param {object} [options]
 * @param {number} [options.baseDelayMs]
 * @param {number} [options.maxDelayMs]
 * @param {() => number} [options.random] - Injectable RNG (tests)
 * @returns {number} Milliseconds to wait before the next attempt
 */
export function computeBackoffDelay(attempt, options = {}) {
  const base = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const max = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const random = options.random ?? Math.random;

  const exponential = base * Math.pow(2, Math.max(0, attempt - 1));
  const capped = Math.min(max, exponential);

  // Full jitter: keep a random point inside [capped/2, capped]. A pure
  // random-in-[0, capped] can collapse to ~0ms and defeat the backoff
  // entirely; keeping the lower bound at half preserves a real pause.
  const jitterFloor = capped / 2;
  return Math.round(jitterFloor + random() * (capped - jitterFloor));
}

/**
 * sleep(ms)
 *
 * Promise-based delay. Injectable so tests do not spend real time
 * waiting.
 *
 * @param {number} ms
 * @param {(ms: number) => Promise<void>} [sleepFn]
 * @returns {Promise<void>}
 */
export function sleep(ms, sleepFn) {
  const wait = sleepFn ?? ((value) => new Promise((resolve) => setTimeout(resolve, value)));
  return wait(ms);
}

/**
 * withRetry(operation, options)
 *
 * Run an operation, retrying transient failures with exponential backoff
 * and jitter.
 *
 * The operation is expected to RETURN a response object. The helper
 * inspects `response.ok` / `response.status` and decides whether to
 * retry. The final response — success or permanent failure — is returned
 * to the caller unchanged, so the caller keeps full control over how a
 * failure is surfaced (throw, return null, return a structured result).
 *
 * A thrown error is treated as a transport failure and retried; the
 * error from the LAST attempt is re-thrown if every attempt fails.
 *
 * @param {() => Promise<object>} operation - Produces a Response-like object
 * @param {object} [options]
 * @param {number} [options.attempts] - Total attempts including the first
 * @param {number} [options.baseDelayMs]
 * @param {number} [options.maxDelayMs]
 * @param {() => number} [options.random] - Injectable RNG
 * @param {(ms: number) => Promise<void>} [options.sleepFn] - Injectable sleep
 * @param {number} [options.now] - Injectable clock (for Retry-After parsing)
 * @param {string} [options.label] - Used in the warning message
 * @returns {Promise<object>} The final response
 */
export async function withRetry(operation, options = {}) {
  const attempts = Math.max(1, options.attempts ?? DEFAULT_ATTEMPTS);
  const label = options.label || 'request';
  const now = options.now ?? (() => Date.now());

  let lastError = null;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    let response;

    try {
      response = await operation();
    } catch (err) {
      // A thrown error means the request never completed — a transport
      // failure. That is transient by nature, so it is retried.
      lastError = err;

      if (attempt >= attempts) break;

      const delay = computeBackoffDelay(attempt, options);
      console.warn(
        `[Aegis Retry] ${label} threw on attempt ${attempt}/${attempts}: ${err?.message}. ` +
        `Retrying in ${delay}ms.`
      );
      await sleep(delay, options.sleepFn);
      continue;
    }

    const status = response?.status;
    if (!isRetryableStatus(status) || attempt >= attempts) {
      return response;
    }

    // The server told us when to come back — honour it verbatim, but
    // ONLY if we can afford to wait that long.
    //
    // A `Retry-After: 3600` (or an HTTP-date an hour out) would make
    // the Forge invocation sleep for an hour. Forge functions have a
    // hard execution limit, so the invocation would not "wait
    // politely" — it would burn its whole budget and be killed, and the
    // caller would get a timeout instead of the fail-closed error it
    // needs. A Retry-After we cannot afford to honour is therefore a
    // reason to STOP, not a reason to sleep: we return the final
    // response and let the caller fail closed on the 429/5xx.
    const retryAfterMs = parseRetryAfter(readHeader(response, 'retry-after'), now());
    const cap = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;

    if (retryAfterMs !== null && retryAfterMs > cap) {
      console.warn(
        `[Aegis Retry] ${label} asked us to wait ${retryAfterMs}ms, which exceeds the ` +
        `${cap}ms budget — giving up without retrying.`
      );
      return response;
    }

    const delay = retryAfterMs !== null
      ? retryAfterMs
      : computeBackoffDelay(attempt, options);

    console.warn(
      `[Aegis Retry] ${label} returned ${status} on attempt ${attempt}/${attempts}. ` +
      `Retrying in ${delay}ms${retryAfterMs !== null ? ' (Retry-After honoured)' : ''}.`
    );
    await sleep(delay, options.sleepFn);
  }

  // Every attempt threw. Surface the last transport error to the caller.
  throw lastError ?? new Error(`[Aegis Retry] ${label} failed after ${attempts} attempts`);
}
