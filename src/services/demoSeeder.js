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
 */

import { createIssue, createRemoteLink, getFirstProject, getSiteBaseUrl } from './jiraClient.js';
import { createPage, getFirstSpace } from './confluenceClient.js';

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
    const pageTitle = `Payment Gateway v2.4 Deployment Runbook [Demo #${uniqueSuffix}]`;
    const runbookBody = buildRunbookStorageBody();
    const page = await createPage(
      space.id,
      pageTitle,
      runbookBody
    );

    const pageId = page.id;

    // Step 3: Create the Jira issue
    const issue = await createIssue(
      project.key,
      `Deploy Payment Idempotency Hotfix [Demo #${uniqueSuffix}]`,
      `This change deploys the payment idempotency hotfix (CHG-482) to production.

Linked Runbook: ${pageTitle}
PR: github.com/acme-corp/payment-service/pull/482

Dual-control Segregation of Duties (SoD) and SHA-256 tamper surveillance are active on this release via Aegis Shield.`
    );

    const issueKey = issue.key;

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

    // Step 5: Add a simulated PR link (GitHub-style)
    try {
      await createRemoteLink(
        issueKey,
        'https://github.com/acme-corp/payment-service/pull/482',
        'PR #482 — Add idempotency key validation to payment gateway',
        'https://github.com/favicon.ico'
      );
    } catch (prErr) {
      console.warn('PR remote link creation non-fatal error:', prErr);
    }

    return {
      success: true,
      message: `Demo created! Open issue ${issueKey} in Jira to try Aegis Shield.`,
      issueKey,
      issueUrl: fullIssueUrl,
      pageId,
      pageUrl: fullPageUrl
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
 * buildRunbookStorageBody()
 *
 * Returns realistic XHTML storage-format content for the Confluence
 * deployment runbook. This content looks like a real enterprise deployment
 * document, making the demo compelling for judges and auditors.
 *
 * @returns {string} XHTML storage format
 */
function buildRunbookStorageBody() {
  return `
<h1>Payment Gateway v2.4 Deployment Runbook</h1>
<p><strong>Classification:</strong> SOX-Critical Change | <strong>DORA Risk Level:</strong> High</p>
<p><strong>Change Ticket:</strong> Deploy Payment Idempotency Hotfix [Aegis Demo]</p>
<p><strong>Target Environment:</strong> Production (AWS us-east-1, eu-west-1)</p>
<hr/>

<h2>1. Change Summary</h2>
<p>This runbook covers the controlled deployment of the payment idempotency hotfix (CHG-482).
The fix prevents duplicate charges during network retries by enforcing SHA-256 idempotency keys
at the API gateway layer.</p>

<h2>2. Pre-Deployment Checklist</h2>
<ul>
  <li>All unit tests passing in CI (coverage &gt; 90%)</li>
  <li>Load testing completed — p99 latency &lt; 200ms at 2x peak traffic</li>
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
  <thead><tr><th>Control</th><th>Framework</th><th>Status</th></tr></thead>
  <tbody>
    <tr><td>Four-Eyes Approval (Segregation of Duties)</td><td>SOX 404</td><td>Enforced by Aegis Shield</td></tr>
    <tr><td>Cryptographic Change Seal</td><td>EU DORA Art 9</td><td>SHA-256 snapshot stored in Forge KVS</td></tr>
    <tr><td>Tamper-Evident Audit Trail</td><td>FDA 21 CFR 11</td><td>Monitored by Aegis Shield trigger</td></tr>
  </tbody>
</table>

<p><em>This document is monitored by Aegis Shield. Any post-approval modification will trigger an automatic tamper alert on the linked Jira issue.</em></p>
  `.trim();
}
