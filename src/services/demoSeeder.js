/**
 * demoSeeder.js — Aegis Shield 1-Click Audit Demo Workspace Seeder
 *
 * Creates a realistic, end-to-end demo scenario that judges can use
 * immediately after installing the app — no manual setup required.
 *
 * What it creates:
 *   1. A Confluence page: "Payment Gateway v2.4 Deployment Runbook"
 *      (with realistic deployment steps that look like real SOX-auditable content)
 *   2. A Jira issue: "Deploy Payment Idempotency Hotfix [Aegis Demo]"
 *      (linked to the Confluence page via Remote Link)
 *   3. A simulated PR remote link (fake GitHub URL structure)
 *
 * The seeded issue is designed so that:
 *   - The current user is the reporter/creator (SoD conflict if they try to approve)
 *   - Judges can see the BLOCKED state immediately
 *   - Using "Simulate Independent Approver" shows the SEALED state
 *
 * DEMO LABELLING (two independent signals)
 * -----------------------------------------
 * Everything this module creates is SANDBOX CONTENT. It lives in a real
 * tenant, so if it were ever mistaken for a controlled production change it
 * would inflate the audited population and manufacture assurance that never
 * existed. Two signals are therefore applied, so that neither one alone has
 * to hold:
 *
 *   1. A VISIBLE marker in the artefact itself — the page title, the page
 *      body, the issue summary and the issue description all carry a
 *      "[Demo #NNNN]" tag. This survives a rename of the issue or page.
 *   2. A REGISTRY entry in the key-value store, recording the issue key as
 *      demo content. This survives the visible marker being edited away.
 *
 * The seal record also persists an `isDemo` flag at seal time, so the
 * classification survives independently of both.
 */

import { createIssue, createRemoteLink, getFirstProject, getSiteBaseUrl } from './jiraClient.js';
import { createPage, getFirstSpace } from './confluenceClient.js';
import { registerDemoArtifact } from '../core/storage.js';

/**
 * seedAuditDemoWorkspace()
 *
 * Main entry point. Dynamically detects the available project and space,
 * creates the demo content, and returns the created resource keys/IDs.
 *
 * @returns {{
 *   issueKey: string,
 *   issueUrl: string,
 *   pageId: string,
 *   pageUrl: string,
 *   success: boolean,
 *   message: string
 * }}
 */
