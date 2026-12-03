/**
 * forge-bridge.mjs — Controllable fake for the '@forge/bridge' SDK package.
 *
 * The UI's URL helpers route every navigation through the bridge router
 * rather than `window.open` / `window.location`. That is the control that
 * keeps a resolver-supplied URL from becoming an open redirect or a
 * `javascript:` execution, so it needs to be testable.
 *
 * The fake records what was asked of it, so a test can assert BOTH that
 * an unsafe URL was refused AND that nothing was dispatched.
 *
 * `router.navigate` and `router.open` are plain functions, not methods
 * that depend on `this`: the production code calls them detached
 * (`safeRouterCall(router.navigate, ...)`), so a fake that relied on
 * `this` would behave differently from the real SDK.
 */

/** Every call made to the router, in order. */
export const calls = [];

/** When set, the next router call rejects with this error. */
let nextError = null;

/** Reset all state between tests. */
export function __reset() {
  calls.length = 0;
  nextError = null;
}

/** Make the next router call reject. */
export function __failNext(message = 'navigation refused') {
  nextError = new Error(message);
}

/**
 * The navigation targets the real SDK exposes. The production code
 * compares against these values, so the fake must use the SAME values.
 */
export const NavigationTarget = {
  Issue: 'Issue',
  ContentView: 'ContentView'
};

function record(method, args) {
  if (nextError) {
    const err = nextError;
    nextError = null;
    return Promise.reject(err);
  }
  calls.push({ method, args });
  return Promise.resolve();
}

export const router = {
  open: (...args) => record('open', args),
  navigate: (...args) => record('navigate', args)
};

export default { router, NavigationTarget };
