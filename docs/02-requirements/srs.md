# Software Requirements Specification — UnitKeeper

| Field | Value |
|---|---|
| Document | Software Requirements Specification (SDLC Phase 2 — Requirements) |
| Version | 1.3 — Approved 2026-11-20 (M2); v1.1 applies CR-003, v1.2 CR-004, v1.3 CR-005 (2026-11-21) |
| Date | 2026-11-20 |
| Structure | Based on ISO/IEC/IEEE 29148 (requirements engineering) |
| Related | [Project Plan](../01-planning/project-plan.md) · [User Stories](user-stories.md) · [Use Cases](use-cases.md) · [Traceability](traceability.md) · [Change Log](../change-log.md) |

> **What a full-stack developer does here:** turns the Phase 1 decisions into **testable statements**.
> Phase 1 said "remind the user before rent is due". Phase 2 has to say exactly what happens when a
> tenancy starts on the 31st, when an existing tenant is entered mid-tenancy, and when rent is still
> unpaid 5 days after the due date. Every requirement below has an ID; every one of them must be
> provable by a test. (Full phase guide: Project Plan §7.1.)

**How to read a requirement.** "**shall**" = mandatory; "**should**" = desirable; priority is MoSCoW
(**M**ust / **S**hould / **C**ould). IDs never change once issued — a dropped requirement is marked
*Withdrawn*, not deleted, so the traceability matrix never has gaps.

---

## 1. Introduction

### 1.1 Purpose
Defines what UnitKeeper must do (functional requirements), how well it must do it (non-functional
requirements), and the data and rules it works with. It is the contract that Phase 3 design and Phase 5
testing are checked against.

### 1.2 Scope
UnitKeeper is a private, bilingual (English / 简体中文) Progressive Web App for managing whole rental
units in Malaysia: properties and units, renters and tenancies, agreements and condition photos, manual
rent tracking with reminders, a calendar, and viewing reservations, with Admin and Agent roles. Out of
scope: see Project Plan §4.

### 1.3 Glossary

| Term | Meaning |
|---|---|
| Admin | User with full access to all data and settings. There may be several. |
| Agent | User who brings customers to viewings: sees available units and their own viewings and prospects, nothing else (CR-006). |
| Available unit | A unit whose status is `Vacant` or `Notice Given` — what Agents can see (CR-006). |
| Property | A building or development (e.g. "Residensi Aman") containing one or more units. |
| Unit | One whole rentable unit (e.g. "B-12-3"). |
| Renter | A person who rents (or rented) a unit. Renters do not log in. |
| Tenancy | One rental agreement between a renter and a unit for a period. |
| Rent period | One month of a tenancy, with its own due date, amount and status. |
| Anchor day | The day-of-month of the tenancy start date; every due date is derived from it. |
| Prospect | A person attending a viewing. Prospects do not log in. |
| Viewing | A reserved time slot to show one unit to one prospect. |
| Assigned person (viewing) | The person responsible for the viewing (whoever booked or requested it, or the person an Admin booked it for) — shown in **red**. |
| Attending person (viewing) | The person who actually attends — shown in **blue**. May equal the assigned person. |
| Viewing request | A viewing an Agent asked for; it takes place only once an Admin approves it (CR-006). |
| Digest | One daily summary message sent to each Admin. |
| MYT | Malaysia Time, `Asia/Kuala_Lumpur`, UTC+8, no daylight saving. |
| PWA | Progressive Web App — a website installable like an app on phones and computers. |

### 1.4 References
Project Plan v1.1 · Feasibility Study v1.0 · Change Log (CR-001, CR-002) · Personal Data Protection Act
2010 (Malaysia) as amended 2024 · OWASP Application Security Verification Standard (ASVS) 4.0 ·
WCAG 2.2.

---

## 2. Overall description

### 2.1 Product perspective
A new, self-contained system. Components (Project Plan §9): PWA front end, Fastify API, PostgreSQL,
background worker, file storage, optional WhatsApp worker, all on one home server reached over a
private network.

### 2.2 User classes

| Class | Typical device | Frequency | Key needs |
|---|---|---|---|
| Admin | PC and phone | Daily | Overview of everything, digest, user management, viewing approvals, audit |
| Agent | Phone (at viewings), sometimes PC | Daily | Available units with photos and asking rent, viewing requests, viewings calendar (CR-006) |

### 2.3 Operating environment
- Server: the Owner's spare PC running Windows 11 (kept for everyday use), Docker Desktop (WSL2) with Docker Compose (CR-005).
- Clients: latest two major versions of Chrome, Edge, Safari (iOS/iPadOS 16.4 or later, macOS) and
  Samsung Internet; minimum screen width 360 px.
- Network: private access (Tailscale in study phase; go-live method per Feasibility Study §4.4).

### 2.4 Design and implementation constraints
Tech stack fixed by Project Plan §8 (D-15). RM 0 recurring hosting. All dates and times in MYT.
Currency MYR only. Data stored only on the home server and its USB backup.

### 2.5 Assumptions — resolved

| ID | Phase 1 assumption | Resolution | Requirement |
|---|---|---|---|
| A1 | Start date = move-in = first due date | **Confirmed.** First month's payment is recorded like any other. | FR-TEN-002, FR-RENT-001 |
| A2 | Tenancy entered < 7 days before a due date | **Confirmed:** reminder fires at the next 09:00 run (or immediately in-app). | FR-NOT-003 |
| A3 | Rent changes | **Renewal** = new linked tenancy; **mid-tenancy change** = amendment with an effective month. | FR-TEN-008, FR-TEN-009 |
| A4 | ≤ 6 users in study phase | **Confirmed** (Tailscale free-plan limit). | NFR-OPS-004 |
| A5 | Spare PC ≥ 8 GB RAM, SSD | **Owner confirmed a spare PC exists**; specs verified in Sprint 0. | — |
| A6 | Prospects never log in | **Confirmed.** | FR-VIEW-002 |
| A7 | One assigned + one attending person per viewing | **Confirmed.** | FR-VIEW-004 |
| A8 *(new)* | A unit may have several assigned agents | ~~Confirmed by Owner at sign-off (M2)~~ **Superseded by CR-006**: units are no longer assigned to Agents. | — |

