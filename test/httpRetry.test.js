import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ATTEMPTS,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_DELAY_MS,
  RetryableHttpError,
  HttpError,
  isRetryableStatus,
  parseRetryAfter,
  readHeader,
  computeBackoffDelay,
  sleep,
  withRetry
} from '../src/services/httpRetry.js';

/**
 * HTTP RETRY BEHAVIOUR
 * --------------------
 * Aegis Shield reads shared Atlassian infrastructure, and that
 * infrastructure rate-limits, returns 5xx from unhappy edge nodes, and
 * occasionally drops a connection outright.
 *
 * The failure modes these tests exist to prevent are the ones that
 * would turn a transient blip into a security finding:
 *
 *   - FAIL OPEN. If a contributor list is silently emptied because a
 *     read failed, the approver looks clean and a Segregation of Duties
 *     conflict goes undetected. A retry that gives up silently must
 *     therefore leave the caller with the ERROR, never with an empty
 *     success.
 *
 *   - OVERSLEEPING THE FORGE BUDGET. Forge invocations have a hard
 *     execution limit. An unbounded `Retry-After: 3600` would not make
 *     the request succeed — it would make the invocation die of
 *     timeout, and the caller would receive a timeout instead of the
 *     fail-closed error it needs to raise an alert. A retry window we
 *     cannot afford is a reason to STOP, not a reason to sleep.
 *
 *   - RETRYING THE WRONG THING. A 404 or a 403 is permanent. Retrying
 *     it only burns the tenant's quota and delays the alert.
 *
 * Every test here injects a sleep function so the suite never spends
 * real time waiting, and so the exact delay the helper asked for can
 * be asserted rather than inferred.
 */

/**
 * Build a Response-like object with a plain-object header bag.
 *
 * @param {number} status
 * @param {Record<string, string|string[]>} [headers]
 */
function response(status, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { ...headers }
  };
}

/**
 * Build a Response-like object whose headers expose the standard
 * `headers.get(name)` accessor, the shape Atlassian's fetch wrapper
 * returns.
 *
 * @param {number} status
 * @param {Record<string, string>} [headerMap]
 */
function responseWithHeaderAccessor(status, headerMap = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get(name) {
        const wanted = String(name).toLowerCase();
        for (const key of Object.keys(headerMap)) {
          if (key.toLowerCase() === wanted) return headerMap[key];
        }
        return null;
      }
    }
  };
}

/** A sleep function that records every wait instead of performing it. */
function recordingSleep() {
  const waits = [];
  const sleepFn = async (ms) => {
    waits.push(ms);
  };
  return { waits, sleepFn };
}

/* ------------------------------------------------------------------ */
/* Module surface                                                      */
/* ------------------------------------------------------------------ */

test('the module publishes the documented retry defaults', () => {
  // These constants are the contract every REST client relies on. If
  // they drift, a client that tuned its own expectations silently
  // changes its behaviour.
  assert.equal(DEFAULT_ATTEMPTS, 3);
  assert.equal(DEFAULT_BASE_DELAY_MS, 250);
  assert.equal(DEFAULT_MAX_DELAY_MS, 5_000);
});

test('the typed errors carry the information the caller needs to fail closed', () => {
  // A caller that cannot tell "the page is gone" from "the service is
  // down" cannot decide whether it has found drift or merely lost
  // sight of the resource.
  const cause = new Error('socket hang up');
  const transport = new RetryableHttpError('connection reset', cause);
  assert.equal(transport.name, 'RetryableHttpError');
  assert.equal(transport.message, 'connection reset');
  assert.equal(transport.cause, cause);
  assert.ok(transport instanceof Error);

  const http = new HttpError('read failed', {
    status: 404,
    body: 'not found',
    operation: 'getIssue'
  });
  assert.equal(http.name, 'HttpError');
  assert.equal(http.status, 404);
  assert.equal(http.body, 'not found');
  assert.equal(http.operation, 'getIssue');
  assert.match(http.message, /read failed/);

  const bare = new HttpError('read failed');
  assert.equal(bare.status, undefined);
  assert.equal(bare.body, '');
  assert.equal(bare.operation, undefined);
});

/* ------------------------------------------------------------------ */
/* isRetryableStatus                                                   */
/* ------------------------------------------------------------------ */

test('a rate limit and every server error are treated as retryable', () => {
  assert.equal(isRetryableStatus(429), true, '429 is the explicit back-off signal');
  for (const status of [500, 502, 503, 599]) {
    assert.equal(isRetryableStatus(status), true, `${status} is a transient server failure`);
  }
});

