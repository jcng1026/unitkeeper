# Traceability Matrix — UnitKeeper

| Field | Value |
|---|---|
| Document | Requirements Traceability Matrix (RTM) |
| Version | 1.1 — Approved 2026-11-20 (M2); v1.1 adds Phase 3 test IDs; results added in Phase 5 |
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
| FR-AUTH-001 | M | US-01 | O4 | T | TC-AUTH-001 |
| FR-AUTH-002 | M | US-01, US-02 | O4 | T | TC-AUTH-002 |
| FR-AUTH-003 | M | US-02 | O4 | T | TC-AUTH-003 |
| FR-AUTH-004 | M | US-02, US-03 | O4 | T | TC-AUTH-004 |
| FR-AUTH-005 | M | US-03 | O4 | T | TC-AUTH-005 |
| FR-AUTH-006 | M | US-03 | O4 | T | TC-AUTH-006 |
| FR-AUTH-007 | M | US-03 | O4 | T | TC-AUTH-007 |
| FR-AUTH-008 | M | US-03 | O4 | T | TC-AUTH-008 |
| FR-AUTH-009 | M | US-04 | O4 | T | TC-AUTH-009 |
| FR-AUTH-010 | M | US-04 | O4 | T | TC-AUTH-010 |
| FR-AUTH-011 | M | US-04, US-38 | O4 | T | TC-AUTH-011 |
| FR-AUTH-012 | M | US-04 | O4 | T | TC-AUTH-012 |
| FR-AUTH-013 | M | US-04 | O4 | T | TC-AUTH-013 |
| FR-AUTH-014 | M | US-05 | O2 | T | TC-AUTH-014 |
| FR-AUTH-015 | M | US-05, US-25 | O2 | T | TC-AUTH-015 |
| FR-ACL-001 | M | US-07, US-08 | O4 | T | TC-ACL-001 |
| FR-ACL-002 | M | US-08, US-19 | O4 | T | TC-ACL-002, TC-ACL-002.6 to .11 |
| FR-ACL-003 | M | US-27, US-29 | O4, O5 | T | TC-ACL-003 |
| FR-ACL-004 | M | US-08 | O4, O6 | T | TC-ACL-004 |
| FR-ACL-005 | M | US-08 | O4 | T | TC-ACL-005 |
| FR-ACL-006 | M | US-11, US-16, US-17 | O4 | T | TC-ACL-006, TC-ACL-006.4 to .11 |
| FR-ACL-007 | S | US-39 | O3 | T | TC-DEL-001 … TC-DEL-009, TC-ACL-006.6 |
| FR-PROP-001 | M | US-06 | O2 | T | TC-PROP-001 |
| FR-PROP-002 | M | US-06 | O2 | T | TC-PROP-002 |
| FR-PROP-003 | M | US-06, US-09 | O2 | T | TC-PROP-003 |
| FR-PROP-004 | M | US-09 | O2 | T | TC-PROP-004, TC-PROP-004.1 to .6 |
| FR-PROP-005 | M | US-09 | O2, O6 | T | TC-PROP-005 |
| FR-PROP-006 | — | removed (CR-006) | — | — | — |
| FR-PROP-007 | — | removed (CR-006) | — | — | — |
| FR-PROP-008 | M | US-10 | O2, O3 | T, D | TC-PROP-008, TC-PROP-008.2 to .7 (rent status with US-20, viewings with Sprint 5) |
| FR-PROP-009 | M | US-09 | O2 | T | TC-PROP-009, TC-LAY-001 … TC-LAY-009 |
| FR-RNT-001 | M | US-11 | O3 | T | TC-RNT-001 |
| FR-RNT-002 | M | US-11 | O3 | T | TC-RNT-002 |
| FR-RNT-003 | M | US-11 | O3 | T | TC-RNT-003 |
| FR-RNT-004 | M | US-11 | O4, O6 | T | TC-RNT-004 |
| FR-RNT-005 | M | US-08 | O3 | T | TC-RNT-005.1, TC-RNT-005.2 |
| FR-TEN-001 | M | US-12 | O1, O3 | T | TC-TEN-001.4 to .9 |
| FR-TEN-002 | M | US-12 | O1 | T | TC-TEN-002 |
| FR-TEN-003 | M | US-12 | O3 | T | TC-TEN-003, TC-TEN-003.2 to .4 |
| FR-TEN-004 | M | US-14 | O3 | T | TC-TEN-004 |
| FR-TEN-005 | M | US-13 | O1 | T | TC-TEN-005.1 to .9 |
| FR-TEN-006 | M | US-14 | O1, O3 | T | TC-TEN-006 |
| FR-TEN-007 | M | US-14, US-33 | O3 | T | TC-TEN-007, TC-DASH-002, TC-DASH-002.3 |
| FR-TEN-008 | S | US-14 | O3 | T | TC-TEN-008, TC-TEN-008.2 to .4 |
| FR-TEN-009 | M | US-14 | O1 | T | TC-TEN-009 |
| FR-TEN-010 | S | US-15 | O3 | T | TC-TEN-010 |
| FR-DOC-001 | M | US-16 | O2 | T | TC-DOC-001, TC-DOC-001.2, TC-DOC-001.3, TC-DOC-004, TC-DOC-005 |
| FR-DOC-002 | M | US-16 | O4 | T | TC-DOC-002, TC-DOC-002.2 |
| FR-DOC-003 | M | US-16 | O4, O6 | T | TC-DOC-003, TC-ACL-006.7 |
| FR-DOC-004 | S | US-17 | O2 | T, D | TC-DOC-004 |
| FR-DOC-005 | S | US-17 | O2 | T, D | TC-DOC-005, TC-DOC-005.2, TC-DOC-005.3 |
| FR-DOC-006 | S | US-17 | O2 | T | TC-DOC-006 |
| FR-DOC-007 | S | US-17 | O2 | T | TC-DOC-007, TC-DOC-007.2 to .4 |
| FR-DOC-008 | S | US-17 | O2 | T | TC-DOC-008 |
| FR-DOC-009 | S | US-17 | O2 | T | TC-DOC-009, TC-DOC-009.2, TC-DOC-009.3 |
| FR-DOC-010 | S | US-17 | O2 | T | TC-DOC-010 |
| FR-DOC-011 | S | US-18 | O2 | T | TC-DOC-011, TC-DOC-011.2 to .8 |
| FR-DOC-012 | S | US-18 | O2 | T | TC-DOC-012, TC-DOC-012.2 |
| FR-DOC-013 | S | US-19 | O2, O5 | T | TC-DOC-013, TC-DOC-013.2, TC-DOC-013.3 |
| FR-DOC-014 | M | US-20 | O1 | T | TC-DOC-014 |
| FR-RENT-001 | M | US-12 | O1 | T | TC-RENT-001 |
| FR-RENT-002 | M | US-12 | O1 | T | TC-RENT-002, TC-RENT-002.1 to .8 |
| FR-RENT-003 | M | US-20 | O1 | T | TC-RENT-003, TC-RENT-003.1 to .5 |
| FR-RENT-004 | M | US-20 | O1 | T | TC-RENT-004, TC-RENT-004.2, TC-RENT-004.3 |
| FR-RENT-005 | M | US-20, US-21 | O1 | T | TC-RENT-005, TC-RENT-005.1 to .5 (property tests), TC-LAY-001 |
| FR-RENT-006 | M | US-20 | O1, O6 | T | TC-RENT-006, TC-RENT-006.2, TC-TEN-009.8, TC-TEN-006.3, TC-TEN-011.4 |
| FR-RENT-007 | M | US-20, US-21 | O1 | T | TC-RENT-005.2, TC-RENT-005.5 |
| FR-NOT-001 | M | US-22, US-34 | O1 | T | TC-NOT-001, TC-NOT-011, TC-NOT-013.2 |
| FR-NOT-002 | M | US-22 | O1 | T | TC-NOT-002, TC-NOT-002.1 to .5 (property tests), TC-NOT-002.6 (lead time) |
| FR-NOT-003 | M | US-13, US-22 | O1 | T | TC-NOT-003, TC-NOT-003.1 |
| FR-NOT-004 | M | US-22 | O1 | T | TC-NOT-004 |
| FR-NOT-005 | S | US-23 | O1 | T | TC-NOT-005, TC-NOT-005.2, TC-NOT-010 |
| FR-NOT-006 | S | US-24 | O1 | T | TC-NOT-006, TC-NOT-006.2 |
| FR-NOT-007 | M | US-27, US-29, US-30, US-38 | O5 | T | TC-NOT-007, TC-NOT-007.2, TC-VIEW-001, TC-VIEW-012, TC-VIEW-016 |
| FR-NOT-008 | M | US-22, US-23 | O1 | T | TC-NOT-008 (digest email, CR-010), TC-NOT-009, TC-NOT-012 |
| FR-NOT-009 | M | US-22 | O4 | T, I | TC-NOT-009, TC-NOT-009.2 |
| FR-NOT-010 | C | US-25 | O1 | D | TC-NOT-010 |
| FR-NOT-011 | C | US-25 | O1 | T | TC-NOT-011 |
| FR-NOT-012 | M | US-22, US-25 | O1 | T | TC-NOT-012, TC-NOT-012.2 |
| FR-NOT-013 | M | US-22 | O1 | T | TC-NOT-013, TC-NOT-013.2 |
| FR-NOT-014 | M | US-26 | O1 | T | TC-NOT-014, TC-NOT-014.2 to .7 |
| FR-CAL-001 | M | US-31 | O1, O5 | T | TC-CAL-001, TC-CAL-001.2 |
| FR-CAL-002 | M | US-31 | O4, O5 | T | TC-CAL-002, TC-CAL-002.2 |
| FR-CAL-003 | M | US-31 | O5 | T | TC-CAL-003, TC-CAL-003.2, TC-CAL-003.3 |
| FR-CAL-004 | M | US-31 | O1 | T, I | TC-CAL-001.2 |
| FR-CAL-005 | M | US-28 | O5 | T, I | TC-CAL-001.2, TC-VIEW-003.2 |
| FR-CAL-006 | M | US-31 | O2 | T | TC-CAL-001.2, TC-E2E-009 |
| FR-CAL-007 | S | US-31 | O5 | T | TC-CAL-007 |
| FR-VIEW-001 | M | US-27 | O5 | T | TC-VIEW-001, TC-VIEW-001.2 |
| FR-VIEW-002 | M | US-27 | O5 | T | TC-VIEW-002 |
| FR-VIEW-003 | M | US-28 | O5 | T, D | TC-VIEW-003, TC-VIEW-003.2 |
| FR-VIEW-004 | M | US-27, US-28 | O5 | T | TC-VIEW-001, TC-VIEW-003 |
| FR-VIEW-005 | M | US-30 | O5 | T | TC-VIEW-005, TC-VIEW-005.2 to .4 |
| FR-VIEW-006 | M | US-29 | O5, O6 | T | TC-VIEW-006, TC-VIEW-006.2 to .4 |
| FR-VIEW-007 | — | removed (CR-006) | — | — | — |
| FR-VIEW-008 | M | US-27 | O5 | T | TC-VIEW-008, TC-VIEW-008.2 |
| FR-VIEW-009 | S | US-27 | O5 | T | TC-VIEW-009 |
| FR-VIEW-010 | S | US-30 | O5 | T | TC-VIEW-010 |
| FR-VIEW-011 | M | US-27 | O5 | T | TC-ACL-003 (lists) |
| FR-VIEW-012 | M | US-27, US-38 | O4, O5 | T | TC-VIEW-012, TC-VIEW-012.2 to .4 |
| FR-VIEW-013 | M | US-38 | O5 | T | TC-VIEW-012, TC-DASH-002.7 |
| FR-VIEW-014 | M | US-27 | O4, O5 | T | TC-VIEW-014 |
| FR-VIEW-015 | M | US-29, US-38 | O5 | T | TC-VIEW-015, TC-VIEW-015.2 to .4, TC-E2E-007/008 |
| FR-VIEW-016 | M | US-38 | O5 | T | TC-VIEW-016 |
| FR-VIEW-017 | M | US-38 | O4, O5 | T, D | TC-VIEW-017, TC-VIEW-017.2, TC-VIEW-017.3 |
| FR-SRCH-001 | M | US-08, US-32 | O2, O4 | T | TC-SRCH-001 |
| FR-SRCH-002 | M | US-32 | O2 | T | TC-SRCH-002, TC-SRCH-002.2, TC-SRCH-002.3 |
| FR-DASH-001 | S | US-33 | O1, O2 | T | TC-DASH-001, TC-DASH-001.2, TC-ACL-008 |
| FR-DASH-002 | S | US-33, US-38 | O1, O4 | T | TC-DASH-002, TC-DASH-002.2 to .7, TC-DASH-003, TC-NOT-005.3, TC-NOT-005.4 |
| FR-AUD-001 | M | US-35 | O6 | T | TC-AUD-001 |
| FR-AUD-002 | M | US-35 | O6 | T | TC-AUD-002 |
| FR-AUD-003 | M | US-35 | O6 | T, I | TC-AUD-003 |
| FR-AUD-004 | M | US-35 | O4, O6 | T | TC-AUD-004 |
| FR-AUD-005 | M | US-36 | O6 | T | TC-AUD-005 |
| FR-RET-001 | S | US-36 | O6 | T | TC-RET-001 |
| FR-RET-002 | S | US-36 | O6 | T | TC-RET-002 |
| FR-RET-003 | S | US-36 | O6 | T | TC-RET-003 |
| FR-RET-004 | S | US-36 | O6 | I | TC-RET-004 |
| FR-SET-001 | M | US-34 | O1 | T | TC-SET-001, TC-SET-003, TC-SET-003.2, TC-SET-004, TC-SET-005, TC-SET-005.2 |
| FR-SET-002 | M | US-34 | O6 | T | TC-SET-002, TC-SET-002.2, TC-SET-002.3, TC-NOT-011 |
| FR-EXP-001 | — | *Withdrawn (CR-001)* | — | — | — |
| FR-PRIV-001 | — | *Withdrawn (CR-002)* | — | — | — |

