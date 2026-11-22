# Test Plan — UnitKeeper

| Field | Value |
|---|---|
| Document | Test Plan (SDLC Phase 3 — Design; executed in Phases 4 and 5) |
| Version | 1.0 — Approved 2026-11-21 (milestone M3) |
| Date | 2026-11-20 |
| Related | [Traceability](../02-requirements/traceability.md) · [User Stories](../02-requirements/user-stories.md) · [Security Design](security-design.md) |

> **What a full-stack developer does here:** decides *how each requirement will be proven* before
> writing the code that has to pass. Writing the test plan now exposes vague requirements ("how would
> I even test that?") while they are still cheap to fix, and it shapes the code: a reminder engine
> that must be tested for 31 February-style edge cases has to accept a fake "today", so that hook gets
> designed in from the start. (Full phase guide: Project Plan §7.1.)

---

## 1. Objectives
1. Prove every requirement in the SRS (traceability: requirement → test case → result).
2. Prove the four **must-pass** areas beyond doubt: due-date maths, reminder timing, access control,
   substitute expiry (Project Plan §14).
3. Catch regressions automatically on every pull request.

## 2. Test levels

| Level | Tool | What it covers | Runs | Target |
|---|---|---|---|---|
| **Unit** | Vitest | Pure functions in `packages/shared` (dates, rent status, permissions, formatting), service logic with fakes | Every commit (CI) | ≥ 90 % lines on domain logic, ≥ 70 % overall (NFR-MNT-001) |
| **Integration** | Vitest + real PostgreSQL 16 (CI service container / Docker locally) | API routes end-to-end through Fastify → DB: constraints, triggers, scoped queries, audit writes | Every PR | All API endpoints have at least one happy-path and one denial test |
| **End-to-end (E2E)** | Playwright (Chromium + WebKit; phone 390×844 and desktop 1280×800) | User journeys through the real UI in both languages | Every PR (smoke set); nightly (full set) | Every user story's acceptance criteria |
| **Accessibility** | `@axe-core/playwright` | WCAG 2.2 AA automated checks on every screen | Nightly | Zero serious/critical violations (NFR-ACC-001) |
| **Performance** | `autocannon` against seeded 500-unit DB; Lighthouse for PWA load | NFR-PERF-001/002/004 | Before M6 and M7 | Targets in SRS §4.3 |
| **Security** | Permission matrix tests, OWASP ZAP baseline scan, ASVS L2 checklist, `npm audit` | NFR-SEC-* | Matrix: every PR; ZAP + ASVS: Phase 5 | No open high/critical findings |
| **Manual / UAT** | Scripted scenarios on real phones (Android + iPhone) | Scanner on real paper, PWA install, WhatsApp link, restore drill | Phase 5 | Owner signs UAT |

## 3. Test case IDs and traceability

**Convention:** each requirement has a matching test case group with the same area and number:
`FR-RENT-002` → **`TC-RENT-002`**, `NFR-SEC-003` → **`TC-SEC-003`**. A group may contain several
individual cases (`TC-RENT-002.1`, `.2`, …). The IDs are recorded in the
[traceability matrix](../02-requirements/traceability.md) and in test names, e.g.

```ts
test("TC-RENT-002.3 anchor day 31 clamps to 29 Feb in a leap year", () => { … })
```

so a failing test tells you immediately which requirement is at risk.

| Area | Default level |
|---|---|
| RENT, NOT (selection logic), TEN date rules | Unit + integration |
| ACL, AUTH, AUD, RET, DOC, SET | Integration (+ E2E for key flows) |
| PROP, RNT, VIEW, CAL, SRCH, DASH | Integration + E2E |
| DOC scanner (004–010) | Unit (geometry, page list) + E2E with fixture images + manual on devices |
| LOC, USE, ACC, CMP | E2E + manual |
| PERF | Performance runs |
| SEC, PRIV, BAK, AVL, OPS, MNT | Integration / inspection / demonstration as marked in the RTM |

## 4. Test environment and data

| Environment | Purpose | Data |
|---|---|---|
| Developer PC | Unit + integration + E2E while coding | Seed script (fake data only) |
| GitHub Actions CI | All automated levels on PRs | Seed script, fresh DB per run |
| Home server (staging stack on another port) | Performance, ZAP scan, UAT before go-live | Seed + performance generator |
| Production | Smoke check after deploy only | Real data — **never** used for testing |

**Controllable clock.** All business logic reads "today" from one `clock` service. Tests set it
(`clock.set("2027-03-16T09:00:00+08:00")`), and the DB function `uk_today()` reads an override setting
in the test database only. This is how reminder tests "travel" to 08/03, 15/03, 16/03 without waiting.

**Fake email and WhatsApp.** CI uses an in-memory mail transport and a fake WhatsApp sender that record
messages, so tests can assert content and language — and that no renter name/phone/ID appears.

**Seed scenarios** (also used for UAT): anchor days 1, 15, 29, 30, 31; a leap-year tenancy; migrated
tenancy; partial and overdue periods; unit with two agents; unit with no agent; three viewing
scenarios; a substitute viewing today and one yesterday; archived and purge-ready renters.

## 5. Must-pass suites (detailed)

### 5.1 Due dates and rent status — `TC-RENT-002`, `TC-TEN-002`, `TC-RENT-005`

| Case | Input | Expected |
|---|---|---|
| .1 | Start 15/01/2027, 12 months | End 14/01/2028; dues 15th of each month Jan–Dec 2027 |
| .2 | Start 31/01/2027, 4 months | Dues 31/01, 28/02, 31/03, 30/04; end 30/05/2027 |
| .3 | Start 31/01/2028 | February due 29/02/2028 (leap year) |
| .4 | Start 30/11/2027, 3 months | Dues 30/11/2027, 30/12/2027, 30/01/2028; end 28/02/2028 (30/11 + 3 months clamps to 29/02/2028, minus 1 day) |
| .5 | Start 29/02/2028, 12 months | Dues on the 29th, Feb 2028 – Jan 2029; end **27/02/2029** (the anniversary clamps to 28/02/2029, minus 1 day). Edge case accepted: matches Postgres interval arithmetic used by the generated column |
| .6 | Due 15/03, unpaid, today 07/03 / 08/03 / 15/03 / 16/03 | `upcoming` / `due` / `due` / `overdue` (1 day) |
| .7 | Due 15/03, RM 1,000 of 1,800 paid on 10/03; today 12/03 then 16/03 | `partial`, then `overdue` with paid RM 1,000 |
| .8 | Full payment then void | Status returns to `overdue`/`due` by date |
| .9 | Migration: start 10/06/2026, paid up to 11/2026, today 20/11/2026 | Jun–Nov `paid (migrated)`; first reminder 03/12/2026 |
| .10 | Amendment from period 7 to RM 1,900 | Periods 1–6 RM 1,800; 7–12 RM 1,900; refused if period 7 has a payment |
| .11 | Same rules in UI preview and API | `packages/shared` function used by both — one test suite |

Property-based test: for 2,000 random (start date, duration) pairs, every due date is in the right
month, never later than the anchor day, and equals the anchor day whenever the month is long enough.

### 5.2 Access control matrix — `TC-ACL-001…006`

Generated from the permission matrix data in `packages/shared`, so the test can never drift from the spec:

```
for role in [admin, agent, agent-with-viewing-on-unavailable-unit, deactivated, anonymous]
  for endpoint in all API endpoints
    expect status ∈ allowed(role, endpoint) ? 2xx : (anonymous ? 401 : 404)
    and for denials: an access.denied audit entry exists (except anonymous)
```

Plus: an Agent asking for any agreement (upload, version list, file) or a full ID number gets 404, and no
Agent-facing response contains an agreement file ID or a full ID number (TC-ACL-006, CR-004).
Also (CR-006): list/search endpoints return **zero** units outside `Vacant`/`Notice Given` for an agent;
a status change takes effect on the next request; every renter, tenancy, rent, deposit, photo-upload,
status and status-history endpoint returns 404 + audit for an agent.

### 5.3 Reminder engine — `TC-NOT-001…013`

| Case | Scenario (clock-controlled) | Expected |
|---|---|---|
| .1 | Due 15/03, unpaid; run 08/03, 15/03, 16/03, 17/03 | One reminder each day to each Admin, in their language (CR-006) |
| .2 | Paid 17/03 14:00 | No reminder 18/03 |
| .3 | Two Admins, one Agent | Both Admins; never the Agent (CR-006) |
| .4 | Run twice the same day; job retried after crash | No duplicate notifications or deliveries |
| .5 | Server down at 09:00, starts 11:30 | Run executes once at 11:30; restart at 12:00 sends nothing |
| .6 | Tenancy created 12/03 for due 15/03 | Appears in-app immediately and in 13/03 run |
| .7 | Email transport fails 3 times | In-app exists; delivery `failed`; dashboard shows problem |
| .8 | Every message template, EN and 中文 | Contains unit, property, amount, date; **no** renter name/phone/ID |
| .9 | Renewal: end 14/01/2028 | One renewal reminder on 15/11/2027; none if renewal exists |
| .10 | Digest with nothing to report | Not sent |
| .11 | Run time setting changed to 08:30 | Next run at 08:30 |
| .12 | WhatsApp opted-in user, sender linked / unlinked | WhatsApp copy sent / skipped, email unaffected |

### 5.4 Viewing requests and handover — `TC-VIEW-006/012…017`, `TC-ACL-003` *(CR-006)*

| Case | Expected |
|---|---|
| Agent requests a viewing of an available unit | `requested`; every Admin notified; slot shows "pending" to other Agents (no names) |
| Two overlapping requests; Admin approves one | The other is declined with the standard reason; both Agents notified |
| Approve a request overlapping an approved viewing of the unit | Refused |
| Request undecided at its start time | `expired`; Agent notified |
| Agent reschedules or hands over an approved viewing | New linked request; original unchanged until approved |
| Admin sets the unit `Reserved` with upcoming viewings | Confirmation lists them; on confirm they're flagged; Agents keep read-only unit access until the viewing ends, then 404 |
| Attending Agent requests agreement, renter, condition photos | 404 + audit |
| Another Agent opens the viewing | 404 + audit (prospect contact stays private) |
| Agent who is not the assigned person tries handover | 404 |
| Calendar/viewing UI | Assigned name red + "Assigned", attending blue + "Attending" (E2E + axe contrast) |

### 5.5 Scanner — `TC-DOC-004…010`

- **Fixture images** (committed to `tests/fixtures/scan/`): A4 page at 0°, 15°, 30° perspective; on
  dark wood; **white paper on white table**; blurry; low light; two-page photo; receipt-sized paper.
- **Expectations:** corners detected on ≥ 80 % of the "good conditions" fixtures within 3 s on a
  mid-range phone profile; when detection fails the full image is used and the adjust handles appear;
  retake replaces the same index; reorder/delete reflected in the final PDF page order; output is a
  valid PDF (parsed back with pdf-lib) with A4 pages; upload is a new agreement version.
- **Manual on real devices (UAT):** Android Chrome and iPhone Safari (installed PWA) — real paper
  agreements, 3–10 pages, various lighting.

### 5.6 Audit and purge — `TC-AUD-*`, `TC-RET-*`
- Every action in FR-AUD-001 produces exactly one entry with correct before/after.
- `UPDATE`/`DELETE`/`TRUNCATE` on `audit_entries` as `uk_app` fails (grant) and as owner fails (trigger).
- Purge: personal fields NULL, files gone from disk, payments/periods intact under anon code, audit
  details redacted for that renter only, `renter.purged` entry present; purge refused for an active
  tenancy or wrong confirmation name.

## 6. Entry and exit criteria

| Stage | Entry | Exit |
|---|---|---|
| Story done (Phase 4) | Story in sprint, acceptance criteria agreed | Its TC groups pass in CI; Definition of Done met |
| System test (Phase 5) | Feature complete (M6); seed + perf data loaded | All Must/Should TCs executed; no open Critical/High defects; ≤ 5 open Medium with workarounds |
| UAT (Phase 5) | System test exit met | Owner signs UAT checklist |
| Go-live (Phase 6) | UAT signed; restore drill passed; ASVS L2 checklist complete | Smoke test passes in production |

## 7. Defect severity

| Severity | Meaning | Example | Fix before go-live? |
|---|---|---|---|
| Critical | Data leak, data loss, security bypass | Agent can read another unit's agreement | Yes, immediately |
| High | Core function wrong, no workaround | Reminder not sent / wrong due date | Yes |
| Medium | Function wrong, workaround exists | Calendar filter ignores property | Case by case |
| Low | Cosmetic | Chinese label wraps awkwardly | No |

Defects are GitHub Issues labelled `bug` + severity, linked to the TC ID that found them.

## 8. UAT script (outline — completed in Phase 5)

1. Install the PWA on your phone; log in with 2FA; switch to 中文 and back.
2. Create a property and 2 units; set one to `Reserved`.
3. Enter an **existing** tenant (migration) and a **new** tenancy starting on the 31st.
4. Scan a real 4-page agreement on the phone, retake page 2, reorder, finish; open the PDF.
5. Add move-in photos from an iPhone (HEIC).
6. Move the clock in staging: receive the 7-day reminder, due-day reminder and overdue reminders by
   email; record a payment; confirm reminders stop.
7. As an agent, request a viewing; approve it as Admin; hand it over to another agent (approve again);
   log in as that agent and check what they can and cannot see; record outcome "Converted".
8. Log in as an agent and try to open the `Reserved` unit (paste the URL).
9. Check the audit log shows the agreement view, ID reveal and handover.
10. Unplug the USB and confirm the backup alert; restore last night's backup on another machine.

## 9. Schedule

| When | Testing activity |
|---|---|
| Sprint 0 | CI pipeline, test DB container, clock service, seed script, first Playwright smoke test |
| Sprints 1–6 | Tests written with each story (part of Definition of Done) |
| Sprint 4 | Must-pass suites 5.1 and 5.3 complete |
| Sprint 5 | Suite 5.4 complete |
| Sprint 6 | Performance runs, axe sweep |
| Phase 5 (week 19) | Full regression, ZAP scan, ASVS checklist, UAT |

## 10. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Project Owner / Sponsor | jcng1026 | ☑ Approved | 2026-11-21 |
