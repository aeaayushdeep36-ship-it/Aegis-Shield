/**
 * forge-api.mjs — Controllable fake for the '@forge/api' SDK package.
 *
 * Models the parts of the Forge SDK the application actually uses:
 *   - api.asUser() / api.asApp() execution identities
 *   - requestJira / requestConfluence / requestTeamworkGraph
 *   - route`...` tagged template (which just interpolates its values)
 *
 * Every request is recorded so tests can assert on things like "the
 * comment was posted as the app, not as the user" — a distinction that is
 * security-relevant in this codebase.
 */

/** Every request made through this fake, in order. */
export const calls = [];

/**
 * Route handlers keyed by a substring of the request URL.
 * A handler receives ({ url, method, body, identity }) and returns either
 * a Response-like object or throws.
 */
let handlers = new Map();

/** Default response used when no handler matches. */
let fallback = null;

/** Reset all state between tests. */
export function __reset() {
  calls.length = 0;
  handlers = new Map();
  fallback = null;
}

/**
 * Register a handler for any request whose URL contains `match`.
 * The FIRST matching handler wins, so more specific patterns should be
 * registered first.
 *
 * @param {string|RegExp} match
 * @param {Function|object} handler - function(ctx) => response, or a static response
 */
export function __on(match, handler) {
  handlers.set(match, handler);
}

/** Set the response used when no handler matches. */
export function __default(response) {
  fallback = response;
}

/**
 * Build a Response-like object.
 *
 * @param {object} [opts]
 * @param {number} [opts.status=200]
 * @param {any} [opts.json] - JSON body
 * @param {string} [opts.text] - text body
 * @param {object} [opts.headers] - Response headers, e.g. { 'retry-after': '2' }
 */
export function __response({ status = 200, json, text, headers } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    // The real Fetch Response exposes headers via `headers.get(name)`.
    // A plain object is accepted too, so a test can pass either shape.
    headers: headers
      ? {
          get: (name) => {
            const wanted = String(name).toLowerCase();
            for (const [key, value] of Object.entries(headers)) {
              if (key.toLowerCase() === wanted) return Array.isArray(value) ? value[0] : value;
            }
            return null;
          },
          ...headers
        }
      : undefined,
    async json() {
      if (json === undefined) throw new Error('no json body');
      return json;
    },
    async text() {
      if (text !== undefined) return text;
      return json === undefined ? '' : JSON.stringify(json);
    }
  };
}

/**
 * Resolve a handler and produce a response.
 */
async function dispatch(url, method, body, identity) {
  for (const [match, handler] of handlers) {
    const hit = match instanceof RegExp ? match.test(url) : url.includes(match);
    if (!hit) continue;
    const result = typeof handler === 'function'
      ? await handler({ url, method, body, identity })
      : handler;
    return result;
  }
  if (fallback) {
    return typeof fallback === 'function' ? fallback({ url, method, body, identity }) : fallback;
  }
  return __response({ status: 404, text: `No fake handler for ${url}` });
}

/** The identity-aware request surface. */
function makeIdentity(identity) {
  return {
    requestJira: async (url, options = {}) => {
      calls.push({ product: 'jira', identity, url: String(url), method: options.method || 'GET', body: options.body });
      return dispatch(String(url), options.method || 'GET', options.body, identity);
    },
    requestConfluence: async (url, options = {}) => {
      calls.push({ product: 'confluence', identity, url: String(url), method: options.method || 'GET', body: options.body });
      return dispatch(String(url), options.method || 'GET', options.body, identity);
    },
    requestTeamworkGraph: async (query, variables, operationName) => {
      calls.push({ product: 'graph', identity, url: operationName, method: 'QUERY', body: { query, variables } });
      return dispatch(String(operationName), 'QUERY', { query, variables }, identity);
    }
  };
}

const api = {
  asUser: () => makeIdentity('user'),
  asApp: () => makeIdentity('app')
};

export default api;

/**
 * route`/path/${value}` — Forge's tagged template that escapes path
 * segments. For the fake, plain interpolation is sufficient.
 *
 * The real implementation interleaves the literal strings and the
 * substituted values in order: strings[0] + values[0] + strings[1] + ...
 */
export function route(strings, ...values) {
  let result = strings[0] ?? '';
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    result += (value === undefined ? '' : encodeURIComponent(String(value)));
    result += strings[i + 1] ?? '';
  }
  return result;
}