## Non-functional requirements

| Requirement | Pri | Story | Objective | Verify | Test IDs |
|---|---|---|---|---|---|
| NFR-SEC-001 | M | — | O4 | I | TC-SEC-001 |
| NFR-SEC-002 | M | US-02 | O4 | I, T | TC-SEC-002 |
| NFR-SEC-003 | M | US-03 | O4 | T | TC-SEC-003 |
| NFR-SEC-004 | M | US-03 | O4 | T | TC-SEC-004 |
| NFR-SEC-005 | M | — | O4 | T | TC-SEC-005 |
| NFR-SEC-006 | M | — | O4 | I, T | TC-SEC-006 |
| NFR-SEC-007 | M | — | O4 | I | TC-SEC-007 |
| NFR-SEC-008 | M | — | O4 | I | TC-SEC-008 |
| NFR-SEC-009 | M | — | O4 | A | TC-SEC-009 |
| NFR-SEC-010 | M | — | O4 | I | TC-SEC-010 |
| NFR-PRIV-001 | M | — | O4 | I | TC-PRIV-001 |
| NFR-PRIV-002 | M | US-11, US-27 | O4 | I | TC-PRIV-002 |
| NFR-PRIV-003 | M | US-18 | O4 | T | TC-PRIV-003 |
| NFR-PRIV-004 | M | — | O4 | I | TC-PRIV-004 |
| NFR-PERF-001 | M | — | O2 | A | TC-PERF-001 |
| NFR-PERF-002 | S | — | O2 | A | TC-PERF-002 |
| NFR-PERF-003 | S | US-17 | O2 | A | TC-PERF-003 (a bound in TC-DOC-005; on a real phone at the sprint check) |
| NFR-PERF-004 | M | US-22 | O1 | A | TC-PERF-004 |
| NFR-AVL-001 | M | — | O7 | D | TC-AVL-001 |
| NFR-AVL-002 | M | US-22 | O1 | T | TC-AVL-002 |
| NFR-BAK-001 | M | US-37 | O7 | D | TC-BAK-001 |
| NFR-BAK-002 | M | US-37 | O7 | T | TC-BAK-002 |
| NFR-BAK-003 | M | US-37 | O7 | I | TC-BAK-003 |
| NFR-BAK-004 | M | US-37 | O7 | D | TC-BAK-004 |
| NFR-USE-001 | M | — | O2 | T | TC-USE-001 |
| NFR-USE-002 | M | US-10 | O2 | T, D | TC-USE-002 |
| NFR-USE-003 | M | — | O6 | T | TC-USE-003 |
| NFR-ACC-001 | M | US-28 | O5 | A | TC-ACC-001 |
| NFR-ACC-002 | M | — | O2 | A | TC-ACC-002 |
| NFR-LOC-001 | M | US-05 | O2 | T | TC-LOC-001 |
| NFR-LOC-002 | M | US-05 | O2 | T | TC-LOC-002 |
| NFR-LOC-003 | M | US-05 | O2 | D | TC-LOC-003 |
| NFR-MNT-001 | M | — | O7 | A | TC-MNT-001 |
| NFR-MNT-002 | M | — | O7 | I | TC-MNT-002 |
| NFR-MNT-003 | M | — | O7 | I | TC-MNT-003 |
| NFR-OPS-001 | M | — | O7 | D | TC-OPS-001 |
| NFR-OPS-002 | S | US-37 | O7 | T | TC-OPS-002 |
| NFR-OPS-003 | M | — | O7 | I | TC-OPS-003 |
| NFR-OPS-004 | M | — | O7 | I | TC-OPS-004 |
| NFR-CMP-001 | M | — | O2 | D | TC-CMP-001 |
| NFR-CMP-002 | S | US-18 | O2 | T | TC-CMP-002, TC-CMP-002.2 |

## Coverage summary

| Check | Result |
|---|---|
| Every Must functional requirement traces to ≥ 1 story | ✅ |
| Every story traces to ≥ 1 requirement | ✅ (US-01 … US-37) |
| Every objective O1–O7 has requirements | ✅ |
| Test IDs assigned | ✅ Phase 3 — convention in [Test Plan §3](../03-design/test-plan.md) |
