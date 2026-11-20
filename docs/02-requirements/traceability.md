# Traceability Matrix — UnitKeeper

| Field | Value |
|---|---|
| Document | Requirements Traceability Matrix (RTM) |
| Version | 1.0 — Approved 2026-11-20 (M2); test IDs added in Phase 3, results in Phase 5 |
| Date | 2026-11-20 |
| Related | [SRS](srs.md) · [User Stories](user-stories.md) · [Project Plan §3 objectives](../01-planning/project-plan.md) |

> **What a full-stack developer does here:** the traceability matrix is the thread that runs through
> the whole SDLC. Read left to right it answers "why does this requirement exist?" (objective) and
> "where is it built and proven?" (story → test). Read right to left it answers "if this test fails,
> what breaks for the user?". In Phase 3 the *Test IDs* column gets filled; in Phase 5 a *Result*
> column is added. A requirement with no test is a requirement nobody has proven.

**Verification:** T = automated test · I = inspection · D = demonstration (UAT) · A = analysis/measurement.
**Objectives:** O1 rent chasing · O2 fast retrieval · O3 by unit & renter · O4 access control ·
O5 traceable viewings · O6 accountability · O7 on-time, reliable delivery.

## Functional requirements

| Requirement | Pri | Story | Objective | Verify | Test IDs |
|---|---|---|---|---|---|
| FR-AUTH-001 | M | US-01 | O4 | T | |
| FR-AUTH-002 | M | US-01, US-02 | O4 | T | |
| FR-AUTH-003 | M | US-02 | O4 | T | |
| FR-AUTH-004 | M | US-02, US-03 | O4 | T | |
| FR-AUTH-005 | M | US-03 | O4 | T | |
| FR-AUTH-006 | M | US-03 | O4 | T | |
| FR-AUTH-007 | M | US-03 | O4 | T | |
| FR-AUTH-008 | M | US-03 | O4 | T | |
| FR-AUTH-009 | M | US-04 | O4 | T | |
| FR-AUTH-010 | M | US-04 | O4 | T | |
| FR-AUTH-011 | M | US-04 | O4 | T | |
| FR-AUTH-012 | M | US-04 | O4 | T | |
| FR-AUTH-013 | M | US-04 | O4 | T | |
| FR-AUTH-014 | M | US-05 | O2 | T | |
| FR-AUTH-015 | M | US-05, US-25 | O2 | T | |
| FR-ACL-001 | M | US-07, US-08 | O4 | T | |
| FR-ACL-002 | M | US-08 | O4 | T | |
| FR-ACL-003 | M | US-19, US-29 | O4, O5 | T | |
| FR-ACL-004 | M | US-08 | O4, O6 | T | |
| FR-ACL-005 | M | US-04, US-07 | O4 | T | |
| FR-PROP-001 | M | US-06 | O2 | T | |
| FR-PROP-002 | M | US-06 | O2 | T | |
| FR-PROP-003 | M | US-06, US-09 | O2 | T | |
| FR-PROP-004 | M | US-09 | O2 | T | |
| FR-PROP-005 | M | US-09 | O2, O6 | T | |
| FR-PROP-006 | M | US-07 | O4 | T | |
| FR-PROP-007 | M | US-07 | O4 | T | |
| FR-PROP-008 | M | US-10 | O2, O3 | T, D | |
| FR-PROP-009 | M | US-09 | O2 | T | |
| FR-RNT-001 | M | US-11 | O3 | T | |
| FR-RNT-002 | M | US-11 | O3 | T | |
| FR-RNT-003 | M | US-11 | O3 | T | |
| FR-RNT-004 | M | US-11 | O4, O6 | T | |
| FR-RNT-005 | M | US-08 | O3 | T | |
| FR-TEN-001 | M | US-12 | O1, O3 | T | |
| FR-TEN-002 | M | US-12 | O1 | T | |
| FR-TEN-003 | M | US-12 | O3 | T | |
| FR-TEN-004 | M | US-14 | O3 | T | |
| FR-TEN-005 | M | US-13 | O1 | T | |
| FR-TEN-006 | M | US-14 | O1, O3 | T | |
| FR-TEN-007 | M | US-14, US-33 | O3 | T | |
| FR-TEN-008 | S | US-14 | O3 | T | |
| FR-TEN-009 | M | US-14 | O1 | T | |
| FR-TEN-010 | S | US-15 | O3 | T | |
| FR-DOC-001 | M | US-16 | O2 | T | |
| FR-DOC-002 | M | US-16 | O4 | T | |
| FR-DOC-003 | M | US-16 | O4, O6 | T | |
| FR-DOC-004 | S | US-17 | O2 | T, D | |
| FR-DOC-005 | S | US-17 | O2 | T, D | |
| FR-DOC-006 | S | US-17 | O2 | T | |
| FR-DOC-007 | S | US-17 | O2 | T | |
| FR-DOC-008 | S | US-17 | O2 | T | |
| FR-DOC-009 | S | US-17 | O2 | T | |
| FR-DOC-010 | S | US-17 | O2 | T | |
| FR-DOC-011 | S | US-18 | O2 | T | |
| FR-DOC-012 | S | US-18 | O2 | T | |
| FR-DOC-013 | S | US-19 | O2, O5 | T | |
| FR-DOC-014 | M | US-20 | O1 | T | |
| FR-RENT-001 | M | US-12 | O1 | T | |
| FR-RENT-002 | M | US-12 | O1 | T | |
| FR-RENT-003 | M | US-20 | O1 | T | |
| FR-RENT-004 | M | US-20 | O1 | T | |
| FR-RENT-005 | M | US-20, US-21 | O1 | T | |
| FR-RENT-006 | M | US-20 | O1, O6 | T | |
| FR-RENT-007 | M | US-20, US-21 | O1 | T | |
| FR-NOT-001 | M | US-22 | O1 | T | |
| FR-NOT-002 | M | US-22 | O1 | T | |
| FR-NOT-003 | M | US-13, US-22 | O1 | T | |
| FR-NOT-004 | M | US-22 | O1 | T | |
| FR-NOT-005 | S | US-23 | O1 | T | |
| FR-NOT-006 | S | US-24 | O1 | T | |
| FR-NOT-007 | M | US-27, US-29 | O5 | T | |
| FR-NOT-008 | M | US-22 | O1 | T | |
| FR-NOT-009 | M | US-22 | O4 | T, I | |
| FR-NOT-010 | C | US-25 | O1 | D | |
| FR-NOT-011 | C | US-25 | O1 | T | |
| FR-NOT-012 | M | US-22, US-25 | O1 | T | |
| FR-NOT-013 | M | US-22 | O1 | T | |
| FR-NOT-014 | M | US-26 | O1 | T | |
| FR-CAL-001 | M | US-31 | O1, O5 | T | |
| FR-CAL-002 | M | US-31 | O4, O5 | T | |
| FR-CAL-003 | M | US-31 | O5 | T | |
| FR-CAL-004 | M | US-31 | O1 | T, I | |
| FR-CAL-005 | M | US-28 | O5 | T, I | |
| FR-CAL-006 | M | US-31 | O2 | T | |
| FR-CAL-007 | S | US-31 | O5 | T | |
| FR-VIEW-001 | M | US-27 | O5 | T | |
| FR-VIEW-002 | M | US-27 | O5 | T | |
| FR-VIEW-003 | M | US-28 | O5 | T, D | |
| FR-VIEW-004 | M | US-27, US-28 | O5 | T | |
| FR-VIEW-005 | M | US-30 | O5 | T | |
| FR-VIEW-006 | M | US-29 | O5, O6 | T | |
| FR-VIEW-007 | M | US-29 | O4, O5 | T | |
| FR-VIEW-008 | M | US-27 | O5 | T | |
| FR-VIEW-009 | S | US-27 | O5 | T | |
| FR-VIEW-010 | S | US-30 | O5 | T | |
| FR-VIEW-011 | M | US-27 | O5 | T | |
| FR-SRCH-001 | M | US-08, US-32 | O2, O4 | T | |
| FR-SRCH-002 | M | US-32 | O2 | T | |
| FR-DASH-001 | S | US-33 | O1, O2 | T | |
| FR-DASH-002 | S | US-33 | O1, O4 | T | |
| FR-AUD-001 | M | US-35 | O6 | T | |
| FR-AUD-002 | M | US-35 | O6 | T | |
| FR-AUD-003 | M | US-35 | O6 | T, I | |
| FR-AUD-004 | M | US-35 | O4, O6 | T | |
| FR-AUD-005 | M | US-36 | O6 | T | |
| FR-RET-001 | S | US-36 | O6 | T | |
| FR-RET-002 | S | US-36 | O6 | T | |
| FR-RET-003 | S | US-36 | O6 | T | |
| FR-RET-004 | S | US-36 | O6 | I | |
| FR-SET-001 | M | US-34 | O1 | T | |
| FR-SET-002 | M | US-34 | O6 | T | |
| FR-EXP-001 | — | *Withdrawn (CR-001)* | — | — | — |
| FR-PRIV-001 | — | *Withdrawn (CR-002)* | — | — | — |

