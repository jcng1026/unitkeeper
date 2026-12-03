# User Stories — UnitKeeper

| Field | Value |
|---|---|
| Document | User Stories with Acceptance Criteria (SDLC Phase 2 — Requirements) |
| Version | 1.0 — Approved 2026-11-20 (milestone M2) |
| Date | 2026-11-20 |
| Related | [SRS](srs.md) · [Use Cases](use-cases.md) · [Traceability](traceability.md) |

> **What a full-stack developer does here:** the SRS says what the system must do; user stories say it
> from the **user's** side and slice the work into pieces that each fit inside one sprint. The
> Given/When/Then lines are written so they can be copied almost word-for-word into Playwright and
> Vitest tests in Phase 4 — if you cannot imagine the test, the story is not finished.
> (Full phase guide: Project Plan §7.1.)

**Format.** *As a* (role) *I want* (goal) *so that* (benefit). Priority M/S/C. Sprint per Project Plan
§11. Each story lists the SRS requirements it delivers. Example dates assume today is the date given in
the scenario.

---

## Epic E1 — Accounts and access (Sprint 1)

### US-01 Invite a user — M
*As an* Admin *I want* to invite someone by email with a role *so that* only people I choose can use UnitKeeper.
**Delivers:** FR-AUTH-001, FR-AUTH-002
- **Given** I am an Admin **when** I invite `lim@example.com` as Agent **then** an email with a single-use link is sent and the user shows as *Invited*.
- **Given** an invitation sent 73 hours ago **when** the invitee opens the link **then** they see "Invitation expired" and cannot set a password.
- **Given** an invitation link already used **when** it is opened again **then** it is rejected.
- **Given** I am an Agent **when** I call the invite API directly **then** I receive 403 and the attempt is audit-logged.

### US-02 First login with 2FA — M
*As an* invited user *I want* to set my password and set up an authenticator app *so that* my account is protected even if my password leaks.
**Delivers:** FR-AUTH-002, -003, -004
- **Given** a valid invitation **when** I choose `password123456` **then** it is rejected as a common password.
- **Given** a 12+ character uncommon password **when** I scan the QR code and enter a correct 6-digit code **then** enrolment completes and I am shown 10 recovery codes once.
- **Given** I have not completed 2FA enrolment **when** I try to open any page **then** I am returned to enrolment.

### US-03 Log in securely — M
*As a* user *I want* to log in with password and 2FA, and optionally trust my phone *so that* I am not asked for a code every day.
**Delivers:** FR-AUTH-004 to -008
- **Given** 5 wrong passwords in a row **when** I try a 6th time (even correctly) **then** I am told the account is locked for 15 minutes.
- **Given** I ticked "Trust this device" 29 days ago **when** my session has expired and I log in on that device **then** I enter only my password.
- **Given** I trusted the device 31 days ago **when** I log in **then** I must enter a TOTP code.
- **Given** I was inactive for 12 hours **when** I tap anything **then** I am sent to login.
- **Given** I forgot my password **when** I use the emailed reset link within 1 hour **then** I can set a new one, and 2FA is still required.

### US-04 Manage sessions and users — M
*As an* Admin *I want* to see who is logged in where and to deactivate people *so that* a lost phone or a departing agent cannot access data.
**Delivers:** FR-AUTH-009 to -013, FR-ACL-005
- **Given** Agent Lim is logged in on two devices **when** I revoke one session **then** that device's next request is sent to login and the other keeps working.
- **Given** Agent Lim has 1 pending viewing request and attends 2 approved future viewings **when** I deactivate Lim **then** all Lim's sessions end, the request is cancelled, the 2 viewings are flagged for reassignment, and Lim's name still appears on past records. *(CR-006)*
- **Given** I am the only active Admin **when** I try to demote or deactivate myself **then** the action is refused with an explanation.
- **Given** Agent Lim lost their phone **when** I reset Lim's 2FA **then** Lim must re-enrol at next login.

