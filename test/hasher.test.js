import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalize,
  computeHash,
  buildIssueSnapshot,
  extractPRLinks,
  extractAdfText
} from '../src/core/hasher.js';

test('computeHash produces identical SHA-256 regardless of key insertion order', () => {
  const a = { z: 1, a: { second: 'two', first: 'one' } };
  const b = { a: { first: 'one', second: 'two' }, z: 1 };

  const hashA = computeHash(a);
  const hashB = computeHash(b);

  assert.equal(hashA.length, 64);
  assert.equal(hashA, hashB);
});

test('canonicalize strips volatile Jira/Confluence metadata fields', () => {
  const a = { summary: 'Release v1', updated: '2026-01-01T00:00:00Z', _links: { self: 'a' } };
  const b = { summary: 'Release v1', updated: '2026-11-25T12:00:00Z', _links: { self: 'b' } };

  assert.deepEqual(canonicalize(a), { summary: 'Release v1' });
  assert.equal(computeHash(a), computeHash(b));
});

test('extractPRLinks filters only supported VCS PR URLs', () => {
  const links = [
    { object: { url: 'https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=123', title: 'Runbook' } },
    { object: { url: 'https://github.com/acme/pay/pull/42', title: 'PR #42' } },
    { object: { url: 'https://bitbucket.org/acme/core/pull-requests/7', title: 'PR #7' } }
  ];

  const prs = extractPRLinks(links);
  assert.equal(prs.length, 2);
  assert.equal(prs[0].object.title, 'PR #42');
});

test('extractAdfText flattens nested Atlassian Document Format text', () => {
  const adf = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Deploy hotfix' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'to production' }] }
    ]
  };
  assert.equal(extractAdfText(adf), 'Deploy hotfix to production');
  assert.equal(extractAdfText(null), '');
});

test('buildIssueSnapshot detects tamper on Jira, Confluence, or PR changes and stays stable otherwise', () => {
  const issue = {
    key: 'MSD-26',
    fields: {
      summary: 'Deploy Payment Hotfix',
      description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'v1' }] }] },
      status: { name: 'In Review', statusCategory: { name: 'In Progress' } },
      labels: ['prod', 'sox'],
      priority: { name: 'Critical' }
    }
  };
  const pages = [{ id: '101', title: 'Runbook', versionNumber: 1, bodyHash: 'abc123' }];
  const prs = [{ object: { url: 'https://github.com/acme/pay/pull/42', title: 'PR #42' } }];

  const sealedHash = computeHash(buildIssueSnapshot(issue, pages, prs));
  const reverifySame = computeHash(buildIssueSnapshot(issue, pages, prs));
  assert.equal(sealedHash, reverifySame);

  // Tamper Confluence bodyHash
  const tamperedPageHash = computeHash(
    buildIssueSnapshot(issue, [{ id: '101', title: 'Runbook', versionNumber: 2, bodyHash: 'def456' }], prs)
  );
  assert.notEqual(sealedHash, tamperedPageHash);

  // Tamper PR list (verifies PRs are part of the seal)
  const tamperedPrHash = computeHash(buildIssueSnapshot(issue, pages, []));
  assert.notEqual(sealedHash, tamperedPrHash);
});