## Non-functional requirements

| Requirement | Pri | Story | Objective | Verify | Test IDs |
|---|---|---|---|---|---|
| NFR-SEC-001 | M | — | O4 | I | |
| NFR-SEC-002 | M | US-02 | O4 | I, T | |
| NFR-SEC-003 | M | US-03 | O4 | T | |
| NFR-SEC-004 | M | US-03 | O4 | T | |
| NFR-SEC-005 | M | — | O4 | T | |
| NFR-SEC-006 | M | — | O4 | I, T | |
| NFR-SEC-007 | M | — | O4 | I | |
| NFR-SEC-008 | M | — | O4 | I | |
| NFR-SEC-009 | M | — | O4 | A | |
| NFR-SEC-010 | M | — | O4 | I | |
| NFR-PRIV-001 | M | — | O4 | I | |
| NFR-PRIV-002 | M | US-11, US-27 | O4 | I | |
| NFR-PRIV-003 | M | US-18 | O4 | T | |
| NFR-PRIV-004 | M | — | O4 | I | |
| NFR-PERF-001 | M | — | O2 | A | |
| NFR-PERF-002 | S | — | O2 | A | |
| NFR-PERF-003 | S | US-17 | O2 | A | |
| NFR-PERF-004 | M | US-22 | O1 | A | |
| NFR-AVL-001 | M | — | O7 | D | |
| NFR-AVL-002 | M | US-22 | O1 | T | |
| NFR-BAK-001 | M | US-37 | O7 | D | |
| NFR-BAK-002 | M | US-37 | O7 | T | |
| NFR-BAK-003 | M | US-37 | O7 | I | |
| NFR-BAK-004 | M | US-37 | O7 | D | |
| NFR-USE-001 | M | — | O2 | T | |
| NFR-USE-002 | M | US-10 | O2 | T, D | |
| NFR-USE-003 | M | — | O6 | T | |
| NFR-ACC-001 | M | US-28 | O5 | A | |
| NFR-ACC-002 | M | — | O2 | A | |
| NFR-LOC-001 | M | US-05 | O2 | T | |
| NFR-LOC-002 | M | US-05 | O2 | T | |
| NFR-LOC-003 | M | US-05 | O2 | D | |
| NFR-MNT-001 | M | — | O7 | A | |
| NFR-MNT-002 | M | — | O7 | I | |
| NFR-MNT-003 | M | — | O7 | I | |
| NFR-OPS-001 | M | — | O7 | D | |
| NFR-OPS-002 | S | US-37 | O7 | T | |
| NFR-OPS-003 | M | — | O7 | I | |
| NFR-OPS-004 | M | — | O7 | I | |
| NFR-CMP-001 | M | — | O2 | D | |
| NFR-CMP-002 | S | US-18 | O2 | T | |

## Coverage summary

| Check | Result |
|---|---|
| Every Must functional requirement traces to ≥ 1 story | ✅ |
| Every story traces to ≥ 1 requirement | ✅ (US-01 … US-37) |
| Every objective O1–O7 has requirements | ✅ |
| Test IDs assigned | ⏳ Phase 3 test plan |