### US-05 Choose my language — M
*As a* user *I want* to use UnitKeeper in English or 简体中文 *so that* I can work in the language I read best.
**Delivers:** FR-AUTH-014, NFR-LOC-001 to -003
- **Given** my language is English **when** I switch to 简体中文 **then** every label, message and error on screen changes immediately without losing what I typed.
- **Given** my language is 简体中文 **when** a rent reminder is emailed to me **then** the email is in Chinese.
- **Given** any language **when** dates and money are shown **then** they appear as `15/03/2027` and `RM 1,800.00`.

## Epic E2 — Properties and units (Sprint 2)

### US-06 Set up properties and units — M
*As an* Admin *I want* to add properties and their units *so that* the portfolio is in one place and new units can be added any time.
**Delivers:** FR-PROP-001, -002, -003
- **Given** property "Residensi Aman" has unit "B-12-3" **when** I add another "B-12-3" there **then** I get "Unit number already exists in this property".
- **Given** a new unit is saved **then** its status is `Vacant`.
- **Given** a unit with no optional fields **when** saved **then** it saves successfully.

### US-07 Assign agents — removed by CR-006
Built in Sprint 2 and then removed: Agents now see every available unit (US-08), so units are not assigned to them.

### US-08 Agent sees available units — M *(changed by CR-006)*
*As an* Agent *I want* to see every unit I can bring a customer to, and nothing else *so that* I can find a suitable unit quickly while renters' data stays private.
**Delivers:** FR-ACL-001, -002, -004, -005, FR-PROP-009, FR-SRCH-001
- **Given** B-12-3 is `Vacant`, C-05-1 is `Notice Given` and D-01-1 is `Occupied` **when** I open the units list or search **then** I see B-12-3 and C-05-1 with their asking rent, but not D-01-1.
- **Given** I paste the URL of D-01-1 **when** the page loads **then** I see "not found", and an audit entry records the denied access.
- **Given** I am on B-12-3 **when** an Admin sets it to `Reserved` **then** my next request for it returns "not found" (unless I have an upcoming viewing there, FR-VIEW-017).
- **Given** I open an available unit **then** there is no edit button, no status change and no status history.
- **Given** a units list **when** I filter by "3+ bedrooms", "2+ bathrooms" and RM 1,500–2,000 **then** only units matching all three show; units without bedrooms or rent recorded do not match those filters.

### US-09 Unit status — M
*As an* Admin *I want* unit status to update itself where possible and to set it manually otherwise *so that* the portfolio view is always accurate.
**Delivers:** FR-PROP-003 to -005, -009
- **Given** a tenancy on B-12-3 starts 01/03/2027 **when** 00:00 MYT on 01/03/2027 passes **then** B-12-3 becomes `Occupied`.
- **Given** an `Occupied` unit **when** I set `Notice Given` with reason "Renter leaving end of May" **then** the status, my name, time and reason are saved.
- **Given** the active tenancy is closed with a move-out date **then** the unit becomes `Vacant`.
- **Given** a unit list **when** I filter by `Vacant` and "Residensi Aman" **then** only matching units show.

### US-10 Unit page — M
*As an* Admin *I want* everything about a unit on one page *so that* I can answer questions on the spot. Agents see the same page limited to FR-ACL-002 *(CR-006)*.
**Delivers:** FR-PROP-008, NFR-USE-002
- **Given** I am on the dashboard on my phone **when** I tap a unit (via search or list) **then** in ≤ 3 taps I can see status, current renter, current agreement (Admins only), photo sets, this month's rent status, upcoming viewings and history.

## Epic E3 — Renters and tenancies (Sprints 2–3)

### US-11 Record a renter — M
*As an* Admin *I want* to record a renter with only the necessary details *so that* their information is complete but minimal.
**Delivers:** FR-RNT-001 to -004
- **Given** I enter an NRIC with 11 digits **then** I get a validation error.
- **Given** I leave the ID number empty **then** the renter is saved, and shows no ID anywhere. *(CR-007)*
- **Given** a renter with phone `012-3456789` already exists **when** I add a new renter with the same phone **then** I am warned and offered to open the existing record.
- **Given** a renter list **then** ID numbers show as `******-**-1234`; **given** I am an Admin **when** I tap "Show" on the detail page **then** the full number appears and an audit entry is written.
- **Given** I am an Agent **then** renters are not in my menu, and any renter request returns "not found". *(CR-004, CR-006)*

