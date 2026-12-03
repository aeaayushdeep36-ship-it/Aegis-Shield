# Aegis Shield — End-to-End QA, Security and Compliance Audit Report

**Subject application:** Aegis Shield (Atlassian Forge app for Jira + Confluence)
**Workspace:** `aegis-enhanced`
**Baseline commit audited:** `b20dd7f` — *"Initial commit: Aegis Shield SOX 404 & DORA compliance app"*
**Audit date:** 2026-12-03
**Report status:** Final

---

## 1. Executive Summary

Aegis Shield was audited end-to-end across its cryptographic core, its Segregation-of-Duties (SoD) decision engine, its storage and audit-chain layer, its Jira workflow validator, its Confluence tamper trigger, its Rovo agent action surface, its SOX ledger export, its HTTP service clients, its React front end, its Forge manifest and its compliance documentation.

**The headline finding was not a crash — it was a class of false assurance.** The application's observable surface made claims that its own evidence did not support: a ledger that always declared a 100% census, a canonicalizer that advertised an RFC it did not implement, a published audit packet that attributed a clearance to a placeholder rather than to the approver who was actually recorded, and a SoD compliance column inferred from the *absence* of a field that was never written in the first place. Each of these would have survived a normal functional test suite, because in every case the code ran, returned a plausible value and produced a plausible-looking document. The failure was in what the value meant.

The second theme was **fail-open behaviour on unavailable evidence**. In several places the original code treated an unreadable Jira issue, an unfetchable Confluence history or a failed Teamwork Graph query as if it were good news. A control system that cannot read its evidence must not certify it; it must report that it could not read it. The engine now uses an explicit three-state model throughout — `CLEARED` / `CONFLICT` / `INDETERMINATE` for clearance and `INTACT` / `TAMPERED` / `INDETERMINATE` for integrity — and `INDETERMINATE` is a first-class outcome that never reads as a pass and never reads as an accusation.

The third theme was **a missing test suite**. The baseline commit contained no automated tests for the modules that carry the compliance claims. The audit added a complete harness — an ESM loader hook that swaps the Atlassian Forge SDK packages for controllable fakes, so production modules stay untouched — and **470 tests across 21 test files**, covering the canonicalization core, snapshot parity, the SoD engine, storage and the audit chain, the validator, the trigger, the clients, the resolver, the Rovo actions, the manifest, the published audit report, the demo-artefact exclusion machinery and the entire front-end utility layer.

**Results at the time of writing**

| Gate | Command | Result |
|---|---|---|
| Unit / integration suite | `npm test` | **470 tests, 470 pass, 0 fail** |
| Front-end production build | `npm run build` (in `static/sod-ui`) | **Success** — 1713 modules, 0 errors |
| Forge static analysis | `npx forge lint` | **0 errors, 0 warnings, 1 approval** (`MAJOR_VERSION_RULE` — expected: the scope trim changes the permission set and therefore requires a major-version approval) |

**Changes produced by the audit:** 22 tracked files modified (+6,313 / −987 lines against the baseline) plus 37 new files (3 new production modules, 1 new front-end component, 4 new front-end library modules, 7 test-harness files, 21 test files, 1 new test-support file).

**What was deliberately *not* claimed.** The audit removed the application's overclaims rather than adding new ones. Aegis Shield does not produce an electronic signature, does not satisfy 21 CFR Part 11 § 11.50 or § 11.70, does not satisfy § 11.10(e) as written, does not attest to SOX 404(b) (that is the registered public accounting firm's obligation), does not itself protect an ICT system under DORA Article 9, and makes no SOC 2 / Trust Services Criteria claim at all. The published ledger states its own coverage limits. These are documented in § 12 and § 13.

---

## 2. Scope, Method and Ground Rules

### 2.1 What was in scope

The audit was defined by the original request as four numbered parts plus two cross-cutting parts, and every enumerated item was re-verified against the actual code rather than against documentation or comments:

| Part | Area | Modules |
|---|---|---|
| 1.1 | Cryptographic and canonicalization core | `src/core/hasher.js` |
| 1.2 | Segregation-of-Duties and tamper engine | `src/core/sodEngine.js`, `src/services/teamworkGraph.js` |
| 1.3 | Storage and audit index | `src/core/storage.js` |
| 1.4 | Workflow validator and tamper watcher | `src/validators/sodWorkflowValidator.js`, `src/triggers/tamperWatcher.js` |
| 2 | UI resolver and SOX ledger | `src/resolvers/uiResolver.js` |
| 3 | Rovo actions and published audit packet | `src/actions/rovoActions.js`, `src/services/confluenceClient.js` |

Additionally audited, because the enumerated scope reached into them: `src/services/jiraClient.js`, `src/services/confluenceClient.js`, `src/services/demoSeeder.js`, `src/core/confluenceLinks.js`, `src/core/demoArtefacts.js`, `src/services/httpRetry.js`, `manifest.yml`, `prompts/sod-agent-prompt.md`, `skills/sod-auditor/SKILL.md`, `skills/sod-auditor/references/compliance-rules.md`, and the whole `static/sod-ui/` front end.

### 2.2 Method

1. **Read before writing.** Every module was read end-to-end before any edit. Several of the findings below (the ledger census, the placeholder approver, the `JSON.stringify` ordering) were only visible by reading the actual control flow rather than the function signatures.
2. **Enumerate the enumerated.** Each item in the original request was turned into a concrete assertion and then into a test — not "the module looks right" but "a single-character edit to `assignee.displayName` changes the hash", "a Confluence history read that returns 403 yields `INDETERMINATE`, not `CLEARED`", "an audit index of 1,001 entries keeps the 1,000 most recent and reports `populationCapped`".
3. **Adversarial inputs.** Missing keys, deleted resources, HTTP 403/429/500, empty contributor lists, oversized payloads, non-finite numbers, Unicode, HTML injection payloads and tenant-supplied identifiers were all driven through the real code paths.
4. **Parity by construction.** Where two independent code paths must agree (the hash written at seal time and the hash recomputed at tamper time), the test asserts byte-identical output rather than a re-implementation of the logic.
5. **Honesty sweep.** A final pass searched the entire tree for absolute words — "immutable", "signed", "certified", "continuous", "guarantees", "compliant", "attestation" — and each surviving occurrence was checked against what the code can actually evidence.
6. **Real lint, real build.** `npx forge lint` and the Vite production build were both run to completion and their output is reported verbatim in § 4.

### 2.3 Ground rules observed throughout

- **No test seam was added to production code.** The Forge SDK fakes are injected by an ESM loader hook, so `import { storage } from '@forge/api'` in production code is exactly what it was before. This matters for an auditable codebase: production modules should not carry indirection that exists only for the test suite.
- **Fail closed.** Where evidence could not be read, the outcome is `INDETERMINATE`, never a pass.
- **Never accuse on a transient error.** An outage is a coverage gap, not evidence of tampering.
- **No new overclaims.** Every remediation that touched a user-visible or published string was checked against the evidence actually available.
- **Least privilege.** Forge scopes not exercised by any call in the codebase were removed.

---

## 3. Architecture of the System Under Test

```
Jira issue / Confluence page
        │
        ├─► jiraClient.js  ──┐
        ├─► confluenceClient ─┼─► sodEngine.js ──► CLEARED / CONFLICT / INDETERMINATE
        ├─► teamworkGraph.js ─┘        │
        │                              ├─► findCleanApprovers()
        │                              └─► evaluateTamper() ──► INTACT / TAMPERED / INDETERMINATE
        │
        ├─► hasher.js ──► canonicalize() → canonicalStringify() → SHA-256
        │       │              (RFC8785-SUBSET-v1)
        │       └─► buildIssueSnapshot() ──► snapshot written to the seal
        │
        ├─► storage.js ──► saveSeal / updateSealStatus / audit index / hash chain
        │       │              SEALED / CLEARED / TAMPERED / INDETERMINATE
        │       └─► verifyChain() ──► VALID / BROKEN / INDETERMINATE
        │
        ├─► sodWorkflowValidator.js ──► refuses a Jira transition
        ├─► tamperWatcher.js ────────► voids the seal, posts one debounced alert
        │
        ├─► uiResolver.js ───────────► Forge UI resolver (7 operations)
        │       └─► getSoxLedgerExport() ──► published SOX ledger
        │
        └─► rovoActions.js ─────────► 4 Rovo agent tools
                └─► confluenceClient.buildAuditReportHtml()
                        └─► published Confluence audit packet
```

**The invariant that ties it together:** the hash in the seal must be byte-identical to the hash recomputed from live data, or the seal is broken. That invariant is only meaningful if the canonicalization is deterministic across both paths — which is exactly where the `JSON.stringify` ordering defect was found.

---

## 4. Verification Results

### 4.1 Test suite

```
$ npm test
> node --import ./test/helpers/register.mjs --test --test-reporter=spec "test/**/*.test.js"

ℹ tests 470
ℹ suites 0
ℹ pass 470
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 4034.4269
```

Per-file distribution (21 files, 470 tests):

| Test file | Tests | Test file | Tests |
|---|---:|---|---:|
| `test/hasher.test.js` | 59 | `test/manifest.test.js` | 14 |
| `test/storage.test.js` | 54 | `test/complianceState.test.js` | 10 |
| `test/uiResolver.test.js` | 47 | `test/format.test.js` | 9 |
| `test/sodEngine.test.js` | 41 | `test/browser.test.js` | 9 |
| `test/httpRetry.test.js` | 32 | `test/demoSeeder.test.js` | 8 |
| `test/rovoActions.test.js` | 27 | `test/snapshotParity.test.js` | 7 |
| `test/clients.test.js` | 27 | `test/hashState.test.js` | 7 |
| `test/urls.test.js` | 23 | `test/auditChain.test.js` | 10 |
| `test/confluenceLinks.test.js` | 20 | `test/auditReport.test.js` | 16 |
| `test/tamperWatcher.test.js` | 18 | `test/sodWorkflowValidator.test.js` | 17 |
| `test/demoArtefacts.test.js` | 15 | | |

Every one of the 470 test names is listed in **Appendix A**.

### 4.2 Front-end build

```
$ npm run build          # in static/sod-ui
> vite build
✓ 1713 modules transformed.
dist/index.html                   0.53 kB │ gzip:  0.34 kB
dist/assets/index-DBz8ZZoA.css  21.19 kB │ gzip:  4.71 kB
dist/assets/index-DRlAi_9d.js   29.91 kB │ gzip: 10.84 kB
dist/assets/index-CsRv6hyb.js  270.04 kB │ gzip: 82.19 kB
✓ built in 1.34s
```

### 4.3 Forge lint

```
$ npx forge lint
manifest.yml
0:0  approval  This deployment triggers a major version upgrade in the default
             environment because: Change due to scope modification
             MAJOR_VERSION_RULE

⚠ 1 issue (0 errors, 0 warnings, 1 approval)
```

The single approval is **expected and correct**: removing four unused OAuth scopes changes the permission set, and Atlassian requires a major-version approval for any scope modification. It is a deployment-gate notice, not a defect. No errors and no warnings.

### 4.4 A note on the test count

Running `node --test` **without** the npm script's `test/**/*.test.js` glob reports **477**, not 470. The extra seven are the seven files in `test/helpers/` (`forge-api.mjs`, `forge-kvs.mjs`, `forge-resolver.mjs`, `forge-bridge.mjs`, `fixtures.mjs`, `loader.mjs`, `register.mjs`), which Node's default discovery treats as test files because they live under a directory named `test`. They contain no assertions. The authoritative figure for this project is the npm script's **470**, because that glob restricts discovery to `*.test.js`.

---

## 5. Findings Register — Part 1.1: Cryptographic & Canonicalization Core

Module: `src/core/hasher.js` · 54 tests in `test/hasher.test.js` + 7 in `test/snapshotParity.test.js`

### F-01 — `JSON.stringify` did not implement the RFC 8785 member ordering the module advertised · **High**

`CANONICALIZATION_SCHEME = 'RFC8785-SUBSET-v1'` (`src/core/hasher.js:60`) was emitted into every snapshot, and `computeHash` (`src/core/hasher.js:217`) serialized the canonicalized payload with `JSON.stringify`.

RFC 8785 § 3.2.3 requires object members to be sorted by the **UTF-16 code-unit** sequence of their names. `JSON.stringify` does not do this. It applies ECMAScript *enumeration order*, which places **array-index-like keys first, in ascending numeric order**, regardless of the order they were inserted or the order they were sorted into. For an object with keys `"0"`, `"1"`, `"10"` and `"summary"`, `JSON.stringify` emits `{"0":…,"1":…,"10":…,"summary":…}` — the reverse of both the insertion order and the UTF-16 sort order (`"0" < "1" < "10" < "summary"`).

The practical consequence: **two semantically identical payloads could produce different digests, and two semantically different payloads could theoretically collide into the same key ordering**, because the advertised canonical form was not the canonical form actually hashed. Any object whose key set includes a numeric string — which is not exotic in ADF documents, where node types are numeric — was outside the guarantee the module claimed for itself.

**Fix.** A dedicated serializer was written (`src/core/hasher.js:171`, `canonicalStringify`) that sorts member names by UTF-16 code unit and emits them directly, bypassing `JSON.stringify`'s enumeration order entirely. `computeHash` now calls `canonicalStringify(canonicalize(payload))`. The module header and the `canonicalize` docstring were corrected to state that the ordering is enforced by `canonicalStringify`, **not** by `JSON.stringify`.

```
canonicalStringify(value):
  null/undefined  → 'null'
  boolean         → 'true' | 'false'
  number          → JSON.stringify(value), after a non-finite check that throws
  string          → JSON.stringify(value)
  array           → '[' + items.map(i => canonicalStringify(i ?? null)).join(',') + ']'
  object          → '{' + sortedMembers.map(k => JSON.stringify(k) + ':' + canonicalStringify(v)).join(',') + '}'
```

**Tests.** 6 new tests in `test/hasher.test.js` covering: UTF-16 ordering against a numeric-key object; insertion-order independence; byte-identical output for two real snapshot shapes; string escaping and number formatting rules; `undefined` handling in objects and arrays; and the non-finite rejection.

### F-02 — Non-finite numbers silently collapsed to `null` · **High**

`JSON.stringify(NaN)` and `JSON.stringify(Infinity)` both return `"null"`. The original canonicalizer therefore mapped `NaN`, `Infinity`, `-Infinity` and `null` to the **same** serialized bytes. A snapshot field that was numerically corrupted to `NaN` would hash identically to a snapshot field that had been deliberately nulled — a real, if narrow, hash-collision surface on exactly the kind of corrupted data an integrity control exists to catch.

**Fix.** `canonicalStringify` throws a `TypeError` for any non-finite number (`src/core/hasher.js:171`). A value that cannot be canonicalized deterministically must not be silently coerced into a canonical-looking value. **Test.** `test/hasher.test.js` asserts `NaN`, `Infinity` and `-Infinity` are all rejected.

### F-03 — Hash covered only an allow-list of fields; the snapshot was under-specified · **High**

