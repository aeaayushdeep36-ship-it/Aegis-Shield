/**
 * sodWorkflowValidator.js — Aegis Shield Jira Workflow Transition Validator
 *
 * This module implements the jira:workflowValidator Forge module handler.
 * It is invoked by Jira BEFORE allowing a workflow transition (e.g. "In Review" → "Done").
 *
 * It performs two hard gates:
 *   1. SoD Clearance Gate — The person clicking "Transition" must not be a
 *      contributor to this issue's Jira fields, Confluence specs, or linked PRs.
 *   2. Tamper Integrity Gate — If the issue has been sealed, its current SHA-256
 *      hash must match the stored sealed hash. Any post-seal modification blocks
 *      the transition until the tamper is investigated.
 *
 * Return values:
 *   { result: true }                              → Transition ALLOWED
 *   { result: false, errorMessage: "..." }        → Transition BLOCKED
 *
 * The errorMessage is shown directly to the user in the Jira transition dialog.
 */

import { evaluateClearance, evaluateTamper } from '../core/sodEngine.js';

/**
 * workflowValidatorHandler(payload)
 *
 * Forge invokes this with:
 *   payload.issue.key      — the Jira issue being transitioned
 *   payload.context.accountId — the user clicking the transition button
 *   payload.transition.name   — the transition name (e.g. "Approve for Production")
 *
 * @param {object} payload - Forge workflow validator payload
 * @returns {{ result: boolean, errorMessage?: string }}
 */
export const workflowValidatorHandler = async (payload) => {
  const issueKey = payload?.issue?.key;
  const actorId = payload?.context?.accountId;

  // Safety check — if we can't identify the issue or actor, allow (fail open)
  // This prevents the validator from blocking ALL transitions if Forge context is missing
  if (!issueKey || !actorId) {
    console.warn('[Aegis Validator] Missing issueKey or actorId — allowing transition');
    return { result: true };
  }

  try {
    // ---- Gate 1: Check post-approval tamper status ----
    const tamperResult = await evaluateTamper(issueKey);

    if (tamperResult.sealed && tamperResult.tampered) {
      const diffSummary = tamperResult.diff.slice(0, 2).join(' | ');
      return {
        result: false,
        errorMessage: `🛡️ Aegis Shield: TRANSITION BLOCKED — Post-Approval Tamper Detected on ${issueKey}.

This issue was sealed at ${tamperResult.sealedAt} but has since been modified.

${diffSummary}

This issue's seal has been voided. A compliance officer must investigate the tamper event and re-seal the issue before this transition can proceed.

Sealed Hash:  ${tamperResult.sealedHash?.slice(0, 32)}...
Live Hash:    ${tamperResult.liveHash?.slice(0, 32)}...`
      };
    }

    // ---- Gate 2: Check Segregation of Duties clearance ----
    const clearanceResult = await evaluateClearance(issueKey, actorId);

    if (!clearanceResult.cleared) {
      // Build a readable conflict summary (first 3 conflicts max for readability)
      const conflictSummary = clearanceResult.conflicts
        .slice(0, 3)
        .map(c => `  • ${c.role} via ${c.source}`)
        .join('\n');

      return {
        result: false,
        errorMessage: `🛡️ Aegis Shield: TRANSITION BLOCKED — Segregation of Duties Violation on ${issueKey}.

You cannot approve a change you contributed to.

Your contribution(s) detected:
${conflictSummary}

Action required: Ask a team member with no contribution to this change to perform this approval.
Use the Aegis Shield Issue Panel to find a qualified independent approver.

Regulatory basis: SOX Section 404 (Dual Control), EU DORA Article 9.`
      };
    }

    // ---- All gates passed — allow transition ----
    return { result: true };

  } catch (err) {
    // On unexpected errors, log and allow (fail open) to prevent blocking
    // production deployments due to Aegis internal errors.
    console.error('[Aegis Validator] Unexpected error:', err?.message);
    return { result: true };
  }
};
