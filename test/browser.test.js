import test from 'node:test';
import assert from 'node:assert/strict';
import {
  copyTextToClipboard,
  selectElementText,
  downloadJsonFile
} from '../static/sod-ui/src/lib/browser.js';

/**
 * The clipboard and download helpers are the only place the UI touches
 * browser side effects, and both run inside a SANDBOXED FORGE IFRAME
 * where the async Clipboard API is frequently unavailable.
 *
 * The failure paths matter more than the happy path here: when the copy
 * fails, the helper must leave the user with a way to copy the text
 * manually, and it must not leave a stray textarea in the DOM.
 */

/**
 * Install minimal DOM stubs.
 *
 * @param {object} [options]
 * @param {boolean} [options.clipboardWorks] - the async Clipboard API succeeds
 * @param {boolean} [options.execCommandWorks] - the legacy fallback succeeds
 * @param {boolean} [options.execCommandThrows] - the legacy fallback throws
 * @param {boolean} [options.selectionWorks] - window.getSelection() works
 */
function installDom({
  clipboardWorks = false,
  execCommandWorks = true,
  execCommandThrows = false,
  selectionWorks = true
} = {}) {
  const appended = [];
  const removed = [];

  const body = {
    appendChild(node) {
      appended.push(node);
      node.parentNode = body;
    },
    removeChild(node) {
      removed.push(node);
      node.parentNode = null;
    }
  };

  const selection = {
    removeAllRanges() { this.cleared = true; },
    addRange() { this.rangeAdded = true; }
  };

  globalThis.document = {
    body,
    createElement(tag) {
      return {
        tagName: tag,
        style: {},
        value: '',
        attributes: {},
        setAttribute(name, value) { this.attributes[name] = value; },
        focus() { this.focused = true; },
        select() { this.selected = true; },
        setSelectionRange(start, end) { this.range = [start, end]; },
        click() { this.clicked = true; },
        parentNode: null
      };
    },
    createRange() {
      return { selectNodeContents() { this.selected = true; } };
    },
    execCommand(command) {
      if (execCommandThrows) throw new Error('execCommand is unavailable');
      return command === 'copy' ? execCommandWorks : false;
    }
  };

  globalThis.window = {
    getSelection: () => (selectionWorks ? selection : null)
  };

  // `navigator` is a getter-only global in modern Node, so it cannot be
  // assigned — it has to be redefined.
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      clipboard: clipboardWorks
        ? { writeText: async () => { } }
        : undefined
    }
  });

  return { appended, removed, selection };
}

function teardownDom() {
  delete globalThis.document;
  delete globalThis.window;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: undefined
  });
}

// ---------------------------------------------------------------------------
// copyTextToClipboard
// ---------------------------------------------------------------------------

test('copyTextToClipboard refuses empty and non-string input', async () => {
  installDom();
  try {
    assert.deepEqual(await copyTextToClipboard(''), { ok: false, error: 'There is nothing to copy.' });
    assert.deepEqual(await copyTextToClipboard(null), { ok: false, error: 'There is nothing to copy.' });
    assert.deepEqual(await copyTextToClipboard(undefined), { ok: false, error: 'There is nothing to copy.' });
  } finally {
    teardownDom();
  }
});

test('copyTextToClipboard uses the async Clipboard API when it works', async () => {
  installDom({ clipboardWorks: true });
  try {
    const result = await copyTextToClipboard('abc123');
    assert.deepEqual(result, { ok: true });
  } finally {
    teardownDom();
  }
});

test('copyTextToClipboard falls back to execCommand when the Clipboard API is unavailable', async () => {
  const dom = installDom({ clipboardWorks: false, execCommandWorks: true });
  try {
    const result = await copyTextToClipboard('abc123');
    assert.deepEqual(result, { ok: true });
    assert.equal(dom.appended.length, 1, 'the fallback creates exactly one textarea');
    assert.equal(dom.appended[0].value, 'abc123');
    assert.equal(dom.removed.length, 1, 'the textarea must be removed again');
  } finally {
    teardownDom();
  }
});

test('copyTextToClipboard reports a blocked copy command and still cleans up', async () => {
  const dom = installDom({ clipboardWorks: false, execCommandWorks: false });
  try {
    const result = await copyTextToClipboard('abc123');
    assert.equal(result.ok, false);
    assert.ok(result.error, 'the failure must be reported to the user');
    assert.equal(dom.removed.length, 1, 'the textarea must not be left in the DOM');
  } finally {
    teardownDom();
  }
});

test('copyTextToClipboard cleans up the textarea when the fallback throws', async () => {
  const dom = installDom({ clipboardWorks: false, execCommandThrows: true });
  try {
    const result = await copyTextToClipboard('abc123');
    assert.equal(result.ok, false);
    assert.equal(dom.removed.length, 1, 'a thrown fallback must not leave the textarea behind');
  } finally {
    teardownDom();
  }
});

// ---------------------------------------------------------------------------
// selectElementText
// ---------------------------------------------------------------------------

test('selectElementText selects the contents of an element', () => {
  const dom = installDom();
  try {
    const element = document.createElement('div');
    assert.equal(selectElementText(element), true);
    assert.equal(dom.selection.rangeAdded, true);
  } finally {
    teardownDom();
  }
});

test('selectElementText reports failure for a missing element or an unavailable selection', () => {
  installDom();
  try {
    assert.equal(selectElementText(null), false);
    assert.equal(selectElementText(undefined), false);
  } finally {
    teardownDom();
  }

  installDom({ selectionWorks: false });
  try {
    assert.equal(selectElementText(document.createElement('div')), false);
  } finally {
    teardownDom();
  }
});

// ---------------------------------------------------------------------------
// downloadJsonFile
// ---------------------------------------------------------------------------

test('downloadJsonFile triggers an anchor download and cleans it up', () => {
  const dom = installDom();
  try {
    const result = downloadJsonFile('aegis-ledger.json', '{"a":1}');
    assert.equal(result, true);
    assert.equal(dom.appended.length, 1);
    const anchor = dom.appended[0];
    assert.equal(anchor.download, 'aegis-ledger.json');
    assert.equal(anchor.rel, 'noopener noreferrer');
    assert.equal(anchor.clicked, true);
    assert.equal(dom.removed.length, 1, 'the anchor must not be left in the DOM');
  } finally {
    teardownDom();
  }
});

test('downloadJsonFile reports failure instead of throwing', () => {
  installDom();
  // Break the DOM so the download cannot proceed.
  globalThis.document.createElement = () => { throw new Error('DOM unavailable'); };
  try {
    const result = downloadJsonFile('aegis-ledger.json', '{"a":1}');
    assert.equal(result, false);
  } finally {
    teardownDom();
  }
});