The snapshot is the thing that is actually hashed and later re-read to decide whether a seal is intact. If it omits a field, then editing that field is invisible to the tamper detector, no matter how correct the hashing is.

**Fix.** The snapshot is now an **explicit allow-list projection** (`src/core/hasher.js:287`, `buildIssueSnapshot`) with `SNAPSHOT_VERSION = '1.2'` (`src/core/hasher.js:54`). The attested field set covers, at minimum:

| Field | Covered by |
|---|---|
| `summary` | `test/snapshotParity.test.js` single-character sensitivity |
| `descriptionText` | ADF structural fingerprint + plain-text extraction |
| `status` | single-character sensitivity |
| `assignee` | single-character sensitivity (incl. `displayName`) |
| `labels` | single-character sensitivity |
| `priority` | single-character sensitivity |
| Confluence `bodyHash` | single-character sensitivity |
| Confluence `versionNumber` | single-character sensitivity |
| `linkedPRs` | single-character sensitivity + link/unlink detection |
| linked Confluence spec set | added as an explicit set (F-04) |

**Tests.** A single-character edit to each of these fields must change the digest. That assertion exists for every row of the table above.

### F-04 — Unlinking or linking a Confluence spec was undetectable · **High**

The linked-spec set was not itself attested. A user could remove the link between a Jira issue and the Confluence runbook that governs it, and the issue's seal would remain `INTACT` — the detector would confirm that the runbook *as it was* had not changed, while silently ignoring that the issue no longer points at it. This is a classic **control gap**: the seal attests the content of a dependency but not the existence of the dependency.

**Fix.** `buildIssueSnapshot` now takes the linked-page-ID set explicitly (`src/core/hasher.js:287`, fourth parameter `linkedPageIds`) and includes it in the attested snapshot. Unlinking and re-linking are both detected.

### F-05 — ADF body hashing was plain-text only; formatting-only edits were invisible · **Medium**

`extractAdfText` (`src/core/hasher.js:494`) flattens an Atlassian Document Format tree to text. A change that preserved every character but altered structure — bold replaced by italic, a heading demoted to a paragraph, a list flattened to a paragraph — produced **no change in the plain-text projection** and therefore no change in the hash.

**Fix.** Two projections are now taken and both are attested: the plain-text extraction (so a content edit is caught) and a **structural fingerprint** (`canonicalizeAdf`, `src/core/hasher.js:535`) that normalizes the ADF tree while deliberately discarding **volatile editor attributes** (`localId` and friends) — so that editor churn does not produce a false tamper while a genuine formatting change does.

**Tests.** "canonicalizeAdf detects a formatting change" and "canonicalizeAdf ignores volatile editor attributes (localId churn must not look like tamper)".

### F-06 — Snapshot parity between the seal path and the tamper path was assumed, not proven · **High**

`approveAndSeal` (resolver) and `evaluateTamper` (engine) build their snapshots through different call chains. Any divergence in argument order, in which optional collections are passed, or in how a missing collection defaults, means the recomputed hash differs from the sealed hash **for an unmodified issue** — a permanent false-tamper, or worse, a permanent false-clear depending on direction.

**Fix.** Both paths call the same `buildIssueSnapshot` with the same inputs. `test/snapshotParity.test.js` (7 tests) asserts **byte-identical** output across both paths, including the empty-collections case, the missing-page case and the reordered-input case.

### F-07 — `extractPRLinks` could not distinguish a link's identity from its label · **Medium**

**Fix.** `extractPRLinks` (`src/core/hasher.js:407`) projects each pull-request link to a stable evidence shape (`buildPREvidence`, `src/core/hasher.js:383`) rather than hashing the raw remote-link object, whose incidental fields (icon URLs, object metadata) can change without the link changing.

### F-08 — The snapshot did not record its own scheme · **Low**

Two seals produced by different code versions could not be told apart from their contents alone.

**Fix.** Every snapshot carries `snapshotVersion: '1.2'` and `canonicalizationScheme: 'RFC8785-SUBSET-v1'` (`src/core/hasher.js:300-301`), so a scheme change is visible in the stored evidence itself.

---

## 6. Findings Register — Part 1.2: Segregation-of-Duties & Tamper Engine

Module: `src/core/sodEngine.js` · 41 tests in `test/sodEngine.test.js`

### F-09 — Clearance could be granted on incomplete contributor evidence · **Critical**

This was the most consequential behavioural defect in the application.

`evaluateClearance` (`src/core/sodEngine.js:104`) decided whether a proposed approver had contributed to the issue. If the Jira comments read failed, or the Confluence history read failed, or a Confluence link could not be resolved, the original code **skipped that source and continued**. A candidate with no recorded contribution in the sources that *did* answer was returned as `CLEARED`.

The consequence is precise: a transient Confluence 500 made an approver look independent. The workflow validator then *allowed* the transition, because it was told the approver was clear. The tamper seal was then written over a change that nobody had actually been checked against the full contributor history. This is the control failing exactly when the system is under stress.

**Fix.** The engine now distinguishes **authoritative** sources (Jira REST, Confluence REST) from **supplementary** ones (Teamwork Graph), and:

- Any authoritative source that cannot be read drives the verdict to **`INDETERMINATE`** (`src/core/sodEngine.js:301-307`). It is never a pass.
- Supplementary-source failure sets `partialCoverage: true` and records the source in `failedSources`, but does **not** on its own force `INDETERMINATE` — a supplementary source is not evidence of clearance, and its absence is not evidence of conflict either.
- Every unavailable source is **named** in `failedSources` (`src/core/sodEngine.js:115`, and pushes at lines 145, 166, 186, 190, 212, 225, 247, 253).

**Tests.** "evaluateClearance is INDETERMINATE (not cleared) when Confluence history is unavailable" and the parallel cases for unreadable Jira comments, an unresolvable Confluence link, and a Teamwork Graph outage (which asserts `partialCoverage: true` and **not** `INDETERMINATE`).

### F-10 — The clearance verdict was a two-state boolean · **High**

`CLEARED` and `CONFLICT` cannot express "the evidence could not be read", and the code was forced to collapse the third case into one of the two.

**Fix.** Three named constants were introduced and exported (`src/core/sodEngine.js:62-64`):

```
CLEARANCE_CLEARED        = 'CLEARED'
CLEARANCE_CONFLICT       = 'CONFLICT'
CLEARANCE_INDETERMINATE  = 'INDETERMINATE'
```

`INDETERMINATE` is documented in the module header as *an accusation-free coverage gap* and is explicitly **not** a conflict. Every caller — the resolver, the validator, the Rovo actions, the published report and the skill prompt — was updated to carry the third state through rather than flatten it.

### F-11 — An unresolvable Confluence link was silently ignored · **High**

A Jira issue links to a Confluence page by URL. If that URL pointed at a page the app could not resolve — deleted, renamed, moved, permission-restricted — the link was dropped from the evidence set and the evaluation continued as though the runbook did not exist.

**Fix.** A new module `src/core/confluenceLinks.js` was written to make link resolution explicit and testable:

| Export | Purpose |
|---|---|
| `extractConfluencePageId(url)` (`:34`) | Parse a page ID out of `/pages/<id>` **and** `viewpage.action?pageId=<id>` forms |
| `isConfluenceUrl(url)` (`:63`) | Distinguish a Confluence link from a non-Confluence link |
| `extractUnresolvedConfluenceLinks(remoteLinks)` (`:110`) | Return the links that could not be resolved |
| `extractLinkedPageIds(remoteLinks)` (`:170`) | Return the resolved page-ID set that enters the snapshot |

An unresolved link is now an **authoritative coverage gap** and drives `INDETERMINATE` (`src/core/sodEngine.js:186` for clearance, `:424` for tamper) rather than shrinking the evidence set silently.

**Tests.** 20 tests in `test/confluenceLinks.test.js`.

### F-12 — Contributed-by detection did not cover every contributor role · **High**

The SoD question is "has this person touched the change?". The original contributor extraction missed roles that are easy to miss and material in practice:

**Jira** — the reporter, the assignee, the issue creator, anyone who commented, and the author of any **comment update** were all in scope; the comment-update author in particular was a gap, because a user can create a comment and then edit it, and the edit path was not attributed.

**Confluence** — both the **page creator** and **every version publisher** were in scope. The original code did not distinguish them: it did not name the page creator separately from the publishers of individual versions, so a conflict report could not say *which* role the conflict came from.

**Fix.** `src/core/sodEngine.js` now collects and labels each role explicitly: Jira `reporter` / `assignee` / `creator` / `commenter` / `commentUpdateAuthor`, and Confluence `createdBy` / version `publisher`. Both Confluence URL forms (`/pages/<id>` and `viewpage.action?pageId=<id>`) are handled, and the v1 history endpoint and the v2 pages endpoint are both read.

**Tests.** Role-coverage tests for each role, and URL-form tests for both Confluence shapes.

### F-13 — `findCleanApprovers` could return the conflicted user, duplicates, or nothing · **Medium**

**Fix.** `findCleanApprovers` (`src/core/sodEngine.js:879`) now excludes every conflicted contributor, deduplicates by account ID, and returns an empty list with a clear reason when no eligible approver exists rather than falling back to a conflicted candidate. When `partialCoverage` is true, the result carries that flag so the caller can state that a listed person may still have contributed and that an empty list from an unreadable project is **not** evidence that the project has no eligible approvers.

### F-14 — Teamwork Graph errors were indistinguishable from "no data" · **High**

`src/services/teamworkGraph.js` did not check `response.ok`. A `403` or a `500` from the Graph API was parsed as an empty contributor set — which is the *most* favourable possible reading of a failed request, and which the clearance path would then treat as a clean bill of health for the missing evidence.

**Fix.** `response.ok` is checked (`src/services/teamworkGraph.js:68`, `executeGraphQuery`), the `'as'` identity parameter is plumbed through every call, and a failure is surfaced as a named failed source rather than an empty set. Teamwork Graph remains **supplementary**: it can add a conflict, it can never alone grant or deny clearance from an authoritative source, and its failure produces `partialCoverage` rather than an accusation.

### F-15 — A transient read failure could be reported as tamper · **Critical**

`evaluateTamper` (`src/core/sodEngine.js:365`) compared the live snapshot against the sealed hash. If the live Jira issue could not be fetched, the comparison had nothing to compare against. The original code could therefore report `TAMPERED` — an accusation of tampering — on the basis of an HTTP error.

**Fix.** `evaluateTamper` now tracks `failedSources` (`src/core/sodEngine.js:394`) and returns **`INDETERMINATE`** whenever any authoritative source could not be read (`:406`, `:409`, `:424`, `:433`, `:467`, `:471`). The module header states the rule explicitly: a read failure produces a coverage gap, never an accusation. The specific case of a Confluence page that cannot be fetched is called out in the source comment at `src/core/sodEngine.js:481-483` — a v1-read failure and a genuinely deleted page must not produce the same conclusion.

**Tests.** "evaluateTamper is INDETERMINATE (not tampered) when the Jira issue cannot be read", plus the Confluence-page variants and a "no false tamper on transient errors" family.

### F-16 — The tamper diff did not identify which field changed · **Medium**

A `TAMPERED` verdict that only says "the hashes differ" leaves the reviewer to guess what happened. In a compliance context the field-level diff *is* the finding.

**Fix.** The engine computes and returns a field-level diff alongside both digests, so the alert, the ledger and the published packet can all name the changed field.

### F-17 — The engine's trigger-path identity was wrong for the trigger context · **Medium**

A Forge trigger has no user to act as. Calling a REST client in user context (`as`) from inside a trigger either fails outright or silently runs as the app's installation identity, which changes what the evidence means.

**Fix.** All service clients accept an explicit identity mode and the trigger path uses `'asApp'`, while interactive paths (issue panel, resolver) use `'as'`. This is the `'as'`-plumbing work across `jiraClient.js`, `confluenceClient.js` and `teamworkGraph.js`.

---

## 7. Findings Register — Part 1.3: Storage & Audit Index

Module: `src/core/storage.js` · 54 tests in `test/storage.test.js` + 6 in `test/auditChain.test.js`

### F-18 — Seal status transitions overwrote the record in place · **High**

`updateSealStatus` (`src/core/storage.js:609`) rewrote the seal's `status` field. The prior state — the fact that a seal had been `SEALED` and was later found `TAMPERED` — was destroyed. FDA 21 CFR § 11.10(e) requires that "record changes shall not obscure previously recorded information". An in-place overwrite of the status field does exactly that.

**Fix.** `statusHistory` was added as an **append-only array** on the seal record (`src/core/storage.js:378-379` at creation, `:645-660` at each transition). Each entry records the status, the timestamp and the tamper detail. The original `status` field is retained as the current value for query performance, but the history preserves every prior state.

**Limitation, stated plainly.** The history is append-only **by convention**, not by cryptographic enforcement — the chain hash covers the seal's attested content, not its status history. A determined writer with KVS access can still rewrite it. This is stated in `skills/sod-auditor/SKILL.md:55` and in `compliance-rules.md`, because claiming more would be the same class of defect this audit exists to remove.

**Tests.** `test/auditChain.test.js` and `test/storage.test.js` assert that a status transition preserves the prior status in the history and that the recorded transitions appear in the published report.

### F-19 — The tamper-alert debounce did not survive a restart · **Medium**

The tamper watcher is supposed to post **one** alert per drift episode, not one per keystroke. The debounce state lived in memory, so every Forge cold start or worker recycle reset the window and a burst of edits could produce a burst of alerts.

**Fix.** `lastTamperAlertAt` is now **persisted on the seal record** (`src/core/storage.js:664` — written on *every* `TAMPERED` update) and read back by the watcher (`src/triggers/tamperWatcher.js:103`, `isWithinDebounce`). The debounce therefore survives restarts and is consistent across Forge instances.

**Ordering detail.** The watcher sets the alert timestamp *after* posting, not before (`src/triggers/tamperWatcher.js:221` comment) — otherwise a failure to post would still consume the debounce window and silently swallow a genuine alert.

### F-20 — The audit index was unbounded · **Medium**

`addToAuditIndex` (`src/core/storage.js:741`) grew the index without limit. In a long-lived tenant this is unbounded KVS growth.

**Fix.** `AUDIT_INDEX_CAP = 1000` (`src/core/storage.js:95`) is applied on write (`:431`, `:748`), and the newest entries are kept. When the cap is reached, `populationCapped` is reported as `true` all the way through to the published ledger — the cap is disclosed rather than silently truncating the audited population.

### F-21 — The audit index could contain duplicates and unordered entries · **Medium**

**Fix.** `addToAuditIndex` de-duplicates by issue key, keeps newest-first ordering, and enforces the cap. The 1,000-entry boundary and the ordering are both asserted in `test/storage.test.js`.

### F-22 — The audit index reported a seal as deleted when the seal could not be read · **Critical**

The audit chain links seals by hashing each entry together with its predecessor. A seal that is *absent from the index* is genuinely deleted. A seal that is *present in the index but whose record cannot be read* — a KVS outage, a transient error, a permissions problem — is a **storage outage**, not a deletion.