test('a permanent client error is never retried', () => {
  // 403 is the one that matters most here: a Forge app that lacks a
  // scope will get 403 forever, and retrying it delays the alert that
  // the permission is missing.
  for (const status of [400, 401, 403, 404]) {
    assert.equal(isRetryableStatus(status), false, `${status} cannot be fixed by waiting`);
  }
});

test('a successful status is never retried', () => {
  assert.equal(isRetryableStatus(200), false);
  assert.equal(isRetryableStatus(204), false);
  assert.equal(isRetryableStatus(302), false);
});

test('a non-numeric status is never retried', () => {
  // A missing or malformed status means we do not know what happened.
  // Guessing "retry" is exactly the fail-open behaviour this module
  // exists to prevent.
  for (const status of [undefined, null, '429', '500', NaN, Infinity, -Infinity, {}, []]) {
    assert.equal(isRetryableStatus(status), false, `${String(status)} is not a retryable status`);
  }
});

/* ------------------------------------------------------------------ */
/* parseRetryAfter                                                      */
/* ------------------------------------------------------------------ */

test('a numeric Retry-After value is interpreted as a number of seconds', () => {
  assert.equal(parseRetryAfter('120'), 120_000);
  assert.equal(parseRetryAfter(' 30 '), 30_000);
  assert.equal(parseRetryAfter(5), 5_000);
});

test('an HTTP-date Retry-After is interpreted as an absolute instant', () => {
  const now = Date.parse('2026-12-03T00:00:00.000Z');
  const future = new Date(now + 90_000).toUTCString();
  assert.equal(parseRetryAfter(future, now), 90_000);
});

test('a Retry-After date in the past means retry immediately, not a negative wait', () => {
  // A negative sleep is a bug waiting to happen: `setTimeout` treats it
  // as zero, but any accounting that adds the delay up would go
  // backwards.
  const now = Date.parse('2026-12-03T00:00:00.000Z');
  const past = new Date(now - 90_000).toUTCString();
  assert.equal(parseRetryAfter(past, now), 0);
});

test('a missing or unparsable Retry-After falls back to the exponential backoff', () => {
  assert.equal(parseRetryAfter(null), null);
  assert.equal(parseRetryAfter(undefined), null);
  assert.equal(parseRetryAfter(''), null);
  assert.equal(parseRetryAfter('   '), null);
  assert.equal(parseRetryAfter('soon'), null);
  assert.equal(parseRetryAfter('not-a-date'), null);
});

test('a Retry-After of zero seconds is honoured as an immediate retry', () => {
  // Zero is a real instruction — "come back now" — and must not be
  // confused with "no instruction at all".
  assert.equal(parseRetryAfter('0'), 0);
});

/* ------------------------------------------------------------------ */
/* readHeader                                                          */
/* ------------------------------------------------------------------ */

test('a header is read through the standard headers.get accessor', () => {
  const res = responseWithHeaderAccessor(429, { 'Retry-After': '120' });
  assert.equal(readHeader(res, 'Retry-After'), '120');
  assert.equal(readHeader(res, 'retry-after'), '120');
});

test('a header is read from a plain header object', () => {
  const res = response(429, { 'Retry-After': '120' });
  assert.equal(readHeader(res, 'Retry-After'), '120');
});

test('a header name is matched case-insensitively', () => {
  // HTTP header names are case-insensitive, and Atlassian does not
  // promise a particular casing, so a client that only recognises
  // "Retry-After" would miss a "retry-after" header entirely.
  assert.equal(readHeader(response(429, { 'retry-after': '120' }), 'Retry-After'), '120');
  assert.equal(readHeader(response(429, { 'RETRY-AFTER': '120' }), 'Retry-After'), '120');
  assert.equal(readHeader(response(429, { 'Retry-After': '120' }), 'RETRY-AFTER'), '120');
});

test('an absent header reads as null', () => {
  assert.equal(readHeader(response(429, { 'Content-Type': 'application/json' }), 'Retry-After'), null);
  assert.equal(readHeader(responseWithHeaderAccessor(429, {}), 'Retry-After'), null);
});

test('a response with no headers reads as null', () => {
  assert.equal(readHeader({}, 'Retry-After'), null);
  assert.equal(readHeader({ headers: null }, 'Retry-After'), null);
  assert.equal(readHeader({ headers: {} }, 'Retry-After'), null);
  assert.equal(readHeader(null, 'Retry-After'), null);
  assert.equal(readHeader(undefined, 'Retry-After'), null);
});

