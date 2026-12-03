/**
 * browser.js — Browser side-effect helpers (clipboard + JSON download).
 *
 * Forge Custom UI runs inside a sandboxed iframe. The async Clipboard API is
 * frequently unavailable or permission-blocked there, so the copy helper
 * always keeps a `document.execCommand('copy')` fallback. When even the
 * fallback fails the UI surfaces a visible error and selects the text so the
 * user can copy it manually.
 */

/**
 * copyTextToClipboard(text)
 *
 * Copies plain text to the clipboard, preferring the async Clipboard API and
 * falling back to a hidden textarea + `execCommand('copy')`.
 *
 * @param {string} text
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
export async function copyTextToClipboard(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return { ok: false, error: 'There is nothing to copy.' };
  }

  // Preferred path — available in secure contexts and in allowed iframes.
  if (navigator?.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true };
    } catch (err) {
      console.warn('[aegis-ui] clipboard API write failed, using fallback:', err?.message);
    }
  }

  // Legacy fallback for sandboxed iframes where the async API is blocked.
  let textarea = null;
  try {
    textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.setAttribute('aria-hidden', 'true');
    textarea.style.position = 'fixed';
    textarea.style.top = '-1000px';
    textarea.style.left = '-1000px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    textarea = null;
    if (copied) return { ok: true };
    return { ok: false, error: 'The browser sandbox blocked the copy command.' };
  } catch (err) {
    if (textarea?.parentNode) document.body.removeChild(textarea);
    return { ok: false, error: err?.message || 'The clipboard could not be written.' };
  }
}

/**
 * selectElementText(element)
 *
 * Selects the text content of an element so the user can copy it manually
 * with the keyboard (Ctrl+C / Cmd+C). Used as the recovery affordance when
 * programmatic copying fails.
 *
 * @param {HTMLElement|null|undefined} element
 * @returns {boolean} true when a selection was made
 */
export function selectElementText(element) {
  if (!element) return false;
  try {
    const selection = window.getSelection();
    if (!selection) return false;
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  } catch (err) {
    console.warn('[aegis-ui] unable to select hash text:', err?.message);
    return false;
  }
}

/**
 * downloadJsonFile(fileName, jsonText)
 *
 * Triggers a real browser download for a JSON document using a Blob object
 * URL. The object URL is revoked on the next tick — revoking it synchronously
 * can cancel the download before the browser has started reading the blob.
 *
 * @param {string} fileName
 * @param {string} jsonText
 * @returns {boolean} true when the download was triggered
 */
export function downloadJsonFile(fileName, jsonText) {
  try {
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    return true;
  } catch (err) {
    console.error('[aegis-ui] JSON download failed:', err);
    return false;
  }
}