### US-12 Create a tenancy — M
*As an* Admin *I want* to create a tenancy by entering start date, duration and rent *so that* the end date and rent schedule are worked out for me.
**Delivers:** FR-TEN-001 to -004, FR-RENT-001, -002
- **Given** start 15/01/2027, 12 months, RM 1,800 **when** saved **then** end date shows 14/01/2028 and 12 rent periods are created, due on the 15th of each month from 15/01/2027 to 15/12/2027.
- **Given** start 31/01/2027 **then** due dates are 31/01, 28/02, 31/03, 30/04, 31/05/2027…
- **Given** start 31/01/2028 (leap year) **then** the February due date is 29/02/2028.
- **Given** B-12-3 has a tenancy to 14/01/2028 **when** I create another starting 01/01/2028 **then** it is rejected as overlapping.
- **Given** B-12-3 is `Unavailable` **when** I create a tenancy **then** it is rejected.
- **Given** the renter isn't recorded yet **when** my search finds nobody **then** I can add them in a pop-up, with the name I searched for filled in, and they are picked for the tenancy. *(CR-007)*

### US-13 Enter an existing tenant (migration) — M
*As an* Admin loading current tenants *I want* to say how far rent is already paid *so that* I am not reminded about months that were paid before UnitKeeper existed.
**Delivers:** FR-TEN-005, FR-NOT-003
- **Given** today is 20/11/2026 **when** I enter a tenancy that started 10/06/2026 with "paid up to: November 2026" **then** periods June–November 2026 are `Paid` (*migrated*) and the first reminder is for 10/12/2026, sent on 03/12/2026.
- **Given** today is 20/11/2026 **when** I enter a tenancy that started 25/09/2026 with "paid up to: October 2026" **then** the 25/11/2026 period is `Due` and appears in-app immediately and in the next 09:00 run.

### US-14 Close, renew and amend tenancies — M (renewal S)
*As an* Admin *I want* to record move-outs, renewals and rent changes *so that* history stays accurate and reminders stop or continue correctly.
**Delivers:** FR-TEN-006 to -009
- **Given** a tenancy to 14/01/2028 **when** I record move-out on 30/09/2027 **then** periods due after 30/09/2027 are cancelled and no further reminders are sent.
- **Given** a tenancy ending 14/01/2028 **when** I renew for 12 months at RM 1,900 **then** a new tenancy starts 15/01/2028, linked "renewed from" the old one.
- **Given** rent is RM 1,800 **when** I amend to RM 1,900 effective July 2027 **then** periods from July use RM 1,900 and earlier periods keep RM 1,800.
- **Given** a payment exists for July 2027 **when** I try to amend effective July 2027 **then** it is refused.
- **Given** a tenancy ended yesterday with no move-out recorded **then** it shows as `Expired` and is flagged on the dashboard.

### US-15 Record deposits — S
*As an* Admin *I want* to note deposits received and refunded *so that* there is a record at move-out, without the system doing sums I didn't ask for.
**Delivers:** FR-TEN-010
- **Given** a tenancy **when** I add "Security deposit, RM 3,600, 10/01/2027, note: 2 months" and "Utility deposit, RM 900" **then** both appear as separate entries with notes.
- **Given** deposit entries exist **then** no total, balance or deduction is calculated anywhere.
- **Given** move-out **when** I record "refunded RM 3,200 on 15/10/2027, note: RM 400 for wall repair" **then** it is saved on that entry.

## Epic E4 — Agreements and photos (Sprint 3)