---

## 3. Functional requirements

### 3.1 Authentication and user management (AUTH)

| ID | Requirement | Pri |
|---|---|---|
| FR-AUTH-001 | The system shall have no public sign-up. Accounts shall be created only by an Admin sending an invitation to an email address, with a role (Admin or Agent). | M |
| FR-AUTH-002 | An invitation link shall be single-use and expire after 72 hours. The invitee shall set a password and enrol TOTP 2FA before first use. | M |
| FR-AUTH-003 | Passwords shall be at least 12 characters. The system shall reject passwords found in a common/breached-password list. | M |
| FR-AUTH-004 | Login shall require password **and** a TOTP code (mandatory for all users). The user shall receive 10 single-use recovery codes at enrolment. | M |
| FR-AUTH-005 | After 5 consecutive failed login attempts, the account shall be locked for 15 minutes. | M |
| FR-AUTH-006 | A session shall end after 12 hours without activity. | M |
| FR-AUTH-007 | A user may tick "Trust this device"; the TOTP code shall then not be requested on that device for 30 days (password still required after session expiry). | M |
| FR-AUTH-008 | Users shall be able to reset a forgotten password via an emailed single-use link (valid 1 hour); 2FA shall still be required afterwards. | M |
| FR-AUTH-009 | An Admin shall be able to view every user's active sessions (device, last active time) and revoke any of them. | M |
| FR-AUTH-010 | An Admin shall be able to deactivate a user. Deactivation shall immediately end all of that user's sessions and block login; the user's name shall remain on historical records. Users shall never be hard-deleted. | M |
| FR-AUTH-011 | On deactivating an Agent, their pending viewing requests shall be cancelled and their approved future viewings (as assigned or attending person) shall be flagged for reassignment. Reactivating the user clears the flag on those still to come once everyone on them is active again. *(Changed by CR-006, CR-012.)* | M |
| FR-AUTH-012 | The system shall allow multiple Admins and shall prevent deactivating or demoting the last active Admin. | M |
| FR-AUTH-013 | An Admin shall be able to reset another user's 2FA (forcing re-enrolment at next login). | M |
| FR-AUTH-014 | Each user shall set a preferred language (English or 简体中文) and may change it at any time; the UI and all notifications to that user shall use it. Default for new users: English. | M |
| FR-AUTH-015 | Each user shall maintain their own profile: display name, phone, email (Admin-verified), language, WhatsApp opt-in (FR-NOT-011). | M |

### 3.2 Access control and final permission matrix (ACL)

| ID | Requirement | Pri |
|---|---|---|
| FR-ACL-001 | Every API request touching unit-related data (unit, tenancy, renter, payment, deposit, document, photo, viewing) shall be authorised on the **server** against the permission matrix below. Hiding a button in the UI is never sufficient. | M |
| FR-ACL-002 | An Agent shall be able to see only **available** units (`Vacant` or `Notice Given`): property name and address, unit details, asking rent, status and unit photos — plus, read-only, the unit of one of their own upcoming viewings until that viewing ends (FR-VIEW-017). Agents shall never access renters, tenancies, agreements, rent periods, payments, deposits, condition photos, unit status history, users or the audit log. *(Changed by CR-006.)* | M |
| FR-ACL-003 | A viewing's prospect contact shall be visible only to Admins and to that viewing's assigned and attending persons. Other Agents see another Agent's viewings only as time slots (FR-VIEW-014). *(Changed by CR-006; the substitute rule is removed.)* | M |
| FR-ACL-004 | A request for data the user may not access shall return "not found / forbidden" without revealing whether the record exists, and shall be audit-logged as a denied access. | M |
| FR-ACL-005 | A unit that stops being available shall disappear for Agents on their next request (no cached access), except as FR-VIEW-017 allows. *(Changed by CR-006.)* | M |
| FR-ACL-006 | Tenancy agreements (upload, scan, version list, view, download) and renters' full ID numbers shall be available to **Admins only**. API responses to Agents shall contain neither agreement file IDs nor full ID numbers, and Agent requests for them shall be treated as FR-ACL-004 denials. *(Added by CR-004.)* | M |
| FR-ACL-007 | An Admin shall be able to **soft-delete** a record entered by mistake, after confirming: a property with no units, a unit with no tenancies, a renter with no tenancies, a tenancy that has not been renewed (and, from US-20, has no payments). Anything else is refused with what to delete first. A deleted record disappears from every list, search and page but stays in the database, and the deletion is audited. Deleting the tenancy lived in today makes the unit Vacant unless another tenancy is lived in. *(CR-008)* | S |

**Final permission matrix** (✅ allowed · 👁 read-only · ❌ denied)