test('a repeated header reads as its first value', () => {
  const res = response(200, { 'X-Trace': ['first', 'second'] });
  assert.equal(readHeader(res, 'X-Trace'), 'first');
});

/* ------------------------------------------------------------------ */
/* computeBackoffDelay                                                 */
/* ------------------------------------------------------------------ */

test('a backoff delay never exceeds the configured maximum', () => {
  // An uncapped exponential backoff turns attempt six into a sleep of
  // over a minute inside a Forge function with its own execution limit.
  for (const attempt of [1, 2, 3, 6, 10, 20]) {
    const delay = computeBackoffDelay(attempt, {
      baseDelayMs: 100,
      maxDelayMs: 1_000,
      random: () => 1
    });
    assert.ok(delay <= 1_000, `attempt ${attempt} produced ${delay}ms`);
  }
});

test('a backoff delay never collapses below the jitter floor', () => {
  // Jitter exists to spread concurrent callers apart, but a jitter of
  // [0, capped] can land on ~0ms and defeat the backoff entirely.
  // Keeping the lower bound at half of the capped value preserves a
  // real pause.
  for (const attempt of [1, 2, 3, 6, 10]) {
    const capped = Math.min(1_000, 100 * 2 ** (attempt - 1));
    const delay = computeBackoffDelay(attempt, {
      baseDelayMs: 100,
      maxDelayMs: 1_000,
      random: () => 0
    });
    assert.ok(delay >= capped / 2, `attempt ${attempt} produced ${delay}ms, floor is ${capped / 2}ms`);
  }
});

test('the backoff delay grows with the attempt number', () => {
  const options = { baseDelayMs: 100, maxDelayMs: 5_000, random: () => 0 };
  const first = computeBackoffDelay(1, options);
  const second = computeBackoffDelay(2, options);
  assert.ok(second > first, `attempt 2 (${second}ms) did not grow past attempt 1 (${first}ms)`);
});

test('the backoff delay is deterministic for a fixed injected random source', () => {
  const options = { baseDelayMs: 100, maxDelayMs: 5_000, random: () => 0.42 };
  assert.equal(computeBackoffDelay(3, options), computeBackoffDelay(3, options));

  const low = computeBackoffDelay(3, { baseDelayMs: 100, maxDelayMs: 5_000, random: () => 0 });
  const high = computeBackoffDelay(3, { baseDelayMs: 100, maxDelayMs: 5_000, random: () => 1 });
  assert.notEqual(low, high);
});

test('the backoff delay uses the injected base delay', () => {
  // A client with a stricter or lazier backoff must be able to say so
  // without the helper hard-coding its own preference.
  assert.equal(
    computeBackoffDelay(1, { baseDelayMs: 2_000, maxDelayMs: 10_000, random: () => 0 }),
    1_000
  );
  assert.equal(
    computeBackoffDelay(1, { baseDelayMs: 100, maxDelayMs: 10_000, random: () => 0 }),
    50
  );
  // And the module default applies when nothing is injected.
  assert.equal(
    computeBackoffDelay(1, { random: () => 0 }),
    DEFAULT_BASE_DELAY_MS / 2
  );
});

/* ------------------------------------------------------------------ */
/* withRetry                                                           */
/* ------------------------------------------------------------------ */

test('a successful operation is returned without a retry', async () => {
  const { waits, sleepFn } = recordingSleep();
  let calls = 0;

  const result = await withRetry(async () => {
    calls += 1;
    return response(200, { 'Retry-After': '1' });
  }, { sleepFn });

  assert.equal(calls, 1);
  assert.equal(result.status, 200);
  assert.deepEqual(waits, []);
});

test('a rate-limited operation is retried until it succeeds', async () => {
  const { waits, sleepFn } = recordingSleep();
  let calls = 0;

  const result = await withRetry(async () => {
    calls += 1;
    return calls === 1 ? response(429) : response(200);
  }, { sleepFn });

  assert.equal(calls, 2);
  assert.equal(result.status, 200);
  assert.equal(waits.length, 1);
});

test('a server error is retried', async () => {
  const { waits, sleepFn } = recordingSleep();
  let calls = 0;

  const result = await withRetry(async () => {
    calls += 1;
    return calls === 1 ? response(500) : response(200);
  }, { sleepFn });

  assert.equal(calls, 2);
  assert.equal(result.status, 200);
  assert.equal(waits.length, 1);
});