### US-39 Delete a record entered by mistake — S (CR-008)
*As an* Admin *I want* to delete a property, unit, renter or tenancy I entered by mistake *so that* my lists only show what is real.
**Delivers:** FR-ACL-007
- **Given** a unit with no tenancies **when** I tap "Delete unit" and confirm **then** it disappears from every list, and the audit log records that I deleted it.
- **Given** a property that still has units **when** I try to delete it **then** I'm told to delete the units first.
- **Given** the tenancy of the renter living in B-12-3 today **when** I delete it **then** B-12-3 becomes Vacant.
- **Given** I am an Agent **then** I can't delete anything ("not found", audited).

### US-16 Upload an agreement PDF — M
*As an* Admin *I want* to attach the signed agreement to the tenancy *so that* I can open it in seconds, and agents never see it. *(CR-004)*
**Delivers:** FR-DOC-001 to -003
- **Given** a 5 MB PDF **when** uploaded **then** it is version 1, with my name and date.
- **Given** a `.pdf` file that is actually an image or executable **when** uploaded **then** it is rejected.
- **Given** a re-signed copy **when** uploaded **then** it becomes version 2 and version 1 is still downloadable.
- **Given** I open the agreement **then** an audit entry records who opened it and when.
- **Given** I am an Agent **when** I open a tenancy **then** there is no agreement section, and requesting the agreement list or file returns "not found". *(CR-004)*

### US-17 Scan an agreement with my phone — S (CR-001)
*As an* Admin with a paper agreement *I want* to photograph each page and get one straight, readable PDF *so that* I don't need a scanner.
**Delivers:** FR-DOC-004 to -009, NFR-PERF-003
- **Given** I tap "Scan agreement" **when** the camera opens and I capture page 1 photographed at an angle **then** the page is shown flattened into a rectangle within 3 s.
- **Given** the detected outline is wrong (e.g. white paper on a white table) **when** I drag the corner handles and tap "Apply" **then** the page is re-straightened using my corners.
- **Given** page 2 is blurry **when** I tap "Retake" on page 2 **then** the camera reopens and the new photo replaces page 2 in the same position.
- **Given** 4 captured pages **when** I drag page 4 to position 1 and delete page 3 **then** the preview shows the new order of 3 pages.
- **Given** the default *Document* filter **when** I switch page 2 to *Original colour* **then** only page 2 changes.
- **Given** I tap "Finish" **then** one A4 PDF with the pages in order is created on the phone and uploaded as the next agreement version.
- **Given** I am on a laptop without a camera **when** I choose 3 JPEG/HEIC files **then** they go through the same straighten → review → PDF steps.

### US-18 Condition photos — S
*As an* Admin *I want* to keep optional move-in and move-out photo sets *so that* deposit disputes can be settled with evidence.
**Delivers:** FR-DOC-011, -012, NFR-PRIV-003, NFR-CMP-002
- **Given** a tenancy with no photos **then** nothing is required or flagged.
- **Given** I upload 20 iPhone HEIC photos to "Move-in" **then** they are stored as JPEG ≤ 2048 px with thumbnails, and GPS location is removed.
- **Given** a set already has 60 photos **when** I add one more **then** I am told the limit is reached.
- **Given** move-in and move-out sets exist **then** I can view them side by side by caption.

### US-19 Unit photos for viewings — S
*As an* Admin *I want* to add general photos of a unit *so that* Agents can show it to customers without seeing tenancy records.
**Delivers:** FR-DOC-013, FR-ACL-002
- **Given** unit photos exist **when** an Agent opens the available unit **then** they see the unit photos but not move-in/move-out photos, and cannot add or remove photos. *(CR-006)*

## Epic E5 — Rent and reminders (Sprint 4)

### US-20 Record a payment — M
*As an* Admin *I want* to record a rent payment in a few taps *so that* the month shows as paid and reminders stop.
**Delivers:** FR-RENT-003 to -007, FR-DOC-014
- **Given** March rent RM 1,800 is `Overdue` **when** I record RM 1,800 by DuitNow today **then** March becomes `Paid` and no further reminders are sent for March.
- **Given** March rent RM 1,800 **when** I record RM 1,000 on 10/03 (due 15/03) **then** March is `Partial`; **on** 16/03 it becomes `Overdue` showing "RM 1,000.00 of RM 1,800.00 paid, 1 day overdue".
- **Given** RM 1,800 is due **when** I enter RM 18,000 **then** I am warned the amount exceeds the remaining RM 1,800 and must confirm.
- **Given** a payment entered in error **when** I void it with reason "duplicate" **then** it is kept but excluded, the status is recalculated, and an audit entry is written.
- **Given** a payment date in the future **then** it is rejected.