| Capability | Admin | Agent *(CR-006)* |
|---|---|---|
| Invite / deactivate users, reset 2FA, view sessions | ✅ | ❌ |
| Settings (reminder timings, WhatsApp sender link) | ✅ | ❌ |
| Create / edit properties | ✅ | ❌ |
| Create units, edit unit details, set manual unit status | ✅ | ❌ |
| View units: details, asking rent, status, unit photos | ✅ all | 👁 available units only (FR-ACL-002) |
| View unit status history | ✅ | ❌ |
| Upload / remove unit photos | ✅ | ❌ |
| Renters, full ID numbers, tenancies, agreements, condition photos, deposits, payments | ✅ | ❌ |
| Request a viewing (available units) | — (books directly) | ✅ |
| Approve / decline viewing requests | ✅ | ❌ |
| Book, reschedule, cancel viewings | ✅ | Own requests: cancel; reschedule = new request |
| Hand over a viewing | ✅ | Own viewings, as a new request |
| Record viewing outcome | ✅ | ✅ viewings they attend |
| View prospect contact | ✅ | ✅ own viewings only (FR-ACL-003) |
| Soft-delete any record (FR-ACL-007) | ✅ | ❌ |
| Archive / purge renter data | ✅ | ❌ |
| View audit log | 👁 | ❌ |
| Calendar | ✅ all, filterable | ✅ own viewings; others' as time slots (FR-CAL-002) |
| Search | ✅ all | ✅ available units and own prospects |

### 3.3 Properties and units (PROP)

| ID | Requirement | Pri |
|---|---|---|
| FR-PROP-001 | An Admin shall create and edit properties with: name (required), address (required), postcode, city, state (Malaysian states list). | M |
| FR-PROP-002 | An Admin shall create units with: unit number (required, unique within its property), floor, type (condo / apartment / landed / shop / other), bedrooms, bathrooms, built-up area (sq ft), furnishing (unfurnished / partly / fully), asking rent (RM), notes, cover photo. | M |
| FR-PROP-003 | Each unit shall have exactly one status: `Vacant`, `Reserved`, `Occupied`, `Notice Given`, `Unavailable`. New units start as `Vacant`. | M |
| FR-PROP-004 | Status shall change **automatically** to `Occupied` when a tenancy's start date is reached (at 00:00 MYT) and to `Vacant` when a tenancy is closed (move-out recorded) and no other tenancy is active. | M |
| FR-PROP-005 | Users may set `Reserved`, `Notice Given` and `Unavailable` **manually**, and return a unit from those to the status implied by its tenancies. Every change shall record who, when, and an optional reason. | M |
| FR-PROP-006 | ~~Assign Agents to units.~~ **Removed by CR-006**: Agents see all available units instead. | — |
| FR-PROP-007 | ~~"Needs assignment" list.~~ **Removed by CR-006.** | — |
| FR-PROP-008 | A unit page shall show, within ≤ 3 taps from the dashboard: status, current tenancy and renter, current agreement (Admins only, FR-ACL-006), photo sets, rent status of the current month, upcoming viewings, and tenancy history. | M |
| FR-PROP-009 | Units shall be listable and filterable by property, status, bedrooms (at least N), bathrooms (at least N) and asking rent (RM minimum and/or maximum). *(Changed by CR-006.)* | M |

### 3.4 Renters (RNT)

| ID | Requirement | Pri |
|---|---|---|
| FR-RNT-001 | A renter record shall require: full name, phone. Optional: ID type (NRIC / passport) with its ID number (*CR-007*: may be added later; a renter without one shows no ID), email, nationality, emergency contact name and phone, employer, notes. | M |
| FR-RNT-002 | NRIC numbers shall be validated as 12 digits (displayed `YYMMDD-PB-###G`); passport numbers as 5–20 alphanumeric characters. | M |
| FR-RNT-003 | The system shall warn (not block) when a new renter's ID number or phone matches an existing renter, offering to open that record instead. | M |
| FR-RNT-004 | ID numbers shall be masked everywhere except the renter detail page (e.g. `******-**-1234`); revealing the full number shall require a tap, be audit-logged, and be available to Admins only (FR-ACL-006). | M |
| FR-RNT-005 | A renter page shall list the renter's full tenancy history across units (subject to FR-ACL-002), with payment record per tenancy. | M |

### 3.5 Tenancies and deposits (TEN)

| ID | Requirement | Pri |
|---|---|---|
| FR-TEN-001 | A tenancy shall link one renter to one unit, with: start date (required), duration in whole months 1–120 (required), monthly rent (RM, required), notes. Additional occupants may be recorded as free text. A renter not yet recorded can be added from the tenancy form, in a pop-up, and is then picked (*CR-007*). | M |
| FR-TEN-002 | End date shall be computed as **start date + duration months − 1 day** (e.g. start 15/01/2027, 12 months → end 14/01/2028) and displayed read-only. | M |
| FR-TEN-003 | The system shall reject a tenancy whose dates overlap another non-closed tenancy on the same unit, and shall reject a tenancy on a unit with status `Unavailable`. | M |
| FR-TEN-004 | Tenancy status shall be derived: `Upcoming` (start in the future), `Active` (start ≤ today ≤ end), `Expired` (end < today, move-out not recorded), `Closed` (move-out recorded). | M |
| FR-TEN-005 | **Migration of existing tenants:** when the start date is in the past, the user shall choose "rent paid up to [month]". Rent periods up to and including that month shall be created as `Paid`, labelled *migrated*, with no payment records; reminders shall apply only to later periods. | M |
| FR-TEN-006 | **Closing a tenancy:** the user records a move-out date (≥ start date). Rent periods with due date after the move-out date shall be cancelled; the unit status updates per FR-PROP-004. | M |
| FR-TEN-007 | Expired-but-not-closed tenancies shall be flagged on the dashboard. | M |
| FR-TEN-008 | **Renewal:** creates a new tenancy for the same renter and unit starting the day after the previous end date, linked as "renewed from". The user enters the new duration, rent, and agreement. | S |
| FR-TEN-009 | **Rent amendment:** records a new monthly rent with an effective month; periods from that month on use the new amount, earlier periods keep theirs. Amendments cannot be back-dated over periods with payments recorded. | M |
| FR-TEN-010 | **Deposits:** the user may add any number of deposit entries per tenancy, each with type (security / utility / booking / other), amount received (RM), date received, and a free-text note; at move-out each entry may record refunded amount, refund date and a note. The system shall **not** calculate totals, deductions or balances. | S |

