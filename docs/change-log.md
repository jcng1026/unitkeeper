# Change Log — UnitKeeper

Changes to approved (baselined) documents are recorded here. Each entry states what changed, why,
its impact on scope and schedule, and the decision.

> **Study note:** once a document is signed off, nobody edits it silently. A *change request* (CR) is
> raised, its impact is assessed, and the sponsor accepts or rejects it. *Editorial changes* (EC) fix
> wording or naming without changing scope. This is how teams stop "just one more thing" from quietly
> eating the schedule.

| ID | Date | Type | Raised by | Summary | Impact | Decision |
|---|---|---|---|---|---|---|
| EC-001 | 2026-11-20 | Editorial | Owner | App named **UnitKeeper**; repo moved to `C:\dev\unitkeeper`; phase guide added to Project Plan §7.1 | None on scope or schedule | Accepted |
| CR-001 | 2026-11-20 | Scope change | Owner | Add an **agreement scanner**: multi-page camera capture, auto edge detection + perspective correction, manual corner adjustment, retake/delete/reorder/add page, document filter, combined into one PDF on the device. In exchange, **CSV export** moves to the next release. | +12–18 h scanner, −4–6 h CSV export → net ≈ +8–12 h taken from sprint buffer. Sprint 3 gains the scanner. New dependency: OpenCV.js (≈ 8–10 MB, lazy-loaded) via jscanify; pdf-lib. | Accepted — Should-have, Sprint 3 |
| CR-002 | 2026-11-20 | Scope change | Owner | Drop the PDPA **privacy-notice template and "notice given on" tracking** proposed for Phase 2. Feasibility Study §7.1 ("Notice & choice") and §10 ("draft the bilingual privacy notice") are superseded on this point. All other PDPA safeguards remain. | Saves ≈ 2–3 h. Residual legal risk: the Owner must give renters a privacy notice by other means (e.g. a clause in the tenancy agreement). | Accepted |
| CR-003 | 2026-11-20 | Requirement change | Owner (found by worst-case UI test) | **Substitute access window.** FR-VIEW-007 ended a substitute's access at 23:59 on the viewing day, so a viewing that runs past midnight (e.g. 23:45 for 60 minutes) lost access halfway through. New rule: access starts at handover and ends at the **later** of the viewing's scheduled end (start + duration) and 23:59 MYT on the viewing day, or immediately when the handover is reversed. Rescheduling moves the window with the viewing. Updates FR-VIEW-007, FR-ACL-003 matrix heading, BR-08, US-29, UC-08, database §5.1, schema comment, test plan §5.4 and the prototype. | ≈ 0.5 h; no schedule impact. Access is still derived from the viewing row, so no new table. | Accepted |
| CR-004 | 2026-11-21 | Requirement change | Owner (correction) | **Agreements and full ID numbers are Admin-only.** Agents can no longer upload, scan, open, download or list tenancy agreements, and can no longer reveal a renter's full NRIC/passport number (they see the masked form only). Agents can still create, renew and close tenancies; an Admin attaches the agreement. New FR-ACL-006; updates the permission matrix, FR-RNT-004, FR-PROP-008, FR-DOC-001, US-10/11/16/17/35, UC-03/04, API §2.4/2.5/2.6, test plan §5.2, security design §4.3, Project Plan §5.2 and the prototype. | Less agent-facing work (the scanner is now an Admin tool); no schedule change. Reduces exposure of the most sensitive documents. | Accepted |
| EC-002 | 2026-11-21 | Editorial | Developer (Sprint 0) | Runtime pinned to **Node.js 26 LTS** instead of 22, and **TypeScript 6.0** (TypeScript 7 is not yet supported by the lint tooling). Architecture §3 and ADR-016 updated. | None on scope or schedule | Accepted |