test('a missing resource is not retried', async () => {
  // A 404 will still be a 404 next second. Retrying it only burns
  // quota and delays the alert.
  const { waits, sleepFn } = recordingSleep();
  let calls = 0;

  const result = await withRetry(async () => {
    calls += 1;
    return response(404);
  }, { sleepFn });

  assert.equal(calls, 1);
  assert.equal(result.status, 404);
  assert.deepEqual(waits, []);
});

test('a forbidden resource is not retried', async () => {
  // A missing scope is a permanent condition, and it is the condition
  // an operator most needs to hear about quickly.
  const { waits, sleepFn } = recordingSleep();
  let calls = 0;

  const result = await withRetry(async () => {
    calls += 1;
    return response(403);
  }, { sleepFn });

  assert.equal(calls, 1);
  assert.equal(result.status, 403);
  assert.deepEqual(waits, []);
});

test('the last transport error is re-thrown when every attempt fails', async () => {
  // The caller must receive the real cause of the failure — the
  // original error, not a generic wrapper — so that it can fail
  // closed and say what actually went wrong.
  const errors = [
    new RetryableHttpError('connection reset (1)'),
    new RetryableHttpError('connection reset (2)'),
    new RetryableHttpError('connection reset (3)')
  ];
  const { waits, sleepFn } = recordingSleep();
  let calls = 0;

  await assert.rejects(
    () => withRetry(async () => {
      calls += 1;
      throw errors[calls - 1];
    }, { attempts: 3, sleepFn }),
    (err) => err === errors[2]
  );

  assert.equal(calls, 3);
  assert.equal(waits.length, 2, 'a wait is only useful between attempts');
});

test('the attempt count is capped at the configured number of attempts', async () => {
  // An unbounded retry loop turns a sustained outage into an infinite
  // Forge invocation.
  const { waits, sleepFn } = recordingSleep();
  let calls = 0;

  const result = await withRetry(async () => {
    calls += 1;
    return response(503);
  }, { attempts: 4, sleepFn });

  assert.equal(calls, 4);
  assert.equal(result.status, 503, 'the final response is returned unchanged');
  assert.equal(waits.length, 3);

  let throwCalls = 0;
  await assert.rejects(
    () => withRetry(async () => {
      throwCalls += 1;
      throw new Error('always down');
    }, { attempts: 2, sleepFn }),
    /always down/
  );
  assert.equal(throwCalls, 2);
});

test('a Retry-After within the budget is honoured exactly', async () => {
  // Atlassian sends Retry-After on 429 and it is authoritative:
  // ignoring it and retrying "soon" is how a client gets its access
  // suspended.
  const { waits, sleepFn } = recordingSleep();
  let calls = 0;

  const result = await withRetry(async () => {
    calls += 1;
    return calls === 1 ? response(429, { 'Retry-After': '2' }) : response(200);
  }, { sleepFn, maxDelayMs: DEFAULT_MAX_DELAY_MS });

  assert.equal(calls, 2);
  assert.equal(result.status, 200);
  assert.deepEqual(waits, [2_000], 'the server-specified 2s wait must be used verbatim');
});

test('a Retry-After beyond the budget gives up without sleeping', async () => {
  // THIS IS THE IMPORTANT CASE. A `Retry-After: 3600` would make the
  // Forge invocation sleep for an hour. Forge has a hard execution
  // limit, so the invocation would not wait politely — it would burn
  // its whole budget and be killed, and the caller would get a
  // timeout instead of the fail-closed error it needs. A retry window
  // we cannot afford is a reason to STOP, not a reason to sleep.
  const { waits, sleepFn } = recordingSleep();
  let calls = 0;

  const result = await withRetry(async () => {
    calls += 1;
    return response(429, { 'Retry-After': '3600' });
  }, { sleepFn, maxDelayMs: DEFAULT_MAX_DELAY_MS });

  assert.equal(calls, 1, 'the operation must not be attempted again');
  assert.equal(result.status, 429, 'the caller receives the 429 and can fail closed on it');
  assert.deepEqual(waits, [], 'no sleep may be attempted for an unaffordable Retry-After');
});

test('the injected sleep function is used instead of real time', async () => {
  // The whole point of the seam is that a test asserting "it waited
  // 2 seconds" finishes instantly and still proves the wait was 2
  // seconds.
  const { waits, sleepFn } = recordingSleep();
  await sleep(1_234, sleepFn);
  assert.deepEqual(waits, [1_234]);
});