### 3.6 Documents and photos (DOC)

| ID | Requirement | Pri |
|---|---|---|
| FR-DOC-001 | Each tenancy shall accept an agreement as a **PDF** (≤ 20 MB). Uploading a new agreement creates a new version; earlier versions are kept, listed with uploader and date, and remain downloadable. Only Admins can upload, scan, view or download agreements (FR-ACL-006); an Agent creating a tenancy saves it without one. | M |
| FR-DOC-002 | The server shall verify uploaded files by content (file signature), not just extension, and reject anything else. | M |
| FR-DOC-003 | Every view or download of an agreement shall be audit-logged. Files shall only be served through the API after a permission check; there shall be no public file URLs. | M |
| FR-DOC-004 | **Scanner — capture (CR-001):** on a device with a camera, the user shall be able to scan an agreement page by page using an in-app viewfinder (rear camera). | S |
| FR-DOC-005 | **Scanner — straighten:** for each page the system shall attempt to detect the paper's four corners and apply perspective correction (flatten the slanted page into a rectangle). If detection fails, the page shall default to the full image. | S |
| FR-DOC-006 | **Scanner — adjust:** the user shall be able to drag the four corner handles to correct the outline, then re-apply correction. | S |
| FR-DOC-007 | **Scanner — review:** the user shall be able to **retake**, delete, reorder (drag) and add pages before finishing, with a preview of each page. | S |
| FR-DOC-008 | **Scanner — filter:** each page may use a filter: *Document* (high-contrast black & white, default), *Greyscale*, or *Original colour*. | S |
| FR-DOC-009 | **Scanner — PDF:** on finish, pages shall be combined into one A4-sized PDF **on the device**, then uploaded through FR-DOC-001. No page image leaves the device before upload. | S |
| FR-DOC-010 | On a computer without a camera, the user may select image files (JPEG / PNG / HEIC) instead; they go through FR-DOC-005 to FR-DOC-009. | S |
| FR-DOC-011 | Each tenancy may have an optional **move-in** photo set and an optional **move-out** photo set, each up to 60 photos, each photo with an optional caption (e.g. "Kitchen"). | S |
| FR-DOC-012 | Photos (JPEG / PNG / HEIC, ≤ 20 MB each) shall be converted to JPEG, resized to max 2048 px on the long edge, and given a thumbnail. Original upload is discarded. EXIF GPS location shall be stripped. | S |
| FR-DOC-013 | A unit may have general unit photos (for viewings and listings), separate from tenancy condition photos, up to 60. | S |
| FR-DOC-014 | Payments may have an optional receipt / proof image (same rules as FR-DOC-012). | M |

### 3.7 Rent tracking and payments (RENT)

| ID | Requirement | Pri |
|---|---|---|
| FR-RENT-001 | When a tenancy is saved, the system shall generate one rent period per month from start to end, each with a due date and amount. | M |
| FR-RENT-002 | **Due date rule:** due date of period *n* = anchor day of month *n*; if that month has fewer days, the **last day of that month**. The anchor never drifts (start 31/01 → 28/02 (29/02 in leap years) → 31/03 → 30/04 → 31/05…). | M |
| FR-RENT-003 | A payment shall record: rent period, amount (RM > 0), date paid (not in the future), method (cash / bank transfer / DuitNow-QR / cheque / other + note), optional reference, optional receipt image, recorded-by. | M |
| FR-RENT-004 | Several payments may be recorded against one period (part payments). A payment exceeding the remaining amount shall show a warning and require confirmation. | M |
| FR-RENT-005 | Rent period status shall be derived, in this precedence: **`Paid`** if total paid ≥ amount; else **`Overdue`** if today > due date (showing amount paid so far if any); else **`Partial`** if total paid > 0; else **`Due`** if today ≥ due date − 7 days; else **`Upcoming`**. Cancelled periods (FR-TEN-006) are excluded. | M |
| FR-RENT-006 | Payments shall never be hard-deleted; a payment entered in error is **voided** with a reason (audit-logged), and status is recalculated. | M |
| FR-RENT-007 | Overdue display shall include "days overdue" (today − due date). | M |

### 3.8 Notifications and reminders (NOT)

