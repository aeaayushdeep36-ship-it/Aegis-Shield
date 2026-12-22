# CHANGES — Aegis Shield (Tier A base)

Working-copy report for `D:\Freelance\Aegis Sheild\Aegis`, on top of base commit `6cce04a` (branch `main`). All work below is uncommitted in the worktree (+907 lines across 11 modified files, plus 9 new untracked files). This is the **base** app; the sibling `Aegis Advanced` folder is a separate working copy with additional C-tier modules (Ed25519 signing, N-eye quorum, JSM gate, export archive, PR seals) that are **not** part of this folder.

**Identity:** this folder carries the app's own console id (`ari:cloud:ecosystem::app/2e737949-…`, manifest.yml:223) with no shared-id warning — correct for the base app. The Advanced copy is the one that must mint a distinct id before deploy.

---

## 1. New modules (untracked → new)

| Module | Purpose |
|---|---|
| `src/core/anomalies.js` | Approval-behaviour observations. Disclosure-only: anomalies are reported, never accusations; they do not alter clearance verdicts. |
| `src/core/freezePolicy.js` | Change-freeze window policy. KVS record under `policy:freeze`; admin get/save operations exposed through the resolver. |
| `src/core/merkle.js` | Register checkpoint (Merkle tree) over the seal register; root recomputation and checkpoint records under `chain:merkle`. |
| `src/triggers/verificationSweep.js` | Scheduled hourly sweep: re-verifies a bounded round-robin batch of sealed issues and voids stale seals. Covers changes the platform never announced (lost events, uninstalled app, pre-registration seals). Unreadable records are treated as coverage gaps, never as passes; the sweep never throws. State rides under `sweep:last`. |

## 2. Modified files (highlights)

- `manifest.yml` (+25) — new `scheduledTrigger` `aegis-verification-sweep` (hourly, `appIsLicensed: true` filter) → `index.verificationSweepHandler`; new `app.rovo` discovery metadata block (tag/description/keywords) — **required by the platform when a manifest declares `rovo:skill`/`rovo:mcp` modules** (enforced from 5 Jan 2027; this was the folder's only `forge lint` issue and is now resolved — lint reports no issues).
- `src/index.js` (+2) — exports `verificationSweepHandler`.
- `src/triggers/tamperWatcher.js` (+6) — `isWithinDebounce` exported so the sweep and the watcher share ONE debounce implementation and cannot drift into an alert storm.
- `src/core/storage.js` (+150) — new KVS record families and helpers: freeze-policy record (`policy:freeze`), sweep state (`sweep:last`), Merkle checkpoint (`chain:merkle`) with `computeRegisterMerkleRoot` / `refreshMerkleCheckpoint`. Export-time register integrity root is RECOMPUTED, never pinned from an earlier checkpoint; a store failure is reported as availability failure, never as an empty register.
- `src/resolvers/uiResolver.js` (+157) — new ops: freeze-policy administration (get/save), Merkle checkpoint refresh/read, sweep state folded into dashboard metrics (a never-run or unreadable sweep reports `null`, and the UI says "has not run yet" instead of inventing a time).
- `src/validators/sodWorkflowValidator.js` (+37) — integration of the new policy surfaces into the transition gate.
- `src/services/confluenceClient.js` (+40) — client adjustments supporting the new surfaces.
- `src/actions/rovoActions.js` (+16) — Rovo action adjustments for the new surfaces.
- `static/sod-ui/src/components/GlobalDashboard.jsx` (+365) — dashboard expansion: freeze-policy card, Merkle/register-integrity card, sweep coverage card, anomaly disclosure surfacing.
- Tests: new `anomalies`, `freezePolicy`, `merkle`, `verificationSweep`, `tierAOps` suites; extended `auditReport` (+56) and `sodWorkflowValidator` (+75).

## 3. Finalization pass (this session)

- **Code simplification:** full-tree scan for unused imports and dead functions/constants — **clean, no changes needed** (unlike the Advanced copy, which required two removals).
- **Directory cleanup:** verified no scratch/temp/backup/SHELVED files exist; every untracked file is a legit module or test. `QA-AUDIT-REPORT.md` is tracked repo history and stays.
- **Security audit:** a compressed security-audit run was performed on this working tree (run dir lives outside the project at `~/security-audit-skill/aegis-main/run-1/` so the project stays clean). Outcome: **coverage complete** — all 8 units hunted by 3 agents, ledger validator PASS; **zero confirmed findings** (independent validation was not funded inside the time budget, so per the skill's rules nothing is presented as a finding). The run produced **6 unvalidated candidates** (3 unauthenticated resolver ops over app-scoped KVS, purge-breaks-chain-without-relink, editable-demo-marker population exclusion, static-comment-marker tamper-watcher suppression) plus ~20 hardening notes, inventoried in the run dir's `NEEDS-VALIDATION.md` / `REPORT.md`. Two sibling-run (Advanced) leads were re-verified here: the unlink-spec-to-CLEARED evasion is **fixed** in this tree; the chain fail-open reads downgrade to *visible* chain breaks (hardening only).

## 4. Verification status

- `npm test` → all pass (re-run after the manifest change).
- `npx forge lint` → **no issues found** (was 1 warning: missing `app.rovo` discovery metadata — fixed this session; see §2).

## 5. Redeployment notes (for the owner — deployment intentionally NOT performed)

1. This folder owns its app id; deploying it updates the existing base installation. No id changes needed.
2. The new hourly scheduled trigger requires the app to be licensed (`appIsLicensed` filter) — no action needed, just be aware the sweep only runs for licensed installs.
3. `static/sod-ui/dist/` is gitignored but is the manifest resource directory — build (`npm run build` in `static/sod-ui`) before packaging.
4. The security-audit candidate inventory (in the run dir) applies to this tree; the top families (unbound app-scoped KVS reads, marker/content trust) are worth a validation pass before production reliance.