### US-21 Rent status at a glance — M
*As an* Admin *I want* each month's rent status to be calculated for me *so that* I never have to work out who is late.
**Delivers:** FR-RENT-005, -007
- **Given** due 15/03/2027, unpaid: **on** 07/03 the period is `Upcoming`; **on** 08/03 `Due`; **on** 15/03 `Due`; **on** 16/03 `Overdue` (1 day).

### US-22 Rent reminders — M
*As an* Admin *I want* to be reminded 7 days before, on the due date, and every day it is overdue *so that* I chase rent on time.
**Delivers:** FR-NOT-001 to -004, -008, -009, -012, -013
- **Given** rent due 15/03/2027 unpaid **then** I receive reminders at 09:00 MYT on 08/03, on 15/03, and on 16/03, 17/03, 18/03… until it is paid.
- **Given** the rent is paid on 17/03 at 14:00 **then** no reminder is sent on 18/03.
- **Given** there are two Admins **then** both receive the reminder; Agents never do. *(CR-006)*
- **Given** the server was off at 09:00 and starts at 11:30 **then** the run executes once at 11:30; **when** the server restarts again at 12:00 **then** no duplicates are sent.
- **Given** the reminder email (the morning digest, CR-010) **then** it contains property, unit, amount, due date and a link — and no renter name, phone or ID.
- **Given** the email server fails 3 times **then** the in-app reminder still exists and Admins see a "delivery problem" on the dashboard.

### US-23 Admin daily digest — S
*As an* Admin *I want* one message each morning summarising everything that needs attention *so that* I don't get dozens of separate messages.
**Delivers:** FR-NOT-005
- **Given** 2 rents due this week, 1 overdue 4 days, 1 renewal in 45 days, 3 viewings today **then** at 09:00 I receive one digest listing all of them in my language.
- **Given** nothing needs attention **then** no digest is sent.
- **Given** the digest is sent **then** it is my only reminder email that morning; each reminder is still in the app on its own. *(CR-010)*

### US-24 Renewal reminder — S
*As an* Admin *I want* a reminder 60 days before a tenancy ends *so that* I can discuss renewal early.
**Delivers:** FR-NOT-006
- **Given** a tenancy ending 14/01/2028 **then** a renewal reminder is sent on 15/11/2027 at 09:00, once.
- **Given** a renewal has already been created **then** no renewal reminder is sent.

### US-25 WhatsApp reminders (experimental) — C
*As a* user *I want* to receive my reminders on WhatsApp if I choose *so that* I see them where I already look.
**Delivers:** FR-NOT-010, -011, -012
- **Given** no WhatsApp number is linked **then** the WhatsApp opt-in in my profile is disabled with an explanation.
- **Given** an Admin scans the QR code in Settings **then** Settings shows "Connected" with the number.
- **Given** I opt in with my number **then** I receive WhatsApp copies of my reminders in my language, in addition to email and in-app.
- **Given** the WhatsApp link is disconnected or banned **then** email and in-app reminders continue and Admins see "WhatsApp disconnected".

### US-26 Notification centre — M
*As a* user *I want* all my notifications in one list in the app *so that* nothing depends on email arriving.
**Delivers:** FR-NOT-014
- **Given** 3 unread notifications **then** a badge shows "3"; **when** I open one **then** it is marked read and opens the related record.

## Epic E6 — Calendar and viewings (Sprint 5)