| ID | Requirement | Pri |
|---|---|---|
| FR-NOT-001 | A daily reminder run shall execute at **09:00 MYT** (time configurable by Admin). | M |
| FR-NOT-002 | For each unpaid (not `Paid`, not cancelled) rent period the run shall send a rent reminder on: **due date − 7 days** (lead time configurable), **the due date**, and **every day after the due date** while still unpaid. | M |
| FR-NOT-003 | If a period is created after its D−7 date has passed (e.g. tenancy entered late), it shall be picked up by the next run; the in-app reminder shall appear immediately. | M |
| FR-NOT-004 | Rent reminders shall go to every Admin individually. *(Changed by CR-006: Agents do not handle rent.)* | M |
| FR-NOT-005 | **Admin digest:** at the same run, each Admin shall receive one message listing: rent due in the next 7 days, due today, overdue (with days overdue), renewals within 60 days, today's viewings, pending viewing requests, and expired-not-closed tenancies. An empty digest shall not be sent. It is the only reminder email; overdue rent includes rent still owed on ended tenancies (CR-010). | S |
| FR-NOT-006 | **Renewal reminder:** sent once, **60 days** (configurable) before a tenancy's end date, to every Admin, unless a renewal already exists. *(Changed by CR-006.)* | S |
| FR-NOT-007 | **Viewing notifications:** sent immediately to assigned and attending person when a viewing is approved, rescheduled, cancelled or handed over; plus a reminder at 09:00 on the viewing day. Every Admin is notified of each new viewing request and of each `Converted` outcome; the requesting Agent is notified when their request is approved, declined (automatically or not) or expires (FR-VIEW-012–017). *(Changed by CR-006.)* | M |
| FR-NOT-008 | Channels: **in-app** (always) and **email** (to the user's verified address). WhatsApp per FR-NOT-010/011. *(Changed by CR-010: rent and renewal reminders reach Admins by email through the daily digest, FR-NOT-005, not one email each.)* | M |
| FR-NOT-009 | Email and WhatsApp messages shall contain **no renter personal data** — only property name, unit number, amount, date, and a link into the app. Viewing messages may include the prospect's first name only. Each message is in the recipient's language. | M |
| FR-NOT-010 | **WhatsApp sender (experimental):** off by default. An Admin may link a dedicated WhatsApp number by scanning a QR code in Settings, see its connection status, and unlink it. | C |
| FR-NOT-011 | **WhatsApp opt-in:** each user may turn on WhatsApp reminders in their profile and enter their number; only then do they receive WhatsApp copies of their reminders. | C |
| FR-NOT-012 | Failure of any channel (email error, WhatsApp disconnected) shall not block other channels; failures shall be retried up to 3 times and then shown to Admins as a "delivery problem" on the dashboard. | M |
| FR-NOT-013 | The system shall never send the same reminder (same period, same day, same user, same channel) twice, including after a server restart. If the server was down at 09:00, the run shall execute once on start-up the same day. | M |
| FR-NOT-014 | An in-app notification centre shall list each user's notifications with read/unread state. | M |

**Notification templates (examples)**

| Event | English | 简体中文 |
|---|---|---|
| Rent D−7 | Rent reminder: Unit B-12-3, Residensi Aman — RM 1,800.00 due 15/03/2027 (in 7 days). Open UnitKeeper to view. | 租金提醒：Residensi Aman B-12-3 单位 — RM 1,800.00，到期日 15/03/2027（7 天后）。请打开 UnitKeeper 查看。 |
| Rent due today | Rent due today: Unit B-12-3, Residensi Aman — RM 1,800.00. | 今日租金到期：Residensi Aman B-12-3 单位 — RM 1,800.00。 |
| Overdue | Rent overdue 3 days: Unit B-12-3, Residensi Aman — RM 1,800.00 (due 15/03/2027). | 租金逾期 3 天：Residensi Aman B-12-3 单位 — RM 1,800.00（到期日 15/03/2027）。 |
| Renewal | Tenancy ending in 60 days: Unit B-12-3, Residensi Aman (ends 14/01/2028). | 租约将于 60 天后到期：Residensi Aman B-12-3 单位（到期日 14/01/2028）。 |
| Handover | You are attending a viewing for Agent Lim: Unit B-12-3, 20/03/2027 14:00. | 您将代替 Lim 带看：B-12-3 单位，20/03/2027 14:00。 |

### 3.9 Calendar (CAL)

| ID | Requirement | Pri |
|---|---|---|
| FR-CAL-001 | The calendar shall offer month, week, day and list (agenda) views; weeks start on Monday; times in 24-hour MYT. | M |
| FR-CAL-002 | Agents shall see every viewing and viewing request where they are the assigned **or** attending person; other Agents' requests and viewings appear only as time slots (FR-VIEW-014). No rent or renewal events. *(Changed by CR-006.)* | M |
| FR-CAL-003 | Admins shall see all events, filterable by agent, property and event type. | M |
| FR-CAL-004 | Event types shall be distinguishable by colour **and** icon/label: rent due, rent overdue, renewal, viewing. | M |
| FR-CAL-005 | A viewing event shall show the assigned person's name in **red** labelled "Assigned" and the attending person's name in **blue** labelled "Attending"; if they are the same person, one name with label "Assigned & attending". | M |
| FR-CAL-006 | Tapping an event shall open the related unit, rent period or viewing. | M |
| FR-CAL-007 | Users with permission shall be able to create a viewing by tapping an empty time slot. | S |

### 3.10 Viewings (VIEW)

| ID | Requirement | Pri |
|---|---|---|
| FR-VIEW-001 | A viewing shall have: one unit, date, start time, duration (default 30 minutes, **editable** in 15-minute steps from 15 min to 4 h), assigned person, attending person, prospect, notes. | M |
| FR-VIEW-002 | Prospect details: name and phone (required); preferred move-in date, budget (RM), number of occupants, notes (optional). Prospects do not log in. | M |
| FR-VIEW-003 | The three scenarios shall be supported: (1) Admin brings the prospect — assigned = attending = Admin; (2) Agent brings / is assigned — assigned = attending = Agent; (3) handover — assigned = Agent A, attending = another user (Agent or Admin), after an Admin approves it if Agent A asked (FR-VIEW-015, CR-006). | M |
| FR-VIEW-004 | Every viewing shall have exactly one assigned person and one attending person (may be the same). When an Agent requests a viewing, both default to that Agent; when an Admin creates one, both default to the Admin and may be changed. | M |
| FR-VIEW-005 | Viewing status: `Scheduled` → `Completed – Interested` / `Completed – Not interested` / `No-show` / `Cancelled` / `Converted` (booking made). `Converted` notifies every Admin (FR-NOT-007); an Admin then sets the unit to `Reserved`. *(Changed by CR-006.)* | M |
| FR-VIEW-006 | **Handover:** an Admin may set the attending person to any active user; an Agent who is the assigned person may ask for a handover, as a new request (FR-VIEW-015) with an optional note, and the Admin chooses the attending person when approving it (Agents never see the list of users, FR-ACL-002). Both the assigned and new attending person shall be notified (FR-NOT-007), and the change audit-logged. *(Changed by CR-006, CR-012.)* | M |
| FR-VIEW-007 | ~~Substitute access window.~~ **Removed by CR-006** (with the substitute rule; see FR-ACL-002/003 and FR-VIEW-017). | — |
| FR-VIEW-008 | The system shall **warn** (not block) when the attending person or the unit already has an overlapping viewing. | M |
| FR-VIEW-009 | The system shall warn (not block) when scheduling a viewing for a unit that is `Occupied` (without `Notice Given`) or `Unavailable`. | S |
| FR-VIEW-010 | A "Duplicate for another unit" action shall copy prospect and time details to a new viewing (time shifted to follow the original). | S |
| FR-VIEW-011 | Viewings shall be listable per unit, per user and per day. | M |
| FR-VIEW-012 | **Viewing requests:** a viewing an Agent books is a *request*: `Requested` → `Approved` (it becomes a `Scheduled` viewing) or `Declined` (optional reason); the Agent may cancel it while `Requested` or `Approved`. A viewing an Admin books is approved at once. *(CR-006)* | M |
| FR-VIEW-013 | Requests for the same unit may overlap. Approving one shall decline every overlapping `Requested` one with the reason "Another viewing was approved for this time"; approval is refused if it overlaps an already approved viewing of that unit. The Admin may also decline all of them, with an optional reason. *(CR-006)* | M |
| FR-VIEW-014 | When choosing a time, an Agent shall see other Agents' pending requests for that unit as "pending request" and approved viewings as "busy" — time only, no names or prospects. A pending time may still be requested; a busy one may not. *(CR-006)* | M |
| FR-VIEW-015 | An Agent moving an approved viewing to another time, or handing it over, makes a new request linked to the original; the original stays until the new one is approved. *(CR-006)* | M |
| FR-VIEW-016 | A request not decided by its start time shall expire, and its Agent shall be notified. *(CR-006)* | M |
| FR-VIEW-017 | When an Admin changes a unit away from `Vacant` / `Notice Given` while it has upcoming viewings or requests, the app shall list them and ask for confirmation; on confirm they are flagged "unit no longer available" (not cancelled). Affected Agents are notified and shown a pop-up the next time they open the app, and keep read-only access to that unit's details and photos until the viewing ends. *(CR-006)* | M |

### 3.11 Search and dashboard (SRCH / DASH)

| ID | Requirement | Pri |
|---|---|---|
| FR-SRCH-001 | One search box shall find units (unit number, property name), renters (name, phone, last 4 digits of ID) and prospects (name, phone), limited to records the user may access — for Agents, available units and their own prospects (CR-006). | M |
| FR-SRCH-002 | Search shall match Chinese characters and be case-insensitive for Latin text; results grouped by type. | M |
| FR-DASH-001 | An Agent's dashboard shall show: their upcoming viewings and requests (today first), the number of available units (linking to the filtered list), and unread notifications. *(Changed by CR-006.)* | S |
| FR-DASH-002 | The Admin dashboard shall show: **viewing requests (n)** at the top, overlapping ones grouped, with Approve / Decline; unit counts by status, rent due in the next 7 days, overdue rent, today's viewings, expired-not-closed tenancies, notification delivery problems, retention prompts and unread notifications. *(Changed by CR-006.)* | S |

### 3.12 Audit log (AUD)

| ID | Requirement | Pri |
|---|---|---|
| FR-AUD-001 | The system shall record an audit entry for: every create/update/delete/void/archive/purge (with before/after values of changed fields), every agreement view/download, every full-ID reveal, logins (success and failure), logouts, session revocations, permission denials, user/role/assignment changes, handovers, settings changes. | M |
| FR-AUD-002 | Each entry shall hold: timestamp (MYT), user, action, record type and ID, details, IP/device. | M |
| FR-AUD-003 | The audit log shall be **append-only**: the application shall offer no way to edit or delete entries, and the database account used by the application shall have no UPDATE/DELETE permission on the audit table. | M |
| FR-AUD-004 | Only Admins shall view the audit log, filterable by date range, user, action and record. | M |
| FR-AUD-005 | When renter data is purged, audit entries referring to it shall be kept but personal values in them shall be replaced by the anonymous ID. | M |

### 3.13 Retention, archive and purge (RET)

| ID | Requirement | Pri |
|---|---|---|
| FR-RET-001 | When 7 years have passed since a renter's last tenancy end date (or move-out date if earlier), the Admin dashboard shall prompt to archive or purge that renter. | S |
| FR-RET-002 | **Archive** (any time, Admin): hides the renter and their closed tenancies from normal lists and search; Admin can still view them under "Archived" and un-archive. Renters with a non-closed tenancy cannot be archived. | S |
| FR-RET-003 | **Purge** (any time, Admin): permanently deletes the renter's personal data, agreements, photos and receipts. Tenancy dates, unit, amounts and payment totals are kept under an anonymous ID (e.g. "Renter #A93F"). Requires typing the renter's full name to confirm. Renters with a non-closed tenancy cannot be purged. | S |
| FR-RET-004 | Purged data shall disappear from backups as old backup snapshots expire (NFR-BAK-003); the purge confirmation shall state this. | S |

### 3.14 Settings (SET)

| ID | Requirement | Pri |
|---|---|---|
| FR-SET-001 | Admins shall be able to configure: daily run time (default 09:00), rent reminder lead time (default 7 days), renewal reminder lead time (default 60 days), retention prompt period (default 7 years). | M |
| FR-SET-002 | Setting changes apply from the next run and are audit-logged. | M |

### 3.15 Withdrawn requirements

| ID | Requirement | Reason |
|---|---|---|
| FR-EXP-001 | CSV export of units / tenancies / payments | Withdrawn by CR-001 (next release) |
| FR-PRIV-001 | Privacy-notice template and "notice given on" tracking | Withdrawn by CR-002 |

---

## 4. Non-functional requirements

### 4.1 Security (SEC)

| ID | Requirement | Pri |
|---|---|---|
| NFR-SEC-001 | All traffic shall be encrypted in transit (HTTPS; the private network adds its own encryption). | M |
| NFR-SEC-002 | Passwords shall be hashed with Argon2id; TOTP secrets encrypted at rest with a key held outside the database. | M |
| NFR-SEC-003 | Session cookies shall be `HttpOnly`, `Secure`, `SameSite=Lax`; state-changing requests protected against CSRF. | M |
| NFR-SEC-004 | Login, password-reset and 2FA endpoints shall be rate-limited. | M |
| NFR-SEC-005 | Security headers shall include a Content-Security-Policy, `X-Content-Type-Options: nosniff`, and frame-ancestors `none`. | M |
| NFR-SEC-006 | All input shall be validated on the server (Zod) regardless of client validation; all SQL parameterised (no string-built queries). | M |
| NFR-SEC-007 | Secrets (DB password, SMTP app password, encryption keys) shall live in an environment file excluded from git. | M |
| NFR-SEC-008 | The server disk shall be fully encrypted (BitLocker; LUKS in the original Linux plan, CR-005); the server shall expose no ports to the public internet. | M |
| NFR-SEC-009 | The application shall be checked against OWASP ASVS Level 2 in Phase 5, with no open high or critical findings at go-live. | M |
| NFR-SEC-010 | Dependencies shall be scanned (`npm audit`) in CI; high/critical vulnerabilities fail the build unless explicitly waived with a reason. | M |

### 4.2 Privacy (PRIV)

| ID | Requirement | Pri |
|---|---|---|
| NFR-PRIV-001 | Personal data shall be stored only on the home server and its USB backup. | M |
| NFR-PRIV-002 | Data minimisation: only fields listed in FR-RNT-001 and FR-VIEW-002 are collected. | M |
| NFR-PRIV-003 | Photo EXIF location data shall be stripped on upload (FR-DOC-012). | M |
| NFR-PRIV-004 | Application logs (not the audit log) shall not contain ID numbers, phone numbers or document contents. | M |

### 4.3 Performance (PERF)

| ID | Requirement | Pri |
|---|---|---|
| NFR-PERF-001 | With 500 units and 5,000 tenancies of test data, list and detail API responses shall complete in ≤ 500 ms at the 95th percentile on the home server. | M |
| NFR-PERF-002 | After the PWA is installed, main screens shall become usable in ≤ 2 s on a 4G phone connection. | S |
| NFR-PERF-003 | The scanner shall process (detect + correct + filter) one page in ≤ 3 s on a mid-range phone from the last 4 years; the OpenCV module shall load only when the scanner is opened and be cached afterwards. | S |
| NFR-PERF-004 | The daily reminder run shall complete in ≤ 2 minutes for 500 units. | M |

### 4.4 Availability, backup and recovery (AVL / BAK)

| ID | Requirement | Pri |
|---|---|---|
| NFR-AVL-001 | Best-effort availability (home server). All services shall restart automatically after a crash or power return. | M |
| NFR-AVL-002 | Missed reminder runs shall catch up per FR-NOT-013. | M |
| NFR-BAK-001 | A full encrypted backup (database dump + files) shall run nightly at 02:00 MYT to the USB drive. Maximum data loss: 24 hours. | M |
| NFR-BAK-002 | A failed or missed backup shall raise an Admin dashboard alert and an email. | M |
| NFR-BAK-003 | Backup retention: 7 daily, 4 weekly, 12 monthly snapshots. | M |
| NFR-BAK-004 | A documented restore onto a clean machine shall take ≤ 4 hours and shall be tested monthly. | M |

### 4.5 Usability, accessibility and localisation (USE / ACC / LOC)

| ID | Requirement | Pri |
|---|---|---|
| NFR-USE-001 | Phone-first: every function shall work at 360 px width without horizontal scrolling. | M |
| NFR-USE-002 | Primary tasks (find unit documents, record payment, create viewing) shall need ≤ 3 taps/clicks from the dashboard to reach the form. | M |
| NFR-USE-003 | Destructive actions (void, cancel, archive, purge, deactivate) shall require confirmation. | M |
| NFR-ACC-001 | Text contrast shall meet WCAG 2.2 AA; colour shall never be the only way information is conveyed (e.g. red/blue names also carry labels). | M |
| NFR-ACC-002 | All functions shall be operable by keyboard on desktop; touch targets ≥ 44 × 44 px on phone. | M |
| NFR-LOC-001 | 100 % of UI text, error messages, emails and WhatsApp templates shall exist in English and Simplified Chinese; CI shall fail if a translation key is missing. | M |
| NFR-LOC-002 | Formats: dates `DD/MM/YYYY`, time 24-hour, currency `RM 1,234.00`, time zone MYT, in both languages. | M |
| NFR-LOC-003 | Layouts shall accommodate text up to 40 % longer than the English label without breaking. | M |

### 4.6 Maintainability and operations (MNT / OPS)

| ID | Requirement | Pri |
|---|---|---|
| NFR-MNT-001 | Domain logic (due dates, rent status, permissions, reminder selection) shall have ≥ 90 % unit-test line coverage; overall ≥ 70 %. | M |
| NFR-MNT-002 | CI shall run lint, type-check, unit, integration and E2E tests on every PR; merging requires green CI. | M |
| NFR-MNT-003 | Database schema changes shall be made only through versioned migrations. | M |
| NFR-OPS-001 | The full system shall start with one command (`docker compose up -d`). | M |
| NFR-OPS-002 | A health page (Admin-only) shall show: last reminder run, last backup, disk space, WhatsApp link status, email delivery problems. | S |
| NFR-OPS-003 | Server OS security updates shall install automatically (Windows Update, restarting only between 03:00 and 05:00 MYT, CR-005). | M |
| NFR-OPS-004 | The study-phase deployment shall support up to 6 users (private-network plan limit). | M |

### 4.7 Compatibility (CMP)

| ID | Requirement | Pri |
|---|---|---|
| NFR-CMP-001 | Supported browsers per §2.3; the PWA shall be installable on Android (Chrome), iOS (Safari "Add to Home Screen"), Windows and macOS (Chrome/Edge). | M |
| NFR-CMP-002 | HEIC photos from iPhones shall be accepted and converted (FR-DOC-012). | S |

---

## 5. Data requirements (logical)

> Phase 3 turns this into the actual database schema (ERD). Here we only name the things the system
> must remember and how they relate.

```mermaid
erDiagram
    PROPERTY ||--|{ UNIT : contains
    UNIT ||--o{ TENANCY : "let through"
    UNIT ||--o{ UNIT_PHOTO : has
    UNIT ||--o{ VIEWING : "shown in"
    RENTER ||--o{ TENANCY : signs
    TENANCY ||--o{ AGREEMENT_VERSION : has
    TENANCY ||--o{ PHOTO_SET : "move-in / move-out"
    PHOTO_SET ||--o{ PHOTO : contains
    TENANCY ||--o{ DEPOSIT : records
    TENANCY ||--o{ RENT_AMENDMENT : has
    TENANCY ||--|{ RENT_PERIOD : generates
    RENT_PERIOD ||--o{ PAYMENT : "paid by"
    TENANCY |o--o| TENANCY : "renewed from"
    VIEWING }o--|| PROSPECT : for
    USER ||--o{ VIEWING : "assigned person"
    USER ||--o{ VIEWING : "attending person"
    USER ||--o{ NOTIFICATION : receives
    USER ||--o{ AUDIT_ENTRY : performs
```

### 5.1 State models
State diagrams for Unit, Tenancy, Rent period and Viewing are in [use-cases.md §3](use-cases.md).

### 5.2 Business rules (consolidated)

| ID | Rule | Source |
|---|---|---|
| BR-01 | Due date = anchor day each month, clamped to month end | FR-RENT-002 |
| BR-02 | Reminders D−7, D-day, then daily while unpaid, 09:00 MYT | FR-NOT-001/002 (overdue cadence changed from "every 3 days" to **daily** in Phase 2 interview) |
| BR-03 | End date = start + duration − 1 day; no reminders after end or after move-out | FR-TEN-002, FR-TEN-006 |
| BR-04 | Renewal reminder 60 days before end | FR-NOT-006 |
| BR-05 | Rent reminders to Admins (CR-006); Admin digest daily | FR-NOT-004/005 |
| BR-06 | Three viewing scenarios | FR-VIEW-003 |
| BR-07 | Assigned = red + label, attending = blue + label | FR-CAL-005 |
| BR-08 | ~~Substitute access window~~ — removed by CR-006; Agents' viewings need Admin approval instead | FR-VIEW-012, CR-006 |
| BR-09 | Deposits entered manually, no calculation | FR-TEN-010 |
| BR-10 | Photo sets optional | FR-DOC-011 |
| BR-11 | 7-year retention prompt; manual archive/purge any time | FR-RET-001–003 |
| BR-12 | Audit log append-only, Admin-only | FR-AUD-003/004 |
| BR-13 | WhatsApp off by default; Admin links number; users opt in | FR-NOT-010/011 |
| BR-14 | Per-user language | FR-AUTH-014 |
| BR-15 | No renter personal data in email/WhatsApp | FR-NOT-009 |
| BR-16 | Payments voided, never deleted | FR-RENT-006 |

---

## 6. External interfaces

| Interface | Direction | Description |
|---|---|---|
| Web UI (PWA) | User ↔ system | React app; EN / 简体中文; installable |
| SMTP (Gmail) | System → users | Reminder, digest, invitation, password-reset emails |
| WhatsApp Web protocol (Baileys) | System → users | Optional, experimental (FR-NOT-010/011) |
| Device camera | User → system | Scanner viewfinder via the browser camera API (requires HTTPS and user permission) |
| File system | System | Agreement, photo, receipt storage under `/data/files` |
| USB drive | System → backup | Nightly encrypted backup |

---

## 7. Verification approach

Every requirement will be verified by one of: **T** automated test · **I** inspection (code/config
review) · **D** demonstration during UAT · **A** analysis (measurement). The method per requirement is
recorded in [traceability.md](traceability.md) and refined into test cases in the Phase 3 test plan.

---

## 8. Approval

| Role | Name | Decision | Date |
|---|---|---|---|
| Project Owner / Sponsor | jcng1026 | ☑ Approved | 2026-11-20 |
