/**
 * forge-kvs.mjs — Controllable fake for the '@forge/kvs' SDK package.
 *
 * Provides an in-memory key-value store with the same surface the
 * application uses (get / set / delete), plus instrumentation:
 *
 *   - `__failNext` makes the next operation throw, so tests can verify
 *     that a KVS outage is handled rather than crashing a resolver.
 *   - `__store` exposes the raw backing map for assertions.
 */

/** The backing store: key → value. */
export const __store = new Map();

/** Number of upcoming operations that should throw. */
let __failCount = 0;

/**
 * Keys whose operations should ALWAYS throw, regardless of the fail
 * counter. `__failNext` is order-dependent — it fails whichever call
 * happens to be next — which makes it useless for simulating "this
 * particular seal record cannot be read" while the rest of the store
 * works normally. `__failKey` targets the key, not the call order.
 */
const __failKeys = new Set();

/** Reset all state between tests. */
export function __reset() {
  __store.clear();
  __failCount = 0;
  __failKeys.clear();
}

/** Make the next `count` operations throw. */
export function __failNext(count = 1) {
  __failCount = count;
}

/**
 * Make every operation on `key` throw, for as long as the key stays in
 * the set. Pass `null` to clear.
 *
 * @param {string|null} key
 */
export function __failKey(key) {
  if (key === null || key === undefined) {
    __failKeys.clear();
    return;
  }
  __failKeys.add(key);
}

function maybeFail(key) {
  if (__failKeys.has(key)) {
    throw new Error(`Simulated KVS failure for "${key}"`);
  }
  if (__failCount > 0) {
    __failCount -= 1;
    throw new Error('Simulated KVS failure');
  }
}

export const kvs = {
  async get(key) {
    maybeFail(key);
    return __store.has(key) ? __store.get(key) : undefined;
  },
  async set(key, value) {
    maybeFail(key);
    // Deep-copy so callers cannot mutate stored state by reference, which
    // would let a test observe aliasing bugs that KVS itself prevents.
    __store.set(key, structuredClone(value));
    return value;
  },
  async delete(key) {
    maybeFail(key);
    return __store.delete(key);
  },
  async getKeys() {
    maybeFail('__keys__');
    return Array.from(__store.keys());
  }
};

export default { kvs };
