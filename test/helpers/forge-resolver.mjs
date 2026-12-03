/**
 * forge-resolver.mjs — Controllable fake for the '@forge/resolver' SDK package.
 *
 * This fake mirrors the REAL package's contract exactly, because the
 * contract is where the bugs live. The real `@forge/resolver`:
 *
 *   - `define(functionKey, cb)` REJECTS a non-function callback and
 *     REJECTS a duplicate key.
 *   - `getDefinitions()` returns a single FUNCTION — the dispatcher — not
 *     an object of handlers. Forge invokes that one function with
 *     `{ call: { functionKey, payload, jobId }, context }` and the
 *     dispatcher looks the operation up by `functionKey`.
 *   - An unknown `functionKey` THROWS "Resolver has no definition for
 *     '<key>'". It does not return undefined.
 *   - The dispatcher injects `context.accountId` from
 *     `backendRuntimePayload.principal.accountId`.
 *   - An object result is sanitised through JSON round-tripping.
 *
 * An earlier version of this fake returned a plain OBJECT of handlers.
 * That made every test call `uiResolverHandler.approveAndSeal(...)`
 * directly, which means the dispatch path — the one the frontend
 * actually uses, and the one that throws on a typo'd operation name —
 * was never exercised. A frontend that invoked a misspelled operation
 * name would have passed every test and failed in production.
 */

export default class Resolver {
  constructor() {
    this.definitions = {};
  }

  define(functionKey, cb) {
    if (!cb || typeof cb !== 'function') {
      throw new Error(
        `Resolver definition '${functionKey}' callback must be a 'function'. Received '${typeof cb}'.`
      );
    }
    if (functionKey in this.definitions) {
      throw new Error(`Resolver definition '${functionKey}' already exists.`);
    }
    this.definitions[functionKey] = cb;
    return this;
  }

  getFunction(functionKey) {
    if (functionKey in this.definitions) {
      return this.definitions[functionKey];
    }
    throw new Error(`Resolver has no definition for '${functionKey}'.`);
  }

  sanitizeObject(object) {
    return JSON.parse(JSON.stringify(object));
  }

  getDefinitions() {
    return async ({ call: { functionKey, payload, jobId }, context }, backendRuntimePayload) => {
      const cb = this.getFunction(functionKey);
      const result = await cb({
        payload: payload || {},
        context: {
          ...context,
          installContext: backendRuntimePayload?.installContext,
          accountId: backendRuntimePayload?.principal?.accountId ?? context?.accountId,
          license: backendRuntimePayload?.license,
          jobId,
          installation: backendRuntimePayload?.installation
        }
      });
      if (typeof result === 'object' && result !== null) {
        return this.sanitizeObject(result);
      }
      return result;
    };
  }
}

/**
 * callResolver(handler, functionKey, request, context)
 *
 * Invoke a resolver through the real dispatch contract, exactly as the
 * Forge bridge does. Tests should use THIS rather than reaching into
 * the handler map, so that an unknown operation name fails the test
 * exactly as it would fail in production.
 *
 * `request` may be either a bare payload or a `{ payload, context }`
 * object — the latter is what the resolver handlers themselves receive,
 * and is what the tests already read most naturally.
 *
 * @param {Function} handler - The value returned by getDefinitions()
 * @param {string} functionKey - The operation name the frontend invokes
 * @param {object} [request] - A payload, or a `{ payload, context }` object
 * @param {object} [context] - Used only when `request` is a bare payload
 * @returns {Promise<any>}
 */
export async function callResolver(handler, functionKey, request = {}, context = {}) {
  const hasEnvelope = request
    && typeof request === 'object'
    && ('payload' in request || 'context' in request);

  const payload = hasEnvelope ? (request.payload ?? {}) : (request ?? {});
  const ctx = hasEnvelope ? (request.context ?? {}) : (context ?? {});

  return handler({ call: { functionKey, payload }, context: ctx });
}
