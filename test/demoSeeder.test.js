import test from 'node:test';
import assert from 'node:assert/strict';
import { seedAuditDemoWorkspace } from '../src/services/demoSeeder.js';
import { isDemoArtifact, listDemoArtifacts } from '../src/core/storage.js';
import { hasDemoMarker } from '../src/core/demoArtefacts.js';
import { __reset as resetApi, __on as onApi, __response as response, calls } from './helpers/forge-api.mjs';
import { __reset as resetKvs } from './helpers/forge-kvs.mjs';

/**
 * The demo seeder writes into a REAL tenant. Everything it creates is
 * sandbox content, and a demo artefact that is mistaken for a controlled
 * production change inflates the audited population and manufactures
 * assurance that never existed.
 *
 * Two independent signals are applied, so neither one alone has to hold:
 *
 *   1. A VISIBLE marker in the artefact itself — the page title, the page
 *      body, the issue summary and the issue description all carry a
 *      "[Demo #NNNN]" tag. This survives a rename.
 *   2. A REGISTRY entry in the key-value store. This survives the visible
 *      marker being edited away.
 *
 * Both are asserted here.
 */

/**
 * Install the API responses the seeder needs, and capture everything it
 * writes so the labels can be inspected.
 */
function setupSeeder() {
  resetApi();
  resetKvs();

  const written = {
    issues: [],
    pages: [],
    remoteLinks: []
  };

  onApi('/rest/api/3/project/search', () => response({ json: {
    values: [{ key: 'PAY', id: '1', name: 'Payments' }]
  } }));
  onApi('/wiki/api/v2/spaces', () => response({ json: {
    results: [{ id: '77', title: 'Engineering' }]
  } }));

  // ORDER MATTERS: the fake's first matching handler wins, and the
  // remote-link URL contains "/rest/api/3/issue" as a prefix. The more
  // specific route must therefore be registered first, or every remote
  // link is captured as if it were an issue creation.
  onApi('/rest/api/3/issue/PAY-42/remotelink', ({ body, method }) => {
    if (method === 'POST') {
      written.remoteLinks.push(JSON.parse(body));
      return response({ json: { id: '1' } });
    }
    return response({ json: [] });
  });
  onApi('/rest/api/3/issue', ({ body, method }) => {
    if (method === 'POST') {
      const payload = JSON.parse(body);
      written.issues.push(payload);
      return response({ json: { id: '9001', key: 'PAY-42' } });
    }
    return response({ json: { issues: [] } });
  });
  onApi('/wiki/api/v2/pages', ({ body, method }) => {
    if (method === 'POST') {
      const payload = JSON.parse(body);
      written.pages.push(payload);
      return response({ json: {
        id: '5555',
        title: payload.title,
        _links: { webui: '/spaces/SPACE/pages/5555', base: 'https://acme.atlassian.net' }
      } });
    }
    return response({ json: { results: [] } });
  });
  onApi('/rest/api/3/serverInfo', () => response({ json: { baseUrl: 'https://acme.atlassian.net' } }));

  return written;
}

/**
 * Flatten an ADF document to its plain text. The Jira client sends the
 * issue description as ADF, so the description is not a string.
 */
function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join('');
  if (typeof node.text === 'string') return node.text;
  return adfToText(node.content);
}

/** The summary of the first created issue. */
function firstIssueSummary(written) {
  return written.issues[0]?.fields?.summary ?? '';
}

test('the seeded issue summary carries an unmistakable demo marker', async () => {
  const written = setupSeeder();
  const result = await seedAuditDemoWorkspace();

  assert.equal(result.success, true);
  assert.equal(result.isDemo, true);
  assert.ok(
    hasDemoMarker(firstIssueSummary(written)),
    `the issue summary must carry the demo marker: ${firstIssueSummary(written)}`
  );
});

test('the seeded issue description states that it is sandbox content', async () => {
  const written = setupSeeder();
  await seedAuditDemoWorkspace();

  const description = adfToText(written.issues[0]?.fields?.description);
  assert.ok(
    hasDemoMarker(description),
    `the description must carry the demo marker: ${description}`
  );
  assert.match(description, /SANDBOX DEMO CONTENT/i);
  assert.match(description, /not a controlled production change/i);
});

test('the seeded page title and body are labelled as demo', async () => {
  const written = setupSeeder();
  await seedAuditDemoWorkspace();

  const page = written.pages[0];
  assert.ok(page, 'a page must be created');
  assert.ok(
    hasDemoMarker(page.title),
    `the page title must carry the demo marker: ${page.title}`
  );

  const body = page.body?.value ?? '';
  assert.ok(
    hasDemoMarker(body),
    'the page body must carry the demo marker'
  );
  // The banner must be at the very TOP, where nobody scrolls past it.
  assert.match(body.trimStart().slice(0, 200), /SANDBOX DEMO CONTENT/i);
});

test('the seeded pull-request link is labelled as demo', async () => {
  const written = setupSeeder();
  await seedAuditDemoWorkspace();

  const prLink = written.remoteLinks.find(l => (l.object?.url || '').includes('/pull/'));
  assert.ok(prLink, 'a pull-request link must be created');
  assert.ok(
    hasDemoMarker(prLink.object?.title || ''),
    `the PR link title must carry the demo marker: ${prLink.object?.title}`
  );
});

test('the seeded issue is registered in the demo registry', async () => {
  setupSeeder();
  const result = await seedAuditDemoWorkspace();

  // The registry is the signal that survives the visible marker being
  // edited away.
  assert.equal(await isDemoArtifact(result.issueKey), true);

  const registry = await listDemoArtifacts();
  const entry = registry.find(r => r.issueKey === result.issueKey);
  assert.ok(entry, 'the registry must hold an entry for the seeded issue');
  assert.equal(entry.pageId, result.pageId, 'the registry must record which page it created');
  assert.equal(entry.reason, 'aegis-demo-seeder');
});

test('the seeded runbook does not claim enforcement, immutability or a signature', async () => {
  const written = setupSeeder();
  await seedAuditDemoWorkspace();

  const body = written.pages[0]?.body?.value ?? '';

  // A demo page that reads like a real controlled runbook is exactly the
  // content most likely to be mistaken for evidence.
  assert.doesNotMatch(body, /Enforced by Aegis Shield/i);
  assert.doesNotMatch(body, /stored in Forge KVS/i);
  assert.doesNotMatch(body, /Tamper-Evident Audit Trail/i);
  assert.doesNotMatch(body, /any post-approval modification will trigger/i);

  // What it does say must still be accurate.
  assert.match(body, /not an immutable/i);
  assert.match(body, /application-maintained record/i);
});

test('the seeded runbook describes what the app actually does, not what it claims to enforce', async () => {
  const written = setupSeeder();
  await seedAuditDemoWorkspace();

  const body = written.pages[0]?.body?.value ?? '';
  assert.match(body, /workflow validator blocks the transition/i);
  assert.match(body, /does not itself prevent the change/i);
});

test('a seeder failure is reported rather than thrown', async () => {
  setupSeeder();
  onApi('/rest/api/3/project/search', () => response({ status: 503, text: 'unavailable' }));

  const result = await seedAuditDemoWorkspace();
  assert.equal(result.success, false);
  assert.ok(result.message);
});