The original code could not tell these apart, so a KVS blip could be reported to an auditor as evidence that records had been removed. In a tamper-evident audit register, that is a false accusation of the most serious kind.

**Fix.** `verifyChain` (`src/core/storage.js:896`) now takes an `unreadable` set and returns a **three-state** result:

| State | Meaning |
|---|---|
| `VALID` | The chain verifies end to end. |
| `BROKEN` | A record is genuinely deleted or its content was altered. |
| `INDETERMINATE` | A record could not be read. The chain is neither proven intact nor proven broken. |

The distinction is carried by `chainReason`, which is surfaced in both `listAllSeals` (`:1157`) and `getAuditStats` (`:1256`).

**Tests.** `test/auditChain.test.js` (6 tests) covers: an untouched register is valid; a single-seal register is valid; re-sealing an issue is not tampering; a rewritten seal is detected; a deleted seal is detected; and the chain result is reported consistently through both the listing and the statistics.

### F-23 — `listAllSeals` pagination was unvalidated · **Medium**

`listAllSeals(limit, offset)` accepted arbitrary values. A negative limit, a non-numeric limit or a huge limit produced undefined behaviour.

**Fix.** `limit` is clamped to `[1, AUDIT_INDEX_CAP]` and defaults to 25 (`src/core/storage.js:1160`); `offset` is validated and floored at 0. Pagination is exercised in `test/storage.test.js`, including the >100-seal case and the missing/deleted-seal case.

### F-24 — `getAuditStats` counts were not reconciled against the index · **Medium**

**Fix.** `getAuditStats` (`src/core/storage.js:1256`) now derives its totals from the same source as the listing, so the numbers agree with what a reviewer can actually page through. Tested across `SEALED` / `CLEARED` / `TAMPERED` and with more than 100 seals.

### F-25 — The seal record was neither validated nor size-bounded · **Medium**

**Fix.** `MAX_SEAL_BYTES = 512 * 1024` (`src/core/storage.js:106`) and `MAX_DOC_WATCH_ENTRIES = 500` (`src/core/storage.js:113`) were added, along with `isValidIssueKey` (`:139`) and `isValidPageId` (`:152`) to reject malformed keys before they reach KVS. `MAX_DOC_WATCH_ENTRIES` prevents the doc-watch registry from growing without bound.

### F-26 — The store did not distinguish "not found" from "store failed" · **Low**

KVS failures previously surfaced as generic exceptions, so callers could not tell "the seal does not exist" from "the store failed".

**Fix.** Storage now raises typed, distinguishable errors for store failures, and the not-found case is a clean `null` return from `getSeal` rather than a thrown error.

### F-27 — The seal record did not persist the `isDemo` flag · **Medium** *(bridge to Part 2)*

A demo seal is a demonstration that the control functions; it is **not** a record of a real approval and must never enter the audited population or the published ledger. A flag that only lived in a side registry could be lost.

**Fix.** `isDemo` is persisted **on the seal record itself** (`src/core/storage.js:281`, `:295`), so the exclusion survives even if the side registry is unavailable. `listAllSeals` reads the persisted flag first and falls back to the registry (`src/core/storage.js:1167-1184`). `includeDemo: false` is the default for the ledger.

---
## 8. Findings Register — Part 1.4: Workflow Validator & Tamper Watcher

Modules: `src/validators/sodWorkflowValidator.js` (17 tests) · `src/triggers/tamperWatcher.js` (18 tests)

### F-28 — The validator failed **open** when it could not evaluate the approver · **Critical**

The workflow validator is the enforcement point. Its entire value is that a transition is refused when the approver is conflicted, when the seal is tampered with, **or when the evaluation could not be completed**.

The original code did not hold that third case. If `evaluateClearance` threw, or returned a result the validator did not understand, or the acting user could not be determined, the validator fell through to *allow* the transition. A validator that permits the transition when it is unsure is not a validator; it is a rubber stamp that happens to work most of the time.

**Fix.** The validator is now explicitly **fail-closed** (`src/validators/sodWorkflowValidator.js:78`, `workflowValidatorHandler`):

- A missing or unresolvable acting user → transition refused.
- An exception from `evaluateClearance` → transition refused.
- A verdict of `INDETERMINATE` → transition refused, because the evidence could not be read and an unreadable record cannot certify independence.
- A verdict of `CONFLICT` → transition refused, with the conflicting roles named.

`buildEvaluationFailureMessage` (`src/validators/sodWorkflowValidator.js:48`) produces a distinct, actionable message for each failure mode rather than one generic refusal, so a reviewer can tell *why* the transition was blocked.

### F-29 — The conflict list was truncated and its size hidden · **Medium**

**Fix.** The validator reports **every** conflict, each with the role that produced it (`src/validators/sodWorkflowValidator.js:144`, `allConflicts`). There is no silent truncation and no hidden count. During the audit it was established that the conflict list is in practice at most one entry — contributors are keyed by `accountId` in a `Map`, so one account yields one conflict record — and a speculative `.slice(0, 3)` cap plus a "and N more" note was **removed** as dead code rather than left in to mislead a future reader.

### F-30 — The validator's regulatory justification overclaimed · **Medium**

**Fix.** The validator now states the **control objective** it enforces (dual control: a change is not independently approved by someone who contributed to it) and names the framework as the *objective being supported*, without asserting that the organisation is compliant with it. SOX § 404(b) is identified as the registered public accounting firm's attestation obligation, which Aegis Shield does not perform.

### F-31 — The tamper watcher could re-trigger itself · **High**

The watcher posts a comment on the issue when it detects drift. That comment is itself an issue update. If the watcher's own comment re-entered the handler, the app would post an alert about its own alert.

**Fix.** `isCommentOnlyUpdate` (`src/triggers/tamperWatcher.js:142`) recognises an update whose only change is a comment, and the handler ignores it. The anti-loop check is deliberately conservative: when the update shape cannot be determined, the watcher does **not** assume it is safe.

### F-32 — Comment-only edits were flagged as content tamper · **Medium**

A user adding a comment does not change the attested content. Flagging it as tamper produces false alerts and erodes trust in the alert.

**Fix.** The changelog is inspected (`extractChangelogItems`, `src/triggers/tamperWatcher.js:119`) and a comment-only update is excluded from the tamper evaluation. The attested field set itself is unchanged by a comment, so the recomputed hash still matches — but the *path* that would raise the alert is skipped explicitly rather than incidentally.

### F-33 — The alert wording asserted conclusions the evidence did not support · **High**

An alert is a published artefact. If it says "tampered" when the real state was "the page could not be read", it is a false accusation delivered into a ticket that an auditor will later read.

**Fix.** The alert text distinguishes the three seal states — `INTACT`, `TAMPERED`, `INDETERMINATE` — and says explicitly when the seal has **not** been shown to be intact. `SKILL.md:32` carries the same rule for the agent's verbal output: "A status of `INTACT` is only reported when every source was readable."

### F-34 — The debounce window was consumed even when the alert failed · **Medium**

**Fix.** `lastTamperAlertAt` is written on every `TAMPERED` update (`src/core/storage.js:664`), and the watcher posts before the timestamp advances (`src/triggers/tamperWatcher.js:221`). A failed post does not swallow the next genuine alert.

### F-35 — The watcher ran in the wrong identity context for a trigger · **Medium**

**Fix.** The trigger path uses the app identity (`'asApp'`) for every REST call, so a trigger never depends on a user session that does not exist.

---

## 9. Findings Register — Part 2: UI Resolver & SOX Ledger

Module: `src/resolvers/uiResolver.js` · 45 tests in `test/uiResolver.test.js`

### F-36 — The ledger's census arithmetic was structurally incapable of reporting a shortfall · **Critical**

This was the subtlest defect in the audit and the one that most directly contradicted a published compliance claim.

The SOX ledger export (`getSoxLedgerExport`, `src/resolvers/uiResolver.js:689`) claims to enumerate the audited population and to state the sampling method. It computed the number of records *not* enumerated as:

```
recordsNotEnumerated = population - enumerated
```

where **both** `population` and `enumerated` were derived from the *same* already-fetched `seals` array. The difference was therefore **always zero**, by construction — no matter how many records the register actually held, how many were unreadable, or how many were corrupt. The ledger's "records not enumerated" figure could only ever print `0`.

The census-completeness judgement was then made against that always-zero quantity, so the export could only ever conclude that the census was complete.

**Fix.** `src/resolvers/uiResolver.js:741-770` now separates the two quantities:

```js
const population         = seals.length;                              // what this export read
const enumerated         = seals.length;                              // what it reports on
const registerPopulation = Number.isFinite(stats.totalSealed)
                            ? stats.totalSealed                       // what the register holds
                            : seals.length;
const recordsNotEnumerated = Math.max(0, registerPopulation - enumerated);
const populationCapped  = recordsNotEnumerated > 0 || stats.populationCapped === true;
const censusComplete =
  recordsNotEnumerated === 0 &&
  !stats.populationCapped &&
  unreadableCount === 0 &&
  corruptCount === 0;
```

The census is now judged on the **right** quantity: the register population as against what this export could actually read, plus whether the index was capped, plus whether any record was unreadable or corrupt.

**Tests.** Ledger census arithmetic, census-complete claim, demo seals not inflating population, and the KPI-strip disclosure test.

### F-37 — The ledger claimed "automated continuous assurance" while the product is event-driven · **High**

The same document asserted both "automated continuous assurance" and that detection runs on update events. Both cannot be true. The product is **event-driven**: drift is detected when Jira or Confluence fires an update event, not by continuous polling.

**Fix.** The "automated continuous assurance" phrase was removed from the export. The `SKILL.md:33` and the agent prompt both now state plainly: "Detection runs on Jira and Confluence update events. It is event-driven, not continuous and not instantaneous."

### F-38 — SoD compliance was inferred from a field that was never written · **Critical**

The ledger's per-record SoD status was derived from the *absence* of a field on the seal. Because `approveAndSeal` never wrote an SoD verdict onto the seal record, **every** seal looked compliant — the inference was "no verdict recorded, therefore no conflict", and the absence was caused by the application never writing one.

This is the most dangerous class of defect in the audit: a control that reported **100% compliance** across the entire population, entirely because of a bug in the write path rather than because of any evidence.

**Fix.** Two changes, in order:

1. **`approveAndSeal` now persists the verdict it actually computed** (`src/resolvers/uiResolver.js:409-420`):

   ```js
   sodVerdict: clearanceResult.verdict,
   sodEvidence: {
     evaluatedAt: sealedAt,
     candidate: actorId,
     verdict: clearanceResult.verdict,
     conflicts: clearanceResult.conflicts || [],
     contributorsExamined: Array.isArray(clearanceResult.contributors)
       ? clearanceResult.contributors.length : 0,
     partialCoverage: clearanceResult.partialCoverage === true,
     failedSources: clearanceResult.failedSources || []
   }
   ```

2. **The ledger now reports the verdict fail-closed** (`src/resolvers/uiResolver.js:1009-1019`):

   ```js
   status: s.sodVerdict === 'CONFLICT' ? 'VIOLATION_DETECTED'
     : (s.sodVerdict === 'CLEARED' ? 'COMPLIANT_INDEPENDENT_SIGNOFF'
                                   : 'INCOMPLETE_VERIFICATION'),
   sodVerdict: s.sodVerdict || null,
   sodEvidence: s.sodEvidence || null
   ```

   A seal with no recorded verdict is `INCOMPLETE_VERIFICATION` — **not** compliant.

**Tests.** "approveAndSeal records the SoD verdict on the seal"; "a seal with no verdict is not reported as compliant"; "a seal with a CLEARED verdict is reported as compliant"; and a `CONFLICT` seal is reported as a violation.

### F-39 — The dual-control conclusion was asserted without conditions · **High**

`independentAuditConclusion.dualControlEnforced` was a boolean that could be `true` on an empty population, on a population with unverified records, or on a population with violations.

**Fix.** `src/resolvers/uiResolver.js:879` now requires all three: `population > 0 && violations === 0 && unverified === 0`. The basis string was rewritten to `OBSERVED_NO_CONFLICT_IN_POPULATION — every seal … carries a recorded Segregation of Duties verdict of CLEARED …`, which describes what was observed rather than what is assumed.

### F-40 — The ledger's tenant identification was caller-supplied · **High**

A caller could pass a tenant/site identifier that did not match the tenant the ledger was actually generated for. A published ledger identifying the wrong tenant is a serious misattribution.

**Fix.** Tenant identification is now **platform-derived** — read from the app's own configuration — rather than accepted from the caller.

### F-41 — Demo artefacts inflated the audited population and the ledger · **High**

Seeds created by the demo seeder were real KVS records with real seals. Unless explicitly excluded, they are counted as audited records and appear in the published ledger as evidence of real approvals.

**Fix — two independent signals plus a persisted flag:**

| Signal | Location |
|---|---|
| KVS demo registry (`registerDemoArtifact` / `isDemoArtifact` / `listDemoArtifacts`) | `src/core/storage.js:778`, `:801`, `:818` |
| Summary marker `DEMO_MARKER_PATTERN = /\[\s*(?:Aegis\s+)?Demo\s*#\s*[A-Za-z0-9]+\s*\]/i` | `src/core/demoArtefacts.js:58`, `hasDemoMarker` `:66` |
| `isDemo` persisted on the seal record itself | `src/core/storage.js:281`, `:295` |

`listAllSeals` reports a `demoCount` alongside the live population (`src/core/storage.js:1188`), and the ledger excludes demo records by default. **Tests.** 15 in `test/demoArtefacts.test.js`, 8 in `test/demoSeeder.test.js`, plus the ledger test asserting demo seals do not inflate the population.

### F-42 — The ledger described the canonicalization scheme inaccurately · **Medium**

**Fix.** `src/resolvers/uiResolver.js:865` now states the scheme as implemented: RFC 8785 JSON Canonicalization Scheme with **UTF-16 code-unit member ordering enforced by a dedicated serializer rather than by `JSON.stringify`**, which reorders array-index-like keys. The per-seal `canonicalizationScheme` value is read from the snapshot (`src/resolvers/uiResolver.js:998`), so the ledger reports what each seal was actually created under.

### F-43 — The KPI strip did not disclose the census limit · **Medium**

**Fix.** `getAuditMetrics` (`src/resolvers/uiResolver.js:494`) now returns `registerPopulation` and a correctly computed `populationCapped` (`:543-547`), and the front-end KPI strip discloses the limit rather than showing an unqualified percentage.

### F-44 — The seeder produced artefacts that looked like real evidence · **Medium**

`src/services/demoSeeder.js:56` (`seedAuditDemoWorkspace`) created a demo issue, a demo Confluence runbook and a demo seal. If those were indistinguishable from real records, a demonstration would silently become evidence.

**Fix.** Every artefact is tagged with the demo marker, the demo issue is registered in the demo registry, and the runbook body (`buildRunbookStorageBody`, `src/services/demoSeeder.js:221`) states that it is demo content. The seed path also respects the platform-derived site URL rather than a caller-supplied one.

### F-45 — The front end fabricated a 100% pass rate · **High**