export async function seedAuditDemoWorkspace(passedSiteUrl = null) {
  try {
    // Step 1: Find first available project and Confluence space
    const project = await getFirstProject();
    if (!project) {
      return {
        success: false,
        message: 'No Jira project found. Please create a project first.',
        issueKey: null, pageId: null, issueUrl: null, pageUrl: null
      };
    }

    const space = await getFirstSpace();
    if (!space) {
      return {
        success: false,
        message: 'No Confluence space found. Please create a space first.',
        issueKey: null, pageId: null, issueUrl: null, pageUrl: null
      };
    }

    // Step 2: Create the Confluence Deployment Runbook with a unique suffix
    const uniqueSuffix = Math.floor(1000 + Math.random() * 9000);
    const demoTag = `Demo #${uniqueSuffix}`;
    const pageTitle = `Payment Gateway v2.4 Deployment Runbook [${demoTag}]`;
    const runbookBody = buildRunbookStorageBody(demoTag);
    const page = await createPage(
      space.id,
      pageTitle,
      runbookBody
    );

    const pageId = page.id;

    // Step 3: Create the Jira issue. The summary and the description both
    // carry the demo marker, so the issue cannot be mistaken for a real
    // change request even if it is renamed.
    const issue = await createIssue(
      project.key,
      `Deploy Payment Idempotency Hotfix [${demoTag}]`,
      `[${demoTag}] SANDBOX DEMO CONTENT — this issue was created by the Aegis Shield demo seeder. It is not a controlled production change and must not be counted as audit evidence.

This change deploys the payment idempotency hotfix (CHG-482) to production.

Linked Runbook: ${pageTitle}
PR: github.com/acme-corp/payment-service/pull/482

Dual-control Segregation of Duties (SoD) and SHA-256 tamper surveillance are active on this release via Aegis Shield.`
    );

    const issueKey = issue.key;

    // Step 3b: Register the issue in the demo registry. This is the second,
    // independent signal: it survives the visible marker being edited away,
    // and it is what keeps the seal out of the audited population even if
    // the issue summary is later changed.
    try {
      await registerDemoArtifact(issueKey, {
        pageId,
        reason: 'aegis-demo-seeder'
      });
    } catch (registryErr) {
      // A registry failure must not abort the demo — the visible marker is
      // still present, and the seal-time `isDemo` check is a third line of
      // defence. But it must be logged, because it weakens the guarantee.
      console.warn(
        '[Aegis demoSeeder] Could not register the demo artefact:',
        registryErr?.message
      );
    }

    // Determine the user-facing site origin dynamically (must NOT be api.atlassian.com)
    let siteOrigin = passedSiteUrl ? passedSiteUrl.replace(/\/+$/, '') : '';
    if (!siteOrigin || siteOrigin.includes('api.atlassian.com')) {
      if (page._links?.base && !page._links.base.includes('api.atlassian.com')) {
        try {
          siteOrigin = new URL(page._links.base).origin;
        } catch (_) {}
      }
    }

    // Dynamic fallback via Jira serverInfo (never hardcode a customer domain)
    if (!siteOrigin || siteOrigin.includes('api.atlassian.com')) {
      const serverBase = await getSiteBaseUrl();
      if (serverBase) siteOrigin = serverBase;
    }

    // Form the canonical Confluence URL using webui if it includes /spaces/, otherwise use viewpage.action redirect
    let fullPageUrl = '';
    if (page._links?.webui && page._links.webui.includes('/spaces/')) {
      const webui = page._links.webui.startsWith('/wiki')
        ? page._links.webui
        : `/wiki${page._links.webui}`;
      fullPageUrl = `${siteOrigin}${webui}`;
    } else {
      fullPageUrl = `${siteOrigin}/wiki/pages/viewpage.action?pageId=${pageId}`;
    }
    const fullIssueUrl = `${siteOrigin}/browse/${issueKey}`;

    // Step 4: Link the Confluence page to the Jira issue (full absolute URL required by Jira API)
    try {
      await createRemoteLink(
        issueKey,
        fullPageUrl,
        pageTitle,
        'https://confluence.atlassian.com/images/logo/confluence_48_white.png'
      );
    } catch (linkErr) {
      console.warn('Confluence remote link creation non-fatal error:', linkErr);
    }

    // Step 5: Add a simulated PR link (GitHub-style). The link title carries
    // the demo marker too — a remote link is part of the sealed dependency
    // set, so a reviewer browsing links must see what it is.
    try {
      await createRemoteLink(
        issueKey,
        'https://github.com/acme-corp/payment-service/pull/482',
        `[${demoTag}] PR #482 — Add idempotency key validation to payment gateway (simulated)`,
        'https://github.com/favicon.ico'
      );
    } catch (prErr) {
      console.warn('PR remote link creation non-fatal error:', prErr);
    }

    return {
      success: true,
      message: `Demo created! Open issue ${issueKey} in Jira to try Aegis Shield. This is sandbox demo content — it is excluded from the audited population and from the SOX ledger.`,
      issueKey,
      issueUrl: fullIssueUrl,
      pageId,
      pageUrl: fullPageUrl,
      isDemo: true
    };

  } catch (err) {
    console.error('[Aegis demoSeeder] Error:', err);
    return {
      success: false,
      message: `Demo seed failed: ${err.message}`,
      issueKey: null, pageId: null, issueUrl: null, pageUrl: null
    };
  }
}

/**
 * buildRunbookStorageBody(demoTag)
 *
 * Returns realistic XHTML storage-format content for the Confluence
 * deployment runbook. This content looks like a real enterprise deployment
 * document, making the demo compelling for judges and auditors.
 *
 * The body opens with an unmistakable SANDBOX banner. A page whose body
 * reads like a real runbook is exactly the content most likely to be
 * mistaken for a controlled change, so the banner sits at the very top,
 * where nobody can scroll past it.
 *
 * The compliance table below describes what Aegis Shield ACTUALLY does:
 * it evaluates and reports, and the workflow validator blocks a Jira
 * transition. It does not "enforce" the deployment, and the Forge key-value
 * store is not an immutable regulated system of record.
 *
 * @param {string} demoTag - The demo marker, e.g. "Demo #4821"
 * @returns {string} XHTML storage format
 */
