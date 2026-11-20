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
