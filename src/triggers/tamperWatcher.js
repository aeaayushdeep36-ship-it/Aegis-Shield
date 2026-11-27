/**
 * tamperWatcher.js — Aegis Shield Real-Time Tamper Detection Trigger
 *
 * This Forge trigger handler fires on two events:
 *   - avi:jira:updated:issue       → A Jira issue was modified
 *   - avi:confluence:updated:page  → A Confluence page was modified
 *
 * For each event, it checks whether the modified resource is part of
 * an active Aegis cryptographic seal. If so, it recomputes the SHA-256
 * hash and compares against the stored sealed hash.
 *
 * On mismatch: marks the seal as TAMPERED and posts a warning comment
 * on the linked Jira issue.
 *
 * ANTI-LOOP GUARD:
 * When Aegis posts a comment, that triggers avi:jira:updated:issue again.
 * We detect this by checking if the event's actor accountId matches
 * a known app-generated update pattern, and skip processing if so.
 * We also store a "last tamper alert timestamp" and skip if we already
 * alerted within 60 seconds (debounce).
 */

import { getSeal, updateSealStatus, getWatchingIssues } from '../core/storage.js';
import { evaluateTamper } from '../core/sodEngine.js';
import { addIssueComment } from '../services/jiraClient.js';

// Debounce window in milliseconds — prevents alert storms on rapid edits
const DEBOUNCE_MS = 60_000;

/**
 * tamperWatcherHandler(event)
 *
 * Main Forge trigger handler. Routes to the appropriate sub-handler
 * based on the event type.
 *
 * @param {object} event - Forge event payload
 */
export const tamperWatcherHandler = async (event) => {
  if (!event) return;

  const eventType = event.eventType || event.type || '';

  if (eventType === 'avi:jira:updated:issue') {
    await handleJiraIssueUpdate(event);
  } else if (eventType === 'avi:confluence:updated:page') {
    await handleConfluencePageUpdate(event);
  }
};

// ---------------------------------------------------------------------------
// Jira Issue Update Handler
// ---------------------------------------------------------------------------

/**
 * handleJiraIssueUpdate(event)
 *
 * Fires when any Jira issue is updated.
 * Only acts on issues that have an active Aegis seal.
 *
 * @param {object} event - avi:jira:updated:issue payload
 */
async function handleJiraIssueUpdate(event) {
  const issueKey = event.issue?.key;
  if (!issueKey) return;

  // ---- Anti-loop guard: skip if this update was made by our app ----
  // Aegis uses asApp() for comment writes, which shows up without a user accountId
  // or with a system actor. If the changelog only contains 'comment' field, skip.
  const changelog = event.changelog?.items || [];
  const isCommentOnlyUpdate = changelog.length === 1 && changelog[0]?.field === 'comment';
  if (isCommentOnlyUpdate) return;

  // Check if the actor is the app itself (no accountId = system/app actor)
  const actorId = event.actor?.accountId;
  if (!actorId) return; // System/app-originated update — skip

  // ---- Check if this issue has an active seal ----
  const seal = await getSeal(issueKey);
  if (!seal) return; // Not sealed — nothing to check

  // ---- Debounce: skip if we already raised a tamper alert recently ----
  const lastAlert = seal.lastTamperAlertAt;
  if (lastAlert && (Date.now() - new Date(lastAlert).getTime()) < DEBOUNCE_MS) {
    return; // Already alerted within the debounce window
  }

  // ---- Recompute and compare hashes ----
  try {
    const tamperResult = await evaluateTamper(issueKey);

    if (!tamperResult.tampered) return; // Hashes match — no tamper

    // ---- TAMPERED: Update seal status and post alert ----
    const tamperDetail = {
      field: 'issue_snapshot',
      before: tamperResult.sealedHash,
      after: tamperResult.liveHash,
      actor: actorId,
      timestamp: new Date().toISOString(),
      diff: tamperResult.diff
    };

    await updateSealStatus(issueKey, 'TAMPERED', tamperDetail);

    // Post tamper alert comment on the issue
    const diffText = tamperResult.diff.slice(0, 3).join('\n');
    const alertText = `POST-APPROVAL TAMPER DETECTED on ${issueKey}!

This issue was cryptographically sealed at ${tamperResult.sealedAt} and has since been modified.

Changes detected:
${diffText}

Sealed Hash:  ${tamperResult.sealedHash}
Live Hash:    ${tamperResult.liveHash}

The approval seal has been VOIDED. A compliance officer must investigate before this change can proceed to production.

— Aegis Shield Automated Compliance Monitor`;

    await addIssueComment(issueKey, alertText);

  } catch (err) {
    console.error(`[Aegis Tamper Watcher] Error processing ${issueKey}:`, err?.message);
  }
}

// ---------------------------------------------------------------------------
// Confluence Page Update Handler
// ---------------------------------------------------------------------------

/**
 * handleConfluencePageUpdate(event)
 *
 * Fires when any Confluence page is updated.
 * Looks up all Jira issues that have sealed this page as a linked spec.
 * For each watching issue, re-evaluates tamper status.
 *
 * @param {object} event - avi:confluence:updated:page payload
 */
async function handleConfluencePageUpdate(event) {
  const pageId = event.page?.id || event.content?.id;
  if (!pageId) return;

  // Find all Jira issues watching this page
  const watchingIssues = await getWatchingIssues(String(pageId));
  if (!watchingIssues || watchingIssues.length === 0) return;

  // Check each watching issue for tamper
  for (const issueKey of watchingIssues) {
    const seal = await getSeal(issueKey);
    if (!seal) continue;

    // Debounce
    const lastAlert = seal.lastTamperAlertAt;
    if (lastAlert && (Date.now() - new Date(lastAlert).getTime()) < DEBOUNCE_MS) {
      continue;
    }

    try {
      const tamperResult = await evaluateTamper(issueKey);
      if (!tamperResult.tampered) continue;

      const editorId = event.actor?.accountId || event.updatedBy?.accountId;

      const tamperDetail = {
        field: 'confluence_spec',
        pageId: String(pageId),
        before: tamperResult.sealedHash,
        after: tamperResult.liveHash,
        actor: editorId || 'unknown',
        timestamp: new Date().toISOString(),
        diff: tamperResult.diff
      };

      await updateSealStatus(issueKey, 'TAMPERED', tamperDetail);

      const alertText = `SPEC DRIFT DETECTED on ${issueKey} — Confluence Page Modified Post-Approval!

The linked Confluence specification (page ID: ${pageId}) was modified after this issue's seal was applied.

This violates EU DORA Article 9 (cryptographic integrity) and SOX 404 (change management controls).

Sealed Hash:  ${tamperResult.sealedHash}
Live Hash:    ${tamperResult.liveHash}

The approval seal has been VOIDED. A compliance officer must review the page changes and re-seal this issue.

— Aegis Shield Automated Compliance Monitor`;

      await addIssueComment(issueKey, alertText);

    } catch (err) {
      console.error(`[Aegis Tamper Watcher] Error checking ${issueKey} for page ${pageId}:`, err?.message);
    }
  }
}
