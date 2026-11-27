# Aegis Shield Regulatory Compliance Rules & Standards

This document outlines the regulatory compliance controls enforced by the Aegis Shield SoD Auditor skill across Atlassian Jira and Confluence.

---

## 1. SOX Section 404 (Sarbanes-Oxley Act)
- **Control Objective**: Segregation of Duties (SoD) & Change Management.
- **Rule 404.1 (Dual Control)**: The author, creator, editor, or commenter of a change request (Jira issue) or implementation runbook (Confluence page) MUST NOT be the approving authority for the production deployment or transition.
- **Rule 404.2 (Independent Verification)**: Every transition to an approved or deployed state must have documented separation between implementation personnel and management sign-off.
- **Enforcement Mechanism**: The `verify-clearance` tool verifies that the approving Atlassian Account ID does not intersect with any historical contributors in the Jira changelog or Confluence version history.

---

## 2. EU DORA Article 9 (Digital Operational Resilience Act)
- **Control Objective**: Protection and Prevention of ICT Systems Tampering.
- **Rule 9.1 (Cryptographic Integrity)**: All operational change specifications, runbooks, and configurations must be cryptographically protected against unauthorized or untracked post-approval modifications.
- **Rule 9.2 (Continuous Drift Detection)**: When a change is approved and sealed, live documents and issue metadata must be monitored continuously. Any post-seal tampering must instantly invalidate the seal.
- **Enforcement Mechanism**: The `detect-tamper-drift` tool recomputes RFC 8785 canonical hashes of Jira functional fields and Confluence page XHTML/ADF bodies, comparing against the immutable Forge KVS seal.

---

## 3. FDA 21 CFR Part 11 (Electronic Records & Electronic Signatures)
- **Control Objective**: Closed System Integrity, Tamper-Evident Audit Trails & Non-Repudiation.
- **Rule 11.10(a) (Validation & Integrity)**: Validation of systems to ensure accuracy, reliability, consistent intended performance, and the ability to discern invalid or altered records.
- **Rule 11.10(e) (Audit Trails)**: Generation of secure, computer-generated, time-stamped audit trails that independently record the date and time of operator entries and actions that create, modify, or maintain electronic records.
- **Rule 11.50 (Signature Manifestations)**: Signed electronic records must contain information indicating the printed name of the signer, date/time executed, and the meaning (approval/review).
- **Enforcement Mechanism**: The `export-audit-packet` tool bundles the cryptographic seal, contributor matrices, verification timestamps, and event logs into a verifiable compliance evidence packet. Clean approver resolution is performed via `find-clean-approvers`.
