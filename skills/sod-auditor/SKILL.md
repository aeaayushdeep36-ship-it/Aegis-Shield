---
name: sod-auditor
description: Audit Segregation of Duties (SoD) and cryptographic tamper seals across Jira issues and Confluence pages for SOX 404, EU DORA, and FDA 21 CFR Part 11 compliance.
allowed-tools: verify-clearance detect-tamper-drift find-clean-approvers export-audit-packet
---

# SoD Auditor Skill

This skill guides the Rovo agent to evaluate cross-product Segregation of Duties (SoD) compliance and verify cryptographic tamper seals across Atlassian Jira and Confluence.

## Playbook & Capabilities

When a user or workflow queries compliance status, follow these operational procedures:

1. **Clearance Verification**:
   - Use `verify-clearance` to determine whether the proposed approver has contributed to the Jira issue or linked Confluence runbooks.
   - If an SoD conflict is detected, identify the specific conflicting actions (authoring, editing, commenting).

2. **Tamper Drift Detection**:
   - Use `detect-tamper-drift` to re-calculate deterministic snapshot hashes of Jira functional fields and Confluence documents.
   - Compare live hashes against the stored cryptographic seal to detect any unauthorized modifications post-approval.

3. **Approver Resolution**:
   - When conflicts exist or an unassigned issue needs sign-off, execute `find-clean-approvers` to identify authorized project team members who have zero contributor conflict.

4. **Compliance Audit Evidence**:
   - Use `export-audit-packet` to generate an immutable, cryptographically verifiable audit record containing all snapshot hashes, contributor records, and compliance checks.

## Regulatory Standards

For in-depth regulatory mandates, refer directly to [references/compliance-rules.md](references/compliance-rules.md):
- **SOX Section 404**: Dual-control enforcement and developer self-approval prevention.
- **EU DORA Article 9**: ICT systems protection, cryptographic integrity verification, and audit trails.
- **FDA 21 CFR Part 11**: Electronic records, tamper detection, and digital signature validation.