### US-27 Book a viewing — M
*As an* Agent *I want* to request a viewing slot for a prospect on an available unit *so that* an Admin can approve it and the appointment is recorded. *(CR-006)*
**Delivers:** FR-VIEW-001, -002, -004, -008, -009, -011, -012, -014, FR-NOT-007
- **Given** I request a viewing for B-12-3 on 20/03/2027 14:00 **then** the duration defaults to 30 min and I can change it to 45 min; assigned and attending both default to me; it shows as `Requested` and every Admin is notified.
- **Given** Lim has a pending request for B-12-3 at 14:00 **then** I see that time as "pending request" (no name) and may still request it; **given** an approved viewing there at 14:00 **then** it shows "busy" and I cannot request it.
- **Given** prospect name or phone is empty **then** the viewing cannot be saved.
- **Given** I already attend another viewing 14:15–14:45 that day **when** I save **then** I am warned about the overlap but may proceed.
- **Given** I am an Admin and B-12-3 is `Occupied` with no notice **when** I book **then** I am warned. (Agents cannot pick it: it is not available.)

### US-28 The three viewing scenarios — M
*As an* Admin *I want* every viewing to show who was responsible and who actually went *so that* there is no confusion afterwards.
**Delivers:** FR-VIEW-003, FR-CAL-005, NFR-ACC-001
- **Given** I (Admin) book and attend myself **then** the viewing shows my name once, labelled "Assigned & attending".
- **Given** Agent Tan books and attends **then** it shows "Tan — Assigned & attending".
- **Given** Tan is assigned and Lim attends **then** it shows **Tan** in red labelled "Assigned" and **Lim** in blue labelled "Attending", both in the viewing detail and on the calendar.

### US-29 Hand over a viewing — M
*As an* assigned Agent who can't make it *I want* to hand my viewing to someone else *so that* the prospect is still served.
**Delivers:** FR-VIEW-006, -015, FR-ACL-003, FR-NOT-007 *(changed by CR-006, CR-012)*
- **Given** I am the assigned person **when** I ask to hand over (with an optional note) **then** a handover request goes to the Admins; the viewing stays mine until an Admin approves it and chooses who attends (say Lim); then Lim and I are both notified and the change is audit-logged. I never see a list of users.
- **Given** the handover is approved **when** Lim opens the viewing **then** Lim sees the unit (as any available unit) and the prospect contact — never renter data, agreements or condition photos.
- **Given** I am an Agent who is **not** the assigned person **when** I try to hand over the viewing **then** the action is unavailable.
- **Given** Lim attended **when** Lim records the outcome "Completed – Interested" **then** it is saved.

### US-30 Viewing outcome — M
*As the* attending person *I want* to record how the viewing went *so that* follow-ups and conversions are tracked.
**Delivers:** FR-VIEW-005, -010
- **Given** a `Scheduled` viewing **when** I mark it `Converted` **then** every Admin is notified in the app and by email ("B-12-3: Tan's prospect wants to rent", no prospect details in the email), and an Admin sets the unit to `Reserved`. *(CR-006)*
- **Given** a prospect wants to see 2 more units **when** I tap "Duplicate for another unit" and pick C-05-1 **then** a new viewing is created with the same prospect, starting when the first one ends.

### US-31 Calendar — M
*As a* user *I want* a calendar of due dates, renewals and viewings *so that* I can plan my week.
**Delivers:** FR-CAL-001 to -004, -006, -007
- **Given** I am Agent Tan **then** I see my viewings and requests (assigned or attending) — no rent or renewal events; other Agents' viewings appear only as time slots. *(CR-006)*
- **Given** I am an Admin **when** I filter by "Agent: Tan" and "Viewings" **then** only Tan's viewings show.
- **Given** month view **then** weeks start on Monday and rent due, overdue, renewal and viewing events each have a distinct colour **and** icon.
- **Given** I tap an empty slot on Friday 14:00 **then** the new-viewing form opens pre-filled with that time.