function buildRunbookStorageBody(demoTag) {
  return `
<p><strong>SANDBOX DEMO CONTENT — [${demoTag}].</strong> This page was generated by the Aegis Shield demo seeder to demonstrate the control. It describes no real change, no real environment and no real approval. It is excluded from the audited population and from the SOX ledger.</p>
<hr/>
<h1>Payment Gateway v2.4 Deployment Runbook</h1>
<p><strong>Classification:</strong> SOX-Critical Change | <strong>DORA Risk Level:</strong> High</p>
<p><strong>Change Ticket:</strong> Deploy Payment Idempotency Hotfix [${demoTag}]</p>
<p><strong>Target Environment:</strong> Production (AWS us-east-1, eu-west-1)</p>
<hr/>

<h2>1. Change Summary</h2>
<p>This runbook covers the controlled deployment of the payment idempotency hotfix (CHG-482).
The fix prevents duplicate charges during network retries by enforcing SHA-256 idempotency keys
at the API gateway layer.</p>

<h2>2. Pre-Deployment Checklist</h2>
<ul>
  <li>All unit tests passing in CI (coverage > 90%)</li>
  <li>Load testing completed — p99 latency < 200ms at 2x peak traffic</li>
  <li>Database migration scripts reviewed and approved by DBA</li>
  <li>Rollback script tested in staging environment</li>
  <li>Change Advisory Board (CAB) approval obtained</li>
  <li><strong>Segregation of Duties verified by Aegis Shield</strong></li>
</ul>

<h2>3. Deployment Steps</h2>
<ol>
  <li>Notify on-call team via PagerDuty (#payment-oncall)</li>
  <li>Enable feature flag <code>PAYMENT_IDEMPOTENCY_V2</code> in LaunchDarkly (5% traffic)</li>
  <li>Monitor error rate dashboard for 15 minutes</li>
  <li>Ramp feature flag to 25% → 50% → 100% in 30-minute increments</li>
  <li>Validate idempotency key metrics in Datadog (dashboard: payment-gateway-idempotency)</li>
  <li>Remove legacy idempotency code path after 48-hour stability window</li>
</ol>

<h2>4. Rollback Procedure</h2>
<ol>
  <li>Disable feature flag <code>PAYMENT_IDEMPOTENCY_V2</code> immediately</li>
  <li>Confirm traffic reverts to legacy path within 60 seconds</li>
  <li>Verify no duplicate transactions in the past 5 minutes via SQL query</li>
  <li>Page engineering lead and open P1 incident</li>
</ol>

<h2>5. Compliance Controls</h2>
<table>
  <thead><tr><th>Control</th><th>Framework</th><th>What Aegis Shield actually does</th></tr></thead>
  <tbody>
    <tr><td>Four-Eyes Approval (Segregation of Duties)</td><td>SOX 404</td><td>Evaluates the proposed approver against the recorded contributor set and reports a verdict. A Jira workflow validator blocks the transition on a conflict, or when the contributor evidence could not be read.</td></tr>
    <tr><td>Cryptographic Change Seal</td><td>EU DORA Art 9</td><td>Stores a SHA-256 digest of an attested field set in the tenant-scoped Forge key-value store. The store is not an immutable or FIPS-validated repository.</td></tr>
    <tr><td>Change Monitoring and Alerting</td><td>FDA 21 CFR 11</td><td>A trigger re-reads sealed content on change and records an alert when the digest no longer matches. The trail is an application-maintained record, not a regulated system of record, and it carries no electronic signature.</td></tr>
  </tbody>
</table>

<p><em>This document is monitored by Aegis Shield. A post-approval modification is detected by the monitoring trigger and raised as an alert on the linked Jira issue. The trigger reports what it observed; it does not itself prevent the change.</em></p>
  `.trim();
}
