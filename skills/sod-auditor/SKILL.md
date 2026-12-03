---
name: sod-auditor
description: Report Segregation of Duties (SoD) clearance, cryptographic seal integrity and tamper drift across Jira issues and Confluence pages, and publish audit packets for SOX 404, EU DORA and FDA 21 CFR Part 11 change-control evidence.
allowed-tools: verify-clearance detect-tamper-drift find-clean-approvers export-audit-packet
---

# SoD Auditor Skill

This skill guides the Rovo agent to report cross-product Segregation of Duties (SoD) clearance and to verify cryptographic tamper seals across Atlassian Jira and Confluence.

## Scope of Authority

The skill **reports**. It does not enforce.

- **Reporting (this skill)**: evaluates clearance, recomputes seal hashes, lists eligible approvers, and publishes audit packets.
- **Enforcement (the app)**: the `workflowValidator` module refuses a Jira transition when the acting user contributed to the issue, when the seal was tampered with, or when the evaluation could not be completed. The tamper trigger voids a seal and posts the alert comment on drift.

Never tell a user that a tool call has "enforced" or "approved" anything. The tools return findings; the workflow validator is what refuses a transition.

## Playbook & Capabilities

When a user or workflow queries compliance status, follow these operational procedures:

1. **Clearance Verification**:
   - Use `verify-clearance` to determine whether the proposed approver has contributed to the Jira issue or linked Confluence runbooks.
   - If an SoD conflict is detected, identify the specific conflicting actions (authoring, editing, commenting).
   - If the verdict is `INDETERMINATE`, report that the contributor history could not be fully retrieved, name the unavailable sources, and state that it must be treated as NOT cleared. Do not report it as a conflict either — an unreadable source is an accusation-free coverage gap.

2. **Tamper Drift Detection**:
   - Use `detect-tamper-drift` to re-calculate deterministic snapshot hashes of Jira functional fields and Confluence documents.
   - Compare live hashes against the stored cryptographic seal to detect post-approval modifications.
   - A status of `INTACT` is only reported when every source was readable. When the status is `INDETERMINATE`, the seal has NOT been shown to be intact — say so.
   - Detection runs on Jira and Confluence update events. It is event-driven, not continuous and not instantaneous, and repeated edits inside the debounce window produce a single alert.

3. **Approver Resolution**:
   - When conflicts exist or an unassigned issue needs sign-off, execute `find-clean-approvers` to identify project team members with no contributor conflict.
   - When `partialCoverage` is true, say the candidate pool was incomplete and that a listed person may still have contributed. An empty list from an unreadable project is not evidence that the project has no eligible approvers.

4. **Compliance Audit Evidence**:
   - Use `export-audit-packet` to publish a Confluence audit record containing the snapshot digests, contributor records, verification timestamps and tamper-event history.
   - The packet is **not signed** and the underlying store is **not immutable**. It carries SHA-256 digests and a hash chain over the audit register; the chain detects alteration but does not prevent it, and a tenant credential holder can modify the store.

## Honesty Rules

- Distinguish the three clearance outcomes (`CLEARED`, `CONFLICT`, `INDETERMINATE`) and the three seal outcomes (`INTACT`, `TAMPERED`, `INDETERMINATE`) in every response. A boolean is never enough.
- Report a sandbox demo issue as demo content. A demo seal demonstrates that the control functions; it is excluded from the audited population and from the published SOX ledger.
- Do not assert that the organisation is compliant with a framework. Describe the control outcome that Aegis Shield measured for the issue in question, and point to the framework as the objective being supported.
- When a source is unavailable, name it. "Could not read Confluence page 101" is useful; "could not verify" is not.

## Regulatory Standards

For in-depth regulatory mandates, refer directly to [references/compliance-rules.md](references/compliance-rules.md):
- **SOX Section 404** (Pub. L. 107-204 § 404, 15 U.S.C. § 7262): the dual-control objective — a change is not independently approved by someone who contributed to it. Aegis Shield measures contributor overlap and the workflow validator refuses the transition. § 404(b) is an attestation obligation of a registered public accounting firm; Aegis Shield issues no attestation.
- **EU DORA Article 9** ("Protection and prevention", Regulation (EU) 2022/2554): the objective of protecting ICT systems, and within Article 9(4)(e) the requirement that ICT changes are "recorded, tested, assessed, approved, implemented and verified in a controlled manner". Aegis Shield supports the verification limb by digesting the attested field set and re-verifying that digest after approval. It does not itself protect an ICT system, does not implement an ICT risk management framework, and evidences neither Article 10 (Detection) nor Article 19 (incident reporting).
- **FDA 21 CFR Part 11**: the objective of trustworthy electronic records in closed systems. Aegis Shield supports it with tamper detection over an attested record, an append-only status-transition history and a tamper-event log. It produces NO electronic signature, no signature manifestation and no signature-to-record linking, and it validates NO signature — it does not satisfy § 11.50 or § 11.70, and it does not satisfy § 11.10(e) as written: the status-transition history is append-only by convention rather than by cryptographic enforcement, and the audit register's index is capped, so older records age out of the enumerated population. See the reference for exactly what it does and does not provide.

Aegis Shield does not claim conformity with any of these frameworks, and it makes no SOC 2 / Trust Services Criteria claim at all.