### US-38 Approve viewing requests — M *(CR-006)*
*As an* Admin *I want* Agents' viewings to need my approval *so that* I decide who shows which unit when.
**Delivers:** FR-VIEW-012, -013, -015, -016, -017, FR-AUTH-011, FR-NOT-007, FR-DASH-002
- **Given** Tan and Lim both request B-12-3 at 14:00 on 20/03/2027 **when** I approve Tan's **then** Lim's is declined with "Another viewing was approved for this time" and both are notified; **or when** I decline both with reason "Owner visiting" **then** both see that reason.
- **Given** a request for 20/03/2027 14:00 nobody decided **when** 14:00 passes **then** it is `Expired` and Tan is notified.
- **Given** Tan moves an approved viewing from 14:00 to 16:00 **then** 14:00 stays approved until I approve 16:00.
- **Given** B-12-3 has 2 upcoming viewings **when** I set it to `Reserved` **then** a pop-up lists them and asks me to confirm; on confirm they are flagged "unit no longer available", the Agents are notified and see a pop-up next time they open the app, and keep read-only access to B-12-3 until their viewing ends.
- **Given** I book a viewing myself **then** it is approved at once.

## Epic E7 — Search, dashboard and settings (Sprints 4–5)

### US-32 Search — M
*As a* user *I want* one search box *so that* I can find a unit, renter or prospect from anywhere.
**Delivers:** FR-SRCH-001, -002
- **Given** I type "1234" **then** renters whose ID ends in 1234 or whose phone contains 1234 appear, grouped under "Renters".
- **Given** I type "陈" **then** renters and prospects with 陈 in their name appear.

### US-33 Dashboard — S
*As a* user *I want* a home screen showing what needs attention today *so that* I start the day knowing what to do.
**Delivers:** FR-DASH-001, -002, FR-TEN-007
- **Given** I am an Agent **then** I see my upcoming viewings and requests (today first), the number of available units (tap → the filtered list) and unread notifications. *(CR-006)*
- **Given** I am an Admin **then** I see "Viewing requests (n)" first, overlapping ones grouped, then units by status, rent due in 7 days, overdue rent, today's viewings, expired-not-closed tenancies, delivery problems, retention prompts and backup alerts.

### US-34 Settings — M
*As an* Admin *I want* to change reminder timings *so that* the system fits how we work.
**Delivers:** FR-SET-001, -002
- **Given** I change the run time to 08:30 **then** tomorrow's reminders and digest go out at 08:30 and an audit entry records the change.

## Epic E8 — Audit, retention and operations (Sprints 1, 6)

### US-35 Audit log — M
*As an* Admin *I want* a tamper-proof record of who did what *so that* I can investigate problems and show accountability.
**Delivers:** FR-AUD-001 to -005
- **Given** Admin Wong downloaded the B-12-3 agreement **when** I filter the audit log by Wong and "Agreement viewed" **then** I see the entry with time and device.
- **Given** any user **then** no screen or API exists to edit or delete audit entries; **and** a direct `DELETE` on the audit table using the application's database account fails.
- **Given** I am an Agent **when** I open the audit log URL **then** access is denied.

### US-36 Archive and purge — S
*As an* Admin *I want* to archive or permanently purge old renter data *so that* I don't keep personal data longer than needed.
**Delivers:** FR-RET-001 to -004, FR-AUD-005
- **Given** renter Ali's last tenancy ended 7 years ago **then** the dashboard prompts me to archive or purge Ali.
- **Given** I archive Ali **then** Ali disappears from lists and search but is viewable under "Archived" and can be restored.
- **Given** I purge Ali **when** I type "Ali bin Ahmad" to confirm **then** Ali's personal data and files are deleted, tenancies and payments remain under "Renter #A93F", and the confirmation explains that copies in backups expire with the backup retention period.
- **Given** Ali has an `Active` tenancy **then** archive and purge are unavailable.

### US-37 Backups and health — M
*As the* Owner *I want* nightly backups and a health page *so that* I know the system and its data are safe.
**Delivers:** NFR-BAK-001 to -004, NFR-OPS-002
- **Given** the USB drive is unplugged at 02:00 **then** the backup fails, and Admins get a dashboard alert and an email.
- **Given** the health page **then** it shows last reminder run, last backup, disk space, WhatsApp status and delivery problems.
- **Given** a monthly restore test onto a clean machine **then** the system is running with last night's data within 4 hours.