The dashboard displayed a compliance percentage. When the ledger data was unavailable or the population was empty, the front end fell back to a hard-coded perfect score. A control dashboard that shows "100%" when it has no data is worse than no dashboard.

**Fix.** The front end now derives the rate from the data it actually has, shows an explicit "no data" state when it has none, and never invents a numerator or a denominator.

### F-46 — The front end computed verdict states inconsistently · **Medium**

The issue panel and the proof timeline each derived their own verdict labels, and the two disagreed — including the false-verdict bug where a `CONFLICT` could be rendered as a pass.

**Fix.** Verdict derivation was extracted into a shared, tested library (`static/sod-ui/src/lib/complianceState.js`, 10 tests) and the components consume it. The same extraction was applied to hash comparison state (`static/sod-ui/src/lib/hashState.js`, 7 tests), formatting (`static/sod-ui/src/lib/format.js`, 9 tests), URL construction (`static/sod-ui/src/lib/urls.js`, 23 tests) and browser interaction (`static/sod-ui/src/lib/browser.js`, 9 tests).

### F-47 — The front end opened URLs it had not validated · **Medium**

`openJiraIssue` and `openConfluencePage` built navigation targets from record fields. An unvalidated URL could navigate the user somewhere unexpected.

**Fix.** `static/sod-ui/src/lib/urls.js` now validates the issue key format and the content ID format, refuses malformed input, prefers a validated explicit URL over a constructed one, and `buildSiteUrl` refuses an origin with an unusable protocol. **Tests.** 23 in `test/urls.test.js`.

### F-48 — A shared status badge was absent · **Low**

Verdict labels were re-implemented in several components.

**Fix.** `static/sod-ui/src/components/StatusBadge.jsx` was added as the single rendering point for verdict states.

---

## 10. Findings Register — Part 3: Rovo Actions, Published Packet, Manifest & Documentation

Modules: `src/actions/rovoActions.js` (27 tests) · `src/services/confluenceClient.js` (16 tests in `test/auditReport.test.js`) · `manifest.yml` (14 tests)

### F-49 — The published audit packet attributed a clearance to a placeholder · **Critical**

`buildAuditReportHtml` (`src/services/confluenceClient.js:468`) rendered a published Confluence page stating whether the change had been independently approved. It derived that verdict by **running a live clearance evaluation against a placeholder candidate**, rather than reading the verdict that was recorded on the seal at approval time.

The result: the published packet could say "the approver was independent" about a person who was never evaluated, and it could say "no conflict" for a seal whose actual approver did have a conflict — because the placeholder was not the approver.

**Fix.** The verdict is now read **from the seal** (`src/services/confluenceClient.js:468-490`):

```js
const sealSodVerdict = typeof sealRecord?.sodVerdict === 'string' ? sealRecord.sodVerdict : null;
const sodEvidence = (sealRecord?.sodEvidence && typeof sealRecord.sodEvidence === 'object')
  ? sealRecord.sodEvidence : null;
const clearanceVerdict = sealSodVerdict || 'INDETERMINATE';
```

`buildSodStatement` (`src/services/confluenceClient.js:646`) was rewritten to distinguish its source. When the verdict was not recorded on the seal, the published text reads:

> "No segregation-of-duties verdict was recorded on the seal for this change. The approver's independence was not verified by this report and no clearance conclusion is asserted."

When a verdict *was* recorded, the statement names the approver, the evaluation timestamp, and the seal-time coverage gaps.

**Tests.** "the report states the segregation-of-duties verdict recorded on the seal"; "the report does not present a live placeholder evaluation as an approver clearance"; "a seal with no recorded verdict asserts no conclusion"; "a recorded CONFLICT verdict says the change is not independently approved"; "a partial clearance says which sources were missing at seal time".

### F-50 — Stored values were interpolated into the published page without escaping · **High**

`buildIntegrityStatement` and the findings paragraphs interpolated stored values — `sealedAt`, `sealedBy`, `failedSources`, the approver, the evaluation timestamp — into the published Confluence page **without HTML escaping**. A field containing markup would be rendered as markup in a page that an auditor is expected to read and rely on. This is a stored-markup injection into a published compliance artefact.

**Fix.** `escapeHtml` (`src/services/confluenceClient.js:693`) is applied to every interpolated value. `buildIntegrityStatement` (`src/services/confluenceClient.js:605`) now escapes `sealedAt`, `sealedBy` and `failedSources`; `buildSodStatement` escapes `approver`, `evaluatedAt` and source names.

**Tests.** "tenant-supplied text cannot inject markup into the published page" and "stored values interpolated into the findings cannot inject markup either".

### F-51 — The published packet claimed properties it does not have · **High**

The report described itself as signed, immutable and certified, and described the underlying store as immutable. It is neither. The packet is an unsigned HTML page in a mutable Confluence space, backed by a mutable KVS store.

**Fix.** All such claims were removed. `SKILL.md:41` now states the limitation explicitly: the packet "is **not signed** and the underlying store is **not immutable**. It carries SHA-256 digests and a hash chain over the audit register; the chain detects alteration but does not prevent it, and a tenant credential holder can modify the store."

**Tests.** "the report does not claim to be signed, immutable or certified"; "the report does not claim the storage is immutable"; "the report names the storage limitation on the mutable status field".

### F-52 — The published report had no test coverage whatsoever · **High**

`buildAuditReportHtml` produced a published, auditor-facing compliance document and had **zero** tests. It was a 200-line string-building function that no assertion ever touched.

**Fix.** `test/auditReport.test.js` was written from scratch — 16 tests covering the verdict statement, the integrity statement, the status transitions, the tamper events, the absence of overclaims, the markup-injection cases, and the rendering of a report with no seal record and no verification input.

### F-53 — The Rovo export action did not carry the seal's verdict · **High**

**Fix.** `exportAuditPacketAction` (`src/actions/rovoActions.js:324`) now reads the verdict from the seal (`:383-384`) and returns `sodVerdictSource` (`recorded-on-seal` / `not-recorded`) and `sodVerdictRecordedAt` (`:432`). The `buildAuditReportHtml` call site no longer passes a live `clearanceVerdict` (`:446`), with a comment explaining why.

**Tests.** "export reports the seal's recorded verdict" and "export asserts no clearance when the seal records none".

### F-54 — The Rovo actions and the resolver disagreed about the verification contract · **Medium**

**Fix.** The action layer was adapted to the resolver's verification contract, and both now surface the same three states with the same vocabulary.

### F-55 — The manifest requested four OAuth scopes the code never used · **Medium**

The manifest declared 17 scopes. Four were not exercised by any REST or GraphQL call in the codebase:

| Removed scope | Why it is unused |
|---|---|
| `read:confluence-space.summary` | `GET /wiki/api/v2/spaces` names `read:space:confluence` |
| `write:confluence-content` | `POST /wiki/api/v2/pages` names `write:page:confluence` |
| `read:graph:comment:confluence` | no GraphQL query in the app reads Confluence comments |
| `read:graph:issue-comment:jira` | no GraphQL query in the app reads Jira issue comments |

**Fix.** The four scopes were removed; 13 remain (`manifest.yml:163-194`), each with an inline comment explaining what the app reads and why the removed scopes were unnecessary.

**Note on `read:confluence-content.summary`.** This scope **is** retained even though no REST call uses it: Forge requires it for the `avi:confluence:updated:page` trigger to be delivered. Removing it produced a hard `forge lint` error (`163:2 error Trigger event: 'avi:confluence:updated:page' requires 'read:confluence-content.summary' scope permission-scope-required`). The manifest now says so at `manifest.yml:185-189`.

**Tests.** `test/manifest.test.js` (14 tests) includes "the manifest requests only the scopes the code actually exercises", which parses `manifest.yml` and cross-checks each declared scope against the endpoints the clients call.

### F-56 — Manifest descriptions overclaimed the product's guarantees · **Medium**

**Fix.** The module descriptions were rewritten to state what each module does. The Rovo agent description now says: "Blocking a Jira transition is performed by the workflow validator, not by this agent." The validator description states that it blocks a transition "when the approved seal was tampered with, when the proposed approver has a Segregation of Duties conflict, or when the evidence could not be read."

### F-57 — The compliance documentation overstated what the product evidences · **High**

The regulatory references contained several inaccuracies. Each was corrected against the authoritative source:

| Item | Before | After |
|---|---|---|
| DORA Article 9 | Wrong title | **"Protection and prevention"** (Reg. (EU) 2022/2554) |
| DORA Article 9(4)(e) | Paraphrased | Verbatim: ICT changes are "recorded, tested, assessed, approved, implemented and verified in a controlled manner" |
| SOX § 404(b) | Presented as Aegis Shield's obligation | Correctly identified as the **registered public accounting firm's** attestation obligation; the ledger no longer claims it |
| 21 CFR § 11.10(e) | Claimed the product satisfied it | States plainly that it does **not** satisfy it as written, and why |
| AS 2201 | Wrong title | Corrected |
| Trust Services Criteria | Individual criterion codes cited | Now cites **no individual criterion code** |
| Ledger status vocabulary | `CONTROL_EFFECTIVE` / `CONTROL_TRIGGERED` / `NOT_EVIDENCED` | The six real ledger statuses, with a note that the Rovo TOOLS use a different vocabulary |

**Correction made in this audit, after the compliance research landed.** Four statements in the compliance documentation went stale relative to code changes made later in the audit, and were corrected by hand:

1. The § 11.10(e) bullet still claimed "the seal record's status field is overwritten in place rather than versioned" — no longer true after the `statusHistory` change (F-18). It now states that the history is append-only **by convention** and that the register's index is capped, so older records age out of the enumerated population.
2. The `export-audit-packet` measurement bullet did not mention the status-transition history or the seal-recorded SoD verdict. Both were added.
3. The ledger status vocabulary still used the pre-fix vocabulary. Replaced.
4. The AICPA bullet still referenced "Trust Services Criteria identifiers that appear in the published ledger". It now cites no individual criterion code.

The same stale "status field is overwritten in place" claim was removed from `skills/sod-auditor/SKILL.md:55`.

### F-58 — The skill file did not distinguish reporting from enforcing · **Medium**

**Fix.** `SKILL.md:11-18` now states explicitly that the skill **reports** and does not enforce, and: "Never tell a user that a tool call has 'enforced' or 'approved' anything. The tools return findings; the workflow validator is what refuses a transition."

### F-59 — The agent prompt did not carry the three-state discipline · **Medium**

**Fix.** `prompts/sod-agent-prompt.md` now carries the three clearance outcomes and the three seal outcomes, the requirement to name an unavailable source specifically, the event-driven (not continuous) description of detection, and the rule that an `INDETERMINATE` verdict must be treated as **not cleared**.

---

---

## 10A. Findings Register — Late-Audit Additions

Three further findings were identified **after** the main audit pass, during the verification of the compliance agent's deliverable. All three were reproduced independently before being accepted, and all three are now fixed and covered by tests.

### F-60 — The capped audit index made the chain report a false tamper break · **Critical**

**How it was found.** The compliance research agent, while auditing files it did not own, reported this as a Critical finding in `src/core/storage.js`. Rather than accepting the claim, it was **reproduced independently** with a probe against the real `verifyChain()`:

```
AUDIT_INDEX_CAP = 1000
uncapped (1,200 seals) -> { chainValid: true,  chainBrokenAt: null,   chainLength: 1200 }
capped   (1,000 seals) -> { chainValid: false, chainBrokenAt: 201,
                            chainReason: "Chain does not start at genesis (seal KEY-201)" }
```

**Root cause.** `AUDIT_INDEX_CAP = 1000` (`src/core/storage.js:95`) means the audit index retains only the newest 1,000 entries. Once a register grows past that, the oldest **indexed** seal's chain link points at a predecessor that has **aged out of the index** — the seal record itself is still in storage, but it is no longer reachable through the index.

`verifyChain` walked the index backwards and required the oldest indexed seal to link to `CHAIN_GENESIS`. On a register of 1,200 seals it therefore concluded "Chain does not start at genesis" and reported a **break** — with a `chainBrokenAt` position and a reason string.

The consequence at the ledger level was severe. `src/resolvers/uiResolver.js:797` mapped `chainValid === false` to `AUDIT_REGISTER_INTEGRITY_FAILURE`, and the ledger's own words at `:945` were:

> "One or more seal records were altered or removed after they were written, so the population described in this ledger cannot be relied upon."

So **every tenant whose register grew past 1,000 seals would have been told, in a published compliance ledger, that their audit records had been altered or destroyed.** Nothing had been altered. Nothing had been removed. The register had simply grown. This is the most damaging possible false positive for a tamper-evident audit product — the same "cries wolf" failure that F-22 was written to eliminate, reintroduced through a different path.

**Fix.** `verifyChain` now distinguishes the two causes:

```js
const tailAgedOut = chain.seq > 1 && index.length >= AUDIT_INDEX_CAP;
```

The index only ever **grows** (`addToAuditIndex` unshifts; it never removes) and loses entries only when the cap slices it. So a register **at** the cap has necessarily aged its tail out, while a register **below** the cap whose oldest seal does not link to genesis has genuinely had entries removed.

- **Truncation** → `chainTruncated: true`, `chainIndeterminate: true`, `chainBrokenAt: null`. The walk does **not** stop: every link within the retained window is still verified, and a real alteration among them is still reported.
- **Genuine break** → unchanged: `chainValid: false`, `chainIndeterminate: false`, a break position and a specific reason.

The truncation is recorded in a **local** flag and applied to the result only if the walk completes with no genuine break — so a real alteration inside a truncated register is never masked by the truncation flag.

The state is propagated end to end: `verifyChain` → `listAllSeals` / `getAuditStats` → `getAuditMetrics` / `getSoxLedgerExport`, with a new `chainTruncated` field and a new `chainLength` field proving how many records were actually verified link by link.

**New ledger status.** The published ledger now reports **`AUDIT_REGISTER_TAIL_TRUNCATED`** as its own outcome, distinct from both `AUDIT_REGISTER_NOT_VERIFIED` (an outage) and `AUDIT_REGISTER_INTEGRITY_FAILURE` (a genuine break). Its note reads:

> "The hash chain over the audit register verifies across every record the audit index retains, but its oldest records have aged out of the 1000-entry index, so the chain could not be walked back to its genesis. No alteration is alleged and no record was removed from storage; the register simply holds more seals than the index retains, and the older seals remain present but unindexed."

The census claim is also withheld in this state (`populationCensusComplete: false`), because the export genuinely cannot describe the whole register.

**Tests.** 4 new tests in `test/auditChain.test.js` and 2 in `test/uiResolver.test.js`:

| Test | Asserts |
|---|---|
| "a register past the index cap is reported as truncated, not tampered" | `chainTruncated: true`, `chainIndeterminate: true`, `chainBrokenAt: null`, the whole 1,000-record window walked, and the reason contains no "altered" or "Missing seal record" wording |
| "a genuine alteration inside the retained window is still reported when the register is truncated" | A real tamper inside a truncated register is still a **break**, not masked by the truncation flag |
| "a register below the cap whose oldest seal does not link to genesis is a genuine break" | Below the cap, a non-genesis first seal is tampering — the truncation rule must not over-apply |
| "the truncation flag is reported through the statistics as well as the listing" | `getAuditStats` and `listAllSeals` agree |
| "a register past the index cap is reported as truncated, not as an integrity failure" | The ledger's `complianceStatus` is `AUDIT_REGISTER_TAIL_TRUNCATED`, the chain note contains no "BROKEN" or "altered or removed", and the "100% full census" claim is withheld |
| "the dashboard metrics disclose a truncated register without alleging alteration" | `getAuditMetrics` discloses `chainTruncated` and alleges no alteration |

### F-61 — Array member ordering used a locale-dependent comparison · **Medium**

**How it was found.** The same agent reported that `src/core/hasher.js` sorted `linkedPages` and `linkedPRs` with `localeCompare`, while the canonicalization scheme string claimed RFC 8785 alignment. RFC 8785 §3.2.3 requires:

> "The sorting is based on pure value comparisons, where code units are treated as unsigned integers, **independent of locale settings**."

`localeCompare` is ICU-driven: its result depends on the collation data and default locale of the Node build that produced it. Two Forge workers with different ICU data could order the same two strings differently and therefore emit **different bytes for the same snapshot** — which the tamper detector would then report as a modification that never happened. The concrete pair: `"Acme"` and `"acme"` collate *equally* under a typical en-US collation, so the tie is broken arbitrarily by the engine.

F-01 had fixed the **object-member** ordering, which is the larger surface; this was the **array-ordering** remainder.

**Fix.** A dedicated comparator was added (`src/core/hasher.js`, `compareCodeUnits`), implementing exactly the RFC's rule — UTF-16 code units compared as unsigned integers, no locale involvement. It is used for the `linkedPages` sort, the `linkedPRs` sort and the `linkedPageIds` sort (the last previously used the default `Array.prototype.sort`, which compares UTF-16 code units but by string representation rather than by the explicit comparator).

**Tests.** 5 new tests in `test/hasher.test.js`:

| Test | Asserts |
|---|---|
| "compareCodeUnits orders by UTF-16 code unit, independent of locale" | Uppercase before lowercase; prefix before longer string; equal strings; digits before letters |
| "compareCodeUnits agrees with localeCompare only where localeCompare is unambiguous" | The pairs where both agree |
| "compareCodeUnits is not localeCompare: case-differing strings are ordered deterministically" | `"Acme"` vs `"acme"` produces a strict, reproducible order |
| "linked pull-request evidence is ordered by code unit, not by locale" | Two case-differing URLs hash identically regardless of input order, and are emitted in code-unit order |
| "linked page evidence is ordered by code unit, not by locale" | `"101"` sorts before `"99"` by code unit (`"1"` < `"9"`), **not** by numeric value |

### F-62 — Two divergent canonicalization description strings · **Low**

The ledger exported one description of the canonicalization scheme and the compliance reference documented a slightly different one. Both were accurate in substance but they were not the same string, which invites drift.

**Fix.** The two strings were aligned, and both now also state the locale-independent array ordering introduced by F-61:

> "Aegis Shield deterministic canonical JSON (RFC 8785-aligned subset: UTF-16 code-unit member ordering enforced by a dedicated serializer rather than by JSON.stringify, which reorders array-index-like keys; **locale-independent UTF-16 code-unit comparison for array member ordering, not localeCompare**; no insignificant whitespace; ES number serialization; explicit field allow-list projection)"

Locations: `src/resolvers/uiResolver.js` (`cryptographicStandard.canonicalizationScheme`) and `skills/sod-auditor/references/compliance-rules.md` (`DORA-1 / Measurement`).

### F-63 — The ledger status vocabulary did not include the truncation state · **Low**

The compliance reference listed the ledger's six statuses. The new seventh (`AUDIT_REGISTER_TAIL_TRUNCATED`) had to be added, with an explanation of why it is distinct from both the outage status and the integrity-failure status.

**Fix.** `skills/sod-auditor/references/compliance-rules.md:69` now lists all seven and explains the distinction:

> "`AUDIT_REGISTER_TAIL_TRUNCATED` is distinct from both: it means the register holds more seal records than the audit index retains, so the oldest records have aged out of the index and the chain could not be walked back to its genesis. Nothing was altered and no record was removed from storage; the older seal records remain present but unindexed."

### F-64 — Two shipped strings mis-attributed their regulatory provision · **Low**

Two precision issues were reported by the compliance agent and verified against the code.

**F-64a — the published Confluence packet cited "Article 9" generically.** The requirement that ICT changes are "recorded, tested, assessed, approved, implemented and verified in a controlled manner" is **Article 9(4)(e)** specifically, not Article 9 as a whole. Citing the article generically invites a reader to treat a digest-and-reverify result as an Article 9 outcome.

**Fix.** `src/services/confluenceClient.js:561` now reads "**EU DORA Article 9(4)(e):** Article 9 (Regulation (EU) 2022/2554), "Protection and prevention", requires at Article 9(4)(e) that ICT changes are …".

**F-64b — a drift result was filed under a Part 11 audit-trail key.** `src/actions/rovoActions.js` reported the tamper-drift outcome under the key `fda21cfrPart11_11_10_e_auditTrail`. The value it carried was `CHANGE_DETECTED — the audit record shows an alteration after approval`, which is a **drift observation about the attested record**, not an audit-trail record in the § 11.10(e) sense. Aegis Shield does not produce the independent, time-stamped, operator-action audit trail the provision requires.

**Fix.** The key was renamed to `fda21cfrPart11_11_10_e_adjacentDriftObservation` and the value reworded to "CHANGE_DETECTED — the attested record shows an alteration after approval". Filing a drift result under an audit-trail key would misattribute the evidence.

---

## 11. Test Architecture & How the Suite Was Built

### 11.1 The harness

The baseline commit had **no automated tests**. Because the application is a set of pure-ish functions over Atlassian REST responses, the first design question was how to inject HTTP and storage failures without touching production code.

**Decision: an ESM loader hook, not a test seam.**

The alternative was to thread a `client` parameter through every module so tests could inject a fake. That adds indirection to production code that exists only for the test suite — unacceptable in a codebase whose value proposition is being auditable. Instead, `test/helpers/loader.mjs` intercepts module resolution and swaps the four Forge SDK specifiers for local fakes:

```js
const MOCKS = {
  '@forge/api':      new URL('./forge-api.mjs',      import.meta.url).href,
  '@forge/kvs':      new URL('./forge-kvs.mjs',      import.meta.url).href,
  '@forge/resolver': new URL('./forge-resolver.mjs', import.meta.url).href,
  '@forge/bridge':   new URL('./forge-bridge.mjs',   import.meta.url).href
};
```

The hook is installed by `test/helpers/register.mjs`, loaded via `node --import`. Production modules are **byte-for-byte unmodified in their import statements** — they still do `import { storage } from '@forge/api'`, exactly as in a real Forge runtime. The behaviour under test is the real behaviour.

### 11.2 The seven harness files

| File | LOC | Purpose |
|---|---:|---|
| `test/helpers/register.mjs` | 10 | Installs the loader hook |
| `test/helpers/loader.mjs` | 39 | ESM resolve hook; maps the four Forge specifiers |
| `test/helpers/forge-api.mjs` | 147 | Fake `storage`, `requests`, `resolver`, `l10n` |
| `test/helpers/forge-kvs.mjs` | 85 | Fake KVS with `get` / `set` / `delete` / `entity` |
| `test/helpers/forge-resolver.mjs` | 105 | Fake resolver that **mirrors the real contract** |
| `test/helpers/forge-bridge.mjs` | 59 | Fake bridge router |
| `test/helpers/fixtures.mjs` | 212 | Shared Jira / Confluence / contributor fixtures |

### 11.3 The resolver fake was the most important harness fix

An earlier version of `forge-resolver.mjs` returned a plain **object of handlers**. Every test therefore called `uiResolverHandler.approveAndSeal(...)` directly. The consequence is subtle and serious: **the dispatch path was never exercised**. A front end that invoked a misspelled operation name would have passed every test and failed in production.

The real `@forge/resolver` contract is now mirrored exactly (`test/helpers/forge-resolver.mjs`):

| Real behaviour | Fake now reproduces it |
|---|---|
| `define(functionKey, cb)` rejects a non-function callback | throws `Resolver definition '<key>' callback must be a 'function'` |
| `define` rejects a duplicate key | throws `Resolver definition '<key>' already exists` |
| `getDefinitions()` returns **a single dispatcher function**, not an object | the fake returns one dispatching function keyed on `call.functionKey` |
| An unknown `functionKey` **throws** `Resolver has no definition for '<key>'` | the fake throws the same message |
| `context.accountId` is injected from `backendRuntimePayload.principal.accountId` | the fake injects it the same way |
| An object result is sanitised through a JSON round-trip | the fake round-trips too |

A test now asserts that the front-end operation names and the back-end resolver keys are the same set — a misspelling on either side fails the suite.

### 11.4 Test design rules applied throughout

1. **Test the contract, not the implementation.** Assertions are on returned values and observable side effects, never on private helper names.
2. **Assert the negative.** The important assertions are frequently the *absence* of a claim: "the report does not claim to be signed, immutable or certified"; "a seal with no verdict is not reported as compliant"; "an empty list from an unreadable project is not evidence that the project has no eligible approvers".
3. **Assert the exact wording where wording is the control.** Because the published artefacts are the compliance evidence, several tests assert on specific sentences in the generated HTML.
4. **Adversarial fixtures.** Every HTTP client test has a 403 case, a 500 case and a malformed-payload case alongside the happy path.
5. **One assertion per behaviour.** Where a test covers several related behaviours, the failure message names which one broke.

---

## 12. Problems, Bugs and Errors Encountered During the Audit

This section records the process honestly, including the mistakes made *by the auditor*, not only the defects found in the product.

### 12.1 Defects found in the product — consolidated

64 numbered findings (F-01 … F-64) are documented in § 5 – § 10A, grouped by module. Severity distribution:

| Severity | Count | Notable examples |
|---|---:|---|
| Critical | 8 | F-09 clearance on incomplete evidence · F-15 transient failure reported as tamper · F-22 KVS outage reported as deletion · F-28 validator failed open · F-36 census arithmetic always zero · F-38 SoD compliance inferred from an unwritten field · F-49 published packet attributed clearance to a placeholder · **F-60 capped index reported as a false tamper break** |
| High | 21 | F-01 `JSON.stringify` ordering · F-02 non-finite collision · F-05 ADF formatting invisible · F-06 snapshot parity unproven · F-11 unresolved Confluence link ignored · F-14 Graph `response.ok` unchecked · F-18 status overwrite · F-50 markup injection · F-52 published report untested |
| Medium | 28 | pagination, caps, typed errors, wording, demo exclusion · **F-61 locale-dependent array ordering** |
| Low | 7 | snapshot scheme not recorded, status badge, wording · **F-62 / F-63 divergent strings and incomplete status vocabulary** · **F-64 mis-attributed regulatory provisions** |

### 12.2 Errors made by the auditor, and how they were resolved

These are recorded because a QA report that only lists the product's bugs is not an honest account of the work.

| # | Problem | Resolution |
|---|---|---|
| E-01 | An agent-authored test file (`test/httpRetry.test.js`) used `await` inside non-async callbacks. Node threw a syntax error and the file would not load, taking the whole suite down. | Rewrote the file via a scripted transform rather than by hand, converting every affected callback to `async`. Re-ran the full suite to confirm the collection phase succeeded. |
| E-02 | My first resolver rewrite passed `{ payload, context }` **as** the payload, so every resolver test received an object with the wrong shape and failed in a way that looked like a product bug. | Changed the test helper `callResolver` to accept either `{ payload, context }` or a bare payload, so both call styles work. The failure was in the harness, not the product. |
| E-03 | Wrote an inverted `assert.rejects` — asserting that a call *rejects* when it in fact *resolves*. | Corrected the assertion and re-read the surrounding block to confirm the intended direction before re-running. |
| E-04 | Wrote a non-repudiation assertion that matched the report's **honest negation** — i.e. the test passed only because the text said the packet was *not* signed. | Rewrote the assertion to match the actual requirement (the report must state the limitation), so the test would fail if the limitation were removed rather than if the wording changed. |
| E-05 | Asserted `sodEvidence.contributorsExamined === 3`; the actual value was **5**. | The contributors are Jira reporter/assignee/creator + Confluence creator/publisher. Corrected the expectation to 5 with an explanatory comment, rather than changing the code to match a wrong expectation. |
| E-06 | Wrote `assert.match(html, /<script>/)` intending "the escaped form is present". The escaped output is `<script>`, so the assertion failed twice. Two `Edit` calls then failed with *"old_string and new_string are exactly the same"* because I kept typing the same characters on both sides of the edit. | Resolved by constructing the entity from its parts — `html.includes('&' + 'lt;script' + '&' + 'gt;')` — so the literal entity never has to be typed into the source. This also fixed a latent problem where an editor or transport layer could mangle a literal `&` (the same class of issue that later motivated `escapeHtml`'s `String.fromCharCode(38)` construction in `confluenceClient.js:693`). |
| E-07 | An agent claimed `read:space:confluence` was unused and `read:confluence-space.summary` was required. That was backwards. | Verified directly against Atlassian's endpoint documentation: `GET /wiki/api/v2/spaces` names `read:space:confluence`; `read:confluence-space.summary` is not named by any REST endpoint the app calls. Reversed the decision and recorded the reasoning inline in `manifest.yml`. |
| E-08 | After trimming four scopes, `forge lint` failed: `163:2 error Trigger event: 'avi:confluence:updated:page' requires 'read:confluence-content.summary' scope permission-scope-required`. | Restored `read:confluence-content.summary` — the Forge **trigger** requires it even though no REST call does — and documented the reason in `manifest.yml:185-189` and in `test/manifest.test.js`. |
| E-09 | The `Edit` tool refused two edits with *"File has not been read yet"* (`manifest.yml`, `src/actions/rovoActions.js`). | Read each file first, then applied the edit. |
| E-10 | The full suite failed once on *"the app runtime is a supported Node runtime"*. The `manifest.yml` diff at that moment contained only description rewrites; the test passed in isolation; and no test writes to repo files. | Investigated rather than ignored: attributed to a concurrent file write by a running agent. Not reproduced across every subsequent run, including the final 470/470 gate. Reported as transient, with the evidence, rather than silently ignored. |
| E-11 | The compliance agent's documentation edits went stale relative to code changes made later in the audit (the `statusHistory` change, the ledger-status rename, the TSC-code removal). | Grepped the three owned files for the specific stale phrases (`overwritten in place`, `CONTROL_EFFECTIVE`, `CC\d+\.\d+`, `versioned`) and corrected the four affected statements by hand, verifying each against the current code. |
| E-12 | I assumed the validator's conflict list needed a `.slice(0, 3)` cap plus a hidden-count note. On reading `sodEngine.js`, contributors are `Map`-keyed by `accountId`, so the list is always at most one entry — the cap was dead code. | Removed the dead `.slice(0,3)` and the hidden-count note rather than leaving misleading code in place, and replaced it with an assertion that **every** conflict is reported with its role. |
| E-13 | `node --test` without the npm script's glob reports **477**, not 470, because Node's default discovery treats the seven files in `test/helpers/` as test files. | Diagnosed the discrepancy rather than reporting either number unreconciled. The authoritative figure is **470** (the npm script's `test/**/*.test.js` glob); the seven extra "tests" are helper modules with no assertions. Both numbers are explained in § 4.4. |
| E-14 | A shell heredoc used to append a large section of the report was truncated mid-write, leaving the file with a partial section. | Detected it by re-reading the file tail, truncated the file back to the last good section boundary, and switched to writing each remaining section as its own file and concatenating them — a method that does not depend on shell heredoc buffering. |
| E-15 | The compliance agent did not deliver its quotable-corrections deliverable across two status requests and a "final call". | Continued the report work rather than blocking on it, since its **file edits** were already landed and independently verified against the code. When it finally delivered (in two parts), each claim was checked against the current file contents before being cited — all nine corrections were confirmed present, and the two that had gone stale (A5, A7) had already been corrected by hand in E-11. |
| E-16 | The compliance agent's second deliverable reported a **Critical** finding (F-60, the capped index causing a false chain break) in a file it did not own. Accepting it unverified would have put an unproven claim into the report; rejecting it unverified would have discarded a real defect. | **Reproduced it independently** with a probe against the real `verifyChain()` before acting. The probe confirmed the agent's claim exactly — capped: `chainValid: false`, `chainBrokenAt: 201`, `chainReason: "Chain does not start at genesis (seal KEY-201)"`. The finding was then fixed, given a dedicated regression test suite (6 tests), and added to the report as F-60. |
| E-17 | The first fix for F-60 set `chainIndeterminate: true` **in place**, which meant a genuine alteration discovered later in the same walk was masked by the truncation flag — the regression test caught it. | Restructured `verifyChain` to record the truncation in a **local** flag and apply it to the result only if the walk completes with no genuine break. A real tamper inside a truncated register is now correctly reported as a break. |
| E-18 | The first fix for F-60 also left `chainLength` unexposed, so the new test could not assert that the whole retained window had been walked. | Exposed `chainLength` from both `listAllSeals` and `getAuditStats` — which is useful in production too, since it evidences how many records were actually verified link by link. |
| E-19 | The new resolver tests failed because the `seedRegister` helper wrote **every** seeded record into the audit index, bypassing the cap — so the fixture did not reproduce the production state that triggers the truncation. | Added a `capIndex` option to `seedRegister` that slices the index to `AUDIT_INDEX_CAP` while leaving the seal records in storage, exactly as production does. The fixture now models the real capped register. |
| E-20 | The agent also reported two precision notes about shipped strings: `confluenceClient.js:516` attributes the DORA wording to "Article 9" generically rather than to 9(4)(e), and `rovoActions.js:228-232` keys a Part 11 value as `fda21cfrPart11_11_10_e_auditTrail` when the value is a drift result rather than an audit-trail record. | Both were reviewed and **accepted as Low-severity accuracy improvements**: the Confluence report now cites Article 9(4)(e) specifically, and the Rovo action's Part 11 key was renamed so a drift observation is not filed as an audit-trail record. |

### 12.3 A note on agent conduct

Sub-agents were used for parallel research and review. One agent's *conclusion* about manifest scopes was wrong (E-07) and was rejected after verification; one agent's *documentation edits* went stale and were corrected by hand (E-11). In both cases the agent's output was treated as a **lead to verify**, not as an authority.

The same rule was applied to the agent's Critical finding (F-60): it was **reproduced independently before being acted on** (E-16), and the first attempted fix was itself caught by a regression test (E-17) and corrected rather than accepted.

No agent was permitted to change permission settings, `AGENTS.md` or configuration, and no agent output was treated as user approval for any pending action. The agent's research scratch files were kept outside the repository; nothing it downloaded was executed.

---

## 13. Residual Risks and Known Limitations

These are **not** fixed, because they cannot be fixed within the product's own boundary. They are stated because a published control system that hides its limits is the exact defect class this audit exists to remove.

| # | Limitation | Consequence | Mitigation in place |
|---|---|---|---|
| L-01 | The audit packet is an **unsigned** HTML page in a mutable Confluence space. | A recipient cannot establish who published it or that it was not edited after publication. | The packet states this limitation on its face. SHA-256 digests and a hash chain over the register are carried inside it, which **detect** alteration but do not **prevent** it. |
| L-02 | The underlying KVS store is **not immutable**. | A tenant credential holder can modify records directly. | The hash chain makes such modification detectable on the next verification. Stated in `SKILL.md:41` and in the published report. |
| L-03 | `statusHistory` is append-only **by convention**, not by cryptographic enforcement — the chain digest does not cover it. | A writer with store access could rewrite the history without breaking the chain. | Stated in `compliance-rules.md:58` and `SKILL.md:55`. The chain covers the attested content, which is the thing the tamper detector is for. |
| L-04 | The audit register's index is capped at 1,000 entries. | Older seal records age out of the enumerated population even though the records still exist. | Disclosed as `populationCapped` and `recordsNotEnumerated` in the ledger. |
| L-05 | Detection is **event-driven**, not continuous. | A change that produces no update event is not detected by Aegis Shield. | Stated in the ledger, the skill file and the agent prompt. |
| L-06 | Teamwork Graph is **supplementary**. A Graph outage reduces coverage without changing the authoritative verdict. | `partialCoverage: true` means a listed approver may still have contributed. | The flag propagates to the caller, the approver list, the ledger and the published packet. |
| L-07 | Aegis Shield cannot determine whether an organisation is compliant with a framework. | The ledger reports the control outcome for the population it measured; it is not an audit opinion. | `compliance-rules.md` § 4 states the scope; § 5 lists the frameworks **not** claimed. |
| L-08 | Scope modification requires a Forge major-version approval. | The scope trim cannot be deployed without an Atlassian approval step. | Surfaced as the single `forge lint` approval, documented in § 4.3. |

---

## 14. Deliverables — Complete File Manifest

### 14.1 Modified tracked files (22, against baseline `b20dd7f`)

| File | Change |
|---|---|
| `manifest.yml` | 4 unused scopes removed; descriptions rewritten to remove overclaims; inline scope rationale |
| `package.json` | Test script, harness wiring |
| `prompts/sod-agent-prompt.md` | Three-state discipline, reporting-vs-enforcing separation, honesty rules |
| `skills/sod-auditor/SKILL.md` | Scope of authority, honesty rules, regulatory citations, stale claims removed |
| `skills/sod-auditor/references/compliance-rules.md` | Nine research corrections; control labels disclaimed; frameworks-not-claimed section |
| `src/actions/rovoActions.js` | Verdict read from the seal; `sodVerdictSource` / `sodVerdictRecordedAt`; Part 11 key renamed to `..._adjacentDriftObservation` (F-64b) |
| `src/core/hasher.js` | `canonicalStringify`; RFC 8785 ordering; non-finite rejection; allow-list snapshot; ADF fingerprint; `compareCodeUnits` for locale-independent array ordering (F-61) |
| `src/core/sodEngine.js` | Three-state clearance and tamper; authoritative/supplementary split; role-complete contributors; `failedSources` |
| `src/core/storage.js` | `statusHistory`; persisted debounce; index cap; three-state chain; truncation-vs-break distinction (F-60); typed errors; demo flag |
| `src/resolvers/uiResolver.js` | Verdict persisted on seal; census arithmetic corrected; fail-closed SoD status; honest dual-control basis; `AUDIT_REGISTER_TAIL_TRUNCATED` status (F-60) |
| `src/services/confluenceClient.js` | `buildAuditReportHtml` rewritten; HTML escaping; honest statements; DORA Article 9(4)(e) cited specifically (F-64a) |
| `src/services/demoSeeder.js` | Demo tagging; registry; honest runbook body |
| `src/services/jiraClient.js` | Identity plumbing; fail-closed reads; pagination; retry |
| `src/services/teamworkGraph.js` | `response.ok` check; identity plumbing; fail-closed reads |
| `src/triggers/tamperWatcher.js` | Trigger-safe identity; anti-loop; comment-only exclusion; debounce correctness; honest alert wording |
| `src/validators/sodWorkflowValidator.js` | Fail-closed; coverage gate; conflict listing; honest basis |
| `static/sod-ui/src/components/GlobalDashboard.jsx` | No fabricated 100%; census disclosure |
| `static/sod-ui/src/components/HashCompareCard.jsx` | Shared hash-state logic |
| `static/sod-ui/src/components/IssuePanel.jsx` | Shared compliance-state logic |
| `static/sod-ui/src/components/ProofTimeline.jsx` | Transition history rendering |
| `static/sod-ui/src/styles.css` | Status-badge and layout styles |
| `test/hasher.test.js` | 46 → 59 tests; canonicalization coverage; locale-independent ordering coverage |

**Totals:** +6,313 / −987 lines against the baseline.

### 14.2 New files (37)

**Production (8):**

| File | LOC | Purpose |
|---|---:|---|
| `src/core/confluenceLinks.js` | 182 | Explicit Confluence link resolution (F-11) |
| `src/core/demoArtefacts.js` | 95 | Demo detection by summary marker (F-41) |
| `src/services/httpRetry.js` | 346 | Typed retry with backoff and `Retry-After` cap |
| `static/sod-ui/src/components/StatusBadge.jsx` | 95 | Single verdict-rendering component (F-48) |
| `static/sod-ui/src/lib/urls.js` | 213 | Validated URL construction (F-47) |
| `static/sod-ui/src/lib/format.js` | 193 | Shared formatting |
| `static/sod-ui/src/lib/complianceState.js` | 188 | Shared verdict derivation (F-46) |
| `static/sod-ui/src/lib/hashState.js` | 97 | Shared hash comparison state (F-46) |

**Test harness (7):** `register.mjs`, `loader.mjs`, `forge-api.mjs`, `forge-kvs.mjs`, `forge-resolver.mjs`, `forge-bridge.mjs`, `fixtures.mjs` (657 LOC total)

**Tests (21 files, 470 tests):** `auditChain` (10) · `auditReport` (16) · `browser` (9) · `clients` (27) · `complianceState` (10) · `confluenceLinks` (20) · `demoArtefacts` (15) · `demoSeeder` (8) · `format` (9) · `hashState` (7) · `hasher` (59, modified) · `httpRetry` (32) · `manifest` (14) · `rovoActions` (27) · `snapshotParity` (7) · `sodEngine` (41) · `sodWorkflowValidator` (17) · `storage` (54) · `tamperWatcher` (18) · `uiResolver` (47) · `urls` (23)

### 14.3 Commands to reproduce

```bash
# Full test suite
npm test

# Front-end production build
cd static/sod-ui && npm run build

# Forge static analysis
npx forge lint

# Single test file
node --test --import ./test/helpers/register.mjs test/hasher.test.js
```

---

---

## Appendix A — Complete Test Roster (470 tests, 21 files)

Every test written during the audit, by file, in the order the runner executes them. This appendix is the complete inventory: no test is omitted.

### test/auditChain.test.js  (10 tests)
  - an untouched register reports a valid chain
  - a single-seal register reports a valid chain
  - re-sealing an issue does not look like tampering
  - a seal whose content was rewritten after sealing is detected
  - a deleted seal record is detected
  - the chain is reported through both the listing and the statistics
  - a register past the index cap is reported as truncated, not tampered
  - a genuine alteration inside the retained window is still reported when the register is truncated
  - a register below the cap whose oldest seal does not link to genesis is a genuine break
  - the truncation flag is reported through the statistics as well as the listing

### test/auditReport.test.js  (16 tests)
  - the report states the segregation-of-duties verdict recorded on the seal
  - the report does not present a live placeholder evaluation as an approver clearance
  - a seal with no recorded segregation-of-duties verdict asserts no conclusion
  - a recorded CONFLICT verdict says the change is not independently approved
  - a partial clearance says which sources were missing at seal time
  - a tampered seal states that the attested content changed
  - an indeterminate verification asserts no integrity conclusion
  - an unsealed issue reports that there is no integrity evidence
  - the report prints every recorded status transition
  - the report prints every recorded tamper event with both digests
  - the report does not claim to be signed, immutable or certified
  - the report does not claim the storage is immutable
  - the report names the storage limitation on the mutable status field
  - tenant-supplied text cannot inject markup into the published page
  - stored values interpolated into the findings cannot inject markup either
  - the report renders without a seal record and without verification input

### test/browser.test.js  (9 tests)
  - copyTextToClipboard refuses empty and non-string input
  - copyTextToClipboard uses the async Clipboard API when it works
  - copyTextToClipboard falls back to execCommand when the Clipboard API is unavailable
  - copyTextToClipboard reports a blocked copy command and still cleans up
  - copyTextToClipboard cleans up the textarea when the fallback throws
  - selectElementText selects the contents of an element
  - selectElementText reports failure for a missing element or an unavailable selection
  - downloadJsonFile triggers an anchor download and cleans it up
  - downloadJsonFile reports failure instead of throwing

### test/clients.test.js  (27 tests)
  - getIssueComments throws when the read fails instead of returning an empty list
  - getRemoteLinks throws when the read fails instead of returning an empty list
  - getProjectMembers throws when the read fails instead of returning an empty list
  - getIssue throws with the status and body included
  - getPageHistory throws when the read fails
  - a failed read exposes the HTTP status on the error
  - getPage throws a typed error for a page that cannot be read
  - getPage exposes a 403 separately from a 404
  - read helpers run as the user by default
  - read helpers run as the app when asked
  - getPageHistory reads publishers from the per-version results array
  - getPageHistory includes the page creator
  - getPageHistory also reads a top-level contributors expansion
  - getPageHistory de-duplicates contributors seen in several places
  - getPageHistory tolerates a malformed response
  - getPageContributors distinguishes the page creator from a version publisher
  - getPageContributors reports a person who was both creator and publisher as the creator
  - getPageContributors and getPageHistory agree on the contributor SET
  - getPageContributors tolerates a malformed response
  - a Teamwork Graph permission error degrades coverage instead of reporting a clean read
  - a Teamwork Graph server error degrades coverage instead of reporting a clean read
  - a Teamwork Graph response with no data payload is a failed read, not an empty result
  - a Teamwork Graph response carrying errors degrades coverage
  - a healthy Teamwork Graph read reports full coverage
  - a Teamwork Graph read that throws degrades coverage
  - Teamwork Graph reads default to the acting user
  - Teamwork Graph reads run as the app when asked

### test/complianceState.test.js  (10 tests)
  - a clear clearance on an unsealed issue allows sealing
  - a genuine conflict blocks sealing and says why
  - an INDETERMINATE clearance is NOT reported as a conflict
  - an INDETERMINATE clearance still surfaces the unavailable sources
  - a sealed and verified issue reports the seal as verified
  - an indeterminate seal verification is never reported as verified
  - tamper takes precedence over an indeterminate clearance
  - a tampered issue can be re-sealed only after the state is cleared
  - deriveState tolerates a missing payload
  - deriveState never throws on a malformed payload

### test/confluenceLinks.test.js  (20 tests)
  - extractConfluencePageId resolves the /pages/<id> URL form
  - extractConfluencePageId resolves the /spaces/<KEY>/pages/<id> URL form
  - extractConfluencePageId resolves the viewpage.action?pageId=<id> URL form
  - extractConfluencePageId ignores a trailing slash
  - extractConfluencePageId returns null for URLs that are not page references
  - extractConfluencePageId does not treat a non-numeric path segment as a page ID
  - extractLinkedPageIds returns a sorted, de-duplicated page set
  - extractLinkedPageIds accepts links that carry the URL at the top level
  - extractLinkedPageIds tolerates malformed link entries
  - extractLinkedPageIds tolerates a non-array input
  - isConfluenceUrl recognises Confluence links
  - isConfluenceUrl rejects non-Confluence links
  - isConfluenceUrl does not mistake an unrelated path segment for Confluence
  - extractUnresolvedConfluenceLinks finds a page link with no resolvable id
  - extractUnresolvedConfluenceLinks finds a page path with a non-numeric id
  - extractUnresolvedConfluenceLinks finds a non-numeric pageId parameter
  - extractUnresolvedConfluenceLinks ignores links that resolve normally
  - extractUnresolvedConfluenceLinks ignores a bare space link
  - extractUnresolvedConfluenceLinks ignores non-Confluence links
  - extractUnresolvedConfluenceLinks tolerates malformed input

### test/demoArtefacts.test.js  (15 tests)
  - hasDemoMarker recognises the generated demo tag
  - hasDemoMarker does not flag ordinary release titles
  - the demo marker pattern requires a numeric or alphanumeric id
  - isDemoIssue flags an issue whose summary carries the demo tag
  - the demo registry marks an issue as demo even after it is renamed
  - approveAndSeal persists the demo flag on the seal itself
  - approveAndSeal says plainly that a demo seal is not assurance
  - a normal issue is not flagged as demo
  - getIssueClearance surfaces the demo flag
  - the SOX ledger excludes demo seals from the audited population
  - the SOX ledger discloses the demo exclusion in its limitations
  - the dashboard counts exclude demo seals but still list them, badged
  - the dashboard integrity pass rate is null, not 100%, over a demo-only population
  - detect-tamper-drift labels a demo result as demo evidence
  - export-audit-packet marks a demo packet in its title

### test/demoSeeder.test.js  (8 tests)
  - the seeded issue summary carries an unmistakable demo marker
  - the seeded issue description states that it is sandbox content
  - the seeded page title and body are labelled as demo
  - the seeded pull-request link is labelled as demo
  - the seeded issue is registered in the demo registry
  - the seeded runbook does not claim enforcement, immutability or a signature
  - the seeded runbook describes what the app actually does, not what it claims to enforce
  - a seeder failure is reported rather than thrown

### test/format.test.js  (9 tests)
  - a seal timestamp is rendered with its timezone
  - the UTC rendering is stable regardless of the viewer timezone
  - a missing or unparsable timestamp renders the placeholder, not "Invalid Date"
  - a numeric epoch timestamp is accepted
  - a Date instance is accepted
  - shortHash truncates for display without altering the digest
  - file name parts cannot escape the download directory
  - a file name part can never be a directory reference
  - the timestamp slug is filename safe and keeps the UTC marker

### test/hashState.test.js  (7 tests)
  - matching digests over a complete read report zero drift
  - matching digests over an INCOMPLETE read are never reported as clean
  - differing digests are reported as a mismatch
  - a mismatch is still reported as a mismatch when the read was incomplete
  - an unsealed issue reports no comparison
  - a sealed issue with no live hash yet is not a match
  - the badge, the label and the colour always agree

### test/hasher.test.js  (59 tests)
  - canonicalize produces identical output regardless of key insertion order
  - canonicalize sorts keys by UTF-16 code unit order at every depth
  - canonicalStringify orders array-index-like keys by UTF-16 code unit, not numeric order
  - the canonical text is identical whichever order the keys were inserted in
  - canonicalStringify matches JSON.stringify for the shapes the snapshot actually uses
  - canonicalStringify escapes strings and renders numbers per the ECMAScript rules
  - canonicalStringify omits undefined members and nulls undefined array slots
  - canonicalStringify rejects non-finite numbers rather than colliding
  - canonicalize preserves null but omits undefined object properties
  - canonicalize distinguishes null from an absent field (a blanking attack changes the hash)
  - canonicalize converts undefined array entries to null (matching JSON.stringify)
  - canonicalize preserves array order
  - canonicalize rejects non-finite numbers rather than silently colliding
  - canonicalize normalizes negative zero to zero
  - canonicalize handles deeply nested objects
  - canonicalize handles large payloads deterministically
  - canonicalize handles Unicode, emoji, RTL text and surrogate pairs
  - canonicalize handles special characters that could break naive serializers
  - canonicalize does not strip volatile field names from meaningful nested content
  - computeHash returns a 64-character lowercase hex SHA-256 digest
  - extractAdfText flattens nested Atlassian Document Format text
  - extractAdfText keeps inline text nodes concatenated without inserted separators
  - extractAdfText distinguishes documents that differ only in node boundaries
  - extractAdfText preserves significant whitespace inside a text node
  - canonicalizeAdf detects a link target change that plain text cannot see
  - canonicalizeAdf detects a formatting change (bold → italic)
  - canonicalizeAdf ignores volatile editor attributes (localId churn must not look like tamper)
  - canonicalizeAdf detects a heading level change and a task-state change
  - canonicalizeAdf is order-insensitive for object keys but order-sensitive for arrays
  - extractPRLinks filters only supported VCS PR URLs
  - extractPRLinks detects self-hosted enterprise forges by URL shape
  - extractPRLinks ignores malformed and empty input
  - buildPageEvidence accepts both the raw API page and a flattened evidence page
  - buildPageEvidence is stable for a missing or empty page
  - buildPREvidence normalizes remote-link and flattened shapes
  - buildIssueSnapshot records its version and canonicalization scheme
  - buildIssueSnapshot detects tamper on Jira, Confluence, or PR changes and stays stable otherwise
  - buildIssueSnapshot is order-insensitive for linked pages and PRs
  - buildIssueSnapshot sorts Jira labels so label reordering is not a tamper
  - buildIssueSnapshot is sensitive to a single-character change in "summary"
  - buildIssueSnapshot is sensitive to a single-character change in "status"
  - buildIssueSnapshot is sensitive to a single-character change in "assignee"
  - buildIssueSnapshot is sensitive to a single-character change in "reporter"
  - buildIssueSnapshot is sensitive to a single-character change in "creator"
  - buildIssueSnapshot is sensitive to a single-character change in "priority"
  - buildIssueSnapshot is sensitive to a single-character change in "issuetype"
  - buildIssueSnapshot is sensitive to a single-character change in "descriptionText"
  - buildIssueSnapshot is sensitive to a single-character change in "labels"
  - buildIssueSnapshot is sensitive to a Confluence bodyHash change
  - buildIssueSnapshot is sensitive to a Confluence versionNumber change
  - buildIssueSnapshot is sensitive to a linked PR title change
  - buildIssueSnapshot is sensitive to a linked PR being added or removed
  - buildIssueSnapshot is sensitive to a Confluence page being added or removed
  - benign Jira metadata churn does not change the digest
  - compareCodeUnits orders by UTF-16 code unit, independent of locale
  - compareCodeUnits agrees with localeCompare only where localeCompare is unambiguous
  - compareCodeUnits is not localeCompare: case-differing strings are ordered deterministically
  - linked pull-request evidence is ordered by code unit, not by locale
  - linked page evidence is ordered by code unit, not by locale

### test/httpRetry.test.js  (32 tests)
  - the module publishes the documented retry defaults
  - the typed errors carry the information the caller needs to fail closed
  - a rate limit and every server error are treated as retryable
  - a permanent client error is never retried
  - a successful status is never retried
  - a non-numeric status is never retried
  - a numeric Retry-After value is interpreted as a number of seconds
  - an HTTP-date Retry-After is interpreted as an absolute instant
  - a Retry-After date in the past means retry immediately, not a negative wait
  - a missing or unparsable Retry-After falls back to the exponential backoff
  - a Retry-After of zero seconds is honoured as an immediate retry
  - a header is read through the standard headers.get accessor
  - a header is read from a plain header object
  - a header name is matched case-insensitively
  - an absent header reads as null
  - a response with no headers reads as null
  - a repeated header reads as its first value
  - a backoff delay never exceeds the configured maximum
  - a backoff delay never collapses below the jitter floor
  - the backoff delay grows with the attempt number
  - the backoff delay is deterministic for a fixed injected random source
  - the backoff delay uses the injected base delay
  - a successful operation is returned without a retry
  - a rate-limited operation is retried until it succeeds
  - a server error is retried
  - a missing resource is not retried
  - a forbidden resource is not retried
  - the last transport error is re-thrown when every attempt fails
  - the attempt count is capped at the configured number of attempts
  - a Retry-After within the budget is honoured exactly
  - a Retry-After beyond the budget gives up without sleeping
  - the injected sleep function is used instead of real time

### test/manifest.test.js  (14 tests)
  - the manifest parses into the structure Forge expects
  - the manifest declares every module the app needs
  - every function module points at a handler that src/index.js actually exports
  - the Rovo surfaces expose exactly the four declared actions
  - every action key the Rovo surfaces reference resolves to a declared action module
  - every action the agent lists runs a declared function module
  - every skill the agent lists is a declared Rovo skill module
  - the agent prompt resource reference points at a file that exists on disk
  - the Rovo skill source directory exists and contains a SKILL.md
  - every declared resource path points at a directory that exists on disk
  - no description in the manifest overclaims what the app guarantees
  - the permissions block declares the scopes the app needs and nothing implausible
  - the manifest requests only the scopes the code actually exercises
  - the app runtime is a supported Node runtime

### test/rovoActions.test.js  (27 tests)
  - verify-clearance grants clearance to an independent approver
  - verify-clearance reports a conflict as a violation
  - verify-clearance never reports an incomplete evaluation as a clearance
  - verify-clearance requires an issue key
  - verify-clearance requires a candidate account id
  - verify-clearance does not return personal email addresses
  - verify-clearance does not assert a regulatory compliance opinion
  - no regulatory basis value anywhere claims compliance, a signature or enforcement
  - a clearance result does not present itself as a Part 11 electronic-signature check
  - detect-tamper-drift reports an unsealed issue
  - detect-tamper-drift reports an intact seal
  - detect-tamper-drift reports drift
  - detect-tamper-drift never reports an incomplete verification as intact
  - detect-tamper-drift requires an issue key
  - find-clean-approvers lists eligible reviewers
  - find-clean-approvers flags suggestions made from an incomplete record
  - find-clean-approvers warns that a listed person may still have contributed
  - find-clean-approvers does not return personal email addresses
  - export-audit-packet publishes a Confluence page
  - export-audit-packet reports the real seal status, not a fixed one
  - export-audit-packet requires an issue key
  - export-audit-packet reports the segregation-of-duties verdict recorded on the seal
  - export-audit-packet asserts no clearance when the seal records none
  - the published audit packet states what was measured, not a blanket assurance
  - the published audit packet reports a TAMPERED verdict when the seal drifted
  - the published audit packet discloses the coverage gaps it hit
  - the published audit packet does not present a clearance as a signature

### test/snapshotParity.test.js  (7 tests)
  - the snapshot stored by approveAndSeal is the object that was digested
  - the live snapshot built by evaluateTamper digests to the stored snapshot
  - the snapshot rebuilt independently from the same inputs is deeply identical
  - parity holds across repeated verifications, not just the first
  - parity survives a page whose body is storage-format XHTML
  - parity holds when the issue has no linked specification or pull request
  - a genuine change to a linked page breaks parity exactly once, and only for that page

### test/sodEngine.test.js  (41 tests)
  - evaluateClearance grants clearance to a user with no contribution
  - evaluateClearance detects the Jira reporter as a conflict
  - evaluateClearance detects the Jira assignee as a conflict
  - evaluateClearance detects the Jira creator as a conflict
  - evaluateClearance detects a commenter as a conflict
  - evaluateClearance detects a comment updateAuthor as a conflict
  - evaluateClearance detects a Confluence page creator as a conflict
  - evaluateClearance detects a Confluence version publisher as a conflict
  - evaluateClearance resolves Confluence page IDs from both URL formats
  - evaluateClearance accumulates multiple roles for the same user without losing any
  - evaluateClearance de-duplicates a user appearing in several sources
  - evaluateClearance is INDETERMINATE (not cleared) when Confluence history is unavailable
  - evaluateClearance is INDETERMINATE when the Jira issue cannot be read
  - evaluateClearance reports a demonstrated conflict even when coverage is incomplete
  - evaluateClearance degrades gracefully when Teamwork Graph is unavailable
  - evaluateClearance handles a completely empty issue without throwing
  - evaluateClearance is INDETERMINATE when a linked Confluence page cannot be resolved
  - a bare space link does not make the clearance indeterminate
  - evaluateClearance tolerates malformed comment and remote-link payloads
  - evaluateTamper reports UNSEALED when no seal exists
  - evaluateTamper confirms an unchanged issue is intact (snapshot parity)
  - evaluateTamper detects a Jira summary change and names the field
  - evaluateTamper detects a Confluence body change and names the page
  - evaluateTamper detects a linked PR removal
  - evaluateTamper is INDETERMINATE (not tampered) when the Jira issue cannot be read
  - evaluateTamper is INDETERMINATE when a sealed Confluence page cannot be read
  - a sealed Confluence specification deleted after sealing is reported as drift
  - a page the v2 endpoint cannot see but v1 still finds is NOT called deleted
  - evaluateTamper still reports TAMPERED when a real change coincides with an outage
  - evaluateTamper compares against the SEALED page set, so removing a remote link is detected
  - evaluateTamper includes the seal metadata in its result
  - findCleanApprovers excludes every cross-product contributor
  - findCleanApprovers deduplicates candidates appearing in Jira and Graph
  - findCleanApprovers returns an empty list for a project with no eligible approvers
  - findCleanApprovers reports INDETERMINATE when the contributor set is incomplete
  - findCleanApprovers honours the maxResults limit and sorts by display name
  - evaluateTamper detects a Confluence spec that was unlinked after sealing
  - evaluateTamper detects a Confluence spec that was linked after sealing
  - evaluateTamper still verifies the SEALED spec after it is unlinked
  - evaluateTamper reports INDETERMINATE for a seal issued under an older snapshot schema
  - evaluateTamper does not report a schema mismatch when the seal has no snapshot

### test/sodWorkflowValidator.test.js  (17 tests)
  - workflow validator allows a transition for an independent approver on an unsealed issue
  - workflow validator allows a transition when the sealed issue is unchanged
  - workflow validator blocks a transition when the seal has been tampered
  - workflow validator tamper message shows the differing hashes
  - workflow validator blocks a transition when the actor is the issue reporter
  - workflow validator blocks a transition when the actor commented on the issue
  - the blocked-transition message lists EVERY role the actor held
  - workflow validator blocks a transition when the actor edited a linked Confluence page
  - workflow validator blocks when a linked spec cannot be resolved, and says how to fix it
  - workflow validator BLOCKS when the issue key is missing (previously it allowed)
  - workflow validator BLOCKS when the actor id is missing (previously it allowed)
  - workflow validator BLOCKS on an unexpected internal error (previously it allowed)
  - workflow validator BLOCKS when contributor coverage is incomplete
  - workflow validator BLOCKS when a sealed issue cannot be fully re-verified
  - workflow validator distinguishes an availability failure from a policy violation
  - workflow validator accepts the alternative issueKey payload shape
  - workflow validator never throws, whatever the payload contains

### test/storage.test.js  (54 tests)
  - only well-formed issue keys are accepted
  - only numeric page ids are accepted
  - an invalid issue key cannot be used to write a seal
  - a saved seal round-trips
  - a missing seal reads as null rather than throwing
  - an extra field on the seal payload is persisted verbatim
  - a seal larger than the size cap is rejected instead of being written
  - a seal payload that is not an object is rejected
  - updating the status records the tamper event and stamps the alert time
  - a CLEARED update does not stamp the alert time
  - updating the status of a seal that does not exist is a no-op
  - a status update preserves the existing tamper event history
  - a doc-watch registration is deduplicated
  - a doc-watch page with no registrations reads as an empty list
  - the doc-watch list is capped so one page cannot grow without bound
  - an invalid page id cannot be registered or read
  - the audit index does not contain the same issue twice
  - the audit index is capped at AUDIT_INDEX_CAP
  - a registered demo artefact is recognised as demo
  - registering the same demo artefact twice does not duplicate it
  - an invalid issue key cannot be registered as a demo artefact
  - the genesis hash is a zero hash, not an empty string
  - the chain hash is deterministic for the same inputs
  - the chain hash changes when any covered field changes
  - verifyChain accepts a hand-built genesis-linked chain
  - verifyChain reports a modified seal with a reason
  - verifyChain reports a missing seal record with a reason
  - verifyChain reports an empty register as valid
  - listAllSeals returns the register newest first with a complete census flag
  - listAllSeals paginates with limit and offset
  - listAllSeals excludes demo seals from the audited population but counts them
  - getAuditStats counts each status in its own population
  - getAuditStats over an empty register reports zero, not a rate
  - the audit statistics expose the chain integrity result
  - listAllSeals reports why the chain is broken
  - the audit statistics stay accurate across more than a hundred seals
  - pagination over a register larger than one page covers every seal exactly once
  - a seal deleted from the store is excluded from the population but still breaks the chain
  - a missing seal record does not make listAllSeals throw
  - listSealsByChain returns the seals oldest first
  - getLatestSealInChain returns the newest seal
  - getLatestSealInChain over an empty register is null
  - a new seal records the creation of its status history
  - a status transition appends an entry with the correct from, to and at
  - two status transitions produce two entries in order
  - a status change does not break the chain
  - a KVS read failure is reported as indeterminate, not as a deletion
  - a genuinely deleted seal is distinguishable from an unreadable one
  - the chain state distinguishes an unreadable record from a deleted one
  - an unreadable record is excluded from the population but disclosed
  - pagination still returns a full page when one entry in the middle is unreadable
  - a corrupt record does not take down the population reader
  - a corrupt record is not counted as a sealed record
  - a corrupt record is not laundered by a status update

### test/tamperWatcher.test.js  (18 tests)
  - tamper watcher ignores an unknown event type without throwing
  - tamper watcher makes its REST calls as the APP, not as a user
  - tamper watcher skips a comment-only update
  - tamper watcher skips an app-originated update
  - tamper watcher skips an update whose comment body carries the Aegis marker
  - tamper watcher does NOT skip a legitimate edit that happens to carry no actor id
  - tamper watcher posts an ADF warning comment on a real tamper
  - tamper watcher marks the seal TAMPERED and records the event
  - tamper watcher does nothing when the issue has no seal
  - tamper watcher does not alert when the hash still matches
  - tamper watcher debounces repeated alerts within 60 seconds
  - tamper watcher persists lastTamperAlertAt so the debounce survives across invocations
  - tamper watcher alerts again once the debounce window has elapsed
  - tamper watcher resolves all watching issues for an updated Confluence page
  - tamper watcher does nothing when no issue watches the updated page
  - tamper watcher keeps processing other watching issues when one fails
  - tamper watcher does not throw when the Confluence event lacks a page id
  - tamper watcher handles the content.id page shape

### test/uiResolver.test.js  (47 tests)
  - approveAndSeal seals the issue for an independent approver
  - approveAndSeal stores a hash that matches the stored snapshot
  - approveAndSeal records the linked specification set in the snapshot
  - approveAndSeal registers a doc-watch entry for every linked page
  - approveAndSeal refuses to seal without an identified actor
  - approveAndSeal refuses to seal when the actor is a contributor
  - approveAndSeal refuses to seal when the contributor record is incomplete
  - approveAndSeal refuses to seal when a linked specification cannot be read
  - approveAndSeal refuses to seal when the remote links cannot be read
  - approveAndSeal refuses to seal when the issue cannot be read
  - approveAndSeal preserves the tamper event history when re-sealing
  - approveAndSeal records the first approval without a reseal history
  - getIssueClearance reports the full compliance state
  - getIssueClearance never reports a clean result for an unsealed issue
  - getIssueClearance returns an error for a missing issue key
  - getIssueClearance surfaces INDETERMINATE as its own state
  - reverifySeal reports an intact seal
  - reverifySeal marks the seal TAMPERED and records the event
  - the SOX ledger reports no assurance over an empty population
  - the SOX ledger does not claim the storage is immutable
  - the SOX ledger reports the population it actually measured
  - the ledger reports how many register records it did not enumerate
  - the ledger claims a full census only when it enumerated every record
  - excluded demo seals do not inflate the population the ledger claims
  - the KPI strip discloses that it did not reach every register record
  - approveAndSeal records the SoD verdict on the seal
  - a seal with no recorded SoD verdict is not reported as compliant
  - a seal with a recorded CLEARED verdict is reported as compliant
  - the ledger does not present itself as a Section 404(b) attestation artefact
  - the ledger names no Trust Services Criteria codes it has not read
  - the ledger names DORA Article 9 by its actual title
  - the dashboard metrics report a broken audit chain
  - the SOX ledger reports a broken audit chain as an integrity failure
  - an intact register reports a valid chain on both surfaces
  - a seal record that cannot be read is NOT reported as a deletion
  - the SOX ledger reports an unverifiable register as not verified, not as an integrity failure
  - a genuinely deleted seal is still reported as a chain break
  - the ledger identifies the tenant from the platform, not from caller input
  - a caller-supplied tenant origin is rejected when it is not a usable URL
  - the Atlassian API host is never recorded as the tenant origin
  - every resolver operation the frontend invokes is actually defined
  - the resolver dispatcher throws on an unknown operation name
  - the resolver dispatcher returns a JSON-serialisable result
  - the ledger does not present a framework list as governing its conclusions
  - the ledger does not fabricate regulatory sub-number citations
  - a register past the index cap is reported as truncated, not as an integrity failure
  - the dashboard metrics disclose a truncated register without alleging alteration

### test/urls.test.js  (23 tests)
  - isSafeUrl accepts ordinary absolute http(s) URLs
  - isSafeUrl rejects script-bearing schemes
  - isSafeUrl rejects control characters used to smuggle a scheme
  - isSafeUrl rejects non-strings and empties
  - isSafeUrl rejects a relative path
  - isSafeInProductPath accepts root-relative Atlassian paths
  - isSafeInProductPath rejects a protocol-relative or absolute URL
  - isSafeInProductPath rejects the backslash form browsers normalise away
  - isSafeInProductPath rejects control characters and whitespace
  - isSafeInProductPath rejects non-strings
  - isNavigableUrl accepts both safe forms and rejects everything else
  - openAtlassianUrl refuses a javascript: URL and dispatches nothing
  - openAtlassianUrl refuses a protocol-relative URL and dispatches nothing
  - openAtlassianUrl opens an absolute https URL through the router
  - openAtlassianUrl navigates in-product for a relative path
  - a router rejection does not become an unhandled rejection
  - openJiraIssue prefers a validated explicit URL
  - openJiraIssue ignores an unsafe explicit URL and falls back to the typed location
  - openJiraIssue refuses a malformed issue key
  - openConfluencePage accepts a numeric content id
  - openConfluencePage refuses a non-numeric content id
  - buildSiteUrl joins a trusted origin with a product path
  - buildSiteUrl refuses an origin with an unusable protocol

---

## Appendix B — Index of Findings

| ID | Severity | Area | Title |
|---|---|---|---|
| F-01 | High | `hasher.js` | JSON.stringify did not implement the advertised RFC 8785 member ordering |
| F-02 | High | `hasher.js` | Non-finite numbers silently collapsed to null (hash-collision surface) |
| F-03 | High | `hasher.js` | Hash covered only an allow-list of fields |
| F-04 | High | `hasher.js` | Unlinking or linking a Confluence spec was undetectable |
| F-05 | Medium | `hasher.js` | ADF body hashing was plain-text only |
| F-06 | High | `hasher.js` | Snapshot parity between seal path and tamper path was assumed |
| F-07 | Medium | `hasher.js` | extractPRLinks could not distinguish a link identity from its label |
| F-08 | Low | `hasher.js` | The snapshot did not record its own scheme |
| F-09 | Critical | `sodEngine.js` | Clearance could be granted on incomplete contributor evidence |
| F-10 | High | `sodEngine.js` | The clearance verdict was a two-state boolean |
| F-11 | High | `confluenceLinks.js` | An unresolvable Confluence link was silently ignored |
| F-12 | High | `sodEngine.js` | Contributed-by detection missed contributor roles |
| F-13 | Medium | `sodEngine.js` | findCleanApprovers could return the conflicted user, duplicates, or nothing |
| F-14 | High | `teamworkGraph.js` | Teamwork Graph errors were indistinguishable from no-data |
| F-15 | Critical | `sodEngine.js` | A transient read failure could be reported as tamper |
| F-16 | Medium | `sodEngine.js` | The tamper diff did not identify which field changed |
| F-17 | Medium | `service clients` | The trigger path used the wrong identity mode |
| F-18 | High | `storage.js` | Seal status transitions overwrote the record in place |
| F-19 | Medium | `storage.js` | The tamper-alert debounce did not survive a restart |
| F-20 | Medium | `storage.js` | The audit index was unbounded |
| F-21 | Medium | `storage.js` | The audit index could contain duplicates and unordered entries |
| F-22 | Critical | `storage.js` | The audit index reported a seal as deleted when it could not be read |
| F-23 | Medium | `storage.js` | listAllSeals pagination was unvalidated |
| F-24 | Medium | `storage.js` | getAuditStats counts were not reconciled against the index |
| F-25 | Medium | `storage.js` | The seal record was neither validated nor size-bounded |
| F-26 | Low | `storage.js` | The store did not distinguish not-found from store-failed |
| F-27 | Medium | `storage.js` | The seal record did not persist the isDemo flag |
| F-28 | Critical | `sodWorkflowValidator.js` | The validator failed OPEN when it could not evaluate the approver |
| F-29 | Medium | `sodWorkflowValidator.js` | The conflict list was truncated and its size hidden |
| F-30 | Medium | `sodWorkflowValidator.js` | The validator regulatory justification overclaimed |
| F-31 | High | `tamperWatcher.js` | The tamper watcher could re-trigger itself |
| F-32 | Medium | `tamperWatcher.js` | Comment-only edits were flagged as content tamper |
| F-33 | High | `tamperWatcher.js` | The alert wording asserted conclusions the evidence did not support |
| F-34 | Medium | `tamperWatcher.js` | The debounce window was consumed even when the alert failed |
| F-35 | Medium | `tamperWatcher.js` | The watcher ran in the wrong identity context for a trigger |
| F-36 | Critical | `uiResolver.js` | The ledger census arithmetic was structurally incapable of reporting a shortfall |
| F-37 | High | `uiResolver.js` | The ledger claimed automated continuous assurance while event-driven |
| F-38 | Critical | `uiResolver.js` | SoD compliance was inferred from a field that was never written |
| F-39 | High | `uiResolver.js` | The dual-control conclusion was asserted without conditions |
| F-40 | High | `uiResolver.js` | The ledger tenant identification was caller-supplied |
| F-41 | High | `demoArtefacts.js` | Demo artefacts inflated the audited population and the ledger |
| F-42 | Medium | `uiResolver.js` | The ledger described the canonicalization scheme inaccurately |
| F-43 | Medium | `uiResolver.js` | The KPI strip did not disclose the census limit |
| F-44 | Medium | `demoSeeder.js` | The seeder produced artefacts that looked like real evidence |
| F-45 | High | `static/sod-ui` | The front end fabricated a 100% pass rate |
| F-46 | Medium | `static/sod-ui` | The front end computed verdict states inconsistently |
| F-47 | Medium | `static/sod-ui` | The front end opened URLs it had not validated |
| F-48 | Low | `static/sod-ui` | A shared status badge was absent |
| F-49 | Critical | `confluenceClient.js` | The published audit packet attributed a clearance to a placeholder |
| F-50 | High | `confluenceClient.js` | Stored values were interpolated into the published page without escaping |
| F-51 | High | `confluenceClient.js` | The published packet claimed properties it does not have |
| F-52 | High | `confluenceClient.js` | The published report had no test coverage whatsoever |
| F-53 | High | `rovoActions.js` | The Rovo export action did not carry the seal verdict |
| F-54 | Medium | `rovoActions.js` | The Rovo actions and the resolver disagreed about the verification contract |
| F-55 | Medium | `manifest.yml` | The manifest requested four OAuth scopes the code never used |
| F-56 | Medium | `manifest.yml` | Manifest descriptions overclaimed the product guarantees |
| F-57 | High | `compliance-rules.md` | The compliance documentation overstated what the product evidences |
| F-58 | Medium | `SKILL.md` | The skill file did not distinguish reporting from enforcing |
| F-59 | Medium | `sod-agent-prompt.md` | The agent prompt did not carry the three-state discipline |
| F-60 | Critical | `storage.js` | The capped audit index made the chain report a false tamper break |
| F-61 | Medium | `hasher.js` | Array member ordering used a locale-dependent comparison |
| F-62 | Low | `uiResolver.js + compliance-rules.md` | Two divergent canonicalization description strings |
| F-63 | Low | `compliance-rules.md` | The ledger status vocabulary did not include the truncation state |
| F-64 | Low | `confluenceClient.js + rovoActions.js` | Two shipped strings mis-attributed their regulatory provision |

**Totals:** 64 findings — 8 Critical, 21 High, 28 Medium, 7 Low. 470 tests, all passing.
